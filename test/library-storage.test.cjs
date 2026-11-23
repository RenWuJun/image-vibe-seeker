const test = require('node:test');
const assert = require('node:assert/strict');
const {deleteLibraryDatabase} = require('../src/library-storage.cjs');
const profile = {mode:'postgres',host:'localhost',port:5432,user:'user',database:'images"test'};
test('PostgreSQL deletion uses an admin connection and safely quotes the exact database', async () => {
  let config, sql, ended=false;
  await deleteLibraryDatabase(profile,'session-secret', options => {
    config=options;
    return {query:async value=>{sql=value;},end:async()=>{ended=true;}};
  });
  assert.equal(config.database,'postgres');
  assert.equal(config.password,'session-secret');
  assert.equal(sql,'DROP DATABASE "images""test"');
  assert.equal(ended,true);
});
test('PostgreSQL deletion propagates errors, closes its connection and rejects system databases', async () => {
  let ended=false;
  await assert.rejects(deleteLibraryDatabase(profile,'',()=>({query:async()=>{throw new Error('database is in use');},end:async()=>{ended=true;}})),/in use/);
  assert.equal(ended,true);
  for(const database of ['postgres','template0','template1'])
    await assert.rejects(deleteLibraryDatabase({...profile,database},'',()=>{throw new Error('must not connect');}),/system databases/);
});
