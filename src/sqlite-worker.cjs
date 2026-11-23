const { parentPort, workerData } = require("node:worker_threads");
const { Database } = require("./database.cjs");
const db = new Database(workerData.profile, undefined, workerData.options);
// Serialize requests on this connection, including transaction boundaries.
let queue = Promise.resolve();
parentPort.on("message", ({ id, action, sql, values, rows }) => {
  queue = queue.then(async () => {
    try {
      const result =
        action === "close"
          ? await db.close()
          : action === "batch"
            ? await db.batch(sql, rows)
            : await db.query(sql, values);
      parentPort.postMessage({ id, result });
    } catch (error) {
      parentPort.postMessage({ id, error: error.message });
    }
  });
});
