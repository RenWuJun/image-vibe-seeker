const windowContext = require('./window-context.cjs');
const i18n = require('./i18n.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const catalog = require('./catalog.cjs');
const {preparePython} = require('./python-runtime.cjs');
const pythonTargets = require('./source-runtime.json').targets;
const platformTools = require('./platform.cjs');
const hardwareTools = require('./hardware.cjs');
const { randomUUID } = require('node:crypto');
const { TaskHistory } = require('./task-history.cjs');
const { OperationGate } = require('./operation-gate.cjs');
const taskContext = require('./task-context.cjs');
const locks = require('./task-locks.js');
const embeddingKinds = new Set(locks.embeddingKinds);
const selectionKeys = new Set(['folder', 'modelId', 'activeBackend', 'pendingDevice', 'vendor', 'batchSize', 'autoEmbed', 'calculateAfterEmbed']);
const defaults = () => ({ setupComplete: false, language: 'en', networkMirror: 'default', uiScale: 1, appearanceMode: "dark", accentColors: {light: "#2563eb", dark: "#60a5fa"}, sidebarWidth: 220, sidebarHidden: false, showBinConfirmation: true, notificationSounds: true, autoCheckUpdates: true, monitorLibraries: false, folder: '', modelId: 'mobileclip2-s0', vendor: null, autoEmbed: true, calculateAfterEmbed: true, batchSize: 1, activeBackend: null, pendingDevice: null, deviceIdentities: {}, installed: {}, downloaded: {} });
class BackendManager {
  constructor(root, notify = () => {}, options = {}) {
    this.operations = new OperationGate();
    this.jobs = new Map();
    this.children = new Map();
    this.root = root; this.notify = notify; this.state = defaults(); this.job = null; this.child = null; this.history = new TaskHistory(root);
    this.platform = options.platform || process.platform; this.arch = options.arch || process.arch;
    this.trash = options.trash || (async () => { throw new Error("System bin is unavailable. Nothing was deleted."); });
    this.run = options.run || this.runProcess.bind(this);
    this.preparePython = options.preparePython || preparePython;
    this.findPython = options.findPython || this.locatePython.bind(this);
    this.getGPUInfo = options.getGPUInfo || (async () => ({}));
    this.getPreferredSystemLanguages = options.getPreferredSystemLanguages || (() => []);
    this.hardware = { vendor: 'cpu', description: 'Detecting hardware…' };
    this.runtimeChecks = {};
    this.detectHardware = options.detectHardware || (() => hardwareTools.detect({platform:this.platform,arch:this.arch,getGPUInfo:this.getGPUInfo}));
    this.verifyRuntime = options.verifyRuntime || this.probeDevice.bind(this);
    this.allowedFolders = new Set(); this.writeChain = Promise.resolve();
  }
  async init({deferHardware = false} = {}) {
    await fs.mkdir(this.root, { recursive: true });
    try { this.state = { ...defaults(), ...JSON.parse(await fs.readFile(path.join(this.root, 'settings.json'), 'utf8')) }; }
    catch (error) { if (error.code !== 'ENOENT') throw new Error('Could not read desktop settings. Existing settings were not overwritten.'); }
    if (!this.state.setupComplete && this.state.languageManuallySelected !== true) {
      try { this.state.language = i18n.preferredLanguage(await this.getPreferredSystemLanguages()); }
      catch { this.state.language = 'en'; }
    }
    if (!i18n.supported(this.state.language)) this.state.language = 'en';
    this.state.networkMirror = this.state.language === 'zh-Hans' ? 'china' : 'default';
    i18n.setLocale(this.state.language);
    if (!["system", "dark", "light"].includes(this.state.appearanceMode)) this.state.appearanceMode = "dark";
    this.state.accentColors = Object.fromEntries(['light','dark'].map(mode => [mode, /^#[0-9a-f]{6}$/i.test(this.state.accentColors?.[mode]) ? this.state.accentColors[mode].toLowerCase() : defaults().accentColors[mode]]));
    if (!Number.isFinite(this.state.sidebarWidth) || this.state.sidebarWidth < 160 || this.state.sidebarWidth > 420) this.state.sidebarWidth = 220;
    if (typeof this.state.sidebarHidden !== 'boolean') this.state.sidebarHidden = false;
    if (typeof this.state.showBinConfirmation !== 'boolean') this.state.showBinConfirmation = true;
    if (typeof this.state.monitorLibraries !== 'boolean') this.state.monitorLibraries = false;
    if (typeof this.state.notificationSounds !== 'boolean') this.state.notificationSounds = true;
    if (!Number.isFinite(this.state.uiScale) || this.state.uiScale < 0.75 || this.state.uiScale > 2) this.state.uiScale = 1;
    if (this.state.folder) this.allowedFolders.add(this.state.folder);
    try { this.job = {...JSON.parse(await fs.readFile(path.join(this.root,'last-task.json'),'utf8')),running:false}; } catch(error) { if(error.code!=='ENOENT')this.job=null; }
    await this.history.init(this.job);
    if (this.history.items[0]?.phase === 'interrupted') this.job = {...this.history.items[0],logs:''};
    if (deferHardware) this.hardwareStatus = "checking";
    else await this.refreshHardware();
    return this.snapshot();
  }
  get modelsFolder() { return path.join(this.root, 'models'); }
  snapshot() { return taskContext.run(undefined, () => structuredClone({ ...this._state, ...windowContext.getStore()?.selection, hardwareStatus: this.hardwareStatus || "ready", startupLibraryChecking: !!this.startupLibraryChecking, modelsFolder: this.modelsFolder, platform: this.platform, databaseSelection: this.databaseSelection?.() || null, hardware: this.hardware, models: catalog.models, dependencies: catalog.dependencies, backends: this.backends(), job: this.currentJob(), tasks: this.history.snapshot() })); }
  emit() { this.notify(this.snapshot()); }
  save() {
    const data = JSON.stringify(this._state, null, 2);
    this.writeChain = this.writeChain.catch(() => {}).then(async () => {
      const file = path.join(this.root, 'settings.json');
      await fs.writeFile(file + '.tmp', data); await fs.rename(file + '.tmp', file);
    });
    return this.writeChain;
  }
  async setLanguage(language) {
    if (!i18n.supported(language)) throw new Error('Unsupported language.');
    const previous = this.state.language, manuallySelected = this.state.languageManuallySelected, previousMirror = this.state.networkMirror;
    this.state.language = language;
    this.state.networkMirror = language === 'zh-Hans' ? 'china' : 'default';
    this.state.languageManuallySelected = true;
    try { await this.save(); } catch (error) { this.state.language = previous; this.state.languageManuallySelected = manuallySelected; this.state.networkMirror = previousMirror; throw error; }
    i18n.setLocale(language); this.emit(); return this.snapshot();
  }
  async setAppearanceMode(mode) {
    if (!['system','dark','light'].includes(mode)) throw new Error('Choose system, dark or light appearance.');
    this.state.appearanceMode = mode;
    await this.save(); this.emit(); return this.snapshot();
  }
  async setAccentColors(colors) {
    if (!colors || !['light','dark'].every(mode => typeof colors[mode] === 'string' && /^#[0-9a-f]{6}$/i.test(colors[mode]))) throw new Error('Enter a six-digit hex color, such as #2563eb, for each appearance.');
    this.state.accentColors = {light:colors.light.toLowerCase(),dark:colors.dark.toLowerCase()};
    await this.save(); this.emit(); return this.snapshot();
  }
  async setSidebar({width,hidden}) {
    if (!Number.isFinite(width) || width < 160 || width > 420 || typeof hidden !== 'boolean') throw new Error('Invalid sidebar layout.');
    this.state.sidebarWidth = width; this.state.sidebarHidden = hidden;
    await this.save(); this.emit(); return this.snapshot();
  }
  async setBinConfirmation(value) {
    if (typeof value !== 'boolean') throw new Error('Bin confirmation setting must be a boolean.');
    this.state.showBinConfirmation = value;
    await this.save(); this.emit(); return this.snapshot();
  }
  async setAutoCheckUpdates(value) {
    if (typeof value !== 'boolean') throw new Error('Update check setting must be a boolean.');
    const previous = this.state.autoCheckUpdates;
    this.state.autoCheckUpdates = value;
    try { await this.save(); } catch(error) { this.state.autoCheckUpdates = previous; throw error; }
    this.emit(); return this.snapshot();
  }
  async setNotificationSounds(value) {
    if (typeof value !== 'boolean') throw new Error('Notification sound setting must be a boolean.');
    const previous = this.state.notificationSounds;
    this.state.notificationSounds = value;
    try { await this.save(); } catch(error) { this.state.notificationSounds = previous; throw error; }
    this.emit(); return this.snapshot();
  }
  async setUIScale(scale) {
    if (typeof scale !== 'number' || !Number.isFinite(scale) || scale < 0.75 || scale > 2) throw new Error('UI scale must be between 75% and 200%.');
    this.state.uiScale = scale;
    await this.save(); this.emit(); return this.snapshot();
  }
  backends() {
    return catalog.backends(this.platform, this.arch, this.hardware).map(backend => {
      if (this.hardwareStatus === "checking" || this.hardwareStatus === "error") return {...backend, available:false, reason:this.hardwareStatus === "checking" ? "Checking embedding devices…" : "Device checks failed. Please try again."};
      const check = this.runtimeChecks[backend.id];
      return check?.available === false ? {...backend, available:false, reason:'This device could not be verified. Check its hardware, driver, and runtime.'} : backend;
    });
  }
  knownBackend(id) {
    const backend = catalog.backends(this.platform, this.arch).find(backend => backend.id === id);
    if (!backend) throw new Error('Unknown backend.');
    return backend;
  }
  runtimePython(id) { this.knownBackend(id); return platformTools.virtualenvPython(path.join(this.root, 'backends', id), this.platform); }
  probeDevice(id) { return hardwareTools.verify(this.runtimePython(id), this.knownBackend(id).device); }
  refreshHardware() {
    if (this.hardwareCheck) return this.hardwareCheck;
    this.hardwareStatus = "checking";
    this.emit();
    this.hardwareCheck = taskContext.run(undefined, () => this.verifyHardware()).catch(async error => {
      this.hardwareStatus = "error";
      const message = i18n.m("Device checks failed. Please try again.");
      const now = Date.now();
      this.history.add({id:randomUUID(), kind:'hardware-change', severity:'warning', phase:'warning', running:false,
        action:'select-device', message:i18n.t(message), messageI18n:message, details:String(error.message), startedAt:now, finishedAt:now});
      try { await this.history.save(); } catch { /* A storage error must not keep the UI waiting. */ }
      this.emit();
      return this.snapshot();
    }).finally(() => {this.hardwareCheck = null;});
    return this.hardwareCheck;
  }
  assertHardwareReady() {
    if (this.hardwareStatus === "checking") throw new Error('Checking embedding devices…');
    if (this.hardwareStatus === "error") throw new Error('Device checks failed. Please try again.');
  }
  async verifyHardware() {
    this.hardware = await this.detectHardware();
    this.runtimeChecks = {};
    if (!this.state.deviceIdentities || typeof this.state.deviceIdentities !== 'object' || Array.isArray(this.state.deviceIdentities)) this.state.deviceIdentities = {};
    await Promise.all(Object.entries(this.state.installed).map(async ([id, entry]) => {
      let backend;
      try { backend = this.knownBackend(id); } catch { return; }
      if (entry.status !== 'ready') { entry.status = 'interrupted'; return; }
      try { await fs.access(this.runtimePython(id)); }
      catch { entry.status = 'interrupted'; return; }
      if (!backend.available) return;
      try {
        const result = await this.verifyRuntime(id);
        const identity = hardwareTools.identity(backend, result, this.hardware);
        this.runtimeChecks[id] = {available:true, identity};
        if (backend.device.startsWith('dml-') && result.gpu) {
          this.hardware.directMLAdapters ??= {};
          this.hardware.directMLAdapters[backend.vendor] = result.gpu;
        }
        if (backend.device === 'cuda') {
          this.hardware.cudaAvailable = true;
          this.hardware.vendor = 'nvidia';
          if (result.gpu && !this.hardware.nvidiaDevices?.length) this.hardware.description = result.gpu;
        }
      } catch(error) {
        this.runtimeChecks[id] = {available:false, details:String(error.stderr || error.message).slice(-8000)};
      }
    }));
    this.hardwareStatus = "ready";
    const selected = this.state.pendingDevice || this.state.activeBackend;
    if (selected) {
      const backend = this.backends().find(backend => backend.id === selected);
      const check = this.runtimeChecks[selected];
      const previous = this.state.deviceIdentities[selected];
      const changed = previous && check?.identity && previous !== check.identity;
      if (this.state.pendingDevice || !backend?.available || this.state.installed[selected]?.status !== 'ready' || changed) {
        this.state.pendingDevice = selected;
        this.state.activeBackend = null;
        await this.warnDeviceChanged(selected, check?.details || (changed ? 'The selected GPU identity has changed.' : 'The selected device or its installed runtime is unavailable.'));
      } else if (check?.identity) this.state.deviceIdentities[selected] = check.identity;
    }
    if (!this.state.vendor || this.state.vendor === 'auto') {
      this.state.vendor = this.backends().some(backend => backend.vendor === this.hardware.vendor && backend.available) ? this.hardware.vendor : 'cpu';
    }
    await this.save();
    this.emit();
    return this.snapshot();
  }
  async warnDeviceChanged(id, details = '') {
    const now = Date.now();
    const message = i18n.m('Hardware changed or the selected device is unavailable. Please select an embedding device.');
    this.history.items = this.history.items.filter(item => item.kind !== 'hardware-change');
    this.history.add({id:randomUUID(), kind:'hardware-change', severity:'warning', phase:'warning', running:false,
      action:'select-device', targetName:this.backends().find(backend => backend.id === id)?.name || id,
      message:i18n.t(message), messageI18n:message, details, startedAt:now, finishedAt:now});
    await this.history.save();
  }
  requireSelectedDevice(id) {
    if (!id || this.state.pendingDevice === id) throw new Error('Select an available embedding device in Maintenance.');
    this.backend(id);
  }
  async restoreDeviceSelection(id) {
    if (!id) return;
    if (this.hardwareStatus === "checking" || this.hardwareStatus === "error") {
      // Remember the current library's selection without declaring unchecked hardware missing.
      this.state.activeBackend = id;
      const selected = this.backends().find(backend => backend.id === id);
      if (selected) this.state.vendor = selected.vendor;
      if (this.state.pendingDevice !== id) this.state.pendingDevice = null;
      return;
    }
    const backend = this.backends().find(backend => backend.id === id);
    const check = this.runtimeChecks[id];
    const changed = this.state.deviceIdentities[id] && check?.identity && this.state.deviceIdentities[id] !== check.identity;
    if (this.state.pendingDevice === id || !backend?.available || this.state.installed[id]?.status !== 'ready' || changed) {
      this.state.activeBackend = null;
      this.state.pendingDevice = id;
      await this.warnDeviceChanged(id, check?.details || 'The library’s selected device is unavailable or has changed.');
    } else {
      this.state.activeBackend = id;
      this.state.pendingDevice = null;
      if (check?.identity) this.state.deviceIdentities[id] = check.identity;
    }
    if (backend) this.state.vendor = backend.vendor;
    await this.save();
    this.emit();
  }
  async acceptDevice(id) {
    const backend = this.backend(id);
    if (this.state.installed[id]?.status !== 'ready') throw new Error('Install this backend first.');
    let result;
    try { result = await this.verifyRuntime(id); }
    catch(error) {
      this.runtimeChecks[id] = {available:false, details:String(error.stderr || error.message).slice(-8000)};
      if (this.state.activeBackend === id || this.state.pendingDevice === id) {
        this.state.activeBackend = null; this.state.pendingDevice = id;
        await this.warnDeviceChanged(id, this.runtimeChecks[id].details);
        await this.save();
      }
      this.emit(); throw error;
    }
    const identity = hardwareTools.identity(backend, result, this.hardware);
    this.runtimeChecks[id] = {available:true, identity};
    this.state.activeBackend = id;
    this.state.vendor = backend.vendor;
    this.state.pendingDevice = null;
    if (identity) this.state.deviceIdentities[id] = identity;
    if (this.onBackendSelected) await this.onBackendSelected(id);
    await this.save();
    this.history.items = this.history.items.filter(item => item.kind !== 'hardware-change');
    await this.history.save();
    this.emit();
    return this.snapshot();
  }
  selectDevice(id, profileId) {
    this.assertIdle(); this.backend(id);
    if (profileId != null && profileId !== this.activeLibraryId?.()) throw new Error('The library changed. Reopen Maintenance before selecting a device.');
    if (this.state.installed[id]?.status === 'ready') return this.acceptDevice(id);
    return this.start('backend', async () => {await this.installRuntime(id); await this.acceptDevice(id);}, {targetName:this.backend(id).name});
  }
  backend(id) {
    this.assertHardwareReady();
    const backend = this.backends().find(b => b.id === id);
    if (!backend || !backend.available) throw new Error(backend?.reason || 'Unknown backend.');
    return backend;
  }
  model(id) { const model = catalog.models.find(m => m.id === id); if (!model) throw new Error('Unknown embedding model.'); return model; }
  pythonPath(id) { this.backend(id); return platformTools.virtualenvPython(path.join(this.root, 'backends', id), this.platform); }
  async allowFolder(folder) { const real = await fs.realpath(folder); if (!(await fs.stat(real)).isDirectory()) throw new Error('Choose a folder.'); this.allowedFolders.add(real); return real; }
  async configure(input, skip = false) {
    this.assertIdle();
    if (skip) {
      // Skip does not apply a partially filled setup form or silently create SQLite.
      this.state.setupComplete = true; await this.save(); this.emit(); return this.snapshot();
    }
    this.model(input.modelId);
    const batchSize = input.batchSize ?? 1;
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new Error("Batch size must be between 1 and 100.");
    if (!['auto', 'apple', 'nvidia', 'amd', 'intel', 'cpu'].includes(input.vendor) || typeof input.autoEmbed !== 'boolean') throw new Error('Invalid setup options.');
    if (input.calculateAfterEmbed != null && typeof input.calculateAfterEmbed !== "boolean") throw new Error("Invalid distance calculation option.");
    if (!this.allowedFolders.has(input.folder)) throw new Error('Choose an image folder first.');
    if (!(await fs.stat(input.folder)).isDirectory()) throw new Error('The image folder is no longer available.');
    const vendor = input.vendor === 'auto' ? this.hardware.vendor : input.vendor;
    const backend = this.backends().find(b => b.vendor === vendor);
    this.backend(backend?.id);
    const requirements = await this.checkSetup(backend.id);
    if (!requirements.ready) throw new Error(requirements.message);
    if (this.configureLibrary && await this.configureLibrary(input) === false) return null;
    Object.assign(this.state, { folder: input.folder, modelId: input.modelId, vendor: input.vendor === 'auto' ? this.hardware.vendor : input.vendor, autoEmbed: input.autoEmbed, calculateAfterEmbed: input.calculateAfterEmbed !== false, batchSize });
    await this.save(); return backend;
  }
  windowSelection() { return Object.fromEntries([...selectionKeys].map(key => [key, this.state[key]])); }
  withLibraryContext(profileId, work) {
    const view = windowContext.getStore();
    const selection = Object.fromEntries([...selectionKeys].map(key => [key, (view?.selection && Object.hasOwn(view.selection,key) ? view.selection[key] : this._state[key])]));
    return taskContext.run({profileId, selection}, work);
  }
  get state() {
    const context = taskContext.getStore();
    if (!context?.selection) return this._state;
    return context.stateProxy ||= new Proxy(this._state, {
      get: (state, key) => selectionKeys.has(key) ? context.selection[key] : state[key],
      set: (state, key, value) => {
        if (selectionKeys.has(key)) {
          context.selection[key] = value;
          if (context.profileId === this.viewLibraryId?.()) {
            if (!this.globalViewLibraryId || context.profileId === this.globalViewLibraryId()) state[key] = value;
            const view = windowContext.getStore();
            if (view?.selection) view.selection[key] = value;
          }
        } else state[key] = value;
        return true;
      },
    });
  }
  set state(value) { this._state = value; }
  get job() {
    const context = taskContext.getStore();
    return context ? context.job || context.startedJob || null : this._job;
  }
  set job(value) { this._job = value; }
  get task() { return taskContext.getStore()?.startedTask || this._task; }
  set task(value) { this._task = value; }
  get child() { const id = taskContext.getStore()?.job?.id; return id ? this.children.get(id) : this._child; }
  set child(value) { const id = taskContext.getStore()?.job?.id; if (id) { if (value) this.children.set(id, value); else this.children.delete(id); } else this._child = value; }
  currentJob() { return this.history.items.find(job => job.running && job.phase !== "queued" && !job.severity) || this.history.items.find(job => job.running) || this._job; }
  activeTasks() { return this.history.items.filter(job => job.running); }
  libraryBusy(profile) {
    return locks.libraryBusy(this.activeTasks(), profile);
  }
  assertLibraryAvailable(profile) {
    this.operations.assertAvailable();
    if (this.libraryBusy(profile)) throw new Error('Wait for the current task or cancel it first.');
  }
  embeddingBusy() { return this.activeTasks().some(job => embeddingKinds.has(job.kind)); }
  assertEmbeddingAvailable() {
    if (this.embeddingBusy()) throw new Error('The embedding runtime is in use. Wait for the current task to finish.');
  }
  assertIdle() { this.operations.assertAvailable(); if (this.activeTasks().length || this.job?.running) throw new Error('Wait for the current task or cancel it first.'); }
  progress(phase, message, extra = {}) {
    if (this.job.phase !== phase && !['complete','error','cancelled','cancelling'].includes(phase)) Object.assign(this.job, {completed:0,total:0});
    Object.assign(this.job, { phase, message: i18n.t(message), messageI18n: i18n.isMessage(message) ? message : null, ...extra }); this.emit(); }
  log(text) { if (!this.job) return; this.job.logs = (this.job.logs + text).slice(-12000); this.emit(); }
  runProcess(command, args, { env = {}, onEvent } = {}) {
    return new Promise((resolve, reject) => {
      if (this.job?.cancelled) return reject(new Error('Cancelled'));
      const child = spawn(command, args, { cwd: this.root, env: { ...process.env, PYTHONUNBUFFERED: '1', ...(this.state.networkMirror==='china'?{HF_ENDPOINT:'https://hf-mirror.com',PIP_INDEX_URL:'https://pypi.tuna.tsinghua.edu.cn/simple'}:{}), ...env }, detached: this.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      this.child = child; let pending = '', output = '', settled = false;
      child.stdout.on('data', data => {
        const text = env.IVS_DB_PASS ? data.toString().split(env.IVS_DB_PASS).join('[redacted]') : data.toString(); output = (output + text).slice(-50000); pending += text;
        const lines = pending.split('\n'); pending = lines.pop();
        for (const line of lines) {
          if (line.startsWith('IVS_EVENT ')) { try { onEvent?.(JSON.parse(line.slice(10))); } catch { this.log(line + '\n'); } }
          else this.log(line + '\n');
        }
      });
      child.stderr.on('data', data => this.log(env.IVS_DB_PASS ? data.toString().split(env.IVS_DB_PASS).join('[redacted]') : data.toString()));
      const finish = error => { if (settled) return; settled = true; if (this.child === child) this.child = null; error ? reject(error) : resolve(output); };
      child.once('error', error => finish(error));
      child.once('close', code => finish(code === 0 && !this.job?.cancelled ? null : new Error(this.job?.cancelled ? 'Cancelled' : `Task exited with code ${code}. See details below.`)));
    });
  }
  async locatePython(id) {
    if (id && this.knownBackend(id).device.startsWith('dml-')) {
      // Source launches supply a 3.13 IVS_PYTHON, which cannot load the DirectML wheel.
      return this.preparePython(path.join(this.root, 'python-runtime-directml'), {...process.env}, '3.12.12');
    }
    if (!process.env.IVS_PYTHON && pythonTargets[`${this.platform}-${this.arch}`]) {
      if (!this.pythonPreparation) {
        this.pythonPreparation = this.preparePython(path.join(this.root, 'python-runtime'), {...process.env})
          .finally(() => { this.pythonPreparation = undefined; });
      }
      return this.pythonPreparation;
    }
    for (const {command,args} of platformTools.pythonCandidates(this.platform)) {
      try {
        const { stdout } = await exec(command, [...args, '-c', 'import sys,platform,json;print(json.dumps([sys.version_info[0],sys.version_info[1],platform.machine(),sys.executable]))'], { timeout: 5000, windowsHide: true });
        const [major, minor, machine, executable] = JSON.parse(stdout);
        if (major === 3 && minor >= 11 && minor <= 14 && platformTools.matchesArchitecture(machine, this.arch)) return executable;
      } catch { /* Try the next interpreter. */ }
    }
    throw new Error('Install Python 3.11–3.14 matching the app architecture, add it to PATH, or set IVS_PYTHON to its executable. A bundled runtime is not included yet.');
  }

  start(kind, work, context = {}) {
    this.operations.assertAvailable();
    const scope = this.taskContext?.(kind) || {};
    if (scope.profileId) this.assertLibraryAvailable({id:scope.profileId, libraryId:scope.libraryId});
    else this.assertIdle();
    const usesEmbedding = embeddingKinds.has(kind);
    if (usesEmbedding) this.assertHardwareReady();
    const queued = usesEmbedding && this.embeddingBusy();
    if (usesEmbedding && kind !== 'sync') this.assertEmbeddingAvailable();
    const predecessor = usesEmbedding ? this.embeddingTail || Promise.resolve() : Promise.resolve();
    let releaseResource = () => {}, cancelWaiting;
    const cancelled = new Promise(resolve => { cancelWaiting = resolve; });
    if (usesEmbedding) {
      const finished = new Promise(resolve => { releaseResource = resolve; });
      this.embeddingTail = Promise.all([predecessor, finished]);
    }
    const job = { id:randomUUID(), startedAt:Date.now(), ...scope, ...context, kind, running: true, cancelled: false, phase: 'starting', message: i18n.t('Starting…'), messageI18n:i18n.m('Starting…'), logs: '', completed: 0, total: 0 };
    const execution = {profileId: scope.profileId ?? taskContext.getStore()?.profileId ?? this.viewLibraryId?.(), job,
      selection: Object.fromEntries([...selectionKeys].map(key => [key, this.state[key]]))};
    execution.cancelWaiting = cancelWaiting;
    if (queued) Object.assign(job, {phase:'queued', message:i18n.t('Waiting for the embedding runtime…'), messageI18n:i18n.m('Waiting for the embedding runtime…')});
    this._job = job;
    this.history.add(job);
    this.jobs.set(job.id, execution);
    const request = taskContext.getStore();
    if (request) request.startedJob = job;
    this.emit();
    const task = taskContext.run(execution, async () => {
      try { await this.history.save(); await Promise.race([predecessor, cancelled]); this.checkCancelled(); if (queued) this.progress('starting', i18n.m('Starting…')); await work(); this.checkCancelled(); this.progress('complete', (job.completionMessage || job.setupMessage || (job.imported != null ? i18n.m("Complete · {0} images ready", {"0": job.imported}) : i18n.m("Complete"))), job.completionCounts || {}); }
      catch (error) { this.progress(job.cancelled ? 'cancelled' : 'error', (job.cancelled ? i18n.m("Cancelled. You can retry.") : error.message)); }
      finally {
        try { await this.save(); await (this.lastTaskWrite = (this.lastTaskWrite || Promise.resolve()).catch(() => {}).then(() => fs.writeFile(path.join(this.root, "last-task.json"), JSON.stringify({...job,running:false},null,2)))); }
        catch(error) { this.progress('error', i18n.m("Could not save task settings: {0}", {"0": error.message})); }
        job.finishedAt = Date.now();
        try { await this.history.save(job.id); } catch(error) { this.log(`Could not save task history: ${error.message}\n`); }
        job.running = false; this.jobs.delete(job.id); releaseResource(); this.history.trim(); this.emit();
      }
    });
    execution.promise = task;
    this._task = task;
    if (request) request.startedTask = task;
    return this.snapshot();
  }
  async dismissTask(id) { await this.history.dismiss(id); this.emit(); return this.snapshot(); }
  async acknowledgeTasks(ids) { await this.history.acknowledge(ids); this.emit(); return this.snapshot(); }
  async reportIssue(kind, message, { severity = 'warning', details = '' } = {}) {
    const now = Date.now();
    const notice = {
      id: randomUUID(), kind, parentTaskId: this.job?.id,
      libraryId: this.job?.libraryId, libraryName: this.job?.libraryName,
      targetName: this.job?.targetName, running: false, severity,
      phase: severity === 'error' ? 'error' : 'warning',
      message: i18n.t(message), messageI18n: i18n.isMessage(message) ? message : null,
      details: String(details).slice(-12000), startedAt: now, finishedAt: now,
    };
    this.history.add(notice);
    await this.history.save();
    this.emit();
    return notice;
  }
  cancel(id) {
    const execution = this.jobs.get(id || this.currentJob()?.id);
    const job = execution?.job;
    if (!job?.running || ['complete','error','cancelled'].includes(job.phase)) return;
    taskContext.run(execution, () => {
      job.cancelled = true; execution.cancelWaiting(); this.progress('cancelling', i18n.m("Cancelling…"));
      const child = this.child;
      if (child) {
        platformTools.stopProcessTree(child, this.platform);
        const timer = setTimeout(() => platformTools.stopProcessTree(child, this.platform, true), 3000);
        timer.unref(); child.once('close', () => clearTimeout(timer));
      }
    });
  }
  checkCancelled() { if (this.job?.cancelled) throw new Error('Cancelled'); }
  async installRuntime(id) {
    this.backend(id); this.checkCancelled();
    if (this.state.installed[id]?.status === 'ready') return this.ensureImageCodecs(id);
    this.state.installed[id] = { status: 'installing' }; await this.save();
    try {
      this.progress('runtime', i18n.m("Preparing Python environment…"));
      const python = await this.findPython(id); this.checkCancelled();
      const folder = path.join(this.root, 'backends', id);
      await this.trashIfExists(folder);
      await this.run(python, ['-m', 'venv', folder]);
      this.progress('dependencies', i18n.m("Downloading and installing backend dependencies…"));
      for (const packages of catalog.runtimeInstall(this.backend(id), this.platform)) {
        this.checkCancelled();
        await this.run(this.pythonPath(id), ['-m', 'pip', 'install', '--disable-pip-version-check', ...packages]);
      }
      this.checkCancelled();
      let version = 'installed';
      await this.run(this.pythonPath(id), [platformTools.workerScript(), 'verify', '--device', this.backend(id).device], { onEvent: event => { if (event.version) version = event.version; } });
      await this.verifyImageCodecs(id);
      this.checkCancelled(); this.state.installed[id] = { status: 'ready', version, imageCodecRevision: catalog.imageCodecRevision }; await this.save(); this.emit();
    } catch (error) { this.state.installed[id] = { status: this.job.cancelled ? 'interrupted' : 'error' }; throw error; }
  }
  async verifyImageCodecs(id) {
    await this.run(this.pythonPath(id), [path.join(path.dirname(platformTools.workerScript()), 'image_formats.py')]);
    this.checkCancelled();
  }
  async ensureImageCodecs(id) {
    const installed = this.state.installed[id];
    if (!installed || installed.status !== 'ready') throw new Error('Install this backend first.');
    if (installed.imageCodecRevision === catalog.imageCodecRevision) return;
    // Upgrade only image codecs in existing environments; keep Torch, models,
    // library embeddings and GPU selection intact. Retry after a failed update.
    this.checkCancelled();
    this.progress('dependencies', i18n.m('Downloading and installing backend dependencies…'));
    await this.run(this.pythonPath(id), ['-m', 'pip', 'install', '--disable-pip-version-check', '--only-binary=:all:', ...catalog.imageDependencies]);
    await this.verifyImageCodecs(id);
    installed.imageCodecRevision = catalog.imageCodecRevision;
    await this.save(); this.emit();
  }
  async weightIdentity(modelId) { return require("./weight-identity.cjs").weightIdentity(this.root, this.model(modelId)); }
  async workerArgs(action, id, modelId) {
    this.requireSelectedDevice(id);
    await this.ensureImageCodecs(id);
    const model = this.model(modelId), backend = this.backend(id);
    return [platformTools.workerScript(), action, '--device', backend.device, '--model', model.model, '--pretrained', model.pretrained, '--cache', path.join(this.root, 'models', modelId), '--weight-identity', await this.weightIdentity(modelId)];
  }
  async prepareModel(id, modelId) {
    this.checkCancelled(); this.progress('model', i18n.m("Downloading and verifying {0}…", {"0": this.model(modelId).name}));
    await this.run(this.pythonPath(id), await this.workerArgs('prepare', id, modelId));
    this.checkCancelled(); this.state.downloaded[modelId] = true; await this.save(); this.emit();
  }
  async embed(id, modelId, { calculateAfterEmbed = true } = {}) {
    this.checkCancelled(); if (!this.state.folder) throw new Error('Choose an image folder in Setup first.');
    this.requireSelectedDevice(id);
    await this.ensureImageCodecs(id);
    const library = this.beforeEmbed ? await this.beforeEmbed() : {};
    this.progress('embedding', i18n.m("Checking images for changes…"), { total: 0, completed: 0 });
    let expectedImages = 0, summary;
    try { await this.run(this.pythonPath(id), [...await this.workerArgs('embed', id, modelId), '--folder', this.state.folder, '--library-id', library?.libraryId || '', ...(library?.forceReembed ? ['--force-reembed'] : []), '--database', path.join(this.root, 'embeddings.sqlite'), '--batch-size', String(this.state.batchSize || 1)], { onEvent: event => {
      if (event.phase === 'embedding') expectedImages = Number(event.total) || 0;
      if (event.phase === 'embedding') this.progress('embedding', event.messageKey ? i18n.m(event.messageKey, event.messageArgs) : event.message, { total: event.total, completed: event.completed });
      if (event.phase === 'embedding' && event.finished) { summary = event; this.log(event.message + '\n'); }
    } });
    } catch(error) {
      if (!this.job?.cancelled && this.job?.kind === 'sync' && summary?.failed > 0 && this.afterEmbed) {
        const details = this.job.logs;
        await this.afterEmbed({expectedImages:0, calculateAfterEmbed});
        await this.reportIssue('sync-failures', i18n.m("{count} entries failed. Successful images were kept. Run Sync and embed to retry.", {count: summary.failed}), {severity:'error', details});
        const ready = Number(summary.embedded) + Number(summary.skipped);
        this.job.completionMessage = i18n.m("Complete · {0} images ready", {0:ready});
        this.job.completionCounts = {completed:ready, total:ready};
        this.job.logs = '';
        return;
      }
      if(!this.job?.cancelled && this.afterEmbed) {
        try { await this.afterEmbed({expectedImages:0, calculateAfterEmbed});this.log('Successful cached images were imported; retry to process failed files.\n'); }
        catch(importError) {this.log(`Partial import: ${importError.message}\n`);}
      }
      throw error;
    }
    this.checkCancelled();
    if (this.afterEmbed) await this.afterEmbed({expectedImages, calculateAfterEmbed, complete:true});
  }
  async checkSetup(id) {
    try {
      this.backend(id);
      if(this.state.installed[id]?.status==='ready')return {ready:true,message:'Embedding runtime is installed.'};
      if (pythonTargets[`${this.platform}-${this.arch}`]) return {ready:true,message:'Setup will prepare Python, the embedding runtime, and the model.'};
      await this.findPython();return {ready:true,message:'Python is ready. Setup will install the embedding runtime and model.'};
    } catch(error) {return {ready:false,message:error.message};}
  }
  async setup(input) {
    const backend = await this.configure(input);
    if (!backend) return this.snapshot();
    return this.start('setup', async () => {
      await this.installRuntime(backend.id);
      await this.acceptDevice(backend.id);
      if(!this.state.downloaded[this.state.modelId])await this.prepareModel(backend.id, this.state.modelId);
      await this.save(); this.emit();
      if (this.state.autoEmbed) await this.embed(backend.id, this.state.modelId, {calculateAfterEmbed: this.state.calculateAfterEmbed});
      else if(this.scanLibrary) {this.progress('scan',i18n.m("Adding images to the library…"));this.job.scanned=await this.scanLibrary();}
      this.checkCancelled();this.state.setupComplete = true;await this.save();
      const count = this.state.autoEmbed ? this.job.imported : this.job.scanned;
      const images = count == null ? i18n.m('Images') : i18n.m('imageCount', {count});
      const setupMessage = count === 0
        ? i18n.m('No supported images found. Add images and run Sync and embed from Maintenance.')
        : count != null ? i18n.m(this.state.autoEmbed ? 'readyImageCount' : 'addedImageCount', {count})
        : this.state.autoEmbed ? i18n.m('{0} ready', {0:images}) : i18n.m('{0} added. Similarity search will be available after embedding.', {0:images});
      this.progress('ready', setupMessage, {setupMessage});
    });
  }
  install(id) { this.backend(id); return this.start('backend', () => this.installRuntime(id), {targetName:this.backend(id).name}); }
  download(modelId) {
    this.model(modelId); const id = this.state.activeBackend;
    if (!id || this.state.installed[id]?.status !== 'ready') throw new Error('Install and select a backend first.');
    return this.start('model', () => this.prepareModel(id, modelId), {targetName:this.model(modelId).name});
  }
  importWeights(modelId,file) {
    this.model(modelId);const id=this.state.activeBackend;
    if(!id||this.state.installed[id]?.status!=='ready')throw new Error('Install and select a backend first.');
    const ext=path.extname(file).toLowerCase();if(!['.safetensors','.bin'].includes(ext))throw new Error('Choose a safetensors or bin weight file.');
    return this.start('model',async()=>{
      const dir=path.join(this.root,'models',modelId);await fs.mkdir(dir,{recursive:true});
      const target=path.join(dir,'portable'+ext),temporary=target+'.tmp';
      await fs.copyFile(file,temporary);this.checkCancelled();await this.trashIfExists(target);await fs.rename(temporary,target);
      await this.trashIfExists(path.join(dir,ext==='.bin'?'portable.safetensors':'portable.bin'));
      this.state.downloaded[modelId]=false;await this.save();await this.prepareModel(id,modelId);
    }, {targetName:this.model(modelId).name});
  }
  async useBackend(id) {
    this.assertIdle(); this.backend(id);
    if (this.state.installed[id]?.status !== 'ready') throw new Error('Install this backend first.');
    return this.acceptDevice(id);
  }
  async useModel(id) {
    this.assertIdle(); this.model(id); if (!this.state.downloaded[id]) throw new Error('Download this model first.');
    if(this.onModelSelected && !(await this.onModelSelected(id))) return this.snapshot();
    this.state.modelId = id; await this.save(); this.emit(); return this.snapshot();
  }
  syncNow(profileId, {automatic = false, after} = {}) {
    if (profileId != null && profileId !== this.activeLibraryId?.())
      throw new Error('The library changed. Reopen Maintenance before syncing.');
    if(this.state.pendingDevice)throw new Error('Select an available embedding device in Maintenance.');
    const id=this.state.activeBackend,model=this.state.modelId;
    if(!id||this.state.installed[id]?.status!=='ready'||!this.state.downloaded[model])throw new Error('Install a backend and this library’s model first.');
    return this.start('sync',async()=>{await this.embed(id,model,{calculateAfterEmbed:!this.afterSync});if(this.afterSync)await this.afterSync({automatic});if(after)await after();}, {automatic});
  }
  embedNow() {
    const id = this.state.activeBackend, model = this.state.modelId;
    if (!id || this.state.installed[id]?.status !== 'ready' || !this.state.downloaded[model]) throw new Error('Install and select a backend and model first.');
    return this.start('embedding', () => this.embed(id, model));
  }
  async trashIfExists(file) {
    try { await fs.lstat(file); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    await this.trash(file);
  }
  async removeBackend(id) {
    this.assertIdle(); this.knownBackend(id);
    await this.trashIfExists(path.join(this.root, 'backends', id));
    delete this.state.installed[id]; if (this.state.activeBackend === id) this.state.activeBackend = null;
    delete this.runtimeChecks[id]; delete this.state.deviceIdentities[id];
    await this.save(); this.emit(); return this.snapshot();
  }
  async removeModel(id) {
    this.assertIdle(); this.model(id);
    await this.trashIfExists(path.join(this.root, 'models', id));
    delete this.state.downloaded[id]; await this.save(); this.emit(); return this.snapshot();
  }
}
module.exports = { BackendManager };
