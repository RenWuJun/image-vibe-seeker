# C:\Projects\ImageVibeSeeker\pages\path_finder.py
import streamlit as st
import pandas as pd
import numpy as np
import os

from config_loader import config
from db_manager import db_manager
from clip_processor import clip_processor
from tag_manager import tag_manager
from components import render_login_gate, score_options, open_file_cross_platform
from utils.logger import get_logger

# LOGIN GATE
render_login_gate()

logger = get_logger(__name__)

st.title("🧭 Path Finder")
st.caption("Find images with specific scores/ranges that are most similar to a chosen reference image.")

# Load from CONFIG first
pf_filters = config.get('filters', {}).get('path_finder', {})
global_score_range = config.get('filters', {}).get('score_range', {'above': 10, 'below': 0})

# Initialize session state variables from config
if 'pf_query_image_id' not in st.session_state:
    st.session_state.pf_query_image_id = None
if 'pf_search_query' not in st.session_state:
    st.session_state.pf_search_query = pf_filters.get('search_query', "")
if 'pf_min_score' not in st.session_state:
    st.session_state.pf_min_score = global_score_range.get('below', 0)
if 'pf_max_score' not in st.session_state:
    st.session_state.pf_max_score = global_score_range.get('above', 10)
if 'pf_grid_size' not in st.session_state:
    st.session_state.pf_grid_size = pf_filters.get('grid_size', "3x3")
if 'pf_unscored_only' not in st.session_state:
    st.session_state.pf_unscored_only = pf_filters.get('unscored_only', False)
if 'pf_filter_by_date' not in st.session_state:
    st.session_state.pf_filter_by_date = pf_filters.get('filter_by_date', False)
if 'pf_modified_before_date' not in st.session_state:
    import datetime
    saved_date = pf_filters.get('modified_before_date')
    if saved_date:
        try:
            st.session_state.pf_modified_before_date = datetime.datetime.strptime(saved_date, "%Y-%m-%d").date()
        except Exception:
            st.session_state.pf_modified_before_date = datetime.date.today()
    else:
        st.session_state.pf_modified_before_date = datetime.date.today()
if 'pf_current_grid_images' not in st.session_state:
    st.session_state.pf_current_grid_images = []

# Pre-fetch reference image details if one is selected
query_image = None
query_embedding = None
query_image_id = st.session_state.pf_query_image_id

if query_image_id is not None:
    conn = None
    try:
        conn = db_manager.get_conn()
        cur = conn.cursor()
        p = db_manager.p

        if db_manager._db_mode == 'sqlite':
            cur.execute("SELECT id, file_name, file_path, score, min_distance, density, embedding FROM images WHERE id = ?", (query_image_id,))
            row = cur.fetchone()
            if row:
                query_image = dict(row)
        else:
            cur.execute("SELECT id, file_name, file_path, score, min_distance, density, embedding FROM images WHERE id = %s", (query_image_id,))
            row = cur.fetchone()
            if row:
                query_image = {
                    'id': row[0],
                    'file_name': row[1],
                    'file_path': row[2],
                    'score': row[3],
                    'min_distance': row[4],
                    'density': row[5],
                    'embedding': row[6]
                }
    except Exception as e:
        logger.error(f"Database error fetching reference image: {e}")
        st.error(f"Database error: {e}")
    finally:
        if conn:
            db_manager.put_conn(conn)

    if not query_image:
        st.error("Selected reference image not found in the database. It might have been deleted.")
        st.session_state.pf_query_image_id = None
        st.rerun()
    else:
        # We have a valid query image!
        # Check if the query image has an embedding.
        query_embedding = query_image.get('embedding')

        if query_embedding is None:
            # Try to compute it on the fly!
            if os.path.exists(query_image['file_path']):
                with st.spinner("Reference image has no embedding. Computing now..."):
                    try:
                        from PIL import Image
                        img = Image.open(query_image['file_path'])
                        # Get embedding using clip_processor
                        embedding = clip_processor.get_image_embedding(img)
                        if embedding is not None:
                            conn = db_manager.get_conn()
                            try:
                                cur = conn.cursor()
                                if db_manager._db_mode == 'sqlite':
                                    blob = np.array(embedding, dtype=np.float32).tobytes()
                                    cur.execute("UPDATE images SET embedding = ? WHERE id = ?", (blob, query_image_id))
                                    query_embedding = blob
                                else:
                                    cur.execute("UPDATE images SET embedding = %s::vector WHERE id = %s", (embedding, query_image_id))
                                    query_embedding = embedding
                                conn.commit()
                                st.success("✅ Embedding computed and saved!")
                            finally:
                                db_manager.put_conn(conn)
                        else:
                            st.error("Could not compute embedding for the reference image.")
                    except Exception as e:
                        st.error(f"Error computing embedding: {e}")
            else:
                st.error(f"Reference image file is missing on disk: {query_image['file_path']}")

        if query_embedding is not None:
            # Aesthetic Alignment (Score Range): Automatically filters target images based on score.
            # Initialize Min/Max Score and Grid Size in session state if not already set or if reference image changed
            if 'pf_current_ref_id' not in st.session_state or st.session_state.pf_current_ref_id != query_image_id:
                st.session_state.pf_current_ref_id = query_image_id

                ref_score = query_image['score']
                # Determine default score
                if pd.notna(ref_score) and ref_score is not None:
                    default_score = int(ref_score)
                else:
                    lowest_score = 0
                    conn = None
                    try:
                        conn = db_manager.get_conn()
                        cur = conn.cursor()
                        cur.execute("SELECT MIN(score) FROM images WHERE score IS NOT NULL")
                        res = cur.fetchone()
                        if res and res[0] is not None:
                            lowest_score = int(res[0])
                    except Exception as e:
                        logger.error(f"Error fetching lowest score: {e}")
                    finally:
                        if conn:
                            db_manager.put_conn(conn)
                    default_score = lowest_score

                st.session_state.pf_min_score = default_score
                st.session_state.pf_max_score = default_score
                st.session_state.pf_grid_size = "3x3" # default grid size

# Render Path Finder Controls (Always shown)
st.subheader("🎛️ Path Finder Controls")

# Callback functions to shift score range programmatically
def decrease_range():
    curr_min = st.session_state.get('pf_min_score_input', st.session_state.pf_min_score)
    curr_max = st.session_state.get('pf_max_score_input', st.session_state.pf_max_score)
    new_min = max(0, curr_min - 1)
    new_max = max(0, curr_max - 1)
    st.session_state.pf_min_score = new_min
    st.session_state.pf_max_score = new_max
    st.session_state.pf_min_score_input = new_min
    st.session_state.pf_max_score_input = new_max
    config.update_section('filters.score_range', {'above': new_max, 'below': new_min})

def increase_range():
    curr_min = st.session_state.get('pf_min_score_input', st.session_state.pf_min_score)
    curr_max = st.session_state.get('pf_max_score_input', st.session_state.pf_max_score)
    new_min = min(10, curr_min + 1)
    new_max = min(10, curr_max + 1)
    st.session_state.pf_min_score = new_min
    st.session_state.pf_max_score = new_max
    st.session_state.pf_min_score_input = new_min
    st.session_state.pf_max_score_input = new_max
    config.update_section('filters.score_range', {'above': new_max, 'below': new_min})

def bulk_score_down():
    images_to_update = st.session_state.get('pf_current_grid_images', [])
    if not images_to_update:
        return

    # Filter out None and sort descending to find next lower score
    valid_scores = sorted([s for s in score_options if s is not None], reverse=True)

    updated_count = 0
    for img in images_to_update:
        orig_score = img['score']
        if pd.notna(orig_score) and orig_score is not None:
            orig_score = int(orig_score)

            # Find the next lower score
            if orig_score in valid_scores:
                idx = valid_scores.index(orig_score)
                if idx + 1 < len(valid_scores):
                    new_score = valid_scores[idx + 1]
                else:
                    new_score = None # Go to unscored if it's already the lowest score
            else:
                new_score = max(0, orig_score - 1)
                if new_score == 0 and 0 not in valid_scores:
                    new_score = None

            tag_manager.update_score(img['id'], new_score, img['file_path'], orig_score, streamlit=False)
            updated_count += 1

    if updated_count > 0:
        # Clear current grid images so they reload fresh
        st.session_state.pf_current_grid_images = []

# Render controls in columns
ctrl_col1, ctrl_col2, ctrl_col3, ctrl_col4 = st.columns(4)

with ctrl_col1:
    grid_size = st.selectbox(
        "Grid Layout:",
        options=["4x4", "3x3", "2x2", "1x1"],
        index=["4x4", "3x3", "2x2", "1x1"].index(st.session_state.pf_grid_size),
        key="pf_grid_size_select"
    )
    st.session_state.pf_grid_size = grid_size

with ctrl_col2:
    min_score = st.number_input(
        "Min Score:",
        min_value=0,
        max_value=10,
        value=st.session_state.pf_min_score,
        key="pf_min_score_input"
    )
    st.session_state.pf_min_score = min_score

with ctrl_col3:
    max_score = st.number_input(
        "Max Score:",
        min_value=0,
        max_value=10,
        value=st.session_state.pf_max_score,
        key="pf_max_score_input"
    )
    st.session_state.pf_max_score = max_score

with ctrl_col4:
    st.write("") # vertical alignment
    st.write("") # vertical alignment
    unscored_only = st.checkbox(
        "Only Unscored Images",
        value=st.session_state.pf_unscored_only,
        key="pf_unscored_only_checkbox"
    )
    st.session_state.pf_unscored_only = unscored_only

# Shift Range Buttons row
shift_col1, shift_col2, shift_col3, shift_col4 = st.columns(4)
with shift_col1:
    st.caption("Shift Score Range:")
with shift_col2:
    st.button("➖ Score Range -1", on_click=decrease_range, use_container_width=True)
with shift_col3:
    st.button("➕ Score Range +1", on_click=increase_range, use_container_width=True)
with shift_col4:
    has_images = len(st.session_state.get('pf_current_grid_images', [])) > 0
    st.button("📉 Score Down Shown (-1)", on_click=bulk_score_down, disabled=not has_images, use_container_width=True)

# Date Filter row
date_col1, date_col2, date_col3, date_col4 = st.columns(4)
with date_col1:
    st.write("") # vertical alignment
    st.write("") # vertical alignment
    filter_by_date = st.checkbox(
        "Filter by Sidecar Date",
        value=st.session_state.pf_filter_by_date,
        key="pf_filter_by_date_checkbox"
    )
    st.session_state.pf_filter_by_date = filter_by_date

with date_col2:
    import datetime
    modified_before_date = st.date_input(
        "Modified Before Date:",
        value=st.session_state.pf_modified_before_date,
        key="pf_modified_before_date_input",
        disabled=not filter_by_date
    )
    st.session_state.pf_modified_before_date = modified_before_date

with date_col3:
    pass
with date_col4:
    pass

# Save updated filters back to config if changed
current_ui_filters = {
    "grid_size": st.session_state.pf_grid_size,
    "min_score": st.session_state.pf_min_score,
    "max_score": st.session_state.pf_max_score,
    "unscored_only": st.session_state.pf_unscored_only,
    "filter_by_date": st.session_state.pf_filter_by_date,
    "modified_before_date": st.session_state.pf_modified_before_date.strftime("%Y-%m-%d") if hasattr(st.session_state.pf_modified_before_date, 'strftime') else str(st.session_state.pf_modified_before_date),
    "search_query": st.session_state.pf_search_query
}

if current_ui_filters != pf_filters:
    config.update_section('filters.path_finder', current_ui_filters)
    pf_filters = current_ui_filters

# Input validation
if min_score > max_score:
    st.warning("⚠️ Min Score is greater than Max Score. Swapping values for query.")
    actual_min = max_score
    actual_max = min_score
else:
    actual_min = min_score
    actual_max = max_score

st.divider()

# Step 1: Search and Select Reference Image
if st.session_state.pf_query_image_id is None:
    st.subheader("🔍 Step 1: Select a Reference Image")
    search_query = st.text_input(
        "Search reference image by filename, path, or tags:",
        value=st.session_state.pf_search_query,
        placeholder="Keywords...",
        key="pf_search_input_field"
    )
    st.session_state.pf_search_query = search_query

    if search_query:
        conn = None
        try:
            conn = db_manager.get_conn()
            cur = conn.cursor()
            p = db_manager.p
            like_op = "LIKE" if db_manager._db_mode == 'sqlite' else "ILIKE"

            # Query matching images
            query_sql = f"""
                SELECT id, file_name, file_path, score, min_distance, density
                FROM images
                WHERE file_name {like_op} {p} OR file_path {like_op} {p} OR tags {like_op} {p}
                ORDER BY id DESC
                LIMIT 24
            """
            search_term = f"%{search_query}%"
            cur.execute(query_sql, (search_term, search_term, search_term))
            rows = cur.fetchall()

            if db_manager._db_mode == 'sqlite':
                df = pd.DataFrame([dict(r) for r in rows])
            else:
                df = pd.DataFrame(rows, columns=['id', 'file_name', 'file_path', 'score', 'min_distance', 'density'])

            if df.empty:
                st.info("No matching images found.")
            else:
                st.write("Click **Select** under an image to use it as your reference:")
                # Display in a 4-column grid
                cols = st.columns(4)
                for idx, row in df.iterrows():
                    col_idx = idx % 4
                    with cols[col_idx]:
                        if os.path.exists(row['file_path']):
                            st.image(row['file_path'], use_container_width=True)
                        else:
                            st.warning(f"File missing: {row['file_name']}")

                        st.write(f"**{row['file_name']}**")
                        score_val = row['score'] if pd.notna(row['score']) else "Unscored"
                        st.write(f"Score: {score_val}")

                        if st.button("🎯 Select", key=f"pf_select_{row['id']}"):
                            st.session_state.pf_query_image_id = row['id']
                            st.rerun()
        except Exception as e:
            logger.error(f"Database error in Path Finder search: {e}")
            st.error(f"Database error: {e}")
        finally:
            if conn:
                db_manager.put_conn(conn)
    else:
        st.info("Enter keywords above to search and select a reference image.")

# Step 2: Main Path Finder UI
else:
    if query_embedding is None:
        st.error("Cannot perform similarity search without an embedding for the reference image.")
        if st.button("🔙 Back to Search"):
            st.session_state.pf_query_image_id = None
            st.rerun()
    else:
        # Two main columns: Left for reference image, Right for results grid
        col_ref, col_grid_ui = st.columns([1, 3])

        with col_ref:
            st.subheader("🎯 Reference")
            if os.path.exists(query_image['file_path']):
                st.image(query_image['file_path'], use_container_width=True)
            else:
                st.warning("File missing on disk.")

            st.write(f"**Name:** {query_image['file_name']}")
            ref_score_display = query_image['score'] if pd.notna(query_image['score']) else "Unscored"
            st.write(f"**Score:** {ref_score_display}")
            st.write(f"**Path:** `{query_image['file_path']}`")

            if st.button("🔄 Select Different Image", use_container_width=True):
                st.session_state.pf_query_image_id = None
                st.rerun()

        with col_grid_ui:
            grid_map = {
                "4x4": (4, 16),
                "3x3": (3, 9),
                "2x2": (2, 4),
                "1x1": (1, 1)
            }
            num_cols, limit = grid_map[grid_size]

            # Fetch similar images
            conn = None
            df_similar = pd.DataFrame()
            try:
                conn = db_manager.get_conn()
                cur = conn.cursor()
                p = db_manager.p

                # Date filter parameters
                filter_by_date = st.session_state.get('pf_filter_by_date', False)
                target_timestamp = None
                if filter_by_date:
                    import datetime
                    modified_before_date = st.session_state.get('pf_modified_before_date', datetime.date.today())
                    dt = datetime.datetime.combine(modified_before_date, datetime.time.min) + datetime.timedelta(days=1)
                    target_timestamp = int(dt.timestamp())

                if db_manager._db_mode == 'sqlite':
                    if isinstance(query_embedding, (list, np.ndarray)):
                        embedding_blob = np.array(query_embedding, dtype=np.float32).tobytes()
                    elif isinstance(query_embedding, str):
                        floats = [float(x) for x in query_embedding.strip('[]').split(',') if x.strip()]
                        embedding_blob = np.array(floats, dtype=np.float32).tobytes()
                    else:
                        embedding_blob = query_embedding

                    # Build dynamic WHERE clauses for counts
                    if unscored_only:
                        where_clause = "score IS NULL"
                        count_params = []
                    else:
                        where_clause = f"score IS NOT NULL AND score >= {p} AND score <= {p}"
                        count_params = [actual_min, actual_max]

                    if filter_by_date:
                        where_clause += f" AND sidecar_mtime IS NOT NULL AND sidecar_mtime < {p}"
                        count_params.append(target_timestamp)

                    count_params.append(query_image_id)

                    cur.execute(f"SELECT COUNT(*) FROM images WHERE {where_clause} AND id != {p}", count_params)
                    db_count = cur.fetchone()[0]

                    cur.execute(f"SELECT COUNT(*) FROM images WHERE {where_clause} AND id != {p} AND embedding IS NOT NULL", count_params)
                    emb_count = cur.fetchone()[0]

                    try:
                        dist_params = count_params + [embedding_blob]
                        cur.execute(f"""
                            SELECT COUNT(*) FROM images
                            WHERE {where_clause} AND id != {p}
                            AND embedding IS NOT NULL AND vec_distance_cosine(embedding, {p}) IS NOT NULL
                        """, dist_params)
                        non_null_dist_count = cur.fetchone()[0]
                    except Exception:
                        non_null_dist_count = "Error calculating"

                    # Build dynamic query
                    if unscored_only:
                        query = f"""
                            SELECT id, file_name, file_path, score, min_distance, density,
                                   vec_distance_cosine(embedding, {p}) AS dist
                            FROM images
                            WHERE embedding IS NOT NULL
                            AND score IS NULL
                            AND id != {p}
                        """
                        params = [embedding_blob, query_image_id]
                    else:
                        query = f"""
                            SELECT id, file_name, file_path, score, min_distance, density,
                                   vec_distance_cosine(embedding, {p}) AS dist
                            FROM images
                            WHERE embedding IS NOT NULL
                            AND score IS NOT NULL AND score >= {p} AND score <= {p}
                            AND id != {p}
                        """
                        params = [embedding_blob, actual_min, actual_max, query_image_id]

                    if filter_by_date:
                        query += f" AND sidecar_mtime IS NOT NULL AND sidecar_mtime < {p}"
                        params.append(target_timestamp)

                    query += f"\nORDER BY dist ASC\nLIMIT {p}"
                    params.append(limit)
                else:
                    if isinstance(query_embedding, bytes):
                        embedding_list = np.frombuffer(query_embedding, dtype=np.float32).tolist()
                    elif isinstance(query_embedding, str):
                        embedding_list = [float(x) for x in query_embedding.strip('[]').split(',') if x.strip()]
                    else:
                        embedding_list = list(query_embedding)

                    # Build dynamic WHERE clauses for counts
                    if unscored_only:
                        where_clause = "score IS NULL"
                        count_params = []
                    else:
                        where_clause = f"score IS NOT NULL AND score >= {p} AND score <= {p}"
                        count_params = [actual_min, actual_max]

                    if filter_by_date:
                        where_clause += f" AND sidecar_mtime IS NOT NULL AND sidecar_mtime < {p}"
                        count_params.append(target_timestamp)

                    count_params.append(query_image_id)

                    cur.execute(f"SELECT COUNT(*) FROM images WHERE {where_clause} AND id != {p}", count_params)
                    db_count = cur.fetchone()[0]

                    cur.execute(f"SELECT COUNT(*) FROM images WHERE {where_clause} AND id != {p} AND embedding IS NOT NULL", count_params)
                    emb_count = cur.fetchone()[0]

                    try:
                        dist_params = count_params + [embedding_list]
                        cur.execute(f"""
                            SELECT COUNT(*) FROM images
                            WHERE {where_clause} AND id != {p}
                            AND embedding IS NOT NULL AND (embedding <=> {p}::vector) IS NOT NULL
                        """, dist_params)
                        non_null_dist_count = cur.fetchone()[0]
                    except Exception:
                        non_null_dist_count = "Error calculating"
                        try:
                            conn.rollback()
                        except Exception:
                            pass

                    # CTE Optimization Barrier with MATERIALIZED: Forces PostgreSQL to filter by score/date first
                    if unscored_only:
                        cte_where = f"score IS NULL AND id != {p}"
                        cte_params = [query_image_id]
                    else:
                        cte_where = f"score IS NOT NULL AND score >= {p} AND score <= {p} AND id != {p}"
                        cte_params = [actual_min, actual_max, query_image_id]

                    if filter_by_date:
                        cte_where += f" AND sidecar_mtime IS NOT NULL AND sidecar_mtime < {p}"
                        cte_params.append(target_timestamp)

                    query = f"""
                        WITH filtered AS MATERIALIZED (
                            SELECT id, file_name, file_path, score, min_distance, density, embedding
                            FROM images
                            WHERE embedding IS NOT NULL
                            AND {cte_where}
                        )
                        SELECT id, file_name, file_path, score, min_distance, density,
                               (embedding <=> {p}::vector) AS dist
                        FROM filtered
                        ORDER BY dist ASC
                        LIMIT {p}
                    """
                    params = cte_params + [embedding_list, limit]

                cur.execute(query, params)
                rows = cur.fetchall()

                if db_manager._db_mode == 'sqlite':
                    df_similar = pd.DataFrame([dict(r) for r in rows])
                else:
                    df_similar = pd.DataFrame(rows, columns=['id', 'file_name', 'file_path', 'score', 'min_distance', 'density', 'dist'])

                # Store the currently displayed images in session state for bulk scoring down
                if df_similar.empty:
                    st.session_state.pf_current_grid_images = []
                else:
                    st.session_state.pf_current_grid_images = df_similar[['id', 'file_path', 'score', 'file_name']].to_dict('records')

                # Display debug info in an expander so it is clean but accessible
                with st.expander("🔍 Database Debug Metrics", expanded=False):
                    if unscored_only:
                        st.write(f"**Total images with NULL score (excluding reference):** {db_count}")
                    else:
                        st.write(f"**Total images with score {actual_min}-{actual_max} (excluding reference):** {db_count}")
                    st.write(f"**Of which have calculated embeddings:** {emb_count}")
                    st.write(f"**Of which have non-NULL similarity distance:** {non_null_dist_count}")
                    st.write(f"**Reference Image ID:** {query_image_id}")
                    st.write(f"**Reference Embedding Length:** {len(embedding_list) if 'embedding_list' in locals() else 'N/A'}")
                    st.write(f"**Query SQL:** `{query.strip()}`")
                    st.write(f"**Query Params:** `{params}`")
                    st.write(f"**Returned DataFrame Shape:** `{df_similar.shape}`")
                    st.write("**Returned Data:**")
                    st.dataframe(df_similar)

                    # Detailed sample check
                    st.write("---")
                    st.write("### 🔬 Embedded Sample Diagnostics")
                    try:
                        # Fetch 5 random images with score range and check their embeddings
                        cur.execute(f"SELECT id, file_name, embedding FROM images WHERE {where_clause} AND id != {p} LIMIT 5", count_params)
                        samples = cur.fetchall()
                        for s in samples:
                            s_id = s[0] if db_manager._db_mode == 'sqlite' else s[0]
                            s_name = s[1] if db_manager._db_mode == 'sqlite' else s[1]
                            s_emb = s['embedding'] if db_manager._db_mode == 'sqlite' else s[2]

                            if s_emb is None:
                                s_write = f"❌ Image `{s_name}` (ID: {s_id}): Embedding is NULL"
                                st.write(s_write)
                            else:
                                # Parse embedding
                                if isinstance(s_emb, str):
                                    floats = [float(x) for x in s_emb.strip('[]').split(',') if x.strip()]
                                elif isinstance(s_emb, bytes):
                                    floats = np.frombuffer(s_emb, dtype=np.float32).tolist()
                                else:
                                    floats = list(s_emb)

                                magnitude = np.linalg.norm(floats)
                                is_all_zeros = all(x == 0.0 for x in floats)

                                # Calculate distance to reference embedding
                                try:
                                    if db_manager._db_mode == 'sqlite':
                                        cur.execute(f"SELECT vec_distance_cosine(embedding, {p}) FROM images WHERE id = {p}", (embedding_blob, s_id))
                                    else:
                                        cur.execute(f"SELECT (embedding <=> {p}::vector) FROM images WHERE id = {p}", (embedding_list, s_id))
                                    s_dist = cur.fetchone()[0]
                                except Exception as dist_err:
                                    s_dist = f"Error: {dist_err}"
                                    if db_manager._db_mode != 'sqlite':
                                        try:
                                            conn.rollback()
                                        except Exception:
                                            pass

                                st.write(f"**Image `{s_name}` (ID: {s_id}):**")
                                st.write(f"- Embedding length: {len(floats)}")
                                st.write(f"- Magnitude (L2 norm): `{magnitude:.6f}` (Is all zeros: `{is_all_zeros}`)")
                                st.write(f"- Distance to reference: `{s_dist}`")
                                st.write(f"- First 5 elements: `{floats[:5]}`")
                    except Exception as diag_err:
                        st.write(f"Diagnostic error: {diag_err}")

            except Exception as e:
                logger.error(f"Error fetching similar images: {e}")
                st.error(f"Database error fetching similar images: {e}")
                st.session_state.pf_current_grid_images = []
            finally:
                if conn:
                    db_manager.put_conn(conn)

            if df_similar.empty:
                if unscored_only:
                    st.info("No unscored images found.")
                else:
                    st.info(f"No other scored images found within the score range {actual_min} - {actual_max}.")
            else:
                if unscored_only:
                    st.subheader("🖼️ Most Similar Unscored Images")
                else:
                    st.subheader(f"🖼️ Most Similar Images (Score {actual_min} - {actual_max})")

                # Render the grid
                cols = st.columns(num_cols)
                for idx, row in df_similar.iterrows():
                    col_idx = idx % num_cols
                    with cols[col_idx]:
                        if os.path.exists(row['file_path']):
                            st.image(row['file_path'], use_container_width=True)
                        else:
                            st.warning(f"File missing: {row['file_name']}")

                        st.write(f"**{row['file_name']}**")

                        dist_val = row['dist'] if pd.notna(row['dist']) else 0.0
                        st.write(f"Distance: `{dist_val:.4f}`")

                        # Score select box to update score on the fly
                        original_score = row['score'] if pd.notna(row['score']) else None
                        key = f"pf_score_update_{row['id']}_{idx}"

                        new_score = st.selectbox(
                            "Score:",
                            options=score_options,
                            index=score_options.index(original_score) if original_score in score_options else 0,
                            key=key
                        )
                        if new_score != original_score:
                            tag_manager.update_score(row['id'], new_score, row['file_path'], original_score, streamlit=True)
                            st.success(f"Updated score for {row['file_name']} to {new_score}")
                            st.rerun()

                        # Action buttons: Open, Details
                        btn_col1, btn_col2 = st.columns(2)
                        with btn_col1:
                            if st.button("Open", key=f"pf_open_btn_{row['id']}_{idx}", use_container_width=True):
                                open_file_cross_platform(row['file_path'])
                        with btn_col2:
                            st.write(
                                f'<a href="/image_details?image_id={row["id"]}" target="_self">'
                                f'<button style="background-color: #f0f0f0; color: #333; padding: 4px 8px; border: 1px solid #ccc; width: 100%; height: 38px; border-radius: 4px; cursor: pointer; font-size: 0.85rem;">Details</button></a>',
                                unsafe_allow_html=True
                            )

                        st.write("") # spacer
