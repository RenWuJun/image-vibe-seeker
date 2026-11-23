const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const { BackendManager } = require("../src/backend-manager.cjs");
const { TaskHistory } = require("../src/task-history.cjs");
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ivs-tasks-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manager = new BackendManager(root, () => {}, {
    platform: "darwin",
    arch: "arm64",
  });
  await manager.init();
  return { root, manager };
}
test("finished, failed and stopped tasks persist, while dismissal never removes the running task", async (t) => {
  const { root, manager } = await fixture(t);
  manager.start("model", async () => {}, {targetName:"Example model"});
  await manager.task;
  const first = manager.job.id;
    assert.equal(manager.snapshot().tasks[0].targetName,"Example model");
  manager.start("query", async () => {
    throw new Error("Query failed");
  });
  await manager.task;
  assert.equal(manager.snapshot().tasks[0].phase, "error");
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  manager.start("sync", async () => {
    manager.progress("embedding", "Working", { completed: 3, total: 10 });
    await gate;
    manager.checkCancelled();
  });
  while (manager.job.phase === "starting")
    await new Promise((resolve) => setTimeout(resolve, 5));
  const running = manager.job.id;
  await manager.dismissTask(running);
  assert.equal(manager.snapshot().tasks.length, 3);
  await manager.dismissTask(first);
  assert.equal(manager.snapshot().tasks.length, 2);
  await manager.dismissTask();
  assert.deepEqual(
    manager.snapshot().tasks.map((task) => task.id),
    [running],
  );
  manager.cancel(first);
  assert.equal(
    manager.job.cancelled,
    false,
    "stale stop must not cancel another task",
  );
  manager.cancel(running);
  assert.equal(manager.job.cancelled, true);
  release();
  await manager.task;
  assert.equal(manager.job.phase, "cancelled");
  assert.equal(manager.snapshot().tasks[0].completed, 3);
  const restored = new BackendManager(root, () => {}, {
    platform: "darwin",
    arch: "arm64",
  });
  await restored.init();
  assert.equal(restored.snapshot().tasks[0].id, running);
  assert.equal(restored.snapshot().tasks[0].running, false);
  await restored.dismissTask();
  await restored.init();
  assert.deepEqual(
    restored.snapshot().tasks,
    [],
    "last-task must not resurrect dismissed notifications",
  );
});
test("interrupted tasks recover after restart without claiming success or resuming work", async (t) => {
  const { root } = await fixture(t);
  const history = new TaskHistory(root);
  history.add({
    id: "running",
    kind: "sync",
    running: true,
    phase: "embedding",
    completed: 2,
    total: 7,
    startedAt: 1,
    logs: "private diagnostic",
  });
  await history.save();
  const restored = new TaskHistory(root);
  await restored.init();
  assert.equal(restored.items[0].phase, "interrupted");
  assert.equal(restored.items[0].running, false);
  assert.equal(restored.items[0].total, 7);
  assert.equal("logs" in restored.snapshot()[0], false);
});
test("history bounds completed entries, retains current task and resets counts between stages", async (t) => {
  const { manager } = await fixture(t);
  for (let i = 0; i < 105; i++)
    manager.history.add({
      id: String(i),
      kind: "score",
      running: false,
      phase: "complete",
    });
  assert.equal(manager.history.items.length, 100);
  manager.start("setup", async () => {
    manager.progress("embedding", "Embedding", { completed: 10, total: 10 });
    manager.progress("importing", "Importing");
    assert.equal(manager.job.total, 0);
    manager.progress("distances", "Distances", { completed: 2, total: 2 });
  });
  await manager.task;
  assert.equal(manager.snapshot().tasks.length, 100);
  assert.equal(manager.snapshot().tasks[0].total, 2);
  assert.equal(manager.snapshot().tasks[0].phase, "complete");
});
test("stopping during initial history persistence prevents work from starting", async (t) => {
  const { manager } = await fixture(t);
  let release,
    ran = false;
  const saved = manager.history.save.bind(manager.history);
  let first = true;
  manager.history.save = async (...args) => {
    if (first) {
      first = false;
      await new Promise((resolve) => (release = resolve));
    }
    return saved(...args);
  };
  manager.start("score", async () => {
    ran = true;
  });
  manager.cancel(manager.job.id);
  release();
  await manager.task;
  assert.equal(ran, false);
  assert.equal(manager.job.phase, "cancelled");
});
test("clearing notifications during completion cannot persist a completed task as still running", async (t) => {
  const { manager, root } = await fixture(t);
  const original = manager.history.save.bind(manager.history);
  let duringCompletion;
  manager.history.save = async (id) => {
    const write = original(id);
    if (id) duringCompletion = manager.dismissTask();
    return write;
  };
  manager.start("score", async () => {});
  await manager.task;
  await duringCompletion;
  const restored = new TaskHistory(root);
  await restored.init();
  assert.equal(restored.items[0].phase, "complete");
  assert.equal(restored.items[0].running, false);
});

test("warning acknowledgement persists and never acknowledges a later unseen issue", async (t) => {
  const { manager, root } = await fixture(t);
  const warning = await manager.reportIssue("sync-failures", "Some files failed", {details:"bad.png: unreadable"});
  const later = await manager.reportIssue("sync-failures", "Another failure", {severity:"error"});
  assert.equal(warning.running, false);
  assert.equal(warning.readAt, undefined);
  await manager.acknowledgeTasks([warning.id]);
  const restored = new TaskHistory(root);
  await restored.init();
  const read = restored.items.find(item => item.id === warning.id);
  assert.ok(read.readAt);
  assert.equal(read.phase, "warning");
  assert.equal(read.details, "bad.png: unreadable");
  assert.equal(restored.items.find(item => item.id === later.id).readAt, undefined);
  await assert.rejects(manager.acknowledgeTasks("all"), /Invalid/);
});
