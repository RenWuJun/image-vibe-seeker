(() => {
  const panel = document.getElementById("notification-center");
  const list = document.getElementById("notification-list");
  const clear = document.getElementById("notifications-clear");
  const close = document.getElementById("notifications-close");
  const empty = document.getElementById("notifications-empty");
  const error = document.getElementById("notification-error");
  const setupProgress = document.getElementById("setup-progress");
  const setupContent = document.getElementById("setup-progress-content");
  const isFirstSetup = () => document.body.dataset.firstSetup === "true";
  const notificationsHidden = () => isFirstSetup() || document.body.dataset.view === "welcome";
  const bells = [
    document.getElementById("notifications-toggle"),
    document.getElementById("notifications-compact"),
  ];
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const bellAnimations = new Map();
  const badges = bells.map((bell) => {
    const badge = document.createElement("span");
    badge.className = "notification-badge";
    badge.hidden = true;
    badge.setAttribute("aria-hidden", "true");
    bell.append(badge);
    return badge;
  });
  const feedback = new NotificationFeedback.Tracker();
  const currentTask = document.getElementById("notification-current");
  const currentName = document.getElementById("notification-current-name");
  const currentProgress = document.getElementById("notification-current-progress");
  const currentStatus = document.getElementById("notification-current-status");
  let compactTimer;
  let alerting = false;
  const acknowledged = new Set();
  const isUnreadAlert = (task) => !task.readAt && !acknowledged.has(task.id) &&
    (["error", "warning"].includes(task.severity) || ["error", "warning", "interrupted"].includes(task.phase));
  const taskLogs = new Map();
  function ringBells(repeat = false) {
    if (reducedMotion.matches || notificationsHidden()) {
      for (const animation of bellAnimations.values()) animation.cancel();
      return;
    }
    for (const bell of bells) {
      bellAnimations.get(bell)?.cancel();
      bellAnimations.set(
        bell,
        bell.querySelector("svg").animate(
          [0, -18, 16, -12, 9, -5, 0, 0].map((angle, index) => ({
            transform: `rotate(${angle}deg)`,
            offset: repeat ? [0, .06, .12, .18, .24, .30, .36, 1][index] : index / 7,
          })),
          { duration: repeat ? 2000 : 700, iterations: repeat ? Infinity : 1, easing: "ease-in-out" },
        ),
      );
    }
  }
  reducedMotion.addEventListener("change", () => {
    if (reducedMotion.matches)
      for (const animation of bellAnimations.values()) animation.cancel();
    else if (alerting) ringBells(true);
  });
  function paintBells() {
    const count = tasks.filter((task) => task.running).length;
    const unread = tasks.some(isUnreadAlert) && !panel.matches(":popover-open") && !notificationsHidden();
    if (unread !== alerting) {
      alerting = unread;
      for (const animation of bellAnimations.values()) animation.cancel();
      if (alerting) ringBells(true);
    }
    bells.forEach((bell, index) => {
      bell.classList.toggle("has-unread-alert", alerting);
      const badge = badges[index];
      badge.hidden = count === 0;
      badge.classList.toggle("has-count", count > 1);
      badge.textContent = count > 9 ? "..." : count > 1 ? i18n.number(count) : "";
      const label = alerting
        ? i18n.m("Notifications · Unread warnings or failures · Active tasks: {count}", {count})
        : count
        ? i18n.m("Notifications · Active tasks: {count}", { count })
        : i18n.m("Notifications");
      i18n.attr(bell, "aria-label", label);
      i18n.attr(bell, "title", label);
    });
  }
  const titles = {
    setup: "Setup",
    sync: "Sync and embed",
    "sync-failures": "Sync and embed failures",
    "hardware-change": "Hardware changed",
    "library-monitor": "Automatic library updates",
    embedding: "Embed images",
    backend: "Install backend",
    model: "Prepare model",
    "library-sync": "Restore library",
    scan: "Scan images",
    distances: "Recalculate distances and density",
    metadata: "Score all images from sidecar YAML tags",
    health: "Check sidecars",
    sidecars: "Create missing sidecars",
    predict: "Predict scores",
    prune: "Sync library records",
    score: "Update scores",
    delete: "Move images to Trash",
    batch: "Move images to Trash",
    index: "Create the HNSW search index",
    addon: "Run add-on",
    query: "Search",
    reference: "Embed reference image",
  };
  const states = {
    complete: "Complete",
    error: "Failed",
    warning: "Warning",
    cancelled: "Stopped",
    interrupted: "Interrupted",
  };
  function renderCompact() {
    clearTimeout(compactTimer);
    const compact = feedback.compact();
    if (!compact || notificationsHidden()) {
      if (document.activeElement === currentTask) bells.find(bell => bell.getClientRects().length)?.focus();
      currentTask.hidden = true;
      return;
    }
    const task = compact.task;
    currentTask.hidden = false;
    currentTask.classList.toggle("fading", compact.fading);
    i18n.text(currentName, i18n.m(task.automatic ? "Automatic library updates" : titles[task.kind] || "Task"));
    i18n.attr(currentTask, "title", i18n.m("Open notifications"));
    currentProgress.hidden = !task.running;
    currentStatus.hidden = !!task.running;
    if (task.running) {
      const total = Number(task.total), completed = Math.max(0, Number(task.completed) || 0);
      const measured = Number.isFinite(total) && total > 0;
      currentProgress.classList.toggle("indeterminate", !measured);
      i18n.attr(currentProgress, "aria-label", i18n.m("Task progress"));
      for (const attribute of ["aria-valuemin", "aria-valuemax", "aria-valuenow"]) currentProgress.removeAttribute(attribute);
      if (measured) {
        currentProgress.setAttribute("aria-valuemin", "0");
        currentProgress.setAttribute("aria-valuemax", String(total));
        currentProgress.setAttribute("aria-valuenow", String(Math.min(completed,total)));
      }
      currentProgress.firstElementChild.style.width = measured ? `${Math.min(100, completed / total * 100)}%` : "";
    } else {
      i18n.text(currentStatus, i18n.m(task.phase === "complete" ? "Finished" : states[task.phase] || "Finished"));
      const deadline = feedback.expires + (compact.fading ? 600 : 0);
      compactTimer = setTimeout(renderCompact, Math.max(1, deadline - Date.now()));
    }
  }
  let tasks = [],
    opener,
    received = false,
    clearing = false;
  const cards = new Map();
  const node = (tag, cls) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    return el;
  };
  function icon(button, stop) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const shape = document.createElementNS(
      svg.namespaceURI,
      stop ? "rect" : "path",
    );
    if (stop) {
      for (const [key, value] of Object.entries({
        x: 7,
        y: 7,
        width: 10,
        height: 10,
        rx: 1,
      }))
        shape.setAttribute(key, value);
      shape.setAttribute("fill", "currentColor");
    } else shape.setAttribute("d", "m6 6 12 12M18 6 6 18");
    svg.append(shape);
    button.replaceChildren(svg);
  }
  async function action(work) {
    error.hidden = true;
    try {
      await work();
    } catch (e) {
      error.hidden = false;
      i18n.text(error, i18n.error(e));
    }
  }
  function acknowledgeVisible() {
    const ids = tasks.filter(isUnreadAlert).map(task => task.id);
    if (!ids.length) return;
    for (const id of ids) acknowledged.add(id);
    paintBells();
    window.desktop.acknowledgeTasks(ids).catch(e => {
      for (const id of ids) acknowledged.delete(id);
      error.hidden = false;
      i18n.text(error, i18n.error(e));
      paintBells();
    });
  }
  function createCard(task) {
    const card = node("article", "notification-task");
    card.dataset.taskId = task.id;
    const head = node("div", "notification-task-heading"),
      title = node("h3"),
      button = node("button", "notification-icon");
    button.type = "button";
    head.append(title, button);
    const library = node("p", "notification-library"),
      status = node("p", "notification-status"),
      message = node("p", "notification-message");
    const progress = node("div", "notification-progress"),
      fill = node("div", "notification-progress-fill");
    progress.setAttribute("role", "progressbar");
    progress.append(fill);
    const counts = node("p", "notification-counts"),
      time = node("time", "notification-time");
    const details = node("details", "notification-details"),
      summary = node("summary"),
      logs = node("pre");
    i18n.text(summary, i18n.m("Details"));
    details.append(summary, logs);
    const destination = node("button", "notification-destination");
    destination.type = "button";
    i18n.text(destination, i18n.m("Select device"));
    card.append(
      head,
      library,
      status,
      message,
      progress,
      counts,
      time,
      details,
      destination,
    );
    const entry = {
      card,
      details,
      logs,
      title,
      button,
      library,
      status,
      message,
      progress,
      fill,
      counts,
      time,
      task,
      busy: false,
      destination,
    };
    destination.addEventListener("click", () => action(async () => {
      if (entry.task.action !== "select-device") return;
      panel.hidePopover();
      await window.workspaceNavigation.openDeviceSettings();
    }));
    button.addEventListener("click", () =>
      action(async () => {
        const current = entry.task;
        entry.busy = true;
        button.disabled = true;
        try {
          if (current.running) await window.desktop.cancel(current.id);
          else {
            await window.desktop.dismissTask(current.id);
            if (panel.matches(":popover-open")) close.focus();
          }
        } finally {
          entry.busy = false;
          render();
        }
      }),
    );
    cards.set(task.id, entry);
    return entry;
  }
  function update(entry, task) {
    entry.task = task;
    entry.destination.hidden = task.action !== "select-device";
    const details = task.details || taskLogs.get(task.id) || "";
    entry.details.hidden = !details;
    i18n.text(entry.logs, details);
    i18n.text(entry.title, i18n.m(task.automatic ? "Automatic library updates" : titles[task.kind] || "Task"));
    entry.library.hidden = !(task.libraryName || task.targetName);
    i18n.text(entry.library, task.libraryName || task.targetName || "");
    const status = task.running
      ? task.phase === "queued" ? "Queued" : task.cancelled
        ? "Stopping…"
        : "In progress"
      : states[task.phase] || "Interrupted";
    i18n.text(entry.status, i18n.m(status));
    i18n.text(
      entry.message,
      task.messageI18n || i18n.error(task.message || ""),
    );
    const isRunning = task.running === true;
    if (entry.stop !== isRunning) {
      icon(entry.button, isRunning);
      entry.stop = isRunning;
    }
    const label = i18n.m(isRunning ? "Stop task" : "Dismiss task");
    i18n.attr(entry.button, "aria-label", label);
    i18n.attr(entry.button, "title", label);
    entry.button.dataset.action = isRunning ? "stop" : "dismiss";
    entry.button.disabled =
      entry.busy ||
      (isRunning &&
        (task.cancelled ||
          ["complete", "error", "cancelled"].includes(task.phase)));
    const total = Number(task.total),
      completed = Math.max(0, Number(task.completed) || 0),
      measured = Number.isFinite(total) && total > 0;
    entry.progress.hidden = !isRunning;
    entry.progress.classList.toggle("indeterminate", !measured);
    i18n.attr(entry.progress, "aria-label", i18n.m("Task progress"));
    if (measured) {
      const value = Math.min(completed, total),
        percent = Math.floor((value / total) * 100);
      entry.progress.setAttribute("aria-valuemin", "0");
      entry.progress.setAttribute("aria-valuemax", String(total));
      entry.progress.setAttribute("aria-valuenow", String(value));
      entry.fill.style.width = percent + "%";
      i18n.text(
        entry.counts,
        i18n.m("{completed} / {total} · {percent}%", {
          completed,
          total,
          percent,
        }),
      );
    } else {
      for (const attr of ["aria-valuenow", "aria-valuemin", "aria-valuemax"])
        entry.progress.removeAttribute(attr);
      entry.fill.style.width = "";
      i18n.text(entry.counts, isRunning ? i18n.m("Waiting for progress…") : "");
    }
    entry.counts.hidden = !measured && !isRunning;
    const timestamp = task.finishedAt || task.startedAt;
    entry.time.hidden = !Number.isFinite(timestamp);
    if (Number.isFinite(timestamp)) {
      entry.time.dateTime = new Date(timestamp).toISOString();
      i18n.text(
        entry.time,
        i18n.date(timestamp, { dateStyle: "short", timeStyle: "short" }),
      );
    }
  }
  function render() {
    // Use the same live cards and actions in onboarding and the notification panel.
    // Moving the nodes preserves expanded details, focus and pending stop actions.
    const inline = isFirstSetup();
    const host = inline ? setupContent : panel;
    setupProgress.hidden = !inline;
    if (notificationsHidden() && panel.matches(":popover-open")) panel.hidePopover();
    if (list.parentElement !== host) {
      host.append(error, list, empty);
      for (const entry of cards.values()) entry.details.open = inline;
    }
    i18n.text(empty, i18n.m(inline ? "Setup progress will appear here." : "No notifications"));
    paintBells();
    renderCompact();
    const ids = new Set(tasks.map((task) => task.id));
    for (const [id, entry] of cards)
      if (!ids.has(id)) {
        entry.card.remove();
        cards.delete(id);
        acknowledged.delete(id);
        taskLogs.delete(id);
      }
    tasks.forEach((task, index) => {
      const existing = cards.get(task.id);
      const entry = existing || createCard(task);
      if (!existing && inline) entry.details.open = true;
      const signature = JSON.stringify([
        i18n.locale,
        task,
        entry.busy,
        taskLogs.get(task.id),
      ]);
      if (entry.signature !== signature) {
        update(entry, task);
        entry.signature = signature;
      }
      if (list.children[index] !== entry.card)
        list.insertBefore(entry.card, list.children[index] || null);
    });
    empty.hidden = tasks.length > 0;
    clear.disabled = clearing || !tasks.some((task) => !task.running);
  }
  const apply = (state) => {
    tasks = state.tasks || [];
    window.notificationSounds.setEnabled(state.notificationSounds !== false);
    if (state.job?.id) taskLogs.set(state.job.id, state.job.logs || "");
    const events = feedback.update(tasks);
    render();
    if (panel.matches(":popover-open") || isFirstSetup()) acknowledgeVisible();
    if ((events.started || events.finished) && !alerting) ringBells();
    if (events.sound && state.notificationSounds !== false && state.notificationSoundOwner !== false) window.notificationSounds.play(events.sound).catch(() => {});
  };
  window.desktop.onState((state) => {
    received = true;
    apply(state);
  });
  Promise.all([i18n.ready, window.desktop.state()])
    .then(([, state]) => {
      if (!received) apply(state);
      else render();
    })
    .catch((e) => {
      error.hidden = false;
      i18n.text(error, i18n.error(e));
    });
  window.addEventListener("ivs:language-change", render);
  window.addEventListener("app:view", () => {
    render();
    if (isFirstSetup()) acknowledgeVisible();
  });
  for (const bell of [...bells, currentTask])
    bell.addEventListener("click", () => {
      if (notificationsHidden()) return;
      if (panel.matches(":popover-open")) { if (bell !== currentTask) panel.hidePopover(); }
      else {
        opener = bell;
        panel.showPopover();
        close.focus();
      }
    });
  panel.addEventListener("toggle", (event) => {
    const open = event.newState === "open";
    [...bells, currentTask].forEach((bell) => bell.setAttribute("aria-expanded", String(open)));
    if (open) acknowledgeVisible();
    paintBells();
    if (
      !open &&
      (document.activeElement === document.body ||
        panel.contains(document.activeElement))
    )
      focusOpener();
  });
  function focusOpener() {
    const visible = el => el && !el.hidden && !el.closest('[inert]') && el.getClientRects().length;
    (visible(opener) ? opener : bells.find(visible))?.focus();
  }
  // Keep page-level score/search shortcuts out of this floating panel.
  panel.addEventListener("keydown", (event) => event.stopPropagation());
  close.addEventListener("click", () => {
    panel.hidePopover();
    focusOpener();
  });
  clear.addEventListener("click", () =>
    action(async () => {
      clearing = true;
      clear.disabled = true;
      try {
        await window.desktop.dismissTask();
        if (panel.matches(":popover-open")) close.focus();
      } finally {
        clearing = false;
        render();
      }
    }),
  );
})();
