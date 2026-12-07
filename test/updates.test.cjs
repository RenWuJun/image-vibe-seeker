const test = require('node:test'), assert = require('node:assert/strict');
const {selectRelease, UpdateChecker, compatibleAsset, trustedDownload} = require('../src/updates.cjs');
const base = 'https://github.com/RenWuJun/image-vibe-seeker/releases/download/v0.9.0/';
const asset = name => ({name, state:'uploaded', browser_download_url:base + name});
const release = (tag_name, ...names) => ({tag_name, assets:names.map(asset)});
const target = {platform:'darwin', arch:'arm64', currentVersion:'0.8.0'};
test('default release request and download validation use the renamed repository', async t => {
  const https = require('node:https'), {EventEmitter} = require('node:events');
  const requests = [];
  t.mock.method(https, 'get', (url, options, receive) => {
    requests.push(url);
    const request = new EventEmitter();
    queueMicrotask(() => {
      const response = new EventEmitter();
      response.statusCode = 200;
      receive(response);
      response.emit('data', Buffer.from(JSON.stringify([
        release('v0.9.0', 'Image-Vibe-Seeker-0.9.0-arm64.dmg'),
      ])));
      response.emit('end');
      request.emit('close');
    });
    return request;
  });
  const result = await new UpdateChecker(target).check();
  assert.deepEqual(requests, ['https://api.github.com/repos/RenWuJun/image-vibe-seeker/releases?per_page=100&page=1']);
  assert.equal(result.status, 'available');
  assert.equal(result.download, base + 'Image-Vibe-Seeker-0.9.0-arm64.dmg');
});
test('release selection compares numeric versions and ignores drafts, prereleases and source-only assets', () => {
  const releases = [
    release('v0.9.0', 'Image-Vibe-Seeker-0.9.0-arm64.dmg'),
    release('v0.10.0', 'Image-Vibe-Seeker-0.10.0-arm64.dmg'),
    {...release('v1.0.0', 'Image-Vibe-Seeker-1.0.0-arm64.dmg'), draft:true},
    {...release('v2.0.0', 'Image-Vibe-Seeker-2.0.0-arm64.dmg'), prerelease:true},
    release('v3.0.0-beta.1', 'Image-Vibe-Seeker-3.0.0-arm64.dmg'),
    release('v4.0.0', 'source.zip'),
  ];
  assert.equal(selectRelease(releases,target).version,'0.10.0');
  assert.equal(selectRelease([release('v0.7.0')],target).status,'no-package');
  assert.equal(selectRelease([release('v0.9.0')],target).status,'unavailable');
  assert.equal(selectRelease([releases[0]],{...target,currentVersion:'0.10.0'}).status,'current');
});
test('package selection requires the correct OS and explicit CPU architecture', () => {
  const cases = [
    ['darwin','arm64',false,'Image-Vibe-Seeker-0.9.0-arm64-local.dmg',true],
    ['darwin','x64',false,'Image-Vibe-Seeker-0.9.0-universal.dmg',true],
    ['darwin','arm64',false,'Image-Vibe-Seeker-0.9.0-x64.dmg',false],
    ['win32','x64',false,'Image-Vibe-Seeker-0.9.0-x64.exe',true],
    ['win32','arm64',false,'Image-Vibe-Seeker-0.9.0-x64.exe',false],
    ['linux','x64',false,'Image-Vibe-Seeker-0.9.0-x64-linux.AppImage',true],
    ['linux','arm64',true,'Image-Vibe-Seeker-0.9.0-arm64.deb',true],
    ['linux','x64',false,'Image-Vibe-Seeker-0.9.0-amd64.deb',false],
    ['linux','x64',true,'Image-Vibe-Seeker-0.9.0-amd64.deb',true],
    ['linux','x64',true,'Image-Vibe-Seeker-0.9.0-x86_64.AppImage',true],
    ['darwin','arm64',false,'Image-Vibe-Seeker-0.9.0.dmg',false],
    ['linux','x64',true,'unrelated-0.9.0-x64.deb',false],
    ['darwin','arm64',false,'Image-Vibe-Seeker-0.9.0-arm64.exe',false],
  ];
  for(const [platform,arch,debian,name,expected] of cases) assert.equal(compatibleAsset(asset(name),platform,arch,debian),expected,name);
  assert.equal(compatibleAsset({...asset(cases[0][3]),state:'new'},'darwin','arm64',false),false);
});
test('download links must belong to this repository on HTTPS GitHub', () => {
  for(const url of ['file:///tmp/test','https://evil.test/file','https://github.com/other/repo/releases/download/v1/file','https://github.com.evil.test/RenWuJun/image-vibe-seeker/releases/download/file','https://user@github.com/RenWuJun/image-vibe-seeker/releases/download/file']) {
    assert.equal(trustedDownload(url),false,url);
    assert.equal(compatibleAsset({...asset('Image-Vibe-Seeker-0.9.0-arm64.dmg'),browser_download_url:url},'darwin','arm64'),false);
  }
  assert.equal(trustedDownload(base+'Image-Vibe-Seeker-0.9.0-arm64.dmg'),true);
});
test('concurrent checks share one request and do not expose stale downloads while checking or after failure', async () => {
  let resolve, calls = 0;
  const states = [];
  const checker = new UpdateChecker({...target, request:() => {calls++; return new Promise(r=>{resolve=r;});}, notify:s=>states.push(s.status)});
  const first = checker.check(), second = checker.check();
  assert.equal(first,second); assert.equal(calls,1); assert.equal(checker.snapshot().status,'checking');
  resolve([release('v0.9.0','Image-Vibe-Seeker-0.9.0-arm64.dmg')]);
  assert.equal((await first).status,'available');
  assert.deepEqual(states,['checking','available']);
  checker.request = async () => {throw Object.assign(new Error(),{status:429});};
  assert.equal((await checker.check()).reason,'rate-limit');
  assert.equal(checker.snapshot().download,undefined);
  checker.request = async () => {throw new Error();};
  assert.equal((await checker.check()).reason,'network');
  checker.request = async () => [];
  assert.equal((await checker.check()).status,'no-package');
});
test('checks paginate and treat malformed or truncated listings as errors', async () => {
  const pages = [];
  const checker = new UpdateChecker({...target, request:async page => {
    pages.push(page); return page === 1 ? Array.from({length:100},()=>release('v0.7.0')) : [release('v0.9.0','Image-Vibe-Seeker-0.9.0-arm64.dmg')];
  }});
  assert.equal((await checker.check()).status,'available'); assert.deepEqual(pages,[1,2]);
  checker.request = async () => ({message:'bad response'});
  assert.equal((await checker.check()).status,'error');
  checker.request = async () => Array.from({length:100},()=>release('v0.7.0'));
  assert.equal((await checker.check()).status,'error');
});
test('startup check preference defaults on, persists, validates, and rolls back a failed save', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const {BackendManager} = require('../src/backend-manager.cjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'ivs-updates-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const options = {detectHardware:async()=>({vendor:'cpu',description:'fixture'})};
  const manager = new BackendManager(root,()=>{},options); await manager.init();
  assert.equal(manager.state.autoCheckUpdates,true);
  await manager.setAutoCheckUpdates(false);
  const restored = new BackendManager(root,()=>{},options); await restored.init();
  assert.equal(restored.state.autoCheckUpdates,false);
  await assert.rejects(restored.setAutoCheckUpdates('true'),/boolean/);
  restored.save = async()=>{throw new Error('disk full');};
  await assert.rejects(restored.setAutoCheckUpdates(true),/disk full/);
  assert.equal(restored.state.autoCheckUpdates,false);
});
