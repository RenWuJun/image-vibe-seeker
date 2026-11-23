const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('library', {
  restore: () => ipcRenderer.invoke('library:restore'),
  choose: () => ipcRenderer.invoke('library:choose'),
  cancel: () => ipcRenderer.invoke('library:cancel'),
  thumbnail: id => ipcRenderer.invoke('image:thumbnail', id),
  reveal: id => ipcRenderer.invoke('image:reveal', id),
  onProgress: callback => {
    const listener = (_event, count) => callback(count);
    ipcRenderer.on('library:progress', listener);
    return () => ipcRenderer.removeListener('library:progress', listener);
  }
});

contextBridge.exposeInMainWorld('desktop', {
  closeWindow: () => ipcRenderer.invoke('window:close'),
  menuState: context => ipcRenderer.invoke('menu:state', context),
  onMenuAction: callback => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('menu:action', listener);
    return () => ipcRenderer.removeListener('menu:action', listener);
  },
  startupReady: () => ipcRenderer.invoke('desktop:ready'),
  about: () => ipcRenderer.invoke('app:about'),
  checkUpdates: () => ipcRenderer.invoke('updates:check'),
  setAutoCheckUpdates: value => ipcRenderer.invoke('updates:auto', value),
  openAppLink: key => ipcRenderer.invoke('app:open-link', key),
  onUpdates: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('updates:state', listener);
    return () => ipcRenderer.removeListener('updates:state', listener);
  },
  translations: () => ipcRenderer.invoke('i18n:catalogues'),
  setLanguage: language => ipcRenderer.invoke('interface:language', language),
  state: () => ipcRenderer.invoke('desktop:state'),
  openModelsFolder: () => ipcRenderer.invoke('models:open-folder'),
  setLibraryMonitoring: value => ipcRenderer.invoke('experimental:monitor-libraries', value),
  resetApplicationData: () => ipcRenderer.invoke('app:reset'),
  setBinConfirmation: value => ipcRenderer.invoke('interface:bin-confirmation', value),
  setNotificationSounds: value => ipcRenderer.invoke('interface:notification-sounds', value),
  setSidebar: value => ipcRenderer.invoke('interface:sidebar', value),
  setAccentColors: value => ipcRenderer.invoke('interface:accent-colors', value),
  setAppearanceMode: value => ipcRenderer.invoke('interface:appearance', value),
  setUIScale: scale => ipcRenderer.invoke('interface:scale', scale),
  memory: () => ipcRenderer.invoke('setup:memory'),
  checkSetup: id => ipcRenderer.invoke('setup:check', id),
  databaseMetadata: options => ipcRenderer.invoke('setup:database-metadata', options),
  registeredFolder: input => ipcRenderer.invoke('setup:registered-folder', input),
  detectDatabases: folder => ipcRenderer.invoke('setup:detect-databases', folder),
  pickFolder: () => ipcRenderer.invoke('setup:folder'),
  validateFolder: input => ipcRenderer.invoke('setup:validate-folder', input),
  dropFolder: file => ipcRenderer.invoke('setup:validate-folder', webUtils.getPathForFile(file)),
  skip: options => ipcRenderer.invoke('setup:skip', options),
  install: options => ipcRenderer.invoke('setup:install', options),
  installBackend: id => ipcRenderer.invoke('backend:install', id),
  useBackend: id => ipcRenderer.invoke('backend:use', id),
  selectDevice: (id, profileId) => ipcRenderer.invoke('device:select', id, profileId),
  checkDevices: () => ipcRenderer.invoke('device:check'),
  deleteBackend: id => ipcRenderer.invoke('backend:delete', id),
  downloadModel: id => ipcRenderer.invoke('model:download', id),
  importWeights: id => ipcRenderer.invoke('model:import', id),
  useModel: id => ipcRenderer.invoke('model:use', id),
  deleteModel: id => ipcRenderer.invoke('model:delete', id),
  embed: () => ipcRenderer.invoke('embedding:start'),
  sync: profileId => ipcRenderer.invoke('embedding:sync', profileId),
  cancel: id => ipcRenderer.invoke('task:cancel', id),
  dismissTask: id => ipcRenderer.invoke('task:dismiss', id),
  acknowledgeTasks: ids => ipcRenderer.invoke('task:acknowledge', ids),
  onState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('desktop:state', listener);
    return () => ipcRenderer.removeListener('desktop:state', listener);
  }
});

contextBridge.exposeInMainWorld('features', {
  openFolder: id => ipcRenderer.invoke('features:open-folder', id),
  chooseQueryImage: () => ipcRenderer.invoke('features:query-image'),
  dropQueryImage: file => ipcRenderer.invoke('features:query-image', webUtils.getPathForFile(file)),
  onSearchInvalidated: callback => {
    const listener = (_event, change) => callback(change);
    ipcRenderer.on('features:search-invalidated', listener);
    return () => ipcRenderer.removeListener('features:search-invalidated', listener);
  },
  queryImagePreview: id => ipcRenderer.invoke('features:query-image-preview', id),
  libraryImagePreview: (profileId, id) => ipcRenderer.invoke('features:library-image-preview', profileId, id),
  libraryPreview: id => ipcRenderer.invoke('features:library-preview', id),
  state: () => ipcRenderer.invoke('features:state'),
  connectLibrary: id => ipcRenderer.invoke('features:connect', id),
  databaseStatus: id => ipcRenderer.invoke('features:database-status', id),
  reference: id => ipcRenderer.invoke('features:reference', id),
  profiles: input => ipcRenderer.invoke('features:profiles', input),
  forgetQuery: key => ipcRenderer.invoke('features:query-clear', key),
  discover: input => ipcRenderer.invoke('features:discover', input),
  list: input => ipcRenderer.invoke('features:list', input),
  similar: input => ipcRenderer.invoke('features:similar', input),
  query: input => ipcRenderer.invoke('features:query', input),
  stats: binSize => ipcRenderer.invoke('features:stats', binSize),
  health: () => ipcRenderer.invoke('features:health'),
  settings: input => ipcRenderer.invoke('features:settings', input),
  task: (action, input) => ipcRenderer.invoke('features:task', action, input),
  image: (action, id, input) => ipcRenderer.invoke('features:image', action, id, input),
  addons: input => ipcRenderer.invoke('features:addons', input)
});

contextBridge.exposeInMainWorld('appDialogs', {
  respond: (id, value) => ipcRenderer.invoke('app-dialog:respond', id, value),
  onShow: callback => {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on('app-dialog:show', listener);
    return () => ipcRenderer.removeListener('app-dialog:show', listener);
  }
});
