# Portable library paths

Implemented in the v0.8.0 Electron preview on 2026-11-13. SQLite and PostgreSQL use the same storage contract. Each desktop chooses its own local image folder; connecting, switching or changing that folder never rewrites shared image paths.

## Database contract

- `images.file_path` and `nearest_path_1` through `nearest_path_10` contain library-relative paths, such as `portraits/session-01/photo.jpg`. `/` is the separator on every platform.
- `ivs_library_metadata` stores `pathFormat=library-relative-posix-v1`, a persistent `libraryId`, `folder=.`, `modelId`, and `weightIdentity`. `.` denotes the library root. For SQLite this is always the database's containing directory. For PostgreSQL it is the locally selected image folder.
- Native absolute roots and database connection locations stay in each machine's desktop settings/profiles. SQLite setup detects library databases inside the selected local root and offers Use existing or Create new. PostgreSQL setup can reuse a known local mapping or let the user select a folder. Neither copies an absolute root out of a shared database.
- Names retain case, spaces and Unicode spelling. Paths are not URL-encoded, case-folded or Unicode-normalized. Empty paths, absolute/drive paths, empty/dot/parent segments, NUL and backslashes are invalid. A literal POSIX backslash in a filename is rejected, not silently converted into a folder separator. Windows-incompatible filename components are rejected when resolving on Windows.

`src/library-paths.cjs` owns conversion and validation. Use `fromLocal(root, nativeFile)` at a filesystem-to-database boundary and `toLocal(root, portablePath)` in the other direction. `Features.safe()` resolves the local filename and checks real filesystem containment before accessing/changing images; it rejects escaping symlinks and symbolic-link images. Never hand a stored relative path directly to filesystem, thumbnail, sidecar, shell or Python image APIs.

## Embedding cache

Demo mode creates the library database at `<library-root>/<id>.sqlite`. Include that file with the library when synchronizing between computers. Root-level storage is mandatory for SQLite creation, linking, access and deletion; databases in a separate folder or nested under the configured root are rejected, as are database-file symlinks. Setup detects regular root-level `.sqlite`, `.sqlite3` and `.db` library databases and defaults to Use existing; the choices stay hidden when none is found. With several candidates, a custom dropdown selects the file. Create new explicitly replaces that file after the app’s bin confirmation: the old file goes to the bin, and a fresh database with a new library identity takes the same filename. Embeddings and scores are not copied. Images and sidecars are kept. Retries reuse the newly created database. Changing the image folder reruns detection. Maintenance root changes require that root to contain the same filename, library ID and current model, then update the local database path too. Root reconnection does not move files. Machine-local profiles, runtimes and the incremental cache below stay in application storage. No migration is added.

The machine-local `embeddings.sqlite` file now uses `library_embeddings(library_id, path, model, pretrained, modified_ns, size, dimension, embedding)`. Its `path` is portable; its namespace is the database's library ID rather than an absolute folder. `pretrained` continues to hold the weight fingerprint. Distinct databases using the same folder have distinct cache namespaces. The old absolute-path `embeddings` table, if present, is unused; no data is migrated from it. This runtime cache is not the user's shared library database and need not be synchronized.

The Python worker receives `--library-id` along with the native `--folder`. It uses native paths for opening files and portable paths for cache keys. Normal embedding keeps incremental size/mtime and weight-identity checks.

SQLite recognition is limited to regular files directly in the configured root. An outside/nested path or database-file symlink is reported as “SQLite database missing.”, just like an absent file, without opening that database. Maintenance hides the unrecognized path and disables model changes, recalculation and deletion while retaining Sync and embed, Remove connection and folder reconnection. No alternate-location fallback is attempted.

## Rebuild instead of migration

Every explicit embedding run (including Maintenance's **Sync and embed** and automatic embedding during Setup) validates the format marker and all stored image/neighbor paths. If incompatible:

1. Verify that the selected local root is accessible and the selected model matches database metadata.
2. In one database transaction, delete this library's image records, write the portable metadata, set `rebuildPending=1`, and assign a new `embeddingCacheGeneration`.
3. Invalidate local search results. Each computer compares the database generation with its machine-local `library_cache_generations` record. Clear only this library's cache once per new generation, recording the generation in the same cache transaction. Then embed missing/changed images and import portable records. The worker is not forced to discard successful batches again on retry.
4. Clear the persistent pending marker after successful embedding/import. An interrupted rebuild remains pending across restart, but retains successful cached batches for the next explicit run. Automatic cache recovery rejects pending rebuilds and mismatched cache generations. An older pending marker without a generation no longer discards existing matching cached embeddings. Sync retains its existing final missing-record pruning and conditional distance/density calculation.

There is no absolute-path migration or preservation of old image records. Database scores, tags, embeddings, predictions and neighbor metrics in the discarded records are lost; the app does not automatically restore sidecar metadata as part of this reset. Images and Markdown sidecars are untouched. Other libraries and their caches are unchanged. A valid library with unchanged files keeps normal incremental behavior.

Opening/linking a database alone does not clear incompatible records. File actions on invalid paths give a Sync and embed instruction. Model changes retain their existing, separate weight/dimension compatibility rules; a malformed SQLite file or unrelated schema corruption is not handled by this path-format rebuild.

## User-managed synchronization

Users finish syncing their files before syncing/embedding or performing other file actions. Missing-file cleanup retains its existing behavior. For synchronized SQLite libraries, users close the library and complete synchronization before opening it on another machine; simultaneous editing and merging independent database copies are unsupported. No sync-service monitoring, distributed locking or conflict-resolution workflow is added.

## Validation

Tests cover POSIX, Windows drive and UNC conversion; Unicode/case preservation; invalid paths and symlink containment; two independent desktop profiles sharing a database with different roots; unchanged records/metrics after local root changes; full rebuild and cache invalidation; interrupted rebuild/restart; transactional rollback; missing-root failures; and isolation from other libraries. Existing search, scoring, sidecar and deletion regression suites use portable database records. The Python cache test exercises forced re-embedding and weight isolation with inference stubs.

Validation on macOS: all 130 Node tests, JavaScript/Python syntax checks and the Python cache test pass. Electron setup, full desktop, custom-dialog and eight-language walkthroughs pass. The locally ad-hoc-signed Apple silicon package passes launch, portable record paths, thumbnails, scoring, language persistence and restart checks. The desktop test harness now focuses its window and scrolls the chart into view before native pointer input.

No live PostgreSQL or physical Windows/Linux desktop run was performed for this change. PostgreSQL shares the format/rebuild implementation; existing PostgreSQL SQL/transaction regression tests and simulated POSIX/Windows-drive/UNC path checks pass. Model inference in the cache test is stubbed; no models or user libraries were modified for testing. Logs and the source manifest are in `dist/portable-path-test/`.

### Incremental retry correction — 2026-11-13

Previously, `rebuildPending=1` cleared the entire library cache and passed `--force-reembed` on every retry, even after successful images had been saved. A single failed file or interrupted rebuild could therefore repeat inference after reopening the app. Pending completion and cache invalidation are now separate: reset generations invalidate stale vectors once per computer, while later retries reuse matching library/path/model/weight/size/mtime entries. Progress and notification Details distinguish newly embedded, unchanged, and failed images. Cache entries erased by earlier versions cannot be recovered from database vectors alone because those records do not carry the source-file freshness stamps.

Validation: 138 Node tests, syntax checks, fresh-process Python worker/cache tests (inference stubbed), and the Electron setup walkthrough pass. Regression cases cover failed rebuild/restart, existing pending markers, repeated resets, and a shared database reset observed from another local cache. No live PostgreSQL/GPU test was needed or performed; user libraries were inspected read-only and were not modified by tests.

A finished Sync and embed pass with individual failures now reports successful images in its main notification and failed entries in a separate notification. This presentation change does not clear `rebuildPending`; retries continue to reuse saved successful batches. Fatal worker/import failures still fail the task, and Setup keeps its existing retry behavior.

### Explicit recreation through Sync and embed

When SQLite is missing, Sync and embed creates a fresh database directly in the image root, with an exclusively claimed filename and new library ID. Model/weight identity and portable-path metadata are written before the profile is updated. The normal worker then embeds images into this new namespace. Completed work survives embedding failure and retry; reopening or ordinary reads never implicitly recreate a database. Outside files, other libraries, PostgreSQL databases and corrupt-but-present SQLite files are not replaced. Maintenance refreshes after sync completion or failure to show the resulting database location.
