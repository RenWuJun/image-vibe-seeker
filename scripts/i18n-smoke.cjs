// Real renderer/IPC in an isolated profile. No models, network, or live libraries.
const { app, BrowserWindow, nativeImage } = require("electron");
const fs = require("node:fs/promises"),
  sync = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
const { languages } = require("../src/i18n-core.js");
const catalogues = Object.fromEntries(
  languages.map(({ id }) => [id, require(`../src/locales/${id}.json`)]),
);
const root = sync.mkdtempSync(path.join(os.tmpdir(), "ivs-i18n-ui-"));
app.setPath("userData", path.join(root, "settings"));
// Exercise the real Welcome/IPC path independently of this Mac's own language.
app.getPreferredSystemLanguages = () => ["zh-Hans-CN", "en-US"];
let contents,
  completed = false;
const timer = setTimeout(() => {
  console.error("Localization walkthrough timed out");
  app.exit(1);
}, 60000);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
app.on("web-contents-created", (_event, web) => {
  if (contents) return;
  contents = web;
  web.setBackgroundThrottling(false);
  web.once("did-finish-load", async () => {
    const js = (expression) =>
      web.executeJavaScript(expression).catch((error) => {
        throw new Error(expression + "\n" + error.message);
      });
    web.on("console-message", (event) => {
      if (event.level === "error") console.error("Renderer:", event.message);
    });
    const wait = async (expression) => {
      for (let i = 0; i < 200; i++) {
        if (await js(expression)) return;
        await sleep(25);
      }
      throw new Error("Timed out: " + expression);
    };
    const click = (id) =>
      js(`document.getElementById(${JSON.stringify(id)}).click()`);
    const language = async (locale, id = null) => {
      id = id || await js("window.setupNavigation.current()==='welcome' ? 'welcome-language' : null");
      if (id) await js(
        `document.getElementById(${JSON.stringify(id)}).value=${JSON.stringify(locale)};document.getElementById(${JSON.stringify(id)}).dispatchEvent(new Event('change',{bubbles:true}))`,
      );
      else await js(`window.desktop.setLanguage(${JSON.stringify(locale)})`);
      await wait(`i18n.locale===${JSON.stringify(locale)} && document.documentElement.lang===${JSON.stringify(locale)}${id ? ' && !document.getElementById('+JSON.stringify(id)+').disabled' : ''}`);
    };
    try {
      await wait("window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled");
      assert.equal(await js("i18n.locale"),"zh-Hans");
      assert.equal(await js("document.getElementById('welcome-language').value"),"zh-Hans");
      assert.equal(await js("document.querySelector('#welcome-next span').textContent"),catalogues['zh-Hans'].Next);
      for (const {id} of languages) {
        await language(id);
        assert.equal(await js("document.querySelector('#welcome-next span').textContent"),catalogues[id].Next);
        assert.equal(await js("document.getElementById('welcome-title').textContent"),'Image Vibe Seeker');
        assert.equal(await js("document.getElementById('setup-screen').hidden"),true);
      }
      await language('en');
      await click('welcome-next');
      await wait("window.setupNavigation.current()==='setup'");
      assert.equal(await js("!!document.querySelector('#setup-screen [data-language-picker]')"),false);
      await js("i18n.ready");
      const original = await js("setupOptions()");
      await js(
        "document.getElementById('setup-pg-database').value='Home';document.getElementById('setup-batch-size').value='3'",
      );
      for (const { id } of languages) {
        await language(id);
        assert.equal(
          await js("document.getElementById('setup-title').textContent"),
          catalogues[id].Setup,
          id,
        );
        assert.equal(
          await js("document.getElementById('setup-pick').textContent"),
          catalogues[id]["Choose folder"],
          id,
        );
        assert.equal(
          await js("document.getElementById('setup-model').value"),
          original.modelId,
        );
        assert.equal(
          await js("document.getElementById('setup-pg-database').value"),
          "Home",
        );
        assert.equal(
          await js("document.getElementById('setup-batch-size').value"),
          "3",
        );
        await js("document.getElementById('setup-model').scrollIntoView({block:'center',behavior:'instant'})");
        await sleep(100);
        await click("setup-model-trigger");
        assert.equal(
          await js(
            "document.querySelector('#setup-model .option-detail').textContent",
          ),
          catalogues[id]["English-focused"],
        );
        assert.equal(await js("document.querySelector('#setup-model .option-status').textContent"),catalogues[id]['Not downloaded']);
        assert.equal(await js("window.desktop.state().then(s=>s.networkMirror)"),id==='zh-Hans'?'china':'default');
        assert.equal(await js("document.querySelectorAll('#setup-model .model-rating').length"),8);
        assert.equal(await js("document.querySelector('#setup-model .model-rating > span').textContent"),catalogues[id].Speed);
        assert.equal(await js("document.querySelector('#setup-model .model-rating').dataset.level"),'4');
        assert.equal(await js("document.querySelector('#setup-model .model-rating:last-child').dataset.level"),'2');
        assert.equal(await js("document.querySelector('#setup-model .select-option[data-value=\"siglip2-giant\"] .option-detail').textContent"),catalogues[id].Multilingual);
        assert.ok(await js("document.querySelector('#setup-model .model-ratings').getBoundingClientRect().left >= document.querySelector('#setup-model .option-title').getBoundingClientRect().right"));
        assert.deepEqual(await js("Array.from(document.querySelectorAll('#setup-model .select-option'), option=>option.dataset.value)"),['mobileclip2-s0','mobileclip2-l14','siglip2-so400m','siglip2-giant']);
        assert.ok(await js("document.querySelector('#setup-model .select-option:first-child .model-rating:first-child .rating-fill').getBoundingClientRect().height > document.querySelector('#setup-model .select-option:first-child .model-rating:last-child .rating-fill').getBoundingClientRect().height"));
        assert.equal(await js("document.querySelectorAll('#model-description .model-rating').length"),2);
        if (id === 'en') {
          assert.doesNotMatch(await js("document.getElementById('setup-model').textContent + document.getElementById('model-description').textContent"),/RAM|VRAM/);
          await sleep(200);
          assert.equal(await js("document.getElementById('setup-model-options').hidden"),false);
          await fs.writeFile(path.join(os.tmpdir(),'ivs-model-ratings.png'),(await web.capturePage()).toPNG());
        }
        await click("setup-model-trigger");
        assert.ok(
          await js("document.documentElement.scrollWidth <= innerWidth + 1"),
          id + " setup overflow",
        );
      }
      await language("zh-Hans");
      await click("setup-skip");
      await wait(
        "document.querySelector('#workflows h1')?.textContent==='主页'",
      );
      const folder = path.join(root, "Home");
      await fs.mkdir(folder);
      await fs.writeFile(
        path.join(folder, "Home.png"),
        nativeImage
          .createFromBitmap(Buffer.alloc(80 * 40 * 4, 180), {
            width: 80,
            height: 40,
          })
          .toPNG(),
      );
      const state = await js(
        `window.features.profiles(${JSON.stringify({ action: "add", name: "Home", mode: "sqlite", folder, modelId: "mobileclip2-s0" })})`,
      );
      await js("window.features.task('scan')");
      await wait("window.desktop.state().then(s=>!s.job?.running)");
      await js("window.restoreLibrary()");
      await js("window.workspaceNavigation.whenIdle()");
      assert.equal(
        await js("document.querySelector('.home-library-name').textContent"),
        "Home",
        "Library names must not be translated",
      );
      await js("document.querySelector('[data-route=\"Vibe Search\"]').click()");
      await wait("!!document.getElementById('wf-text')");
      await js("window.workspaceNavigation.whenIdle()");
      await js(
        "document.getElementById('wf-text').value='Home';document.getElementById('wf-text').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('wf-basic-search').click()",
      );
      await wait(
        "document.querySelector('.image-filename')?.textContent==='Home.png'",
      );
      await js("document.getElementById('wf-score-min').value='3'");
      const snapshot = await js("window.workspaceNavigation.capture()");
      await js("window.desktop.setLanguage('de')");
      await wait(
        "document.querySelector('#workflows h1').textContent==='Stimmungssuche'",
      );
      assert.equal(
        await js("document.getElementById('wf-text').value"),
        "Home",
      );
      assert.equal(
        await js("document.getElementById('wf-score-min').value"),
        "3",
      );
      assert.equal(
        await js("window.workspaceNavigation.capture().route"),
        snapshot.route,
      );
      assert.equal(
        await js("window.features.state().then(s=>s.active)"),
        state.active,
      );
      assert.equal(
        await js(
          "document.querySelector('.active-tab .tab-select').textContent",
        ),
        "Stimmungssuche",
      );
      assert.equal(
        await js("document.querySelector('.image-filename').textContent"),
        "Home.png",
      );
      // Recent scoring validation must translate live without saving an invalid draft.
      await js("document.querySelector('[data-route=\"Score and sidecar\"]').click()");
      await js("window.workspaceNavigation.whenIdle()");
      const savedRules=await js("window.features.state().then(s=>s.rules)");
      await js("document.getElementById('scoring-rules').value='99: favorite';document.getElementById('scoring-rules').dispatchEvent(new Event('input'))");
      const {create}=require('../src/i18n-core.js');
      for(const {id} of languages) {
        await language(id);
        const translator=create(catalogues,id);
        const reason='Use one score: tag rule per line, with a whole-number score from 0 to 10 and a non-empty tag.';
        const expected=translator.t('⚠ Invalid scoring rules. {0} Changes were not saved.',{0:translator.m(reason)});
        assert.equal(await js("document.getElementById('scoring-rules-status').textContent"),expected,id);
        assert.equal(await js("document.getElementById('sidecar-score-all').textContent"),catalogues[id]['Score all images from sidecar YAML tags']);
        assert.equal(await js("document.getElementById('sidecar-score-all').disabled"),true);
        assert.equal(await js("document.getElementById('scoring-rules').value"),'99: favorite');
      }
      assert.deepEqual(await js("window.features.state().then(s=>s.rules)"),savedRules);
      await js("document.querySelector('[data-route=Interface]').click()");
      await wait("!!document.getElementById('interface-language')");
      await js("window.workspaceNavigation.whenIdle()");
      for(const {id} of languages) {
        await language(id,'interface-language');
        assert.deepEqual(await js("Array.from(document.querySelectorAll('#workflow-body > h2'),e=>e.textContent)"),['Appearance','Notifications','Language','Confirmations'].map(key=>catalogues[id][key]));
        assert.equal(await js("document.getElementById('interface-network')===null"),true);
        assert.equal(await js("window.desktop.state().then(s=>s.networkMirror)"),id==='zh-Hans'?'china':'default');
      }
      await js("document.getElementById('open-models').click()");
      for(const {id} of languages) {
        await language(id);
        assert.equal(await js("document.getElementById('backends-title').nextElementSibling.textContent"),catalogues[id]['Download, import, or delete model weights.']);
        assert.equal(await js("document.querySelector('.model-download-status').textContent"),catalogues[id]['Not downloaded']);
      }
      await js("document.querySelector('[data-route=Interface]').click();window.workspaceNavigation.whenIdle()");
      await language("fr", "interface-language");
      assert.equal(
        await js("document.getElementById('interface-language').value"),
        "fr",
      );
      assert.equal(
        await js("document.getElementById('interface-scale').value"),
        "100",
      );
      assert.equal(
        await js(
          "document.getElementById('interface-bin-confirmation').checked",
        ),
        true,
      );
      assert.ok(
        await js("document.documentElement.scrollWidth <= innerWidth + 1"),
        "Interface overflow",
      );
      const dialog = require("../src/app-dialogs.cjs"),
        i18n = require("../src/i18n.cjs");
      const answer = dialog.showMessageBox(BrowserWindow.fromWebContents(web), {
        message: i18n.t(i18n.m("Delete {0}?", { 0: "Home" })),
        detail: i18n.t("Their database records will also be removed."),
        buttons: [i18n.t("Cancel"), i18n.t("Delete")],
        cancelId: 0,
      });
      await wait("document.getElementById('app-dialog').open");
      assert.equal(
        await js("document.getElementById('app-dialog-title').textContent"),
        "Supprimer Home ?",
      );
      await js(
        "document.querySelector('#app-dialog [data-response=\"0\"]').click()",
      );
      assert.equal((await answer).response, 0);
      const artifact = path.join(__dirname, "../dist/i18n-test");
      await fs.mkdir(artifact, { recursive: true });
      await js(
        "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
      );
      await fs.writeFile(
        path.join(artifact, "interface-fr.png"),
        (await web.capturePage()).toPNG(),
      );
      assert.equal(
        JSON.parse(
          await fs.readFile(path.join(root, "settings/desktop/settings.json")),
        ).language,
        "fr",
      );
      // A new renderer must restore the persisted language before setup/library use.
      web.reload();
      await new Promise((resolve) => web.once("did-finish-load", resolve));
      await wait(
        "window.i18n?.locale==='fr' && document.querySelector('#workflows h1')?.textContent==='Accueil'",
      );
      assert.equal(
        await js("document.querySelector('.home-library-name').textContent"),
        "Home",
      );
      assert.equal(
        await js("document.getElementById('navigate-back').disabled"),
        true,
      );
      await js("window.workspaceNavigation.whenIdle()");
      await fs.writeFile(
        path.join(artifact, "result.json"),
        JSON.stringify(
          {
            passed: true,
            languages: languages.map((l) => l.id),
            checks: [
              "setup translations",
              "draft preservation",
              "custom dropdown descriptions and download status",
              "live invalid-rule warning and unchanged saved rules",
              "Interface section order and automatic language-based download source",
              "embedding model management descriptions",
              "canonical routes and filter values",
              "raw library names and filenames",
              "live tab titles",
              "Interface language picker",
              "confirmation actions",
              "saved preference and renderer restart",
              "no page overflow",
            ],
            limitations: [
              "No native-speaker review",
              "No real inference or remote database",
            ],
          },
          null,
          2,
        ),
      );
      console.log(
        "PASS: eight languages, live switching, unchanged user data and navigation, custom controls/dialogs, persistence and restart.",
      );
      completed = true;
      clearTimeout(timer);
      sync.rmSync(root, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
      app.exit(0);
    } catch (error) {
      console.error(error);
      console.error(
        await js(
          "JSON.stringify({lang:window.i18n?.locale,view:window.setupNavigation?.current(),heading:document.querySelector('#workflows h1')?.textContent,startup:document.getElementById('startup')?.textContent,error:document.getElementById('setup-error')?.textContent})",
        ).catch(() => ""),
      );
      clearTimeout(timer);
      sync.rmSync(root, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
      app.exit(1);
    }
  });
});
require("../src/main.cjs");
