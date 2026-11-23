// Request-local window identity, independent of the globally shared task queue.
const {AsyncLocalStorage} = require('node:async_hooks');
module.exports = new AsyncLocalStorage();
