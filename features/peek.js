// @title Peek at a thread
// @description Space threads open in a floating preview instead of a new tab.
//
// Arc-style peek for a Space's worker rows and thread cards. A plain click on a row shows an empty floating card at
// once, over a still snapshot of the tab you were on; once that has painted, the click goes on to
// Amp, which opens the thread in its own tab, shown as the card with its tab chip hidden. Expand leaves it as the
// ordinary Amp tab; Esc, the close button, or a click outside closes that tab and goes back.
// Shift, Option, ⌘ or Ctrl with the click skips the peek.
(() => {
  window.dispatchEvent(new Event('amp-tweaks:teardown:peek'));
  const cleanups = [];
  const on = (target, type, fn, options) => {
    target.addEventListener(type, fn, options);
    cleanups.push(() => target.removeEventListener(type, fn, options));
  };
  on(window, 'amp-tweaks:teardown:peek', () => {
    endPeek(false);
    dropStaged();
    for (const cleanup of cleanups) cleanup();
  });
  // An earlier version of this feature replaced window.open; put it back.
  if (window.__ampTweaksNativeOpen) window.open = window.__ampTweaksNativeOpen;

  // Worker rows in the Space's threads column, and thread cards in its transcript.
  const ROW = 'a[data-worker-thread-open], a[data-amp-thread-card]';
  const PANE = '[data-thread-main-pane]';
  let peek = null;

  // The Space's tab strip is the first in its pane; each tab is a [data-scrollable-tab-id]: "agent"
  // for the Space's own tab, "thread:<id>" for a thread.
  const spaceStrip = () => document.querySelector(`${PANE} [data-pane-tab-strip]`);
  const selectedTab = () =>
    spaceStrip()?.querySelector('[data-scrollable-tab-id]:has([role=tab][aria-selected=true])')?.dataset.scrollableTabId ?? null;
  const tabFor = (key) => spaceStrip()?.querySelector(`[data-scrollable-tab-id="${CSS.escape(key)}"]`);

  function onClick(e) {
    if (e.button !== 0 || e.defaultPrevented || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
    const a = e.composedPath().find((n) => n instanceof Element && n.matches?.(ROW));
    if (!a || replaying) return;
    const id = new URL(a.href).pathname.split('/').pop();
    if (peek?.id === id) return;
    if (peek) endPeek(true);
    if (tabFor(`thread:${id}`)) return; // already an open tab: just switch to it
    e.preventDefault();
    e.stopImmediatePropagation();
    startPeek(id, a);
  }

  // Runs fn after the next frame has painted (a task queued from requestAnimationFrame runs after
  // the paint), so slow work in fn cannot hold back what is on screen now.
  function afterPaint(fn) {
    let done = false;
    const once = () => !done && ((done = true), fn());
    requestAnimationFrame(() => setTimeout(once, 0));
    setTimeout(once, 150); // no frames in a background tab
  }
  let replaying = false;
  // Amp handles thread-card clicks in its own capturing listener on window, and listeners there run
  // in the order they were added. So the first copy of this feature, which runs before Amp's code,
  // adds one listener for good; every copy after it (live updates) only swaps the handler it calls.
  if (!window.__ampPeekClick) {
    window.__ampPeekClick = { handler: null };
    window.addEventListener('click', (e) => window.__ampPeekClick.handler?.(e), true);
  }
  window.__ampPeekClick.handler = onClick;
  cleanups.push(() => window.__ampPeekClick.handler === onClick && (window.__ampPeekClick.handler = null));

  // Hovering a row starts the requests Amp makes first when it opens that thread; when Amp asks for
  // the same URL within 30 s, it gets that response instead of waiting for a new one.
  const prefetched = new Map(); // path -> { response: Promise<Response>, at }
  const firstRequests = (id) => [`/threads/${id}/__data`, `/api/threads/${id}/transcript-outline`];
  const nativeFetch = window.__ampTweaksNativeFetch ?? window.fetch;
  window.__ampTweaksNativeFetch = nativeFetch;
  window.fetch = function (input, init) {
    if (typeof input === 'string' || input instanceof URL) {
      const u = new URL(input, location.href);
      const hit = u.origin === location.origin && !u.search && (!init?.method || init.method === 'GET') && prefetched.get(u.pathname);
      if (hit && Date.now() - hit.at < 30_000) {
        prefetched.delete(u.pathname);
        return hit.response.then((r) => r.clone()).catch(() => nativeFetch.call(this, input, init));
      }
    }
    return nativeFetch.apply(this, arguments);
  };
  cleanups.push(() => (window.fetch = nativeFetch));

  let hoverTimer = null;
  on(document, 'pointerover', (e) => {
    const a = e.target.closest?.(ROW);
    clearTimeout(hoverTimer);
    if (!a) {
      if (staged && !e.target.closest?.('[data-worker-group]')) dropStaged();
      return;
    }
    const id = new URL(a.href).pathname.split('/').pop();
    if (tabFor(`thread:${id}`)) return;
    hoverTimer = setTimeout(() => {
      requestIdleCallback(stageSnapshot, { timeout: 200 });
      for (const path of firstRequests(id)) {
        const old = prefetched.get(path);
        if (old && Date.now() - old.at < 20_000) continue;
        prefetched.set(path, { response: nativeFetch.call(window, path, { credentials: 'include' }), at: Date.now() });
      }
    }, 60);
  });

  // The still copy of the current tab's pane that shows behind the card. Laying out a copy of a
  // long thread takes tens of milliseconds, so hovering a row makes it in idle time, hidden right
  // after the live pane (where Amp's styles that depend on the pane's ancestors apply to it the
  // same way); the click only reveals it. A copy older than a few seconds is made again.
  let staged = null; // { snapshot, pane, at }

  function makeSnapshot(pane) {
    const rect = pane.getBoundingClientRect();
    const snapshot = pane.cloneNode(true);
    snapshot.inert = true;
    snapshot.classList.add('amp-peek-snapshot', 'amp-peek-staged');
    Object.assign(snapshot.style, {
      left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
    });
    // Subtrees off screen keep their size but skip layout and paint; scroll positions carry over.
    const offscreen = (b) => b.bottom < 0 || b.top > innerHeight || b.right < 0 || b.left > innerWidth;
    const scrolled = [];
    const walk = (a, b) => {
      if (a.scrollTop || a.scrollLeft) scrolled.push([b, a.scrollTop, a.scrollLeft]);
      for (let i = 0; i < a.children.length; i++) {
        const x = a.children[i], y = b.children[i];
        const r = x.getBoundingClientRect();
        if ((r.width || r.height) && offscreen(r)) {
          y.style.contentVisibility = 'hidden';
          y.style.containIntrinsicSize = `${r.width}px ${r.height}px`;
        } else walk(x, y);
      }
    };
    walk(pane, snapshot);
    // A cloned canvas starts blank: copy the pixels in (the tab and row icons are drawn on canvases).
    const canvases = snapshot.querySelectorAll('canvas');
    pane.querySelectorAll('canvas').forEach((from, i) => {
      const to = canvases[i];
      if (!to || !from.width || !from.height) return;
      try {
        to.getContext('2d')?.drawImage(from, 0, 0);
      } catch {}
    });
    pane.after(snapshot);
    for (const [el, top, left] of scrolled) el.scrollTo(left, top);
    return snapshot;
  }

  function dropStaged() {
    staged?.snapshot.remove();
    staged = null;
  }

  function stageSnapshot() {
    ensureStyle();
    const pane = document.querySelector(PANE);
    if (!pane || peek || (staged && staged.pane === pane && Date.now() - staged.at < 3000)) return;
    dropStaged();
    staged = { snapshot: makeSnapshot(pane), pane, at: Date.now() };
  }

  function takeSnapshot(pane) {
    const fresh = staged && staged.pane === pane && Date.now() - staged.at < 5000 && staged.snapshot;
    staged = null;
    if (fresh) return fresh;
    document.querySelectorAll('.amp-peek-staged').forEach((el) => el.remove());
    return makeSnapshot(pane);
  }

  function startPeek(id, row) {
    ensureStyle();
    const app = document.getElementById('app-container');
    const pane = document.querySelector(PANE);
    if (!app || !pane) return;
    const prevTab = selectedTab();

    const snapshot = takeSnapshot(pane);
    snapshot.classList.remove('amp-peek-staged');

    const backdrop = document.createElement('div');
    backdrop.className = 'amp-peek-backdrop';
    // The card's frame, shown at once while Amp renders the thread into the card above it.
    const shell = document.createElement('div');
    shell.className = 'amp-peek-shell';
    shell.innerHTML = '<div class="amp-peek-spinner"></div>';
    const bar = document.createElement('div');
    bar.className = 'amp-peek-bar';
    bar.innerHTML = `
      <button class="amp-peek-expand" title="Keep as a tab">${EXPAND_ICON}</button>
      <button class="amp-peek-close" title="Close (Esc)">${CLOSE_ICON}</button>`;
    bar.querySelector('.amp-peek-expand').addEventListener('click', () => endPeek(false));
    bar.querySelector('.amp-peek-close').addEventListener('click', () => endPeek(true));
    backdrop.addEventListener('click', () => endPeek(true));
    // The thread's title, over the card's top-left corner: from the card or row that was clicked at
    // once, then from Amp's own (hidden) tab chip for the thread once it exists.
    const title = document.createElement('div');
    title.className = 'amp-peek-title';
    const titleText = document.createElement('span');
    titleText.textContent =
      row.querySelector('[data-amp-thread-link-text], [data-worker-thread-title]')?.textContent.trim() ?? '';
    title.append(titleText);
    // And its icon: a copy of Amp's own for the thread (the row's, or any on the page).
    const addIcon = () => {
      if (title.querySelector('svg')) return;
      const svg = [...document.querySelectorAll(`svg[data-thread-id="${CSS.escape(id)}"]`)].find((s) => !title.contains(s));
      if (svg) title.prepend(svg.cloneNode(true));
    };
    addIcon();

    // The snapshot goes right after the live pane, so Amp's styles that depend on the pane's
    // ancestors (its padding, its background) apply to it the same way. The backdrop and buttons go
    // inside .app-frame (z-index: 2), the stacking context the live pane's z-index counts in; fixed
    // positioning still places them against the viewport, over the rail too.
    (pane.closest('.app-frame') ?? app).append(backdrop, shell, bar, title);

    const style = document.createElement('style');
    style.textContent = `[data-scrollable-tab-id="thread:${id}"] { display: none !important; }`;
    document.head.append(style);

    // When the thread stops being the one shown (another tab chosen, another page), the peek ends
    // and the tab stays.
    let seen = false;
    const watch = setInterval(() => {
      const here = new URLSearchParams(location.search).get('thread') === id;
      if (here) seen = true;
      else if (seen) endPeek(false);
      const chip = tabFor(`thread:${id}`)?.textContent.trim();
      if (chip && chip !== titleText.textContent) titleText.textContent = chip;
      addIcon();
    }, 200);

    const current = (peek = { id, prevTab, snapshot, style, parts: [backdrop, shell, bar, title], watch, opened: false });
    afterPaint(() => {
      if (peek !== current) return;
      current.opened = true;
      document.documentElement.dataset.ampPeek = '';
      replaying = true;
      try {
        row.click();
      } finally {
        replaying = false;
      }
    });
  }

  function endPeek(close) {
    if (!peek) return;
    const { id, prevTab, snapshot, style, parts, watch, opened } = peek;
    peek = null;
    clearInterval(watch);
    if (!close || !opened) {
      delete document.documentElement.dataset.ampPeek;
      for (const part of [...parts, snapshot, style]) part.remove();
      return;
    }
    // Closing looks instant: this frame only fades out the card and its overlays, uncovering the
    // snapshot of the tab you were on (an inline opacity restyles only the element, and removing
    // them now would cost a slow frame). After it has painted, Amp switches back to that tab under
    // the snapshot and the overlays go; the snapshot goes once Amp has drawn the tab.
    const card = document.querySelector(`${PANE}:not(.amp-peek-snapshot)`);
    for (const el of [card, ...parts]) if (el) el.style.opacity = '0';
    const blocker = document.createElement('div'); // the faded card would still take clicks
    blocker.className = 'amp-peek-blocker';
    parts[0].parentElement?.append(blocker);
    afterPaint(() => {
      for (const part of parts) part.remove();
      delete document.documentElement.dataset.ampPeek;
      if (card) card.style.opacity = '';
      // Back to the tab that was showing first, then close the peeked one, which is then not the
      // selected tab, so Amp has no reason to choose a neighbour.
      if (prevTab) tabFor(prevTab)?.querySelector('[role=tab]')?.click();
      tabFor(`thread:${id}`)?.querySelector('[data-tab-close]')?.click();
      afterPaint(() => {
        snapshot.remove();
        blocker.remove();
        style.remove();
      });
    });
  }

  on(window, 'keydown', (e) => {
    // An open lightbox, menu or other dialog (Amp's are bits-ui, in <body>) closes first, on its own.
    const overlay = '[role=dialog][data-state=open], [role=alertdialog][data-state=open], [role=menu][data-state=open], [role=listbox], dialog[open]';
    if (e.key === 'Escape' && peek && !document.querySelector(overlay)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      endPeek(true);
    }
  }, true);

  const page = document.createElement('style');
  page.textContent = `
    html[data-amp-peek] ${PANE}:not(.amp-peek-snapshot) {
      position: fixed !important; inset: 6vh 7vw !important; width: auto !important; height: auto !important;
      z-index: 2147483645; border-radius: 12px; overflow: hidden;
      will-change: opacity; /* its own layer, so Escape can hide it without repainting it */
      background: var(--app-surface-background, var(--background, Canvas));
      box-shadow: 0 0 0 0.5px rgb(0 0 0 / 0.3), 0 24px 80px rgb(0 0 0 / 0.35);
    }
    /* Only the session: no Space tab strip, no Space threads column. The thread's own strip (Agent,
       Portal, ...) shows only when it has a tab besides Agent. */
    html[data-amp-peek] ${PANE}:not(.amp-peek-snapshot) [data-pane-tab-strip]:not([data-thread-main-file-tabs]:not([data-top-row]) *),
    html[data-amp-peek] ${PANE}:not(.amp-peek-snapshot) [data-pane-tab-strip]:not(:has([data-scrollable-tab-id]:not([data-scrollable-tab-id="agent"]))),
    html[data-amp-peek] ${PANE}:not(.amp-peek-snapshot) aside[data-space-threads-column],
    html[data-amp-peek] ${PANE}:not(.amp-peek-snapshot) [data-thread-main-file-tabs] [data-pane-group] > :not(:first-child) { display: none !important; }
    /* A thread whose saved layout splits off file panes shows only its agent pane (the first), full width. */
    html[data-amp-peek] ${PANE}:not(.amp-peek-snapshot) [data-thread-main-file-tabs] [data-pane-group] > :first-child { flex: 1 1 0 !important; }
    @keyframes amp-peek-fade { from { opacity: 0; } }
    .amp-peek-snapshot { position: fixed !important; z-index: 2147483641; pointer-events: none; contain: strict; will-change: transform; }
    /* Revealing it changes only opacity and z-index, neither inherited, so its subtree is not restyled. */
    .amp-peek-blocker { position: fixed; inset: 0; z-index: 2147483647; }
    .amp-peek-shell {
      position: fixed; inset: 6vh 7vw; z-index: 2147483643; border-radius: 12px;
      background: var(--app-surface-background, Canvas); display: grid; place-items: center;
      box-shadow: 0 0 0 0.5px rgb(0 0 0 / 0.3), 0 24px 80px rgb(0 0 0 / 0.35);
    }
    .amp-peek-spinner {
      width: 18px; height: 18px; border-radius: 50%; opacity: 0.5;
      border: 2px solid color-mix(in srgb, currentColor 25%, transparent); border-top-color: currentColor;
      animation: amp-peek-spin 700ms linear infinite;
    }
    @keyframes amp-peek-spin { to { transform: rotate(360deg); } }
    .amp-peek-staged { opacity: 0 !important; z-index: -1 !important; }
    .amp-peek-backdrop {
      position: fixed; inset: 0; z-index: 2147483642; background: rgb(0 0 0 / 0.28);
      animation: amp-peek-fade 160ms ease;
    }
    .amp-peek-bar {
      position: fixed; top: calc(6vh - 34px); right: 7vw; z-index: 2147483646;
      display: flex; gap: 4px; animation: amp-peek-fade 160ms ease;
    }
    .amp-peek-bar button {
      all: unset; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 8px;
      color: #fff; background: rgb(0 0 0 / 0.35); backdrop-filter: blur(8px); cursor: default;
    }
    .amp-peek-bar button:hover { background: rgb(0 0 0 / 0.55); }
    .amp-peek-title {
      position: fixed; top: calc(6vh - 34px); left: 7vw; max-width: calc(86vw - 80px); z-index: 2147483646;
      height: 28px; line-height: 28px; padding: 0 10px; border-radius: 8px; box-sizing: border-box;
      font: 500 13px/28px system-ui, sans-serif; color: #fff; background: rgb(0 0 0 / 0.35); backdrop-filter: blur(8px);
      display: flex; align-items: center; gap: 6px; pointer-events: none;
      animation: amp-peek-fade 160ms ease;
    }
    .amp-peek-title > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .amp-peek-title > svg { width: 15px; height: 15px; flex: none; color-scheme: dark; }
    .amp-peek-title:not(:has(> span:not(:empty))) { display: none; }
  `;
  // At document start there may be no element to add it to yet; then it goes in on first use.
  const ensureStyle = () => page.isConnected || (document.head ?? document.documentElement)?.append(page);
  ensureStyle();
  cleanups.push(() => page.remove());

  const EXPAND_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5h4v4M13.5 2.5 8.5 7.5M6.5 13.5h-4v-4M2.5 13.5l5-5"/></svg>`;
  const CLOSE_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>`;
})();
