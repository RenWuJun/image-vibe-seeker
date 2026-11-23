const path = require('node:path');
const { Worker } = require('node:worker_threads');
let worker, pending, queue = Promise.resolve();
function fail(error) {
  const old = worker;
  worker = null;
  pending?.reject(error);
  old?.terminate();
}
function decode(file, format, size) {
  // One reusable decoder bounds memory even when a grid requests many HEICs.
  const result = queue.then(() => new Promise((resolve, reject) => {
    if (!worker) {
      const location = path.join(__dirname, 'format-preview-worker.cjs')
        .replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
      const instance = worker = new Worker(location);
      instance.on('message', message => {
        if (worker !== instance) return;
        if (message.error) pending?.reject(new Error(message.error));
        else pending?.resolve(Buffer.from(message.bytes));
      });
      instance.on('error', error => { if (worker === instance) fail(error); });
      instance.on('exit', code => { if (worker === instance) fail(new Error(`Image decoder exited (${code}).`)); });
    }
    const timer = setTimeout(() => fail(new Error('Image decoding timed out.')), 30000);
    const finish = callback => value => {
      clearTimeout(timer);
      pending = null;
      worker?.unref();
      callback(value);
    };
    pending = { resolve: finish(resolve), reject: finish(reject) };
    worker.ref();
    worker.postMessage({ file, format, size });
  }));
  queue = result.catch(() => {});
  return result;
}
module.exports = { decode };
