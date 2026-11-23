const {app, BrowserWindow} = require('electron');
const fs = require('node:fs/promises'), os=require('node:os'), path=require('node:path'), assert=require('node:assert/strict');
const {BackendManager} = require('../src/backend-manager.cjs');
const {Features} = require('../src/features.cjs');
let root;
const timer=setTimeout(()=>{console.error('Startup smoke timed out');app.exit(1);},30000);
async function seed() {
 root=await fs.mkdtemp(path.join(os.tmpdir(),'ivs-startup-'));
 app.setPath('userData',root);
 const folder=path.join(root,'images');await fs.mkdir(folder);
 const manager=new BackendManager(path.join(root,'desktop'),()=>{});
 await manager.init();
 manager.state.setupComplete=true;manager.state.folder=folder;await manager.save();
 const features=new Features(manager);await features.init();await features.add({name:'Saved library',folder,modelId:'mobileclip2-s0',mode:'sqlite'});
 app.on('web-contents-created',(_event,contents)=>{
  contents.setBackgroundThrottling(false);
  contents.once('did-finish-load',async()=>{
   const js=source=>contents.executeJavaScript(source);
   const wait=async source=>{for(let i=0;i<150;i++){if(await js(source))return;await new Promise(r=>setTimeout(r,30));}throw new Error('Timed out: '+source);};
   try {
    await wait("document.querySelector('#workflows h1')?.textContent==='Home'");
    await js('window.workspaceNavigation.whenIdle()');
    assert.equal(await js("document.getElementById('welcome-screen').hidden"),true);
    assert.equal(await js("document.getElementById('setup-screen').hidden"),true);
    assert.equal(await js("document.getElementById('navigate-back').disabled"),true,'Startup Home must not have a phantom previous page');
    assert.equal(await js("document.getElementById('navigate-forward').disabled"),true);
    await js("document.querySelector('[data-route=\"Vibe Search\"]').click()");
    await js('window.workspaceNavigation.whenIdle()');
    assert.equal(await js("document.getElementById('navigate-back').disabled"),false);
    await js("document.getElementById('navigate-back').click()");
    await wait("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
    assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Home');
    assert.equal(await js("document.getElementById('navigate-back').disabled"),true);
    assert.equal(await js("document.getElementById('navigate-forward').disabled"),false);
    console.log('PASS: saved-library startup has one Home entry; Vibe Search and Back restore the correct history endpoints.');
    clearTimeout(timer);for(const win of BrowserWindow.getAllWindows())win.destroy();
    await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});app.exit(0);
   } catch(error) {console.error(error);clearTimeout(timer);app.exit(1);}
  });
 });
 require('../src/main.cjs');
}
seed().catch(error=>{console.error(error);clearTimeout(timer);app.exit(1);});
