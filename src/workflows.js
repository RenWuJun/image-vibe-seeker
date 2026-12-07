/* Database workflows share one library, filter state, and task queue. */
(() => {
  const api = { ...window.features },
    byId = (id) => document.getElementById(id);
  const routes = [
    "Home",
    "Vibe Search",
    "Path Finder",
    "Turntable",
    "Leaderboard",
    "Batch Delete",
    "Score Oracle",
    "Maintenance",
    "Add-ons",
    "Score and sidecar",
    "Interface",
    "Experimental",
    "Promos",
    "About",
  ];
  const navigationEmoji = {
    Home: "🏠",
    "Vibe Search": "🖼️",
    "Path Finder": "🧭",
    Turntable: "🎛️",
    Leaderboard: "🏆",
    "Batch Delete": "🗑️",
    "Score and sidecar": "🏷️",
    "Score Oracle": "🔮",
    Maintenance: "🛠️",
    "Add-ons": "🧩",
    Interface: "🖥️",
    Experimental: "🧪",
    Promos: "🎬",
    About: "ℹ️",
  };
  let filterTimer;
  let search = { text: "", image: null, mode: null };
  let updateSearchControls = () => {};
  const pendingActions = new Set();
  let scoringRuleSave = Promise.resolve(true);
  let activeTasks = [];
  let hardwareStatus = "checking",
    startupLibraryChecking = false;
  const embeddingReady = () => hardwareStatus === "ready";
  const embeddingBusy = () => TaskLocks.embeddingBusy(activeTasks);
  let disposeAbout = () => {};
  let disposePromos = () => {};
  let disposeChart = () => {};
  let disposeLibraryGallery = () => {};
  let disposeDeviceSettings = () => {};
  let route = "",
    configuration = null,
    items = [],
    selectedIds = new Set(),
    reference = null,
    offset = 0,
    total = 0,
    token = 0,
    lastQuery = null,
    wasRunning = false,
    viewRevision = 0,
    requestRevision = 0;
  const main = document.querySelector("#workspace main"),
    panel = document.createElement("section");
  panel.id = "workflows";
  panel.hidden = true;
  main.append(panel);
  const nav = document.createElement("div");
  nav.className = "workflow-nav";
  document.querySelector(".sidebar-settings").before(nav);
  const libraryGroup = document.createElement("section");
  libraryGroup.className = "sidebar-library-group";
  libraryGroup.setAttribute("aria-labelledby", "library-management-heading");
  const libraryHeading = document.createElement("h2");
  libraryHeading.id = "library-management-heading";
  i18n.text(libraryHeading, i18n.m("Manage this library"));
  const libraryNav = document.createElement("div");
  libraryNav.id = "library-management-nav";
  libraryNav.className = "workflow-nav library-management-nav";
  libraryGroup.append(libraryHeading, libraryNav);
  function element(tag, text, cls) {
    const el = document.createElement(tag);
    if (text != null) i18n.text(el, text);
    if (cls) el.className = cls;
    return el;
  }
  function button(text, fn) {
    const el = element("button", text);
    el.addEventListener("click", () => run(fn));
    return el;
  }
  function field(parent, label, id, value = "", type = "text") {
    const wrap = element("label", label, "workflow-field"),
      input = element("input");
    input.id = id;
    input.type = type;
    if (type === "checkbox") input.checked = !!value;
    else input.value = value ?? "";
    wrap.append(input);
    parent.append(wrap);
    return input;
  }
  function selectField(parent, label, id, options, value) {
    const wrap = element("div", null, "workflow-field"),
      labelEl = element("label", label),
      input = element("app-select");
    input.id = id;
    labelEl.htmlFor = id;
    wrap.append(labelEl, input);
    parent.append(wrap);
    input.setOptions(
      options.map((o) =>
        typeof o === "string" ? { value: o, label: i18n.m(o) } : o,
      ),
    );
    input.value = value ?? options[0]?.value ?? options[0];
    return input;
  }
  function message(text) {
    const el =
      byId("detail-message") && !detailPage.hidden
        ? byId("detail-message")
        : byId("workflow-message");
    if (el) {
      i18n.text(el, text);
      el.hidden = !text;
    }
  }
  async function run(fn) {
    const action = (async () => {
      try {
        await fn();
      } catch (error) {
        if (!error.staleView) message(i18n.error(error));
      }
    })();
    pendingActions.add(action);
    try {
      await action;
    } finally {
      pendingActions.delete(action);
    }
  }
  const pendingReads = new Set();
  for (const method of ["list", "similar", "stats", "health", "image"]) {
    api[method] = async (...args) => {
      if (method === "image" && args[0] !== "details")
        return window.features[method](...args);
      const profile = configuration?.profiles.find(
        (p) => p.id === configuration.active,
      );
      const revision = viewRevision;
      const request = {
        running: true,
        profileId: profile?.id,
        libraryId: profile?.libraryId,
      };
      pendingReads.add(request);
      paintTaskLocks();
      try {
        return await window.features[method](...args);
      } catch (error) {
        if (revision !== viewRevision) error.staleView = true;
        throw error;
      } finally {
        pendingReads.delete(request);
        paintTaskLocks();
      }
    };
  }
  function body() {
    return byId("workflow-body");
  }
  function filters() {
    const value = (id) => byId(id)?.value ?? "";
    return {
      queryKey: window.appTabs?.activeId || "default",
      query:
        route === "Vibe Search" && search.mode === "basic"
          ? search.text.trim()
          : value("wf-query"),
      searchScope:
        route === "Turntable"
          ? "path"
          : route === "Vibe Search" && search.mode === "basic"
            ? "filename"
            : "all",
      workflow:
        route === "Path Finder" && reference ? "path-finder" : undefined,
      ranking: value("wf-ranking") || undefined,
      scoreMin: value("wf-score-min"),
      scoreMax: value("wf-score-max"),
      distanceMin: value("wf-distance-min"),
      distanceMax: value("wf-distance-max"),
      predictedMin: value("wf-predicted-min"),
      predictedMax: value("wf-predicted-max"),
      confidenceMax: value("wf-confidence"),
      before: value("wf-before"),
      unscored: !!byId("wf-unscored")?.checked,
      hideUnscored: !!byId("wf-hide-unscored")?.checked,
      hideUnpredicted: !!byId("wf-hide-unpredicted")?.checked,
      sort: value("wf-sort"),
      desc: value("wf-order") === "Descending",
      limit: Number(value("wf-limit")) || 20,
      offset,
      similarityMin: value("wf-sim-min"),
      similarityMax: value("wf-sim-max"),
      dissimilar: value("wf-search-sort") === "Dissimilar",
    };
  }
  async function persist() {
    configuration.filters[route] = filters();
    configuration.filters.globalScore = {
      scoreMin: byId("wf-score-min")?.value ?? "",
      scoreMax: byId("wf-score-max")?.value ?? "",
    };
    await api.settings({
      profileId: configuration.active,
      filters: configuration.filters,
    });
  }
  function sectionHeading(title) {
    body().append(element("h2", title, "section-heading"));
  }
  function gridControls() {
    sectionHeading(
      route === "Path Finder"
        ? i18n.m("Reference lookup and filters")
        : i18n.m("Filters"),
    );
    const f = {
        ...configuration.filters[route],
        ...configuration.filters.globalScore,
      },
      form = element("div", null, "workflow-filters");
    body().append(form);
    const ranked = ["Turntable", "Leaderboard", "Batch Delete"].includes(route),
      pf = route === "Path Finder";
    if (pf || route === "Turntable")
      field(
        form,
        route === "Turntable"
          ? i18n.m("Path contains")
          : pf
            ? i18n.m("Find reference by filename, path or tags")
            : i18n.m("Filename or path"),
        "wf-query",
        f.query,
      );
    if (route === "Vibe Search") {
      const sort = selectField(
        form,
        i18n.m("Sort by"),
        "wf-search-sort",
        [
          { value: "Similar", label: i18n.m("Similar") },
          { value: "Dissimilar", label: i18n.m("Dissimilar") },
        ],
        f.dissimilar ? "Dissimilar" : "Similar",
      );
      i18n.attr(
        sort,
        "title",
        i18n.m("Similarity sorting applies to Vibe Search."),
      );
    }
    field(
      form,
      i18n.m("Minimum score"),
      "wf-score-min",
      f.scoreMin ?? 0,
      "number",
    );
    field(
      form,
      i18n.m("Maximum score"),
      "wf-score-max",
      f.scoreMax ?? 10,
      "number",
    );
    for (const id of ["wf-score-min", "wf-score-max"]) {
      byId(id).min = 0;
      byId(id).max = 10;
    }
    if (pf)
      field(
        form,
        i18n.m("Unscored only"),
        "wf-unscored",
        f.unscored,
        "checkbox",
      );
    else
      field(
        form,
        i18n.m("Hide unscored"),
        "wf-hide-unscored",
        f.hideUnscored,
        "checkbox",
      );
    if (ranked) {
      const options = [
        ["shortest_nearest", "Closest to any image"],
        ["longest_nearest", "Most isolated"],
        ["highest_density", "Tightest clusters"],
        ["lowest_density", "Most spread out"],
      ];
      if (route === "Turntable")
        options.push(
          ["most_predictable", "Most predictable"],
          ["most_unpredictable", "Most unpredictable"],
        );
      const legacy =
        f.sort === "density"
          ? f.desc
            ? "highest_density"
            : "lowest_density"
          : f.sort === "avg_dist2scored"
            ? f.desc
              ? "most_unpredictable"
              : "most_predictable"
            : f.desc
              ? "longest_nearest"
              : "shortest_nearest";
      selectField(
        form,
        i18n.m("Ranking"),
        "wf-ranking",
        options.map(([value, label]) => ({ value, label: i18n.m(label) })),
        f.ranking || legacy,
      );
      field(
        form,
        i18n.m("Minimum distance"),
        "wf-distance-min",
        f.distanceMin ?? 0,
        "number",
      ).step = "any";
      field(
        form,
        i18n.m("Maximum distance"),
        "wf-distance-max",
        f.distanceMax ?? 2,
        "number",
      ).step = "any";
    }
    if (route === "Turntable") {
      field(
        form,
        i18n.m("Minimum predicted score"),
        "wf-predicted-min",
        f.predictedMin ?? 0,
        "number",
      ).step = "any";
      field(
        form,
        i18n.m("Maximum predicted score"),
        "wf-predicted-max",
        f.predictedMax ?? 10,
        "number",
      ).step = "any";
      field(
        form,
        i18n.m("Hide without prediction"),
        "wf-hide-unpredicted",
        f.hideUnpredicted,
        "checkbox",
      );
    }
    if (pf)
      field(
        form,
        i18n.m("Sidecar modified on or before (YYYY-MM-DD)"),
        "wf-before",
        f.before,
      );
    selectField(
      form,
      pf ? i18n.m("Comparison grid") : i18n.m("Results per page"),
      "wf-limit",
      pf ? ["1", "4", "9", "16"] : ["12", "20", "50", "60", "100", "120"],
      String(f.limit || (route === "Turntable" ? 12 : pf ? 9 : 20)),
    );
    const revision = viewRevision;
    const controls = [
      ...form.querySelectorAll("input, app-select"),
      ...["wf-sim-min", "wf-sim-max"].map(byId).filter(Boolean),
    ];
    const schedule = (delay) => {
      clearTimeout(filterTimer);
      ++requestRevision;
      filterTimer = setTimeout(
        () =>
          run(async () => {
            if (revision !== viewRevision || !form.isConnected) return;
            if (
              controls.some(
                (control) => control.validity && !control.validity.valid,
              )
            )
              return;
            offset = 0;
            await persist();
            if (revision !== viewRevision) return;
            await loadImages();
          }),
        delay,
      );
    };
    for (const control of controls) {
      control.addEventListener("change", () => schedule(0));
      if (control.tagName === "INPUT" && control.type !== "checkbox")
        control.addEventListener("input", () => schedule(250));
    }
    if (route === "Turntable") {
      sectionHeading(i18n.m("Selection actions"));
      const bulk = element("div", null, "workflow-actions");
      field(bulk, i18n.m("Score"), "wf-score", 5, "number");
      bulk.append(
        button(i18n.m("Select shown"), () => {
          selectedIds = new Set(items.map((r) => r.id));
          paintSelection();
        }),
        button(i18n.m("Clear selection"), () => {
          selectedIds.clear();
          paintSelection();
        }),
        button(i18n.m("Assign score"), () => scoreAction()),
        button(i18n.m("Score up"), () => scoreAction("up")),
        button(i18n.m("Score down"), () => scoreAction("down")),
        button(i18n.m("Recursive delete selected"), () =>
          start("delete", {
            ...filters(),
            ids: [...selectedIds],
            recursive: true,
          }),
        ),
      );
      body().append(bulk);
    }
    body().append(element("p", "", "workflow-result-count"));
    const grid = element("div", null, "workflow-grid");
    grid.id = "workflow-grid";
    body().append(grid);
    if (!pf) {
      const pages = element("div", null, "workflow-actions results-pagination");
      pages.append(
        button(i18n.m("Previous"), async () => {
          offset = Math.max(0, offset - filters().limit);
          await loadImages();
        }),
        button(i18n.m("Next"), async () => {
          if (offset + items.length < total) {
            offset += filters().limit;
            await loadImages();
          }
        }),
      );
      body().append(pages);
    }
  }
  async function scoreAction(direction, ids = [...selectedIds]) {
    if (!ids.length) throw new Error("Select images first.");
    await start("score", {
      ids,
      direction,
      workflow: route === "Path Finder" ? "path-finder" : "turntable",
      score: byId("wf-score")?.value,
    });
  }
  async function start(action, input) {
    await api.task(action, input);
  }
  function paintSelection() {
    document.querySelectorAll(".workflow-card").forEach((card) => {
      const checked = selectedIds.has(Number(card.dataset.id));
      card.classList.toggle("selected", checked);
      card.querySelector("input").checked = checked;
    });
  }
  function validQuery(query) {
    const profile = configuration?.profiles.find(
      (p) => p.id === configuration.active,
    );
    return (
      !!query &&
      query.profileId === profile?.id &&
      query.modelId === profile.modelId &&
      query.searchRevision === (profile.searchRevision || null)
    );
  }
  async function loadImages() {
    const revision = viewRevision,
      request = ++requestRevision;
    const f = filters();
    let result;
    if (route === "Path Finder" && !reference) {
      result = f.query
        ? await api.list({ query: f.query, sort: "id", desc: true, limit: 24 })
        : { total: 0, items: [] };
    } else if (route === "Path Finder")
      result = await api.similar({
        ...f,
        id: reference.id,
        workflow: "path-finder",
      });
    else if (route === "Vibe Search")
      result =
        search.mode === "basic" && f.query
          ? await api.list({ ...f, sort: "id", desc: true })
          : search.mode === "vibe" && validQuery(lastQuery)
            ? await api.similar({ ...f, cached: true })
            : { total: 0, items: [] };
    else result = await api.list(f);
    if (revision !== viewRevision || request !== requestRevision) return;
    await paint(result);
  }
  function searchControls() {
    sectionHeading(i18n.m("Query"));
    const revision = viewRevision;
    let busy = false;
    const form = element("div", null, "search-query");
    body().append(form);
    const text = field(form, i18n.m("Text"), "wf-text", search.text);
    i18n.attr(
      text,
      "placeholder",
      i18n.m("Describe an image, or enter a filename or path"),
    );
    const imageArea = element("div", null, "search-image-area");
    const drop = button(null, () => chooseImage(() => api.chooseQueryImage()));
    drop.id = "wf-image-drop";
    drop.className = "search-image-drop";
    const remove = button(i18n.m("Remove image"), () => {
      if (busy) return;
      search.image = null;
      reset();
      text.focus();
    });
    remove.id = "wf-image-remove";
    imageArea.append(drop, remove);
    form.append(imageArea);
    const actions = element("div", null, "workflow-actions search-actions");
    const vibe = button(i18n.m("Vibe Search"), () => execute("vibe"));
    vibe.id = "wf-vibe-search";
    const basic = button(i18n.m("Basic Search"), () => execute("basic"));
    basic.id = "wf-basic-search";
    actions.append(vibe, basic);
    form.append(actions);
    function update() {
      if (revision !== viewRevision) return;
      text.disabled = busy || !!search.image;
      drop.disabled = busy || !!text.value.trim();
      drop.classList.remove("drag-over");
      drop.replaceChildren();
      imageArea.querySelector(".image-expand")?.remove();
      if (search.image) {
        const image = element("img");
        image.src = search.image.thumbnail;
        image.alt = search.image.name;
        const imageId = search.image.id;
        ImageViewer.attach(imageArea, image, () => api.queryImagePreview(imageId));
        drop.append(
          image,
          element("span", search.image.name, "search-image-name"),
        );
        i18n.attr(drop, "aria-label", i18n.m("Choose another image"));
      } else {
        i18n.text(drop, i18n.m("Drop an image here, or click to choose"));
        i18n.attr(
          drop,
          "aria-label",
          i18n.m("Drop an image here, or click to choose"),
        );
      }
      remove.hidden = !search.image;
      remove.disabled = busy;
      vibe.disabled =
        busy ||
        !embeddingReady() ||
        embeddingBusy() ||
        (!text.value.trim() && !search.image);
      i18n.attr(
        vibe,
        "title",
        !embeddingReady()
          ? i18n.m(
              hardwareStatus === "checking"
                ? "Checking embedding devices…"
                : "Device checks failed. Please try again.",
            )
          : "",
      );
      basic.disabled = busy || !!search.image || !text.value.trim();
      vibe.setAttribute("aria-pressed", String(search.mode === "vibe"));
      basic.setAttribute("aria-pressed", String(search.mode === "basic"));
      for (const control of form.parentElement.querySelectorAll(
        ".workflow-filters input, .workflow-filters app-select",
      ))
        control.disabled = busy;
      const sort = byId("wf-search-sort");
      if (sort) sort.disabled = busy || search.mode === "basic";
    }
    function reset() {
      search.mode = null;
      lastQuery = null;
      offset = 0;
      clearTimeout(filterTimer);
      ++requestRevision;
      message("");
      update();
      if (byId("workflow-grid")) run(() => paint({ items: [], total: 0 }));
    }
    async function chooseImage(choose) {
      if (busy || text.value.trim()) return;
      busy = true;
      update();
      try {
        const selected = await choose();
        if (revision !== viewRevision || !selected) return;
        search.image = selected;
        search.text = "";
        text.value = "";
        reset();
      } finally {
        busy = false;
        update();
      }
    }
    async function execute(mode) {
      if (busy || (mode === "basic" && search.image)) return;
      search.text = text.value;
      if (!search.image && !search.text.trim()) return;
      busy = true;
      search.mode = mode;
      update();
      message("");
      try {
        clearTimeout(filterTimer);
        ++requestRevision;
        lastQuery = null;
        offset = 0;
        await paint({ items: [], total: 0 });
        if (mode === "vibe")
          await searchVibes(
            search.image
              ? { imageId: search.image.id }
              : { text: search.text.trim() },
          );
        else {
          await persist();
          if (revision === viewRevision) await loadImages();
        }
      } finally {
        busy = false;
        update();
      }
    }
    text.addEventListener("input", () => {
      search.text = text.value;
      reset();
    });
    text.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        run(() => execute("vibe"));
      }
    });
    drop.addEventListener("dragover", (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = drop.disabled ? "none" : "copy";
      if (!drop.disabled) drop.classList.add("drag-over");
    });
    drop.addEventListener("dragleave", () =>
      drop.classList.remove("drag-over"),
    );
    drop.addEventListener("drop", (event) => {
      event.preventDefault();
      drop.classList.remove("drag-over");
      if (drop.disabled) return;
      const files = Array.from(event.dataTransfer.files);
      run(async () => {
        if (files.length !== 1) throw new Error("Drop one image at a time.");
        await chooseImage(() => api.dropQueryImage(files[0]));
      });
    });
    updateSearchControls = update;
    update();
  }
  async function searchVibes(input) {
    const revision = viewRevision,
      profileId = configuration.active;
    offset = 0;
    search.mode = "vibe";
    await persist();
    const result = await api.query({ ...filters(), ...input });
    if (!result || configuration.active !== profileId) return;
    if (!validQuery({ ...result, profileId })) return;
    lastQuery = { ...result, profileId };
    if (revision === viewRevision) await paint(result);
  }
  async function paint(result) {
    const current = ++token;
    items = result.items;
    total = result.total;
    selectedIds.clear();
    const grid = byId("workflow-grid");
    grid.replaceChildren();
    if (!items.length)
      grid.append(
        element(
          "p",
          route === "Vibe Search" &&
            (!search.mode || (search.mode === "vibe" && !lastQuery))
            ? i18n.m("Enter text or choose an image to search.")
            : route === "Path Finder" && !reference
              ? i18n.m("Search for a reference image above.")
              : i18n.m("No matching images."),
          "hint",
        ),
      );
    grid.className =
      "workflow-grid columns-" +
      (route === "Leaderboard" || filters().limit === 1
        ? 1
        : filters().limit === 4
          ? 2
          : filters().limit === 9
            ? 3
            : 4);
    i18n.text(
      document.querySelector(".workflow-result-count"),
      i18n.m("{0} matches · showing {1}–{2}", {
        0: total,
        1: items.length ? offset + 1 : 0,
        2: offset + items.length,
      }),
    );
    if (route === "Leaderboard") {
      grid.classList.add("leaderboard-list");
      if (items.length) {
        const distances = items.map((r) => r.min_distance),
          densities = items.map((r) => r.density).filter((v) => v != null);
        document.querySelector(".workflow-result-count").append(
          i18n.node(
            i18n.m(
              " · Best {best} · Worst {worst} · Average density {density}",
              {
                best: Math.min(...distances).toFixed(4),
                worst: Math.max(...distances).toFixed(4),
                density: densities.length
                  ? (
                      densities.reduce((a, b) => a + b, 0) / densities.length
                    ).toFixed(2)
                  : "—",
              },
            ),
          ),
        );
      }
    }
    const queue = items.map((row, index) => {
      const { card, pick, preview, previewFrame, expand, image } = LibraryUI.imageCard(row, {
        selectable: route === "Turntable",
      });
      if (route === "Leaderboard")
        card.prepend(
          element("span", `#${offset + index + 1}`, "leaderboard-rank"),
        );
      pick.onchange = () => {
        pick.checked ? selectedIds.add(row.id) : selectedIds.delete(row.id);
        paintSelection();
      };
      preview.onclick = () => run(() => inspect(row.id));
      expand.onclick = () => ImageViewer.open({ name: row.file_name, load: () => api.image("preview", row.id), trigger: expand });
      if (route !== "Turntable" && !(route === "Path Finder" && !reference))
        inlineActions(card, row);
      if (route === "Path Finder" && !reference)
        card.append(
          button(i18n.m("Use as reference"), async () => {
            await useReference(row);
          }),
        );
      if (route === "Leaderboard") {
        const details = element("div", null, "leaderboard-details");
        for (const child of Array.from(card.children))
          if (child !== previewFrame) details.append(child);
        card.append(details);
      }
      grid.append(card);
      return { row, image };
    });
    async function worker() {
      while (queue.length && current === token) {
        const { row, image } = queue.shift();
        try {
          const data = await api.image("thumbnail", row.id);
          if (current === token && data) image.src = data;
        } catch {
          /* File can disappear while browsing. */
        }
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
  }
  function inlineActions(parent, row) {
    const actions = element("div", null, "workflow-actions");
    const options = [
      { value: "", label: i18n.m("Unscored") },
      ...[
        ...new Set(
          configuration.rules
            .map((r) => r.score)
            .concat(row.score == null ? [] : [row.score]),
        ),
      ]
        .sort((a, b) => b - a)
        .map((score) => ({ value: String(score), label: String(score) })),
    ];
    const score = selectField(
      actions,
      i18n.m("Score"),
      `card-score-${row.id}-${parent.className || "image"}`,
      options,
      row.score == null ? "" : String(row.score),
    );
    score.addEventListener("change", () =>
      run(() => start("score", { ids: [row.id], score: score.value })),
    );
    actions.append(
      button(i18n.m("Open"), () => api.image("open", row.id)),
      button(i18n.m("Details"), () => inspect(row.id)),
      button(i18n.m("Delete"), () => start("delete", { ids: [row.id] })),
    );
    parent.append(element("small", row.file_path, "image-path"), actions);
  }
  async function useReference(row) {
    const revision = viewRevision;
    await api.reference(row.id);
    if (revision !== viewRevision) return;
    reference = { ...row, profileId: configuration.active };
    offset = 0;
    let score = row.score;
    if (score == null) {
      const stats = await api.stats();
      if (revision !== viewRevision) return;
      score = Math.min(
        ...Object.keys(stats.scores)
          .filter((k) => k !== "Unscored")
          .map(Number),
      );
      if (!Number.isFinite(score)) score = 0;
    }
    byId("wf-limit").value = "9";
    byId("wf-score-min").value = score;
    byId("wf-score-max").value = score;
    byId("wf-reference").replaceChildren(
      element("strong", row.file_name, "image-filename"),
      element(
        "p",
        i18n.m("Score: {0}", { 0: row.score ?? i18n.m("Unscored") }),
      ),
    );
    const preview = element("img");
    preview.className = "reference-image";
    preview.alt = row.file_name;
    const frame = element("div", null, "reference-image-frame");
    frame.append(preview);
    ImageViewer.attach(frame, preview, () => api.image("preview", row.id));
    byId("wf-reference").append(frame);
    const thumb = await api.image("thumbnail", row.id);
    if (revision !== viewRevision) return;
    if (thumb) preview.src = thumb;
    await persist();
    await loadImages();
  }
  let detailId = null,
    detailGeneration = 0,
    previousScroll = 0;
  const detailPage = element("section", null, "image-detail-page");
  detailPage.id = "image-detail-page";
  detailPage.hidden = true;
  main.append(detailPage);
  async function backFromDetails() {
    const navigation = window.appTabs?.beginNavigation();
    try {
      return await backFromDetailsContent();
    } finally {
      window.appTabs?.endNavigation(navigation);
    }
  }
  async function backFromDetailsContent() {
    detailId = null;
    ++detailGeneration;
    detailPage.hidden = true;
    panel.hidden = false;
    if (byId("workflow-grid")) await loadImages();
    panel.scrollTop = previousScroll;
  }
  async function inspect(id) {
    const navigation = window.appTabs?.beginNavigation();
    try {
      return await inspectContent(id);
    } finally {
      paintTaskLocks();
      window.appTabs?.endNavigation(navigation);
    }
  }
  async function inspectContent(id) {
    const current = ++detailGeneration;
    const row = await api.image("details", id);
    if (current !== detailGeneration) return;
    if (detailId == null) previousScroll = panel.scrollTop;
    detailId = id;
    panel.hidden = true;
    detailPage.hidden = false;
    detailPage.replaceChildren(
      button(i18n.m("Back to {0}", { 0: i18n.m(route) }), backFromDetails),
      element("h1", i18n.m("Image details")),
    );
    const detailMessage = element("p");
    detailMessage.id = "detail-message";
    detailMessage.setAttribute("role", "status");
    detailPage.append(detailMessage);
    const detail = element("div");
    detail.id = "workflow-detail";
    detailPage.append(detail);
    const image = element("img");
    image.className = "workflow-detail-image";
    image.alt = row.file_name;
    const imageFrame = element("div", null, "detail-image-frame");
    imageFrame.append(image);
    ImageViewer.attach(imageFrame, image, () => api.image("preview", id));
    detail.append(
      imageFrame,
      element("h2", row.file_name, "image-filename"),
      element("p", row.file_path),
      element(
        "p",
        `${row.bytes != null ? Math.round(row.bytes / 1024) + " KB · " : ""}${row.modified ? i18n.date(row.modified, { dateStyle: "medium", timeStyle: "short" }) : ""}`,
      ),
      element(
        "p",
        i18n.m("Density: {0} · Sidecar: {1}", {
          0: row.density?.toFixed(3) ?? "—",
          1: row.sidecar_mtime
            ? i18n.date(Number(row.sidecar_mtime) * 1000)
            : "—",
        }),
      ),
      element(
        "p",
        i18n.m("Score: {0} · Predicted: {1} · Prediction distance: {2}", {
          0: row.score ?? "—",
          1: row.predicted_score?.toFixed(2) ?? "—",
          2: row.avg_dist2scored?.toFixed(4) ?? "—",
        }),
      ),
    );
    detail.append(element("h3", i18n.m("Score and tags")));
    const score = field(
        detail,
        i18n.m("Score"),
        "detail-score",
        row.score,
        "number",
      ),
      tags = field(
        detail,
        i18n.m("Tags (comma separated)"),
        "detail-tags",
        row.tags,
      );
    detail.append(
      button(i18n.m("Save score"), () =>
        start("score", { ids: [id], score: score.value }),
      ),
      button(i18n.m("Save tags"), async () => {
        await api.image("tags", id, tags.value);
        await inspect(id);
      }),
      button(i18n.m("Show in folder"), () => api.image("reveal", id)),
      button(i18n.m("Open image"), () => api.image("open", id)),
      button(i18n.m("Open image viewer"), () => ImageViewer.open({ name: row.file_name, load: () => api.image("preview", id) })),
      button(i18n.m("Find similar"), async () => {
        reference = { ...row, profileId: configuration.active };
        await show("Path Finder");
        await useReference(row);
      }),
      button(i18n.m("Move to Trash"), () => start("delete", { ids: [id] })),
      element("h3", i18n.m("Nearest images")),
    );
    const neighbors = element("div", null, "detail-neighbors");
    detail.append(neighbors);
    const queue = row.neighbors.map((near) => {
      const card = button("", () => inspect(near.id));
      card.className = "neighbor-card";
      const preview = element("img");
      preview.alt = near.file_name;
      card.append(
        preview,
        element("strong", near.file_name, "image-filename"),
        element(
          "small",
          i18n.m("Similarity {0}", { 0: near.similarity.toFixed(4) }),
        ),
      );
      const neighbor = element("article");
      const frame = element("div");
      frame.append(card);
      ImageViewer.attach(frame, preview, () => api.image("preview", near.id));
      neighbor.append(frame);
      inlineActions(neighbor, near);
      neighbors.append(neighbor);
      return { near, preview };
    });
    if (!queue.length)
      neighbors.append(
        element("p", i18n.m("No nearest images available."), "hint"),
      );
    const data = await api.image("preview", id);
    if (current !== detailGeneration) return;
    if (data) image.src = data;
    async function worker() {
      while (queue.length && current === detailGeneration) {
        const { near, preview } = queue.shift();
        try {
          const data = await api.image("thumbnail", near.id);
          if (data && current === detailGeneration) preview.src = data;
        } catch {
          /* Missing image keeps its descriptive label. */
        }
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
  }

  function homeLibraries() {
    const revision = viewRevision;
    const section = element("section", null, "home-libraries");
    i18n.attr(section, "aria-label", i18n.m("Libraries"));
    const gallery = element("div", null, "home-library-gallery");
    const middle = element("div", null, "home-library-window");
    const scroller = element("div", null, "home-library-scroll");
    i18n.attr(scroller, "aria-label", i18n.m("More libraries"));
    middle.append(scroller);
    const add = button("", () =>
      window.dispatchEvent(new Event("library:new")),
    );
    add.className = "home-library-add";
    i18n.attr(add, "aria-label", i18n.m("Add library"));
    const plus = element("span", "+", "home-library-plus");
    plus.setAttribute("aria-hidden", "true");
    add.append(
      plus,
      element("span", i18n.m("Add library"), "home-library-name"),
    );
    gallery.append(middle, add);
    middle.hidden = configuration.profiles.length < 2;
    section.append(gallery);
    body().append(section);
    const queue = [];
    for (const profile of configuration.profiles) {
      const { block, tile, collage, status, maintenance, setLocked } =
        LibraryUI.libraryTile(profile, {
          active: configuration.active === profile.id,
          locked: configuration.libraryConnections?.[profile.id]?.locked === true,
        });
      tile.addEventListener("click", () =>
        run(async () => {
          if (configuration.active === profile.id) {
            if (!configuration.libraryConnections?.[profile.id]?.locked) return;
            await api.connectLibrary(profile.id);
          } else await api.profiles({ action: "switch", id: profile.id });
          await show("Home");
        }),
      );
      maintenance.addEventListener("click", () =>
        run(async () => {
          if (configuration.active !== profile.id)
            await api.profiles({ action: "switch", id: profile.id });
          await show("Maintenance");
        }),
      );
      if (queue.length === 0) gallery.prepend(block);
      else scroller.append(block);
      queue.push({ profile, block, collage, status, setLocked });
    }
    function updateOverflow() {
      const overflow = scroller.scrollWidth > scroller.clientWidth + 1;
      middle.classList.toggle(
        "has-more",
        overflow &&
          scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1,
      );
      scroller.tabIndex = overflow ? 0 : -1;
    }
    const resize = new ResizeObserver(updateOverflow);
    resize.observe(gallery);
    resize.observe(scroller);
    scroller.addEventListener("scroll", updateOverflow, { passive: true });
    disposeLibraryGallery = () => {
      resize.disconnect();
      scroller.removeEventListener("scroll", updateOverflow);
    };
    updateOverflow();
    async function worker() {
      while (queue.length && revision === viewRevision) {
        const { profile, block, collage, status, setLocked } = queue.shift();
        if (configuration.libraryConnections?.[profile.id]?.locked) {
          setLocked(true);
          continue;
        }
        const overlays = element("div", null, "home-image-overlays");
        for (let i = 0; i < 4; i++) overlays.append(element("div"));
        block.append(overlays);
        try {
          const result = await api.libraryPreview(profile.id);
          if (revision !== viewRevision) return;
          setLocked(result.locked === true);
          if (result.locked) continue;
          result.images.forEach((entry, index) => {
            if (!entry.thumbnail) return;
            const img = element("img");
            img.src = entry.thumbnail;
            img.alt = entry.name;
            collage.children[index].append(img);
            ImageViewer.attach(overlays.children[index], img, () => api.libraryImagePreview(profile.id, entry.id));
          });
          i18n.text(
            status,
            result.images.length ? "" : i18n.m("No ranked images"),
          );
          status.hidden = !!result.images.length;
        } catch (error) {
          if (revision !== viewRevision) return;
          i18n.text(status, i18n.m("Preview unavailable"));
          i18n.attr(status, "title", i18n.error(error));
        }
      }
    }
    Promise.all([worker(), worker()]).catch((error) =>
      message(i18n.error(error)),
    );
  }
  async function overview() {
    const revision = viewRevision;
    const profile = configuration.profiles.find(
        (p) => p.id === configuration.active,
      ),
      preferences = profile?.analytics || {},
      graphTypes = preferences.graph_types || {};
    const summary = element("section", null, "chart-summary home-summary");
    i18n.attr(summary, "aria-label", i18n.m("Library summary"));
    for (const label of ["Total images", "Scored images"]) {
      const item = element("div");
      item.append(element("span", i18n.m(label)), element("strong", "—"));
      summary.append(item);
    }
    const chartSection = element("section", null, "home-chart-section");
    i18n.attr(chartSection, "aria-label", i18n.m("Library charts"));
    const controls = element("div", null, "workflow-filters");
    chartSection.append(controls);
    body().append(summary, chartSection);
    const mode = selectField(
      controls,
      i18n.m("Measure"),
      "wf-measure",
      [
        { value: "distribution", label: i18n.m("Distance distribution") },
        { value: "correlation", label: i18n.m("Average score vs distance") },
        { value: "uniqueness", label: i18n.m("Unscored vs distance") },
      ],
      preferences.mode || "distribution",
    );
    const chartType = selectField(
      controls,
      i18n.m("Chart"),
      "wf-chart",
      [
        { value: "Bar", label: i18n.m("Bar") },
        { value: "Line", label: i18n.m("Line") },
        { value: "Area", label: i18n.m("Area") },
        { value: "Scatter", label: i18n.m("Scatter") },
      ],
      graphTypes[mode.value] || "Bar",
    );
    const bin = field(
      controls,
      i18n.m("Bin size (0 = exact)"),
      "wf-bin",
      preferences.bin_size ?? 0.01,
      "number",
    );
    bin.min = 0;
    bin.max = 1;
    // Accept bin widths down to five decimal places; draw() rejects values
    // outside this step/range before updating the chart or saving preferences.
    bin.step = 0.00001;
    const output = element(
      "div",
      i18n.m("Loading library data…"),
      "home-chart-loading",
    );
    output.setAttribute("role", "status");
    chartSection.append(output);
    let drawRevision = 0,
      binTimer;
    async function draw(save = false) {
      const request = ++drawRevision;
      if (revision !== viewRevision || bin.value === "" || !bin.validity.valid)
        return;
      let stats;
      try {
        stats = await api.stats(bin.value);
      } catch (error) {
        if (revision === viewRevision && request === drawRevision) {
          output.classList.remove("home-chart-loading");
          i18n.text(output, i18n.error(error));
        }
        throw error;
      }
      if (revision !== viewRevision || request !== drawRevision) return;
      summary.replaceChildren();
      for (const [label, count] of [
        ["Total images", stats.total],
        ["Scored images", stats.scored],
      ]) {
        const item = element("div");
        item.append(
          element("span", i18n.m(label)),
          element("strong", i18n.m("{count}", { count: Number(count) })),
        );
        summary.append(item);
      }
      output.replaceChildren();
      output.classList.remove("home-chart-loading");
      disposeChart();
      const chart = element("canvas");
      chart.width = 760;
      chart.height = 280;
      chart.className = "workflow-chart";
      chart.setAttribute("role", "img");
      i18n.attr(chart, "aria-label", mode.value);
      const chartWrap = element("div", null, "chart-wrap");
      const tooltip = element("div", null, "chart-tooltip");
      tooltip.id = "chart-tooltip";
      tooltip.hidden = true;
      tooltip.setAttribute("role", "status");
      chart.tabIndex = 0;
      chart.setAttribute("aria-describedby", tooltip.id);
      i18n.attr(
        chart,
        "aria-label",
        i18n.m(
          "{0}. Hover for values, or use left and right arrow keys. Scroll to zoom · Drag to pan; use Reset zoom to fit the data.",
          {
            0: i18n.m(
              mode.value === "correlation"
                ? "Average score vs distance"
                : mode.value === "uniqueness"
                  ? "Unscored vs distance"
                  : "Distance distribution",
            ),
          },
        ),
      );
      chartWrap.append(chart, tooltip);
      output.append(chartWrap);
      const ctx = chart.getContext("2d");
      const points = stats.distribution
        .map((b) => ({
          bin: b,
          x: b.distance,
          y:
            mode.value === "correlation"
              ? b.averageScore
              : mode.value === "uniqueness"
                ? b.unscored
                : b.count,
        }))
        .filter(
          (p) =>
            Number.isFinite(p.x) &&
            Number.isFinite(p.y) &&
            p.x >= 0 &&
            p.x <= 2,
        )
        .sort((a, b) => a.x - b.x);
      const scales = window.ChartScales;
      const initialX = scales.fitX(points.map((p) => p.x));
      let xRange = [...initialX];
      let max = 1,
        yAxis,
        xAxis;
      const plot = { left: 80, right: 730, top: 32, bottom: 225 };
      const plotX = (distance) =>
        plot.left +
        ((distance - xRange[0]) / (xRange[1] - xRange[0])) *
          (plot.right - plot.left);
      const plotY = (value) =>
        plot.bottom - (value / max) * (plot.bottom - plot.top);
      const yLabel =
        mode.value === "correlation"
          ? "Average score"
          : mode.value === "uniqueness"
            ? "Unscored images (count)"
            : "Images (count)";
      const zoomControls = element("div", null, "workflow-actions");
      const reset = button(i18n.m("Reset zoom"), () => {
        xRange = [...initialX];
        renderChart();
      });
      zoomControls.append(
        element("span", i18n.m("Scroll to zoom · Drag to pan"), "hint"),
        reset,
      );
      chartWrap.after(zoomControls);
      let base;
      function renderChart() {
        // Logical coordinates stay stable; the bitmap matches the display density.
        const ratio = window.devicePixelRatio || 1;
        const width = chart.clientWidth;
        if (!width) return;
        let maximum = 0;
        for (const point of points) maximum = Math.max(maximum, point.y);
        const yTarget = Math.max(
          2,
          Math.min(
            6,
            Math.floor((width * (plot.bottom - plot.top)) / 760 / 36),
          ),
        );
        yAxis = scales.ticks(
          0,
          maximum || 1,
          yTarget,
          mode.value !== "correlation",
        );
        max = Math.max(
          yAxis.step,
          Math.ceil((maximum || 1) / yAxis.step) * yAxis.step,
        );
        yAxis = scales.ticks(0, max, yTarget, mode.value !== "correlation");
        const preliminary = scales.ticks(...xRange, 6);
        const labelLength = Math.max(
          ...preliminary.values.map(
            (value) => scales.format(value, preliminary.step).length,
          ),
          1,
        );
        const xTarget = Math.max(
          2,
          Math.min(
            10,
            Math.floor(
              (width * (plot.right - plot.left)) /
                760 /
                Math.max(65, labelLength * 7 + 22),
            ),
          ),
        );
        xAxis = scales.ticks(...xRange, xTarget);
        chart.dataset.xMin = xRange[0];
        chart.dataset.xMax = xRange[1];
        reset.disabled = xRange[0] === initialX[0] && xRange[1] === initialX[1];
        chart.width = Math.max(1, Math.round(width * ratio));
        chart.height = Math.max(1, Math.round(width * (280 / 760) * ratio));
        ctx.setTransform(chart.width / 760, 0, 0, chart.height / 280, 0, 0);
        const style = getComputedStyle(document.body);
        ctx.strokeStyle = style.color;
        ctx.fillStyle = style.color;
        ctx.font = "12px sans-serif";
        ctx.textAlign = "left";
        ctx.fillText(i18n.t(yLabel), plot.left, 16);
        ctx.textAlign = "center";
        ctx.fillText(
          i18n.t(i18n.m("Cosine distance (unitless)")),
          (plot.left + plot.right) / 2,
          271,
        );
        for (const value of xAxis.values) {
          const x = plotX(value);
          ctx.fillText(
            i18n.t(scales.format(value, xAxis.step, i18n.locale)),
            x,
            246,
          );
          ctx.beginPath();
          ctx.moveTo(x, plot.bottom);
          ctx.lineTo(x, plot.bottom + 5);
          ctx.stroke();
        }
        ctx.textAlign = "right";
        for (const value of yAxis.values) {
          const y = plotY(value);
          ctx.fillText(
            i18n.t(scales.format(value, yAxis.step, i18n.locale)),
            plot.left - 10,
            y + 4,
          );
          ctx.beginPath();
          ctx.moveTo(plot.left - 5, y);
          ctx.lineTo(plot.left, y);
          ctx.stroke();
          ctx.save();
          ctx.globalAlpha = 0.12;
          ctx.beginPath();
          ctx.moveTo(plot.left, y);
          ctx.lineTo(plot.right, y);
          ctx.stroke();
          ctx.restore();
        }
        ctx.textAlign = "left";
        ctx.beginPath();
        ctx.moveTo(plot.left, plot.top);
        ctx.lineTo(plot.left, plot.bottom);
        ctx.lineTo(plot.right, plot.bottom);
        ctx.stroke();
        ctx.beginPath();
        ctx.save();
        ctx.beginPath();
        ctx.rect(
          plot.left,
          plot.top,
          plot.right - plot.left,
          plot.bottom - plot.top,
        );
        ctx.clip();
        ctx.strokeStyle = style.getPropertyValue("--accent").trim();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath();
        points.forEach((p, i) => {
          const x = plotX(p.x),
            y = plotY(p.y);
          if (chartType.value === "Bar")
            ctx.fillRect(
              x,
              y,
              Math.max(
                1,
                Math.min(
                  30,
                  (Number(bin.value) * (plot.right - plot.left)) /
                    (xRange[1] - xRange[0]) || 2,
                ),
              ),
              plot.bottom - y,
            );
          else if (chartType.value === "Scatter") {
            ctx.moveTo(x + 2, y);
            ctx.arc(x, y, 2, 0, Math.PI * 2);
          } else if (!i) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        if (chartType.value === "Area" && points.length) {
          ctx.lineTo(plotX(points.at(-1).x), plot.bottom);
          ctx.lineTo(plotX(points[0].x), plot.bottom);
          ctx.closePath();
          ctx.globalAlpha = 0.3;
          ctx.fill();
          ctx.globalAlpha = 1;
        } else if (chartType.value === "Scatter") ctx.fill();
        else ctx.stroke();
        if (points.length === 1 && ["Area", "Line"].includes(chartType.value)) {
          ctx.beginPath();
          ctx.arc(plotX(points[0].x), plotY(points[0].y), 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        base = ctx.getImageData(0, 0, chart.width, chart.height);
        tooltip.hidden = true;
      }
      renderChart();
      const observer = new ResizeObserver(renderChart);
      observer.observe(chart);
      window.addEventListener("resize", renderChart);
      window.addEventListener("ivs:appearance-change", renderChart);
      window.addEventListener("ivs:language-change", renderChart);
      let densityQuery;
      function watchDensity() {
        densityQuery?.removeEventListener("change", densityChanged);
        densityQuery = matchMedia(
          `(resolution: ${window.devicePixelRatio}dppx)`,
        );
        densityQuery.addEventListener("change", densityChanged);
      }
      function densityChanged() {
        renderChart();
        watchDensity();
      }
      watchDensity();
      disposeChart = () => {
        observer.disconnect();
        window.removeEventListener("resize", renderChart);
        window.removeEventListener("ivs:appearance-change", renderChart);
        window.removeEventListener("ivs:language-change", renderChart);
        densityQuery?.removeEventListener("change", densityChanged);
      };
      let activePoint = -1;
      function clearHover() {
        ctx.putImageData(base, 0, 0);
        tooltip.hidden = true;
      }
      function highlight(index) {
        if (!points.length) return;
        activePoint = Math.max(0, Math.min(points.length - 1, index));
        const point = points[activePoint],
          b = point.bin;
        if (point.x < xRange[0] || point.x > xRange[1]) {
          const span = xRange[1] - xRange[0];
          const left = Math.max(0, Math.min(2 - span, point.x - span / 2));
          xRange = [left, left + span];
          renderChart();
        }
        const x = plotX(point.x),
          y = plotY(point.y);
        ctx.putImageData(base, 0, 0);
        ctx.save();
        ctx.strokeStyle = getComputedStyle(document.body)
          .getPropertyValue("--accent")
          .trim();
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x, plot.top);
        ctx.lineTo(x, plot.bottom);
        ctx.stroke();
        ctx.restore();
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.save();
        ctx.fillStyle = getComputedStyle(document.body)
          .getPropertyValue("--accent")
          .trim();
        ctx.fill();
        ctx.restore();
        i18n.text(
          tooltip,
          i18n.m(
            "Distance: {0}\nImages: {1}\nAverage score: {2}\nUnscored: {3}",
            {
              0: Number(b.distance.toFixed(6)),
              1: b.count,
              2:
                b.averageScore == null
                  ? "—"
                  : Number(b.averageScore.toFixed(3)),
              3: b.unscored,
            },
          ),
        );
        tooltip.hidden = false;
        const scale = chart.clientWidth / 760;
        tooltip.style.left = `${Math.max(0, Math.min(chartWrap.clientWidth - tooltip.offsetWidth, x * scale + 12))}px`;
        tooltip.style.top = `${Math.max(0, y * scale - tooltip.offsetHeight - 8)}px`;
      }
      let pan = null;
      chart.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        const bounds = chart.getBoundingClientRect();
        const x = ((event.clientX - bounds.left) * 760) / bounds.width;
        const y = ((event.clientY - bounds.top) * 280) / bounds.height;
        if (x < plot.left || x > plot.right || y < plot.top || y > plot.bottom)
          return;
        pan = {
          id: event.pointerId,
          x: event.clientX,
          range: [...xRange],
          width: (bounds.width * (plot.right - plot.left)) / 760,
        };
        chart.setPointerCapture(event.pointerId);
        chart.classList.add("is-panning");
        chart.focus({ preventScroll: true });
        clearHover();
        event.preventDefault();
      });
      function endPan(event, cancel = false) {
        if (!pan || pan.id !== event.pointerId) return;
        if (cancel) xRange = pan.range;
        const id = pan.id;
        pan = null;
        if (chart.hasPointerCapture(id)) chart.releasePointerCapture(id);
        chart.classList.remove("is-panning");
        renderChart();
      }
      chart.addEventListener("pointerup", (event) => endPan(event));
      chart.addEventListener("pointercancel", (event) => endPan(event, true));
      chart.addEventListener("lostpointercapture", (event) =>
        endPan(event, true),
      );
      chart.addEventListener("pointermove", (event) => {
        if (pan && pan.id === event.pointerId) {
          xRange = scales.panX(
            pan.range,
            (-(event.clientX - pan.x) / pan.width) *
              (pan.range[1] - pan.range[0]),
          );
          renderChart();
          return;
        }
        const bounds = chart.getBoundingClientRect();
        const x = ((event.clientX - bounds.left) * 760) / bounds.width;
        const y = ((event.clientY - bounds.top) * 280) / bounds.height;
        if (
          x < plot.left ||
          x > plot.right ||
          y < plot.top ||
          y > plot.bottom ||
          !points.length
        ) {
          clearHover();
          return;
        }
        let nearest = -1;
        points.forEach((p, i) => {
          if (p.x < xRange[0] || p.x > xRange[1]) return;
          if (
            nearest < 0 ||
            Math.abs(plotX(p.x) - x) < Math.abs(plotX(points[nearest].x) - x)
          )
            nearest = i;
        });
        if (nearest < 0) clearHover();
        else highlight(nearest);
      });
      chart.addEventListener(
        "wheel",
        (event) => {
          if (pan) {
            event.preventDefault();
            return;
          }
          if (!Number.isFinite(event.deltaY) || event.deltaY === 0) return;
          const bounds = chart.getBoundingClientRect();
          const x = ((event.clientX - bounds.left) * 760) / bounds.width;
          if (x < plot.left || x > plot.right) return;
          event.preventDefault();
          const delta =
            event.deltaY *
            (event.deltaMode === 1
              ? 16
              : event.deltaMode === 2
                ? bounds.height
                : 1);
          xRange = scales.zoomX(
            xRange,
            (x - plot.left) / (plot.right - plot.left),
            Math.exp(Math.max(-1, Math.min(1, delta * 0.002))),
          );
          renderChart();
        },
        { passive: false },
      );
      chart.addEventListener("pointerleave", clearHover);
      chart.addEventListener("blur", clearHover);
      chart.addEventListener("focus", () => {
        if (!pan) highlight(0);
      });
      chart.addEventListener("keydown", (event) => {
        if (
          ["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(
            event.key,
          )
        )
          event.preventDefault();
        if (event.key === "ArrowLeft") highlight(activePoint - 1);
        if (event.key === "ArrowRight") highlight(activePoint + 1);
        if (event.key === "Home") highlight(0);
        if (event.key === "End") highlight(points.length - 1);
        if (event.key === "Escape") clearHover();
      });
      graphTypes[mode.value] = chartType.value;
      if (save)
        await api.settings({
          profileId: profile?.id,
          analytics: {
            bin_size: Number(bin.value),
            graph_types: graphTypes,
            mode: mode.value,
          },
        });
    }
    bin.addEventListener("input", () => {
      ++drawRevision;
      clearTimeout(binTimer);
      binTimer = setTimeout(() => run(() => draw(true)), 200);
    });
    bin.addEventListener("change", () => {
      clearTimeout(binTimer);
      run(() => draw(true));
    });
    chartType.addEventListener("change", () => run(() => draw(true)));
    mode.addEventListener("change", () => {
      chartType.value = graphTypes[mode.value] || "Bar";
      run(() => draw(true));
    });
    await draw();
  }
  function maintenanceSection(title, description) {
    const section = element("section", null, "maintenance-section");
    if (title) section.append(element("h2", title));
    if (description) section.append(element("p", description, "hint"));
    body().append(section);
    return section;
  }
  function libraryRemoval(profile, databaseMissing = false) {
    const section = maintenanceSection(
      i18n.m("Remove library"),
      i18n.m(
        "Removing the connection keeps its database. Both actions keep images and Markdown sidecars.",
      ),
    );
    const actions = element("div", null, "workflow-actions");
    for (const [label, deleteDatabase] of [
      ["Remove connection", false],
      ["Delete database and remove connection", true],
    ]) {
      const action = button(i18n.m(label), async () => {
        configuration = await api.profiles({
          action: "remove",
          id: profile.id,
          deleteDatabase,
          password: byId("connection-password")?.value,
        });
        await show("Maintenance");
      });
      action.disabled = deleteDatabase && (databaseMissing || configuration.libraryConnections?.[profile.id]?.locked === true);
      actions.append(action);
    }
    section.append(actions);
  }
  async function metadataPage() {
    const revision = viewRevision;
    sectionHeading(i18n.m("Sidecar actions"));
    const score = button(
      i18n.m("Score all images from sidecar YAML tags"),
      async () => {
        if (await saveRules(0)) await start("metadata");
      },
    );
    score.id = "sidecar-score-all";
    body().append(
      score,
      button(i18n.m("Check sidecar health (read only)"), async () => {
        await scoringRuleSave;
        await start("health");
      }),
      element(
        "p",
        i18n.m(
          "Scores come from exact YAML tag matches, using the first matching rule. Images with no matching tag have their scores cleared. Numeric YAML score fields are ignored. Health checks do not change scores or files.",
        ),
      ),
    );
    sectionHeading(i18n.m("Scoring rules"));
    const editor = element("textarea");
    editor.id = "scoring-rules";
    editor.rows = 8;
    editor.value = configuration.rules
      .map((r) => `${r.score}: ${r.tag}`)
      .join("\n");
    i18n.attr(
      editor,
      "aria-label",
      i18n.m("Scoring rules, one score: tag per line"),
    );
    const status = element("p", i18n.m("Rules save automatically."), "hint");
    status.id = "scoring-rules-status";
    status.setAttribute("role", "status");
    editor.setAttribute("aria-describedby", status.id);
    let editRevision = 0,
      savedRules = JSON.stringify(
        configuration.rules.map((rule) => ({
          score: rule.score,
          tag: rule.tag,
        })),
      );
    function saveRules(delay = 300) {
      const edit = ++editRevision,
        text = editor.value;
      let rules;
      try {
        rules = ScoringRules.parse(text);
      } catch (error) {
        editor.setAttribute("aria-invalid", "true");
        status.className = "hint form-error";
        i18n.text(
          status,
          i18n.m("⚠ Invalid scoring rules. {0} Changes were not saved.", {
            0: i18n.error(error),
          }),
        );
        score.disabled = true;
        return Promise.resolve(false);
      }
      editor.setAttribute("aria-invalid", "false");
      score.disabled = false;
      i18n.text(status, i18n.m("Rules save automatically."));
      status.className = "hint";
      const work = scoringRuleSave.then(async () => {
        if (edit !== editRevision) return false;
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (edit !== editRevision) return false;
        try {
          const serialized = JSON.stringify(rules);
          if (serialized !== savedRules) {
            const state = await api.settings({ rules });
            savedRules = serialized;
            if (revision === viewRevision) configuration = state;
          }
          if (edit === editRevision) {
            editor.setAttribute("aria-invalid", "false");
            status.className = "hint";
            i18n.text(status, i18n.m("Rules saved."));
          }
          return true;
        } catch (error) {
          if (edit === editRevision) {
            editor.setAttribute("aria-invalid", "true");
            status.className = "form-error";
            i18n.text(status, i18n.error(error));
          }
          return false;
        }
      });
      scoringRuleSave = work;
      run(() => work);
      return work;
    }
    editor.addEventListener("input", () => saveRules());
    editor.addEventListener("change", () => saveRules(0));
    const defaults = button(i18n.m("Load default rules"), async () => {
      editor.value = configuration.originalRules
        .map((r) => `${r.score}: ${r.tag}`)
        .join("\n");
      await saveRules(0);
    });
    defaults.id = "scoring-rules-defaults";
    for (const control of [editor, defaults])
      control.disabled = activeTasks.length > 0;
    body().append(editor, defaults, status);
    const health = await api.health();
    if (revision !== viewRevision) return;
    body().append(
      element(
        "h2",
        i18n.m("Missing sidecars: {0}", { 0: health.missing.length }),
      ),
    );
    for (const row of health.missing)
      body().append(
        row.id
          ? button(row.file_path, () => inspect(row.id))
          : element("p", row.file_path),
      );
    for (const error of health.errors)
      body().append(
        element(
          "p",
          i18n.m("{0}: {1}", { 0: error.path, 1: i18n.error(error.error) }),
        ),
      );
  }
  async function deviceSettings(parent, profileId) {
    let state = await window.desktop.state();
    if (!parent.isConnected) return;
    const controls = element("div", null, "maintenance-device-controls");
    parent.append(controls);
    const labels = {
      apple: "Apple GPU · Metal",
      cpu: "CPU",
      nvidia: "NVIDIA GPU · CUDA",
      amd: "AMD GPU",
    };
    const choices = (state) =>
      state.backends.map((backend) => ({
        value: backend.id,
        label: backend.label || labels[backend.vendor],
        disabled: !backend.available,
        description: backend.available ? backend.name : i18n.m(backend.reason),
      }));
    const device = selectField(
      controls,
      i18n.m("Embedding device"),
      "maintenance-device",
      choices(state),
      state.pendingDevice ||
        state.activeBackend ||
        state.backends.find((backend) => backend.vendor === state.vendor)?.id,
    );
    const use = button(i18n.m("Use device"), async () => {
      use.disabled = true;
      try {
        state = await window.desktop.selectDevice(device.value, profileId);
      } finally {
        paint();
      }
    });
    use.id = "maintenance-use-device";
    const check = button(i18n.m("Check devices again"), async () => {
      check.disabled = true;
      use.disabled = true;
      device.disabled = true;
      try {
        state = await window.desktop.checkDevices();
      } finally {
        check.disabled = false;
        paint();
      }
    });
    check.id = "maintenance-check-devices";
    const hint = element("p", "", "hint maintenance-device-hint");
    controls.append(use, check, hint);
    let signature = "";
    function paint() {
      const next = JSON.stringify(state.backends);
      if (next !== signature) {
        const selected = device.value;
        device.setOptions(choices(state));
        device.value = selected;
        signature = next;
      }
      const backend = state.backends.find(
        (backend) => backend.id === device.value,
      );
      const installed = state.installed[device.value]?.status === "ready";
      i18n.text(
        use,
        i18n.m(installed ? "Use device" : "Install and use device"),
      );
      use.disabled =
        !!state.job?.running ||
        !backend?.available ||
        (!state.pendingDevice && device.value === state.activeBackend);
      device.disabled =
        !!state.job?.running || state.hardwareStatus !== "ready";
      check.disabled =
        !!state.job?.running || state.hardwareStatus === "checking";
      i18n.text(
        hint,
        state.hardwareStatus === "checking"
          ? i18n.m("Checking embedding devices…")
          : state.hardwareStatus === "error"
            ? i18n.m("Device checks failed. Please try again.")
            : state.pendingDevice
              ? i18n.m(
                  "Hardware changed or the selected device is unavailable. Please select an embedding device.",
                )
              : !installed
                ? i18n.m(
                    "The required backend will be installed when you choose Install and use device.",
                  )
                : "",
      );
      hint.hidden = !hint.textContent;
    }
    device.addEventListener("change", paint);
    disposeDeviceSettings = window.desktop.onState((next) => {
      state = next;
      paint();
    });
    paint();
  }
  let authenticationSelection = null;
  async function show(name, snapshot = null) {
    if (name === "Search") name = "Vibe Search";
    const navigation = window.appTabs?.beginNavigation();
    try {
      await scoringRuleSave;
      return await showContent(name, snapshot);
    } finally {
      paintTaskLocks();
      window.appTabs?.endNavigation(navigation);
    }
  }
  async function showContent(name, snapshot = null) {
    updateSearchControls = () => {};
    if (["backends", "models"].includes(window.setupNavigation.current()))
      window.setupNavigation.showLibrary();
    window.dispatchEvent(new CustomEvent("workspace:page", { detail: name }));
    clearTimeout(filterTimer);
    disposePromos();
    disposePromos = () => {};
    disposeAbout();
    disposeAbout = () => {};
    disposeLibraryGallery();
    disposeLibraryGallery = () => {};
    disposeChart();
    disposeChart = () => {};
    disposeDeviceSettings();
    disposeDeviceSettings = () => {};
    const revision = ++viewRevision;
    detailId = null;
    ++detailGeneration;
    detailPage.hidden = true;
    route = name;
    offset = 0;
    selectedIds.clear();
    ++token;
    const nextConfiguration = await api.state();
    if (revision !== viewRevision) return;
    if (configuration?.active !== nextConfiguration.active) {
      lastQuery = null;
      search = { text: "", image: null, mode: null };
    }
    configuration = nextConfiguration;
    if (snapshot && snapshot.profileId === configuration.active) {
      reference = snapshot.reference;
      lastQuery = snapshot.lastQuery;
      search = structuredClone(snapshot.search) || {
        text: "",
        image: null,
        mode: snapshot.lastQuery ? "vibe" : null,
      };
      if (snapshot.filters) {
        configuration.filters[name] = snapshot.filters;
        configuration.filters.globalScore = {
          scoreMin: snapshot.filters.scoreMin,
          scoreMax: snapshot.filters.scoreMax,
        };
      }
    }
    if (!validQuery(lastQuery)) lastQuery = null;
    const activeProfile = configuration.profiles.find(
      (p) => p.id === configuration.active,
    );
    const enteringLibrary = authenticationSelection !== configuration.active;
    authenticationSelection = configuration.active;
    if (reference && reference.profileId !== configuration.active)
      reference = null;
    main
      .querySelectorAll(":scope > :not(#workflows)")
      .forEach((el) => (el.hidden = true));
    panel.hidden = false;
    panel.dataset.page = name;
    document
      .querySelectorAll(".workflow-nav button")
      .forEach((b) => b.classList.toggle("active", b.dataset.route === name));
    panel.replaceChildren();
    if (name === "Home") {
      const info = await window.desktop.about();
      if (revision !== viewRevision) return;
      panel.append(byId("home-identity").content.cloneNode(true));
      panel.querySelector(".version").textContent = `v${info.version}`;
      panel.querySelectorAll(".home-identity button").forEach((link) => {
        i18n.attr(link, "title", i18n.m("About"));
        link.addEventListener("click", () => run(() => show("About")));
      });
    }
    panel.append(element("h1", i18n.m(name)));
    const msg = element("p");
    msg.id = "workflow-message";
    msg.hidden = true;
    msg.setAttribute("role", "status");
    panel.append(msg);
    const content = element("div");
    content.id = "workflow-body";
    panel.append(content);
    window.startupPainted();
    if (activeProfile?.mode === "postgres" &&
        configuration.libraryConnections?.[activeProfile.id]?.locked &&
        !["Interface", "Experimental", "Promos", "About"].includes(name)) {
      if (name === "Home") homeLibraries();
      body().append(element("p", i18n.m("Connect to view this library."), "hint"));
      const connect = async () => {
        await api.connectLibrary(activeProfile.id);
        if (revision === viewRevision) await showContent(name, snapshot);
      };
      body().append(button(i18n.m("Connect"), connect));
      if (name === "Maintenance") libraryRemoval(activeProfile);
      if (configuration.libraryConnections[activeProfile.id].status === "unavailable")
        message(i18n.error(configuration.connectionError));
      if (enteringLibrary) await connect();
      return;
    }
    if (
      activeProfile?.needsRecompute &&
      !["Experimental", "Promos", "About"].includes(name)
    )
      message(
        i18n.m(
          "Distances need recalculation. Open Maintenance to recalculate them.",
        ),
      );
    if (name === "Promos") {
      const dispose = await window.Promos.mount(body());
      if (revision !== viewRevision) dispose();
      else disposePromos = dispose;
      return;
    }
    if (name === "About") {
      const info = await window.desktop.about();
      if (revision !== viewRevision) return;
      sectionHeading("Image Vibe Seeker");
      body().append(element("p", i18n.m("Version {0}", { 0: info.version })));
      body().append(element("p", "© 2026 Wujun Ren · 任无君"));
      const license = button("Apache License 2.0", () =>
        window.desktop.openAppLink("license"),
      );
      license.id = "about-license";
      body().append(license);
      const links = element("div", null, "workflow-actions");
      links.append(
        button(i18n.m("GitHub repository"), () =>
          window.desktop.openAppLink("repository"),
        ),
        button(i18n.m("Release notes"), () =>
          window.desktop.openAppLink("releases"),
        ),
        button(i18n.m("Report an issue"), () =>
          window.desktop.openAppLink("issues"),
        ),
      );
      body().append(links);
      sectionHeading(i18n.m("Updates"));
      const automatic = field(
        body(),
        i18n.m("Automatically check for updates at startup"),
        "about-auto-updates",
        info.autoCheckUpdates,
        "checkbox",
      );
      automatic.parentElement.classList.add("about-update-preference");
      automatic.parentElement.prepend(automatic);
      automatic.addEventListener("change", () =>
        run(async () => {
          const value = automatic.checked;
          automatic.disabled = true;
          try {
            await window.desktop.setAutoCheckUpdates(value);
          } catch (error) {
            automatic.checked = !value;
            throw error;
          } finally {
            automatic.disabled = false;
          }
        }),
      );
      body().append(
        element(
          "p",
          i18n.m(
            "Checks GitHub for a package matching this computer. Downloads and installation are started by you.",
          ),
          "hint",
        ),
      );
      const status = element("p");
      status.id = "about-update-status";
      status.setAttribute("role", "status");
      const target = `${{ darwin: "macOS", win32: "Windows", linux: "Linux" }[info.platform] || info.platform} · ${info.arch}`;
      body().append(element("p", target, "hint"), status);
      const actions = element("div", null, "workflow-actions");
      const check = button(i18n.m("Check for updates"), async () => {
        check.disabled = true;
        try {
          draw(await window.desktop.checkUpdates());
        } finally {
          check.disabled = false;
        }
      });
      check.id = "about-check-updates";
      const download = button(i18n.m("Download update"), () =>
        window.desktop.openAppLink("download"),
      );
      download.id = "about-download-update";
      actions.append(check, download);
      body().append(actions);
      function draw(state) {
        const messages = {
          idle: i18n.m("Updates have not been checked yet."),
          checking: i18n.m("Checking for updates…"),
          available: i18n.m("Version {0} is available.", { 0: state.version }),
          current: i18n.m(
            "You are using the latest available version for this computer.",
          ),
          unavailable: i18n.m(
            "A newer release exists, but no compatible package is available for this computer yet.",
          ),
          "no-package": i18n.m(
            "No compatible desktop package has been published for this computer yet.",
          ),
          error:
            state.reason === "rate-limit"
              ? i18n.m("GitHub’s request limit was reached. Try again later.")
              : i18n.m(
                  "Could not check for updates. Check your connection and try again.",
                ),
        };
        i18n.text(status, messages[state.status] || messages.idle);
        check.disabled = state.status === "checking";
        download.hidden = state.status !== "available";
      }
      disposeAbout = window.desktop.onUpdates(draw);
      draw(info.updates);
      return;
    }
    if (name === "Experimental") {
      const state = await window.desktop.state();
      if (revision !== viewRevision) return;
      sectionHeading(i18n.m("Automatic library updates"));
      const monitor = field(
        body(),
        i18n.m("Monitor all library folders"),
        "experimental-monitor",
        state.monitorLibraries === true,
        "checkbox",
      );
      body().append(
        element(
          "p",
          i18n.m(
            "While the app is open, check all library folders every 10 seconds. After changes settle, queue sync and embedding, update distances and density, and score changed sidecars using your rules. Models and backends must already be installed; PostgreSQL needs a connection in this session.",
          ),
          "hint",
        ),
      );
      body().append(
        element(
          "p",
          i18n.m(
            "Turning this off removes queued automatic updates. A running update will finish. Tasks appear in Notifications.",
          ),
          "hint",
        ),
      );
      monitor.onchange = () =>
        run(async () => {
          const desired = monitor.checked;
          monitor.disabled = true;
          try {
            await window.desktop.setLibraryMonitoring(desired);
          } catch (error) {
            monitor.checked = !desired;
            throw error;
          } finally {
            monitor.disabled = false;
          }
        });
      sectionHeading(i18n.m("Application data"));
      const reset = button(
        i18n.m("Reset application data and restart"),
        async () => {
          reset.disabled = true;
          try {
            await window.desktop.resetApplicationData();
          } finally {
            reset.disabled = false;
          }
        },
      );
      reset.id = "experimental-reset";
      body().append(reset);
      return;
    }
    if (name === "Interface") {
      await i18n.ready;
      const state = await window.desktop.state();
      if (revision !== viewRevision) return;
      sectionHeading(i18n.m("Appearance"));
      const appearanceControls = element("div", null, "appearance-modes");
      let savedAppearance = state.appearanceMode || "dark";
      const follow = field(
        appearanceControls,
        i18n.m("Follow system appearance"),
        "interface-follow-system",
        savedAppearance === "system",
        "checkbox",
      );
      const dark = field(
        appearanceControls,
        i18n.m("Dark mode"),
        "interface-dark-mode",
        savedAppearance === "dark",
        "checkbox",
      );
      const light = field(
        appearanceControls,
        i18n.m("Light mode"),
        "interface-light-mode",
        savedAppearance === "light",
        "checkbox",
      );
      const refreshAppearance = () => {
        follow.checked = savedAppearance === "system";
        dark.checked = savedAppearance === "dark";
        light.checked = savedAppearance === "light";
        follow.disabled = false;
        dark.disabled = light.disabled = follow.checked;
      };
      async function changeAppearance(next) {
        follow.disabled = dark.disabled = light.disabled = true;
        try {
          const result = await window.desktop.setAppearanceMode(next);
          savedAppearance = result.appearanceMode;
          message(i18n.m("Appearance saved."));
        } finally {
          refreshAppearance();
        }
      }
      follow.addEventListener("change", () =>
        run(() =>
          changeAppearance(
            follow.checked
              ? "system"
              : matchMedia("(prefers-color-scheme: dark)").matches
                ? "dark"
                : "light",
          ),
        ),
      );
      dark.addEventListener("change", () =>
        run(() => changeAppearance("dark")),
      );
      light.addEventListener("change", () =>
        run(() => changeAppearance("light")),
      );
      body().append(appearanceControls);
      refreshAppearance();

      const scale = selectField(
        body(),
        i18n.m("UI scale"),
        "interface-scale",
        [75, 100, 110, 125, 150, 175, 200].map((value) => ({
          value: String(value),
          label:
            value === 100
              ? i18n.m("{value}% (default)", { value })
              : `${value}%`,
        })),
        String(Math.round(state.uiScale * 100)),
      );
      body().append(
        element(
          "p",
          i18n.m(
            "Changes text, controls and image previews throughout the app. Saved automatically.",
          ),
          "hint",
        ),
      );
      scale.addEventListener("change", () =>
        run(async () => {
          scale.disabled = true;
          try {
            await window.desktop.setUIScale(Number(scale.value) / 100);
            message(i18n.m("UI scale saved."));
          } finally {
            scale.disabled = false;
          }
        }),
      );
      body().append(
        button(i18n.m("Reset to 100%"), async () => {
          await window.desktop.setUIScale(1);
          scale.value = "100";
          message(i18n.m("UI scale saved."));
        }),
      );
      const colorSettings = element("div", null, "accent-settings");
      const colors = { ...state.accentColors };
      for (const appearance of ["light", "dark"]) {
        colorSettings.append(
          window.createAccentPicker(appearance, colors[appearance], (color) => {
            colors[appearance] = color;
            run(async () => {
              await window.desktop.setAccentColors({ ...colors });
              message(i18n.m("Accent color saved."));
            });
          }),
        );
      }
      body().append(
        colorSettings,
        element(
          "p",
          i18n.m(
            "Click a color block to choose a color, or enter a hex value. Changes save automatically. Sidebar controls stay neutral.",
          ),
          "hint",
        ),
      );

      sectionHeading(i18n.m("Notifications"));
      const notificationSounds = field(
        body(),
        i18n.m("Play notification sounds"),
        "interface-notification-sounds",
        state.notificationSounds !== false,
        "checkbox",
      );
      notificationSounds.addEventListener("change", () =>
        run(async () => {
          const value = notificationSounds.checked;
          notificationSounds.disabled = true;
          try {
            await window.desktop.setNotificationSounds(value);
          } catch (error) {
            notificationSounds.checked = !value;
            throw error;
          } finally {
            notificationSounds.disabled = false;
          }
        }),
      );

      sectionHeading(i18n.m("Language"));
      const language = selectField(
        body(),
        i18n.m("Display language"),
        "interface-language",
        i18n.languages.map(({ id, name }) => ({ value: id, label: name })),
        state.language || "en",
      );
      language.dataset.languagePicker = "";
      language.addEventListener("change", () =>
        run(async () => {
          language.disabled = true;
          try {
            await window.desktop.setLanguage(language.value);
          } catch (error) {
            language.value = i18n.locale;
            throw error;
          } finally {
            language.disabled = false;
          }
        }),
      );
      sectionHeading(i18n.m("Confirmations"));
      const binConfirmation = field(
        body(),
        i18n.m("Show delete-to-bin confirmation"),
        "interface-bin-confirmation",
        state.showBinConfirmation !== false,
        "checkbox",
      );
      binConfirmation.addEventListener("change", () =>
        run(async () => {
          const value = binConfirmation.checked;
          binConfirmation.disabled = true;
          try {
            await window.desktop.setBinConfirmation(value);
            message(i18n.m("Bin confirmation preference saved."));
          } catch (error) {
            binConfirmation.checked = !value;
            throw error;
          } finally {
            binConfirmation.disabled = false;
          }
        }),
      );
      body().append(
        element(
          "p",
          i18n.m(
            "Applies to images, sidecars, SQLite databases, models and backends. Permanent PostgreSQL deletion always asks for confirmation.",
          ),
          "hint",
        ),
      );

      return;
    }
    if (name === "Add-ons") {
      sectionHeading(i18n.m("Scripts"));
      body().append(
        button(i18n.m("Choose add-on folder"), async () => {
          const names = await api.addons({ action: "choose" });
          if (revision !== viewRevision) return;
          const list = element("div", null, "addon-results");
          for (const name of names)
            list.append(
              button(i18n.m("Run {0}", { 0: name }), () =>
                api.addons({ action: "run", name }),
              ),
            );
          body().append(list);
        }),
        element(
          "p",
          i18n.m(
            "Add-ons run Python code with access to your files. Choose scripts you trust. Task output is available in Notifications.",
          ),
          "hint",
        ),
      );
      return;
    }
    if (name === "Home") {
      homeLibraries();
      const state = await window.desktop.state();
      if (revision !== viewRevision) return;
      if (configuration.connectionError) {
        message(i18n.error(configuration.connectionError));
        body().append(button(i18n.m("Maintenance"), () => show("Maintenance")));
        return;
      }
      if (!activeProfile && !state.folder) {
        body().append(
          element(
            "p",
            i18n.m("Choose an image folder to start your library."),
            "hint",
          ),
          button(i18n.m("Setup"), () => window.setupNavigation.showSetup(true)),
          button(i18n.m("Manage libraries"), () => show("Maintenance")),
        );
        return;
      }
      return overview();
    }
    if (name === "Score and sidecar") return metadataPage();
    if (name === "Maintenance") {
      const p = configuration.profiles.find(
        (p) => p.id === configuration.active,
      );
      if (p) {
        const status = await api.databaseStatus(p.id);
        if (revision !== viewRevision) return;
        const databaseMissing = status.missing;
        const settings = maintenanceSection(p.name);
        settings.classList.add("maintenance-details");
        const database = element("dl", null, "library-connection-details");
        database.append(
          element("dt", i18n.m("Database type")),
          element("dd", p.mode === "postgres" ? "PostgreSQL" : "SQLite"),
          element("dt", i18n.m("Database")),
          element(
            "dd",
            databaseMissing
              ? i18n.m("SQLite database missing.")
              : status.database,
          ),
        );
        if (p.mode === "postgres")
          database.append(
            element("dt", i18n.m("Server")),
            element("dd", `${p.host}:${p.port}`),
            element("dt", i18n.m("User")),
            element("dd", p.user),
          );
        settings.append(database);
        const folder = field(
          settings,
          i18n.m("Library folder"),
          "maintenance-folder",
          p?.folder || "",
        );
        folder.readOnly = true;
        const folderRow = element("div", null, "maintenance-folder-row");
        folder.parentElement.append(folderRow);
        folderRow.append(folder);
        const embeddingFields = element(
          "div",
          null,
          "maintenance-embedding-fields",
        );
        settings.append(embeddingFields);
        const modelState = await window.desktop.state();
        if (revision !== viewRevision) return;
        const model = selectField(
          embeddingFields,
          i18n.m("Embedding model"),
          "maintenance-model",
          modelState.models.map((m) => ({
            value: m.id,
            label: m.name,
          })),
          p.modelId,
        );
        model.disabled = databaseMissing;
        let savedFolder = p.folder,
          savedModel = p.modelId,
          savedBatch = p.batchSize || 1;
        let saves = Promise.resolve();
        const enqueue = (work) =>
          run(() => {
            const next = saves.then(work);
            saves = next.catch(() => {});
            return next;
          });
        async function updateLibrary(changes) {
          folderButton.disabled = true;
          model.disabled = true;
          try {
            const state = await api.profiles({
              action: "update",
              profileId: p.id,
              ...changes,
            });
            const saved = state.profiles.find((profile) => profile.id === p.id);
            savedFolder = saved.folder;
            savedModel = saved.modelId;
            if (revision === viewRevision) {
              configuration = state;
              if (saved.needsRecompute)
                message(
                  i18n.m(
                    "Distances need recalculation. Run Sync and embed or recalculate distances below.",
                  ),
                );
            }
          } finally {
            folder.value = savedFolder;
            model.value = savedModel;
            folderButton.disabled = false;
            model.disabled = databaseMissing;
          }
        }
        const folderButton = button(i18n.m("Choose library folder"), () =>
          enqueue(async () => {
            const selected = await window.desktop.pickFolder();
            if (selected && selected !== savedFolder) {
              await updateLibrary({ folder: selected });
              if (revision === viewRevision) await show("Maintenance");
            }
          }),
        );
        folderRow.append(folderButton);
        model.addEventListener("change", () => {
          const modelId = model.value;
          if (modelId !== savedModel) enqueue(() => updateLibrary({ modelId }));
        });
        const batch = field(
          embeddingFields,
          i18n.m("Batch size"),
          "maintenance-batch",
          savedBatch,
          "number",
        );
        const saveStatus = element("p", "", "hint maintenance-save-status");
        saveStatus.setAttribute("role", "status");
        batch.min = 1;
        batch.max = 100;
        batch.step = 1;
        function saveBatch() {
          if (batch.value === "" || !batch.validity.valid) {
            i18n.text(
              saveStatus,
              batch.value === ""
                ? ""
                : i18n.m("Enter a whole number from 1 to 100."),
            );
            return;
          }
          const batchSize = Number(batch.value);
          enqueue(async () => {
            if (batchSize === savedBatch) return;
            const state = await api.settings({ profileId: p.id, batchSize });
            savedBatch = batchSize;
            if (revision === viewRevision) {
              configuration = state;
              i18n.text(saveStatus, i18n.m("Batch size saved."));
            }
          });
        }
        batch.addEventListener("input", saveBatch);
        batch.addEventListener("change", saveBatch);
        settings.append(saveStatus);
        await deviceSettings(settings, p.id);
        if (revision !== viewRevision) return;
        if (configuration.connectionError)
          message(i18n.error(configuration.connectionError));
        if (p.mode === "postgres") {
          const connection = element(
            "div",
            null,
            "maintenance-connection-controls",
          );
          field(
            connection,
            i18n.m("Password (session only)"),
            "connection-password",
            "",
            "password",
          );
          connection.append(
            button(i18n.m("Connect"), async () => {
              configuration = await api.profiles({
                action: "switch",
                id: p.id,
                password: byId("connection-password").value,
              });
              await show("Maintenance");
            }),
          );
          settings.append(connection);
        }
        const advanced = maintenanceSection();
        const actions = element("div", null, "workflow-actions");
        actions.append(
          Object.assign(
            button(
              i18n.m(
                embeddingBusy() ? "Queue sync and embed" : "Sync and embed",
              ),
              () => window.desktop.sync(p.id),
            ),
            { id: "maintenance-sync" },
          ),
        );
        if (p.mode === "postgres")
          actions.append(
            button(i18n.m("Create the HNSW search index"), () =>
              start("index"),
            ),
          );
        const recalculate = button(
          i18n.m("Recalculate distances and density"),
          () => start("distances"),
        );
        recalculate.disabled = databaseMissing;
        const recalculateRow = element("div", null, "maintenance-recalculate");
        const autoLabel = element("label", null, "check-label");
        const autoRecalculate = element("input");
        autoRecalculate.type = "checkbox";
        autoRecalculate.id = "maintenance-auto-recalculate";
        let savedAutoRecalculate = p.autoRecalculateAfterSync !== false;
        autoRecalculate.checked = savedAutoRecalculate;
        autoLabel.append(
          autoRecalculate,
          element("span", i18n.m("Automatically after sync and embed")),
        );
        autoRecalculate.addEventListener("change", () => {
          const checked = autoRecalculate.checked;
          autoRecalculate.disabled = true;
          enqueue(async () => {
            try {
              const state = await api.settings({
                profileId: p.id,
                autoRecalculateAfterSync: checked,
              });
              savedAutoRecalculate =
                state.profiles.find((profile) => profile.id === p.id)
                  .autoRecalculateAfterSync !== false;
              if (revision === viewRevision) configuration = state;
            } finally {
              autoRecalculate.checked = savedAutoRecalculate;
              autoRecalculate.disabled = false;
            }
          });
        });
        recalculateRow.append(recalculate, autoLabel);
        actions.append(recalculateRow);
        advanced.append(actions);
        libraryRemoval(p, databaseMissing);
      } else {
        await deviceSettings(maintenanceSection(), null);
        if (revision !== viewRevision) return;
        body().append(
          element(
            "p",
            i18n.m(
              "Select a library on Home to view its details, or use + to add one.",
            ),
            "hint",
          ),
        );
      }
      return;
    }
    if (name === "Score Oracle") {
      sectionHeading(i18n.m("Library readiness"));
      const stats = await api.stats();
      if (revision !== viewRevision) return;
      body().append(
        element(
          "p",
          i18n.m("{0} total · {1} scored · {2} unscored · {3} predicted", {
            0: stats.total,
            1: stats.scored,
            2: stats.total - stats.scored,
            3: stats.predicted,
          }),
        ),
      );
      sectionHeading(i18n.m("Prediction"));
      const predict = button(i18n.m("Run prediction"), () => start("predict"));
      predict.disabled = !stats.scoredEmbedded || !stats.unscoredEmbedded;
      body().append(
        predict,
        element(
          "p",
          !stats.scoredEmbedded
            ? i18n.m("Score some embedded images first.")
            : !stats.unscoredEmbedded
              ? i18n.m("No unscored embedded images to predict.")
              : i18n.m(
                  "Predict from up to five nearest scored images. Lower mean distance indicates closer references.",
                ),
        ),
      );
      return;
    }
    if (name === "Vibe Search") searchControls();
    if (name === "Path Finder") {
      sectionHeading(i18n.m("Reference image"));
      const referenceLabel = element(
        "div",
        reference?.file_name ||
          i18n.m("Select an image below to use as the reference."),
      );
      referenceLabel.id = "wf-reference";
      body().append(
        referenceLabel,
        button(i18n.m("Clear reference"), async () => {
          reference = null;
          await show(name);
        }),
        button(i18n.m("Score down shown"), () =>
          scoreAction(
            "down",
            items.map((r) => r.id),
          ),
        ),
      );
      const controls = element("div", null, "workflow-filters");
      body().append(controls);
      field(
        controls,
        i18n.m("Minimum similarity"),
        "wf-sim-min",
        configuration.filters[name]?.similarityMin ?? "",
        "number",
      ).step = "any";
      field(
        controls,
        i18n.m("Maximum similarity"),
        "wf-sim-max",
        configuration.filters[name]?.similarityMax ?? "",
        "number",
      ).step = "any";
      controls.append(
        button(i18n.m("Score range −1"), () => shiftScore(-1)),
        button(i18n.m("Score range +1"), () => shiftScore(1)),
      );
    }
    if (name === "Batch Delete") {
      sectionHeading(i18n.m("Deletion settings"));
      const form = element("div", null, "workflow-filters");
      body().append(form);
      field(
        form,
        i18n.m("Maximum images to delete"),
        "wf-delete-count",
        1,
        "number",
      );
      field(
        form,
        i18n.m("Stop at distance threshold"),
        "wf-threshold-mode",
        false,
        "checkbox",
      );
      field(
        form,
        i18n.m("Distance threshold"),
        "wf-threshold",
        0.1,
        "number",
      ).step = "any";
      selectField(form, i18n.m("Deletions per iteration"), "wf-delete-step", [
        "1",
        "2",
      ]);
      form.append(
        button(i18n.m("Start recursive deletion"), () =>
          start("batch", {
            ...filters(),
            count: Number(byId("wf-delete-count").value),
            thresholdMode: byId("wf-threshold-mode").checked,
            threshold: Number(byId("wf-threshold").value),
            step: Number(byId("wf-delete-step").value),
          }),
        ),
      );
      body().append(
        element(
          "p",
          i18n.m(
            "The nearest distances and filters are recalculated after each deletion. Review candidates below before starting.",
          ),
        ),
      );
    }
    gridControls();
    if (name === "Path Finder" && reference) {
      const preview = element("img");
      preview.className = "reference-image";
      preview.alt = reference.file_name;
      const frame = element("div", null, "reference-image-frame");
      frame.append(preview);
      const referenceId = reference.id;
      ImageViewer.attach(frame, preview, () => api.image("preview", referenceId));
      byId("wf-reference").append(frame);
      const data = await api.image("thumbnail", reference.id);
      if (revision !== viewRevision) return;
      if (data) preview.src = data;
    }
    if (snapshot?.profileId === configuration.active) {
      restoreFields(snapshot.fields);
      offset = snapshot.offset || 0;
    }
    updateSearchControls();
    await loadImages();
  }
  async function shiftScore(amount) {
    for (const id of ["wf-score-min", "wf-score-max"])
      if (byId(id).value !== "")
        byId(id).value = Math.max(
          0,
          Math.min(10, Number(byId(id).value) + amount),
        );
    offset = 0;
    await persist();
    await loadImages();
  }
  function restoreFields(fields = []) {
    for (const entry of fields) {
      if (!entry.id.startsWith("wf-")) continue;
      const el = panel.querySelector(`#${CSS.escape(entry.id)}`);
      if (!el || el.type === "password") continue;
      el.value = entry.value;
      if (el.type === "checkbox") el.checked = entry.checked;
    }
  }
  window.workspaceNavigation = {
    executeMenu: (command) =>
      run(async () => {
        if (command.type === "page") {
          await window.setupNavigation.whenIdle();
          if (command.page === "Embedding backends")
            window.setupNavigation.showBackends();
          else if (command.page === "Embedding models")
            window.setupNavigation.showModels();
          else if (routes.includes(command.page)) await show(command.page);
        } else if (command.type === "library") {
          await window.setupNavigation.whenIdle();
          await api.profiles({ action: "switch", id: command.id });
          await show("Home");
        } else if (command.type === "add-library")
          window.dispatchEvent(new Event("library:new"));
        else if (command.type === "open-folder") {
          const state = await api.state();
          if (state.active) await api.openFolder(state.active);
        } else if (command.type === "sidebar")
          byId(
            byId("workspace").classList.contains("sidebar-hidden")
              ? "sidebar-show"
              : "sidebar-hide",
          ).click();
        else if (command.type === "appearance") {
          await window.desktop.setAppearanceMode(command.mode);
          if (
            route === "Interface" &&
            window.setupNavigation.current() === "library"
          )
            await show("Interface");
        } else if (command.type === "scale") {
          const state = await window.desktop.state(),
            steps = [0.75, 1, 1.1, 1.25, 1.5, 1.75, 2];
          const scale =
            command.direction === 0
              ? 1
              : command.direction > 0
                ? (steps.find((s) => s > state.uiScale) ?? 2)
                : (steps.filter((s) => s < state.uiScale).at(-1) ?? 0.75);
          await window.desktop.setUIScale(scale);
          if (
            route === "Interface" &&
            window.setupNavigation.current() === "library"
          )
            await show("Interface");
        } else if (command.type === "updates") {
          await show("About");
          await window.desktop.checkUpdates();
        } else if (command.type === "link")
          await window.desktop.openAppLink(command.key);
      }),
    openDeviceSettings: () =>
      run(async () => {
        if (window.setupNavigation.current() === "setup") {
          byId("setup-device").scrollIntoView({ block: "center" });
          byId("setup-device").querySelector("button")?.focus();
          return;
        }
        await show("Maintenance");
        byId("maintenance-device").scrollIntoView({ block: "center" });
        byId("maintenance-device").querySelector("button")?.focus();
      }),
    whenIdle: async () => {
      clearTimeout(filterTimer);
      while (pendingActions.size) await Promise.all([...pendingActions]);
    },
    capture: () => ({
      ready: configuration != null && route !== "",
      route: route || "Home",
      profileId: configuration?.active,
      profileCount: configuration?.profiles.length || 0,
      filters: byId("workflow-grid") ? filters() : null,
      fields: Array.from(
        panel.querySelectorAll("input[id], textarea[id], app-select[id]"),
      )
        .filter((el) => el.type !== "password" && el.id.startsWith("wf-"))
        .map((el) => ({ id: el.id, value: el.value, checked: el.checked })),
      reference,
      lastQuery,
      search: { ...search, text: byId("wf-text")?.value ?? search.text },
      offset,
      detailId,
      selected: [...selectedIds],
      scroll: main.scrollTop,
    }),
    restore: async (snapshot) => {
      const state = await api.state();
      if (snapshot?.profileId && snapshot.profileId !== state.active) {
        if (!state.profiles.some((p) => p.id === snapshot.profileId))
          snapshot = null;
        else await api.profiles({ action: "switch", id: snapshot.profileId });
      }
      reference = snapshot?.reference || null;
      lastQuery = snapshot?.lastQuery || null;
      search = structuredClone(snapshot?.search) || {
        text: "",
        image: null,
        mode: null,
      };
      await show(snapshot?.route || "Home", snapshot);
      if (!snapshot) return;
      restoreFields(snapshot.fields);
      updateSearchControls();
      selectedIds = new Set(
        (snapshot.selected || []).filter((id) =>
          items.some((item) => item.id === id),
        ),
      );
      paintSelection();
      if (snapshot.detailId != null) await inspect(snapshot.detailId);
      main.scrollTop = snapshot.scroll || 0;
    },
  };
  for (const name of routes) {
    const b = button(i18n.m(name), () => show(name));
    b.className = "nav";
    b.dataset.route = name;
    const emoji = element("span", navigationEmoji[name], "nav-emoji");
    emoji.setAttribute("aria-hidden", "true");
    b.prepend(emoji);
    if (["Maintenance", "Add-ons", "Score and sidecar"].includes(name))
      libraryNav.append(b);
    else if (name === "Interface")
      byId("settings-nav").insertBefore(b, byId("open-backends"));
    else if (["Experimental", "Promos", "About"].includes(name))
      byId("settings-nav").append(b);
    else nav.append(b);
  }
  nav.append(libraryGroup);
  window.restoreLibrary = () => run(() => show("Home"));
  document.addEventListener("keydown", (event) => {
    if (byId("workspace").hidden || document.getElementById("app-dialog")?.open)
      return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "o") {
      event.preventDefault();
      run(() => show("Home"));
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      run(async () => {
        await show("Vibe Search");
        byId("wf-text")?.focus();
      });
    }
  });
  api.onSearchInvalidated(({ profileId, modelId, searchRevision }) => {
    const profile = configuration?.profiles.find((p) => p.id === profileId);
    if (profile) Object.assign(profile, { modelId, searchRevision });
    window.appTabs?.invalidateSearch(profileId);
    if (configuration?.active !== profileId) return;
    lastQuery = null;
    reference = null;
    ++requestRevision;
    offset = 0;
    if (
      route === "Vibe Search" &&
      search.mode !== "basic" &&
      byId("workflow-grid")
    ) {
      paint({ items: [], total: 0 });
      message(i18n.m("Embedding model changed. Run your search again."));
    }
  });
  function paintTaskLocks() {
    const profile = configuration?.profiles.find(
      (p) => p.id === configuration.active,
    );
    const locked =
      TaskLocks.libraryBusy([...activeTasks, ...pendingReads], profile) &&
      !["Interface", "Experimental", "Promos", "About"].includes(route);
    byId("workflow-body")?.setAttribute("aria-busy", String(locked));
    for (const child of byId("workflow-body")?.children || []) {
      const freeze = locked && !child.classList.contains("home-libraries");
      child.inert = freeze;
      child.classList.toggle("library-task-locked", freeze);
    }
    // The detail view's Back button remains a navigation control.
    for (const child of detailPage.children) {
      const freeze = locked && child !== detailPage.firstElementChild;
      child.inert = freeze;
      child.classList.toggle("library-task-locked", freeze);
    }
    for (const id of ["scoring-rules", "scoring-rules-defaults"]) {
      const control = byId(id);
      if (control) control.disabled = activeTasks.length > 0;
    }
    if (byId("experimental-reset"))
      byId("experimental-reset").disabled =
        activeTasks.length > 0 ||
        hardwareStatus === "checking" ||
        startupLibraryChecking;
    const sync = byId("maintenance-sync");
    if (sync) {
      sync.disabled = !embeddingReady();
      i18n.attr(
        sync,
        "title",
        !embeddingReady()
          ? i18n.m(
              hardwareStatus === "checking"
                ? "Checking embedding devices…"
                : "Device checks failed. Please try again.",
            )
          : "",
      );
      i18n.text(
        sync,
        i18n.m(embeddingBusy() ? "Queue sync and embed" : "Sync and embed"),
      );
    }
    updateSearchControls();
  }
  function receiveTasks(state) {
    if (
      state.libraryProfileIds &&
      configuration?.active &&
      !state.libraryProfileIds.includes(configuration.active)
    ) {
      configuration.active = null;
      if (window.setupNavigation.current() === "library")
        run(() => show("Home"));
    }
    const monitor = byId("experimental-monitor");
    if (monitor && !monitor.disabled)
      monitor.checked = state.monitorLibraries === true;
    hardwareStatus = state.hardwareStatus || "ready";
    startupLibraryChecking = !!state.startupLibraryChecking;
    const previous = activeTasks;
    activeTasks = TaskLocks.active(
      state.tasks || (state.job ? [state.job] : []),
    );
    wasRunning = activeTasks.length > 0;
    paintTaskLocks();
    const profile = configuration?.profiles.find(
      (p) => p.id === configuration.active,
    );
    const ended = (state.tasks || []).find(
      (task) =>
        !task.running &&
        previous.some((p) => p.id === task.id) &&
        TaskLocks.libraryBusy([{ ...task, running: true }], profile),
    );
    if (
      !ended ||
      TaskLocks.libraryBusy(activeTasks, profile) ||
      window.setupNavigation.current() !== "library" ||
      !route ||
      ["Add-ons", "Interface", "Experimental", "Promos", "About"].includes(
        route,
      ) ||
      ended.kind === "query"
    )
      return;
    run(async () => {
      if (detailId != null) {
        if (ended.kind === "delete" && ended.phase === "complete")
          await backFromDetails();
        else await inspect(detailId);
      } else if (byId("workflow-grid")) {
        await loadImages();
        paintTaskLocks();
      } else await show(route);
    });
  }
  new MutationObserver((records) => {
    if (
      records.some(
        (record) => record.target === panel || record.target === body(),
      )
    )
      paintTaskLocks();
  }).observe(panel, { childList: true, subtree: true });
  window.desktop.onState(receiveTasks);
  window.desktop
    .state()
    .then(receiveTasks)
    .catch((error) => message(i18n.error(error)));
})();
