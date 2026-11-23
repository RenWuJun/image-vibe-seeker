const { DatabaseSync } = require("node:sqlite");
const { Worker } = require("node:worker_threads");
const path = require("node:path");
const libraryPaths = require("./library-paths.cjs");
const { Pool } = require("pg");
const fields = [
  "file_name TEXT",
  "file_path TEXT UNIQUE",
  "embedding BLOB",
  "min_distance REAL",
  "density REAL",
  "score INTEGER",
  "tags TEXT",
  "sidecar_mtime BIGINT",
  "affected INTEGER",
  "predicted_score REAL",
  "avg_dist2scored REAL",
  ...Array.from({ length: 10 }, (_, i) => `nearest_path_${i + 1} TEXT`),
];
class Database {
  constructor(profile, password, options = {}) {
    this.profile = profile;
    this.sqlite = profile.mode === "sqlite";
    if (this.sqlite && !options.inline) {
      this.pending = new Map();
      this.serial = 0;
      this.worker = new Worker(path.join(__dirname, "sqlite-worker.cjs"), {
        workerData: { profile, options: { ...options, inline: true } },
      });
      this.worker.on("message", ({ id, result, error }) => {
        const request = this.pending.get(id);
        if (!request) return;
        this.pending.delete(id);
        error ? request.reject(new Error(error)) : request.resolve(result);
      });
      const fail = (error) => {
        this.connectionError = error;
        for (const request of this.pending.values()) request.reject(error);
        this.pending.clear();
      };
      this.worker.on("error", fail);
      this.worker.on("exit", () => fail(new Error("SQLite worker closed.")));
      return;
    }
    this.connection = this.sqlite
      ? new DatabaseSync(profile.database, {
          readOnly: options.readOnly === true,
        })
      : new Pool({
          host: profile.host,
          port: Number(profile.port) || 5432,
          user: profile.user,
          password,
          database: profile.database,
          connectionTimeoutMillis: 5000,
          max: options.maxConnections || 2,
        });
    if (this.sqlite) {
      this.connection.exec("PRAGMA busy_timeout=5000");
      this.connection.function(
        "ivs_distance",
        { deterministic: true },
        blobDistance,
      );
    } else
      this.connection.on("error", (error) => {
        this.connectionError = error;
      });
  }
  request(action, payload = {}) {
    if (this.connectionError) return Promise.reject(this.connectionError);
    const id = ++this.serial;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.worker.postMessage({ id, action, ...payload });
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }
  async query(sql, values = []) {
    if (this.worker) return this.request("query", { sql, values });
    if (this.connectionError) throw this.connectionError;
    if (this.sqlite) {
      const statement = this.connection.prepare(sql);
      return /^\s*(SELECT|PRAGMA|WITH)/i.test(sql)
        ? statement.all(...values)
        : statement.run(...values);
    }
    let index = 0;
    return (
      await (this.transactionClient || this.connection).query(
        values.length ? sql.replace(/\?/g, () => `$${++index}`) : sql,
        values,
      )
    ).rows;
  }
  async transaction(work) {
    if (!this.sqlite) this.transactionClient = await this.connection.connect();
    try {
      await this.query("BEGIN");
      const result = await work();
      await this.query("COMMIT");
      return result;
    } catch (error) {
      await this.query("ROLLBACK");
      throw error;
    } finally {
      if (this.transactionClient) {
        this.transactionClient.release();
        this.transactionClient = null;
      }
    }
  }
  async batch(sql, rows) {
    if (!this.sqlite) throw new Error("Batch statements require SQLite.");
    if (this.worker) return this.request("batch", { sql, rows });
    // One worker message, prepared statement and commit per batch. Never share
    // an open transaction between concurrently arriving worker requests.
    this.connection.exec("BEGIN");
    try {
      const statement = this.connection.prepare(sql);
      for (const values of rows) statement.run(...values);
      this.connection.exec("COMMIT");
    } catch (error) {
      this.connection.exec("ROLLBACK");
      throw error;
    }
  }
  async init(dimension) {
    if (!this.sqlite) await this.query("CREATE EXTENSION IF NOT EXISTS vector");
    const columns = fields.map((f) =>
      f === "embedding BLOB" && !this.sqlite
        ? `embedding vector(${Number(dimension)})`
        : f,
    );
    await this.query(
      `CREATE TABLE IF NOT EXISTS images (id ${this.sqlite ? "INTEGER PRIMARY KEY" : "SERIAL PRIMARY KEY"}, ${columns.join(",")})`,
    );
    const existing = this.sqlite
      ? (await this.query("PRAGMA table_info(images)")).map((c) => c.name)
      : (
          await this.query(
            "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='images'",
          )
        ).map((c) => c.column_name);
    for (const field of columns)
      if (!existing.includes(field.split(" ")[0]))
        await this.query(
          `ALTER TABLE images ADD COLUMN ${field.replace(" UNIQUE", "")}`,
        );
  }
  async libraryMetadata() {
    const exists = this.sqlite
      ? await this.query(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='ivs_library_metadata'",
        )
      : await this.query(
          "SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='ivs_library_metadata'",
        );
    if (!exists.length) return {};
    const rows = await this.query("SELECT key,value FROM ivs_library_metadata");
    return Object.fromEntries(rows.map((row) => [row.key, row.value]));
  }
  async resetEmbeddingModel(dimension) {
    if (!Number.isInteger(dimension) || dimension < 1) throw new Error('Invalid embedding dimension.');
    if (!this.sqlite) {
      await this.query('DROP INDEX IF EXISTS images_embedding_hnsw');
      await this.query(`ALTER TABLE images ALTER COLUMN embedding TYPE vector(${dimension}) USING NULL`);
    }
    await this.query(`UPDATE images SET embedding=NULL,min_distance=NULL,density=NULL,predicted_score=NULL,avg_dist2scored=NULL,affected=1,${Array.from({length:10},(_,i)=>`nearest_path_${i+1}=NULL`).join(',')}`);
  }
  async pathStatus() {
    const stored = await this.libraryMetadata();
    if (
      stored.pathFormat !== libraryPaths.FORMAT ||
      stored.folder !== "." ||
      !stored.libraryId
    )
      return { valid: false, stored };
    let after = null;
    while (true) {
      const rows = await this.query(
        `SELECT id,${libraryPaths.pathColumns.join(",")} FROM images${after == null ? "" : " WHERE id>?"} ORDER BY id LIMIT 1000`,
        after == null ? [] : [after],
      );
      if (!rows.length) return { valid: true, stored };
      for (const row of rows) {
        if (
          !libraryPaths.isPortable(row.file_path) ||
          libraryPaths.pathColumns
            .slice(1)
            .some(
              (key) => row[key] != null && !libraryPaths.isPortable(row[key]),
            )
        )
          return { valid: false, stored };
      }
      after = rows[rows.length - 1].id;
    }
  }
  async saveLibraryMetadata(profile, missingOnly = false) {
    await this.query(
      "CREATE TABLE IF NOT EXISTS ivs_library_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    );
    const entries = {
      modelId: profile.modelId,
      weightIdentity: profile.weightIdentity,
      libraryId: profile.libraryId,
    };
    if (profile.pathFormat === libraryPaths.FORMAT)
      Object.assign(entries, { folder: ".", pathFormat: libraryPaths.FORMAT });
    for (const [key, value] of Object.entries(entries)) {
      if (!value) continue;
      await this.query(
        "INSERT INTO ivs_library_metadata (key,value) VALUES (?,?) ON CONFLICT (key) " +
          (missingOnly ? "DO NOTHING" : "DO UPDATE SET value=excluded.value"),
        [key, value],
      );
    }
  }
  vector(value) {
    return this.sqlite
      ? Buffer.from(new Float32Array(value).buffer)
      : JSON.stringify(value);
  }
  async close() {
    if (this.worker) {
      try {
        await this.request("close");
      } finally {
        await this.worker.terminate();
      }
    } else if (this.sqlite) this.connection.close();
    else await this.connection.end();
  }
}
function vector(value) {
  if (!value) return null;
  if (typeof value === "string") return JSON.parse(value);
  if (Array.isArray(value)) return value;
  const b = Buffer.from(value);
  if (b.length % 4) throw new Error("Invalid embedding bytes");
  return Array.from({ length: b.length / 4 }, (_, i) => b.readFloatLE(i * 4));
}
function distance(a, b) {
  if (!a || !b || a.length !== b.length)
    throw new Error("Embedding dimensions do not match.");
  let dot = 0,
    aa = 0,
    bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa && bb ? Math.max(0, Math.min(2, 1 - dot / Math.sqrt(aa * bb))) : 1;
}
// SQLite supplies byte views. Read float32 values directly, without allocating
// two arrays for every candidate; preserve the same accumulation and zero norm rule.
function blobDistance(a, b) {
  if (!a || !b) return null;
  if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b))
    return distance(vector(a), vector(b));
  if (a.byteLength % 4 || b.byteLength % 4)
    throw new Error("Invalid embedding bytes");
  if (a.byteLength !== b.byteLength)
    throw new Error("Embedding dimensions do not match.");
  const av = new DataView(a.buffer, a.byteOffset, a.byteLength);
  const bv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let dot = 0,
    aa = 0,
    bb = 0;
  for (let offset = 0; offset < a.byteLength; offset += 4) {
    const x = av.getFloat32(offset, true),
      y = bv.getFloat32(offset, true);
    dot += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa && bb ? Math.max(0, Math.min(2, 1 - dot / Math.sqrt(aa * bb))) : 1;
}
module.exports = { Database, vector, distance, blobDistance };
