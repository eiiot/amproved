// The dev bridge: `bun bridge/server.mjs`. The extension connects over a WebSocket on 127.0.0.1
// (only from a chrome-extension:// origin, so web pages cannot); the CLI talks to this server over a
// Unix socket only this user can open. Every change under features/ is synced to the extension.
import { mkdirSync, readFileSync, readdirSync, rmSync, watch, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const SOCKET = join(homedir(), '.amp-web-tweaks', 'bridge.sock');
const FEATURES = join(import.meta.dir, '..', 'features');
const PORT = 47823;

let extension = null;
let recording = null; // { dir, frames: [{ file, timestamp }] } while a screencast is saved
let hello = null;
let nextID = 1;
const pending = new Map();

function call(method, params, timeoutMs = 30_000) {
  if (!extension) return Promise.reject(new Error('The extension is not connected. Is Helium open with Amp Web Tweaks enabled?'));
  const id = nextID++;
  extension.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} timed out`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
  });
}

function readFeatures() {
  return readdirSync(FEATURES)
    .filter((f) => f.endsWith('.js'))
    .sort()
    .map((f) => ({ name: f.slice(0, -3), code: readFileSync(join(FEATURES, f), 'utf8') }));
}

async function sync() {
  if (!hello?.userScripts) return;
  try {
    console.log('sync', JSON.stringify(await call('syncFeatures', { features: readFeatures() })));
  } catch (error) {
    console.error('sync failed:', error.message);
  }
}

Bun.serve({
  hostname: '127.0.0.1',
  port: PORT,
  fetch(req, server) {
    const origin = req.headers.get('origin') ?? '';
    if (new URL(req.url).pathname === '/extension' && origin.startsWith('chrome-extension://')) {
      if (server.upgrade(req)) return;
    }
    return new Response('not found', { status: 404 });
  },
  websocket: {
    open(ws) {
      extension?.close();
      extension = ws;
    },
    message(ws, data) {
      const message = JSON.parse(data);
      if (message.type === 'hello') {
        hello = message;
        console.log('extension connected', JSON.stringify(message));
        sync();
      } else if (message.type === 'frame') {
        if (recording) {
          const file = `${String(recording.frames.length).padStart(5, '0')}.jpg`;
          writeFileSync(join(recording.dir, file), Buffer.from(message.data, 'base64'));
          recording.frames.push({ file, timestamp: message.timestamp });
        }
      } else if (message.id && pending.has(message.id)) {
        const { resolve, reject, timer } = pending.get(message.id);
        pending.delete(message.id);
        clearTimeout(timer);
        message.error ? reject(new Error(message.error)) : resolve(message.result);
      }
    },
    close(ws) {
      if (extension === ws) {
        extension = null;
        hello = null;
        console.log('extension disconnected');
      }
    },
  },
});

mkdirSync(join(homedir(), '.amp-web-tweaks'), { recursive: true, mode: 0o700 });
rmSync(SOCKET, { force: true });
Bun.serve({
  unix: SOCKET,
  async fetch(req) {
    const { method, params } = await req.json();
    try {
      if (method === 'status') return Response.json({ result: { connected: !!extension, extension: hello } });
      if (method === 'recordStart') {
        rmSync(params.dir, { recursive: true, force: true });
        mkdirSync(params.dir, { recursive: true });
        recording = { dir: params.dir, frames: [] };
        return Response.json({ result: await call('screencastStart', params) });
      }
      if (method === 'recordStop') {
        await call('screencastStop', {});
        const done = recording;
        recording = null;
        if (done) writeFileSync(join(done.dir, 'frames.json'), JSON.stringify(done.frames));
        return Response.json({ result: { dir: done?.dir, frames: done?.frames.length ?? 0 } });
      }
      if (method === 'sync') {
        await sync();
        return Response.json({ result: true });
      }
      return Response.json({ result: await call(method, params) });
    } catch (error) {
      return Response.json({ error: error.message });
    }
  },
});

let debounce = null;
watch(FEATURES, () => {
  clearTimeout(debounce);
  debounce = setTimeout(sync, 100);
});

console.log(`bridge on 127.0.0.1:${PORT} and ${SOCKET}; watching ${FEATURES}`);
