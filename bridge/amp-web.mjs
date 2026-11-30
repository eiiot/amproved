// CLI for the dev bridge (bridge/server.mjs must be running):
//
//   bun bridge/amp-web.mjs status
//   bun bridge/amp-web.mjs tabs
//   bun bridge/amp-web.mjs eval [--tab <id>] '<function body; return a value>'
//   bun bridge/amp-web.mjs eval [--tab <id>] -f script.js
//   bun bridge/amp-web.mjs screenshot [--tab <id>] out.png
//   bun bridge/amp-web.mjs sync
//   bun bridge/amp-web.mjs reload-extension
//   bun bridge/amp-web.mjs cdp [--tab <id>] <Method.name> '<json params>'
//   bun bridge/amp-web.mjs record-start [--tab <id>] <dir>   (frames as JPEGs plus frames.json)
//   bun bridge/amp-web.mjs record-stop
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const SOCKET = join(homedir(), '.amp-web-tweaks', 'bridge.sock');
const args = process.argv.slice(2);
const command = args.shift();
let tabId;
const tabFlag = args.indexOf('--tab');
if (tabFlag >= 0) tabId = Number(args.splice(tabFlag, 2)[1]);

async function call(method, params = {}) {
  let res;
  try {
    res = await fetch('http://bridge/call', { unix: SOCKET, method: 'POST', body: JSON.stringify({ method, params }) });
  } catch {
    throw new Error('The bridge is not running: start it with `bun bridge/server.mjs`.');
  }
  const out = await res.json();
  if (out.error) throw new Error(out.error);
  return out.result;
}

const print = (v) => console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));

try {
  switch (command) {
    case 'status':
    case 'tabs':
    case 'sync':
      print(await call(command));
      break;
    case 'open-window':
      print(await call('openWindow', { url: args[0] }));
      break;
    case 'close-window':
      print(await call('closeWindow', { windowId: Number(args[0]) }));
      break;
    case 'reload-extension':
      print(await call('reloadExtension'));
      break;
    case 'cdp':
      print(await call('cdp', { tabId, method: args[0], params: JSON.parse(args[1] ?? '{}') }));
      break;
    case 'record-start':
      print(await call('recordStart', { tabId, dir: args[0] }));
      break;
    case 'record-stop':
      print(await call('recordStop'));
      break;
    case 'eval': {
      const code = args[0] === '-f' ? readFileSync(args[1], 'utf8') : args.join(' ');
      print((await call('eval', { code, tabId })).value);
      break;
    }
    case 'screenshot': {
      const { dataURL } = await call('screenshot', { tabId });
      writeFileSync(args[0], Buffer.from(dataURL.split(',')[1], 'base64'));
      console.log(args[0]);
      break;
    }
    default:
      console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(0, 13).join('\n'));
      process.exit(1);
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
