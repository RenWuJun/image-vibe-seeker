// Original, sample-free 30-second score: 112 BPM, syncopated bass, dry chord stabs and playful drum fills.
// Only this source ships; Web Audio synthesizes the stereo buffer locally on demand.
(() => {
  const duration = 30,
    beat = 60 / 112;
  let rendered;
  function render() {
    return (rendered ||= synthesize().catch((error) => {
      rendered = null;
      throw error;
    }));
  }
  async function synthesize() {
    const context = new OfflineAudioContext(2, duration * 22050, 22050);
    const master = context.createGain(),
      compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 15;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.12;
    master.gain.setValueAtTime(0, 0);
    master.gain.linearRampToValueAtTime(0.8, 0.12);
    master.gain.setValueAtTime(0.8, 28.3);
    master.gain.linearRampToValueAtTime(0, 30);
    compressor.connect(master);
    master.connect(context.destination);
    const frequency = (midi) => 440 * 2 ** ((midi - 69) / 12);
    function tone(
      midi,
      time,
      length,
      level,
      type = "triangle",
      pan = 0,
      cutoff = 1400,
    ) {
      const voice = context.createOscillator(),
        envelope = context.createGain();
      const filter = context.createBiquadFilter(),
        stereo = context.createStereoPanner();
      voice.type = type;
      voice.frequency.value = frequency(midi);
      filter.type = "lowpass";
      filter.Q.value = 0.7;
      filter.frequency.setValueAtTime(cutoff, time);
      filter.frequency.exponentialRampToValueAtTime(
        cutoff * 0.45,
        time + length,
      );
      envelope.gain.setValueAtTime(0, time);
      envelope.gain.linearRampToValueAtTime(level, time + 0.004);
      envelope.gain.setValueAtTime(level * 0.7, time + length * 0.24);
      envelope.gain.exponentialRampToValueAtTime(0.0001, time + length);
      stereo.pan.value = pan;
      voice.connect(filter);
      filter.connect(envelope);
      envelope.connect(stereo);
      stereo.connect(compressor);
      voice.start(time);
      voice.stop(Math.min(duration, time + length + 0.01));
    }
    const noise = context.createBuffer(1, 6615, 22050);
    let seed = 808;
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      samples[i] = seed / 2147483648 - 1;
    }
    function percussion(
      time,
      length,
      level,
      frequency,
      pan = 0,
      highpass = false,
    ) {
      const source = context.createBufferSource(),
        filter = context.createBiquadFilter();
      const gain = context.createGain(),
        stereo = context.createStereoPanner();
      source.buffer = noise;
      filter.type = highpass ? "highpass" : "bandpass";
      filter.frequency.value = frequency;
      filter.Q.value = 0.8;
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(level, time + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
      stereo.pan.value = pan;
      source.connect(filter);
      filter.connect(gain);
      gain.connect(stereo);
      stereo.connect(compressor);
      source.start(time);
      source.stop(Math.min(duration, time + length + 0.01));
    }
    function kick(time, strength = 1) {
      const voice = context.createOscillator(),
        gain = context.createGain();
      voice.frequency.setValueAtTime(125, time);
      voice.frequency.exponentialRampToValueAtTime(46, time + 0.08);
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(0.35 * strength, time + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.23);
      voice.connect(gain);
      gain.connect(compressor);
      voice.start(time);
      voice.stop(Math.min(duration, time + 0.25));
      percussion(time, 0.018, 0.028 * strength, 2600);
    }
    function snare(time, strength = 1) {
      percussion(time, 0.115, 0.21 * strength, 2200, -0.08);
      percussion(time + 0.009, 0.055, 0.09 * strength, 4100, 0.08);
      tone(54, time, 0.075, 0.075 * strength, "sine", 0, 1200);
    }
    const bass = [
      [
        [0, 0, 1, 1.6],
        [3, 0, 0.6, 0.7],
        [6, 7, 0.85, 1.1],
        [8, 12, 0.9, 1.5],
        [11, 10, 0.65, 0.8],
        [14, 7, 0.8, 1],
      ],
      [
        [0, 0, 1, 2],
        [5, 12, 0.8, 0.9],
        [7, 10, 0.7, 0.8],
        [10, 7, 0.85, 1.3],
        [13, 3, 0.65, 0.7],
        [15, -1, 0.7, 0.6],
      ],
      [
        [0, 0, 1, 1.5],
        [2, 7, 0.6, 0.8],
        [6, 12, 0.85, 1.2],
        [9, 10, 0.7, 0.8],
        [12, 7, 0.8, 1.1],
        [15, 2, 0.65, 0.6],
      ],
      [
        [0, 0, 1, 2],
        [5, 7, 0.8, 1.2],
        [8, 12, 0.9, 1.5],
        [11, 10, 0.65, 0.7],
        [14, 1, 0.75, 0.7],
        [15, -1, 0.6, 0.6],
      ],
    ];
    const kicks = [
      [0, 6, 10],
      [0, 3, 8, 14],
      [0, 7, 10, 14],
      [0, 6, 9],
    ];
    // Fourteen bars fit 30 seconds exactly. Swung sixteenths, rests and changing
    // accents give a dry, comic funk groove rather than a nursery-like melody.
    for (let bar = 0; bar < 14; bar++) {
      const start = bar * 4 * beat,
        root = [36, 36, 41, 43][bar % 4];
      const intro = bar < 2,
        breakBar = bar === 5 || bar === 10,
        ending = bar >= 12;
      const at = (step) => start + (step * beat) / 4 + (step % 2 ? 0.018 : 0);
      const allowed = (step) =>
        !(breakBar && step >= 8 && step < 14) && !(bar === 13 && step > 8);
      for (const [step, interval, velocity, length] of bass[bar % 4]) {
        if (!allowed(step) || (intro && step === 11)) continue;
        const time = at(step);
        tone(
          root + interval,
          time,
          (length * beat) / 4 + 0.045,
          0.18 * velocity,
          "triangle",
          0,
          650,
        );
        tone(
          root + interval,
          time,
          (length * beat) / 4 + 0.04,
          0.07 * velocity,
          "sine",
          0,
          500,
        );
      }
      for (const step of kicks[bar % 4])
        if (allowed(step)) kick(at(step), step === 0 ? 1 : 0.78);
      for (const step of [4, 12])
        if (allowed(step)) snare(at(step), intro ? 0.7 : 1);
      if (bar % 2 && !intro && !ending) snare(at(11), 0.22);
      for (let step = 0; step < 16; step += 2) {
        if (!allowed(step) || (intro && step % 4)) continue;
        const open = step === 14 && bar % 2 === 1;
        percussion(
          at(step),
          open ? 0.16 : 0.035,
          step % 4 ? 0.065 : 0.035,
          6200,
          0.25,
          true,
        );
      }
      // Offbeat mid-register chord punches answer the bass, with space between.
      const steps = intro
        ? [6]
        : ending
          ? [0, 6, 10]
          : [
              [3, 10],
              [6, 14],
              [2, 11],
              [7, 14],
            ][bar % 4];
      for (const step of steps) {
        if (!allowed(step)) continue;
        const chord = [0, bar % 4 < 2 ? 3 : 4, 10, 14];
        for (const [n, interval] of chord.entries())
          tone(
            root + 24 + interval,
            at(step) + n * 0.003,
            step === 14 ? 0.11 : 0.18,
            0.034,
            "sawtooth",
            n % 2 ? 0.24 : -0.24,
            1500,
          );
      }
      // Small syncopated pickups at section boundaries, never a continuous roll.
      if ([3, 7, 11].includes(bar)) {
        for (const [n, step] of [13, 14, 15, 15.5].entries()) {
          percussion(
            at(step),
            0.04,
            0.07 + n * 0.018,
            1200 + n * 420,
            n % 2 ? 0.3 : -0.3,
          );
          if (n % 2) snare(at(step), 0.32 + n * 0.1);
        }
      }
      if (breakBar) {
        snare(at(14), 0.45);
        kick(at(15), 0.65);
      }
    }
    // Keep the visual bell cue in the same volume-controlled mix, quietly.
    tone(76, 4.7, 0.18, 0.045, "sine");
    tone(81, 4.82, 0.25, 0.035, "sine");
    const buffer = await context.startRendering();
    // Leave headroom while giving the groove a useful volume-slider range.
    let peak = 0;
    for (let channel = 0; channel < 2; channel++)
      for (const sample of buffer.getChannelData(channel))
        peak = Math.max(peak, Math.abs(sample));
    if (peak > 0)
      for (let channel = 0; channel < 2; channel++) {
        const data = buffer.getChannelData(channel),
          gain = 0.72 / peak;
        for (let i = 0; i < data.length; i++) data[i] *= gain;
      }
    return buffer;
  }
  function create() {
    let context,
      master,
      source,
      transport,
      buffer,
      pending,
      disposed = false;
    let anchor = 0,
      offset = 0,
      volume = 0.35,
      muted = false;
    try {
      const saved = JSON.parse(localStorage.getItem("ivs.promo-audio"));
      if (Number.isFinite(saved?.volume))
        volume = Math.max(0, Math.min(1, saved.volume));
      muted = saved?.muted === true;
    } catch {
      /* Preferences are optional. */
    }
    function stop() {
      if (source) {
        transport.gain.cancelScheduledValues(context.currentTime);
        transport.gain.setTargetAtTime(0, context.currentTime, 0.003);
        source.stop(context.currentTime + 0.02);
        source = null;
      }
    }
    function unlock() {
      if (disposed) return;
      try {
        if (!context) {
          context = new AudioContext();
          master = context.createGain();
          master.gain.value = muted ? 0 : volume;
          master.connect(context.destination);
        }
        if (context.state === "suspended") context.resume().catch(() => {});
        pending ||= render()
          .then((result) => {
            if (!disposed) buffer = result;
          })
          .catch(() => {
            pending = null;
          });
      } catch {
        /* Film playback still works when audio is unavailable. */
      }
    }
    function update(position, playing) {
      if (disposed) return;
      if (!playing || position >= duration) {
        stop();
        return;
      }
      if (!context) unlock();
      if (!buffer || context?.state !== "running") return;
      if (
        source &&
        Math.abs(position - (offset + context.currentTime - anchor)) < 0.15
      )
        return;
      stop();
      source = context.createBufferSource();
      source.buffer = buffer;
      transport = context.createGain();
      transport.gain.setValueAtTime(0, context.currentTime);
      transport.gain.linearRampToValueAtTime(1, context.currentTime + 0.008);
      source.connect(transport);
      transport.connect(master);
      const voice = source,
        gain = transport;
      voice.onended = () => {
        voice.disconnect();
        gain.disconnect();
      };
      offset = Math.max(0, position);
      anchor = context.currentTime;
      source.start(0, offset);
    }
    function setVolume(value, mute = muted) {
      volume = Math.max(0, Math.min(1, Number(value) || 0));
      muted = !!mute;
      if (master)
        master.gain.setTargetAtTime(
          muted ? 0 : volume,
          context.currentTime,
          0.015,
        );
      try {
        localStorage.setItem(
          "ivs.promo-audio",
          JSON.stringify({ volume, muted }),
        );
      } catch {}
    }
    return {
      unlock,
      update,
      setVolume,
      get state() {
        return { volume, muted, playing: !!source };
      },
      dispose() {
        disposed = true;
        stop();
        buffer = null;
        context?.close().catch(() => {});
      },
    };
  }
  window.PromoMusic = Object.freeze({ create, render });
})();
