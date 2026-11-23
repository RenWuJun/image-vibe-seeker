// About navigation and release checks with disposable settings and no network/downloads.
const {app, BrowserWindow, shell} = require('electron');
const fs = require('node:fs/promises'), sync = require('node:fs'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
const {BackendManager} = require('../src/backend-manager.cjs');
const {UpdateChecker, version, links} = require('../src/updates.cjs');
const root = sync.mkdtempSync(path.join(os.tmpdir(),'ivs-about-'));
app.setPath('userData',path.join(root,'settings')); app.getPreferredSystemLanguages=()=>['en-US'];
let manager, calls=0, finishStartup;
const init = BackendManager.prototype.init;
BackendManager.prototype.init = async function (...args) {manager=this;return init.apply(this,args);};
const fetch = UpdateChecker.prototype.fetch;
UpdateChecker.prototype.fetch = function () {
  this.target={platform:'darwin',arch:'arm64',currentVersion:version};
  this.request=async()=>{
    calls++;
    if(calls===1) await new Promise(resolve=>{finishStartup=resolve;});
    if(calls===3) throw Object.assign(new Error(),{status:429});
    return [{tag_name:'v99.0.0',assets:[{name:'Image-Vibe-Seeker-99.0.0-arm64.dmg',state:'uploaded',browser_download_url:links.repository+'/releases/download/v99.0.0/Image-Vibe-Seeker-99.0.0-arm64.dmg'}]}];
  };
  return fetch.call(this);
};
const opened=[];shell.openExternal=async url=>{opened.push(url);};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const timer=setTimeout(()=>{console.error('About walkthrough timed out');app.exit(1);},60000);
app.on('web-contents-created',(_,web)=>{
 web.setBackgroundThrottling(false);
 web.once('did-finish-load',async()=>{
  const js=code=>web.executeJavaScript(code);
  const wait=async code=>{for(let i=0;i<250;i++){if(await js(code))return;await pause(20);}throw new Error('Timed out: '+code);};
  const click=id=>js(`document.getElementById(${JSON.stringify(id)}).click()`);
  const page=async name=>{await js(`document.querySelector('[data-route="${name}"]').click()`);await js('window.workspaceNavigation.whenIdle()');};
  try {
   await wait("window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled");
   await click('welcome-next');await click('setup-skip');await wait("window.setupNavigation.current()==='library'");
   await js('window.workspaceNavigation.whenIdle()');
   assert.equal(calls,1);
   assert.equal(await js("document.querySelector('#settings-nav button:last-child').dataset.route"),'About');
   assert.equal(await js("document.querySelector('.home-identity .version').textContent"),'v'+version);
   await js("document.querySelector('.home-app-name').click()");await js('window.workspaceNavigation.whenIdle()');
   assert.equal(await js("document.getElementById('about-auto-updates').checked"),true);
   assert.equal(await js("document.getElementById('about-check-updates').disabled"),true);
   assert.match(await js("document.getElementById('about-update-status').textContent"),/Checking/);
   assert.match(await js("document.getElementById('workflow-body').textContent"),/Wujun Ren · 任无君/);
   finishStartup();await wait("!document.getElementById('about-download-update').hidden");
   assert.match(await js("document.getElementById('about-update-status').textContent"),/99.0.0/);
   await click('about-download-update');await js('window.workspaceNavigation.whenIdle()');
   assert.equal(opened.length,1);assert.match(opened[0],/releases\/download\/v99.0.0/);
   await js("[...document.querySelectorAll('#workflow-body button')].find(b=>b.textContent==='GitHub repository').click()");
   await js('window.workspaceNavigation.whenIdle()');assert.equal(opened[1],links.repository);
   await click('about-auto-updates');await js('window.workspaceNavigation.whenIdle()');
   assert.equal(manager.state.autoCheckUpdates,false);
   assert.equal(JSON.parse(await fs.readFile(path.join(manager.root,'settings.json'),'utf8')).autoCheckUpdates,false);
   await page('Home');await js("document.querySelector('.home-identity .version').click()");await js('window.workspaceNavigation.whenIdle()');
   assert.equal(await js("document.querySelector('#workflows').dataset.page"),'About');
   for(const locale of ['en','zh-Hans','es','ja','fr','de','ru','ko']) {
    await js(`window.desktop.setLanguage(${JSON.stringify(locale)})`);
    const catalog=require('../src/locales/'+locale+'.json');
    await wait(`document.querySelector('#workflows h1').textContent===${JSON.stringify(catalog.About)}`);
    assert.equal(await js("document.getElementById('about-update-status').textContent"),catalog['Version {0} is available.'].replace('{0}','99.0.0'));
   }
   await js("window.desktop.setLanguage('en')");
   await click('about-check-updates');await js('window.workspaceNavigation.whenIdle()');assert.equal(calls,2);
   await click('about-check-updates');await js('window.workspaceNavigation.whenIdle()');
   assert.match(await js("document.getElementById('about-update-status').textContent"),/request limit/);
   assert.equal(await js("document.getElementById('about-download-update').hidden"),true);
   // Reloading the renderer must not run a second startup check.
   await new Promise(resolve=>{web.once('did-finish-load',resolve);web.reload();});
   await wait("window.setupNavigation?.current()==='library' && !!window.workspaceNavigation");
   await js('window.workspaceNavigation.whenIdle()');await page('About');
   assert.equal(calls,3);assert.equal(await js("document.getElementById('about-auto-updates').checked"),false);
   await fs.writeFile(path.join(root,'about.png'),(await web.capturePage()).toPNG());
   console.log('PASS: startup check, Home title/version links, Settings position, localized About/status in eight languages, safe external links, manual retry, failure state, persisted opt-out and no repeat on reload. Screenshot: '+path.join(root,'about.png'));
   clearTimeout(timer);for(const win of BrowserWindow.getAllWindows())win.destroy();app.exit(0);
  } catch(error) {console.error(error);clearTimeout(timer);app.exit(1);}
 });
});
require('../src/main.cjs');
