const { app, BrowserWindow } = require("electron");
const fs = require("node:fs/promises"),
  sync = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { BackendManager } = require("../src/backend-manager.cjs");
const root = sync.mkdtempSync(path.join(os.tmpdir(), "ivs-notifications-"));
app.setPath("userData", path.join(root, "settings"));
let manager;
const init = BackendManager.prototype.init;
BackendManager.prototype.init = async function (...args) {
  const result = await init.apply(this,args);
  manager = this;
  return result;
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const timer = setTimeout(() => {
  console.error("Notifications walkthrough timed out");
  app.exit(1);
}, 45000);
app.on("web-contents-created", (_, web) => {
  web.setBackgroundThrottling(false);
  web.once("did-finish-load", async () => {
    const js = (code) => web.executeJavaScript(code);
    const wait = async (code) => {
      for (let i = 0; i < 200; i++) {
        if (await js(code)) return;
        await pause(25);
      }
      throw new Error("Timed out: " + code);
    };
    try {
   await wait("window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled");
   await js("document.getElementById('welcome-next').click()");
      await wait("window.i18n && window.setupNavigation?.current()==='setup'");
      await js("i18n.ready");
      await js(`window.soundEvents=[];window.playedFrequencies=[];
        const playSound=window.notificationSounds.play;
        window.notificationSounds.play=async kind=>{soundEvents.push(kind);return playSound(kind);};
        const createOscillator=AudioContext.prototype.createOscillator;
        AudioContext.prototype.createOscillator=function(){
          window.lastAudioState=this.state;
          const oscillator=createOscillator.call(this),start=oscillator.start;
          oscillator.start=function(time){playedFrequencies.push(this.frequency.value);return start.call(this,time);};
          return oscillator;
        };void 0;`);
      assert.equal(await js("document.getElementById('notification-current').hidden"),true);
      await js("document.getElementById('notifications-compact').click()");
      assert.equal(await js("document.getElementById('notification-center').matches(':popover-open')"),false);
      assert.equal(await js("getComputedStyle(document.getElementById('notifications-compact')).display"),'none');
      assert.equal(await js("document.getElementById('setup-progress').hidden"),false);
      assert.equal(await js("document.getElementById('notification-list').parentElement.id"),'setup-progress-content');
      assert.equal(
        await js("document.getElementById('notifications-empty').hidden"),
        false,
      );
      manager.start("setup", async () => {
        manager.log("Setup fixture diagnostics");
        manager.progress("embedding", "Embedding fixture", { completed: 4, total: 10 });
        while (!manager.job.cancelled) await pause(10);
        manager.checkCancelled();
      });
      await wait("document.querySelector('#setup-progress .notification-counts')?.textContent.includes('40%')");
      assert.equal(await js("document.querySelector('#setup-progress .notification-details').open"),true);
      assert.equal(await js("document.querySelector('#setup-progress .notification-details pre').textContent"),'Setup fixture diagnostics');
      assert.equal(await js("document.querySelector('#notifications-compact svg').getAnimations().length"),0);
      assert.equal(await js("document.getElementById('notification-current').hidden"),true);
      await js("document.getElementById('setup-progress').scrollIntoView({block:'center',behavior:'instant'})");
      await pause(150);
      await fs.writeFile(path.join(os.tmpdir(),'ivs-first-setup-progress.png'),(await web.capturePage()).toPNG());
      await js("document.querySelector('#setup-progress [data-action=stop]').click()");
      await manager.task;
      await wait("document.querySelector('#setup-progress .notification-status')?.textContent==='Stopped'");
      await js("document.querySelector('#setup-progress [data-action=dismiss]').click()");
      await wait("document.querySelectorAll('#setup-progress .notification-task').length===0");
      await js("soundEvents.length=0;playedFrequencies.length=0;document.getElementById('setup-skip').click()");
      await wait("!document.getElementById('workspace').hidden");
      assert.equal(await js("document.getElementById('notification-list').parentElement.id"),'notification-center');
      await js("window.workspaceNavigation.whenIdle()");
      const images = path.join(root, "images");
      await fs.mkdir(images);
      await js(
        `window.features.profiles({action:'add',mode:'sqlite',name:'Home',folder:${JSON.stringify(images)},modelId:'mobileclip2-s0'})`,
      );
      await js("window.restoreLibrary();window.workspaceNavigation.whenIdle()");
      await js("document.querySelector('[data-route=Maintenance]').click()");
      await js("window.workspaceNavigation.whenIdle()");
      assert.equal(
        await js(
          "document.querySelectorAll('.task-panel, #setup-task, #manager-task').length",
        ),
        0,
      );
      assert.equal(
        await js("document.querySelector('.notification-badge').hidden"),
        true,
      );
      const history = await js(
        "[document.getElementById('navigate-back').disabled,document.getElementById('navigate-forward').disabled]",
      );
      manager.start("score", async () => {});
      await manager.task;
      await wait("soundEvents.includes('complete')");
      assert.deepEqual(await js("soundEvents"),["start","complete"]);
      await wait("playedFrequencies.includes(880)");
      assert.equal(await js("lastAudioState"),"running");
      manager.start("query", async () => {
        throw new Error("Fixture task failed");
      });
      await manager.task;
      await wait("soundEvents.includes('failure')");
      assert.equal(await js("soundEvents.filter(kind=>kind==='failure').length"),1);
      await wait("document.querySelectorAll('.notification-bell.has-unread-alert').length===2");
      assert.equal(await js("getComputedStyle(document.querySelector('#notifications-toggle svg')).color"), "rgb(229, 72, 77)");
      if (!(await js("matchMedia('(prefers-reduced-motion: reduce)').matches"))) {
        assert.equal(await js("document.querySelector('#notifications-toggle svg').getAnimations()[0].effect.getTiming().iterations===Infinity"), true);
      }
      await js("document.getElementById('notifications-toggle').click()");
      await wait("document.querySelectorAll('.notification-bell.has-unread-alert').length===0");
      await wait("document.querySelector('#notifications-toggle svg').getAnimations().length===0");
      await wait("window.desktop.state().then(s=>s.tasks.filter(t=>t.phase==='error').every(t=>!!t.readAt))");
      await js("document.getElementById('notifications-close').click()");
      manager.start("sync", async () => {
        manager.progress("embedding", "Embedding fixture", {
          completed: 4,
          total: 10,
        });
        while (!manager.job.cancelled) await pause(10);
        manager.checkCancelled();
      });
      await wait("document.getElementById('notification-current-name').textContent==='Sync and embed'");
      await wait("document.getElementById('notification-current-progress').getAttribute('aria-valuenow')==='4'");
      await js("document.getElementById('notification-current').click()");
      await wait(
        "document.querySelector('.notification-counts')?.textContent.includes('40%')",
      );
      assert.equal(
        await js("document.querySelectorAll('.notification-task').length"),
        3,
      );
      assert.equal(
        await js("document.getElementById('workflow-message').textContent"),
        "",
      );
      assert.ok(
        await js(
          "Array.from(document.querySelectorAll('.notification-badge')).every(b=>!b.hidden && b.textContent==='')",
        ),
      );
      if (
        !(await js("matchMedia('(prefers-reduced-motion: reduce)').matches"))
      ) {
        assert.ok(
          await js(
            "window.bellWiggle=document.querySelector('#notifications-toggle svg').getAnimations()[0];!!bellWiggle",
          ),
        );
        manager.log("Fixture diagnostics");
        await wait(
          "document.querySelector('.notification-details pre').textContent==='Fixture diagnostics'",
        );
        assert.ok(
          await js(
            "document.querySelector('#notifications-toggle svg').getAnimations().includes(bellWiggle)",
          ),
          "progress updates must not restart the wiggle",
        );
      }
      // Exercise the multi-task display without introducing parallel work into the scheduler.
      manager.history.items.push({
        id: "badge-fixture",
        kind: "backend",
        running: true,
        phase: "dependencies",
        message: "Fixture backend",
        startedAt: Date.now(),
      });
      manager.emit();
      await wait(
        "document.querySelector('#notifications-toggle .notification-badge').textContent==='2'",
      );
      assert.equal(await js("document.getElementById('notification-current-name').textContent"),"Install backend");
      assert.equal(
        await js(
          "document.querySelector('#notifications-compact .notification-badge').textContent",
        ),
        "2",
      );
      manager.history.items = manager.history.items.filter(
        (t) => t.id !== "badge-fixture",
      );
      manager.emit();
      await wait(
        "document.querySelector('#notifications-toggle .notification-badge').textContent===''",
      );
      assert.equal(await js("document.getElementById('notification-current-name').textContent"),"Sync and embed");
      await js(
        "window.desktop.setAccentColors({light:'#c73fd1',dark:'#43b582'})",
      );
      for (const [mode, color] of [
        ["light", "rgb(199, 63, 209)"],
        ["dark", "rgb(67, 181, 130)"],
      ]) {
        await js(`window.desktop.setAppearanceMode(${JSON.stringify(mode)})`);
        await wait(
          `getComputedStyle(document.querySelector('#notifications-toggle .notification-badge')).backgroundColor===${JSON.stringify(color)}`,
        );
        assert.notEqual(
          await js(
            "getComputedStyle(document.querySelector('#notifications-toggle svg')).color",
          ),
          color,
        );
      }
      web.debugger.attach("1.3");
      await web.debugger.sendCommand("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      await wait("matchMedia('(prefers-reduced-motion: reduce)').matches");
      manager.history.items.push({
        id: "reduced-fixture",
        kind: "backend",
        running: true,
        phase: "dependencies",
        message: "Reduced motion fixture",
        startedAt: Date.now(),
      });
      manager.emit();
      await wait(
        "document.querySelector('#notifications-toggle .notification-badge').textContent==='2'",
      );
      assert.equal(
        await js(
          "document.querySelector('#notifications-toggle svg').getAnimations().length",
        ),
        0,
      );
      manager.history.items = manager.history.items.filter(
        (t) => t.id !== "reduced-fixture",
      );
      manager.emit();
      await web.debugger.sendCommand("Emulation.setEmulatedMedia", {
        features: [],
      });
      web.debugger.detach();

      assert.equal(
        await js("document.querySelector('.notification-library').textContent"),
        "Home",
      );
      assert.equal(
        await js(
          "document.querySelector('.notification-progress').getAttribute('aria-valuenow')",
        ),
        "4",
      );
      assert.equal(
        await js(
          "document.querySelector('.notification-bell').textContent.trim()",
        ),
        "",
      );
      assert.ok(
        await js(
          "document.querySelector('.sidebar-notifications').getBoundingClientRect().bottom <= document.querySelector('.sidebar').getBoundingClientRect().bottom",
        ),
      );
      await js("document.getElementById('notifications-clear').click()");
      await wait("document.querySelectorAll('.notification-task').length===1");
      assert.equal(manager.job.running, true);
      assert.equal(
        await js("document.getElementById('notifications-clear').disabled"),
        true,
      );
      // Keep a failure alongside the running task for the visual check.
      manager.history.items.push({
        id: "visual-failure",
        kind: "query",
        running: false,
        phase: "error",
        message: "Fixture task failed",
        libraryName: "Home",
        startedAt: Date.now(),
        finishedAt: Date.now(),
      });
      manager.emit();
      await wait("document.querySelectorAll('.notification-task').length===2");
      await js(
        "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
      );
      const report = path.resolve("dist/notification-test");
      await fs.mkdir(report, { recursive: true });
      await fs.writeFile(
        path.join(report, "notifications.png"),
        (await web.capturePage()).toPNG(),
      );
      await js(
        "document.querySelector('.notification-task button[data-action=stop]').click()",
      );
      await manager.task;
      await wait(
        "document.querySelector('.notification-task .notification-status').textContent==='Stopped'",
      );
      assert.equal(
        await js(
          "document.querySelectorAll('.notification-task button[data-action=stop]').length",
        ),
        0,
      );
      assert.ok(
        await js(
          "Array.from(document.querySelectorAll('.notification-badge')).every(b=>b.hidden)",
        ),
      );
      await js(
        "document.querySelector('.notification-task button[data-action=dismiss]').click()",
      );
      await wait("document.querySelectorAll('.notification-task').length===1");
      await js("window.desktop.setLanguage('zh-Hans')");
      await wait(
        "document.getElementById('notification-title').textContent==='通知'",
      );
      assert.equal(
        await js("document.querySelector('.notification-library').textContent"),
        "Home",
      );
      assert.equal(
        await js("document.querySelector('.notification-status').textContent"),
        "失败",
      );
      BrowserWindow.fromWebContents(web).focus();
      web.focus();
      await js("document.getElementById('notifications-close').focus()");
      web.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
      web.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
      await wait(
        "!document.getElementById('notification-center').matches(':popover-open')",
      );
      assert.deepEqual(
        await js(
          "[document.getElementById('navigate-back').disabled,document.getElementById('navigate-forward').disabled]",
        ),
        history,
      );
      await js("document.getElementById('sidebar-hide').click()");
      await pause(300);
      assert.notEqual(
        await js(
          "getComputedStyle(document.getElementById('notifications-compact')).display",
        ),
        "none",
      );
      await js("document.getElementById('notifications-compact').click()");
      await wait(
        "document.getElementById('notification-center').matches(':popover-open')",
      );
      await js("document.getElementById('notifications-clear').click()");
      await wait("!document.getElementById('notifications-empty').hidden");
      assert.deepEqual(
        JSON.parse(
          await fs.readFile(
            path.join(root, "settings/desktop/tasks.json"),
            "utf8",
          ),
        ),
        [],
      );
      await js(
        "document.getElementById('notifications-close').click();document.getElementById('sidebar-show').click()",
      );
      const warning = await manager.reportIssue("sync-failures", "Fixture warning", {details:"Warning details"});
      await wait("document.querySelectorAll('.notification-bell.has-unread-alert').length===2");
      web.debugger.attach("1.3");
      await web.debugger.sendCommand("Emulation.setEmulatedMedia", {
        features: [{name:"prefers-reduced-motion",value:"reduce"}],
      });
      await wait("document.querySelector('#notifications-toggle svg').getAnimations().length===0");
      assert.equal(await js("document.querySelector('#notifications-toggle').classList.contains('has-unread-alert')"), true);
      await js("document.getElementById('notifications-toggle').click()");
      await wait("document.querySelectorAll('.notification-bell.has-unread-alert').length===0");
      await wait(`window.desktop.state().then(s=>!!s.tasks.find(t=>t.id===${JSON.stringify(warning.id)})?.readAt)`);
      await js("document.getElementById('notifications-close').click()");
      await web.debugger.sendCommand("Emulation.setEmulatedMedia", {features:[]});
      web.debugger.detach();
      manager.emit();
      assert.equal(await js("document.querySelectorAll('.notification-bell.has-unread-alert').length"), 0);
      await manager.dismissTask(warning.id);
      await js("document.getElementById('settings-toggle').click()");
      await pause(280);
      await js("window.desktop.setUIScale(1.5)");
      await pause(300);
      await js(
        "document.querySelector('.sidebar-destinations').scrollTop=10000",
      );
      assert.ok(
        await js(
          "document.querySelector('.sidebar-notifications').getBoundingClientRect().bottom<=innerHeight",
        ),
      );
      assert.ok(
        await js(
          "document.getElementById('open-models').getBoundingClientRect().bottom<=document.querySelector('.sidebar-destinations').getBoundingClientRect().bottom+1",
        ),
      );
      await js("window.desktop.setLanguage('en')");
      await js("window.desktop.setNotificationSounds(false)");
      const beforeMute=await js("soundEvents.length");
      manager.start("score",async()=>{});await manager.task;
      await pause(100);
      assert.equal(await js("soundEvents.length"),beforeMute);
      await js("window.desktop.setNotificationSounds(true)");
      assert.equal(await js("soundEvents.length"),beforeMute,"unmuting must not replay old events");
      let release;
      const finish=new Promise(resolve=>{release=resolve;});
      manager.start("sync",async()=>{manager.progress("embedding","Working",{completed:1,total:2});await finish;});
      await wait("document.getElementById('notification-current-name').textContent==='Sync and embed'");
      const beforeProgress=await js("soundEvents.length");
      manager.progress("embedding","Still working",{completed:2,total:2});
      await pause(80);
      assert.equal(await js("soundEvents.length"),beforeProgress);
      release();await manager.task;
      await wait("document.getElementById('notification-current-status').textContent==='Finished'");
      assert.equal(await js("document.getElementById('notification-current-progress').hidden"),true);
      if (!(await js("matchMedia('(prefers-reduced-motion: reduce)').matches"))) {
        assert.equal(await js("document.querySelector('#notifications-toggle svg').getAnimations()[0]?.effect.getTiming().iterations"),1);
      }
      const compactBounds=await js("(()=>{const task=document.getElementById('notification-current').getBoundingClientRect(),bell=document.getElementById('notifications-toggle').getBoundingClientRect();return {right:bell.right,left:task.left};})()");
      assert.ok(compactBounds.right<=compactBounds.left,"bell must stay to the left of the compact task");
      await wait("document.getElementById('notification-current').hidden");
      // Hardware warning opens the device selector, not the backend manager.
      await js("document.querySelector('[data-route=Home]').click();window.workspaceNavigation.whenIdle()");
      manager.state.installed['pytorch-mps']={status:'ready'};
      manager.state.installed['pytorch-cpu']={status:'ready'};
      manager.runtimeChecks['pytorch-mps']={available:false};
      manager.state.pendingDevice='pytorch-mps'; manager.state.activeBackend=null;
      manager.verifyRuntime=async()=>({version:'fixture'});
      await manager.warnDeviceChanged('pytorch-mps','Fixture device removed');manager.emit();
      await js("document.getElementById('notifications-toggle').click()");
      await wait("!!document.querySelector('.notification-destination:not([hidden])')");
      await js("document.querySelector('.notification-destination:not([hidden])').click();window.workspaceNavigation.whenIdle()");
      assert.equal(await js("document.getElementById('backends-screen').hidden"),true);
      assert.equal(await js("document.querySelector('#workflows h1').textContent"),'Maintenance');
      assert.equal(await js("document.getElementById('notification-center').matches(':popover-open')"),false);
      assert.equal(await js("document.getElementById('maintenance-device').items.find(option=>option.value==='pytorch-mps').disabled"),true);
      await js("document.getElementById('maintenance-device').value='pytorch-cpu';document.getElementById('maintenance-device').dispatchEvent(new Event('change'));document.getElementById('maintenance-use-device').click();window.workspaceNavigation.whenIdle()");
      assert.equal(manager.state.activeBackend,'pytorch-cpu');assert.equal(manager.state.pendingDevice,null);
      assert.equal(manager.snapshot().tasks.some(task=>task.kind==='hardware-change'),false);
      await fs.writeFile(
        path.join(report, "result.json"),
        JSON.stringify(
          {
            passed: true,
            checks: [
              "setup access",
              "sidebar footer",
              "task cards",
              "no inline task UI",
              "single-task dot and multiple-task count",
              "theme accent badge",
              "start-only wiggle and reduced motion",
              "compact newest task and fallback",
              "completion wiggle and summary fade",
              "distinct Web Audio sounds and persisted mute",
              "progress and counts",
              "clear preserves active task",
              "targeted stop",
              "dismiss",
              "language switching",
              "Escape",
              "navigation unchanged",
              "collapsed-sidebar access",
              "persisted clear",
              "sidebar access at 150% UI scale",
            ],
          },
          null,
          2,
        ),
      );
      console.log(
        "PASS: notification cards, progress/counts, stop/dismiss/clear, language switching, floating-panel navigation, keyboard dismissal and sidebar access.",
      );
      clearTimeout(timer);
      for (const window of BrowserWindow.getAllWindows()) window.destroy();
      sync.rmSync(root, { recursive: true, force: true });
      app.exit(0);
    } catch (error) {
      console.error(error);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require("../src/main.cjs");
