const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

function folderPath(input, paths = path, home = os.homedir()) {
  if (typeof input !== 'string' || !input || input.includes('\0')) return null;
  if (input === '~') input = home;
  else if (input.startsWith('~/') || (paths === path.win32 && input.startsWith('~\\')))
    input = paths.join(home, input.slice(2));
  return paths.isAbsolute(input) ? paths.normalize(input) : null;
}

async function validateFolder(input) {
  const value = folderPath(input);
  if (!value) return { valid: false, reason: 'invalid', input };
  try {
    const folder = await fs.realpath(value);
    if (!(await fs.stat(folder)).isDirectory()) return {valid:false, reason:'not-directory', input};
    await fs.access(folder, fs.constants.R_OK);
    return {valid:true, folder, input};
  } catch (error) {
    return {valid:false, reason:['ENOENT','ENOTDIR'].includes(error.code) ? 'missing' : 'unreadable', input};
  }
}
// Resolve aliases using the filesystem, without assuming every volume ignores case.
async function registeredFolder(input, profiles) {
  const value = folderPath(input);
  if (!value) return null;
  const folder = await fs.realpath(value), info = await fs.stat(folder, {bigint:true});
  for (const profile of profiles) {
    if (!profile.folder) continue;
    if (path.resolve(profile.folder) === folder) return profile;
    try {
      const candidate = await fs.realpath(profile.folder);
      if (candidate === folder) return profile;
      const other = await fs.stat(candidate, {bigint:true});
      if (info.ino !== 0n && info.dev === other.dev && info.ino === other.ino) return profile;
    } catch (error) {
      // A disconnected library must not prevent adding an unrelated folder.
      if (!['ENOENT','ENOTDIR','EACCES','EPERM'].includes(error.code)) throw error;
    }
  }
  return null;
}
module.exports = { folderPath, validateFolder, registeredFolder };
