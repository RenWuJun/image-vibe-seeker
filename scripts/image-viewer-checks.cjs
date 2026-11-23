// Runs inside the real desktop walkthrough with disposable library images.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
module.exports = async function checkImageViewer(contents, waitFor) {
  const js = (source) => contents.executeJavaScript(source);
  const frame = ".workflow-card .workflow-preview-frame";
  assert.equal(
    await js(
      `document.querySelectorAll('.workflow-card').length === document.querySelectorAll('.workflow-card .image-expand').length`,
    ),
    true,
  );
  assert.equal(
    await js(
      `document.querySelector('${frame} .image-expand').closest('button').className`,
    ),
    "image-expand",
  );
  assert.ok(
    await js(
      `Math.abs(document.querySelector('${frame} .image-expand').getBoundingClientRect().width-15)<0.1`,
    ),
  );
  await js(`document.querySelector('${frame} .image-expand').click()`);
  await waitFor(
    `document.querySelector('#image-viewer')?.dataset.zoom === '100'`,
  );
  assert.equal(
    await js(`document.getElementById('image-detail-page').hidden`),
    true,
    "Viewer does not navigate to details",
  );
  assert.equal(
    await js(`document.querySelectorAll('.workflow-card.selected').length`),
    1,
    "Viewer preserves selection",
  );
  assert.ok(
    await js(`(() => {
    const d=document.querySelector('#image-viewer'), s=d.querySelector('.image-viewer-stage'), i=d.querySelector('img'), r=i.getBoundingClientRect(), v=s.getBoundingClientRect();
    return getComputedStyle(d).backgroundColor==='rgb(0, 0, 0)' && Math.abs(v.width-innerWidth)<2 && Math.abs(v.height-innerHeight)<2 && r.width<=v.width+1 && r.height<=v.height+1 && (Math.abs(r.width-v.width)<2 || Math.abs(r.height-v.height)<2) && Math.abs(r.width/r.height-i.naturalWidth/i.naturalHeight)<0.01;
  })()`),
    "Black viewer fills the window and fits the uncropped image",
  );
  const natural = await js(
    `(()=>{const i=document.querySelector('#image-viewer img');return [i.naturalWidth,i.naturalHeight]})()`,
  );
  assert.deepEqual(
    natural,
    [120, 60],
    "Viewer loads original image dimensions",
  );
  await js(
    `document.querySelector('.image-viewer-stage').dispatchEvent(new WheelEvent('wheel',{deltaY:-80,clientX:innerWidth/2,clientY:innerHeight/2,bubbles:true,cancelable:true}))`,
  );
  assert.equal(
    await js(`document.querySelector('#image-viewer').dataset.zoom`),
    "110",
  );
  await js(
    `document.querySelector('.image-viewer-stage').dispatchEvent(new WheelEvent('wheel',{deltaY:1,clientX:innerWidth/2,clientY:innerHeight/2,bubbles:true,cancelable:true}))`,
  );
  assert.equal(
    await js(`document.querySelector('#image-viewer').dataset.zoom`),
    "100",
  );
  await js(
    `for(let i=0;i<20;i++) document.querySelector('[aria-label="Zoom in"]').click()`,
  );
  assert.equal(
    await js(`document.querySelector('#image-viewer').dataset.zoom`),
    "300",
  );
  const center = await js(
    `({x:Math.round(innerWidth/2),y:Math.round(innerHeight/2)})`,
  );
  const factor = contents.getZoomFactor();
  const x = Math.round(center.x * factor),
    y = Math.round(center.y * factor);
  contents.sendInputEvent({ type: "mouseMove", x, y });
  contents.sendInputEvent({
    type: "mouseDown",
    button: "left",
    clickCount: 1,
    x,
    y,
  });
  contents.sendInputEvent({
    type: "mouseMove",
    x: x + 60,
    y: y + 40,
    modifiers: ["leftButtonDown"],
  });
  contents.sendInputEvent({
    type: "mouseUp",
    button: "left",
    clickCount: 1,
    x: x + 60,
    y: y + 40,
  });
  await waitFor(
    `Number(document.querySelector('#image-viewer').dataset.panX)>0`,
  );
  assert.ok(
    await js(`Number(document.querySelector('#image-viewer').dataset.panY)>0`),
    "Left drag pans both axes when zoomed",
  );
  for (const clickCount of [1, 2]) {
    contents.sendInputEvent({
      type: "mouseDown",
      button: "left",
      clickCount,
      x,
      y,
    });
    contents.sendInputEvent({
      type: "mouseUp",
      button: "left",
      clickCount,
      x,
      y,
    });
  }
  await waitFor(
    `document.querySelector('#image-viewer')?.dataset.zoom==='100'`,
  );
  assert.deepEqual(
    await js(`({...document.querySelector('#image-viewer').dataset})`),
    { zoom: "100", panX: "0", panY: "0" },
  );
  await fs.writeFile(
    path.join(os.tmpdir(), "ivs-image-viewer.png"),
    (await contents.capturePage()).toPNG(),
  );
  contents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  contents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await waitFor(`!document.querySelector('#image-viewer')`);
  assert.equal(
    await js(`document.activeElement.matches('${frame} .image-expand')`),
    true,
    "Escape restores icon focus",
  );
  await js(`document.querySelector('${frame} .image-expand').click()`);
  await waitFor(
    `document.querySelector('#image-viewer')?.dataset.zoom==='100'`,
  );
  const blankY = Math.round((await js("innerHeight-10")) * factor);
  contents.sendInputEvent({ type: "mouseMove", x, y: blankY });
  contents.sendInputEvent({
    type: "mouseDown",
    button: "left",
    clickCount: 1,
    x,
    y: blankY,
  });
  contents.sendInputEvent({
    type: "mouseMove",
    x: x + 50,
    y: blankY,
    modifiers: ["leftButtonDown"],
  });
  contents.sendInputEvent({
    type: "mouseUp",
    button: "left",
    clickCount: 1,
    x: x + 50,
    y: blankY,
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(
    await js(`!!document.querySelector('#image-viewer')`),
    true,
    "Dragging in blank space does not close the viewer",
  );
  contents.sendInputEvent({
    type: "mouseDown",
    button: "left",
    clickCount: 1,
    x,
    y: blankY,
  });
  contents.sendInputEvent({
    type: "mouseUp",
    button: "left",
    clickCount: 1,
    x,
    y: blankY,
  });
  await waitFor(`!document.querySelector('#image-viewer')`);
  await js(
    `window.ImageViewer.open({load:()=>Promise.reject(new Error('missing fixture'))})`,
  );
  await waitFor(
    `document.querySelector('.image-viewer-status')?.textContent==='Could not load image.'`,
  );
  await js(
    `document.querySelector('[aria-label="Close image viewer"]').click()`,
  );
  await js(
    `window.ImageViewer.open({load:()=>new Promise(resolve=>window.resolveViewerFixture=resolve)});document.querySelector('[aria-label="Close image viewer"]').click();window.resolveViewerFixture('data:image/png;base64,');delete window.resolveViewerFixture`,
  );
  assert.equal(
    await js(`!!document.querySelector('#image-viewer')`),
    false,
    "Closing while loading does not reopen the viewer",
  );
  console.log(
    "Image viewer: full-resolution fit, 10% wheel zoom, drag, double-click fit, blank-click exit, drag-without-exit, Escape/focus, error, and pending-close checks passed",
  );
};
