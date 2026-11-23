const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { BackendManager } = require('../src/backend-manager.cjs');
const { Features } = require('../src/features.cjs');
const { resetApplicationData, validateReset } = require('../src/app-reset.cjs');

async function fixture(t) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ivs-reset-')));
  t.after(() => fs.rm(base, {recursive:true, force:true}));
  const root = path.join(base, 'desktop'), folder = path.join(base, 'images');
  await fs.mkdir(folder);
  const options = { detectHardware: async () => ({vendor:'cpu', description:'fixture'}) };
  const manager = new BackendManager(root, () => {}, options);
  await manager.init();
  const features = new Features(manager);
  await features.init();
  await features.add({folder, name:'Keep library', modelId:'mobileclip2-s0'});
  const database = features.profile.database;
  await fs.writeFile(path.join(folder, 'image.png'), 'keep image');
  await fs.writeFile(path.join(folder, 'image.md'), 'keep sidecar');
  manager.state.setupComplete = true;
  manager.state.uiScale = 1.5;
  await manager.save();
  await fs.mkdir(path.join(root, 'models'));
  await fs.writeFile(path.join(root, 'models', 'weights.bin'), 'fixture');
  return {base,root,folder,manager,features,database,options};
}

test('reset bins only application data and next startup has fresh defaults and no connections', async t => {
  const f = await fixture(t);
  const original = await fs.readFile(f.database);
  const bin = path.join(f.base, 'bin');
  let restarts = 0, release;
  f.manager.writeChain = new Promise(resolve => { release = resolve; });
  const reset = resetApplicationData({...f, trash: async file => {
    assert.equal(file, f.root);
    await fs.rename(file, bin);
  }, restart: () => { restarts++; }});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(restarts, 0);
  await fs.access(f.root);
  release();
  await reset;
  assert.equal(restarts, 1);
  await assert.rejects(fs.access(f.root), {code:'ENOENT'});
  await fs.access(path.join(bin, 'models', 'weights.bin'));
  assert.deepEqual(await fs.readFile(f.database), original);
  assert.equal(await fs.readFile(path.join(f.folder, 'image.png'), 'utf8'), 'keep image');
  assert.equal(await fs.readFile(path.join(f.folder, 'image.md'), 'utf8'), 'keep sidecar');
  const fresh = new BackendManager(f.root, () => {}, f.options);
  await fresh.init();
  const libraries = new Features(fresh); await libraries.init();
  assert.equal(fresh.state.setupComplete, false);
  assert.equal(fresh.state.uiScale, 1);
  assert.deepEqual(fresh.state.installed, {});
  assert.deepEqual(fresh.state.downloaded, {});
  assert.deepEqual(libraries.settings.profiles, []);
});

test('failed bin operation preserves state and does not restart', async t => {
  const f = await fixture(t); let restarted = false;
  await assert.rejects(resetApplicationData({...f, trash: async () => {throw new Error('Bin failed');}, restart: () => {restarted=true;}}), /Bin failed/);
  assert.equal(restarted, false);
  await fs.access(path.join(f.root, 'settings.json'));
  await fs.access(f.database);
});

test('reset stops for active tasks and overlapping library folders', async t => {
  const f = await fixture(t);
  f.manager.job = {running:true};
  await assert.rejects(resetApplicationData({...f,trash:()=>assert.fail('must not bin'),restart:()=>assert.fail('must not restart')}), /current task/);
  f.manager.job = null;
  for (const folder of [f.root, f.base, path.join(f.root, 'library')])
    await assert.rejects(validateReset(f.root, [{folder}]), /overlaps a library/);
  await fs.symlink(f.root, path.join(f.base, 'alias'));
  await assert.rejects(validateReset(f.root, [{folder:path.join(f.base, 'alias')}]), /overlaps a library/);
  await assert.rejects(validateReset(path.join(f.base,'alias'), []), /regular folder/);
});
