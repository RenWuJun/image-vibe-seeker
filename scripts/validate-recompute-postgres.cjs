// Isolated PostgreSQL/pgvector SQL validation. No application profiles are read.
// --pglite <temporary-node_modules-root> <baseline-features.cjs> <report-dir>
const fs = require("node:fs/promises"),
  path = require("node:path"),
  Module = require("node:module"),
  assert = require("node:assert/strict");
const { Database } = require("../src/database.cjs");
const { recompute } = require("../src/recompute.cjs");
(async () => {
  assert.equal(process.argv[2], "--pglite");
  const modules = path.resolve(process.argv[3]),
    output = path.resolve(process.argv[5]);
  await fs.mkdir(output, { recursive: true });
  const { PGlite } = require(path.join(modules, "@electric-sql/pglite"));
  const { vector } = require(
    path.join(modules, "@electric-sql/pglite-pgvector"),
  );
  const pg = new PGlite({ extensions: { vector } });
  const db = Object.create(Database.prototype);
  db.sqlite = false;
  db.connection = { query: (...args) => pg.query(...args) };
  const filename = path.resolve(__dirname, "../src/benchmark-baseline.cjs");
  const baseline = new Module(filename, module);
  baseline.filename = filename;
  baseline.paths = Module._nodeModulePaths(path.dirname(filename));
  baseline._compile(await fs.readFile(process.argv[4], "utf8"), filename);
  const baselineRun = () =>
    baseline.exports.Features.prototype.recompute.call({
      profile: {},
      save: async () => {},
      withDB: (fn) => fn(db),
      manager: { checkCancelled() {}, progress() {} },
    });
  try {
    await db.init(16);
    const version = (
      await db.query(
        "SELECT version(),(SELECT extversion FROM pg_extension WHERE extname='vector') AS vector",
      )
    )[0];
    let seed = 42;
    const random = () =>
      (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5;
    await pg.exec("BEGIN");
    for (let i = 1; i <= 192; i++)
      await db.query(
        "INSERT INTO images(id,file_path,embedding) VALUES(?,?,?)",
        [i, `image-${i}.png`, db.vector(Array.from({ length: 16 }, random))],
      );
    await db.query("INSERT INTO images(id,file_path) VALUES(?,?)", [
      193,
      "null-vector.png",
    ]);
    await pg.exec("COMMIT");
    const columns = `id,min_distance,density,${Array.from({ length: 10 }, (_, i) => `nearest_path_${i + 1}`).join(",")},affected`;
    await baselineRun();
    const expected = await db.query(
      `SELECT ${columns} FROM images ORDER BY id`,
    );
    await db.query(
      "UPDATE images SET min_distance=NULL,density=NULL,affected=1 WHERE embedding IS NOT NULL",
    );
    let batchSQL, batchValues;
    const query = db.query.bind(db);
    let calls = 0;
    db.query = async (sql, values) => {
      calls++;
      if (sql.startsWith("WITH calculated")) {
        batchSQL = sql;
        batchValues = values;
      }
      return query(sql, values);
    };
    await recompute(db, { workers: 3 });
    const recalculationCalls = calls;
    db.query = query;
    assert.deepEqual(
      await db.query(`SELECT ${columns} FROM images ORDER BY id`),
      expected,
    );
    await db.query(
      "UPDATE images SET min_distance=NULL,density=NULL WHERE embedding IS NOT NULL",
    );
    await recompute(db, { ids: [1, 5, 191] });
    const partial = await db.query(`SELECT ${columns} FROM images ORDER BY id`);
    for (const row of partial) {
      if ([1, 5, 191].includes(row.id))
        assert.deepEqual(
          row,
          expected.find((x) => x.id === row.id),
        );
      else assert.equal(row.min_distance, null);
    }
    await db.query(
      "CREATE INDEX images_embedding_hnsw ON images USING hnsw (embedding vector_cosine_ops)",
    );
    await db.query("ANALYZE images");
    await db.query("SET enable_seqscan=off");
    const plan = await db.query(
      "EXPLAIN (FORMAT JSON) " + batchSQL,
      batchValues,
    );
    assert.ok(JSON.stringify(plan).includes("images_embedding_hnsw"));
    await db.query("SET enable_seqscan=on");
    await fs.writeFile(
      path.join(output, "postgres-hnsw-plan.json"),
      JSON.stringify(plan, null, 2) + "\n",
    );
    // A batch's writes must roll back together when one target update fails.
    await db.query("UPDATE images SET affected=1 WHERE embedding IS NOT NULL");
    await pg.exec(
      "CREATE FUNCTION reject_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id=3 THEN RAISE EXCEPTION 'fixture update failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_fixture BEFORE UPDATE ON images FOR EACH ROW EXECUTE FUNCTION reject_fixture();",
    );
    await assert.rejects(
      recompute(db, { ids: [1, 2, 3], workers: 1 }),
      /fixture update failure/,
    );
    assert.equal(
      Number(
        (await db.query("SELECT count(*) AS n FROM images WHERE affected=0"))[0]
          .n,
      ),
      0,
    );
    await pg.exec(
      "DROP TRIGGER reject_fixture ON images; DROP FUNCTION reject_fixture();",
    );
    await db.query("TRUNCATE images");
    await recompute(db);
    await db.query("INSERT INTO images(id,file_path,embedding) VALUES(?,?,?)", [
      1,
      "single.png",
      db.vector(Array(16).fill(1)),
    ]);
    await recompute(db);
    const single = (
      await db.query("SELECT min_distance,density,nearest_path_1 FROM images")
    )[0];
    assert.deepEqual(single, {
      min_distance: 1,
      density: 0,
      nearest_path_1: null,
    });
    const report = {
      passed: true,
      runtime:
        "PGlite 0.5.17 + pgvector extension 0.0.18 (PostgreSQL WASM, not native Ubuntu)",
      version,
      images: 192,
      recalculationCalls,
      checks: [
        "all metric values and ten neighbor paths match old implementation",
        "partial recalculation",
        "null embeddings excluded",
        "HNSW-eligible lateral query (diagnostic seqscan disabled)",
        "atomic rollback on batch write failure",
        "empty/single-image defaults",
      ],
      limitations: [
        "single-session WASM cannot measure native PostgreSQL concurrency or speed",
        "Ubuntu SSH refused connection; no native server run",
      ],
    };
    await fs.writeFile(
      path.join(output, "postgres-validation.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await pg.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
