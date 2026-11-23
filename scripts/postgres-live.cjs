// Opt-in integration test against an explicitly supplied disposable PostgreSQL server.
const fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict"),
  { randomUUID } = require("node:crypto");
const appRoot =
  process.env.IVS_VALIDATION_APP_ASAR || path.resolve(__dirname, "..");
const { BackendManager } = require(
  path.join(appRoot, "src/backend-manager.cjs"),
);
const { Features } = require(path.join(appRoot, "src/features.cjs"));
const { discoverPostgres } = require(
  path.join(appRoot, "src/postgres-discovery.cjs"),
);
const { deleteLibraryDatabase } = require(
  path.join(appRoot, "src/library-storage.cjs"),
);
const { Pool } = require("pg"),
  sharp = require("sharp");
(async () => {
  assert.ok(
    process.argv[2] && process.argv[3],
    "Supply connection JSON and report directory.",
  );
  const connection = JSON.parse(await fs.readFile(process.argv[2], "utf8"));
  const output = path.resolve(process.argv[3]);
  await fs.mkdir(output, { recursive: true });
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "ivs-pg-live-")),
  );
  const database = `ivs_pgtest_${process.platform}_${randomUUID().replaceAll("-", "").slice(0, 10)}`;
  const admin = new Pool({ ...connection, database: "postgres" });
  const events = [];
  const record = (name) => {
    events.push(name);
    console.log("PASS:", name);
  };
  let pg, sqlite;
  async function task(s, action, input = {}) {
    await s.features.task(action, input);
    await s.manager.task;
    assert.equal(
      s.manager.job.phase,
      "complete",
      s.manager.job.message + "\n" + s.manager.job.logs,
    );
  }
  try {
    const version = (
      await admin.query(
        "SELECT version(),(SELECT extversion FROM pg_extension WHERE extname='vector') AS vector",
      )
    ).rows[0];
    assert.ok(version.vector);
    await assert.rejects(
      discoverPostgres({ ...connection, password: randomUUID() }),
      /password|sign in|authentication/i,
    );
    record("readable rejected login");
    async function service(mode) {
      const directory = path.join(root, mode),
        folder = path.join(directory, "images");
      await fs.mkdir(folder, { recursive: true });
      const manager = new BackendManager(
        path.join(directory, "settings"),
        () => {},
        {
          detectHardware: async () => ({
            vendor: "cpu",
            description: "Fixture CPU",
          }),
        },
      );
      await manager.init();
      const binned = [];
      const features = new Features(manager, {
        trash: async (file) => {
          const bin = path.join(directory, "bin");
          await fs.mkdir(bin, { recursive: true });
          const dest = path.join(
            bin,
            binned.length + "-" + path.basename(file),
          );
          await fs.rename(file, dest);
          binned.push(dest);
        },
      });
      await features.init();
      const input = {
        folder,
        modelId: "mobileclip2-s0",
        database:
          mode === "sqlite"
            ? { mode }
            : {
                mode,
                ...connection,
                database,
                createDatabase: true,
                createNewDatabase: true,
              },
      };
      await features.configureSetup(input);
      return { features, manager, folder, binned, input };
    }
    pg = await service("postgres");
    sqlite = await service("sqlite");
    record("new database creation, extension activation and metadata");
    const metadata = await pg.features.withDB((db) => db.libraryMetadata());
    assert.equal(metadata.folder, ".");
    assert.equal(metadata.modelId, "mobileclip2-s0");
    const discovered = await discoverPostgres(connection);
    assert.equal(
      discovered.find((item) => item.name === database).kind,
      "library",
    );
    assert.equal(
      discovered.find((item) => item.name === "postgres").kind,
      "other",
    );
    assert.equal(
      discovered.find((item) => item.name === database).modelId,
      "mobileclip2-s0",
    );
    await assert.rejects(
      pg.features.configureSetup({ ...pg.input, setupAttemptId: "different" }),
      /already exists/,
    );
    record("read-only discovery and duplicate database rejection");
    const angles = [0, 0.11, 0.31, 0.72, 1.35, 1.92, 2.61, 3.02],
      names = [
        "a.png",
        "b.png",
        "sub/雪_100%.png",
        "d.png",
        "e.png",
        "f.png",
        "g.png",
        "h.png",
      ];
    const scores = [1, 3, null, 7, 9, null, 4, null];
    const vectors = angles.map((angle) => {
      const v = Array(512).fill(0);
      v[0] = Math.cos(angle);
      v[1] = Math.sin(angle);
      return v;
    });
    for (const s of [pg, sqlite])
      for (let i = 0; i < names.length; i++) {
        const file = path.join(s.folder, ...names[i].split("/"));
        await fs.mkdir(path.dirname(file), { recursive: true });
        await sharp({
          create: {
            width: 32 + i,
            height: 20,
            channels: 3,
            background: { r: 30 * i, g: 80, b: 220 - 20 * i },
          },
        })
          .png()
          .toFile(file);
        await s.features.withDB((db) =>
          db.query(
            "INSERT INTO images(file_name,file_path,embedding,score,tags) VALUES(?,?,?,?,?)",
            [
              path.basename(file),
              names[i],
              db.vector(vectors[i]),
              scores[i],
              i % 2 ? "landscape" : "portrait",
            ],
          ),
        );
      }
    const inputFilters = [
      {},
      { query: "%" },
      { query: "_" },
      { query: "雪" },
      { query: "' OR 1=1 --" },
      { scoreMin: 3, scoreMax: 7, hideUnscored: true },
      { unscored: true },
      { ranking: "shortest_nearest" },
      { limit: 3, offset: 2, sort: "score" },
    ];
    for (const s of [pg, sqlite]) await task(s, "distances");
    for (const f of inputFilters) {
      const a = await pg.features.list(f),
        b = await sqlite.features.list(f);
      assert.equal(a.total, b.total);
      assert.deepEqual(
        a.items.map((i) => i.file_path),
        b.items.map((i) => i.file_path),
      );
    }
    record(
      "basic search, escaped text, filters, pagination and rankings match SQLite",
    );
    for (const filter of [
      {},
      { dissimilar: true },
      { similarityMin: 0.4 },
      { workflow: "path-finder", scoreMin: 2, scoreMax: 8 },
      { workflow: "path-finder", unscored: true },
    ]) {
      const a = await pg.features.similar({
          vector: vectors[0],
          limit: 8,
          ...filter,
        }),
        b = await sqlite.features.similar({
          vector: vectors[0],
          limit: 8,
          ...filter,
        });
      assert.equal(a.total, b.total);
      assert.deepEqual(
        a.items.map((i) => i.file_path),
        b.items.map((i) => i.file_path),
      );
      for (let i = 0; i < a.items.length; i++)
        assert.ok(
          Math.abs(a.items[i].similarity - b.items[i].similarity) < 1e-5,
        );
    }
    for (const s of [pg, sqlite]) await task(s, "predict");
    const a = await pg.features.list({ limit: 100 }),
      b = await sqlite.features.list({ limit: 100 });
    for (const row of a.items) {
      const peer = b.items.find((p) => p.file_path === row.file_path);
      for (const key of [
        "min_distance",
        "density",
        "predicted_score",
        "avg_dist2scored",
      ])
        if (row[key] != null)
          assert.ok(Math.abs(row[key] - peer[key]) < 1e-3, key);
    }
    assert.equal((await pg.features.stats()).total, 8);
    assert.equal((await pg.features.stats()).predicted, 3);
    record(
      "cosine search, Path Finder, distances, density, prediction and analytics",
    );
    const first = a.items.find((r) => r.file_path === "a.png"),
      second = a.items.find((r) => r.file_path === "b.png");
    await pg.features.score({ ids: [first.id, second.id], score: 10 });
    assert.equal((await pg.features.row(first.id)).score, 10);
    await assert.rejects(fs.access(path.join(pg.folder, "a.md")), {
      code: "ENOENT",
    });
    await fs.writeFile(
      path.join(pg.folder, "a.md"),
      "---\ntags: [favorite, archive]\n---\nKeep body\n",
    );
    await task(pg, "metadata");
    assert.equal((await pg.features.row(first.id)).score, 10);
    assert.equal((await pg.features.row(second.id)).score, null);
    record("bulk scoring and sidecar tag rules preserve missing sidecars");
    await assert.rejects(
      pg.features.withDB((db) =>
        db.transaction(async () => {
          await db.query("UPDATE images SET score=? WHERE id=?", [2, first.id]);
          throw new Error("rollback fixture");
        }),
      ),
      /rollback fixture/,
    );
    assert.equal((await pg.features.row(first.id)).score, 10);
    await assert.rejects(
      pg.features.withDB((db) =>
        db.query("UPDATE images SET embedding=? WHERE id=?", [
          "[1,2]",
          first.id,
        ]),
      ),
      /dimensions|dimension/,
    );
    record("transaction rollback and vector dimension enforcement");
    await pg.features.task("index");
    await pg.manager.task;
    assert.equal(pg.manager.job.phase, "complete", pg.manager.job.message);
    const plan = await pg.features.withDB((db) =>
      db.transaction(async () => {
        await db.query("SET LOCAL enable_seqscan=off");
        return db.query(
          "EXPLAIN (FORMAT JSON) SELECT id FROM images WHERE embedding IS NOT NULL ORDER BY embedding <=> ?::vector LIMIT 5",
          [db.vector(vectors[0])],
        );
      }),
    );
    assert.match(JSON.stringify(plan), /images_embedding_hnsw/);
    await fs.writeFile(
      path.join(output, "hnsw-plan.json"),
      JSON.stringify(plan, null, 2),
    );
    record(
      "HNSW creation and index-eligible cosine ordering (forced planner diagnostic)",
    );
    await task(pg, "batch", { count: 1, step: 1, ranking: "shortest_nearest" });
    assert.equal((await pg.features.stats()).total, 7);
    assert.ok(pg.binned.length >= 1);
    assert.equal(
      (await pg.features.withDB((db) => db.pathStatus())).valid,
      true,
    );
    record("batch deletion with fixture bin and portable neighbor paths");
    const before = await pg.features.withDB((db) => db.libraryMetadata());
    await assert.rejects(
      pg.features.add({
        ...pg.features.profile,
        modelId: "mobileclip2-l14",
        password: connection.password,
      }),
      /embedding model/,
    );
    assert.deepEqual(
      await pg.features.withDB((db) => db.libraryMetadata()),
      before,
    );
    record("incompatible model link rejected without database mutation");
    const profile = { ...pg.features.profile };
    await pg.features.removeProfile({ id: profile.id });
    assert.equal(
      (
        await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [
          database,
        ])
      ).rowCount,
      1,
    );
    await pg.features.add({ ...profile, password: connection.password });
    assert.equal((await pg.features.stats()).total, 7);
    const saved = await fs.readFile(
      path.join(pg.features.root, "profiles.json"),
      "utf8",
    );
    assert.ok(!saved.includes(connection.password));
    record(
      "remove keeps database, relink restores data, credentials remain session-only",
    );
    await assert.rejects(
      deleteLibraryDatabase(
        { ...profile, database: "postgres" },
        connection.password,
      ),
      /system databases/,
    );
    const held = new Pool({ ...connection, database });
    await held.query("SELECT 1");
    try {
      await assert.rejects(
        pg.features.removeProfile({
          id: pg.features.profile.id,
          deleteDatabase: true,
        }),
        /accessed by other users|being accessed/,
      );
    } finally {
      await held.end();
    }
    const remaining = await fs.readdir(pg.folder);
    await pg.features.removeProfile({
      id: pg.features.profile.id,
      deleteDatabase: true,
    });
    assert.equal(
      (
        await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [
          database,
        ])
      ).rowCount,
      0,
    );
    assert.deepEqual(await fs.readdir(pg.folder), remaining);
    record(
      "database deletion protects system databases/active clients and keeps library files",
    );
    await fs.writeFile(
      path.join(output, "result.json"),
      JSON.stringify(
        {
          passed: true,
          platform: process.platform,
          appRoot,
          database,
          version,
          checks: events,
          images: 8,
          limitations: [
            "Synthetic vectors; real model inference is tested separately",
            "HNSW eligibility forced for the tiny fixture; not a performance benchmark",
          ],
        },
        null,
        2,
      ),
    );
  } finally {
    await admin.end();
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
