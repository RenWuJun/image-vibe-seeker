// Shared by the sandboxed renderer and Node. English messages are canonical IDs.
// Translations are data, never HTML or executable code.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.I18nCore = factory();
})(globalThis, () => {
  const languages = Object.freeze([
    { id: "en", name: "English" },
    { id: "zh-Hans", name: "简体中文" },
    { id: "es", name: "Español" },
    { id: "ja", name: "日本語" },
    { id: "fr", name: "Français" },
    { id: "de", name: "Deutsch" },
    { id: "ru", name: "Русский" },
    { id: "ko", name: "한국어" },
  ]);
  const supported = (value) => languages.some((item) => item.id === value);
  function preferredLanguage(preferences) {
    if (!Array.isArray(preferences)) return "en";
    for (const value of preferences) {
      if (typeof value !== "string") continue;
      try {
        // Electron supplies language tags; also accept POSIX locale spellings.
        const tag = value.trim().split(/[.@]/)[0].replaceAll("_", "-");
        const language = new Intl.Locale(tag).language;
        const candidate = language === "zh" ? "zh-Hans" : language;
        if (supported(candidate)) return candidate;
      } catch { /* Ignore malformed or unsupported OS locale entries. */ }
    }
    return "en";
  }
  const message = (key, params = {}) => ({ i18nKey: key, params });
  const isMessage = (value) =>
    value && typeof value === "object" && typeof value.i18nKey === "string";
  function create(catalogues = {}, initial = "en") {
    let locale = supported(initial) ? initial : "en";
    function number(value, options = {}) {
      return new Intl.NumberFormat(locale, {
        maximumFractionDigits: 20,
        ...options,
      }).format(value);
    }
    function text(value, params = {}) {
      if (isMessage(value)) return text(value.i18nKey, value.params);
      if (value == null) return "";
      if (typeof value !== "string")
        return typeof value === "number" ? number(value) : String(value);
      const translated = Object.hasOwn(catalogues[locale] || {}, value)
        ? catalogues[locale][value]
        : undefined;
      let pattern =
        translated ??
        (Object.hasOwn(catalogues.en || {}, value)
          ? catalogues.en[value]
          : value);
      if (typeof pattern === "object") {
        const category = new Intl.PluralRules(locale).select(
          Number(params.count),
        );
        pattern = pattern[category] ?? pattern.other ?? value;
      }
      return pattern.replace(/\{(\w+)\}/g, (placeholder, key) => {
        if (!Object.hasOwn(params, key)) return placeholder;
        const part = params[key];
        // Raw user strings must not be looked up in the catalogue.
        return isMessage(part)
          ? text(part)
          : typeof part === "number"
            ? number(part)
            : String(part ?? "");
      });
    }
    return {
      t: text,
      m: message,
      isMessage,
      number,
      date: (value, options = {}) =>
        new Intl.DateTimeFormat(locale, options).format(new Date(value)),
      get locale() {
        return locale;
      },
      setLocale(value) {
        if (!supported(value)) throw new Error("Unsupported language.");
        locale = value;
      },
    };
  }
  return { languages, supported, preferredLanguage, message, isMessage, create };
});
