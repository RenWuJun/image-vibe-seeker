const test = require("node:test"),
  assert = require("node:assert/strict");
const { OperationGate } = require("../src/operation-gate.cjs");
test("pending confirmation reserves mutations until completion, while nested operations remain valid", async () => {
  const gate = new OperationGate();
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const first = gate.run(async () => {
    await pending;
    await gate.run(async () => gate.assertAvailable());
  });
  await assert.rejects(
    gate.run(async () => {}),
    /Another action/,
  );
  assert.throws(() => gate.assertAvailable(), /Another action/);
  release();
  await first;
  await gate.run(async () => {});
});
test("a failed operation releases its reservation", async () => {
  const gate = new OperationGate();
  await assert.rejects(
    gate.run(async () => {
      throw new Error("test failure");
    }),
    /test failure/,
  );
  await gate.run(async () => gate.assertAvailable());
});
