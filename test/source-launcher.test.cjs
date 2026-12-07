const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {dependencyFingerprint, prepareDependencies, acquireLock, run, hashFile, download} = require('../scripts/start-source.cjs');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ivs source 空格-'));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  await fs.writeFile(path.join(root, 'package.json'), '{"name":"fixture"}');
  await fs.writeFile(path.join(root, 'package-lock.json'), '{"lockfileVersion":3}');
  return {root, runtime:root, env:process.env};
}
test('source launch reuses verified dependencies and reinstalls when lockfile changes', async t => {
  const f = await fixture(t);
  let installs = 0, ready = false;
  const execute = async (command, args, options) => {
    assert.equal(command, process.execPath);
    assert.ok(args.includes('ci'));
    assert.ok(args.includes('--include=dev'));
    assert.equal(options.cwd, f.root);
    installs++; ready = true;
  };
  const options = {...f, execute, healthy:async()=>ready};
  assert.equal(await prepareDependencies(options), true);
  assert.equal(await prepareDependencies(options), false);
  assert.equal(installs, 1);
  const before = await dependencyFingerprint(f.root);
  await fs.appendFile(path.join(f.root,'package-lock.json'),'\n');
  assert.notEqual(await dependencyFingerprint(f.root),before);
  assert.equal(await prepareDependencies(options), true);
  assert.equal(installs, 2);
  ready = false;
  assert.equal(await prepareDependencies(options), true);
  assert.equal(installs, 3);
});
test('failed dependency preparation never leaves a success marker and can be retried', async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.runtime, 'dependencies.json'), '{}');
  await assert.rejects(prepareDependencies({...f, execute:async()=>{throw new Error('network disconnected');}, healthy:async()=>false}), /disconnected/);
  await assert.rejects(fs.access(path.join(f.runtime,'dependencies.json')));
  await assert.rejects(prepareDependencies({...f, execute:async()=>{}, healthy:async()=>false}), /verification/);
  await assert.rejects(fs.access(path.join(f.runtime,'dependencies.json')));
  assert.equal(await prepareDependencies({...f, execute:async()=>{}, healthy:async()=>true}), true);
});
test('concurrent launch is rejected, released lock can be reacquired', async t => {
  const f = await fixture(t);
  const release = await acquireLock(f.runtime);
  await assert.rejects(acquireLock(f.runtime), /already running/);
  await release();
  await (await acquireLock(f.runtime))();
});
test('a crashed launcher lock is recovered without touching runtime files', async t => {
  const f = await fixture(t);
  const deadPid = await run(process.execPath, ['-e','process.stdout.write(String(process.pid))'], {capture:true});
  await fs.writeFile(path.join(f.runtime,'launcher.lock'), deadPid);
  await (await acquireLock(f.runtime))();
  await fs.writeFile(path.join(f.runtime,'launcher.lock'), '');
  await assert.rejects(acquireLock(f.runtime), /starting/);
  const past = new Date(Date.now()-60_000);
  await fs.utimes(path.join(f.runtime,'launcher.lock'),past,past);
  await (await acquireLock(f.runtime))();
  assert.ok(await fs.readFile(path.join(f.root,'package.json')));
});
test('child process arguments and paths with spaces are passed literally', async t => {
  const f = await fixture(t);
  const value = 'space 空格 $HOME `echo unexpected` & test';
  assert.equal(await run(process.execPath, ['-e','process.stdout.write(process.argv[1])',value], {cwd:f.root,capture:true}), value);
  await assert.rejects(run(process.execPath, ['-e','process.exit(7)'], {capture:true}), /7/);
});
test('pinned runtime downloads all have SHA-256 digests and matching platform coverage', async () => {
  const manifest = require('../src/source-runtime.json');
  const lines = (await fs.readFile(path.join(__dirname,'../scripts/source-node.tsv'),'utf8')).trim().split('\n');
  for (const line of lines) {
    const [platform, arch, version, archive, digest] = line.split(/\s+/);
    assert.match(digest,/^[a-f0-9]{64}$/);
    assert.ok(archive.includes(version));
    assert.match(manifest.targets[`${platform}-${arch}`].sha256,/^[a-f0-9]{64}$/);
  }
  assert.equal(lines.length, Object.keys(manifest.targets).length);
});
test('download checksum uses the bytes on disk', async t => {
  const f = await fixture(t);
  const file = path.join(f.root,'bytes');
  await fs.writeFile(file,'abc');
  assert.equal(await hashFile(file),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
test('runtime downloads retry corruption, require HTTPS, and reject persistent bad checksums', async t => {
  const f = await fixture(t);
  const url='https://example.invalid/runtime';
  const digest='ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  let requests=0;
  const original=global.fetch;
  t.after(()=>{global.fetch=original;});
  global.fetch=async()=>{
    requests++;
    return {ok:true,url,body:new Response(requests===1?'corrupt':'abc').body};
  };
  const file=path.join(f.root,'archive');
  await download(url,file,digest);
  assert.equal(requests,2);
  assert.equal(await fs.readFile(file,'utf8'),'abc');
  await assert.rejects(download('http://example.invalid/runtime',file,digest),/HTTPS/);
  global.fetch=async()=>({ok:true,url,body:new Response('corrupt').body});
  await assert.rejects(download(url,file,digest),/checksum mismatch/);
});
