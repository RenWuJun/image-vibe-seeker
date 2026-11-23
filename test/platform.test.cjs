const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {virtualenvPython,pythonCandidates,matchesArchitecture,windowOptions,hardwareFromGPU}=require('../src/platform.cjs');
const {backends}=require('../src/catalog.cjs');
test('virtualenv layout and Python discovery support Windows, Linux and macOS',()=>{
  assert.equal(virtualenvPython('runtime','win32'),path.join('runtime','Scripts','python.exe'));
  for(const os of ['linux','darwin'])assert.equal(virtualenvPython('runtime',os),path.join('runtime','bin','python'));
  assert.deepEqual(pythonCandidates('linux',{IVS_PYTHON:'/custom/python'})[0],{command:'/custom/python',args:[]});
  assert.ok(pythonCandidates('win32',{}).some(c=>c.command==='py'&&c.args[0]==='-3.13'));
  assert.ok(pythonCandidates('linux',{}).every(c=>!c.command.includes('homebrew')));
});
test('Python architecture aliases are normalized and incompatible interpreters rejected',()=>{
  assert.ok(matchesArchitecture('AMD64','x64'));assert.ok(matchesArchitecture('x86_64','x64'));
  assert.ok(matchesArchitecture('aarch64','arm64'));assert.ok(matchesArchitecture('arm64','arm64'));
  assert.equal(matchesArchitecture('x86_64','arm64'),false);assert.equal(matchesArchitecture('i386','x64'),false);
});
test('GPU identification uses platform-neutral PCI vendor IDs',()=>{
  assert.equal(hardwareFromGPU({gpuDevice:[{vendorId:0x10de}]},'win32','x64').vendor,'nvidia');
  assert.equal(hardwareFromGPU({gpuDevice:[{vendorId:0x1002}]},'linux','x64').vendor,'amd');
  assert.equal(hardwareFromGPU({},'darwin','arm64').vendor,'apple');
  assert.equal(hardwareFromGPU({},'linux','x64').vendor,'cpu');
});
test('CPU capability is not gated on macOS and native titlebar settings stay isolated',()=>{
  for(const [os,arch]of [['win32','x64'],['linux','x64'],['linux','arm64'],['darwin','arm64']])assert.equal(backends(os,arch).find(b=>b.vendor==='cpu').available,true);
  for(const os of ['win32','linux']){assert.deepEqual(windowOptions(os),{});assert.equal(backends(os,'x64').find(b=>b.vendor==='apple').available,false);}
  assert.equal(windowOptions('darwin').titleBarStyle,'hiddenInset');
});
test('packaged Python worker resolves outside ASAR while development keeps its source path',()=>{
 const {workerScript}=require('../src/platform.cjs');
 assert.equal(workerScript(path.join('/app','Contents','Resources','app.asar','src')),
   path.join('/app','Contents','Resources','app.asar.unpacked','src','embedding_worker.py'));
 assert.equal(workerScript(path.join('/project','src')),path.join('/project','src','embedding_worker.py'));
});
test('CUDA capability is gated by OS, architecture and detected NVIDIA hardware',()=>{
 for(const os of ['linux','win32']){
   assert.equal(backends(os,'x64',{vendor:'nvidia'}).find(b=>b.device==='cuda').available,true);
   for(const vendor of ['cpu','amd'])assert.equal(backends(os,'x64',{vendor}).find(b=>b.device==='cuda').available,false);
 }
 assert.equal(backends('darwin','arm64',{vendor:'nvidia'}).find(b=>b.device==='cuda').available,false);
 const {runtimeInstall}=require('../src/catalog.cjs');
 assert.ok(runtimeInstall({device:'cuda'},'linux')[0].includes('https://download.pytorch.org/whl/cu130'));
 assert.ok(runtimeInstall({device:'cpu'},'linux')[0].includes('https://download.pytorch.org/whl/cpu'));
 assert.equal(runtimeInstall({device:'mps'},'darwin').length,1);
});
