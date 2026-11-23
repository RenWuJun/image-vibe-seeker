const os = require('node:os');
const execFile = require('node:util').promisify(require('node:child_process').execFile);
// Electron reports KiB. macOS availability is read separately from vm_stat.
function memoryInfo(info, platform = process.platform) {
  const available = platform === 'linux' && Number.isFinite(info.available)
    ? info.available : info.free;
  return {
    availableRAMBytes: platform === "darwin" ? null : Math.max(0, Math.min(info.total, available)) * 1024,
    totalRAMBytes: info.total * 1024,
    availableVRAMBytes: null,
  };
}
function systemMemory() {
  try {
    if (process.getSystemMemoryInfo) return memoryInfo(process.getSystemMemoryInfo());
    return memoryInfo({ total: os.totalmem() / 1024, free: os.freemem() / 1024 });
  } catch { return { availableRAMBytes: null, totalRAMBytes: null, availableVRAMBytes: null }; }
}
function macAvailableRAM(output, totalBytes) {
  const pageSize = Number(output.match(/page size of (\d+) bytes/)?.[1]);
  const pages = (name) => {
    const match = output.match(new RegExp(`^Pages ${name}:\\s+(\\d+)\\.`, "m"));
    return match ? Number(match[1]) : NaN;
  };
  // vm_stat reports free separately from speculative pages. Include inactive
  // pages as reclaimable, like psutil's macOS availability calculation.
  // Do not add purgeable/file-backed counts: they overlap these page categories.
  const count = pages("free") + pages("inactive") + pages("speculative");
  if (!Number.isFinite(pageSize) || pageSize <= 0 || !Number.isFinite(count) ||
      !Number.isFinite(totalBytes) || totalBytes <= 0) return null;
  return Math.min(totalBytes, count * pageSize);
}
async function readMacAvailableRAM(totalBytes) {
  try {
    const {stdout} = await execFile('/usr/bin/vm_stat', [], {timeout: 3000, maxBuffer: 16384, env: {...process.env, LC_ALL: 'C'}});
    return macAvailableRAM(stdout, totalBytes);
  } catch { return null; }
}
function withMetalBudget(memory, budget) {
  const validBudget = Number.isFinite(budget) && budget > 0;
  return {
    ...memory,
    metalRecommendedBytes: validBudget ? budget : null,
    availableVRAMBytes: validBudget && Number.isFinite(memory.availableRAMBytes)
      ? Math.max(0, Math.min(memory.availableRAMBytes, budget)) : null,
  };
}
// Isolated macOS adapter: works before an embedding runtime is installed.
const metalProbe = 'ObjC.import("Metal"); var device = $.MTLCreateSystemDefaultDevice(); JSON.stringify({budget: Number(device.recommendedMaxWorkingSetSize)});';
let metalQuery, metalQueryTime = 0;
async function readMetalBudget() {
  if (!metalQuery || Date.now() - metalQueryTime >= 60000) {
    metalQueryTime = Date.now();
    metalQuery = execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', metalProbe], {timeout: 3000, maxBuffer: 4096})
      .then(({stdout}) => JSON.parse(stdout).budget)
      .catch(() => null);
  }
  return metalQuery;
}
async function readMemory() {
  const memory = systemMemory();
  if (process.platform !== 'darwin') {
    try {
      const {stdout} = await execFile('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], {timeout:3000, windowsHide:true});
      const mib = Number(stdout.trim().split('\n')[0]);
      if (stdout.trim() && Number.isFinite(mib) && mib >= 0) memory.availableVRAMBytes = mib * 1024 * 1024;
    } catch { /* GPU memory is unavailable without the NVIDIA driver tool. */ }
    return memory;
  }
  const [available, budget] = await Promise.all([
    readMacAvailableRAM(memory.totalRAMBytes),
    process.arch === 'arm64' ? readMetalBudget() : null,
  ]);
  return withMetalBudget({...memory, availableRAMBytes: available}, budget);
}
module.exports = { memoryInfo, readMemory, withMetalBudget, macAvailableRAM };
