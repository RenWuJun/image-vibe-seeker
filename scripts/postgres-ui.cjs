// Real Electron renderer, IPC and PostgreSQL; runtime installation is simulated.
// Actual model inference has a separate postgres-inference.cjs check.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs/promises"),
  sync = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
const { BackendManager } = require("../src/backend-manager.cjs");
const sharp = require("sharp");
const connection = JSON.parse(sync.readFileSync(process.argv[2], "utf8"));
const shared = JSON.parse(sync.readFileSync(process.argv[3], "utf8"));
const output = path.resolve(process.argv[4]);
sync.mkdirSync(output, { recursive: true });
const root = sync.mkdtempSync(path.join(os.tmpdir(), "ivs-pg-ui-"));
const folder = path.join(root, "different-local-library-root");
app.setPath("userData", path.join(root, "settings"));
app.getPreferredSystemLanguages = () => ["en-US"];
BackendManager.prototype.locatePython = async () => "/fixture/python";
BackendManager.prototype.probeDevice = async () => ({ version: "fixture" });
BackendManager.prototype.installRuntime = async function (id) {
  this.state.installed[id] = { status: "ready", version: "fixture" };
};
BackendManager.prototype.prepareModel = async function (id, model) {
  this.state.downloaded[model] = true;
};
const errors = [];
const timer = setTimeout(() => {
  console.error("PostgreSQL UI timeout");
  app.exit(1);
}, 90000);
app.on("web-contents-created", (_event, contents) => {
  contents.on("console-message", (event) => {
    if (event.level === "error") errors.push(event.message);
  });
  contents.once("did-finish-load", async () => {
    const js = (source) => contents.executeJavaScript(source);
    const wait = async (source) => {
      for (let i = 0; i < 300; i++) {
        if (await js(source)) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error("Timed out: " + source);
    };
    const click = (id) =>
      js(`document.getElementById(${JSON.stringify(id)}).click()`);
    const input = (id, value) =>
      js(
        `document.getElementById(${JSON.stringify(id)}).value=${JSON.stringify(value)};document.getElementById(${JSON.stringify(id)}).dispatchEvent(new Event('input'))`,
      );
    try {
      await fs.mkdir(folder, { recursive: true });
      for (const [name, color] of [
        ["red", "#ff0000"],
        ["blue", "#0000ff"],
        ["green", "#00ff00"],
      ])
        await sharp({
          create: { width: 128, height: 96, channels: 3, background: color },
        })
          .png()
          .toFile(path.join(folder, name + ".png"));
      await wait(
        "window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled",
      );
      await click("welcome-next");
      await input("setup-folder", folder);
      await js("window.setupNavigation.whenIdle()");
      await click("setup-advanced");
      for (const key of ["host", "port", "user"])
        await input("setup-pg-" + key, connection[key]);
      await input("setup-pg-password", "invalid-fixture-password");
      await click("setup-pg-discover");
      await wait(
        "document.getElementById('setup-pg-discovery-status').textContent.includes('Could not sign in') && !document.getElementById('setup-pg-discover').disabled",
      );
      await input("setup-pg-password", connection.password);
      await click("setup-pg-discover");
      await wait(
        "!document.getElementById('setup-pg-connected').hidden && !document.getElementById('setup-pg-discover').disabled",
      );
      await input("setup-pg-database", shared.database);
      assert.equal(
        await js("document.getElementById('setup-pg-name-error').hidden"),
        false,
      );
      await input("setup-pg-search", shared.database.toUpperCase());
      assert.equal(
        await js(
          "document.querySelectorAll('#setup-pg-discovery-results button').length",
        ),
        1,
      );
      assert.equal(
        await js(
          "document.querySelector('#setup-pg-discovery-results small').textContent",
        ),
        "Image Vibe Seeker database",
      );
      await js(
        "document.querySelector('#setup-pg-discovery-results button').click()",
      );
      await js("window.setupNavigation.whenIdle()");
      assert.equal(
        await js("document.getElementById('setup-model').value"),
        shared.modelId,
      );
      assert.equal(
        await js("document.getElementById('setup-pg-link').checked"),
        true,
      );
      assert.equal(
        await js("document.getElementById('setup-pg-database').disabled"),
        true,
      );
      await js(
        "document.getElementById('setup-pg-discover').scrollIntoView({block:'start',behavior:'instant'})",
      );
      await fs.writeFile(
        path.join(output, "connected.png"),
        (await contents.capturePage()).toPNG(),
      );
      await js(
        "document.getElementById('auto-embed').checked=false;document.getElementById('auto-embed').dispatchEvent(new Event('change'))",
      );
      await wait("!document.getElementById('setup-install').disabled");
      await click("setup-install");
      await wait("!document.getElementById('setup-continue').hidden");
      await click("setup-continue");
      await wait(
        "document.querySelector('#workflows h1')?.textContent==='Home'",
      );
      await js("window.workspaceNavigation.whenIdle()");
      const state = await js("window.features.state()");
      const profile = state.profiles.find((p) => p.id === state.active);
      assert.ok(profile);
      assert.equal(profile.folder, await fs.realpath(folder));
      const stats = await js("window.features.stats()");
      assert.equal(stats.embedded, 3);
      const rows = await js("window.features.list({limit:10})");
      assert.equal(rows.total, 3);
      assert.ok(
        rows.items.every(
          (r) => !path.isAbsolute(r.file_path) && !r.file_path.includes("\\"),
        ),
      );
      const preview = await js(
        `window.features.libraryPreview(${JSON.stringify(profile.id)})`,
      );
      assert.equal(preview.images.length, 3);
      assert.ok(preview.images.every((image) => image.thumbnail));
      const similar = await js(
        `window.features.similar(${JSON.stringify({ vector: shared.imageVector, limit: 3 })})`,
      );
      assert.equal(similar.items[0].file_name, "red.png");
      assert.ok(similar.items[0].similarity > 0.999);
      await js(
        "window.workspaceNavigation.executeMenu({type:'page',page:'Maintenance'})",
      );
      await js("window.workspaceNavigation.whenIdle()");
      assert.ok(
        await js(
          "Array.from(document.querySelectorAll('#workflows button')).some(b=>b.textContent==='Create the HNSW search index')",
        ),
      );
      await fs.writeFile(
        path.join(output, "maintenance.png"),
        (await contents.capturePage()).toPNG(),
      );
      assert.deepEqual(errors, []);
      await fs.writeFile(
        path.join(output, "result.json"),
        JSON.stringify(
          {
            passed: true,
            platform: process.platform,
            database: shared.database,
            localFolder: profile.folder,
            embedded: stats.embedded,
            checks: [
              "real rejected password guidance",
              "live discovery and name conflict",
              "filtered database list and model metadata selection",
              "existing PostgreSQL setup via renderer/IPC",
              "different local root with relative database paths",
              "real thumbnails",
              "real pgvector image query",
              "PostgreSQL-only HNSW control",
            ],
            limitations: [
              "Runtime installation simulated; no GUI inference",
              "Headless Linux test uses explicit test-only sandbox override",
            ],
          },
          null,
          2,
        ),
      );
      console.log(
        "PASS: live PostgreSQL setup, discovery, linking, portable paths, thumbnails, vector search and Maintenance UI.",
      );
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
      await fs
        .writeFile(
          path.join(output, "failure.png"),
          (await contents.capturePage()).toPNG(),
        )
        .catch(() => {});
      clearTimeout(timer);
      for (const win of BrowserWindow.getAllWindows()) win.destroy();
      await fs.rm(root, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
      app.exit(1);
    }
  });
});
require("../src/main.cjs");
