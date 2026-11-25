// Shared by the demo recordings: drives an Amp tab through the dev bridge with real mouse and key
// events over the DevTools protocol, and draws a cursor (a screencast has none).
import { homedir } from 'node:os';
import { join } from 'node:path';

const SOCKET = join(homedir(), '.amp-web-tweaks', 'bridge.sock');

export async function call(method, params = {}) {
  const res = await fetch('http://bridge/call', { unix: SOCKET, method: 'POST', body: JSON.stringify({ method, params }) });
  const j = await res.json();
  if (j.error) throw new Error(`${method}: ${j.error}`);
  return j.result;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function connect(tabId) {
  const evalJS = async (code) => (await call('eval', { tabId, code })).value;
  const cdp = (method, params) => call('cdp', { tabId, method, params });
  const pos = { x: 0, y: 0 }; // where the mouse is

  async function moveTo(x, y, ms = 650) {
    const steps = Math.max(1, Math.round(ms / 16));
    const from = { ...pos };
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      pos.x = from.x + (x - from.x) * e;
      pos.y = from.y + (y - from.y) * e;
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
  async function key(k, code) {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: 27 });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: 27 });
  }
  // The centre of the first element matching selector, or null.
  const centreOf = (selector, dx = null) =>
    evalJS(`const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + (${dx} ?? b.width / 2), y: b.top + b.height / 2 };`);

  // Draws the cursor, blurs the composer's caret away, and parks the mouse at (x, y).
  async function addCursor(x, y) {
    await evalJS(`
      document.activeElement?.blur();
      document.getElementById('demo-cursor')?.remove();
      const c = document.createElement('div');
      c.id = 'demo-cursor';
      c.innerHTML = '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2 L2 22 L7.5 17 L11 25.5 L14.5 24 L11 15.8 L18.5 15.8 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      c.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform-origin:2px 2px;filter:drop-shadow(0 1px 2px rgb(0 0 0/.35))';
      document.body.append(c);
      window.__demoMove = e => { c.style.translate = (e.clientX - 2) + 'px ' + (e.clientY - 2) + 'px'; };
      window.addEventListener('mousemove', window.__demoMove, true);
      return true;
    `);
    pos.x = x;
    pos.y = y;
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  }
  const removeCursor = () =>
    evalJS(`window.removeEventListener('mousemove', window.__demoMove, true); document.getElementById('demo-cursor')?.remove(); return true;`);

  return { evalJS, cdp, pos, moveTo, click, key, centreOf, addCursor, removeCursor };
}
