const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");
const { LibraryMonitor, snapshot } = require("../src/library-monitor.cjs");
const { BackendManager } = require("../src/backend-manager.cjs");
const { Features } = require("../src/features.cjs");
const catalog = require("../src/catalog.cjs");
const windowContext = require("../src/window-context.cjs");
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
async function fixture(t, count = 1) {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "ivs-monitor-")),
  );
  let pause,
    unblock = () => {},
    entered = deferred();
  const calls = [];
  const manager = new BackendManager(path.join(root, "settings"), () => {}, {
    detectHardware: async () => ({ vendor: "cpu", description: "Fixture CPU" }),
    verifyRuntime: async () => ({ version: "fixture" }),
    run: async (_command, args, { onEvent } = {}) => {
      if (args[1] !== "embed") return "";
      const value = (flag) => args[args.indexOf(flag) + 1],
        folder = value("--folder");
      calls.push(folder);
      entered.resolve();
      if (pause) await pause;
      manager.checkCancelled();
      const db = new DatabaseSync(value("--database"));
      db.exec(
        "CREATE TABLE IF NOT EXISTS library_embeddings(library_id TEXT,path TEXT,model TEXT,pretrained TEXT,dimension INTEGER,embedding BLOB)",
      );
      db.prepare("DELETE FROM library_embeddings WHERE library_id=?").run(
        value("--library-id"),
      );
      let count = 0;
      for (const name of await fs.readdir(folder))
        if (name.endsWith(".png")) {
          const vec = new Float32Array(512);
          vec[count % 2] = 1;
          count++;
          db.prepare("INSERT INTO library_embeddings VALUES(?,?,?,?,?,?)").run(
            value("--library-id"),
            name,
            value("--model"),
            value("--weight-identity"),
            512,
            Buffer.from(vec.buffer),
          );
        }
      db.close();
      onEvent?.({
        phase: "embedding",
        total: count,
        completed: count,
        finished: true,
        embedded: count,
        failed: 0,
        message: "Fixture embedded",
      });
      return "";
    },
  });
  await manager.init();
  manager.state.setupComplete = true;
  manager.state.activeBackend = "pytorch-cpu";
  manager.state.vendor = "cpu";
  manager.state.installed["pytorch-cpu"] = {
    status: "ready",
    imageCodecRevision: catalog.imageCodecRevision,
  };
  manager.state.downloaded["mobileclip2-s0"] = true;
  const features = new Features(manager);
  await features.init();
  const profiles = [];
  for (let i = 0; i < count; i++) {
    const folder = path.join(root, "Library" + i);
    await fs.mkdir(folder);
    await fs.writeFile(path.join(folder, "first.png"), "fixture");
    await features.add({
      folder,
      name: "Library" + i,
      mode: "sqlite",
      modelId: "mobileclip2-s0",
      backendId: "pytorch-cpu",
    });
    profiles.push(features.profile);
  }
  let now = 0;
  const monitor = new LibraryMonitor(manager, features, { now: () => now });
  const settle = () =>
    Promise.allSettled([...manager.jobs.values()].map((job) => job.promise));
  t.after(async () => {
    monitor.stop();
    for (const job of manager.activeTasks()) manager.cancel(job.id);
    pause = null;
    unblock();
    entered.resolve();
    await settle();
    await fs.rm(root, { recursive: true, force: true });
  });
  return {
    root,
    manager,
    features,
    profiles,
    monitor,
    calls,
    settle,
    advance: () => (now += 61000),
    block: () => {
      const gate = deferred();
      pause = gate.promise;
      unblock = gate.resolve;
      entered = deferred();
      return {
        entered: entered.promise,
        release: () => {
          pause = null;
          gate.resolve();
        },
      };
    },
  };
}
test("portable snapshots track nested images and matching sidecars, ignore database/output files, reject incomplete scans", async (t) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "ivs-monitor-snapshot-"),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "nested"));
  await fs.writeFile(path.join(root, "nested", "雪.png"), "one");
  const a = await snapshot(root);
  await fs.writeFile(path.join(root, "library.sqlite"), "database");
  await fs.writeFile(path.join(root, "library.sqlite-wal"), "wal");
  await fs.writeFile(path.join(root, "notes.md"), "unrelated");
  assert.equal((await snapshot(root)).signature, a.signature);
  await fs.writeFile(path.join(root, "nested", "雪.md"), "tags");
  const b = await snapshot(root);
  assert.notEqual(b.signature, a.signature);
  assert.ok(b.sidecars.get("nested/雪.png"));
  await fs.rename(
    path.join(root, "nested", "雪.png"),
    path.join(root, "nested", "renamed.png"),
  );
  assert.notEqual((await snapshot(root)).signature, b.signature);
  await fs.rm(path.join(root, "nested", "renamed.png"));
  assert.equal((await snapshot(root)).sidecars.size, 0);
  await assert.rejects(snapshot(path.join(root, "missing")), {
    code: "ENOENT",
  });
  assert.equal(await snapshot(root, () => true), null);
});
test("default off; stable initial scans queue every library, retain viewing context and calculate even if manual sync calculation is disabled", async (t) => {
  const f = await fixture(t, 2);
  const { manager, features, monitor, profiles, calls } = f;
  assert.equal(manager.state.monitorLibraries, false);
  await monitor.poll();
  assert.equal(calls.length, 0);
  profiles[0].autoRecalculateAfterSync = false;
  const gate = f.block();
  monitor.enabled = true;
  await monitor.poll();
  assert.equal(calls.length, 0);
  const view = {
    initialized: true,
    activeId: profiles[1].id,
    selection: manager.windowSelection(),
  };
  await windowContext.run(view, () => monitor.poll());
  await gate.entered;
  assert.equal(manager.activeTasks().length, 2);
  assert.equal(
    manager.activeTasks().filter((j) => j.phase === "queued").length,
    1,
  );
  assert.equal(features.profile.id, profiles[1].id);
  assert.equal(view.activeId, profiles[1].id);
  assert.equal(manager.state.folder, profiles[1].folder);
  gate.release();
  await f.settle();
  assert.deepEqual(
    calls,
    profiles.map((p) => p.folder),
  );
  assert.ok(
    manager.history.items
      .filter((j) => j.automatic)
      .every((j) => j.phase === "complete"),
  );
  for (const p of profiles) {
    await features.switch(p.id);
    assert.equal((await features.stats()).embedded, 1);
    assert.equal(features.profile.needsRecompute, false);
  }
  await monitor.poll();
  assert.equal(calls.length, 2, "No repeated work from database writes");
});
test("changed and removed sidecars update scores; image-only changes preserve database-only scores", async (t) => {
  const f = await fixture(t);
  const {
    features,
    monitor,
    profiles: [p],
    manager,
  } = f;
  await fs.writeFile(path.join(p.folder, "second.png"), "fixture");
  await fs.writeFile(
    path.join(p.folder, "first.md"),
    "---\ntags: [favorite]\n---\n",
  );
  monitor.enabled = true;
  await monitor.poll();
  await monitor.poll();
  await f.settle();
  assert.equal(manager.job.phase, "complete", manager.job.message);
  let rows = await features.rows();
  const first = rows.find((r) => r.file_name === "first.png"),
    second = rows.find((r) => r.file_name === "second.png");
  assert.equal(first.score, 10);
  await features.score({ ids: [second.id], score: 7 });
  await fs.writeFile(path.join(p.folder, "third.png"), "new");
  await monitor.poll();
  await monitor.poll();
  await f.settle();
  assert.equal((await features.row(second.id)).score, 7);
  await fs.writeFile(
    path.join(p.folder, "first.md"),
    "---\ntags: [archive]\n---\n",
  );
  await monitor.poll();
  await monitor.poll();
  await f.settle();
  assert.equal((await features.row(first.id)).score, 4);
  // A sidecar removed while monitoring is off must clear its old tag score
  // when monitoring resumes, without clearing unrelated database-only scores.
  monitor.stop();
  await fs.rm(path.join(p.folder, "first.md"));
  monitor.enabled = true;
  await monitor.poll();
  await monitor.poll();
  await f.settle();
  assert.equal((await features.row(first.id)).score, null);
  await fs.rm(path.join(p.folder, "third.png"));
  await monitor.poll();
  await monitor.poll();
  await f.settle();
  assert.equal((await features.stats()).total, 2);
  assert.equal((await features.row(second.id)).score, 7);
});
test("changes during embedding are observed on the next stable pass and opt-out cancels queued jobs only", async (t) => {
  const f = await fixture(t, 2);
  const { monitor, manager, profiles, calls } = f;
  const gate = f.block();
  monitor.enabled = true;
  await monitor.poll();
  await monitor.poll();
  await gate.entered;
  await fs.writeFile(path.join(profiles[0].folder, "new.png"), "during work");
  monitor.stop();
  assert.equal(
    manager.activeTasks().find((j) => j.profileId === profiles[0].id).cancelled,
    false,
  );
  gate.release();
  await f.settle();
  assert.equal(calls.length, 1);
  assert.ok(
    manager.history.items.some((j) => j.automatic && j.phase === "cancelled"),
  );
  monitor.enabled = true;
  await monitor.poll();
  await monitor.poll();
  await f.settle();
  assert.equal(calls.length, 3);
  const gate2 = f.block();
  await fs.writeFile(path.join(profiles[0].folder, "another.png"), "trigger");
  await monitor.poll();
  await monitor.poll();
  await gate2.entered;
  await fs.writeFile(path.join(profiles[0].folder, "late.png"), "late");
  gate2.release();
  await f.settle();
  await monitor.poll();
  await monitor.poll();
  await f.settle();
  assert.equal(calls.length, 5);
});
test("missing folders/databases do not prune or recreate data, warnings are deduplicated and recovery retries", async (t) => {
  const f = await fixture(t);
  const {
    monitor,
    manager,
    profiles: [p],
    calls,
  } = f;
  await fs.rename(p.folder, p.folder + "-offline");
  monitor.enabled = true;
  await monitor.poll();
  f.advance();
  await monitor.poll();
  assert.equal(
    manager.history.items.filter((j) => j.kind === "library-monitor").length,
    1,
  );
  assert.equal(calls.length, 0);
  await fs.rename(p.folder + "-offline", p.folder);
  f.advance();
  await monitor.poll();
  await monitor.poll();
  await f.settle();
  assert.equal(calls.length, 1);
  await fs.rename(p.database, p.database + ".fixture-backup");
  await fs.writeFile(path.join(p.folder, "new.png"), "changed");
  await monitor.poll();
  await monitor.poll();
  assert.equal(calls.length, 1);
  await assert.rejects(fs.access(p.database), { code: "ENOENT" });
  await fs.rename(p.database + ".fixture-backup", p.database);
  f.advance();
  await monitor.poll();
  await monitor.poll();
  await f.settle();
  assert.equal(calls.length, 2);
});

test("removing a library during background database preflight cannot recreate its profile or launch work", async (t) => {
  const f = await fixture(t);
  const {
    monitor,
    features,
    profiles: [profile],
    manager,
    calls,
  } = f;
  monitor.enabled = true;
  await monitor.poll();
  const entered = deferred(),
    release = deferred();
  t.after(() => release.resolve());
  const requireDatabase = features.requireDatabase.bind(features);
  features.requireDatabase = async (p) => {
    entered.resolve();
    await release.promise;
    return requireDatabase(p);
  };
  const pending = monitor.poll();
  await entered.promise;
  await features.removeProfile({ id: profile.id });
  release.resolve();
  await pending;
  assert.equal(features.settings.profiles.length, 0);
  assert.equal(calls.length, 0);
  assert.equal(manager.activeTasks().length, 0);
});

test("unavailable model pauses without a task; enabling it resumes, task failures do not loop", async (t) => {
  const f = await fixture(t);
  const { monitor, manager, calls } = f;
  manager.state.downloaded["mobileclip2-s0"] = false;
  monitor.enabled = true;
  await monitor.poll();
  await monitor.poll();
  assert.equal(calls.length, 0);
  assert.equal(manager.activeTasks().length, 0);
  assert.equal(
    manager.history.items.filter((j) => j.kind === "library-monitor").length,
    1,
  );
  manager.state.downloaded["mobileclip2-s0"] = true;
  f.advance();
  manager.embed = async () => {
    throw new Error("Fixture inference failed");
  };
  await monitor.poll();
  await monitor.poll();
  await f.settle();
  assert.equal(manager.history.items.find((j) => j.automatic).phase, "error");
  const count = manager.history.items.length;
  f.advance();
  await monitor.poll();
  await monitor.poll();
  assert.equal(manager.history.items.length, count);
});
