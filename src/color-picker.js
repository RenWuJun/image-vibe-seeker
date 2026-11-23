(() => {
  const hexToHSV = (hex) => {
    const [r, g, b] = [1, 3, 5].map(
      (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
    );
    const max = Math.max(r, g, b),
      min = Math.min(r, g, b),
      d = max - min;
    let h = 0;
    if (d)
      h =
        (max === r
          ? (g - b) / d + (g < b ? 6 : 0)
          : max === g
            ? (b - r) / d + 2
            : (r - g) / d + 4) * 60;
    return { h, s: max ? d / max : 0, v: max };
  };
  const hsvToHex = ({ h, s, v }) => {
    const c = v * s,
      x = c * (1 - Math.abs(((h / 60) % 2) - 1)),
      m = v - c;
    const [r, g, b] =
      h < 60
        ? [c, x, 0]
        : h < 120
          ? [x, c, 0]
          : h < 180
            ? [0, c, x]
            : h < 240
              ? [0, x, c]
              : h < 300
                ? [x, 0, c]
                : [c, 0, x];
    return (
      "#" +
      [r, g, b]
        .map((n) =>
          Math.round((n + m) * 255)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")
    );
  };
  window.createAccentPicker = (mode, value, onChange) => {
    const node = (tag, cls) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      return e;
    };
    const group = node("div", "accent-setting");
    const label = node("label");
    i18n.text(
      label,
      mode === "light"
        ? i18n.m("Light-mode accent")
        : i18n.m("Dark-mode accent"),
    );
    const row = node("div", "accent-entry");
    const block = node("button", "accent-preview");
    block.type = "button";
    block.id = `accent-picker-${mode}`;
    i18n.attr(
      block,
      "aria-label",
      mode === "light"
        ? i18n.m("Choose light-mode accent color")
        : i18n.m("Choose dark-mode accent color"),
    );
    block.setAttribute("aria-expanded", "false");
    const input = node("input");
    input.type = "text";
    input.id = `interface-accent-${mode}`;
    input.value = value;
    input.maxLength = 7;
    input.spellcheck = false;
    label.htmlFor = input.id;
    const panel = node("div", "accent-picker");
    panel.id = `accent-panel-${mode}`;
    panel.hidden = true;
    block.setAttribute("aria-controls", panel.id);
    const pad = node("div", "accent-color-pad");
    pad.tabIndex = 0;
    pad.setAttribute("role", "group");
    i18n.attr(
      pad,
      "aria-label",
      i18n.m(
        "Saturation and brightness: left/right adjusts saturation; up/down adjusts brightness",
      ),
    );
    const marker = node("span", "accent-color-marker");
    marker.setAttribute("aria-hidden", "true");
    pad.append(marker);
    const hueLabel = node("label");
    i18n.text(hueLabel, i18n.m("Hue"));
    const hue = node("input");
    hue.type = "range";
    hue.min = 0;
    hue.max = 359;
    hue.step = 1;
    hue.id = `accent-hue-${mode}`;
    hueLabel.htmlFor = hue.id;
    const readout = node("p", "hint");
    readout.setAttribute("role", "status");
    panel.append(pad, hueLabel, hue, readout);
    row.append(block, input);
    group.append(label, row, panel);
    let hsv = hexToHSV(value),
      drag = null;
    function paint() {
      value = hsvToHex(hsv);
      input.value = value;
      input.setAttribute("aria-invalid", "false");
      block.style.background = value;
      pad.style.setProperty("--picker-hue", `hsl(${hsv.h} 100% 50%)`);
      marker.style.left = `${hsv.s * 100}%`;
      marker.style.top = `${(1 - hsv.v) * 100}%`;
      hue.value = hsv.h;
      i18n.text(
        readout,
        i18n.m("Saturation {0}% · Brightness {1}%", {
          0: Math.round(hsv.s * 100),
          1: Math.round(hsv.v * 100),
        }),
      );
    }
    const save = () => onChange(value);
    block.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      block.setAttribute("aria-expanded", String(!panel.hidden));
      if (!panel.hidden) pad.focus();
    });
    panel.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        panel.hidden = true;
        block.setAttribute("aria-expanded", "false");
        block.focus();
        event.stopPropagation();
      }
    });
    input.addEventListener("input", () => {
      const valid = /^#[0-9a-f]{6}$/i.test(input.value);
      input.setAttribute("aria-invalid", String(!valid));
      if (valid) {
        hsv = hexToHSV(input.value);
        paint();
        save();
      }
    });
    hue.addEventListener("input", () => {
      hsv.h = Number(hue.value);
      paint();
    });
    hue.addEventListener("change", save);
    function move(event) {
      const r = pad.getBoundingClientRect();
      hsv.s = Math.max(0, Math.min(1, (event.clientX - r.left) / r.width));
      hsv.v = 1 - Math.max(0, Math.min(1, (event.clientY - r.top) / r.height));
      paint();
    }
    pad.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      drag = { id: event.pointerId, start: { ...hsv } };
      pad.setPointerCapture(event.pointerId);
      pad.focus();
      move(event);
      event.preventDefault();
    });
    pad.addEventListener("pointermove", (event) => {
      if (drag?.id === event.pointerId) move(event);
    });
    function end(event, cancel) {
      if (drag?.id !== event.pointerId) return;
      const previous = drag;
      drag = null;
      if (cancel) {
        hsv = previous.start;
        paint();
      } else save();
      if (pad.hasPointerCapture(event.pointerId))
        pad.releasePointerCapture(event.pointerId);
    }
    pad.addEventListener("pointerup", (event) => end(event, false));
    pad.addEventListener("pointercancel", (event) => end(event, true));
    pad.addEventListener("lostpointercapture", (event) => end(event, true));
    pad.addEventListener("keydown", (event) => {
      if (
        !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
      )
        return;
      event.preventDefault();
      const step = event.shiftKey ? 0.1 : 0.01;
      if (event.key === "ArrowLeft") hsv.s -= step;
      if (event.key === "ArrowRight") hsv.s += step;
      if (event.key === "ArrowUp") hsv.v += step;
      if (event.key === "ArrowDown") hsv.v -= step;
      hsv.s = Math.max(0, Math.min(1, hsv.s));
      hsv.v = Math.max(0, Math.min(1, hsv.v));
      paint();
      save();
    });
    paint();
    return group;
  };
})();
