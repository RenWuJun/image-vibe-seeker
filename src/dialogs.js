(() => {
  const api = window.appDialogs;
  const modal = document.createElement("dialog");
  modal.id = "app-dialog";
  modal.className = "app-dialog";
  modal.setAttribute("aria-labelledby", "app-dialog-title");
  document.body.append(modal);
  let active = null,
    busy = false,
    previousFocus;
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text != null) i18n.text(el, text);
    if (cls) el.className = cls;
    return el;
  };
  const button = (text, action) => {
    const el = node("button", text);
    el.type = "button";
    el.addEventListener("click", action);
    return el;
  };
  async function respond(value) {
    if (!active || busy) return;
    busy = true;
    const request = active;
    const controls = [...modal.querySelectorAll("button,input")];
    controls.forEach((control) => {
      control.disabled = true;
    });
    try {
      await api.respond(request.id, value);
      if (active !== request) return;
      active = null;
      modal.close();
      modal.querySelectorAll('input[type="password"]').forEach((input) => {
        input.value = "";
      });
      if (previousFocus?.isConnected) previousFocus.focus();
    } catch (error) {
      if (active === request)
        i18n.text(modal.querySelector(".dialog-error"), i18n.error(error));
    } finally {
      if (active === request)
        controls.forEach((control) => {
          control.disabled = false;
        });
      if (!active || active === request) busy = false;
    }
  }
  modal.addEventListener("cancel", (event) => {
    event.preventDefault();
    respond({ cancel: true });
  });
  api.onShow((request) => {
    active = request;
    busy = false;
    previousFocus = document.activeElement;
    modal.replaceChildren();
    const title = node(
      "h2",
      request.options.message ||
        request.options.title ||
        (request.options.properties?.includes("openDirectory")
          ? i18n.m("Choose folder")
          : i18n.m("Choose file")),
    );
    title.id = "app-dialog-title";
    modal.append(title);
    const error = node("p", "", "dialog-error");
    error.setAttribute("role", "alert");
    if (request.kind === "password") {
      const detail = node("p", request.options.detail || "", "dialog-detail");
      detail.id = "app-dialog-description";
      modal.setAttribute("aria-describedby", detail.id);
      const form = node("form");
      const label = node("label", i18n.m("Password"), "field");
      const input = node("input");
      input.type = "password";
      input.id = "dialog-password";
      input.autocomplete = "current-password";
      input.autofocus = true;
      label.htmlFor = input.id;
      label.append(input);
      const actions = node("div", null, "dialog-actions");
      const cancel = button(i18n.m("Cancel"), () => respond({ cancel: true }));
      const connect = node("button", i18n.m("Connect"));
      connect.type = "submit";
      connect.id = "dialog-connect";
      actions.append(cancel, connect);
      form.append(
        label,
        error,
        node(
          "p",
          i18n.m("The password is kept only for this app session."),
          "hint",
        ),
        actions,
      );
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        respond({ password: input.value });
      });
      modal.append(detail, form);
      modal.showModal();
      input.focus();
      return;
    }
    if (request.kind === "confirm") {
      const detail = node("p", request.options.detail || "", "dialog-detail");
      detail.id = "app-dialog-description";
      modal.setAttribute("aria-describedby", detail.id);
      modal.append(detail, error);
      const actions = node("div", null, "dialog-actions");
      request.options.buttons.forEach((label, index) => {
        const control = button(label, () =>
          respond({
            response: index,
            neverShowAgain:
              modal.querySelector("#dialog-never-show")?.checked === true,
          }),
        );
        control.dataset.response = index;
        if (index === (request.options.cancelId ?? 0)) control.autofocus = true;
        actions.append(control);
      });
      if (request.options.binConfirmation) {
        const label = node("label", null, "check-label");
        const never = node("input");
        never.type = "checkbox";
        never.id = "dialog-never-show";
        label.append(never, i18n.node(i18n.m("Never show again")));
        modal.append(label);
      }
      modal.append(actions);
      modal.showModal();
      actions.querySelector("[autofocus]")?.focus();
      return;
    }
  });
})();
