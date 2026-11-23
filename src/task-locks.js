((root) => {
  const embeddingKinds = ['setup', 'sync', 'embedding', 'query', 'reference', 'backend', 'model', 'addon'];
  const active = tasks => (tasks || []).filter(task => task.running);
  const libraryBusy = (tasks, profile) => !!profile && active(tasks).some(task =>
    task.profileId === profile.id || (profile.libraryId && task.libraryId === profile.libraryId));
  const embeddingBusy = tasks => active(tasks).some(task => embeddingKinds.includes(task.kind));
  const locks = {active, libraryBusy, embeddingBusy, embeddingKinds};
  if (typeof module === 'object' && module.exports) module.exports = locks;
  else root.TaskLocks = locks;
})(globalThis);
