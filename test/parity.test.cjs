const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Features } = require("../src/features.cjs");
const metadata = require("../src/metadata.cjs");
async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "ivs-parity-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const folder = path.join(root, "images");
  await fs.mkdir(folder);
  const manager = {
    root,
    state: { folder, modelId: "mobileclip2-s0" },
    assertIdle() {},
    operations: {assertAvailable() {}}, libraryBusy: () => false, activeTasks: () => [], assertLibraryAvailable() {},
    checkCancelled() {},
    progress() {},
    log() {},
    save: async () => {},
    emit() {},
    allowFolder: (p) => fs.realpath(p),
    model: () => ({ dimension: 512 }),
  };
  const trashed = [];
  const f = new Features(manager, {
    trash: async (file) => {
      trashed.push(file);
      await fs.unlink(file);
    },
  });
  await f.init();
  await f.add({ name: "Fixture" });
  async function add(name, score = null, embedding = [1, 0]) {
    const file = path.join(folder, name + ".png");
    await fs.writeFile(file, "fixture");
    await f.withDB((db) =>
      db.query(
        "INSERT INTO images(file_name,file_path,score,embedding) VALUES(?,?,?,?)",
        [name + ".png", name + ".png", score, embedding ? db.vector(embedding) : null],
      ),
    );
    return (await f.rows()).find((r) => r.file_path === name + ".png");
  }
  return { f, folder, add, trashed, manager };
}
test("original defaults and distinct Turntable / Path Finder score endpoints", async (t) => {
  const { f, add } = await fixture(t);
  assert.equal(f.settings.rules[0].score, 10);
  f.settings.rules = [2, 4, 6, 8, 10].map((score) => ({
    tag: "s" + score,
    score,
  }));
  const a = await add("a", 2),
    b = await add("b", null),
    c = await add("c", 7);
  await f.score({ ids: [a.id, b.id], direction: "down" });
  assert.equal((await f.row(a.id)).score, 2);
  assert.equal((await f.row(b.id)).score, null);
  await f.score({
    ids: [a.id, c.id],
    direction: "down",
    workflow: "path-finder",
  });
  assert.equal((await f.row(a.id)).score, null);
  assert.equal((await f.row(c.id)).score, 6);
});
test("manual score leaves missing sidecar missing; explicit creation is separate", async (t) => {
  const { f, add } = await fixture(t);
  const a = await add("a");
  await f.score({ ids: [a.id], score: 9 });
  await assert.rejects(fs.access(metadata.sidecar(f.localPath(a.file_path))), {
    code: "ENOENT",
  });
  assert.equal((await f.row(a.id)).score, 9);
  await f.createSidecars({ ids: [a.id] });
  const doc = await metadata.read(f.localPath(a.file_path));
  assert.deepEqual(metadata.tags(doc.document), ["love"]);
  assert.equal(doc.document.has("score"), false);
});
test("unchanged score preserves sidecar mtime and unrelated scoring tags", async (t) => {
  const { f, add } = await fixture(t);
  const a = await add("a", 9);
  const side = metadata.sidecar(f.localPath(a.file_path));
  await fs.writeFile(
    side,
    "---\ntags: [love, archive, landscape]\ntitle: Keep\n---\nBody\n",
  );
  await fs.utimes(side, 1000, 1000);
  await f.score({ ids: [a.id], score: 9 });
  assert.equal((await fs.stat(side)).mtimeMs, 1000000);
  await f.score({ ids: [a.id], score: 10 });
  const doc = await metadata.read(f.localPath(a.file_path));
  assert.deepEqual(metadata.tags(doc.document), [
    "archive",
    "landscape",
    "favorite",
  ]);
  assert.equal(doc.document.has("score"), false);
  assert.equal(doc.body, "Body\n");
});
test("read-only health scans unindexed images without changing scores or predictions", async (t) => {
  const { f, folder, add } = await fixture(t);
  const a = await add("a", 7);
  await fs.writeFile(path.join(folder, "unindexed.png"), "fixture");
  await f.withDB((db) =>
    db.query("UPDATE images SET predicted_score=8 WHERE id=?", [a.id]),
  );
  await f.checkHealth();
  assert.equal(f.health.missing.length, 2);
  assert.equal((await f.row(a.id)).score, 7);
  assert.equal((await f.row(a.id)).predicted_score, 8);
});
test("mass scoring normalizes exact tags and only invalidates changed metadata", async (t) => {
  const { f, add } = await fixture(t);
  const a = await add("a");
  await fs.writeFile(
    metadata.sidecar(f.localPath(a.file_path)),
    '---\ntags: "love, landscape"\n---\nBody\n',
  );
  await f.metadata();
  assert.equal((await f.row(a.id)).score, 9);
  await f.withDB((db) =>
    db.query("UPDATE images SET predicted_score=8 WHERE id=?", [a.id]),
  );
  await f.metadata();
  assert.equal((await f.row(a.id)).predicted_score, 8);
  await fs.unlink(metadata.sidecar(f.localPath(a.file_path)));
  await f.metadata();
  assert.equal((await f.row(a.id)).score, null);
});
test("named ranking uses secondary density and excludes unembedded/unmeasured rows", async (t) => {
  const { f, add } = await fixture(t);
  const a = await add("a"),
    b = await add("b");
  await add("c", null, null);
  await f.withDB(async (db) => {
    await db.query("UPDATE images SET min_distance=0.2,density=10 WHERE id=?", [
      a.id,
    ]);
    await db.query("UPDATE images SET min_distance=0.2,density=20 WHERE id=?", [
      b.id,
    ]);
  });
  assert.deepEqual(
    (await f.list({ ranking: "shortest_nearest" })).items.map((r) => r.id),
    [b.id, a.id],
  );
});
test("batch stops at equality and does not filter away a descending stop candidate", async (t) => {
  const { f, add, trashed } = await fixture(t);
  await add("a", null, [1, 0]);
  await add("b", null, [1, 0]);
  await add("c", null, [-1, 0]);
  await f.recompute();
  await f.batch({
    thresholdMode: true,
    threshold: 0,
    ranking: "shortest_nearest",
  });
  assert.equal(trashed.length, 0);
  await f.batch({
    thresholdMode: true,
    threshold: 0.5,
    ranking: "longest_nearest",
  });
  assert.equal(trashed.length, 0);
});
test("Path Finder scored cohort excludes unscored, unscored mode overrides score bounds", async (t) => {
  const { f, add } = await fixture(t);
  const ref = await add("reference", 9),
    a = await add("other", 9),
    b = await add("unscored");
  assert.deepEqual(
    (
      await f.similar({
        id: ref.id,
        workflow: "path-finder",
        query: "reference",
        scoreMin: 10,
        scoreMax: 8,
      })
    ).items.map((r) => r.id),
    [a.id],
  );
  assert.deepEqual(
    (
      await f.similar({
        id: ref.id,
        workflow: "path-finder",
        unscored: true,
        hideUnscored: true,
        scoreMin: 9,
      })
    ).items.map((r) => r.id),
    [b.id],
  );
});
test("sidecar cutoff includes the selected local calendar day", async (t) => {
  const { f } = await fixture(t);
  const noon = new Date(2026, 10, 3, 23, 30).getTime() / 1000,
    next = new Date(2026, 10, 4).getTime() / 1000;
  assert.deepEqual(
    f
      .filter(
        [
          { id: 1, sidecar_mtime: noon },
          { id: 2, sidecar_mtime: next },
        ],
        { before: "2026-11-03" },
      )
      .map((r) => r.id),
    [1],
  );
});
test("Oracle checks prerequisites before changing existing predictions", async (t) => {
  const { f, add } = await fixture(t);
  const a = await add("a");
  await f.withDB((db) =>
    db.query("UPDATE images SET predicted_score=8 WHERE id=?", [a.id]),
  );
  await assert.rejects(f.predict(), /scored.*embedding/i);
  assert.equal((await f.row(a.id)).predicted_score, 8);
});
test("profile model change invalidates vectors and predictions but retains scores and files", async (t) => {
  const { f, add } = await fixture(t);
  const a = await add("a", 9);
  await f.recompute();
  await f.withDB((db) =>
    db.query("UPDATE images SET predicted_score=8 WHERE id=?", [a.id]),
  );
  await f.update({ modelId: "mobileclip2-l14" });
  const row = await f.row(a.id);
  assert.equal(row.score, 9);
  assert.equal(row.embedding, null);
  assert.equal(row.predicted_score, null);
  assert.equal(f.profile.modelId, "mobileclip2-l14");
  await fs.access(f.localPath(a.file_path));
});
test("profile relocation changes only the local root without rewriting database paths", async (t) => {
  const { f, folder, add } = await fixture(t);
  const a = await add("a", 9);
  const relocated = path.join(folder, "relocated");
  await fs.mkdir(relocated);
  await fs.copyFile(f.localPath(a.file_path), path.join(relocated, "a.png"));
  await f.recompute();
  const records = await f.rows(), details = await f.withDB(db => db.libraryMetadata());
  await fs.copyFile(f.profile.database, path.join(relocated, path.basename(f.profile.database)));
  await f.update({ folder: relocated });
  assert.deepEqual(await f.rows(), records);
  assert.deepEqual(await f.withDB(db => db.libraryMetadata()), details);
  await fs.access(path.join(folder, "a.png"));
  assert.equal((await f.row(a.id)).file_path, "a.png");
  assert.equal(f.localPath(a.file_path), path.join(relocated, "a.png"));
  assert.equal((await f.row(a.id)).score, 9);
  await fs.access(f.localPath(a.file_path));
});
test("prediction cancellation keeps predictions on targets not yet processed", async (t) => {
  const { f, manager, add } = await fixture(t);
  await add("reference", 9);
  const a = await add("a");
  await f.withDB((db) =>
    db.query("UPDATE images SET predicted_score=7 WHERE id=?", [a.id]),
  );
  manager.checkCancelled = () => {
    throw new Error("Cancelled");
  };
  await assert.rejects(f.predict(), /Cancelled/);
  assert.equal((await f.row(a.id)).predicted_score, 7);
});
test("ranking ties and literal wildcard search obey original collection semantics", async (t) => {
  const { f, add } = await fixture(t);
  const a = await add("100%_a"),
    b = await add("100xxa");
  await f.recompute();
  assert.deepEqual(
    (await f.list({ query: "%_", searchScope: "filename" })).items.map(
      (r) => r.id,
    ),
    [a.id],
  );
  assert.equal((await f.list({ ranking: "highest_density" })).items.length, 2);
});
test("deletion only recomputes affected IDs when metrics were clean", async (t) => {
  const { f, add } = await fixture(t);
  const a = await add("a"),
    b = await add("b");
  await f.recompute();
  const calls = [],
    original = f.recompute.bind(f);
  f.recompute = async (ids) => {
    calls.push(ids);
    await original(ids);
  };
  await f.remove([a.id]);
  assert.deepEqual(calls, [[b.id]]);
});
test("PostgreSQL neighbor operations use pgvector ordering and never fetch all embeddings", async (t) => {
  const { f } = await fixture(t);
  const calls = [];
  const db = {
    sqlite: false,
    vector: JSON.stringify,
    query: async (sql, values = []) => {
      calls.push({ sql, values });
      if (sql.includes("COUNT(*)")) return [{ count: 1 }];
      if (sql.startsWith("SELECT id FROM")) return [{ id: 1 }];
      if (
        sql.startsWith("SELECT id,embedding") ||
        sql.startsWith("SELECT embedding")
      )
        return [{ id: 1, embedding: "[1,0]" }];
      if (sql.includes(" AS dist"))
        return [{ id: 2, file_path: "neighbor.png", score: 9, dist: 0.2 }];
      return [];
    },
  };
  f.withDB = (fn) => fn(db);
  await f.recompute();
  await f.similar({ vector: [1, 0] });
  await f.predict();
  const nearest = calls.filter((c) => c.sql.includes(" AS dist"));
  assert.equal(nearest.length, 3);
  assert.ok(
    nearest.every((c) => /ORDER BY (embedding <=> \?::vector|candidate.embedding <=> target.embedding) ASC/.test(c.sql)),
  );
  assert.equal(
    calls.some((c) => /SELECT \* FROM images/.test(c.sql)),
    false,
  );
});
test("PostgreSQL transactions pin one client and rollback before releasing it", async () => {
  const { Database } = require("../src/database.cjs");
  const calls = [];
  const db = Object.create(Database.prototype);
  db.sqlite = false;
  const client = {
    query: async (sql) => {
      calls.push(sql);
      return { rows: [] };
    },
    release: () => calls.push("release"),
  };
  db.connection = {
    connect: async () => client,
    query: () => {
      throw new Error("Unpinned pool query");
    },
  };
  await assert.rejects(
    db.transaction(async () => {
      await db.query("UPDATE images SET score=?", [9]);
      throw new Error("failure");
    }),
    /failure/,
  );
  assert.deepEqual(calls, [
    "BEGIN",
    "UPDATE images SET score=$1",
    "ROLLBACK",
    "release",
  ]);
});
