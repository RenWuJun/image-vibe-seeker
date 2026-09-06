import unittest
import os
import sqlite3
import numpy as np
from db_manager import db_manager
from predict_score import find_closest_scored, process_batch
from tag_manager import tag_manager

class TestPredictScore(unittest.TestCase):
    def setUp(self):
        # Use a separate test database file
        self.test_db_path = "test_ivs_local.db"
        if os.path.exists(self.test_db_path):
            os.remove(self.test_db_path)

        # Override db_manager settings
        self.original_mode = db_manager._db_mode
        self.original_path = db_manager._sqlite_path
        db_manager._db_mode = 'sqlite'
        db_manager._sqlite_path = self.test_db_path

        # Initialize schema
        db_manager.init_db()

    def tearDown(self):
        # Restore db_manager settings
        db_manager._db_mode = self.original_mode
        db_manager._sqlite_path = self.original_path

        # Clean up test database file
        if os.path.exists(self.test_db_path):
            os.remove(self.test_db_path)

    def test_prediction_logic(self):
        # Insert test data
        conn = db_manager.get_conn()
        cur = conn.cursor()

        # We need to insert some scored images and one unscored image.
        # Let's create embeddings as 768-dimensional float32 arrays.
        dim = 768

        # Scored images:
        # Image 1: embedding [1, 0, 0, ...], score 10
        emb1 = np.zeros(dim, dtype=np.float32)
        emb1[0] = 1.0

        # Image 2: embedding [0.9, 0.1, 0, ...], score 8
        emb2 = np.zeros(dim, dtype=np.float32)
        emb2[0] = 0.9
        emb2[1] = 0.1
        emb2 = emb2 / np.linalg.norm(emb2)

        # Image 3: embedding [0.8, 0.2, 0, ...], score 6
        emb3 = np.zeros(dim, dtype=np.float32)
        emb3[0] = 0.8
        emb3[1] = 0.2
        emb3 = emb3 / np.linalg.norm(emb3)

        # Image 4: embedding [0.7, 0.3, 0, ...], score 4
        emb4 = np.zeros(dim, dtype=np.float32)
        emb4[0] = 0.7
        emb4[1] = 0.3
        emb4 = emb4 / np.linalg.norm(emb4)

        # Image 5: embedding [0.6, 0.4, 0, ...], score 2
        emb5 = np.zeros(dim, dtype=np.float32)
        emb5[0] = 0.6
        emb5[1] = 0.4
        emb5 = emb5 / np.linalg.norm(emb5)

        # Unscored image:
        # Image 6: embedding [1, 0, 0, ...], score NULL
        emb6 = np.zeros(dim, dtype=np.float32)
        emb6[0] = 1.0

        # Insert them
        cur.execute("INSERT INTO images (file_name, file_path, embedding, score) VALUES (?, ?, ?, ?)",
                    ("img1.jpg", "path1.jpg", emb1.tobytes(), 10))
        cur.execute("INSERT INTO images (file_name, file_path, embedding, score) VALUES (?, ?, ?, ?)",
                    ("img2.jpg", "path2.jpg", emb2.tobytes(), 8))
        cur.execute("INSERT INTO images (file_name, file_path, embedding, score) VALUES (?, ?, ?, ?)",
                    ("img3.jpg", "path3.jpg", emb3.tobytes(), 6))
        cur.execute("INSERT INTO images (file_name, file_path, embedding, score) VALUES (?, ?, ?, ?)",
                    ("img4.jpg", "path4.jpg", emb4.tobytes(), 4))
        cur.execute("INSERT INTO images (file_name, file_path, embedding, score) VALUES (?, ?, ?, ?)",
                    ("img5.jpg", "path5.jpg", emb5.tobytes(), 2))
        cur.execute("INSERT INTO images (file_name, file_path, embedding, score) VALUES (?, ?, ?, ?)",
                    ("img6.jpg", "path6.jpg", emb6.tobytes(), None))
        conn.commit()

        # Retrieve the unscored image row
        cur.execute("SELECT id, embedding FROM images WHERE score IS NULL")
        unscored_rows = cur.fetchall()
        self.assertEqual(len(unscored_rows), 1)

        # Run process_batch on the unscored image
        updated_count = process_batch(unscored_rows, 'sqlite')
        self.assertEqual(updated_count, 1)

        # Verify the prediction in DB
        cur.execute("SELECT predicted_score, avg_dist2scored FROM images WHERE score IS NULL")
        row = cur.fetchone()
        self.assertIsNotNone(row['predicted_score'])
        self.assertIsNotNone(row['avg_dist2scored'])

        # Predicted score should be average of [10, 8, 6, 4, 2] = 6.0
        self.assertAlmostEqual(row['predicted_score'], 6.0)

        cur.close()
        db_manager.put_conn(conn)

    def test_clearing_predicted_score_on_scoring(self):
        # Insert test image with a predicted score
        conn = db_manager.get_conn()
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO images (file_name, file_path, score, predicted_score, avg_dist2scored)
            VALUES (?, ?, ?, ?, ?)
        """, ("test.jpg", "test.jpg", None, 7.5, 0.25))
        conn.commit()

        # Get the ID of the inserted image
        cur.execute("SELECT id FROM images WHERE file_path = 'test.jpg'")
        img_id = cur.fetchone()['id']

        # Use tag_manager to update the score (this simulates manual scoring)
        success = tag_manager.update_score(img_id, 8, "test.jpg", None, streamlit=False)
        self.assertTrue(success)

        # Verify that predicted_score and avg_dist2scored are now NULL
        cur.execute("SELECT score, predicted_score, avg_dist2scored FROM images WHERE id = ?", (img_id,))
        row = cur.fetchone()
        self.assertEqual(row['score'], 8)
        self.assertIsNone(row['predicted_score'])
        self.assertIsNone(row['avg_dist2scored'])

        cur.close()
        db_manager.put_conn(conn)

if __name__ == '__main__':
    unittest.main()
