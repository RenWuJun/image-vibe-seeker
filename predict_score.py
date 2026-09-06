import os
import sys
import numpy as np
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from tqdm import tqdm
import click

from db_manager import db_manager
from utils.logger import get_logger

logger = get_logger(__name__)

def find_closest_scored(conn, db_mode, embedding, limit=5):
    cur = conn.cursor()
    try:
        p = db_manager.p
        if db_mode == 'sqlite':
            if isinstance(embedding, bytes):
                embedding_blob = embedding
            else:
                embedding_blob = np.array(embedding, dtype=np.float32).tobytes()

            cur.execute(f"""
                SELECT id, score, vec_distance_cosine(embedding, {p}) AS dist
                FROM images
                WHERE score IS NOT NULL AND embedding IS NOT NULL
                ORDER BY dist ASC
                LIMIT {p}
            """, (embedding_blob, limit))
        else:
            if isinstance(embedding, bytes):
                embedding_list = np.frombuffer(embedding, dtype=np.float32).tolist()
            elif isinstance(embedding, str):
                embedding_list = [float(x) for x in embedding.strip('[]').split(',') if x.strip()]
            else:
                embedding_list = list(embedding)

            cur.execute(f"""
                SELECT id, score, (embedding <=> {p}::vector) AS dist
                FROM images
                WHERE score IS NOT NULL AND embedding IS NOT NULL
                ORDER BY embedding <=> {p}::vector ASC
                LIMIT {p}
            """, (embedding_list, embedding_list, limit))

        rows = cur.fetchall()
        results = []
        for row in rows:
            if db_mode == 'sqlite':
                score = row['score']
                dist = row['dist']
            else:
                score = row[1]
                dist = row[2]
            results.append((score, dist))
        return results
    except Exception as e:
        logger.error(f"Error finding closest scored: {e}")
        return []
    finally:
        cur.close()

def process_batch(batch_rows, db_mode):
    conn = db_manager.get_conn()
    updates = []
    try:
        for row in batch_rows:
            if db_mode == 'sqlite':
                image_id = row['id']
                embedding = row['embedding']
            else:
                image_id = row[0]
                embedding = row[1]

            closest = find_closest_scored(conn, db_mode, embedding, limit=5)
            if closest:
                avg_score = sum(item[0] for item in closest) / len(closest)
                avg_dist = sum(item[1] for item in closest) / len(closest)
                updates.append((avg_score, avg_dist, image_id))

        if updates:
            cur = conn.cursor()
            p = db_manager.p
            sql = f"UPDATE images SET predicted_score = {p}, avg_dist2scored = {p} WHERE id = {p}"
            cur.executemany(sql, updates)
            conn.commit()
            cur.close()
    except Exception as e:
        logger.error(f"Error processing batch: {e}")
        if db_mode != 'sqlite':
            conn.rollback()
    finally:
        db_manager.put_conn(conn)
    return len(updates)

@click.command()
def main():
    """Predict scores for unscored images based on the 5 closest scored images."""
    logger.info("=== SCORE ORACLE: PREDICTING SCORES FOR UNSCORED IMAGES ===")

    # 1. Ensure DB schema is ready and contains the new columns
    db_manager.init_db()
    db_mode = db_manager._db_mode

    # 2. Check if there are any scored images with embeddings
    conn = db_manager.get_conn()
    cur = conn.cursor()
    try:
        cur.execute("SELECT COUNT(*) FROM images WHERE score IS NOT NULL AND embedding IS NOT NULL")
        scored_count = cur.fetchone()[0]
    finally:
        cur.close()
        db_manager.put_conn(conn)

    if scored_count == 0:
        logger.error("❌ No scored images with embeddings found in the database. Cannot predict scores.")
        logger.info("Please score some images first before running the Score Oracle.")
        return

    logger.info(f"Found {scored_count} scored images with embeddings to use as references.")

    # 3. Fetch all unscored images with embeddings
    conn = db_manager.get_conn()
    cur = conn.cursor()
    try:
        cur.execute("SELECT id, embedding FROM images WHERE score IS NULL AND embedding IS NOT NULL")
        unscored_rows = cur.fetchall()
    finally:
        cur.close()
        db_manager.put_conn(conn)

    if not unscored_rows:
        logger.info("🎉 All images with embeddings are already scored! Nothing to predict.")
        return

    logger.info(f"Found {len(unscored_rows)} unscored images with embeddings to predict.")

    # 4. Process in batches using a ThreadPoolExecutor
    batch_size = 100
    batches = [unscored_rows[i:i + batch_size] for i in range(0, len(unscored_rows), batch_size)]

    cpu_count = os.cpu_count() or 1
    max_workers = max(1, cpu_count - 2) if cpu_count > 2 else 1
    logger.info(f"Processing {len(unscored_rows)} images in {len(batches)} batches using {max_workers} threads...")

    total_predicted = 0
    with tqdm(total=len(batches), desc="Predicting Scores") as pbar:
        with ThreadPoolExecutor(max_workers=max_workers) as executor:
            futures = {executor.submit(process_batch, batch, db_mode): batch for batch in batches}
            for future in as_completed(futures):
                try:
                    updated_count = future.result()
                    total_predicted += updated_count
                except Exception as e:
                    logger.error(f"Error processing batch: {e}")
                pbar.update(1)

    logger.info(f"✅ Prediction complete! Predicted scores for {total_predicted}/{len(unscored_rows)} images.")

if __name__ == '__main__':
    start_time = time.time()
    main()
    elapsed = time.time() - start_time
    logger.info(f"TOTAL TIME: {elapsed:.1f}s ({elapsed/60:.1f}min)")
