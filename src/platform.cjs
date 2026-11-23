const path = require('node:path');
const { execFile } = require('node:child_process');
function virtualenvPython(root, platform = process.platform) {
  return platform === 'win32' ? path.join(root, 'Scripts', 'python.exe') : path.join(root, 'bin', 'python');
}
function pythonCandidates(platform = process.platform, env = process.env) {
  const candidates = env.IVS_PYTHON ? [{command:env.IVS_PYTHON,args:[]}] : [];
  if (platform === 'win32') for (const version of ['3.14','3.13','3.12','3.11']) candidates.push({command:'py',args:[`-${version}`]});
  for (const command of ['python3','python','python3.14','python3.13','python3.12','python3.11']) candidates.push({command,args:[]});
  // GUI launches on macOS may not inherit the user's shell PATH.
  if (platform === 'darwin') for (const command of ['/opt/homebrew/bin/python3.13','/opt/homebrew/bin/python3.12','/opt/homebrew/bin/python3.11','/opt/homebrew/bin/python3','/usr/local/bin/python3']) candidates.push({command,args:[]});
  return candidates;
}
function matchesArchitecture(machine, arch) {
  return arch === 'arm64' ? ['arm64','aarch64'].includes(machine.toLowerCase()) : arch === 'x64' && ['amd64','x86_64'].includes(machine.toLowerCase());
}
function windowOptions(platform = process.platform) {
  return platform === 'darwin' ? {titleBarStyle:'hiddenInset'} : {};
}
function stopProcessTree(child, platform = process.platform, force = false) {
  if (platform === 'win32') {
    execFile('taskkill', ['/PID',String(child.pid),'/T', ...(force?['/F']:[])], {windowsHide:true}, error => {if(error)try{child.kill();}catch{}});
  } else {try{process.kill(-child.pid, force?'SIGKILL':'SIGTERM');}catch{/* Process already exited. */}}
}
function hardwareFromGPU(info, platform, arch) {
  const devices = info?.gpuDevice || [];
  const vendors = devices.map(d => Number(d.vendorId));
  const vendor = vendors.includes(0x10de) ? 'nvidia' : vendors.includes(0x1002) ? 'amd' : vendors.includes(0x106b) || (platform==='darwin'&&arch==='arm64') ? 'apple' : 'cpu';
  const description = devices.map(d=>d.deviceString||d.vendorString).filter(Boolean).join(', ') || (vendor==='apple'?'Apple silicon':vendor==='cpu'?'CPU (GPU details unavailable)':vendor==='nvidia'?'NVIDIA GPU':'AMD GPU');
  return {vendor,description};
}
function workerScript(sourceDirectory = __dirname) {
  // Python cannot read Electron's virtual ASAR filesystem.
  const archiveSource = path.join("app.asar", "src");
  const directory = sourceDirectory.endsWith(path.sep + archiveSource)
    ? sourceDirectory.slice(0, -archiveSource.length) + path.join("app.asar.unpacked", "src")
    : sourceDirectory;
  return path.join(directory, "embedding_worker.py");
}
module.exports = { workerScript, virtualenvPython, pythonCandidates, matchesArchitecture, windowOptions, stopProcessTree, hardwareFromGPU };
