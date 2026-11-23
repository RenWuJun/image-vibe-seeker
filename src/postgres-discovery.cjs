const { Pool } = require('pg');
const { discoveryErrorMessage } = require('./postgres-errors.cjs');

async function discoverPostgres(input, PoolClass = Pool) {
  const port = Number(input.port);
  if (!input.host?.trim() || !input.user?.trim() || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('Enter a host, user, and valid port before discovering databases.');
  const connection = {host:input.host.trim(), port, user:input.user.trim(), password:input.password,
    connectionTimeoutMillis:5000, statement_timeout:5000, max:1,
    options:'-c default_transaction_read_only=on'};
  const server = new PoolClass({...connection, database:'postgres'});
  let names;
  try {
    names = (await server.query("SELECT datname, datallowconn AND has_database_privilege(oid, 'CONNECT') AS accessible FROM pg_database WHERE datistemplate=false ORDER BY datname")).rows;
  } catch (error) { throw new Error(discoveryErrorMessage(error)); }
  finally { await server.end(); }
  const results = Array(names.length);
  let next = 0;
  // Inspect each database without creating tables, extensions or library metadata.
  await Promise.all(Array.from({length:Math.min(4,names.length)}, async () => {
    while (next < names.length) {
      const index = next++, row = names[index];
      const item = {name:row.datname, kind:'unavailable', modelId:null};
      results[index] = item;
      if (!row.accessible) continue;
      const db = new PoolClass({...connection, database:row.datname});
      try {
        const columns = (await db.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='images'")).rows.map(c=>c.column_name);
        item.kind = ['id','file_path','embedding'].every(c=>columns.includes(c)) ? 'library' : 'other';
        if (item.kind === 'library') {
          const exists = (await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='ivs_library_metadata'")).rows;
          if (exists.length) {
            const metadata = (await db.query("SELECT value FROM ivs_library_metadata WHERE key='modelId'")).rows;
            item.modelId = metadata[0]?.value || null;
          }
        }
      } catch { item.kind = 'unavailable'; }
      finally { await db.end(); }
    }
  }));
  return results;
}
module.exports = {discoverPostgres};
