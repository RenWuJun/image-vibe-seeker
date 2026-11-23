const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isImage } = require('./image-formats.cjs');
const { thumbnail } = require('./thumbnail.cjs');

// Only files explicitly picked or dropped in this session may be queried.
// The renderer keeps an opaque token, not an arbitrary worker file path.
class SearchImages {
  constructor() { this.files = new Map(); }
  async add(file) {
    if (typeof file !== 'string' || !isImage(file)) throw new Error('Choose a supported image file.');
    const resolved = await fs.realpath(file);
    if (!(await fs.stat(resolved)).isFile()) throw new Error('Choose a supported image file.');
    const preview = await thumbnail(resolved, 240);
    let id = [...this.files].find(([, value]) => value === resolved)?.[0];
    if (!id) { id = randomUUID(); this.files.set(id, resolved); }
    return { id, name: path.basename(file), thumbnail: preview };
  }
  async resolve(id) {
    const file = this.files.get(id);
    if (!file) throw new Error('Choose the reference image again.');
    if (!(await fs.stat(file)).isFile()) throw new Error('Choose the reference image again.');
    return file;
  }
}
module.exports = { SearchImages };
