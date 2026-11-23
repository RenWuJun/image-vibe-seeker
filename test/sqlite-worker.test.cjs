const test = require("node:test");
const assert = require("node:assert/strict");
const { Database } = require("../src/database.cjs");

test("SQLite work leaves the main event loop responsive and preserves transactions", async (t) => {
  const db = new Database({ mode: "sqlite", database: ":memory:" });
  t.after(() => db.close());
  await db.query("CREATE TABLE sample (value INTEGER)");
  await db.query("INSERT INTO sample VALUES (?)", [1]);
  await assert.rejects(
    db.transaction(async () => {
      await db.query("UPDATE sample SET value=?", [2]);
      throw new Error("rollback fixture");
    }),
    /rollback fixture/,
  );
  assert.equal((await db.query("SELECT value FROM sample"))[0].value, 1);
  let completed = false;
  const query = db
    .query(
      "WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<1000000) SELECT sum(x) AS total FROM n",
    )
    .then((rows) => {
      completed = true;
      return rows;
    });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(
    completed,
    false,
    "The timer should execute while SQLite is computing",
  );
  assert.equal((await query)[0].total, 500000500000);
  await assert.rejects(
    db.query("SELECT * FROM missing_table"),
    /no such table/,
  );
  assert.equal((await db.query("SELECT value FROM sample"))[0].value, 1);
});

test("SQLite worker startup failures reject requests instead of hanging", async () => {
  const db = new Database(
    { mode: "sqlite", database: "/nonexistent-ivs-directory/db.sqlite" },
    {},
    { readOnly: true },
  );
  await assert.rejects(db.query("SELECT 1"), /unable to open/);
  await assert.rejects(db.close());
});

test("direct blob distance matches decoded vectors, including unaligned views", () => {
  const { blobDistance, distance, vector } = require("../src/database.cjs");
  let seed = 42;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  function blob(values) {
    const data = Buffer.from(Float32Array.from(values).buffer);
    const padded = Buffer.alloc(data.length + 1);
    data.copy(padded, 1);
    return padded.subarray(1);
  }
  for (const dimension of [0, 1, 2, 512, 768, 1024]) {
    for (let i = 0; i < 10; i++) {
      const a = blob(Array.from({ length: dimension }, random));
      const b = blob(Array.from({ length: dimension }, random));
      assert.equal(blobDistance(a, b), distance(vector(a), vector(b)));
      assert.equal(blobDistance(a, a), distance(vector(a), vector(a)));
    }
  }
  assert.equal(blobDistance(blob([0, 0]), blob([1, 2])), 1);
  assert.equal(blobDistance(blob([1, 0]), blob([-1, 0])), 2);
  assert.equal(blobDistance(null, blob([1])), null);
  assert.equal(blobDistance("[1,0]", blob([0,1])), 1);
  assert.throws(
    () => blobDistance(Buffer.alloc(3), Buffer.alloc(4)),
    /Invalid embedding bytes/,
  );
  assert.throws(() => blobDistance(blob([1]), blob([1, 2])), /dimensions/);
});
