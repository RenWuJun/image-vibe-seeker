# C:\Projects\ImageVibeSeeker\pages\score_oracle.py
import streamlit as st
import sys
import os
from config_loader import config
from components import render_login_gate
from db_manager import db_manager

# LOGIN GATE
render_login_gate()

st.title("🔮 Score Oracle")

st.info(
    "💡 **What is the Score Oracle?**\n\n"
    "The Score Oracle uses your existing image scores to predict scores for your unscored images. "
    "For each unscored image, it finds the **5 closest scored images** in your library and calculates "
    "their average score as the predicted score (`predicted_score`). It also calculates the average "
    "cosine distance (`avg_dist2scored`) to help you understand how confident the prediction is (smaller distance = higher confidence)."
)

# Fetch some statistics to show the user
conn = None
scored_images = 0
unscored_images = 0
total_images = 0
predicted_images = 0

try:
    conn = db_manager.get_conn()
    cur = conn.cursor()

    # Ensure the columns are present in DB
    db_manager.init_db()

    cur.execute("SELECT COUNT(*) FROM images")
    total_images = cur.fetchone()[0]

    cur.execute("SELECT COUNT(*) FROM images WHERE score IS NOT NULL")
    scored_images = cur.fetchone()[0]

    cur.execute("SELECT COUNT(*) FROM images WHERE score IS NULL")
    unscored_images = cur.fetchone()[0]

    cur.execute("SELECT COUNT(*) FROM images WHERE score IS NULL AND predicted_score IS NOT NULL")
    predicted_images = cur.fetchone()[0]

    cur.close()

    # Display stats
    col1, col2, col3, col4 = st.columns(4)
    with col1:
        st.metric("Total Images", total_images)
    with col2:
        st.metric("Scored Images", scored_images)
    with col3:
        st.metric("Unscored Images", unscored_images)
    with col4:
        st.metric("Predicted Scores", predicted_images)

    if scored_images == 0:
        st.warning("⚠️ **No scored images found.** You need to score at least a few images manually or via Mass Scoring before the Oracle can predict scores.")
    elif unscored_images == 0:
        st.success("🎉 **All images are scored!** There are no unscored images to predict.")
    else:
        st.success(f"📈 Ready to predict scores for {unscored_images} unscored images using {scored_images} scored references.")

except Exception as e:
    st.error(f"Error loading database stats: {e}")
finally:
    if conn:
        db_manager.put_conn(conn)

st.divider()

st.header("🔮 Run Score Oracle")
st.write("Clicking the button below will open a **new terminal window** to run the prediction algorithm in the background.")

from utils.process_manager import launch_terminal_task

# Enable/disable button based on scored/unscored counts
button_disabled = (scored_images == 0 or unscored_images == 0)

if st.button("🔮 Run Prediction", use_container_width=True, disabled=button_disabled):
    db_pass = st.session_state.get('db_pass', '')
    db_mode = db_manager._db_mode
    china_mirror = os.environ.get('IVS_CHINA_MIRROR', '0')

    success, msg = launch_terminal_task(
        "predict_score.py",
        db_pass=db_pass,
        db_mode=db_mode,
        china_mirror=china_mirror
    )
    if success:
        st.success(msg)
    else:
        st.error(msg)
