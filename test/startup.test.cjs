const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {BackendManager}=require('../src/backend-manager.cjs');
async function fixture(t,options={}) {
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'ivs-startup-unit-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 return new BackendManager(root,()=>{},{platform:'darwin',arch:'arm64',...options});
}
test('quick initialization reads settings without probing hardware; checks are shared and block only embedding work',async t=>{
 let calls=0,release;
 const manager=await fixture(t,{detectHardware:()=>{calls++;return new Promise(resolve=>{release=resolve;});}});
 await manager.init({deferHardware:true});
 assert.equal(calls,0);assert.equal(manager.snapshot().hardwareStatus,'checking');
 assert.ok(manager.backends().every(b=>!b.available));
 assert.throws(()=>manager.start('sync',async()=>{}),/Checking embedding devices/);
 assert.throws(()=>manager.backend('pytorch-cpu'),/Checking embedding devices/);
 assert.doesNotThrow(()=>manager.assertIdle());
 await manager.setLanguage('ja');assert.equal(manager.snapshot().language,'ja');
 const first=manager.refreshHardware(),second=manager.refreshHardware();
 assert.equal(first,second);assert.equal(calls,1);
 release({vendor:'apple',description:'Fixture Apple'});await first;
 assert.equal(manager.snapshot().hardwareStatus,'ready');assert.equal(manager.backend('pytorch-mps').available,true);
 assert.equal(manager.history.items.some(item=>item.kind==='hardware-change'),false);
 require('../src/i18n.cjs').setLocale('en');
});
test('switching the selected library during hardware checks retains the current selection without false warnings',async t=>{
 let release;
 const manager=await fixture(t,{detectHardware:()=>new Promise(resolve=>{release=resolve;}),verifyRuntime:async()=>({available:true,device:'cpu'})});
 await manager.init({deferHardware:true});
 for(const id of ['pytorch-mps','pytorch-cpu']) {
  manager.state.installed[id]={status:'ready'};
  const file=manager.runtimePython(id);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,'fixture');
 }
 manager.state.activeBackend='pytorch-mps';
 const check=manager.withLibraryContext('old-library',()=>manager.refreshHardware());
 await manager.restoreDeviceSelection('pytorch-cpu');
 assert.equal(manager.state.activeBackend,'pytorch-cpu');
 assert.equal(manager.history.items.length,0);
 release({vendor:'apple',description:'Fixture Apple'});await check;
 assert.equal(manager.state.activeBackend,'pytorch-cpu');assert.equal(manager.state.vendor,'cpu');
 assert.equal(manager.state.pendingDevice,null);assert.equal(manager.history.items.length,0);
});
test('failed hardware checks leave settings usable, warn once, and permit retry',async t=>{
 const manager=await fixture(t,{detectHardware:async()=>{throw new Error('fixture failure');}});
 await manager.init({deferHardware:true});await manager.refreshHardware();
 assert.equal(manager.snapshot().hardwareStatus,'error');assert.equal(manager.history.items.length,1);
 assert.equal(manager.history.items[0].action,'select-device');
 assert.throws(()=>manager.backend('pytorch-cpu'),/Device checks failed/);
 await manager.setAppearanceMode('light');assert.equal(manager.state.appearanceMode,'light');
 manager.detectHardware=async()=>({vendor:'cpu',description:'Fixture CPU'});
 await manager.refreshHardware();assert.equal(manager.snapshot().hardwareStatus,'ready');
 assert.equal(manager.backend('pytorch-cpu').available,true);
});
