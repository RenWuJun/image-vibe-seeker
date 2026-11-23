(() => {
  const bar = document.getElementById("workspace-tabs");
  const list = document.getElementById("tab-list");
  const add = document.getElementById("tab-add");
  const status = document.getElementById("tab-status");
  const back = document.getElementById("navigate-back");
  const forward = document.getElementById("navigate-forward");
  let navigationDepth = 0;
  let serial = 1,
    activeId = "tab-1",
    busy = false,
    enabled = false,
    dragging = null;
  const tabs = [
    {
      id: activeId,
      title: "Home",
      snapshot: null,
      history: [],
      historyIndex: -1,
    },
  ];
  const current = () => tabs.find((tab) => tab.id === activeId);
  function capture() {
    const view = window.setupNavigation.current();
    return {
      view,
      workspace: window.workspaceNavigation.capture(),
      setup: view === "setup" ? window.setupNavigation.capture() : null,
    };
  }
  const isHistoryView = (snapshot) =>
    ["library", "backends", "models"].includes(snapshot.view);
  function saveCurrent() {
    current().snapshot = capture();
    if (isHistoryView(current().snapshot) && current().historyIndex >= 0)
      current().history[current().historyIndex] = current().snapshot;
  }
  const locationKey = (snapshot) =>
    JSON.stringify([
      snapshot.view,
      snapshot.workspace?.profileId,
      snapshot.view === "library" ? snapshot.workspace?.route : null,
      snapshot.view === "library" ? snapshot.workspace?.detailId : null,
    ]);
  function paintNavigation() {
    const unavailable =
      !isHistoryView({ view: window.setupNavigation.current() }) ||
      !!document.fullscreenElement;
    document.querySelector(".page-navigation").hidden = unavailable;
    back.disabled =
      unavailable ||
      busy ||
      navigationDepth > 0 ||
      !enabled ||
      current().historyIndex <= 0;
    forward.disabled =
      unavailable ||
      busy ||
      navigationDepth > 0 ||
      !enabled ||
      current().historyIndex >= current().history.length - 1;
  }
  function recordLocation() {
    const tab = current(),
      snapshot = capture();
    tab.snapshot = snapshot;
    // Startup exposes the workspace before its saved library has loaded.
    // That placeholder is not a visited Home page.
    if (
      !enabled ||
      !isHistoryView(snapshot) ||
      (snapshot.view === "library" && !snapshot.workspace?.ready)
    )
      return;
    if (
      tab.historyIndex >= 0 &&
      locationKey(tab.history[tab.historyIndex]) === locationKey(snapshot)
    )
      tab.history[tab.historyIndex] = snapshot;
    else {
      tab.history.splice(tab.historyIndex + 1);
      tab.history.push(snapshot);
      if (tab.history.length > 100) tab.history.shift();
      tab.historyIndex = tab.history.length - 1;
    }
    tab.snapshot = snapshot;
    paintNavigation();
  }
  function beginNavigation() {
    if (busy) return false;
    if (navigationDepth++ === 0 && enabled) {
      if (current().historyIndex < 0) recordLocation();
      else saveCurrent();
    }
    paintNavigation();
    return true;
  }
  function endNavigation(tracked) {
    if (!tracked) return;
    navigationDepth = Math.max(0, navigationDepth - 1);
    if (navigationDepth === 0 && !busy) recordLocation();
    paintNavigation();
  }
  async function travel(direction) {
    const tab = current(),
      next = tab.historyIndex + direction;
    if (
      !isHistoryView(capture()) ||
      document.fullscreenElement ||
      busy ||
      navigationDepth ||
      !enabled ||
      next < 0 ||
      next >= tab.history.length
    )
      return;
    busy = true;
    i18n.text(status, "");
    paint();
    try {
      await window.setupNavigation.whenIdle();
      await window.workspaceNavigation.whenIdle();
      saveCurrent();
      await render(tab.history[next]);
      tab.historyIndex = next;
      saveCurrent();
    } catch (error) {
      try {
        await render(tab.snapshot);
      } catch {
        /* Retain the original navigation error. */
      }
      i18n.text(status, i18n.error(error));
    } finally {
      busy = false;
      paint();
    }
  }
  document.addEventListener("fullscreenchange", paintNavigation);
  back.onclick = () => travel(-1);
  forward.onclick = () => travel(1);
  function paint() {
    // Prevent a second navigation or edit while a tab is being restored.
    for (const id of ["workspace", "welcome-screen", "setup-screen", "backends-screen"])
      document.getElementById(id).inert = busy;
    list.replaceChildren();
    for (const tab of tabs) {
      const item = document.createElement("div");
      item.className = "workspace-tab";
      item.dataset.tabId = tab.id;
      item.draggable = !busy;
      item.classList.toggle("active-tab", tab.id === activeId);
      const select = document.createElement("button");
      select.className = "tab-select";
      select.type = "button";
      select.id = tab.id;
      i18n.text(select, i18n.m(tab.title));
      i18n.attr(select, "title", i18n.m(tab.title));
      select.setAttribute("role", "tab");
      select.setAttribute("aria-selected", String(tab.id === activeId));
      select.tabIndex = tab.id === activeId ? 0 : -1;
      select.disabled = busy;
      select.onclick = () => activate(tab.id);
      const close = document.createElement("button");
      close.type = "button";
      close.className = "tab-close";
      i18n.text(close, "×");
      i18n.attr(
        close,
        "aria-label",
        i18n.m("Close {0} tab", { 0: i18n.m(tab.title) }),
      );
      close.disabled = busy;
      close.onclick = () => closeTab(tab.id);
      item.append(select, close);
      item.addEventListener("auxclick", (event) => {
        if (event.button === 1) {
          event.preventDefault();
          closeTab(tab.id);
        }
      });
      list.append(item);
    }
    add.disabled = busy || !enabled;
    bar.hidden = !enabled;
    list.setAttribute("aria-busy", String(busy));
    paintNavigation();
  }
  async function render(snapshot) {
    await window.workspaceNavigation.restore(snapshot?.workspace);
    if (snapshot?.view === "setup")
      window.setupNavigation.restore(snapshot.setup);
    else if (snapshot?.view === "backends")
      window.setupNavigation.showBackends();
    else if (snapshot?.view === "models") window.setupNavigation.showModels();
    else window.setupNavigation.showLibrary();
  }
  async function activate(id) {
    if (busy || !enabled || id === activeId) return;
    const target = tabs.find((tab) => tab.id === id);
    if (!target) return;
    const previous = activeId;
    busy = true;
    i18n.text(status, "");
    paint();
    try {
      await window.setupNavigation.whenIdle();
      await window.workspaceNavigation.whenIdle();
      saveCurrent();
      activeId = id;
      paint();
      await render(target.snapshot);
      target.snapshot = capture();
      if (target.historyIndex < 0) recordLocation();
    } catch (error) {
      activeId = previous;
      try {
        await render(current().snapshot);
      } catch {
        /* Report original error. */
      }
      i18n.text(status, i18n.error(error));
    } finally {
      busy = false;
      paint();
      document
        .getElementById(activeId)
        ?.parentElement.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }
  async function newTab() {
    if (busy || !enabled) return;
    const tab = {
      id: `tab-${++serial}`,
      title: "Home",
      snapshot: null,
      history: [],
      historyIndex: -1,
    };
    tabs.push(tab);
    await activate(tab.id);
  }
  async function closeTab(id) {
    if (busy || !enabled) return;
    const index = tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    if (tabs.length === 1) {
      busy = true;
      paint();
      try {
        await window.setupNavigation.whenIdle();
        await window.workspaceNavigation.whenIdle();
        await window.desktop.closeWindow();
      } catch (error) {
        i18n.text(status, i18n.error(error));
      } finally {
        busy = false;
        paint();
      }
    } else {
      if (id === activeId)
        await activate(tabs[index + 1]?.id || tabs[index - 1].id);
      if (id === activeId) return;
      tabs.splice(
        tabs.findIndex((tab) => tab.id === id),
        1,
      );
      paint();
    }
    window.features.forgetQuery(id).catch(() => {});
  }
  add.onclick = newTab;
  list.addEventListener("dragstart", (event) => {
    const item = event.target.closest(".workspace-tab");
    if (busy || !item || event.target.closest(".tab-close")) {
      event.preventDefault();
      return;
    }
    dragging = item.dataset.tabId;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", dragging);
  });
  function clearDrop() {
    list
      .querySelectorAll(".drop-before,.drop-after")
      .forEach((el) => el.classList.remove("drop-before", "drop-after"));
  }
  list.addEventListener("dragover", (event) => {
    if (!dragging) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    clearDrop();
    const item = event.target.closest(".workspace-tab");
    if (item && item.dataset.tabId !== dragging) {
      const bounds = item.getBoundingClientRect();
      item.classList.add(
        event.clientX < bounds.left + bounds.width / 2
          ? "drop-before"
          : "drop-after",
      );
    }
    const bounds = list.getBoundingClientRect();
    if (event.clientX < bounds.left + 24) list.scrollLeft -= 20;
    if (event.clientX > bounds.right - 24) list.scrollLeft += 20;
  });
  list.addEventListener("drop", (event) => {
    event.preventDefault();
    const item = event.target.closest(".workspace-tab");
    if (dragging && item && item.dataset.tabId !== dragging) {
      const source = tabs.findIndex((tab) => tab.id === dragging);
      const [tab] = tabs.splice(source, 1);
      const target = tabs.findIndex((tab) => tab.id === item.dataset.tabId);
      const bounds = item.getBoundingClientRect();
      tabs.splice(
        target + (event.clientX >= bounds.left + bounds.width / 2 ? 1 : 0),
        0,
        tab,
      );
    }
    dragging = null;
    paint();
  });
  list.addEventListener("dragend", () => {
    dragging = null;
    clearDrop();
  });
  list.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key) || busy)
      return;
    event.preventDefault();
    const direction = event.key === "ArrowLeft" ? -1 : 1;
    const index = tabs.findIndex((tab) => tab.id === activeId);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : (index + direction + tabs.length) % tabs.length;
    if (event.altKey && event.shiftKey) {
      const [tab] = tabs.splice(index, 1);
      tabs.splice(next, 0, tab);
      paint();
      document.getElementById(activeId)?.focus();
    } else
      activate(tabs[next].id).then(() =>
        document.getElementById(activeId)?.focus(),
      );
  });
  window.addEventListener("workspace:page", (event) => {
    current().title = event.detail;
    paint();
  });
  window.addEventListener("app:view", (event) => {
    if (event.detail === "library") enabled = true;
    if (event.detail === "setup") current().title = window.setupNavigation.title();
    else if (event.detail === "welcome") current().title = 'Image Vibe Seeker';
    else if (event.detail === "backends")
      current().title = "Embedding backends";
    else if (event.detail === "models") current().title = "Embedding models";
    else current().title = window.workspaceNavigation.capture().route;
    paint();
  });
  document.addEventListener("keydown", (event) => {
    if (!enabled || document.querySelector("dialog[open]")) return;
    if (!(event.metaKey || event.ctrlKey)) return;
    if (event.key.toLowerCase() === "t") {
      event.preventDefault();
      newTab();
    }
    if (event.key.toLowerCase() === "w") {
      event.preventDefault();
      if (event.shiftKey) window.desktop.closeWindow();
      else closeTab(activeId);
    }
    if (event.key === "Tab") {
      event.preventDefault();
      const index = tabs.findIndex((tab) => tab.id === activeId);
      activate(
        tabs[(index + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length]
          .id,
      );
    }
  });
  window.appTabs = {
    newTab,
    closeActiveTab: () => closeTab(activeId),
    invalidateSearch(profileId) {
      for (const tab of tabs) {
        for (const snapshot of [tab.snapshot, ...tab.history]) {
          if (snapshot?.workspace?.profileId !== profileId) continue;
          snapshot.workspace.lastQuery = null;
          snapshot.workspace.reference = null;
          if (snapshot.workspace.route === "Vibe Search")
            snapshot.workspace.offset = 0;
        }
      }
    },
    beginNavigation,
    endNavigation,
    get activeId() {
      return activeId;
    },
  };
  window.desktop.state().then((state) => {
    document.documentElement.dataset.platform = state.platform;
    enabled =
      state.setupComplete || !document.getElementById("workspace").hidden;
    paint();
  });
  paint();
})();
