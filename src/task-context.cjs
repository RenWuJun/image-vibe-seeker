const { AsyncLocalStorage } = require('node:async_hooks');
// Each IPC request and background task retains its library across awaits.
module.exports = new AsyncLocalStorage();
