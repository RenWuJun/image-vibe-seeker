// Disposable synthetic comparison against the pre-fix recompute method.
// Usage: node scripts/benchmark-recompute.cjs <saved-features-before.cjs> <report-dir>
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const assert = require("node:assert/strict");
const { Database } = require("../src/database.cjs");
const { recompute, workerCount } = require("../src/recompute.cjs");
(async () => {
  assert.ok(process.argv[2] && process.argv[3]);
  const output = path.resolve(process.argv[3]);
  await fs.mkdir(output, { recursive: true });
  const filename = path.resolve(__dirname, "../src/benchmark-baseline.cjs");
  const baseline = new Module(filename, module);
  baseline.filename = filename;
  baseline.paths = Module._nodeModulePaths(path.dirname(filename));
  baseline._compile(await fs.readFile(process.argv[2], "utf8"), filename);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ivs-recompute-bench-"));
  const results = [];
  try {
    for (const [size, selected] of [
      [1000, null],
      [3000, 256],
    ]) {
      const db = new Database({
        mode: "sqlite",
        database: path.join(root, `${size}.sqlite`),
      });
      try {
        await db.init(512);
        let seed = 42;
        const random = () =>
          (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 -
          0.5;
        for (let i = 0; i < size; i += 250)
          await db.batch(
            "INSERT INTO images(id,file_path,embedding) VALUES(?,?,?)",
            Array.from({ length: Math.min(250, size - i) }, (_, j) => [
              i + j + 1,
              `image-${i + j}.png`,
              db.vector(Array.from({ length: 512 }, random)),
            ]),
          );
        const ids = selected
          ? Array.from({ length: selected }, (_, i) => i + 1)
          : null;
        const timings = {};
        let reference;
        for (const implementation of ["before", "after", "after", "before"]) {
          await db.query("UPDATE images SET min_distance=NULL,density=NULL");
          let progress = 0,
            queries = 0,
            batches = 0;
          const query = db.query.bind(db),
            batch = db.batch.bind(db);
          db.query = async (...args) => {
            queries++;
            return query(...args);
          };
          db.batch = async (...args) => {
            batches++;
            return batch(...args);
          };
          const start = performance.now();
          if (implementation === "before")
            await baseline.exports.Features.prototype.recompute.call(
              {
                profile: {},
                save: async () => {},
                withDB: (fn) => fn(db),
                manager: {
                  checkCancelled() {},
                  progress() {
                    progress++;
                  },
                },
              },
              ids,
            );
          else
            await recompute(db, {
              ids,
              onProgress() {
                progress++;
              },
            });
          const ms = performance.now() - start;
          db.query = query;
          db.batch = batch;
          const values = await db.query(
            `SELECT id,min_distance,density,${Array.from({ length: 10 }, (_, i) => `nearest_path_${i + 1}`).join(",")} FROM images ORDER BY id`,
          );
          if (reference) assert.deepEqual(values, reference);
          else reference = values;
          (timings[implementation] ||= []).push({
            ms,
            queries,
            batches,
            progress,
          });
          console.log(
            JSON.stringify({
              size,
              selected,
              implementation,
              ms,
              queries,
              batches,
              progress,
            }),
          );
        }
        results.push({
          size,
          dimension: 512,
          targets: selected || size,
          exactResultEquality: true,
          timings,
        });
      } finally {
        await db.close();
      }
    }
    await fs.writeFile(
      path.join(output, "sqlite-benchmark.json"),
      JSON.stringify(
        {
          platform: process.platform,
          arch: process.arch,
          node: process.version,
          workers: workerCount(),
          synthetic: true,
          results,
        },
        null,
        2,
      ) + "\n",
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
