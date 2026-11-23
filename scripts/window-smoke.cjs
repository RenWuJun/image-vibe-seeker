const {app,BrowserWindow,Menu,shell}=require('electron');
const fs=require('node:fs/promises'),sync=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {Features}=require('../src/features.cjs');
const {BackendManager}=require('../src/backend-manager.cjs');
const root=sync.realpathSync(sync.mkdtempSync(path.join(os.tmpdir(),'ivs-windows-')));
app.setPath('userData',path.join(root,'settings'));app.getPreferredSystemLanguages=()=>['en-US'];
const opened=[];shell.openPath=async folder=>{opened.push(folder);return '';};
let manager,features;
const managerInit=BackendManager.prototype.init;
BackendManager.prototype.init=async function(...args){manager=this;return managerInit.apply(this,args);};
const featuresInit=Features.prototype.init;
Features.prototype.init=async function(...args){features=this;return featuresInit.apply(this,args);};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const until=async(fn,label)=>{for(let i=0;i<400;i++){if(await fn())return;await pause(20);}throw new Error('Timed out: '+label);};
const js=(win,code)=>win.webContents.executeJavaScript(code);
const wait=(win,code)=>until(()=>js(win,code),code);
const idle=win=>js(win,'window.workspaceNavigation.whenIdle()');
const invoke=async(win,id)=>{
 app.focus({steal:true});win.focus();await pause(80);
 await until(()=>Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled,id);
 const item=Menu.getApplicationMenu().getMenuItemById(id);item.click(item,win);await pause(40);
};
const ready=async win=>{await wait(win,"window.setupNavigation?.current()==='library' && window.workspaceNavigation?.capture().ready");await idle(win);};
const timer=setTimeout(()=>{console.error('Window walkthrough timed out');app.exit(1);},90000);
let started=false;
app.on('web-contents-created',(_,web)=>{
 web.setBackgroundThrottling(false);
 if(started)return;started=true;
 web.once('did-finish-load',async()=>{
  try{
   const first=BrowserWindow.fromWebContents(web);
   await wait(first,"window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled");
   await js(first,"document.getElementById('welcome-next').click();document.getElementById('setup-skip').click()");await ready(first);
   await until(()=>manager.hardwareStatus==='ready','hardware');
   const profiles=[];
   for(const name of ['First','Second']){
    const folder=path.join(root,name);await fs.mkdir(folder);
    await js(first,`window.features.profiles({action:'add',name:${JSON.stringify(name)},folder:${JSON.stringify(folder)},mode:'sqlite',modelId:'mobileclip2-s0'})`);
    profiles.push((await js(first,'window.features.state()')).active);
   }
   await invoke(first,'recent:'+profiles[0]);await idle(first);
   await invoke(first,'new-tab');await wait(first,"document.querySelectorAll('[role=tab]').length===2 && document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
   await invoke(first,'close-tab');await wait(first,"document.querySelectorAll('[role=tab]').length===1 && document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
   first.focus();web.focus();await pause(150);
   web.sendInputEvent({type:'keyDown',keyCode:'T',modifiers:['meta']});web.sendInputEvent({type:'keyUp',keyCode:'T',modifiers:['meta']});
   await wait(first,"document.querySelectorAll('[role=tab]').length===2 && document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
   await pause(100);assert.equal(await js(first,"document.querySelectorAll('[role=tab]').length"),2,'Command-T opens exactly one tab');
   web.sendInputEvent({type:'keyDown',keyCode:'W',modifiers:['meta']});web.sendInputEvent({type:'keyUp',keyCode:'W',modifiers:['meta']});
   await wait(first,"document.querySelectorAll('[role=tab]').length===1 && document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
   await invoke(first,'new-window');await until(()=>BrowserWindow.getAllWindows().length===2,'second window');
   const second=BrowserWindow.getAllWindows().find(w=>w!==first);await ready(second);
   assert.equal((await js(second,'window.features.state()')).active,profiles[0]);
   await invoke(second,'recent:'+profiles[1]);await idle(second);
   assert.equal((await js(first,'window.features.state()')).active,profiles[0]);
   assert.equal((await js(second,'window.features.state()')).active,profiles[1]);
   assert.equal((await js(first,'window.desktop.state()')).folder,path.join(root,'First'));
   assert.equal((await js(second,'window.desktop.state()')).folder,path.join(root,'Second'));
   await invoke(first,'open-library-folder');await invoke(second,'open-library-folder');
   assert.deepEqual(opened,[path.join(root,'First'),path.join(root,'Second')]);
   // Settings writes from each renderer must reach its own library profile.
   await js(first,`window.features.settings({profileId:${JSON.stringify(profiles[0])},batchSize:2})`);
   await js(second,`window.features.settings({profileId:${JSON.stringify(profiles[1])},batchSize:3})`);
   assert.equal(features.settings.profiles[0].batchSize,2);assert.equal(features.settings.profiles[1].batchSize,3);
   await js(second,'window.desktop.setUIScale(1.2)');
   assert.equal(first.webContents.getZoomFactor(),1.32);assert.equal(second.webContents.getZoomFactor(),1.32);
   await js(second,'window.desktop.setSidebar({width:220,hidden:true})');
   await wait(first,"document.getElementById('workspace').classList.contains('sidebar-hidden')");
   // Identically named tabs in different windows retain independent semantic queries.
   const {DatabaseSync}=require('node:sqlite');
   for(const profile of features.settings.profiles) {
    const database=new DatabaseSync(profile.database);
    for(const [name,values] of [['one.png',[1,0]],['two.png',[0,1]]]) {
     await fs.writeFile(path.join(profile.folder,name),'fixture');
     const vector=new Float32Array(512);vector.set(values);
     database.prepare('INSERT INTO images(file_name,file_path,embedding) VALUES(?,?,?)').run(name,name,Buffer.from(vector.buffer));
    }
    database.close();
   }
   manager.state.installed['pytorch-cpu']={status:'ready',imageCodecRevision:require('../src/catalog.cjs').imageCodecRevision};
   manager.state.downloaded['mobileclip2-s0']=true;
   manager.verifyRuntime=async()=>({identity:'fixture'});
   manager.run=async(_command,args,{onEvent}={})=>{const vector=Array(512).fill(0);vector[args[args.indexOf('--text')+1]==='one'?0:1]=1;onEvent?.({vector});return '';};
   await invoke(second,'recent:'+profiles[0]);await idle(second);
   await js(second,"window.desktop.useBackend('pytorch-cpu')");
   assert.equal((await js(first,'window.desktop.state()')).activeBackend,'pytorch-cpu','device changes reach other windows showing the same library');
   await invoke(second,'recent:'+profiles[1]);await idle(second);
   await js(second,"window.desktop.useBackend('pytorch-cpu')");
   await js(first,"window.features.query({text:'one',queryKey:'tab-1',limit:1})");
   await js(second,"window.features.query({text:'two',queryKey:'tab-1',limit:1})");
   assert.equal((await js(first,"window.features.similar({cached:true,queryKey:'tab-1',limit:1})")).items[0].file_name,'one.png');
   assert.equal((await js(second,"window.features.similar({cached:true,queryKey:'tab-1',limit:1})")).items[0].file_name,'two.png');
   await js(first,"window.features.forgetQuery('tab-1')");
   assert.equal((await js(second,"window.features.similar({cached:true,queryKey:'tab-1',limit:1})")).items[0].file_name,'two.png');
   await js(first,"window.heard=[];window.notificationSounds.play=async sound=>{window.heard.push(sound);};void 0");
   await js(second,"window.heard=[];window.notificationSounds.play=async sound=>{window.heard.push(sound);};void 0");
   second.focus();await pause(100);
   manager.history.add({id:'window-sound-fixture',kind:'sync',running:true,phase:'embedding',startedAt:Date.now(),message:'Fixture'});manager.emit();
   await until(async()=>((await js(first,'window.heard.length'))+(await js(second,'window.heard.length')))===1,'one sound across windows');
   assert.equal(await js(first,'window.heard.length'),0);assert.equal(await js(second,'window.heard.length'),1);
   manager.history.items=manager.history.items.filter(task=>task.id!=='window-sound-fixture');manager.emit();
   // A confirmation is delivered only to the originating window.
   await js(first,`window.removal=window.features.profiles({action:'remove',id:${JSON.stringify(profiles[0])}});void 0`);
   await wait(first,"document.getElementById('app-dialog').open");assert.equal(await js(second,"document.getElementById('app-dialog').open"),false);
   await js(first,"document.querySelector('#app-dialog button').click()");await js(first,'window.removal');
   assert.equal(features.settings.profiles.length,2);
   await invoke(second,'close-window');await until(()=>second.isDestroyed(),'close window');
   assert.equal((await js(first,'window.features.state()')).active,profiles[0]);
   // Last-tab closing waits for pending page work before closing its window.
   await js(first,"window.originalIdle=window.workspaceNavigation.whenIdle;window.workspaceNavigation.whenIdle=()=>new Promise(resolve=>{window.releaseClose=()=>{window.workspaceNavigation.whenIdle=window.originalIdle;resolve();};});void 0");
   await invoke(first,'close-tab');await wait(first,"typeof window.releaseClose==='function'");assert.equal(first.isDestroyed(),false);
   await js(first,'window.releaseClose()');await until(()=>first.isDestroyed(),'last tab closes window');
   await until(()=>Menu.getApplicationMenu().getMenuItemById('new-window').enabled,'reopen menu');
   const item=Menu.getApplicationMenu().getMenuItemById('new-window');item.click(item);
   await until(()=>BrowserWindow.getAllWindows().length===1,'reopened window');const reopened=BrowserWindow.getAllWindows()[0];await ready(reopened);
   assert.equal((await js(reopened,'window.features.state()')).active,profiles[1]);
   console.log('PASS: grouped tab/window actions, independent window selections and preferences, shared interface/device settings, isolated query caches, single notification sounds, owner-only confirmations, last-tab pending-work handling, surviving window and reopening after all windows close. Disposable libraries only.');
   clearTimeout(timer);for(const win of BrowserWindow.getAllWindows())win.destroy();await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});app.exit(0);
  }catch(error){console.error(error);clearTimeout(timer);app.exit(1);}
 });
});
require('../src/main.cjs');
