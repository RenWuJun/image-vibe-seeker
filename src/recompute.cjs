const os = require("node:os");
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const { vector } = require("./database.cjs");

// Bounded concurrency leaves capacity for the UI and other libraries. PostgreSQL
// runs the actual vector search on its server; SQLite uses CPU worker threads.
const workerCount = () =>
  Math.max(1, Math.min(4, os.availableParallelism() - 2));
const BATCH = 64;
const CACHE_BYTES = 512 * 1024 * 1024;
const updateSQL = `UPDATE images SET min_distance=?,density=?,${Array.from({ length: 10 }, (_, i) => `nearest_path_${i + 1}=?`).join(",")},affected=0 WHERE id=?`;

function metrics(id, near) {
  const sum = Array.from({ length: 5 }, (_, i) => near[i]?.dist ?? 1).reduce(
    (a, b) => a + b,
    0,
  );
  return [
    near[0]?.dist ?? 1,
    near.length ? 10 / (sum / 5 + 1e-6) : 0,
    ...Array.from({ length: 10 }, (_, i) => near[i]?.file_path ?? null),
    id,
  ];
}

async function parallelBatches(items, concurrency, check, work) {
  let next = 0,
    failure;
  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, Math.ceil(items.length / BATCH)) },
      async () => {
        try {
          while (!failure && next < items.length) {
            check();
            const batch = items.slice(next, (next += BATCH));
            await work(batch);
          }
        } catch (error) {
          failure ||= error;
        }
      },
    ),
  );
  // All in-flight work has settled before the caller closes its database.
  if (failure) throw failure;
}

async function postgres(db, targets, options, done) {
  // Each statement is an atomic batch, with no embedding round trips or
  // per-image commits. The direct cosine ORDER BY/LIMIT remains HNSW-eligible.
  const sql = `WITH calculated AS MATERIALIZED (
    SELECT target.id, nearest.paths, nearest.distances
    FROM images target
    CROSS JOIN LATERAL (
      SELECT array_agg(n.file_path ORDER BY n.dist,n.id) AS paths,
             array_agg(n.dist ORDER BY n.dist,n.id) AS distances
      FROM (
        SELECT candidate.id,candidate.file_path,
               candidate.embedding <=> target.embedding AS dist
        FROM images candidate
        WHERE candidate.embedding IS NOT NULL AND candidate.id<>target.id
        ORDER BY candidate.embedding <=> target.embedding ASC LIMIT 10
      ) n
    ) nearest
    WHERE target.id=ANY(?::integer[]) AND target.embedding IS NOT NULL
  ) UPDATE images image SET
    min_distance=COALESCE(c.distances[1],1),
    density=CASE WHEN c.distances IS NULL THEN 0 ELSE
      10.0 / ((COALESCE(c.distances[1],1)+COALESCE(c.distances[2],1)+
               COALESCE(c.distances[3],1)+COALESCE(c.distances[4],1)+
               COALESCE(c.distances[5],1))/5.0+0.000001) END,
    ${Array.from({ length: 10 }, (_, i) => `nearest_path_${i + 1}=c.paths[${i + 1}]`).join(",")},affected=0
    FROM calculated c WHERE image.id=c.id`;
  await parallelBatches(
    targets,
    options.workers,
    options.checkCancelled,
    async (batch) => {
      await db.query(sql, [batch.map((row) => row.id)]);
      done(batch.length);
    },
  );
}

// Large libraries that exceed the shared cache budget retain bounded memory.
// They still benefit from batched reads/writes and reduced progress traffic.
async function sqliteFallback(db, targets, options, done) {
  await parallelBatches(targets, 1, options.checkCancelled, async (batch) => {
    const rows = await db.query(
      `SELECT id,embedding FROM images WHERE id IN (${batch.map(() => "?").join(",")})`,
      batch.map((row) => row.id),
    );
    const updates = [];
    for (const row of rows) {
      options.checkCancelled();
      const embedding = db.vector(vector(row.embedding));
      const near = await db.query(
        "SELECT file_path,ivs_distance(embedding,?) AS dist FROM images WHERE embedding IS NOT NULL AND id!=? ORDER BY dist ASC LIMIT 10",
        [embedding, row.id],
      );
      updates.push(metrics(row.id, near));
    }
    options.checkCancelled();
    await db.batch(updateSQL, updates);
    done(batch.length);
  });
}

function request(worker, targets) {
  if (worker.recomputeFailure) return Promise.reject(worker.recomputeFailure);
  return new Promise((resolve, reject) => {
    const clean = () => {
      worker.off("message", message);
      worker.off("error", error);
      worker.off("exit", exit);
    };
    const message = (value) => {
      clean();
      value.error ? reject(new Error(value.error)) : resolve(value.results);
    };
    const error = (value) => {
      clean();
      reject(value);
    };
    const exit = () =>
      error(new Error("Distance worker exited before completing its batch."));
    worker.once("message", message);
    worker.once("error", error);
    worker.once("exit", exit);
    worker.postMessage(targets);
  });
}

async function sqlite(db, all, targets, options, done) {
  const first = (
    await db.query("SELECT embedding FROM images WHERE id=?", [all[0].id])
  )[0];
  const dimension = vector(first.embedding).length;
  const bytes = all.length * (dimension * 4 + 8);
  if (bytes > (options.cacheBytes ?? CACHE_BYTES))
    return sqliteFallback(db, targets, options, done);
  const vectors = new Float32Array(
    new SharedArrayBuffer(all.length * dimension * 4),
  );
  const norms = new Float64Array(new SharedArrayBuffer(all.length * 8));
  const positions = new Map(all.map((row, i) => [row.id, i]));
  for (let offset = 0; offset < all.length; offset += 500) {
    options.checkCancelled();
    const chunk = all.slice(offset, offset + 500);
    const rows = await db.query(
      `SELECT id,embedding FROM images WHERE id IN (${chunk.map(() => "?").join(",")})`,
      chunk.map((row) => row.id),
    );
    for (const row of rows) {
      const values = vector(row.embedding),
        position = positions.get(row.id);
      if (values.length !== dimension)
        throw new Error("Embedding dimensions do not match.");
      if (values.some((value) => !Number.isFinite(value)))
        throw new Error("Invalid embedding values.");
      vectors.set(values, position * dimension);
      norms[position] = values.reduce((sum, value) => sum + value * value, 0);
    }
  }
  const stopped = new Int32Array(new SharedArrayBuffer(4));
  const workers = [];
  let next = 0,
    failure;
  // Cancellation reaches workers even while they are in their CPU loops.
  const timer = setInterval(() => {
    try {
      options.checkCancelled();
    } catch (error) {
      failure ||= error;
      Atomics.store(stopped, 0, 1);
    }
  }, 50);
  try {
    await Promise.all(
      Array.from(
        {
          length: Math.min(options.workers, Math.ceil(targets.length / BATCH)),
        },
        async () => {
          try {
            const worker = new Worker(
              path.join(__dirname, "recompute-worker.cjs"),
              {
                workerData: {
                  vectors: vectors.buffer,
                  norms: norms.buffer,
                  stopped: stopped.buffer,
                  dimension,
                  count: all.length,
                },
              },
            );
            // Remember failures between requests too, so a worker that exits
            // while its previous batch is being saved cannot leave a later
            // request waiting forever. Active requests also have listeners.
            worker.on("error", (error) => {
              worker.recomputeFailure = error;
            });
            worker.on("exit", () => {
              worker.recomputeFailure ||= new Error(
                "Distance worker exited before completing its batch.",
              );
            });
            workers.push(worker);
            while (!failure && next < targets.length) {
              options.checkCancelled();
              const batch = targets.slice(next, (next += BATCH));
              const results = await request(
                worker,
                batch.map((row) => positions.get(row.id)),
              );
              options.checkCancelled();
              if (failure) break;
              await db.batch(
                updateSQL,
                results.map((result) =>
                  metrics(
                    all[result.target].id,
                    result.indices.map((index, i) => ({
                      file_path: all[index].file_path,
                      dist: result.distances[i],
                    })),
                  ),
                ),
              );
              done(batch.length);
            }
          } catch (error) {
            failure ||= error;
            Atomics.store(stopped, 0, 1);
          }
        },
      ),
    );
    if (failure) throw failure;
  } finally {
    clearInterval(timer);
    Atomics.store(stopped, 0, 1);
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}

async function recompute(
  db,
  {
    ids = null,
    checkCancelled = () => {},
    onProgress = () => {},
    workers = workerCount(),
    cacheBytes,
  } = {},
) {
  checkCancelled();
  const all = await db.query(
    `SELECT id${db.sqlite ? ",file_path" : ""} FROM images WHERE embedding IS NOT NULL ORDER BY id`,
  );
  const selected = ids == null ? null : new Set(ids.map(Number));
  const targets = selected ? all.filter((row) => selected.has(row.id)) : all;
  let completed = 0,
    lastProgress = performance.now();
  onProgress(0, targets.length);
  const done = (count) => {
    completed += count;
    if (performance.now() - lastProgress >= 100 && completed < targets.length) {
      onProgress(completed, targets.length);
      lastProgress = performance.now();
    }
  };
  const options = {
    workers: Math.max(1, Math.min(4, workers)),
    checkCancelled,
    cacheBytes,
  };
  if (targets.length) {
    if (db.sqlite) await sqlite(db, all, targets, options, done);
    else await postgres(db, targets, options, done);
  }
  checkCancelled();
  onProgress(completed, targets.length);
}
module.exports = { recompute, workerCount };
