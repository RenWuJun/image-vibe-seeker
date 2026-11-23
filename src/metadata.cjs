const fs = require("node:fs/promises");
const path = require("node:path");
const YAML = require("yaml");
const { randomUUID } = require("node:crypto");
const iconv = require("iconv-lite");
const { isImage } = require('./image-formats.cjs');
function sidecar(file) {
  return file.slice(0, file.length - path.extname(file).length) + ".md";
}
async function read(file) {
  let bytes;
  try {
    if ((await fs.lstat(sidecar(file))).isSymbolicLink())
      throw new Error("Refusing to read a symbolic-link sidecar.");
    bytes = await fs.readFile(sidecar(file));
  } catch (e) {
    if (e.code === "ENOENT")
      return { document: new YAML.Document({}), body: "", missing: true };
    throw e;
  }
  let text;
  if (bytes[0] === 255 && bytes[1] === 254)
    text = iconv.decode(bytes, "utf16-le");
  else if (bytes[0] === 254 && bytes[1] === 255)
    text = iconv.decode(bytes, "utf16-be");
  else {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      text = iconv.decode(bytes, "gb18030");
      if (!iconv.encode(text, "gb18030").equals(bytes))
        text = iconv.decode(bytes, "windows-1252");
    }
  }
  text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const match = text.startsWith("---\n")
    ? text.match(/^---\n([\s\S]*?)^---[ \t]*(?:\n|$)/m)
    : null;
  if (text.startsWith("---\n") && !match)
    throw new Error("Unterminated YAML frontmatter; sidecar was not changed.");
  const document = YAML.parseDocument(match ? match[1] : "{}");
  if (document.errors.length)
    throw new Error(
      `Invalid YAML in ${sidecar(file)}: ${document.errors[0].message}`,
    );
  if (document.contents == null) document.contents = document.createNode({});
  if (!YAML.isMap(document.contents))
    throw new Error("Sidecar metadata must be a mapping.");
  return {
    document,
    body: match ? text.slice(match[0].length) : text,
    missing: false,
    normalized: Buffer.from(text, "utf8").equals(bytes),
  };
}
function tags(document) {
  const value = document.toJSON()?.tags;
  return (
    Array.isArray(value)
      ? value
      : typeof value === "string"
        ? value.split(",")
        : []
  )
    .filter((v) => v != null)
    .map((v) => String(v).trim())
    .filter(Boolean);
}
async function write(file, values, { create = true } = {}) {
  const target = sidecar(file);
  try {
    if ((await fs.lstat(target)).isSymbolicLink())
      throw new Error("Refusing to replace a symbolic-link sidecar.");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const data = await read(file);
  if (data.missing && !create) return null;
  const unchanged = Object.entries(values).every(
    ([key, value]) =>
      JSON.stringify(
        key === "tags" ? tags(data.document) : data.document.toJSON()?.[key],
      ) === JSON.stringify(value),
  );
  if (!data.missing && unchanged && data.normalized)
    return Math.floor((await fs.stat(target)).mtimeMs / 1000);
  for (const [key, value] of Object.entries(values))
    data.document.set(key, value);
  const temporary = target + `.ivs-${randomUUID()}.tmp`;
  try {
    await fs.writeFile(
      temporary,
      `---\n${String(data.document).trimEnd()}\n---\n${data.body}`,
      { flag: "wx" },
    );
    await fs.rename(temporary, target);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return Math.floor((await fs.stat(target)).mtimeMs / 1000);
}
function explicitScore(document) {
  const value = document.toJSON()?.score;
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}
async function isShared(file) {
  const parsed = path.parse(file);
  return (await fs.readdir(parsed.dir)).some(
    (name) =>
      name !== parsed.base &&
      path.parse(name).name === parsed.name &&
      isImage(name),
  );
}
module.exports = { read, write, tags, sidecar, explicitScore, isShared };
