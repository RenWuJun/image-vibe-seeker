const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { BackendManager } = require('../src/backend-manager.cjs');
const { detectedVendor } = require('../src/catalog.cjs');
async function fixture(t, run) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ivs-backend-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const calls = [];
  const manager = new BackendManager(path.join(root, 'state'), () => {}, {
    trash: async file => { await fs.mkdir(path.join(root,'bin'),{recursive:true});await fs.rename(file,path.join(root,'bin',Date.now()+'-'+path.basename(file))); },
    platform: 'darwin', arch: 'arm64', verifyRuntime:async()=>({version:'fixture'}), findPython: async () => '/fake/python',
    run: async (command, args, options = {}) => {
      calls.push({ command, args });
      if (run) await run(command, args, options, manager);
      if (args[1] === 'venv') {
        await fs.mkdir(path.join(args[2], 'bin'), { recursive: true });
        await fs.writeFile(path.join(args[2], 'bin', 'python'), 'fixture');
      }
      if (args.includes('verify')) options.onEvent?.({ version: 'test-runtime' });
      return '';
    }
  });
  await manager.init();
  let folder = path.join(root, 'images'); await fs.mkdir(folder); await fs.writeFile(path.join(folder, 'keep.txt'), 'original');
  folder = await manager.allowFolder(folder);
  const input = { folder, modelId: 'mobileclip2-s0', vendor: 'auto', autoEmbed: true };
  return { manager, root, folder, calls, input };
}
test('hardware detection identifies vendors and falls back to architecture/CPU', () => {
  assert.equal(detectedVendor([{ sppci_model: 'NVIDIA RTX' }], 'win32', 'x64'), 'nvidia');
  assert.equal(detectedVendor([{ sppci_model: 'AMD Radeon' }], 'linux', 'x64'), 'amd');
  assert.equal(detectedVendor([], 'darwin', 'arm64'), 'apple');
  assert.equal(detectedVendor([], 'linux', 'x64'), 'cpu');
});
test('first-run defaults and skip persist without installation', async t => {
  const { manager, calls, input } = await fixture(t);
  assert.equal(manager.state.setupComplete, false); assert.equal(manager.state.autoEmbed, true);
  await manager.configure({ ...input, vendor: 'cpu' }, true);
  const saved = JSON.parse(await fs.readFile(path.join(manager.root, 'settings.json')));
  assert.equal(saved.setupComplete, true); assert.equal(saved.folder, ''); assert.equal(saved.vendor, manager.hardware.vendor);
  assert.equal(calls.length, 0);
});
test('setup verifies runtime and model before automatic embedding', async t => {
  const { manager, input, calls } = await fixture(t);
  await manager.setup(input); await manager.task;
  assert.equal(manager.job.phase, 'complete'); assert.equal(manager.job.running, false);
  assert.equal(manager.state.setupComplete, true); assert.equal(manager.state.activeBackend, 'pytorch-mps');
  assert.deepEqual(calls.filter(call => call.args[0]?.endsWith('embedding_worker.py')).map(call => call.args[1]), ['verify', 'prepare', 'embed']);
  assert.equal(manager.state.downloaded[input.modelId], true);
});
test('CPU override and unchecked auto-embed avoid embedding', async t => {
  const { manager, input, calls } = await fixture(t);
  await manager.setup({ ...input, vendor: 'cpu', autoEmbed: false }); await manager.task;
  assert.equal(manager.state.activeBackend, 'pytorch-cpu');
  assert.equal(calls.some(call => call.args.includes('embed')), false);
});
test('unsupported vendor and unselected folder cannot install', async t => {
  const { manager, input, calls } = await fixture(t);
  await assert.rejects(manager.setup({ ...input, vendor: 'nvidia' }), /Requires an NVIDIA GPU/);
  await assert.rejects(manager.setup({ ...input, folder: '/not-selected' }), /Choose an image folder/);
  assert.equal(calls.length, 0);
});
test('failed install is retryable and never marks backend ready or runs embedding', async t => {
  let fail = true;
  const { manager, input, calls } = await fixture(t, async (_cmd, args) => { if (fail && args.includes('pip')) throw new Error('download failed'); });
  await manager.setup(input); await manager.task;
  assert.equal(manager.job.phase, 'error'); assert.equal(manager.state.setupComplete, false);
  assert.equal(manager.state.installed['pytorch-mps'].status, 'error');
  assert.equal(calls.some(call => call.args.includes('embed')), false);
  fail = false; await manager.setup(input); await manager.task; assert.equal(manager.job.phase, 'complete');
});
test('model failure does not complete onboarding or start auto-embed', async t => {
  const { manager, input, calls } = await fixture(t, async (_cmd, args) => { if (args.includes('prepare')) throw new Error('model unavailable'); });
  await manager.setup(input); await manager.task;
  assert.equal(manager.job.phase, 'error'); assert.equal(manager.state.setupComplete, false);
  assert.equal(manager.state.installed['pytorch-mps'].status, 'ready');
  assert.equal(manager.state.downloaded[input.modelId], undefined);
  assert.equal(calls.some(call => call.args.includes('embed')), false);
});
test('cancellation stops subsequent stages and blocks deletion while running', async t => {
  const { manager, input, calls } = await fixture(t, async (_cmd, args, _opts, backend) => {
    if (args.includes('pip')) { await assert.rejects(backend.removeBackend('pytorch-mps'), /current task/); backend.cancel(); }
  });
  await manager.setup(input); await manager.task;
  assert.equal(manager.job.phase, 'cancelled'); assert.equal(manager.state.setupComplete, false);
  assert.equal(calls.some(call => call.args.includes('prepare')), false);
});
test('multiple backends can be installed, selected, deleted without deleting models/images', async t => {
  const { manager, input, folder } = await fixture(t);
  await manager.setup({ ...input, autoEmbed: false }); await manager.task;
  manager.install('pytorch-cpu'); await manager.task; await manager.useBackend('pytorch-cpu');
  await manager.removeBackend('pytorch-mps');
  assert.equal(manager.state.activeBackend, 'pytorch-cpu'); assert.equal(manager.state.downloaded[input.modelId], true);
  assert.equal(await fs.readFile(path.join(folder, 'keep.txt'), 'utf8'), 'original');
  await manager.removeBackend('pytorch-cpu'); assert.equal(manager.state.activeBackend, null);
  await assert.rejects(manager.removeBackend('../../images'), /Unknown backend/);
  await assert.rejects(manager.removeModel('../../images'), /Unknown embedding model/);
});
test('deleting model weights leaves backend and image files intact', async t => {
  const { manager, input, folder } = await fixture(t);
  await manager.setup({ ...input, autoEmbed: false }); await manager.task;
  await manager.removeModel(input.modelId);
  assert.equal(manager.state.downloaded[input.modelId], undefined);
  assert.equal(manager.state.installed['pytorch-mps'].status, 'ready');
  assert.equal(await fs.readFile(path.join(folder, 'keep.txt'), 'utf8'), 'original');
  assert.throws(() => manager.embedNow(), /Install and select/);
});
test('saved setup is restored and missing backend environments are marked incomplete', async t => {
  const { manager, input } = await fixture(t);
  await manager.setup({ ...input, autoEmbed: false }); await manager.task;
  const restored = new BackendManager(manager.root, () => {}, { platform: 'darwin', arch: 'arm64', verifyRuntime:async()=>({version:'fixture'}) });
  await restored.init();
  assert.equal(restored.state.setupComplete, true); assert.equal(restored.state.activeBackend, 'pytorch-mps');
  assert.equal(restored.state.folder, input.folder);
  await fs.rm(path.join(manager.root, 'backends', 'pytorch-mps'), { recursive: true });
  await restored.init();
  assert.equal(restored.state.installed['pytorch-mps'].status, 'interrupted');
  assert.equal(restored.state.activeBackend, null);
});
test('subprocess runner parses worker progress without opening a terminal', async t => {
  const { manager } = await fixture(t);
  let value;
  manager.start('probe', () => manager.runProcess(process.execPath, ['-e', 'console.log("IVS_EVENT " + JSON.stringify({value: 42}))'], { onEvent: event => { value = event.value; } }));
  await manager.task;
  assert.equal(manager.job.phase, 'complete'); assert.equal(value, 42); assert.equal(manager.child, null);
});
test('interface scale defaults to 100 percent, validates input, and survives restart', async t => {
  const {manager} = await fixture(t);
  assert.equal(manager.state.uiScale,1);
  await manager.setUIScale(1.5);
  const restored = new BackendManager(manager.root,()=>{},{platform:'darwin',arch:'arm64'});
  await restored.init();assert.equal(restored.state.uiScale,1.5);
  for(const value of [0,3,NaN,'1.25'])await assert.rejects(manager.setUIScale(value),/UI scale/);
  assert.equal(manager.state.uiScale,1.5);
  await manager.setUIScale(1);assert.equal(manager.state.uiScale,1);
});
test('notification sounds default on, persist when muted, and validate updates',async t=>{
 const {manager}=await fixture(t);
 assert.equal(manager.state.notificationSounds,true);
 await manager.setNotificationSounds(false);
 const restored=new BackendManager(manager.root,()=>{},{platform:'darwin',arch:'arm64'});
 await restored.init();assert.equal(restored.state.notificationSounds,false);
 await assert.rejects(restored.setNotificationSounds('false'),/boolean/);
 assert.equal(restored.state.notificationSounds,false);
});
test('task stays busy until settings finish saving and handles save errors',async t=>{
 const {manager}=await fixture(t);let release,started;
 const writing=new Promise(resolve=>{started=resolve;});
 manager.save=()=>{started();return new Promise(resolve=>{release=resolve;});};
 manager.start('test',async()=>{});await writing;assert.equal(manager.job.running,true);
 assert.throws(()=>manager.start('other',async()=>{}),/current task/);release();await manager.task;assert.equal(manager.job.running,false);
 manager.save=async()=>{throw new Error('disk full');};manager.start('test',async()=>{});await manager.task;
 assert.equal(manager.job.phase,'error');assert.match(manager.job.message,/disk full/);assert.equal(manager.job.running,false);
});
test('portable weights are copied and verified without changing the source',async t=>{
 const {manager,root,input,calls}=await fixture(t);await manager.setup({...input,autoEmbed:false});await manager.task;
 const source=path.join(root,'source.safetensors');await fs.writeFile(source,'fixture weights');manager.importWeights(input.modelId,source);await manager.task;
 assert.equal(manager.job.phase,'complete');assert.equal(await fs.readFile(source,'utf8'),'fixture weights');assert.equal(await fs.readFile(path.join(manager.root,'models',input.modelId,'portable.safetensors'),'utf8'),'fixture weights');
 assert.ok(calls.some(c=>c.args.includes('prepare')));
 const restored=new BackendManager(manager.root,()=>{},{platform:'darwin',arch:'arm64'});await restored.init();assert.equal(restored.job.kind,'model');assert.equal(restored.job.running,false);
});
test('setup preview stays offline and backend installation prepares Python on demand', async t=>{
 const {manager,input,calls}=await fixture(t);
 let preparations=0;
 manager.findPython=async()=>{preparations++;return '/private/test-python';};
 assert.equal((await manager.checkSetup('pytorch-mps')).ready,true);
 assert.equal(preparations,0);
 await manager.setup({...input,autoEmbed:false});await manager.task;
 assert.equal(manager.job.phase,'complete');
 assert.equal(preparations,1);
 assert.ok(calls.some(call=>call.args.includes('venv')));
});
test('embedding failure cannot mark first setup complete and retry reuses prepared model',async t=>{
 let fail=true;const {manager,input,calls}=await fixture(t,async(_cmd,args)=>{if(fail&&args[1]==='embed')throw new Error('Embedding failed')});
 await manager.setup(input);await manager.task;assert.equal(manager.job.phase,'error');assert.equal(manager.state.setupComplete,false);
 fail=false;await manager.setup(input);await manager.task;assert.equal(manager.state.setupComplete,true);assert.equal(calls.filter(c=>c.args[1]==='prepare').length,1);
});

test('sync keeps successful results in the main notification and persists per-file failures separately', async t => {
  const {manager,input} = await fixture(t, async (_command,args,options,manager) => {
    if(args[1] !== 'embed') return;
    manager.log('bad.png: unreadable image\n');
    options.onEvent({phase:'embedding', finished:true, completed:5,total:5,embedded:2,skipped:2,failed:1,message:'4 successful, 1 failed'});
    throw new Error('Task exited with code 1');
  });
  await manager.configure({...input,autoEmbed:false});
  manager.state.activeBackend='pytorch-cpu';
  manager.state.installed['pytorch-cpu']={status:'ready'};
  manager.state.downloaded[input.modelId]=true;
  let imported, synced=false;
  manager.afterEmbed=async result=>{imported=result;manager.job.imported=4;};
  manager.afterSync=async()=>{synced=true;};
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase,'complete',manager.job.message);
  assert.equal(manager.job.completed,4);
  assert.equal(manager.job.total,4);
  assert.match(manager.job.message,/4 images ready/);
  assert.equal(manager.job.logs,'');
  assert.equal(imported.complete,undefined,'partially failed rebuild must remain pending');
  assert.equal(synced,true);
  const tasks=manager.snapshot().tasks;
  assert.equal(tasks.length,2);
  const failure=tasks.find(task=>task.kind==='sync-failures');
  assert.equal(failure.phase,'error');
  assert.equal(failure.running,false);
  assert.equal(failure.parentTaskId,manager.job.id);
  assert.match(failure.message,/1 entries failed/);
  assert.match(failure.details,/bad.png/);
  assert.equal(failure.readAt,undefined);
  const restored=new BackendManager(manager.root,()=>{},{platform:'darwin',arch:'arm64'});
  await restored.init();
  assert.match(restored.snapshot().tasks.find(task=>task.id===failure.id).details,/bad.png/);
});

test('fatal worker and import errors do not become successful sync notifications',async t=>{
  const {manager,input}=await fixture(t,async(_cmd,args,options)=>{
    if(args[1]==='embed')throw new Error('Model unavailable');
  });
  await manager.configure({...input,autoEmbed:false});
  manager.state.activeBackend='pytorch-cpu';manager.state.installed['pytorch-cpu']={status:'ready'};
  manager.state.downloaded[input.modelId]=true;
  manager.afterEmbed=async()=>{};
  manager.syncNow();await manager.task;
  assert.equal(manager.job.phase,'error');assert.match(manager.job.message,/Model unavailable/);
  manager.run=async(_cmd,args,options)=>{
    options.onEvent({phase:'embedding',finished:true,completed:2,total:2,embedded:1,skipped:0,failed:1,message:'One failed'});
    throw new Error('Failed image');
  };
  manager.afterEmbed=async()=>{throw new Error('Database disconnected');};
  manager.syncNow();await manager.task;
  assert.equal(manager.job.phase,'error');assert.match(manager.job.message,/Database disconnected/);
});
test('skipping advanced setup never silently creates a SQLite library',async t=>{
 const {manager,input,calls}=await fixture(t);let configured=false;manager.configureLibrary=async()=>{configured=true};
 await manager.configure({...input,database:{mode:'postgres',host:'localhost'}},true);
 assert.equal(configured,false);assert.equal(manager.state.folder,'');assert.equal(calls.length,0);
});

test('backend removal moves files to the bin and preserves state when the bin fails', async t => {
 const {manager,input} = await fixture(t);await manager.setup({...input,autoEmbed:false});await manager.task;
 const folder=path.join(manager.root,'backends','pytorch-mps');
 const trash=manager.trash;manager.trash=async()=>{throw new Error('Bin unavailable');};
 await assert.rejects(manager.removeBackend('pytorch-mps'),/Bin unavailable/);
 await fs.access(folder);assert.equal(manager.state.installed['pytorch-mps'].status,'ready');
 manager.trash=trash;await manager.removeBackend('pytorch-mps');
 await assert.rejects(fs.access(folder),{code:'ENOENT'});
 const bin=path.join(path.dirname(manager.root),'bin');assert.ok((await fs.readdir(bin)).some(name=>name.endsWith('pytorch-mps')));
});

test('bin confirmations default on and the saved preference survives restart',async t=>{
 const {manager}=await fixture(t);assert.equal(manager.state.showBinConfirmation,true);
 await manager.setBinConfirmation(false);
 const restored=new BackendManager(manager.root);await restored.init();assert.equal(restored.state.showBinConfirmation,false);
 await assert.rejects(restored.setBinConfirmation('false'),/boolean/);
 await restored.setBinConfirmation(true);const restarted=new BackendManager(manager.root);await restarted.init();assert.equal(restarted.state.showBinConfirmation,true);
});

test('sidebar width and hidden state are validated and restored',async t=>{
 const {manager}=await fixture(t);
 assert.equal(manager.state.sidebarWidth,220);assert.equal(manager.state.sidebarHidden,false);
 await manager.setSidebar({width:300,hidden:true});
 const restored=new BackendManager(manager.root);await restored.init();
 assert.equal(restored.state.sidebarWidth,300);assert.equal(restored.state.sidebarHidden,true);
 for(const value of [{width:0,hidden:false},{width:900,hidden:false},{width:NaN,hidden:false},{width:220,hidden:'true'}])await assert.rejects(manager.setSidebar(value),/Invalid sidebar/);
});

test('light and dark accent colors validate and persist independently',async t=>{
 const {manager}=await fixture(t);
 assert.deepEqual(manager.state.accentColors,{light:'#2563eb',dark:'#60a5fa'});
 await manager.setAccentColors({light:'#AABBCC',dark:'#123456'});
 const restored=new BackendManager(manager.root);await restored.init();
 assert.deepEqual(restored.state.accentColors,{light:'#aabbcc',dark:'#123456'});
 for(const colors of [null,{}, {light:'red',dark:'#123456'},{light:'#123456',dark:'url(x)'},{light:'#fff',dark:'#123456'}])await assert.rejects(manager.setAccentColors(colors),/hex color/);
 assert.deepEqual(manager.state.accentColors,{light:'#aabbcc',dark:'#123456'});
});

test('appearance defaults to dark and persists explicit or system mode',async t=>{
 const {manager}=await fixture(t);assert.equal(manager.state.appearanceMode,'dark');
 for(const mode of ['light','system','dark']){
  await manager.setAppearanceMode(mode);
  const restored=new BackendManager(manager.root);await restored.init();assert.equal(restored.state.appearanceMode,mode);
 }
 await assert.rejects(manager.setAppearanceMode('automatic'),/appearance/);
 assert.equal(manager.state.appearanceMode,'dark');
});

test('weight identity follows file contents, including replacement with unchanged size and mtime', async t => {
  const {manager, input}=await fixture(t);
  const initial=await manager.weightIdentity(input.modelId);
  const dir=path.join(manager.root,'models',input.modelId);
  await fs.mkdir(dir,{recursive:true});
  const file=path.join(dir,'portable.safetensors');
  await fs.writeFile(file,'first weights');
  const first=await manager.weightIdentity(input.modelId), stat=await fs.stat(file);
  assert.match(first,/^sha256:[a-f0-9]{64}$/);
  await fs.writeFile(file,'other weights');
  await fs.utimes(file,stat.atime,stat.mtime);
  const second=await manager.weightIdentity(input.modelId);
  assert.notEqual(first,second);
  await fs.rename(file,path.join(dir,'portable.bin'));
  assert.equal(await manager.weightIdentity(input.modelId),second);
  manager.state.installed['pytorch-cpu'] = {status:'ready',imageCodecRevision:require('../src/catalog.cjs').imageCodecRevision};
  const args=await manager.workerArgs('embed','pytorch-cpu',input.modelId);
  assert.equal(args[args.indexOf('--weight-identity')+1],second);
  await fs.rm(path.join(dir,'portable.bin'));
  assert.equal(await manager.weightIdentity(input.modelId),initial);
});
test('existing runtimes upgrade only image codecs once, preserving model and embedding state', async t => {
  const { manager, input, calls } = await fixture(t);
  await manager.setup(input); await manager.task;
  const installed = manager.state.installed['pytorch-mps'];
  delete installed.imageCodecRevision;
  const modelState = structuredClone(manager.state.downloaded);
  calls.length = 0;
  manager.start('sync', () => manager.ensureImageCodecs('pytorch-mps')); await manager.task;
  assert.equal(manager.job.phase, 'complete');
  const pip = calls.filter(call => call.args.includes('pip'));
  assert.equal(pip.length, 1);
  assert.ok(pip[0].args.includes('pillow-heif==1.8.1'));
  assert.ok(pip[0].args.includes('Pillow>=11.3.0'));
  assert.ok(!pip[0].args.some(arg => arg.startsWith('torch')));
  assert.equal(calls.some(call => call.args.includes('venv')), false);
  assert.deepEqual(manager.state.downloaded, modelState);
  assert.equal(manager.state.activeBackend, 'pytorch-mps');
  calls.length = 0;
  manager.start('sync', () => manager.ensureImageCodecs('pytorch-mps')); await manager.task;
  assert.equal(calls.length, 0);
});
test('failed codec verification stays retryable and does not clear a working backend', async t => {
  let fail = false;
  const { manager, input } = await fixture(t, async (_command, args) => {
    if (fail && args[0]?.endsWith('image_formats.py')) throw new Error('codec unavailable');
  });
  await manager.setup(input); await manager.task;
  delete manager.state.installed['pytorch-mps'].imageCodecRevision;
  fail = true;
  manager.start('sync', () => manager.ensureImageCodecs('pytorch-mps')); await manager.task;
  assert.equal(manager.job.phase, 'error');
  assert.equal(manager.state.installed['pytorch-mps'].status, 'ready');
  assert.equal(manager.state.installed['pytorch-mps'].imageCodecRevision, undefined);
  fail = false;
  manager.start('sync', () => manager.ensureImageCodecs('pytorch-mps')); await manager.task;
  assert.equal(manager.job.phase, 'complete');
  assert.equal(manager.state.installed['pytorch-mps'].imageCodecRevision, require('../src/catalog.cjs').imageCodecRevision);
});
