// Presentational components shared by library workflows and the isolated promo.
// Callers attach behavior; these factories never perform tasks or access a database.
(() => {
  function elements(doc, i18n) {
    return (tag, text, cls) => {
      const el = doc.createElement(tag);
      if (text != null) i18n.text(el, text);
      if (cls) el.className = cls;
      if (tag === "button") el.type = "button";
      return el;
    };
  }
  function imageCard(
    row,
    { selectable = false, doc = document, i18n = window.i18n } = {},
  ) {
    const element = elements(doc, i18n);
    const card = element("article", null, "workflow-card");
    card.dataset.id = row.id;
    const pick = element("input");
    pick.type = "checkbox";
    i18n.attr(pick, "aria-label", i18n.m("Select {0}", { 0: row.file_name }));
    const preview = element("button", null, "workflow-preview");
    i18n.attr(
      preview,
      "aria-label",
      i18n.m("Inspect {0}", { 0: row.file_name }),
    );
    const image = element("img");
    image.alt = row.file_name;
    preview.append(image);
    pick.hidden = !selectable;
    const previewFrame = element(
      "div",
      null,
      "workflow-preview-frame image-viewer-host",
    );
    const expand = ImageViewer.button(doc, i18n);
    previewFrame.append(preview, expand);
    card.append(previewFrame);
    const information = selectable
      ? element("div", null, "workflow-card-information")
      : card;
    if (selectable) {
      const details = element("div", null, "workflow-card-details");
      details.append(pick, information);
      card.append(details);
    } else card.append(pick);
    information.append(
      element("strong", row.file_name, "image-filename"),
      element(
        "small",
        i18n.m("Score {0} · Distance {1}{2}", {
          0: row.score ?? "—",
          1: row.min_distance?.toFixed(4) ?? "—",
          2:
            row.similarity != null
              ? i18n.m("{0}{1}", {
                  0: i18n.m(" · Similarity "),
                  1: row.similarity.toFixed(4),
                })
              : "",
        }),
      ),
    );
    information.append(
      element(
        "small",
        i18n.m("Density {0}{1}{2}", {
          0: row.density?.toFixed(3) ?? "—",
          1:
            row.score == null && row.predicted_score != null
              ? i18n.m("{0}{1}", {
                  0: i18n.m(" · Predicted "),
                  1: row.predicted_score.toFixed(1),
                })
              : "",
          2:
            row.avg_dist2scored != null
              ? i18n.m("{0}{1}", {
                  0: i18n.m(" · Prediction distance "),
                  1: row.avg_dist2scored.toFixed(4),
                })
              : "",
        }),
      ),
    );
    return { card, pick, preview, previewFrame, expand, image };
  }
  function libraryTile(
    profile,
    { active = false, locked = false, doc = document, i18n = window.i18n } = {},
  ) {
    const element = elements(doc, i18n);
    const tile = element("button");
    tile.className = "home-library-tile";
    tile.dataset.libraryId = profile.id;
    i18n.attr(tile, "aria-label", i18n.m("Open {0}", { 0: profile.name }));
    tile.setAttribute("aria-pressed", String(active));
    const collage = element("div", null, "home-library-collage");
    for (let index = 0; index < 4; index++)
      collage.append(element("span", null, "home-library-cell"));
    const lock = element("span", null, "home-library-lock");
    lock.setAttribute("aria-hidden", "true");
    lock.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="12" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4"/><path d="M12 15v2"/></svg>';
    collage.append(lock);
    const status = element("small", i18n.m("Loading previews…"));
    const name = element("span", profile.name, "home-library-name");
    i18n.attr(name, "title", profile.name);
    tile.append(collage, name, status);
    const block = element("div", null, "home-library-block");
    const maintenance = element("button");
    maintenance.className = "home-library-maintenance";
    const dots = element("span", null, "home-library-dots");
    dots.setAttribute("aria-hidden", "true");
    maintenance.append(dots);
    i18n.attr(
      maintenance,
      "aria-label",
      i18n.m("Maintenance for {0}", { 0: profile.name }),
    );
    i18n.attr(
      maintenance,
      "title",
      i18n.m("Maintenance for {0}", { 0: profile.name }),
    );
    block.append(tile, maintenance);
    const setLocked = (value) => {
      block.classList.toggle("is-locked", value);
      lock.hidden = !value;
      i18n.attr(
        tile,
        "aria-label",
        i18n.m(value ? "Unlock {0}" : "Open {0}", { 0: profile.name }),
      );
      if (value) {
        i18n.text(status, i18n.m("Library locked"));
        status.hidden = false;
      }
    };
    setLocked(locked);
    return { block, tile, collage, status, maintenance, setLocked };
  }
  window.LibraryUI = Object.freeze({ libraryTile, imageCard });
})();
