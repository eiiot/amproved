// Amproved is a stable shell. Features are user scripts it registers on ampcode.com, in the page's
// own world. It keeps them up to date from FEATURES, published with the site: when the browser
// starts, when an Amp page loads, and every 30 seconds. Without "Allow User Scripts" it runs the
// copies of the features bundled in its zip (bundled.json lists them) as content scripts instead,
// so it works, without updates.
//
// A development copy (one with a dev.json beside this file, which the published zip leaves out)
// also keeps a WebSocket to the local bridge (bridge/server.mjs) and answers its calls: syncing the
// features from disk, listing Amp tabs, running code in
// one, capturing and recording it. It never applies the published features.
const BRIDGE = 'ws://127.0.0.1:47823/extension';
const FEATURES = 'https://amproved.eliot.sh/features.json';
const MATCHES = ['https://ampcode.com/*'];

const devConfig = fetch(chrome.runtime.getURL('dev.json')).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const isDev = devConfig.then(Boolean);

let socket = null;
let heartbeat = null;

async function connect() {
  if (!(await isDev) || (socket && socket.readyState <= WebSocket.OPEN)) return;
  try {
    socket = new WebSocket(BRIDGE);
  } catch {
    return;
  }
  socket.onopen = async () => {
    send({ type: 'hello', version: chrome.runtime.getManifest().version, userScripts: await userScriptsAvailable() });
    heartbeat = setInterval(() => send({ type: 'ping' }), 20_000); // keeps this worker awake
  };
  socket.onmessage = async (event) => {
    const { id, method, params } = JSON.parse(event.data);
    try {
      if (!handlers[method]) throw new Error(`unknown method ${method}`);
      send({ id, result: await handlers[method](params ?? {}) });
    } catch (error) {
      send({ id, error: String(error?.message ?? error) });
    }
  };
  socket.onclose = () => {
    clearInterval(heartbeat);
    socket = null;
  };
}

function send(message) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

// Whether "Allow User Scripts" is on in the extension's details. Turning it off leaves
// chrome.userScripts in place in a running worker but makes its calls fail, so this makes one.
async function userScriptsAvailable() {
  try {
    await chrome.userScripts.getScripts();
    return true;
  } catch {
    return false;
  }
}

async function requireUserScripts() {
  if (!(await userScriptsAvailable())) {
    throw new Error('Turn on "Allow User Scripts" for Amproved in chrome://extensions (Details).');
  }
}

async function ampTabs() {
  return chrome.tabs.query({ url: MATCHES });
}

async function pickTab(tabId) {
  if (tabId) return chrome.tabs.get(tabId);
  const tabs = await ampTabs();
  const [focused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tab = tabs.find((t) => t.id === focused?.id) ?? tabs.find((t) => t.active) ?? tabs[0];
  if (!tab) throw new Error('No ampcode.com tab is open.');
  return tab;
}

async function run(tabId, code) {
  const [result] = await chrome.userScripts.execute({
    target: { tabId },
    world: 'MAIN',
    injectImmediately: true,
    js: [{ code }],
  });
  if (result?.error) throw new Error(result.error);
  return result?.result;
}

const attached = new Set();
let screencast = null;

async function attach(target) {
  if (attached.has(target.tabId)) return;
  await chrome.debugger.attach(target, '1.3').catch((e) => {
    if (!String(e?.message).includes('Already attached')) throw e;
  });
  attached.add(target.tabId);
}

chrome.debugger?.onDetach.addListener(({ tabId }) => attached.delete(tabId));
chrome.debugger?.onEvent.addListener((source, method, params) => {
  if (method !== 'Page.screencastFrame' || source.tabId !== screencast?.tabId) return;
  chrome.debugger.sendCommand(source, 'Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
  send({ type: 'frame', data: params.data, timestamp: params.metadata.timestamp });
});

// Registers the enabled ones of `features` ([{ name, code }]) as user scripts, unregisters the
// rest, and in the open Amp tabs tears down the ones that stopped and runs the new or changed
// ones, so it takes effect without a reload. `codes` keeps every feature, enabled or not.
async function applyFeatures(features) {
  await requireUserScripts();
  const { active = {}, disabled = [] } = await chrome.storage.local.get(['active', 'disabled']);
  const on = features.filter((f) => !disabled.includes(f.name));
  const registered = await chrome.userScripts.getScripts();
  const wanted = new Map(on.map((f) => [`feature:${f.name}`, f]));
  const stale = registered.filter((s) => !wanted.has(s.id)).map((s) => s.id);
  if (stale.length) await chrome.userScripts.unregister({ ids: stale });
  const scripts = [...wanted].map(([id, f]) => ({
    id,
    matches: MATCHES,
    js: [{ code: f.code }],
    runAt: 'document_start',
    world: 'MAIN',
  }));
  const known = new Set(registered.map((s) => s.id));
  const toUpdate = scripts.filter((s) => known.has(s.id));
  const toAdd = scripts.filter((s) => !known.has(s.id));
  if (toUpdate.length) await chrome.userScripts.update(toUpdate);
  if (toAdd.length) await chrome.userScripts.register(toAdd);

  const changed = on.filter((f) => active[f.name] !== f.code);
  const stopped = Object.keys(active).filter((name) => !on.some((f) => f.name === name));
  const tabs = await ampTabs();
  for (const tab of tabs) {
    for (const name of stopped) await run(tab.id, teardown(name)).catch(() => {});
    for (const f of changed) await run(tab.id, f.code).catch(() => {});
  }
  await chrome.storage.local.set({
    codes: Object.fromEntries(features.map((f) => [f.name, f.code])),
    active: Object.fromEntries(on.map((f) => [f.name, f.code])),
  });
  return { registered: on.map((f) => f.name), applied: changed.map((f) => f.name), stopped, tabs: tabs.length };
}

const teardown = (name) => `window.dispatchEvent(new Event('amp-tweaks:teardown:${name}'))`;

// The published features, applied when their version changes. A development copy uses the
// features on disk instead, synced by the bridge.
let checking = null;
function checkPublished() {
  checking ??= (async () => {
    if (!(await userScriptsAvailable()) || (await isDev)) return;
    const res = await fetch(FEATURES, { cache: 'no-store' });
    if (!res.ok) return;
    const { version, features } = await res.json();
    const { published, codes = {}, disabled = [] } = await chrome.storage.local.get(['published', 'codes', 'disabled']);
    // The browser drops registered user scripts when the extension is reloaded or updated, so an
    // unchanged version is not enough: the enabled features must also still be registered.
    const registered = new Set((await chrome.userScripts.getScripts()).map((s) => s.id));
    const missing = features.some((f) => !disabled.includes(f.name) && !registered.has(`feature:${f.name}`));
    const same = published === version && features.every((f) => codes[f.name] === f.code);
    if (same && !missing) return;
    // Run them again in the open Amp tabs too, which loaded without them.
    if (missing) await chrome.storage.local.set({ active: {} });
    await applyFeatures(features);
    await chrome.storage.local.set({ published: version });
  })()
    .catch(() => {})
    .finally(() => (checking = null));
  return checking;
}

const handlers = {
  async tabs() {
    return (await ampTabs()).map(({ id, windowId, active, title, url }) => ({ id, windowId, active, title, url }));
  },

  // `code` is a function body; its return value (awaited) comes back as JSON.
  async eval({ code, tabId }) {
    await requireUserScripts();
    const tab = await pickTab(tabId);
    const wrapped = `(async () => {
      try { return JSON.stringify({ value: await (async () => {\n${code}\n})() ?? null }); }
      catch (e) { return JSON.stringify({ error: String(e && e.stack || e) }); }
    })()`;
    const out = JSON.parse((await run(tab.id, wrapped)) ?? '{"value":null}');
    if (out.error) throw new Error(out.error);
    return { tabId: tab.id, value: out.value };
  },

  // Captures what the tab's window shows; the tab must be the active one in its window.
  async screenshot({ tabId }) {
    const tab = await pickTab(tabId);
    if (!tab.active) throw new Error(`Tab ${tab.id} is not the active tab in its window, so it cannot be captured.`);
    return { tabId: tab.id, dataURL: await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }) };
  },

  // `features` is every feature on disk: [{ name, code }].
  // With "features": false in dev.json this copy only inspects, beside an installed Amproved that
  // runs the features, so it runs none itself.
  async syncFeatures({ features }) {
    // Without teardown events: those would stop the installed Amproved's copies too.
    if ((await devConfig)?.features === false) {
      const ids = (await chrome.userScripts.getScripts()).map((s) => s.id);
      if (ids.length) await chrome.userScripts.unregister({ ids });
      await chrome.storage.local.set({ codes: {}, active: {} });
      return { registered: [], inspectorOnly: true };
    }
    return applyFeatures(features);
  },

  // DevTools protocol on a tab, for recording demos: `cdp` sends one command (input events and the
  // like); `screencastStart` streams the tab's frames to the bridge until `screencastStop`. Helium
  // shows its "debugging this browser" bar while attached.
  async cdp({ tabId, method, params }) {
    const target = { tabId: (await pickTab(tabId)).id };
    await attach(target);
    return chrome.debugger.sendCommand(target, method, params ?? {});
  },

  async screencastStart({ tabId, maxWidth = 2560, maxHeight = 1600, quality = 85 }) {
    const target = { tabId: (await pickTab(tabId)).id };
    await attach(target);
    screencast = target;
    await chrome.debugger.sendCommand(target, 'Page.startScreencast', { format: 'jpeg', quality, maxWidth, maxHeight });
    return target;
  },

  async screencastStop() {
    if (!screencast) return false;
    const target = screencast;
    screencast = null;
    await chrome.debugger.sendCommand(target, 'Page.stopScreencast').catch(() => {});
    await chrome.debugger.detach(target).catch(() => {});
    attached.delete(target.tabId);
    return true;
  },

  async detach({ tabId }) {
    const id = (await pickTab(tabId)).id;
    attached.delete(id);
    await chrome.debugger.detach({ tabId: id }).catch(() => {});
    return true;
  },

  // A scratch Amp page in its own minimized, unfocused window, for experiments that click around
  // without touching the tabs being worked in. `closeWindow` with its windowId removes it.
  async openWindow({ url = 'https://ampcode.com/' }) {
    const win = await chrome.windows.create({ url, focused: false, state: 'minimized' });
    return { windowId: win.id, tabId: win.tabs[0].id };
  },

  async closeWindow({ windowId }) {
    await chrome.windows.remove(windowId);
    return true;
  },

  async reloadExtension() {
    setTimeout(() => chrome.runtime.reload(), 100);
    return true;
  },
};

// The bundled features run only while user scripts cannot: otherwise the published ones would
// run beside them. Each enabled one is its own content script, so the popup can turn it off.
async function bundledFeatures() {
  const res = await fetch(chrome.runtime.getURL('bundled.json')).catch(() => null);
  if (!res?.ok) return []; // a development copy bundles nothing
  const files = await res.json();
  return Promise.all(
    files.map(async (file) => ({
      name: file.split('/').pop().slice(0, -3),
      file,
      code: await (await fetch(chrome.runtime.getURL(file))).text(),
    })),
  );
}

async function syncBundled() {
  const features = await bundledFeatures();
  const ids = (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id);
  if (!features.length || (await userScriptsAvailable())) {
    if (ids.length) await chrome.scripting.unregisterContentScripts({ ids });
    return;
  }
  const { disabled = [] } = await chrome.storage.local.get('disabled');
  const wanted = features.filter((f) => !disabled.includes(f.name)).map((f) => `bundled:${f.name}`);
  const stale = ids.filter((id) => !wanted.includes(id));
  if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale });
  const add = features.filter((f) => wanted.includes(`bundled:${f.name}`) && !ids.includes(`bundled:${f.name}`));
  if (add.length) {
    await chrome.scripting.registerContentScripts(
      add.map((f) => ({
        id: `bundled:${f.name}`,
        matches: MATCHES,
        js: [f.file],
        runAt: 'document_start',
        world: 'MAIN',
        persistAcrossSessions: true,
      })),
    );
  }
}

// What the popup lists: every feature, its title and description from its header, and whether it is on.
const header = (code, key) => code.match(new RegExp(`^// @${key} (.*)$`, 'm'))?.[1] ?? null;

async function listFeatures() {
  const updates = await userScriptsAvailable();
  // Nothing published applied yet (user scripts were just turned on, nothing has woken the
  // worker since): fetch now, and until that lands list the bundled copies.
  if (updates && !Object.keys((await chrome.storage.local.get('codes')).codes ?? {}).length) await checkPublished();
  const { codes = {}, disabled = [] } = await chrome.storage.local.get(['codes', 'disabled']);
  let features = updates ? Object.entries(codes).map(([name, code]) => ({ name, code })) : [];
  if (!features.length) features = await bundledFeatures();
  return {
    updates,
    features: features.map(({ name, code }) => ({
      name,
      title: header(code, 'title') ?? name,
      description: header(code, 'description') ?? '',
      on: !disabled.includes(name),
    })),
  };
}

async function setFeature(name, on) {
  const { disabled = [], codes = {} } = await chrome.storage.local.get(['disabled', 'codes']);
  const next = on ? disabled.filter((n) => n !== name) : [...new Set([...disabled, name])];
  await chrome.storage.local.set({ disabled: next });
  if (await userScriptsAvailable()) {
    await applyFeatures(Object.entries(codes).map(([n, code]) => ({ name: n, code })));
    return;
  }
  await syncBundled();
  // Content scripts reach only pages loaded from now on; apply the change to the open ones too.
  const feature = (await bundledFeatures()).find((f) => f.name === name);
  for (const tab of await ampTabs()) {
    const target = { tabId: tab.id };
    if (on && feature) await chrome.scripting.executeScript({ target, files: [feature.file], world: 'MAIN' }).catch(() => {});
    if (!on) {
      await chrome.scripting
        .executeScript({ target, world: 'MAIN', args: [name], func: (n) => window.dispatchEvent(new Event(`amp-tweaks:teardown:${n}`)) })
        .catch(() => {});
    }
  }
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message?.type === 'list') listFeatures().then(reply);
  else if (message?.type === 'set') setFeature(message.name, message.on).then(() => listFeatures()).then(reply);
  else return false;
  return true;
});

// With user scripts on, the bundled copies are unregistered as content scripts, so until a
// published version has been applied (or when amproved.eliot.sh cannot be reached) they run as
// user scripts instead.
async function startFromBundled() {
  if (!(await userScriptsAvailable()) || (await isDev)) return;
  const { codes = {} } = await chrome.storage.local.get('codes');
  if (Object.keys(codes).length) return;
  const bundled = await bundledFeatures();
  if (bundled.length) await applyFeatures(bundled.map(({ name, code }) => ({ name, code })));
}

function wake() {
  connect();
  syncBundled()
    .then(startFromBundled)
    .catch(() => {})
    .then(checkPublished);
}

chrome.alarms.create('connect', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(wake);
chrome.runtime.onStartup.addListener(wake);
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  // Features need the per-extension "Allow User Scripts" switch; show it on first install.
  if (reason === 'install' && !(await userScriptsAvailable())) {
    chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
  }
  wake();
});
// An Amp page loading wakes the worker, so a published update or the bridge arrives right away.
chrome.tabs.onUpdated.addListener((_id, info, tab) => {
  if (info.status === 'loading' && tab.url?.startsWith('https://ampcode.com/')) wake();
});
wake();
