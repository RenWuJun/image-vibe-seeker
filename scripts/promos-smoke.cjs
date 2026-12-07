// Promos is a read-only renderer feature. Never uses live application data.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs/promises"),
  sync = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
const { BackendManager } = require("../src/backend-manager.cjs");
const { UpdateChecker } = require("../src/updates.cjs");
UpdateChecker.prototype.check = async function () {
  return this.snapshot();
};
const root = sync.mkdtempSync(path.join(os.tmpdir(), "ivs-promos-"));
app.setPath("userData", path.join(root, "settings"));
app.getPreferredSystemLanguages = () => ["en-US"];
let invoked = 0;
for (const name of ["setup", "installRuntime", "prepareModel", "embed"])
  BackendManager.prototype[name] = async () => {
    invoked++;
    throw Error("Promos must never perform " + name);
  };
const errors = [];
const timer = setTimeout(() => {
  console.error("Promos walkthrough timed out");
  app.exit(1);
}, 90000);
app.on("web-contents-created", (_, web) => {
  web.setBackgroundThrottling(false);
  web.on("console-message", (event) => {
    if (event.level === "error") {
      errors.push(event.message);
      console.error(event.message);
    }
  });
  web.once("did-finish-load", async () => {
    const js = (code) =>
      web.executeJavaScript(code).catch((e) => {
        throw Error(code + "\n" + e.message);
      });
    const wait = async (code) => {
      for (let i = 0; i < 250; i++) {
        if (await js(code)) return;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw Error("Timeout " + code);
    };
    const click = (id) =>
      js(`document.getElementById(${JSON.stringify(id)}).click()`);
    const page = async (name) => {
      await js(`document.querySelector('[data-route="${name}"]').click()`);
      await js("window.workspaceNavigation.whenIdle()");
    };
    const seek = async (time) => {
      await js(
        `document.getElementById('promos-timeline').value=${time};document.getElementById('promos-timeline').dispatchEvent(new Event('input'))`,
      );
      await js(
        "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))).then(()=>undefined)",
      );
    };
    const checkFilenames = async () => {
      const filenames = await js(`[...document.getElementById('promos-frame').contentDocument.querySelectorAll('#promo-grid .workflow-card')].map(card => {
        const image = card.querySelector('.workflow-preview > :first-child');
        return [card.querySelector('.image-filename').textContent, image.alt || image.getAttribute('aria-label')];
      })`);
      assert.equal(filenames.length, 40);
      for (const [name, accessibleName] of filenames) {
        assert.match(name, /\.(?:png|jpe?g)$/);
        assert.equal(accessibleName, name);
      }
      assert.ok(filenames.some(([name]) => name === "🖌️.png"));
    };
    try {
      await wait(
        "window.setupNavigation?.current()==='welcome' && !document.getElementById('welcome-next').disabled",
      );
      await click("welcome-next");
      await click("setup-play-promo");
      await wait(
        "document.querySelector('#setup-promo-player .promos-page')?.dataset.ready==='true'",
      );
      assert.equal(
        await js(
          "document.querySelector('#setup-promo-player .promos-page').dataset.playing",
        ),
        "true",
      );
      assert.equal(
        await js(
          "!!document.querySelector('#setup-promo-player .promos-title') || !!document.querySelector('#setup-promo-player .hint')",
        ),
        false,
      );
      assert.equal(
        await js("document.getElementById('promos-loop').checked"),
        true,
        "First-time setup defaults to looping",
      );
      assert.equal(await js("window.setupNavigation.current()"), "setup");
      assert.equal(invoked, 0);
      await fs.writeFile(
        path.join(root, "setup-player.png"),
        (await web.capturePage()).toPNG(),
      );
      await js(
        "document.getElementById('setup-promo-player').dispatchEvent(new Event('cancel',{cancelable:true}))",
      );
      assert.equal(
        await js("!!document.getElementById('setup-promo-player')"),
        false,
      );
      await click("setup-play-promo");
      await wait(
        "document.querySelector('#setup-promo-player .promos-page')?.dataset.ready==='true'",
      );
      await checkFilenames();
      const setupOrders = await js(
        "[...document.getElementById('promos-frame').contentDocument.querySelectorAll('.promo-stream')].map(c=>[...c.querySelectorAll('img, .promo-emoji')].map(i=>i.src || i.textContent))",
      );
      await click("promos-close");
      assert.equal(
        await js("!!document.getElementById('setup-promo-player')"),
        false,
        "A reopened player closes even after the previous dialog dispatches its close event",
      );
      await click("setup-skip");
      await wait("window.setupNavigation.current()==='library'");
      await js("window.workspaceNavigation.whenIdle()");
      const before = await js(
        "window.features.state().then(s=>JSON.stringify(s.profiles))",
      );
      await page("Promos");
      await wait(
        "document.querySelector('.promos-page')?.dataset.ready==='true'",
      );
      assert.equal(
        await js("document.querySelector('.promos-page').dataset.playing"),
        "false",
      );
      assert.equal(
        await js(
          "document.getElementById('promos-frame').getAttribute('sandbox')",
        ),
        "allow-same-origin",
      );
      assert.equal(
        await js(
          "typeof document.getElementById('promos-frame').contentWindow.desktop",
        ),
        "undefined",
      );
      await require("./promo-music-checks.cjs")({ js, click, wait });
      await wait(
        "[...document.getElementById('promos-frame').contentDocument.images].every(i=>i.complete&&i.naturalWidth>0)",
      );
      assert.equal(
        await js(
          "[...document.getElementById('promos-frame').contentDocument.images].every(i=>new URL(i.src).pathname.includes('/promo-art/') && i.src.endsWith('.svg'))",
        ),
        true,
        "All image files are original vector art; other samples use native emoji",
      );
      assert.equal(
        await js(
          "new Set([...document.getElementById('promos-frame').contentDocument.images].map(i=>i.src)).size",
        ),
        24,
      );
      await checkFilenames();
      const artItems = await js(
        "[...document.getElementById('promos-frame').contentDocument.querySelectorAll('#promo-grid .workflow-preview > *')].map(i=>i.src || i.textContent)",
      );
      assert.equal(artItems.length, 40);
      assert.equal(
        new Set(artItems).size,
        40,
        "Art grid has no repeated SVGs or emoji",
      );
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.querySelectorAll('#promo-grid .promo-grid-emoji').length",
        ),
        16,
      );
      const artPreview = await js(
        "[...document.getElementById('promos-frame').contentDocument.querySelector('.promo-stream').querySelectorAll('img, .promo-emoji')].map(i=>i.src || i.textContent)",
      );
      assert.deepEqual(
        artPreview,
        artItems.slice(0, 20),
        "Library preview and grid show the same curated Art collection",
      );
      assert.ok(
        artPreview.some((i) => i.endsWith(".svg")) &&
          artPreview.some((i) => !i.endsWith(".svg")),
      );
      assert.deepEqual(
        await js(
          "[...document.getElementById('promos-frame').contentDocument.querySelectorAll('.home-library-name')].map(n=>n.textContent)",
        ),
        ["Art", "Meme", "Food", "Data"],
      );
      assert.deepEqual(
        await js(
          "[...document.getElementById('promos-frame').contentDocument.querySelectorAll('.promo-stream')].slice(1).map(n=>[n.querySelectorAll('img').length,n.querySelectorAll('.promo-emoji').length])",
        ),
        [
          [0, 20],
          [0, 20],
          [0, 20],
        ],
      );
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.querySelectorAll('.home-library-block:not(:first-child) .promo-flying-image.promo-emoji').length",
        ),
        60,
      );
      await seek(0.2);
      const flyIn = await js(
        "document.getElementById('promos-frame').contentDocument.getElementById('promo-setup-motion').style.transform",
      );
      await fs.writeFile(
        path.join(root, "setup-arrival.png"),
        (await web.capturePage()).toPNG(),
      );
      await seek(0.8);
      assert.notEqual(
        await js(
          "document.getElementById('promos-frame').contentDocument.getElementById('promo-setup-motion').style.transform",
        ),
        flyIn,
        "Setup button flies into position before its click",
      );
      const orders = await js(
        "[...document.getElementById('promos-frame').contentDocument.querySelectorAll('.promo-stream')].map(c=>[...c.querySelectorAll('img, .promo-emoji')].map(i=>i.src || i.textContent))",
      );
      assert.equal(
        new Set(orders.map((order) => order.join("|"))).size,
        4,
        "Each library has a distinct order",
      );
      assert.deepEqual(
        orders,
        setupOrders,
        "Setup and Settings show identical content order",
      );
      for (const order of orders)
        assert.equal(
          new Set(order).size,
          20,
          "Each library has 20 different images",
        );

      await seek(12.1);
      const finalCollages = await js(
        `(()=>{const d=document.getElementById('promos-frame').contentDocument;return [...d.querySelectorAll('.promo-stream')].map(stream=>[...stream.children].filter(cell=>cell.style.visibility==='visible' && parseFloat(cell.style.top)>=0 && parseFloat(cell.style.top)<174).sort((a,b)=>parseFloat(a.style.top)-parseFloat(b.style.top)||parseFloat(a.style.left)-parseFloat(b.style.left)).map(cell=>{const image=cell.firstElementChild;return image.tagName==='IMG'?new URL(image.src).pathname.split('/').pop():image.textContent;}));})()`,
      );
      assert.deepEqual(
        finalCollages,
        [
          ["coast.svg", "🎨", "city-night.svg", "📷"],
          ["🤣", "🤯", "🗿", "👀"],
          ["🍕", "🍣", "🍓", "🍩"],
          ["📊", "🧮", "📈", "🔢"],
        ],
        "Final visible quadrants match the curated collage compositions",
      );
      const setup = await js(
        "(()=>{const d=document.getElementById('promos-frame').contentDocument,p=d.querySelector('#promo-setup button'),original=document.getElementById('setup-install');return [p.textContent,d.defaultView.getComputedStyle(p).backgroundColor,getComputedStyle(original).backgroundColor]})()",
      );
      assert.equal(setup[0], "Set up library");
      assert.equal(setup[1], setup[2]);
      await js(
        "document.getElementById('promos-frame').contentDocument.querySelector('#promo-setup button').click()",
      );
      assert.equal(invoked, 0);
      await fs.writeFile(
        path.join(root, "setup.png"),
        (await web.capturePage()).toPNG(),
      );
      const sharp = await js(
        "(()=>{const d=document.getElementById('promos-frame').contentDocument,f=d.querySelector('.promo-film');return {transform:f.style.transform,zoom:Number(f.style.zoom),pixels:Number(document.querySelector('.promos-page').dataset.renderWidth)}})()",
      );
      assert.equal(sharp.transform, "");
      assert(
        sharp.zoom > 0 && sharp.pixels > 1000,
        "Native-size rendering uses available high-DPI pixels",
      );
      const compare = await js(`(()=>{
        const d=document.getElementById('promos-frame').contentDocument,w=d.defaultView;
        return ['.notification-bell','.notification-current','.notification-progress'].flatMap(selector=>{
          const original=getComputedStyle(document.querySelector('.sidebar-notifications '+selector)),preview=w.getComputedStyle(d.querySelector(selector));
          return ['fontFamily','fontSize','borderRadius','padding','color'].map(k=>[selector+' '+k,original[k],preview[k]]);
        });
      })()`);
      for (const [key, actual, preview] of compare)
        assert.equal(preview, actual, key);
      // The same factories used by Home and Turntable, with no preview-specific card markup.
      assert.equal(
        await js(`(()=>{
        const d=document.getElementById('promos-frame').contentDocument;
        const live=LibraryUI.libraryTile({id:'fixture',name:'Coast'}),preview=d.querySelector('.home-library-block');
        return live.block.querySelectorAll('.home-library-cell').length===4 && preview.querySelectorAll('.home-library-cell').length===20 && preview.querySelector('.home-library-dots')!==null;
      })()`),
        true,
      );
      await seek(1.95);
      assert(
        Number(
          await js(
            "document.getElementById('promos-frame').contentDocument.querySelector('.notification-progress').getAttribute('aria-valuenow')",
          ),
        ) > 16,
        "Progress is already running during flight",
      );
      await seek(3);
      const footerWidths = await js(
        "(()=>{const d=document.getElementById('promos-frame').contentDocument;return [document.querySelector('.sidebar-notifications').clientWidth,d.querySelector('.sidebar-notifications').clientWidth]})()",
      );
      assert(
        Math.abs(footerWidths[0] - footerWidths[1]) <= 1,
        JSON.stringify(footerWidths),
      );
      assert(
        Number(
          await js(
            "document.getElementById('promos-frame').contentDocument.querySelector('.notification-progress').getAttribute('aria-valuenow')",
          ),
        ) >= 52,
        "Embedding progress reaches halfway sooner",
      );

      const center = await js(
        `(()=>{const d=document.getElementById('promos-frame').contentDocument,a=d.querySelector('.promo-film').getBoundingClientRect(),b=d.querySelector('.promo-task').getBoundingClientRect();return [Math.abs((b.left+b.width/2)-(a.left+a.width/2))/a.width,Math.abs((b.top+b.height/2)-(a.top+a.height/2))/a.height]})()`,
      );
      assert(
        center.every((value) => value < 0.03),
        "Task shot is centered",
      );
      assert.match(
        await js(
          "document.getElementById('promos-frame').contentDocument.getElementById('promo-surface').style.transform",
        ),
        /rotateX/,
      );

      assert.equal(
        await js("document.querySelector('.promos-page').dataset.time"),
        "3",
      );
      await fs.writeFile(
        path.join(root, "syncing.png"),
        (await web.capturePage()).toPNG(),
      );
      await click("promos-play");
      await new Promise((r) => setTimeout(r, 180));
      assert(
        Number(
          await js("document.querySelector('.promos-page').dataset.time"),
        ) > 3,
      );
      await click("promos-play");
      const frozen = await js(
        "document.querySelector('.promos-page').dataset.time",
      );
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(
        await js("document.querySelector('.promos-page').dataset.time"),
        frozen,
      );
      await js(
        "window.__promoChimes=[];window.notificationSounds.play=kind=>window.__promoChimes.push(kind);void 0",
      );
      await seek(4.62);
      await click("promos-play");
      await wait(
        "Number(document.querySelector('.promos-page').dataset.time)>4.82",
      );
      await click("promos-play");
      assert.deepEqual(
        await js("window.__promoChimes"),
        [],
        "Promo chime is mixed into the volume-controlled soundtrack",
      );
      await seek(4.95);
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.getElementById('notification-current-status').textContent",
        ),
        "Finished",
      );
      assert.notEqual(
        await js(
          "document.getElementById('promos-frame').contentDocument.querySelector('.notification-bell svg').style.transform",
        ),
        "rotate(0deg)",
      );
      await fs.writeFile(
        path.join(root, "finished.png"),
        (await web.capturePage()).toPNG(),
      );
      await seek(8.3);
      await fs.writeFile(
        path.join(root, "assembling.png"),
        (await web.capturePage()).toPNG(),
      );
      await seek(5.8);
      assert.equal(
        await js(
          "(()=>{const d=document.getElementById('promos-frame').contentDocument;return Number(d.querySelector('.notification-current').style.opacity)>0 && Number(d.querySelector('.home-library-block').style.opacity)>0})()",
        ),
        true,
        "Libraries arrive before the task departs",
      );
      await fs.writeFile(
        path.join(root, "overlap.png"),
        (await web.capturePage()).toPNG(),
      );
      await seek(10.35);
      assert.equal(
        await js(
          "(()=>{const d=document.getElementById('promos-frame').contentDocument;return Number(d.querySelector('.promo-pointer').style.opacity)>0 && [...d.querySelectorAll('.promo-stream')[3].children].some(c=>c.style.visibility==='hidden')})()",
        ),
        true,
        "Pointer appears while images still arrive",
      );
      await seek(11.2);
      assert.equal(
        await js(
          "(()=>{const d=document.getElementById('promos-frame').contentDocument,l=d.querySelectorAll('.promo-stream');return [...l[0].children].every(c=>c.style.visibility==='visible') && [...l[3].children].some(c=>c.style.visibility==='hidden') && d.querySelector('.home-library-tile').getAttribute('aria-pressed')==='true'})()",
        ),
        true,
        "Click overlaps the last library still filling",
      );
      await fs.writeFile(
        path.join(root, "late-library.png"),
        (await web.capturePage()).toPNG(),
      );
      await seek(11.1);
      await fs.writeFile(
        path.join(root, "libraries.png"),
        (await web.capturePage()).toPNG(),
      );
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.querySelectorAll('.home-library-block').length",
        ),
        4,
      );
      assert.equal(
        await js(
          "(()=>{const d=document.getElementById('promos-frame').contentDocument,c=d.querySelector('.promo-stream');return c.children[0].offsetTop>c.clientHeight && d.defaultView.getComputedStyle(c).overflow==='hidden'})()",
        ),
        true,
        "Excess images move down and are clipped",
      );
      await seek(12);
      const overlap = await js(`(()=>{
        const d=document.getElementById('promos-frame').contentDocument,
          gallery=d.getElementById('promo-libraries'),scene=d.getElementById('promo-turntable'),
          frame=d.querySelector('.promo-film').getBoundingClientRect(),
          library=d.querySelector('.home-library-block').getBoundingClientRect(),
          card=d.querySelector('.workflow-card').getBoundingClientRect();
        return {gallery:gallery.style.transform,grid:scene.style.transform,
          both:library.bottom>frame.top && library.top<frame.bottom && card.top<frame.bottom && card.bottom>frame.top,
          opacity:gallery.style.opacity,visibility:scene.style.visibility,
          width:d.querySelector('.workflow-card img').offsetWidth};
      })()`);
      assert.match(overlap.gallery, /translateY\(-/);
      assert.match(overlap.grid, /translateY\(\d/);
      assert(!overlap.gallery.includes("scale"));
      assert.equal(
        overlap.both,
        true,
        "Library blocks and incoming image grid overlap inside the frame",
      );
      assert.equal(overlap.opacity, "1");
      assert.equal(overlap.visibility, "visible");
      await fs.writeFile(
        path.join(root, "upward-overlap.png"),
        (await web.capturePage()).toPNG(),
      );
      await seek(13.1);
      assert.equal(
        await js(
          "(()=>{const d=document.getElementById('promos-frame').contentDocument,c=d.querySelector('.workflow-card'),p=c.querySelector('input'),info=c.querySelector('.workflow-card-information');return p.parentElement.classList.contains('workflow-card-details') && info.contains(c.querySelector('strong')) && [...c.querySelectorAll('small')].every(n=>info.contains(n)) && p.offsetLeft<info.offsetLeft})()",
        ),
        true,
        "Promo uses the same checkbox-and-information layout as Turntable",
      );
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.getElementById('promo-turntable').style.transform",
        ),
        "translateY(0px)",
      );
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.querySelector('.workflow-card img').offsetWidth",
        ),
        overlap.width,
        "Cards keep their size during entry",
      );
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.getElementById('promo-libraries').style.opacity",
        ),
        "0",
      );
      assert.equal(
        await js(
          "!!document.getElementById('promos-frame').contentDocument.querySelector('.promo-grid-heading')",
        ),
        false,
      );
      await fs.writeFile(
        path.join(root, "grid-entered.png"),
        (await web.capturePage()).toPNG(),
      );
      const scrollPositions = [];
      for (const t of [12, 12.25, 12.5, 13.8, 14.05, 14.3]) {
        await seek(t);
        scrollPositions.push(
          await js(
            "Math.abs(parseFloat(document.getElementById('promos-frame').contentDocument.getElementById('promo-grid').style.transform.slice(11)))",
          ),
        );
      }
      assert.equal(scrollPositions[0], 0);
      assert(
        scrollPositions[1] > 0,
        "Scrolling begins while the grid is still entering",
      );
      assert(
        scrollPositions[2] - scrollPositions[1] >
          scrollPositions[1] - scrollPositions[0],
        "Scrolling accelerates gradually",
      );
      assert(
        Math.abs(
          scrollPositions[5] -
            scrollPositions[4] -
            (scrollPositions[4] - scrollPositions[3]),
        ) < 0.5,
        "Scroll speed varies gently after the initial acceleration",
      );
      await seek(12.3);
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.querySelectorAll('.promo-bridge-card').length",
        ),
        0,
        "No image morph remains",
      );
      const tiltA = await js(
        "document.getElementById('promos-frame').contentDocument.getElementById('promo-surface').style.transform",
      );
      await seek(15);
      assert.notEqual(
        await js(
          "document.getElementById('promos-frame').contentDocument.getElementById('promo-surface').style.transform",
        ),
        tiltA,
        "Tilt keeps moving",
      );
      await fs.writeFile(
        path.join(root, "turntable.png"),
        (await web.capturePage()).toPNG(),
      );
      await js(
        "document.getElementById('promos-frame').contentDocument.querySelector('.home-library-tile').click()",
      );
      await js(
        "document.getElementById('promos-frame').contentDocument.querySelector('.notification-bell').click()",
      );
      assert.equal(invoked, 0);
      // The film cycles all dictionaries without invoking setLanguage or changing the shell.
      const locales = ["en", "zh-Hans", "es", "ja", "fr", "de", "ru", "ko"];
      for (let index = 0; index < locales.length; index++) {
        await seek(15 + index * 0.7 + 0.1);
        const locale = locales[index],
          catalog = require("../src/locales/" + locale + ".json");
        assert.equal(
          await js(
            "document.getElementById('promos-frame').contentDocument.documentElement.lang",
          ),
          locale,
        );
        assert.equal(
          await js(
            "document.getElementById('promos-frame').contentDocument.querySelector('.workflow-card small').textContent",
          ),
          require("../src/i18n-core.js")
            .create({ [locale]: catalog }, locale)
            .t("Score {0} · Distance {1}{2}", { 0: 8, 1: "0.1200", 2: "" }),
        );
        assert.equal(await js("i18n.locale"), "en");
      }
      await fs.writeFile(
        path.join(root, "languages.png"),
        (await web.capturePage()).toPNG(),
      );
      await seek(14);
      const scrollA = await js(
        "document.getElementById('promos-frame').contentDocument.getElementById('promo-grid').style.transform",
      );
      await seek(15.9);
      const scrollB = await js(
        "document.getElementById('promos-frame').contentDocument.getElementById('promo-grid').style.transform",
      );
      await seek(20);
      const scrollC = await js(
        "document.getElementById('promos-frame').contentDocument.getElementById('promo-grid').style.transform",
      );
      assert.notEqual(scrollA, scrollB);
      assert.notEqual(scrollB, scrollC);
      await seek(22.8);
      const exits = await js(
        "[...document.getElementById('promos-frame').contentDocument.querySelectorAll('.workflow-card')].map(n=>n.style.transform)",
      );
      assert(new Set(exits).size > 8, "Cards leave independently");
      await fs.writeFile(
        path.join(root, "departure.png"),
        (await web.capturePage()).toPNG(),
      );
      await seek(23.2);
      assert.equal(
        await js(
          "(()=>{const d=document.getElementById('promos-frame').contentDocument;return Number(d.getElementById('promo-end').style.opacity)>0 && d.getElementById('promo-turntable').style.visibility==='visible' && [...d.querySelectorAll('.workflow-card')].some(n=>Number(n.style.opacity)>0)})()",
        ),
        true,
        "Closing title fades in while cards are still leaving",
      );
      await fs.writeFile(
        path.join(root, "closing-overlap.png"),
        (await web.capturePage()).toPNG(),
      );
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.querySelector('.promo-release').style.opacity",
        ),
        "0",
        "Version and subtitle wait while the title enters",
      );
      await seek(24.4);
      assert.equal(
        await js(
          "(()=>{const d=document.getElementById('promos-frame').contentDocument;return Number(d.getElementById('promo-end').style.opacity)===1 && Number(d.querySelector('.promo-release').style.opacity)>0 && Number(d.querySelector('.promo-release').style.opacity)<1})()",
        ),
        true,
        "Release copy fades in one second after title entry starts",
      );
      await seek(26);
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.getElementById('promo-end').closest('#promo-surface')",
        ),
        null,
      );
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.getElementById('promo-libraries').style.opacity",
        ),
        "0",
        "Stream children must not leak behind the closing title",
      );
      assert.equal(
        await js(
          "[...document.getElementById('promos-frame').contentDocument.querySelectorAll('.workflow-card')].every(n=>n.style.opacity==='0')",
        ),
        true,
      );
      const closing = await js(
        "document.getElementById('promos-frame').contentDocument.getElementById('promo-end').textContent",
      );
      for (const label of [
        "Image Vibe Seeker",
        "v0.8.0",
        "The new UI framework update",
      ])
        assert(closing.includes(label));
      await fs.writeFile(
        path.join(root, "closing.png"),
        (await web.capturePage()).toPNG(),
      );
      // Every selected app language anchors both the film and its flash order.
      for (const [start, locale] of locales.entries()) {
        await seek(3);
        await js(`window.desktop.setLanguage('${locale}')`);
        await wait(
          `document.getElementById('promos-frame').contentDocument.documentElement.lang==='${locale}'`,
        );
        const catalog = require("../src/locales/" + locale + ".json");
        const filmText =
          await js(`(()=>{const d=document.getElementById('promos-frame').contentDocument;return {
          setup:d.querySelector('#promo-setup button').textContent,
          library:d.querySelector('.home-library-name').textContent,
          brand:d.getElementById('promo-brand').textContent,
          release:d.getElementById('promo-release').textContent
        }})()`);
        assert.deepEqual(filmText, {
          setup: catalog["Set up library"],
          library: catalog.Art,
          brand: catalog["Image Vibe Seeker"],
          release: catalog["The new UI framework update"],
        });
        for (let index = 0; index < locales.length; index++) {
          await seek(15 + index * 0.7 + 0.1);
          assert.equal(
            await js(
              "document.getElementById('promos-frame').contentDocument.documentElement.lang",
            ),
            locales[(start + index) % locales.length],
          );
          assert.equal(
            await js("i18n.locale"),
            locale,
            "Playback must not change app language",
          );
        }
        await seek(21);
        assert.equal(
          await js(
            "document.getElementById('promos-frame').contentDocument.documentElement.lang",
          ),
          locale,
        );
        if (locale === "zh-Hans") {
          assert.equal(filmText.brand, "Image Vibe Seeker · 调调看图");
          await seek(26);
          assert.equal(
            await js(
              `(()=>{const d=document.getElementById('promos-frame').contentDocument;const b=d.getElementById('promo-brand').getBoundingClientRect(),f=d.querySelector('.promo-film').getBoundingClientRect();return b.left>=f.left && b.right<=f.right})()`,
            ),
            true,
          );
          await fs.writeFile(
            path.join(root, "closing-zh-Hans.png"),
            (await web.capturePage()).toPNG(),
          );
        }
      }
      await js("window.desktop.setLanguage('en')");
      await wait(
        "document.getElementById('promos-frame').contentDocument.documentElement.lang==='en'",
      );
      assert.deepEqual(
        await js(
          "[...document.getElementById('promos-frame').contentDocument.querySelectorAll('#promo-grid .workflow-preview > *')].map(i=>i.src || i.textContent)",
        ),
        artItems,
        "Art order stays stable through scrubbing and all locale changes",
      );
      assert.deepEqual(
        await js(
          "[...document.getElementById('promos-frame').contentDocument.querySelectorAll('.promo-stream')].map(c=>[...c.querySelectorAll('img, .promo-emoji')].map(i=>i.src || i.textContent))",
        ),
        orders,
        "All library orders stay stable through locale rebuilds",
      );
      await seek(11.1);
      await js("window.desktop.setAppearanceMode('light')");
      await wait(
        "document.getElementById('promos-frame').contentDocument.documentElement.style.getPropertyValue('--bg').trim()==='#ffffff'",
      );
      await fs.writeFile(
        path.join(root, "light.png"),
        (await web.capturePage()).toPNG(),
      );
      await js("window.desktop.setAppearanceMode('dark')");
      assert.deepEqual(
        await js("window.__promoChimes"),
        [],
        "Scrubbing must not play sound",
      );
      web.debugger.attach("1.3");
      await web.debugger.sendCommand("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      await seek(8.3);
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.querySelector('.home-library-block').style.transform",
        ),
        "none",
      );
      await web.debugger.sendCommand("Emulation.setEmulatedMedia", {
        features: [],
      });
      web.debugger.detach();
      await seek(29.35);
      assert.equal(
        await js("document.getElementById('promos-loop').checked"),
        false,
        "Loop defaults off",
      );
      assert.equal(
        await js(
          "(()=>{const o=Number(document.getElementById('promos-frame').contentDocument.querySelector('.promo-film').style.opacity);return o>0 && o<1})()",
        ),
        true,
        "The whole film fades at the end",
      );
      await seek(29.9);
      await click("promos-play");
      await wait("document.querySelector('.promos-page').dataset.time==='30'");
      assert.equal(
        await js("document.querySelector('.promos-page').dataset.playing"),
        "false",
      );
      assert.equal(
        await js(
          "document.getElementById('promos-frame').contentDocument.querySelector('.promo-film').style.opacity",
        ),
        "0",
        "The final frame is empty",
      );
      assert.equal(
        await js("window.features.state().then(s=>JSON.stringify(s.profiles))"),
        before,
      );
      assert.equal(invoked, 0);
      assert.equal(
        await js("!!document.getElementById('promos-replay')"),
        false,
      );
      await seek(9);
      assert.equal(
        await js("document.getElementById('promos-fullscreen').textContent"),
        "Fullscreen",
      );
      await web.executeJavaScript(
        "document.getElementById('promos-fullscreen').click()",
        true,
      );
      await wait(
        "document.fullscreenElement?.classList.contains('promos-player')",
      );
      assert.equal(
        await js("document.querySelector('.promos-page').dataset.playing"),
        "false",
        "Fullscreen does not start playback",
      );
      assert.equal(
        await js("document.querySelector('.promos-page').dataset.time"),
        "9",
        "Fullscreen preserves the current position",
      );
      assert.equal(
        await js(
          "getComputedStyle(document.querySelector('.promos-controls')).display",
        ),
        "flex",
      );
      await seek(0);
      await click("promos-play");
      await wait(
        "document.querySelector('.promos-page').dataset.playing==='true'",
      );
      assert.deepEqual(
        await js(
          `(()=>{const p=document.querySelector('.promos-player'),c=p.querySelector('.promos-controls');return {cursor:getComputedStyle(p).cursor,controls:getComputedStyle(c).display,inert:c.inert}})()`,
        ),
        { cursor: "none", controls: "none", inert: true },
      );
      await js(
        `(()=>{const p=document.querySelector('.promos-player');p.dispatchEvent(new PointerEvent('pointermove',{bubbles:true}));p.dispatchEvent(new PointerEvent('pointerdown',{button:0,bubbles:true}));})()`,
      );
      assert.equal(
        await js(
          "document.querySelector('.promos-player').classList.contains('fullscreen-controls-visible')",
        ),
        false,
        "Entry pointer events must not reveal controls",
      );
      assert.equal(
        await js("document.querySelector('.promos-page').dataset.playing"),
        "true",
        "Initial clicks must not interrupt fullscreen Play",
      );
      await fs.writeFile(
        path.join(root, "fullscreen.png"),
        (await web.capturePage()).toPNG(),
      );
      // Allow macOS's native entry animation to finish before testing Escape.
      await wait(
        "Number(document.querySelector('.promos-page').dataset.time)>1.5",
      );
      const filmSize = await js(
        "(()=>{const f=document.getElementById('promos-frame');return [f.clientWidth,f.clientHeight]})()",
      );
      web.sendInputEvent({ type: "mouseMove", x: 100, y: 100 });
      await wait(
        "document.querySelector('.promos-player').classList.contains('fullscreen-controls-visible')",
      );
      assert.equal(
        await js("document.querySelector('.promos-page').dataset.playing"),
        "true",
      );
      assert.equal(
        await js(
          "getComputedStyle(document.querySelector('.promos-controls')).display",
        ),
        "flex",
      );
      assert.notEqual(
        await js(
          "getComputedStyle(document.querySelector('.promos-player')).cursor",
        ),
        "none",
      );
      assert.equal(
        await js("document.querySelector('.promos-controls').inert"),
        false,
      );
      assert.deepEqual(
        await js(
          "(()=>{const f=document.getElementById('promos-frame');return [f.clientWidth,f.clientHeight]})()",
        ),
        filmSize,
        "Revealing controls must not resize the film",
      );
      await require("./promo-autohide-checks.cjs")({ web, js, click, wait });
      for (const button of ["right", "middle", "left"]) {
        // Restore the initially hidden state to check each mouse button independently.
        await js(
          "document.querySelector('.promos-player').classList.remove('fullscreen-controls-visible');document.querySelector('.promos-controls').inert=true",
        );
        web.sendInputEvent({
          type: "mouseDown",
          button,
          x: 100,
          y: 100,
          clickCount: 1,
        });
        web.sendInputEvent({
          type: "mouseUp",
          button,
          x: 100,
          y: 100,
          clickCount: 1,
        });
        await wait(
          "document.querySelector('.promos-player').classList.contains('fullscreen-controls-visible')",
        );
        assert.equal(
          await js("document.querySelector('.promos-page').dataset.playing"),
          button === "left" ? "false" : "true",
        );
      }
      web.sendInputEvent({
        type: "mouseDown",
        button: "left",
        x: 100,
        y: 100,
        clickCount: 1,
      });
      web.sendInputEvent({
        type: "mouseUp",
        button: "left",
        x: 100,
        y: 100,
        clickCount: 1,
      });
      await wait(
        "document.querySelector('.promos-page').dataset.playing==='true'",
      );
      await click("promos-play");
      assert.equal(
        await js("document.querySelector('.promos-page').dataset.playing"),
        "false",
      );
      await click("promos-play");
      await wait(
        "document.querySelector('.promos-page').dataset.playing==='true'",
      );
      // Finish without pointer activity: hidden controls must reappear and stay usable.
      await seek(29.9);
      await js(
        "document.querySelector('.promos-player').classList.remove('fullscreen-controls-visible');document.querySelector('.promos-controls').inert=true",
      );
      await click("promos-play");
      await wait("document.querySelector('.promos-page').dataset.time==='30'");
      await new Promise((resolve) => setTimeout(resolve, 1300));
      assert.deepEqual(
        await js(
          "(()=>{const p=document.querySelector('.promos-player'),c=p.querySelector('.promos-controls');return {visible:p.classList.contains('fullscreen-controls-visible'),inert:c.inert,display:getComputedStyle(c).display,playing:document.querySelector('.promos-page').dataset.playing}})()",
        ),
        { visible: true, inert: false, display: "flex", playing: "false" },
      );
      await click("promos-loop");
      for (let cycle = 0; cycle < 2; cycle++) {
        await seek(29.9);
        await click("promos-play");
        await wait(
          "Number(document.querySelector('.promos-page').dataset.time)<1 && document.querySelector('.promos-page').dataset.playing==='true'",
        );
        assert.equal(
          await js(
            "document.getElementById('promos-frame').contentDocument.querySelector('.promo-film').style.opacity",
          ),
          "1",
          "Loop resets the final fade",
        );
        // Check immediately and after the initial pointer guard expires, so it
        // cannot conceal an unwanted completion reveal at the loop boundary.
        for (const delay of [0, 1300]) {
          if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
          assert.deepEqual(
            await js(`(()=>{
            const p=document.querySelector('.promos-player'),c=p.querySelector('.promos-controls');
            return {visible:p.classList.contains('fullscreen-controls-visible'),inert:c.inert,
              display:getComputedStyle(c).display,cursor:getComputedStyle(p).cursor,
              playing:document.querySelector('.promos-page').dataset.playing};
          })()`),
            {
              visible: false,
              inert: true,
              display: "none",
              cursor: "none",
              playing: "true",
            },
            "Loop completion keeps controls and cursor hidden",
          );
        }
      }
      web.sendInputEvent({ type: "mouseMove", x: 180, y: 150 });
      await wait(
        "document.querySelector('.promos-player').classList.contains('fullscreen-controls-visible')",
      );
      assert.equal(
        await js("document.querySelector('.promos-controls').inert"),
        false,
        "Pointer interaction still reveals controls after looping",
      );
      await click("promos-loop");
      await seek(29.9);
      await click("promos-play");
      await wait(
        "document.querySelector('.promos-page').dataset.time==='30' && document.querySelector('.promos-page').dataset.playing==='false'",
      );
      await seek(5);
      await click("promos-play");
      await wait(
        "Number(document.querySelector('.promos-page').dataset.time)>6.3",
      );
      web.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
      web.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
      await wait(
        "!document.fullscreenElement && document.querySelector('.promos-page').dataset.playing==='true'",
      );
      assert(
        await js(
          "Number(document.querySelector('.promos-page').dataset.time)>6.3",
        ),
        "Exiting fullscreen preserves ongoing playback and position",
      );
      await click("promos-play");
      assert.equal(
        await js(
          "getComputedStyle(document.querySelector('.promos-controls')).display",
        ),
        "flex",
      );
      assert.equal(
        await js("document.querySelector('.promos-controls').inert"),
        false,
      );
      await click("promos-play");
      await page("Home");
      assert.equal(
        await js("!!document.getElementById('promos-frame')"),
        false,
      );
      await page("Promos");
      await wait(
        "document.querySelector('.promos-page')?.dataset.ready==='true'",
      );
      await click("promos-play");
      await click("open-models");
      await wait("window.setupNavigation.current()==='models'");
      assert.equal(
        await js("document.querySelector('.promos-page').dataset.playing"),
        "false",
      );
      await page("Promos");
      await wait(
        "document.querySelector('.promos-page')?.dataset.ready==='true'",
      );
      assert.equal(
        await js("document.querySelector('.promos-page').dataset.playing"),
        "false",
      );
      const reopenedOrders = await js(
        "[...document.getElementById('promos-frame').contentDocument.querySelectorAll('.promo-stream')].map(c=>[...c.querySelectorAll('img, .promo-emoji')].map(i=>i.src || i.textContent))",
      );
      for (let i = 0; i < orders.length; i++)
        assert.deepEqual(
          reopenedOrders[i],
          orders[i],
          "Reopening preserves each curated order",
        );
      assert.deepEqual(errors, []);
      console.log(
        "PASS: Art/Meme/Food/Data order, themed native emoji and SVG art, shared UI, setup fly-in/click, original-width faster progress, gradual scrolling during upward slide, varied library ordering and late filling, overlapping closing fade, native high-DPI rendering, 24 vector illustrations, overlapping shots, later pointer with unchanged click timing and overlapping scene slide, centered pre-running task, continuously drifting 3D surface, 20-image library streams and clipping, upward library/grid overlap without zoom or morph, continuous scroll, individual card departures, flat closing title, eight-language montage without changing app language, isolated playback, no setup/library writes, navigation cleanup, appearance and controls. Screenshots: " +
          root,
      );
      clearTimeout(timer);
      app.exit(0);
    } catch (e) {
      console.error(e);
      clearTimeout(timer);
      app.exit(1);
    }
  });
});
require("../src/main.cjs");
