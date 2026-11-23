const path = require('node:path');
const formats = require('./image-formats.json');
const extensions = formats.flatMap(format => format.extensions);
const byExtension = new Map(formats.flatMap(format => format.extensions.map(ext => [ext, format])));
function formatFor(file) { return byExtension.get(path.extname(file).slice(1).toLowerCase()); }
function isImage(file) { return Boolean(formatFor(file)); }
module.exports = { formats, extensions, formatFor, isImage };
