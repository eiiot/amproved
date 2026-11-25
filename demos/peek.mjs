// Records the peek demo: drives the SFO tab through the bridge (real mouse and key events over the
// DevTools protocol, with a drawn cursor) and saves the screencast frames.
//   bun demos/peek.mjs <tabId> <framesDir>   then encode with demos/encode.sh <framesDir> <out.mp4>
import { homedir } from 'node:os';
import { join } from 'node:path';

const [tabId, out] = [Number(process.argv[2]), process.argv[3]];
const SOCKET = join(homedir(), '.amp-web-tweaks', 'bridge.sock');
async function call(method, params = {}) {
  const res = await fetch('http://bridge/call', { unix: SOCKET, method: 'POST', body: JSON.stringify({ method, params }) });
  const j = await res.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
}
const evalJS = async (code) => (await call('eval', { tabId, code })).value;
const cdp = (method, params) => call('cdp', { tabId, method, params });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pos = { x: 0, y: 0 };
async function moveTo(x, y, ms = 650) {
  const steps = Math.round(ms / 16);
  const from = { ...pos };
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    pos = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e };
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y });
    await sleep(16);
  }
}
async function click() {
  await evalJS(`document.getElementById('demo-cursor')?.animate([{scale:1},{scale:0.85},{scale:1}],{duration:220})`);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
  await sleep(70);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
}
async function wheel(dy, n = 12) {
  for (let i = 0; i < n; i++) {
    await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: pos.x, y: pos.y, deltaX: 0, deltaY: dy / n });
    await sleep(16);
  }
}
const key = async (k, code) => {
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: 27 });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: 27 });
};

// Rows to peek, not open as tabs; a drawn cursor, since a screencast has none.
const setup = await evalJS(`
  const open = new Set([...document.querySelectorAll('[data-scrollable-tab-id^="thread:"]')].map(t => t.dataset.scrollableTabId.slice(7)));
  const rows = [...document.querySelectorAll('a[data-worker-thread-open]')].filter(r => !open.has(r.href.split('/').pop()) && r.closest('[data-worker-group=idle]'));
  document.activeElement?.blur();
  document.getElementById('demo-cursor')?.remove();
  const c = document.createElement('div');
  c.id = 'demo-cursor';
  c.innerHTML = '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2 L2 22 L7.5 17 L11 25.5 L14.5 24 L11 15.8 L18.5 15.8 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  c.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform-origin:2px 2px;filter:drop-shadow(0 1px 2px rgb(0 0 0/.35))';
  document.body.append(c);
  window.__demoMove = e => { c.style.translate = (e.clientX - 2) + 'px ' + (e.clientY - 2) + 'px'; };
  window.addEventListener('mousemove', window.__demoMove, true);
  const centre = r => { const b = r.getBoundingClientRect(); return { x: b.left + 40, y: b.top + b.height / 2, id: r.href.split('/').pop(), title: r.textContent.trim().slice(0, 40) }; };
  return { rows: rows.slice(0, 2).map(centre), w: innerWidth, h: innerHeight, prev: document.querySelector('[data-thread-main-pane] [data-pane-tab-strip] [data-scrollable-tab-id]:has([role=tab][aria-selected=true])')?.dataset.scrollableTabId };
`);
console.log(setup);
const [first] = setup.rows;

// Peek, Expand into a tab, close that tab, and back to rest: the last frame matches the first, so it loops.
const [maxWidth, maxHeight] = (process.env.SIZE ?? '1600x1100').split('x').map(Number);
// Going back to the tab scrolls its transcript to the end; start there too.
await evalJS(`
  const pane = document.querySelector('[data-thread-main-pane]');
  const scrollers = [...pane.querySelectorAll('*')].filter(e => e.scrollHeight > e.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(e).overflowY));
  const main = scrollers.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  main?.scrollTo(0, main.scrollHeight);
  return true;
`);
await sleep(600);
const rest = { x: setup.w * 0.62, y: setup.h * 0.62 };
pos = { ...rest };
await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y });
await sleep(300);
await call('recordStart', { tabId, dir: out, maxWidth, maxHeight, quality: 85 });
await sleep(500);
await moveTo(first.x, first.y, 700);
await sleep(250);
await click();
await sleep(1500);
const expand = await evalJS(`const b = document.querySelector('.amp-peek-expand').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 };`);
await moveTo(expand.x, expand.y, 600);
await sleep(250);
await click();
await sleep(900);
// Back to the tab it started on, then close the new one (closing the selected tab would select its
// neighbour instead). Its close button shows on hover: aim at the tab, then at its button.
const home = await evalJS(`const t = document.querySelector('[data-thread-main-pane] [data-pane-tab-strip] [data-scrollable-tab-id="${setup.prev}"]').getBoundingClientRect(); return { x: t.left + t.width / 2, y: t.top + t.height / 2 };`);
await moveTo(home.x, home.y, 600);
await sleep(200);
await click();
await sleep(600);
const tab = await evalJS(`const t = document.querySelector('[data-thread-main-pane] [data-pane-tab-strip] [data-scrollable-tab-id="thread:${first.id}"]').getBoundingClientRect(); return { x: t.left + t.width / 2, y: t.top + t.height / 2 };`);
await moveTo(tab.x, tab.y, 600);
await sleep(200);
const close = await evalJS(`const b = document.querySelector('[data-thread-main-pane] [data-pane-tab-strip] [data-scrollable-tab-id="thread:${first.id}"] [data-tab-close]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 };`);
await moveTo(close.x, close.y, 250);
await sleep(200);
await click();
await sleep(500);
await moveTo(rest.x, rest.y, 700);
await sleep(500);
console.log(await call('recordStop'));

await evalJS(`
  window.removeEventListener('mousemove', window.__demoMove, true);
  document.getElementById('demo-cursor')?.remove();
  return document.querySelector('[data-thread-main-pane] [data-pane-tab-strip] [data-scrollable-tab-id]:has([role=tab][aria-selected=true])')?.dataset.scrollableTabId;
`).then((t) => console.log('selected after', t));
await call('detach', { tabId });
