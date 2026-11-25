// Records the "keep your tab in each Space" demo in the SFO tab, with every text and image blurred
// except the Space names and tab names, so nothing being worked on shows. Starts and ends on SFO's own tab, so it
// loops. AppDrop is the other Space.
//   SIZE=1920x1280 bun demos/space-tabs.mjs <tabId> <framesDir>   then demos/encode.sh <framesDir> <out.mp4>
import { call, connect, sleep } from './lib.mjs';

const [tabId, out] = [Number(process.argv[2]), process.argv[3]];
const [maxWidth, maxHeight] = (process.env.SIZE ?? '1920x1280').split('x').map(Number);
const { evalJS, moveTo, click, centreOf, addCursor, removeCursor } = connect(tabId);
const SFO = 'T-01a20a77-f66f-7502-91c1-f8ad139e9c1f';
const APPDROP = 'T-01a1d7e5-a8de-77fc-b140-d69e6e858129';
const space = (id) => `a[data-sidebar-thread-id="${id}"]`;
const tab = (key) => `[data-thread-main-pane] [data-pane-tab-strip] [data-scrollable-tab-id="${key}"] [role=tab]`;

const REDACT = `
  html.amp-demo-redact body *:not([data-pane-tab-strip], [data-pane-tab-strip] *) { color: transparent !important; text-shadow: 0 0 7px rgb(0 0 0 / 0.45) !important; }
  html.amp-demo-redact [data-pane-tab-strip] canvas { filter: none !important; }
  html.amp-demo-redact img, html.amp-demo-redact canvas, html.amp-demo-redact video { filter: blur(14px) !important; }
  html.amp-demo-redact a[data-sidebar-group-id="project-pucks"][data-thread-row-depth="0"],
  html.amp-demo-redact a[data-sidebar-group-id="project-pucks"][data-thread-row-depth="0"] * { color: CanvasText !important; text-shadow: none !important; }
  html.amp-demo-redact a[data-sidebar-group-id="project-pucks"][data-thread-row-depth="0"] canvas { filter: none !important; }
`;

const setup = await evalJS(`
  if (!location.pathname.endsWith('${SFO}')) throw new Error('open the SFO Space first');
  document.querySelector(${JSON.stringify(tab('agent'))})?.click();
  sessionStorage.removeItem('amproved:space-tabs');
  const style = document.createElement('style');
  style.id = 'amp-demo-redact';
  const stripColor = getComputedStyle(document.querySelector('[data-pane-tab-strip]')).color;
  style.textContent = ${JSON.stringify(REDACT)} + \`html.amp-demo-redact [data-pane-tab-strip] { color: \${stripColor} !important; }\`;
  document.head.append(style);
  document.documentElement.classList.add('amp-demo-redact');
  const picked = document.querySelector('[data-thread-main-pane] [data-pane-tab-strip] [data-scrollable-tab-id^="thread:"]')?.dataset.scrollableTabId;
  return { w: innerWidth, h: innerHeight, picked };
`);
if (!setup.picked) throw new Error('SFO has no thread tab to pick');
await sleep(500);

const rest = { x: setup.w * 0.62, y: setup.h * 0.62 };
await addCursor(rest.x, rest.y);
await sleep(300);
await call('recordStart', { tabId, dir: out, maxWidth, maxHeight, quality: 85 });
await sleep(500);
async function press(selector, ms, dx = null, settle = 1000) {
  const p = await centreOf(selector, dx);
  if (!p) throw new Error(`nothing at ${selector}`);
  await moveTo(p.x, p.y, ms);
  await sleep(220);
  await click();
  await sleep(settle);
}
await press(tab(setup.picked), 700, null, 900); // pick a tab in SFO
await press(space(APPDROP), 700, 40, 1100); // go to another Space
await press(space(SFO), 450, 40, 1400); // and back: the picked tab, not SFO's own
await press(tab('agent'), 700, null, 600); // back to SFO's own tab, where it started
await moveTo(rest.x, rest.y, 700);
await sleep(500);
console.log(await call('recordStop'));

await removeCursor();
console.log(
  'after',
  await evalJS(`
    document.documentElement.classList.remove('amp-demo-redact');
    document.getElementById('amp-demo-redact')?.remove();
    return location.pathname.slice(-6) + ' ' + document.querySelector('[data-thread-main-pane] [data-pane-tab-strip] [data-scrollable-tab-id]:has([role=tab][aria-selected=true])')?.dataset.scrollableTabId;
  `),
);
await call('detach', { tabId });
