// A local film player. Preview controls are cloned into a script-disabled frame:
// no setup handlers, preload APIs, downloads, database access or real tasks.
(() => {
  const duration = 30;
  const setupClick = 1.25;
  const taskStart = 1.65;
  const libraryStart = 5.4;
  const libraryStagger = 1.05;
  const slideStart = 11.3;
  const slideEnd = 13.1;
  const scrollStart = 12;
  const scrollRamp = 1.8;
  const languageStart = scrollStart + 3;
  const exitStart = 22.4;
  const departureEnd = exitStart + 7 * 0.055 + 1.05;
  const titleStart = departureEnd - 1;
  const ringTime = 4.7;
  // Curated once for both players. Each library's last four arrivals make its
  // final collage: indices 18/19 across the top, 16/17 across the bottom.
  const artMix = [
    "sun-room",
    "🖌️",
    "forest",
    "🎭",
    "🏺",
    "dunes",
    "lake",
    "🧵",
    "arches",
    "🎬",
    "🩰",
    "garden",
    "orbit",
    "🧶",
    "waterfall",
    "🖼️",
    "city-night",
    "📷",
    "coast",
    "🎨",
    "ridge",
    "🎹",
    "harbor",
    "terrace",
    "✏️",
    "canyon",
    "snowfield",
    "🪡",
    "lighthouse",
    "courtyard",
    "🪄",
    "orchard",
    "observatory",
    "🖍️",
    "blue-hour",
    "bridge",
    "🎼",
    "desert-road",
    "greenhouse",
    "waves",
  ].map((value) =>
    /^[a-z-]+$/.test(value)
      ? { name: value + ".svg", art: value }
      : { name: value, emoji: value },
  );
  const themes = [
    { name: "Art" },
    {
      name: "Meme",
      emoji: [
        "🙃",
        "🤡",
        "😂",
        "🤦‍♀️",
        "🥴",
        "💀",
        "🤔",
        "😎",
        "😭",
        "🤪",
        "🙈",
        "😏",
        "💩",
        "🫠",
        "🤷‍♂️",
        "😱",
        "🗿",
        "👀",
        "🤣",
        "🤯",
      ],
    },
    {
      name: "Food",
      emoji: [
        "🍜",
        "🍉",
        "🌮",
        "🧁",
        "🍔",
        "🥞",
        "🍱",
        "🍪",
        "🌯",
        "🍰",
        "🍟",
        "🥟",
        "🧇",
        "🌭",
        "🍝",
        "🥪",
        "🍓",
        "🍩",
        "🍕",
        "🍣",
      ],
    },
    {
      name: "Data",
      emoji: [
        "♾️",
        "3️⃣",
        "➕",
        "📉",
        "0️⃣",
        "✖️",
        "6️⃣",
        "🔣",
        "➗",
        "1️⃣",
        "🟰",
        "5️⃣",
        "➖",
        "🔟",
        "2️⃣",
        "4️⃣",
        "📈",
        "🔢",
        "📊",
        "🧮",
      ],
    },
  ];
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const ease = (value) => {
    value = clamp(value);
    return value ** 3 * (value * (value * 6 - 15) + 10);
  };
  // Flights arrive quickly and brake gently; departures accelerate away.
  // Keep these stronger than the soft easing used for fades and scene slides.
  const flyIn = (value) => 1 - (1 - clamp(value)) ** 5;
  const flyOut = (value) => clamp(value) ** 4;
  function mount(
    parent,
    {
      compact = false,
      autoplay = false,
      loopByDefault = false,
      onClose = null,
    } = {},
  ) {
    const events = new AbortController(),
      options = { signal: events.signal };
    const page = document.createElement("section");
    page.className = "promos-page";
    const title = document.createElement("h2");
    title.className = "promos-title";
    i18n.text(title, i18n.m("v{0} promo", { 0: "0.8.0" }));
    const player = document.createElement("div");
    player.className = "promos-player";
    player.tabIndex = -1;
    const frame = document.createElement("iframe");
    frame.id = "promos-frame";
    frame.setAttribute("sandbox", "allow-same-origin");
    i18n.attr(frame, "title", i18n.m("v{0} promo", { 0: "0.8.0" }));
    const controls = document.createElement("div");
    controls.className = "promos-controls";
    const button = (id, label, action) => {
      const el = document.createElement("button");
      el.id = id;
      el.type = "button";
      i18n.text(el, i18n.m(label));
      el.addEventListener("click", action, options);
      return el;
    };
    let doc,
      film,
      translator,
      bindings = [],
      libraries = [],
      cards = [],
      bell,
      task,
      currentLocale,
      disposed = false,
      playing = false,
      time = 0,
      last = null,
      raf = null,
      resume = false,
      fullscreenStartPending = false,
      playRequest = 0,
      fullscreenInputAfter = 0,
      fullscreenControlsUntil = 0,
      controlPointerHeld = false;
    const music = PromoMusic.create();
    function togglePlayback() {
      if (!doc) return;
      resume = false;
      if (playing || fullscreenStartPending) {
        pause();
        return;
      }
      music.unlock();
      if (time >= duration) time = 0;
      const request = ++playRequest;
      const start = () => {
        if (disposed || request !== playRequest || document.hidden) return;
        fullscreenStartPending = false;
        playing = true;
        last = null;
        render();
        schedule();
      };
      if (document.fullscreenElement === player) {
        hideFullscreenControls();
        fullscreenInputAfter = performance.now() + 1200;
        fullscreenStartPending = true;
        player.focus({ preventScroll: true });
        render();
        // Paint the hidden controls and cursor before advancing the animation.
        requestAnimationFrame(() => requestAnimationFrame(start));
      } else start();
    }
    const play = button("promos-play", "Play", togglePlayback);
    const loopLabel = document.createElement("label");
    loopLabel.className = "promos-loop";
    const loop = document.createElement("input");
    loop.id = "promos-loop";
    loop.type = "checkbox";
    loop.checked = loopByDefault;
    const loopText = document.createElement("span");
    i18n.text(loopText, i18n.m("Loop"));
    loopLabel.append(loop, loopText);
    const range = document.createElement("input");
    range.id = "promos-timeline";
    range.type = "range";
    range.min = "0";
    range.max = String(duration);
    range.step = ".05";
    range.value = "0";
    i18n.attr(range, "aria-label", i18n.m("Animation position"));
    const clock = document.createElement("output");
    clock.textContent = "00:00 / 00:30";
    const full = button("promos-fullscreen", "Fullscreen", async () => {
      if (!doc || disposed) return;
      try {
        if (document.fullscreenElement === player)
          await document.exitFullscreen();
        else await player.requestFullscreen();
      } catch {
        /* Playback remains available when fullscreen is denied. */
      }
    });
    full.setAttribute("aria-pressed", "false");
    const caption = document.createElement("p");
    caption.className = "hint";
    i18n.text(
      caption,
      i18n.m("Preview only. No installation or library changes."),
    );
    const audioControls = document.createElement("div");
    audioControls.className = "promos-audio";
    const speaker = document.createElement("button");
    speaker.id = "promos-mute";
    speaker.type = "button";
    const volume = document.createElement("input");
    volume.id = "promos-volume";
    volume.type = "range";
    volume.min = "0";
    volume.max = "100";
    volume.step = "1";
    i18n.attr(volume, "aria-label", i18n.m("Promo volume"));
    function paintAudio() {
      const state = music.state,
        silent = state.muted || state.volume === 0;
      speaker.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4 5 9H2v6h3l6 5Z"/>' +
        (silent
          ? '<path d="m16 9 6 6m0-6-6 6"/>'
          : '<path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>') +
        "</svg>";
      i18n.attr(
        speaker,
        "aria-label",
        i18n.m(silent ? "Unmute promo" : "Mute promo"),
      );
      i18n.attr(
        speaker,
        "title",
        i18n.m(silent ? "Unmute promo" : "Mute promo"),
      );
      speaker.setAttribute("aria-pressed", String(silent));
      volume.value = String(Math.round(state.volume * 100));
    }
    speaker.addEventListener(
      "click",
      () => {
        const state = music.state;
        music.setVolume(
          state.volume || 0.35,
          !(state.muted || state.volume === 0),
        );
        if (playing) music.unlock();
        paintAudio();
      },
      options,
    );
    volume.addEventListener(
      "input",
      () => {
        music.setVolume(Number(volume.value) / 100, false);
        if (playing) music.unlock();
        paintAudio();
      },
      options,
    );
    paintAudio();
    audioControls.append(speaker, volume);
    controls.append(play, range, clock, audioControls, loopLabel, full);
    if (onClose)
      controls.append(button("promos-close", "Close promo", onClose));
    player.append(frame, controls);
    if (compact) page.append(player);
    else page.append(title, player, caption);
    parent.append(page);
    play.disabled = range.disabled = loop.disabled = full.disabled = true;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    function components() {
      if (!doc || disposed) return;
      bindings = [];
      currentLocale = null;
      const text = (node, message) => {
        bindings.push({ node, message });
        node.textContent = translator.t(message);
      };
      const localized = {
        m: i18n.m,
        text,
        attr: (node, attribute, message) => {
          bindings.push({ node, attribute, message });
          node.setAttribute(attribute, translator.t(message));
        },
      };
      const setup = doc.importNode(
        document.getElementById("setup-install"),
        true,
      );
      setup.removeAttribute("id");
      setup.removeAttribute("hidden");
      setup.removeAttribute("data-i18n");
      setup.disabled = false;
      setup.textContent = i18n.t(i18n.m("Set up library"));
      doc.getElementById("promo-setup").replaceChildren(setup);
      // Clone the actual sidebar footer, including the real SVG bell and task strip.
      // importNode intentionally does not copy the application's event listeners.
      const sourceFooter = document.querySelector(".sidebar-notifications");
      const footer = doc.importNode(sourceFooter, true);
      // Match the original sidebar's proportions before the editorial 2.3x zoom.
      doc.getElementById("promo-task").style.width =
        (sourceFooter.clientWidth || 182) * 2.3 + "px";
      footer
        .querySelectorAll(
          "[data-i18n], [data-i18n-title], [data-i18n-aria-label]",
        )
        .forEach((node) => {
          for (const attr of [...node.attributes])
            if (attr.name.startsWith("data-i18n"))
              node.removeAttribute(attr.name);
        });
      bell = footer.querySelector(".notification-bell");
      bell.className = "notification-bell";
      bell
        .querySelectorAll(".notification-badge")
        .forEach((node) => node.remove());
      const badge = doc.createElement("span");
      badge.className = "notification-badge";
      bell.append(badge);
      task = footer.querySelector(".notification-current");
      task.className = "notification-current";
      task.hidden = false;
      task
        .querySelector(".notification-progress")
        .classList.remove("indeterminate");
      doc.getElementById("promo-task").replaceChildren(footer);
      function sampleImage(sample) {
        const image = doc.createElement(sample.emoji ? "span" : "img");
        if (sample.emoji) {
          image.className = "promo-emoji";
          image.textContent = sample.emoji;
          image.setAttribute("role", "img");
          image.setAttribute("aria-label", sample.emoji);
        } else {
          image.src = "promo-art/" + sample.art + ".svg";
          image.alt = sample.name;
        }
        return image;
      }
      const gallery = doc.getElementById("promo-libraries");
      gallery.replaceChildren();
      libraries = themes.map(({ name, emoji }, index) => {
        const item = LibraryUI.libraryTile(
          { id: "promo-" + index, name: i18n.m(name) },
          { doc, i18n: localized },
        );
        item.status.hidden = true;
        // Preserve the real library frame and cell styling. Extra rows are
        // choreography only: old images descend and are clipped by that frame.
        const template = item.collage.firstElementChild.cloneNode(true);
        item.collage.replaceChildren();
        item.collage.classList.add("promo-stream");
        const flights = doc.createElement("div");
        flights.className = "promo-flights";
        const images = Array.from({ length: 20 }, (_, j) => {
          const cell = template.cloneNode(true);
          const sample = emoji
            ? { emoji: emoji[j], name: emoji[j] }
            : artMix[j];
          const image = sampleImage(sample);
          cell.append(image);
          item.collage.append(cell);
          const flying = image.cloneNode(true);
          flying.classList.add("promo-flying-image");
          flying.setAttribute("aria-hidden", "true");
          if (!sample.emoji) flying.alt = "";
          flights.append(flying);
          return { cell, image, flying };
        });
        item.block.append(flights);
        gallery.append(item.block);
        return { ...item, images };
      });
      const grid = doc.getElementById("promo-grid");
      grid.replaceChildren();
      cards = artMix.map((sample, index) => {
        const item = LibraryUI.imageCard(
          {
            id: index,
            file_name: sample.name,
            score: 8 + (index % 3),
            min_distance: 0.12 + index * 0.013,
            density: 0.72 + index * 0.011,
          },
          { selectable: true, doc, i18n: localized },
        );
        const content = sampleImage(sample);
        if (sample.emoji) content.classList.add("promo-grid-emoji");
        item.image.replaceWith(content);
        item.image = content;
        grid.append(item.card);
        return item;
      });
      doc.getElementById("promo-brand").textContent = i18n.t(
        i18n.m("Image Vibe Seeker"),
      );
      doc.getElementById("promo-release").textContent = i18n.t(
        i18n.m("The new UI framework update"),
      );
      render();
    }
    function language(locale) {
      if (locale === currentLocale) return;
      currentLocale = locale;
      translator.setLocale(locale);
      for (const { node, attribute, message } of bindings) {
        if (attribute) node.setAttribute(attribute, translator.t(message));
        else node.textContent = translator.t(message);
      }
      doc.documentElement.lang = locale;
    }
    function appearance() {
      if (!doc) return;
      const current = getComputedStyle(document.documentElement);
      for (const name of [
        "--bg",
        "--panel",
        "--card",
        "--text",
        "--muted",
        "--line",
        "--accent",
        "--on-accent",
        "--accent-bg",
        "--hover",
      ])
        doc.documentElement.style.setProperty(
          name,
          current.getPropertyValue(name),
        );
    }
    const resize = () => {
      if (!film) return;
      // Layout zoom rasterizes text/SVG at the actual preview size and display
      // pixel density, instead of stretching a composited 1000px surface.
      const scale = Math.min(
        frame.clientWidth / 1000,
        frame.clientHeight / 562.5,
      );
      if (!scale) return;
      film.style.zoom = String(scale);
      film.style.left = (frame.clientWidth / scale - 1000) / 2 + "px";
      film.style.top = (frame.clientHeight / scale - 562.5) / 2 + "px";
      page.dataset.renderWidth = String(
        Math.round(1000 * scale * window.devicePixelRatio),
      );
      page.dataset.renderHeight = String(
        Math.round(562.5 * scale * window.devicePixelRatio),
      );
    };
    const observer = new ResizeObserver(resize);
    observer.observe(frame);
    function render() {
      if (!doc || disposed || !bell) return;
      const motion = !reduced.matches;
      const out = flyOut((time - 5.45) / 0.8);
      const taskTime = time - taskStart;
      const bellIn = flyIn(taskTime / 0.55);
      const taskIn = flyIn((taskTime - 0.15) / 0.65);
      const move = (node, opacity, transform) => {
        node.style.opacity = String(opacity);
        node.style.transform = motion ? transform : "none";
      };
      move(
        bell,
        bellIn * (1 - out),
        `translate3d(${(1 - bellIn) * -260 - out * 320}px,${(1 - bellIn) * 130 - out * 160}px,0) rotate(${(1 - bellIn) * -40 - out * 20}deg)`,
      );
      move(
        task,
        taskIn * (1 - out),
        `translate3d(${(1 - taskIn) * 480 + out * 500}px,${(1 - taskIn) * 90 + out * 120}px,0)`,
      );
      const ring = clamp((time - ringTime) / 0.8);
      bell.querySelector("svg").style.transform =
        `rotate(${motion ? Math.sin(ring * Math.PI * 8) * (1 - ring) * 23 : 0}deg)`;
      bell.querySelector(".notification-badge").hidden = time >= ringTime;
      const progress =
        0.16 +
        0.84 * (1 - (1 - clamp(taskTime / (ringTime - taskStart))) ** 1.3);
      const bar = task.querySelector(".notification-progress");
      bar.hidden = time >= ringTime;
      bar.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
      bar.querySelector(".notification-progress-fill").style.width =
        progress * 100 + "%";
      const status = task.querySelector("#notification-current-status");
      status.hidden = time < ringTime;
      status.textContent = i18n.t(i18n.m("Finished"));
      task.querySelector("#notification-current-name").textContent = i18n.t(
        i18n.m("Sync and embed"),
      );

      // All UI shots share one subtly moving plane, including the upward slide.
      // The closing title is a sibling, so it remains flat and still.
      const surface = doc.getElementById("promo-surface");
      surface.style.transform = motion
        ? `rotateX(${5 + Math.sin(time * 0.62) * 2.4}deg) rotateY(${-7 + Math.cos(time * 0.47) * 3}deg) rotateZ(${-1 + Math.sin(time * 0.39) * 0.8}deg)`
        : "none";
      const slide = ease((time - slideStart) / (slideEnd - slideStart));
      function sampleImage(sample) {
        const image = doc.createElement(sample.emoji ? "span" : "img");
        if (sample.emoji) {
          image.className = "promo-emoji";
          image.textContent = sample.emoji;
          image.setAttribute("role", "img");
          image.setAttribute("aria-label", sample.emoji);
        } else {
          image.src = "promo-art/" + sample.art + ".svg";
          image.alt = sample.name;
        }
        return image;
      }
      const gallery = doc.getElementById("promo-libraries");
      // The outgoing library scene and incoming grid travel together. There is
      // no camera zoom or image-to-image morph; clipping happens at the film edge.
      gallery.style.opacity =
        time >= slideEnd ? "0" : motion ? "1" : String(1 - slide);
      gallery.style.transform = motion
        ? `translateY(${-540 * slide}px)`
        : "none";
      libraries.forEach((item, index) => {
        const start = libraryStart + index * libraryStagger;
        const settle = flyIn((time - start) / 0.7);
        const drift =
          Math.sin((time - start) * 2) * (1 - ease((time - start) / 4)) * 2;
        move(
          item.block,
          settle,
          `translate3d(${(1 - settle) * 30}px,${(1 - settle) * 25 + drift}px,0)`,
        );
        item.tile.setAttribute(
          "aria-pressed",
          String(index === 0 && time >= 11.2),
        );
        let row = 0;
        for (let r = 1; r < 10; r++)
          row += ease((time - (start + r * 0.32 + 0.2)) / 0.32);
        item.images.forEach(({ cell, image, flying }, j) => {
          const p = flyIn(
            (time - (start + Math.floor(j / 2) * 0.32 + (j % 2) * 0.05)) / 0.48,
          );
          const x = 3 + (j % 2) * 87;
          const y = 3 + (row - Math.floor(j / 2)) * 87;
          // 20 arrivals, newest row at the top; excess rows really overflow the
          // square and are clipped, rather than disappearing by opacity alone.
          cell.style.left = x + "px";
          cell.style.top = y + "px";
          cell.style.visibility = p === 1 ? "visible" : "hidden";
          flying.style.display = p > 0 && p < 1 ? "block" : "none";
          const direction = (index + j) % 2 ? 1 : -1;
          flying.style.left = x + "px";
          flying.style.top = y + "px";
          move(
            flying,
            p,
            `translate3d(${direction * (1 - p) * (180 + (j % 4) * 70)}px,${-(1 - p) * (260 + (j % 3) * 65)}px,${(1 - p) * 90}px) rotate(${direction * (1 - p) * 22}deg)`,
          );
        });
      });
      const setupIn = flyIn(time / 0.8);
      const setupOut = flyOut((time - 1.45) / 0.5);
      const press = Math.sin(clamp((time - setupClick) / 0.22) * Math.PI);
      move(
        doc.getElementById("promo-setup-motion"),
        setupIn * (1 - setupOut),
        `translate3d(${(1 - setupIn) * -90}px,${(1 - setupIn) * 170 - setupOut * 95}px,${(1 - setupIn) * 100}px) rotateY(${(1 - setupIn) * -15}deg) scale(${1 - 0.045 * press})`,
      );
      const isSetup = time < 2.1;
      // A brief approach just before the existing 11.2-second library click.
      const approach = ease((time - (isSetup ? 0.3 : 10.2)) / 0.8);
      const clickTime = isSetup ? setupClick : 11.2;
      const pointer = doc.querySelector(".promo-pointer");
      pointer.style.left = (isSetup ? 535 : 190) + "px";
      pointer.style.top = (isSetup ? 285 : 290) + "px";
      move(
        pointer,
        isSetup
          ? ease((time - 0.15) / 0.2) * (1 - ease((time - 1.5) / 0.3))
          : ease((time - 10.2) / 0.2) * (1 - ease((time - 11.4) / 0.2)),
        `translate(${(1 - approach) * 180}px,${(1 - approach) * 100}px) scale(${1 - 0.18 * Math.sin(clamp((time - clickTime) / 0.2) * Math.PI)})`,
      );
      // The click pointer and pulse leave with the library scene too.
      if (!isSetup) pointer.style.top = 290 - (motion ? 540 * slide : 0) + "px";
      const pulse = flyIn((time - clickTime) / 0.4);
      const ringNode = doc.querySelector(".promo-pulse");
      ringNode.style.left = (isSetup ? 522 : 177) + "px";
      ringNode.style.top =
        (isSetup ? 272 : 277 - (motion ? 540 * slide : 0)) + "px";
      move(ringNode, pulse > 0 ? 1 - pulse : 0, `scale(${1 + pulse * 3})`);

      const scene = doc.getElementById("promo-turntable");
      scene.style.visibility =
        time >= slideStart && time < departureEnd ? "visible" : "hidden";
      scene.style.transform = motion
        ? `translateY(${540 * (1 - slide)}px)`
        : "none";
      scene.style.opacity = motion ? "1" : String(slide);
      const grid = doc.getElementById("promo-grid");
      // Integrate smoothstep velocity: scroll begins during the scene slide,
      // accelerates from rest, then subtly varies speed without a velocity jump.
      const elapsed = Math.max(0, time - scrollStart);
      const ramp = clamp(elapsed / scrollRamp);
      const cruise = Math.max(0, elapsed - scrollRamp);
      const travel =
        scrollRamp * (ramp ** 3 - 0.5 * ramp ** 4) +
        cruise +
        0.08 * (cruise - Math.sin(cruise * 1.1) / 1.1);
      const scroll = motion ? travel * 95 : 0;
      grid.style.transform = `translateY(${-scroll}px)`;
      cards.forEach(({ card }, index) => {
        const departure = flyOut(
          (time - exitStart - (index % 8) * 0.055) / 1.05,
        );
        const direction = index % 2 ? 1 : -1;
        move(
          card,
          1 - departure,
          `translate3d(${direction * departure * (900 + (index % 3) * 100)}px,${departure * ((index % 3) - 1) * 700}px,${departure * 250}px) rotateX(${departure * direction * 18}deg) rotateY(${departure * direction * 32}deg) rotateZ(${departure * direction * (12 + (index % 5) * 3)}deg)`,
        );
      });
      // Begin with the viewer's language, visit every other language once,
      // then return home without changing the application's preference.
      const count = i18n.languages.length;
      const cycle = time >= languageStart && time < languageStart + count * 0.7;
      const first = Math.max(
        0,
        i18n.languages.findIndex(({ id }) => id === i18n.locale),
      );
      const languageIndex =
        (first + Math.floor((time - languageStart) / 0.7)) % count;
      language(cycle ? i18n.languages[languageIndex].id : i18n.locale);
      const end = ease((time - titleStart) / 1.3);
      // Flat closing typography: no perspective, tilt or camera movement.
      doc.getElementById("promo-end").style.opacity = String(end);
      doc.querySelector(".promo-release").style.opacity = String(
        ease((time - titleStart - 1) / 1.3),
      );
      // Hold the complete title, then fade the entire film to its background.
      film.style.opacity = String(1 - ease((time - (duration - 1.3)) / 1.3));
      range.value = String(time);
      clock.textContent = `00:${String(Math.floor(time)).padStart(2, "0")} / 00:30`;
      i18n.text(play, i18n.m(playing ? "Pause" : "Play"));
      music.update(time, playing);
      page.dataset.musicPlaying = String(music.state.playing);
      page.dataset.playing = String(playing);
      page.dataset.time = String(time);
      page.dataset.scene =
        time < taskStart
          ? "setup"
          : time < libraryStart
            ? "task"
            : time < slideStart
              ? "libraries"
              : time < languageStart
                ? "turntable"
                : time < exitStart
                  ? "languages"
                  : time < titleStart
                    ? "departure"
                    : "end";
    }
    function schedule() {
      if (playing && !disposed && raf === null)
        raf = requestAnimationFrame(tick);
    }
    function tick(now) {
      raf = null;
      if (!playing || disposed) return;
      if (last !== null)
        time = Math.min(duration, time + Math.min((now - last) / 1000, 0.1));
      last = now;
      if (time === duration) {
        if (loop.checked) {
          // A loop boundary is continuous playback: preserve hidden/visible
          // controls and cursor instead of running the completion reveal.
          time = 0;
        } else {
          playing = false;
          resume = false;
          fullscreenInputAfter = 0;
          revealFullscreenControls();
        }
      }
      if (
        playing &&
        fullscreenControlsUntil &&
        now >= fullscreenControlsUntil &&
        !controlPointerHeld
      )
        hideFullscreenControls();
      render();
      schedule();
    }
    function pause() {
      ++playRequest;
      fullscreenStartPending = false;
      playing = false;
      fullscreenInputAfter = 0;
      fullscreenControlsUntil = 0;
      revealFullscreenControls();
      last = null;
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null;
      render();
    }
    function hideFullscreenControls() {
      fullscreenControlsUntil = 0;
      if (document.fullscreenElement !== player) return;
      if (controls.contains(document.activeElement))
        player.focus({ preventScroll: true });
      player.classList.remove("fullscreen-controls-visible");
      controls.inert = true;
    }
    function revealFullscreenControls() {
      if (
        document.fullscreenElement !== player ||
        performance.now() < fullscreenInputAfter
      )
        return;
      player.classList.add("fullscreen-controls-visible");
      controls.inert = false;
      fullscreenControlsUntil = playing ? performance.now() + 5000 : 0;
    }
    player.addEventListener("pointermove", revealFullscreenControls, options);
    player.addEventListener(
      "pointerdown",
      (event) => {
        if (
          document.fullscreenElement === player &&
          performance.now() < fullscreenInputAfter
        )
          return;
        controlPointerHeld = controls.contains(event.target);
        revealFullscreenControls();
        // The film toggles playback, while the control strip keeps its own behavior.
        if (!controls.contains(event.target)) {
          if (event.button === 0) {
            togglePlayback();
          } else if (document.fullscreenElement === player)
            event.preventDefault();
        }
      },
      options,
    );
    const releaseControls = () => {
      if (!controlPointerHeld) return;
      controlPointerHeld = false;
      revealFullscreenControls();
    };
    window.addEventListener("pointerup", releaseControls, options);
    window.addEventListener("pointercancel", releaseControls, options);
    player.addEventListener("keydown", revealFullscreenControls, options);
    player.addEventListener("wheel", revealFullscreenControls, {
      ...options,
      passive: true,
    });
    player.addEventListener(
      "contextmenu",
      (event) => {
        if (document.fullscreenElement !== player) return;
        event.preventDefault();
        revealFullscreenControls();
      },
      options,
    );
    document.addEventListener(
      "fullscreenchange",
      () => {
        const active = document.fullscreenElement === player;
        fullscreenInputAfter = 0;
        fullscreenControlsUntil =
          active && playing ? performance.now() + 5000 : 0;
        controlPointerHeld = false;
        player.classList.toggle("fullscreen-controls-visible", active);
        controls.inert = false;
        full.setAttribute("aria-pressed", String(active));
        // Display mode changes preserve the timeline and playback state.
        last = null;
        resize();
        render();
      },
      options,
    );
    range.addEventListener(
      "input",
      () => {
        const value = Number(range.value) || 0;
        pause();
        time = Math.max(0, Math.min(duration, value));
        render();
      },
      options,
    );
    // Capture the value before pause updates the slider.
    range.addEventListener(
      "pointerdown",
      () => {
        pause();
      },
      options,
    );
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) {
          resume = playing;
          pause();
        } else if (resume) {
          resume = false;
          playing = true;
          revealFullscreenControls();
          last = null;
          render();
          schedule();
        }
      },
      options,
    );
    window.addEventListener(
      "app:view",
      (event) => {
        if (event.detail !== "library") {
          resume = false;
          pause();
        }
      },
      options,
    );
    window.addEventListener("ivs:appearance-change", appearance, options);
    window.addEventListener("ivs:language-change", components, options);
    reduced.addEventListener(
      "change",
      () => {
        if (reduced.matches) pause();
      },
      options,
    );
    frame.addEventListener(
      "load",
      async () => {
        try {
          const bundle = await window.desktop.translations();
          if (disposed || !frame.isConnected) return;
          translator = I18nCore.create(bundle.catalogues, i18n.locale);
          doc = frame.contentDocument;
          film = doc.querySelector(".promo-film");
          if (!film) throw new Error("Could not load promo.");
          appearance();
          components();
          resize();
          play.disabled = range.disabled = loop.disabled = false;
          full.disabled = !document.fullscreenEnabled;
          page.dataset.ready = "true";
          if (autoplay) togglePlayback();
        } catch (error) {
          if (!disposed) {
            i18n.text(caption, i18n.m("Could not load promo."));
            if (compact) page.append(caption);
            page.dataset.error = "true";
          }
        }
      },
      options,
    );
    frame.src = "promos-player.html";
    return () => {
      disposed = true;
      playing = false;
      events.abort();
      music.dispose();
      observer.disconnect();
      if (raf !== null) cancelAnimationFrame(raf);
      page.remove();
    };
  }
  let closeSetupPromo = null;
  function openSetup() {
    if (document.body.dataset.firstSetup !== "true") return;
    if (closeSetupPromo) return;
    const previousFocus =
      document.getElementById("setup-play-promo") || document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.id = "setup-promo-player";
    dialog.className = "setup-promo-player";
    i18n.attr(dialog, "aria-label", i18n.m("v{0} promo", { 0: "0.8.0" }));
    document.body.append(dialog);
    let dispose = () => {};
    const close = (completed = false) => {
      if (closeSetupPromo !== close) return;
      closeSetupPromo = null;
      window.removeEventListener("app:view", onView);
      window.removeEventListener("setup:complete", onComplete);
      if (
        document.fullscreenElement &&
        dialog.contains(document.fullscreenElement)
      )
        document.exitFullscreen().catch(() => {});
      dispose();
      dialog.close();
      dialog.remove();
      const next =
        completed === true
          ? document.getElementById("setup-continue")
          : previousFocus;
      if (next?.isConnected) next.focus();
    };
    const onView = (event) => {
      if (event.detail !== "setup") close();
    };
    const onComplete = () => close(true);
    closeSetupPromo = close;
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      if (!document.fullscreenElement) close();
    });
    dialog.addEventListener("close", close);
    window.addEventListener("app:view", onView);
    window.addEventListener("setup:complete", onComplete);
    dispose = mount(dialog, {
      compact: true,
      autoplay: true,
      loopByDefault: true,
      onClose: close,
    });
    dialog.showModal();
  }
  window.Promos = Object.freeze({ mount, openSetup });
})();
