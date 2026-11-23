const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { SearchImages } = require('../src/search-images.cjs');

test('selected search images return previews and opaque tokens; arbitrary paths are not query tokens', async () => {
  const images = new SearchImages();
  for (const name of ['red.png', 'red.heic', 'red.avif', 'red.tiff']) {
    const file = path.join(__dirname, 'fixtures/image-formats', name);
    const selected = await images.add(file);
    assert.equal(selected.name, name);
    assert.match(selected.thumbnail, /^data:image\/png;base64,/);
    assert.equal(selected.path, undefined);
    assert.equal(await images.resolve(selected.id), await fs.realpath(file));
    assert.equal((await images.add(file)).id, selected.id);
    await assert.rejects(images.resolve(file), /Choose the reference image again/);
  }
});

test('invalid selections and files removed after selection fail without accepting fake image data', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ivs-search-images-'));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  const images = new SearchImages();
  await assert.rejects(images.add(''), /supported image/);
  await assert.rejects(images.add('notes.md'), /supported image/);
  const file = path.join(root, 'image.png');
  await fs.writeFile(file, 'not an image');
  await assert.rejects(images.add(file));
  await fs.copyFile(path.join(__dirname, 'fixtures/image-formats/red.png'), file);
  const selected = await images.add(file);
  await fs.rm(file);
  await assert.rejects(images.resolve(selected.id));
});
