// A small static server for the built site (node server.mjs [port]). Serves
// dist/, which `npm run build` produces. With --dev it also rebuilds when a
// source file changes and reloads the pages that are open.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { events } from './server/events.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, 'dist');
const samples = path.join(root, 'samples');
const args = process.argv.slice(2);
const dev = args.includes('--dev');
const port = Number(args.find(a => /^\d+$/.test(a)) || process.env.PORT || 5173);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json', '.map': 'application/json',
  '.origami': 'application/octet-stream', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
};

// ---- dev: rebuild on change, then tell the open pages to reload ----

// Pages ask for the build's number each second while they are in view. (A
// connection held open by each page would not do: a browser allows six to a
// site, so a few open tabs would leave the next one waiting for its script.)
let version = Date.now();
const RELOAD = `<script>{
  let was = null;
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const now = await (await fetch('/__reload', { cache: 'no-store' })).text();
      if (was !== null && now !== was) location.reload();
      was = now;
    } catch {}
  }, 1000);
}</script>`;
let building = null, again = false;
function rebuild() {
  if (building) { again = true; return building; }
  building = new Promise(done => {
    spawn(process.execPath, ['build.mjs'], { cwd: here, stdio: 'inherit' }).on('exit', code => {
      building = null;
      if (again) { again = false; rebuild().then(done); return; }
      if (code === 0) version++;
      else console.error('Build failed; the last good build is gone until it is fixed.');
      done();
    });
  });
  return building;
}
if (dev) {
  let timer = 0;
  const changed = (_, file) => {
    if (file && /(^|\/)\.|~$/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(rebuild, 120);
  };
  for (const name of ['src', 'assets', 'engine', 'samples']) {
    try { fs.watch(path.join(here, name), { recursive: true }, changed); } catch {}
  }
  // Watched by their folder: a watch on the file itself ends when an editor
  // saves by putting a new file in its place.
  fs.watch(here, (event, file) => { if (file === 'index.html' || file === 'style.css') changed(event, file); });
}

// What would be said in Discord, for the emulators' accounts, is only printed.
const event = events({ emulators: true, post: async text => console.log(`[discord] ${text}`) });

http.createServer(async (req, res) => {
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (rel === '/api/event') { event(req, res); return; }
  if (dev && rel === '/__reload') {
    res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(String(version));
    return;
  }
  // A page asked for mid-build waits for the build.
  if (building) await building;
  if (rel === '/samples/index.json') {
    let list = [];
    try { list = fs.readdirSync(samples).filter(f => f.endsWith('.origami')).sort(); } catch {}
    res.writeHead(200, { 'content-type': types['.json'] }).end(JSON.stringify(list));
    return;
  }
  const base = rel.startsWith('/samples/') ? samples : root;
  if (rel.startsWith('/samples/')) rel = rel.slice('/samples'.length);
  if (rel.endsWith('/')) rel += 'index.html';
  if (/^\/[0-9a-f]{10}$/.test(rel)) rel = '/index.html'; // a short link, as in .htaccess
  const file = path.join(base, rel);
  if (!file.startsWith(base + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return; }
    if (dev && file.endsWith('index.html')) data = String(data).replace('</body>', RELOAD + '</body>');
    res.writeHead(200, {
      'content-type': types[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    }).end(data);
  });
}).listen(port, '127.0.0.1', () => console.log(`Origami Player: http://localhost:${port}/`));
