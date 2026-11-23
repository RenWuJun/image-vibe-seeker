const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const terminal = new Set(["complete", "error", "warning", "cancelled", "interrupted"]);
const isAlert = (item) => ["error", "warning"].includes(item.severity) || ["error", "warning", "interrupted"].includes(item.phase);
const fields = [
  "id",
  "kind",
  "libraryName",
  "targetName",
  "libraryId",
  "profileId",
  "running",
  "cancelled",
  "phase",
  "message",
  "messageI18n",
  "completed",
  "total",
  "startedAt",
  "finishedAt",
  "severity",
  "readAt",
  "parentTaskId",
  "details",
  "action",
];
function entry(job) {
  const result = Object.fromEntries(
    fields
      .filter((key) => job[key] !== undefined)
      .map((key) => [key, job[key]]),
  );
  if (job.logs && !result.details) result.details = job.logs;
  return result;
}
class TaskHistory {
  constructor(root) {
    this.file = path.join(root, "tasks.json");
    this.items = [];
    this.writes = Promise.resolve();
  }
  async init(previous) {
    try {
      const saved = JSON.parse(await fs.readFile(this.file, "utf8"));
      if (!Array.isArray(saved)) throw new Error("Invalid task history");
      this.items = saved
        .filter(
          (item) =>
            item &&
            typeof item.id === "string" &&
            typeof item.kind === "string",
        )
        .map(entry);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      if (previous?.kind)
        this.items = [
          {
            ...entry(previous),
            id: previous.id || randomUUID(),
            startedAt: previous.startedAt || Date.now(),
          },
        ];
    }
    for (const item of this.items) {
      if (item.running || !terminal.has(item.phase)) {
        Object.assign(item, {
          running: false,
          phase: "interrupted",
          finishedAt: Date.now(),
          message: "Interrupted when the app closed.",
          messageI18n: {
            i18nKey: "Interrupted when the app closed.",
            params: {},
          },
        });
      }
    }
    this.trim();
    await this.save();
  }
  trim() {
    let finished = 0;
    this.items = this.items.filter((item) => item.running || ++finished <= 100);
  }
  add(job) {
    this.items.unshift(job);
    this.trim();
  }
  snapshot() {
    return this.items.map(entry);
  }
  save(finishedId) {
    const data = JSON.stringify(
      this.snapshot().map((item) =>
        item.id === finishedId || terminal.has(item.phase)
          ? { ...item, running: false }
          : item,
      ),
      null,
      2,
    );
    this.writes = this.writes
      .catch(() => {})
      .then(async () => {
        await fs.writeFile(this.file + ".tmp", data);
        await fs.rename(this.file + ".tmp", this.file);
      });
    return this.writes;
  }
  async dismiss(id) {
    if (id != null && typeof id !== "string")
      throw new Error("Invalid task identifier.");
    this.items = this.items.filter(
      (item) => item.running || (id != null && item.id !== id),
    );
    await this.save();
  }
  async acknowledge(ids) {
    if (!Array.isArray(ids) || ids.some(id => typeof id !== "string"))
      throw new Error("Invalid task identifiers.");
    const visible = new Set(ids);
    for (const item of this.items)
      if (visible.has(item.id) && isAlert(item) && !item.readAt)
        item.readAt = Date.now();
    await this.save();
  }
}
module.exports = { TaskHistory, isAlert };
