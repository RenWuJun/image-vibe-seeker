const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const {Pool} = require('pg');
const {Features} = require('../src/features.cjs');
const {Database} = require('../src/database.cjs');
const catalog = require('../src/catalog.cjs');
const {FORMAT} = require('../src/library-paths.cjs');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'ivs-pg-setup-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const state = {metadata:{modelId:'unavailable-model',libraryId:'shared-library',weightIdentity:'old-weights',pathFormat:FORMAT,folder:'.'},
    row:{id:1,file_path:'image.png',score:8,tags:'keep',embedding:Array(512).fill(0)}, resets:0, fail:false};
  let snapshot;
  const queries=[];
  const query = async (sql, values=[]) => {
    queries.push(sql);
    if(sql==='BEGIN')snapshot=structuredClone(state);
    else if(sql==='ROLLBACK')Object.assign(state,snapshot);
    else if(sql.startsWith('ALTER TABLE images ALTER COLUMN embedding')) {state.row.embedding=null;state.resets++;}
    else if(sql.startsWith('UPDATE images SET embedding=NULL')) {if(state.fail)throw new Error('reset fixture failure');state.row.embedding=null;}
    else if(sql.includes('information_schema.tables')) return {rows:[{table_name:sql.includes('ivs_library_metadata')?'ivs_library_metadata':'images'}]};
    else if(sql.includes('information_schema.columns')) return {rows:['file_name','file_path','embedding','min_distance','density','score','tags','sidecar_mtime','affected','predicted_score','avg_dist2scored',...Array.from({length:10},(_,i)=>`nearest_path_${i+1}`)].map(column_name=>({column_name}))};
    else if(sql==='SELECT key,value FROM ivs_library_metadata')return {rows:Object.entries(state.metadata).map(([key,value])=>({key,value}))};
    else if(sql.startsWith('SELECT embedding FROM images'))return {rows:state.row.embedding ? [{embedding:JSON.stringify(state.row.embedding)}]:[]};
    else if(sql.startsWith('SELECT id FROM images'))return {rows:[{id:1}]};
    else if(sql.startsWith('INSERT INTO ivs_library_metadata')) {
      const key=sql.includes("('embeddingCacheGeneration'")?'embeddingCacheGeneration':sql.includes("('rebuildPending'")?'rebuildPending':values[0];
      const value=key==='embeddingCacheGeneration'?values[0]:key==='rebuildPending'?'1':values[1];
      if(!sql.includes('DO NOTHING') || !state.metadata[key])state.metadata[key]=value;
    } else if(!/^(CREATE|DROP INDEX|COMMIT)/.test(sql))throw new Error('Unexpected SQL: '+sql);
    return {rows:[]};
  };
  t.mock.method(Pool.prototype,'query',query);
  t.mock.method(Pool.prototype,'connect',async()=>({query,release(){}}));
  const manager = {root,state:{modelId:'mobileclip2-s0'},assertIdle(){},operations:{assertAvailable(){}},libraryBusy:()=>false,activeTasks:()=>[],assertLibraryAvailable(){},checkCancelled(){},emit(){},save:async()=>{},
    allowFolder:folder=>fs.realpath(folder),model:id=>{const model=catalog.models.find(m=>m.id===id);if(!model)throw new Error('Unknown model');return model;}};
  const features=new Features(manager);await features.init();
  const input={setupAttemptId:'pg-model-rebuild',folder:await fs.realpath(root),modelId:'mobileclip2-s0',database:{mode:'postgres',host:'localhost',port:5432,user:'viewer',password:'fixture',database:'photos',reembedModel:true,expectedModelId:'unavailable-model'}};
  return {features,state,input,queries};
}

test('Linking an unavailable PostgreSQL model resets vectors once, preserves scores and invalidates cache identity', async t=>{
  const {features,state,input}=await fixture(t);
  const details=await features.readLibraryMetadata(input.database);
  assert.equal(details.modelId,'unavailable-model');
  assert.equal(state.resets,0,'metadata inspection is read-only');
  await features.configureSetup(input);
  assert.equal(state.resets,1);assert.equal(state.row.embedding,null);
  assert.equal(state.row.score,8);assert.equal(state.row.tags,'keep');
  assert.equal(state.metadata.modelId,'mobileclip2-s0');
  assert.notEqual(state.metadata.weightIdentity,'old-weights');
  assert.ok(state.metadata.embeddingCacheGeneration);assert.equal(state.metadata.rebuildPending,'1');
  const generation=state.metadata.embeddingCacheGeneration;
  await features.configureSetup(input);
  assert.equal(state.resets,1);assert.equal(state.metadata.embeddingCacheGeneration,generation);
  assert.equal(features.settings.profiles.length,1);
});

test('Stale model selection and failed PostgreSQL reset cannot silently change library records', async t=>{
  const {features,state,input}=await fixture(t);
  const before=structuredClone(state);
  await assert.rejects(features.configureSetup({...input,database:{...input.database,expectedModelId:'different'}}),/details have changed/);
  assert.deepEqual(state,before);
  state.fail=true;
  await assert.rejects(features.configureSetup(input),/reset fixture failure/);
  assert.equal(state.row.score,8);assert.ok(state.row.embedding);assert.equal(state.metadata.modelId,'unavailable-model');
  assert.equal(state.resets,0);assert.equal(features.settings.profiles.length,0);
});

test('Embedding reset preserves image records and manual metadata in real SQLite storage', async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'ivs-reset-vectors-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const db=new Database({mode:'sqlite',database:path.join(root,'fixture.sqlite')});
  try {
    await db.init(2);
    await db.query('INSERT INTO images(file_path,embedding,score,tags,density) VALUES(?,?,?,?,?)',['image.png',db.vector([1,0]),8,'keep',0.5]);
    await db.transaction(()=>db.resetEmbeddingModel(512));
    const row=(await db.query('SELECT * FROM images'))[0];
    assert.equal(row.file_path,'image.png');assert.equal(row.score,8);assert.equal(row.tags,'keep');
    assert.equal(row.embedding,null);assert.equal(row.density,null);assert.equal(row.affected,1);
  } finally {await db.close();}
});
