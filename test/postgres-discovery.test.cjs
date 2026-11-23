const test = require('node:test'), assert = require('node:assert/strict');
const {discoverPostgres} = require('../src/postgres-discovery.cjs');
test('PostgreSQL connection lists and inspects databases read-only with bounded concurrency', async () => {
  const opened=[], closed=[], queries=[]; let active=0, peak=0;
  const names=['library','foreign','locked','broken','unknown',...Array.from({length:12},(_,i)=>`other-${i}`)];
  class Pool {
    constructor(options) {this.options=options;opened.push(options); active++;peak=Math.max(peak,active);}
    async query(sql) {
      const name=this.options.database; queries.push(sql);
      await new Promise(resolve=>setTimeout(resolve,1));
      if(sql.includes('FROM pg_database'))return {rows:names.map(datname=>({datname,accessible:datname!=='locked'}))};
      if(name==='broken')throw Object.assign(new Error('denied'),{code:'42501'});
      if(sql.includes('information_schema.columns'))return {rows:(['library','unknown'].includes(name)?['id','file_path','embedding']:[]).map(column_name=>({column_name}))};
      if(sql.includes('information_schema.tables'))return {rows:[{table_name:'ivs_library_metadata'}]};
      return {rows:[{value:name==='unknown'?'unknown-model':'mobileclip2-s0'}]};
    }
    async end() {closed.push(this.options.database);active--;}
  }
  const rows=await discoverPostgres({host:' localhost ',port:5432,user:'viewer',password:'session'},Pool);
  assert.deepEqual(rows.map(row=>row.name),names);
  assert.deepEqual(rows.slice(0,5).map(row=>row.kind),['library','other','unavailable','unavailable','library']);
  assert.equal(rows[4].modelId,'unknown-model');
  assert.ok(peak<=4);assert.equal(active,0);assert.equal(opened.length,closed.length);
  assert.ok(opened.every(option=>option.options.includes('read_only=on') && option.host==='localhost'));
  assert.ok(!opened.some(option=>option.database==='locked'));
  assert.ok(queries.every(sql=>sql.startsWith('SELECT')));
});

test('PostgreSQL connection failure closes the pool and exposes a readable message', async()=>{
  let closed=false;
  class Pool {async query(){throw new AggregateError([Object.assign(new Error(),{code:'ECONNREFUSED'})]);}async end(){closed=true;}}
  await assert.rejects(discoverPostgres({host:'localhost',port:5432,user:'viewer'},Pool),/Could not reach PostgreSQL/);
  assert.equal(closed,true);
  await assert.rejects(discoverPostgres({host:'localhost',port:0,user:'viewer'},Pool),/valid port/);
});
