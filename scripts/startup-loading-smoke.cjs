// Slow-device/slow-database startup without real inference, downloads or user data.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {BackendManager}=require('../src/backend-manager.cjs');
const {Features}=require('../src/features.cjs');
const firstRun=process.argv.includes('--first-run');
const detectedVendor=process.platform==='darwin' && process.arch==='arm64' ? 'apple' : process.arch==='x64' && ['linux','win32'].includes(process.platform) ? 'nvidia' : 'cpu';
let root,manager,features,releaseHardware,releaseStats,releaseCache,checks=0,cacheBefore,cacheAfter;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const timer=setTimeout(()=>{console.error('Startup loading walkthrough timed out');app.exit(1);},60000);
async function seed(){
 root=await fs.mkdtemp(path.join(os.tmpdir(),'ivs-startup-loading-'));app.setPath('userData',root);app.getPreferredSystemLanguages=()=>['en-US'];
 let a,b;
 if(!firstRun){
  const m=new BackendManager(path.join(root,'desktop'),()=>{},{detectHardware:async()=>({vendor:'cpu',description:'Fixture CPU'})});await m.init();
  m.state.setupComplete=true;m.state.appearanceMode='light';m.state.uiScale=1.25;await m.save();
  const f=new Features(m);await f.init();
  for(const name of ['A','B']){const folder=path.join(root,name);await fs.mkdir(folder);await f.add({name,folder,mode:'sqlite',modelId:'mobileclip2-s0'});}
  [a,b]=f.settings.profiles;await f.switch(a.id);
 }
 const init=BackendManager.prototype.init;
 BackendManager.prototype.init=async function(options){manager=this;this.detectHardware=()=>{checks++;return new Promise(resolve=>{releaseHardware=()=>resolve({vendor:detectedVendor,cudaAvailable:detectedVendor==='nvidia',description:'Fixture detected GPU'});});};return init.call(this,options);};
 const initFeatures=Features.prototype.init,stats=Features.prototype.stats;
 Features.prototype.init=async function(){await initFeatures.call(this);features=this;};
 let holdStats=true;
 Features.prototype.stats=async function(...args){if(holdStats){holdStats=false;await new Promise(resolve=>{releaseStats=resolve;});}return stats.apply(this,args);};
 Features.prototype.restoreCachedLibrary=async function(){if(cacheBefore!==undefined)return false;cacheBefore=this.profile?.id;await new Promise(resolve=>{releaseCache=resolve;});cacheAfter=this.profile?.id;return false;};
 app.on('web-contents-created',(_,web)=>{web.setBackgroundThrottling(false);web.once('did-finish-load',async()=>{
  const js=code=>web.executeJavaScript(code);
  const wait=async code=>{for(let i=0;i<300;i++){if(await js(code))return;await pause(20);}throw new Error('Timed out: '+code);};
  const page=async name=>{await js(`document.querySelector('[data-route="${name}"]').click()`);await wait(`document.querySelector('#workflows').dataset.page===${JSON.stringify(name)}`);};
  try{
   if(firstRun){
    await wait("window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled");
    while(!releaseHardware)await pause(20);
    assert.equal(manager.snapshot().hardwareStatus,'checking');
    await js("document.getElementById('welcome-next').click()");await wait("window.setupNavigation.current()==='setup'");
    assert.equal(await js("document.getElementById('setup-folder').disabled"),false);
    assert.equal(await js("document.getElementById('setup-model').disabled"),false);
    assert.equal(await js("document.getElementById('setup-device').disabled"),true);
    assert.equal(await js("document.getElementById('setup-install').disabled"),true);
    assert.match(await js("document.getElementById('hardware-detected').textContent"),/Checking embedding devices/);
    releaseHardware();await wait("!document.getElementById('setup-device').disabled");
    assert.equal(await js("document.getElementById('setup-device').value"),detectedVendor);
    assert.equal(cacheBefore,undefined);
   }else{
    await wait("document.querySelector('#workflows h1')?.textContent==='Home' && !!document.querySelector('.home-chart-loading')");
    while(!releaseHardware || !releaseCache || !releaseStats)await pause(20);
    assert.equal(manager.snapshot().hardwareStatus,'checking');
    assert.equal(web.getZoomFactor(),1.375);
    assert.equal(await js("window.desktop.state().then(s=>s.appearanceMode)"),'light');
    assert.match(await js("document.querySelector('.home-summary').textContent"),/Total images—Scored images—/);
    assert.equal(await js("document.querySelector('.home-libraries').inert"),false);
    assert.equal(await js("document.getElementById('navigate-back').disabled"),true);
    await page('Interface');await wait("!!document.getElementById('interface-scale')");
    assert.equal(await js("!!document.getElementById('interface-scale').closest('[inert]')"),false);
    await page('Home');await wait("!!document.querySelector('.home-libraries')");
    await js(`document.querySelector('.home-library-tile[data-library-id="${b.id}"]').click()`);
    await wait(`window.features.state().then(s=>s.active===${JSON.stringify(b.id)})`);
    while(manager.operations.owner)await pause(20);
    await page('Vibe Search');await wait("!!document.getElementById('wf-basic-search')");
    await js("document.getElementById('wf-text').value='test';document.getElementById('wf-text').dispatchEvent(new Event('input'))");
    assert.equal(await js("document.getElementById('wf-basic-search').disabled"),false);
    assert.equal(await js("document.getElementById('wf-vibe-search').disabled"),true);
    releaseStats();releaseCache();await pause(50);
    assert.equal(cacheBefore,a.id);assert.equal(cacheAfter,a.id);
    assert.equal(await js("document.querySelector('#workflows').dataset.page"),'Vibe Search');
    releaseHardware();await wait("!document.getElementById('wf-vibe-search').disabled");
    assert.equal(manager.history.items.some(t=>t.kind==='hardware-change'),false);
    await page('Maintenance');await wait("!!document.getElementById('maintenance-sync')");
    assert.equal(await js("document.getElementById('maintenance-sync').disabled"),false);
    await js('window.desktop.startupReady()');assert.equal(checks,1);
    await page('Home');await wait("!!document.querySelector('canvas')");
    assert.equal(await js("document.querySelector('.home-chart-loading')===null"),true);
   }
   console.log('PASS: '+(firstRun?'Welcome and editable setup before hardware completion; correct automatic device selection afterward.':'Home/placeholders before stalled checks, saved theme/scale, usable navigation and other library, Basic Search enabled/Vibe Search blocked, stale read protection, captured cache-recovery library, no repeated startup checks.'));
   clearTimeout(timer);for(const win of BrowserWindow.getAllWindows())win.destroy();await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});app.exit(0);
  }catch(error){console.error(error);clearTimeout(timer);app.exit(1);}
 });});
 require('../src/main.cjs');
}
seed().catch(error=>{console.error(error);clearTimeout(timer);app.exit(1);});
