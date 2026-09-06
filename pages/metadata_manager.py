# C:\Projects\ImageVibeSeeker\pages\metadata_manager.py
import streamlit as st
import sys
import os
from config_loader import config
from components import render_login_gate
from file_scanner import file_scanner

# MUST BE FIRST
# st.set_page_config removed

# LOGIN GATE
render_login_gate()

st.title("⚖️ Metadata & Sidecar Management")

st.info("💡 Use this page to run mass scoring rules, sync sidecars, or check metadata health.")

from utils.process_manager import launch_terminal_task
from db_manager import db_manager

# --- SECTION 1: MASS SCORING ---
st.header("1. Mass Scoring")
st.write("Apply score rules defined in `config.json` to all images based on their file paths.")

if st.button("📈 Run Mass Scoring"):
    db_pass = st.session_state.get('db_pass', '')
    db_mode = db_manager._db_mode
    china_mirror = os.environ.get('IVS_CHINA_MIRROR', '0')

    success, msg = launch_terminal_task(
        "score_updater.py",
        args="--full",
        db_pass=db_pass,
        db_mode=db_mode,
        china_mirror=china_mirror
    )
    if success:
        st.success(msg)
    else:
        st.error(msg)

st.divider()

# --- SECTION 2: SIDECAR HEALTH CHECK ---
st.header("2. Sidecar Health Check")
st.write("Check if all images in your library have a corresponding `.md` sidecar file (for Obsidian/Metadata portability).")

if st.button("🔍 Run Health Check"):
    with st.spinner("Scanning filesystem..."):
        all_images = file_scanner.collect_local_image_paths()
        missing_sidecars = []
        for img_path in all_images:
            sidecar_path = os.path.splitext(img_path)[0] + '.md'
            if not os.path.exists(sidecar_path):
                missing_sidecars.append(img_path)

        st.session_state['missing_sidecars'] = missing_sidecars
        st.session_state['total_images_scanned'] = len(all_images)

if 'missing_sidecars' in st.session_state:
    missing = st.session_state['missing_sidecars']
    total = st.session_state['total_images_scanned']
    count = len(missing)

    col1, col2 = st.columns(2)
    with col1:
        st.metric("Total Images", total)
    with col2:
        st.metric("Missing Sidecars", count, delta=f"-{count}" if count > 0 else None, delta_color="inverse")

    if count == 0:
        st.success("✅ All images have corresponding sidecar files!")
    else:
        st.warning(f"⚠️ Found {count} images missing sidecar files. These images won't show up in Obsidian or retain metadata if the database is lost.")

        with st.expander("📋 View List of Images Missing Sidecars"):
            # Using a list or dataframe for better display
            import pandas as pd
            df_missing = pd.DataFrame(missing, columns=["File Path"])
            st.dataframe(df_missing, use_container_width=True)

st.divider()

# --- SECTION 3: METADATA SYNC ---
st.header("3. Sidecar Sync & Repair")
st.write("Verify that all `.md` sidecar files match the database scores and recreate missing ones.")

if st.button("🧹 Verify & Sync Sidecars"):
    st.warning("Sidecar sync script is coming in v0.7.0. This will soon allow you to bulk-create missing sidecars based on DB records.")

st.divider()

# --- SECTION 4: CONFIG OVERVIEW ---
st.header("4. Current Scoring Rules")
score_rules = config.scores.rules
if score_rules:
    for rule in score_rules:
        st.code(f"Keyword: '{rule['keyword']}' -> Score: {rule['score']}")
else:
    st.warning("No scoring rules found in config.json.")
