const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const paths = require("../src/library-paths.cjs");

test("one portable path resolves against independent macOS/Linux/Windows roots", () => {
  const relative = "旅行 2026/Portrait #1%.jpg";
  for (const [api, root] of [
    [path.posix, "/Users/alex/Images"],
    [path.posix, "/home/alex/Images"],
    [path.win32, "D:\\Pictures\\Library"],
    [path.win32, "\\\\server\\share\\Library"],
  ]) {
    const file = paths.toLocal(root, relative, api);
    assert.equal(paths.fromLocal(root, file, api), relative);
    assert.equal(file, api.join(root, "旅行 2026", "Portrait #1%.jpg"));
  }
  assert.equal(
    paths.fromLocal("/images", "/images/Case/é.jpg", path.posix),
    "Case/é.jpg",
  );
  assert.equal(
    paths.fromLocal("/images", "/images/Case/e\u0301.jpg", path.posix),
    "Case/e\u0301.jpg",
  );
});

test("absolute, ambiguous, traversal, backslash and empty paths cannot be resolved", () => {
  for (const value of [
    "",
    ".",
    "..",
    "/etc/passwd",
    "C:/a.jpg",
    "C:a.jpg",
    "\\\\server\\share\\a.jpg",
    "a\\b.jpg",
    "a//b.jpg",
    "a/./b.jpg",
    "a/../b.jpg",
    "../b.jpg",
    "a/",
    "a\0.jpg",
    null,
  ]) {
    assert.equal(paths.isPortable(value), false, String(value));
    assert.throws(
      () => paths.toLocal("/images", value, path.posix),
      /Sync and embed/,
    );
  }
  assert.throws(() =>
    paths.fromLocal("/images", "/images-other/a.jpg", path.posix),
  );
  assert.throws(() => paths.fromLocal("C:\\images", "D:\\a.jpg", path.win32));
  // A literal POSIX backslash must never silently become a directory separator.
  assert.throws(() =>
    paths.fromLocal("/images", "/images/a\\b.jpg", path.posix),
  );
});

test("Windows-incompatible names fail explicitly without rewriting filenames", () => {
  for (const value of [
    "folder/con.jpg",
    "folder/name?.jpg",
    "folder/last. /a.jpg",
    "folder/LPT1.jpg",
  ])
    assert.throws(
      () => paths.toLocal("D:\\Images", value, path.win32),
      /not supported on Windows/,
    );
  assert.equal(
    paths.toLocal("/images", "folder/name?.jpg", path.posix),
    "/images/folder/name?.jpg",
  );
});
