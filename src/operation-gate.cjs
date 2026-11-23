const { AsyncLocalStorage } = require("node:async_hooks");
// Reserve foreground mutations across awaits (including native confirmation dialogs).
class OperationGate {
  constructor() {
    this.owner = null;
    this.context = new AsyncLocalStorage();
  }
  assertAvailable() {
    if (this.owner && this.context.getStore() !== this.owner)
      throw new Error(
        "Another action is still in progress. Wait for it to finish.",
      );
  }
  async run(work) {
    this.assertAvailable();
    if (this.owner) return work();
    const owner = {};
    this.owner = owner;
    try {
      return await this.context.run(owner, work);
    } finally {
      if (this.owner === owner) this.owner = null;
    }
  }
}
module.exports = { OperationGate };
