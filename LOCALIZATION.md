# Localization

The v0.8.0 Electron app uses English as its canonical language and fallback. Before onboarding is complete, Welcome defaults to the first supported OS-preferred language unless the user has manually selected a language. Display languages are English (`en`), Simplified Chinese (`zh-Hans`), Spanish (`es`), Japanese (`ja`), French (`fr`), German (`de`), Russian (`ru`) and Korean (`ko`). Choose a language in first-run Welcome screen or Interface. Changes apply immediately throughout the window and save in the desktop profile's `settings.json`, independently of library databases.

## OS language detection

The main process supplies Electron's `app.getPreferredSystemLanguages()` after `app.whenReady()`. This API uses native system language preferences on Windows, macOS and Linux; it does not guess from the region, time zone or the renderer's Chromium language. See the [Electron API documentation](https://www.electronjs.org/docs/latest/api/app/#appgetpreferredsystemlanguages).

`I18nCore.preferredLanguage()` walks the preference list in order, maps regional tags to supported language catalogues (`fr-CA` → `fr`, `es-419` → `es`), accepts POSIX-style locale spellings, and ignores malformed/unsupported entries. Chinese variants map to the available Simplified Chinese catalogue. An empty list, failed OS probe or no supported match falls back to English.

Welcome's automatic default can be refreshed on startup while onboarding is incomplete. Selecting a language sets `languageManuallySelected=true` and persists the choice, including an explicit English selection. Completed/skipped onboarding keeps its saved language. Resetting application data clears that selection and enables detection again. There is no continuous OS-language-following setting.

## Architecture

- `src/locales/en.json` is the canonical message catalogue. Each other locale has the same keys. English source messages normally serve as readable IDs; plural messages can have a named ID and category forms. Changing an English ID requires updating its call sites and every catalogue.
- `src/i18n-core.js` is a small dependency-free formatter shared by Node and the sandboxed browser. It provides English fallback, named/numbered interpolation, nested message descriptors, `Intl.PluralRules`, `Intl.NumberFormat` and `Intl.DateTimeFormat`. No translation library or OS-specific runtime is required.
- `src/i18n.cjs` loads JSON in the main process. An allowlisted IPC endpoint supplies the catalogue bundle and saved language to the renderer. Locale selection validates against a fixed registry; renderer input never becomes a filesystem path.
- `src/i18n.js` binds explicitly marked UI text nodes and attributes to message descriptors. Weak references avoid retaining discarded grids. Language changes update text in place: no application reload, page navigation, form reset or database write is needed. Canvas charts redraw in their current view.
- HTML uses `data-i18n`, `data-i18n-title`, `data-i18n-aria-label` and `data-i18n-placeholder`. Only explicitly marked content is translated; the observer discovers marked nodes in newly mounted templates, not arbitrary text.
- `BackendManager` stores the language preference. Task progress retains its message descriptor alongside the rendered message, allowing current progress to change language. Python progress events supply message keys and arguments while diagnostic output remains original.
- Startup waits for the DOM/controllers, custom dropdown registration and translation bundle before restoring the saved library. This matters particularly when reloading an already running main process.

## Authoring UI messages

```js
// A descriptor carries a key and values; it is not a display string.
i18n.text(button, i18n.m('Open {0}', {0: library.name}));
i18n.attr(button, 'aria-label', i18n.m('Open {0}', {0: library.name}));

// Shared UI helpers accept descriptors too.
element('h1', i18n.m('Home'));

// For string-only APIs such as canvas and native picker titles:
context.fillText(i18n.t('Average score'), x, y);

// Raw user data is deliberately not looked up in a catalogue.
element('strong', image.file_name);
```

Never translate route IDs, database column names, task phases, model IDs, sort/ranking values, shortcuts or stored filter values. Translate their display labels separately. Preserve Image Vibe Seeker, model/runtime product names, filenames, paths, library names, tags, queries, passwords and user-entered values. Do not pass descriptors to ordinary string concatenation or assign them to state identifiers. Use complete sentences and interpolation where grammar allows it; avoid creating a translated sentence by joining translated fragments.

Translation text is rendered with text nodes or safe attributes, never `innerHTML`. Interpolated user strings are inserted verbatim and are not recursively translated or interpreted as markup. App-generated validation messages can use the catalogue; unknown OS, database, Python and dependency-installation errors retain their original wording. Diagnostic logs are intentionally not translated.

## Adding or improving a language

1. Add/edit the canonical entry in `en.json`, then translate it in every locale JSON. Keep all `{placeholders}` unchanged, although their order can change.
2. For plural entries, provide `other` plus the categories used by `Intl.PluralRules(locale)`. Russian needs `one`, `few`, `many`, `other`; Spanish and French also expose `many`. East Asian locales use `other`.
3. For a new language, add its BCP 47 ID and native name to `languages` in `i18n-core.js`. The same registry drives both pickers and IPC validation.
4. Run `npm test`, `npm run check`, and `npm run test:i18n`. The tests reject missing/extra catalogue keys, placeholder mismatches, missing plural categories, missing explicit UI keys and missing static application-owned Error messages. The real Electron walkthrough checks all eight locales, setup drafts, dropdowns, canonical route/filter values, filenames, dialog actions, live tab titles, persistence and renderer restart.

The initial translations are a development draft and have not had independent native-speaker review. The framework falls back to English for unknown messages. Static application-owned error messages are included in the catalogues and checked against source code. Dynamic diagnostics and unknown external errors may still fall back to their original wording. Traditional Chinese is not included in this first set.

## Packaging

Catalogue JSON and both formatter modules are under `src/`, so the existing `src/**/*` packaging rules include them on every platform. No Streamlit source is imported. Tests and documentation are outside the runtime payload. `dist/i18n-test/` contains the local walkthrough screenshot/report; generated test data is temporary and never uses configured user libraries.

## Validation — 2026-11-13

- All 120 Node tests, JavaScript/Python syntax checks and the Python weight-cache regression pass.
- The eight-language Electron walkthrough passes, including form preservation, unchanged user data, custom controls and confirmations, navigation, persisted language and renderer reload. The French Interface screenshot was visually checked for layout and overflow.
- Existing desktop, setup, dialog and saved-library startup walkthroughs pass. Dialog tests disable background frame throttling in the test harness so frame waits work when another application is in front.
- Built and tested the Apple silicon macOS app with local ad-hoc signing. The packaged executable loads all eight catalogues from its bundle, switches to Japanese during setup, then persists French across a full application restart; SQLite, thumbnails and scoring also pass.

These localization changes have not been exercised on physical Windows/Linux installations. The shared formatter/catalogues contain no platform-specific logic. Native-speaker review and external diagnostic translation remain outside this validation.


## Translation refresh — 2026-11-20

Compared all seven translations with the latest English catalogue and current UI. All 553 pre-review entries were present, including scoring validation, library recovery, setup progress, task queues, model ratings and download status. Added 92 previously uncatalogued static application error messages in all eight languages, plus a translated path/error template for sidecar health results. The catalogues now each contain 646 entries with matching interpolation/plural arguments.

Updated the Add-ons description to point to Notifications for task output, matching the current UI. Aligned recent embedding terminology with existing model/backend labels in Spanish, French and German, and clarified French database identification and German connection-error wording. Product names, paths, filenames, rule tags and other user values remain unchanged.

The expanded Electron localization walkthrough covers live invalid-rule warnings without saving the draft, setup model download status, Interface section order, hidden download-source controls, language-based source selection, model-management descriptions, and the existing Welcome, navigation, persistence and restart checks. The static source scan now also requires catalogue entries for literal application-owned Error messages, catching gaps that catalogue key parity alone misses.

Syntax checks, localization tests and the eight-language macOS Electron walkthrough passed using disposable data. Translation wording remains a development draft without independent native-speaker review; this refresh did not test physical Windows/Linux installations or translate external dependency logs.
