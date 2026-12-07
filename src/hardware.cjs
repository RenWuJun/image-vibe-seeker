const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const path = require('node:path');
const platformTools = require('./platform.cjs');
const execute = promisify(execFile);

async function detect({platform, arch, getGPUInfo, exec = execute}) {
  let info = {};
  let timer;
  try {
    info = await Promise.race([getGPUInfo(), new Promise(resolve => {timer=setTimeout(()=>resolve({}),2000);})]);
  } catch { /* Driver probing below remains independent. */ }
  finally { clearTimeout(timer); }
  const hardware = platformTools.hardwareFromGPU(info, platform, arch);
  if (platform === 'win32' && arch === 'x64') {
    // Electron may report only the adapter driving its window on a hybrid PC.
    let adapters = (info?.gpuDevice || []).map(device => ({
      vendorId: Number(device.vendorId), name: device.deviceString || device.vendorString,
    }));
    try {
      const {stdout} = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        'Get-CimInstance Win32_VideoController -ErrorAction Stop | Where-Object { $_.ConfigManagerErrorCode -eq 0 -and $_.InstalledDisplayDrivers -and $_.Name -notlike "Microsoft Basic*" } | Select-Object PNPDeviceID,Name | ConvertTo-Json -Compress'],
        {timeout:5000, windowsHide:true, maxBuffer:65536});
      adapters = [].concat(JSON.parse(stdout.trim() || '[]')).map(adapter => ({
        vendorId: parseInt(/^PCI\\VEN_([0-9A-F]{4})/i.exec(adapter.PNPDeviceID)?.[1], 16),
        name: adapter.Name,
      }));
    } catch { /* The Electron PCI inventory is also available without CIM. */ }
    hardware.directMLAdapters = {};
    for (const [vendor, id] of [['amd', 0x1002], ['intel', 0x8086]]) {
      const adapter = adapters.find(candidate => candidate.vendorId === id);
      if (adapter) {
        hardware.directMLAdapters[vendor] = adapter.name || (vendor === 'amd' ? 'AMD GPU' : 'Intel GPU');
      }
    }
  }
  hardware.cudaAvailable = false;
  hardware.nvidiaDevices = [];
  if (['linux','win32'].includes(platform) && arch === 'x64') {
    const candidates = ['nvidia-smi'];
    if (platform === 'win32' && process.env.SystemRoot)
      candidates.push(path.join(process.env.SystemRoot, 'System32', 'nvidia-smi.exe'));
    for (const command of candidates) {
      try {
        const {stdout} = await exec(command, ['--query-gpu=uuid,name,driver_version','--format=csv,noheader,nounits'], {timeout:3000,windowsHide:true,maxBuffer:65536});
        hardware.nvidiaDevices = stdout.trim().split(/\r?\n/).map(line => {
          const [uuid,name,driver] = line.split(',').map(value => value.trim());
          return {uuid,name,driver};
        }).filter(device => /^GPU-[\w-]+$/.test(device.uuid) && device.name && device.driver);
        if (hardware.nvidiaDevices.length) {
          hardware.vendor = 'nvidia';
          hardware.description = hardware.nvidiaDevices.map(device => device.name).join(', ');
          hardware.cudaAvailable = true;
          break;
        }
      } catch { /* A display adapter name alone does not prove the CUDA driver works. */ }
    }
  }
  const [preferred] = Object.keys(hardware.directMLAdapters || {});
  if (!hardware.cudaAvailable && preferred) {
    hardware.vendor = preferred;
    hardware.description = hardware.directMLAdapters[preferred];
  }
  return hardware;
}

async function verify(python, device, exec = execute) {
  const {stdout} = await exec(python, [platformTools.workerScript(),'verify','--device',device], {
    timeout:20000, windowsHide:true, maxBuffer:262144,
    env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONUNBUFFERED:'1'},
  });
  const line = stdout.split(/\r?\n/).find(line => line.startsWith('IVS_EVENT '));
  if (!line) throw new Error('The runtime did not report a successful device check.');
  const result = JSON.parse(line.slice(10));
  if (!result.version) throw new Error('The runtime did not report a successful device check.');
  return result;
}

function identity(backend, result, hardware) {
  if (backend.device.startsWith('dml-')) return result?.gpu ? backend.device + ':' + result.gpu : null;
  if (backend.device !== 'cuda') return backend.device;
  if (result?.uuid) return 'cuda:' + result.uuid;
  const matches = hardware.nvidiaDevices?.filter(device => device.name === result?.gpu) || [];
  if (matches.length === 1) return 'cuda:' + matches[0].uuid;
  return result?.gpu ? `cuda:${result.gpu}:${(result.capability || []).join('.')}` : null;
}
module.exports = {detect, verify, identity};
