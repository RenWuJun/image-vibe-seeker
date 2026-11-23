// Local testing only: ad-hoc signed, not notarized or suitable for public release.
module.exports = {
  appId: "com.imagevibeseeker.desktop",
  productName: "Image Vibe Seeker",
  asar: true,
  files: ["src/**/*", "!src/**/__pycache__/**", "package.json", "LICENSE", "NOTICE"],
  asarUnpack: ["src/embedding_worker.py", "src/image_formats.py", "src/image-formats.json", "src/format-preview-worker.cjs", "node_modules/@imagemagick/**/*"],
  directories: {output: "dist"},
  npmRebuild: false,
  mac: {
    target: [{target: "dmg", arch: ["arm64"]}],
    category: "public.app-category.photography",
    identity: "-",
    notarize: false,
    hardenedRuntime: true,
    entitlements: "build/entitlements.local.plist",
    entitlementsInherit: "build/entitlements.local.plist"
  },
  artifactName: "Image-Vibe-Seeker-${version}-${arch}-local.${ext}"
};
