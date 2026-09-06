import os
import psycopg2
import yaml
from config_loader import config
from db_manager import db_manager
from utils.logger import get_logger

logger = get_logger(__name__)

class ScoreManager:
    def __init__(self):
        self.rules = config.scores.rules

    def compute_score_for_path(self, path):
        """
        Computes a score for an image based on its YAML sidecar tags and gets its sidecar mtime.
        Uses exact matching on the 'tags' list to avoid substring false-positives.
        """
        md_path = os.path.splitext(path)[0] + '.md'
        score = None
        sidecar_mtime = None
        if os.path.exists(md_path):
            try:
                sidecar_mtime = int(os.path.getmtime(md_path))
                with open(md_path, 'r', encoding='utf-8') as f:
                    content = f.read()
                if content.startswith('---\n'):
                    end_idx = content.find('\n---\n', 4)
                    if end_idx > 0:
                        fm_str = content[4:end_idx]
                        try:
                            fm_data = yaml.safe_load(fm_str)
                            if fm_data and 'tags' in fm_data:
                                tags = fm_data['tags']
                                # Standardize tags into a clean list
                                if isinstance(tags, str):
                                    tags = [t.strip() for t in tags.split(',')]
                                elif isinstance(tags, list):
                                    tags = [str(t).strip() for t in tags if t is not None]
                                else:
                                    tags = []

                                # Exact match against rules (Priority determined by config.json order)
                                for rule in self.rules:
                                    keyword = rule['keyword'].strip()
                                    if keyword in tags:
                                        score = rule['score']
                                        break
                        except yaml.YAMLError as ye:
                            logger.warning(f"YAML parse error in {md_path}: {ye}")
            except Exception as e:
                logger.warning(f"Could not read or parse MD file {md_path}: {e}")
        return path, (score, sidecar_mtime)

    def update_scores_in_db(self, path_scores):
        conn = None
        updated_count = 0

        if not self.rules:
            logger.info("No score rules defined in config.json. Skipping score updates.")
            return 0

        if not path_scores:
            return 0

        try:
            conn = db_manager.get_conn()
            cur = conn.cursor()
            p = db_manager.p

            # Fetch current DB scores and sidecar_mtime in bulk for the paths we are updating
            placeholders = ','.join([p] * len(path_scores))
            try:
                cur.execute(f"SELECT file_path, score, sidecar_mtime FROM images WHERE file_path IN ({placeholders})", list(path_scores.keys()))
                rows = cur.fetchall()
                if db_manager._db_mode == 'sqlite':
                    db_data = {os.path.normpath(row['file_path']): (row['score'], row['sidecar_mtime']) for row in rows}
                else:
                    db_data = {os.path.normpath(row[0]): (row[1], row[2]) for row in rows}
            except Exception as e:
                logger.error(f"Database error fetching current scores and mtimes: {e}")
                cur.close()
                raise # Re-raise to trigger outer rollback

            for path, val in path_scores.items():
                new_score, sidecar_mtime = val
                db_val = db_data.get(os.path.normpath(path))
                if db_val is None:
                    continue
                current_score, current_mtime = db_val

                # Update if score or mtime is different
                if new_score != current_score or sidecar_mtime != current_mtime:
                    try:
                        if db_manager._db_mode == 'sqlite':
                            cur.execute("UPDATE images SET score = ?, sidecar_mtime = ?, predicted_score = NULL, avg_dist2scored = NULL WHERE file_path = ?", (new_score, sidecar_mtime, path))
                        else:
                            cur.execute("UPDATE images SET score = %s, sidecar_mtime = %s, predicted_score = NULL, avg_dist2scored = NULL WHERE file_path = %s", (new_score, sidecar_mtime, path))
                        updated_count += 1
                        logger.info(f"Updated score to {new_score} and sidecar_mtime to {sidecar_mtime} for {path}")
                    except Exception as e:
                        logger.error(f"Database error updating score/mtime for {path}: {e}")
                        raise # Re-raise to trigger outer rollback

            conn.commit()
            cur.close()
        except Exception as e:
            logger.error(f"Major error during update_scores_in_db: {e}")
            if conn: conn.rollback()
            updated_count = 0 # Indicate failure
        finally:
            if conn: db_manager.put_conn(conn)
        return updated_count

# Global instance for easy access
score_manager = ScoreManager()
