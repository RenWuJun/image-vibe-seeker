const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { BackendManager } = require("../src/backend-manager.cjs");
const { Features } = require("../src/features.cjs");
async function fixture(t) {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "ivs-second-library-")),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let calls = 0;
  const manager = new BackendManager(root, () => {}, {
    platform: "darwin",
    arch: "arm64",
    verifyRuntime: async () => ({version:"fixture"}),
    run: async (_command, args, options = {}) => {
      if (args[1] !== "embed") return "";
      calls++;
      const value = (name) => args[args.indexOf(name) + 1],
        folder = value("--folder");
      const db = new DatabaseSync(value("--database"));
      db.exec(
        "CREATE TABLE IF NOT EXISTS library_embeddings(library_id TEXT,path TEXT,model TEXT,pretrained TEXT,dimension INTEGER,embedding BLOB,PRIMARY KEY(library_id,path,model,pretrained))",
      );
      const names = (
        await require("../src/library.cjs").scanFolder(folder)
      ).items.map((item) =>
        require("../src/library-paths.cjs").fromLocal(folder, item.path),
      );
      for (const name of names) {
        const vector = new Float32Array(512);
        vector[0] = 1;
        db.prepare(
          "INSERT OR REPLACE INTO library_embeddings VALUES(?,?,?,?,?,?)",
        ).run(
          value("--library-id"),
          name,
          value("--model"),
          value("--weight-identity"),
          512,
          Buffer.from(vector.buffer),
        );
      }
      db.close();
      options.onEvent?.({
        phase: "embedding",
        total: names.length,
        completed: names.length,
        message: "Embedding complete",
      });
      return "";
    },
  });
  await manager.init();
  manager.state.installed["pytorch-cpu"] = { status: "ready" };
  const features = new Features(manager);
  await features.init();
  manager.configureLibrary = (input) => features.configureSetup(input);
  const folders = [];
  for (let i = 0; i < 2; i++) {
    const folder = path.join(root, "images-" + i);
    await fs.mkdir(folder);
    for (let j = 0; j < i + 2; j++)
      await fs.writeFile(path.join(folder, j + ".png"), "fixture");
    folders.push(await manager.allowFolder(folder));
  }
  const setup = async (folder) => {
    await manager.setup({
      folder,
      modelId: "mobileclip2-s0",
      vendor: "cpu",
      autoEmbed: true,
      database: { mode: "sqlite" },
    });
    await manager.task;
    assert.equal(manager.job.phase, "complete", manager.job.message);
  };
  return { root, manager, features, folders, setup, calls: () => calls };
}
test("second setup imports into the selected library and preserves the first library", async (t) => {
  const { manager, features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  const first = features.profile.id;
  assert.equal(path.dirname(features.profile.database), folders[0]);
  assert.ok((await fs.stat(features.profile.database)).isFile());
  assert.equal((await features.stats()).total, 2);
  await features.withDB((db) => db.query("UPDATE images SET score=9"));
  await setup(folders[1]);
  const second = features.profile.id;
  assert.equal(path.dirname(features.profile.database), folders[1]);
  assert.ok((await fs.stat(features.profile.database)).isFile());
  assert.deepEqual(
    (await fs.readdir(features.root)).filter((name) => name.endsWith(".sqlite")),
    [],
  );
  assert.notEqual(first, second);
  assert.equal((await features.stats()).total, 3);
  assert.equal(manager.job.imported, 3);
  assert.match(manager.job.message, /3 images ready/);
  await features.switch(first);
  assert.equal(
    (await features.list({ scoreMin: 9, hideUnscored: true })).total,
    2,
  );
  await features.switch(second);
  assert.equal((await features.list()).total, 3);
});
test("empty second library recovers cached embeddings without rerunning inference", async (t) => {
  const { features, folders, setup, calls } = await fixture(t);
  await setup(folders[0]);
  const first = features.profile.id;
  await setup(folders[1]);
  const second = features.profile.id;
  await features.withDB((db) => db.query("DELETE FROM images"));
  await features.switch(first);
  await features.switch(second);
  assert.equal((await features.stats()).total, 0);
  assert.equal(await features.restoreCachedLibrary(), true);
  assert.equal((await features.stats()).embedded, 3);
  assert.equal(features.profile.needsRecompute, false);
  assert.equal(calls(), 2);
  assert.equal(await features.restoreCachedLibrary(), false);
  await features.switch(first);
  assert.equal((await features.stats()).total, 2);
});
test("a successful worker with unmatched cache entries cannot report import success", async (t) => {
  const { features, manager, folders, setup } = await fixture(t);
  await setup(folders[0]);
  await features.configureSetup({
    folder: folders[1],
    modelId: "mobileclip2-s0",
    database: { mode: "sqlite" },
  });
  manager.start("embedding", () =>
    features.importEmbeddings({ expectedImages: 3 }),
  );
  await manager.task;
  assert.equal(manager.job.phase, "error");
  assert.match(manager.job.message, /no cached vectors match/);
  assert.equal((await features.stats()).total, 0);
});
test("empty libraries with only deleted cached files do not trigger recovery", async (t) => {
  const { features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  await features.withDB((db) => db.query("DELETE FROM images"));
  for (const item of (await require("../src/library.cjs").scanFolder(folders[0])).items)
    await fs.unlink(item.path);
  assert.equal(await features.restoreCachedLibrary(), false);
  assert.equal((await features.stats()).total, 0);
});
test("reimporting unchanged vectors preserves predictions and changed vectors invalidate them", async (t) => {
  const { features, folders, setup, root } = await fixture(t);
  await setup(folders[0]);
  await features.withDB((db) =>
    db.query("UPDATE images SET predicted_score=7,avg_dist2scored=0.2"),
  );
  await features.importEmbeddings();
  assert.equal((await features.row(1)).predicted_score, 7);
  const cache = new DatabaseSync(path.join(root, "embeddings.sqlite"));
  const changed = new Float32Array(512);
  changed[1] = 1;
  cache
    .prepare("UPDATE library_embeddings SET embedding=? WHERE path=?")
    .run(Buffer.from(changed.buffer), "0.png");
  cache.close();
  await features.importEmbeddings();
  assert.equal((await features.row(1)).predicted_score, null);
  assert.equal((await features.row(2)).predicted_score, 7);
});
test("concurrent first library reads create only one default profile", async (t) => {
  const { features, manager, folders } = await fixture(t);
  manager.state.folder = folders[0];
  const [a, b] = await Promise.all([features.stats(), features.list()]);
  assert.equal(a.total, 0);
  assert.equal(b.total, 0);
  assert.equal(features.settings.profiles.length, 1);
  assert.equal(path.dirname(features.profile.database), folders[0]);
});
test("initial embedding import creates a root-local database that reopens after restart", async (t) => {
  const { features, manager, folders, root } = await fixture(t);
  manager.state.folder = folders[0];
  const cache = new DatabaseSync(path.join(root, "embeddings.sqlite"));
  cache.exec("CREATE TABLE library_embeddings(library_id TEXT,path TEXT,model TEXT,pretrained TEXT,dimension INTEGER,embedding BLOB)");
  cache.close();
  manager.start("library-sync", () => features.importEmbeddings());
  await manager.task;
  assert.equal(manager.job.phase, "complete", manager.job.message);
  const database = features.profile.database;
  assert.equal(path.dirname(database), folders[0]);
  assert.ok((await fs.stat(database)).isFile());
  const reopened = new Features(manager);
  await reopened.init();
  assert.equal(reopened.profile.database, database);
  assert.equal((await reopened.stats()).total, 0);
});
test("successful cached vectors are imported even if the worker later fails", async (t) => {
  const { manager, features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  await fs.writeFile(path.join(folders[0], "new.png"), "fixture");
  const run = manager.run;
  manager.run = async (...args) => {
    await run(...args);
    if (args[1][1] === "embed") throw new Error("One corrupt image");
    return "";
  };
  manager.embedNow();
  await manager.task;
  assert.equal(manager.job.phase, "error");
  assert.match(manager.job.message, /corrupt/);
  assert.equal((await features.list({})).total, 3);
});
test("setup without automatic embedding still adds images for browsing", async (t) => {
  const { manager, features, folders } = await fixture(t);
  await manager.setup({
    folder: folders[0],
    modelId: "mobileclip2-s0",
    vendor: "cpu",
    autoEmbed: false,
    database: { mode: "sqlite" },
  });
  await manager.task;
  assert.equal(manager.job.phase, "complete");
  assert.equal(manager.state.setupComplete, true);
  const stats = await features.stats();
  assert.equal(stats.total, 2);
  assert.equal(stats.embedded, 0);
  assert.match(manager.job.message, /after embedding/);
});

test("setup can defer distances and density while retaining embeddings for later calculation", async (t) => {
  const { manager, features, folders } = await fixture(t);
  await manager.setup({
    folder: folders[0],
    modelId: "mobileclip2-s0",
    vendor: "cpu",
    autoEmbed: true,
    calculateAfterEmbed: false,
    database: { mode: "sqlite" },
  });
  await manager.task;
  assert.equal(manager.job.phase, "complete", manager.job.message);
  const rows = await features.withDB((db) =>
    db.query("SELECT embedding,min_distance,density FROM images"),
  );
  assert.equal(rows.length, 2);
  assert.ok(
    rows.every(
      (row) =>
        row.embedding && row.min_distance === null && row.density === null,
    ),
  );
  assert.equal(features.profile.needsRecompute, true);
  await features.recompute();
  const calculated = await features.withDB((db) =>
    db.query("SELECT min_distance,density FROM images"),
  );
  assert.ok(
    calculated.every(
      (row) => row.min_distance !== null && row.density !== null,
    ),
  );
  assert.equal(features.profile.needsRecompute, false);
});

test("database metadata survives removal and relinking and tracks Maintenance changes", async (t) => {
  const { features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  const original = { ...features.profile };
  assert.deepEqual(await features.readLibraryMetadata(original), {
    folder: folders[0],
    modelId: "mobileclip2-s0",
  });
  await features.removeProfile({ id: original.id });
  const stored = await features.readLibraryMetadata(original);
  await features.configureSetup({
    ...stored,
    folder: folders[0],
    database: { mode: "sqlite", link: true, database: original.database },
  });
  assert.equal(features.profile.folder, folders[0]);
  await fs.rename(features.profile.database,
    path.join(folders[1], path.basename(features.profile.database)));
  await features.update({ folder: folders[1], modelId: "siglip2-so400m" });
  assert.deepEqual(await features.readLibraryMetadata(features.profile), {
    folder: folders[1],
    modelId: "siglip2-so400m",
  });
});
test("embedding fills legacy database metadata and rejects conflicting stored model", async (t) => {
  const { manager, features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  await features.withDB((db) => db.query("DROP TABLE ivs_library_metadata"));
  assert.deepEqual(await features.readLibraryMetadata(features.profile), {
    folder: folders[0],
  });
  await manager.beforeEmbed();
  assert.deepEqual(await features.readLibraryMetadata(features.profile), {
    folder: folders[0],
    modelId: "mobileclip2-s0",
  });
  await features.withDB((db) =>
    db.query("UPDATE ivs_library_metadata SET value=? WHERE key='modelId'", [
      "siglip2-so400m",
    ]),
  );
  await assert.rejects(manager.beforeEmbed(), /details have changed/);
  await features.switch(features.profile.id);
  assert.equal(features.profile.modelId, "siglip2-so400m");
});
test("linking a moved database preserves portable paths and asks for a local root", async (t) => {
  const { root, features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  const original = { ...features.profile };
  await features.removeProfile({ id: original.id });
  const moved = path.join(root, "moved");
  await fs.rename(folders[0], moved);
  const database = path.join(moved, path.basename(original.database));
  assert.equal(
    (await features.readLibraryMetadata({ ...original, database })).folder,
    moved,
  );
  await features.configureSetup({
    folder: moved,
    modelId: original.modelId,
    database: { mode: "sqlite", link: true, database },
  });
  const rows = await features.rows();
  assert.ok(rows.every((row) => path.posix.dirname(row.file_path) === "."));
  assert.ok(
    rows.every(
      (row) => path.dirname(features.localPath(row.file_path)) === moved,
    ),
  );
  assert.equal(
    (await features.readLibraryMetadata(features.profile)).folder,
    moved,
  );
});

test("replacing weights rejects old searches, refreshes vectors, and preserves assigned scores", async (t) => {
  const { root, manager, features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  await features.withDB((db) =>
    db.query("UPDATE images SET score=9,predicted_score=4"),
  );
  const oldIdentity = await features.requireWeightIdentity();
  const source = path.join(root, "weights.safetensors");
  await fs.writeFile(source, "replacement weights");
  manager.importWeights("mobileclip2-s0", source);
  await manager.task;
  assert.equal(manager.job.phase, "complete", manager.job.message);
  const identity = await manager.weightIdentity("mobileclip2-s0");
  assert.notEqual(identity, oldIdentity);
  await assert.rejects(features.requireWeightIdentity(), /Sync and embed/);
  await manager.beforeEmbed();
  const invalidated = await features.rows();
  assert.ok(
    invalidated.every(
      (row) =>
        row.score === 9 &&
        row.embedding === null &&
        row.predicted_score === null,
    ),
  );
  // Old cache is still present, but must never repopulate the library.
  await features.importEmbeddings({ calculateAfterEmbed: false });
  assert.ok((await features.rows()).every((row) => row.embedding === null));
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase, "complete", manager.job.message);
  assert.ok(
    (await features.rows()).every((row) => row.embedding && row.score === 9),
  );
  assert.equal(await features.requireWeightIdentity(), identity);
  // Reusing identical weights preserves the existing vectors and derived values.
  await features.withDB((db) =>
    db.query("UPDATE images SET predicted_score=4"),
  );
  await manager.beforeEmbed();
  assert.ok(
    (await features.rows()).every(
      (row) => row.embedding && row.predicted_score === 4,
    ),
  );
  // Relinking on a machine without the custom weights must not relabel its embeddings.
  const profile = { ...features.profile };
  await features.removeProfile({ id: profile.id });
  await fs.rename(
    path.join(manager.root, "models", profile.modelId, "portable.safetensors"),
    path.join(root, "saved-weights"),
  );
  await features.configureSetup({
    folder: profile.folder,
    modelId: profile.modelId,
    database: { mode: "sqlite", link: true, database: profile.database },
  });
  assert.equal(
    (await features.withDB((db) => db.libraryMetadata())).weightIdentity,
    identity,
  );
  await assert.rejects(features.requireWeightIdentity(), /original weights/);
  assert.ok(
    (await features.rows()).every((row) => row.embedding && row.score === 9),
  );
});

test("model changes invalidate searches including equal dimensions and switching back", async (t) => {
  // Keep exercising equal-dimension changes with a fixture dimension, independently
  // of the production catalogue's current mix of supported models.
  const model = require('../src/catalog.cjs').models.find(m=>m.id==='siglip2-so400m');
  const originalDimension = model.dimension;
  model.dimension = 768;
  t.after(()=>{model.dimension = originalDimension;});
  const { features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  const changes = [];
  features.onSearchInvalidated = (change) => changes.push(change);
  await features.update({ modelId: "siglip2-so400m" });
  const first = features.profile.searchRevision;
  await features.update({ modelId: "mobileclip2-l14" });
  assert.notEqual(features.profile.searchRevision, first);
  await features.update({ modelId: "siglip2-so400m" });
  assert.notEqual(features.profile.searchRevision, first);
  assert.equal(changes.length, 3);
  const revision = features.profile.searchRevision;
  await features.update({ modelId: "siglip2-so400m" });
  assert.equal(features.profile.searchRevision, revision);
  assert.equal(changes.length, 3);
});

for (const location of ["missing", "outside"]) {
  test(`Sync and embed creates a root database when the saved database is ${location}`, async (t) => {
    const { manager, features, folders, setup, root } = await fixture(t);
    await setup(folders[1]);
    const other = { ...features.profile };
    const otherBytes = await fs.readFile(other.database);
    await setup(folders[0]);
    await features.withDB(db => db.query("UPDATE images SET score=9"));
    const previous = { ...features.profile };
    const outside = path.join(root, "outside.sqlite");
    let outsideBytes;
    if (location === "outside") {
      await fs.rename(previous.database, outside);
      features.profile.database = outside;
      outsideBytes = await fs.readFile(outside);
      await features.save();
    } else await fs.unlink(previous.database);
    await assert.rejects(features.list(), /SQLite database missing/);
    manager.afterSync = () => features.prune();
    manager.syncNow(previous.id);
    await manager.task;
    assert.equal(manager.job.phase, "complete", manager.job.message);
    assert.equal(features.profile.id, previous.id);
    assert.equal(path.dirname(features.profile.database), folders[0]);
    assert.notEqual(features.profile.libraryId, previous.libraryId);
    assert.equal((await features.stats()).embedded, 2);
    assert.ok((await features.rows()).every(row => row.score == null));
    const stored = await features.withDB(db => db.libraryMetadata());
    assert.equal(stored.libraryId, features.profile.libraryId);
    assert.equal(stored.modelId, previous.modelId);
    assert.equal(stored.folder, ".");
    assert.equal(stored.rebuildPending, undefined);
    assert.deepEqual(await fs.readFile(other.database), otherBytes);
    if (outsideBytes) assert.deepEqual(await fs.readFile(outside), outsideBytes);
    const database = features.profile.database, libraryId = features.profile.libraryId;
    manager.syncNow(previous.id);
    await manager.task;
    assert.equal(manager.job.phase, "complete", manager.job.message);
    assert.equal(features.profile.database, database);
    assert.equal(features.profile.libraryId, libraryId);
  });
}
test("a failed first sync retains the newly created database and successful embeddings for retry", async (t) => {
  const { manager, features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  await fs.unlink(features.profile.database);
  const run = manager.run;
  manager.run = async (...args) => {
    await run(...args);
    if (args[1][1] === "embed") throw new Error("fixture interrupted embedding");
    return "";
  };
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase, "error");
  assert.equal((await features.stats()).embedded, 2);
  const database = features.profile.database, libraryId = features.profile.libraryId;
  manager.run = run;
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase, "complete", manager.job.message);
  assert.equal(features.profile.database, database);
  assert.equal(features.profile.libraryId, libraryId);
});
test("sync does not replace a present but corrupt SQLite database", async (t) => {
  const { manager, features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  const previous = { ...features.profile };
  await fs.writeFile(previous.database, "not a SQLite database");
  const files = await fs.readdir(folders[0]);
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase, "error");
  assert.equal(features.profile.database, previous.database);
  assert.equal(await fs.readFile(previous.database, "utf8"), "not a SQLite database");
  assert.deepEqual(await fs.readdir(folders[0]), files);
});
test("sync recalculates once after import and pruning, and skips unchanged libraries", async (t) => {
  const { manager, features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  manager.afterSync = () => features.prune();
  const recompute = features.recompute.bind(features);
  const passes = [];
  features.recompute = async (...args) => {
    passes.push((await features.rows()).map((row) => row.file_name).sort());
    return recompute(...args);
  };
  const sync = async () => {
    manager.syncNow();
    await manager.task;
    assert.equal(manager.job.phase, "complete", manager.job.message);
  };
  await sync();
  assert.equal(passes.length, 0);
  await fs.writeFile(path.join(folders[0], "new.png"), "fixture");
  await fs.rm(path.join(folders[0], "0.png"));
  await sync();
  assert.deepEqual(passes, [["1.png", "new.png"]]);
  await sync();
  assert.equal(passes.length, 1);
  // Previously deferred/interrupted work must still be calculated on an unchanged sync.
  features.profile.needsRecompute = true;
  await features.save();
  await sync();
  assert.equal(passes.length, 2);
  assert.equal(features.profile.needsRecompute, false);
  await fs.rm(path.join(folders[0], "1.png"));
  await sync();
  assert.deepEqual(passes[2], ["new.png"]);
});

test("automatic sync recalculation is saved per library and leaves deferred metrics for manual calculation", async (t) => {
  const { manager, features, folders, setup } = await fixture(t);
  await setup(folders[1]);
  const other = features.profile.id;
  await setup(folders[0]);
  const first = features.profile.id;
  assert.equal(features.profile.autoRecalculateAfterSync, true);
  features.profile.autoRecalculateAfterSync = false;
  await features.save();
  const reopened = new Features(manager);
  await reopened.init();
  assert.equal(reopened.profile.autoRecalculateAfterSync, false);
  await reopened.switch(other);
  assert.equal(reopened.profile.autoRecalculateAfterSync, true);
  await reopened.switch(first);
  let calculations = 0;
  const recompute = reopened.recompute.bind(reopened);
  reopened.recompute = async (...args) => { calculations++; return recompute(...args); };
  await fs.unlink(path.join(folders[0], "0.png"));
  await fs.writeFile(path.join(folders[0], "new.png"), "fixture");
  const sync = async () => {
    manager.syncNow(first);
    await manager.task;
    assert.equal(manager.job.phase, "complete", manager.job.message);
  };
  await sync();
  assert.equal(calculations, 0);
  assert.equal(reopened.profile.needsRecompute, true);
  assert.deepEqual((await reopened.rows()).map(row => row.file_name).sort(), ["1.png", "new.png"]);
  assert.equal((await reopened.stats()).embedded, 2);
  await reopened.recompute();
  assert.equal(calculations, 1);
  assert.equal(reopened.profile.needsRecompute, false);
  await fs.writeFile(path.join(folders[0], "another.png"), "fixture");
  reopened.profile.autoRecalculateAfterSync = true;
  await reopened.save();
  await sync();
  assert.equal(calculations, 2);
  assert.equal(reopened.profile.needsRecompute, false);
  await sync();
  assert.equal(calculations, 2, "unchanged clean libraries do not calculate twice");
});
test("failed final sync calculation remains pending for retry", async (t) => {
  const { manager, features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  manager.afterSync = () => features.prune();
  const recompute = features.recompute.bind(features);
  features.recompute = async () => {
    throw new Error("Calculation interrupted");
  };
  await fs.rm(path.join(folders[0], "0.png"));
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase, "error");
  assert.equal(features.profile.needsRecompute, true);
  features.recompute = recompute;
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase, "complete", manager.job.message);
  assert.equal(features.profile.needsRecompute, false);
});

test("Maintenance sync affects only its selected library, leaving other pending libraries untouched", async (t) => {
  const { manager, features, folders, setup } = await fixture(t);
  await setup(folders[0]);
  const first = features.profile.id;
  await setup(folders[1]);
  const second = features.profile.id;
  await fs.rm(path.join(folders[1], "0.png"));
  await fs.writeFile(path.join(folders[1], "pending.png"), "fixture");
  features.profile.needsRecompute = true;
  await features.save();
  const secondRows = await features.rows();
  await features.switch(first);
  await fs.rm(path.join(folders[0], "0.png"));
  await fs.writeFile(path.join(folders[0], "new.png"), "fixture");
  manager.afterSync = () => features.prune();
  assert.throws(() => manager.syncNow(second), /library changed/);
  manager.syncNow(first);
  await manager.task;
  assert.equal(manager.job.phase, "complete", manager.job.message);
  assert.deepEqual((await features.rows()).map((row) => row.file_name).sort(), [
    "1.png",
    "new.png",
  ]);
  assert.equal(features.profile.needsRecompute, false);
  await features.switch(second);
  assert.deepEqual(await features.rows(), secondRows);
  assert.equal(features.profile.needsRecompute, true);
  const cache = new DatabaseSync(path.join(manager.root, "embeddings.sqlite"), {
    readOnly: true,
  });
  try {
    assert.equal(
      cache
        .prepare(
          "SELECT COUNT(*) AS count FROM library_embeddings WHERE library_id=? AND path=?",
        )
        .get(features.profile.libraryId, "pending.png").count,
      0,
    );
  } finally {
    cache.close();
  }
});

test("synchronized SQLite copies use their own root folders and preserve portable records", async (t) => {
  const a = await fixture(t),
    b = await fixture(t);
  await a.setup(a.folders[0]);
  const original = { ...a.features.profile };
  await a.features.withDB((db) => db.query("UPDATE images SET score=8"));
  const records = await a.features.rows();
  const stored = await a.features.withDB((db) => db.libraryMetadata());
  assert.equal(stored.folder, ".");
  assert.equal(stored.pathFormat, require("../src/library-paths.cjs").FORMAT);
  assert.ok(stored.libraryId);
  assert.ok(records.every((row) => !path.isAbsolute(row.file_path)));
  const database = path.join(b.folders[0], path.basename(original.database));
  await fs.copyFile(original.database, database);
  assert.deepEqual(await b.features.readLibraryMetadata({mode: "sqlite", database}), {
    modelId: original.modelId,
    folder: b.folders[0],
  });
  await b.features.add({
    folder: b.folders[0],
    database,
    modelId: original.modelId,
  });
  assert.equal(b.features.profile.libraryId, original.libraryId);
  assert.notEqual(b.features.profile.id, original.id);
  assert.equal(b.features.profile.folder, b.folders[0]);
  assert.deepEqual(await b.features.rows(), records);
  assert.deepEqual(
    await b.features.withDB((db) => db.libraryMetadata()),
    stored,
  );
  await a.features.switch(original.id);
  assert.equal(a.features.profile.folder, a.folders[0]);
  await b.features.score({ ids: [records[0].id], score: 5 });
  assert.equal((await a.features.row(records[0].id)).score, 8);
  // Simulate the user's file-sync service after all database connections close.
  await fs.copyFile(database, original.database);
  assert.equal((await a.features.row(records[0].id)).score, 5);
  assert.equal(
    await a.features.safe(records[0].file_path),
    path.join(a.folders[0], records[0].file_name),
  );
  assert.equal(
    await b.features.safe(records[0].file_path),
    path.join(b.folders[0], records[0].file_name),
  );
  assert.deepEqual(
    await a.features.withDB((db) => db.libraryMetadata()),
    stored,
  );
});

test("sync rebuilds legacy absolute records and ignores cached vectors, preserving files and other libraries", async (t) => {
  const { features, manager, folders, setup } = await fixture(t);
  await setup(folders[0]);
  const first = { ...features.profile };
  const sidecar = path.join(folders[0], "0.md");
  await fs.writeFile(sidecar, "---\ntags: [favorite]\n---\nOriginal text\n");
  await features.withDB(async (db) => {
    await db.query("UPDATE images SET score=9,tags=?,file_path=? WHERE id=1", [
      "database-only",
      path.join(folders[0], "0.png"),
    ]);
    await db.query(
      "UPDATE ivs_library_metadata SET value=? WHERE key='folder'",
      [folders[0]],
    );
    await db.query("DELETE FROM ivs_library_metadata WHERE key='pathFormat'");
  });
  await setup(folders[1]);
  const other = { ...features.profile },
    otherRows = await features.rows();
  await features.switch(first.id);
  assert.equal(
    (await features.row(1)).score,
    9,
    "linking must not silently rebuild",
  );
  const run = manager.run;
  let forced = false;
  manager.run = async (command, args, options) => {
    if (args[1] === "embed") {
      forced = args.includes("--force-reembed");
      assert.equal((await features.rows()).length, 0);
      const cache = new DatabaseSync(
        path.join(manager.root, "embeddings.sqlite"),
      );
      try {
        assert.equal(
          cache
            .prepare(
              "SELECT COUNT(*) AS n FROM library_embeddings WHERE library_id=?",
            )
            .get(first.libraryId).n,
          0,
        );
      } finally {
        cache.close();
      }
    }
    return run(command, args, options);
  };
  manager.afterSync = () => features.prune();
  manager.syncNow(first.id);
  await manager.task;
  assert.equal(manager.job.phase, "complete", manager.job.message);
  assert.equal(forced, false, "cache invalidation is recorded before the worker starts");
  const rebuilt = await features.rows();
  assert.equal(rebuilt.length, 2);
  assert.ok(
    rebuilt.every(
      (row) => row.embedding && row.score === null && row.tags === null,
    ),
  );
  assert.deepEqual(rebuilt.map((row) => row.file_path).sort(), [
    "0.png",
    "1.png",
  ]);
  assert.ok(
    rebuilt.every(
      (row) => row.nearest_path_1 && !path.isAbsolute(row.nearest_path_1),
    ),
  );
  assert.equal(
    (await features.withDB((db) => db.libraryMetadata())).rebuildPending,
    undefined,
  );
  assert.equal(
    await fs.readFile(sidecar, "utf8"),
    "---\ntags: [favorite]\n---\nOriginal text\n",
  );
  assert.equal(
    await fs.readFile(path.join(folders[0], "0.png"), "utf8"),
    "fixture",
  );
  await features.switch(other.id);
  assert.deepEqual(await features.rows(), otherRows);
});

test("a malformed neighbor path triggers rebuild even when its format marker is current", async (t) => {
  const { features, manager, folders, setup } = await fixture(t);
  await setup(folders[0]);
  await features.withDB((db) =>
    db.query("UPDATE images SET nearest_path_1=?,score=9", ["C:\\old\\0.png"]),
  );
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase, "complete", manager.job.message);
  assert.ok(
    (await features.rows()).every(
      (row) =>
        row.score === null &&
        row.nearest_path_1 &&
        !row.nearest_path_1.includes("\\"),
    ),
  );
});

test("interrupted path rebuild persists across restart and cannot recover stale cached rows", async (t) => {
  const { features, manager, folders, setup } = await fixture(t);
  await setup(folders[0]);
  await features.withDB((db) =>
    db.query("UPDATE images SET file_path='/old/image.png' WHERE id=1"),
  );
  const run = manager.run;
  manager.run = async () => {
    throw new Error("Worker interrupted before embedding");
  };
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase, "error");
  assert.equal(
    (await features.withDB((db) => db.libraryMetadata())).rebuildPending,
    "1",
  );
  assert.equal((await features.rows()).length, 0);
  const restarted = new Features(manager);
  await restarted.init();
  assert.equal(await restarted.restoreCachedLibrary(), false);
  let forced = false;
  manager.run = async (command, args, options) => {
    forced = args.includes("--force-reembed");
    return run(command, args, options);
  };
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase, "complete", manager.job.message);
  assert.equal(forced, false, "retry must not force re-embedding completed batches");
  assert.equal((await restarted.rows()).length, 2);
  assert.equal(
    (await restarted.withDB((db) => db.libraryMetadata())).rebuildPending,
    undefined,
  );
});

test("failed rebuild resumes its saved batches after a full manager restart", async (t) => {
  const { root, features, manager, folders, setup } = await fixture(t);
  await setup(folders[0]);
  await features.withDB(db => db.query("UPDATE images SET file_path='/old/image.png' WHERE id=1"));
  const run = manager.run;
  manager.run = async (...args) => {
    await run(...args);
    throw new Error("One file could not be read");
  };
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase, "error");
  const stored = await features.withDB(db => db.libraryMetadata());
  assert.equal(stored.rebuildPending, "1");
  assert.ok(stored.embeddingCacheGeneration);
  let checked = false;
  const nextManager = new BackendManager(root, () => {}, {
    platform: "darwin", arch: "arm64",
    verifyRuntime: async () => ({version:"fixture"}),
    run: async (command, args, options) => {
      assert.equal(args.includes("--force-reembed"), false);
      const cache = new DatabaseSync(path.join(root, "embeddings.sqlite"));
      try {
        assert.equal(cache.prepare("SELECT COUNT(*) AS n FROM library_embeddings WHERE library_id=?").get(features.profile.libraryId).n, 2,
          "completed batches must survive retry even while the rebuild is pending");
      } finally { cache.close(); }
      checked = true;
      return run(command, args, options);
    },
  });
  await fs.mkdir(path.dirname(nextManager.runtimePython("pytorch-cpu")), {recursive:true});
  await fs.writeFile(nextManager.runtimePython("pytorch-cpu"), "fixture");
  await nextManager.init();
  // This fixture simulates an installed runtime rather than creating a real Python venv.
  nextManager.state.installed["pytorch-cpu"] = { status: "ready" };
  nextManager.state.activeBackend = "pytorch-cpu";
  const next = new Features(nextManager);
  await next.init();
  nextManager.syncNow();
  await nextManager.task;
  assert.equal(nextManager.job.phase, "complete", nextManager.job.message);
  assert.equal(checked, true);
  assert.equal((await next.withDB(db => db.libraryMetadata())).rebuildPending, undefined);
  assert.equal((await next.rows()).length, 2);

  // A genuinely new path-format reset must still invalidate this library's cache.
  await next.withDB(db => db.query("UPDATE images SET nearest_path_1='/old/neighbor.png' WHERE id=1"));
  await nextManager.beforeEmbed();
  const newer = await next.withDB(db => db.libraryMetadata());
  assert.notEqual(newer.embeddingCacheGeneration, stored.embeddingCacheGeneration);
  const cache = new DatabaseSync(path.join(root, "embeddings.sqlite"));
  try {
    assert.equal(cache.prepare("SELECT COUNT(*) AS n FROM library_embeddings WHERE library_id=?").get(next.profile.libraryId).n, 0);
  } finally { cache.close(); }
});

test("a partial sync reports failures separately without clearing the pending rebuild or successful cache", async (t) => {
  const { root, features, manager, folders, setup } = await fixture(t);
  await setup(folders[0]);
  await features.withDB(db => db.query("UPDATE images SET file_path='/old/image.png' WHERE id=1"));
  const run = manager.run;
  manager.run = async (command, args, options) => {
    await run(command, args, options);
    const cache = new DatabaseSync(path.join(root, "embeddings.sqlite"));
    try {
      cache.prepare("DELETE FROM library_embeddings WHERE path=?").run("1.png");
    } finally { cache.close(); }
    manager.log("1.png: unreadable image\n");
    options.onEvent({phase:"embedding",finished:true,completed:2,total:2,embedded:1,skipped:0,failed:1,message:"One image failed"});
    throw new Error("Worker finished with failed entries");
  };
  manager.afterSync = () => features.prune();
  manager.syncNow(); await manager.task;
  assert.equal(manager.job.phase,"complete",manager.job.message);
  assert.equal(manager.job.completed,1);
  assert.equal((await features.rows()).length,1);
  assert.equal((await features.withDB(db=>db.libraryMetadata())).rebuildPending,"1");
  const issue = manager.snapshot().tasks.find(task=>task.kind==="sync-failures");
  assert.ok(issue); assert.match(issue.details,/1.png/);
  const restarted = new Features(manager); await restarted.init();
  await manager.beforeEmbed();
  const cache = new DatabaseSync(path.join(root, "embeddings.sqlite"));
  try { assert.equal(cache.prepare("SELECT COUNT(*) AS n FROM library_embeddings").get().n,1); }
  finally { cache.close(); }
  manager.run = run;
  manager.afterSync = () => restarted.prune();
  manager.syncNow(); await manager.task;
  assert.equal(manager.job.phase,"complete",manager.job.message);
  assert.equal((await restarted.rows()).length,2);
  assert.equal((await restarted.withDB(db=>db.libraryMetadata())).rebuildPending,undefined);
});

test("an existing pending marker alone does not erase successful cached embeddings", async (t) => {
  const { features, manager, folders, setup, root } = await fixture(t);
  await setup(folders[0]);
  await features.withDB(db => db.query("INSERT INTO ivs_library_metadata VALUES ('rebuildPending','1')"));
  const next = new Features(manager);
  await next.init();
  const library = await manager.beforeEmbed();
  assert.equal(Boolean(library.forceReembed), false);
  const cache = new DatabaseSync(path.join(root, "embeddings.sqlite"));
  try {
    assert.equal(cache.prepare("SELECT COUNT(*) AS n FROM library_embeddings WHERE library_id=?").get(next.profile.libraryId).n, 2);
  } finally { cache.close(); }
});

test("a shared database reset invalidates another machine's cache once before reuse", async (t) => {
  const { features, manager, folders, setup, root } = await fixture(t);
  await setup(folders[0]);
  await features.withDB(async db => {
    await db.query("DELETE FROM images");
    await db.query("INSERT INTO ivs_library_metadata VALUES ('embeddingCacheGeneration','remote-reset')");
  });
  assert.equal(await features.restoreCachedLibrary(), false, "automatic recovery must not import vectors from before the reset");
  await manager.beforeEmbed();
  const cache = new DatabaseSync(path.join(root, "embeddings.sqlite"));
  try {
    assert.equal(cache.prepare("SELECT COUNT(*) AS n FROM library_embeddings").get().n, 0);
    assert.equal(cache.prepare("SELECT generation FROM library_cache_generations WHERE library_id=?").get(features.profile.libraryId).generation, "remote-reset");
  } finally { cache.close(); }
});

test("unavailable local root fails before an incompatible database is cleared", async (t) => {
  const { features, manager, folders, setup } = await fixture(t);
  await setup(folders[0]);
  await features.withDB((db) =>
    db.query("UPDATE images SET file_path='/old/image.png' WHERE id=1"),
  );
  const before = await features.rows();
  await fs.rename(folders[0], folders[0] + "-offline");
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase, "error");
  await fs.rename(folders[0] + "-offline", folders[0]);
  assert.deepEqual(await features.rows(), before);
});

test("nested Unicode paths resolve locally for sidecars and cannot escape through symlinks", async (t) => {
  const { features, folders, setup, root } = await fixture(t);
  await setup(folders[0]);
  const relative = "旅行 2026/été #1.png";
  await fs.mkdir(path.join(folders[0], "旅行 2026"));
  await fs.writeFile(path.join(folders[0], relative), "image");
  await features.scan();
  const row = (await features.rows()).find((row) => row.file_path === relative);
  assert.ok(row);
  await features.score({ ids: [row.id], score: 9 });
  await features.createSidecars({ ids: [row.id] });
  assert.match(
    await fs.readFile(path.join(folders[0], "旅行 2026/été #1.md"), "utf8"),
    /love/,
  );
  const outside = path.join(root, "outside");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "secret.png"), "keep");
  await fs.symlink(outside, path.join(folders[0], "escape"), "dir");
  await assert.rejects(features.safe("escape/secret.png"), /outside/);
  assert.equal(
    await fs.readFile(path.join(outside, "secret.png"), "utf8"),
    "keep",
  );
});

test("failed format reset rolls back image records and metadata together", async (t) => {
  const { features, manager, folders, setup } = await fixture(t);
  await setup(folders[0]);
  await features.withDB((db) =>
    db.query("UPDATE images SET file_path='/old/image.png',score=9 WHERE id=1"),
  );
  const before = await features.rows(),
    metadata = await features.withDB((db) => db.libraryMetadata());
  const withDB = features.withDB.bind(features);
  features.withDB = (work) =>
    withDB(async (db) => {
      db.saveLibraryMetadata = async () => {
        throw new Error("Metadata write interrupted");
      };
      return work(db);
    });
  manager.syncNow();
  await manager.task;
  assert.equal(manager.job.phase, "error");
  assert.match(manager.job.message, /Metadata write interrupted/);
  features.withDB = withDB;
  assert.deepEqual(await features.rows(), before);
  assert.deepEqual(
    await features.withDB((db) => db.libraryMetadata()),
    metadata,
  );
});
