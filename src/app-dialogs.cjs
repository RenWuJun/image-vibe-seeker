const { randomUUID } = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");
let pending = null;
const canceled = (request) =>
  request.kind === "confirm"
    ? { response: request.options.cancelId ?? 0 }
    : { canceled: true, filePaths: [] };
function request(window, kind, options, validate) {
  if (pending)
    return Promise.reject(new Error("Close the current dialog first."));
  if (!window || window.isDestroyed())
    return Promise.reject(new Error("The application window is unavailable."));
  return new Promise((resolve) => {
    const item = {
      id: randomUUID(),
      window,
      contents: window.webContents,
      kind,
      options,
      resolve,
      validate: validate && AsyncLocalStorage.bind(validate),
    };
    const close = () => finish(item, canceled(item));
    item.close = close;
    pending = item;
    window.once("closed", close);
    window.webContents.once("did-start-navigation", close);
    window.webContents.once("render-process-gone", close);
    window.webContents.send("app-dialog:show", { id: item.id, kind, options });
  });
}
function finish(item, result) {
  if (pending !== item) return;
  pending = null;
  item.window.removeListener("closed", item.close);
  if (!item.contents.isDestroyed()) {
    item.contents.removeListener("did-start-navigation", item.close);
    item.contents.removeListener("render-process-gone", item.close);
  }
  item.resolve(result);
}
function current(id) {
  if (!pending || pending.id !== id)
    throw new Error("This dialog is no longer open.");
  return pending;
}
async function respond(id, value, window) {
  const item = current(id);
  if (window && item.window !== window) throw new Error("Untrusted request");
  if (value.cancel) {
    if (item.busy) return;
    finish(item, canceled(item));
    return;
  }
  if (item.kind === "password") {
    if (item.busy)
      throw new Error(
        "Another action is still in progress. Wait for it to finish.",
      );
    if (typeof value.password !== "string")
      throw new Error("Invalid dialog response.");
    item.busy = true;
    try {
      await item.validate(value.password, () => pending === item);
      if (pending === item) finish(item, { connected: true });
    } finally {
      item.busy = false;
    }
    return;
  }
  if (item.kind === "confirm") {
    if (
      !Number.isInteger(value.response) ||
      value.response < 0 ||
      value.response >= item.options.buttons.length
    )
      throw new Error("Invalid dialog response.");
    finish(item, {
      response: value.response,
      ...(item.options.binConfirmation &&
      value.response === 1 &&
      value.neverShowAgain === true
        ? { neverShowAgain: true }
        : {}),
    });
    return;
  }
}
module.exports = {
  showMessageBox: (window, options) => request(window, "confirm", options),
  promptPassword: (window, options, validate) =>
    request(window, "password", options, validate),
  respond,
};

module.exports.confirmBin = async (manager, window, options) => {
  if (manager.state.showBinConfirmation === false) return { response: 1 };
  const result = await module.exports.showMessageBox(window, {
    ...options,
    binConfirmation: true,
  });
  if (result.response === 1 && result.neverShowAgain)
    await manager.setBinConfirmation(false);
  return result;
};
