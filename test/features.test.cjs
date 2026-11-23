const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const { Features } = require("../src/features.cjs");
const { distance, vector, Database } = require("../src/database.cjs");
const metadata = require("../src/metadata.cjs");
async function fixture(t) {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "ivs-features-")),
  );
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
    allowFolder: async (p) => fs.realpath(p),
    model: () => ({ id: "mobileclip2-s0", dimension: 512 }),
  };
  const trashed = [];
  const service = new Features(manager, {
    trash: async (file) => {
      trashed.push(file);
      const bin = path.join(root, "bin");
      await fs.mkdir(bin, { recursive: true });
      await fs.rename(file, path.join(bin, `${trashed.length}-${path.basename(file)}`));
    },
  });
  await service.init();
  await service.add({ name: "Test" });
  for (let i = 0; i < 4; i++) {
    const file = path.join(folder, `${i}.png`);
    await fs.writeFile(file, "fixture");
    await service.withDB((db) =>
      db.query(
        "INSERT INTO images(file_name,file_path,embedding,score) VALUES(?,?,?,?)",
        [
          `${i}.png`,
          `${i}.png`,
          db.vector(
            [
              [1, 0],
              [0.99, 0.01],
              [0, 1],
              [-1, 0],
            ][i],
          ),
          [1, 3, null, 5][i],
        ],
      ),
    );
  }
  return { service, manager, root, folder, trashed };
}
test("SQLite search, exact similarity, nearest distances and density", async (t) => {
  const { service } = await fixture(t);
  await service.recompute();
  const all = await service.list({ sort: "min_distance", limit: 20 });
  assert.equal(all.total, 4);
  assert.equal(all.items[0].min_distance < 0.001, true);
  assert.ok(all.items[0].density > 0);
  const near = await service.similar({ id: 1, limit: 2 });
  assert.deepEqual(
    near.items.map((r) => r.id),
    [2, 3],
  );
  assert.equal(
    (await service.list({ scoreMin: 2, hideUnscored: true })).total,
    2,
  );
  assert.equal((await service.list({ unscored: true })).total, 1);
  assert.equal((await service.list({ query: "2.png" })).items[0].id, 3);
  assert.equal("embedding" in all.items[0], false);
});
test("manual scoring preserves YAML and body, clears predictions and uses exact priority tags", async (t) => {
  const { service, folder } = await fixture(t);
  const file = path.join(folder, "0.png");
  await fs.writeFile(
    metadata.sidecar(file),
    "---\r\ntitle: 保留\r\ntags: [favorite-extra, landscape]\r\n---\r\nBody stays.\r\n",
  );
  await service.withDB((db) =>
    db.query("UPDATE images SET predicted_score=4 WHERE id=1"),
  );
  assert.notEqual((await service.row(1)).predicted_score, null);
  await service.score({ ids: [1], score: 5 });
  let row = await service.row(1);
  assert.equal(row.score, 5);
  assert.equal(row.predicted_score, null);
  let content = await fs.readFile(metadata.sidecar(file), "utf8");
  assert.ok(content.includes("保留"));
  assert.ok(content.endsWith("Body stays.\n"));
  assert.ok(!content.includes("\r"));
  await service.editTags(1, "favorite-extra, archive");
  assert.equal((await service.row(1)).score, 4);
  await service.metadata();
  assert.equal((await service.row(1)).score, 4);
  assert.equal(service.health.missing.length, 3);
  await service.score({ ids: [1], score: 1 });
  await service.score({ ids: [1, 3], direction: "down" });
  assert.equal((await service.row(1)).score, 1);
  assert.equal((await service.row(3)).score, null);
});
test("prediction uses nearest scored neighbors and no self score", async (t) => {
  const { service } = await fixture(t);
  await service.predict();
  const row = await service.row(3);
  assert.equal(row.predicted_score, 3);
  assert.ok(row.avg_dist2scored >= 0);
  assert.equal((await service.row(1)).predicted_score, null);
});
test("trash deletes only library files and recomputes surviving neighbors", async (t) => {
  const { service, folder, trashed, root } = await fixture(t);
  await service.recompute();
  await fs.writeFile(metadata.sidecar(path.join(folder, "0.png")), "body");
  await service.remove([1]);
  assert.equal(trashed.length, 2);
  assert.equal((await service.list()).total, 3);
  assert.equal(
    (await service.row(2)).nearest_path_1,
    "2.png",
  );
  const outside = path.join(root, "outside.png");
  await fs.writeFile(outside, "keep");
  await service.withDB((db) =>
    db.query("UPDATE images SET file_path=? WHERE id=?", [outside, 2]),
  );
  await assert.rejects(service.remove([2]), /incompatible file paths/);
  assert.equal(await fs.readFile(outside, "utf8"), "keep");
});
test("batch filtering recalculates and stops at distance threshold", async (t) => {
  const { service, trashed } = await fixture(t);
  await service.recompute();
  await service.batch({ count: 4, distanceMax: 0.01 });
  assert.equal(trashed.length, 1);
  assert.equal((await service.list()).total, 3);
});
test("profile credentials are not serialized and profile changes isolate database contents", async (t) => {
  const { service, root } = await fixture(t);
  const first = service.profile.id;
  await service.add({ name: "Second" });
  assert.equal((await service.list()).total, 0);
  await service.switch(first);
  assert.equal((await service.list()).total, 4);
  assert.ok(
    !(
      await fs.readFile(path.join(root, "libraries", "profiles.json"), "utf8")
    ).includes("password"),
  );
});
test("invalid YAML and symbolic-link sidecars are not overwritten", async (t) => {
  const { folder, root } = await fixture(t);
  const file = path.join(folder, "0.png");
  await fs.writeFile(metadata.sidecar(file), "---\ntags: [broken\n---\nkeep");
  await assert.rejects(metadata.write(file, { score: 5 }), /Invalid YAML/);
  await fs.unlink(metadata.sidecar(file));
  const outside = path.join(root, "outside.md");
  await fs.writeFile(outside, "keep");
  await fs.symlink(outside, metadata.sidecar(file));
  await assert.rejects(metadata.write(file, { score: 5 }), /symbolic-link/);
  assert.equal(await fs.readFile(outside, "utf8"), "keep");
});
test("PostgreSQL adapter parameterizes values and converts float vectors", async () => {
  const db = Object.create(Database.prototype);
  db.sqlite = false;
  let query;
  db.connection = {
    query: async (sql, values) => {
      query = { sql, values };
      return { rows: [{ id: 1 }] };
    },
  };
  assert.deepEqual(
    await db.query("SELECT * FROM images WHERE score=? AND file_path=?", [
      3,
      "a'b",
    ]),
    [{ id: 1 }],
  );
  assert.equal(
    query.sql,
    "SELECT * FROM images WHERE score=$1 AND file_path=$2",
  );
  assert.deepEqual(query.values, [3, "a'b"]);
  assert.deepEqual(vector(db.vector([0.5, 1])), [0.5, 1]);
  assert.equal(distance([1, 0], [0, 1]), 1);
  assert.throws(() => distance([1], [1, 0]), /dimensions/);
});
test("Turntable recursive delete spares a selected neighbor whose distance changes", async (t) => {
  const { service, trashed } = await fixture(t);
  await service.recompute();
  await service.selectedDelete({
    ids: [1, 2],
    sort: "min_distance",
    desc: false,
  });
  assert.equal(trashed.length, 1);
  assert.ok(await service.row(2));
});
test("cancelling distance recalculation retains a visible dirty state", async (t) => {
  const { service, manager } = await fixture(t);
  manager.checkCancelled = () => {
    throw new Error("Cancelled");
  };
  await assert.rejects(service.recompute(), /Cancelled/);
  assert.equal(service.profile.needsRecompute, true);
  manager.checkCancelled = () => {};
  await service.recompute();
  assert.equal(service.profile.needsRecompute, false);
});
test("analytics supports exact and binned distribution, score correlation and uniqueness", async (t) => {
  const { service } = await fixture(t);
  await service.recompute();
  const exact = await service.stats(0);
  assert.equal(exact.total, 4);
  assert.equal(exact.scored, 3);
  assert.equal(
    exact.distribution.reduce((n, b) => n + b.count, 0),
    4,
  );
  assert.equal(
    exact.distribution.reduce((n, b) => n + b.unscored, 0),
    1,
  );
  assert.ok(exact.distribution.some((b) => b.averageScore != null));
  assert.ok(
    (await service.stats(1)).distribution.length <= exact.distribution.length,
  );
});
test("embedding import skips removed cached images and does not mix library models", async (t) => {
  const { service, manager, root, folder } = await fixture(t);
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(path.join(root, "embeddings.sqlite"));
  db.exec(
    "CREATE TABLE library_embeddings(library_id TEXT,path TEXT,model TEXT,pretrained TEXT,dimension INTEGER,embedding BLOB)",
  );
  const v = Array(512).fill(0);
  v[0] = 1;
  db.prepare("INSERT INTO library_embeddings VALUES(?,?,?,?,?,?)").run(
    service.profile.libraryId,
    "removed.png",
    "MobileCLIP2-S0",
    "catalog-v1:MobileCLIP2-S0:dfndr2b",
    512,
    Buffer.from(new Float32Array(v).buffer),
  );
  db.close();
  await service.importEmbeddings();
  assert.equal((await service.list()).total, 4);
  manager.state.modelId = "siglip2-so400m";
  await assert.rejects(() => manager.beforeEmbed(), /differs/);
  await assert.rejects(service.importEmbeddings(), /model and folder/);
});
test("link rejects wrong model before adding columns to an existing database", async (t) => {
  const { service, root, folder } = await fixture(t);
  const { DatabaseSync } = require("node:sqlite");
  const file = path.join(folder, "legacy.sqlite");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE images(id INTEGER PRIMARY KEY,embedding BLOB)");
  db.prepare("INSERT INTO images(embedding) VALUES(?)").run(
    Buffer.from(new Float32Array([1, 0]).buffer),
  );
  db.close();
  await assert.rejects(
    service.add({
      name: "Wrong",
      folder,
      database: file,
      modelId: "mobileclip2-s0",
    }),
    /original|model used/,
  );
  const check = new DatabaseSync(file);
  assert.equal(check.prepare("PRAGMA table_info(images)").all().length, 2);
  check.close();
});
test("new setup creates a separate SQLite library; only the same attempt reuses it", async (t) => {
  const { service, folder } = await fixture(t);
  const original = service.profile.id;
  const input = { folder, modelId: "mobileclip2-s0", setupAttemptId: "attempt-one", database: { mode: "sqlite" } };
  await service.configureSetup(input);
  const created = service.profile.id;
  const database = service.profile.database;
  assert.equal(path.dirname(database), folder);
  assert.notEqual(created, original);
  await service.configureSetup(input);
  assert.equal(service.profile.id, created);
  assert.equal(service.profile.database, database);
  assert.equal(service.settings.profiles.length, 2);
  await service.configureSetup({ ...input, setupAttemptId: "attempt-two" });
  assert.notEqual(service.profile.id, created);
  assert.equal(service.settings.profiles.length, 3);
  assert.equal(new Set(service.settings.profiles.map((p) => p.database)).size, 3);
  for (const profile of service.settings.profiles) {
    assert.equal(path.dirname(profile.database), folder);
    assert.ok((await fs.stat(profile.database)).isFile());
  }
  await service.switch(original);
  assert.equal((await service.stats()).total, 4, "creating another database preserves the original records");
  await service.configureSetup({ ...input, setupAttemptId: "attempt-two" });
  const linked = service.profile;
  await service.configureSetup({ ...input, database: {mode: "sqlite", link: true, database: linked.database} });
  assert.equal(service.profile.id, linked.id);
});
test("advanced setup validates PostgreSQL fields and forwards credentials without saving them", async (t) => {
  const { service, folder } = await fixture(t);
  await assert.rejects(
    service.configureSetup({
      folder,
      modelId: "mobileclip2-s0",
      database: {
        mode: "postgres",
        host: "localhost",
        database: "images",
        user: "postgres",
        port: 0,
      },
    }),
    /valid port/,
  );
  let captured;
  service.add = async (input) => {
    captured = input;
  };
  await service.configureSetup({
    folder,
    modelId: "mobileclip2-s0",
    database: {
      mode: "postgres",
      host: "localhost",
      database: "images",
      user: "postgres",
      port: 5432,
      password: "session-secret",
      createDatabase: true,
    },
  });
  assert.equal(captured.mode, "postgres");
  assert.equal(captured.password, "session-secret");
  assert.equal(captured.createDatabase, true);
  assert.ok(!JSON.stringify(service.snapshot()).includes("session-secret"));
});
test("concurrent preference saves are atomic and preserve the latest snapshot", async (t) => {
  const { service, root } = await fixture(t);
  const saves = [];
  for (let i = 0; i < 20; i++) {
    service.settings.filters.audit = i;
    saves.push(service.save());
  }
  await Promise.all(saves);
  assert.equal(
    JSON.parse(
      await fs.readFile(path.join(root, "libraries", "profiles.json"), "utf8"),
    ).filters.audit,
    19,
  );
});
test("mass scoring follows sidecar tags instead of preserving unbacked database scores", async (t) => {
  const { service } = await fixture(t);
  await service.score({ ids: [1], score: 7 });
  await service.metadata();
  assert.equal((await service.row(1)).score, null);
});
test("trash preserves a sidecar shared by another image extension", async (t) => {
  const { service, folder, trashed } = await fixture(t);
  const sibling = path.join(folder, "0.jpg"),
    sidecar = path.join(folder, "0.md");
  await fs.writeFile(sibling, "keep");
  await fs.writeFile(sidecar, "shared metadata");
  await service.remove([1]);
  assert.equal(await fs.readFile(sidecar, "utf8"), "shared metadata");
  assert.ok(!trashed.includes(sidecar));
});
test("invalid batch thresholds and filters cannot trigger deletion", async (t) => {
  const { service, trashed } = await fixture(t);
  for (const threshold of ["invalid", "", NaN, -1, 3])
    await assert.rejects(
      service.batch({ thresholdMode: true, threshold }),
      /threshold/,
    );
  await assert.rejects(service.batch({ count: 0 }), /count/);
  await assert.rejects(
    service.batch({ count: 1, distanceMax: "invalid" }),
    /numeric filter/,
  );
  assert.equal(trashed.length, 0);
  assert.equal((await service.list()).total, 4);
});
test("missing linked databases are not silently recreated", async (t) => {
  const { service, folder } = await fixture(t);
  const original = service.profile.database;
  service.profile.database = path.join(folder, "disconnected.sqlite");
  await assert.rejects(service.list(), /SQLite database missing/);
  assert.deepEqual(await service.databaseStatus(service.profile.id), { missing: true, database: null });
  await assert.rejects(fs.access(service.profile.database), { code: "ENOENT" });
  service.profile.database = original;
});
test("root discovery ignores nested, symbolic, corrupt and unrelated databases", async t => {
  const {service,folder}=await fixture(t);
  const {discoverSQLite}=require('../src/sqlite-discovery.cjs');
  await fs.mkdir(path.join(folder,'nested'));
  await fs.copyFile(service.profile.database,path.join(folder,'nested','library.sqlite'));
  await fs.symlink(service.profile.database,path.join(folder,'alias.sqlite'));
  await fs.writeFile(path.join(folder,'broken.sqlite'),'not a database');
  const {DatabaseSync}=require('node:sqlite');
  const unrelated=new DatabaseSync(path.join(folder,'unrelated.db'));unrelated.exec('CREATE TABLE notes(text)');unrelated.close();
  const found=await discoverSQLite(folder);
  assert.deepEqual(found.map(item=>item.database),[service.profile.database]);
  assert.ok(found[0].fingerprint);
});
test("Create new replaces only the selected detected database and retry does not replace it twice", async t => {
  const {service,folder,trashed}=await fixture(t);
  const {discoverSQLite}=require('../src/sqlite-discovery.cjs');
  const before={...service.profile};
  const other=path.join(folder,'another.sqlite');await fs.copyFile(before.database,other);
  const otherBytes=await fs.readFile(other);
  const selected=(await discoverSQLite(folder)).find(item=>item.database===before.database);
  const input={folder,modelId:before.modelId,setupAttemptId:'replace-once',database:{mode:'sqlite',replace:true,...selected}};
  await service.configureSetup(input);
  assert.equal(service.profile.id,before.id);
  assert.equal(service.profile.database,before.database);
  assert.notEqual(service.profile.libraryId,before.libraryId);
  assert.equal((await service.stats()).total,0);
  assert.equal(trashed[0],before.database);
  assert.deepEqual(await fs.readFile(other),otherBytes);
  await fs.access(path.join(folder,'0.png'));
  const identity=service.profile.libraryId, count=trashed.length;
  await service.configureSetup(input);
  assert.equal(service.profile.libraryId,identity);
  assert.equal(trashed.length,count);
});
test("stale detection and failed bin moves never replace the original database", async t => {
  const {service,folder}=await fixture(t);
  const {discoverSQLite}=require('../src/sqlite-discovery.cjs');
  const selected=(await discoverSQLite(folder))[0];
  await service.withDB(db=>db.query('UPDATE images SET score=8'));
  const input={folder,modelId:service.profile.modelId,setupAttemptId:'stale',database:{mode:'sqlite',replace:true,...selected}};
  await assert.rejects(service.configureSetup(input),/database changed/);
  const fresh=(await discoverSQLite(folder))[0];
  service.trash=async()=>{throw new Error('Bin unavailable');};
  const before=await service.rows(), profile={...service.profile};
  await assert.rejects(service.configureSetup({...input,database:{mode:'sqlite',replace:true,...fresh}}),/Bin unavailable/);
  assert.deepEqual(await service.rows(),before);
  assert.deepEqual(service.profile,profile);
});
test("SQLite linking and saved-profile actions reject databases outside the root", async (t) => {
  const { service, root, folder, trashed } = await fixture(t);
  const original = service.profile.database;
  const nested = path.join(folder, "nested");
  await fs.mkdir(nested);
  const before = await service.rows();
  for (const parent of [root, nested]) {
    const database = path.join(parent, "outside.sqlite");
    await fs.copyFile(original, database);
    await assert.rejects(service.add({ folder, database }), /SQLite database missing/);
    assert.equal(service.settings.profiles.length, 1);
    service.profile.database = database;
    assert.deepEqual(await service.databaseStatus(service.profile.id), { missing: true, database: null });
    await assert.rejects(service.list(), /SQLite database missing/);
    await assert.rejects(service.switch(service.profile.id), /SQLite database missing/);
    await assert.rejects(service.libraryLeaderboard(service.profile.id), /SQLite database missing/);
    await assert.rejects(service.removeProfile({ id: service.profile.id, deleteDatabase: true }), /SQLite database missing/);
    assert.deepEqual(trashed, []);
    await fs.access(database);
    service.profile.database = original;
  }
  assert.deepEqual(await service.rows(), before);
  assert.deepEqual(await service.databaseStatus(service.profile.id), { missing: false, database: original });
});
test("SQLite database symlinks cannot bypass root-only storage", async (t) => {
  const { service, root, folder } = await fixture(t);
  const outside = path.join(root, "outside.sqlite");
  await fs.copyFile(service.profile.database, outside);
  const link = path.join(folder, "link.sqlite");
  await fs.symlink(outside, link);
  await assert.rejects(service.add({ folder, database: link }), /SQLite database missing/);
  await assert.rejects(service.readLibraryMetadata({ mode: "sqlite", database: link }), /SQLite database missing/);
});
test("SQLite root changes require the same database and leave the profile intact on failure", async (t) => {
  const { service, root, manager } = await fixture(t);
  const before = { ...service.profile };
  const folder = path.join(root, "new-root");
  await fs.mkdir(folder);
  await assert.rejects(service.update({ folder }), /SQLite database missing/);
  assert.deepEqual(service.profile, before);
  const database = path.join(folder, path.basename(before.database));
  await fs.copyFile(before.database, database);
  const db = new Database({ ...before, folder, database });
  try { await db.query("UPDATE ivs_library_metadata SET value='another-library' WHERE key='libraryId'"); }
  finally { await db.close(); }
  await assert.rejects(service.update({ folder }), /containing this library/);
  assert.deepEqual(service.profile, before);
  assert.equal(manager.state.folder, before.folder);
  await fs.copyFile(before.database, database);
  await fs.unlink(before.database);
  await service.update({ folder });
  assert.equal(service.profile.database, database);
  assert.equal(service.profile.folder, folder);
  assert.equal((await service.stats()).total, 4);
});
test("descending sorts keep unknown values last and metadata reports stay profile-scoped", async (t) => {
  const { service } = await fixture(t);
  assert.deepEqual(
    (await service.list({ sort: "score", desc: true })).items.map((r) => r.id),
    [4, 2, 1, 3],
  );
  await service.metadata();
  assert.equal(service.health.missing.length, 4);
  await service.add({ name: "Other" });
  assert.equal(service.health, null);
});
test("empty YAML frontmatter is writable and unterminated frontmatter is preserved", async (t) => {
  const { folder } = await fixture(t);
  const file = path.join(folder, "0.png"),
    side = metadata.sidecar(file);
  await fs.writeFile(side, "---\n---\nKeep body");
  await metadata.write(file, { score: 5 });
  assert.equal((await metadata.read(file)).document.get("score"), 5);
  assert.ok((await fs.readFile(side, "utf8")).endsWith("Keep body"));
  const broken = "---\ntags: [favorite]\nMissing delimiter";
  await fs.writeFile(side, broken);
  await assert.rejects(metadata.write(file, { score: 4 }), /Unterminated/);
  assert.equal(await fs.readFile(side, "utf8"), broken);
});

test('removing a library preserves its database, images and sidecars across restart', async t => {
  const {service, manager, folder} = await fixture(t);
  const profile = {...service.profile};
  await fs.writeFile(path.join(folder,'0.md'),'keep sidecar');
  service.settings.filters[profile.id] = {sort:'score'};
  await service.removeProfile({id:profile.id});
  await fs.access(profile.database);
  assert.equal(await fs.readFile(path.join(folder,'0.md'),'utf8'),'keep sidecar');
  await fs.access(path.join(folder,'0.png'));
  assert.equal(service.snapshot().active,null);
  assert.equal(manager.state.folder,'');
  assert.equal(service.settings.filters[profile.id],undefined);
  const restored = new Features(manager); await restored.init();
  assert.equal(restored.settings.profiles.length,0);
  await assert.rejects(restored.ensure(),/Choose an image folder/);
});

test('delete database moves only that database to the bin and keeps image and sidecar files', async t => {
  const {service, folder, root} = await fixture(t);
  const profile = {...service.profile};
  await fs.writeFile(path.join(folder,'0.md'),'keep sidecar');
  await service.add({name:'Other'});
  const other = {...service.profile};
  await service.removeProfile({id:profile.id,deleteDatabase:true});
  await assert.rejects(fs.access(profile.database),{code:'ENOENT'});
  await fs.access(other.database);
  await fs.access(path.join(root,'bin','1-'+path.basename(profile.database)));
  assert.equal(service.profile.id,other.id);
  assert.equal(await fs.readFile(path.join(folder,'0.md'),'utf8'),'keep sidecar');
  for(let i=0;i<4;i++)await fs.access(path.join(folder,`${i}.png`));
});

test('failed deletion retains the profile and shared database deletion is rejected', async t => {
  const {service} = await fixture(t);
  const profile = {...service.profile};
  service.settings.profiles.push({...profile,id:'alias'});
  await assert.rejects(service.removeProfile({id:profile.id,deleteDatabase:true}),/Another library/);
  await fs.access(profile.database);
  await service.removeProfile({id:'alias'});
  await fs.unlink(profile.database);
  await assert.rejects(service.removeProfile({id:profile.id,deleteDatabase:true}),{code:'ENOENT'});
  assert.equal(service.profile.id,profile.id);
  await service.removeProfile({id:profile.id});
  assert.equal(service.settings.profiles.length,0);
});

test('a failed bin move preserves the database and library connection', async t => {
 const {service} = await fixture(t);const profile={...service.profile};
 service.trash=async()=>{throw new Error('Bin unavailable');};
 await assert.rejects(service.removeProfile({id:profile.id,deleteDatabase:true}),/Bin unavailable/);
 await fs.access(profile.database);assert.equal(service.profile.id,profile.id);
});

test('Home library previews use each library leaderboard and never change the active library',async t=>{
 const {service,manager}=await fixture(t);
 const first={...service.profile};
 await service.withDB(db=>db.query('UPDATE images SET min_distance=id*0.1,density=id'));
 service.settings.filters[first.id]={Leaderboard:{ranking:'longest_nearest'}};
 const expected=await service.list({ranking:'longest_nearest',scoreMin:0,scoreMax:10,distanceMin:0,distanceMax:2,limit:4});
 await service.add({name:'Second'});
 const active=service.profile.id,folder=manager.state.folder;
 const preview=await service.libraryLeaderboard(first.id);
 assert.deepEqual(preview.map(row=>row.id),expected.items.map(row=>row.id));
 assert.equal(preview.length,4);
 assert.equal(service.profile.id,active);assert.equal(manager.state.folder,folder);
 assert.deepEqual(await service.libraryLeaderboard(active),[]);
 service.settings.filters.globalScore={scoreMin:3,scoreMax:5,hideUnscored:true};
 assert.deepEqual((await service.libraryLeaderboard(first.id)).map(row=>row.score),[5,3]);
 await fs.unlink(first.database);
 await assert.rejects(service.libraryLeaderboard(first.id),/SQLite database missing/);
 await assert.rejects(fs.access(first.database),{code:'ENOENT'});
 assert.equal(service.profile.id,active);
});

test("PostgreSQL Create new does not silently switch to a registered database", async (t) => {
  const { service, folder } = await fixture(t);
  const profile = { id: "registered-pg", mode:"postgres", folder, modelId:"mobileclip2-s0", host:"localhost", port:5432, user:"postgres", database:"images", setupAttemptId:"prior-attempt" };
  service.settings.profiles.push(profile);
  let added;
  service.add = async input => { added = input; };
  service.switch = async () => { throw new Error("Unexpected switch"); };
  await service.configureSetup({folder,modelId:profile.modelId,setupAttemptId:"new-attempt",database:{...profile,createDatabase:true,createNewDatabase:true}});
  assert.equal(added.createNewDatabase,true);
  let switched;
  service.switch = async id => { switched = id; };
  await service.configureSetup({folder,modelId:profile.modelId,setupAttemptId:"prior-attempt",database:{...profile,createDatabase:true,createNewDatabase:true}});
  assert.equal(switched,profile.id);
});

test('navigation can select a missing library without creating its database; strict connection still fails', async t => {
  const {service, root} = await fixture(t);
  const missing = {...service.profile};
  const other = path.join(root, 'other'); await fs.mkdir(other);
  await service.add({name:'Other', folder:other});
  await fs.rename(missing.database, missing.database + '.held');
  await assert.rejects(service.switch(missing.id), /database missing/);
  assert.notEqual(service.profile.id, missing.id);
  await service.switch(missing.id, undefined, {allowUnavailable:true});
  assert.equal(service.profile.id, missing.id);
  assert.match(service.snapshot().connectionError, /database missing/);
  assert.equal(await service.restoreCachedLibrary(), false);
  await assert.rejects(fs.access(missing.database));
  await fs.rename(missing.database + '.held', missing.database);
  await service.switch(missing.id);
  assert.equal(service.snapshot().connectionError, null);
});

test('a PostgreSQL login failure permits navigation but does not save an unverified password', async t => {
  const {service} = await fixture(t);
  const original = service.profile;
  const pg = {...original, id:'disconnected-pg', mode:'postgres', host:'fixture.invalid', user:'reader', database:'fixture', port:5432};
  service.settings.profiles.push(pg);
  const query = Database.prototype.query;
  Database.prototype.query = async function (...args) {
    if (this.profile.id === pg.id) throw Object.assign(new Error('fixture authentication failure'), {code:'28P01'});
    return query.apply(this, args);
  };
  t.after(() => {Database.prototype.query=query;});
  await service.switch(pg.id, undefined, {allowUnavailable:true});
  assert.equal(service.profile.id, pg.id);
  assert.match(service.snapshot().connectionError, /Check the username, password/);
  await assert.rejects(service.switch(pg.id, 'wrong'), /Could not sign in/);
  assert.equal(service.credentials.has('fixture.invalid:5432:reader'), false);
  await service.switch(original.id);
});

test('PostgreSQL lock state and verified credentials are session-only, with passwordless support',async t=>{
 const {service,manager}=await fixture(t);
 const pg={...service.profile,id:'locked-pg',mode:'postgres',host:'auth.fixture.invalid',port:5432,user:'reader',database:'images'};
 const trust={...pg,id:'trust-pg',host:'trust.fixture.invalid'};
 service.settings.profiles.push(pg,trust);
 const query=Database.prototype.query;
 Database.prototype.query=async function(...args){
  if(this.profile.id===pg.id||this.profile.id===trust.id){
   if(this.profile.id===pg.id&&this.connection.options.password!=='fixture-secret')throw Object.assign(new Error('auth fixture'),{code:'28P01'});
   return [];
  }
  return query.apply(this,args);
 };
 t.after(()=>{Database.prototype.query=query});
 assert.equal(service.connectionState(pg).locked,true);
 await assert.rejects(service.connectProfile(pg),/Could not sign in/);
 assert.equal(service.connectionState(pg).passwordRequired,true);
 await assert.rejects(service.connectProfile(pg,'wrong'),/Could not sign in/);
 assert.equal(service.credentials.size,0);
 assert.equal(await service.connectProfile(pg,'fixture-secret',()=>false),false);
 assert.equal(service.credentials.size,0);
 await service.switch(pg.id,'fixture-secret');
 assert.equal(service.connectionState(pg).locked,false);
 assert.equal(JSON.stringify(service.snapshot()).includes('fixture-secret'),false);
 await service.save();
 assert.equal((await fs.readFile(path.join(service.root,'profiles.json'),'utf8')).includes('fixture-secret'),false);
 await service.connectProfile(trust);
 assert.equal(service.connectionState(trust).locked,false);
 const fresh=new Features(manager);await fresh.init();
 assert.equal(fresh.connectionState(pg).locked,true);assert.equal(fresh.credentials.size,0);
});
