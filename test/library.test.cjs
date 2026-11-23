const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { scanFolder } = require('../src/library.cjs');
test('scan only supported files, recurse, skip hidden files and symlinks', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ivs-scan-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'nested'));
  for (const name of ['one.JPG', 'note.md', '.secret.png', 'nested/two.webp']) await fs.writeFile(path.join(root, name), 'fixture');
  await fs.symlink(root, path.join(root, 'loop'));
  const result = await scanFolder(root);
  assert.deepEqual(result.items.map(item => item.name).sort(), ['one.JPG', 'two.webp']);
  assert.equal(result.items[0].bytes, 7);
  assert.equal(new Set(result.items.map(item => item.id)).size, 2);
  assert.equal(result.truncated, false);
  const limited = await scanFolder(root, { limit: 1 });
  assert.equal(limited.items.length, 1); assert.equal(limited.truncated, true);
});
test('cancellation returns without walking the folder', async () => {
  const result = await scanFolder('/not-a-real-folder', { signal: AbortSignal.abort() });
  assert.equal(result.cancelled, true); assert.equal(result.items.length, 0);
});
test('unreadable folders are reported', async () => {
  const result = await scanFolder(path.join(os.tmpdir(), 'ivs-does-not-exist-' + Date.now()));
  assert.equal(result.warnings.length, 1); assert.equal(result.items.length, 0);
});
