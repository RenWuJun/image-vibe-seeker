// Synthetic database benchmark. Never opens configured libraries or image files.
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { performance, monitorEventLoopDelay } = require("node:perf_hooks");
const { DatabaseSync } = require("node:sqlite");
const { Features } = require("../src/features.cjs");
const { Database } = require("../src/database.cjs");
const sizes = (process.env.IVS_BENCH_SIZES || "1000,10000")
  .split(",")
  .map(Number);
if (sizes.some((n) => !Number.isInteger(n) || n < 10 || n > 100000))
  throw new Error("Use fixture sizes from 10 to 100000.");
const dimension = 512;
let seed = 42;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296 - 0.5;
}
async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ivs-benchmark-"));
  try {
    console.log(
      JSON.stringify({
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        dimension,
        synthetic: true,
      }),
    );
    for (const size of sizes) {
      const folder = path.join(root, String(size));
      await fs.mkdir(folder);
      const file = path.join(folder, "fixture.sqlite");
      const profile = {
        id: String(size),
        mode: "sqlite",
        database: file,
        folder,
        modelId: "mobileclip2-s0",
      };
      const db = new Database(profile);
      await db.init(dimension);
      await db.close();
      const fixture = new DatabaseSync(file);
      const insert = fixture.prepare(
        "INSERT INTO images(file_name,file_path,embedding,score,min_distance,predicted_score) VALUES(?,?,?,?,?,?)",
      );
      fixture.exec("BEGIN");
      for (let i = 0; i < size; i++) {
        const vector = Float32Array.from({ length: dimension }, random);
        insert.run(
          `image-${i}.jpg`,
          path.join(folder, `image-${i}.jpg`),
          Buffer.from(vector.buffer),
          i % 3 === 0 ? i % 11 : null,
          (i % 1000) / 1000,
          i % 4 === 0 ? 5 : null,
        );
      }
      fixture.exec("COMMIT");
      fixture.close();
      const manager = {
        root,
        state: { folder, modelId: "mobileclip2-s0" },
        assertIdle() {},
        checkCancelled() {},
        progress() {},
        save: async () => {},
        emit() {},
      };
      const service = new Features(manager);
      await fs.mkdir(service.root, { recursive: true });
      service.settings.profiles = [profile];
      service.settings.active = profile.id;
      async function measure(name, work, repeats = 3) {
        const elapsed = [],
          lag = [];
        for (let i = 0; i < repeats; i++) {
          const delay = monitorEventLoopDelay({ resolution: 10 });
          delay.enable();
          await new Promise((r) => setTimeout(r, 20));
          const start = performance.now();
          await work();
          elapsed.push(performance.now() - start);
          await new Promise((r) => setTimeout(r, 20));
          delay.disable();
          lag.push(delay.max / 1e6);
        }
        elapsed.sort((a, b) => a - b);
        console.log(
          JSON.stringify({
            size,
            operation: name,
            medianMs: +elapsed[Math.floor(elapsed.length / 2)].toFixed(1),
            maxEventLoopDelayMs: +Math.max(...lag).toFixed(1),
            runs: repeats,
          }),
        );
      }
      await measure("home-statistics", () => service.stats());
      await measure("leaderboard", () =>
        service.list({ sort: "score", desc: true, limit: 50 }),
      );
      await measure("similarity-top20", () =>
        service.similar({ id: 1, limit: 20 }),
      );
      // Sample 10 target images against the entire fixture, not a full-library recompute.
      await measure(
        "recompute-10-targets",
        () => service.recompute(Array.from({ length: 10 }, (_, i) => i + 1)),
        1,
      );
      if (size <= 1000) await measure("recompute-full", () => service.recompute(), 1);
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
