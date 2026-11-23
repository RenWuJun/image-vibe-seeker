const {app,BrowserWindow,dialog}=require('electron');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {BackendManager}=require('../src/backend-manager.cjs');const {Features}=require('../src/features.cjs');
let root,features,manager,heldCheck,entered=false;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const timer=setTimeout(()=>{console.error('Duplicate folder walkthrough timed out');app.exit(1);},60000);
async function main(){
 root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'ivs-duplicate-folder-')));app.setPath('userData',path.join(root,'settings'));app.getPreferredSystemLanguages=()=>['en-US'];
 const initial=new BackendManager(path.join(app.getPath('userData'),'desktop'),()=>{},{detectHardware:async()=>({vendor:'cpu',description:'Fixture CPU'})});await initial.init();
 const seed=new Features(initial);await seed.init();
 for(const name of ['Existing','Unregistered']){const folder=path.join(root,name);await fs.mkdir(folder);await seed.add({name,folder,mode:'sqlite',modelId:'mobileclip2-s0'});}
 const [existing,external]=seed.settings.profiles;seed.settings.profiles=[existing];seed.settings.active=existing.id;await seed.save();
 initial.state.setupComplete=true;initial.state.folder=existing.folder;await initial.save();
 const empty=path.join(root,'New');await fs.mkdir(empty);const alias=path.join(root,'Alias');await fs.symlink(existing.folder,alias);
 const init=BackendManager.prototype.init;BackendManager.prototype.init=async function(...args){manager=this;this.findPython=async()=>'/fixture/python';return init.apply(this,args);};
 const featureInit=Features.prototype.init;Features.prototype.init=async function(){await featureInit.call(this);features=this;};
 const registered=Features.prototype.registeredFolder;
 Features.prototype.registeredFolder=async function(folder){if(heldCheck){entered=true;await heldCheck;}return registered.call(this,folder);};
 dialog.showOpenDialog=async()=>({canceled:false,filePaths:[existing.folder]});
 app.on('web-contents-created',(_,web)=>{web.setBackgroundThrottling(false);web.once('did-finish-load',async()=>{
  const js=code=>web.executeJavaScript(code);const wait=async code=>{for(let i=0;i<300;i++){if(await js(code))return;await pause(20);}throw new Error('Timed out: '+code);};
  const click=id=>js(`document.getElementById(${JSON.stringify(id)}).click()`);
  const type=async value=>{await js(`document.getElementById('setup-folder').value=${JSON.stringify(value)};document.getElementById('setup-folder').dispatchEvent(new Event('input'))`);await js('window.setupNavigation.whenIdle()');};
  const duplicate=async()=>{assert.match(await js("document.getElementById('setup-folder-registered').textContent"),/Existing/);assert.equal(await js("document.getElementById('setup-folder-registered').hidden"),false);assert.equal(await js("document.getElementById('setup-install').disabled"),true);};
  try{
   await wait("document.querySelector('#workflows h1')?.textContent==='Home'");await js('window.workspaceNavigation.whenIdle()');
   await wait("window.desktop.state().then(s=>s.hardwareStatus==='ready'&&!s.startupLibraryChecking)");
   const original=await fs.readFile(existing.database);
   await js("document.querySelector('.home-library-add').click()");await wait("window.setupNavigation.current()==='setup'");
   await type(existing.folder);await duplicate();
   assert.equal(await js("document.getElementById('setup-sqlite').hidden"),true);
   const failure=await js(`window.desktop.install({...setupOptions(),database:{mode:'sqlite',replace:true,database:${JSON.stringify(existing.database)}}}).then(()=>'',e=>e.message)`);
   assert.match(failure,/already set up/);assert.deepEqual(await fs.readFile(existing.database),original);
   await type(alias);await duplicate();
   await click('setup-pick');await js('window.setupNavigation.whenIdle()');await duplicate();
   assert.equal(await js("document.getElementById('setup-folder-status').hidden"),true);
   await js("const input=document.createElement('input');input.type='file';input.id='folder-drop-fixture';document.body.append(input)");
   web.debugger.attach('1.3');const doc=await web.debugger.sendCommand('DOM.getDocument');const node=await web.debugger.sendCommand('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#folder-drop-fixture'});
   await web.debugger.sendCommand('DOM.setFileInputFiles',{nodeId:node.nodeId,files:[existing.folder]});
   await js("const transfer=new DataTransfer();transfer.items.add(document.getElementById('folder-drop-fixture').files[0]);document.getElementById('setup-folder').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));document.getElementById('folder-drop-fixture').remove()");web.debugger.detach();await js('window.setupNavigation.whenIdle()');await duplicate();
   for(const locale of ['zh-Hans','es','ja','fr','de','ru','ko','en']){
    await js(`window.desktop.setLanguage(${JSON.stringify(locale)})`);const catalogue=require('../src/locales/'+locale+'.json');
    await wait(`document.getElementById('setup-folder-registered').textContent===${JSON.stringify(catalogue['This folder is already set up as “{0}”. Open it from Home.'].replace('{0}','Existing'))}`);
   }
   await click('setup-advanced');await duplicate();await click('setup-demo');
   // A late registered-folder response cannot overwrite a newer path.
   let release;heldCheck=new Promise(resolve=>{release=resolve;});entered=false;
   await js(`document.getElementById('setup-folder').value=${JSON.stringify(existing.folder)};document.getElementById('setup-folder').dispatchEvent(new Event('input'))`);
   while(!entered)await pause(20);
   await js(`document.getElementById('setup-folder').value=${JSON.stringify(empty)};document.getElementById('setup-folder').dispatchEvent(new Event('input'))`);
   heldCheck=null;release();await js('window.setupNavigation.whenIdle()');
   assert.equal(await js("document.getElementById('setup-folder-registered').hidden"),true);
   assert.equal(await js("document.getElementById('setup-install').disabled"),false);
   await type(external.folder);
   assert.equal(await js("document.getElementById('setup-folder-registered').hidden"),true);
   assert.equal(await js("document.getElementById('setup-sqlite-link').checked"),true);
   assert.equal(features.settings.profiles.length,1);assert.deepEqual(await fs.readFile(existing.database),original);
   console.log('PASS: typed, chosen, dropped and aliased configured folders are detected; all eight languages; both database modes blocked; replacement IPC rejected without writes; stale checks ignored; empty folders and unregistered SQLite libraries remain usable.');
   clearTimeout(timer);for(const win of BrowserWindow.getAllWindows())win.destroy();await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});app.exit(0);
  }catch(error){console.error(error);clearTimeout(timer);app.exit(1);}
 });});require('../src/main.cjs');
}
main().catch(error=>{console.error(error);clearTimeout(timer);app.exit(1);});
