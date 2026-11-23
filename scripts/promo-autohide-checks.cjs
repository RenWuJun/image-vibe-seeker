const assert = require("node:assert/strict");
module.exports = async ({ web, js, click, wait }) => {
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const visible = () =>
    js(
      "document.querySelector('.promos-player').classList.contains('fullscreen-controls-visible')",
    );
  web.sendInputEvent({ type: "mouseMove", x: 120, y: 100 });
  await delay(3800);
  assert.equal(
    await visible(),
    true,
    "Controls remain visible before five seconds",
  );
  web.sendInputEvent({ type: "mouseMove", x: 140, y: 100 });
  await delay(1500);
  assert.equal(
    await visible(),
    true,
    "Mouse movement restarts the five-second deadline",
  );
  await delay(3700);
  assert.deepEqual(
    await js(
      `(()=>{const p=document.querySelector('.promos-player'),c=p.querySelector('.promos-controls');return {visible:p.classList.contains('fullscreen-controls-visible'),cursor:getComputedStyle(p).cursor,inert:c.inert,playing:document.querySelector('.promos-page').dataset.playing}})()`,
    ),
    { visible: false, cursor: "none", inert: true, playing: "true" },
    "Five idle seconds hide controls and cursor while the film continues",
  );
  web.sendInputEvent({ type: "mouseMove", x: 160, y: 100 });
  await wait(
    "document.querySelector('.promos-player').classList.contains('fullscreen-controls-visible')",
  );
  await click("promos-play");
  await delay(5200);
  assert.equal(await visible(), true, "Paused controls do not auto-hide");
  await click("promos-play");
  await delay(1400);
  web.sendInputEvent({ type: "mouseMove", x: 180, y: 100 });
  await wait(
    "document.querySelector('.promos-player').classList.contains('fullscreen-controls-visible')",
  );
  const point = await js(
    "(()=>{const r=document.getElementById('promos-volume').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()",
  );
  const x = Math.round(point.x * web.getZoomFactor()),
    y = Math.round(point.y * web.getZoomFactor());
  web.sendInputEvent({ type: "mouseMove", x, y });
  web.sendInputEvent({
    type: "mouseDown",
    button: "left",
    clickCount: 1,
    x,
    y,
  });
  await delay(5200);
  assert.equal(
    await visible(),
    true,
    "Holding a slider keeps controls visible beyond five seconds",
  );
  web.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, x, y });
  console.log(
    "Fullscreen auto-hide: five-second inactivity, movement reset/reveal, paused visibility and held-slider protection passed",
  );
};
