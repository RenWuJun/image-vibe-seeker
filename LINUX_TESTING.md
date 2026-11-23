# Linux / NVIDIA development testing

Updated 2026-11-12. This is an unreleased v0.8.0 preview, not a validated public installer.

## Build on Linux x64

Use Node 24+ and Python 3.11–3.14. Install dependencies on Linux; do not copy macOS `node_modules`.

```sh
npm ci
npm test
npm run check
npm run dist:linux
```

Outputs: `dist/Image-Vibe-Seeker-0.8.0-x64-linux.tar.gz` and `dist/Image-Vibe-Seeker-0.8.0-x86_64-linux.AppImage`. Python, model weights and inference dependencies are not bundled. Setup downloads a separate managed runtime and model. NVIDIA requires a compatible installed driver; the app does not install drivers or require a separately installed CUDA toolkit for its PyTorch wheels.

Linux/Windows x64 CUDA uses PyTorch 2.14.1 and torchvision 0.29.1 from the official cu130 index. CPU uses the CPU wheel index. Runtime verification executes a CUDA operation before declaring installation successful. The tested CUDA wheel includes sm_75 through sm_120 targets; this does not establish support for every NVIDIA card/driver. AMD acceleration remains disabled. Metal on Apple silicon keeps its existing installer.

## Actual validation

Ubuntu 26.04.1 x64, RTX 5090, NVIDIA driver 595.99.02, Python 3.14.4, Node 24.22.3 and Electron 45.2.1:

- 114 Node tests and syntax checks passed; macOS also passed all 114 tests and the Python weight-cache regression.
- Fresh CUDA and CPU managed installations succeeded. CUDA reported PyTorch 2.14.1+cu130, CUDA 13.0 and native sm_120 support; CPU reported 2.14.1+cpu.
- MobileCLIP 2 S0 downloaded and embedded three synthetic images into SQLite. Image and text search, distances/density and unchanged-sync skipping passed. CPU/CUDA image-vector dot product was 0.9999996519, maximum component difference 0.00013601. This is a small correctness test, not a benchmark.
- The same inference assertions passed using modules loaded from the packaged app's ASAR under Electron's Node runtime, including its unpacked Python worker.
- The packaged GUI passed first-run setup, SQLite, Sharp thumbnails, scoring, settings persistence and restart navigation in a temporary profile under Xvfb, subject to the sandbox exception below.

Normal unpacked launch **fails on this Ubuntu host**: restricted user namespaces and an unconfigured setuid helper prevent Chromium's sandbox from starting. The GUI test explicitly used `IVS_TEST_DISABLE_SANDBOX=1` only for its isolated, local fixture. The custom AppImage launcher explicitly preserves Chromium defaults; it replaces electron-builder’s automatic no-sandbox fallback and disables its desktop-entry no-sandbox argument. No global security policies were changed. Do not treat that test override as an end-user installation solution. Administrator-managed sandbox integration and normal launch must be validated before public distribution. Passwordless sudo is unavailable on this rig, so no privileged installation was attempted. AppImage payload extraction is verified; FUSE-mounted end-user launch is not qualified.

Windows, other GPUs, other models, live PostgreSQL, large-library performance and bundled-Python onboarding remain untested or unfinished. Default Electron branding is still used.

## Reproduce the checks

```sh
npm run test:packaged
# Optional: npm run test:packaged -- /absolute/path/to/extracted/application
# For an extracted AppImage, set IVS_TEST_APPIMAGE_LAUNCHER=1 to test AppRun.

# Explicitly opt in to real downloads and GPU use, after checking workloads:
node scripts/linux-cuda-validation.cjs /tmp/ivs-linux-cuda-validation/profile
```

The GPU script refuses to begin if NVIDIA compute jobs are already running. It creates only synthetic fixtures in the supplied disposable profile, downloads managed runtimes/model weights, and records validation JSON and dependency freezes there. Do not point it at an existing user profile. `IVS_VALIDATION_APP_ASAR` can select the packaged modules when this script is launched using `ELECTRON_RUN_AS_NODE=1` and the packaged executable.

The packaged smoke script uses temporary data and records `dist/packaged-test/{result.json,app.log,home.png}`. It does not perform model inference itself; the real-inference script is separate. Production builds exclude both test scripts.

Image-format expansion (2026-11-13): packages now include a WebAssembly decoder for BMP/HEIC previews and animated AVIF fallback, plus an unpacked Python format module and shared registry. Managed inference environments add `Pillow>=11.3.0` and `pillow-heif==1.8.1`; existing environments update just those codecs on their next inference task. `scripts/test-image-formats.py` exercises the actual codecs with stubbed inference. The packaged smoke also checks JPEG aliases, BMP, TIFF, AVIF and HEIC in Chromium. These additions were tested on macOS; rerun the checks on Linux and Windows before claiming platform validation. The historical Linux results above predate this change.

Permanent evidence and source snapshot for this run: `/Volumes/Vaults/Freelancer/HengHa_cpp/results/ivs-linux-cuda-20261112-01/`. Linux artifacts are also copied into this application's local `dist/` directory. Remote task directory: `/home/agents/ivs-linux-cuda-20261112-01`; no Maya environments, drivers, BIOS settings, existing builds or model packs were modified.

## Startup hardware checks (2026-11-13)

The desktop now refreshes driver inventory and runs a bounded device verification using each installed supported runtime at launch. A removed/unusable selected GPU or changed GPU identity produces a warning whose Select device action opens Maintenance's device selector. CPU can be selected or installed there; unavailable GPU choices are disabled. Check devices again supports recovery after reconnecting hardware or reinstalling drivers. Model weights and embeddings are preserved. AMD runtime installation remains unsupported.

Windows/Linux removal/replacement paths are covered by injected hardware/runtime regression tests; the actual worker probe was run on Apple Metal. These results do not replace live CUDA or Windows validation. See the startup hardware section in `../SETUP_DEV_ENV.md` for implementation details, timeouts and validation evidence.
