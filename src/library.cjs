const fs = require('node:fs/promises');
const path = require('node:path');
const { isImage } = require('./image-formats.cjs');
async function scanFolder(root, { signal, onProgress = () => {}, limit = 5000 } = {}) {
  const items = [], warnings = [];
  const folders = [root];
  let truncated = false;
  outer: while (folders.length && !signal?.aborted) {
    const folder = folders.pop();
    let entries;
    try { entries = await fs.readdir(folder, { withFileTypes: true }); }
    catch { warnings.push(path.relative(root, folder) || '.'); continue; }
    for (const entry of entries) {
      if (signal?.aborted) break outer;
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) folders.push(file);
      else if (entry.isFile() && isImage(entry.name)) {
        if (items.length >= limit) { truncated = true; break outer; }
        try {
          const stat = await fs.stat(file);
          items.push({ id: String(items.length), name: entry.name, relativePath: path.relative(root, file),
            path: file, bytes: stat.size, modified: stat.mtimeMs, format: path.extname(file).slice(1).toUpperCase() });
        } catch { warnings.push(path.relative(root, file)); }
      }
    }
    onProgress(items.length);
  }
  return { items, warnings, truncated, cancelled: Boolean(signal?.aborted) };
}
module.exports = { scanFolder };
