# C:\Projects\ImageVibeSeeker\streamlit_app.py
import streamlit as st
import pandas as pd
import os

from config_loader import config, sys_config
from db_manager import db_manager
from components import render_login_gate, render_profile_switcher
from utils.logger import get_logger

logger = get_logger(__name__)

def show_home():
    st.title(f"Image Vibe Seeker {sys_config.version}")
    render_profile_switcher()
    st.header("🏠 Database Overview")

    conn = None
    try:
        conn = db_manager.get_conn()
        cur = conn.cursor()
        cur.execute("SELECT COUNT(*) FROM images")
        total_images = cur.fetchone()[0]
        cur.execute("SELECT COUNT(*) FROM images WHERE score IS NOT NULL")
        scored_images = cur.fetchone()[0]

        # Data retrieval for Library Analytics Panel
        # We need min_distance and score
        cur.execute("SELECT min_distance, score FROM images WHERE min_distance IS NOT NULL")
        analytics_data = cur.fetchall()

        cur.close()

        col1, col2 = st.columns(2)
        with col1:
            st.metric("Total Images", total_images)
        with col2:
            st.metric("Scored Images", scored_images, f"{(scored_images/total_images*100):.1f}%" if total_images > 0 else "0%")

        logger.info(f"Database statistics: Total={total_images}, Scored={scored_images}")

        # --- Library Analytics Panel ---
        if analytics_data:
            st.divider()
            st.subheader("📊 Library Analytics")

            # Load into pandas DataFrame
            # For SQLite (dict rows) vs Postgres (tuples)
            if db_manager._db_mode == 'sqlite':
                df = pd.DataFrame([dict(r) for r in analytics_data])
            else:
                df = pd.DataFrame(analytics_data, columns=['min_distance', 'score'])

            # Filter out extreme outliers (if any) or missing data, though IS NOT NULL handles missing
            # Group by exact min_distance (no binning for now, keeping precision)

            mode = st.selectbox(
                "Select Analytics Mode",
                [
                    "Distribution Curve (Overall Vibe Density)",
                    "Quality Correlation (Avg Score vs Distance)",
                    "Untapped Uniqueness (Unscored vs Distance)"
                ]
            )

            # Ensure index is correctly formatted as float for Streamlit charts
            df['min_distance'] = pd.to_numeric(df['min_distance'])
            df['score'] = pd.to_numeric(df['score'])

            st.markdown("<br>", unsafe_allow_html=True) # visual padding

            # Analytics config handling
            analytics_cfg = config.current.get('analytics', {})
            if not isinstance(analytics_cfg, dict):
                analytics_cfg = {}
            saved_bin_size = analytics_cfg.get('bin_size', 0.0)
            saved_graph_types = analytics_cfg.get('graph_types', {})

            mode_keys = {
                "Distribution Curve (Overall Vibe Density)": "distribution",
                "Quality Correlation (Avg Score vs Distance)": "correlation",
                "Untapped Uniqueness (Unscored vs Distance)": "uniqueness"
            }
            mode_key = mode_keys[mode]

            default_graphs = {
                "distribution": "Area",
                "correlation": "Line",
                "uniqueness": "Bar"
            }

            col_chart_opts, col_bin = st.columns(2)

            with col_bin:
                bin_size = st.number_input("Distance Bin Size (e.g., 0.01. Set to 0.0 for exact)", min_value=0.0, value=float(saved_bin_size), step=0.01, format="%.4f")

            with col_chart_opts:
                graph_options = ["Area", "Bar", "Line", "Scatter"]
                current_graph_type = saved_graph_types.get(mode_key, default_graphs[mode_key])
                try:
                    default_idx = graph_options.index(current_graph_type)
                except ValueError:
                    default_idx = 0
                graph_type = st.selectbox("Graph Type", graph_options, index=default_idx)

            # Auto-save changes
            if bin_size != saved_bin_size or graph_type != current_graph_type:
                new_graph_types = saved_graph_types.copy()
                new_graph_types[mode_key] = graph_type

                active_prof = config.get('active_profile', 'default')
                config.update_section(f'profiles.{active_prof}.analytics', {
                    'bin_size': bin_size,
                    'graph_types': new_graph_types
                })

            # Container to hold the chart
            chart_container = st.container()

            if bin_size > 0:
                df['display_distance'] = ((df['min_distance'] / bin_size).round() * bin_size).round(4)
            else:
                df['display_distance'] = df['min_distance']

            def render_chart(data, g_type):
                if g_type == "Area":
                    st.area_chart(data, use_container_width=True)
                elif g_type == "Bar":
                    st.bar_chart(data, use_container_width=True)
                elif g_type == "Line":
                    st.line_chart(data, use_container_width=True)
                elif g_type == "Scatter":
                    st.scatter_chart(data, use_container_width=True)

            with chart_container:
                if mode == "Distribution Curve (Overall Vibe Density)":
                    chart_data = df.groupby('display_distance').size().rename("Number of Images")
                    render_chart(chart_data, graph_type)
                    st.caption("Shows the concentration of your images. Peaks represent common, clustered themes (bursts/similar shots). Valleys represent unique, standalone images.")

                elif mode == "Quality Correlation (Avg Score vs Distance)":
                    scored_df = df.dropna(subset=['score'])
                    if not scored_df.empty:
                        chart_data = scored_df.groupby('display_distance')['score'].mean().rename("Average Score")
                        render_chart(chart_data, graph_type)
                        st.caption("Shows your aesthetic preference vs. uniqueness. Do you rate rare images higher than common ones?")
                    else:
                        st.info("No scored images available to calculate correlation. Start scoring some images!")

                elif mode == "Untapped Uniqueness (Unscored vs Distance)":
                    unscored_df = df[df['score'].isna()]
                    if not unscored_df.empty:
                        chart_data = unscored_df.groupby('display_distance').size().rename("Unscored Images")
                        render_chart(chart_data, graph_type)
                        st.caption("Helps target your next tagging session. High peaks on the right side indicate highly unique images that haven't been reviewed yet.")
                    else:
                        st.success("You have scored all images in your library! No untapped images remaining.")

    except Exception as e:
        logger.error(f"Database error fetching statistics: {e}")
        st.error(f"Database error: {e}")
    finally:
        if conn: db_manager.put_conn(conn)

    st.divider()
    st.info("💡 **Getting Started:** Navigate to **Maintenance** to scan your library, or use **Vibe Search** to find images by description.")

# --- PAGE DEFINITIONS ---
# We use functions or script paths
pg_home = st.Page(show_home, title="Home", icon="🏠", default=True)
pg_basic = st.Page("pages/basic_search.py", title="Basic Search", icon="🔍")
pg_vibe = st.Page("pages/vibe_search.py", title="Vibe Search", icon="🖼️")
pg_path_finder = st.Page("pages/path_finder.py", title="Path Finder", icon="🧭")
pg_leaderboard = st.Page("pages/image_leaderboard.py", title="Leaderboard", icon="🏆")
pg_turntable = st.Page("pages/image_turntable.py", title="Image Turntable", icon="🎛️")
pg_details = st.Page("pages/image_details.py", title="Image Details", icon="ℹ️")
pg_batch = st.Page("pages/batch_recursive_delete.py", title="Batch Delete", icon="⚡")
pg_maint = st.Page("pages/maintenance.py", title="Maintenance", icon="🛠️")
pg_score = st.Page("pages/metadata_manager.py", title="Metadata & Sidecars", icon="⚖️")
pg_score_oracle = st.Page("pages/score_oracle.py", title="Score Oracle", icon="🔮")
pg_addons = st.Page("pages/addons.py", title="Add-ons", icon="🧩")

# --- NAVIGATION ---
pg = st.navigation({
    "Main": [pg_home, pg_vibe, pg_path_finder, pg_turntable, pg_leaderboard, pg_basic],
    "Tools": [pg_batch, pg_score, pg_score_oracle, pg_addons, pg_maint],
    "System": [pg_details]
})

# --- GLOBAL CONFIG ---
# Must be called BEFORE pg.run()
st.set_page_config(page_title=f"Image Vibe Seeker {sys_config.version}", layout="wide")

# --- EXECUTION ---
# STEP 1: LOGIN GATE
# Ensures no database calls happen until the password is provided.
render_login_gate()

# STEP 2: RUN SELECTED PAGE
pg.run()
