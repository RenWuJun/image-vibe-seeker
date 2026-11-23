(() => {
  const root = document.documentElement;
  let current = "";
  function foreground(hex) {
    const rgb = [1, 3, 5]
      .map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
      .map((value) =>
        value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
      );
    const luminance = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05)
      ? "#000000"
      : "#ffffff";
  }
  function apply(state) {
    if (!state.accentColors) return;
    const signature = JSON.stringify(state.accentColors);
    if (signature === current) return;
    current = signature;
    for (const mode of ["light", "dark"]) {
      const color = state.accentColors[mode];
      root.style.setProperty(`--accent-${mode}`, color);
      root.style.setProperty(`--on-accent-${mode}`, foreground(color));
    }
    window.dispatchEvent(new Event("ivs:appearance-change"));
  }
  window.desktop.onState(apply);
  window.desktop
    .state()
    .then(apply)
    .catch(() => {});
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () =>
    window.dispatchEvent(new Event("ivs:appearance-change")),
  );
})();
