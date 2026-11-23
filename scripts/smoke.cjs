const appDialogs = require('../src/app-dialogs.cjs');
const { app, shell, nativeTheme, nativeImage, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const fsSync = require('node:fs');
const settingsRoot = fsSync.mkdtempSync(path.join(os.tmpdir(), 'ivs-settings-'));
app.setPath('userData', settingsRoot);
let root, revealed, openedFolder;
let features;
const Features = require('../src/features.cjs').Features;
const initializeFeatures = Features.prototype.init;
Features.prototype.init = async function () {
  await initializeFeatures.call(this);
  features = this;
};
const errors = [];
const timer = setTimeout(() => { console.error('Desktop smoke test timed out'); app.exit(1); }, 60000);
require("electron").dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] });
shell.showItemInFolder = file => { revealed = file; };
shell.openPath = async file => { openedFolder = file; return ''; };
shell.trashItem = async file => { const bin=path.join(settingsRoot,'bin');await fs.mkdir(bin,{recursive:true});await fs.rename(file,path.join(bin,Date.now()+'-'+path.basename(file))); };
app.on('web-contents-created', (_event, contents) => {
  // Keep animation-frame assertions running when the test window loses focus.
  contents.setBackgroundThrottling(false);
  contents.on('console-message', event => { if (event.level === 'error') { errors.push(event.message); console.error(event.message); } });
  contents.on('render-process-gone', (_event, details) => errors.push(details.reason));
  contents.once('did-finish-load', async () => {
    try {
      root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ivs-desktop-')));
      const landscape = nativeImage.createFromBitmap(Buffer.alloc(120 * 60 * 4, 200), {width:120,height:60}).toPNG();
      const portrait = nativeImage.createFromBitmap(Buffer.alloc(60 * 120 * 4, 200), {width:60,height:120}).toPNG();
      await fs.writeFile(path.join(root, 'Forest.png'), landscape);
      await fs.writeFile(path.join(root, 'Ocean.png'), portrait);
      const js = source => contents.executeJavaScript(source);
      const waitFor=async source=>{for(let i=0;i<100;i++){if(await js(source))return;await new Promise(r=>setTimeout(r,30));}throw new Error('Timed out: '+source);};
      const assertDropdownWidths = async () => {
        const overflow = await js(`(() => {
          const results=[];
          for(const select of document.querySelectorAll('app-select')) {
            if(!select.getClientRects().length || select.disabled) continue;
            select.open();
            const menu=select.querySelector('.select-options');
            if(menu.scrollWidth>menu.clientWidth) results.push({id:select.id,width:menu.clientWidth,scroll:menu.scrollWidth});
            select.close();
          }
          return results;
        })()`);
        assert.deepEqual(overflow,[], 'Dropdown options must fit without horizontal overflow');
      };
      assert.equal(await js('typeof window.library.choose'), 'function');
      assert.equal(await js('typeof window.require'), 'undefined');
      for (let i = 0; i < 150; i++) {
        if (await js("window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled")) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      await js("document.getElementById('welcome-next').click()");
      for (let i = 0; i < 150; i++) {
        if (await js("!document.getElementById('setup-screen').hidden")) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal(await js("document.getElementById('workspace').hidden"), true);
      assert.equal(await js("getComputedStyle(document.querySelector('.page-navigation')).display"),"none");
      assert.equal(await js("document.getElementById('auto-embed').checked"), true);
      assert.equal(contents.getZoomFactor(),1.1);
      assert.equal(await js("document.getElementById('setup-install').disabled"), true);
      assert.equal(await js("document.getElementById('setup-demo').getAttribute('aria-pressed')"), 'true');
      assert.equal(await js("document.getElementById('setup-postgres').hidden"), true);
      await js("document.getElementById('setup-advanced').click()");
      assert.equal(await js("document.getElementById('setup-postgres').hidden"), false);
      assert.equal(await js("document.getElementById('setup-advanced').getAttribute('aria-expanded')"), 'true');
      assert.equal(await js("document.getElementById('setup-pg-password').type"), 'password');
      await js("document.getElementById('setup-demo').click()");
      assert.equal(await js("document.getElementById('setup-postgres').hidden"), true);

      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme;
        await new Promise(resolve => setTimeout(resolve, 150));
        assert.equal(await js("matchMedia('(prefers-color-scheme: dark)').matches"), theme === 'dark');
        await fs.writeFile(path.join(os.tmpdir(), `ivs-desktop-${theme}.png`), (await contents.capturePage()).toPNG());
      }
      await js("document.getElementById('setup-pick').click()");
      for (let i = 0; i < 50; i++) {
        if (await js("Boolean(document.getElementById('setup-folder').value)")) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal(await js("document.getElementById('setup-folder').value"), root);
      assert.equal(await js("document.querySelectorAll('select').length"), 0);
      await waitFor("window.desktop.state().then(s=>s.hardwareStatus==='ready')");
      const detectedState = await js('window.desktop.state()');
      const expectedVendor = detectedState.vendor;
      assert.equal(await js("document.getElementById('setup-device').value"), expectedVendor);
      assert.equal(await js("document.querySelector('#setup-device [data-value=auto]') === null"), true);
      await js("document.getElementById('setup-device-trigger').click()");
      assert.equal(await js("document.querySelector('#setup-device [data-value=nvidia]').disabled"), !detectedState.backends.find(b=>b.vendor==='nvidia').available);
      assert.equal(await js("document.querySelector('#setup-device [data-value=amd]').disabled"), true);
      await js("document.querySelector('#setup-device [data-value=amd]').click()");
      assert.equal(await js("document.getElementById('setup-device').value"), expectedVendor);
      await js("document.getElementById('setup-device-trigger').dispatchEvent(new KeyboardEvent('keydown', {key:'End', bubbles:true})); document.getElementById('setup-device-trigger').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}))");
      assert.equal(await js("document.getElementById('setup-device').value"), detectedState.backends.filter(b=>b.available).at(-1).vendor);
      for(let i=0;i<100 && await js("document.getElementById('setup-install').disabled");i++)await new Promise(r=>setTimeout(r,50));
      assert.equal(await js("document.getElementById('setup-install').disabled"), false);
      await js("document.getElementById('setup-model-trigger').click()");
      assert.equal(await js("document.querySelectorAll('#setup-model .option-detail').length"), 4);
      assert.equal(await js("document.getElementById('setup-model-options').textContent.includes('RAM / VRAM')"), false);
      await new Promise(resolve => setTimeout(resolve, 200));
      await fs.writeFile(path.join(os.tmpdir(), 'ivs-desktop-model-menu.png'), (await contents.capturePage()).toPNG());
      await js("document.getElementById('setup-model-trigger').dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))");
      assert.equal(await js("document.getElementById('setup-model-options').hidden"), true);
      await assertDropdownWidths();
      await js("document.getElementById('setup-skip').click()");
      for(let i=0;i<100;i++){if(await js("document.querySelector('#workflows h1')?.textContent === 'Home'"))break;await new Promise(r=>setTimeout(r,50));}
      assert.equal(await js('window.features.state().then(s=>s.profiles.length)'),0);
      assert.equal(await js('window.desktop.state().then(s=>s.folder)'),'');
      await js(`window.features.profiles({action:'add',folder:${JSON.stringify(root)},modelId:'mobileclip2-s0',mode:'sqlite',name:'Fixture library'})`);
      await js('window.restoreLibrary()');
      for(let i=0;i<100;i++) {
        if(await js("document.querySelector('#workflows h1')?.textContent === 'Home' && !!document.querySelector('.workflow-chart')"))break;
        await new Promise(r=>setTimeout(r,100));
      }
      assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Home');
      assert.equal(await js("getComputedStyle(document.querySelector('.titlebar')).getPropertyValue('-webkit-app-region')"),'drag');
      const grip=await js("(()=>{const r=document.getElementById('sidebar-resize').getBoundingClientRect();return {x:r.left+r.width/2,y:120};})()");
      const zoom=contents.getZoomFactor();
      contents.sendInputEvent({type:'mouseMove',x:Math.round(grip.x*zoom),y:Math.round(grip.y*zoom)});
      contents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x:Math.round(grip.x*zoom),y:Math.round(grip.y*zoom)});
      contents.sendInputEvent({type:'mouseMove',x:Math.round(300*zoom),y:Math.round(grip.y*zoom)});
      contents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:Math.round(300*zoom),y:Math.round(grip.y*zoom)});
      for(let i=0;i<100;i++){if(await js('window.desktop.state().then(s=>s.sidebarWidth>280)'))break;await new Promise(r=>setTimeout(r,20));}
      assert.ok(await js('window.desktop.state().then(s=>s.sidebarWidth>280 && s.sidebarWidth<320)'));
      await js("document.getElementById('sidebar-hide').click()");
      await new Promise(resolve=>setTimeout(resolve,280));
      assert.equal(await js("getComputedStyle(document.getElementById('sidebar')).visibility"),'hidden');
      assert.equal(await js("document.getElementById('sidebar').inert"),true);
      assert.equal(await js("document.getElementById('sidebar-show').hidden"),false);
      assert.equal(await js("document.activeElement.id"),'sidebar-show');
      await js("document.getElementById('sidebar-show').click();document.getElementById('sidebar-resize').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))");
      assert.equal(await js("document.getElementById('sidebar-resize').getAttribute('aria-valuenow')"),'160');
      await js("document.getElementById('sidebar-resize').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))");
      assert.equal(await js("document.getElementById('sidebar-resize').getAttribute('aria-valuenow')"),'220');
      await fs.writeFile(path.join(os.tmpdir(),'ivs-home-sidebar.png'),(await contents.capturePage()).toPNG());

      assert.equal(await js("document.getElementById('all')"),null);
      assert.equal(await js("document.getElementById('gallery')"),null);
      assert.equal(await js("document.querySelector('.sidebar > .library-button')"),null);
      assert.equal(await js("document.querySelector('.sidebar > .label')"),null);
      assert.equal(await js("document.querySelector('.inspector')"),null);
      assert.equal(await js("document.getElementById('workflows').textContent.includes('Unscored, most distinct')"),false);

      assert.equal(await js("document.getElementById('settings-toggle').getAttribute('aria-expanded')"),'false');
      assert.equal(await js("document.getElementById('settings-content').inert"),true);
      assert.deepEqual(await js("Array.from(document.querySelectorAll('#library-management-nav .nav')).map(b=>b.dataset.route)"),['Maintenance','Add-ons','Score and sidecar']);
      // Measure only settled geometry: sidebar show/resize and disclosure CSS
      // transitions can still be in flight on a busy test desktop.
      await js("Promise.all(document.getElementById('sidebar').getAnimations().map(a=>a.finished.catch(()=>{})))");
      const foldedTop=await js("document.getElementById('settings-toggle').getBoundingClientRect().top");
      await js("document.getElementById('settings-toggle').click()");
      await new Promise(resolve=>setTimeout(resolve,280));
      assert.equal(await js("document.getElementById('settings-content').inert"),false);
      assert.ok(await js("document.getElementById('settings-toggle').getBoundingClientRect().top") < foldedTop-50,'Settings should expand upward');
      await js("document.getElementById('settings-toggle').click()");
      await new Promise(resolve=>setTimeout(resolve,280));
      await js("Promise.all(document.querySelector('.settings-disclosure').getAnimations().map(a=>a.finished.catch(()=>{})))");
      assert.ok(Math.abs(await js("document.getElementById('settings-toggle').getBoundingClientRect().top")-foldedTop)<2);
      assert.equal(await js("document.querySelector('.settings-disclosure').getBoundingClientRect().height"),0);
      await js("document.getElementById('settings-toggle').click()");
      await new Promise(resolve=>setTimeout(resolve,280));
      await js("document.getElementById('open-backends').click()");
      assert.equal(await js("document.getElementById('backends-screen').hidden"), false);
      assert.equal(await js("document.getElementById('open-setup')"),null);
      assert.equal(await js("document.getElementById('workspace').hidden"),false);
      assert.equal(await js("document.getElementById('model-list').hidden"),true);
      assert.equal(await js("document.getElementById('backend-list').hidden"),false);
      await js("document.getElementById('open-models').click()");
      assert.equal(await js("document.getElementById('backends-title').textContent"),'Embedding models');
      assert.equal(await js("document.getElementById('model-list').hidden"),false);
      assert.equal(await js("document.getElementById('backend-list').hidden"),true);
      assert.equal(await js("document.querySelector('.sidebar .nav.active').id"),'open-models');
      assert.equal(await js("new Set(Array.from(document.querySelectorAll('.sidebar .nav')).map(b=>getComputedStyle(b).padding)).size"),1);

      assert.equal(await js("document.querySelectorAll('#model-list .manager-row').length"), 4);
      const modelStorage = path.join(features.manager.root, 'models');
      assert.equal(await js("document.getElementById('models-folder-path').textContent"),modelStorage);
      await js("document.getElementById('models-folder-open').click()");
      for(let i=0;i<100 && openedFolder!==modelStorage;i++)await new Promise(r=>setTimeout(r,20));
      assert.equal(openedFolder,modelStorage);
      assert.equal((await fs.stat(modelStorage)).isDirectory(),true);
      assert.deepEqual(await js("Array.from(document.querySelectorAll('#model-list .model-information')).map(row=>({name:row.querySelector('h3').textContent,language:row.querySelector('.hint').textContent,ratings:Array.from(row.querySelectorAll('.model-rating')).map(metric=>metric.dataset.level)}))"),await js("Array.from(document.querySelectorAll('#setup-model .select-option')).map(row=>({name:row.querySelector('.option-title').textContent,language:row.querySelector('.option-detail').textContent,ratings:Array.from(row.querySelectorAll('.model-rating')).map(metric=>metric.dataset.level)}))"));
      assert.equal(await js("document.getElementById('model-list').textContent.includes('RAM / VRAM')"),false);
      assert.equal(await js("document.getElementById('embed-now')"), null);
      assert.equal(await js("window.desktop.state().then(state => state.setupComplete)"), true);
      assert.equal(await js("window.desktop.state().then(state => state.vendor)"),expectedVendor);
      await new Promise(resolve => setTimeout(resolve, 200));
      await fs.writeFile(path.join(os.tmpdir(), 'ivs-desktop-backends.png'), (await contents.capturePage()).toPNG());
      await js("document.querySelector('[data-route=Home]').click();window.workspaceNavigation.whenIdle()");
      await js("window.workspaceNavigation.whenIdle()");
      await js("window.features.task('scan')");
      for(let i=0;i<100;i++){if(!await js('window.desktop.state().then(s=>s.job?.running)'))break;await new Promise(r=>setTimeout(r,50));}
      assert.equal(await js('window.features.list({}).then(s=>s.total)'),2);
      const profile=await js('window.features.state().then(s=>s.profiles[0])');
      const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(profile.database);
      db.prepare('UPDATE images SET embedding=?,score=? WHERE id=?').run(Buffer.from(new Float32Array([1,0]).buffer),3,1);
      db.prepare('UPDATE images SET embedding=?,score=? WHERE id=?').run(Buffer.from(new Float32Array([.99,.01]).buffer),null,2);db.close();
      await js("window.features.task('distances')");
      for(let i=0;i<100;i++){if(!await js('window.desktop.state().then(s=>s.job?.running)'))break;await new Promise(r=>setTimeout(r,50));}
      const assertImageRatios = async selector => {
        for(let i=0;i<50;i++) {
          if(await js(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).every(img => img.complete && img.naturalWidth > 0)`)) break;
          await new Promise(r=>setTimeout(r,100));
        }
        const ratios = await js(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).filter(img => img.naturalWidth).map(img => ({natural:img.naturalWidth/img.naturalHeight, rendered:img.getBoundingClientRect().width/img.getBoundingClientRect().height, name:img.alt,fit:getComputedStyle(img).objectFit}))`);
        assert.ok(ratios.length > 0, selector);
        for (const r of ratios) { assert.ok(Math.abs(r.natural-r.rendered)<.02, JSON.stringify(r)); assert.notEqual(r.fit,'cover'); assert.ok(Math.abs(r.natural-(r.name==='Forest.png'?2:.5))<.02, 'Thumbnail must match source ratio: '+JSON.stringify(r)); }
      };
      for(const name of ['Home','Vibe Search','Path Finder','Turntable','Leaderboard','Batch Delete','Score and sidecar','Score Oracle','Maintenance','Add-ons','Interface']){
        await js(`Array.from(document.querySelectorAll('.workflow-nav button')).find(b=>b.dataset.route===${JSON.stringify(name)}).click()`);
        await new Promise(r=>setTimeout(r,200));
        assert.equal(await js("document.querySelector('#workflows h1').textContent"),name);
        assert.equal(await js("document.getElementById('workflow-message').textContent"),'',name);
        assert.equal(await js("document.querySelectorAll('select').length"),0);
        await assertDropdownWidths();
        if (name === 'Score and sidecar') {
          assert.equal(await js("document.getElementById('sidecar-score-all').textContent"),'Score all images from sidecar YAML tags');
          assert.equal(await js("document.getElementById('scoring-rules-defaults').textContent"),'Load default rules');
          assert.equal(await js("document.getElementById('workflow-body').textContent.includes('Create missing sidecars from database')"),false);
          assert.equal(await js("document.getElementById('workflow-body').textContent.includes('Save scoring rules')"),false);
          const editRules = text => js(`document.getElementById('scoring-rules').value=${JSON.stringify(text)};document.getElementById('scoring-rules').dispatchEvent(new Event('input'))`);
          await editRules('4: fixture-tag');
          await js('window.workspaceNavigation.whenIdle()');
          assert.deepEqual(await js('window.features.state().then(s=>s.rules)'),[{score:4,tag:'fixture-tag'}]);
          await editRules('4: ');
          await js('window.workspaceNavigation.whenIdle()');
          assert.equal(await js("document.getElementById('scoring-rules').getAttribute('aria-invalid')"),'true');
          assert.deepEqual(await js('window.features.state().then(s=>s.rules)'),[{score:4,tag:'fixture-tag'}]);
          const priorJob=features.manager.job?.id;
          await js("document.getElementById('sidecar-score-all').click();window.workspaceNavigation.whenIdle()");
          assert.equal(features.manager.job?.id,priorJob,'Invalid rules must not start scoring with old rules');
          const originalMetadata=features.metadata;
          let scoringRules;
          features.metadata=async function(){scoringRules=structuredClone(this.settings.rules);};
          try {
            await editRules('5: obsolete-tag');
            await editRules('6: latest-tag');
            await js("document.getElementById('sidecar-score-all').click();window.workspaceNavigation.whenIdle()");
            await features.manager.task;
            await js('window.workspaceNavigation.whenIdle()');
            assert.deepEqual(scoringRules,[{score:6,tag:'latest-tag'}],'Scoring must wait for the latest rule edit');
          } finally { features.metadata=originalMetadata; }
          await editRules('7: navigation-tag');
          await js("document.querySelector('[data-route=Home]').click();window.workspaceNavigation.whenIdle()");
          await js("document.querySelector('[data-route=\"Score and sidecar\"]').click();window.workspaceNavigation.whenIdle()");
          assert.equal(await js("document.getElementById('scoring-rules').value"),'7: navigation-tag');
          await js("document.getElementById('scoring-rules-defaults').click();window.workspaceNavigation.whenIdle()");
          assert.equal(await js('window.features.state().then(s=>JSON.stringify(s.rules)===JSON.stringify(s.originalRules))'),true);
        }
        if (name === 'Interface') {
          assert.equal(await js("document.getElementById('interface-dark-mode').checked"),true);
          assert.equal(await js("document.getElementById('interface-light-mode').checked"),false);
          assert.equal(await js("document.getElementById('interface-follow-system').checked"),false);
          await js("document.getElementById('interface-light-mode').click()");
          for(let i=0;i<100 && nativeTheme.themeSource!=='light';i++)await new Promise(r=>setTimeout(r,20));
          assert.equal(nativeTheme.themeSource,'light');
          assert.equal(await js("matchMedia('(prefers-color-scheme: dark)').matches"),false);
          assert.equal(await js("document.getElementById('interface-dark-mode').checked"),false);
          await js("document.getElementById('interface-follow-system').click()");
          for(let i=0;i<100 && nativeTheme.themeSource!=='system';i++)await new Promise(r=>setTimeout(r,20));
          assert.equal(nativeTheme.themeSource,'system');
          assert.equal(await js("document.getElementById('interface-dark-mode').disabled && document.getElementById('interface-light-mode').disabled"),true);
          await js("document.getElementById('interface-follow-system').click()");
          for(let i=0;i<100;i++){if(await js("!document.getElementById('interface-dark-mode').disabled"))break;await new Promise(r=>setTimeout(r,20));}
          await js("document.getElementById('interface-dark-mode').click()");
          for(let i=0;i<100 && nativeTheme.themeSource!=='dark';i++)await new Promise(r=>setTimeout(r,20));
          assert.equal(nativeTheme.themeSource,'dark');
          assert.equal(await js("document.getElementById('interface-dark-mode').checked"),true);
          assert.equal(await js("document.getElementById('interface-light-mode').checked"),false);

          assert.equal(await js("document.getElementById('interface-accent-light').value"),'#2563eb');
          assert.equal(await js("document.getElementById('interface-accent-dark').value"),'#60a5fa');
          assert.equal(await js("document.querySelectorAll('input[type=color]').length"),0);
          assert.equal(await js("document.querySelectorAll('.accent-swatch').length"),0);
          assert.equal(await js("Array.from(document.querySelectorAll('#workflow-body button')).some(b=>b.textContent==='Save accent colors')"),false);
          await js("document.getElementById('accent-picker-dark').click()");
          assert.equal(await js("document.getElementById('accent-panel-dark').hidden"),false);
          await js("document.getElementById('accent-hue-dark').value=45;document.getElementById('accent-hue-dark').dispatchEvent(new Event('input'));document.getElementById('accent-hue-dark').dispatchEvent(new Event('change'))");
          for(let i=0;i<100;i++){if(await js("window.desktop.state().then(s=>s.accentColors.dark!=='#60a5fa')"))break;await new Promise(r=>setTimeout(r,20));}
          assert.equal(await js("window.desktop.state().then(s=>s.accentColors.light)"),'#2563eb');
          await js("document.getElementById('interface-accent-light').value='#0f766e';document.getElementById('interface-accent-light').dispatchEvent(new Event('input'));document.getElementById('interface-accent-dark').value='#fbbf24';document.getElementById('interface-accent-dark').dispatchEvent(new Event('input'))");
          for(let i=0;i<100;i++){if(await js("getComputedStyle(document.body).getPropertyValue('--accent').trim()==='#fbbf24'"))break;await new Promise(r=>setTimeout(r,20));}
          assert.equal(await js("getComputedStyle(document.body).getPropertyValue('--accent').trim()"),'#fbbf24');
          assert.equal(await js("getComputedStyle(document.getElementById('sidebar')).getPropertyValue('--accent').trim()"),'#eeeeee');
          await js("document.getElementById('interface-accent-dark').value='#ff';document.getElementById('interface-accent-dark').dispatchEvent(new Event('input'))");
          assert.equal(await js("window.desktop.state().then(s=>s.accentColors.dark)"),'#fbbf24');
          await js("document.getElementById('accent-panel-dark').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
          assert.equal(await js("document.getElementById('accent-panel-dark').hidden"),true);

          assert.equal(await js("getComputedStyle(document.getElementById('interface-bin-confirmation')).backgroundColor"),'rgb(251, 191, 36)');
          assert.deepEqual(JSON.parse(await fs.readFile(path.join(settingsRoot,'desktop','settings.json'),'utf8')).accentColors,{light:'#0f766e',dark:'#fbbf24'});

          assert.deepEqual(await js("Array.from(document.querySelectorAll('#settings-nav button.nav')).map(b=>b.dataset.route)"),['Interface',undefined,undefined,'Experimental','Promos','About']);
          assert.equal(await js("document.querySelector('.settings-heading').textContent"),'Settings');
          assert.equal(await js("document.getElementById('interface-notification-sounds').checked"),true);
          await js("document.getElementById('interface-notification-sounds').click();window.workspaceNavigation.whenIdle()");
          assert.equal(await js("window.desktop.state().then(s=>s.notificationSounds)"),false);
          await js("document.getElementById('interface-notification-sounds').click();window.workspaceNavigation.whenIdle()");
          assert.equal(await js("window.desktop.state().then(s=>s.notificationSounds)"),true);
          assert.equal(await js("document.getElementById('interface-scale').value"),'100');
          await js("document.getElementById('interface-scale').value='150';document.getElementById('interface-scale').dispatchEvent(new Event('change'))");
          for(let i=0;i<50;i++){if(contents.getZoomFactor()===1.65)break;await new Promise(r=>setTimeout(r,50));}
          assert.equal(contents.getZoomFactor(),1.65);
          assert.equal(JSON.parse(await fs.readFile(path.join(settingsRoot,'desktop','settings.json'),'utf8')).uiScale,1.5);
          await js("Array.from(document.querySelectorAll('#workflow-body button')).find(b=>b.textContent==='Reset to 100%').click()");
          for(let i=0;i<50;i++){if(contents.getZoomFactor()===1.1)break;await new Promise(r=>setTimeout(r,50));}
          assert.equal(contents.getZoomFactor(),1.1);
        }
        if (name === 'Home') {
          for(let i=0;i<100;i++){if(await js("document.querySelectorAll('.home-library-collage img').length===2"))break;await new Promise(r=>setTimeout(r,30));}
          assert.equal(await js("document.querySelectorAll('.home-library-tile').length"),1);
          assert.equal(await js("document.querySelectorAll('.home-library-add').length"),1);
          assert.ok(await js("(()=>{const a=document.querySelector('.home-library-gallery').getBoundingClientRect(),b=document.querySelector('.home-libraries').getBoundingClientRect();return Math.abs((a.left+a.right)/2-(b.left+b.right)/2)<2;})()"));
          assert.equal(await js("document.querySelectorAll('.home-library-cell').length"),4);
          assert.equal(await js("document.querySelectorAll('.home-library-collage img').length"),2);
          assert.equal(await js("document.querySelectorAll('.home-image-overlays .image-expand').length"),2);
          await js("document.querySelector('.home-image-overlays .image-expand').click()");
          await waitFor("document.querySelector('#image-viewer')?.dataset.zoom==='100'");
          assert.equal(await js("window.features.state().then(s=>s.active)"),profile.id,'Home preview keeps the selected library');
          await js("document.querySelector('[aria-label=\"Close image viewer\"]').click()");
          assert.equal(await js("document.querySelector('.home-library-tile').getAttribute('aria-pressed')"),'true');
          assert.ok(await js("(()=>{const item=document.querySelector('.home-library-tile[aria-pressed=true] .home-library-collage'),r=item.getBoundingClientRect(),p=document.getElementById('workflows').getBoundingClientRect(),s=getComputedStyle(item),ring=parseFloat(s.outlineWidth)+Math.max(0,parseFloat(s.outlineOffset));return r.left-ring>=p.left && r.right+ring<=p.right;})()"));
          assert.ok(await js("document.querySelector('.home-libraries').getBoundingClientRect().bottom<=document.querySelector('.home-summary').getBoundingClientRect().top"));

          for(const [theme,expected] of [['light','#2563eb'],['dark','#60a5fa']]) {
            nativeTheme.themeSource=theme;await new Promise(resolve=>setTimeout(resolve,150));
            assert.equal(await js("getComputedStyle(document.body).getPropertyValue('--accent').trim()"),expected);
            assert.ok(await js("(()=>{const c=document.querySelector('.workflow-chart'),pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>30 && Math.max(pixels[i],pixels[i+1],pixels[i+2])-Math.min(pixels[i],pixels[i+1],pixels[i+2])>40)return true;return false;})()"));
          }

          const originalRange=await js("(()=>{const c=document.querySelector('.workflow-chart');return [+c.dataset.xMin,+c.dataset.xMax];})()");
          await js("(()=>{const c=document.querySelector('.workflow-chart'),r=c.getBoundingClientRect();c.dispatchEvent(new WheelEvent('wheel',{clientX:r.left+r.width*.5,clientY:r.top+r.height*.5,deltaY:-200,cancelable:true}));})()");
          const zoomRange=await js("(()=>{const c=document.querySelector('.workflow-chart');return [+c.dataset.xMin,+c.dataset.xMax];})()");
          assert.ok(zoomRange[1]-zoomRange[0]<originalRange[1]-originalRange[0]);
          await js("document.querySelector('.workflow-chart').scrollIntoView({block:'center'})");
          await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
          app.focus({steal:true});BrowserWindow.fromWebContents(contents)?.focus();contents.focus();
          await new Promise(resolve=>setTimeout(resolve,150));
          const position=await js("(()=>{const r=document.querySelector('.workflow-chart').getBoundingClientRect();return {x:r.left+r.width*.6,y:r.top+r.height*.5};})()");
          const factor=contents.getZoomFactor();
          contents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x:Math.round(position.x*factor),y:Math.round(position.y*factor)});
          contents.sendInputEvent({type:'mouseMove',x:Math.round((position.x-80)*factor),y:Math.round(position.y*factor)});
          contents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:Math.round((position.x-80)*factor),y:Math.round(position.y*factor)});
          await js("new Promise(resolve=>requestAnimationFrame(resolve))");
          const panned=await js("(()=>{const c=document.querySelector('.workflow-chart');return [+c.dataset.xMin,+c.dataset.xMax];})()");
          assert.ok(panned[0]>zoomRange[0]);
          assert.ok(Math.abs((panned[1]-panned[0])-(zoomRange[1]-zoomRange[0]))<1e-9);
          assert.deepEqual(await js("Array.from(document.querySelectorAll('.chart-summary span')).map(e=>e.textContent)"),['Total images','Scored images']);
          assert.ok(await js("document.querySelector('.chart-summary').getBoundingClientRect().bottom<=document.querySelector('.workflow-chart').getBoundingClientRect().top"));

          assert.equal(contents.getZoomFactor(),1.1);
          await js("(()=>{const c=document.querySelector('.workflow-chart'),r=c.getBoundingClientRect();c.dispatchEvent(new WheelEvent('wheel',{clientX:r.left+r.width*.5,clientY:r.top+r.height*.5,deltaY:200,cancelable:true}));})()");
          assert.ok(await js(`(()=>{const c=document.querySelector('.workflow-chart');return (+c.dataset.xMax)-(+c.dataset.xMin)>${zoomRange[1]-zoomRange[0]};})()`));
          await js("Array.from(document.querySelectorAll('#workflow-body button')).find(b=>b.textContent==='Reset zoom').click()");
          assert.deepEqual(await js("(()=>{const c=document.querySelector('.workflow-chart');return [+c.dataset.xMin,+c.dataset.xMax];})()"),originalRange);

          assert.ok(await js("(() => {const c=document.querySelector('.workflow-chart');return Math.abs(c.width-c.clientWidth*devicePixelRatio)<=1 && Math.abs(c.height-c.clientWidth*280/760*devicePixelRatio)<=1;})()"));
          await js(`(() => { const c=document.querySelector('.workflow-chart'),r=c.getBoundingClientRect();c.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+r.width*.2,clientY:r.top+r.height*.5})); })()`);
          assert.equal(await js("document.getElementById('chart-tooltip').hidden"),false);
          assert.ok(await js("document.getElementById('chart-tooltip').textContent.includes('Images: 2')"));
          assert.ok(await js("document.getElementById('chart-tooltip').textContent.includes('Average score: 3')"));
          await js("document.querySelector('.workflow-chart').dispatchEvent(new PointerEvent('pointerleave'))");
          assert.equal(await js("document.getElementById('chart-tooltip').hidden"),true);
          await js("document.querySelector('.workflow-chart').focus();document.querySelector('.workflow-chart').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
          assert.equal(await js("document.getElementById('chart-tooltip').hidden"),false);
        }
        if (await js("document.querySelectorAll('.workflow-preview img').length > 0")) await assertImageRatios('.workflow-preview img');
        if (name === 'Leaderboard') {
          assert.ok(await js("(() => { const cards=Array.from(document.querySelectorAll('.workflow-card')).map(c=>c.getBoundingClientRect());return cards.length===2 && Math.abs(cards[0].left-cards[1].left)<1 && cards[1].top>=cards[0].bottom; })()"));
          assert.equal(await js("document.querySelector('.leaderboard-rank').textContent"),'#1');
        }

      }
      // Exercise the original reference -> scored cohort -> unscored cohort -> inline score workflow.
      await js("Array.from(document.querySelectorAll('.workflow-nav button')).find(b=>b.dataset.route==='Path Finder').click()");
      await waitFor("!!document.getElementById('wf-query')");
      await js("document.getElementById('wf-query').value='Forest';document.getElementById('wf-query').dispatchEvent(new Event('input'))");
      await waitFor("document.querySelectorAll('.workflow-card').length===1");
      await js("Array.from(document.querySelectorAll('#workflows button')).find(b=>b.textContent==='Use as reference').click()");
      await waitFor("document.getElementById('wf-limit').value==='9' && document.querySelectorAll('.workflow-card').length===0");
      assert.equal(await js("document.getElementById('wf-score-min').value"),'3');
      await assertImageRatios('.reference-image');
      await js("document.getElementById('wf-unscored').checked=true;document.getElementById('wf-unscored').dispatchEvent(new Event('change'))");
      await waitFor("document.querySelectorAll('.workflow-card').length===1");
      assert.equal(await js("document.querySelector('.workflow-card strong').textContent"),'Ocean.png');
      await js("const score=document.querySelector('.workflow-card app-select');score.value='3';score.dispatchEvent(new Event('change'))");
      await waitFor("document.querySelectorAll('.workflow-card').length===0");
      await js("document.getElementById('wf-unscored').checked=false;document.getElementById('wf-unscored').dispatchEvent(new Event('change'))");
      await waitFor("document.querySelectorAll('.workflow-card').length===1");
      assert.equal(await js("document.querySelector('.workflow-card strong').textContent"),'Ocean.png');
      await fs.access(path.join(root,'Ocean.md')).then(()=>{throw new Error('Inline scoring unexpectedly created a sidecar');},error=>assert.equal(error.code,'ENOENT'));
      await js("document.getElementById('wf-score-min').value=0;document.getElementById('wf-score-max').value=10;document.getElementById('wf-score-max').dispatchEvent(new Event('change'))");
      await new Promise(r=>setTimeout(r,150));
      await js("Array.from(document.querySelectorAll('.workflow-nav button')).find(b=>b.dataset.route==='Turntable').click()");
      await new Promise(r=>setTimeout(r,250));
      assert.equal(await js("document.querySelectorAll('.workflow-card').length"),2);
      assert.ok(await js("(()=>{const c=document.querySelector('.workflow-card'),p=c.querySelector('input').getBoundingClientRect(),t=c.querySelector('strong').getBoundingClientRect(),i=c.querySelector('.workflow-preview').getBoundingClientRect();return p.right<t.left && p.top>=i.bottom && Math.abs((p.top+p.height/2)-(t.top+t.height/2))<3 && [...c.querySelectorAll('small')].every(n=>Math.abs(n.getBoundingClientRect().left-t.left)<1)})()"), 'Turntable checkbox sits beside the title with all information aligned to its right');
      await js("document.querySelector('.workflow-card input').click()");
      assert.ok(await js("(()=>{const item=document.querySelector('.workflow-card.selected'),r=item.getBoundingClientRect(),p=document.getElementById('workflows').getBoundingClientRect(),s=getComputedStyle(item),ring=parseFloat(s.outlineWidth)+Math.max(0,parseFloat(s.outlineOffset));return r.left-ring>=p.left && r.right+ring<=p.right;})()"));
      await require("./image-viewer-checks.cjs")(contents, waitFor);
      await js("document.querySelector('.workflow-preview').click()");
      await new Promise(r=>setTimeout(r,250));
      assert.equal(await js("document.querySelectorAll('.workflow-card.selected').length"),1);
      assert.equal(await js("document.querySelector('#workflow-detail h2').textContent"),'Forest.png');
      await assertImageRatios('.workflow-detail-image');
      assert.equal(await js("document.getElementById('workflows').hidden"),true);
      assert.equal(await js("document.getElementById('image-detail-page').hidden"),false);
      assert.equal(await js("document.querySelector('#image-detail-page h1').textContent"),'Image details');
      await assertImageRatios('.neighbor-card img');
      assert.equal(await js("document.querySelectorAll('.detail-image-frame .image-expand').length"),1);
      await js("document.querySelector('.detail-neighbors .image-expand').click()");
      await waitFor("document.querySelector('#image-viewer')?.dataset.zoom==='100'");
      assert.equal(await js("document.querySelector('#workflow-detail h2').textContent"),'Forest.png','Neighbor expansion does not navigate');
      await js("document.querySelector('[aria-label=\"Close image viewer\"]').click()");
      await js("document.querySelector('.neighbor-card').click()");
      for(let i=0;i<50;i++){if(await js("document.querySelector('#workflow-detail h2')?.textContent === 'Ocean.png'"))break;await new Promise(r=>setTimeout(r,50));}
      assert.equal(await js("document.querySelector('#workflow-detail h2').textContent"),'Ocean.png');
      await js('window.workspaceNavigation.whenIdle()');
      await js("document.getElementById('navigate-back').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js("document.querySelector('#workflow-detail h2').textContent"),'Forest.png');
      assert.equal(await js("document.getElementById('workflows').hidden"),true);
      await js("document.getElementById('navigate-forward').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js("document.querySelector('#workflow-detail h2').textContent"),'Ocean.png');
      assert.equal(await js("document.getElementById('workflows').hidden"),true);
      await js("document.querySelector('#image-detail-page > button').click()");
      await new Promise(r=>setTimeout(r,200));
      assert.equal(await js("document.getElementById('image-detail-page').hidden"),true);
      assert.equal(await js("document.getElementById('workflows').hidden"),false);
      assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Turntable');
      await js("document.querySelector('.workflow-preview').click()");
      await new Promise(r=>setTimeout(r,200));

      await fs.writeFile(path.join(os.tmpdir(),'ivs-desktop-turntable.png'),(await contents.capturePage()).toPNG());
      await fs.writeFile(path.join(root,'Forest.md'),'---\ntags: []\n---\nBody\n');
      await js("window.features.task('score',{ids:[1],score:5})");
      for(let i=0;i<100;i++){if(!await js('window.desktop.state().then(s=>s.job?.running)'))break;await new Promise(r=>setTimeout(r,50));}
      assert.equal(await js('window.features.list({scoreMin:5,hideUnscored:true}).then(s=>s.total)'),1);
      assert.ok((await fs.readFile(path.join(root,'Forest.md'),'utf8')).includes('save'));
      for(let i=0;i<50;i++){if(await js("document.getElementById('detail-score')?.value === '5'"))break;await new Promise(r=>setTimeout(r,50));}
      assert.equal(await js("document.getElementById('detail-score').value"),'5');
      await js("window.features.image('reveal',1)");
      assert.equal(revealed,path.join(root,'Forest.png'));
      await js("window.restoreLibrary()");
      assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Home');
      // Cached vectors belong to a specific library identity, even with the same image folder.
      const second = await js(`window.features.profiles({action:'add',mode:'sqlite',folder:${JSON.stringify(root)},name:'Second library',modelId:'mobileclip2-s0'})`);
      const secondId=second.profiles.find(p=>p.id===second.active).libraryId;
      const cache = new DatabaseSync(path.join(settingsRoot,'desktop','embeddings.sqlite'));
      cache.exec('CREATE TABLE library_embeddings(library_id TEXT,path TEXT,model TEXT,pretrained TEXT,dimension INTEGER,embedding BLOB)');
      const cachedVector=new Float32Array(512);cachedVector[0]=1;
      for(const name of ['Forest.png','Ocean.png'])cache.prepare('INSERT INTO library_embeddings VALUES(?,?,?,?,?,?)').run(secondId,name,'MobileCLIP2-S0','catalog-v1:MobileCLIP2-S0:dfndr2b',512,Buffer.from(cachedVector.buffer));
      cache.close();
      assert.equal(await js('window.features.list({}).then(s=>s.total)'),0);
      await js(`window.features.profiles({action:'switch',id:${JSON.stringify(second.active)}})`);
      assert.equal(await js('window.features.list({}).then(s=>s.total)'),2);
      await js(`window.features.profiles({action:'switch',id:${JSON.stringify(profile.id)}})`);
      assert.equal(await js('window.features.list({scoreMin:5,hideUnscored:true}).then(s=>s.total)'),1);

      await js("window.restoreLibrary()");
      await waitFor("document.querySelectorAll('.home-library-tile').length===2");
      await js(`document.querySelector('.home-library-tile[data-library-id="${second.active}"]').click()`);
      await waitFor(`window.features.state().then(s=>s.active===${JSON.stringify(second.active)})`);
      await waitFor(`document.querySelector('.home-library-tile[data-library-id="${second.active}"]')?.getAttribute('aria-pressed')==='true'`);
      await js(`document.querySelector('.home-library-tile[data-library-id="${profile.id}"]').click()`);
      await waitFor(`window.features.state().then(s=>s.active===${JSON.stringify(profile.id)})`);
      await waitFor(`document.querySelector('.home-library-tile[data-library-id="${profile.id}"]')?.getAttribute('aria-pressed')==='true'`);
      // A pending trash confirmation must reserve the active library.
      let finishConfirmation;
      appDialogs.showMessageBox = () => new Promise(resolve => { finishConfirmation = resolve; });
      await js("window.pendingDeletion = window.features.task('delete',{ids:[1]}); void 0");
      for(let i=0;i<50&&!finishConfirmation;i++)await new Promise(r=>setTimeout(r,20));
      assert.equal(typeof finishConfirmation,'function');
      const blocked = await js(`window.features.profiles({action:'switch',id:${JSON.stringify(second.active)}}).then(()=>'',error=>error.message)`);
      assert.match(blocked,/Another action is still in progress/);
      finishConfirmation({response:0});
      await js('window.pendingDeletion');
      assert.equal(await js('window.features.state().then(s=>s.active)'),profile.id);
      assert.equal(await js('window.features.list({}).then(s=>s.total)'),2);
      // Removing connections and deleting databases never deletes image files.
      appDialogs.showMessageBox = async () => ({response:0});
      await js(`window.features.profiles({action:'remove',id:${JSON.stringify(second.active)},deleteDatabase:true})`);
      assert.equal(await js('window.features.state().then(s=>s.profiles.length)'),2);
      appDialogs.showMessageBox = async () => ({response:1});
      const secondDatabase = second.profiles.find(p=>p.id===second.active).database;
      await js(`window.features.profiles({action:'remove',id:${JSON.stringify(second.active)}})`);
      await fs.access(secondDatabase);
      assert.equal(await js('window.features.state().then(s=>s.active)'),profile.id);
      await js("Array.from(document.querySelectorAll('.workflow-nav button')).find(b=>b.dataset.route==='Maintenance').click()");
      await waitFor("Array.from(document.querySelectorAll('#workflow-body button')).some(b=>b.textContent==='Delete database and remove connection')");
      await js(`window.features.profiles({action:'remove',id:${JSON.stringify(profile.id)},deleteDatabase:true})`);
      await assert.rejects(fs.access(profile.database),{code:'ENOENT'});
      assert.equal(await js('window.features.state().then(s=>s.profiles.length)'),0);
      assert.equal(await js('window.desktop.state().then(s=>s.folder)'),'');
      await fs.access(path.join(root,'Forest.png'));
      await fs.access(path.join(root,'Ocean.png'));

      // Overflow library strip: pinned first/add tiles, scrollable middle, conditional fade.
      const extras=[];
      for(let i=0;i<7;i++){
        const created=await js(`window.features.profiles({action:'add',mode:'sqlite',folder:${JSON.stringify(root)},name:'Gallery ${i}',modelId:'mobileclip2-s0'})`);
        extras.push(created.active);
      }
      await js('window.restoreLibrary()');
      await waitFor("document.querySelectorAll('.home-library-tile').length===7 && document.querySelector('.home-library-window').classList.contains('has-more')");
      await js(`(() => {const name=document.querySelector('.home-library-name');name.textContent='A very long library name that must remain inside its own library tile without wrapping';})()`);
      assert.ok(await js(`(() => {const block=document.querySelector('.home-library-block'),name=block.querySelector('.home-library-name'),menu=block.querySelector('.home-library-maintenance'),r=menu.getBoundingClientRect();return name.scrollWidth>name.clientWidth && getComputedStyle(name).whiteSpace==='nowrap' && getComputedStyle(name).maskImage.includes('gradient') && r.right<=block.getBoundingClientRect().right+1 && document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===menu;})()`));
      await fs.writeFile(path.join(os.tmpdir(),'ivs-home-library-menu.png'),(await contents.capturePage()).toPNG());
      await js("document.querySelector('.home-library-block .home-library-maintenance').click()");
      await js('window.workspaceNavigation.whenIdle()');
      assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Maintenance');
      assert.equal(await js('window.features.state().then(s=>s.active)'),extras[0]);
      await js('window.restoreLibrary()');
      await waitFor("document.querySelectorAll('.home-library-tile').length===7 && document.querySelector('.home-library-window').classList.contains('has-more')");
      assert.ok(await js(`Array.from(document.querySelectorAll('.home-library-block')).every(block => {
        const name=block.querySelector('.home-library-name').getBoundingClientRect(),button=block.querySelector('.home-library-maintenance'),bounds=button.getBoundingClientRect(),style=getComputedStyle(button);
        return style.padding==='0px' && style.margin==='0px' && Math.abs(bounds.top-name.top)<1 && Math.abs(bounds.height-name.height)<1;
      })`), 'Library menu must share the name line and resist general button spacing');
      const pinned=await js("(()=>{const first=document.querySelector('.home-library-gallery > .home-library-block').getBoundingClientRect(),add=document.querySelector('.home-library-add').getBoundingClientRect();return [first.left,add.right];})()");
      assert.ok(await js("(()=>{const s=document.querySelector('.home-library-scroll');return s.scrollWidth>s.clientWidth && getComputedStyle(s).overflowX==='auto';})()"));
      await js("document.querySelector('.home-library-scroll').scrollLeft=100000");
      await waitFor("!document.querySelector('.home-library-window').classList.contains('has-more')");
      assert.deepEqual(await js("(()=>{const first=document.querySelector('.home-library-gallery > .home-library-block').getBoundingClientRect(),add=document.querySelector('.home-library-add').getBoundingClientRect();return [first.left,add.right];})()"),pinned);
      assert.ok(await js("document.querySelector('.home-library-add').getBoundingClientRect().right<=document.querySelector('.home-libraries').getBoundingClientRect().right"));
      await js("document.querySelector('.home-library-scroll').scrollLeft=0");
      await waitFor("document.querySelector('.home-library-window').classList.contains('has-more')");
      await fs.writeFile(path.join(os.tmpdir(),'ivs-library-strip.png'),(await contents.capturePage()).toPNG());
      await js("document.querySelector('.home-library-add').click()");
      assert.equal(await js("document.getElementById('setup-screen').hidden"),false);
      assert.equal(await js("document.getElementById('setup-title').textContent"),'Add library');
      assert.equal(await js("document.getElementById('setup-back').hidden"),false);
      assert.equal(await js("document.getElementById('setup-skip').hidden"),true);
      assert.equal(await js("document.querySelector('.active-tab .tab-select').textContent"),'Add library');
      await fs.writeFile(path.join(os.tmpdir(),'ivs-add-library.png'),(await contents.capturePage()).toPNG());
      assert.equal(await js("document.getElementById('setup-folder').value"),'');
      assert.equal(await js("document.getElementById('setup-install').disabled"),true);
      assert.equal(await js('window.features.state().then(s=>s.profiles.length)'),7);
      // Real workspace tabs preserve their page, filters and active library.
      await js("document.getElementById('setup-back').click()");
      await waitFor("!document.getElementById('workspace').hidden && document.querySelector('#workflows h1')?.textContent==='Home'");
      const firstTab=await js('window.appTabs.activeId');
      const firstLibrary=await js('window.features.state().then(s=>s.active)');
      await js("document.querySelector('[data-route=\"Vibe Search\"]').click()");
      await waitFor("!!document.getElementById('wf-text')");
      await js("document.getElementById('wf-text').value='Forest';document.getElementById('wf-text').dispatchEvent(new Event('input'))");
      await new Promise(r=>setTimeout(r,300));
      await js("document.getElementById('tab-add').click()");
      await waitFor("document.querySelectorAll('[role=tab]').length===2 && document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Home');
      const secondTab=await js('window.appTabs.activeId');
      await js("Array.from(document.querySelectorAll('.home-library-tile')).find(t=>t.getAttribute('aria-pressed')==='false').click()");
      await waitFor(`window.features.state().then(s=>s.active!==${JSON.stringify(firstLibrary)})`);
      await js('window.workspaceNavigation.whenIdle()');
      await js("document.querySelector('[data-route=Leaderboard]').click()");
      await waitFor("document.querySelector('#workflows h1')?.textContent==='Leaderboard'");
      await js(`document.getElementById(${JSON.stringify(firstTab)}).click()`);
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false' && !!document.getElementById('wf-text')");
      assert.equal(await js("document.getElementById('wf-text').value"),'Forest');
      assert.equal(await js('window.features.state().then(s=>s.active)'),firstLibrary);
      // Native HTML drag events exercise tab reorder without changing the active page.
      await js(`(() => {const source=document.getElementById(${JSON.stringify(secondTab)}).parentElement,target=document.getElementById(${JSON.stringify(firstTab)}).parentElement,dataTransfer=new DataTransfer();source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer}));target.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer,clientX:target.getBoundingClientRect().left}));})()`);
      assert.equal(await js("document.querySelector('[role=tab]').id"),secondTab);
      assert.equal(await js('window.appTabs.activeId'),firstTab);
      assert.equal(await js("getComputedStyle(document.querySelector('.workspace-tab')).webkitAppRegion"),'no-drag');
      assert.equal(await js("getComputedStyle(document.querySelector('.titlebar-drag')).webkitAppRegion"),'drag');
      assert.ok(await js("Math.abs(document.querySelector('.titlebar-sidebar').getBoundingClientRect().right-document.querySelector('.sidebar').getBoundingClientRect().right)<1"));
      for(let i=0;i<7;i++) {
        await js("document.getElementById('tab-add').click()");
        await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      }
      assert.ok(await js("document.getElementById('tab-list').scrollWidth>document.getElementById('tab-list').clientWidth"));
      assert.ok(await js("document.getElementById('tab-add').getBoundingClientRect().right<=innerWidth"));
      await fs.writeFile(path.join(os.tmpdir(),'ivs-tabs.png'),(await contents.capturePage()).toPNG());
      await js("document.querySelector('.active-tab .tab-close').click()");
      await waitFor("document.querySelectorAll('[role=tab]').length===8 && document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      await js("document.getElementById('sidebar-hide').click()");
      await new Promise(resolve=>setTimeout(resolve,280));
      assert.ok(await js("Math.abs(document.querySelector('.titlebar-sidebar').getBoundingClientRect().width-48)<0.1"));
      await js("document.getElementById('sidebar-show').click()");
      await new Promise(resolve=>setTimeout(resolve,280));
      // Close extra tabs; final-tab window closing is covered by window-smoke.
      for(let count=8;count>1;count--) {
        await js("document.querySelector('.active-tab .tab-close').click()");
        await waitFor(`document.querySelectorAll('[role=tab]').length===${count-1} && document.getElementById('tab-list').getAttribute('aria-busy')==='false'`);
      }
      // Global settings must stay authoritative across tab snapshots.
      await js('window.desktop.setBinConfirmation(true)');
      await js("document.querySelector('[data-route=Interface]').click()");
      await js('window.workspaceNavigation.whenIdle()');
      const auditTab=await js('window.appTabs.activeId');
      await js("document.getElementById('tab-add').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      await js("document.querySelector('[data-route=Interface]').click()");
      await js('window.workspaceNavigation.whenIdle()');
      await js("document.getElementById('interface-bin-confirmation').click()");
      await js('window.workspaceNavigation.whenIdle()');
      await js(`document.getElementById(${JSON.stringify(auditTab)}).click()`);
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.deepEqual(await js("window.desktop.state().then(s=>({visibleCheckbox:document.getElementById('interface-bin-confirmation').checked,actualSavedSetting:s.showBinConfirmation}))"), {visibleCheckbox:false,actualSavedSetting:false});
      contents.debugger.attach('1.3');
      const doc=await contents.debugger.sendCommand('Runtime.evaluate',{expression:'document'});
      const listenerCount=async()=> (await contents.debugger.sendCommand('DOMDebugger.getEventListeners',{objectId:doc.result.objectId})).listeners.length;
      const listenersBefore=await listenerCount();
      for(let i=0;i<5;i++) {
        await js("document.querySelector('[data-route=Leaderboard]').click()");await js('window.workspaceNavigation.whenIdle()');
        await js("document.querySelector('[data-route=Interface]').click()");await js('window.workspaceNavigation.whenIdle()');
      }
      assert.equal(await listenerCount(), listenersBefore, "Page changes must release dropdown listeners");
      await js(`(() => {const select=document.querySelector("app-select");const parent=select.parentElement;select.remove();parent.append(select);select.querySelector("button").click();})()`);
      assert.equal(await js("document.querySelector('app-select .select-options').hidden"),false);
      await js("document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
      assert.equal(await js("document.querySelector('app-select .select-options').hidden"),true);
      assert.equal(await listenerCount(), listenersBefore);
      contents.debugger.detach();
      // Resource-manager destinations survive tab switching independently.
      await js("document.getElementById('open-models').click()");
      const modelsTab=await js('window.appTabs.activeId');
      await js("document.getElementById('tab-add').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      await js("document.getElementById('open-backends').click()");
      const backendsTab=await js('window.appTabs.activeId');
      await js(`document.getElementById(${JSON.stringify(modelsTab)}).click()`);
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js("window.setupNavigation.current()"),'models');
      assert.equal(await js("document.getElementById('backend-list').hidden"),true);
      await fs.writeFile(path.join(os.tmpdir(),'ivs-desktop-models.png'),(await contents.capturePage()).toPNG());
      await js(`document.getElementById(${JSON.stringify(backendsTab)}).click()`);
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js("window.setupNavigation.current()"),'backends');
      assert.equal(await js("document.getElementById('model-list').hidden"),true);
      await js("document.querySelector('[data-route=Home]').click()");
      await js('window.workspaceNavigation.whenIdle()');
      assert.equal(await js("document.getElementById('backends-screen').hidden"),true);
      assert.equal(await js("document.getElementById('workflows').hidden"),false);
      // Each tab has its own history, with disabled endpoints and branch replacement.
      await js("document.getElementById('tab-add').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      const historyTab = await js('window.appTabs.activeId');
      assert.equal(await js("document.getElementById('navigate-back').disabled"),true);
      assert.equal(await js("document.getElementById('navigate-forward').disabled"),true);
      await js("document.querySelector('[data-route=\"Vibe Search\"]').click()");
      await js('window.workspaceNavigation.whenIdle()');
      await js("document.getElementById('wf-text').value='Saved history draft'");
      await js("document.querySelector('[data-route=Leaderboard]').click()");
      await js('window.workspaceNavigation.whenIdle()');
      await js("document.getElementById('navigate-back').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js("document.getElementById('wf-text').value"),'Saved history draft');
      assert.equal(await js("document.getElementById('navigate-forward').disabled"),false);
      await js("document.getElementById('navigate-forward').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Leaderboard');
      await js("document.getElementById('navigate-back').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      await js("document.getElementById('open-models').click()");
      assert.equal(await js("document.getElementById('navigate-forward').disabled"),true);
      await js("document.getElementById('navigate-back').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Vibe Search');
      await js("document.getElementById('tab-add').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js("document.getElementById('navigate-back').disabled"),true);
      await js(`document.getElementById(${JSON.stringify(historyTab)}).click()`);
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js("document.getElementById('navigate-forward').disabled"),false);
      assert.ok(await js("Math.abs(document.querySelector('.page-navigation').getBoundingClientRect().left-document.querySelector('.sidebar').getBoundingClientRect().right)<1"));
      await js("document.getElementById('sidebar-hide').click()");
      await new Promise(resolve=>setTimeout(resolve,280));
      assert.ok(await js("Math.abs(document.querySelector('.page-navigation').getBoundingClientRect().left-48)<1"));
      await js("document.getElementById('sidebar-show').click()");
      await new Promise(resolve=>setTimeout(resolve,280));
      await fs.writeFile(path.join(os.tmpdir(),'ivs-navigation-bar.png'),(await contents.capturePage()).toPNG());
      // Setup is a standalone view, preserved by tabs but excluded from page history.
      await js("document.getElementById('tab-add').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      await js("document.querySelector('[data-route=\"Vibe Search\"]').click()");
      await js('window.workspaceNavigation.whenIdle()');
      await js('window.setupNavigation.showSetup(true)');
      assert.equal(await js("getComputedStyle(document.querySelector('.page-navigation')).display"),'none');
      assert.equal(await js("getComputedStyle(document.getElementById('setup-screen')).marginTop"),'0px');
      const setupTab = await js('window.appTabs.activeId');
      await js("document.getElementById('tab-add').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      await js(`document.getElementById(${JSON.stringify(setupTab)}).click()`);
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js('window.setupNavigation.current()'),'setup');
      assert.equal(await js("document.querySelector('.page-navigation').hidden"),true);
      await js("document.getElementById('setup-back').click()");
      await js('window.setupNavigation.whenIdle()');
      await js('window.workspaceNavigation.whenIdle()');
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Vibe Search');
      await js("document.getElementById('navigate-back').click()");
      await waitFor("document.getElementById('tab-list').getAttribute('aria-busy')==='false'");
      assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Home');
      assert.equal(await js("document.getElementById('navigate-back').disabled"),true);
      // Saving sidebar state must not replay the last completed task under Home.
      await js('window.restoreLibrary()');
      const homeNotice = await js("document.getElementById('workflow-message').textContent");
      await js("document.getElementById('sidebar-hide').click()");
      await new Promise(resolve=>setTimeout(resolve,280));
      await js("document.getElementById('sidebar-show').click()");
      await new Promise(resolve=>setTimeout(resolve,280));
      assert.equal(await js("document.getElementById('workflow-message').textContent"),homeNotice);
      assert.doesNotMatch(homeNotice,/^Complete/);
      // Maintenance persists edits without Save buttons; cancelled model changes revert.
      await js(`window.features.profiles({action:'add',mode:'sqlite',folder:${JSON.stringify(root)},name:'Autosave fixture',modelId:'mobileclip2-s0'})`);
      await js("document.querySelector('[data-route=Maintenance]').click()");
      await js('window.workspaceNavigation.whenIdle()');
      await js("document.querySelector('#workspace main').scrollTop=0;new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
      await fs.writeFile(path.join(os.tmpdir(),'ivs-maintenance.png'),(await contents.capturePage()).toPNG());
      const removedLabels=['Use library','Embed new or changed images','Embedding backends','Embedding models','Save folder and model','Save batch size'];
      const maintenanceLabels=await js("Array.from(document.querySelectorAll('#workflow-body button')).map(b=>b.textContent)");
      for(const label of removedLabels) assert.equal(maintenanceLabels.includes(label),false,label);
      assert.ok(maintenanceLabels.includes('Sync and embed'));
      assert.deepEqual(await js("Array.from(document.querySelectorAll('.maintenance-section > h2')).map(h=>h.textContent)"),['Autosave fixture','Remove library']);
      assert.equal(maintenanceLabels.filter(label=>label==='Remove connection').length,1);
      assert.equal(maintenanceLabels.filter(label=>label==='Delete database and remove connection').length,1);
      assert.ok(await js("document.querySelector('.maintenance-details').getBoundingClientRect().bottom<=document.querySelectorAll('.maintenance-section')[1].getBoundingClientRect().top"));
      assert.ok(await js("(()=>{const input=document.getElementById('maintenance-folder').getBoundingClientRect(),button=document.querySelector('.maintenance-folder-row button').getBoundingClientRect();return Math.abs((input.top+input.bottom)/2-(button.top+button.bottom)/2)<1 && button.left>=input.right;})()"));
      await js("document.getElementById('maintenance-batch').value='4';document.getElementById('maintenance-batch').dispatchEvent(new Event('input'))");
      await js('window.workspaceNavigation.whenIdle()');
      assert.equal(await js('window.features.state().then(s=>s.profiles.find(p=>p.id===s.active).batchSize)'),4);
      await js("document.getElementById('maintenance-batch').value='101';document.getElementById('maintenance-batch').dispatchEvent(new Event('input'))");
      await js('window.workspaceNavigation.whenIdle()');
      assert.equal(await js('window.features.state().then(s=>s.profiles.find(p=>p.id===s.active).batchSize)'),4);
      const originalConfirm=appDialogs.showMessageBox;
      appDialogs.showMessageBox=async()=>({response:0});
      await js("document.getElementById('maintenance-model').value='siglip2-so400m';document.getElementById('maintenance-model').dispatchEvent(new Event('change'))");
      await js('window.workspaceNavigation.whenIdle()');
      assert.equal(await js("document.getElementById('maintenance-model').value"),'mobileclip2-s0');
      appDialogs.showMessageBox=async()=>({response:1});
      await js("document.getElementById('maintenance-model').value='siglip2-so400m';document.getElementById('maintenance-model').dispatchEvent(new Event('change'))");
      await js('window.workspaceNavigation.whenIdle()');
      assert.equal(await js('window.features.state().then(s=>s.profiles.find(p=>p.id===s.active).modelId)'),'siglip2-so400m');
      const relocated=path.join(root,'relocated');await fs.mkdir(relocated);
      const currentDatabase = features.profile.database;
      await fs.copyFile(currentDatabase, path.join(relocated, path.basename(currentDatabase)));
      const originalPicker=require('electron').dialog.showOpenDialog;
      require('electron').dialog.showOpenDialog=async()=>({canceled:false,filePaths:[relocated]});
      await js("document.querySelector('.maintenance-folder-row button').click()");
      await js('window.workspaceNavigation.whenIdle()');
      assert.equal(await js('window.features.state().then(s=>s.profiles.find(p=>p.id===s.active).folder)'),relocated);
      assert.equal(await js("document.getElementById('maintenance-folder').value"),relocated);
      require('electron').dialog.showOpenDialog=originalPicker;
      appDialogs.showMessageBox=originalConfirm;
      // An old outside-root location is not recognized as this library's database.
      const outsideDatabase = path.join(settingsRoot, 'outside.sqlite');
      await fs.rename(features.profile.database, outsideDatabase);
      features.profile.database = outsideDatabase;
      await features.save();
      await js("document.querySelector('[data-route=Maintenance]').click()");
      await js('window.workspaceNavigation.whenIdle()');
      assert.equal(await js("document.querySelector('.library-connection-details').textContent.includes('SQLite database missing.')"),true);
      assert.equal(await js("document.getElementById('workflow-body').textContent.includes("+JSON.stringify(outsideDatabase)+")"),false);
      assert.equal(await js("document.getElementById('maintenance-model').disabled"),true);
      assert.equal(await js("Array.from(document.querySelectorAll('#workflow-body button')).find(b=>b.textContent==='Sync and embed').disabled"),false);
      for (const label of ['Recalculate distances and density','Delete database and remove connection'])
        assert.equal(await js("Array.from(document.querySelectorAll('#workflow-body button')).find(b=>b.textContent==="+JSON.stringify(label)+").disabled"),true);
      assert.equal(await js("Array.from(document.querySelectorAll('#workflow-body button')).find(b=>b.textContent==='Remove connection').disabled"),false);
      await fs.access(outsideDatabase);
      assert.deepEqual(errors, []);
      console.log('PASS: all database workflow routes, SQLite bridge, scoring/sidecars, selection/full-page details, custom dropdowns, disabled devices, keyboard selection, model guidance, first-run gate, skip persistence, themes, image layouts, search, library recovery, confirmation locking, and reveal-in-folder bridge');
      console.log('Screenshots: ' + path.join(os.tmpdir(), 'ivs-desktop-{light,dark}.png'));
      clearTimeout(timer); await fs.rm(root, { recursive: true, force: true });
      for (const win of BrowserWindow.getAllWindows()) win.destroy();
      await fs.rm(settingsRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); app.exit(0);
    } catch (error) { console.error(error); clearTimeout(timer); if (root) await fs.rm(root, { recursive: true, force: true }); app.exit(1); }
  });
});
require('../src/main.cjs');
