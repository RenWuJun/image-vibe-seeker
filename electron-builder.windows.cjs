// Unsigned candidate builds. Configure trusted signing before public distribution.
module.exports = {
  appId: "com.imagevibeseeker.desktop",
  productName: "Image Vibe Seeker",
  asar: true,
  files: ["src/**/*", "!src/**/__pycache__/**", "package.json", "LICENSE", "NOTICE"],
  asarUnpack: ["src/embedding_worker.py", "src/image_formats.py", "src/image-formats.json", "src/format-preview-worker.cjs", "node_modules/@imagemagick/**/*", "node_modules/@img/**/*"],
  directories: {output: "dist"},
  npmRebuild: false,
  win: {
    target: [{target: "nsis", arch: ["x64"]}],
    signExecutable: false
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    include: "build/windows/installer.nsh",
    installerLanguages: ["en_US", "zh_CN", "es_ES", "ja_JP", "fr_FR", "de_DE", "ru_RU", "ko_KR"],
    uninstallDisplayName: "${productName}",
    deleteAppDataOnUninstall: false
  },
  artifactName: "Image-Vibe-Seeker-${version}-${arch}-windows-unsigned.${ext}"
};
