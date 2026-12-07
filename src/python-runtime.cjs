const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const manifest = require('./source-runtime.json');

async function exists(file) { try { await fs.access(file); return true; } catch { return false; } }
function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const capture = options.capture;
    const child = spawn(command, args, { ...options, shell: false, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
    let output = '';
    if (capture) child.stdout.on('data', chunk => { output += chunk; });
    child.once('error', reject);
    child.once('close', (code, signal) => code === 0 ? resolve(output.trim()) : reject(new Error(`${path.basename(command)} ${args[0] || ''} failed (${signal || code}). See the output above.`)));
  });
}
async function hashFile(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function download(url, destination, digest) {
  if (!url.startsWith('https://')) throw new Error('Runtime downloads require HTTPS.');
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(900_000) });
      if (!response.ok || !response.url.startsWith('https://')) throw new Error(`Download failed: HTTP ${response.status}`);
      await pipeline(Readable.fromWeb(response.body), createWriteStream(destination, { flags: 'w' }));
      if (await hashFile(destination) !== digest) throw new Error('Runtime download checksum mismatch.');
      return;
    } catch (error) {
      if (attempt === 3) throw new Error(`Could not download ${url}: ${error.message}. Check your connection and retry.`, { cause: error });
      console.log(`Download interrupted; retrying (${attempt}/3)…`);
    }
  }
}
async function preparePython(runtime, env, version = manifest.python) {
  await fs.mkdir(runtime, {recursive:true});
  for (const key of ['PYTHONHOME', 'PYTHONPATH', 'VIRTUAL_ENV']) delete env[key];
  const target = manifest.targets[`${process.platform}-${process.arch}`];
  if (!target) throw new Error(`Unsupported platform: ${process.platform}/${process.arch}`);
  const toolDirectory = path.join(runtime, `uv-${manifest.version}-${process.platform}-${process.arch}`);
  const uv = path.join(toolDirectory, process.platform === 'win32' ? 'uv.exe' : 'uv');
  if (!await exists(uv)) {
    console.log(`Downloading Python setup tool (uv ${manifest.version})…`);
    const stage = await fs.mkdtemp(path.join(runtime, 'uv-download-'));
    try {
      const archive = path.join(stage, target.archive);
      await download(`https://github.com/astral-sh/uv/releases/download/${manifest.version}/${target.archive}`, archive, target.sha256);
      const extracted = path.join(stage, 'extracted');
      await fs.mkdir(extracted);
      if (process.platform === 'win32') {
        await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:IVS_ARCHIVE -DestinationPath $env:IVS_EXTRACT'], { env: {...env, IVS_ARCHIVE: archive, IVS_EXTRACT: extracted} });
      } else {
        await run('tar', ['-xzf', archive, '-C', extracted, '--strip-components=1'], {env});
      }
      const binary = path.join(extracted, process.platform === 'win32' ? 'uv.exe' : 'uv');
      if (!await exists(binary)) throw new Error('Python setup tool archive is missing its executable.');
      await fs.rename(extracted, toolDirectory);
    } finally { await fs.rm(stage, {recursive: true, force: true}); }
  }
  Object.assign(env, {
    UV_PYTHON_INSTALL_DIR: path.join(runtime, 'python'),
    UV_PYTHON_BIN_DIR: path.join(runtime, 'python-bin'),
    UV_CACHE_DIR: path.join(runtime, 'uv-cache'),
    UV_PYTHON_INSTALL_REGISTRY: '0',
    UV_NO_MODIFY_PATH: '1',
    UV_NO_CONFIG: '1',
    UV_MANAGED_PYTHON: '1',
  });
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
  env[pathKey] = env.UV_PYTHON_BIN_DIR + path.delimiter + (env[pathKey] || '');
  let python;
  try {
    python = await run(uv, ['python', 'find', '--managed-python', '--no-python-downloads', version], {env, capture: true});
  } catch {
    console.log(`Installing private Python ${version}…`);
    await run(uv, ['python', 'install', version], {env});
    python = await run(uv, ['python', 'find', '--managed-python', '--no-python-downloads', version], {env, capture: true});
  }
  await run(python, ['-c', 'import sys,venv,ensurepip; assert sys.version_info[:3] == tuple(map(int, sys.argv[1].split(".")))', version], {env});
  return python;
}
module.exports = {preparePython, run, download, hashFile};
