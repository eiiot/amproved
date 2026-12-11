// Amproved's loader in the Amp desktop app. amproved.py serves it at the top of every ampcode.com
// page, with __CATALOG__ replaced by the published features ([{ name, title, description,
// version }]). It runs the ones not turned off, checks every 30 seconds for changed ones, and adds
// an "Amproved" tab beside Amp's settings tabs with a switch for each feature. Turned-off features
// are kept in localStorage, so every Amp window shares them.
(() => {
  const running = ((window.__amproved ??= {}).running ??= {}); // name -> version
  const KEY = 'amproved:disabled';
  let catalog = __CATALOG__;

  const disabled = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY)) ?? [];
    } catch {
      return [];
    }
  };

  const run = (name, version) => {
    const s = document.createElement('script');
    s.src = '/__amproved/feature/' + encodeURIComponent(name) + '.js?v=' + version;
    s.async = false;
    (document.head || document.documentElement).append(s);
    s.remove();
  };

  // Each feature tears down its previous copy when it runs again, and listens for this to stop.
  const apply = () => {
    const off = disabled();
    const want = Object.fromEntries(catalog.filter((f) => !off.includes(f.name)).map((f) => [f.name, f.version]));
    for (const name of Object.keys(running)) {
      if (!(name in want)) {
        window.dispatchEvent(new Event('amp-tweaks:teardown:' + name));
        delete running[name];
      }
    }
    for (const [name, version] of Object.entries(want)) {
      if (running[name] !== version) run(name, version);
      running[name] = version;
    }
    renderRows();
  };

  // The settings tab. Its button copies the classes of Amp's own scope tabs; while it is open,
  // the tab Amp had selected shows as unselected and the settings content is hidden behind the
  // Amproved panel.
  const NAV = 'nav[aria-label="Settings Scope"]';
  const SWITCH =
    'focus-visible:ring-ring focus-visible:ring-offset-background data-[state=checked]:bg-primary data-[state=unchecked]:bg-muted-foreground/20 peer inline-flex shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors motion-reduce:transition-none focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-offset-2 h-5 w-9';
  const THUMB =
    'bg-background data-[state=unchecked]:bg-muted-foreground pointer-events-none block rounded-full shadow-lg ring-0 transition-transform motion-reduce:transition-none data-[state=unchecked]:translate-x-0 size-4 data-[state=checked]:translate-x-4';
  let panel = null;

  const makeTab = (nav) => {
    const model = [...nav.querySelectorAll('a, button')].find((t) => t.getAttribute('aria-pressed') !== 'true');
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.dataset.amprovedTab = '';
    tab.className = model?.className ?? '';
    tab.setAttribute('aria-pressed', 'false');
    tab.setAttribute('aria-label', 'Amproved');
    tab.innerHTML =
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9-1.9 5.1-1.9-5.1-5.1-1.9 5.1-1.9z"/><path d="M19 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></svg><span class="truncate">Amproved</span>';
    tab.addEventListener('click', () => setOpen(true));
    return tab;
  };

  const makePanel = () => {
    const el = document.createElement('main');
    el.className = 'min-w-0';
    el.style.cssText = 'flex:1;min-height:0;overflow-y:auto';
    el.innerHTML = `<div class="mx-auto flex w-full min-w-0 flex-col space-y-4 p-4 sm:p-5" style="max-width:48rem">
      <header class="flex min-h-8 min-w-0 items-center justify-between gap-3">
        <h1 class="text-base font-medium tracking-tight">Amproved</h1>
        <a class="text-xs text-muted-foreground hover:text-foreground" href="https://amproved.eliot.sh" target="_blank">Changelog</a>
      </header>
      <section class="overflow-hidden rounded-md bg-background/80 shadow-sm outline-1 outline-black/5 dark:outline-white/10"><div class="divide-y"></div></section>
    </div>`;
    return el;
  };

  function renderRows() {
    const list = panel?.querySelector('.divide-y');
    if (!list) return;
    const off = disabled();
    list.replaceChildren(
      ...catalog.map((f) => {
        const row = document.createElement('div');
        row.className = 'grid gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center';
        row.innerHTML = `<div class="min-w-0 space-y-1"><div class="font-medium leading-snug text-sm"></div><p class="text-muted-foreground text-xs leading-relaxed"></p></div>
          <div class="flex items-center justify-start sm:justify-end"><button type="button" role="switch" class="${SWITCH}"><span class="${THUMB}"></span></button></div>`;
        row.querySelector('.text-sm').textContent = f.title;
        row.querySelector('p').textContent = f.description;
        const on = !off.includes(f.name);
        const button = row.querySelector('button');
        button.setAttribute('aria-label', f.title);
        button.setAttribute('aria-checked', String(on));
        button.dataset.state = button.firstChild.dataset.state = on ? 'checked' : 'unchecked';
        button.addEventListener('click', () => {
          const rest = disabled().filter((n) => n !== f.name);
          localStorage.setItem(KEY, JSON.stringify(on ? [...rest, f.name] : rest));
          apply();
        });
        return row;
      }),
    );
  }

  function setOpen(open) {
    const nav = document.querySelector(NAV);
    const content = nav?.closest('.settings-modal-chrome')?.querySelector('.settings-modal-content');
    if (!nav || !content) return;
    for (const t of nav.querySelectorAll('a, button')) {
      if ('amprovedTab' in t.dataset) t.setAttribute('aria-pressed', String(open));
      else if (open && t.getAttribute('aria-pressed') === 'true') {
        t.dataset.amprovedWasPressed = '';
        t.setAttribute('aria-pressed', 'false');
        t.classList.add('text-muted-foreground');
      } else if (!open && 'amprovedWasPressed' in t.dataset) {
        delete t.dataset.amprovedWasPressed;
        t.setAttribute('aria-pressed', 'true');
        t.classList.remove('text-muted-foreground');
      }
    }
    content.style.display = open ? 'none' : '';
    if (open) {
      panel ??= makePanel();
      content.after(panel);
      renderRows();
    } else {
      panel?.remove();
    }
  }

  // Amp's settings open and close as a dialog, so this adds the tab whenever its tab bar appears.
  let queued = false;
  const sync = () => {
    queued = false;
    const nav = document.querySelector(NAV);
    if (!nav || nav.querySelector('[data-amproved-tab]')) return;
    if (panel && !panel.isConnected) panel = null;
    nav.append(makeTab(nav));
  };
  new MutationObserver(() => {
    if (!queued) (queued = true), requestAnimationFrame(sync);
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Choosing one of Amp's own tabs closes the Amproved panel.
  addEventListener(
    'click',
    (e) => {
      const t = e.target.closest?.(`${NAV} a, ${NAV} button`);
      if (t && !('amprovedTab' in t.dataset)) setOpen(false);
    },
    true,
  );

  addEventListener('storage', (e) => e.key === KEY && apply());

  apply();
  setInterval(() => {
    fetch('/__amproved/catalog.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => c && ((catalog = c), apply()))
      .catch(() => {});
  }, 30000);
})();
