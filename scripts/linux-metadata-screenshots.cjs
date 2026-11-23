// Capture the real renderer with disposable example images and database records.
const {app, BrowserWindow, nativeTheme} = require('electron');
const fs = require('node:fs/promises'), sync = require('node:fs');
const path = require('node:path'), os = require('node:os');
const sharp = require('sharp');
const root = sync.mkdtempSync(path.join(os.tmpdir(), 'ivs-metadata-'));
app.setPath('userData', path.join(root, 'profile'));
app.getPreferredSystemLanguages = () => ['en-US'];
const {UpdateChecker} = require('../src/updates.cjs');
UpdateChecker.prototype.check = async function () {return this.snapshot();};
const {Features} = require('../src/features.cjs');
const init = Features.prototype.init;
let features;
Features.prototype.init = async function () {await init.call(this);features=this;};
const output = path.resolve('build/linux/doc/screenshots');
const timer = setTimeout(() => {console.error('Screenshot capture timed out');app.exit(1);},60000);
app.on('web-contents-created', (_, web) => {
  web.setBackgroundThrottling(false);
  web.once('did-finish-load', async () => {
    if (!web.getURL().endsWith('/src/index.html')) return;
    const js = source => web.executeJavaScript(source);
    const wait = async source => {
      for(let i=0;i<300;i++) {
        if(await js(source))return;
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      throw Error('Timed out: '+source);
    };
    try {
      await fs.mkdir(output,{recursive:true});
      const window = BrowserWindow.fromWebContents(web);
      window.setContentSize(1440,900);nativeTheme.themeSource='dark';
      await wait("window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled");
      await js("document.getElementById('welcome-next').click()");
      await wait("window.setupNavigation.current()==='setup' && !!document.getElementById('setup-model').value");
      await fs.writeFile(path.join(output,'setup.png'),(await web.capturePage()).toPNG());
      await js("document.getElementById('setup-skip').click()");
      await wait("document.querySelector('#workflows h1')?.textContent==='Home'");
      const folder = path.join(root,'Art');await fs.mkdir(folder);
      for (const name of (await fs.readdir('src/promo-art')).filter(n=>n.endsWith('.svg')))
        await sharp(path.join('src/promo-art',name)).png().toFile(path.join(folder,name.replace('.svg','.png')));
      await js(`window.features.profiles(${JSON.stringify({action:'add',mode:'sqlite',name:'Art',folder,modelId:'mobileclip2-s0'})})`);
      await js("window.features.task('scan')");
      await wait("window.desktop.state().then(s=>!s.job?.running)");
      await features.withDB(async db=>{
        const rows=await db.query('SELECT id FROM images ORDER BY file_name');
        for(let i=0;i<rows.length;i++)await db.query('UPDATE images SET embedding=?,score=?,min_distance=?,density=? WHERE id=?', [Buffer.from(new Float32Array([1,i+1]).buffer),i%11,0.05+i/40,0.2+i/50,rows[i].id]);
      });
      await js('window.restoreLibrary()');
      await js('window.workspaceNavigation.whenIdle()');
      await wait("document.querySelectorAll('.home-library-collage img').length>=4");
      await js("Promise.all([...document.images].map(i=>i.decode().catch(()=>{})))");
      await fs.writeFile(path.join(output,'home.png'),(await web.capturePage()).toPNG());
      await js("document.querySelector('[data-route=\"Turntable\"]').click()");
      await js('window.workspaceNavigation.whenIdle()');
      await wait("document.querySelectorAll('.workflow-card img').length>=4");
      await js("Promise.all([...document.images].map(i=>i.decode().catch(()=>{})))");
      await fs.writeFile(path.join(output,'turntable.png'),(await web.capturePage()).toPNG());
      console.log('Captured actual Setup, Home and Turntable with disposable example data.');
      clearTimeout(timer);
      await fs.rm(root,{recursive:true,force:true});
      app.exit(0);
    } catch(error) {console.error(error);clearTimeout(timer);app.exit(1);}
  });
});
require('../src/main.cjs');
