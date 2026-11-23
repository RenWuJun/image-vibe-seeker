const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const sharp = require('sharp');
const { extensions, isImage } = require('../src/image-formats.cjs');
const { thumbnail, preview } = require('../src/thumbnail.cjs');
const { scanFolder } = require('../src/library.cjs');
const { isShared } = require('../src/metadata.cjs');
const fixtures = path.join(__dirname, 'fixtures/image-formats');
const bytes = url => Buffer.from(url.split(',')[1], 'base64');

for (const ext of extensions) test(`${ext}: real decoding, native aspect ratio and correct preview MIME`, async () => {
  const file = path.join(fixtures, `red.${ext}`);
  const before = await fs.readFile(file);
  const thumb = await thumbnail(file, 10);
  const { data, info } = await sharp(bytes(thumb)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [10, 5]);
  assert.ok(data[0] > 200 && data[1] < 60 && data[2] < 60, `${ext} must remain red`);
  const full = await preview(file);
  if (['jpg', 'jpeg', 'jpe', 'jfif'].includes(ext)) assert.match(full, /^data:image\/jpeg;/);
  const metadata = await sharp(bytes(full)).metadata();
  assert.deepEqual([metadata.width, metadata.height], [40, 20]);
  assert.deepEqual(await fs.readFile(file), before, 'original remains unchanged');
});

test('scanner and shared-sidecar protection accept every extension, including uppercase', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ivs-formats-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const ext of extensions) {
    assert.ok(isImage(`Image.${ext.toUpperCase()}`));
    const file = path.join(root, `image.${ext.toUpperCase()}`);
    await fs.copyFile(path.join(fixtures, `red.${ext}`), file);
  }
  await fs.writeFile(path.join(root, 'notes.md'), 'notes');
  assert.equal((await scanFolder(root)).items.length, extensions.length);
  // Same-stem TIFF/HEIC/etc must prevent one image deleting another's sidecar.
  for (const ext of extensions) {
    const dir = path.join(root, ext); await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, `same.${ext}`), 'fixture');
    assert.ok(await isShared(path.join(dir, 'same.unrecognized')));
  }
  assert.equal(isImage('notes.md'), false);
  assert.equal(isImage('photo.raw'), false);
});

test('animation and multipage thumbnails use first frame/page; HEIF uses primary image', async () => {
  for (const name of ['animated.gif', 'animated.webp', 'animated.avif', 'pages.tiff', 'primary.heic']) {
    const data = await sharp(bytes(await thumbnail(path.join(fixtures, name)))).removeAlpha().raw().toBuffer();
    assert.ok(data[0] > 200 && data[2] < 60, `${name}: expected the red frame`);
  }
});

test('TIFF and HEIC orientation is respected, and BMP variants preview', async () => {
  for (const name of ['rotated.tiff', 'rotated.heic']) {
    const info = await sharp(bytes(await thumbnail(path.join(fixtures, name)))).metadata();
    assert.deepEqual([info.width, info.height], [20, 40], name);
  }
  for (const name of ['mono.bmp', 'palette.bmp', 'rgba.bmp']) {
    const info = await sharp(bytes(await thumbnail(path.join(fixtures, name)))).metadata();
    assert.deepEqual([info.width, info.height], [40, 20], name);
  }
});

test('full TIFF preview is not reduced to the grid thumbnail size', async () => {
  const file = path.join(fixtures, 'large.tiff');
  assert.equal((await sharp(bytes(await thumbnail(file))).metadata()).width, 800);
  assert.equal((await sharp(bytes(await preview(file))).metadata()).width, 1000);
});

test('corrupt HEIC/BMP reject cleanly and the decoder handles the next image', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ivs-bad-format-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const ext of ['heic', 'bmp', 'tiff', 'avif']) {
    const file = path.join(root, `bad.${ext}`);
    await fs.writeFile(file, 'not an image');
    await assert.rejects(thumbnail(file));
  }
  assert.match(await thumbnail(path.join(fixtures, 'red.heic')), /^data:image\/png;/);
});
