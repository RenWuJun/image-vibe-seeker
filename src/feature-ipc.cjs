const i18n = require("./i18n.cjs");
const nativeDialog = require("electron").dialog;
const fs = require("node:fs/promises");
const path = require("node:path");
const { nativeImage, shell } = require("electron");
const dialog = require("./app-dialogs.cjs");
const { Features } = require("./features.cjs");
async function installFeatures(manager, handle, getWindow, {deferRestore = false, broadcast = null} = {}) {
  const searchImages = new (require('./search-images.cjs').SearchImages)();
  handle('features:query-image', async file => {
    if (file === undefined) {
      const selected = await nativeDialog.showOpenDialog(getWindow(), {
        properties: ['openFile'],
        filters: [{name:'Image', extensions:require('./image-formats.cjs').extensions}],
      });
      if (selected.canceled) return null;
      file = selected.filePaths[0];
    }
    return searchImages.add(file);
  });
  const features = new Features(manager, {
    trash: (file) => shell.trashItem(file),
  });
  await features.init();
  handle('features:open-folder', async id => {
    const profile = features.settings.profiles.find(p => p.id === id);
    if (!profile || features.settings.active !== id) throw new Error('The library changed. Reload this page before saving its settings.');
    const folder = await manager.allowFolder(profile.folder);
    const error = await shell.openPath(folder);
    if (error) throw new Error(error);
  });
  const setupDatabases = new Set();
  handle('setup:registered-folder', async ({folder, setupAttemptId}) => {
    if (!manager.allowedFolders.has(folder)) throw new Error('Choose an image folder first.');
    const profile = await features.registeredFolder(folder);
    return profile && (!setupAttemptId || profile.setupAttemptId !== setupAttemptId) ? {id:profile.id, name:profile.name} : null;
  });
  handle("setup:detect-databases", async folder => {
    manager.assertIdle();
    if (!manager.allowedFolders.has(folder)) throw new Error("Choose an image folder first.");
    const found = await require('./sqlite-discovery.cjs').discoverSQLite(folder);
    for (const item of found) setupDatabases.add(item.database);
    return found;
  });
  handle("setup:database-metadata", async (input) => {
    manager.assertIdle();
    if (!["sqlite", "postgres"].includes(input.mode))
      throw new Error("Choose a database mode.");
    if (
      input.mode === "sqlite" &&
      !setupDatabases.has(input.database) &&
      !features.settings.profiles.some(
        (p) => p.mode === "sqlite" && p.database === input.database,
      )
    )
      throw new Error("Choose an existing SQLite database file.");
    try { return await features.readLibraryMetadata(input); }
    catch (error) {
      if (input.mode === 'postgres') throw new Error(require('./postgres-errors.cjs').discoveryErrorMessage(error));
      throw error;
    }
  });
  manager.configureLibrary = async (input) => {
    await features.assertNewLibraryFolder(input);
    if (
      input.database?.mode === "sqlite" &&
      (input.database.link || input.database.replace) &&
      !setupDatabases.has(input.database.database) &&
      !features.settings.profiles.some(
        (p) => p.mode === "sqlite" && p.database === input.database.database,
      )
    )
      throw new Error("Choose an existing SQLite database file.");
    const db = input.database;
    const retry = input.setupAttemptId && features.settings.profiles.some(p =>
      p.setupAttemptId === input.setupAttemptId && p.mode === 'sqlite' && p.database === db?.database && p.modelId === input.modelId);
    if (db?.mode === 'sqlite' && db.replace && !retry) {
      const current = (await require('./sqlite-discovery.cjs').discoverSQLite(input.folder))
        .find(item => item.database === db.database && item.fingerprint === db.fingerprint);
      if (!current) throw new Error('The detected database changed. Check the folder again.');
      const answer = await dialog.confirmBin(manager, getWindow(), {
        type:'warning', message:i18n.t(i18n.m('Replace the detected database?')),
        detail:i18n.t(i18n.m('Database: {0}\nThe existing database will be moved to the system bin and replaced with a new empty database. Its embeddings and scores will not be copied. Images and sidecars are kept.', {0:db.database})),
        buttons:[i18n.t(i18n.m('Cancel')), i18n.t(i18n.m('Create new'))], defaultId:0, cancelId:0,
      });
      if (answer.response !== 1) return false;
    }
    return features.configureSetup(input);
  };
  manager.databaseSelection = () => {
    const p = features.profile;
    return p
      ? {
          mode: p.mode,
          batchSize: p.batchSize || 1,
          host: p.host,
          port: p.port,
          database: p.database,
          user: p.user,
        }
      : null;
  };
  const idle = () => manager.assertLibraryAvailable(features.profile);
  const readable = () => manager.operations.assertAvailable();
  handle("features:state", () => features.snapshot());
  handle("features:connect", async (id) => {
    readable();
    const profile = features.settings.profiles.find(p => p.id === id);
    if (!profile || features.settings.active !== id)
      throw new Error('The library changed. Reload this page before saving its settings.');
    if (profile.mode !== "postgres") return features.snapshot();
    if (features.connectionState(profile).status !== "password" && features.connectionState(profile).locked) {
      // Try session credentials (or trust authentication) before asking.
      try { await features.connectProfile(profile); } catch { /* State holds the readable error. */ }
    }
    if (features.connectionState(profile).passwordRequired) {
      await dialog.promptPassword(getWindow(), {
        message: i18n.t(i18n.m("Connect to {0}", { 0: profile.name })),
        detail: `${profile.user}@${profile.host}:${profile.port || 5432}/${profile.database}`,
      }, async (password, isCurrent) => {
        if (await features.connectProfile(profile, password, isCurrent)) await features.save();
      });
    }
    if (!features.connectionState(profile).locked) {
      await features.save();
      await features.restoreCachedLibrary();
    }
    return features.snapshot();
  });
  handle("features:database-status", id => features.databaseStatus(id));
  handle("features:query-image-preview", async id => {
    readable();
    return require("./thumbnail.cjs").preview(await searchImages.resolve(id));
  });
  handle("features:library-image-preview", async (profileId, id) => {
    readable();
    const profile = features.settings.profiles.find(p => p.id === profileId);
    if (!profile) throw new Error("Unknown library");
    const row = (await features.libraryLeaderboard(profileId)).find(row => row.id === id);
    if (!row) throw new Error("Could not load image.");
    return require("./thumbnail.cjs").preview(await features.safe(row.file_path, profile));
  });
  handle("features:library-preview", async (id) => {
    readable();
    const profile = features.settings.profiles.find((p) => p.id === id);
    if (!profile) throw new Error("Unknown library");
    if (features.connectionState(profile).locked) return { images: [], locked: true };
    const rows = await features.libraryLeaderboard(id);
    const images = await Promise.all(
      rows.map(async (row) => {
        let thumbnail = null;
        try {
          const file = await features.safe(row.file_path, profile);
          thumbnail = await require("./thumbnail.cjs").thumbnail(file, 240);
        } catch {
          /* Keep missing previews in their ranked position. */
        }
        return { id: row.id, name: row.file_name, thumbnail };
      }),
    );
    return { images };
  });
  handle("features:profiles", async (input) => {
    if (input.action === "switch") readable();
    else if (input.action === "remove") manager.assertLibraryAvailable(features.settings.profiles.find(p => p.id === input.id));
    else idle();
    if (input.action === "remove") {
      const profile = features.settings.profiles.find((p) => p.id === input.id);
      if (!profile) throw new Error("Unknown library");
      const deleting = input.deleteDatabase === true;
      const status = await features.databaseStatus(profile.id);
      if (deleting && status.missing) await features.requireDatabase(profile);
      const target =
        profile.mode === "sqlite"
          ? status.missing ? i18n.t(i18n.m("SQLite database missing.")) : status.database
          : `${profile.host}:${profile.port}/${profile.database}`;
      const confirm =
        deleting && profile.mode === "sqlite"
          ? (options) => dialog.confirmBin(manager, getWindow(), options)
          : (options) => dialog.showMessageBox(getWindow(), options);
      const result = await confirm({
        type: deleting ? "warning" : "question",
        message: i18n.t(
          deleting
            ? i18n.m("Delete database and remove “{0}”?", { 0: profile.name })
            : i18n.m("Remove “{0}”?", { 0: profile.name }),
        ),
        detail: i18n.t(
          deleting
            ? profile.mode === "sqlite"
              ? i18n.m(
                  "Database: {0}\nThe database file will be moved to the system bin and the library connection removed. Image files and Markdown sidecars are kept.",
                  { 0: target },
                )
              : i18n.m(
                  "PostgreSQL database: {0}\nThis permanently deletes the server database, including all embeddings and scores. PostgreSQL databases cannot go into the system bin. Image files and Markdown sidecars are kept. This cannot be undone.",
                  { 0: target },
                )
            : i18n.m(
                "This removes the saved library connection. Its database, image files and Markdown sidecars are kept. You can link the database again later.\nDatabase: {0}",
                { 0: target },
              ),
        ),
        buttons: [
          i18n.t(i18n.m("Cancel")),
          i18n.t(
            deleting ? i18n.m("Delete database and remove") : i18n.m("Remove"),
          ),
        ],
        defaultId: 0,
        cancelId: 0,
      });
      if (result.response !== 1) return features.snapshot();
      const state = await features.removeProfile({
        ...input,
        deleteDatabase: deleting,
      });
      cachedQueries.clear();
      return state;
    }
    if (input.action === "switch") {
      await features.switch(input.id, input.password, { allowUnavailable: !Object.hasOwn(input, "password") });
      await features.restoreCachedLibrary();
      return features.snapshot();
    }
    if (input.action === "update") {
      if (input.profileId != null && input.profileId !== features.profile?.id)
        throw new Error(
          "The library changed. Reload this page before changing its configuration.",
        );
      const result = await dialog.showMessageBox(getWindow(), {
        message: i18n.t(i18n.m("Update this library’s folder or model?")),
        detail: i18n.t(
          i18n.m(
            "Changing the folder updates its location on this computer only. For SQLite, the new folder must contain this library’s database with the same filename. No files are moved. Changing the model clears incompatible embeddings and requires re-embedding. Assigned scores are retained.",
          ),
        ),
        buttons: [i18n.t(i18n.m("Cancel")), i18n.t(i18n.m("Update library"))],
        defaultId: 0,
        cancelId: 0,
      });
      return result.response === 1
        ? features.update(input)
        : features.snapshot();
    }
    if (input.action === "add") {
      if (input.mode === "sqlite" && input.link) {
        const choice = await nativeDialog.showOpenDialog(getWindow(), {
          properties: ["openFile"],
          filters: [
            {
              name: "SQLite database",
              extensions: ["db", "sqlite", "sqlite3"],
            },
          ],
        });
        if (choice.canceled) return features.snapshot();
        input.database = choice.filePaths[0];
      } else if (input.mode === "sqlite") delete input.database;
      return features.add(input);
    }
    throw new Error("Unknown profile action");
  });
  handle("features:discover", async (input) => {
    idle();
    if (input.mode !== "postgres")
      throw new Error("Discovery is available for PostgreSQL only.");
    return require('./postgres-discovery.cjs').discoverPostgres(input);
  });
  handle("features:list", async (input) => {
    readable();
    return features.list(input);
  });
  const cachedQueries = new Map();
  features.forgetWindow = id => {
    for (const key of cachedQueries.keys()) if (key.startsWith(`${id}:`)) cachedQueries.delete(key);
  };
  features.onSearchInvalidated = (change) => {
    for (const [key, query] of cachedQueries)
      if (query.profile === change.profileId) cachedQueries.delete(key);
    if (broadcast) broadcast('features:search-invalidated', change);
    else {
      const window = getWindow();
      if (window && !window.isDestroyed()) window.webContents.send('features:search-invalidated', change);
    }
  };
  const queryKey = input => `${require('./window-context.cjs').getStore()?.id || 'default'}:${
    typeof input.queryKey === 'string' && input.queryKey.length <= 80 ? input.queryKey : 'default'}`;
  handle("features:query-clear", (key) => {
    cachedQueries.delete(queryKey({ queryKey: key }));
  });
  handle("features:similar", async (input) => {
    readable();
    if (input.cached) {
      const cachedQuery = cachedQueries.get(queryKey(input));
      if (
        !cachedQuery ||
        cachedQuery.profile !== features.profile?.id ||
        cachedQuery.modelId !== features.profile?.modelId ||
        cachedQuery.searchRevision !==
          (features.profile?.searchRevision || null) ||
        cachedQuery.weightIdentity !== (await features.requireWeightIdentity())
      )
        throw new Error("Run the search again for this library.");
      input = { ...input, vector: cachedQuery.vector };
    }
    return features.similar(input);
  });
  handle("features:stats", async (binSize) => {
    readable();
    return features.stats(binSize);
  });
  handle(
    "features:health",
    () => features.health || { missing: [], errors: [] },
  );
  handle("features:settings", async (input) => {
    if (input.rules) manager.assertIdle();
    else if (input.analytics || input.filters) readable();
    else idle();
    if (input.profileId != null && input.profileId !== features.profile?.id)
      throw new Error(
        "The library changed. Reload this page before saving its settings.",
      );
    if (input.rules) {
      require("./scoring-rules.js").validate(input.rules);
      features.settings.rules = input.rules.map((r) => ({
        tag: r.tag.trim(),
        score: r.score,
      }));
    }
    if (input.filters) {
      features.settings.filters[features.profile?.id] = input.filters;
      features.settings.filters.globalScore = input.filters.globalScore || {};
    }
    if (input.analytics && features.profile)
      features.profile.analytics = input.analytics;
    if (input.autoRecalculateAfterSync !== undefined) {
      if (typeof input.autoRecalculateAfterSync !== "boolean")
        throw new Error("Invalid automatic recalculation setting.");
      if (!features.profile) throw new Error("Select a library first.");
      features.profile.autoRecalculateAfterSync = input.autoRecalculateAfterSync;
    }
    if (input.batchSize != null && features.profile) {
      const n = Number(input.batchSize);
      if (!Number.isInteger(n) || n < 1 || n > 100)
        throw new Error("Batch size must be between 1 and 100.");
      features.profile.batchSize = n;
    }
    await features.save();
    return features.snapshot();
  });
  handle("features:task", async (action, input = {}) => {
    idle();
    if (["delete", "batch"].includes(action)) {
      const count =
        action === "delete"
          ? input.ids?.length
          : input.thresholdMode
            ? "100000 (distance threshold mode)"
            : input.count;
      const result = await dialog.confirmBin(manager, getWindow(), {
        message: i18n.t(
          i18n.m("Move up to {0} images and their sidecars to Trash?", {
            0: count,
          }),
        ),
        detail: i18n.t(
          action === "batch"
            ? i18n.m(
                "Candidates are recalculated after every deletion using the current filters.",
              )
            : i18n.m("Their database records will also be removed."),
        ),
        buttons: [i18n.t(i18n.m("Cancel")), i18n.t(i18n.m("Move to Trash"))],
        defaultId: 0,
        cancelId: 0,
      });
      if (result.response !== 1) return null;
    }
    if (action === "sidecars") {
      const result = await dialog.showMessageBox(getWindow(), {
        message: i18n.t(
          i18n.m("Create missing Markdown sidecars from the current database?"),
        ),
        detail: i18n.t(
          i18n.m(
            "Existing sidecars are kept. New files contain tags derived from the database and scoring rules.",
          ),
        ),
        buttons: [
          i18n.t(i18n.m("Cancel")),
          i18n.t(i18n.m("Create missing sidecars")),
        ],
        defaultId: 0,
        cancelId: 0,
      });
      if (result.response !== 1) return null;
    }
    return features.task(action, input);
  });
  handle("features:image", async (action, id, input) => {
    if (action === "tags") idle(); else readable();
    const row = await features.row(id);
    if (action === "details") {
      const near = row.embedding
        ? await features.similar({ id, limit: 10 })
        : { items: [] };
      let fileInfo = {};
      try {
        const stat = await fs.stat(await features.safe(row.file_path));
        fileInfo = { bytes: stat.size, modified: stat.mtimeMs };
      } catch {}
      return { ...features.public(row), ...fileInfo, neighbors: near.items };
    }
    if (action === "tags") return features.editTags(id, input);
    const file = await features.safe(row.file_path);
    if (action === "preview") {
      return require("./thumbnail.cjs").preview(file);
    }
    if (action === "thumbnail") {
      try {
        return await require("./thumbnail.cjs").thumbnail(file);
      } catch {
        return null;
      }
    }
    if (action === "reveal") return shell.showItemInFolder(file);
    if (action === "open") {
      const error = await shell.openPath(file);
      if (error) throw new Error(error);
      return;
    }
    throw new Error("Unknown image action");
  });
  handle("features:reference", async (id) => {
    idle();
    manager.assertEmbeddingAvailable();
    await features.requireWeightIdentity();
    const row = await features.row(id);
    if (row.embedding) return true;
    const file = await features.safe(row.file_path);
    const backend = manager.state.activeBackend,
      model = features.profile.modelId;
    if (
      !backend ||
      manager.state.installed[backend]?.status !== "ready" ||
      !manager.state.downloaded[model]
    )
      throw new Error(
        "Install a backend and this library’s model to embed the reference.",
      );
    let embedding;
    manager.start("reference", async () => {
      await manager.run(
        manager.pythonPath(backend),
        [
          ...(await manager.workerArgs("query", backend, model)),
          "--image",
          file,
        ],
        {
          onEvent: (event) => {
            if (event.vector) embedding = event.vector;
          },
        },
      );
      manager.checkCancelled();
      if (!embedding || embedding.length !== features.model().dimension)
        throw new Error("Could not embed the reference image.");
      features.profile.needsRecompute = true;
      await features.save();
      await features.withDB((db) =>
        db.query(
          "UPDATE images SET embedding=?,min_distance=NULL,density=NULL,predicted_score=NULL,avg_dist2scored=NULL WHERE id=?",
          [db.vector(embedding), row.id],
        ),
      );
    });
    await manager.task;
    if (manager.job.phase !== "complete") throw new Error(manager.job.message);
    return true;
  });
  handle("features:query", async (input) => {
    idle();
    manager.assertEmbeddingAvailable();
    await features.ensure();
    await features.requireWeightIdentity();
    const backend = manager.state.activeBackend,
      model = features.profile.modelId;
    if (!backend || !manager.state.downloaded[model])
      throw new Error(
        "Install and select a backend and download this library’s model first.",
      );
    let file;
    if (input.imageId) {
      if (String(input.text || '').trim()) throw new Error('Use either text or an image, not both.');
      file = await searchImages.resolve(input.imageId);
    } else if (!String(input.text || "").trim())
      throw new Error("Enter a text query.");
    let embedding;
    manager.start("query", async () => {
      await manager.run(
        manager.pythonPath(backend),
        [
          ...(await manager.workerArgs("query", backend, model)),
          ...(file ? ["--image", file] : ["--text", String(input.text)]),
        ],
        {
          onEvent: (event) => {
            if (event.vector) embedding = event.vector;
          },
        },
      );
    });
    await manager.task;
    if (!embedding || manager.job.phase !== "complete")
      throw new Error(manager.job.message);
    cachedQueries.set(queryKey(input), {
      profile: features.profile.id,
      modelId: features.profile.modelId,
      searchRevision: features.profile.searchRevision || null,
      vector: embedding,
      weightIdentity: await features.requireWeightIdentity(),
    });
    return {
      ...(await features.similar({ ...input, vector: embedding })),
      searchRevision: features.profile.searchRevision || null,
      modelId: features.profile.modelId,
    };
  });
  let addonsFolder = null,
    addons = [];
  handle("features:addons", async (input) => {
    idle();
    if (input.action === "choose") {
      const choice = await nativeDialog.showOpenDialog(getWindow(), {
        properties: ["openDirectory"],
      });
      if (choice.canceled) return [];
      addonsFolder = await fs.realpath(choice.filePaths[0]);
      addons = (await fs.readdir(addonsFolder)).filter((f) =>
        f.endsWith(".py"),
      );
      return addons;
    }
    if (input.action === "run" && addons.includes(input.name)) {
      await features.ensure();
      const file = path.join(addonsFolder, input.name);
      if ((await fs.lstat(file)).isSymbolicLink())
        throw new Error("Symbolic-link add-ons are not supported.");
      const profile = features.profile;
      return manager.start("addon", async () => {
        const python = manager.state.activeBackend
          ? manager.pythonPath(manager.state.activeBackend)
          : await manager.findPython();
        await manager.run(python, [file], {
          env: {
            IVS_PROFILE_JSON: JSON.stringify(profile),
            IVS_DB_MODE: profile.mode,
            IVS_CHINA_MIRROR:
              manager.state.networkMirror === "china" ? "1" : "0",
            IVS_DB_HOST: profile.host,
            IVS_DB_PORT: String(profile.port || 5432),
            IVS_DB_USER: profile.user,
            IVS_DB_NAME: profile.database,
            IVS_IMAGE_ROOT: profile.folder,
            IVS_DB_PASS:
              features.credentials.get(
                `${profile.host}:${profile.port}:${profile.user}`,
              ) || "",
          },
        });
      });
    }
    throw new Error("Choose an add-on folder first.");
  });
  manager.onModelSelected = async (id) => {
    if (!features.profile || features.profile.modelId === id) return true;
    const result = await dialog.showMessageBox(getWindow(), {
      message: i18n.t(i18n.m("Change this library’s embedding model?")),
      detail: i18n.t(
        i18n.m(
          "Assigned scores stay. Existing embeddings, distances and predictions will be cleared; run Sync and embed afterwards.",
        ),
      ),
      buttons: [i18n.t(i18n.m("Cancel")), i18n.t(i18n.m("Change model"))],
      defaultId: 0,
      cancelId: 0,
    });
    if (result.response !== 1) return false;
    await features.update({ modelId: id });
    return true;
  };
  manager.onBackendSelected = async (id) => {
    if (features.profile) {
      features.profile.backendId = id;
      await features.save();
    }
  };
  if (!deferRestore) try {
    await features.restoreCachedLibrary();
  } catch (error) {
    // An unavailable drive/cache must not prevent opening Home or Maintenance to choose another profile.
    if (!manager.job || manager.job.phase !== "error") {
      manager.start("library-sync", async () => {
        throw error;
      });
      await manager.task;
    }
  }
  return features;
}
module.exports = { installFeatures };
