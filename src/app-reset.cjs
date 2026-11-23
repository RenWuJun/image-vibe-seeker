const fs = require("node:fs/promises");
const path = require("node:path");

const contains = (parent, child) => {
  const relative = path.relative(parent, child);
  return !relative || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
};

async function validateReset(root, profiles) {
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new Error("The application data folder must be a regular folder.");
  const actualRoot = await fs.realpath(root);
  for (const profile of profiles) {
    if (!profile.folder) continue;
    const folder = await fs.realpath(profile.folder).catch(error => {
      if (error.code === "ENOENT") return path.resolve(profile.folder);
      throw error;
    });
    if (contains(actualRoot, folder) || contains(folder, actualRoot))
      throw new Error("The application data folder overlaps a library folder. Reset was stopped to keep library files safe.");
  }
}

async function resetApplicationData({ manager, features, trash, restart }) {
  manager.assertIdle();
  await manager.task;
  await Promise.all([manager.writeChain, manager.history.writes, features.writeChain]);
  await validateReset(manager.root, features.settings.profiles);
  await trash(manager.root);
  restart();
}

module.exports = { validateReset, resetApplicationData };
