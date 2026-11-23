const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {DatabaseSync} = require('node:sqlite');
const {BackendManager} = require('../src/backend-manager.cjs');
const {Features} = require('../src/features.cjs');
const catalog = require('../src/catalog.cjs');
const locks = require('../src/task-locks.js');
const deferred = () => { let resolve; const promise = new Promise(r => {resolve=r;}); return {promise,resolve}; };
async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'ivs-task-scopes-')));
  const entered = deferred(), release = deferred(), calls = [];
  const manager = new BackendManager(root,()=>{}, {
    detectHardware:async()=>({vendor:'cpu',description:'Fixture CPU'}), verifyRuntime:async()=>({version:'fixture'}),
    run:async(_command,args,{onEvent}={})=>{
      if(args[1]!=='embed')return '';
      const value = flag => args[args.indexOf(flag)+1];
      const folder = value('--folder');calls.push(folder);
      if(calls.length===1){entered.resolve();await release.promise;manager.checkCancelled();}
      const db=new DatabaseSync(value('--database'));
      db.exec('CREATE TABLE IF NOT EXISTS library_embeddings(library_id TEXT,path TEXT,model TEXT,pretrained TEXT,dimension INTEGER,embedding BLOB)');
      const vector = new Float32Array(512);vector[0]=1;
      db.prepare('INSERT INTO library_embeddings VALUES(?,?,?,?,?,?)').run(value('--library-id'),'image.png',value('--model'),value('--weight-identity'),512,Buffer.from(vector.buffer));
      db.close();onEvent?.({phase:'embedding',total:1,completed:1,message:'Fixture embedded'});return '';
    },
  });
  await manager.init();
  manager.state.activeBackend='pytorch-cpu';manager.state.vendor='cpu';
  manager.state.installed['pytorch-cpu']={status:'ready',imageCodecRevision:catalog.imageCodecRevision};
  manager.state.downloaded['mobileclip2-s0']=true;
  const features=new Features(manager);await features.init();
  const profiles=[];
  for(const name of ['A','B','C']){
    const folder=path.join(root,name);await fs.mkdir(folder);await fs.writeFile(path.join(folder,'image.png'),'fixture');
    await features.add({folder,name,modelId:'mobileclip2-s0',mode:'sqlite'});await features.task('scan');await manager.task;
    profiles.push(features.profile);
  }
  t.after(async()=>{release.resolve();const jobs=[...manager.jobs.values()];for(const job of jobs)manager.cancel(job.job.id);await Promise.allSettled(jobs.map(job=>job.promise));await fs.rm(root,{recursive:true,force:true});});
  return {manager,features,profiles,entered,release,calls};
}
test('sync retains A across switches while B scoring runs independently',async t=>{
  const {manager,features,profiles:[a,b],entered,release}=await fixture(t);
  await features.switch(a.id);manager.syncNow(a.id);const taskA=manager.task;await entered.promise;
  await features.switch(b.id);
  assert.equal(manager.snapshot().folder,b.folder);
  assert.equal(manager.libraryBusy(a),true);assert.equal(manager.libraryBusy(b),false);
  assert.throws(()=>manager.start('query',async()=>{}),/embedding runtime/);
  await assert.rejects(manager.removeModel('mobileclip2-s0'),/current task/);
  await fs.writeFile(path.join(b.folder,'image.md'),'---\ntags: [favorite]\n---\n');
  await features.task('metadata');await manager.task;
  assert.equal((await features.rows())[0].score,10);
  assert.equal(manager.libraryBusy(a),true);
  release.resolve();await taskA;
  assert.equal(features.profile.id,b.id);assert.equal(manager.state.folder,b.folder);
  assert.equal((await features.stats()).embedded,0);
  await features.switch(a.id);assert.equal((await features.stats()).embedded,1);
  assert.equal(manager.history.items.find(job=>job.kind==='sync').phase,'complete');
});
test('sync queue is FIFO, cancellable, and cannot be bypassed by cancelling its middle job',async t=>{
  const {manager,features,profiles:[a,b,c],entered,release,calls}=await fixture(t);
  await features.switch(a.id);manager.syncNow(a.id);const taskA=manager.task;await entered.promise;
  await features.switch(b.id);manager.syncNow(b.id);const jobB=manager.job,taskB=manager.task;
  assert.equal(jobB.phase,'queued');assert.equal(locks.libraryBusy(manager.snapshot().tasks,b),true);
  assert.throws(()=>manager.syncNow(b.id),/current task/);
  await features.switch(c.id);manager.syncNow(c.id);const taskC=manager.task;
  manager.cancel(jobB.id);await taskB;
  assert.equal(jobB.phase,'cancelled');assert.equal(manager.libraryBusy(b),false);
  assert.deepEqual(calls,[a.folder]);
  release.resolve();await Promise.all([taskA,taskC]);
  assert.deepEqual(calls,[a.folder,c.folder]);
  assert.equal(manager.embeddingBusy(),false);
  assert.equal(features.profile.id,c.id);assert.equal((await features.stats()).embedded,1);
});
test('cancelling active sync releases the runtime to the next library',async t=>{
  const {manager,features,profiles:[a,b],entered,release,calls}=await fixture(t);
  await features.switch(a.id);manager.syncNow(a.id);const jobA=manager.job,taskA=manager.task;await entered.promise;
  await features.switch(b.id);manager.syncNow(b.id);const taskB=manager.task;
  manager.cancel(jobA.id);release.resolve();await Promise.all([taskA,taskB]);
  assert.equal(jobA.phase,'cancelled');assert.deepEqual(calls,[a.folder,b.folder]);
  assert.equal((await features.stats()).embedded,1);
});
test('foreground requests retain their library while another request switches the view',async t=>{
  const {manager,features,profiles:[a,b]}=await fixture(t);
  await features.switch(a.id);const entered=deferred(),release=deferred();
  const request=manager.withLibraryContext(a.id,async()=>{entered.resolve();await release.promise;assert.equal(features.profile.id,a.id);assert.equal(manager.state.folder,a.folder);return features.rows();});
  await entered.promise;await manager.withLibraryContext(a.id,()=>features.switch(b.id));release.resolve();
  assert.equal((await request).length,1);assert.equal(features.profile.id,b.id);
});
test('linked aliases share a library lock',()=>{
  const tasks=[{id:'task',profileId:'a',libraryId:'shared',kind:'sync',running:true}];
  assert.equal(locks.libraryBusy(tasks,{id:'alias',libraryId:'shared'}),true);
  assert.equal(locks.libraryBusy(tasks,{id:'other',libraryId:'different'}),false);
  assert.equal(locks.embeddingBusy(tasks),true);
  assert.equal(locks.embeddingBusy([{...tasks[0],kind:'metadata'}]),false);
});
test('a failed sync releases its locks and lets the next library run',async t=>{
  const {manager,features,profiles:[a,b],entered,release}=await fixture(t);
  const execute=manager.run;
  manager.run=async(command,args,options)=>{
    const result=await execute(command,args,options);
    if(args[1]==='embed' && args[args.indexOf('--folder')+1]===a.folder)throw new Error('Fixture embedding failed');
    return result;
  };
  await features.switch(a.id);manager.syncNow(a.id);const jobA=manager.job,taskA=manager.task;await entered.promise;
  await features.switch(b.id);manager.syncNow(b.id);const jobB=manager.job,taskB=manager.task;
  release.resolve();await Promise.all([taskA,taskB]);
  assert.equal(jobA.phase,'error');assert.equal(jobB.phase,'complete');
  assert.equal(manager.libraryBusy(a),false);assert.equal(manager.libraryBusy(b),false);
  assert.equal((await features.stats()).embedded,1);
});

test('windows keep independent libraries while sharing the task queue and saved preferences',async t=>{
  const {manager,features,profiles:[a,b],entered,release}=await fixture(t);
  const windows=require('../src/window-context.cjs');
  const first={id:1,initialized:true,activeId:a.id,selection:manager.windowSelection()};
  const second={id:2,initialized:true,activeId:b.id,selection:manager.windowSelection()};
  const request=(view,work)=>windows.run(view,()=>manager.withLibraryContext(view.activeId,work));
  await request(first,()=>features.switch(a.id));
  await request(second,()=>features.switch(b.id));
  assert.equal(await request(first,()=>features.snapshot().active),a.id);
  assert.equal(await request(first,()=>manager.snapshot().folder),a.folder);
  assert.equal(await request(second,()=>manager.snapshot().folder),b.folder);
  let taskA,taskB;
  await request(first,()=>{manager.syncNow(a.id);taskA=manager.task;});
  await entered.promise;
  await request(second,()=>{manager.syncNow(b.id);taskB=manager.task;assert.equal(manager.job.phase,'queued');});
  release.resolve();await Promise.all([taskA,taskB]);
  assert.equal(await request(first,()=>features.stats().then(s=>s.embedded)),1);
  assert.equal(await request(second,()=>features.stats().then(s=>s.embedded)),1);
  await request(first,()=>features.save());
  const saved=JSON.parse(await fs.readFile(path.join(features.root,'profiles.json'),'utf8'));
  assert.equal(saved.active,b.id,'background saves retain the last explicitly selected library');
  await request(first,()=>manager.setUIScale(1.2));
  assert.equal(await request(second,()=>manager.snapshot().uiScale),1.2);
  assert.equal(first.activeId,a.id);assert.equal(second.activeId,b.id);
});
