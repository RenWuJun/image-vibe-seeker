import streamlit as st
import streamlit.components.v1 as components
import pandas as pd
import os
import base64
import io
from PIL import Image

from config_loader import config
from db_manager import db_manager
from tag_manager import tag_manager
from components import render_login_gate, delete_image_and_get_affected_ids, recompute_affected
from utils.logger import get_logger

# LOGIN GATE
render_login_gate()

logger = get_logger(__name__)

if 'turntable_selected' not in st.session_state:
    st.session_state.turntable_selected = set()

def toggle_sel(img_id):
    key = f"tt_sel_{img_id}"
    if st.session_state[key]:
        st.session_state.turntable_selected.add(img_id)
    else:
        st.session_state.turntable_selected.discard(img_id)

def get_thumbnail_base64(file_path, max_size=(400, 400)):
    try:
        img = Image.open(file_path)
        img.thumbnail(max_size)
        buffered = io.BytesIO()
        if img.mode in ("RGBA", "P"):
            img = img.convert("RGB")
        img.save(buffered, format="JPEG")
        return base64.b64encode(buffered.getvalue()).decode()
    except Exception as e:
        logger.error(f"Error generating thumbnail for {file_path}: {e}")
        return ""

def get_turntable_df(sort_mode, max_score, min_score, exclude_none_score, max_distance=2.0, min_distance=0.0, max_predicted_score=10.0, min_predicted_score=0.0, exclude_none_predicted=False, path_filter="", limit=12):
    conn = None
    try:
        conn = db_manager.get_conn()
        cur = conn.cursor()
        p = db_manager.p

        if db_manager._db_mode == 'sqlite':
            if sort_mode == "shortest_nearest":
                order = "min_distance ASC, density DESC"
            elif sort_mode == "longest_nearest":
                order = "min_distance DESC, density ASC"
            elif sort_mode == "highest_density":
                order = "density DESC, min_distance ASC"
            elif sort_mode == "lowest_density":
                order = "density ASC, min_distance ASC"
            elif sort_mode == "most_predictable":
                order = "avg_dist2scored IS NULL ASC, avg_dist2scored ASC, min_distance ASC"
            else:  # most_unpredictable
                order = "avg_dist2scored IS NULL ASC, avg_dist2scored DESC, min_distance ASC"
        else:
            if sort_mode == "shortest_nearest":
                order = "min_distance ASC, density DESC NULLS LAST"
            elif sort_mode == "longest_nearest":
                order = "min_distance DESC, density ASC NULLS FIRST"
            elif sort_mode == "highest_density":
                order = "density DESC NULLS LAST, min_distance ASC"
            elif sort_mode == "lowest_density":
                order = "density ASC NULLS FIRST, min_distance ASC"
            elif sort_mode == "most_predictable":
                order = "avg_dist2scored ASC NULLS LAST, min_distance ASC"
            else:  # most_unpredictable
                order = "avg_dist2scored DESC NULLS LAST, min_distance ASC"

        exclude_none = "AND score IS NOT NULL" if exclude_none_score else ""
        exclude_none_pred = "AND predicted_score IS NOT NULL" if exclude_none_predicted else ""

        path_clause = ""
        path_param = []
        if path_filter.strip():
            path_clause = f"AND LOWER(file_path) LIKE {p}"
            path_param = [f"%{path_filter.strip().lower()}%"]

        query = f"""
            SELECT id, file_name, file_path, score, min_distance, density, predicted_score, avg_dist2scored
            FROM images
            WHERE min_distance IS NOT NULL
            AND embedding IS NOT NULL
            AND (score IS NULL OR score <= {p}) AND (score IS NULL OR score >= {p})
            AND (predicted_score IS NULL OR (predicted_score <= {p} AND predicted_score >= {p}))
            AND min_distance <= {p} AND min_distance >= {p}
            {exclude_none}
            {exclude_none_pred}
            {path_clause}
            ORDER BY {order}
            LIMIT {p}
        """

        params = [max_score, min_score, max_predicted_score, min_predicted_score, max_distance, min_distance]
        if path_param:
            params.extend(path_param)
        params.append(limit)

        cur.execute(query, tuple(params))
        rows = cur.fetchall()

        if db_manager._db_mode == 'sqlite':
            df = pd.DataFrame([dict(r) for r in rows])
        else:
            df = pd.DataFrame(rows, columns=['id', 'file_name', 'file_path', 'score', 'min_distance', 'density', 'predicted_score', 'avg_dist2scored'])

    except Exception as e:
        logger.error(f"Database error fetching turntable: {e}")
        st.error(f"Database error: {e}")
        df = pd.DataFrame()
    finally:
        if conn: db_manager.put_conn(conn)

    return df

st.title("🎛️ Image Turntable")
st.caption("Advanced highly customizable image grid browser.")

# Load from CONFIG first
tt_filters = config.get('filters', {}).get('image_turntable', {})
global_score_range = config.get('filters', {}).get('score_range', {'above': 10, 'below': 0})

default_max_score = global_score_range.get('above', 10)
default_min_score = global_score_range.get('below', 0)

# Filters
col1, col2, col3, col4 = st.columns([2, 1, 1, 1])
with col1:
    sort_mode = st.selectbox(
        "Sort by:",
        ["shortest_nearest", "longest_nearest", "highest_density", "lowest_density", "most_predictable", "most_unpredictable"],
        key="turntable_sort_mode",
        index=["shortest_nearest", "longest_nearest", "highest_density", "lowest_density", "most_predictable", "most_unpredictable"].index(tt_filters.get('sort_mode', 'shortest_nearest')),
        format_func=lambda x: {
            "shortest_nearest": "Closest to Any Image",
            "longest_nearest": "Most Isolated",
            "highest_density": "Tightest Clusters",
            "lowest_density": "Most Spread Out",
            "most_predictable": "Most Predictable (🔮 Confidence)",
            "most_unpredictable": "Most Unpredictable (🔮 Entropy)"
        }[x]
    )
with col2:
    new_max_score = st.number_input("Max score:", value=default_max_score, min_value=0, max_value=10, key="tt_max_score")
with col3:
    new_min_score = st.number_input("Min score:", value=default_min_score, min_value=0, max_value=10, key="tt_min_score")
with col4:
    exclude_none_score = st.checkbox("Hide unscored", value=tt_filters.get('exclude_none_score', False), key="tt_exclude_none")

col_d1, col_d2, col_path = st.columns([1, 1, 2])
with col_d1:
    filter_max_distance = st.number_input("Max Distance:", value=tt_filters.get('max_distance', 2.0), min_value=0.0, max_value=2.0, step=0.01, format="%.4f", key="tt_max_dist")
with col_d2:
    filter_min_distance = st.number_input("Min Distance:", value=tt_filters.get('min_distance', 0.0), min_value=0.0, max_value=2.0, step=0.01, format="%.4f", key="tt_min_dist")
with col_path:
    path_filter = st.text_input("Filter by Path (contains):", value=tt_filters.get('path_filter', ""), key="tt_path_filter", placeholder="e.g. landscapes, /holiday/...")

col_p1, col_p2, col_p3 = st.columns([2, 2, 1])
with col_p1:
    new_max_predicted_score = st.number_input("Max Predicted Score:", value=tt_filters.get('max_predicted_score', 10.0), min_value=0.0, max_value=10.0, step=0.1, key="tt_max_pred_score")
with col_p2:
    new_min_predicted_score = st.number_input("Min Predicted Score:", value=tt_filters.get('min_predicted_score', 0.0), min_value=0.0, max_value=10.0, step=0.1, key="tt_min_pred_score")
with col_p3:
    exclude_none_predicted = st.checkbox("Hide without prediction", value=tt_filters.get('exclude_none_predicted', False), key="tt_exclude_none_pred")

# Save updated filters back to config if changed
current_ui_filters = {
    "sort_mode": sort_mode,
    "exclude_none_score": exclude_none_score,
    "max_distance": filter_max_distance,
    "min_distance": filter_min_distance,
    "max_predicted_score": new_max_predicted_score,
    "min_predicted_score": new_min_predicted_score,
    "exclude_none_predicted": exclude_none_predicted,
    "path_filter": path_filter
}

# Check if score range changed
score_range_changed = (new_max_score != default_max_score or new_min_score != default_min_score)
clean_tt_filters = {k: v for k, v in tt_filters.items() if k not in ["max_score", "min_score"]}
other_filters_changed = (current_ui_filters != clean_tt_filters)

if score_range_changed:
    config.update_section('filters.score_range', {'above': new_max_score, 'below': new_min_score})

if other_filters_changed:
    config.update_section('filters.image_turntable', current_ui_filters)

if score_range_changed or other_filters_changed:
    st.rerun()

st.divider()

# Get turntable data FIRST so "Select All" knows what to select
with st.spinner("Fetching grid data..."):
    df = get_turntable_df(
        sort_mode,
        new_max_score,
        new_min_score,
        exclude_none_score,
        filter_max_distance,
        filter_min_distance,
        new_max_predicted_score,
        new_min_predicted_score,
        exclude_none_predicted,
        path_filter=path_filter,
        limit=12
    )

# Action Bar
st.subheader("Bulk Actions")

valid_scores = sorted(list(set(rule['score'] for rule in config.scores.rules)))

def get_next_score(current_score, direction="up"):
    if pd.isna(current_score) or current_score is None:
        return current_score
    if direction == "up":
        higher_scores = [s for s in valid_scores if s > current_score]
        return min(higher_scores) if higher_scores else current_score
    else:
        lower_scores = [s for s in valid_scores if s < current_score]
        return max(lower_scores) if lower_scores else current_score

# First row of actions: Selection
col_sel1, col_sel2 = st.columns([1, 5])
with col_sel1:
    if st.button("☑️ Select All (Current Page)"):
        if not df.empty:
            for img_id in df['id']:
                st.session_state.turntable_selected.add(img_id)
                st.session_state[f"tt_sel_{img_id}"] = True
            st.rerun()
with col_sel2:
    if st.button("☒ Deselect All"):
        if not df.empty:
            for img_id in df['id']:
                st.session_state.turntable_selected.discard(img_id)
                st.session_state[f"tt_sel_{img_id}"] = False
        st.session_state.turntable_selected.clear()
        st.rerun()

st.write("") # padding

# Second row of actions: Modification
col_act1, col_act2, col_act3, col_act4, col_act5 = st.columns([1, 1, 1, 1, 2])

with col_act1:
    bulk_score_val = st.number_input("Score", min_value=0, max_value=10, value=5, key="bulk_score_val")
with col_act2:
    st.write("") # padding
    st.write("")
    if st.button(f"Apply Score ({len(st.session_state.turntable_selected)})", type="primary"):
        if st.session_state.turntable_selected:
            with st.spinner("Applying scores..."):
                conn = db_manager.get_conn()
                try:
                    cur = conn.cursor()
                    for img_id in list(st.session_state.turntable_selected):
                        cur.execute(f"SELECT file_path, score FROM images WHERE id = {db_manager.p}", (int(img_id),))
                        res = cur.fetchone()
                        if res:
                            path, orig = res
                            tag_manager.update_score(img_id, bulk_score_val, path, orig, streamlit=True)
                finally:
                    db_manager.put_conn(conn)
                st.session_state.turntable_selected.clear()
                st.rerun()

with col_act3:
    st.write("") # padding
    st.write("")
    if st.button(f"⬆️ Score Up ({len(st.session_state.turntable_selected)})"):
        if st.session_state.turntable_selected:
            with st.spinner("Increasing scores..."):
                conn = db_manager.get_conn()
                try:
                    cur = conn.cursor()
                    for img_id in list(st.session_state.turntable_selected):
                        cur.execute(f"SELECT file_path, score FROM images WHERE id = {db_manager.p}", (int(img_id),))
                        res = cur.fetchone()
                        if res:
                            path, orig = res
                            if pd.notna(orig) and orig is not None:
                                next_score = get_next_score(orig, "up")
                                if next_score != orig:
                                    tag_manager.update_score(img_id, next_score, path, orig, streamlit=True)
                finally:
                    db_manager.put_conn(conn)
                st.session_state.turntable_selected.clear()
                st.rerun()

with col_act4:
    st.write("") # padding
    st.write("")
    if st.button(f"⬇️ Score Down ({len(st.session_state.turntable_selected)})"):
        if st.session_state.turntable_selected:
            with st.spinner("Decreasing scores..."):
                conn = db_manager.get_conn()
                try:
                    cur = conn.cursor()
                    for img_id in list(st.session_state.turntable_selected):
                        cur.execute(f"SELECT file_path, score FROM images WHERE id = {db_manager.p}", (int(img_id),))
                        res = cur.fetchone()
                        if res:
                            path, orig = res
                            if pd.notna(orig) and orig is not None:
                                next_score = get_next_score(orig, "down")
                                if next_score != orig:
                                    tag_manager.update_score(img_id, next_score, path, orig, streamlit=True)
                finally:
                    db_manager.put_conn(conn)
                st.session_state.turntable_selected.clear()
                st.rerun()

with col_act5:
    st.write("") # padding
    st.write("")
    if st.button(f"🗑️ Recursive Delete Selected ({len(st.session_state.turntable_selected)})"):
        if st.session_state.turntable_selected:
            with st.spinner("Recursively deleting images..."):
                deleted_count = 0

                selected_list = list(st.session_state.turntable_selected)
                p = db_manager.p
                placeholders = ','.join([p] * len(selected_list))
                initial_distances = {}
                conn = db_manager.get_conn()
                try:
                    cur = conn.cursor()
                    cur.execute(f"SELECT id, min_distance FROM images WHERE id IN ({placeholders})", tuple(selected_list))
                    for r in cur.fetchall():
                        initial_distances[r[0]] = r[1]
                finally:
                    db_manager.put_conn(conn)

                while st.session_state.turntable_selected:
                    selected_list = list(st.session_state.turntable_selected)
                    placeholders = ','.join([p] * len(selected_list))

                    if db_manager._db_mode == 'sqlite':
                        if sort_mode == "shortest_nearest": order = "min_distance ASC, density DESC"
                        elif sort_mode == "longest_nearest": order = "min_distance DESC, density ASC"
                        elif sort_mode == "highest_density": order = "density DESC, min_distance ASC"
                        elif sort_mode == "lowest_density": order = "density ASC, min_distance ASC"
                        elif sort_mode == "most_predictable": order = "avg_dist2scored IS NULL ASC, avg_dist2scored ASC, min_distance ASC"
                        else: order = "avg_dist2scored IS NULL ASC, avg_dist2scored DESC, min_distance ASC"
                    else:
                        if sort_mode == "shortest_nearest": order = "min_distance ASC, density DESC NULLS LAST"
                        elif sort_mode == "longest_nearest": order = "min_distance DESC, density ASC NULLS FIRST"
                        elif sort_mode == "highest_density": order = "density DESC NULLS LAST, min_distance ASC"
                        elif sort_mode == "lowest_density": order = "density ASC NULLS FIRST, min_distance ASC"
                        elif sort_mode == "most_predictable": order = "avg_dist2scored ASC NULLS LAST, min_distance ASC"
                        else: order = "avg_dist2scored DESC NULLS LAST, min_distance ASC"

                    exclude_cond = "AND score IS NOT NULL" if exclude_none_score else ""
                    exclude_none_pred = "AND predicted_score IS NOT NULL" if exclude_none_predicted else ""

                    path_clause = ""
                    path_param = []
                    if path_filter.strip():
                        path_clause = f"AND LOWER(file_path) LIKE {p}"
                        path_param = [f"%{path_filter.strip().lower()}%"]

                    query = f"""
                        SELECT id, file_path, min_distance
                        FROM images
                        WHERE id IN ({placeholders})
                        AND min_distance IS NOT NULL
                        AND embedding IS NOT NULL
                        AND (score IS NULL OR score <= {p}) AND (score IS NULL OR score >= {p})
                        AND (predicted_score IS NULL OR (predicted_score <= {p} AND predicted_score >= {p}))
                        AND min_distance <= {p} AND min_distance >= {p}
                        {exclude_cond}
                        {exclude_none_pred}
                        {path_clause}
                        ORDER BY {order}
                    """

                    params = tuple(selected_list) + (new_max_score, new_min_score, new_max_predicted_score, new_min_predicted_score, filter_max_distance, filter_min_distance)
                    if path_param:
                        params += tuple(path_param)

                    conn = db_manager.get_conn()
                    try:
                        cur = conn.cursor()
                        cur.execute(query, params)
                        valid_rows = cur.fetchall()
                    finally:
                        db_manager.put_conn(conn)

                    target_id = None
                    target_path = None

                    for row in valid_rows:
                        img_id = row[0]
                        img_path = row[1]
                        current_dist = row[2]

                        if sort_mode == "shortest_nearest":
                            if abs(initial_distances.get(img_id, 0) - current_dist) > 0.00001:
                                st.session_state.turntable_selected.discard(img_id)
                                continue

                        target_id = img_id
                        target_path = img_path
                        break

                    if target_id is None:
                        break

                    conn = db_manager.get_conn()
                    try:
                        aff = delete_image_and_get_affected_ids(target_id, target_path)
                        if aff:
                            recompute_affected(list(set(aff)))
                    finally:
                        db_manager.put_conn(conn)

                    st.session_state.turntable_selected.discard(target_id)
                    deleted_count += 1

                st.session_state.turntable_selected.clear()
                if deleted_count > 0:
                    st.success(f"Recursively deleted {deleted_count} images.")
                st.rerun()

st.divider()

if df.empty:
    st.warning("No images match current filters.")
else:
    cols = st.columns(4)

    for idx, row in df.iterrows():
        col_idx = idx % 4
        with cols[col_idx]:
            img_id = row['id']
            is_selected = img_id in st.session_state.turntable_selected

            if os.path.exists(row['file_path']):
                st.image(row['file_path'], use_container_width=True)
            else:
                st.warning(f"File missing: {row['file_name']}")

            # Bottom UI row: Checkbox and Clickable Dist/Score
            b_col1, b_col2 = st.columns([1, 4])
            with b_col1:
                st.checkbox("Select", value=is_selected, key=f"tt_sel_{img_id}", on_change=toggle_sel, args=(img_id,), label_visibility="collapsed")
            with b_col2:
                dist_str = f"Dist: {row['min_distance']:.4f}"
                if pd.notna(row['score']):
                    score_str = f"Score: {row['score']}"
                elif 'predicted_score' in row and pd.notna(row['predicted_score']):
                    score_str = f"🔮 {row['predicted_score']:.1f}"
                else:
                    score_str = "Score: N/A"
                # Clickable link to image details
                st.markdown(f'<div style="padding-top: 4px; font-size: 0.8rem; color: #666;"><a href="/image_details?image_id={img_id}" target="_self" style="text-decoration: none; color: inherit;">{dist_str} | {score_str}</a></div>', unsafe_allow_html=True)

            st.write("") # spacer
