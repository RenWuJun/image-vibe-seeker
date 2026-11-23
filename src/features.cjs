const i18n = require("./i18n.cjs");
const taskContext = require("./task-context.cjs");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Database, vector } = require("./database.cjs");
const { DatabaseSync } = require("node:sqlite");
const libraryPaths = require("./library-paths.cjs");
const metadata = require("./metadata.cjs");
const catalog = require("./catalog.cjs");
const { scanFolder } = require("./library.cjs");
const { requireRootDatabase } = require("./library-storage.cjs");
const query = require("./query.cjs");
const { recompute: recomputeMetrics, workerCount } = require("./recompute.cjs");
const tick = () => new Promise((resolve) => setImmediate(resolve));
const originalRules = () => [
  { tag: "favorite", score: 10 },
  { tag: "love", score: 9 },
  { tag: "collection", score: 8 },
  { tag: "pick", score: 7 },
  { tag: "like", score: 6 },
  { tag: "save", score: 5 },
  { tag: "archive", score: 4 },
  { tag: "bin", score: 3 },
  { tag: "redflag", score: 1 },
];
const windowContext = require('./window-context.cjs');
class Features {
  get settings() {
    const context = windowContext.getStore();
    if (!context?.initialized) return this._settings;
    return new Proxy(this._settings, {
      get: (settings,key) => key === 'active' ? context.activeId : settings[key],
      set: (settings,key,value) => {
        if (key === 'active') context.activeId = value;
        settings[key] = value; return true;
      },
    });
  }
  set settings(value) {this._settings = value;}
  constructor(manager, options = {}) {
    this.manager = manager;
    this.root = path.join(manager.root, "libraries");
    this.credentials = new Map();
    this.libraryHealth = new Map();
    this.connectionErrors = new Map();
    this.libraryConnections = new Map();
    this.libraryRebuild = new Map();
    this.writeChain = Promise.resolve();
    this.trash =
      options.trash ||
      (() => {
        throw new Error("Trash is unavailable");
      });
    this.settings = {
      profiles: [],
      active: null,
      recentLibraries: [],
      filters: {},
      rules: originalRules(),
    };
  }
  async init() {
    await fs.mkdir(this.root, { recursive: true });
    try {
      Object.assign(
        this.settings,
        JSON.parse(
          await fs.readFile(path.join(this.root, "profiles.json"), "utf8"),
        ),
      );
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    if (this.profile) {
      this.manager.state.folder = this.profile.folder;
      this.manager.state.modelId = this.profile.modelId;
      await this.manager.restoreDeviceSelection?.(this.profile.backendId);
    }
    this.manager.activeLibraryId = () => this.profile?.id;
    this.manager.viewLibraryId = () => this.settings.active;
    this.manager.globalViewLibraryId = () => this._settings.active;
    this.manager.taskContext = kind => this.profile && !['backend','model'].includes(kind)
      ? {profileId:this.profile.id, libraryId:this.profile.libraryId, libraryName:this.profile.name} : {};
    this.manager.scanLibrary = () => this.scan();
    this.manager.afterEmbed = (result) => this.importEmbeddings(result);
    this.manager.afterSync = ({automatic = false} = {}) => this.prune({
      calculate: automatic || this.profile.autoRecalculateAfterSync !== false,
    });
    this.manager.beforeEmbed = async () => {
      this.manager.state.batchSize = this.profile?.batchSize || 1;
      if (
        this.profile &&
        (this.profile.modelId !== this.manager.state.modelId ||
          this.profile.folder !== this.manager.state.folder)
      )
        throw new Error(
          "This folder or model differs from the active library. Add a matching library in Setup or select one on Home first.",
        );
      if (this.manager.job?.kind === "sync") await this.createMissingDatabase();
      const cacheGeneration = await this.preparePortableLibrary();
      await this.prepareLibraryWeights();
      await this.prepareEmbeddingCache(cacheGeneration);
      return {
        libraryId: this.profile.libraryId,
      };
    };
  }
  save() {
    const file = path.join(this.root, "profiles.json");
    const data = JSON.stringify(this._settings, null, 2);
    this.writeChain = this.writeChain
      .catch(() => {})
      .then(async () => {
        await fs.writeFile(file + ".tmp", data);
        await fs.rename(file + ".tmp", file);
      });
    return this.writeChain;
  }
  get profile() {
    return this.settings.profiles.find((p) => p.id === (taskContext.getStore()?.profileId ?? this.settings.active));
  }
  get health() { return this.libraryHealth.get(this.profile?.id) ?? null; }
  set health(value) { this.libraryHealth.set(this.profile?.id, value); }
  get rebuildPending() { return this.libraryRebuild.get(this.profile?.id); }
  set rebuildPending(value) { this.libraryRebuild.set(this.profile?.id, value); }
  snapshot() {
    return structuredClone({
      ...this.settings,
      connectionError: this.connectionErrors.get(this.settings.active) || null,
      libraryConnections: Object.fromEntries(this.settings.profiles.map(profile => [profile.id, this.connectionState(profile)])),
      originalRules: originalRules(),
      filters: {
        ...(this.settings.filters[this.settings.active] || {}),
        globalScore: this.settings.filters.globalScore || {},
      },
    });
  }
  model(profile = this.profile) {
    return (
      catalog.models.find((m) => m.id === profile?.modelId) ||
      this.manager.model(this.manager.state.modelId)
    );
  }
  async invalidateSearch(profile = this.profile) {
    profile.searchRevision = randomUUID();
    await this.save();
    this.onSearchInvalidated?.({
      profileId: profile.id,
      modelId: profile.modelId,
      searchRevision: profile.searchRevision,
    });
  }
  async weightIdentity(profile = this.profile) {
    return require("./weight-identity.cjs").weightIdentity(
      this.manager.root,
      this.model(profile),
    );
  }
  async requireWeightIdentity() {
    const identity = await this.weightIdentity();
    const stored = await this.withDB((db) => db.libraryMetadata());
    if (stored.weightIdentity !== identity)
      throw new Error(
        "This library needs Sync and embed with the installed model weights before searching. To retain its existing embeddings, install the original weights.",
      );
    return identity;
  }
  async prepareLibraryWeights() {
    const identity = await this.weightIdentity();
    await this.withDB(async (db) => {
      const stored = await db.libraryMetadata();
      if (stored.weightIdentity === identity) return;
      await db.transaction(async () => {
        await db.query(
          "UPDATE images SET embedding=NULL,min_distance=NULL,density=NULL,predicted_score=NULL,avg_dist2scored=NULL,affected=1," +
            Array.from(
              { length: 10 },
              (_, i) => `nearest_path_${i + 1}=NULL`,
            ).join(","),
        );
        await db.saveLibraryMetadata({
          ...this.profile,
          weightIdentity: identity,
        });
      });
      this.profile.needsRecompute = true;
      await this.invalidateSearch();
    });
    return identity;
  }
  async prepareEmbeddingCache(generation) {
    // A pending rebuild is not a request to discard each retry's completed work.
    // Remember the database's reset generation in each machine's local cache.
    if (!generation) return;
    const file = path.join(this.manager.root, "embeddings.sqlite");
    const cache = new DatabaseSync(file);
    try {
      cache.exec(
        "CREATE TABLE IF NOT EXISTS library_cache_generations (library_id TEXT PRIMARY KEY, generation TEXT NOT NULL)",
      );
      cache.exec("BEGIN IMMEDIATE");
      const previous = cache
        .prepare("SELECT generation FROM library_cache_generations WHERE library_id=?")
        .get(this.profile.libraryId);
      if (
        previous?.generation !== generation &&
        cache
          .prepare(
            "SELECT name FROM sqlite_master WHERE name='library_embeddings' AND type='table'",
          )
          .get()
      )
        cache
          .prepare("DELETE FROM library_embeddings WHERE library_id=?")
          .run(this.profile.libraryId);
      cache
        .prepare("INSERT INTO library_cache_generations VALUES (?,?) ON CONFLICT(library_id) DO UPDATE SET generation=excluded.generation")
        .run(this.profile.libraryId, generation);
      cache.exec("COMMIT");
    } catch (error) {
      if (cache.isTransaction) cache.exec("ROLLBACK");
      throw error;
    } finally {
      cache.close();
    }
  }
  async assertPortableLibrary() {
    const status = await this.withDB((db) => db.pathStatus());
    if (!status.valid) throw new Error(libraryPaths.INVALID);
    this.profile.libraryId = status.stored.libraryId;
    this.profile.pathFormat = status.stored.pathFormat;
    return status;
  }
  async preparePortableLibrary() {
    await this.manager.allowFolder(this.profile.folder);
    let reset = false;
    let cacheGeneration;
    await this.withDB(async (db) => {
      await db.init(this.model().dimension);
      const status = await db.pathStatus(),
        stored = status.stored;
      if (stored.modelId && stored.modelId !== this.profile.modelId)
        throw new Error(
          "Database library details have changed. Reconnect the database before embedding.",
        );
      this.profile.libraryId =
        stored.libraryId || this.profile.libraryId || randomUUID();
      cacheGeneration = stored.embeddingCacheGeneration;
      if (!status.valid) {
        cacheGeneration = randomUUID();
        this.manager.checkCancelled();
        this.profile.needsRecompute = true;
        await this.save();
        await db.transaction(async () => {
          // Rebuild, not migration: scores/tags kept only in these records are discarded too.
          await db.query("DELETE FROM images");
          await db.saveLibraryMetadata({
            ...this.profile,
            pathFormat: libraryPaths.FORMAT,
          });
          await db.query(
            "INSERT INTO ivs_library_metadata(key,value) VALUES ('rebuildPending','1') ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          );
          await db.query(
            "INSERT INTO ivs_library_metadata(key,value) VALUES ('embeddingCacheGeneration',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [cacheGeneration],
          );
        });
        reset = true;
      }
      this.profile.pathFormat = libraryPaths.FORMAT;
      this.rebuildPending = reset || stored.rebuildPending === "1";
    });
    if (reset) {
      this.health = null;
      await this.invalidateSearch();
      this.manager.progress(
        "rebuilding",
        i18n.m("Rebuilding image records with portable paths…"),
      );
      this.manager.log?.(
        "Incompatible path format: image records cleared. Files and sidecars were kept; all images will be embedded again.\n",
      );
    }
    this.connectionErrors.delete(this.profile.id);
    await this.save();
    return cacheGeneration;
  }
  async readLibraryMetadata(profile) {
    if (profile.mode === "sqlite") {
      profile = { ...profile, folder: path.dirname(profile.database) };
      await this.requireDatabase(profile);
    }
    const db = new Database(profile, profile.password, { readOnly: true });
    try {
      const stored = await db.libraryMetadata();
      const result = {};
      if (stored.modelId) {
        if (profile.mode === 'sqlite') this.manager.model(stored.modelId);
        result.modelId = stored.modelId;
      }
      if (profile.mode === "sqlite") {
        result.folder = await this.manager.allowFolder(profile.folder);
        return result;
      }
      // Absolute roots are machine-local. Never trust another computer's saved root.
      const local = this.settings.profiles.find(
        (p) =>
          (stored.libraryId && p.libraryId === stored.libraryId) ||
          (p.mode === profile.mode &&
            p.database === profile.database &&
            (p.mode === "sqlite" ||
              (p.host === profile.host &&
                Number(p.port) === Number(profile.port)))),
      );
      if (local?.folder) {
        result.folder = local.folder;
        try {
          result.folder = await this.manager.allowFolder(local.folder);
        } catch {
          result.folderUnavailable = true;
        }
      }
      return result;
    } finally {
      await db.close();
    }
  }
  async registeredFolder(folder) {
    return require('./folder-input.cjs').registeredFolder(folder, this.settings.profiles);
  }
  async assertNewLibraryFolder(input) {
    if (!input.addLibrary) return;
    const existing = await this.registeredFolder(input.folder);
    if (!existing) return;
    const db = input.database || {mode:'sqlite'};
    const retry = input.setupAttemptId && existing.setupAttemptId === input.setupAttemptId &&
      existing.modelId === input.modelId && existing.mode === db.mode &&
      (db.mode === 'sqlite' ? (!db.database || db.database === existing.database) :
        existing.host === db.host && existing.port === db.port && existing.user === db.user && existing.database === db.database);
    if (!retry) throw new Error('This folder is already set up as a library. Open it from Home.');
  }
  async configureSetup(input) {
    await this.assertNewLibraryFolder(input);
    const db = input.database || { mode: "sqlite" };
    if (!["sqlite", "postgres"].includes(db.mode))
      throw new Error("Choose a database mode.");
    if (
      db.mode === "postgres" &&
      (!db.host?.trim() ||
        !db.database?.trim() ||
        !db.user?.trim() ||
        !Number.isInteger(db.port) ||
        db.port < 1 ||
        db.port > 65535)
    )
      throw new Error(
        "Enter a PostgreSQL host, database, user, and valid port.",
      );
    if (db.mode === "sqlite" && db.link && !db.database)
      throw new Error("Choose an existing SQLite database file.");
    if (
      input.setupAttemptId != null &&
      (typeof input.setupAttemptId !== "string" ||
        input.setupAttemptId.length > 80)
    )
      throw new Error("Invalid setup attempt.");
    const creating = db.mode === "sqlite" ? !db.link : !!db.createNewDatabase;
    const existing = this.settings.profiles.find(
      (p) =>
        (!creating ||
          (input.setupAttemptId &&
            p.setupAttemptId === input.setupAttemptId)) &&
        p.mode === db.mode &&
        p.folder === input.folder &&
        p.modelId === input.modelId &&
        ((db.mode === "sqlite" && ((!db.link && !db.replace) || p.database === db.database)) ||
          (p.host === db.host &&
            p.port === db.port &&
            p.database === db.database &&
            p.user === db.user)),
    );
    if (existing && !db.reembedModel) {
      const result = await this.switch(existing.id, db.password);
      if (input.batchSize != null) {
        existing.batchSize = input.batchSize;
        await this.save();
      }
      return result;
    }
    if (db.mode === "sqlite" && db.replace) return this.replaceSetupDatabase(input);
    return this.add({
      setupAttemptId: input.setupAttemptId,
      mode: db.mode,
      batchSize: input.batchSize,
      folder: input.folder,
      modelId: input.modelId,
      name: path.basename(input.folder),
      ...(db.mode === "postgres"
        ? {
            host: db.host,
            port: db.port,
            database: db.database,
            user: db.user,
            password: db.password,
            createDatabase: !!db.createDatabase,
            createNewDatabase: !!db.createNewDatabase,
            reembedModel: db.reembedModel === true,
            expectedModelId: db.expectedModelId,
          }
        : db.link
          ? { database: db.database }
          : {}),
    });
  }
  async replaceSetupDatabase(input) {
    this.manager.assertIdle();
    const folder = await this.manager.allowFolder(input.folder);
    const selected = input.database;
    this.manager.model(input.modelId);
    const find = async () => (await require('./sqlite-discovery.cjs').discoverSQLite(folder))
      .find(item => item.database === selected.database && item.fingerprint === selected.fingerprint);
    if (!await find()) throw new Error('The detected database changed. Check the folder again.');
    const previous = this.settings.profiles.find(p=>p.mode==='sqlite' && p.database===selected.database);
    const profile = {
      ...previous,
      id: previous?.id || randomUUID(), setupAttemptId: input.setupAttemptId,
      name: previous?.name || path.basename(folder), mode:'sqlite', folder,
      database:selected.database, modelId:input.modelId, libraryId:randomUUID(),
      pathFormat:libraryPaths.FORMAT, searchRevision:randomUUID(), needsRecompute:false,
      batchSize:input.batchSize || 1, backendId:this.manager.state.activeBackend,
      autoRecalculateAfterSync:previous?.autoRecalculateAfterSync !== false,
    };
    const staged = path.join(folder,'.ivs-new-'+randomUUID()+'.tmp');
    const claim = await fs.open(staged,'wx'); await claim.close();
    let moved = false;
    try {
      const db = new Database({...profile,database:staged});
      try {
        await db.transaction(async()=>{
          await db.init(this.model(profile).dimension);
          await db.saveLibraryMetadata({...profile,weightIdentity:await this.weightIdentity(profile)});
        });
      } finally { await db.close(); }
      if (!await find()) throw new Error('The detected database changed. Check the folder again.');
      await require('./library-storage.cjs').deleteLibraryDatabase({...profile,database:selected.database},'',undefined,this.trash);
      // Do not overwrite a file which appeared while the old file was being binned.
      await fs.copyFile(staged,selected.database,require('node:fs').constants.COPYFILE_EXCL);
      moved = true;
      // The staging file is application-created but still follows the bin policy.
      await this.trash(staged).catch(error=>this.manager.log?.(`Could not bin staging file: ${error.message}\n`));
      if (previous) Object.assign(previous,profile);
      else this.settings.profiles.push(profile);
      // Every connection to this file now sees the replacement's identity/model.
      for (const alias of this.settings.profiles.filter(p=>p.mode==='sqlite' && p.database===selected.database)) {
        Object.assign(alias,{libraryId:profile.libraryId,modelId:profile.modelId,searchRevision:randomUUID(),needsRecompute:false});
        delete this.settings.filters[alias.id];
        this.onSearchInvalidated?.({profileId:alias.id,modelId:alias.modelId,searchRevision:alias.searchRevision});
      }
      this.health = null;
      await this.save();
      return this.switch(profile.id);
    } finally {
      if (!moved) await this.trash(staged).catch(()=>{});
    }
  }
  async add(input) {
    this.manager.assertIdle();
    const id = randomUUID(),
      mode = input.mode === "postgres" ? "postgres" : "sqlite";
    const folder = await this.manager.allowFolder(
      input.folder || this.manager.state.folder,
    );
    this.manager.model(input.modelId || this.manager.state.modelId);
    const profile = {
      id,
      setupAttemptId: input.setupAttemptId,
      name: String(input.name || "Library").slice(0, 120),
      mode,
      folder,
      modelId: input.modelId || this.manager.state.modelId,
      database:
        mode === "sqlite"
          ? input.database || path.join(folder, id + ".sqlite")
          : String(input.database || ""),
      host: String(input.host || "localhost"),
      port: Number(input.port) || 5432,
      user: String(input.user || ""),
      batchSize: Math.max(1, Math.min(100, Number(input.batchSize) || 1)),
      backendId: input.backendId || this.manager.state.activeBackend || null,
      analytics: input.analytics || {},
      autoRecalculateAfterSync: input.autoRecalculateAfterSync !== false,
    };
    if (mode === "postgres" && !profile.database)
      throw new Error("Enter a database name.");
    if (mode === "postgres" && input.createDatabase) {
      const admin = new Database(
        { ...profile, database: "postgres" },
        input.password ||
          this.credentials.get(
            `${profile.host}:${profile.port}:${profile.user}`,
          ),
      );
      try {
        const exists = await admin.query(
          "SELECT datname FROM pg_database WHERE datname=?",
          [profile.database],
        );
        if (exists.length && input.createNewDatabase)
          throw new Error(
            "This PostgreSQL database already exists. Choose Link existing PostgreSQL database or use a different name.",
          );
        if (!exists.length)
          await admin.query(
            'CREATE DATABASE "' + profile.database.replace(/"/g, '""') + '"',
          );
      } finally {
        await admin.close();
      }
    }
    await requireRootDatabase(profile, { allowMissing: !input.database });
    if (profile.mode === "sqlite" && input.database)
      await this.requireDatabase(profile);
    const db = new Database(
      profile,
      input.password ||
        this.credentials.get(`${profile.host}:${profile.port}:${profile.user}`),
    );
    try {
      const exists = db.sqlite
        ? (
            await db.query(
              "SELECT name FROM sqlite_master WHERE type='table' AND name='images'",
            )
          ).length
        : (
            await db.query(
              "SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='images'",
            )
          ).length;
      let databaseIdentity = await this.weightIdentity(profile), resetModel = false;
      if (exists) {
        const stored = await db.libraryMetadata();
        resetModel = mode === 'postgres' && input.reembedModel === true && !!stored.modelId && stored.modelId !== profile.modelId;
        if (resetModel && input.expectedModelId !== stored.modelId)
          throw new Error('Database library details have changed. Reconnect the database before embedding.');
        if (stored.modelId && stored.modelId !== profile.modelId && !resetModel)
          throw new Error(
            "Choose the embedding model stored in this database: " +
              stored.modelId,
          );
        if (!resetModel) databaseIdentity = stored.weightIdentity;
        const sample = (
          await db.query(
            "SELECT embedding FROM images WHERE embedding IS NOT NULL LIMIT 1",
          )
        )[0];
        if (
          !resetModel && sample &&
          vector(sample.embedding).length !== this.model(profile).dimension
        )
          throw new Error("Choose the embedding model used by this database.");
        profile.libraryId = stored.libraryId;
        profile.pathFormat = stored.pathFormat;
      } else {
        profile.pathFormat = libraryPaths.FORMAT;
      }
      profile.libraryId ||= randomUUID();

      await db.transaction(async () => {
        await db.init(this.model(profile).dimension);
        if (resetModel) {
          await db.resetEmbeddingModel(this.model(profile).dimension);
          profile.needsRecompute = true;
          await db.query("INSERT INTO ivs_library_metadata(key,value) VALUES ('embeddingCacheGeneration',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [randomUUID()]);
          await db.query("INSERT INTO ivs_library_metadata(key,value) VALUES ('rebuildPending','1') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
        }
        await db.saveLibraryMetadata({ ...profile, weightIdentity: databaseIdentity }, !resetModel);
      });
      profile.libraryId = (await db.libraryMetadata()).libraryId;
    } finally {
      await db.close();
    }
    if (input.password)
      this.credentials.set(
        `${profile.host}:${profile.port}:${profile.user}`,
        input.password,
      );
    const registered = mode === 'postgres' && this.settings.profiles.find(p=>p.mode === mode && p.host === profile.host && p.port === profile.port && p.user === profile.user && p.database === profile.database && p.folder === profile.folder);
    if (registered) {
      Object.assign(profile, {id:registered.id, name:registered.name, analytics:registered.analytics,
        autoRecalculateAfterSync:registered.autoRecalculateAfterSync !== false});
      Object.assign(registered, profile);
    }
    else this.settings.profiles.push(profile);
    if (input.reembedModel) {
      for (const alias of this.settings.profiles.filter(p=>p.mode === 'postgres' && p.host === profile.host && p.port === profile.port && p.database === profile.database)) {
        alias.modelId = profile.modelId; alias.needsRecompute = true;
        await this.invalidateSearch(alias);
      }
    }
    await this.switch(profile.id);
    return this.snapshot();
  }
  connectionState(profile) {
    const status =
      profile?.mode === "postgres"
        ? this.libraryConnections.get(profile.id) || "unknown"
        : "ready";
    return {
      status,
      locked: status !== "ready",
      passwordRequired: status === "password",
    };
  }
  async connectProfile(p, password, isCurrent = () => true) {
    this.manager.operations.assertAvailable();
    const key = `${p.host}:${p.port}:${p.user}`;
    try {
      await this.requireDatabase(p);
      const check = new Database(p, password ?? this.credentials.get(key));
      let stored;
      try {
        await check.query("SELECT id FROM images LIMIT 1");
        stored = await check.libraryMetadata();
        if (stored.modelId) this.manager.model(stored.modelId);
      } finally {
        await check.close();
      }
      // A closed/reloaded password dialog cannot save credentials afterwards.
      if (!isCurrent()) return false;
      p.libraryId = stored.libraryId;
      p.pathFormat = stored.pathFormat;
      if (stored.modelId && p.modelId !== stored.modelId) {
        p.modelId = stored.modelId;
        await this.invalidateSearch(p);
      }
      if (!isCurrent()) return false;
      this.libraryConnections.set(p.id, "ready");
      this.connectionErrors.delete(p.id);
      if (p.mode === "postgres" && password !== undefined)
        this.credentials.set(key, password);
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      const needsPassword =
        p.mode === "postgres" &&
        require("./postgres-errors.cjs").authenticationRequired(error);
      const message =
        p.mode === "sqlite"
          ? error.message
          : needsPassword
            ? "Could not sign in to PostgreSQL. Check the username, password, and server login rules."
            : "Could not connect to this library’s database. Check the server, username and password in Maintenance.";
      this.connectionErrors.set(p.id, message);
      this.libraryConnections.set(
        p.id,
        needsPassword ? "password" : "unavailable",
      );
      if (needsPassword && password === undefined) this.credentials.delete(key);
      throw new Error(message);
    }
  }
  async switch(id, password, { allowUnavailable = false } = {}) {
    this.manager.operations.assertAvailable();
    const p = this.settings.profiles.find((p) => p.id === id);
    if (!p) throw new Error("Unknown library");
    if (!this.manager.libraryBusy(p)) {
      try {
        await this.connectProfile(p, password);
      } catch (error) {
        if (!allowUnavailable) throw error;
      }
    }
    if (this.settings.active !== id) this.health = null;
    this.settings.active = id;
    this.settings.recentLibraries = [
      id,
      ...(this.settings.recentLibraries || []).filter(
        (previous) => previous !== id,
      ),
    ];
    if (taskContext.getStore()) taskContext.getStore().profileId = id;
    this.manager.state.folder = p.folder;
    this.manager.state.modelId = p.modelId;
    if (this.manager.restoreDeviceSelection) {
      await this.manager.restoreDeviceSelection(p.backendId);
    } else if (
      p.backendId &&
      this.manager.state.installed?.[p.backendId]?.status === "ready"
    )
      this.manager.state.activeBackend = p.backendId;
    await this.manager.save();
    this.manager.emit();
    await this.save();
    return this.snapshot();
  }
  async removeProfile(input) {
    this.manager.assertLibraryAvailable(this.settings.profiles.find(p => p.id === input.id));
    const profile = this.settings.profiles.find((p) => p.id === input.id);
    if (!profile) throw new Error("Unknown library");
    if (input.deleteDatabase) {
      const sameDatabase = async (other) => {
        if (other.id === profile.id || other.mode !== profile.mode)
          return false;
        if (profile.mode === "postgres")
          return (
            other.host === profile.host &&
            Number(other.port) === Number(profile.port) &&
            other.database === profile.database
          );
        const [a, b] = await Promise.all([
          fs.realpath(other.database).catch(() => path.resolve(other.database)),
          fs
            .realpath(profile.database)
            .catch(() => path.resolve(profile.database)),
        ]);
        return a === b;
      };
      for (const other of this.settings.profiles)
        if (await sameDatabase(other))
          throw new Error(
            "Another library uses this database. Remove that connection before deleting the database.",
          );
      await require("./library-storage.cjs").deleteLibraryDatabase(
        profile,
        input.password ||
          this.credentials.get(
            `${profile.host}:${profile.port}:${profile.user}`,
          ),
        undefined,
        this.trash,
      );
    }
    this.settings.profiles = this.settings.profiles.filter(
      (p) => p.id !== profile.id,
    );
    this.settings.recentLibraries = (this.settings.recentLibraries || []).filter(id => id !== profile.id);
    delete this.settings.filters[profile.id];
    this.connectionErrors.delete(profile.id);
    this.libraryConnections.delete(profile.id);
    if (this.settings.active === profile.id) {
      this.settings.active = null;
      if (taskContext.getStore()) taskContext.getStore().profileId = null;
      this.manager.state.folder = "";
      this.health = null;
    }
    const key = `${profile.host}:${profile.port}:${profile.user}`;
    if (
      !this.settings.profiles.some(
        (p) => `${p.host}:${p.port}:${p.user}` === key,
      )
    )
      this.credentials.delete(key);
    await this.save();
    await this.manager.save();
    this.manager.emit();
    return this.snapshot();
  }
  async update(input) {
    this.manager.assertLibraryAvailable(this.profile);
    if (!this.profile) throw new Error("Select a library first.");
    const profile = this.profile,
      modelId = input.modelId || profile.modelId;
    this.manager.model(modelId);
    const folder = input.folder
      ? await this.manager.allowFolder(input.folder)
      : profile.folder;
    const modelChanged = modelId !== profile.modelId,
      folderChanged = folder !== profile.folder;
    const candidate = {
      ...profile,
      folder,
      database: profile.mode === "sqlite" && folderChanged
        ? path.join(folder, path.basename(profile.database))
        : profile.database,
    };
    await this.requireDatabase(candidate);
    if (!modelChanged && !folderChanged) return this.snapshot();
    const previous = { ...profile };
    const db = new Database(candidate,
      this.credentials.get(`${profile.host}:${profile.port}:${profile.user}`));
    try {
      if (profile.mode === "sqlite" && folderChanged) {
        const stored = await db.libraryMetadata();
        if (!profile.libraryId || stored.libraryId !== profile.libraryId ||
            stored.modelId !== profile.modelId)
          throw new Error("Choose the folder containing this library’s SQLite database.");
      }
      try {
        await db.transaction(async () => {
          if (modelChanged) {
            if (!db.sqlite) {
              await db.query("DROP INDEX IF EXISTS images_embedding_hnsw");
              await db.query(
                `ALTER TABLE images ALTER COLUMN embedding TYPE vector(${this.model({ modelId }).dimension}) USING NULL`,
              );
            } else await db.query("UPDATE images SET embedding=NULL");
          }
          if (modelChanged)
            await db.query(
              `UPDATE images SET min_distance=NULL,density=NULL,predicted_score=NULL,avg_dist2scored=NULL,affected=1,${Array.from({ length: 10 }, (_, i) => `nearest_path_${i + 1}=NULL`).join(",")}`,
            );
          if (modelChanged)
            await db.saveLibraryMetadata({
              ...profile,
              modelId,
              ...(modelChanged
                ? { weightIdentity: await this.weightIdentity({ modelId }) }
                : {}),
            });
          Object.assign(profile, {
            folder,
            database: candidate.database,
            modelId,
            ...(modelChanged ? { needsRecompute: true } : {}),
          });
          await this.save();
        });
      } catch (error) {
        Object.assign(profile, previous);
        await this.save();
        throw error;
      }
    } finally {
      await db.close();
    }
    this.connectionErrors.delete(profile.id);
    if (modelChanged || folderChanged) await this.invalidateSearch(profile);
    this.manager.state.folder = folder;
    this.manager.state.modelId = modelId;
    this.health = null;
    await this.manager.save();
    this.manager.emit();
    return this.snapshot();
  }
  async ensure() {
    if (!this.profile) {
      if (!this.manager.state.folder)
        throw new Error("Choose an image folder first.");
      if (!this.ensurePromise) {
        const create = () =>
          this.add({ name: path.basename(this.manager.state.folder) });
        this.ensurePromise = (
          this.manager.operations
            ? this.manager.operations.run(create)
            : create()
        ).finally(() => {
          this.ensurePromise = null;
        });
      }
      await this.ensurePromise;
    }
    return this.profile;
  }
  async createMissingDatabase() {
    const profile = this.profile;
    if (profile?.mode !== "sqlite" || !(await this.databaseStatus(profile.id)).missing)
      return;
    const folder = await this.manager.allowFolder(profile.folder);
    this.manager.checkCancelled();
    const replacement = {
      ...profile,
      folder,
      database: path.join(folder, randomUUID() + ".sqlite"),
      libraryId: randomUUID(),
      pathFormat: libraryPaths.FORMAT,
      needsRecompute: true,
      searchRevision: randomUUID(),
    };
    const weightIdentity = await this.weightIdentity(replacement);
    // Claim a new filename exclusively; never open or overwrite an unrelated file.
    const file = await fs.open(replacement.database, "wx");
    await file.close();
    let committed = false;
    try {
      const db = new Database(replacement);
      try {
        await db.transaction(async () => {
          await db.init(this.model(replacement).dimension);
          await db.saveLibraryMetadata({ ...replacement, weightIdentity });
          await db.query("INSERT INTO ivs_library_metadata(key,value) VALUES ('rebuildPending','1')");
        });
      } finally {
        await db.close();
      }
      this.manager.checkCancelled();
      const previous = { ...profile };
      Object.assign(profile, replacement);
      try { await this.save(); }
      catch (error) { Object.assign(profile, previous); throw error; }
      committed = true;
      this.connectionErrors.delete(profile.id);
      this.health = null;
      this.rebuildPending = true;
      this.manager.job.libraryId = profile.libraryId;
      this.onSearchInvalidated?.({ profileId: profile.id, modelId: profile.modelId, searchRevision: profile.searchRevision });
      this.manager.log(`Created SQLite library database: ${profile.database}\n`);
    } finally {
      if (!committed)
        await this.trash(replacement.database).catch(error => {
          this.manager.log(`Could not bin unfinished database ${replacement.database}: ${error.message}\n`);
        });
    }
  }
  async requireDatabase(profile) {
    await requireRootDatabase(profile);
  }
  async databaseStatus(id) {
    const profile = this.settings.profiles.find(p => p.id === id);
    if (!profile) throw new Error("Unknown library");
    try {
      await this.requireDatabase(profile);
      return { missing: false, database: profile.database };
    } catch (error) {
      if (error.code === "ENOENT")
        return { missing: true, database: null };
      throw error;
    }
  }
  async db(options = {}) {
    await this.ensure();
    const p = this.profile;
    await this.requireDatabase(p);
    return new Database(
      p,
      this.credentials.get(`${p.host}:${p.port}:${p.user}`),
      options,
    );
  }
  async withDB(work, options = {}) {
    const db = await this.db(options);
    try {
      return await work(db);
    } finally {
      await db.close();
    }
  }
  async rows() {
    return this.withDB((db) => db.query("SELECT * FROM images"));
  }
  public(row) {
    const { embedding, ...rest } = row;
    return rest;
  }
  filter(rows, input = {}) {
    const f = query.normalize(input);
    for (const key of [
      "scoreMin",
      "scoreMax",
      "distanceMin",
      "distanceMax",
      "predictedMin",
      "predictedMax",
      "confidenceMin",
      "confidenceMax",
      "similarityMin",
      "similarityMax",
    ]) {
      if (f[key] != null && f[key] !== "" && !Number.isFinite(Number(f[key])))
        throw new Error(`Invalid numeric filter: ${key}`);
    }
    if (f.before && !Number.isFinite(new Date(f.before).getTime()))
      throw new Error("Enter a valid sidecar date.");
    return rows.filter((r) => {
      if (f.ids && !f.ids.map(Number).includes(r.id)) return false;
      if (
        f.query &&
        !(
          f.searchScope === "path"
            ? r.file_path
            : f.searchScope === "filename"
              ? `${r.file_name} ${r.file_path}`
              : `${r.file_name} ${r.file_path} ${r.tags || ""}`
        )
          .toLowerCase()
          .includes(String(f.query).toLowerCase())
      )
        return false;
      if ((f.ranking || f.measured) && (!r.embedding || r.min_distance == null))
        return false;
      if (f.unscored && r.score != null) return false;
      if (f.hideUnscored && r.score == null) return false;
      if (f.hideUnpredicted && r.predicted_score == null) return false;
      for (const [key, min, max] of [
        ["score", "scoreMin", "scoreMax"],
        ["min_distance", "distanceMin", "distanceMax"],
        ["predicted_score", "predictedMin", "predictedMax"],
        ["avg_dist2scored", "confidenceMin", "confidenceMax"],
      ]) {
        if (
          r[key] == null &&
          ["score", "predicted_score", "avg_dist2scored"].includes(key)
        )
          continue;
        if (
          f[min] !== "" &&
          f[min] != null &&
          (r[key] == null || r[key] < Number(f[min]))
        )
          return false;
        if (
          f[max] !== "" &&
          f[max] != null &&
          (r[key] == null || r[key] > Number(f[max]))
        )
          return false;
      }
      if (
        f.before &&
        (r.sidecar_mtime == null || r.sidecar_mtime >= f.beforeTimestamp)
      )
        return false;
      return true;
    });
  }
  async libraryLeaderboard(id) {
    const profile = this.settings.profiles.find((p) => p.id === id);
    if (!profile) throw new Error("Unknown library");
    await this.requireDatabase(profile);
    const saved = {
      ...(this.settings.filters[id]?.Leaderboard || {}),
      ...(this.settings.filters.globalScore || {}),
    };
    const ranking =
      saved.ranking ||
      (saved.sort === "density"
        ? saved.desc
          ? "highest_density"
          : "lowest_density"
        : saved.desc
          ? "longest_nearest"
          : "shortest_nearest");
    const { sql, values, f } = query.where({
      ranking,
      scoreMin: saved.scoreMin ?? 0,
      scoreMax: saved.scoreMax ?? 10,
      hideUnscored: !!saved.hideUnscored,
      distanceMin: saved.distanceMin ?? 0,
      distanceMax: saved.distanceMax ?? 2,
    });
    const db = new Database(
      profile,
      this.credentials.get(`${profile.host}:${profile.port}:${profile.user}`),
      { readOnly: true },
    );
    try {
      return await db.query(
        `SELECT ${this.columns()} FROM images WHERE ${sql} ORDER BY ${query.order(f, db.sqlite)} LIMIT ?`,
        [...values, 4],
      );
    } finally {
      await db.close();
    }
  }
  async list(input = {}) {
    const { sql, values, f } = query.where(input);
    const offset = Math.max(0, Math.floor(Number(f.offset) || 0)),
      limit = Math.max(1, Math.min(200, Math.floor(Number(f.limit) || 60)));
    return this.withDB(async (db) => {
      const total = Number(
        (
          await db.query(
            `SELECT COUNT(*) AS count FROM images WHERE ${sql}`,
            values,
          )
        )[0].count,
      );
      const items = await db.query(
        `SELECT ${this.columns()} FROM images WHERE ${sql} ORDER BY ${query.order(f, db.sqlite)} LIMIT ? OFFSET ?`,
        [...values, limit, offset],
      );
      return { total, items };
    });
  }
  columns() {
    return "id,file_name,file_path,score,tags,sidecar_mtime,min_distance,density,predicted_score,avg_dist2scored";
  }
  async row(id) {
    return this.withDB(async (db) => {
      const row = (
        await db.query("SELECT * FROM images WHERE id=?", [Number(id)])
      )[0];
      if (!row) throw new Error("Image no longer exists in this library.");
      return row;
    });
  }
  localPath(file, profile = this.profile) {
    return libraryPaths.toLocal(profile.folder, file);
  }
  async safe(file, profile = this.profile) {
    file = this.localPath(file, profile);
    const root = await fs.realpath(profile.folder),
      real = await fs.realpath(file);
    const relative = path.relative(root, real);
    if (
      relative.startsWith(".." + path.sep) ||
      path.isAbsolute(relative) ||
      relative === ".."
    )
      throw new Error("This image is outside the library folder.");
    if ((await fs.lstat(file)).isSymbolicLink())
      throw new Error("Symbolic-link images cannot be changed.");
    return real;
  }
  async restoreCachedLibrary() {
    const initialProfile = this.profile;
    const identity = p => p && JSON.stringify([p.id,p.folder,p.database,p.host,p.port,p.user,p.modelId,p.backendId,p.searchRevision,p.needsRecompute]);
    const initialIdentity = identity(initialProfile);
    if (!this.profile || this.connectionErrors.has(this.profile.id)) return false;
    if (
      this.profile.mode === "postgres" &&
      !this.credentials.has(
        `${this.profile.host}:${this.profile.port}:${this.profile.user}`,
      )
    )
      return false;
    if (this.manager.activeTasks().length) return false;
    this.manager.operations.assertAvailable();
    const count = await this.withDB((db) =>
      db.query("SELECT COUNT(*) AS count FROM images"),
    );
    if (Number(count[0].count) > 0) return false;
    const status = await this.withDB((db) => db.pathStatus());
    if (!status.valid || status.stored.rebuildPending === "1") return false;
    this.profile.libraryId = status.stored.libraryId;
    this.profile.pathFormat = status.stored.pathFormat;

    const cache = path.join(this.manager.root, "embeddings.sqlite");
    try {
      await fs.access(cache);
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
    const source = new DatabaseSync(cache, { readOnly: true });
    let cached = 0;
    try {
      if (status.stored.embeddingCacheGeneration) {
        const hasGenerations = source
          .prepare("SELECT name FROM sqlite_master WHERE name='library_cache_generations' AND type='table'")
          .get();
        if (
          !hasGenerations ||
          source
            .prepare("SELECT generation FROM library_cache_generations WHERE library_id=?")
            .get(this.profile.libraryId)?.generation !== status.stored.embeddingCacheGeneration
        )
          return false;
      }
      if (
        !source
          .prepare(
            "SELECT name FROM sqlite_master WHERE name='library_embeddings' AND type='table'",
          )
          .get()
      )
        return false;
      const model = this.model();
      cached = Number(
        source
          .prepare(
            "SELECT COUNT(*) AS count FROM library_embeddings WHERE library_id=? AND model=? AND pretrained=?",
          )
          .get(this.profile.libraryId, model.model, await this.weightIdentity())
          .count,
      );
    } finally {
      source.close();
    }
    if (!cached) return false;
    // Deleted libraries can still have old vectors in the incremental cache.
    // Do not resurrect missing files or turn an intentionally empty library into a startup error.
    const checkSource = new DatabaseSync(cache, { readOnly: true });
    let hasLiveImage = false;
    try {
      const model = this.model();
      const files = checkSource
        .prepare(
          "SELECT path FROM library_embeddings WHERE library_id=? AND model=? AND pretrained=?",
        )
        .all(this.profile.libraryId, model.model, await this.weightIdentity());
      for (const file of files) {
        try {
          await this.safe(file.path);
          hasLiveImage = true;
          break;
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
    } finally {
      checkSource.close();
    }
    if (!hasLiveImage || this.profile !== initialProfile || identity(this.profile) !== initialIdentity || this.manager.activeTasks().length) return false;
    this.manager.start("library-sync", () =>
      this.importEmbeddings({ expectedImages: cached }),
    );
    await this.manager.task;
    if (this.manager.job.phase !== "complete")
      throw new Error(this.manager.job.message);
    return true;
  }
  async importEmbeddings(result = {}) {
    if (!this.profile) {
      // Setup finishes before there is a library profile.
      const id = randomUUID();
      this.settings.profiles.push({
        id,
        name: path.basename(this.manager.state.folder),
        folder: this.manager.state.folder,
        mode: "sqlite",
        database: path.join(this.manager.state.folder, id + ".sqlite"),
        modelId: this.manager.state.modelId,
        libraryId: randomUUID(),
        pathFormat: libraryPaths.FORMAT,
      });
      this.settings.active = id;
      await requireRootDatabase(this.profile, { allowMissing: true });
      const created = new Database(this.profile);
      try {
        await created.init(this.model().dimension);
        await created.saveLibraryMetadata(this.profile);
      } finally {
        await created.close();
      }
      await this.save();
    }
    if (
      this.profile.modelId !== this.manager.state.modelId ||
      this.profile.folder !== this.manager.state.folder
    )
      throw new Error(
        "Select the library’s model and folder before embedding.",
      );
    await this.assertPortableLibrary();
    await this.prepareLibraryWeights();
    const source = new DatabaseSync(
      path.join(this.manager.root, "embeddings.sqlite"),
      { readOnly: true },
    );
    let imported = 0;
    try {
      const model = this.model(),
        rows = source
          .prepare(
            "SELECT path,embedding,dimension FROM library_embeddings WHERE library_id=? AND model=? AND pretrained=?",
          )
          .all(
            this.profile.libraryId,
            model.model,
            await this.weightIdentity(),
          );
      if (result.expectedImages > 0 && rows.length === 0)
        throw new Error(
          "Embedding finished, but no cached vectors match this library. The library was not populated.",
        );
      this.manager.progress(
        "importing",
        i18n.m("Adding {0} cached embeddings to {1}…", {
          0: rows.length,
          1: this.profile.name,
        }),
      );
      await this.withDB(async (db) => {
        await db.init(model.dimension);
        for (const r of rows) {
          this.manager.checkCancelled();
          try {
            await this.safe(r.path);
          } catch (e) {
            if (e.code === "ENOENT") continue;
            throw e;
          }
          if (r.dimension !== model.dimension)
            throw new Error("Embedding dimension mismatch");
          const existing = (
            await db.query("SELECT embedding FROM images WHERE file_path=?", [
              r.path,
            ])
          )[0];
          if (existing?.embedding) {
            const oldBytes = Buffer.from(
              new Float32Array(vector(existing.embedding)).buffer,
            );
            const newBytes = Buffer.from(
              new Float32Array(vector(r.embedding)).buffer,
            );
            if (oldBytes.equals(newBytes)) {
              imported++;
              continue;
            }
          }
          if (!this.profile.needsRecompute) {
            this.profile.needsRecompute = true;
            await this.save();
          }
          await db.query(
            "INSERT INTO images(file_name,file_path,embedding) VALUES(?,?,?) ON CONFLICT(file_path) DO UPDATE SET embedding=excluded.embedding,min_distance=NULL,density=NULL,predicted_score=NULL,avg_dist2scored=NULL",
            [
              path.posix.basename(r.path),
              r.path,
              db.vector(vector(r.embedding)),
            ],
          );
          imported++;
          await tick();
        }
      });
    } finally {
      source.close();
    }
    if (result.expectedImages > 0 && imported === 0)
      throw new Error(
        "Cached embeddings exist, but none of their image files could be imported. Check the library folder.",
      );
    this.manager.log?.(
      `Imported ${imported} image embeddings into library ${this.profile.name || this.profile.id}.\n`,
    );
    if (result.calculateAfterEmbed !== false && this.profile.needsRecompute)
      await this.recompute();
    if (result.complete === true) {
      await this.withDB((db) =>
        db.query("DELETE FROM ivs_library_metadata WHERE key='rebuildPending'"),
      );
      this.rebuildPending = false;
    }
    this.manager.progress(
      "imported",
      i18n.m("{0} images ready in {1}", {
        0: imported,
        1: this.profile.name || i18n.m("the library"),
      }),
      { imported },
    );
    return imported;
  }
  async scan() {
    await this.assertPortableLibrary();
    const manager = this.manager;
    const result = await scanFolder(this.profile.folder, {
      limit: Number.MAX_SAFE_INTEGER,
      signal: {
        get aborted() {
          return !!manager.job?.cancelled;
        },
      },
      onProgress: (count) =>
        this.manager.progress("scan", i18n.m("{0} images found", { 0: count })),
    });
    await this.withDB(async (db) => {
      for (const r of result.items) {
        this.manager.checkCancelled();
        await db.query(
          "INSERT INTO images(file_name,file_path) VALUES(?,?) ON CONFLICT(file_path) DO NOTHING",
          [r.name, libraryPaths.fromLocal(this.profile.folder, r.path)],
        );
        await tick();
      }
    });
    if (result.warnings.length) this.manager.log(result.warnings.join("\n"));
    return result.items.length;
  }
  async recompute(ids = null) {
    this.profile.needsRecompute = true;
    await this.save();
    await this.withDB((db) => recomputeMetrics(db, {
      ids,
      checkCancelled: () => this.manager.checkCancelled(),
      onProgress: (completed, total) => this.manager.progress("distances", `${completed} / ${total}`, { completed, total }),
    }), { maxConnections: workerCount() });
    this.profile.needsRecompute = false;
    await this.save();
  }
  async similar(input) {
    const { sql, values, f } = query.where(input);
    return this.withDB(async (db) => {
      let reference = input.vector;
      if (input.id) {
        const row = (
          await db.query("SELECT embedding FROM images WHERE id=?", [
            Number(input.id),
          ])
        )[0];
        if (!row?.embedding)
          throw new Error("Embed the reference image first.");
        reference = vector(row.embedding);
      }
      if (!reference)
        throw new Error("Choose a reference image or enter a query.");
      const expression = db.sqlite
        ? "ivs_distance(embedding,?)"
        : "embedding <=> ?::vector";
      const params = [db.vector(reference), ...values, Number(input.id) || -1];
      let bounds = "1=1";
      if (f.similarityMin != null && f.similarityMin !== "") {
        bounds += " AND dist<=?";
        params.push(1 - Number(f.similarityMin));
      }
      if (f.similarityMax != null && f.similarityMax !== "") {
        bounds += " AND dist>=?";
        params.push(1 - Number(f.similarityMax));
      }
      if (f.workflow !== "path-finder") {
        const conditions = [sql, "embedding IS NOT NULL", "id!=?"],
          whereValues = [...values, Number(input.id) || -1];
        for (const [key, op] of [
          ["similarityMin", "<="],
          ["similarityMax", ">="],
        ])
          if (f[key] != null && f[key] !== "") {
            conditions.push(`${expression} ${op} ?`);
            whereValues.push(db.vector(reference), 1 - Number(f[key]));
          }
        const predicate = conditions.join(" AND ");
        const total = Number(
          (
            await db.query(
              `SELECT COUNT(*) AS count FROM images WHERE ${predicate}`,
              whereValues,
            )
          )[0].count,
        );
        const items = await db.query(
          `SELECT ${this.columns()},${expression} AS dist FROM images WHERE ${predicate} ORDER BY ${expression} ${f.dissimilar ? "DESC" : "ASC"} LIMIT ? OFFSET ?`,
          [
            db.vector(reference),
            ...whereValues,
            db.vector(reference),
            Math.max(1, Math.min(200, Number(f.limit) || 20)),
            Math.max(0, Number(f.offset) || 0),
          ],
        );
        return {
          total,
          items: items.map(({ dist, ...r }) => ({
            ...r,
            similarity: 1 - Number(dist),
          })),
        };
      }
      // MATERIALIZED preserves score/date eligibility before nearest-neighbor ranking.
      const base = `WITH candidates AS MATERIALIZED (SELECT ${this.columns()},${expression} AS dist FROM images WHERE ${sql} AND embedding IS NOT NULL AND id!=?)`;
      const total = Number(
        (
          await db.query(
            `${base} SELECT COUNT(*) AS count FROM candidates WHERE ${bounds}`,
            params,
          )
        )[0].count,
      );
      const items = await db.query(
        `${base} SELECT * FROM candidates WHERE ${bounds} ORDER BY dist ${f.dissimilar ? "DESC" : "ASC"},id ASC LIMIT ? OFFSET ?`,
        [
          ...params,
          Math.max(1, Math.min(200, Number(f.limit) || 20)),
          Math.max(0, Number(f.offset) || 0),
        ],
      );
      return {
        total,
        items: items.map(({ dist, ...r }) => ({
          ...r,
          similarity: 1 - Number(dist),
        })),
      };
    });
  }
  async score(input) {
    const rules = this.settings.rules,
      steps = [...new Set(rules.map((r) => Number(r.score)))].sort(
        (a, b) => a - b,
      );
    for (const id of [...new Set(input.ids || [])]) {
      this.manager.checkCancelled();
      const row = await this.row(id);
      const file = await this.safe(row.file_path);
      let score =
        input.score == null || input.score === "" ? null : Number(input.score);
      if (input.direction) {
        if (row.score == null) continue;
        score =
          input.direction === "up"
            ? (steps.find((s) => s > row.score) ?? row.score)
            : input.workflow === "path-finder"
              ? steps.includes(row.score)
                ? ([...steps].reverse().find((s) => s < row.score) ?? null)
                : row.score - 1 <= 0 && !steps.includes(0)
                  ? null
                  : Math.max(0, row.score - 1)
              : ([...steps].reverse().find((s) => s < row.score) ?? row.score);
        if (score === row.score) continue;
      }
      if (
        score !== null &&
        (!Number.isInteger(score) || score < 0 || score > 10)
      )
        throw new Error("Score must be an integer.");
      const old = await metadata.read(file);
      let tags = metadata
        .tags(old.document)
        .filter(
          (t) =>
            score === row.score ||
            t !== rules.find((r) => Number(r.score) === row.score)?.tag,
        );
      const tag = rules.find((r) => Number(r.score) === score)?.tag;
      if (tag && !tags.includes(tag)) tags.push(tag);
      const mtime = await metadata.write(file, { tags }, { create: false });
      await this.withDB((db) =>
        db.query(
          "UPDATE images SET score=?,tags=?,sidecar_mtime=?,predicted_score=NULL,avg_dist2scored=NULL WHERE id=?",
          [score, tags.join(", "), mtime, row.id],
        ),
      );
    }
  }
  async editTags(id, tags) {
    const row = await this.row(id);
    const file = await this.safe(row.file_path);
    tags = String(tags)
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const score =
      this.settings.rules.find((r) => tags.includes(r.tag))?.score ?? null;
    const mtime = await metadata.write(file, { tags }, { create: false });
    await this.withDB((db) =>
      db.query(
        "UPDATE images SET tags=?,score=?,sidecar_mtime=?,predicted_score=NULL,avg_dist2scored=NULL WHERE id=?",
        [tags.join(", "), score, mtime, row.id],
      ),
    );
  }
  async checkHealth() {
    const result = await scanFolder(this.profile.folder, {
      limit: Number.MAX_SAFE_INTEGER,
    });
    const indexed = new Map(
      (
        await this.withDB((db) => db.query("SELECT id,file_path FROM images"))
      ).map((r) => [r.file_path, r.id]),
    );
    const missing = [],
      errors = result.warnings.map((path) => ({
        path,
        error: "Could not scan",
      }));
    for (const item of result.items) {
      this.manager.checkCancelled();
      try {
        const data = await metadata.read(item.path);
        if (data.missing)
          missing.push({
            id: indexed.get(
              libraryPaths.fromLocal(this.profile.folder, item.path),
            ),
            file_path: libraryPaths.fromLocal(this.profile.folder, item.path),
            file_name: item.name,
          });
      } catch (e) {
        errors.push({ path: item.path, error: e.message });
      }
      await tick();
    }
    return (this.health = { missing, errors, total: result.items.length });
  }
  async createSidecars(input = {}) {
    const rows = await this.withDB((db) =>
      db.query("SELECT id,file_path,score,tags FROM images"),
    );
    for (const r of rows) {
      if (input.ids && !input.ids.map(Number).includes(r.id)) continue;
      this.manager.checkCancelled();
      const file = await this.safe(r.file_path);
      const old = await metadata.read(file);
      if (!old.missing) continue;
      const tags = (r.tags || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .filter(
            (tag) => !this.settings.rules.some((rule) => rule.tag === tag),
          ),
        tag = this.settings.rules.find((rule) => rule.score === r.score)?.tag;
      if (r.score != null && !tag)
        throw new Error(
          `Add a scoring rule for score ${r.score} before creating its sidecar.`,
        );
      if (tag && !tags.includes(tag)) tags.push(tag);
      // Exclusive creation never replaces an existing sidecar.
      const YAML = require("yaml");
      await fs.writeFile(
        metadata.sidecar(file),
        "---\n" + YAML.stringify({ tags }) + "---\n",
        { flag: "wx" },
      );
      const mtime = Math.floor(
        (await fs.stat(metadata.sidecar(file))).mtimeMs / 1000,
      );
      await this.withDB((db) =>
        db.query("UPDATE images SET sidecar_mtime=? WHERE id=?", [mtime, r.id]),
      );
      await tick();
    }
    await this.checkHealth();
  }
  async metadata(input = {}) {
    const rows = await this.withDB((db) =>
      db.query(
        `SELECT id,file_path,score,tags,sidecar_mtime FROM images${input.incremental ? " WHERE score IS NULL" : ""}`,
      ),
    );
    const errors = [];
    for (const r of rows) {
      if (input.ids && !input.ids.map(Number).includes(r.id)) continue;
      this.manager.checkCancelled();
      try {
        const file = await this.safe(r.file_path);
        const data = await metadata.read(file),
          tags = metadata.tags(data.document);
        const score =
          this.settings.rules.find((rule) => tags.includes(rule.tag))?.score ??
          null;
        const mtime = data.missing
          ? null
          : Math.floor((await fs.stat(metadata.sidecar(file))).mtimeMs / 1000);
        // Existing prototype score fields are left untouched, but no longer override tag rules.
        if (
          score !== r.score ||
          mtime !== (r.sidecar_mtime == null ? null : Number(r.sidecar_mtime))
        )
          await this.withDB((db) =>
            db.query(
              "UPDATE images SET tags=?,score=?,sidecar_mtime=?,predicted_score=NULL,avg_dist2scored=NULL WHERE id=?",
              [tags.join(", "), score, mtime, r.id],
            ),
          );
        else if (tags.join(", ") !== (r.tags || ""))
          await this.withDB((db) =>
            db.query("UPDATE images SET tags=? WHERE id=?", [
              tags.join(", "),
              r.id,
            ]),
          );
      } catch (e) {
        errors.push({ path: r.file_path, error: e.message });
      }
      await tick();
    }
    await this.checkHealth();
    this.health.errors.push(...errors);
    return this.health;
  }
  async predict() {
    await this.withDB(async (db) => {
      const scored = Number(
        (
          await db.query(
            "SELECT COUNT(*) AS count FROM images WHERE score IS NOT NULL AND embedding IS NOT NULL",
          )
        )[0].count,
      );
      if (!scored)
        throw new Error(
          "Add scored images with embeddings before running prediction.",
        );
      const targets = await db.query(
        "SELECT id FROM images WHERE score IS NULL AND embedding IS NOT NULL",
      );
      for (const target of targets) {
        this.manager.checkCancelled();
        const r = (
            await db.query("SELECT embedding FROM images WHERE id=?", [
              target.id,
            ])
          )[0],
          expression = db.sqlite
            ? "ivs_distance(embedding,?)"
            : "embedding <=> ?::vector";
        const near = await db.query(
          `SELECT score,${expression} AS dist FROM images WHERE score IS NOT NULL AND embedding IS NOT NULL ORDER BY ${expression} ASC LIMIT 5`,
          [db.vector(vector(r.embedding)), db.vector(vector(r.embedding))],
        );
        await db.query(
          "UPDATE images SET predicted_score=?,avg_dist2scored=? WHERE id=? AND score IS NULL",
          [
            near.reduce((s, n) => s + Number(n.score), 0) / near.length,
            near.reduce((s, n) => s + Number(n.dist), 0) / near.length,
            target.id,
          ],
        );
        this.manager.progress(
          "predict",
          i18n.m("Predicting image {0}", { 0: target.id }),
        );
        await tick();
      }
    });
  }
  async remove(ids) {
    const wasDirty = this.profile.needsRecompute;
    const affectedIds = new Set();
    for (const id of ids) {
      const row = await this.row(id);
      for (const affected of await this.affectedIds(row.file_path))
        affectedIds.add(affected);
    }
    this.profile.needsRecompute = true;
    await this.save();
    for (const id of [...new Set(ids)]) {
      this.manager.checkCancelled();
      const r = await this.row(id);
      const file = await this.safe(r.file_path);
      await this.trash(file);
      try {
        const side = metadata.sidecar(file);
        if (
          !(await fs.lstat(side)).isSymbolicLink() &&
          !(await metadata.isShared(file))
        )
          await this.trash(side);
      } catch (e) {
        if (e.code !== "ENOENT")
          this.manager.log(`Sidecar kept: ${e.message}\n`);
      }
      await this.withDB((db) =>
        db.query("DELETE FROM images WHERE id=?", [r.id]),
      );
    }
    await this.recompute(
      wasDirty
        ? null
        : [...affectedIds].filter((id) => !ids.map(Number).includes(id)),
    );
  }
  async affectedIds(file) {
    const columns = Array.from(
      { length: 10 },
      (_, i) => `nearest_path_${i + 1}`,
    );
    return this.withDB(
      async (db) =>
        new Set(
          (
            await db.query(
              `WITH first_hop AS (SELECT * FROM images WHERE ? IN (${columns.join(",")})), second_paths AS (${columns.map((c) => `SELECT ${c} AS path FROM first_hop`).join(" UNION ")}) SELECT id FROM first_hop UNION SELECT id FROM images WHERE file_path IN (SELECT path FROM second_paths WHERE path IS NOT NULL)`,
              [file],
            )
          ).map((r) => r.id),
        ),
    );
  }
  affected(rows, file) {
    const first = rows.filter((r) =>
      Array.from({ length: 10 }, (_, i) => r[`nearest_path_${i + 1}`]).includes(
        file,
      ),
    );
    const paths = new Set(
      first.flatMap((r) =>
        Array.from({ length: 10 }, (_, i) => r[`nearest_path_${i + 1}`]),
      ),
    );
    return new Set([
      ...first.map((r) => r.id),
      ...rows.filter((r) => paths.has(r.file_path)).map((r) => r.id),
    ]);
  }
  async selectedDelete(input) {
    if (this.profile.needsRecompute) await this.recompute();
    const pending = new Set(input.ids.map(Number)),
      initial = new Map(
        (
          await this.withDB((db) =>
            db.query("SELECT id,min_distance FROM images"),
          )
        ).map((r) => [r.id, r.min_distance]),
      );
    while (pending.size) {
      this.manager.checkCancelled();
      const candidates = (
        await this.list({
          ...input,
          measured: true,
          ids: [...pending],
          offset: 0,
          limit: 200,
        })
      ).items.filter((r) => pending.has(r.id));
      const target = candidates.find(
        (r) =>
          !(
            (input.ranking === "shortest_nearest" ||
              (!input.ranking &&
                input.sort === "min_distance" &&
                !input.desc)) &&
            Math.abs((initial.get(r.id) ?? 0) - (r.min_distance ?? 0)) > 0.00001
          ),
      );
      if (!target) break;
      await this.remove([target.id]);
      pending.delete(target.id);
      await tick();
    }
  }
  async batch(input) {
    if (
      input.thresholdMode &&
      (!Number.isFinite(Number(input.threshold)) ||
        input.threshold === "" ||
        input.threshold == null ||
        Number(input.threshold) < 0 ||
        Number(input.threshold) > 2)
    )
      throw new Error("Distance threshold must be a number between 0 and 2.");
    if (
      !input.thresholdMode &&
      (!Number.isInteger(Number(input.count ?? 1)) ||
        Number(input.count ?? 1) < 1 ||
        Number(input.count ?? 1) > 100000)
    )
      throw new Error("Delete count must be an integer between 1 and 100000.");
    if (![1, 2].includes(Number(input.step ?? 1)))
      throw new Error("Delete step must be 1 or 2.");
    if (this.profile.needsRecompute) await this.recompute();
    const count = input.thresholdMode
      ? 100000
      : Math.max(1, Math.min(100000, Number(input.count) || 1));
    let deleted = 0;
    while (deleted < count) {
      this.manager.checkCancelled();
      const f = {
        ...input,
        ranking: input.ranking || (input.sort ? undefined : "shortest_nearest"),
        measured: true,
        sort: input.sort || "min_distance",
        offset: 0,
        limit: 3,
      };

      const result = await this.list(f);
      if (!result.items.length) break;
      if (
        input.thresholdMode &&
        result.items[0].min_distance >= Number(input.threshold)
      )
        break;
      const first = result.items[0],
        third = result.items[2],
        affected = await this.affectedIds(first.file_path);
      await this.remove([first.id]);
      deleted++;
      if (
        Number(input.step) === 2 &&
        deleted < count &&
        third &&
        !affected.has(third.id)
      ) {
        const refreshed = await this.row(third.id);
        if (
          this.filter([refreshed], f).length &&
          (!input.thresholdMode ||
            refreshed.min_distance < Number(input.threshold))
        ) {
          await this.remove([third.id]);
          deleted++;
        }
      }
      this.manager.progress(
        "delete",
        i18n.m("{0} images moved to Trash", { 0: deleted }),
      );
      await tick();
    }
  }
  async prune({ calculate = true } = {}) {
    await this.manager.allowFolder(this.profile.folder);
    for (const r of await this.withDB((db) =>
      db.query("SELECT id,file_path FROM images"),
    )) {
      this.manager.checkCancelled();
      try {
        await fs.access(this.localPath(r.file_path));
      } catch (e) {
        if (e.code === "ENOENT") {
          if (!this.profile.needsRecompute) {
            this.profile.needsRecompute = true;
            await this.save();
          }
          await this.withDB((db) =>
            db.query("DELETE FROM images WHERE id=?", [r.id]),
          );
        } else throw e;
      }
      await tick();
    }
    if (calculate && this.profile.needsRecompute) await this.recompute();
  }
  async stats(binSize = 0.01) {
    binSize = Math.max(0, Math.min(1, Number(binSize) || 0));
    return this.withDB(async (db) => {
      const rows = await db.query(
          `SELECT score,min_distance,predicted_score,embedding IS NOT NULL AS embedded FROM images`,
        ),
        scores = {},
        bins = new Map();
      for (const r of rows) {
        scores[r.score ?? "Unscored"] =
          (scores[r.score ?? "Unscored"] || 0) + 1;
        if (r.min_distance == null) continue;
        const x = binSize
          ? Number((Math.round(r.min_distance / binSize) * binSize).toFixed(6))
          : r.min_distance;
        const bin = bins.get(x) || {
          distance: x,
          count: 0,
          unscored: 0,
          sum: 0,
          scored: 0,
        };
        bin.count++;
        if (r.score == null) bin.unscored++;
        else {
          bin.sum += r.score;
          bin.scored++;
        }
        bins.set(x, bin);
      }
      const distribution = [...bins.values()]
        .sort((a, b) => a.distance - b.distance)
        .map((b) => ({
          ...b,
          averageScore: b.scored ? b.sum / b.scored : null,
        }));
      return {
        total: rows.length,
        embedded: rows.filter((r) => r.embedded).length,
        scored: rows.filter((r) => r.score != null).length,
        scoredEmbedded: rows.filter((r) => r.score != null && r.embedded)
          .length,
        unscoredEmbedded: rows.filter((r) => r.score == null && r.embedded)
          .length,
        predicted: rows.filter(
          (r) => r.score == null && r.predicted_score != null,
        ).length,
        scores,
        distribution,
        untapped: (
          await db.query(
            `SELECT ${this.columns()} FROM images WHERE score IS NULL AND min_distance IS NOT NULL ORDER BY min_distance DESC,id ASC LIMIT 20`,
          )
        ).map((r) => this.public(r)),
      };
    });
  }
  async task(action, input = {}) {
    await this.ensure();
    this.manager.assertLibraryAvailable(this.profile);
    const actions = {
      scan: () => this.scan(),
      distances: () => this.recompute(),
      metadata: () => this.metadata(input),
      health: () => this.checkHealth(),
      sidecars: () => this.createSidecars(input),
      predict: () => this.predict(),
      prune: () => this.prune(),
      score: () => this.score(input),
      delete: () =>
        input.recursive ? this.selectedDelete(input) : this.remove(input.ids),
      batch: () => this.batch(input),
      index: () =>
        this.withDB(async (db) => {
          if (db.sqlite)
            throw new Error("HNSW indexes apply to PostgreSQL only.");
          await db.query(
            "CREATE INDEX IF NOT EXISTS images_embedding_hnsw ON images USING hnsw (embedding vector_cosine_ops)",
          );
        }),
    };
    if (!actions[action]) throw new Error("Unknown task");
    return this.manager.start(action, actions[action]);
  }
}
module.exports = { Features };
