// One read-only, in-window viewer for every image presentation.
(() => {
  let active = null;
  function button(doc = document, translator = window.i18n) {
    const control = doc.createElement("button");
    control.type = "button";
    control.className = "image-expand";
    translator.attr(control, "aria-label", translator.m("Open image viewer"));
    translator.attr(control, "title", translator.m("Open image viewer"));
    control.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/></svg>';
    return control;
  }
  function attach(host, image, load) {
    host.classList.add("image-viewer-host");
    const control = button();
    control.addEventListener("click", (event) => {
      event.stopPropagation();
      open({ name: image.alt, load, trigger: control });
    });
    host.append(control);
    return control;
  }
  function open({ name = "", load, trigger = document.activeElement }) {
    active?.();
    const events = new AbortController();
    const options = { signal: events.signal };
    const dialog = document.createElement("dialog");
    dialog.className = "image-viewer";
    dialog.id = "image-viewer";
    i18n.attr(dialog, "aria-label", i18n.m("Image viewer"));
    const stage = document.createElement("div");
    stage.className = "image-viewer-stage";
    const image = document.createElement("img");
    image.alt = name;
    image.draggable = false;
    image.hidden = true;
    const status = document.createElement("p");
    status.className = "image-viewer-status";
    status.setAttribute("role", "status");
    i18n.text(status, i18n.m("Loading image…"));
    stage.append(image, status);
    const controls = document.createElement("div");
    controls.className = "image-viewer-controls";
    let closed = false,
      ready = false,
      percent = 100,
      x = 0,
      y = 0,
      drag = null,
      gesture = null;
    const action = (label, text, handler) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      i18n.attr(b, "aria-label", i18n.m(label));
      i18n.attr(b, "title", i18n.m(label));
      b.addEventListener("click", handler, options);
      controls.append(b);
      return b;
    };
    const close = () => {
      if (closed) return;
      closed = true;
      events.abort();
      resize.disconnect();
      dialog.close();
      dialog.remove();
      image.removeAttribute("src");
      if (active === close) active = null;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
    const fitScale = () =>
      Math.min(
        stage.clientWidth / image.naturalWidth,
        stage.clientHeight / image.naturalHeight,
      );
    function paint() {
      if (!ready || closed) return;
      const scale = (fitScale() * percent) / 100;
      const boundX = Math.max(
        0,
        (image.naturalWidth * scale - stage.clientWidth) / 2,
      );
      const boundY = Math.max(
        0,
        (image.naturalHeight * scale - stage.clientHeight) / 2,
      );
      x = Math.max(-boundX, Math.min(boundX, x));
      y = Math.max(-boundY, Math.min(boundY, y));
      image.style.width = image.naturalWidth * scale + "px";
      image.style.height = image.naturalHeight * scale + "px";
      image.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
      dialog.dataset.zoom = String(percent);
      dialog.dataset.panX = String(x);
      dialog.dataset.panY = String(y);
      zoom.textContent = i18n.number(percent) + "%";
      minus.disabled = percent === 10;
      plus.disabled = percent === 1000;
    }
    function zoomBy(step, point = { x: 0, y: 0 }) {
      if (!ready) return;
      const next = Math.max(10, Math.min(1000, percent + step));
      const ratio = next / percent;
      x = point.x - (point.x - x) * ratio;
      y = point.y - (point.y - y) * ratio;
      percent = next;
      drag = null;
      gesture = null;
      stage.classList.remove("dragging");
      paint();
    }
    const minus = action("Zoom out", "−", () => zoomBy(-10));
    const zoom = document.createElement("output");
    zoom.textContent = "100%";
    controls.append(zoom);
    const plus = action("Zoom in", "+", () => zoomBy(10));
    const fit = action("Fit image to window", "", () => {
      percent = 100;
      x = y = 0;
      paint();
    });
    i18n.text(fit, i18n.m("Fit"));
    const dismiss = action("Close image viewer", "×", close);
    minus.disabled = plus.disabled = fit.disabled = true;
    dialog.append(stage, controls);
    document.body.append(dialog);
    active = close;
    const resize = new ResizeObserver(paint);
    resize.observe(stage);
    const point = (event) => {
      const rect = stage.getBoundingClientRect();
      return {
        x:
          ((event.clientX - rect.left) * stage.clientWidth) / rect.width -
          stage.clientWidth / 2,
        y:
          ((event.clientY - rect.top) * stage.clientHeight) / rect.height -
          stage.clientHeight / 2,
      };
    };
    const overImage = (event) => {
      if (!ready) return false;
      const rect = image.getBoundingClientRect();
      return (
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
      );
    };
    stage.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const delta = event.deltaY || event.deltaX;
        if (delta) zoomBy(delta < 0 ? 10 : -10, point(event));
      },
      { ...options, passive: false },
    );
    stage.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0) return;
        gesture = {
          x: event.clientX,
          y: event.clientY,
          blank: !overImage(event),
          moved: false,
        };
        if (!ready) return;
        event.preventDefault();
        drag = { ...point(event), panX: x, panY: y, id: event.pointerId };
        stage.setPointerCapture(event.pointerId);
        stage.classList.add("dragging");
      },
      options,
    );
    stage.addEventListener(
      "pointermove",
      (event) => {
        if (
          gesture &&
          Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 4
        )
          gesture.moved = true;
        if (!drag || drag.id !== event.pointerId) return;
        const p = point(event);
        x = drag.panX + p.x - drag.x;
        y = drag.panY + p.y - drag.y;
        paint();
      },
      options,
    );
    const endDrag = () => {
      drag = null;
      stage.classList.remove("dragging");
    };
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
      stage.addEventListener(type, endDrag, options);
    stage.addEventListener(
      "pointercancel",
      () => {
        gesture = null;
      },
      options,
    );
    stage.addEventListener(
      "click",
      (event) => {
        const dismiss =
          event.button === 0 &&
          gesture?.blank &&
          !gesture.moved &&
          !overImage(event);
        gesture = null;
        if (dismiss) close();
      },
      options,
    );
    stage.addEventListener(
      "dblclick",
      (event) => {
        if (event.button === 0 && overImage(event)) {
          event.preventDefault();
          fit.click();
        }
      },
      options,
    );
    dialog.addEventListener(
      "cancel",
      (event) => {
        event.preventDefault();
        close();
      },
      options,
    );
    dialog.addEventListener("close", close, options);
    dialog.addEventListener(
      "keydown",
      (event) => {
        if (["+", "=", "-", "0"].includes(event.key)) {
          event.preventDefault();
          if (event.key === "0") fit.click();
          else zoomBy(event.key === "-" ? -10 : 10);
        }
      },
      options,
    );
    window.addEventListener("app:view", close, options);
    window.addEventListener("workspace:page", close, options);
    window.addEventListener("ivs:language-change", paint, options);
    dialog.showModal();
    dismiss.focus();
    (async () => {
      try {
        const source = await load();
        if (closed) return;
        if (!source) throw new Error("Could not load image.");
        image.src = source;
        await image.decode();
        if (closed) return;
        ready = true;
        image.hidden = false;
        status.hidden = true;
        fit.disabled = false;
        paint();
      } catch {
        if (!closed) i18n.text(status, i18n.m("Could not load image."));
      }
    })();
  }
  window.ImageViewer = Object.freeze({ button, attach, open });
})();
