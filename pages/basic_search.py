# C:\Projects\ImageVibeSeeker\pages\basic_search.py
import streamlit as st
import pandas as pd
import os

from config_loader import config
from db_manager import db_manager
from components import render_image_card, render_login_gate
from utils.logger import get_logger

# LOGIN GATE
render_login_gate()

logger = get_logger(__name__)

def get_search_results(query, max_score, min_score, exclude_none_score, limit=50):
    conn = None
    try:
        conn = db_manager.get_conn()
        cur = conn.cursor()
        p = db_manager.p

        like_op = "LIKE" if db_manager._db_mode == 'sqlite' else "ILIKE"

        base_query = f"""
            SELECT id, file_name, file_path, score, min_distance, density
            FROM images
            WHERE (file_name {like_op} {p} OR file_path {like_op} {p})
            AND (score IS NULL OR score <= {p}) AND (score IS NULL OR score >= {p})
            {{exclude_none}}
            ORDER BY id DESC
            LIMIT {p}
        """
        exclude_none = "AND score IS NOT NULL" if exclude_none_score else ""
        query_sql = base_query.format(exclude_none=exclude_none)

        search_term = f"%{query}%"
        cur.execute(query_sql, (search_term, search_term, max_score, min_score, limit))
        rows = cur.fetchall()

        if db_manager._db_mode == 'sqlite':
            df = pd.DataFrame([dict(r) for r in rows])
        else:
            df = pd.DataFrame(rows, columns=['id', 'file_name', 'file_path', 'score', 'min_distance', 'density'])

        logger.info(f"Basic search for '{query}': {len(df)} images.")
    except Exception as e:
        logger.error(f"Database error: {e}")
        st.error(f"Database error: {e}")
        df = pd.DataFrame()
    finally:
        if conn: db_manager.put_conn(conn)
    return df

st.title("🔍 Basic Search")

# Load from CONFIG first
bs_filters = config.get('filters', {}).get('basic_search', {})
global_score_range = config.get('filters', {}).get('score_range', {'above': 10, 'below': 0})

default_max_score = global_score_range.get('above', 10)
default_min_score = global_score_range.get('below', 0)

search_query = st.text_input("Search filename or path:", value=bs_filters.get('search_query', ""), placeholder="Keywords...", key="basic_search_input")

col1, col2, col3 = st.columns([1, 1, 1])
with col1:
    new_max_score = st.number_input("Max score:", value=default_max_score, min_value=0, max_value=10, key="basic_max_score")
with col2:
    new_min_score = st.number_input("Min score:", value=default_min_score, min_value=0, max_value=10, key="basic_min_score")
with col3:
    exclude_none_score = st.checkbox("Hide unscored", value=bs_filters.get('exclude_none_score', False), key="basic_exclude_none")

# Save updated filters back to config if changed
current_ui_filters = {
    "search_query": search_query,
    "exclude_none_score": exclude_none_score
}

score_range_changed = (new_max_score != default_max_score or new_min_score != default_min_score)
clean_bs_filters = {k: v for k, v in bs_filters.items() if k not in ["max_score", "min_score"]}
other_filters_changed = (current_ui_filters != clean_bs_filters)

if score_range_changed:
    config.update_section('filters.score_range', {'above': new_max_score, 'below': new_min_score})

if other_filters_changed:
    config.update_section('filters.basic_search', current_ui_filters)

if score_range_changed or other_filters_changed:
    st.rerun()

if search_query:
    df = get_search_results(search_query, new_max_score, new_min_score, exclude_none_score)
    if df.empty:
        st.info("No images match.")
    else:
        for idx, row in df.iterrows():
            render_image_card(row, idx=idx)
            st.divider()
else:
    st.info("Enter keywords to search.")
