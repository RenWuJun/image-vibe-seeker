const windowContext = require('./window-context.cjs');
const i18n = require('./i18n.cjs');
const nativeDialog = require('electron').dialog;
const dialog = require('./app-dialogs.cjs');
const { app, BrowserWindow, ipcMain, nativeImage, nativeTheme, shell, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const { scanFolder } = require('./library.cjs');
const { BackendManager } = require('./backend-manager.cjs');
const { windowOptions } = require('./platform.cjs');
const {UpdateChecker, version, links, isDebian} = require('./updates.cjs');
const updates = new UpdateChecker({debian: isDebian(), notify: state => {
  broadcast('updates:state', state);
}});
app.setName('Image Vibe Seeker');
// An explicit profile directory supports isolated packaged testing and portable profiles.
const profileDirectory = app.commandLine.getSwitchValue('user-data-dir');
if (profileDirectory) {
  const directory = path.resolve(profileDirectory);
  require('node:fs').mkdirSync(directory, {recursive: true});
  app.setPath('userData', directory);
}
// Interface percentages are relative to this application-wide baseline.
const UI_ZOOM_BASELINE = 1.1;
const uiZoom = scale => Math.round(scale * UI_ZOOM_BASELINE * 10000) / 10000;
let manager, features, initialization, monitor, resetting = false;
const requests = new Set();
const ready = () => initialization;
let window, scan, files = new Map(), thumbs = new Map();
const windows = new Map();
let createAppWindow;
const currentWindow = () => windowContext.getStore()?.window || window;
function initializeWindow(record) {
  if (record.initialized) return;
  record.activeId = features?._settings.active || null;
  record.selection = require('./task-context.cjs').run(undefined, () => manager.windowSelection()); record.initialized = true;
}
function broadcast(channel, value) {
  for (const record of windows.values()) if (!record.window.isDestroyed()) record.window.webContents.send(channel,value);
}
function broadcastState() {
  if (!manager) return;
  const source = windowContext.getStore();
  for (const record of windows.values()) {
    if (record.window.isDestroyed()) continue;
    if (features) initializeWindow(record);
    const profile = features?._settings.profiles.find(p=>p.id===record.activeId);
    if (record.initialized && features && !profile) {record.activeId=null;record.selection.folder='';}
    if (profile) {
      record.selection.folder=profile.folder;record.selection.modelId=profile.modelId;record.selection.batchSize=profile.batchSize||1;
      if (source?.activeId === record.activeId && source !== record) {
        for (const key of ['activeBackend','pendingDevice','vendor']) record.selection[key] = source.selection[key];
      }
    }
    // Publish the detected vendor in the same snapshot that first reports ready.
    // Setup chooses its device on that transition, before follow-up window checks.
    if (record.selection && manager.hardwareStatus === 'ready' && (!record.selection.vendor || record.selection.vendor === 'auto')) record.selection.vendor = manager._state.vendor;
    const backendId = record.selection?.activeBackend;
    if (backendId && manager.hardwareStatus === 'ready' && manager._state.installed[backendId]?.status !== 'ready') {
      record.selection.activeBackend = null; record.selection.pendingDevice = backendId;
    }
    windowContext.run(record, () => record.window.webContents.send('desktop:state', {
      ...manager.snapshot(), notificationSoundOwner:record.window === window, libraryProfileIds:features?._settings.profiles.map(p=>p.id),
    }));
  }
  updateMacMenu();
}
async function checkWindowDevices() {
  await windowContext.run(undefined, () => manager.refreshHardware());
  if (manager.hardwareStatus === 'ready') for (const record of windows.values()) {
    if (!record.initialized) continue;
    await windowContext.run(record, () => manager.withLibraryContext(record.activeId, async () => {
      if (!manager.state.vendor || manager.state.vendor === 'auto') manager.state.vendor = manager._state.vendor;
      await manager.restoreDeviceSelection(features.profile?.backendId || manager.state.pendingDevice || manager.state.activeBackend);
    }));
  }
  broadcastState();
  return manager.snapshot();
}
let menuSignature = '', menuScheduled = false;
function updateMacMenu() {
  if (process.platform !== 'darwin' || menuScheduled) return;
  menuScheduled = true;
  setImmediate(() => {
    menuScheduled = false;
    const record = window && !window.isDestroyed() ? windows.get(window.webContents.id) : null;
    const state = manager?.state || {}, context = {...record?.menuContext, fullscreen:!!window && !window.isDestroyed() && window.isFullScreen()};
    const input = {state:{setupComplete:state.setupComplete,appearanceMode:state.appearanceMode,uiScale:state.uiScale,sidebarHidden:state.sidebarHidden},
      profiles:(features?.settings.profiles || []).map(p=>({id:p.id,name:p.name})), recentLibraries:features?.settings.recentLibraries || [], active:record?.initialized ? record.activeId : features?._settings.active, context};
    const signature = JSON.stringify([state.language,input]);
    if (signature === menuSignature) return;
    menuSignature = signature;
    Menu.setApplicationMenu(Menu.buildFromTemplate(require('./application-menu.cjs').template({...input,send:command=>{
      if (command.type === 'new-window') {if (manager?.state.setupComplete && !resetting) windowContext.run(record, () => createAppWindow?.());}
      else if (window && !window.isDestroyed()) window.webContents.send('menu:action',command);
    }})));
  });
}
const page = pathToFileURL(path.join(__dirname, 'index.html')).href;
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    const record = windows.get(event.sender.id);
    if (!record || event.senderFrame !== record.window.webContents.mainFrame || event.senderFrame.url !== page) throw new Error('Untrusted request');
    const request = { channel };
    request.work = windowContext.run(record, async () => {
      await ready();
      initializeWindow(record);
      if (resetting) throw new Error('The application is restarting.');
      const mutation = ['features:connect','experimental:monitor-libraries','device:select','device:check','library:choose','setup:folder','setup:database-metadata','setup:skip','setup:install','backend:install','backend:use','backend:delete','model:download','model:import','model:use','model:delete','embedding:start','embedding:sync','features:profiles','features:discover','features:task','features:addons'].includes(channel) || (channel === 'features:image' && args[0] === 'tags');
      return manager.withLibraryContext(features?.settings.active, () =>
        mutation || channel === 'app:reset' ? manager.operations.run(() => fn(...args)) : fn(...args));
    });
    requests.add(request);
    try { return await request.work; }
    finally { requests.delete(request); }
  });
}
async function scanRoot(root) {
  if (scan) return { busy: true };
  const controller = new AbortController(); scan = controller;
  try {
    const result = await scanFolder(root, { signal: controller.signal, onProgress: count => {
      if (window && !window.isDestroyed()) window.webContents.send('library:progress', count);
    } });
    if (result.cancelled) return { cancelled: true };
    files = new Map(result.items.map(item => [item.id, item])); thumbs.clear();
    return { ...result, items: result.items.map(({ path: ignored, ...item }) => item), name: path.basename(root), root };
  } finally { scan = null; }
}
handle('library:choose', async () => {
  if (!manager.state.setupComplete) throw new Error('Complete or skip setup first.');
  if (scan || manager.activeTasks().length) throw new Error('Wait for the current task before changing folders.');
  const chosen = await nativeDialog.showOpenDialog(currentWindow(), { title: i18n.t(i18n.m("Open an image folder")), properties: ['openDirectory'] });
  if (chosen.canceled) return null;
  const root = await manager.allowFolder(chosen.filePaths[0]);
  manager.state.folder = root; await manager.save(); manager.emit();
  return scanRoot(root);
});
handle('library:restore', async () => {
  if (!manager.state.setupComplete || !manager.state.folder) return null;
  const root = await manager.allowFolder(manager.state.folder);
  return scanRoot(root);
});
handle('app-dialog:respond', (id, value) => dialog.respond(id, value, currentWindow()));
handle('window:close', () => {const target=currentWindow();setImmediate(()=>{if (!target.isDestroyed()) target.close();});});
let backgroundStarted = false;
handle('desktop:ready', () => {
  if (backgroundStarted) return;
  backgroundStarted = true;
  // The renderer sends this after the first usable page has painted.
  void checkWindowDevices().catch(error=>console.error(error.message));
  if (manager.state.autoCheckUpdates && !app.commandLine.hasSwitch('disable-update-check')) void updates.check();
  const profileId = features.settings.active;
  if (profileId) {
    manager.startupLibraryChecking = true;
    manager.emit();
    void manager.withLibraryContext(profileId, async () => {
      try { await features.restoreCachedLibrary(); }
      catch (error) {
        // A foreground action can supersede optional cache recovery.
        if (manager.activeTasks().length || manager.operations.owner) return;
        const now = Date.now(), message = i18n.m(error.message);
        manager.history.add({id:require('node:crypto').randomUUID(), kind:'library-check', profileId, severity:'warning', phase:'warning', running:false,
          message:i18n.t(message), messageI18n:message, startedAt:now, finishedAt:now});
        await manager.history.save(); manager.emit();
      }
    }).catch(error => console.error(error.message)).finally(() => {
      manager.startupLibraryChecking = false; manager.emit();
    });
  }
});
handle('menu:state', context => {
  windowContext.getStore().menuContext = {ready:context?.ready === true, blocked:context?.blocked === true, view:context?.view};
  updateMacMenu();
});
handle('desktop:state', () => manager.snapshot());
handle('experimental:monitor-libraries', async value => {
  if (typeof value !== 'boolean') throw new Error('Invalid library monitoring option.');
  const previous = manager.state.monitorLibraries;
  manager.state.monitorLibraries = value;
  try { await manager.save(); }
  catch(error) {manager.state.monitorLibraries = previous;throw error;}
  if (value) monitor.start(); else monitor.stop();
  manager.emit(); return manager.snapshot();
});
handle('app:about', () => ({version, platform:process.platform, arch:process.arch, autoCheckUpdates:manager.state.autoCheckUpdates, updates:updates.snapshot()}));
handle('updates:check', () => updates.check());
handle('updates:auto', value => manager.setAutoCheckUpdates(value));
handle('app:open-link', key => {
  const url = key === 'download' ? updates.snapshot().download : Object.hasOwn(links, key) ? links[key] : null;
  if (url) return shell.openExternal(url);
});
handle('app:reset', async () => {
  if (manager.startupLibraryChecking) throw new Error('Loading library data…');
  if (manager.hardwareStatus === 'checking' || manager.hardwareCheck) throw new Error('Checking embedding devices…');
  manager.assertIdle();
  if (scan) throw new Error('Wait for the current task or cancel it first.');
  const { validateReset, resetApplicationData } = require('./app-reset.cjs');
  await validateReset(manager.root, features.settings.profiles);
  const answer = await dialog.confirmBin(manager, currentWindow(), {
    type: 'warning',
    message: i18n.t(i18n.m('Reset application data and restart?')),
    detail: i18n.t(i18n.m('Application data: {0}\nSettings, saved connections, downloaded models, embedding backends, cache and notifications will be moved to the system bin. The app will restart at Welcome. Library folders, their databases, images and sidecars, and PostgreSQL databases are kept.', {0: manager.root})),
    buttons: [i18n.t(i18n.m('Cancel')), i18n.t(i18n.m('Reset and restart'))],
    defaultId: 0, cancelId: 0,
  });
  if (answer.response !== 1) return false;
  resetting = true;
  monitor.stop();
  try {
    await monitor.polling;
    await Promise.allSettled([...requests].filter(item => item.channel !== 'app:reset').map(item => item.work));
    await resetApplicationData({ manager, features, trash: file => shell.trashItem(file), restart: () => { app.relaunch(); app.exit(0); } });
    return true;
  } catch (error) {
    resetting = false;
    if (manager.state.monitorLibraries) monitor.start();
    throw error;
  }
});
handle('i18n:catalogues', () => i18n.bundle(manager.state.language));
handle('interface:language', language => manager.setLanguage(language));
handle('interface:bin-confirmation', value => manager.setBinConfirmation(value));
handle('interface:notification-sounds', value => manager.setNotificationSounds(value));
handle('interface:sidebar', value => manager.setSidebar(value));
handle('interface:accent-colors', value => manager.setAccentColors(value));
handle('interface:appearance', async mode => { const state = await manager.setAppearanceMode(mode); nativeTheme.themeSource = state.appearanceMode; return state; });
handle('interface:scale', async scale => { const state = await manager.setUIScale(scale); for (const record of windows.values()) record.window.webContents.setZoomFactor(uiZoom(state.uiScale)); return state; });
handle('setup:folder', async () => {
  manager.assertIdle();
  const chosen = await nativeDialog.showOpenDialog(currentWindow(), { title: i18n.t(i18n.m("Choose an image folder")), properties: ['openDirectory'] });
  return chosen.canceled ? null : manager.allowFolder(chosen.filePaths[0]);
});
handle('setup:memory', () => require('./memory.cjs').readMemory());
handle('setup:validate-folder', async input => {
  manager.assertIdle();
  const result = await require('./folder-input.cjs').validateFolder(input);
  if (result.valid) result.folder = await manager.allowFolder(result.folder);
  return result;
});
handle('setup:check', id => manager.checkSetup(id));
handle('setup:skip', input => manager.configure(input, true));
handle('setup:install', input => manager.setup(input));
handle('backend:install', id => manager.install(id));
handle('backend:use', id => manager.useBackend(id));
handle('device:select', (id, profileId) => manager.selectDevice(id, profileId));
handle('device:check', () => { manager.assertIdle(); return checkWindowDevices(); });
handle('model:download', id => manager.download(id));
handle('models:open-folder', async () => {
  await fs.mkdir(manager.modelsFolder, {recursive:true});
  const error = await shell.openPath(manager.modelsFolder);
  if (error) throw new Error(error);
});
handle('model:import',async id=>{
  manager.assertIdle();const choice=await nativeDialog.showOpenDialog(currentWindow(),{title:i18n.t(i18n.m("Import model weights")),properties:['openFile'],filters:[{name:'Model weights',extensions:['safetensors','bin']}]});
  return choice.canceled?manager.snapshot():manager.importWeights(id,choice.filePaths[0]);
});
handle('model:use', id => manager.useModel(id));
handle('embedding:start', () => manager.embedNow());
handle('embedding:sync', profileId => manager.syncNow(profileId));
handle('task:cancel', id => { manager.cancel(id); return manager.snapshot(); });
handle('task:dismiss', id => manager.dismissTask(id));
handle('task:acknowledge', ids => manager.acknowledgeTasks(ids));
handle('backend:delete', async id => {
  if (manager.hardwareStatus === 'checking' || manager.hardwareCheck) throw new Error('Checking embedding devices…');
  manager.assertIdle(); const backend = manager.knownBackend(id);
  const answer = await dialog.confirmBin(manager, currentWindow(), { type: 'question', buttons: [i18n.t(i18n.m("Cancel")), i18n.t(i18n.m("Delete backend"))], defaultId: 0, cancelId: 0,
    message: i18n.t(i18n.m("Delete {0}?", {"0": backend.name})), detail: i18n.t(i18n.m("The backend and its dependencies will be moved to the system bin. Downloaded models, images, and saved embeddings are kept.")) });
  return answer.response === 1 ? manager.removeBackend(id) : manager.snapshot();
});
handle('model:delete', async id => {
  manager.assertIdle(); const model = manager.model(id);
  const answer = await dialog.confirmBin(manager, currentWindow(), { type: 'question', buttons: [i18n.t(i18n.m("Cancel")), i18n.t(i18n.m("Delete model"))], defaultId: 0, cancelId: 0,
    message: i18n.t(i18n.m("Delete {0}?", {"0": model.name})), detail: i18n.t(i18n.m("Downloaded model files will be moved to the system bin. Images and saved embeddings are kept.")) });
  return answer.response === 1 ? manager.removeModel(id) : manager.snapshot();
});
handle('library:cancel', () => { scan?.abort(); });
handle('image:thumbnail', async id => {
  const item = files.get(id); if (!item) return null;
  if (thumbs.has(item.path)) return thumbs.get(item.path);
  try {
    const data = await require('./thumbnail.cjs').thumbnail(item.path, 560);
    if (thumbs.size >= 200) thumbs.delete(thumbs.keys().next().value);
    thumbs.set(item.path, data); return data;
  } catch { return null; }
});
handle('image:reveal', id => { const item = files.get(id); if (item) shell.showItemInFolder(item.path); });
app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark';
  manager = new BackendManager(path.join(app.getPath('userData'), 'desktop'), state => {
    broadcastState();
  }, { getGPUInfo: () => app.getGPUInfo('basic'), getPreferredSystemLanguages: () => app.getPreferredSystemLanguages(), trash: file => shell.trashItem(file) });
  initialization = manager.init({deferHardware:true}).then(async () => {
    nativeTheme.themeSource = manager.state.appearanceMode;
    features = await require('./feature-ipc.cjs').installFeatures(manager, handle, currentWindow, {deferRestore:true,broadcast});
    monitor = new (require('./library-monitor.cjs').LibraryMonitor)(manager, features);
    if (manager.state.monitorLibraries) monitor.start();
  });
  initialization.catch(error => console.error(error.message));
  if (process.platform === 'darwin') updateMacMenu();
  else Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ label: 'Image Vibe Seeker', submenu: [{role:'hide'}, {role:'hideOthers'}, {role:'unhide'}, {type:'separator'}, {role:'quit'}] }] : [{ label: 'File', submenu: [{role:'quit'}] }]), { role: 'editMenu' }, { label: 'View', submenu: [{role:'reload'}, {role:'toggleDevTools'}, {role:'togglefullscreen'}] }, { role: 'windowMenu' }
  ]));
  createAppWindow = () => {
    const source = windowContext.getStore();
    const created = new BrowserWindow({ width:1360,height:900,minWidth:960,minHeight:640,
      title:i18n.t('Image Vibe Seeker'),...windowOptions(),backgroundColor:'#202020',
      webPreferences:{zoomFactor:uiZoom(manager?.state.uiScale || 1),preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false} });
    const record = {id:created.webContents.id,window:created,menuContext:{ready:false},initialized:false};
    if (source?.initialized) {record.activeId=source.activeId;record.selection={...source.selection};record.initialized=true;}
    windows.set(record.id,record);window=created;
    created.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    created.webContents.on('will-navigate',event=>event.preventDefault());
    created.on('focus',()=>{window=created;menuSignature='';updateMacMenu();});
    created.on('closed',()=>{
      windows.delete(record.id);
      features?.forgetWindow?.(record.id);
      if(window===created) window=BrowserWindow.getFocusedWindow() || [...windows.values()].at(-1)?.window;
      menuSignature='';updateMacMenu();
    });
    created.on('enter-full-screen',updateMacMenu);created.on('leave-full-screen',updateMacMenu);
    created.webContents.on('did-start-loading',()=>{record.menuContext={ready:false};updateMacMenu();});
    if(process.platform==='darwin') created.webContents.on('before-input-event',(event,input)=>{
      const command=require('./application-menu.cjs').editingCommand(input);
      if(command){event.preventDefault();created.webContents[command]();}
    });
    created.webContents.on('did-finish-load',async()=>{await initialization;if(!created.isDestroyed()){initializeWindow(record);created.webContents.setZoomFactor(uiZoom(manager.state.uiScale));}});
    created.loadFile(path.join(__dirname,'index.html'));
    return created;
  };
  createAppWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createAppWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

app.on('before-quit', event => {
  monitor?.stop();
  if (resetting) { event.preventDefault(); return; }
  if (manager?.jobs.size) {
    event.preventDefault();
    const tasks = [...manager.jobs.values()];
    for (const task of tasks) manager.cancel(task.job.id);
    Promise.allSettled(tasks.map(task => task.promise)).then(() => app.quit());
  }
});
