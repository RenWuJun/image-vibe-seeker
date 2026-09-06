# Image Vibe Seeker - Changelog

## v0.7.0: The Metadata Precision Update (Current)

### Cross-Platform Reliability and Persistent Filters

*   **SQLite Bulk Action Fixes:**
    *   Image Turntable's **Apply Score**, **Score Up**, and **Score Down** now use the active database's parameter syntax, fixing SQL errors in local SQLite mode. Score steps still skip unscored images and respect configured score bounds; assigned scores clear predictions.
    *   The shared deletion helper now uses a SQLite-compatible query to collect directly affected images and their neighbors across all ten nearest-path columns. PostgreSQL retains its existing array-based query.
    *   The **Batch Delete** page now uses database-specific placeholders for score filters and result limits, and handles SQLite database errors.
    *   Added eight regression tests using a temporary SQLite database for bulk scoring, prediction clearing, deletion, neighbor discovery, batch filtering, and recursive deletion that spares images whose nearest-neighbor distance changes. UI, trash operations, and distance recomputation are mocked; no live library is modified.
*   **Unified & Persistent Filters (`config.json`):**
    *   *Unified Filters Schema:* Created a centralized `"filters"` section in `config.json` to store and persist filter settings for all Streamlit pages.
    *   *Globalized Score Range:* Moved `score_range` into `filters.score_range` and made it the single, shared source of truth for all pages. Changing the score range on any page now instantly synchronizes it across the entire application.
    *   *Declarative Auto-Saving:* Updated all active pages (`image_turntable.py`, `path_finder.py`, `image_leaderboard.py`, `vibe_search.py`, `basic_search.py`, and `batch_recursive_delete.py`) to automatically read their settings from `config.json` on load, use them as widget defaults, and dynamically save any user edits back to `config.json` in the background with immediate `st.rerun()` triggers.
    *   *Safe Auto-Migration:* Implemented a robust migration block in `config_loader.py` that automatically moves legacy `score_range` keys into `filters.score_range` and pre-populates defaults, preventing any configuration loss.
*   **Image Turntable Path Filter (`pages/image_turntable.py`):**
    *   Added a new `"Filter by Path (contains)"` text input field to the Image Turntable page, allowing users to filter images by their file path using a safe, case-insensitive substring match (`LOWER(file_path) LIKE`).
    *   Updated the recursive delete query inside the page to also respect the path filter, ensuring full consistency between the displayed grid and the background deletion queue.
*   **Terminal Task Spawner (`utils/process_manager.py`):** Centralized and refactored `launch_terminal_task()` to be fully cross-platform (Windows, macOS, and Linux).
    *   *macOS AppleScript Escaping:* Implemented robust double-quote escaping for `osascript` to support file paths and database passwords containing spaces or special characters without breaking terminal commands.
    *   *Linux Argument Parsing:* Fixed a critical Linux terminal bug where terminal emulators (like `konsole`, `xterm`, etc.) interpreted the `-e` argument as a single quoted executable string. We now pass `bash` and `-c` as separate unquoted arguments (`-e bash -c "..."`), ensuring perfect execution across all Linux distributions.
    *   *Expanded Linux Support:* Added support for a wider array of Linux terminal emulators, including `gnome-terminal`, `konsole`, `xfce4-terminal`, `mate-terminal`, `kitty`, and `alacritty`.
    *   *Non-Blocking Executions:* Ensured all terminal emulators execute in the background (`&`) to prevent blocking the main Streamlit process.
*   **Automatic Cross-Platform Device Adaptation (`clip_processor.py`):**
    *   Implemented automatic device mapping to seamlessly adapt configs when moving profiles/vaults across different operating systems.
    *   *Linux AMD/NVIDIA GPU:* Automatically maps `"dml"` (DirectML) to `"cuda"` (ROCm/CUDA) if a GPU is available on Linux.
    *   *macOS Apple Silicon:* Automatically maps `"dml"` or `"cuda"` to `"mps"` (Metal Performance Shaders) on macOS.
    *   *Windows AMD/Intel/NVIDIA:* Automatically maps `"mps"` or `"cuda"` (if missing) to `"dml"` (DirectML) or `"cpu"`.
*   **Codebase Robustness & Scope Fixes:**
    *   *Maintenance Scope Fix (`pages/maintenance.py`):* Resolved a `NameError` where `db_manager` was imported inline within `col_b` but accessed in `col_a`'s "Start Sync & Embed" callback before being imported. Moved `db_manager` to top-level imports.
    *   *Subprocess Auto-Installer Fix (`database_sync.py`):* Resolved a `NameError` where `subprocess` was used to trigger the auto-installer but was never imported at the top of the file.

### Score Oracle and Prediction Filters

*   **Score Oracle (🔮 New Feature):** Added a powerful backend-frontend score prediction engine.
    *   *The KNN Prediction Engine (`predict_score.py`):* For any unscored image, it queries the database for its 5 nearest neighbors that already have a score and calculates their average score as the predicted score (`predicted_score`) and their average cosine distance (`avg_dist2scored`). Runs in parallel using a thread pool for maximum performance.
    *   *Score Oracle Page (`pages/score_oracle.py`):* A dedicated tools page that displays library metrics (Total, Scored, Unscored, and Predicted counts) and features a single button to launch the prediction task in a background terminal.
    *   *Automatic Clearing:* Modified both manual individual scoring (`tag_manager.py`) and batch sidecar imports (`score_manager.py`) to automatically clear predicted scores (`predicted_score = NULL` and `avg_dist2scored = NULL`) whenever an image gains a score.
*   **Image Turntable (Enhancements):**
    *   *Predicted Score Filters:* Added Max/Min Predicted Score sliders/number inputs and a "Hide without prediction" toggle to easily isolate and view predicted images.
    *   *Crystal Ball Visuals:* Image cards now display predicted scores with a crystal ball icon (`🔮 X.X`) for unscored images that have predictions, making the grid feel alive.
    *   *Advanced Prediction Sorting:* Added two new sorting methods:
        *   *Most Predictable (🔮 Confidence):* Sorts by `avg_dist2scored ASC`, placing images with the highest confidence predictions on top.
        *   *Most Unpredictable (🔮 Entropy):* Sorts by `avg_dist2scored DESC`, placing images with the most ambiguous predictions on top.
    *   *Recursive Delete Integration:* Updated the recursive delete loop to support and respect the new predicted score filters and sorting methods.

### Library Curation and Metadata Precision

*   **Image Turntable (Advanced Grid Browser):** Added a highly customizable 4x3 image grid browser.
    *   *Native Fullscreen UI:* Restored Streamlit's native `st.image` fullscreen capability for an instant, fluid zooming experience without custom overlays.
    *   *Clean Navigation:* Streamlined the grid item UI by placing the selection checkbox, and clickable distance/score metadata (which navigates to the image details page) on a single bottom row.
    *   *Sorting & Filtering:* Parity with the Leaderboard (sort by closest/isolated/density, filter by score and distance).
    *   *Aspect Ratio:* Images are rendered maintaining their original aspect ratio within a clean square container (no cropping).
    *   *Bulk Actions:* Features multi-select checkboxes, "Select All / Deselect All", and robust "Recursive Delete Selected". The recursive delete iteratively removes one image at a time, instantly recalculates the library's distance matrix, and re-evaluates the grid filters. Crucially, in "Closest to Any Image" mode, it dynamically tracks the `min_distance` of your selection; if an image's closest neighbor is deleted causing its distance to change, it is instantly spared from the deletion queue.
    *   *Dynamic Scoring:* Added "Score Up" and "Score Down" buttons that increment/decrement scores based on user-configured intervals, safely ignoring unscored images.
*   **Path Finder (🧭 New Feature):** Added a powerful new search-and-compare page.
    *   *Reference Selection:* Features an integrated keyword search (by filename, path, or tags) to easily find and select any image as a reference.
    *   *Dynamic Grid Layout:* Supports user-configurable grid dimensions (4x4, 3x3, 2x2, or 1x1) to view results.
    *   *Aesthetic Alignment (Score Range):* Automatically filters target images based on score. If the reference image has a score, the grid defaults to showing images with the exact same score. If the reference image is unscored, it defaults to showing images with the lowest score in the database.
    *   *Always-Visible Controls:* The control panel (Grid Layout, Min Score, Max Score, Shift buttons, and Unscored filter) is now rendered at the very top of the page, making it always visible and adjustable even during the Step 1 search/selection phase.
    *   *Interactive Controls:* Includes a custom score range selector (Min Score and Max Score inputs) to dynamically refine the target score range.
    *   *Score Range Shift Buttons:* Added `➖ Score Range -1` and `➕ Score Range +1` buttons to programmatically shift both Min and Max score bounds by 1 using Streamlit session state callbacks for fluid and rapid library scanning.
    *   *Only Unscored Images Filter:* Added a toggle checkbox to show only the most semantically similar images with no scores (`score IS NULL`) for both SQLite and PostgreSQL.
    *   *Sidecar Modified Time Filter:* Added a toggle checkbox ("Filter by Sidecar Date") and a date selector to filter results to show only images whose Markdown sidecar files were modified before the selected date.
    *   *Bulk Score Down Button:* Added a `📉 Score Down Shown (-1)` button to the control panel. When clicked, it automatically decrements the score of all images currently displayed in the similarity grid by 1 (or moves them to the next lower score defined in your rules, or clears them to unscored if they are already at the lowest score), updating both the database and `.md` sidecar files instantly in the background.
    *   *Semantic Similarity Sorting:* Instantly calculates cosine distance using CLIP embeddings and sorts target images by most similar to the reference image.
    *   *CTE Optimization Barrier:* Resolved pgvector HNSW index recall limits on highly selective filters (e.g., score ranges, NULL scores, or sidecar modified dates) by implementing a `MATERIALIZED` Common Table Expression (CTE) optimization barrier. This forces PostgreSQL to filter by score and date first, ensuring 100% accurate brute-force similarity sorting on the filtered subset.
    *   *On-the-fly Curation:* Features a built-in score dropdown on each grid item to update its score instantly, along with quick actions to open the file locally or view its details.
*   **Multi-Vault Architecture (Profiles):** Transformed the application from a single-database tool to a robust multi-profile system.
    *   *Configuration Split:* Internal application state (`version`, `available_models`) was cleanly separated into `system.json`, ensuring `config.json` remains strictly for user preferences.
    *   *Profile Switcher:* Added a "Library Profiles" UI to the Home and Maintenance pages, allowing seamless switching between different databases/folders on the fly without restarting the application.
    *   *Database Discovery:* The app now automatically scans your local environment for accessible PostgreSQL databases and local `.sqlite` files, allowing you to easily link existing databases as new profiles.
    *   *SQLite Auto-Login:* Seamlessly bypasses the PostgreSQL password gate when a local SQLite profile is active.
    *   *Intelligent Auto-Login:* Stores authenticated PostgreSQL user credentials per session, completely bypassing the login screen when switching between profiles that share the same database user.
    *   *Sync Safety Guards:* Added rigorous checks to prevent the indexing engine from executing if a profile's root folder is empty or unconfigured, preventing accidental scans of the application directory.
*   **Library Analytics Panel:** Added a new interactive dashboard to the Home page providing data visualizations of the library's "Vibe Density." Features 3 modes (Distribution Curve, Quality Correlation, Untapped Uniqueness) with native Streamlit/Pandas charts.
    *   *Persistent Configurations:* Graph types (Area, Bar, Line, Scatter) and Distance Bin Sizes are now fully user-adjustable via UI dropdowns.
    *   *Profile Isolation:* Chart preferences are saved locally per-profile in `config.json` and automatically restored across sessions.
*   **Leaderboard Distance Filtering:** Added `Max Distance` and `Min Distance` range inputs to the Image Leaderboard, allowing users to isolate specific segments of their library's uniqueness curve for deeper analysis.
*   **Exact Tag Matching:** Refactored `ScoreManager` to use `PyYAML` and strict list-based matching.
    *   *Confirmed Result:* Resolved substring false-positives (e.g., "Lovecraft" no longer triggers a "love" score).
    *   *Verified Result:* Only tags explicitly listed in the `tags` section of YAML frontmatter affect scores.
*   **Metadata & Sidecar Management:** Upgraded the legacy "Score Management" page to a comprehensive `metadata_manager.py`.
    *   **Sidecar Health Check:** Added a new feature to scan the entire library and verify if each image has a corresponding `.md` sidecar file (for Obsidian portability). Includes a dedicated panel showing metrics and a list of missing sidecars.
*   **Add-ons & Extensions Ecosystem:** Created a new dedicated `addons` folder and an **Add-ons** page in the UI. This allows users to drop in standalone Python scripts (like custom metadata harvesters) and execute them directly from the web interface, with the database password and environment variables automatically inherited.
*   **Sidecar Standardization (User-Triggered):**
    *   **Robust Encoding Detection:** IVS now automatically detects the encoding of existing sidecars (supporting UTF-8, GB18030, CP1252, UTF-16, etc.).
    *   **UTF-8 & LF Enforcement:** When a user manually edits a score, IVS now automatically converts the sidecar to standard **UTF-8** and Unix **LF** line endings. This ensures your library gradually standardizes as you interact with it, without disruptive bulk rewrites.
*   **Metadata Synchronization:** [Internal] Developed infrastructure for mass-cleanup of legacy "fuzzy" scores.
    *   *Automatic Schema Migration:* Added startup checks in `db_manager.py` to automatically detect and migrate older databases by adding the missing `tags` and `sidecar_mtime` columns.
    *   *Sidecar Modified Time Tracking:* Added automatic tracking of Markdown sidecar modified times (`sidecar_mtime`) in `tag_manager.py` during manual scoring and curation, keeping it cleanly separated from image file syncing and embedding.
    *   *Windows Case-Sensitivity Normalization:* Upgraded path comparisons in `database_sync.py` to use `os.path.normcase()` to prevent case-sensitivity ping-pong loops on Windows.
    *   *Corrupted Image Sync Bypass:* Integrated detailed logging of files queued for embedding and explicit warning logging for files that fail/skip embedding due to format corruption in `database_sync.py`, preventing infinite loop retries on corrupted files.
*   **Multithreaded Distance & Density Calculation:** Optimized the distance and density calculation process by implementing multi-threading at the application level.
    *   *Dynamic Thread Allocation:* Automatically calculates the optimal number of threads based on system CPU core count (`cpu_count - 2` for >2 cores, `1` otherwise) to maximize performance without starving system resources.
    *   *Thread-Safe Connection Pooling:* Upgraded the PostgreSQL connection pooling from `SimpleConnectionPool` to `ThreadedConnectionPool` to guarantee concurrency safety and expanded the connection limit to `32`.
    *   *SQLite Concurrency:* Added a 30-second connection timeout to SQLite to prevent database locking errors during concurrent batch updates.

## v0.6.0: The Intelligence & Security Update

*   **Irreplaceable Models Update:** Replaced legacy models with 2026 industry standards (SigLIP 2, MobileCLIP 2, DFN).
    *   *Confirmed Result:* Corrected SigLIP 2 Giant dimension to **1536**.
    *   *Verified Result:* All model/pretrained pairs in `config.json` verified for `open_clip` download compatibility.
*   **The "Invisible Installer":** Split installation into UI-Minimal (~200MB) and Hardware-Engine (~2GB+).
*   **In-Memory Database Sessions:** Implemented a secure Login Gate. Passwords are no longer stored on disk; they are managed in memory and injected into sub-processes via environment variables.
*   **DirectML Performance Breakthrough:** Forced `SDPBackend.MATH` path.
    *   *Confirmed Result:* **CPU usage dropped from 50% to 1%** on AMD hardware.
*   **Navigation Refactor:** Migrated to `st.navigation` and `st.Page` API.
    *   *Confirmed Result:* Resolved "Cannot infer page title" errors and improved sidebar organization (Main/Tools/System).
*   **Tokenizer Resolution (SigLIP 2):** Bypassed buggy `open_clip` wrappers to use native `transformers.SiglipTokenizer`.
    *   *Confirmed Result:* Stable text search for all SigLIP 2 models on Windows.
*   **Bilingual Documentation:** Created professional `README_zh.md` and added language switching to main `README.md`.
*   **Accessibility Breakthrough:** Integrated **MobileCLIP 2 S0**, reducing absolute minimum requirements to **4GB RAM** (2GB on Linux) and **2GB Storage**.
*   **Portable Model Support:** Implemented "Smart Path Detection" to load loose weight files from model roots.
*   **Guided First-Run:** Implemented a multi-step Login Gate that detects missing databases and guides the user through automatic creation and schema initialization.
*   **Local Mode (Zero Setup):** Implemented `sqlite-vec` backend to allow instant use without PostgreSQL installation.
*   **China Connectivity Optimization:** Automated **Tsinghua** and **hf-mirror** support in `launcher.py` and `clip_processor.py`. Uses advanced region detection (requiring BOTH Chinese locale and UTC+8 timezone) to ensure international Chinese users aren't mistakenly routed to slower mirrors. Verified 30MB/s+ download speeds from international locations.
*   **Layout Optimization:** Fixed overlapping UI in Image Details using dynamic column ratios (`[2, 1]`) and container-aware scaling.
*   **Dynamic Versioning:** Centralized version control in `config.json`.
