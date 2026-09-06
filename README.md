# 🖼️ Image Vibe Seeker (v0.7.0)

[English] | [简体中文](README_zh.md)

![Image Vibe Seeker UI](assets/IVS_main.png)

> **🎥 Watch the 1-Minute Demo on YouTube: [Link Coming Soon]**

**Image Vibe Seeker** is a local, privacy-focused tool for managing massive image libraries.
It moves beyond filenames and dates, using semantic "vibes" to help you discover, rank, and curate your visual data.

---

## ✨ New in v0.7.0: The Metadata Precision Update

Full release history: [CHANGELOG.md](CHANGELOG.md).

### 🎛️ Image Turntable

Browse a 4×3 image grid with fullscreen previews and original image proportions. Sort by nearest-neighbor distance or cluster density, filter by score, distance, or file path, and select images for bulk curation. Score Up and Score Down follow your configured scoring steps and skip unscored images.

Recursive Delete Selected rechecks the filters and recalculates affected distances after each deletion. In **Closest to Any Image** mode, selected images whose nearest-neighbor distance changes are spared from the remaining deletion queue.

### 🗃️ SQLite Bulk Actions

Local SQLite libraries now support Image Turntable's **Apply Score**, **Score Up**, and **Score Down** without SQL placeholder errors. Recursive deletion uses SQLite-compatible neighbor lookup, and the **Batch Delete** page's score filters and result limits work with SQLite. The existing filter checks and protection for images whose nearest-neighbor distance changes remain in place.

### 🧭 Path Finder

Find a reference image by filename, path, or tags, then compare it with semantically similar images in a 1×1, 2×2, 3×3, or 4×4 grid. Refine results by score range, unscored status, or Markdown sidecar modification date. Shift the score range, update individual scores, or lower scores for the displayed results without leaving the page.

### 🔮 Score Oracle

Predict scores for unscored images using the average score of up to five nearest scored images with embeddings. Open **Score Oracle** and click **Run Prediction** to run the task in a background terminal. Existing scored images and embeddings are needed as references.

Image Turntable displays predictions with a 🔮 icon and lets you filter by predicted score, hide images without predictions, or sort by average distance to scored neighbors. That distance provides a similarity-based confidence indicator. Predictions are stored separately from assigned scores and cleared when you assign a score.

### 💾 Persistent Filters

Search and curation pages save filter settings in `config.json` and restore them when loaded. The score range is shared across pages, so you can carry the same range through your workflow. Image Turntable's path and prediction filters also apply to recursive deletion.

### 📚 Multiple Library Profiles

Create or link separate SQLite and PostgreSQL libraries from **Library Profiles** on Home or Maintenance, and switch between them without restarting. Each profile keeps its own database, image folder, and model settings. SQLite profiles need no database password; PostgreSQL authentication can be reused within the session for profiles sharing the same database user.

### 📊 Library Analytics

The Home dashboard adds **Distribution Curve**, **Quality Correlation**, and **Untapped Uniqueness** views to explore image distances and scores. Choose chart types and distance bin sizes; chart preferences are saved per profile. The Leaderboard also adds minimum and maximum distance filters.

### 📔 More Precise Metadata

Scoring rules now match exact tags in YAML frontmatter: a `love` rule no longer matches `Lovecraft` or unrelated text in a note. **Metadata & Sidecars** replaces Score Management with mass scoring and a health check that lists images missing their `.md` sidecars.

Manual score edits write sidecars as UTF-8 with LF line endings and track their modification time. Bulk sidecar sync and repair is still planned; the health check reports missing files but does not create them.

### 🧩 Add-ons and Processing Improvements

Place standalone Python scripts in [`addons/`](addons/README.md) and launch them from the **Add-ons** page with the application's database connection environment. Distance and density calculations now use multiple threads, backed by thread-safe PostgreSQL connection pooling and a longer SQLite connection timeout. Background terminal tasks improve path quoting on macOS and argument handling across Linux terminal emulators. When a profile moves between operating systems, the embedding engine adapts incompatible device settings to an available backend or CPU.

---

## ✨ Beyond Search: The Experience

### 🌊 Discover the "Vibe"

Don't have the words for what you're looking for? **Just drop an image into the search bar.** The app will analyze its unique vibe and find every other image in your collection that shares the same composition, lighting, or atmosphere.

### 🏆 The Collection Leaderboard

Curiosity meets analytics. Rank your entire library to find:

*   **The Hidden Gems:** The most unique, one-of-a-kind shots in your collection.
*   **The Clumps:** The most "standard" or common images—perfect for identifying redundant bursts.

### 📔 For Obsidian Users

Natively compatible with **Obsidian**. Every score and tag you assign is stored in a **human-readable Markdown sidecar** (.md file). Your photos aren't just files; they are searchable notes in your knowledge base.

---

## 💻 System Requirements

*   **Operating System**: Windows 10/11, macOS 12.3+, or Linux.
*   **Database**: **PostgreSQL (Professional)** or **Demo Mode (Zero-setup local SQLite)**.
*   **Memory**: **4GB RAM** (Runs on as little as **2GB** on lightweight Linux/Ubuntu).
*   **Storage**: **2GB available space** (Model + Environment).
*   **Hardware Acceleration**:
    *   **NVIDIA**: CUDA Support.
    *   **AMD/Intel**: DirectML Support (Windows).
    *   **Apple Silicon**: Native Metal (M1-M5).

---

## 🚀 One-Click Setup

### 1. Prerequisites (For Professional Mode Only)

*   **PostgreSQL + pgvector**: [Installation Guide](https://github.com/pgvector/pgvector#installation)
*   *Note: If you just want to try the app quickly, you can skip this and use the built-in "Demo Mode" (SQLite).*

### 2. Installation

*   **Windows**: Double-click **`webui.bat`**.
*   **Mac / Linux**: Run **`./webui.sh`**.

> **💡 Pro Tip (Portable Weights):** If you already have the `.safetensors` model files, you can drop them directly into the `models/` subfolders. The app will detect them automatically and skip downloading those weights. Download sizes depend on the model you choose.

### 3. Quick Start

The app will guide you through the rest:

1.  **Login:** Choose **Demo Mode** for a zero-setup local database, or connect to **PostgreSQL** for professional-scale performance.
2.  **Choose a library:** Use **Library Profiles** on Home or Maintenance to create, link, or select a library.
3.  **Index:** In **Maintenance**, set that profile's image folder and model, then click **🚀 Start Sync & Embed**.
4.  **Explore and curate:** Search in **Vibe Search**, compare references in **Path Finder**, or browse **Image Turntable**. Use **Metadata & Sidecars** to apply scoring rules and check for missing sidecars. Once you have scored references, run **Score Oracle** to predict scores for unscored images.

---

## ⬆️ Upgrading from v0.6.0

The app migrates the legacy single-library configuration into a profile automatically. User preferences remain in `config.json`; the application version and available model definitions now live in `system.json`. Database initialization adds the metadata columns needed by this release. After upgrading, check the active profile and its image folder in **Maintenance** before starting a sync.

---

## 🗺️ Roadmap: The Path Ahead

*   **Universal Image Support:** Tiered expansion for **WebP, HEIC, DNG (RAW), and EXR (HDR)**.
*   **The Galaxy Update:** 3D Cluster visualization via UMAP.
*   **Integration Update:** Native **Obsidian Plugin** and **MCP Server** for AI Agent connectivity.

---

## 💬 Community & Support

Join our **[Discord Server](https://discord.gg/Z9dC7TmuHe)** to share your vibes, report bugs, or get help with setup!

---

*Privacy: 100% Local. Your vibes stay on your machine.*
