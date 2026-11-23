const {app,BrowserWindow,nativeTheme,shell,dialog: nativeDialogs} = require('electron');
const dialogs = require('../src/app-dialogs.cjs');
const fs = require('node:fs/promises'), fsSync=require('node:fs'), os=require('node:os'), path=require('node:path'), assert=require('node:assert/strict');
const root=fsSync.realpathSync(fsSync.mkdtempSync(path.join(os.tmpdir(),'ivs-dialogs-')));
app.setPath('userData',path.join(root,'settings'));
for(const method of ['showMessageBox','showSaveDialog','showErrorBox'])nativeDialogs[method]=()=>{throw new Error('Native dialog used: '+method);};
let pickerCalls=0;nativeDialogs.showOpenDialog=async()=>{pickerCalls++;return {canceled:false,filePaths:[path.join(root,'images')]};};
shell.trashItem=async file=>{const bin=path.join(root,'bin');await fs.mkdir(bin,{recursive:true});await fs.rename(file,path.join(bin,path.basename(file)));};
const errors=[];
const timer=setTimeout(()=>{console.error('Dialog smoke timed out');app.exit(1);},30000);
app.on('web-contents-created',(_event,contents)=>{
 // Frame waits must keep running even when the test window is behind another app.
 contents.setBackgroundThrottling(false);
 contents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
 contents.once('did-finish-load',async()=>{
  const js=source=>contents.executeJavaScript(source);
  const wait=async source=>{for(let i=0;i<150;i++){if(await js(source))return;await new Promise(resolve=>setTimeout(resolve,30));}throw new Error('Timed out: '+source);};
  try {
   const images=path.join(root,'images');await fs.mkdir(images);await fs.writeFile(path.join(images,'photo.png'),'keep image');await fs.writeFile(path.join(images,'photo.md'),'keep sidecar');await fs.writeFile(path.join(images,'.hidden.png'),'hidden');
   await wait("window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled");
   await js("document.getElementById('welcome-next').click()");
   await wait("!document.getElementById('setup-screen').hidden");
   await js("document.getElementById('setup-pick').click()");
   await wait(`document.getElementById('setup-folder').value===${JSON.stringify(images)}`);
   assert.equal(pickerCalls,1);
   assert.equal(await js("document.getElementById('app-dialog').open"),false);
   await js("document.getElementById('setup-skip').click()");await wait("!document.getElementById('workspace').hidden");
   const state=await js(`window.features.profiles({action:'add',mode:'sqlite',name:'Dialog fixture',folder:${JSON.stringify(images)},modelId:'mobileclip2-s0'})`);
   const profile=state.profiles.find(p=>p.id===state.active);
   await js("Array.from(document.querySelectorAll('.workflow-nav button')).find(b=>b.dataset.route==='Maintenance').click()");
   await wait("Array.from(document.querySelectorAll('#workflow-body button')).some(b=>b.textContent==='Delete database and remove connection')");
   await js("Array.from(document.querySelectorAll('#workflow-body button')).find(b=>b.textContent==='Delete database and remove connection').click()");
   await wait("document.getElementById('app-dialog').open");
   assert.equal(await js('document.activeElement.textContent'),'Cancel');
   assert.equal(await js("document.querySelector('.page-navigation').hidden"),false);
   assert.equal(await js("document.getElementById('dialog-never-show').type"),"checkbox");
   await js("document.getElementById('dialog-never-show').click()");
   assert.ok(await js(`document.querySelector('.dialog-detail').textContent.includes(${JSON.stringify(profile.database)})`));
   const blocked=await js(`window.features.profiles({action:'switch',id:${JSON.stringify(profile.id)}}).then(()=>'',e=>e.message)`);assert.match(blocked,/Another action/);
   // Native Escape produces the dialog cancel event and must never delete anything.
   contents.sendInputEvent({type:'keyDown',keyCode:'Escape'});contents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
   await wait("!document.getElementById('app-dialog').open");await fs.access(profile.database);
   assert.equal(await js("window.desktop.state().then(s=>s.showBinConfirmation)"),true);
   await js('window.workspaceNavigation.whenIdle()');
   await js("document.getElementById('navigate-back').click()");
   await wait("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
   assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Home');
   await js("document.querySelector('[data-route=Maintenance]').click()");
   await js('window.workspaceNavigation.whenIdle()');
   await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
   await wait("Array.from(document.querySelectorAll('#workflow-body button')).some(b=>b.textContent==='Delete database and remove connection')");
   await js("Array.from(document.querySelectorAll('#workflow-body button')).find(b=>b.textContent==='Delete database and remove connection').click()");
   await wait("document.getElementById('app-dialog').open");
   for(const theme of ['light','dark']) {nativeTheme.themeSource=theme;await new Promise(r=>setTimeout(r,80));await fs.writeFile(path.join(os.tmpdir(),`ivs-dialog-${theme}.png`),(await contents.capturePage()).toPNG());}
   await js("document.getElementById('dialog-never-show').click()");
   assert.equal(await js("document.getElementById('app-dialog').open"),true);
   assert.equal(await js("window.desktop.state().then(s=>s.showBinConfirmation)"),true);
   await js("document.querySelector('#app-dialog button[data-response=\"1\"]').click()");
   await wait("!document.getElementById('app-dialog').open");
   await wait("window.features.state().then(s=>s.profiles.length===0)");
   await assert.rejects(fs.access(profile.database),{code:'ENOENT'});
   await fs.access(path.join(root,'bin',path.basename(profile.database)));
   assert.equal(await fs.readFile(path.join(images,'photo.md'),'utf8'),'keep sidecar');await fs.access(path.join(images,'photo.png'));
   assert.equal(await js('window.desktop.state().then(s=>s.showBinConfirmation)'),false);
   assert.equal(JSON.parse(await fs.readFile(path.join(root,'settings','desktop','settings.json'),'utf8')).showBinConfirmation,false);
   await js("window.desktop.deleteBackend('pytorch-cpu')");
   assert.equal(await js("document.getElementById('app-dialog').open"),false);
   await js("Array.from(document.querySelectorAll('.workflow-nav button')).find(b=>b.dataset.route==='Interface').click()");
   await wait("!!document.getElementById('interface-bin-confirmation')");
   assert.equal(await js("document.getElementById('interface-bin-confirmation').checked"),false);
   await js("document.getElementById('interface-bin-confirmation').click()");
   await wait("window.desktop.state().then(s=>s.showBinConfirmation===true)");
   await js("window.pendingBin=window.desktop.deleteBackend('pytorch-cpu');void 0");
   await wait("document.getElementById('app-dialog').open");
   await js("document.querySelector('#app-dialog button[data-response=\"0\"]').click()");
   await js('window.pendingBin');

   await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
   assert.deepEqual(errors,[]);
   console.log('PASS: native folder picker routing, custom confirmation focus, Escape cancellation, mutation locking, database moved to bin preserving images, light/dark dialogs; native confirmation dialogs forbidden.');
   clearTimeout(timer);for(const window of BrowserWindow.getAllWindows())window.destroy();await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});app.exit(0);
  }catch(error){console.error(error);console.error(await js("({dialog:document.getElementById('app-dialog').outerHTML,message:document.getElementById('workflow-message')?.textContent})"));clearTimeout(timer);app.exit(1);}
 });
});
require('../src/main.cjs');
