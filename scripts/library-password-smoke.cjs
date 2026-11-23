// Real renderer/dialog/navigation with a disposable profile and simulated PG auth.
const { app, BrowserWindow, dialog: nativeDialogs } = require("electron");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { BackendManager } = require("../src/backend-manager.cjs");
const { Features } = require("../src/features.cjs");
const { Database } = require("../src/database.cjs");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const report = path.resolve("results/library-password-20261121");
let root, liveFeatures;
const timer = setTimeout(() => {
  console.error("Password walkthrough timed out");
  app.exit(1);
}, 45000);
(async () => {
  await fs.mkdir(report, { recursive: true });
  root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "ivs-library-password-")),
  );
  app.setPath("userData", root);
  app.getPreferredSystemLanguages = () => ["en-US"];
  const manager = new BackendManager(path.join(root, "desktop"), () => {}, {
    detectHardware: async () => ({ vendor: "cpu", description: "Fixture CPU" }),
  });
  await manager.init();
  manager.state.setupComplete = true;
  manager.state.language = "en";
  manager.state.autoCheckUpdates = false;
  await manager.save();
  const features = new Features(manager);
  await features.init();
  const folder = path.join(root, "images");
  await fs.mkdir(folder);
  await features.add({
    name: "Local",
    folder,
    mode: "sqlite",
    modelId: "mobileclip2-s0",
  });
  const local = features.profile;
  const pg = {
    ...local,
    id: "password-fixture",
    mode: "postgres",
    name: "Protected library",
    host: "auth.fixture.invalid",
    port: 5432,
    user: "reader",
    database: "images",
  };
  const other = {
    ...pg,
    id: "password-second",
    name: "Other protected library",
    host: "other.fixture.invalid",
  };
  const trusted = {
    ...pg,
    id: "trusted-fixture",
    name: "Passwordless library",
    host: "trust.fixture.invalid",
  };
  features.settings.profiles.push(pg, other, trusted);
  features.settings.active = pg.id;
  await features.save();
  const query = Database.prototype.query;
  Database.prototype.query = async function (...args) {
    if (this.profile.mode === "postgres") {
      if (
        this.profile.host !== "trust.fixture.invalid" &&
        this.connection.options.password !== "fixture-secret"
      )
        throw Object.assign(new Error("fixture authentication failed"), {
          code: "28P01",
        });
      if (args[0].includes("COUNT(*)")) return [{ count: 0 }];
      return [];
    }
    return query.apply(this, args);
  };
  const init = Features.prototype.init;
  Features.prototype.init = async function () {
    await init.call(this);
    liveFeatures = this;
  };
  for (const name of ["showMessageBox", "showErrorBox"])
    nativeDialogs[name] = () => {
      throw new Error("Unexpected native dialog");
    };
  app.on("web-contents-created", (_, web) => {
    web.setBackgroundThrottling(false);
    web.once("did-finish-load", async () => {
      const js = (code) => web.executeJavaScript(code);
      const wait = async (code) => {
        for (let i = 0; i < 250; i++) {
          if (await js(code)) return;
          await pause(20);
        }
        throw new Error("Timed out: " + code);
      };
      const idle = () => js("window.workspaceNavigation.whenIdle()");
      const tile = (id) => `.home-library-tile[data-library-id="${id}"]`;
      const clickTile = async (id) => {
        await js(`document.querySelector(${JSON.stringify(tile(id))}).click()`);
      };
      const cancel = async () => {
        await js(
          "document.querySelector('#app-dialog form button[type=button]').click()",
        );
        await wait("!document.getElementById('app-dialog').open");
        await idle();
      };
      const enter = async (password) => {
        await js(
          `document.getElementById('dialog-password').value=${JSON.stringify(password)};document.getElementById('dialog-connect').click()`,
        );
      };
      try {
        await wait(
          "document.getElementById('app-dialog')?.open && !!document.getElementById('dialog-password')",
        );
        assert.equal(
          await js("document.querySelector('#workflows h1').textContent"),
          "Home",
        );
        assert.equal(await js("document.activeElement.id"), "dialog-password");
        assert.equal(
          await js("document.getElementById('dialog-password').type"),
          "password",
        );
        assert.equal(
          await js(
            `document.querySelector(${JSON.stringify(tile(pg.id))}).closest('.home-library-block').classList.contains('is-locked')`,
          ),
          true,
        );
        await fs.writeFile(
          path.join(report, "startup-prompt.png"),
          (await web.capturePage()).toPNG(),
        );
        await cancel();
        assert.equal(
          await js("document.getElementById('navigate-back').disabled"),
          true,
        );
        await js("document.querySelector('[data-route=Maintenance]').click()");
        await idle();
        assert.equal(
          await js(
            "Array.from(document.querySelectorAll('#workflow-body button')).find(b=>b.textContent==='Remove connection').disabled",
          ),
          false,
        );
        assert.equal(
          await js(
            "Array.from(document.querySelectorAll('#workflow-body button')).find(b=>b.textContent==='Delete database and remove connection').disabled",
          ),
          true,
        );
        await js("document.querySelector('[data-route=Leaderboard]').click()");
        await idle();
        assert.equal(
          await js("document.getElementById('app-dialog').open"),
          false,
        );
        assert.match(
          await js("document.getElementById('workflow-body').textContent"),
          /Connect to view/,
        );
        await js("document.querySelector('[data-route=Home]').click()");
        await idle();
        await fs.writeFile(
          path.join(report, "locked-home.png"),
          (await web.capturePage()).toPNG(),
        );
        await clickTile(pg.id);
        await wait("document.getElementById('app-dialog').open");
        await enter("wrong");
        await wait(
          "document.querySelector('#app-dialog .dialog-error').textContent.length>0 && !document.getElementById('dialog-connect').disabled",
        );
        assert.equal(liveFeatures.credentials.size, 0);
        assert.equal(
          await js("document.getElementById('app-dialog').open"),
          true,
        );
        await enter("fixture-secret");
        await wait("!document.getElementById('app-dialog').open");
        await idle();
        assert.equal(liveFeatures.connectionState(pg).locked, false);
        assert.equal(
          await js(
            `document.querySelector(${JSON.stringify(tile(pg.id))}).closest('.home-library-block').classList.contains('is-locked')`,
          ),
          false,
        );
        assert.equal(
          await js("document.getElementById('dialog-password').value"),
          "",
        );
        assert.equal(
          JSON.stringify(await js("window.features.state()")).includes(
            "fixture-secret",
          ),
          false,
        );
        assert.equal(
          (
            await fs.readFile(
              path.join(root, "desktop/libraries/profiles.json"),
              "utf8",
            )
          ).includes("fixture-secret"),
          false,
        );
        await clickTile(other.id);
        await wait("document.getElementById('app-dialog').open");
        await cancel();
        await clickTile(local.id);
        await idle();
        assert.equal(
          await js("document.getElementById('app-dialog').open"),
          false,
        );
        await clickTile(pg.id);
        await idle();
        assert.equal(
          await js("document.getElementById('app-dialog').open"),
          false,
        );
        await clickTile(trusted.id);
        await idle();
        assert.equal(
          await js("document.getElementById('app-dialog').open"),
          false,
        );
        assert.equal(liveFeatures.connectionState(trusted).locked, false);
        // Check the previously requested five-decimal bin width in actual Chromium.
        assert.deepEqual(
          await js(
            "(()=>{const b=document.getElementById('wf-bin');return ['0.001','0.00001','0.000001'].map(v=>{b.value=v;return b.validity.valid})})()",
          ),
          [true, true, false],
        );
        const result = {
          passed: true,
          checks: [
            "startup password prompt",
            "masked field/autofocus",
            "large locked tile",
            "cancel without repeated prompt or navigation entry",
            "locked page gate",
            "same-tile retry",
            "wrong password retry",
            "session-only verified password",
            "second-library prompt",
            "SQLite and cached credentials need no prompt",
            "passwordless PostgreSQL support",
            "five-decimal bin input validation",
          ],
          limitations: [
            "PostgreSQL authentication simulated; real renderer and IPC exercised",
            "no real server connection",
          ],
        };
        await fs.writeFile(
          path.join(report, "ui-result.json"),
          JSON.stringify(result, null, 2) + "\n",
        );
        console.log("PASS: " + result.checks.join(", "));
        clearTimeout(timer);
        for (const win of BrowserWindow.getAllWindows()) win.destroy();
        await fs.rm(root, {
          recursive: true,
          force: true,
          maxRetries: 10,
          retryDelay: 100,
        });
        app.exit(0);
      } catch (error) {
        console.error(error);
        console.error(
          await js(
            "({page:document.querySelector('#workflows')?.dataset.page,dialog:document.getElementById('app-dialog')?.open,message:document.getElementById('workflow-message')?.textContent})",
          ),
        );
        clearTimeout(timer);
        app.exit(1);
      }
    });
  });
  require("../src/main.cjs");
})().catch((error) => {
  console.error(error);
  clearTimeout(timer);
  app.exit(1);
});
