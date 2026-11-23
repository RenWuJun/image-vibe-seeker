/* Quiet app-owned chimes, identical across platforms; no OS sound or network asset. */
(() => {
  const notes = {
    start: [[523, 0, .10], [659, .10, .14]],
    complete: [[659, 0, .10], [880, .12, .20]],
    failure: [[330, 0, .16], [247, .18, .22]],
    warning: [[440, 0, .12], [392, .16, .18]],
  };
  let context, enabled = true, nextTime = 0;
  const playing = new Set();
  async function unlock() {
    if (!enabled) return;
    try {
      context ||= new AudioContext();
      if (context.state === "suspended") await context.resume();
    } catch { /* Audio output is optional; task feedback remains visible. */ }
  }
  function setEnabled(value) {
    enabled = value !== false;
    if (!enabled) {
      for (const oscillator of playing) { try { oscillator.stop(); } catch {} }
      nextTime = 0;
    }
  }
  async function play(kind) {
    if (!enabled || !notes[kind]) return;
    const requested = performance.now();
    await unlock();
    if (!enabled || context?.state !== "running" || performance.now() - requested > 500) return;
    const start = Math.max(context.currentTime, nextTime);
    // Avoid a backlog if many notifications arrive together.
    if (start - context.currentTime > 1) return;
    for (const [frequency, offset, duration] of notes[kind]) {
      const oscillator = context.createOscillator(), gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      const time = start + offset;
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(.045, time + .012);
      gain.gain.exponentialRampToValueAtTime(.001, time + duration);
      oscillator.connect(gain); gain.connect(context.destination);
      playing.add(oscillator);
      oscillator.onended = () => { playing.delete(oscillator); oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(time); oscillator.stop(time + duration + .02);
      nextTime = time + duration + .05;
    }
  }
  window.notificationSounds = {play, setEnabled};
  window.addEventListener("pointerdown", unlock, {capture:true});
  window.addEventListener("keydown", unlock, {capture:true});
})();
