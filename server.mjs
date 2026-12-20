// A small static server for the built site (node server.mjs [port]). Serves
// dist/, which `npm run build` produces.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const samples = path.join(root, 'samples');
const port = Number(process.argv[2] || process.env.PORT || 5173);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json', '.map': 'application/json',
  '.origami': 'application/octet-stream', '.svg': 'image/svg+xml', '.png': 'image/png',
};

http.createServer((req, res) => {
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (rel === '/samples/index.json') {
    let list = [];
    try { list = fs.readdirSync(samples).filter(f => f.endsWith('.origami')).sort(); } catch {}
    res.writeHead(200, { 'content-type': types['.json'] }).end(JSON.stringify(list));
    return;
  }
  const base = rel.startsWith('/samples/') ? samples : root;
  if (rel.startsWith('/samples/')) rel = rel.slice('/samples'.length);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.join(base, rel);
  if (!file.startsWith(base + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return; }
    res.writeHead(200, {
      'content-type': types[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    }).end(data);
  });
}).listen(port, '127.0.0.1', () => console.log(`Origami Player: http://localhost:${port}/`));
