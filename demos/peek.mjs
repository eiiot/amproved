// Records the peek demo in the SFO tab and saves the screencast frames.
//   bun demos/peek.mjs <tabId> <framesDir>   then encode with demos/encode.sh <framesDir> <out.mp4>
import { call, connect, sleep } from './lib.mjs';

const [tabId, out] = [Number(process.argv[2]), process.argv[3]];
const { evalJS, moveTo, click, addCursor, removeCursor } = connect(tabId);

// Rows to peek, not open as tabs.
const setup = await evalJS(`
  const open = new Set([...document.querySelectorAll('[data-scrollable-tab-id^="thread:"]')].map(t => t.dataset.scrollableTabId.slice(7)));
  const rows = [...document.querySelectorAll('a[data-worker-thread-open]')].filter(r => !open.has(r.href.split('/').pop()) && r.closest('[data-worker-group=idle]'));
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
await addCursor(rest.x, rest.y);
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

await removeCursor();
await evalJS(`
  return document.querySelector('[data-thread-main-pane] [data-pane-tab-strip] [data-scrollable-tab-id]:has([role=tab][aria-selected=true])')?.dataset.scrollableTabId;
`).then((t) => console.log('selected after', t));
await call('detach', { tabId });
