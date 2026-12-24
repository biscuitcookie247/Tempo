// Runs Tempo on your computer. Needs Node 20 or newer, nothing to install.  Start: node server.mjs
import http from 'node:http';
import os from 'node:os';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, PAGE_HEADERS } from './app.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dir = process.env.TEMPO_DATA || path.join(root, 'data');
const file = path.join(dir, 'config.json');
const port = Number(process.env.PORT) || 4820;

let config = {};
try { config = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') console.error('Could not read data/config.json:', e.message); }
const current = () => ({ apiKey: config.apiKey, passcode: config.passcode, ...(process.env.GARMIN_BASE ? { base: process.env.GARMIN_BASE } : {}) });

const isLocal = a => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
const localHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);

const app = createApp({
  config: current,
  setup: {
    // Only a browser on this computer, at its own localhost address, can enter the key.
    allowed: r => r.headers.get('x-tempo-local') === '1' && localHosts.has(new URL(r.url).host),
    async save(next) {
      await mkdir(dir, { recursive: true });
      await writeFile(file, JSON.stringify(next, null, 2), { mode: 0o600 });
      config = next;
      if (next.passcode) listenOnWifi();
    },
  },
});

const types = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm' };
const files = new Set(['index.html', 'icon-180.png', 'icon-512.png', 'dune.js', 'dune.wasm', 'thopter.png', 'car.svg', 'birds.svg', 'probe.svg', 'plane.svg', 'themes.webp', 'app.webmanifest']);

async function listener(req, res) {
  try {
    const host = req.headers.host ?? '';
    // A name we don't recognise could be another site pointed at this machine, so only plain addresses pass.
    if (!localHosts.has(host) && !/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(host) && !/^[\w-]+\.local:\d+$/.test(host)) { res.writeHead(403).end(); return; }
    const url = new URL(req.url, `http://${host}`);
    if (!url.pathname.startsWith('/api/')) {
      const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (!files.has(name)) { res.writeHead(404).end('Not found'); return; }
      res.writeHead(200, { 'content-type': types[path.extname(name)], 'cache-control': 'no-cache', ...PAGE_HEADERS });
      res.end(await readFile(path.join(root, 'public', name)));
      return;
    }
    const chunks = []; let size = 0;
    for await (const ch of req) { size += ch.length; if (size > 1e4) { res.writeHead(413).end(); return; } chunks.push(ch); }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    headers.set('x-tempo-local', isLocal(req.socket.remoteAddress) ? '1' : '0');
    const r = await app(new Request(url, { method: req.method, headers, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(await r.text());
  } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500); res.end(); }
}

const addresses = () => Object.values(os.networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal).map(a => a.address);
const servers = [];
function listen(host, then) {
  const s = http.createServer(listener);
  s.on('error', e => {
    if (e.code === 'EADDRINUSE') { console.log(`Tempo is already running at http://localhost:${port} (or another app uses that port).`); if (!servers.length) process.exit(1); } else console.error(`Could not listen on ${host}: ${e.message}`);
  });
  s.listen(port, host, () => { servers.push(s); then?.(); });
}
// Your phone can only connect once a passcode protects the data.
function listenOnWifi() {
  for (const a of addresses()) listen(a, () => console.log(`On your phone (same Wi-Fi):  http://${a}:${port}`));
}
listen('127.0.0.1', () => {
  console.log(`\nTempo is running.\nOn this computer:  http://localhost:${port}`);
  if (config.passcode) listenOnWifi(); else if (config.apiKey) console.log('No passcode set, so it stays on this computer only.');
});
