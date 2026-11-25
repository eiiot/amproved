// @title Keep your tab in each Space
// @description Going back to a Space opens the tab you were on, not the Space's own tab.
//
// Amp keeps each Space's open tabs, but going back to a Space from the sidebar always shows its
// own tab. This remembers, per Space and per browser tab, which thread tab was selected (the
// ?thread= of /threads/<space>), and sends a plain press or click on a link to that Space to
// /threads/<space>?thread=<tab> instead, which Amp opens on that tab directly.
(() => {
  window.dispatchEvent(new Event('amp-tweaks:teardown:space-tabs'));
  const cleanups = [];
  const on = (target, type, fn, options) => {
    target.addEventListener(type, fn, options);
    cleanups.push(() => target.removeEventListener(type, fn, options));
  };
  on(window, 'amp-tweaks:teardown:space-tabs', () => {
    for (const cleanup of cleanups) cleanup();
  });

  const KEY = 'amproved:space-tabs';
  let guard = null; // { id, tab, until }: a Space just opened on a remembered tab
  const load = () => {
    try {
      return JSON.parse(sessionStorage.getItem(KEY)) ?? {};
    } catch {
      return {};
    }
  };
  const threadPath = (url) => url.pathname.match(/^\/threads\/(T-[\w-]+)$/)?.[1] ?? null;

  // Every URL change: /threads/<id>?thread=<tab> records the tab, /threads/<id> alone forgets it.
  function record() {
    const url = new URL(location.href);
    const id = threadPath(url);
    if (!id) return;
    // Right after it opens a Space on a remembered tab, Amp sometimes switches the Space to another
    // tab on its own (its synced view state arriving late). Until you press something, switch back.
    if (guard && performance.now() < guard.until && guard.id === id && url.searchParams.get('thread') !== guard.tab) {
      const tab = guard.tab;
      setTimeout(() => tabButton(tab)?.click(), 0);
      return;
    }
    const tabs = load();
    const tab = url.searchParams.get('thread');
    if (tab === (tabs[id] ?? null)) return;
    if (tab) tabs[id] = tab;
    else delete tabs[id];
    sessionStorage.setItem(KEY, JSON.stringify(tabs));
  }
  if (window.navigation) on(navigation, 'currententrychange', record);
  on(window, 'popstate', record);
  record();

  // The link to a Space with a remembered tab, for a plain primary press or click on it.
  function target(e) {
    if (e.button !== 0 || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return null;
    const a = e.target.closest?.('a[href]');
    // Rows and cards that peek opens are threads in a Space, not Spaces.
    if (!a || a.matches('[data-worker-thread-open], [data-amp-thread-card]') || a.target === '_blank') return null;
    const url = new URL(a.href, location.href);
    const id = url.origin === location.origin && !url.search && threadPath(url);
    const tab = id && id !== threadPath(new URL(location.href)) && load()[id];
    return tab ? { a, id, tab } : null;
  }

  // Amp's sidebar switches Spaces on pointerdown, before the click; the click that follows then
  // goes nowhere. Enter on a focused link sends only the click.
  let pressed = null;
  let going = null;
  const tabButton = (tab) =>
    document.querySelector(`[data-thread-main-pane] [data-pane-tab-strip] [data-scrollable-tab-id="thread:${CSS.escape(tab)}"] [role=tab]`);
  on(window, 'keydown', () => (guard = null), true);
  function onEvent(e) {
    if (going && e.target === going) return;
    if (e.type === 'pointerdown' && e.isTrusted) guard = null;
    if (e.type === 'click' && pressed) {
      const was = pressed;
      pressed = null;
      if (e.target.closest?.('a[href]') === was) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
    }
    if (e.type === 'pointerdown') pressed = null;
    if (e.type === 'pointerdown' && !e.isPrimary) return;
    const hit = target(e);
    if (!hit) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === 'pointerdown') pressed = hit.a;
    guard = { id: hit.id, tab: hit.tab, until: performance.now() + 2500 };
    // A plain link, which SvelteKit's router follows with the query kept.
    const go = document.createElement('a');
    go.href = `/threads/${hit.id}?thread=${encodeURIComponent(hit.tab)}`;
    go.hidden = true;
    document.body.append(go);
    going = go;
    try {
      go.click();
    } finally {
      going = null;
      go.remove();
    }
  }

  // Amp's own listeners run in the order they were added, so the first copy of this feature, which
  // runs before Amp's code, adds the listeners for good; later copies (live updates) swap the handler.
  if (!window.__ampSpaceTabs) {
    window.__ampSpaceTabs = { handler: null };
    for (const type of ['pointerdown', 'click']) window.addEventListener(type, (e) => window.__ampSpaceTabs.handler?.(e), true);
  }
  window.__ampSpaceTabs.handler = onEvent;
  cleanups.push(() => window.__ampSpaceTabs.handler === onEvent && (window.__ampSpaceTabs.handler = null));
})();
