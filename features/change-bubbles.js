// @title Changes as bubbles
// @description See a thread's changes as nested bubbles, sized by lines changed and colored by additions and deletions.
//
// After Amelia Wattenberger's "Visualizing a Codebase" for GitHub Next: every changed file is a
// circle inside its folders' circles, packed the way d3.pack does. A circle's area is the lines it
// changed, drawn as a pie of its added (green) and deleted (red) lines. The Changes tab gets a
// Diff | Bubbles switch in its header; Bubbles replaces the diff, and clicking a file's bubble goes
// back to the diff at that file. Clicking a folder zooms in to it; clicking around it zooms out.
// The data is Amp's own: /api/threads/<id>/diff-captures/latest, polled while a chart is shown.
(() => {
  window.dispatchEvent(new Event('amp-tweaks:teardown:change-bubbles'));
  const cleanups = [];
  const on = (target, type, fn, options) => {
    target.addEventListener(type, fn, options);
    cleanups.push(() => target.removeEventListener(type, fn, options));
  };
  on(window, 'amp-tweaks:teardown:change-bubbles', () => {
    for (const cleanup of cleanups) cleanup();
    for (const el of document.querySelectorAll('.amp-bubbles, .amp-bubbles-switch')) el.remove();
    for (const el of document.querySelectorAll('[data-amp-bubbles]')) delete el.dataset.ampBubbles;
  });

  // Whether the Changes tab shows bubbles, kept across reloads.
  const KEY = 'amproved:change-bubbles';
  let showBubbles = localStorage.getItem(KEY) === 'on';
  const setShowBubbles = (value) => {
    showBubbles = value;
    localStorage.setItem(KEY, value ? 'on' : 'off');
    apply();
  };

  // The thread a pane shows: a Space's ?thread= tab, or the page's own thread.
  const threadID = () => {
    const url = new URL(location.href);
    return url.searchParams.get('thread') ?? url.pathname.match(/^\/threads\/(T-[\w-]+)/)?.[1] ?? null;
  };

  // ---- Data -------------------------------------------------------------------------------------

  const captures = new Map(); // thread id -> { text, data, at, pending }

  async function loadCapture(id) {
    const cached = captures.get(id);
    if (cached?.pending) return cached.pending;
    if (cached && Date.now() - cached.at < 4000) return cached;
    const pending = (async () => {
      const res = await fetch(`/api/threads/${id}/diff-captures/latest`, { credentials: 'include' });
      if (res.status === 204) return { text: '', data: null, at: Date.now() };
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const data = cached?.text === text ? cached.data : JSON.parse(text);
      return { text, data, at: Date.now() };
    })();
    captures.set(id, { ...cached, pending });
    try {
      const result = await pending;
      captures.set(id, result);
      return result;
    } catch (error) {
      captures.set(id, { ...cached, pending: null, at: Date.now() });
      throw error;
    }
  }

  // The changed files of all of the thread's changes (or the capture's first range). Files in
  // several sections (staged and unstaged, say) add up.
  function changedFiles(capture) {
    const ranges = capture?.ranges ?? [];
    const range = ranges.find((r) => r.kind === 'all') ?? ranges[0];
    if (!range) return [];
    const repoNames = new Map((capture.repositories ?? []).map((r) => [r.key, r.name]));
    const several = new Set(range.sections.map((s) => s.repositoryKey)).size > 1;
    const byPath = new Map();
    for (const section of range.sections) {
      const repo = several ? repoNames.get(section.repositoryKey) ?? section.repositoryKey ?? '' : '';
      for (const f of section.files) {
        const shown = repo ? `${repo}/${f.path}` : f.path;
        const file = byPath.get(shown) ?? { shown, path: f.path, changeType: f.changeType, added: 0, deleted: 0 };
        // A changed line counts as half an addition and half a deletion.
        file.added += f.diffStat.added + f.diffStat.changed / 2;
        file.deleted += f.diffStat.deleted + f.diffStat.changed / 2;
        byPath.set(shown, file);
      }
    }
    return [...byPath.values()];
  }

  // Folders and files as a tree; a folder whose only child is a folder merges with it ("src/lib").
  function buildTree(files) {
    const root = { name: '', children: [] };
    for (const file of files) {
      const parts = file.shown.split('/');
      let node = root;
      for (const part of parts.slice(0, -1)) {
        let child = node.children.find((c) => c.children && c.name === part);
        if (!child) node.children.push((child = { name: part, children: [] }));
        node = child;
      }
      node.children.push({ ...file, name: parts.at(-1), value: Math.max(1, file.added + file.deleted) });
    }
    const finish = (node) => {
      if (!node.children) return node;
      node.children = node.children.map(finish);
      while (node !== root && node.children.length === 1 && node.children[0].children) {
        const only = node.children[0];
        node.name = `${node.name}/${only.name}`;
        node.children = only.children;
      }
      node.value = node.children.reduce((sum, c) => sum + c.value, 0);
      node.count = node.children.reduce((sum, c) => sum + (c.count ?? 1), 0);
      node.added = node.children.reduce((sum, c) => sum + c.added, 0);
      node.deleted = node.children.reduce((sum, c) => sum + c.deleted, 0);
      node.children.sort((a, b) => b.value - a.value);
      return node;
    };
    return finish(root);
  }

  // ---- Circle packing (after d3-hierarchy's pack and packSiblings) -------------------------------

  function place(b, a, c) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d2 = dx * dx + dy * dy;
    if (!d2) {
      c.x = a.x + c.r;
      c.y = a.y;
      return;
    }
    const a2 = (a.r + c.r) ** 2;
    const b2 = (b.r + c.r) ** 2;
    if (a2 > b2) {
      const x = (d2 + b2 - a2) / (2 * d2);
      const y = Math.sqrt(Math.max(0, b2 / d2 - x * x));
      c.x = b.x - x * dx - y * dy;
      c.y = b.y - x * dy + y * dx;
    } else {
      const x = (d2 + a2 - b2) / (2 * d2);
      const y = Math.sqrt(Math.max(0, a2 / d2 - x * x));
      c.x = a.x + x * dx - y * dy;
      c.y = a.y + x * dy + y * dx;
    }
  }

  function intersects(a, b) {
    const dr = a.r + b.r - 1e-6;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    return dr > 0 && dr * dr > dx * dx + dy * dy;
  }

  // How far from the origin the point between a front-chain node and the next one is.
  function score(node) {
    const a = node.circle;
    const b = node.next.circle;
    const ab = a.r + b.r;
    const dx = (a.x * b.r + b.x * a.r) / ab;
    const dy = (a.y * b.r + b.y * a.r) / ab;
    return dx * dx + dy * dy;
  }

  // A small circle enclosing all of circles (Bădoiu–Clarkson: step toward the farthest one).
  function enclose(circles) {
    let x = 0;
    let y = 0;
    for (const c of circles) (x += c.x), (y += c.y);
    x /= circles.length;
    y /= circles.length;
    const farthest = () => {
      let best = null;
      let bestReach = -1;
      for (const c of circles) {
        const reach = Math.hypot(c.x - x, c.y - y) + c.r;
        if (reach > bestReach) (best = c), (bestReach = reach);
      }
      return { circle: best, reach: bestReach };
    };
    for (let i = 1; i <= 300; i++) {
      const { circle: c } = farthest();
      const d = Math.hypot(c.x - x, c.y - y) || 1;
      const px = c.x + ((c.x - x) / d) * c.r;
      const py = c.y + ((c.y - y) / d) * c.r;
      x += (px - x) / (i + 1);
      y += (py - y) / (i + 1);
    }
    return { x, y, r: farthest().reach };
  }

  // Places circles ({ r }) side by side around the origin; returns the enclosing radius.
  function packSiblings(circles) {
    const n = circles.length;
    if (!n) return 0;
    let a = circles[0];
    a.x = 0;
    a.y = 0;
    if (n === 1) return a.r;
    let b = circles[1];
    a.x = -b.r;
    b.x = a.r;
    b.y = 0;
    if (n > 2) {
      let c = circles[2];
      place(b, a, c);
      a = { circle: a };
      b = { circle: b };
      c = { circle: c };
      a.next = c.previous = b;
      b.next = a.previous = c;
      c.next = b.previous = a;
      pack: for (let i = 3; i < n; i++) {
        place(a.circle, b.circle, circles[i]);
        c = { circle: circles[i] };
        let j = b.next;
        let k = a.previous;
        let sj = b.circle.r;
        let sk = a.circle.r;
        do {
          if (sj <= sk) {
            if (intersects(j.circle, c.circle)) {
              b = j;
              a.next = b;
              b.previous = a;
              i--;
              continue pack;
            }
            sj += j.circle.r;
            j = j.next;
          } else {
            if (intersects(k.circle, c.circle)) {
              a = k;
              a.next = b;
              b.previous = a;
              i--;
              continue pack;
            }
            sk += k.circle.r;
            k = k.previous;
          }
        } while (j !== k.next);
        c.previous = a;
        c.next = b;
        a.next = b.previous = b = c;
        let best = score(a);
        while ((c = c.next) !== b) {
          const s = score(c);
          if (s < best) (a = c), (best = s);
        }
        b = a.next;
      }
    }
    const e = enclose(circles);
    for (const c of circles) (c.x -= e.x), (c.y -= e.y);
    return e.r;
  }

  // Sets x, y, r on every node so the root fills a circle of the given diameter, with `padding`
  // pixels between a folder's edge and what is inside it.
  function packTree(root, diameter, padding) {
    const radii = (node, pad) => {
      if (!node.children) {
        node.r = Math.sqrt(node.value);
        return;
      }
      for (const c of node.children) radii(c, pad);
      for (const c of node.children) c.r += pad;
      const r = packSiblings(node.children);
      for (const c of node.children) c.r -= pad;
      node.r = r + pad;
    };
    radii(root, 0);
    radii(root, padding * ((2 * root.r) / diameter));
    const scale = diameter / (2 * root.r);
    const position = (node, x, y) => {
      node.x = x;
      node.y = y;
      node.r *= scale;
      for (const c of node.children ?? []) position(c, x + c.x * scale, y + c.y * scale);
    };
    position(root, diameter / 2, diameter / 2);
  }

  // ---- Drawing ----------------------------------------------------------------------------------

  const escape = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  const round = (n) => Math.round(n);
  const fmt = (n) => Math.round(n).toLocaleString();

  // A file's circle as a pie: a green slice for its added lines and a red one for its deleted lines,
  // clockwise from the top. A file with no line counts (a binary one) is grey.
  function pie(x, y, r, file) {
    const f1 = (n) => n.toFixed(1);
    const total = file.added + file.deleted;
    const slice = (color, from, to) => {
      const sx = x + r * Math.sin(from);
      const sy = y - r * Math.cos(from);
      const ex = x + r * Math.sin(to);
      const ey = y - r * Math.cos(to);
      const large = to - from > Math.PI ? 1 : 0;
      return `<path class="amp-bubbles-slice" style="fill: ${color}" d="M ${f1(x)} ${f1(y)} L ${f1(sx)} ${f1(sy)} A ${f1(r)} ${f1(r)} 0 ${large} 1 ${f1(ex)} ${f1(ey)} Z"></path>`;
    };
    const disc = (color) => `<circle class="amp-bubbles-slice" style="fill: ${color}" cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}"></circle>`;
    const GREEN = 'color-mix(in oklab, var(--terminal-green) 60%, var(--background))';
    const RED = 'color-mix(in oklab, var(--terminal-red) 60%, var(--background))';
    let out;
    if (!total) out = disc('color-mix(in oklab, var(--muted-foreground) 35%, var(--background))');
    else if (!file.deleted) out = disc(GREEN);
    else if (!file.added) out = disc(RED);
    else {
      const turn = (file.added / total) * 2 * Math.PI;
      out = slice(GREEN, 0, turn) + slice(RED, turn, 2 * Math.PI);
    }
    return `${out}<circle class="amp-bubbles-outline" cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}"></circle>`;
  }

  let viewCount = 0;
  const views = new Set();

  // A chart: { el, render(), refresh() }. onOpen(file) runs on a click on a file.
  function createView(onOpen) {
    const id = `amp-bubbles-${++viewCount}`;
    const el = document.createElement('div');
    el.className = 'amp-bubbles';
    el.innerHTML = `
      <div class="amp-bubbles-summary"></div>
      <div class="amp-bubbles-chart"></div>
      <div class="amp-bubbles-tip" hidden></div>`;
    const summary = el.querySelector('.amp-bubbles-summary');
    const chart = el.querySelector('.amp-bubbles-chart');
    const tip = el.querySelector('.amp-bubbles-tip');
    const view = { el, files: null, drawn: '' };

    // Packs the tree for the chart's size, keeps the folder in focus (by its path) across new data,
    // and draws it.
    view.render = () => {
      const { width, height } = chart.getBoundingClientRect();
      if (!width || !height) return;
      const files = view.files;
      const key = `${width}x${height}:${JSON.stringify(files)}`;
      if (key === view.drawn) return;
      view.drawn = key;
      cancelAnimationFrame(view.animation);
      view.root = null;
      if (!files || !files.length) {
        summary.textContent = !files ? (view.error ? `Could not load changes (${view.error})` : 'Loading changes…') : 'No changes';
        chart.innerHTML = '';
        return;
      }

      const root = buildTree(files);
      const diameter = Math.max(40, Math.min(width, height) - 8);
      packTree(root, diameter, 14);
      const folders = [];
      const leaves = [];
      const walk = (node, parent) => {
        node.parent = parent;
        if (node.children) {
          if (parent) {
            node.path = parent.path ? `${parent.path}/${node.name}` : node.name;
            folders.push(node);
          } else node.path = '';
          for (const c of node.children) walk(c, node);
        } else leaves.push(node);
      };
      walk(root, null);

      Object.assign(view, { root, folders, leaves, size: { width, height, diameter } });
      view.focus = folders.find((f) => f.path === view.focus?.path) ?? root;
      view.camera = cameraFor(view.focus);
      showSummary();
      draw();
    };

    // The camera is a circle in the packed layout that the chart fills: the focused folder's.
    const cameraFor = (node) => ({ x: node.x, y: node.y, r: node.r });
    const folderAt = (index) => (index < 0 ? view.root : view.folders[index]);

    // The focused folder's path, each step a button that zooms to it, and its counts.
    function showSummary() {
      const trail = [];
      for (let node = view.focus; node; node = node.parent) trail.unshift(node);
      const crumbs = trail.map((node, i) => {
        const name = escape(node === view.root ? 'All changes' : node.name);
        if (i === trail.length - 1) return trail.length > 1 ? `<span class="amp-bubbles-crumb-current">${name}</span>` : '';
        return `<button type="button" class="amp-bubbles-crumb" data-folder="${view.folders.indexOf(node)}">${name}</button><span class="amp-bubbles-sep">/</span>`;
      });
      const { count, added, deleted } = view.focus;
      summary.innerHTML = `${crumbs.join('')}${trail.length > 1 ? ' · ' : ''}${count} ${count === 1 ? 'file' : 'files'}
        <span class="amp-bubbles-add">+${fmt(added)}</span>
        <span class="amp-bubbles-del">−${fmt(deleted)}</span>`;
      el.toggleAttribute('data-zoomed', view.focus !== view.root);
    }

    // Draws what the camera sees. Labels show by the size a circle has on screen, so zooming into a
    // folder names the files and folders inside it.
    function draw() {
      const { root, folders, leaves, camera } = view;
      const { width, height, diameter } = view.size;
      const k = diameter / 2 / camera.r;
      const X = (n) => width / 2 + (n.x - camera.x) * k;
      const Y = (n) => height / 2 + (n.y - camera.y) * k;
      const R = (n) => n.r * k;
      const onScreen = (n) => {
        const x = X(n);
        const y = Y(n);
        const r = R(n);
        return r > 0.4 && x + r > 0 && x - r < width && y + r > 0 && y - r < height;
      };
      const f1 = (n) => n.toFixed(1);

      let out = `<svg width="${round(width)}" height="${round(height)}" viewBox="0 0 ${round(width)} ${round(height)}">`;
      out += `<circle class="amp-bubbles-root" cx="${f1(X(root))}" cy="${f1(Y(root))}" r="${f1(R(root))}"></circle>`;
      folders.forEach((node, i) => {
        if (!onScreen(node)) return;
        const focus = node === view.focus ? ' data-focus' : '';
        out += `<circle class="amp-bubbles-folder" data-folder="${i}"${focus} cx="${f1(X(node))}" cy="${f1(Y(node))}" r="${f1(R(node))}"></circle>`;
      });
      leaves.forEach((leaf, i) => {
        if (!onScreen(leaf)) return;
        const x = X(leaf);
        const y = Y(leaf);
        const r = R(leaf);
        out += `<g class="amp-bubbles-file" data-index="${i}" data-type="${escape(leaf.changeType)}">${pie(x, y, Math.max(1.5, r - 0.5), leaf)}`;
        // The file's name when it fits inside its circle, and its counts below when there is room.
        if (r > 11 && leaf.name.length * 6 < r * 2 - 6) {
          const counts = r > 26;
          out += `<text x="${f1(x)}" y="${f1(y + (counts ? -2 : 3.5))}">${escape(leaf.name)}</text>`;
          if (counts) {
            out += `<text class="amp-bubbles-counts" x="${f1(x)}" y="${f1(y + 11)}">+${fmt(leaf.added)} −${fmt(leaf.deleted)}</text>`;
          }
        }
        out += `</g>`;
      });
      // Folder names along the top of their circles.
      folders.forEach((node, i) => {
        const r = R(node) - 1;
        if (!onScreen(node) || r < 17 || node.name.length * 6.2 > Math.PI * r * 0.8) return;
        const x = X(node);
        const y = Y(node);
        out += `<path id="${id}-arc-${i}" d="M ${f1(x - r)} ${f1(y)} A ${f1(r)} ${f1(r)} 0 0 1 ${f1(x + r)} ${f1(y)}" fill="none"></path>`;
        for (const cls of ['amp-bubbles-label-halo', 'amp-bubbles-label']) {
          out += `<text class="${cls}"><textPath href="#${id}-arc-${i}" startOffset="50%">${escape(node.name)}</textPath></text>`;
        }
      });
      out += `</svg>`;
      chart.innerHTML = out;
    }

    // Moves the camera to node's circle: position eased, scale eased on a log scale.
    function zoomTo(node) {
      if (!node || !view.root) return;
      cancelAnimationFrame(view.animation);
      tip.hidden = true;
      const from = view.camera;
      const to = cameraFor(node);
      view.focus = node;
      showSummary();
      const ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450;
      const start = performance.now();
      const step = (now) => {
        const t = ms ? Math.min(1, (now - start) / ms) : 1;
        const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
        view.camera = {
          x: from.x + (to.x - from.x) * e,
          y: from.y + (to.y - from.y) * e,
          r: from.r * (to.r / from.r) ** e,
        };
        draw();
        if (t < 1) view.animation = requestAnimationFrame(step);
      };
      view.animation = requestAnimationFrame(step);
    }

    view.refresh = async () => {
      const thread = threadID();
      if (!thread) return;
      try {
        const { data } = await loadCapture(thread);
        view.files = changedFiles(data);
        view.error = null;
      } catch (error) {
        view.error = error.message;
      }
      view.render();
    };

    const fileAt = (target) => {
      const g = target.closest?.('.amp-bubbles-file');
      return g ? view.leaves?.[Number(g.dataset.index)] : null;
    };
    el.addEventListener('pointermove', (e) => {
      const file = fileAt(e.target);
      const circle = !file && e.target.closest?.('.amp-bubbles-folder');
      const folder = circle && view.folders[Number(circle.dataset.folder)];
      if (!file && !folder) {
        tip.hidden = true;
        return;
      }
      const { added, deleted } = file ?? folder;
      const name = file ? file.shown : `${folder.path}/`;
      const kind = file && file.changeType !== 'modified' ? ` · ${file.changeType.replace('_', ' ')}` : '';
      tip.innerHTML = `<div>${escape(name)}</div><div><span class="amp-bubbles-add">+${fmt(added)}</span> <span class="amp-bubbles-del">−${fmt(deleted)}</span>${escape(kind)}</div>`;
      tip.hidden = false;
      const box = el.getBoundingClientRect();
      const x = Math.min(e.clientX - box.left + 12, box.width - tip.offsetWidth - 4);
      const y = e.clientY - box.top + 16;
      tip.style.translate = `${Math.max(4, x)}px ${y + tip.offsetHeight > box.height ? y - tip.offsetHeight - 24 : y}px`;
    });
    el.addEventListener('pointerleave', () => (tip.hidden = true));
    // A file opens in the diff. A folder zooms in to it; the focused folder, or the space around
    // it, zooms out a level. The path in the summary zooms to any folder on it.
    el.addEventListener('click', (e) => {
      const crumb = e.target.closest('.amp-bubbles-crumb');
      if (crumb) return zoomTo(folderAt(Number(crumb.dataset.folder)));
      const file = fileAt(e.target);
      if (file) return onOpen(file);
      if (!view.root || !e.target.closest('.amp-bubbles-chart')) return;
      const circle = e.target.closest('.amp-bubbles-folder');
      const folder = circle && view.folders[Number(circle.dataset.folder)];
      if (folder && folder !== view.focus) zoomTo(folder);
      else if (view.focus.parent) zoomTo(view.focus.parent);
    });

    new ResizeObserver(() => view.render()).observe(chart);
    views.add(view);
    view.refresh();
    return view;
  }

  // Polls the capture while a chart is on screen; Amp captures again as the agent edits.
  const poll = setInterval(() => {
    for (const view of views) {
      if (!view.el.isConnected) views.delete(view);
      else if (!document.hidden && view.el.offsetParent) view.refresh();
    }
  }, 5000);
  cleanups.push(() => clearInterval(poll));

  const afterPaint = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  const endsWithPath = (value, path) => value === path || value?.endsWith(`/${path}`);

  // ---- The Changes tab: a Diff | Bubbles switch in its header -----------------------------------

  const DIFF_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3 4h10M3 8h10M3 12h6"/></svg>`;
  const BUBBLES_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="6.25"/><circle cx="6" cy="9" r="2.5"/><circle cx="10.25" cy="6.5" r="1.75"/></svg>`;

  async function openInDiff(file) {
    setShowBubbles(false);
    await afterPaint();
    const headers = [...document.querySelectorAll('section.changes-pane [data-multi-diff-file-header-uri]')];
    const header = headers.find((h) => endsWithPath(h.getAttribute('data-multi-diff-file-header-uri'), file.path));
    if (!header) return;
    header.scrollIntoView({ block: 'start' });
    if (header.getAttribute('aria-expanded') === 'false') header.click();
  }

  function applyChanges() {
    for (const header of document.querySelectorAll('.changes-header')) {
      if (!header.querySelector('.amp-bubbles-switch')) {
        const toggle = document.createElement('div');
        toggle.className = 'amp-bubbles-switch';
        toggle.setAttribute('role', 'tablist');
        toggle.setAttribute('aria-label', 'Changes View');
        toggle.innerHTML = `
          <button type="button" role="tab" data-mode="diff" title="Diff">${DIFF_ICON}</button>
          <button type="button" role="tab" data-mode="bubbles" title="Bubbles">${BUBBLES_ICON}</button>`;
        toggle.addEventListener('click', (e) => {
          const mode = e.target.closest('button')?.dataset.mode;
          if (mode) setShowBubbles(mode === 'bubbles');
        });
        const options = header.querySelector('[data-options-row]');
        if (options) options.before(toggle);
        else header.prepend(toggle);
      }
      for (const button of header.querySelectorAll('.amp-bubbles-switch button')) {
        button.setAttribute('aria-selected', String((button.dataset.mode === 'bubbles') === showBubbles));
      }
    }

    for (const content of document.querySelectorAll('section.changes-pane [data-changes-pane-content]')) {
      let view = content.querySelector(':scope > .amp-bubbles');
      if (!showBubbles) {
        delete content.dataset.ampBubbles;
        view?.remove();
        continue;
      }
      content.dataset.ampBubbles = '';
      if (!view) content.append(createView(openInDiff).el);
    }
  }

  function apply() {
    ensureStyle();
    applyChanges();
  }

  // Amp renders panes as you navigate; apply again once per frame after the page changes.
  let queued = false;
  const observer = new MutationObserver((records) => {
    if (queued || records.every((r) => r.target.closest?.('.amp-bubbles'))) return;
    queued = true;
    requestAnimationFrame(() => ((queued = false), apply()));
  });
  const observe = () => document.body && observer.observe(document.body, { childList: true, subtree: true });
  observe();
  cleanups.push(() => observer.disconnect());
  on(document, 'DOMContentLoaded', () => (observe(), apply()));

  const style = document.createElement('style');
  style.textContent = `
    /* While bubbles show, they replace the diff; Amp keeps rendering it. */
    [data-changes-pane-content][data-amp-bubbles] > :not(.amp-bubbles) { display: none !important; }

    .amp-bubbles-switch {
      display: inline-flex; flex: none; align-items: center; gap: 2px; padding: 2px; border-radius: 6px;
      border: 1px solid color-mix(in srgb, var(--border) 70%, transparent); background: var(--card);
    }
    .amp-bubbles-switch button {
      all: unset; display: grid; place-items: center; width: 24px; height: 20px; border-radius: 4px;
      color: var(--muted-foreground); cursor: default;
    }
    .amp-bubbles-switch button:hover { color: var(--foreground); }
    .amp-bubbles-switch button[aria-selected=true] {
      background: var(--background); color: var(--foreground);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--border) 70%, transparent);
    }
    .amp-bubbles-switch button:focus-visible { outline: 1px solid var(--ring, currentColor); }

    .amp-bubbles {
      position: relative; display: flex; flex-direction: column; flex: 1 1 0; min-height: 0; min-width: 0;
      font: 12px/1.4 system-ui, sans-serif; color: var(--foreground); user-select: none;
    }
    .amp-bubbles-summary { flex: none; padding: 8px 12px 0; color: var(--muted-foreground); font-variant-numeric: tabular-nums; }
    .amp-bubbles-chart { flex: 1 1 0; min-height: 0; overflow: hidden; }
    .amp-bubbles-chart svg { display: block; }
    .amp-bubbles-add { color: var(--terminal-green); }
    .amp-bubbles-del { color: var(--terminal-red); }
    .amp-bubbles-root { fill: none; stroke: color-mix(in srgb, var(--border) 60%, transparent); }
    .amp-bubbles-folder {
      fill: color-mix(in srgb, var(--foreground) 3%, transparent);
      stroke: color-mix(in srgb, var(--muted-foreground) 45%, transparent); stroke-width: 1;
    }
    .amp-bubbles-folder { cursor: zoom-in; }
    .amp-bubbles-folder:hover { stroke: var(--foreground); }
    .amp-bubbles-folder[data-focus], .amp-bubbles[data-zoomed] .amp-bubbles-chart svg { cursor: zoom-out; }
    .amp-bubbles-crumb {
      all: unset; color: var(--muted-foreground); cursor: pointer; border-radius: 3px;
    }
    .amp-bubbles-crumb:hover { color: var(--foreground); text-decoration: underline; }
    .amp-bubbles-crumb:focus-visible { outline: 1px solid var(--ring, currentColor); }
    .amp-bubbles-crumb-current { color: var(--foreground); }
    .amp-bubbles-sep { margin: 0 4px; opacity: 0.5; }
    .amp-bubbles-slice { stroke: none; }
    .amp-bubbles-outline {
      fill: none; stroke: color-mix(in srgb, var(--foreground) 35%, transparent); stroke-width: 1;
    }
    .amp-bubbles-file[data-type=deleted] .amp-bubbles-outline { stroke-dasharray: 3 2; }
    .amp-bubbles-file:hover .amp-bubbles-outline { stroke: var(--foreground); stroke-width: 2; }
    .amp-bubbles-file { cursor: pointer; }
    .amp-bubbles-file text { font-size: 10px; text-anchor: middle; fill: var(--foreground); pointer-events: none; }
    .amp-bubbles-file text.amp-bubbles-counts { font-size: 9px; fill: var(--muted-foreground); font-variant-numeric: tabular-nums; }
    .amp-bubbles-label, .amp-bubbles-label-halo { font-size: 10.5px; font-weight: 500; text-anchor: middle; pointer-events: none; dominant-baseline: hanging; }
    .amp-bubbles-label { fill: var(--muted-foreground); }
    .amp-bubbles-label-halo { fill: none; stroke: var(--background); stroke-width: 4; stroke-linejoin: round; }
    .amp-bubbles-tip {
      position: absolute; left: 0; top: 0; z-index: 10; max-width: 320px; padding: 6px 8px; border-radius: 6px; pointer-events: none;
      background: var(--popover, var(--card)); color: var(--popover-foreground, var(--foreground));
      border: 1px solid var(--border); box-shadow: 0 4px 16px rgb(0 0 0 / 0.15); font-variant-numeric: tabular-nums;
    }
    .amp-bubbles-tip > div:first-child { font-family: ui-monospace, monospace; overflow-wrap: anywhere; }
  `;
  // At document start there may be no element to add it to yet; then it goes in on first use.
  const ensureStyle = () => style.isConnected || (document.head ?? document.documentElement)?.append(style);
  cleanups.push(() => style.remove());
  apply();
})();
