const path = require("node:path");
const metadata = path.join(__dirname, "build/linux");

module.exports = {
  appId: "com.imagevibeseeker.desktop",
  productName: "Image Vibe Seeker",
  asar: true,
  extraMetadata: {desktopName: "image-vibe-seeker.desktop"},
  files: ["src/**/*", "!src/**/__pycache__/**", "package.json", "LICENSE", "NOTICE"],
  // Native Sharp binaries load sibling libvips shared libraries from disk.
  asarUnpack: ["src/embedding_worker.py", "src/image_formats.py", "src/image-formats.json", "src/format-preview-worker.cjs", "node_modules/@imagemagick/**/*", "node_modules/@img/**/*"],
  // Override electron-builder's AppRun, which otherwise adds --no-sandbox
  // automatically when Ubuntu restricts user namespaces.
  extraFiles: [
    {from: "build/linux-AppRun", to: "AppRun"},
    {from: "build/linux/metainfo", to: "usr/share/metainfo"},
    {from: "build/linux/doc", to: "usr/share/doc/image-vibe-seeker-desktop"}
  ],
  appImage: {executableArgs: []},
  deb: {
    packageCategory: "graphics",
    fpm: [
      // Electron uses gio to move files to the desktop Trash.
      "--depends", "libglib2.0-bin",
      `${path.join(metadata, "metainfo")}/=/usr/share/metainfo`,
      `${path.join(metadata, "doc")}/=/usr/share/doc/image-vibe-seeker-desktop`
    ]
  },
  directories: {output: "dist"},
  npmRebuild: false,
  linux: {
    syncDesktopName: true,
    maintainer: "Wujun Ren",
    vendor: "Wujun Ren",
    synopsis: "Browse, score and search image libraries by text or image",
    description: "Explore image collections with semantic text and image search, visual browsing, image rankings and sidecar-based scoring. Manage multiple libraries using SQLite or PostgreSQL with pgvector. Images stay in their library folders. Embedding models run locally after setup. The interface is available in eight languages. Embedding setup prepares Python automatically; model weights and runtimes are downloaded separately.",
    executableName: "image-vibe-seeker",
    category: "Graphics;Photography;Viewer;",
    desktop: {entry: {
      GenericName: "Image library browser",
      "GenericName[zh_CN]": "图像库浏览器",
      "GenericName[es]": "Explorador de bibliotecas de imágenes",
      "GenericName[ja]": "画像ライブラリブラウザー",
      "GenericName[fr]": "Explorateur de bibliothèques d’images",
      "GenericName[de]": "Bildbibliotheksbrowser",
      "GenericName[ru]": "Обозреватель библиотек изображений",
      "GenericName[ko]": "이미지 라이브러리 탐색기",
      Keywords: "images;photos;library;search;semantic;embeddings;scoring;",
      "X-AppStream-Id": "com.imagevibeseeker.desktop"
    }},
    target: [{target: "deb", arch: ["x64"]}, {target: "tar.gz", arch: ["x64"]}, {target: "AppImage", arch: ["x64"]}]
  },
  artifactName: "Image-Vibe-Seeker-${version}-${arch}-linux.${ext}"
};
