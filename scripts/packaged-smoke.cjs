// Launch the actual packaged executable: the app uses only its bundle, without renderer mocks or live user data.
const fs = require("node:fs/promises"), path = require("node:path"), os = require("node:os");
const {spawn, execFileSync} = require("node:child_process");
const net = require("node:net"), assert = require("node:assert/strict");
const sharp = require("sharp");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const mac = process.platform === "darwin";
const bundle = path.resolve(process.argv[2] || (mac ? "dist/mac-arm64/Image Vibe Seeker.app" : "dist/linux-unpacked"));
const resources = path.join(bundle, mac ? "Contents/Resources" : "resources");
const executable = path.join(bundle, mac ? "Contents/MacOS/Image Vibe Seeker" : process.env.IVS_TEST_APPIMAGE_LAUNCHER === "1" ? "AppRun" : "image-vibe-seeker");
let child, socket;
async function connect(port) {
  for (let i=0;i<150;i++) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error("Packaged app exited: " + (child.signalCode || child.exitCode));
    try {
      const targets = await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
      const target = targets.find(t=>t.type==="page" && t.url.endsWith("/src/index.html"));
      if (target) {
        socket = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
        let serial=0;const pending=new Map();
        socket.onmessage=event=>{
          const message=JSON.parse(event.data), request=pending.get(message.id);
          if(!request)return;pending.delete(message.id);
          message.error?request.reject(new Error(JSON.stringify(message.error))):request.resolve(message.result);
        };
        return (method,params={})=>new Promise((resolve,reject)=>{
          const id=++serial;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));
        });
      }
    }catch{}
    await sleep(100);
  }
  throw new Error("Could not connect to packaged app.");
}
async function stop(){
  socket?.close();socket=null;
  if(child && child.exitCode===null && child.signalCode===null){
    const exited=new Promise(resolve=>child.once("exit",resolve));
    child.kill("SIGTERM");await exited;
  }
}
(async()=>{
 const root=await fs.mkdtemp(path.join(process.env.IVS_TEST_TEMP_ROOT || os.tmpdir(),"ivs-packaged-"));
 const profile=path.join(root,"profile"), images=path.join(root,"images");
 const report=path.resolve(process.env.IVS_PACKAGED_TEST_REPORT || "dist/packaged-test");await fs.mkdir(report,{recursive:true});
 await fs.mkdir(images);await fs.mkdir(profile);
 await sharp({create:{width:120,height:60,channels:3,background:"#777777"}}).png().toFile(path.join(images,"test.png"));
 const formatFixtures = ['red.jfif', 'red.jpe', 'red.bmp', 'red.tif', 'red.tiff', 'red.avif', 'red.heic', 'red.heif', 'animated.avif', 'primary.heic'];
 for (const name of formatFixtures) await fs.copyFile(path.join(__dirname, '../test/fixtures/image-formats', name), path.join(images, name));
 const imageCount = 1 + formatFixtures.length;
 const worker=path.join(resources,"app.asar.unpacked/src/embedding_worker.py");
 await fs.access(worker);
 if(mac) execFileSync("/usr/bin/codesign",["--verify","--deep","--strict",bundle]);
 const {pythonCandidates}=require("../src/platform.cjs");
 let workerStarted=false;
 for(const {command,args} of pythonCandidates()){
   try {
     const help=execFileSync(command,[...args,worker,"--help"],{encoding:"utf8",timeout:10000,stdio:["ignore","pipe","pipe"]});
     assert.match(help,/--weight-identity/);workerStarted=true;break;
   }catch{}
 }
 assert.ok(workerStarted,"The unpacked Python worker must execute from the packaged bundle.");
 if(mac) execFileSync("/usr/bin/codesign",["--verify","--deep","--strict",bundle]);
 const server=net.createServer();await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const port=server.address().port;await new Promise(resolve=>server.close(resolve));
 let logs="";
 const launch=async()=>{
   child=spawn(executable,["--user-data-dir="+profile,"--remote-debugging-port="+port,"--remote-debugging-address=127.0.0.1", ...(process.env.IVS_TEST_DISABLE_SANDBOX === "1" ? ["--no-sandbox"] : [])],{cwd:root,env:{...process.env,ELECTRON_RUN_AS_NODE:"",...(!mac ? {XDG_DATA_HOME:path.join(root,"xdg-data")} : {})},stdio:["ignore","pipe","pipe"]});
   child.stdout.on("data",chunk=>logs+=chunk);child.stderr.on("data",chunk=>logs+=chunk);
   const command=await connect(port);
   const js=async expression=>{
     const response=await command("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});
     if(response.exceptionDetails)throw new Error(response.exceptionDetails.exception?.description||JSON.stringify(response.exceptionDetails));
     return response.result.value;
   };
   const wait=async expression=>{
     for(let i=0;i<150;i++){if(await js(expression))return;await sleep(100);}
     throw new Error("Timed out: "+expression);
   };
   return {command,js,wait};
 };
 const timeout=setTimeout(()=>{console.error("Packaged smoke timed out");child?.kill("SIGKILL");process.exit(1);},60000);
 try {
   let {command,js,wait}=await launch();
   await wait("window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled");
   await js("document.getElementById('welcome-next').click()");
   await wait("window.setupNavigation?.current()==='setup' && !!document.getElementById('setup-model').value");
   await js("i18n.ready");
   const locales=await js("window.desktop.translations().then(bundle=>Object.keys(bundle.catalogues))");
   assert.deepEqual(locales.sort(),['de','en','es','fr','ja','ko','ru','zh-Hans']);
   await js("window.desktop.setLanguage('ja')");
   await wait("document.getElementById('setup-title').textContent==='セットアップ'");
   await js("window.desktop.setLanguage('en')");
   assert.match(await js("location.href"),/app\.asar\/src\/index.html$/);
   await js("document.getElementById('setup-skip').click()");
   await wait("document.querySelector('#workflows h1')?.textContent==='Home'");
   const state=await js("window.features.profiles("+JSON.stringify({action:"add",mode:"sqlite",name:"Packaged test",folder:images,modelId:"mobileclip2-s0"})+")");
   assert.ok(state.active);
   await js("window.features.task('scan')");
   await wait("window.desktop.state().then(s=>!s.job?.running)");
   assert.equal(await js("window.features.stats().then(s=>s.total)"),imageCount);
   const rows = await js("window.features.list({}).then(s=>s.items)");
   const imageId = rows.find(row => row.file_path === 'test.png').id;
   for (const row of rows) {
     const dimensions = await js(`(async()=>{
       const result=[];
       for(const action of ['thumbnail','preview']) {
         const url=await window.features.image(action,${JSON.stringify(row.id)});
         const img=new Image();img.src=url;await img.decode();result.push([img.naturalWidth,img.naturalHeight]);
       }
       return result;
     })()`);
     const expected = row.file_path === 'test.png' ? [120,60] : [40,20];
     assert.deepEqual(dimensions, [expected,expected], row.file_path);
   }
   assert.match(await js("window.features.image('thumbnail',"+imageId+")"),/^data:image\/png;base64,/);
   await js("window.features.task('score',{ids:["+imageId+"],score:9})");
   await wait("window.desktop.state().then(s=>!s.job?.running)");
   assert.equal(await js("window.features.list({}).then(s=>s.items.find(row=>row.file_path==='test.png').score)"),9);
   if (!mac) {
     // Exercise the real Linux trash service, isolated by XDG_DATA_HOME.
     const name=`bin-${path.basename(root)}.png`, file=path.join(images,name);
     const original=await fs.readFile(path.join(images,'test.png'));await fs.writeFile(file,original);
     await js("window.features.task('scan')");await wait("window.desktop.state().then(s=>!s.job?.running)");
     const id=await js(`window.features.list({}).then(s=>s.items.find(row=>row.file_path===${JSON.stringify(name)}).id)`);
     await js(`window.binTask=window.features.task('delete',{ids:[${id}]});void 0`);
     await wait("document.getElementById('app-dialog').open");
     await js("document.querySelector('#app-dialog button[data-response=\"1\"]').click()");
     await js('window.binTask');await wait("window.desktop.state().then(s=>!s.job?.running)");
     const deletion=await js("window.desktop.state().then(s=>s.job)");
     assert.equal(deletion.phase,'complete',deletion.message+'\n'+deletion.logs);
     await assert.rejects(fs.access(file),{code:'ENOENT'});
     const trash=path.join(root,'xdg-data','Trash','files');
     const binned=(await fs.readdir(trash)).find(entry=>entry.startsWith(name));
     assert.ok(binned,'The image must exist in the OS bin, not be permanently deleted.');
     assert.deepEqual(await fs.readFile(path.join(trash,binned)),original);
     assert.equal(await js("window.features.stats().then(s=>s.total)"),imageCount);
   }
   await js("window.restoreLibrary()");
   await js("window.workspaceNavigation.whenIdle()");
   await js("window.desktop.setLanguage('fr')");
   await wait("document.querySelector('#workflows h1')?.textContent==='Accueil'");
   const screenshot=await command("Page.captureScreenshot",{format:"png"});
   await fs.writeFile(path.join(report,"home.png"),Buffer.from(screenshot.data,"base64"));
   await stop();
   ({command,js,wait}=await launch());
   await wait("document.querySelector('#workflows h1')?.textContent==='Accueil'");
   assert.equal(await js("window.features.stats().then(s=>s.total)"),imageCount);
   assert.equal(await js("window.features.list({}).then(s=>s.items.find(row=>row.file_path==='test.png').score)"),9);
   assert.equal(await js("document.getElementById('navigate-back').disabled"),true);
   const saved=JSON.parse(await fs.readFile(path.join(profile,"desktop/settings.json"),"utf8"));
   assert.equal(saved.setupComplete,true);
   assert.equal(saved.language,'fr');
   if(mac) execFileSync("/usr/bin/codesign",["--verify","--deep","--strict",bundle]);
   console.log("PASS: packaged app launch, bundled translations, language switching/restart, isolated first-run setup, SQLite worker, JPEG aliases/BMP/TIFF/AVIF/HEIC previews in Chromium, scoring, persistence and restart navigation.");
   await fs.writeFile(path.join(report,"result.json"),JSON.stringify({bundle,passed:true,sandboxDisabledForTest:process.env.IVS_TEST_DISABLE_SANDBOX === "1",checks:[mac ? "macOS bundle signature verification" : "Linux executable launch","unpacked Python worker execution","bundled locale catalogues","live language switching","language persistence across process restart","first-run setup","SQLite worker","portable image paths","sharp thumbnail","scoring",...(!mac ? ["native Linux trash with isolated XDG data"] : []),"restart persistence","startup history"],limitations:["No real model download/inference","Notarization assessed separately","No live PostgreSQL"]},null,2));
 }finally{
   clearTimeout(timeout);await stop();await fs.writeFile(path.join(report,"app.log"),logs);
   await fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
