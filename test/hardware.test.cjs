const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const hardware = require('../src/hardware.cjs');
const {BackendManager} = require('../src/backend-manager.cjs');
const {virtualenvPython} = require('../src/platform.cjs');
const {backends, runtimeInstall} = require('../src/catalog.cjs');

test('Windows DirectML lists both driver-backed vendors, including adapters outside the Electron inventory', async () => {
  const detect = stdout => hardware.detect({platform:'win32', arch:'x64',
    getGPUInfo:async()=>({gpuDevice:[{vendorId:0x8086}]}),
    exec:async command => {
      if (command !== 'powershell.exe') throw new Error('No NVIDIA driver');
      return {stdout};
    }});
  const intel = {PNPDeviceID:'PCI\\VEN_8086&DEV_A',Name:'Intel Arc'};
  const amd = {PNPDeviceID:'PCI\\VEN_1002&DEV_B',Name:'AMD Radeon'};
  const dual = await detect(JSON.stringify([intel, amd]));
  assert.equal(dual.vendor, 'amd');
  assert.equal(dual.description, 'AMD Radeon');
  assert.deepEqual(dual.directMLAdapters, {amd:'AMD Radeon',intel:'Intel Arc'});
  const available = hw => backends('win32','x64',hw).filter(b => b.device.startsWith('dml-') && b.available);
  assert.deepEqual(available(dual).map(b => b.vendor), ['amd','intel']);
  assert.deepEqual(available(await detect('')), [], 'a stale Electron adapter cannot override an empty driver inventory');
  assert.equal((await detect(JSON.stringify(intel))).vendor, 'intel');
  for (const [platform, arch] of [['win32','arm64'],['linux','x64'],['darwin','arm64']])
    assert.equal(backends(platform, arch, dual).some(b => b.device.startsWith('dml-')), false);
});

test('Windows setup installs the DirectML wheel environment and keeps the selected vendor for all worker actions', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'ivs-directml-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const adapter = {vendor:'amd', directMLAdapters:{amd:'AMD Radeon',intel:'Intel Arc'}, description:'AMD Radeon'};
  const calls = [];
  const manager = new BackendManager(root,()=>{}, {platform:'win32', arch:'x64',
    detectHardware:async()=>adapter,
    preparePython:async (directory, _env, version)=>{
      assert.equal(directory,path.join(root,'python-runtime-directml'));
      assert.equal(version,'3.12.12');
      return 'python312';
    },
    verifyRuntime:async id=>{
      assert.equal(id,'pytorch-dml-intel');
      return {version:'fixture',gpu:'Intel Arc'};
    },
    run:async (command,args,options={})=>{
      calls.push(args);
      if (args[1] === 'venv') {
        assert.equal(command,'python312');
        const python = virtualenvPython(args[2],'win32');
        await fs.mkdir(path.dirname(python),{recursive:true}); await fs.writeFile(python,'fixture');
      }
      if (args[1] === 'verify') options.onEvent({version:'fixture',gpu:'Intel Arc'});
    }});
  await manager.init();
  const folder = await manager.allowFolder(root);
  await manager.setup({folder,modelId:'mobileclip2-s0',vendor:'intel',autoEmbed:true});
  await manager.task;
  assert.equal(manager.job.phase,'complete',manager.job.message);
  assert.equal(manager.state.deviceIdentities['pytorch-dml-intel'],'dml-intel:Intel Arc');
  assert.ok(calls.some(args=>args.includes('torch-directml==0.2.5.dev240914')));
  for (const action of ['verify','prepare','embed']) {
    const args = calls.find(args=>args[1] === action);
    assert.equal(args[args.indexOf('--device')+1],'dml-intel');
  }
  const query = await manager.workerArgs('query','pytorch-dml-intel','mobileclip2-s0');
  assert.equal(query[query.indexOf('--device')+1],'dml-intel');
  const amd = manager.backend('pytorch-dml-amd');
  assert.deepEqual(runtimeInstall(amd,'win32'),runtimeInstall(manager.backend('pytorch-dml-intel'),'win32'));
  manager.verifyRuntime = async()=>{ throw new Error('Intel driver removed'); };
  await manager.refreshHardware();
  assert.equal(manager.state.activeBackend,null);
  assert.equal(manager.state.pendingDevice,'pytorch-dml-intel');
  assert.equal(manager.snapshot().tasks.find(item=>item.kind==='hardware-change')?.action,'select-device');
});

async function fixture(t, platform, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'ivs-hardware-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  for (const id of ['pytorch-cuda','pytorch-cpu']) {
    const python = virtualenvPython(path.join(root,'backends',id),platform);
    await fs.mkdir(path.dirname(python),{recursive:true}); await fs.writeFile(python,'runtime fixture');
  }
  await fs.writeFile(path.join(root,'settings.json'),JSON.stringify({setupComplete:true,vendor:'nvidia',activeBackend:'pytorch-cuda',
    installed:{'pytorch-cuda':{status:'ready'},'pytorch-cpu':{status:'ready'}},deviceIdentities:{'pytorch-cuda':'cuda:GPU-old'},downloaded:{'mobileclip2-s0':true}}));
  const calls=[];
  const create = (overrides={}) => new BackendManager(root,()=>{}, {platform,arch:'x64',
    detectHardware:async()=>({vendor:'nvidia',description:'NVIDIA fixture',cudaAvailable:true,nvidiaDevices:[]}),
    verifyRuntime:async id=>{calls.push(id);return {version:'fixture',uuid:'GPU-old',gpu:'NVIDIA fixture'};},
    ...options,...overrides});
  return {root,create,calls};
}
for (const platform of ['win32','linux']) {
  test(`${platform}: a stale display adapter name cannot enable CUDA without a working driver`,async()=>{
    let probes=0;
    const detected=await hardware.detect({platform,arch:'x64',getGPUInfo:async()=>({gpuDevice:[{vendorId:0x10de,deviceString:'Old NVIDIA adapter'}]}),
      exec:async()=>{probes++;throw new Error('Driver uninstalled');}});
    assert.ok(probes>0);assert.equal(detected.vendor,'nvidia');assert.equal(detected.cudaAvailable,false);
  });
  test(`${platform}: removed driver blocks the old selection, keeps the runtime, and offers a warning action`,async t=>{
    const {root,create}=await fixture(t,platform,{verifyRuntime:async id=>{
      if(id==='pytorch-cuda')throw new Error('CUDA driver unavailable');return {version:'fixture'};
    }});
    const manager=create();await manager.init();
    assert.equal(manager.state.activeBackend,null);
    assert.equal(manager.state.pendingDevice,'pytorch-cuda');
    assert.equal(manager.state.vendor,'nvidia','do not silently switch the saved preference to CPU');
    assert.equal(manager.state.installed['pytorch-cuda'].status,'ready','unavailable hardware must not erase installation state');
    assert.equal(manager.backends().find(b=>b.id==='pytorch-cuda').available,false);
    assert.equal(manager.backends().find(b=>b.id==='pytorch-cpu').available,true);
    const warning=manager.snapshot().tasks.find(task=>task.kind==='hardware-change');
    assert.equal(warning.action,'select-device');assert.equal(warning.severity,'warning');
    await manager.acknowledgeTasks([warning.id]);
    const restarted=create();await restarted.init();
    const renewed=restarted.snapshot().tasks.filter(task=>task.kind==='hardware-change');
    assert.equal(renewed.length,1);assert.equal(renewed[0].action,'select-device');
    assert.notEqual(renewed[0].id,warning.id);assert.equal(renewed[0].readAt,undefined);
    assert.throws(()=>manager.syncNow(),/embedding device/);
    assert.equal(await fs.readFile(virtualenvPython(path.join(root,'backends','pytorch-cuda'),platform),'utf8'),'runtime fixture');
    await manager.selectDevice('pytorch-cpu');
    assert.equal(manager.state.activeBackend,'pytorch-cpu');assert.equal(manager.state.pendingDevice,null);
    assert.equal(manager.snapshot().tasks.some(task=>task.kind==='hardware-change'),false);
    await manager.restoreDeviceSelection('pytorch-cuda');
    assert.equal(manager.state.activeBackend,null,'switching libraries must not reactivate an unavailable device');
    assert.equal(manager.state.pendingDevice,'pytorch-cuda');
  });
  test(`${platform}: compatible replacement GPUs require confirmation and are verified on every boot`,async t=>{
    const {create,calls}=await fixture(t,platform);
    const first=create();await first.init();assert.equal(first.state.activeBackend,'pytorch-cuda');
    const second=create();await second.init();assert.equal(calls.length,4,'both installed runtimes must be verified again');
    assert.equal(second.snapshot().tasks.length,0,'an unchanged device must not warn');
    const replacement=create({verifyRuntime:async()=>({version:'new-driver',uuid:'GPU-new',gpu:'NVIDIA fixture'})});
    await replacement.init();assert.equal(replacement.state.activeBackend,null);
    assert.equal(replacement.backends().find(b=>b.id==='pytorch-cuda').available,true);
    await replacement.selectDevice('pytorch-cuda');
    assert.equal(replacement.state.deviceIdentities['pytorch-cuda'],'cuda:GPU-new');
    const next=create({verifyRuntime:async()=>({version:'newer-driver',uuid:'GPU-new',gpu:'NVIDIA fixture'})});
    await next.init();assert.equal(next.state.activeBackend,'pytorch-cuda');assert.equal(next.snapshot().tasks.length,0);
  });
}
test('an installed CUDA runtime can verify the GPU when nvidia-smi is absent',async t=>{
  const {create}=await fixture(t,'linux',{detectHardware:async()=>({vendor:'cpu',description:'No display GPU',cudaAvailable:false,nvidiaDevices:[]})});
  const manager=create();await manager.init();
  assert.equal(manager.backends().find(b=>b.id==='pytorch-cuda').available,true);
  assert.equal(manager.state.activeBackend,'pytorch-cuda');
});
test('runtime probe uses a bounded, no-model worker and rejects missing success output',async()=>{
  let captured;
  const verified=await hardware.verify('/python','cuda',async(...args)=>{captured=args;return {stdout:'IVS_EVENT {"version":"fixture","uuid":"GPU-123"}\n'};});
  assert.equal(verified.uuid,'GPU-123');assert.deepEqual(captured[1].slice(1),['verify','--device','cuda']);
  assert.equal(captured[2].timeout,20000);assert.equal(captured[2].windowsHide,true);
  await assert.rejects(hardware.verify('/python','cuda',async()=>({stdout:'unavailable'})),/successful device check/);
});

test('Maintenance can install and select CPU after GPU removal without downloading a model',async t=>{
  const {root,create}=await fixture(t,'linux');
  const commands=[];
  const manager=create({
    findPython:async()=>'/fixture/python',
    verifyRuntime:async id=>{if(id==='pytorch-cuda')throw new Error('GPU removed');return {version:'fixture'};},
    run:async(command,args,options={})=>{
      commands.push(args);
      if(args[1]==='venv'){
        const python=virtualenvPython(args[2],'linux');await fs.mkdir(path.dirname(python),{recursive:true});await fs.writeFile(python,'fixture');
      }
      if(args[1]==='verify')options.onEvent?.({version:'fixture'});
    },
  });
  await manager.init();
  delete manager.state.installed['pytorch-cpu'];
  await fs.rm(path.join(root,'backends','pytorch-cpu'),{recursive:true});
  let selected;manager.onBackendSelected=async id=>{selected=id;};
  manager.selectDevice('pytorch-cpu');await manager.task;
  assert.equal(manager.job.phase,'complete',manager.job.message);
  assert.equal(selected,'pytorch-cpu');assert.equal(manager.state.activeBackend,'pytorch-cpu');
  assert.equal(manager.state.pendingDevice,null);
  assert.ok(commands.some(args=>args.includes('pip')));
  assert.equal(commands.some(args=>args.includes('prepare')||args.includes('embed')),false);
});
