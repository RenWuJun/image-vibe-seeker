const path = require("node:path");

const FORMAT = "library-relative-posix-v1";
const INVALID =
  "This library has incompatible file paths. Run Sync and embed to rebuild its image records.";
const pathColumns = [
  "file_path",
  ...Array.from({ length: 10 }, (_, i) => `nearest_path_${i + 1}`),
];

function isPortable(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !/[\\\0]/.test(value) &&
    !/^[A-Za-z]:/.test(value) &&
    value.split("/").every((part) => part && part !== "." && part !== "..")
  );
}
function validate(value) {
  if (!isPortable(value)) throw new Error(INVALID);
  return value;
}
function fromLocal(root, file, paths = path) {
  if (!paths.isAbsolute(root) || !paths.isAbsolute(file))
    throw new Error(INVALID);
  return validate(paths.relative(root, file).split(paths.sep).join("/"));
}
function toLocal(root, portable, paths = path) {
  validate(portable);
  if (!paths.isAbsolute(root))
    throw new Error("Choose the library folder on this computer.");
  const parts = portable.split("/");
  if (
    paths.sep === "\\" &&
    parts.some(
      (part) =>
        /[<>:"|?*\x00-\x1f]|[ .]$/.test(part) ||
        /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(part),
    )
  )
    throw new Error("This filename is not supported on Windows.");
  return paths.join(root, ...parts);
}
module.exports = {
  FORMAT,
  INVALID,
  pathColumns,
  isPortable,
  validate,
  fromLocal,
  toLocal,
};
