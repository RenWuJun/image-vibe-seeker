const fs = require('node:fs/promises');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const fingerprint = stat => [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
async function discoverSQLite(folder) {
  const root = await fs.realpath(folder);
  const candidates = [];
  for (const entry of await fs.readdir(root, {withFileTypes:true})) {
    if (!entry.isFile() || !/\.(sqlite3?|db)$/i.test(entry.name)) continue;
    const database = path.join(root,entry.name);
    let db;
    try {
      const stat = await fs.lstat(database,{bigint:true});
      if (!stat.isFile()) continue;
      db = new DatabaseSync(database,{readOnly:true});
      const columns = db.prepare('PRAGMA table_info(images)').all().map(row=>row.name);
      if (!['id','file_path','embedding'].every(name=>columns.includes(name))) continue;
      candidates.push({database,name:entry.name,fingerprint:fingerprint(stat)});
    } catch { /* Unrelated or unreadable files are not detected library databases. */ }
    finally { db?.close(); }
  }
  return candidates.sort((a,b)=>a.name.localeCompare(b.name));
}
module.exports={discoverSQLite};
