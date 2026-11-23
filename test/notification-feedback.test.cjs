const test = require('node:test');
const assert = require('node:assert/strict');
const {Tracker} = require('../src/notification-feedback.js');
const running = (id, startedAt) => ({id,kind:'sync',running:true,phase:'embedding',startedAt,completed:1,total:10});
const done = (task, finishedAt, phase='complete') => ({...task,running:false,phase,finishedAt});

test('restored history is silent; newest running task falls back to remaining work', () => {
  const tracker = new Tracker(), a = running('a',1), b = running('b',2);
  assert.deepEqual(tracker.update([done(a,3)], 10),{started:false,finished:false,sound:null});
  assert.equal(tracker.compact(10),null);
  assert.equal(tracker.update([a],20).sound,'start');
  assert.equal(tracker.update([a,b],30).sound,'start');
  assert.equal(tracker.compact(30).task.id,'b');
  assert.equal(tracker.update([a,done(b,40)],40).sound,'complete');
  assert.equal(tracker.compact(40).task.id,'a');
  tracker.update([done(a,50),done(b,40)],50);
  assert.equal(tracker.compact(50).task.id,'a');
});

test('finished summary fades once without progress, settings or language updates extending it', () => {
  const tracker = new Tracker(), task = running('a',1), finished = done(task,100);
  tracker.update([],0);tracker.update([task],1);
  assert.equal(tracker.update([{...task,completed:5}],20).sound,null);
  assert.equal(tracker.update([finished],100).finished,true);
  assert.equal(tracker.update([finished],4000).sound,null);
  assert.equal(tracker.compact(4099).fading,false);
  assert.equal(tracker.compact(4100).fading,true);
  assert.equal(tracker.compact(4700),null);
  tracker.update([running('new',5000)],5000);
  assert.equal(tracker.compact(5000).fading,false);
});

test('failure and warning sounds fire once, independent of acknowledgement and final persistence', () => {
  const tracker = new Tracker(), task=running('a',1);
  tracker.update([],0);tracker.update([task],1);
  const failing={...task,phase:'error'};
  assert.equal(tracker.update([failing],2).sound,'failure');
  assert.equal(tracker.update([{...failing,readAt:3}],3).sound,null);
  assert.equal(tracker.update([done(failing,4,'error')],4).sound,null);
  assert.equal(tracker.compact(4).task.phase,'error');
  const warning={id:'warning',kind:'sync-failures',running:false,phase:'warning',severity:'warning',parentTaskId:'a'};
  assert.equal(tracker.update([done(failing,4,'error'),warning],5).sound,'warning');
  assert.equal(tracker.compact(5).task.id,'a','issue cards must not replace the compact task');
  assert.equal(tracker.update([done(failing,4,'error'),{...warning,readAt:6}],6).sound,null);
  tracker.update([],7);
  assert.equal(tracker.compact(7),null);
});
