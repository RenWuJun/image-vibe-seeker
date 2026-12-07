// Report the first usable page after a paint, independently of slow startup checks.
let startupPaintReported = false;
window.startupPainted = () => {
  if (startupPaintReported) return;
  startupPaintReported = true;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.desktop.startupReady().catch(error => console.error(error));
  }));
};
// Shared $ helper is defined by renderer.js. All privileged operations use the preload API.
let setupMemory = null;
let setupMemoryRevision = 0;
let discoveringDatabases = false,
  discoveryRevision = 0;
let databaseMode = "sqlite";
let pgConnected = false, pgDatabases = [], pgSelected = null, pgSelectionReady = false;
let setupAttemptId = crypto.randomUUID();
let setupMode = 'first', setupReturn = null;
let announcedSetupCompletion = null;
const setupTitle = () => setupMode === 'add' ? 'Add library' : 'Setup';
const pendingSetupWork = new Set();
const pendingFolderWork = new Set();
let sqliteWork = Promise.resolve();
let registeredLibrary = null, registrationPending = false, registrationFailed = false;
function renderRegisteredFolder() {
  const message = $("setup-folder-registered");
  message.hidden = !registeredLibrary;
  i18n.text(message, registeredLibrary ? i18n.m("This folder is already set up as “{0}”. Open it from Home.", {0:registeredLibrary.name}) : "");
}
let sqliteCandidates = [], sqliteScanning = false, sqliteScanned = false, sqliteDetectionError = false, sqliteRevision = 0;
function clearSQLiteDetection() {
  ++sqliteRevision;
  registeredLibrary = null; registrationPending = false; registrationFailed = false; renderRegisteredFolder();
  sqliteCandidates = []; sqliteScanning = false; sqliteScanned = false; sqliteDetectionError = false;
  $('setup-sqlite-path').setOptions([]); $('setup-sqlite-path').value = '';
  $('setup-sqlite-link').checked = false; $('setup-sqlite-new').checked = true;
  updateDatabaseMode();
}
function detectSQLite(folder, preferred = null) {
  clearSQLiteDetection();
  if (!folder) { updateSetup(); return Promise.resolve(); }
  const revision = sqliteRevision, attempt = setupAttemptId, previous = sqliteWork;
  sqliteScanning = true; registrationPending = setupMode === "add"; updateSetup();
  const work = (async () => {
    try {
      await previous.catch(()=>{});
      if (revision !== sqliteRevision || !currentSetupAttempt(attempt)) return;
      if (setupMode === 'add') {
        const registered = await window.desktop.registeredFolder({folder, setupAttemptId:attempt});
        if (revision !== sqliteRevision || !currentSetupAttempt(attempt)) return;
        registrationPending = false; registeredLibrary = registered;
        renderRegisteredFolder(); updateSetup();
        if (registered) return;
      }
      const found = await window.desktop.detectDatabases(folder);
      if (revision !== sqliteRevision || !currentSetupAttempt(attempt)) return;
      sqliteCandidates = found;
      sqliteScanned = true;
      const selected = found.find(item=>item.database === preferred?.database) || found[0];
      $('setup-sqlite-path').setOptions(found.map(item=>({value:item.database,label:item.name})));
      $('setup-sqlite-path').value = selected?.database || '';
      $('setup-sqlite-name').textContent = selected?.name || '';
      $('setup-sqlite-link').checked = !!selected && preferred?.link !== false;
      $('setup-sqlite-new').checked = !$('setup-sqlite-link').checked;
      updateDatabaseMode();
      if (selected && databaseMode === 'sqlite' && $('setup-sqlite-link').checked) await loadDatabaseMetadata(attempt);
    } catch (error) {
      if (revision !== sqliteRevision || !currentSetupAttempt(attempt)) return;
      registrationFailed = registrationPending; registrationPending = false;
      sqliteDetectionError = true;
      i18n.text($('setup-error'), i18n.error(error));
    } finally {
      if (revision === sqliteRevision) { sqliteScanning = false; updateSetup(); }
    }
  })();
  sqliteWork = work;
  pendingFolderWork.add(work); work.finally(()=>pendingFolderWork.delete(work));
  return work;
}
let folderRevision = 0;
let folderEntry = { source: 'picker', status: 'idle', input: '', folder: '' };
function renderFolderStatus() {
  const visible = folderEntry.source === 'manual';
  const status = $('setup-folder-status');
  status.hidden = !visible;
  status.dataset.state = folderEntry.status;
  $('setup-folder').setAttribute('aria-invalid', String(visible && folderEntry.status === 'invalid'));
  $('setup-folder-icon').textContent = folderEntry.status === 'valid' ? '✓' : folderEntry.status === 'invalid' ? '×' : '';
  i18n.text($('setup-folder-message'), !visible ? '' : folderEntry.status === 'checking'
    ? i18n.m('Checking folder…') : folderEntry.status === 'valid'
      ? i18n.m('Folder exists.') : folderEntry.reason === 'not-directory'
        ? i18n.m('This path is not a folder.') : folderEntry.reason === 'unreadable'
          ? i18n.m('This folder cannot be accessed.') : folderEntry.reason === 'multiple'
            ? i18n.m('Drop one folder at a time.') : i18n.m('Path is invalid or does not exist.'));
}
function setSetupFolder(value, source = 'picker', preferred = null) {
  ++folderRevision;
  $('setup-folder').value = value || '';
  folderEntry = {source, status: value ? 'valid' : 'idle', input: value || '', folder: value || ''};
  renderFolderStatus();
  clearSQLiteDetection();
  if (view === 'setup' && value) detectSQLite(folderEntry.folder, preferred);
}
function checkFolderInput(file = null, multiple = false, preferred = null) {
  const revision = ++folderRevision, attempt = setupAttemptId, input = $('setup-folder').value;
  clearSQLiteDetection();
  folderEntry = {source:'manual', status:'checking', input, folder:''};
  renderFolderStatus(); updateSetup();
  const work = (async () => {
    try {
      if (!file && !multiple) await new Promise(resolve => setTimeout(resolve, 200));
      if (revision !== folderRevision || !currentSetupAttempt(attempt)) return;
      const result = multiple ? {valid:false, reason:'multiple'} : file
        ? await window.desktop.dropFolder(file) : await window.desktop.validateFolder(input);
      if (revision !== folderRevision || !currentSetupAttempt(attempt)) return;
      if (file) $('setup-folder').value = result.input || '';
      folderEntry = {source:'manual', status:result.valid ? 'valid' : 'invalid', input:$('setup-folder').value, folder:result.folder || '', reason:result.reason};
      if (result.valid) await detectSQLite(result.folder, preferred);
    } catch {
      if (revision !== folderRevision || !currentSetupAttempt(attempt)) return;
      folderEntry = {source:'manual', status:'invalid', input:$('setup-folder').value, folder:'', reason:'unreadable'};
    } finally {
      if (revision === folderRevision && currentSetupAttempt(attempt)) { renderFolderStatus(); updateSetup(); }
    }
  })();
  pendingFolderWork.add(work);
  work.finally(() => pendingFolderWork.delete(work));
  return work;
}
function beginSetupWork() {
  let resolve;
  const pending = new Promise((done) => {
    resolve = done;
  });
  pendingSetupWork.add(pending);
  setupBusy = true;
  updateSetup();
  return () => {
    pendingSetupWork.delete(pending);
    setupBusy = pendingSetupWork.size > 0;
    updateSetup();
    resolve();
  };
}
const currentSetupAttempt = (attempt) =>
  attempt === setupAttemptId && view === "setup";
let requirements = { ready: false },
  requirementsRevision = 0,
  submittedSetup = null;
const setupSignature = () =>
  JSON.stringify({
    ...setupOptions(),
    database: { ...setupOptions().database, password: undefined },
  });
let desktopState,
  setupInitialized = false,
  setupBusy = false,
  view = "loading",
  restored = false;
function showView(next) {
  const navigation = window.appTabs?.beginNavigation();
  view = next;
  if (next !== "library") window.startupPainted();
  ++setupMemoryRevision;
  document.body.dataset.view = next;
  document.body.dataset.firstSetup = String(next === "setup" && setupMode === "first");
  if (next === "setup") { refreshSetupMemory(); detectSQLite(setupOptions().folder); }
  $("startup").hidden = true;
  $("welcome-screen").hidden = next !== 'welcome';
  $("setup-screen").hidden = next !== "setup";
  const managerView = next === "backends" || next === "models";
  $("backends-screen").hidden = !managerView;
  $("workspace").hidden = next !== "library" && !managerView;
  if (next !== "library" && $("image-detail-page"))
    $("image-detail-page").hidden = true;
  if ($("workflows"))
    $("workflows").hidden =
      next !== "library" ||
      ($("image-detail-page") && !$("image-detail-page").hidden);
  if (managerView) {
    i18n.text(
      $("backends-title"),
      next === "models"
        ? i18n.m("Embedding models")
        : i18n.m("Embedding backends"),
    );
    i18n.text(
      $("backends-title").nextElementSibling,
      next === "models"
        ? i18n.m("Download, import, or delete model weights.")
        : i18n.m("Install, select, or delete inference runtimes."),
    );
    $("backend-list").hidden = next !== "backends";
    for (const id of ["embedding-folder", "model-list"])
      $(id).hidden = next !== "models";
    document
      .querySelectorAll(".sidebar .nav")
      .forEach((button) =>
        button.classList.toggle("active", button.id === `open-${next}`),
      );
  }
  window.dispatchEvent(new CustomEvent("app:view", { detail: next }));
  window.appTabs?.endNavigation(navigation);
}
function setupOptions() {
  return {
    addLibrary: setupMode === "add",
    setupAttemptId,
    folder: folderEntry.source === 'manual' && folderEntry.status === 'valid' && folderEntry.input === $('setup-folder').value
      ? folderEntry.folder : $("setup-folder").value,
    modelId: $("setup-model").value,
    vendor: $("setup-device").value,
    autoEmbed: $("auto-embed").checked,
    calculateAfterEmbed: $("setup-calculate").checked,
    batchSize: Number($("setup-batch-size").value),
    database:
      databaseMode === "sqlite"
        ? {
            mode: "sqlite",
            link: sqliteCandidates.length > 0 && $("setup-sqlite-link").checked,
            replace: sqliteCandidates.length > 0 && $("setup-sqlite-new").checked,
            database: sqliteCandidates.length ? $("setup-sqlite-path").value : undefined,
            fingerprint: sqliteCandidates.find(item=>item.database === $('setup-sqlite-path').value)?.fingerprint,
          }
        : {
            mode: "postgres",
            host: $("setup-pg-host").value.trim(),
            port: Number($("setup-pg-port").value),
            database: pgSelected?.name || $('setup-pg-database').value.trim(),
            reembedModel: !!pgSelected?.modelId && pgSelected.modelId !== $('setup-model').value,
            expectedModelId: pgSelected?.modelId || null,
            user: $("setup-pg-user").value.trim(),
            password: $("setup-pg-password").value,
            createDatabase: $("setup-pg-create").checked,
            createNewDatabase: $("setup-pg-create").checked,
          },
  };
}
async function refreshSetupMemory() {
  // This is a preflight estimate, not remaining capacity after loading the model.
  // Pause for the whole task: model preparation also allocates RAM / VRAM.
  if (view !== "setup" || desktopState?.job?.running) return;
  const revision = ++setupMemoryRevision;
  let memory = null;
  try {
    memory = await window.desktop.memory();
  } catch { /* No memory reading is available. */ }
  if (revision !== setupMemoryRevision || view !== "setup" || desktopState?.job?.running) return;
  setupMemory = memory;
  updateSetup();
}
setInterval(() => {
  if (view === "setup") refreshSetupMemory();
}, 5000);
function updateMemoryEstimate(model) {
  const vendor = $("setup-device").value;
  const cpu = vendor === "cpu";
  const unit = cpu ? "RAM" : "VRAM";
  const available = cpu
    ? setupMemory?.availableRAMBytes
    : ['nvidia', 'apple'].includes(vendor) ? setupMemory?.availableVRAMBytes : null;
  $("setup-memory-available").hidden = !Number.isFinite(available);
  i18n.text(
    $("setup-memory-available"),
    Number.isFinite(available)
      ? i18n.m("Available {0}{1}: {2} GB", {
          0: unit,
          1: desktopState?.platform === "darwin" ? i18n.m(" (estimate)") : "",
          2: (available / 1e9).toFixed(1),
        })
      : "",
  );
  i18n.text(
    $("setup-batch-note"),
    i18n.m(
      "Larger batches may improve speed. Estimated {0} consumption scales with batch size.",
      { 0: unit },
    ),
  );
  const batch = Number($("setup-batch-size").value);
  const valid =
    Number.isInteger(batch) && batch >= 1 && batch <= 100 && model?.memoryGB;
  const estimate = $("setup-memory-estimate"),
    warning = $("setup-memory-warning");
  estimate.className = "";
  i18n.text(warning, "");
  i18n.text(
    estimate,
    valid
      ? i18n.m("~{0}–{1} GB {2}", {
          0: model.memoryGB[0] * batch,
          1: model.memoryGB[1] * batch,
          2: unit,
        })
      : "—",
  );
  if (valid && Number.isFinite(available)) {
    const enough = model.memoryGB[1] * batch * 1e9 <= available;
    estimate.className = enough ? "memory-enough" : "memory-short";
    if (!enough) i18n.text(warning, i18n.m("Maybe out of {0}", { 0: unit }));
  }
  i18n.text(
    $("setup-memory-note"),
    i18n.m("{0}{1}", {
      0: i18n.m("Estimate = batch-1 usage × batch size. Actual usage varies."),
      1:
        vendor === "apple"
          ? i18n.m(
              " Available VRAM = the smaller of available RAM and Metal’s recommended GPU budget.",
            )
          : "",
    }),
  );
}
function selectedBackend() {
  const vendor = $("setup-device").value;
  return desktopState.backends.find((backend) => backend.vendor === vendor);
}
function updateSetup() {
  if (!desktopState) return;
  $('setup-sqlite-empty').hidden = databaseMode !== 'sqlite' || !sqliteScanned || sqliteScanning || sqliteDetectionError || sqliteCandidates.length > 0;
  updatePostgresChoice();
  const model = desktopState.models.find(
    (model) => model.id === $("setup-model").value,
  );
  const backend = selectedBackend();
  const modelDescription = $('model-description');
  modelDescription.replaceChildren();
  if (model) {
    const description = document.createElement('span'); i18n.text(description, i18n.m(model.language));
    const note = document.createElement('span'); note.className = 'model-rating-note';
    i18n.text(note, i18n.m('Relative estimates; results vary.'));
    i18n.attr(note, 'title', i18n.m('Speed depends on hardware and batch size. Accuracy depends on your images, language, and search task.'));
    modelDescription.append(description, createModelRatings(model.ratings), note);
  }
  i18n.text(
    $("hardware-detected"),
    desktopState.hardwareStatus === 'checking' ? i18n.m("Checking embedding devices…") :
    desktopState.hardwareStatus === 'error' ? i18n.m("Device checks failed. Please try again.") :
    i18n.m("Detected: {0}", { 0: desktopState.hardware.description }),
  );
  const backendInstalled =
    desktopState.installed?.[backend?.id]?.status === "ready";
  $("setup-installation-details").hidden = backendInstalled;
  i18n.text(
    $("device-note"),
    backend?.available
      ? backendInstalled
        ? i18n.m("Will use {backend}.", { backend: backend.name })
        : i18n.m("Will install and use {backend}.", { backend: backend.name })
      : (backend?.reason ? i18n.m(backend.reason) : null) ||
          i18n.m("No compatible backend selected."),
  );
  i18n.text($("setup-backend"), backend?.name || i18n.m("Unavailable"));
  i18n.text(
    $("setup-model-code"),
    model ? `${model.model} / ${model.pretrained}` : "",
  );
  i18n.text($("setup-dependencies"), (backend?.dependencies || desktopState.dependencies).join(", "));
  updateMemoryEstimate(model);
  const running =
    Boolean(desktopState.job?.running) || setupBusy || discoveringDatabases;
  [
    "setup-batch-size",
    "setup-model",
    "setup-device",
    "setup-pick",
    "auto-embed",
    "setup-sqlite-new",
    "setup-sqlite-link",
    "setup-sqlite-path",
    "setup-demo",
    "setup-advanced",
    "setup-pg-discover",
    "setup-pg-search",
    "setup-pg-host",
    "setup-pg-port",
    "setup-pg-database",
    "setup-pg-user",
    "setup-pg-password",
    "setup-pg-create",
    "setup-pg-link",
  ].forEach((id) => {
    $(id).disabled = running;
  });
  $('setup-device').disabled = running || desktopState.hardwareStatus !== 'ready';
  $('setup-pg-create').disabled = running || !!pgSelected;
  $('setup-pg-database').disabled = running || !!pgSelected;
  $('setup-pg-link').disabled = running || !pgSelected;
  $('setup-pg-discover').disabled = running || sqliteScanning || !$('setup-pg-host').value.trim() || !$('setup-pg-user').value.trim() || !Number.isInteger(Number($('setup-pg-port').value)) || Number($('setup-pg-port').value) < 1 || Number($('setup-pg-port').value) > 65535;
  $('setup-pg-discovery-results').querySelectorAll('button').forEach(button => {
    button.disabled = running || pgDatabases.find(item=>item.name === button.dataset.database)?.kind === 'unavailable';
  });
  $("setup-calculate").disabled = running || !$("auto-embed").checked;
  const db = setupOptions().database;
  $('setup-folder').disabled = running;
  $('setup-folder').readOnly = false;
  $("setup-pick").disabled = running;
  for (const id of ['setup-sqlite-link','setup-sqlite-new','setup-sqlite-path']) $(id).disabled = running || sqliteScanning;
  const databaseValid =
    db.mode === "sqlite"
      ? !sqliteScanning && !sqliteDetectionError && (!sqliteCandidates.length || !!db.database)
      : pgConnected && (pgSelected ? pgSelectionReady : !postgresNameConflict()) && db.host &&
        db.database &&
        db.user &&
        Number.isInteger(db.port) &&
        db.port > 0 &&
        db.port <= 65535;
  const completed =
    desktopState.job?.kind === "setup" &&
    desktopState.job.phase === "complete" &&
    !running &&
    submittedSetup === setupSignature();
  $("setup-requirements").hidden = completed;
  if (backend && desktopState.installed?.[backend.id]?.status === "ready") {
    i18n.text(
      $("setup-requirements"),
      i18n.m("Embedding runtime is installed."),
    );
  }
  $("setup-install").hidden = completed;
  $("setup-play-promo").hidden = setupMode !== 'first';
  $("setup-install").disabled =
    running || desktopState.hardwareStatus !== "ready" ||
    registrationPending || registrationFailed || !!registeredLibrary ||
    !$("setup-folder").value ||
    (folderEntry.source === 'manual' && (folderEntry.status !== 'valid' || folderEntry.input !== $('setup-folder').value)) ||
    !backend?.available ||
    !databaseValid ||
    !requirements.ready ||
    !$("setup-batch-size").checkValidity() ||
    !$("setup-batch-size").value;
  i18n.text(
    $("setup-next"),
    $("auto-embed").checked
      ? $("setup-calculate").checked
        ? i18n.m(
            "Images will be embedded, then distances and density calculated for rankings.",
          )
        : i18n.m(
            "Images will be embedded for similarity search. Calculate distances and density later from Maintenance to enable rankings.",
          )
      : i18n.m(
          "Images will be added for browsing. Run embedding later from Maintenance to enable similarity search and rankings.",
        ),
  );
  i18n.text(
    $("setup-install"),
    desktopState.job?.kind === "setup" &&
      ["error", "cancelled", "interrupted"].includes(desktopState.job.phase)
      ? i18n.m(setupMode === 'add' ? 'Retry adding library' : 'Retry setup')
      : i18n.m(setupMode === 'add' ? 'Add library' : 'Set up library'),
  );
  i18n.text($("setup-title"), i18n.m(setupTitle()));
  $("setup-skip").disabled = running;
  $("setup-skip").hidden = setupMode === 'add' || completed;
  $("setup-back").hidden = setupMode !== 'add';
  $("setup-back").disabled = running;
  $("setup-continue").hidden = !completed;
  $("setup-continue").disabled = running;
  if (completed && setupMode === 'first' && announcedSetupCompletion !== desktopState.job.id) {
    announcedSetupCompletion = desktopState.job.id;
    window.dispatchEvent(new CustomEvent('setup:complete', {detail: {jobId: desktopState.job.id}}));
  }
}
function actionButton(label, action, disabled = false) {
  const button = document.createElement("button");
  i18n.text(button, label);
  button.disabled = disabled;
  button.addEventListener("click", async () => {
    button.disabled = true;
    i18n.text($("backend-error"), "");
    try {
      applyState(await action());
    } catch (error) {
      i18n.text($("backend-error"), i18n.error(error));
    } finally {
      renderManager(true);
    }
  });
  return button;
}
function row(name, detail) {
  const element = document.createElement("div");
  element.className = "manager-row";
  const copy = document.createElement("div"),
    title = document.createElement("h3"),
    description = document.createElement("p");
  i18n.text(title, name);
  i18n.text(description, detail);
  description.className = "hint";
  copy.append(title, description);
  const actions = document.createElement("div");
  actions.className = "row-actions";
  element.append(copy, actions);
  return { element, actions, copy };
}
let managerSignature = "";
function renderManager(force = false) {
  const running = Boolean(desktopState.job?.running);
  const signature = JSON.stringify([
    desktopState.installed,
    desktopState.backends,
    desktopState.downloaded,
    desktopState.activeBackend,
    desktopState.modelId,
    desktopState.folder,
    running,
  ]);
  if (force || signature !== managerSignature) {
    managerSignature = signature;
    $("backend-list").replaceChildren();
    $("model-list").replaceChildren();
    for (const backend of desktopState.backends.filter(
      (item) => item.available || desktopState.installed[item.id] || desktopState.hardwareStatus === "checking",
    )) {
      const installed = desktopState.installed[backend.id],
        ready = installed?.status === "ready",
        active = desktopState.activeBackend === backend.id;
      const detail = !backend.available ? i18n.m(backend.reason) : ready
        ? i18n.m("{version} · {status}", {
            version: installed.version,
            status: i18n.m(active ? "Active" : "Installed"),
          })
        : i18n.m(
            installed
              ? installed.status === "installing"
                ? "Not installed"
                : "Installation incomplete"
              : "Not installed",
          );
      const item = row(backend.name, detail);
      if (ready)
        item.actions.append(
          actionButton(
            active ? i18n.m("Active") : i18n.m("Use"),
            () => window.desktop.useBackend(backend.id),
            running || active || !backend.available,
          ),
        );
      else
        item.actions.append(
          actionButton(
            installed ? i18n.m("Retry") : i18n.m("Install"),
            () => window.desktop.installBackend(backend.id),
            running || !backend.available,
          ),
        );
      if (installed)
        item.actions.append(
          actionButton(
            i18n.m("Delete"),
            () => window.desktop.deleteBackend(backend.id),
            running || desktopState.hardwareStatus === "checking",
          ),
        );
      $("backend-list").append(item.element);
    }
    if (!$("backend-list").children.length)
      i18n.text(
        $("backend-list"),
        i18n.m(
          "No backend is configured for this operating system and architecture.",
        ),
      );
    for (const model of desktopState.models) {
      const downloaded = Boolean(desktopState.downloaded[model.id]),
        active = downloaded && desktopState.modelId === model.id;
      const item = row(model.name, i18n.m(model.language));
      item.element.classList.add('model-manager-row');
      item.copy.classList.add('model-information');
      item.copy.append(createModelRatings(model.ratings));
      const status = document.createElement('span');
      status.className = 'model-download-status';
      i18n.text(status, i18n.m(downloaded ? active ? 'Selected' : 'Downloaded' : 'Not downloaded'));
      item.copy.append(status);
      for (const [label, visible, disabled, action] of [
        ['Download', !downloaded, running || desktopState.hardwareStatus !== 'ready' || !desktopState.activeBackend, () => window.desktop.downloadModel(model.id)],
        ['Import weights', true, downloaded || running || !desktopState.activeBackend, () => window.desktop.importWeights(model.id)],
        ['Delete', downloaded, running, () => window.desktop.deleteModel(model.id)],
      ]) {
        const control = actionButton(i18n.m(label), action, !visible || disabled);
        // Invisible controls still reserve their translated width in every row.
        if (!visible) {
          control.classList.add('model-action-empty');
          control.setAttribute('aria-hidden', 'true');
          control.tabIndex = -1;
        }
        item.actions.append(control);
      }
      $("model-list").append(item.element);
    }
  }
  i18n.text($("models-folder-path"), desktopState.modelsFolder || '');
}
$('models-folder-open').addEventListener('click', async () => {
  $('models-folder-open').disabled = true;
  i18n.text($('backend-error'), '');
  try { await window.desktop.openModelsFolder(); }
  catch (error) { i18n.text($('backend-error'), i18n.error(error)); }
  finally { $('models-folder-open').disabled = false; }
});
let deviceOptionsSignature = "";
let modelOptionsSignature = "";
function applyState(state) {
  const previousHardwareStatus = desktopState?.hardwareStatus;
  const wasRunning = Boolean(desktopState?.job?.running);
  const running = Boolean(state.job?.running);
  if (wasRunning !== running) ++setupMemoryRevision;
  desktopState = state;
  const nextDeviceOptions = JSON.stringify([state.backends,state.hardware]);
  if (nextDeviceOptions !== deviceOptionsSignature) {
    const previousDevice = $("setup-device").value;
    $("setup-device").setOptions(
      state.backends.map((backend) => ({
        value: backend.vendor,
        label: backend.label || {
          apple: "Apple GPU · Metal",
          cpu: "CPU",
          nvidia: "NVIDIA GPU · CUDA",
          amd: "AMD GPU",
        }[backend.vendor],
        description: backend.available
          ? backend.vendor === state.hardware.vendor || state.hardware.directMLAdapters?.[backend.vendor]
            ? i18n.m("Detected: {0}", { 0: state.hardware.directMLAdapters?.[backend.vendor] || state.hardware.description })
            : i18n.m("Available")
          : i18n.m(backend.reason),
        disabled: !backend.available,
      })),
    );
    if (previousDevice) $("setup-device").value = previousDevice;
    deviceOptionsSignature = nextDeviceOptions;
  }
  const nextModelOptions = JSON.stringify([state.models, state.downloaded]);
  if (nextModelOptions !== modelOptionsSignature) {
    const previousModel = $("setup-model").value;
    $("setup-model").setOptions(
      state.models.map((model) => ({
        value: model.id,
        label: model.name,
        description: i18n.m(model.language),
        ratings: model.ratings,
        status: i18n.m(state.downloaded[model.id] ? "Downloaded" : "Not downloaded"),
      })),
    );
    if (previousModel) $("setup-model").value = previousModel;
    modelOptionsSignature = nextModelOptions;
  }
  if (!setupInitialized) {
    syncSetupFields();
    setupInitialized = true;
    $("welcome-next").disabled = false;
    showView(state.setupComplete ? "library" : state.databaseSelection ? "setup" : "welcome");
    if (view === 'setup') checkRequirements();
    if (state.setupComplete && !restored) {
      restored = true;
      window.restoreLibrary();
    }
  }
  if (previousHardwareStatus === 'checking' && state.hardwareStatus === 'ready') {
    // Automatic detection should choose the real device, not the temporary CPU placeholder.
    $('setup-device').value = state.backends.find(b => b.vendor === state.vendor && b.available)?.vendor ||
      state.backends.find(b => b.available)?.vendor || 'cpu';
  }
  if (previousHardwareStatus === 'checking' && state.hardwareStatus !== 'checking' && view === 'setup') checkRequirements();
  updateSetup();
  renderManager();
  if (wasRunning && !running && view === "setup") refreshSetupMemory();
}
function syncSetupFields() {
  clearDiscoveredDatabases();
  setSetupFolder(desktopState.folder);
  $("setup-model").value = desktopState.modelId;
  const supported = (vendor) =>
    desktopState.backends.some(
      (backend) => backend.vendor === vendor && backend.available,
    );
  $("setup-device").value = supported(desktopState.vendor)
    ? desktopState.vendor
    : supported(desktopState.hardware.vendor)
      ? desktopState.hardware.vendor
      : "cpu";
  $("auto-embed").checked = desktopState.autoEmbed;
  $("setup-calculate").checked = desktopState.calculateAfterEmbed !== false;
  $("setup-batch-size").value =
    desktopState.databaseSelection?.batchSize || desktopState.batchSize || 1;
  const db = desktopState.databaseSelection;
  databaseMode = db?.mode || "sqlite";
  $("setup-sqlite-path").value = db?.mode === "sqlite" ? db.database || "" : "";
  $("setup-sqlite-link").checked = !!$("setup-sqlite-path").value;
  $("setup-sqlite-new").checked = !$("setup-sqlite-link").checked;
  for (const key of ["host", "port", "database", "user"])
    $("setup-pg-" + key).value =
      db?.mode === "postgres" && db[key] != null
        ? db[key]
        : $("setup-pg-" + key).defaultValue;
  $("setup-pg-password").value = "";
  $("setup-pg-create").checked = db?.mode !== "postgres";
  $("setup-pg-link").checked = db?.mode === "postgres";
  updateDatabaseMode();
}
function updateDatabaseMode() {
  const advanced = databaseMode === "postgres";
  $("setup-postgres").hidden = !advanced;
  updatePostgresChoice();
  $("setup-sqlite").hidden = advanced || !sqliteCandidates.length;
  $('setup-sqlite-path').hidden = sqliteCandidates.length < 2;
  $('setup-sqlite-name').hidden = sqliteCandidates.length !== 1;
  $('setup-sqlite-replace-note').hidden = !$('setup-sqlite-new').checked;
  $("database-note").hidden = advanced;
  $("database-postgres-note").hidden = !advanced;
  $("setup-demo").setAttribute("aria-pressed", String(!advanced));
  $("setup-advanced").setAttribute("aria-pressed", String(advanced));
  $("setup-advanced").setAttribute("aria-expanded", String(advanced));
}
$('setup-pg-create').addEventListener('change', () => { $('setup-pg-create').checked = true; updateSetup(); });
$('setup-pg-link').addEventListener('change', () => { pgSelected = null; pgSelectionReady = false; renderPostgresDatabases(); updateSetup(); });
async function selectDetectedSQLite() {
  sqliteDetectionError = false;
  updateDatabaseMode();
  if ($('setup-sqlite-link').checked) {
    const finish = beginSetupWork();
    try { await loadDatabaseMetadata(setupAttemptId); }
    catch (error) { sqliteDetectionError = true; i18n.text($('setup-error'), i18n.error(error)); }
    finally { finish(); }
  } else i18n.text($('setup-error'), '');
  updateSetup();
}
for (const id of ["setup-sqlite-new", "setup-sqlite-link"]) {
  $(id).addEventListener('change', () => {
    $('setup-sqlite-link').checked = id === 'setup-sqlite-link';
    $('setup-sqlite-new').checked = id === 'setup-sqlite-new';
    selectDetectedSQLite();
  });
}
$('setup-sqlite-path').addEventListener('change', selectDetectedSQLite);
async function loadDatabaseMetadata(attempt) {
  const selected = setupOptions().database;
  const signature = JSON.stringify(selected);
  const stored = await window.desktop.databaseMetadata(selected);
  if (
    !currentSetupAttempt(attempt) ||
    signature !== JSON.stringify(setupOptions().database)
  )
    return;
  if (stored.modelId && desktopState.models.some(model=>model.id === stored.modelId)) $('setup-model').value = stored.modelId;
  if (selected.mode === 'postgres' && pgSelected) pgSelected.modelId = stored.modelId || null;
  if (stored.folder && selected.mode !== "sqlite" && !setupOptions().folder)
    setSetupFolder(stored.folderUnavailable ? "" : stored.folder, 'metadata');
  i18n.text(
    $("setup-error"),
    stored.folderUnavailable
      ? i18n.m("{0}{1}", {
          0: i18n.m("{0}{1}", {
            0: i18n.m("The saved image folder is unavailable: "),
            1: stored.folder,
          }),
          1: i18n.m(". Choose its current location."),
        })
      : "",
  );
  updateSetup();
}
function postgresNameConflict() {
  return pgDatabases.some(item=>item.name === $('setup-pg-database').value.trim());
}
function updatePostgresChoice() {
  $('setup-pg-connected').hidden = !pgConnected;
  $('setup-pg-link').checked = !!pgSelected;
  $('setup-pg-create').checked = !pgSelected;
  $('setup-pg-name-error').hidden = !pgConnected || !!pgSelected || !postgresNameConflict();
  $('setup-pg-database').setAttribute('aria-invalid', String(!pgSelected && pgConnected && postgresNameConflict()));
  const mismatch = databaseMode === 'postgres' && pgConnected && pgSelected?.modelId && pgSelected.modelId !== $('setup-model').value;
  $('setup-model-mismatch').hidden = !mismatch;
  if (mismatch) i18n.text($('setup-model-mismatch'), i18n.m('The saved embedding model does not match the selected model. All images will need to be embedded again.'));
}
function clearDiscoveredDatabases() {
  ++discoveryRevision;
  pgConnected = false; pgDatabases = []; pgSelected = null; pgSelectionReady = false;
  $('setup-pg-search').value = '';
  $('setup-pg-discovery-results').replaceChildren();
  $('setup-pg-discovery-results').hidden = true;
  i18n.text($('setup-pg-discovery-status'), '');
  updatePostgresChoice();
}
async function selectPostgresDatabase(item) {
  if (pgSelected?.name === item.name) {
    pgSelected = null; pgSelectionReady = false; renderPostgresDatabases(); updateSetup(); return;
  }
  pgSelected = {...item}; pgSelectionReady = false;
  renderPostgresDatabases();
  const revision = discoveryRevision, attempt = setupAttemptId, finish = beginSetupWork();
  try {
    await loadDatabaseMetadata(attempt);
    if (revision !== discoveryRevision || !currentSetupAttempt(attempt)) return;
    pgSelectionReady = true;
    i18n.text($('setup-pg-discovery-status'), i18n.m('Selected {0}. Complete setup to link it.', {0:item.name}));
  } catch(error) {
    if (revision === discoveryRevision && currentSetupAttempt(attempt)) i18n.text($('setup-pg-discovery-status'), i18n.error(error));
  } finally { finish(); updateSetup(); }
}
function renderPostgresDatabases() {
  const results = $('setup-pg-discovery-results'), query = $('setup-pg-search').value.trim().toLocaleLowerCase();
  results.replaceChildren();
  for (const item of pgDatabases.filter(item=>item.name.toLocaleLowerCase().includes(query))) {
    const button = document.createElement('button'), name = document.createElement('span'), description = document.createElement('small');
    button.type = 'button'; button.dataset.database = item.name;
    button.setAttribute('aria-pressed', String(pgSelected?.name === item.name));
    button.disabled = item.kind === 'unavailable';
    name.textContent = item.name; name.title = item.name;
    i18n.text(description, i18n.m(item.kind === 'library' ? 'Image Vibe Seeker database' : item.kind === 'other' ? 'Not an Image Vibe Seeker database' : 'Cannot inspect this database with this account'));
    button.append(name,description); button.addEventListener('click',()=>selectPostgresDatabase(item)); results.append(button);
  }
  results.hidden = !results.children.length;
  $('setup-pg-no-results').hidden = !!results.children.length;
}
for (const id of ['setup-pg-host','setup-pg-port','setup-pg-user','setup-pg-password'])
  $(id).addEventListener('input', () => { clearDiscoveredDatabases(); updateSetup(); });
$('setup-pg-search').addEventListener('input', renderPostgresDatabases);
$('setup-pg-database').addEventListener('input', updateSetup);
$('setup-pg-discover').addEventListener('click', async () => {
  clearDiscoveredDatabases();
  const revision = discoveryRevision, attempt = setupAttemptId;
  discoveringDatabases = true;
  const finish = beginSetupWork();
  i18n.text($('setup-pg-discovery-status'), i18n.m('Connecting to PostgreSQL…'));
  try {
    const databases = await window.features.discover(setupOptions().database);
    if (revision !== discoveryRevision || !currentSetupAttempt(attempt)) return;
    pgDatabases = databases; pgConnected = true;
    renderPostgresDatabases();
    i18n.text($('setup-pg-discovery-status'), i18n.m('Connected. Select a database or create a new one.'));
  } catch(error) {
    if (revision === discoveryRevision && currentSetupAttempt(attempt)) i18n.text($('setup-pg-discovery-status'), i18n.error(error));
  } finally { discoveringDatabases = false; finish(); updateSetup(); }
});
$("setup-demo").addEventListener("click", () => {
  databaseMode = "sqlite";
  updateDatabaseMode();
  if (sqliteCandidates.length) selectDetectedSQLite();
  updateSetup();
});
$("setup-advanced").addEventListener("click", () => {
  databaseMode = "postgres";
  updateDatabaseMode();
  updateSetup();
});
for (const id of [
  "setup-pg-host",
  "setup-pg-port",
  "setup-pg-database",
  "setup-pg-user",
])
  $(id).addEventListener("input", updateSetup);
async function goLibrary() {
  const navigation = window.appTabs?.beginNavigation();
  try {
    showView("library");
    restored = true;
    await window.restoreLibrary();
  } finally {
    window.appTabs?.endNavigation(navigation);
  }
}
$("setup-pick").addEventListener("click", async () => {
  const attempt = setupAttemptId;
  const finishSetup = beginSetupWork();
  i18n.text($("setup-error"), "");
  try {
    const folder = await window.desktop.pickFolder();
    if (folder && currentSetupAttempt(attempt)) setSetupFolder(folder);
  } catch (error) {
    i18n.text($("setup-error"), i18n.error(error));
  } finally {
    finishSetup();
  }
});
$('setup-folder').addEventListener('input', () => checkFolderInput());
for (const event of ['dragenter', 'dragover', 'drop']) $('setup-folder').addEventListener(event, e => {
  e.preventDefault();
  const input = $('setup-folder');
  if (input.disabled || input.readOnly) { if(e.dataTransfer) e.dataTransfer.dropEffect = 'none'; return; }
  if (event !== 'drop') { if(e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; return; }
  const files = Array.from(e.dataTransfer?.files || []);
  checkFolderInput(files.length === 1 ? files[0] : null, files.length !== 1);
});
async function checkRequirements() {
  const revision = ++requirementsRevision;
  requirements = { ready: false };
  i18n.text(
    $("setup-requirements"),
    i18n.m("Checking installation requirements…"),
  );
  $("setup-recheck").hidden = true;
  updateSetup();
  try {
    const result = await window.desktop.checkSetup(selectedBackend()?.id);
    if (revision !== requirementsRevision) return;
    requirements = result;
    i18n.text($("setup-requirements"), i18n.m(result.message));
    $("setup-recheck").hidden = result.ready;
  } catch (error) {
    if (revision !== requirementsRevision) return;
    i18n.text($("setup-requirements"), i18n.error(error));
    $("setup-recheck").hidden = false;
  }
  updateSetup();
}
$("setup-batch-size").addEventListener("input", updateSetup);
$("setup-model").addEventListener("change", updateSetup);
$("setup-device").addEventListener("change", checkRequirements);
$("auto-embed").addEventListener("change", updateSetup);
$("setup-calculate").addEventListener("change", updateSetup);
$("setup-recheck").addEventListener("click", async () => {
  $("setup-recheck").disabled = true;
  try {
    if (desktopState.hardwareStatus === 'error') applyState(await window.desktop.checkDevices());
    await checkRequirements();
  } catch(error) {i18n.text($("setup-error"), i18n.error(error));}
  finally {$("setup-recheck").disabled = false;}
});
$("welcome-next").addEventListener("click", () => {
  if (view !== 'welcome' || $("welcome-language").disabled) return;
  setupMode = 'first';
  updateSetup();
  showView('setup');
  $("setup-title").tabIndex = -1;
  $("setup-title").focus();
  checkRequirements();
});
$("setup-back").addEventListener("click", async () => {
  if (setupMode !== 'add' || $("setup-back").disabled) return;
  const finishSetup = beginSetupWork();
  const navigation = window.appTabs?.beginNavigation();
  try {
    if (setupReturn?.ready) await window.workspaceNavigation.restore(setupReturn);
    else await window.restoreLibrary();
    showView('library');
  } catch (error) {
    i18n.text($("setup-error"), i18n.error(error));
  } finally {
    finishSetup();
    window.appTabs?.endNavigation(navigation);
  }
});
$("setup-skip").addEventListener("click", async () => {
  if (setupMode !== 'first' || $("setup-skip").disabled) return;
  const finishSetup = beginSetupWork();
  i18n.text($("setup-error"), "");
  try {
    if (!desktopState.setupComplete) applyState(await window.desktop.skip());
    await goLibrary();
  } catch (error) {
    i18n.text($("setup-error"), i18n.error(error));
  } finally {
    finishSetup();
  }
});
$("setup-play-promo").addEventListener("click", () => {
  if (setupMode === 'first') window.Promos.openSetup();
});
$("setup-install").addEventListener("click", async () => {
  i18n.text($("setup-error"), "");
  submittedSetup = setupSignature();
  const adding = setupMode === 'add', attempt = setupAttemptId;
  const previousTaskId = desktopState.job?.id;
  const finishSetup = beginSetupWork();
  try {
    const state = await window.desktop.install(setupOptions());
    applyState(state);
    $("setup-pg-password").value = "";
    // The IPC returns when the task starts, not when installation/embedding ends.
    // A cancelled replacement returns the old state and must stay on this form.
    if (adding && currentSetupAttempt(attempt) && state.job?.kind === 'setup' && state.job.id !== previousTaskId)
      await goLibrary();
  } catch (error) {
    i18n.text($("setup-error"), i18n.error(error));
  } finally {
    finishSetup();
    updateSetup();
  }
});
$("setup-continue").addEventListener("click", goLibrary);
function openSetup(newLibrary = false, context = null) {
  setupReturn = context?.returnTo || window.workspaceNavigation?.capture() || null;
  setupMode = context?.mode || (setupReturn?.profileCount || setupReturn?.profileId || desktopState.databaseSelection ? 'add' : 'first');
  submittedSetup = null;
  setupAttemptId = crypto.randomUUID();
  syncSetupFields();
  if (newLibrary) {
    setSetupFolder('');
    $("setup-batch-size").value = 1;
    $("setup-pg-password").value = "";
    i18n.text($("setup-error"), "");
    databaseMode = "sqlite";
    $("setup-sqlite-new").checked = true;
    $("setup-sqlite-link").checked = false;
    $("setup-sqlite-path").value = "";
    $("setup-pg-create").checked = true;
    $("setup-pg-link").checked = false;
    updateDatabaseMode();
  }
  updateSetup();
  showView("setup");
  checkRequirements();
}
window.addEventListener("library:new", () => openSetup(true));
function showManager(page = "backends") {
  showView(page);
  renderManager();
}
$("open-backends").addEventListener("click", () => showManager());
$("open-models").addEventListener("click", () => showManager("models"));
// IPC may return immediately on reload. Do not restore pages before all
// controllers and custom elements have registered and the saved locale is ready.
const setupRendererReady = Promise.all([
  i18n.ready,
  document.readyState === "loading"
    ? new Promise((resolve) =>
        document.addEventListener("DOMContentLoaded", resolve, { once: true }),
      )
    : Promise.resolve(),
]);
let setupStateRevision = 0;
function receiveDesktopState(state) {
  const revision = ++setupStateRevision;
  return setupRendererReady
    .then(() => {
      if (revision === setupStateRevision) applyState(state);
    })
    .catch((error) => i18n.text($("startup"), i18n.error(error)));
}
window.desktop.onState(receiveDesktopState);
window.desktop
  .state()
  .then((state) => {
    if (setupStateRevision === 0) return receiveDesktopState(state);
  })
  .catch((error) => i18n.text($("startup"), i18n.error(error)));

window.setupNavigation = {
  whenIdle: async () => {
    while (pendingSetupWork.size || pendingFolderWork.size)
      await Promise.all([...pendingSetupWork, ...pendingFolderWork]);
  },
  current: () => view,
  title: setupTitle,
  capture: () => ({
    mode: setupMode,
    returnTo: setupReturn,
    setupAttemptId,
    databaseMode,
    folderEntry: { ...folderEntry },
    postgres: {connected:pgConnected, databases:pgDatabases, selected:pgSelected, ready:pgSelectionReady},
    sqliteChoice: {database:$('setup-sqlite-path').value, link:$('setup-sqlite-link').checked},
    values: Array.from(
      $("setup-screen").querySelectorAll("input[id], app-select[id]"),
    ).map((el) => ({ id: el.id, value: el.value, checked: el.checked })),
  }),
  restore: (snapshot) => {
    openSetup(false, snapshot);
    if (snapshot) {
      setupAttemptId = snapshot.setupAttemptId || crypto.randomUUID();
      databaseMode = snapshot.databaseMode;
      for (const entry of snapshot.values) {
        const el = $(entry.id);
        if (!el) continue;
        el.value = entry.value;
        if (el.type === "checkbox") el.checked = entry.checked;
      }
      if (snapshot.postgres) {
        pgConnected = snapshot.postgres.connected; pgDatabases = snapshot.postgres.databases;
        pgSelected = snapshot.postgres.selected; pgSelectionReady = snapshot.postgres.ready;
        renderPostgresDatabases();
        if (pgConnected) i18n.text($('setup-pg-discovery-status'), i18n.m('Connected. Select a database or create a new one.'));
      }
      updateDatabaseMode();
      if (snapshot.folderEntry?.source === 'manual') checkFolderInput(null, false, snapshot.sqliteChoice);
      else setSetupFolder($('setup-folder').value, snapshot.folderEntry?.source || 'picker', snapshot.sqliteChoice);
      updateSetup();
      checkRequirements();
    }
  },
  showLibrary: () => showView("library"),
  showBackends: () => showManager(),
  showModels: () => showManager("models"),
  showSetup: openSetup,
};
