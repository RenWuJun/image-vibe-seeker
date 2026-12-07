# Image Vibe Seeker

**English** | [简体中文](README_zh.md)

<p>
  <a href="docs/screenshots/home.png"><img src="docs/screenshots/home.png" alt="Home showing four libraries and the selected library’s distance distribution" width="48%"></a>
  <a href="docs/screenshots/turntable.png"><img src="docs/screenshots/turntable.png" alt="Turntable showing library images ranked from most isolated" width="48%"></a>
</p>

Image Vibe Seeker is an easy-to-use app that helps you view and analyze your massive, diverse image libraries from new perspectives, revealing the relationships between images in the libraries.

- **Image Leaderboard.** Rank images by how much they stand out or how closely they resemble others in your library. Interactive charts show how common those close matches are across the collection.
- **Vibe Search.** Pick an image from your library or drop in one from elsewhere to find the closest visual matches in your collection. You can also type a few words to find the images that match best.
- **Tagging with Obsidian.** Keep image notes in Markdown sidecar files you can edit in Image Vibe Seeker or Obsidian. Import scores from their YAML tags to filter your library by score, or predict scores for unrated images based on how you rated similar ones.
- **Free, private, open source.** Your images stay in their original folders, and image analysis runs on your computer. The app is easy to install and set up, with an intuitive interface for managing and navigating multiple large image libraries.

## What’s new in v0.8.0

### A new beginning

[![Watch the Image Vibe Seeker v0.8.0 promo on YouTube](https://i.ytimg.com/vi/k6imWvAiD_E/hqdefault.jpg)](https://youtu.be/k6imWvAiD_E)

I rebuilt Image Vibe Seeker in Electron to give it a more elegant interface and make it smoother and more reliable in everyday use. This release brings quality-of-life improvements throughout the app and lays the groundwork for features I’m excited to build next.

- **New first-time setup guide.** The guide walks you through choosing a library folder, comparing models, and selecting a device. It can then install the backend and model and start indexing your images.
- **Manage multiple libraries with tabs.** Switch libraries from Home or open a different library in each tab, so you can explore one collection without losing your place in another.
- **Notification center.** Track indexing progress, see which tasks need attention, and queue a sync for another library while the first one runs.
- **Eight interface languages.** Choose English, Simplified Chinese, Spanish, Japanese, French, German, Russian, or Korean.
- **An amazing in-app promo!** Yes, even the promo runs in real time.

## System Requirements

| Platform | Desktop package                                  | Image indexing                                                                         |
| -------- | ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| macOS    | Apple silicon, macOS 13 or later for the app     | Apple Metal or CPU                                                                     |
| Windows  | Windows 11 x64                                   | CPU, NVIDIA CUDA, or DirectML on AMD and Intel GPUs with compatible DirectX 12 drivers |
| Linux    | x64 desktop with glibc, such as Ubuntu or Debian | CPU, or NVIDIA CUDA with a compatible driver                                           |

**Memory for indexing** *(estimated, batch size 1)*

- **1–2 GB** for the default model, MobileCLIP 2 S0.
- **10–16 GB** for the largest model, SigLIP 2 Giant.

CPU indexing uses system RAM. Dedicated GPUs use VRAM. Apple silicon uses unified memory.

**Storage.** At least **3 GB** of free disk space.

## Get started

There are two ways to use Image Vibe Seeker.

- [Install the desktop app](#install-the-desktop-app)
- [Run from source](#run-from-source)

### Install the desktop app

Look for the v0.8.0 assets on the [GitHub Releases page](https://github.com/RenWuJun/image-vibe-seeker/releases). Setup prepares Python automatically the first time you install an embedding backend.

- **macOS (Apple silicon):** Open the signed and notarized `Image-Vibe-Seeker-0.8.0-arm64.dmg`, then drag Image Vibe Seeker into Applications.
- **Windows x64:** Choose the installer ending in `windows-unsigned.exe`. Select **Only for me** (the default) or **Anyone who uses this computer** (requires administrator permission), then choose the install folder. On the completion screen, choose whether to create a desktop shortcut, then select **Open Image Vibe Seeker** or **Exit**. To uninstall, go to **Settings → Apps → Installed apps → Image Vibe Seeker**. SmartScreen may show an unrecognized-app warning. Windows 11 Smart App Control or a managed-device policy may block the installer.
- **Linux x64:** Choose the `.deb` for Ubuntu or Debian. The other package formats are `.AppImage` and `.tar.gz`.

### Run from source

Download the Electron source using **Code → Download ZIP** on the repository page for this version. Extract the whole ZIP into a folder you plan to keep, then open the launcher inside it.

| Your computer                      | Start Image Vibe Seeker                                                          |
| ---------------------------------- | -------------------------------------------------------------------------------- |
| Mac                                | Double-click `Start Image Vibe Seeker.command`. Indexing requires Apple silicon. |
| Windows x64                        | Double-click `Start Image Vibe Seeker.cmd`.                                      |
| Linux x64 desktop (such as Ubuntu) | In the extracted folder, run `sh start-image-vibe-seeker.sh`.                    |

The launcher downloads its own Node.js and Python on the first run. Keep its terminal open while using the app. Next time, open the same launcher to reuse the installation.

### Set up your first library

1. Choose your language on the welcome screen. Select or drag in the folder that already holds your images.
2. Choose **Demo mode** for a local library. It saves a SQLite database in the image folder with no server setup. For **Advanced mode**, connect to a PostgreSQL server with pgvector installed. To add pgvector to your server, follow the [pgvector installation guide](https://github.com/pgvector/pgvector#installation).
3. Pick an embedding model and check the selected device. Leave automatic embedding and distance calculation enabled, then start setup. The app downloads the model and backend, indexes the images, and calculates how similar they are.
4. When setup finishes, open **Image Turntable** to find the images that stand out, or try **Vibe Search** with a few words or a reference image.

## Community

Join our [Discord Server](https://discord.gg/Z9dC7TmuHe) to share your vibes, report bugs, or get help with setup!

[![Support Image Vibe Seeker on GitHub Sponsors](docs/badges/github-sponsors.svg)](https://github.com/sponsors/RenWuJun) [![Support Image Vibe Seeker on Buy Me a Coffee](docs/badges/buy-me-a-coffee.svg)](https://buymeacoffee.com/wujunren)

## Development

After preparing the source environment, use its Node/npm runtime or a compatible system installation:

```sh
npm ci
npm start
npm test
npm run check
```

By Wujun Ren (任无君). Licensed under [Apache License 2.0](LICENSE); see [NOTICE](NOTICE) for attribution.
