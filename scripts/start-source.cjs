// Shared source launcher. No application data or library files are changed here.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {preparePython, run, download, hashFile} = require('../src/python-runtime.cjs');

async function dependencyFingerprint(root) {
  const hash = crypto.createHash('sha256');
  for (const file of ['package.json', 'package-lock.json']) hash.update(await fs.readFile(path.join(root, file)));
  hash.update(`${process.platform}/${process.arch}/${process.versions.node}/source-launcher-1`);
  return hash.digest('hex');
}
async function prepareDependencies({root, runtime, env, execute = run, healthy}) {
  const marker = path.join(runtime, 'dependencies.json');
  const fingerprint = await dependencyFingerprint(root);
  let previous;
  try { previous = JSON.parse(await fs.readFile(marker, 'utf8')); } catch { /* First or interrupted install. */ }
  if (previous?.fingerprint === fingerprint && await healthy()) return false;
  console.log('Installing application dependencies (first launch or source dependencies changed)…');
  // Invalidate BEFORE npm changes anything; a failed install must be retried.
  await fs.rm(marker, { force: true });
  const nodeDirectory = path.dirname(process.execPath);
  const npm = process.platform === 'win32' ? path.join(nodeDirectory, 'node_modules/npm/bin/npm-cli.js') : path.resolve(nodeDirectory, '../lib/node_modules/npm/bin/npm-cli.js');
  await execute(process.execPath, [npm, 'ci', '--include=dev', '--ignore-scripts=false', '--no-audit', '--no-fund'], {cwd: root, env});
  if (!await healthy()) throw new Error('Dependencies did not pass verification. Run the launcher again to retry.');
  await fs.writeFile(marker, JSON.stringify({fingerprint}) + '\n');
  return true;
}
async function acquireLock(runtime) {
  const file = path.join(runtime, 'launcher.lock');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const handle = await fs.open(file, 'wx');
      await handle.writeFile(String(process.pid));
      await handle.close();
      return () => fs.rm(file, {force: true});
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const pid = Number(await fs.readFile(file, 'utf8'));
      // An empty lock can be a live launcher between open and write.
      if (!Number.isInteger(pid) || pid <= 0) {
        if (Date.now() - (await fs.stat(file)).mtimeMs > 30_000) {
          await fs.rm(file, {force:true}); continue;
        }
        throw new Error('Another launcher is starting. Wait a moment and try again.');
      }
      try { process.kill(pid, 0); }
      catch (probe) {
        if (probe.code === 'ESRCH') { await fs.rm(file, {force: true}); continue; }
      }
      throw new Error('Image Vibe Seeker is already running or being prepared by this launcher. Use that window, or close it before launching again.');
    }
  }
  throw new Error('Could not acquire the source launcher lock. Please retry.');
}
async function main(args = process.argv.slice(2)) {
  const root = path.resolve(__dirname, '..');
  const runtime = path.join(root, '.source-runtime');
  await fs.mkdir(runtime, {recursive: true});
  const unlock = await acquireLock(runtime);
  try {
    const env = {...process.env};
    // Use a private npm cache and explicit runtime, independent of shell startup files.
    const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
    env[pathKey] = path.dirname(process.execPath) + path.delimiter + (env[pathKey] || '');
    env.npm_config_cache = path.join(runtime, 'npm-cache');
    env.npm_config_update_notifier = 'false';
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.PYTHONHOME;
    delete env.PYTHONPATH;
    delete env.VIRTUAL_ENV;
    env.IVS_PYTHON = await preparePython(runtime, env);
    const healthy = async () => {
      try {
        await run(process.execPath, ['-e', "const fs=require('node:fs');const p=require('electron');if(!fs.existsSync(p))process.exit(1);for(const name of ['sharp','pg','yaml','iconv-lite','@imagemagick/magick-wasm'])require(name);"], {cwd: root, env, capture: true});
        return true;
      } catch { return false; }
    };
    await prepareDependencies({root, runtime, env, healthy});
    if (args.includes('--prepare-only')) { console.log('Source environment is ready.'); return; }
    const electron = require(path.join(root, 'node_modules/electron'));
    console.log('Starting Image Vibe Seeker. Keep this launcher open while using the app.');
    try { await run(electron, ['.', ...args], {cwd: root, env}); }
    catch (error) {
      if (process.platform === 'linux') console.error('On Linux, check the output for missing desktop libraries or sandbox restrictions.');
      throw error;
    }
  } finally { await unlock(); }
}
if (require.main === module) main().catch(error => { console.error(`\n${error.message}`); process.exitCode = 1; });
module.exports = {dependencyFingerprint, prepareDependencies, acquireLock, hashFile, run, download};
