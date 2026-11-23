const fs = require("node:fs/promises");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { Pool } = require("pg");

function missingDatabase() {
  return Object.assign(new Error("SQLite database missing."), { code: "ENOENT" });
}

async function requireRootDatabase(profile, { allowMissing = false } = {}) {
  if (profile.mode !== "sqlite") return;
  if (!profile.folder || !profile.database ||
      !path.isAbsolute(profile.folder) || !path.isAbsolute(profile.database))
    throw missingDatabase();
  try {
    const [folder, parent] = await Promise.all([
      fs.realpath(profile.folder), fs.realpath(path.dirname(profile.database)),
    ]);
    if (folder !== parent) throw missingDatabase();
    // Only a regular file directly inside the root is a library database.
    const stat = await fs.lstat(profile.database).catch(error => {
      if (error.code === "ENOENT" && allowMissing) return null;
      throw error;
    });
    if (stat && !stat.isFile()) throw missingDatabase();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") throw missingDatabase();
    throw error;
  }
}

async function deleteLibraryDatabase(
  profile,
  password,
  createPool = (config) => new Pool(config),
  trash = async () => {
    throw new Error("System bin is unavailable. Nothing was deleted.");
  },
) {
  if (profile.mode === "sqlite") {
    await requireRootDatabase(profile);
    // Never create a missing database during deletion or touch the image folder.
    const stat = await fs.lstat(profile.database);
    if (!stat.isFile())
      throw new Error("The database must be a regular SQLite file.");
    const db = new DatabaseSync(profile.database);
    try {
      const tables = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='images'",
        )
        .all();
      if (!tables.length)
        throw new Error("This file is not an image library database.");
      const checkpoint = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
      if (checkpoint.busy)
        throw new Error(
          "The database is in use. Close other applications and try again.",
        );
      db.exec("BEGIN EXCLUSIVE; COMMIT;");
    } finally {
      db.close();
    }
    await trash(profile.database);
    // SQLite removes its journal/WAL files when the last connection closes.
    return;
  }
  if (profile.mode !== "postgres") throw new Error("Unknown database type.");
  if (
    ["postgres", "template0", "template1"].includes(
      profile.database.toLowerCase(),
    )
  )
    throw new Error("PostgreSQL system databases cannot be deleted.");
  const pool = createPool({
    host: profile.host,
    port: Number(profile.port) || 5432,
    user: profile.user,
    password,
    database: "postgres",
    connectionTimeoutMillis: 5000,
  });
  try {
    // Do not terminate other clients; PostgreSQL rejects deletion while in use.
    await pool.query(
      'DROP DATABASE "' + profile.database.replace(/"/g, '""') + '"',
    );
  } finally {
    await pool.end();
  }
}
module.exports = { deleteLibraryDatabase, requireRootDatabase };
