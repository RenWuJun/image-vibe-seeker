const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const dialogs=require('../src/app-dialogs.cjs');
function windowFixture() {
 const win=new EventEmitter();win.isDestroyed=()=>false;
 win.webContents=new EventEmitter();win.webContents.isDestroyed=()=>false;
 win.webContents.send=(_channel,request)=>{win.request=request;};return win;
}
test('confirmation validates replies and cancels on window close or navigation',async()=>{
 for(const event of ['closed','did-start-navigation','render-process-gone']) {
  const win=windowFixture();const result=dialogs.showMessageBox(win,{buttons:['Cancel','Delete'],cancelId:0});
  await assert.rejects(dialogs.respond(win.request.id,{response:7}),/Invalid/);
  await assert.rejects(dialogs.respond('stale',{response:1}),/no longer open/);
  await assert.rejects(dialogs.showMessageBox(win,{buttons:['Cancel']}),/Close the current/);
  (event==='closed'?win:win.webContents).emit(event);
  assert.deepEqual(await result,{response:0});
  assert.equal(win.webContents.listenerCount('did-start-navigation'),0);
 }
});

test('Never show again confirms bin action, disables future prompts, and can be re-enabled',async()=>{
 const win=windowFixture();const manager={state:{showBinConfirmation:true},async setBinConfirmation(value){this.state.showBinConfirmation=value;}};
 const options={buttons:['Cancel','Move to bin'],cancelId:0};
 const first=dialogs.confirmBin(manager,win,options);
 assert.equal(win.request.options.binConfirmation,true);
 await dialogs.respond(win.request.id,{response:1,neverShowAgain:true});
 assert.equal((await first).response,1);assert.equal(manager.state.showBinConfirmation,false);
 win.request=null;assert.deepEqual(await dialogs.confirmBin(manager,win,options),{response:1});assert.equal(win.request,null);
 await manager.setBinConfirmation(true);
 const next=dialogs.confirmBin(manager,win,options);
 await dialogs.respond(win.request.id,{response:0,neverShowAgain:true});
 assert.equal((await next).response,0);assert.equal(manager.state.showBinConfirmation,true);
});
test('permanent confirmations cannot suppress future dialogs',async()=>{
 const win=windowFixture();const pending=dialogs.showMessageBox(win,{buttons:['Cancel','Permanently delete']});
 assert.equal(win.request.options.binConfirmation,undefined);
 await dialogs.respond(win.request.id,{response:1,neverShowAgain:true});
 assert.deepEqual(await pending,{response:1});
});

test('only the owning window can answer a confirmation',async()=>{
 const owner=windowFixture(),other=windowFixture();
 const pending=dialogs.showMessageBox(owner,{buttons:['Cancel','Remove']});
 await assert.rejects(dialogs.respond(owner.request.id,{response:1},other),/Untrusted request/);
 other.emit('closed');
 await dialogs.respond(owner.request.id,{response:0},owner);
 assert.deepEqual(await pending,{response:0});
});

test('password dialog retries without exposing a secret and retains the original operation context', async()=>{
 const {OperationGate}=require('../src/operation-gate.cjs');
 const gate=new OperationGate(),win=windowFixture();let attempts=0;
 const pending=gate.run(()=>dialogs.promptPassword(win,{message:'Connect'},async password=>{
  gate.assertAvailable();attempts++;
  if(password!=='fixture-secret')throw new Error('Wrong password');
 }));
 assert.equal(win.request.kind,'password');assert.equal('validate' in win.request,false);
 await assert.rejects(dialogs.respond(win.request.id,{password:12},win),/Invalid/);
 await assert.rejects(dialogs.respond(win.request.id,{password:'wrong'},win),/Wrong/);
 assert.equal(gate.owner!==null,true);
 await assert.rejects(dialogs.respond(win.request.id,{password:'fixture-secret'},windowFixture()),/Untrusted/);
 await dialogs.respond(win.request.id,{password:'fixture-secret'},win);
 assert.deepEqual(await pending,{connected:true});assert.equal(attempts,2);assert.equal(gate.owner,null);
});

test('closing the owning window invalidates an in-flight password validation',async()=>{
 const win=windowFixture();let release,stillOpen;
 const pending=dialogs.promptPassword(win,{message:'Connect'},async(_password,isCurrent)=>{await new Promise(resolve=>{release=resolve});stillOpen=isCurrent();});
 const response=dialogs.respond(win.request.id,{password:'fixture'},win);
 win.emit('closed');release();await response;
 assert.equal(stillOpen,false);assert.equal((await pending).canceled,true);
});
