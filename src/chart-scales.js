(function (root) {
  function ticks(min, max, target = 6, integer = false) {
    const span = max - min;
    if (!Number.isFinite(span) || span <= 0) return { step: 1, values: [0, 1] };
    const raw = span / Math.max(1, Math.min(12, target));
    const magnitude = 10 ** Math.floor(Math.log10(raw));
    const multiple =
      [1, 2, 2.5, 5, 10].find(
        (value) =>
          value * magnitude >= raw &&
          (!integer || Number.isInteger(value * magnitude)),
      ) || 10;
    const step = Math.max(integer ? 1 : Number.MIN_VALUE, multiple * magnitude);
    const start = Math.ceil(min / step - 1e-9);
    const end = Math.floor(max / step + 1e-9);
    const values = [];
    for (let i = start; i <= end && values.length < 30; i++)
      values.push(Number((i * step).toPrecision(12)));
    return { step, values };
  }
  function format(value, step, locale = "en") {
    const digits = Math.max(0, Math.min(10, -Math.floor(Math.log10(step)) + 1));
    if (Math.abs(value) >= 1e6) return value.toExponential(2);
    return Number(value.toFixed(digits)).toLocaleString(locale, {
      maximumFractionDigits: digits,
    });
  }
  function fitX(values) {
    let min = Infinity,
      max = -Infinity;
    for (const value of values)
      if (Number.isFinite(value) && value >= 0 && value <= 2) {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    if (!Number.isFinite(min)) return [0, 2];
    const padding = Math.max(
      0.000001,
      (max - min) * 0.05,
      min === max ? 0.05 : 0,
    );
    return [Math.max(0, min - padding), Math.min(2, max + padding)];
  }
  function zoomX(range, anchor, factor) {
    const fraction = Math.max(0, Math.min(1, anchor));
    const span = Math.max(
      0.000001,
      Math.min(2, (range[1] - range[0]) * factor),
    );
    const value = range[0] + fraction * (range[1] - range[0]);
    const min = Math.max(0, Math.min(2 - span, value - fraction * span));
    return [min, min + span];
  }
  function panX(range, shift) {
    const span = range[1] - range[0];
    const min = Math.max(0, Math.min(2 - span, range[0] + shift));
    return [min, min + span];
  }
  const api = { ticks, format, fitX, zoomX, panX };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ChartScales = api;
})(globalThis);
