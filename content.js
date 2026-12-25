// Highlights the subtitle word under the mouse and shows a dictionary card when it is clicked.
(() => {
  // Subtitle text in known players. Text is only read, never changed.
  const SUBTITLES = [
    ".ytp-caption-segment", // YouTube
    ".player-timedtext-text-container", // Netflix
    ".atvwebplayersdk-captions-text", // Prime Video
    ".dss-subtitle-renderer-cue, .hive-subtitle-renderer-line", // Disney+
    "[data-testid='CueBoxContainer'], [class^='TextCue-']", // Max
    ".ClosedCaption__outband, .CaptionBox, .caption-text-box", // Hulu
    ".bmpui-ui-subtitle-label", // Bitmovin (Crunchyroll and others)
    ".jw-text-track-cue", // JW Player
    ".vjs-text-track-cue", // Video.js
    ".plyr__caption",
    ".shaka-text-container",
    ".theoplayer-texttracks",
    ".fp-captions",
    ".mejs__captions-text",
    "[data-part='cue']", // Vidstack
    ".art-subtitle",
    ".dplayer-subtitle",
  ].join();
  const GENERIC = "[class*='subtitle' i], [class*='caption' i], [class*='timedtext' i]";
  const CONTROLS = "button, a, menu, select, [role='menu'], [role='menuitem'], [role='button'], [role='dialog'], [role='listbox']";

  const settings = { enabled: true, native: navigator.language.split("-")[0], source: "auto", pause: true };
  let roots = [document]; // the document plus any shadow roots that may hold a player
  let videos = [];
  let recentText = "";
  let detected = "";

  const alive = () => !!chrome.runtime?.id; // false after the extension is updated
  const ask = async (msg) => {
    const r = await chrome.runtime.sendMessage({ to: "background", ...msg });
    if (!r) throw new Error("No answer from the dictionary");
    if (r.error) throw new Error(r.error);
    return r;
  };

  chrome.storage.sync.get(settings).then((s) => Object.assign(settings, s));
  chrome.storage.onChanged.addListener((changes) => {
    for (const [k, v] of Object.entries(changes)) if (k in settings && v.newValue !== undefined) settings[k] = v.newValue;
    if (!settings.enabled) close(), setHovered(null);
    drawCues();
  });

  // ---------------------------------------------------------------- Interface

  const h = (tag, cls, ...kids) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    el.append(...kids.filter((k) => k != null && k !== ""));
    return el;
  };

  const css = `
    :host { all: initial !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important;
      max-width: none !important; max-height: none !important; margin: 0 !important; padding: 0 !important; border: 0 !important;
      background: none !important; overflow: visible !important; pointer-events: none !important; z-index: 2147483647 !important; }
    :host(:not(:popover-open)) { display: none !important; }
    .mark { position: fixed; border-radius: 4px; box-shadow: 0 2px 0 #ffc94d; }
    .mark.on { background: rgb(255 201 77 / .32); }
    .cues { position: fixed; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 4px; }
    .cues span { font: 500 1em/1.35 system-ui, sans-serif; color: #fff; background: rgb(0 0 0 / .75); padding: .1em .45em;
      border-radius: 4px; white-space: pre-line; text-align: center; max-width: 85%; }
    .card { position: fixed; box-sizing: border-box; width: min(380px, calc(100vw - 24px)); overflow: auto; overscroll-behavior: contain;
      pointer-events: auto; cursor: default; user-select: text; padding: 16px 18px; border-radius: 12px; background: #1b202c; color: #e4e7ee;
      border: 1px solid #394154; box-shadow: 0 12px 40px rgb(0 0 0 / .55); font: 14px/1.5 system-ui, sans-serif; text-align: start;
      scrollbar-width: thin; scrollbar-color: #4a546b transparent; }
    .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 10px; }
    .word { font-size: 21px; font-weight: 650; line-height: 1.25; color: #fff; }
    .soft { color: #a3acbf; }
    .small { font-size: 12.5px; }
    .trans { margin-top: 4px; font-size: 16px; color: #ffc94d; }
    h3 { margin: 14px 0 4px; font: 600 12.5px/1.4 system-ui, sans-serif; color: #a3acbf; }
    ol, ul { margin: 0; padding-inline-start: 20px; }
    ul { padding: 0; list-style: none; }
    li + li { margin-top: 5px; }
    ul li { font-style: italic; color: #cbd1de; }
    :is(:lang(ja), :lang(zh), :lang(ko), :lang(ar)) li { font-style: normal; }
    button { all: unset; cursor: pointer; }
    .save { margin-inline-start: auto; align-self: center; padding: 3px 12px; border-radius: 6px; font-weight: 600; background: #ffc94d; color: #1b202c; }
    .save[aria-pressed="true"] { background: #2b3345; color: #ffc94d; }
    .save:focus-visible { outline: 2px solid #ffc94d; outline-offset: 2px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { padding: 2px 9px; border-radius: 6px; background: #2b3345; color: #e4e7ee; }
    .chip:hover { background: #3a455d; }
    .chip:focus-visible, .more:focus-visible, a:focus-visible { outline: 2px solid #ffc94d; outline-offset: 2px; }
    .more { margin-top: 6px; font-size: 12.5px; color: #a3acbf; text-decoration: underline; text-underline-offset: 2px; }
    .line { margin-top: 14px; padding-top: 12px; border-top: 1px solid #343c4e; }
    .foot { margin-top: 12px; font-size: 11.5px; color: #8f99ad; }
    a { color: inherit; }
    .wait { height: 12px; margin-top: 10px; border-radius: 4px; background: #2b3345; animation: pulse 1.1s ease-in-out infinite alternate; }
    .wait:last-child { width: 60%; }
    @keyframes pulse { to { opacity: .45; } }
    @media (prefers-reduced-motion: reduce) { .wait { animation: none; } }
  `;

  // A popover sits in the browser's top layer, so it stays visible over fullscreen video.
  const host = document.createElement("subtitle-dictionary");
  host.popover = "manual";
  const shadow = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  shadow.adoptedStyleSheets = [sheet];
  // The page owns the cursor, so the pointer over a word is set from there.
  const pointer = new CSSStyleSheet();
  pointer.replaceSync("html[data-subtitle-dictionary-word], html[data-subtitle-dictionary-word] * { cursor: pointer !important; }");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, pointer];
  const marks = h("div");
  const cues = h("div", "cues");
  const card = h("div", "card");
  card.hidden = true;
  shadow.append(cues, marks, card);
  for (const type of ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "wheel"]) {
    host.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
  }

  // Chrome ignores the mouse on everything outside the fullscreen element, so the
  // layer moves inside it. A bare <video> or a component can't hold it; there,
  // onPointer and the wheel listener pass input on to the card.
  function layerParent() {
    const full = document.fullscreenElement;
    const canHold = full && !/^(video|iframe|canvas|img)$/.test(full.localName) && !full.localName.includes("-") && !full.shadowRoot;
    return canHold ? full : document.documentElement;
  }

  function syncLayer(raise) {
    const wanted = !card.hidden || marks.childElementCount > 0 || cues.childElementCount > 0;
    const parent = layerParent();
    if (wanted && host.parentNode !== parent) parent.append(host);
    if (!host.isConnected) return;
    const open = host.matches(":popover-open");
    if (open && (!wanted || raise)) host.hidePopover();
    if (wanted && !host.matches(":popover-open")) host.showPopover();
  }
  // Whatever goes fullscreen last is on top, so put our layer back above it.
  document.addEventListener("fullscreenchange", () => syncLayer(true));

  // ----------------------------------------------------- Finding videos & text

  function scan() {
    const found = [document];
    const visit = (root) => {
      for (const el of root.querySelectorAll("*")) {
        if (!el.localName.includes("-") && !el.shadowRoot) continue;
        const sr = el !== host && (chrome.dom?.openOrClosedShadowRoot?.(el) || el.shadowRoot);
        if (sr) found.push(sr), visit(sr);
      }
    };
    visit(document);
    roots = found;
    videos = roots.flatMap((r) => [...r.querySelectorAll("video")]);
    videos.forEach(adoptNativeCaptions);
  }

  const area = (v) => {
    const r = v.getBoundingClientRect();
    return r.width * r.height;
  };
  const mainVideo = () => videos.filter((v) => v.isConnected && area(v) > 10000).sort((a, b) => (a.paused - b.paused) || area(b) - area(a))[0];

  // Captions drawn by the browser itself can't be hovered. Hide those and draw
  // the same lines here. The track stays "showing" so the site's menu still works.
  const cueSheets = new WeakMap();
  const adopted = new WeakSet();
  function adoptNativeCaptions(video) {
    const root = video.getRootNode();
    if (!cueSheets.has(root)) {
      const s = new CSSStyleSheet();
      s.replaceSync("video[data-subtitle-dictionary]::cue { visibility: hidden !important; color: transparent !important; background: transparent !important; text-shadow: none !important; }");
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, s];
      cueSheets.set(root, s);
    }
    if (adopted.has(video)) return;
    adopted.add(video);
    const hook = (t) => t.addEventListener("cuechange", drawCues);
    [...video.textTracks].forEach(hook);
    video.textTracks.addEventListener("addtrack", (e) => hook(e.track));
    video.textTracks.addEventListener("change", drawCues);
    drawCues();
  }

  const nativeTrack = (v) => v && [...v.textTracks].find((t) => t.mode === "showing" && /^(subtitles|captions)$/.test(t.kind));

  let cueKey = "";
  function drawCues() {
    if (!alive()) return;
    const video = mainVideo();
    const track = settings.enabled && nativeTrack(video);
    for (const v of videos) v.toggleAttribute("data-subtitle-dictionary", v === video && !!track);
    const lines = track ? [...(track.activeCues || [])].filter((c) => c.getCueAsHTML).map((c) => c.getCueAsHTML().textContent.trim()).filter(Boolean) : [];
    if (lines.join("\n\n") !== cueKey) {
      cueKey = lines.join("\n\n");
      cues.replaceChildren(...lines.map((l) => h("span", "", l)));
      syncLayer();
    }
    placeCues();
  }

  let placing = false;
  function placeCues() {
    if (placing) return;
    placing = true;
    const step = () => {
      const video = cues.childElementCount && mainVideo();
      if (!video) return (placing = false);
      const r = video.getBoundingClientRect();
      const size = Math.max(14, Math.min(r.height * 0.05, 44));
      Object.assign(cues.style, { left: `${r.left}px`, width: `${r.width}px`, top: `${r.top}px`, height: `${r.height * 0.87}px`, fontSize: `${size}px` });
      requestAnimationFrame(step);
    };
    step();
  }

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
  };

  function subtitleElements() {
    const own = [...cues.children];
    if (own.length) return own;
    let found = roots.flatMap((r) => [...r.querySelectorAll(SUBTITLES)]).filter(visible);
    if (!found.length) {
      // Unknown player: accept short text named like a subtitle that lies over the video.
      const v = mainVideo()?.getBoundingClientRect();
      if (!v) return [];
      found = roots.flatMap((r) => [...r.querySelectorAll(GENERIC)]).filter((el) => {
        const text = el.textContent.trim();
        if (!text || text.length > 250 || !visible(el) || el.closest(CONTROLS) || el.querySelector(CONTROLS)) return false;
        const r = el.getBoundingClientRect();
        return r.left >= v.left - 5 && r.right <= v.right + 5 && r.top >= v.top && r.bottom <= v.bottom + 5;
      });
    }
    return found.filter((el) => !found.some((o) => o !== el && o.contains(el)));
  }

  const currentLine = (els) => els.map((e) => e.innerText ?? e.textContent).join(" ").replace(/\s+/g, " ").trim();

  // ----------------------------------------------------------------- Language

  async function noteLanguage(line) {
    if (!line || recentText.endsWith(line)) return;
    recentText = `${recentText} ${line}`.slice(-500);
    const r = await chrome.i18n.detectLanguage(recentText);
    const top = r.languages[0];
    if (top && top.language !== "und" && (r.isReliable || !detected)) detected = top.language.split("-")[0].replace("iw", "he");
  }

  function subtitleLanguage() {
    if (settings.source !== "auto") return settings.source;
    return nativeTrack(mainVideo())?.language?.split("-")[0].toLowerCase() || detected || "en";
  }

  setInterval(() => {
    if (!alive() || document.hidden || !settings.enabled) return;
    if (!videos.some((v) => v.isConnected && !v.paused)) return;
    drawCues();
    noteLanguage(currentLine(subtitleElements()));
  }, 1000);
  setInterval(() => alive() && !document.hidden && scan(), 3000);
  scan();

  // -------------------------------------------------------- Word under pointer

  const within = (r, x, y, pad = 2) => x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;

  // l'homme → homme, qu'il → il, dell'acqua → acqua
  const ELISION = /^(?:\p{L}{1,2}|jusqu|lorsqu|puisqu|dell|all|dall|nell|sull|quell|quest|bell|sant)['’](?=[\p{L}])/iu;
  const WHOLE = /^(aujourd|quelqu|presqu|entr)['’]/i;

  function wordAt(x, y) {
    const els = subtitleElements();
    for (const el of els) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode()); ) {
        const range = document.createRange();
        range.selectNodeContents(node);
        if (![...range.getClientRects()].some((r) => within(r, x, y))) continue;
        const lang = subtitleLanguage();
        let segmenter;
        try {
          segmenter = new Intl.Segmenter(lang, { granularity: "word" });
        } catch {
          segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
        }
        for (const s of segmenter.segment(node.data)) {
          if (!s.isWordLike || !/\p{L}/u.test(s.segment)) continue;
          let { segment, index } = s;
          const parts = [];
          const cut = /^(fr|it|ca)$/.test(lang) && !WHOLE.test(segment) && segment.match(ELISION)?.[0].length;
          if (cut) parts.push([index, segment.slice(0, cut)], [index + cut, segment.slice(cut)]);
          else parts.push([index, segment]);
          for (const [from, text] of parts) {
            range.setStart(node, from);
            range.setEnd(node, from + text.length);
            if ([...range.getClientRects()].some((r) => within(r, x, y, 1))) {
              return { text, range, lang, line: currentLine(els), candidates: candidatesFor(node.data, from, text, lang) };
            }
          }
        }
      }
    }
    return null;
  }

  /** Spellings to try in the dictionary, best first. */
  function candidatesFor(data, from, text, lang) {
    const word = text.replace(/’/g, "'");
    const forms = (w) => {
      const lower = w.toLocaleLowerCase(lang);
      const title = w[0].toLocaleUpperCase(lang) + lower.slice(1);
      const shouting = w.length > 1 && w === w.toLocaleUpperCase(lang) && w !== lower;
      const startsSentence = /(^|[.!?…:♪–—\-"«“¿¡(\]])\s*$/u.test(data.slice(0, from));
      if (w === lower) return [w];
      return shouting ? [lower, title, w] : startsSentence ? [lower, w] : [w, lower];
    };
    const out = [];
    // peut-être, mother-in-law
    const before = data.slice(0, from).match(/[\p{L}'’-]+-$/u)?.[0] || "";
    const after = data.slice(from + text.length).match(/^-[\p{L}'’-]+/u)?.[0] || "";
    if (before || after) out.push((before + word + after).replace(/’/g, "'").toLocaleLowerCase(lang));
    out.push(...forms(word));
    if (/'s$/i.test(word)) out.push(...forms(word.slice(0, -2)));
    return [...new Set(out)];
  }

  // -------------------------------------------------------------- Interaction

  let current = null; // the word the card is about
  let hovered = null; // the word a click would look up
  let drawing = false;
  let frame;
  let pausedVideo = null;
  let request = 0;

  const sameWord = (a, b) =>
    a && b && a.text === b.text && a.range.startContainer === b.range.startContainer && a.range.startOffset === b.range.startOffset;

  const overCard = (x, y) => !card.hidden && within(card.getBoundingClientRect(), x, y, 0);

  /** A real button lying over the subtitles keeps its own click. Full-screen play overlays don't count. */
  function overControl(e) {
    const control = e.composedPath().find((n) => n instanceof Element && n.matches("button, a, input, select, [role='button'], [role='slider'], [role^='menu']"));
    if (!control) return false;
    const video = mainVideo();
    const r = control.getBoundingClientRect();
    return !video || r.width * r.height < area(video) / 3;
  }

  const wordUnder = (e) => (overCard(e.clientX, e.clientY) || overControl(e) ? null : wordAt(e.clientX, e.clientY));
  const active = () => alive() && settings.enabled && (videos.length > 0 || current);

  function setHovered(hit) {
    if (!hit === !hovered && (!hit || sameWord(hit, hovered))) return;
    hovered = hit;
    document.documentElement.toggleAttribute("data-subtitle-dictionary-word", !!hit);
    draw();
  }

  // Listeners sit on window in the capture phase, so players can't swallow the event first.
  addEventListener(
    "mousemove",
    (e) => {
      if (!active()) return setHovered(null);
      cancelAnimationFrame(frame);
      const { clientX: x, clientY: y } = e;
      const blocked = overControl(e);
      frame = requestAnimationFrame(() => setHovered(blocked || overCard(x, y) ? null : wordAt(x, y)));
    },
    true,
  );
  document.addEventListener("mouseleave", () => {
    cancelAnimationFrame(frame);
    setHovered(null);
  });

  // A click on a word, or one that dismisses the card, must not reach the
  // player, which would play or pause the video.
  let press = null;
  function onPointer(e) {
    if (!e.isTrusted) return; // our own click passed on to a card button
    if (e.type === "pointerdown") {
      press = null;
      if (e.button !== 0 || !active()) return;
      const onCard = overCard(e.clientX, e.clientY);
      if (onCard && e.composedPath().includes(host)) return; // the card handles it itself
      const hit = onCard ? null : wordUnder(e);
      if (onCard) press = { onCard };
      else if (hit || (current && !overControl(e))) press = { hit };
    }
    if (!press) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type !== "click" || press.done) return;
    press.done = true;
    if (press.onCard) {
      [...card.querySelectorAll("button, a")].find((b) => within(b.getBoundingClientRect(), e.clientX, e.clientY, 0))?.click();
    } else if (press.hit && !sameWord(press.hit, current)) open(press.hit);
    else close();
  }
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"]) addEventListener(type, onPointer, true);

  addEventListener(
    "wheel",
    (e) => {
      if (!overCard(e.clientX, e.clientY) || e.composedPath().includes(host)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      card.scrollTop += e.deltaY;
    },
    { capture: true, passive: false },
  );

  addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !current) return;
      e.stopImmediatePropagation();
      close();
    },
    true,
  );

  // Pressing play from the player or keyboard means the viewer is done reading.
  const onPlay = () => current && close();

  function open(hit) {
    current = hit;
    const video = mainVideo();
    if (settings.pause && video && !video.paused) {
      video.pause();
      pausedVideo = video;
      video.addEventListener("play", onPlay, { once: true });
    }
    noteLanguage(hit.line);
    card.hidden = false;
    syncLayer(true);
    draw();
    show(hit.candidates, hit.lang, hit.line);
  }

  function close() {
    current = null;
    request++;
    card.hidden = true;
    syncLayer();
    pausedVideo?.removeEventListener("play", onPlay);
    if (pausedVideo?.paused) pausedVideo.play().catch(() => {});
    pausedVideo = null;
  }

  /** Keeps the highlights and card on their words when the player moves its subtitles. */
  let anchor;
  function draw() {
    if (drawing) return;
    drawing = true;
    const step = () => {
      const words = [current, sameWord(current, hovered) ? null : hovered].filter(Boolean);
      const rects = words.map((w) => [...w.range.getClientRects()].filter((r) => r.width));
      marks.replaceChildren(
        ...rects.flatMap((list, i) =>
          list.map((r) => {
            const m = h("div", words[i] === current ? "mark on" : "mark");
            Object.assign(m.style, { left: `${r.left - 2}px`, top: `${r.top}px`, width: `${r.width + 4}px`, height: `${r.height}px` });
            return m;
          }),
        ),
      );
      syncLayer();
      if (!words.length) return (drawing = false);
      if (current) anchor = rects[0][0] || anchor;
      if (current && anchor) {
        const above = anchor.top - 20;
        const below = innerHeight - anchor.bottom - 20;
        const up = above >= Math.min(card.scrollHeight, 260) || above >= below;
        const left = anchor.left + anchor.width / 2 - card.offsetWidth / 2;
        Object.assign(card.style, {
          left: `${Math.max(12, Math.min(left, innerWidth - card.offsetWidth - 12))}px`,
          top: up ? "auto" : `${anchor.bottom + 8}px`,
          bottom: up ? `${innerHeight - anchor.top + 8}px` : "auto",
          maxHeight: `${Math.min(up ? above : below, 460)}px`,
        });
      }
      requestAnimationFrame(step);
    };
    step();
  }

  // --------------------------------------------------------------------- Card

  const inLang = (el, lang) => ((el.lang = lang), (el.dir = "auto"), el);

  async function show(candidates, lang, line) {
    const id = ++request;
    const native = settings.native;
    card.scrollTop = 0;
    card.replaceChildren(
      h("div", "head", inLang(h("span", "word", candidates.at(-1)), lang)),
      h("div", "wait"),
      h("div", "wait"),
    );
    const sentence = h("div");
    if (line && lang !== native && /\s|[^\x00-\u2fff]{3}/.test(line)) {
      ask({ type: "translate", text: line, lang, native }).then(
        (r) => r.text && sentence.append(h("div", "line", h("div", "soft small", "Whole line"), inLang(h("div", "", r.text), native))),
        () => sentence.append(h("div", "line soft small", "The whole line couldn’t be translated right now.")),
      );
    }
    let body;
    try {
      body = render(await ask({ type: "lookup", candidates, lang, native }), lang, native, line);
    } catch (e) {
      const retry = h("button", "chip", "Try again");
      retry.onclick = () => show(candidates, lang, line);
      body = [
        h("div", "head", inLang(h("span", "word", candidates.at(-1)), lang)),
        h("p", "soft", `Couldn’t reach the dictionary. ${alive() ? e.message : "Reload this page to reconnect the extension"}.`),
        retry,
      ];
    }
    if (id === request) card.replaceChildren(...body.filter(Boolean), sentence);
  }

  /** Saved words live in chrome.storage.local, one entry per word and language. */
  function saveButton(d, lang, native, line) {
    const key = `word:${lang}:${d.lemma}`;
    const b = h("button", "save");
    let saved = false;
    const paint = () => {
      b.textContent = saved ? "Saved" : "Save";
      b.ariaPressed = String(saved);
      b.title = saved ? "Remove from saved words" : "Add to saved words";
    };
    paint();
    chrome.storage.local.get(key).then((s) => ((saved = key in s), paint()));
    b.onclick = async () => {
      b.disabled = true;
      try {
        if (saved) await chrome.storage.local.remove(key);
        else await chrome.storage.local.set({ [key]: { ...d, lang, native, line, title: document.title, savedAt: Date.now() } });
        saved = !saved;
        paint();
      } catch {
        b.textContent = alive() ? "Couldn’t save" : "Reload page to save";
      }
      b.disabled = false;
    };
    return b;
  }

  function chips(words, lang) {
    return h("div", "chips", ...words.map((w) => {
      const b = inLang(h("button", "chip", w), lang);
      b.onclick = () => show([w], lang, "");
      return b;
    }));
  }

  function render(d, lang, native, line) {
    const out = [h("div", "head", inLang(h("span", "word", d.lemma), lang), d.ipa && h("span", "soft", `/${d.ipa}/`), saveButton(d, lang, native, line))];
    if (d.lemma !== d.word) out.push(h("div", "soft small", inLang(h("span", "", d.word), lang), d.note ? ` – ${d.note}` : ""));
    if (d.translations.length) {
      const t = inLang(h("div", "trans", d.translations.join(native === "ar" ? "، " : ", ")), native);
      out.push(t);
      if (d.machine) out.push(h("div", "soft small", "Machine translation"));
    }
    if (d.missing) out.push(h("p", "soft", "No dictionary entry. It may be a name, slang, or a word in another language."));

    d.groups.forEach((g, i) => {
      out.push(inLang(h("h3", "", g.pos || "Definition"), d.definitionLang));
      const list = inLang(h("ol", "", ...g.defs.map((x) => h("li", "", x.text))), d.definitionLang);
      out.push(list);
      const rest = [...list.children].slice(i ? 1 : 3);
      if (rest.length) {
        rest.forEach((li) => (li.hidden = true));
        const more = h("button", "more", `${rest.length} more`);
        more.onclick = () => (rest.forEach((li) => (li.hidden = false)), more.remove());
        out.push(more);
      }
    });
    if (d.synonyms.length) out.push(h("h3", "", "Synonyms"), chips(d.synonyms, lang));
    if (d.examples.length) out.push(h("h3", "", "Examples"), inLang(h("ul", "", ...d.examples.map((x) => h("li", "", x))), lang));
    if (d.alsoFormOf.length) out.push(h("h3", "", "Also a form of"), chips(d.alsoFormOf, lang));
    if (d.url) {
      const a = h("a", "", "Wiktionary");
      a.href = d.url;
      a.target = "_blank";
      a.rel = "noreferrer";
      out.push(h("div", "foot", "From ", a, ", CC BY-SA"));
    }
    return out;
  }
})();
