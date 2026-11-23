const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
module.exports = async ({ js, click, wait }) => {
  assert.ok(
    fs.statSync(path.join(__dirname, "../src/promo-music.js")).size < 100000,
    "Synth source stays below 100 KB",
  );
  const levels = await js(`(async()=>{
    const b=await PromoMusic.render(),l=b.getChannelData(0),r=b.getChannelData(1);
    let peak=0,energy=0,difference=0,tail=0;
    for(let i=0;i<l.length;i++) {peak=Math.max(peak,Math.abs(l[i]),Math.abs(r[i]));energy+=l[i]*l[i];difference+=Math.abs(l[i]-r[i]);if(i>l.length-100)tail=Math.max(tail,Math.abs(l[i]));}
    return {duration:b.duration,channels:b.numberOfChannels,peak,rms:Math.sqrt(energy/l.length),difference,tail};
  })()`);
  assert.equal(levels.duration, 30);
  assert.equal(levels.channels, 2);
  assert.ok(
    levels.peak > 0.01 && levels.peak < 1,
    "Synthesized music is non-silent and does not clip",
  );
  assert.ok(
    levels.rms > 0.005 && levels.difference > 1 && levels.tail < 0.001,
    "Stereo soundtrack fades to silence",
  );
  assert.equal(
    await js("document.getElementById('promos-volume').value"),
    "35",
  );
  await js(
    "document.getElementById('promos-volume').value='22';document.getElementById('promos-volume').dispatchEvent(new Event('input'))",
  );
  await click("promos-mute");
  assert.deepEqual(
    await js("JSON.parse(localStorage.getItem('ivs.promo-audio'))"),
    { volume: 0.22, muted: true },
  );
  assert.equal(
    await js(
      "document.getElementById('promos-mute').getAttribute('aria-pressed')",
    ),
    "true",
  );
  await click("promos-mute");
  assert.equal(
    await js("document.getElementById('promos-volume').value"),
    "22",
    "Unmute retains volume",
  );
  await click("promos-play");
  await wait(
    "document.querySelector('.promos-page').dataset.musicPlaying==='true'",
  );
  await click("promos-play");
  assert.equal(
    await js("document.querySelector('.promos-page').dataset.musicPlaying"),
    "false",
    "Pause stops soundtrack",
  );
  await js(
    "document.getElementById('promos-volume').value='0';document.getElementById('promos-volume').dispatchEvent(new Event('input'))",
  );
  assert.equal(
    await js(
      "document.getElementById('promos-mute').getAttribute('aria-pressed')",
    ),
    "true",
  );
  await click("promos-mute");
  assert.equal(
    await js("document.getElementById('promos-volume').value"),
    "35",
    "Speaker restores an audible volume from zero",
  );
  const restored = await js(
    "(()=>{const m=PromoMusic.create(),s=m.state;m.dispose();return s})()",
  );
  assert.deepEqual(restored, { volume: 0.35, muted: false, playing: false });
  console.log(
    "Procedural music: <100KB source, stereo render, non-clipping levels, silent ending, volume/mute, persistence, and play/pause passed",
    JSON.stringify(levels),
  );
};
