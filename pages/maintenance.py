import streamlit as st
import sys
import os
from config_loader import config, sys_config
from components import render_login_gate, render_profile_switcher
from db_manager import db_manager

# MUST BE FIRST
# st.set_page_config removed

# STEP 1: LOGIN GATE
render_login_gate()

st.title("🛠️ Maintenance & Setup")
render_profile_switcher()

# --- ENGINE CHECK ---
try:
    import torch
    import open_clip
    engine_status = "🟢 Ready"
    engine_ready = True
except ImportError:
    engine_status = "🔴 Hardware Engine (PyTorch/CLIP) Not Installed"
    engine_ready = False

st.info(f"**Engine Status:** {engine_status}")

if not engine_ready:
    st.warning("⚠️ **Engine Not Installed:** You can browse the UI, but Sync and Search are inactive. Clicking **'Start Sync & Embed'** below will automatically install the necessary AI libraries (approx. 2GB+).")

# --- SECTION 1: CONFIGURATION ---
st.header("1. Configuration")
with st.expander("Edit Config Settings", expanded=True):
    col1, col2 = st.columns(2)

    with col1:
        current_root = config.current.paths.root_folder
        new_root_input = st.text_input("Images Root Folder:", value=current_root, help="Full path to your image library.")

        available_models = sys_config.get('available_models', {})
        current_label = config.current.clip.get('current_model_label')
        model_options = list(available_models.keys()) or ["None"]

        try:
            default_idx = model_options.index(current_label)
        except ValueError:
            default_idx = 0

        new_model_label = st.selectbox("CLIP Model Configuration:", model_options, index=default_idx)

    with col2:
        new_batch = st.number_input("Batch Size:", min_value=1, max_value=100, value=int(config.current.clip.batch_size))

        device_options = ["cuda", "dml", "mps", "cpu"]
        try:
            default_idx = device_options.index(config.current.clip.device)
        except ValueError:
            default_idx = device_options.index("cpu")

        new_device = st.selectbox("Device:", device_options, index=default_idx, help="Select compute device. 'dml' is for AMD/Intel on Windows, 'mps' for Mac.")

    if st.button("💾 Save Configuration"):
        safe_root = os.path.normpath(new_root_input)
        active_prof = config.get('active_profile', 'default')
        config.update_section(f'profiles.{active_prof}.paths', {'root_folder': safe_root})

        old_device = config.current.clip.device
        config.update_section(f'profiles.{active_prof}.clip', {'current_model_label': new_model_label, 'batch_size': new_batch, 'device': new_device})
        config.save_config()

        st.success(f"✅ Configuration updated! Root set to: `{safe_root}`")

        if old_device != new_device:
            st.warning("⚠️ **Device Changed:** You must **restart the app** to install the necessary drivers for the new device.")
        else:
            st.info("🔄 Restart the application for model changes to take effect.")

# --- SECTION 2: ACTIONS ---
st.header("2. Actions")
st.info("💡 Clicking these buttons will open a **new terminal window** to perform the task.")

from utils.process_manager import launch_terminal_task

col_a, col_b, col_c = st.columns(3)

with col_a:
    st.subheader("Database Sync")
    st.write("Scan folders and generate embeddings.")

    current_root = config.current.paths.get('root_folder', '')
    sync_disabled = False
    if not current_root or not current_root.strip():
        st.warning("⚠️ **Set Image Root Folder above to enable sync.**")
        sync_disabled = True
    elif not os.path.exists(current_root):
        st.warning(f"⚠️ **Path not found:** `{current_root}`")
        sync_disabled = True

    if st.button("🚀 Start Sync & Embed", disabled=sync_disabled):
        db_pass = st.session_state.get('db_pass', '')
        db_mode = db_manager._db_mode
        china_mirror = os.environ.get('IVS_CHINA_MIRROR', '0')

        success, msg = launch_terminal_task(
            "database_sync.py",
            db_pass=db_pass,
            db_mode=db_mode,
            china_mirror=china_mirror
        )
        if success:
            st.success(msg)
        else:
            st.error(msg)

with col_b:
    st.subheader("Search Index")
    if db_manager._db_mode == 'sqlite':
        st.write("Not required for Demo Mode.")
        st.button("⚡ Create Index", disabled=True, help="SQLite handles this natively.")
    else:
        st.write("Create the HNSW search index.")
        if st.button("⚡ Create Index"):
            db_pass = st.session_state.get('db_pass', '')
            db_mode = db_manager._db_mode
            china_mirror = os.environ.get('IVS_CHINA_MIRROR', '0')

            success, msg = launch_terminal_task(
                "compute_distances_and_density.py",
                args="create-index",
                db_pass=db_pass,
                db_mode=db_mode,
                china_mirror=china_mirror
            )
            if success:
                st.success(msg)
            else:
                st.error(msg)

with col_c:
    st.subheader("Leaderboard Metrics")
    st.write("Recompute distances for the leaderboard.")
    if st.button("📊 Recompute All"):
        db_pass = st.session_state.get('db_pass', '')
        db_mode = db_manager._db_mode
        china_mirror = os.environ.get('IVS_CHINA_MIRROR', '0')

        success, msg = launch_terminal_task(
            "compute_distances_and_density.py",
            args="all",
            db_pass=db_pass,
            db_mode=db_mode,
            china_mirror=china_mirror
        )
        if success:
            st.success(msg)
        else:
            st.error(msg)

st.divider()
st.info("💡 **Getting Started:** Set your folder above, then run **Sync**, then **Create Index**, then **Recompute All**.")
