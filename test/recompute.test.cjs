const test = require("node:test");
const assert = require("node:assert/strict");
const { Database, distance, vector } = require("../src/database.cjs");
const { recompute } = require("../src/recompute.cjs");

async function fixture(t, count = 150) {
  const db = new Database({ mode: "sqlite", database: ":memory:" });
  t.after(() => db.close());
  await db.init(16);
  let seed = 42;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5;
  const rows = Array.from({ length: count }, (_, i) => {
    const values =
      i < 3
        ? Array(16).fill(i === 2 ? -1 : i)
        : Array.from({ length: 16 }, random);
    return [i + 1, `folder/${i}.png`, db.vector(values)];
  });
  // Include a duplicate/tied vector and exclude a NULL vector from the search.
  if (count > 3) rows[3][2] = rows[1][2];
  await db.batch(
    "INSERT INTO images(id,file_path,embedding) VALUES(?,?,?)",
    rows,
  );
  await db.query("INSERT INTO images(id,file_path) VALUES(?,?)", [
    count + 1,
    "not-embedded.png",
  ]);
  return db;
}

async function assertExact(db, ids = null) {
  const rows = await db.query(
    "SELECT * FROM images WHERE embedding IS NOT NULL ORDER BY id",
  );
  for (const row of rows) {
    if (ids && !ids.includes(row.id)) {
      assert.equal(row.min_distance, null);
      continue;
    }
    const near = rows
      .filter((other) => other.id !== row.id)
      .map((other) => ({
        ...other,
        dist: distance(vector(row.embedding), vector(other.embedding)),
      }))
      .sort((a, b) => a.dist - b.dist || a.id - b.id)
      .slice(0, 10);
    assert.equal(row.min_distance, near[0]?.dist ?? 1);
    const sum = Array.from({ length: 5 }, (_, i) => near[i]?.dist ?? 1).reduce(
      (a, b) => a + b,
      0,
    );
    assert.equal(row.density, near.length ? 10 / (sum / 5 + 1e-6) : 0);
    for (let i = 0; i < 10; i++)
      assert.equal(row[`nearest_path_${i + 1}`], near[i]?.file_path ?? null);
    assert.equal(row.affected, 0);
  }
}

test("parallel SQLite metrics match the exact reference, including ties, zeros and null embeddings", async (t) => {
  const db = await fixture(t);
  const progress = [];
  await recompute(db, {
    workers: 3,
    onProgress: (...counts) => progress.push(counts),
  });
  await assertExact(db);
  assert.deepEqual(progress.at(-1), [150, 150]);
  assert.ok(progress.length < 150);
  assert.equal(
    (
      await db.query("SELECT min_distance FROM images WHERE embedding IS NULL")
    )[0].min_distance,
    null,
  );
});

test("partial recalculation searches the whole library but updates only selected IDs", async (t) => {
  const db = await fixture(t);
  await recompute(db, { ids: [1, "10", 1, 999999], workers: 2 });
  await assertExact(db, [1, 10]);
  await recompute(db, { ids: [] });
  await assertExact(db, [1, 10]);
});

test("bounded-memory SQLite fallback preserves exact metrics and padding", async (t) => {
  const db = await fixture(t, 3);
  await recompute(db, { cacheBytes: 0 });
  await assertExact(db);
});

test("empty and single-image libraries have the original metric defaults", async (t) => {
  for (const count of [0, 1]) {
    const db = await fixture(t, count);
    await recompute(db);
    await assertExact(db);
  }
});

test("batch writes are atomic and recover after failure", async (t) => {
  const db = await fixture(t, 1);
  await assert.rejects(
    db.batch("INSERT INTO images(id,file_path) VALUES(?,?)", [
      [10, "new.png"],
      [1, "duplicate.png"],
    ]),
    /UNIQUE/,
  );
  assert.deepEqual(await db.query("SELECT id FROM images WHERE id=10"), []);
  await db.batch("UPDATE images SET score=? WHERE id=?", [[5, 1]]);
  assert.equal(
    (await db.query("SELECT score FROM images WHERE id=1"))[0].score,
    5,
  );
});

test("corrupt dimensions fail before any metric updates", async (t) => {
  const db = await fixture(t);
  await db.query("UPDATE images SET embedding=? WHERE id=100", [
    db.vector([1, 2]),
  ]);
  await assert.rejects(recompute(db), /dimensions/);
  assert.equal(
    (
      await db.query(
        "SELECT count(*) AS n FROM images WHERE min_distance IS NOT NULL",
      )
    )[0].n,
    0,
  );
});

test("cancellation during CPU work stops workers and leaves the database usable", async (t) => {
  const db = await fixture(t, 700);
  let cancelled = false,
    started = false;
  const query = db.query.bind(db);
  db.query = async (...args) => {
    const result = await query(...args);
    if (!started && args[0].startsWith("SELECT id,embedding")) {
      started = true;
      setTimeout(() => {
        cancelled = true;
      }, 30);
    }
    return result;
  };
  await assert.rejects(
    recompute(db, {
      checkCancelled() {
        if (cancelled) throw new Error("Cancelled fixture");
      },
    }),
    /Cancelled/,
  );
  await db.query("SELECT 1");
  assert.equal((await db.query("SELECT count(*) AS n FROM images"))[0].n, 701);
});

test("PostgreSQL batches run concurrently, settle failures and never write individual rows", async () => {
  let active = 0,
    peak = 0,
    calls = 0;
  const db = {
    sqlite: false,
    async query(sql, values) {
      if (sql.startsWith("SELECT id"))
        return Array.from({ length: 1000 }, (_, i) => ({ id: i + 1 }));
      assert.ok(sql.includes("CROSS JOIN LATERAL"));
      assert.ok(
        sql.includes(
          "ORDER BY candidate.embedding <=> target.embedding ASC LIMIT 10",
        ),
      );
      assert.equal(values.length, 1);
      assert.ok(values[0].length <= 64);
      active++;
      peak = Math.max(peak, active);
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
    },
  };
  await recompute(db, { workers: 3 });
  assert.equal(peak, 3);
  assert.equal(calls, 16);
  assert.equal(active, 0);
  const query = db.query.bind(db);
  db.query = async (sql, values) => {
    const result = await query(sql, values);
    if (values?.[0][0] === 1) throw new Error("batch failure");
    return result;
  };
  await assert.rejects(recompute(db, { workers: 3 }), /batch failure/);
  assert.equal(active, 0);
});
