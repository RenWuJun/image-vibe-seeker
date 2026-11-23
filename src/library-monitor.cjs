const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { isImage } = require("./image-formats.cjs");
const { sidecar } = require("./metadata.cjs");
const paths = require("./library-paths.cjs");
const { Database } = require("./database.cjs");
const taskContext = require("./task-context.cjs");
const windowContext = require("./window-context.cjs");
const i18n = require("./i18n.cjs");

// Portable polling avoids recursive fs.watch differences, watch limits and lost
// events on synchronized/network folders. Never accept a partial folder scan.
async function snapshot(folder, cancelled = () => false) {
  const entries = [],
    sidecars = new Map(),
    pending = [folder];
  if (!(await fs.stat(folder)).isDirectory())
    throw new Error("The image folder is no longer available.");
  while (pending.length) {
    if (cancelled()) return null;
    const directory = pending.pop();
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (cancelled()) return null;
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        pending.push(file);
        continue;
      }
      if (!entry.isFile() || !isImage(file)) continue;
      const relative = paths.fromLocal(folder, file),
        stat = await fs.stat(file);
      entries.push([relative, stat.size, stat.mtimeMs, stat.ctimeMs]);
      let stamp = null;
      try {
        const md = await fs.lstat(sidecar(file));
        if (!md.isFile())
          throw new Error("Sidecar metadata must be a regular file.");
        stamp = [md.size, md.mtimeMs, md.ctimeMs].join(":");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      sidecars.set(relative, stamp);
      entries.push([relative + ":sidecar", stamp]);
    }
  }
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  return {
    signature: createHash("sha256")
      .update(JSON.stringify(entries))
      .digest("hex"),
    sidecars,
  };
}

class LibraryMonitor {
  constructor(
    manager,
    features,
    { interval = 10000, readSnapshot = snapshot, now = Date.now } = {},
  ) {
    Object.assign(this, { manager, features, interval, readSnapshot, now });
    this.entries = new Map();
    this.generation = 0;
    this.enabled = false;
  }
  start() {
    if (this.enabled) return;
    this.enabled = true;
    ++this.generation;
    this.timer = setInterval(() => {
      void this.poll();
    }, this.interval);
    this.timer.unref?.();
    void this.poll();
  }
  stop() {
    this.enabled = false;
    ++this.generation;
    clearInterval(this.timer);
    this.entries.clear();
    // An executing task may finish; opt-out removes only queued monitor jobs.
    for (const job of this.manager.activeTasks())
      if (job.automatic && job.phase === "queued") this.manager.cancel(job.id);
  }
  poll() {
    if (this.polling) return this.polling;
    this.polling = windowContext
      .run(undefined, () => taskContext.run(undefined, () => this.inspect()))
      .catch((error) => {
        console.error("Library monitor:", error.message);
      })
      .finally(() => {
        this.polling = null;
      });
    return this.polling;
  }
  async warning(profile, entry, error) {
    const details = String(error.message || error);
    if (entry.warning === details) return;
    entry.warning = details;
    const now = this.now(),
      message = i18n.m("Automatic library update paused: {0}", {
        0: profile.name,
      });
    this.manager.history.add({
      id: randomUUID(),
      kind: "library-monitor",
      profileId: profile.id,
      libraryId: profile.libraryId,
      libraryName: profile.name,
      running: false,
      severity: "warning",
      phase: "warning",
      message: i18n.t(message),
      messageI18n: message,
      details,
      startedAt: now,
      finishedAt: now,
    });
    await this.manager.history.save();
    this.manager.emit();
  }
  async inspect() {
    const generation = this.generation,
      cancelled = () => !this.enabled || generation !== this.generation;
    if (
      cancelled() ||
      !this.manager.state.setupComplete ||
      this.manager.hardwareStatus !== "ready" ||
      this.manager.startupLibraryChecking
    )
      return;
    const profiles = [...this.features._settings.profiles];
    for (const id of this.entries.keys())
      if (!profiles.some((p) => p.id === id)) this.entries.delete(id);
    for (const profile of profiles) {
      if (cancelled()) return;
      const identity = JSON.stringify([
        profile.folder,
        profile.database,
        profile.host,
        profile.port,
        profile.user,
        profile.modelId,
        profile.backendId,
      ]);
      let entry = this.entries.get(profile.id);
      if (!entry || entry.identity !== identity) {
        entry = { identity };
        this.entries.set(profile.id, entry);
      }
      if (
        this.manager.libraryBusy(profile) ||
        this.manager.operations.owner ||
        entry.retryAt > this.now()
      )
        continue;
      try {
        const current = await this.readSnapshot(profile.folder, cancelled);
        if (!current || cancelled()) return;
        if (
          this.features._settings.profiles.find((p) => p.id === profile.id) !==
            profile ||
          identity !==
            JSON.stringify([
              profile.folder,
              profile.database,
              profile.host,
              profile.port,
              profile.user,
              profile.modelId,
              profile.backendId,
            ])
        )
          continue;
        if (this.manager.libraryBusy(profile) || this.manager.operations.owner)
          continue;
        if (entry.observed?.signature !== current.signature) {
          entry.observed = current;
          continue;
        }
        if (entry.accepted?.signature === current.signature) continue;
        const initial = !entry.accepted;
        const changedSidecars = [...current.sidecars]
          .filter(
            ([file, stamp]) =>
              stamp !== (entry.accepted?.sidecars.get(file) ?? null),
          )
          .map(([file]) => file);
        const backend = this.manager
          .backends()
          .find((b) => b.id === profile.backendId);
        const check = this.manager.runtimeChecks[profile.backendId];
        if (
          !backend?.available ||
          (this.manager.state.deviceIdentities[profile.backendId] &&
            check?.identity &&
            this.manager.state.deviceIdentities[profile.backendId] !==
              check.identity)
        )
          throw new Error(
            "Select an available embedding device in Maintenance.",
          );
        const selection = {
          ...this.manager.windowSelection(),
          folder: profile.folder,
          modelId: profile.modelId,
          batchSize: profile.batchSize || 1,
          activeBackend: backend.id,
          pendingDevice: null,
          vendor: backend.vendor,
        };
        await taskContext.run(
          { profileId: profile.id, selection },
          async () => {
            // Require session credentials and a readable existing database before
            // automatic work. A missing library remains a manual recovery action.
            await this.features.requireDatabase(profile);
            const db = new Database(
              profile,
              this.features.credentials.get(
                `${profile.host}:${profile.port}:${profile.user}`,
              ),
              { readOnly: true },
            );
            try {
              await db.query("SELECT id FROM images LIMIT 1");
            } finally {
              await db.close();
            }
            if (
              cancelled() ||
              !this.features._settings.profiles.includes(profile) ||
              identity !==
                JSON.stringify([
                  profile.folder,
                  profile.database,
                  profile.host,
                  profile.port,
                  profile.user,
                  profile.modelId,
                  profile.backendId,
                ])
            )
              return;
            if (
              this.manager.libraryBusy(profile) ||
              this.manager.operations.owner
            )
              return;
            this.manager.syncNow(profile.id, {
              automatic: true,
              after: async () => {
                const rows = await this.features.withDB((db) =>
                  db.query("SELECT id,file_path,sidecar_mtime FROM images"),
                );
                const changed = new Set(changedSidecars);
                const ids = rows
                  .filter(
                    (row) =>
                      changed.has(row.file_path) ||
                      (initial &&
                        current.sidecars.has(row.file_path) &&
                        current.sidecars.get(row.file_path) === null &&
                        row.sidecar_mtime != null),
                  )
                  .map((row) => row.id);
                if (ids.length) {
                  this.manager.progress(
                    "metadata",
                    i18n.m("Updating scores from changed sidecars…"),
                  );
                  const health = await this.features.metadata({ ids });
                  if (health.errors.length)
                    await this.manager.reportIssue(
                      "library-monitor",
                      i18n.m("Some sidecar scores could not be updated."),
                      {
                        details: health.errors
                          .map((item) => item.path + ": " + item.error)
                          .join("\n"),
                      },
                    );
                }
              },
            });
            // Accept the pre-task snapshot, never the post-task files: edits made
            // while embedding runs must schedule another pass. Failures/cancelled
            // tasks stay in Notifications; do not retry endlessly without a change.
            entry.accepted = current;
            entry.warning = null;
            entry.retryAt = 0;
          },
        );
      } catch (error) {
        if (cancelled()) return;
        entry.observed = null;
        entry.retryAt = this.now() + 60000;
        await this.warning(profile, entry, error);
      }
    }
  }
}
module.exports = { LibraryMonitor, snapshot };
