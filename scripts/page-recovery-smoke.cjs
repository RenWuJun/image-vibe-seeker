// Regression walkthrough for unavailable libraries, delayed page reads, rule validation and resource actions.
const {app, BrowserWindow, dialog, shell} = require('electron');
const fs = require('node:fs/promises'), sync = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const {BackendManager} = require('../src/backend-manager.cjs');
const {Features} = require('../src/features.cjs');
const appDialogs = require('../src/app-dialogs.cjs');
const root = sync.mkdtempSync(path.join(os.tmpdir(), 'ivs-page-recovery-'));
app.setPath('userData', path.join(root, 'settings')); app.getPreferredSystemLanguages=()=>['en-US'];
let manager, features, releaseRead;
const initManager = BackendManager.prototype.init, initFeatures = Features.prototype.init;
BackendManager.prototype.init = async function (...args) {manager=this;return initManager.apply(this,args);};
Features.prototype.init = async function () {await initFeatures.call(this); features=this;};
const trashed=[];
shell.trashItem=async file=>{trashed.push(file);await fs.rename(file,file+'.binned');};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const timer=setTimeout(()=>{console.error('Page recovery walkthrough timed out');app.exit(1);},60000);
app.on('web-contents-created', (_, web)=>{
  web.setBackgroundThrottling(false);
  web.once('did-finish-load', async()=>{
    const js=code=>web.executeJavaScript(code);
    const wait=async code=>{for(let i=0;i<250;i++){if(await js(code))return;await pause(20);}throw new Error('Timed out: '+code);};
    const click=id=>js(`document.getElementById(${JSON.stringify(id)}).click()`);
    const page=async name=>{await js(`document.querySelector('[data-route="${name}"]').click()`);await js('window.workspaceNavigation.whenIdle()');};
    try {
      await wait("window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled");
      await click('welcome-next');await click('setup-skip');await wait("window.setupNavigation.current()==='library'");
      await js('window.workspaceNavigation.whenIdle()');
      const profiles=[];
      for(const name of ['A','B']) {
        const folder=path.join(root,name);await fs.mkdir(folder);
        await js(`window.features.profiles({action:'add',mode:'sqlite',name:${JSON.stringify(name)},folder:${JSON.stringify(folder)},modelId:'mobileclip2-s0'})`);
        profiles.push({...features.profile});
      }
      const [a,b]=profiles;
      await fs.rename(a.database,a.database+'.held');
      await page('Home');
      await js(`document.querySelector('.home-library-tile[data-library-id="${a.id}"]').closest('.home-library-block').querySelector('.home-library-maintenance').click()`);
      await js('window.workspaceNavigation.whenIdle()');
      assert.equal(features.profile.id,a.id);
      assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Maintenance');
      assert.equal(await js("document.getElementById('maintenance-sync').disabled"),false);
      assert.match(await js("document.querySelector('.library-connection-details').textContent"),/database missing/);
      await assert.rejects(fs.access(a.database));
      await fs.rename(a.database+'.held',a.database);
      await js(`window.features.profiles({action:'switch',id:${JSON.stringify(a.id)}})`);
      // A slow request freezes A, including a subsequently selected page, but not B or Interface.
      const originalStats=features.stats;
      let entered, heldOnce=false;
      const started=new Promise(resolve=>{entered=resolve;});
      const held=new Promise(resolve=>{releaseRead=resolve;});
      features.stats=async function (...args) {if(!heldOnce){heldOnce=true;entered();await held;}return originalStats.apply(this,args);};
      await js(`document.querySelector('[data-route="Score Oracle"]').click()`);await started;
      await js(`document.querySelector('[data-route="Maintenance"]').click()`);
      await wait("document.getElementById('maintenance-sync') && document.getElementById('workflow-body').getAttribute('aria-busy')==='true'");
      assert.equal(await js("document.getElementById('maintenance-sync').closest('[inert]')!==null"),true);
      await js(`document.querySelector('[data-route="Interface"]').click()`);
      await wait("document.getElementById('interface-scale')!==null");
      assert.equal(await js("document.getElementById('interface-scale').closest('[inert]')!==null"),false);
      await js(`document.querySelector('[data-route="Home"]').click()`);
      await wait("document.querySelector('.home-libraries')!==null");
      assert.equal(await js("document.querySelector('.home-libraries').inert"),false);
      await js(`document.querySelector('.home-library-tile[data-library-id="${b.id}"]').click()`);
      await wait(`window.features.state().then(s=>s.active===${JSON.stringify(b.id)})`);
      await wait("document.querySelector('.home-chart-section') && document.getElementById('workflow-body').getAttribute('aria-busy')==='false'");
      releaseRead();await js('window.workspaceNavigation.whenIdle()');features.stats=originalStats;
      assert.equal(await js("[...document.querySelectorAll('#workflow-body button')].some(b=>b.textContent==='Run prediction')"),false);
      assert.equal(await js("document.getElementById('workflow-body').getAttribute('aria-busy')"),'false');
      // Invalid rules warn immediately, never overwrite the saved set, and disable scoring.
      await page('Score and sidecar');
      const saved=structuredClone(features.settings.rules);
      for(const text of ['99: favorite','bad format','5:','-1: bad','2.5: bad','']) {
        await js(`document.getElementById('scoring-rules').value=${JSON.stringify(text)};document.getElementById('scoring-rules').dispatchEvent(new Event('input'))`);
        assert.equal(await js("document.getElementById('scoring-rules').getAttribute('aria-invalid')"),'true');
        assert.match(await js("document.getElementById('scoring-rules-status').textContent"),/⚠.*not saved/);
        assert.equal(await js("document.getElementById('sidecar-score-all').disabled"),true);
        await js('window.workspaceNavigation.whenIdle()');assert.deepEqual(features.settings.rules,saved);
      }
      await assert.rejects(js('window.features.settings({rules:[{score:99,tag:"favorite"}]})'),/0 to 10/);
      await js("document.getElementById('scoring-rules').value='10: favorite';document.getElementById('scoring-rules').dispatchEvent(new Event('input'))");
      await js('window.workspaceNavigation.whenIdle()');assert.deepEqual(features.settings.rules,[{score:10,tag:'favorite'}]);
      assert.equal(await js("document.getElementById('sidecar-score-all').disabled"),false);
      // Cancel and fail an import; both must leave a usable button.
      await wait("window.desktop.state().then(s=>s.hardwareStatus==='ready')");
      manager.state.installed['pytorch-cpu']={status:'ready'};manager.verifyRuntime=async()=>({identity:'fixture-cpu'});
      await js("window.desktop.useBackend('pytorch-cpu')");
      dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]});
      await click('open-models');
      const importButton="[...document.querySelectorAll('#model-list button')].find(b=>b.textContent==='Import weights')";
      await wait(`!(${importButton}).disabled`);await js(`(${importButton}).click()`);await pause(100);
      assert.equal(await js(`(${importButton}).disabled`),false);
      dialog.showOpenDialog=async()=>{throw new Error('Fixture picker failure');};
      await js(`(${importButton}).click()`);await wait("document.getElementById('backend-error').textContent.includes('Fixture picker failure')");
      assert.equal(await js(`(${importButton}).disabled`),false);
      // Deletion must not require a working GPU/runtime, and cancelling must restore its button.
      manager.state.installed['pytorch-cuda']={status:'ready'};
      manager.runtimeChecks['pytorch-cuda']={available:false};manager.emit();
      const backendFolder=path.join(manager.root,'backends','pytorch-cuda');await fs.mkdir(backendFolder,{recursive:true});
      await click('open-backends');
      const deleteButton="[...document.querySelectorAll('#backend-list .manager-row')].find(r=>r.textContent.includes('NVIDIA')).querySelector('.row-actions button:last-child')";
      appDialogs.confirmBin=async()=>({response:0});
      await wait(`Boolean(${deleteButton})`);await js(`(${deleteButton}).click()`);await pause(100);
      assert.equal(await js(`(${deleteButton}).disabled`),false);await fs.access(backendFolder);
      appDialogs.confirmBin=async()=>({response:1});
      await js(`(${deleteButton}).click()`);await wait("window.desktop.state().then(s=>!s.installed['pytorch-cuda'])");
      assert.ok(trashed.includes(backendFolder));
      console.log('PASS: missing inactive library recovery, per-library read locks, usable Home selector/other library/Interface, stale response suppression, invalid-rule warning/no-save, cancelled/failed action recovery, unavailable backend deletion. Disposable data and mocked hardware/dialogs only.');
      clearTimeout(timer);for(const win of BrowserWindow.getAllWindows())win.destroy();await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});app.exit(0);
    } catch(error) {releaseRead?.();console.error(error);clearTimeout(timer);app.exit(1);}
  });
});
require('../src/main.cjs');
