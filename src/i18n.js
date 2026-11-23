(() => {
  let translator = I18nCore.create();
  const bindings = new Set(),
    owners = new WeakMap(),
    marked = new WeakSet();
  function bind(target, property, value) {
    const previous = owners.get(target)?.get(property);
    if (previous) bindings.delete(previous);
    const write = (text) =>
      property === "nodeValue"
        ? (target.nodeValue = text)
        : target.setAttribute(property, text);
    if (!I18nCore.isMessage(value)) {
      write(value ?? "");
      return;
    }
    const binding = { ref: new WeakRef(target), property, value };
    const map = owners.get(target) || new Map();
    map.set(property, binding);
    owners.set(target, map);
    bindings.add(binding);
    write(translator.t(value));
    if (bindings.size % 500 === 0) prune();
  }
  function prune() {
    for (const binding of bindings)
      if (!binding.ref.deref()) bindings.delete(binding);
  }
  function text(element, value) {
    element.textContent = "";
    const node = document.createTextNode("");
    element.append(node);
    bind(node, "nodeValue", value);
  }
  function markup(root) {
    const elements =
      root.nodeType === 1
        ? [
            root,
            ...root.querySelectorAll(
              "[data-i18n], [data-i18n-title], [data-i18n-aria-label], [data-i18n-placeholder]",
            ),
          ]
        : [
            ...root.querySelectorAll(
              "[data-i18n], [data-i18n-title], [data-i18n-aria-label], [data-i18n-placeholder]",
            ),
          ];
    for (const element of elements) {
      if (marked.has(element)) continue;
      marked.add(element);
      if (element.dataset.i18n) {
        const node = [...element.childNodes].find(
          (n) => n.nodeType === 3 && n.nodeValue.trim(),
        );
        if (node) {
          const leading = node.nodeValue.match(/^\s*/)[0],
            trailing = node.nodeValue.match(/\s*$/)[0];
          bind(
            node,
            "nodeValue",
            I18nCore.message("{0}{1}{2}", {
              0: leading,
              1: I18nCore.message(element.dataset.i18n),
              2: trailing,
            }),
          );
        }
      }
      for (const attribute of ["title", "aria-label", "placeholder"]) {
        const key = element.getAttribute("data-i18n-" + attribute);
        if (key) bind(element, attribute, I18nCore.message(key));
      }
    }
  }
  function apply(locale) {
    if (
      translator.locale === locale &&
      document.documentElement.lang === locale
    )
      return;
    translator.setLocale(locale);
    document.documentElement.lang = locale;
    prune();
    for (const binding of bindings) {
      const target = binding.ref.deref();
      if (!target) continue;
      const value = translator.t(binding.value);
      if (binding.property === "nodeValue") target.nodeValue = value;
      else target.setAttribute(binding.property, value);
    }
    document.querySelectorAll("[data-language-picker]").forEach((picker) => {
      picker.value = locale;
    });
    window.dispatchEvent(new Event("ivs:language-change"));
  }
  window.i18n = {
    error: (error) =>
      I18nCore.message(
        String(error?.message ?? error).replace(
          /^Error invoking remote method '[^']+': (?:Error: )?/,
          "",
        ),
      ),
    node: (value) => {
      const node = document.createTextNode("");
      bind(node, "nodeValue", value);
      return node;
    },
    m: I18nCore.message,
    t: (...args) => translator.t(...args),
    text,
    attr: bind,
    markup,
    languages: I18nCore.languages,
    number: (...args) => translator.number(...args),
    date: (...args) => translator.date(...args),
    get locale() {
      return translator.locale;
    },
  };
  markup(document);
  new MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes)
        if (node.nodeType === 1) markup(node);
  }).observe(document.body, { childList: true, subtree: true });
  let desired = null;
  window.desktop.onState((state) => {
    desired = state.language || "en";
    if (loaded) apply(desired);
  });
  let loaded = false;
  i18n.ready = window.desktop.translations().then(async (bundle) => {
    await customElements.whenDefined("app-select");
    translator = I18nCore.create(bundle.catalogues);
    loaded = true;
    desired = desired || bundle.locale || "en";
    // Always repaint after dictionaries arrive, including English plural forms.
    document.documentElement.lang = "";
    apply(desired);
    for (const picker of document.querySelectorAll("[data-language-picker]")) {
      picker.setOptions(
        i18n.languages.map(({ id, name }) => ({ value: id, label: name })),
      );
      picker.value = i18n.locale;
      picker.addEventListener("change", async () => {
        picker.disabled = true;
        const next = picker.id === 'welcome-language' ? document.getElementById('welcome-next') : null;
        const errorTarget = document.getElementById(next ? 'welcome-error' : 'setup-error');
        if (next) next.disabled = true;
        if (errorTarget) i18n.text(errorTarget, '');
        try {
          await window.desktop.setLanguage(picker.value);
        } catch (error) {
          picker.value = i18n.locale;
          if (errorTarget) i18n.text(errorTarget, i18n.error(error));
        } finally {
          picker.disabled = false;
          if (next) next.disabled = false;
        }
      });
    }
  });
})();
