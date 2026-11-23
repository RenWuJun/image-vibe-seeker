const core = require("./i18n-core.js");
const catalogues = Object.fromEntries(
  core.languages.map(({ id }) => [id, require(`./locales/${id}.json`)]),
);
const translator = core.create(catalogues);
module.exports = Object.assign(translator, {
  languages: core.languages,
  supported: core.supported,
  preferredLanguage: core.preferredLanguage,
  bundle: (locale) => ({ locale, catalogues }),
});
