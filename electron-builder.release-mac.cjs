const local = require("./electron-builder.local.cjs");

// Sign the disk image here. Submit the finished DMG to notarytool before release.
module.exports = {
  ...local,
  directories: {output: "dist/macos-release"},
  forceCodeSigning: true,
  mac: {
    ...local.mac,
    identity: "Wujun Ren (U6MY542QKT)",
    entitlements: "build/entitlements.release.plist",
    entitlementsInherit: "build/entitlements.release.plist"
  },
  dmg: {sign: true, writeUpdateInfo: false},
  artifactName: "Image-Vibe-Seeker-${version}-${arch}.dmg"
};
