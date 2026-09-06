import streamlit as st
import sys
import os
from config_loader import config
from components import render_login_gate

# LOGIN GATE
render_login_gate()

st.title("🧩 Add-ons & Extensions")

st.info("💡 Run standalone external scripts. These scripts have access to the database via inherited environment variables.")

from utils.process_manager import launch_terminal_task
from db_manager import db_manager

addons_dir = os.path.normpath(os.path.join(os.getcwd(), "addons"))
if not os.path.exists(addons_dir):
    os.makedirs(addons_dir)

# List all .py files in addons directory
addon_files = [f for f in os.listdir(addons_dir) if f.endswith('.py')]

if not addon_files:
    st.warning("No add-on scripts found. Place `.py` files in the `addons/` folder to see them here.")
else:
    for addon in addon_files:
        with st.container():
            col1, col2 = st.columns([3, 1])
            with col1:
                st.write(f"**{addon}**")
            with col2:
                if st.button("Run Script", key=f"run_{addon}"):
                    script_path = os.path.join(addons_dir, addon)

                    db_pass = st.session_state.get('db_pass', '')
                    db_mode = db_manager._db_mode
                    china_mirror = os.environ.get('IVS_CHINA_MIRROR', '0')

                    success, msg = launch_terminal_task(
                        script_path,
                        db_pass=db_pass,
                        db_mode=db_mode,
                        china_mirror=china_mirror
                    )
                    if success:
                        st.success(msg)
                    else:
                        st.error(msg)
            st.divider()
