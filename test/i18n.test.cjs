const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const { create, languages } = require("../src/i18n-core.js");
const catalogues = Object.fromEntries(
  languages.map(({ id }) => [id, require(`../src/locales/${id}.json`)]),
);
const placeholders = (text) =>
  [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
test("system language matching handles regional and POSIX locales in preference order", () => {
  const { preferredLanguage } = require("../src/i18n-core.js");
  for (const [preferences, expected] of [
    [["fr-CA", "en-US"], "fr"],
    [["fi-FI", "ja-JP", "en-US"], "ja"],
    [["zh-Hans-CN"], "zh-Hans"],
    [["zh_TW.UTF-8", "en"], "zh-Hans"],
    [["de_DE.UTF-8"], "de"],
    [["C", "ru_RU.UTF-8@modifier"], "ru"],
    [["ko-KR"], "ko"],
    [["es-419"], "es"],
    [["en-NZ", "zh-CN"], "en"],
    [[null, "bad tag", "pt-BR", "C.UTF-8"], "en"],
    [[], "en"], [null, "en"],
  ]) assert.equal(preferredLanguage(preferences), expected, JSON.stringify(preferences));
});

test("Welcome detects OS language on each platform until the user chooses, then preserves the choice", async t => {
  const fsp = require("node:fs/promises"), os = require("node:os");
  const { BackendManager } = require("../src/backend-manager.cjs");
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), "ivs-system-language-"));
  t.after(async () => { require("../src/i18n.cjs").setLocale("en"); await fsp.rm(base, {recursive:true,force:true}); });
  for (const platform of ["win32", "darwin", "linux"]) {
    const root = path.join(base, platform);
    let languages = ["zh-CN", "en-US"];
    const options = { platform, detectHardware: async () => ({vendor:"cpu", description:"fixture"}), getPreferredSystemLanguages: () => languages };
    const first = new BackendManager(root, () => {}, options);
    await first.init();
    assert.equal(first.state.language, "zh-Hans");
    assert.equal(first.snapshot().networkMirror, "china");
    languages = ["ja-JP"];
    const welcome = new BackendManager(root, () => {}, options);
    await welcome.init();
    assert.equal(welcome.state.language, "ja");
    assert.equal(welcome.snapshot().networkMirror, "default");
    await welcome.setLanguage("en");
    const chosen = new BackendManager(root, () => {}, options);
    await chosen.init();
    assert.equal(chosen.state.language, "en");
    assert.equal(chosen.state.languageManuallySelected, true);
    chosen.state.language = "fr";
    chosen.state.languageManuallySelected = false;
    chosen.state.setupComplete = true;
    await chosen.save();
    const completed = new BackendManager(root, () => {}, options);
    await completed.init();
    assert.equal(completed.state.language, "fr");
  }
  const failed = new BackendManager(path.join(base,"failed"),()=>{}, {
    detectHardware: async () => ({vendor:"cpu",description:"fixture"}),
    getPreferredSystemLanguages: () => {throw new Error("Unavailable");},
  });
  await failed.init();
  assert.equal(failed.state.language,"en");
});
test("download source follows language changes and persists across restart", async t => {
  const fsp = require("node:fs/promises"), os = require("node:os");
  const { BackendManager } = require("../src/backend-manager.cjs");
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ivs-language-source-"));
  t.after(async () => { require("../src/i18n.cjs").setLocale("en"); await fsp.rm(root, {recursive:true,force:true}); });
  const options = {detectHardware: async () => ({vendor:"cpu",description:"fixture"})};
  const manager = new BackendManager(root, () => {}, options);
  await manager.init();
  for (const {id} of languages) {
    await manager.setLanguage("zh-Hans");
    assert.equal(manager.snapshot().networkMirror, "china");
    await manager.setLanguage(id);
    const expected = id === "zh-Hans" ? "china" : "default";
    assert.equal(manager.snapshot().networkMirror, expected);
    const restored = new BackendManager(root, () => {}, options);
    await restored.init();
    assert.equal(restored.snapshot().networkMirror, expected);
  }
  await manager.setLanguage("zh-Hans");
  manager.save = async () => {throw new Error("disk full");};
  await assert.rejects(manager.setLanguage("en"), /disk full/);
  assert.equal(manager.snapshot().language, "zh-Hans");
  assert.equal(manager.snapshot().networkMirror, "china");
});
test("all eight catalogues have the English keys and matching interpolation/plural arguments", () => {
  const keys = Object.keys(catalogues.en).sort();
  assert.equal(languages.length, 8);
  for (const { id } of languages) {
    assert.deepEqual(Object.keys(catalogues[id]).sort(), keys, id);
    for (const key of keys) {
      const source = catalogues.en[key],
        value = catalogues[id][key];
      const forms = typeof value === "string" ? [value] : Object.values(value);
      if (typeof source === "object") {
        assert.equal(typeof value, "object", `${id}: ${key}`);
        assert.ok(value.other, `${id}: ${key} requires other`);
        for (const category of new Intl.PluralRules(id).resolvedOptions()
          .pluralCategories)
          assert.ok(value[category], `${id}: ${key} missing ${category}`);
      }
      for (const form of forms) {
        assert.equal(typeof form, "string");
        assert.ok(form.trim(), `${id}: ${key} empty`);
        assert.deepEqual(
          placeholders(form),
          placeholders(typeof source === "string" ? source : source.other),
          `${id}: ${key}`,
        );
      }
    }
  }
});
test("canonical fallback, locale validation, and nested arguments never translate user data", () => {
  const t = create(
    {
      en: { Home: "Home", Greeting: "Hello {name}", Nested: "{label}: {name}" },
      fr: { Home: "Accueil" },
    },
    "fr",
  );
  assert.equal(t.t("Home"), "Accueil");
  assert.equal(t.t("Greeting", { name: "Home" }), "Hello Home");
  assert.equal(
    t.t(t.m("Nested", { label: t.m("Home"), name: "Home" })),
    "Accueil: Home",
  );
  assert.equal(t.t("Unknown"), "Unknown");
  assert.equal(t.t("constructor"), "constructor");
  assert.equal(
    t.t("Greeting", { name: "<img src=x> {label}" }),
    "Hello <img src=x> {label}",
  );
  assert.throws(() => t.setLocale("../../secrets"), /Unsupported/);
  assert.equal(t.locale, "fr");
  assert.equal(create({}, "unknown").locale, "en");
});
test("plural rules work for Russian, French, English, and East Asian languages", () => {
  const t = create(catalogues, "ru");
  assert.equal(t.t("imageCount", { count: 1 }), "1 изображение");
  assert.equal(t.t("imageCount", { count: 2 }), "2 изображения");
  assert.equal(t.t("imageCount", { count: 5 }), "5 изображений");
  assert.equal(t.t("imageCount", { count: 21 }), "21 изображение");
  t.setLocale("fr");
  assert.equal(t.t("imageCount", { count: 0 }), "0 image");
  t.setLocale("en");
  assert.equal(t.t("imageCount", { count: 1 }), "1 image");
  assert.equal(t.t("imageCount", { count: 2 }), "2 images");
  t.setLocale("ja");
  assert.equal(t.t("imageCount", { count: 2 }), "2枚の画像");
});
test("locale number and date formatting uses Intl rather than changing database values", () => {
  const t = create(catalogues, "de");
  assert.equal(t.number(1234.5), "1.234,5");
  assert.equal(
    t.date("2026-11-13T12:00:00Z", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: "UTC",
    }),
    "13.11.2026",
  );
});
test("renderer messages, static app errors and HTML annotations exist in the canonical catalogue", () => {
  const parser = require("prettier/plugins/babel").parsers.babel;
  const seen = new Set();
  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (
      node.type === "CallExpression" &&
      node.callee.type === "MemberExpression" &&
      node.callee.object.name === "i18n" &&
      node.callee.property.name === "m" &&
      node.arguments[0]?.type === "StringLiteral"
    )
      seen.add(node.arguments[0].value);
    // Static application-owned errors reach the renderer through i18n.error().
    // Scan them too: catalogue parity alone cannot detect missing English keys.
    if (node.type === "NewExpression" && node.callee.name === "Error" &&
        node.arguments[0]?.type === "StringLiteral") seen.add(node.arguments[0].value);
    for (const [key, value] of Object.entries(node))
      if (!["loc", "tokens", "comments"].includes(key)) {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === "object") walk(value);
      }
  }
  for (const name of fs
    .readdirSync(path.join(__dirname, "../src"))
    .filter((n) => /\.(js|cjs)$/.test(n)))
    walk(
      parser.parse(
        fs.readFileSync(path.join(__dirname, "../src", name), "utf8"),
      ),
    );
  const html = fs.readFileSync(
    path.join(__dirname, "../src/index.html"),
    "utf8",
  );
  for (const match of html.matchAll(/data-i18n(?:-[\w-]+)?="([^"]*)"/g))
    seen.add(
      match[1]
        .replaceAll("&amp;", "&")
        .replaceAll("&quot;", '"')
        .replaceAll("&#x27;", "'"),
    );
  for (const key of seen) assert.ok(Object.hasOwn(catalogues.en, key), key);
});
test("language preference persists, invalid saved values fall back, and invalid updates cannot write", async () => {
  const os = require("node:os"),
    fsp = require("node:fs/promises"),
    { BackendManager } = require("../src/backend-manager.cjs");
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "ivs-language-"));
  try {
    const manager = new BackendManager(root, () => {}, {
      platform: "darwin",
      arch: "arm64",
    });
    await manager.init();
    assert.equal(manager.state.language, "en");
    await manager.setLanguage("ja");
    const restored = new BackendManager(root, () => {}, {
      platform: "darwin",
      arch: "arm64",
    });
    await restored.init();
    assert.equal(restored.state.language, "ja");
    await assert.rejects(restored.setLanguage("../../bad"), /Unsupported/);
    assert.equal(
      JSON.parse(await fsp.readFile(path.join(root, "settings.json"))).language,
      "ja",
    );
    await fsp.writeFile(
      path.join(root, "settings.json"),
      JSON.stringify({ language: "unsupported" }),
    );
    await restored.init();
    assert.equal(restored.state.language, "en");
  } finally {
    require("../src/i18n.cjs").setLocale("en");
    await fsp.rm(root, { recursive: true, force: true });
  }
});
