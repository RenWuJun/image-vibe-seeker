const { createHash } = require("node:crypto");
const { createReadStream } = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");

// Do not cache by filename or timestamps: replacing weights must change identity.
async function weightIdentity(root, model) {
  for (const name of ["portable.safetensors", "portable.bin"]) {
    const file = path.join(root, "models", model.id, name);
    try { await fs.access(file); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return "sha256:" + hash.digest("hex");
  }
  return `catalog-v1:${model.model}:${model.pretrained}`;
}
module.exports = { weightIdentity };
