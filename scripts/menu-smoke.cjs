const {app,BrowserWindow,Menu,shell,nativeTheme}=require('electron');
const fs=require('node:fs/promises'),sync=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
if(process.platform!=='darwin'){console.log('Native macOS menu walkthrough requires macOS.');app.exit(0);}
const root=sync.realpathSync(sync.mkdtempSync(path.join(os.tmpdir(),'ivs-menu-')));app.setPath('userData',path.join(root,'settings'));app.getPreferredSystemLanguages=()=>['en-US'];
const {UpdateChecker}=require('../src/updates.cjs');let updateChecks=0;UpdateChecker.prototype.fetch=async function(){updateChecks++;return this.publish({status:'no-package'});};
const opened=[];shell.openExternal=async url=>{opened.push(url);};const folders=[];shell.openPath=async folder=>{folders.push(folder);return '';};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));const timer=setTimeout(()=>{console.error('Menu walkthrough timed out');app.exit(1);},60000);
app.on('web-contents-created',(_,web)=>{web.setBackgroundThrottling(false);web.once('did-finish-load',async()=>{
 const js=code=>web.executeJavaScript(code);
 const wait=async code=>{for(let i=0;i<250;i++){if(await js(code))return;await pause(20);}throw new Error('Timed out: '+code);};
 const menuWait=async predicate=>{for(let i=0;i<250;i++){if(predicate(Menu.getApplicationMenu()))return;await pause(20);}throw new Error('Menu state timed out');};
 const invoke=async id=>{const item=Menu.getApplicationMenu().getMenuItemById(id);assert.ok(item&&item.enabled,'Enabled menu item '+id);item.click(item,BrowserWindow.fromWebContents(web));await pause(25);};
 try{
  await wait("window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled");
  await menuWait(m=>m?.getMenuItemById('help-docs')?.enabled);
  assert.equal(Menu.getApplicationMenu().getMenuItemById('add-library').enabled,false);
  await js("document.getElementById('welcome-next').click();document.getElementById('setup-skip').click()");await wait("window.setupNavigation.current()==='library'");await js('window.workspaceNavigation.whenIdle()');
  const profiles=[];
  for(const name of ['First','Second']){const folder=path.join(root,name);await fs.mkdir(folder);await js(`window.features.profiles({action:'add',name:${JSON.stringify(name)},folder:${JSON.stringify(folder)},mode:'sqlite',modelId:'mobileclip2-s0'})`);profiles.push((await js('window.features.state()')).active);}
  await menuWait(m=>m.getMenuItemById('recent:'+profiles[0]));
  await invoke('recent:'+profiles[0]);await js('window.workspaceNavigation.whenIdle()');
  assert.equal((await js('window.features.state()')).active,profiles[0]);
  await menuWait(m=>m.getMenuItemById('open-recent').submenu.items[0].id==='recent:'+profiles[0]);
  await invoke('open-library-folder');assert.equal(folders[0],path.join(root,'First'));
  for(const [id,page] of [['page:Interface','Interface'],['page:Maintenance','Maintenance'],['help-about','About']]){
   await invoke(id);await js('window.workspaceNavigation.whenIdle()');assert.equal(await js("document.querySelector('#workflows').dataset.page"),page);
  }
  await invoke('page:Embedding models');assert.equal(await js('window.setupNavigation.current()'),'models');
  await invoke('page:Embedding backends');assert.equal(await js('window.setupNavigation.current()'),'backends');
  await invoke('page:Interface');await js('window.workspaceNavigation.whenIdle()');
  await invoke('appearance:light');await js('window.workspaceNavigation.whenIdle()');assert.equal(nativeTheme.themeSource,'light');assert.equal(await js("document.getElementById('interface-light-mode').checked"),true);
  await invoke('appearance:system');await js('window.workspaceNavigation.whenIdle()');assert.equal(nativeTheme.themeSource,'system');
  await invoke('zoom-in');await js('window.workspaceNavigation.whenIdle()');assert.equal(await js("window.desktop.state().then(s=>s.uiScale)"),1.1);
  await invoke('zoom-reset');await js('window.workspaceNavigation.whenIdle()');assert.equal(web.getZoomFactor(),1.1);
  await invoke('toggle-sidebar');await wait("document.getElementById('workspace').classList.contains('sidebar-hidden')");await menuWait(m=>m.getMenuItemById('toggle-sidebar').label==='Show sidebar');
  await invoke('toggle-sidebar');await wait("!document.getElementById('workspace').classList.contains('sidebar-hidden')");
  // Edit shortcuts remain usable despite having no visible Edit menu.
  await invoke('page:Vibe Search');await js('window.workspaceNavigation.whenIdle()');
  app.focus({steal:true});BrowserWindow.fromWebContents(web).focus();web.focus();await pause(150);await js("document.getElementById('wf-text').value='menu clipboard fixture';document.getElementById('wf-text').focus()");
  web.sendInputEvent({type:'keyDown',keyCode:'A',modifiers:['meta']});web.sendInputEvent({type:'keyUp',keyCode:'A',modifiers:['meta']});await pause(100);
  assert.equal(await js("document.getElementById('wf-text').selectionStart"),0);assert.equal(await js("document.getElementById('wf-text').selectionEnd"),'menu clipboard fixture'.length);
  const checksBeforeMenu=updateChecks;
  await invoke('help-updates');await js('window.workspaceNavigation.whenIdle()');assert.equal(updateChecks,checksBeforeMenu+1,'The menu starts one check in addition to any startup check');assert.equal(await js("document.querySelector('#workflows').dataset.page"),'About');
  for(const id of ['help-docs','help-github','help-issues'])await invoke(id);
  assert.deepEqual(opened,['https://github.com/RenWuJun/image-vibe-seeker/wiki','https://github.com/RenWuJun/image-vibe-seeker','https://github.com/RenWuJun/image-vibe-seeker/issues']);
  await js("document.getElementById('app-dialog').showModal()");await menuWait(m=>!m.getMenuItemById('add-library').enabled);await js("document.getElementById('app-dialog').close()");await menuWait(m=>m.getMenuItemById('add-library').enabled);
  for(const locale of ['zh-Hans','es','ja','fr','de','ru','ko','en']){await js(`window.desktop.setLanguage(${JSON.stringify(locale)})`);const catalogue=require('../src/locales/'+locale+'.json');await menuWait(m=>m.items[1].label===catalogue.File);}
  await invoke('add-library');assert.equal(await js('window.setupNavigation.current()'),'setup');await menuWait(m=>!m.getMenuItemById('page:Home').enabled);
  const saved=JSON.parse(await fs.readFile(path.join(root,'settings','desktop','libraries','profiles.json'),'utf8'));assert.equal(saved.recentLibraries[0],profiles[0]);
  console.log('PASS: macOS menu structure, recent libraries/persistence, current folder, grouped pages, theme/scale/sidebar, standard text shortcuts, About/update checking, trusted Help links, modal/onboarding locks and all eight languages. OS folder/browser opening and updates mocked.');
  clearTimeout(timer);for(const win of BrowserWindow.getAllWindows())win.destroy();await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});app.exit(0);
 }catch(error){console.error(error);clearTimeout(timer);app.exit(1);}
});});require('../src/main.cjs');
