// Node orchestrates two real Electron launches; all data and bin actions are disposable.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

if (!process.versions.electron) {
  (async () => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ivs-reset-gui-')));
    const {spawn} = require('node:child_process');
    const child = spawn(require('electron'), [__filename, '--disable-gpu', '--disable-update-check', ...(process.env.IVS_TEST_DISABLE_SANDBOX==='1' ? ['--no-sandbox'] : []), `--reset-test-root=${root}`], {stdio:'inherit'});
    try {
      await new Promise((resolve,reject) => { child.on('error',reject); child.on('exit',code => code===0 ? resolve() : reject(new Error('Reset test exited: '+code))); });
      let result;
      for (let i=0;i<200;i++) {
        result = await fs.readFile(path.join(root,'result.json'),'utf8').catch(error => { if(error.code==='ENOENT')return null; throw error; });
        if(result)break;
        await delay(100);
      }
      assert.ok(result,'Restart did not finish');
      const report=JSON.parse(result);assert.equal(report.ok,true,report.error);
      console.log('PASS: Experimental-only reset button, custom confirmation/cancel, bin failure recovery, library preservation and real relaunch to Welcome.');
      await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});
    } catch(error) { console.error(error);console.error(await fs.readFile(path.join(root,'result.json'),'utf8').catch(()=>''));console.error('Fixture retained at '+root);process.exitCode=1; }
  })();
} else {
  const {app,BrowserWindow,shell,dialog} = require('electron');
  const root = app.commandLine.getSwitchValue('reset-test-root');
  assert.ok(root && path.basename(root).startsWith('ivs-reset-gui-'));
  const userData=path.join(root,'settings'), data=path.join(userData,'desktop'), images=path.join(root,'images'), bin=path.join(root,'bin');
  app.setPath('userData',userData);
  for(const name of ['showMessageBox','showErrorBox'])dialog[name]=()=>{throw new Error('Native dialog used');};
  let failBin=true;
  shell.trashItem=async target=>{
    assert.equal(target,data);
    if(failBin)throw new Error('Fixture bin unavailable');
    await fs.rename(target,bin);
  };
  const finish=async error=>{
    clearTimeout(timer);
    await fs.writeFile(path.join(root,'result.json'),JSON.stringify({ok:!error,error:error?.stack}));
    for(const win of BrowserWindow.getAllWindows())win.destroy();
    app.exit(error?1:0);
  };
  const timer=setTimeout(()=>finish(new Error('Reset GUI timed out')),25000);
  (async()=>{
    const restarted=await fs.access(path.join(root,'expected.json')).then(()=>true,()=>false);
    if(!restarted) {
      const {BackendManager}=require('../src/backend-manager.cjs'),{Features}=require('../src/features.cjs');
      await fs.mkdir(images);
      const manager=new BackendManager(data,()=>{});await manager.init();
      const features=new Features(manager);await features.init();await features.add({folder:images,name:'Keep',modelId:'mobileclip2-s0'});
      manager.state.setupComplete=true;await manager.save();
      await fs.writeFile(path.join(images,'photo.png'),'keep image');
      await fs.writeFile(path.join(images,'photo.md'),'keep sidecar');
      await fs.mkdir(path.join(data,'models'));await fs.writeFile(path.join(data,'models','fixture.bin'),'model fixture');
      await fs.writeFile(path.join(root,'expected.json'),JSON.stringify({database:features.profile.database,bytes:(await fs.readFile(features.profile.database)).toString('base64')}));
    }
    const expected=JSON.parse(await fs.readFile(path.join(root,'expected.json'),'utf8'));
    app.on('web-contents-created',(_event,contents)=>{
      contents.setBackgroundThrottling(false);
      contents.once('did-finish-load',async()=>{
        const js=source=>contents.executeJavaScript(source).catch(error=>{throw new Error(source+'\n'+error.message);});
        const wait=async source=>{for(let i=0;i<200;i++){if(await js(source))return;await delay(25);}throw new Error('Timed out: '+source);};
        try {
          if(restarted) {
            await wait("window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled");
            assert.equal(await js('window.desktop.state().then(s=>s.setupComplete)'),false);
            assert.deepEqual(await js('window.features.state().then(s=>s.profiles)'),[]);
            await fs.access(path.join(bin,'models','fixture.bin'));
            assert.equal((await fs.readFile(expected.database)).toString('base64'),expected.bytes);
            assert.equal(await fs.readFile(path.join(images,'photo.png'),'utf8'),'keep image');
            assert.equal(await fs.readFile(path.join(images,'photo.md'),'utf8'),'keep sidecar');
            return finish();
          }
          await wait("document.querySelector('#workflows h1')?.textContent==='Home'");
          await js('window.workspaceNavigation.whenIdle()');
          await js("document.querySelector('[data-route=Experimental]').click()");await js('window.workspaceNavigation.whenIdle()');
          assert.equal(await js("document.querySelectorAll('#workflow-body button').length"),1);
          assert.equal(await js("!!document.querySelector('#settings-nav [data-route=Experimental]')"),true);
          assert.equal(await js("document.getElementById('experimental-monitor').checked"),false);
          assert.equal(await js("window.desktop.state().then(s=>s.monitorLibraries)"),false);
          await js("document.getElementById('experimental-monitor').click()");await js('window.workspaceNavigation.whenIdle()');
          assert.equal(await js("window.desktop.state().then(s=>s.monitorLibraries)"),true);
          assert.equal(JSON.parse(await fs.readFile(path.join(data,'settings.json'),'utf8')).monitorLibraries,true);
          await js("document.getElementById('experimental-monitor').click()");await js('window.workspaceNavigation.whenIdle()');
          assert.equal(await js("window.desktop.state().then(s=>s.monitorLibraries)"),false);
          await wait("!document.getElementById('experimental-reset').disabled");
          await js("document.getElementById('experimental-reset').click()");await wait("document.getElementById('app-dialog').open");
          await js("document.querySelector('#app-dialog button[data-response=\"0\"]').click()");await js('window.workspaceNavigation.whenIdle()');
          await fs.access(path.join(data,'settings.json'));
          await wait("!document.getElementById('experimental-reset').disabled");
          await js("document.getElementById('experimental-reset').click()");await wait("document.getElementById('app-dialog').open");
          await js("document.querySelector('#app-dialog button[data-response=\"1\"]').click()");await js('window.workspaceNavigation.whenIdle()');
          assert.match(await js("document.getElementById('workflow-message').textContent"),/Fixture bin unavailable/);
          await fs.access(path.join(data,'settings.json'));
          failBin=false;
          await wait("!document.getElementById('experimental-reset').disabled");
          await js("document.getElementById('experimental-reset').click()");await wait("document.getElementById('app-dialog').open");
          clearTimeout(timer);
          await js("document.querySelector('#app-dialog button[data-response=\"1\"]').click()");
          // The real application relaunches this script with the same isolated arguments.
        } catch(error) { await finish(error); }
      });
    });
    require('../src/main.cjs');
  })().catch(finish);
}
