"""SQLite regressions: python3 -m unittest -v test_sqlite_bulk_actions.

Load the actual functions and button handlers through AST to avoid executing
Streamlit pages or importing models/user configuration. SQL runs on a disposable
SQLite database; UI, trash operations, and distance recomputation are mocked.
"""
import ast
from contextlib import nullcontext
import logging
import os
from pathlib import Path
import sqlite3
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

ROOT = Path(__file__).resolve().parent


def load_nodes(filename, namespace, names=(), column=None):
    tree = ast.parse((ROOT / filename).read_text())
    nodes = [node for node in tree.body if (
        isinstance(node, (ast.FunctionDef, ast.ClassDef)) and node.name in names
    ) or (
        isinstance(node, ast.With) and column is not None
        and isinstance(node.items[0].context_expr, ast.Name)
        and node.items[0].context_expr.id == column
    )]
    if not nodes:
        raise AssertionError(f'No requested code found in {filename}')
    exec(compile(ast.Module(body=nodes, type_ignores=[]), filename, 'exec'), namespace)


class SQLiteBulkActionsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db_path = str(Path(self.tmp.name) / 'test.db')
        self.manager = SimpleNamespace(
            p='?', _db_mode='sqlite', get_conn=self.connect,
            put_conn=lambda conn: conn.close(),
        )
        self.ui = Mock()
        self.ui.session_state = SimpleNamespace(turntable_selected=set())
        self.ui.spinner.side_effect = lambda *a, **kw: nullcontext()
        self.ui.button.return_value = True
        self.ns = dict(
            db_manager=self.manager, st=self.ui, os=os,
            logger=logging.getLogger('sqlite-bulk-test'), send2trash=Mock(),
            sqlite3=sqlite3, psycopg2=SimpleNamespace(Error=RuntimeError),
            config=SimpleNamespace(scores=SimpleNamespace(rules=[])),
            pd=SimpleNamespace(isna=lambda x: x is None, notna=lambda x: x is not None),
            valid_scores=[2, 4, 6, 8, 10], bulk_score_val=8,
            recompute_affected=Mock(return_value=True),
            **{f'col_act{i}': nullcontext() for i in range(2, 6)},
        )
        load_nodes('tag_manager.py', self.ns, names=('TagManager',))
        self.ns['tag_manager'] = self.ns['TagManager']()
        load_nodes('components.py', self.ns, names=('delete_image_and_get_affected_ids',))
        load_nodes('pages/image_turntable.py', self.ns, names=('get_next_score',))
        conn = self.connect()
        columns = ', '.join(f'nearest_path_{i} TEXT' for i in range(1, 11))
        conn.execute(f'''CREATE TABLE images (
            id INTEGER PRIMARY KEY, file_name TEXT, file_path TEXT, score INTEGER,
            predicted_score REAL, avg_dist2scored REAL, sidecar_mtime INTEGER,
            min_distance REAL, density REAL, embedding BLOB, {columns})''')
        conn.commit()
        conn.close()

    def connect(self):
        conn = sqlite3.connect(self.db_path, timeout=1)
        conn.row_factory = sqlite3.Row
        return conn

    def execute(self, sql, params=()):
        conn = self.connect()
        try:
            rows = conn.execute(sql, params).fetchall()
            conn.commit()
            return rows
        finally:
            conn.close()

    def add_image(self, image_id, score=6, name=None, distance=0.1):
        path = str(Path(self.tmp.name) / (name or f'image{image_id}.jpg'))
        self.execute('''INSERT INTO images
            (id, file_name, file_path, score, predicted_score, avg_dist2scored,
             min_distance, density, embedding) VALUES (?, ?, ?, ?, 7.5, 0.25, ?, 1, ?)''',
            (image_id, Path(path).name, path, score, distance, b'fake-embedding'))
        return path

    def run_action(self, column, selected):
        self.ui.session_state.turntable_selected = set(selected)
        load_nodes('pages/image_turntable.py', self.ns, column=column)
        self.ui.error.assert_not_called()

    def test_apply_score_updates_selected_and_clears_predictions(self):
        for i, score in [(1, None), (2, 4), (3, 2)]:
            self.add_image(i, score)
        self.run_action('col_act2', [1, 2, 999])
        rows = self.execute('SELECT score, predicted_score, avg_dist2scored FROM images ORDER BY id')
        self.assertEqual([tuple(row) for row in rows], [(8, None, None), (8, None, None), (2, 7.5, 0.25)])

    def test_score_up_uses_steps_and_skips_unscored_and_maximum(self):
        for i, score in enumerate([4, None, 10], 1):
            self.add_image(i, score)
        self.run_action('col_act3', [1, 2, 3])
        self.assertEqual([r[0] for r in self.execute('SELECT score FROM images ORDER BY id')], [6, None, 10])

    def test_score_down_uses_steps_and_skips_unscored_and_minimum(self):
        for i, score in enumerate([8, None, 2], 1):
            self.add_image(i, score)
        self.run_action('col_act4', [1, 2, 3])
        self.assertEqual([r[0] for r in self.execute('SELECT score FROM images ORDER BY id')], [6, None, 2])

    def test_delete_collects_both_hops_across_all_neighbor_slots(self):
        target = self.add_image(1, name="image's target.jpg")
        second = self.add_image(3)
        for i in [2, 4, 5]:
            self.add_image(i)
        # Check the last slot, duplicate neighbors, NULLs, and a second-hop cycle.
        self.execute('UPDATE images SET nearest_path_10=?, nearest_path_1=? WHERE id IN (2, 4)', (target, second))
        self.execute('UPDATE images SET nearest_path_2=? WHERE id=2', (second,))
        Path(target).touch()
        sidecar = str(Path(target).with_suffix('.md'))
        Path(sidecar).touch()
        affected = self.ns['delete_image_and_get_affected_ids'](1, 'ignored-input-path.jpg')
        self.assertEqual(set(affected), {2, 3, 4})
        self.assertEqual(len(affected), 3)
        self.assertEqual([r[0] for r in self.execute('SELECT id FROM images ORDER BY id')], [2, 3, 4, 5])
        self.assertEqual([c.args[0] for c in self.ns['send2trash'].call_args_list], [target, sidecar])
        self.ui.error.assert_not_called()

    def test_delete_isolated_image(self):
        path = self.add_image(1)
        self.assertEqual(self.ns['delete_image_and_get_affected_ids'](1, path), [])
        self.assertEqual(self.execute('SELECT id FROM images'), [])
        self.ns['send2trash'].assert_called_once_with(path)
        self.ui.error.assert_not_called()

    def test_delete_missing_image_does_not_trash_files(self):
        self.assertEqual(self.ns['delete_image_and_get_affected_ids'](999, 'missing.jpg'), [])
        self.ns['send2trash'].assert_not_called()
        self.ui.error.assert_called_once()

    def test_recursive_delete_spares_changed_neighbor_and_respects_filters(self):
        target = self.add_image(1, name='keep-target.jpg')
        self.add_image(2, name='keep-neighbor.jpg')
        self.execute('UPDATE images SET nearest_path_1=? WHERE id=2', (target,))
        self.add_image(3, name='outside-path.jpg')
        self.add_image(4, score=10, name='keep-high-score.jpg')
        self.add_image(5, name='keep-high-prediction.jpg')
        self.execute('UPDATE images SET predicted_score=10 WHERE id=5')
        self.add_image(6, name='keep-outside-distance.jpg', distance=1.5)
        self.ns.update(
            sort_mode='shortest_nearest', new_max_score=8, new_min_score=0,
            exclude_none_score=False, exclude_none_predicted=False,
            new_max_predicted_score=8, new_min_predicted_score=0,
            filter_max_distance=1, filter_min_distance=0, path_filter='keep-',
        )
        def recompute(ids):
            self.assertEqual(ids, [2])
            self.execute('UPDATE images SET min_distance=0.5 WHERE id=2')
            return True
        self.ns['recompute_affected'].side_effect = recompute
        self.run_action('col_act5', range(1, 7))
        self.assertEqual([r[0] for r in self.execute('SELECT id FROM images ORDER BY id')], [2, 3, 4, 5, 6])
        self.ui.success.assert_called_once_with('Recursively deleted 1 images.')

    def test_batch_delete_query_filters_and_sorts_sqlite_rows(self):
        for i, score in enumerate([None, 4, 8], 1):
            self.add_image(i, score, distance=i / 10)
        # Keep SQL/row handling real; only replace pandas' presentation wrapper.
        self.ns.update(
            get_read_conn=self.connect, psycopg2_Error=RuntimeError,
            pd=SimpleNamespace(DataFrame=lambda rows=(), columns=(): [dict(zip(columns, r)) for r in rows]),
        )
        load_nodes('pages/batch_recursive_delete.py', self.ns, names=('get_leaderboard_df',))
        fetch = self.ns['get_leaderboard_df']
        for mode in ['shortest_nearest', 'longest_nearest', 'highest_density', 'lowest_density']:
            self.assertEqual([r['id'] for r in fetch(mode, 6, 0, True)], [2])
        self.assertEqual([r['id'] for r in fetch('shortest_nearest', 6, 0, False, limit=1)], [1])
        self.ui.error.assert_not_called()


if __name__ == '__main__':
    unittest.main()
