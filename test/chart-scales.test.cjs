const test=require('node:test'),assert=require('node:assert/strict');
const {ticks,format,fitX,zoomX}=require('../src/chart-scales.js');
test('axes fit empty, single-point and narrow data without a zero-width domain',()=>{
 assert.deepEqual(fitX([]),[0,2]);
 for(const data of [[0],[2],[0.5],[0.500001,0.500002],[NaN,Infinity]]){
  const [min,max]=fitX(data);assert.ok(min>=0&&max<=2&&max>min);
  const axis=ticks(min,max,5);assert.ok(axis.values.length>=2&&axis.values.length<=7);
  assert.equal(new Set(axis.values.map(v=>format(v,axis.step))).size,axis.values.length);
 }
});
test('tick counts and labels adapt to fractional scores and large integer counts',()=>{
 for(const max of [1,3,9.7,200,123456,1e9]){
  const axis=ticks(0,max,4,true);assert.ok(axis.step>=1);assert.ok(axis.values.every(Number.isInteger));assert.ok(axis.values.length<=6);
 }
 const axis=ticks(0,0.00004,4);assert.ok(axis.step<1);assert.ok(axis.values.every(v=>Number.isFinite(v)));
 assert.equal(new Set(axis.values.map(v=>format(v,axis.step))).size,axis.values.length);
});
test('wheel zoom keeps pointer position anchored and respects domain limits',()=>{
 const range=[0.2,0.8],fraction=0.3;const next=zoomX(range,fraction,0.5);
 assert.ok(Math.abs((next[0]+fraction*(next[1]-next[0]))-(range[0]+fraction*(range[1]-range[0])))<1e-12);
 assert.ok(next[1]-next[0]<range[1]-range[0]);
 assert.deepEqual(zoomX(range,0.5,1e10),[0,2]);
 for(const anchor of [0,0.5,1]){const r=zoomX([0,2],anchor,1e-20);assert.ok(r[0]>=0&&r[1]<=2&&r[1]>r[0]);}
});
test('horizontal panning preserves zoom span and stops at distance limits',()=>{
 const {panX}=require('../src/chart-scales.js');
 const result=panX([0.3,0.7],0.2);
 assert.ok(Math.abs(result[0]-0.5)<1e-12);
 assert.ok(Math.abs((result[1]-result[0])-0.4)<1e-12);
 assert.deepEqual(panX([0.3,0.7],-100),[0,0.39999999999999997]);
 const right=panX([0.3,0.7],100);assert.equal(right[1],2);
 assert.deepEqual(panX([0,2],1),[0,2]);
});
