// Builds the whole site into dist/: the bundled app plus the static files.
import { build } from 'esbuild';
import fs from 'node:fs';

fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist');

await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  alias: { dflatbuffers: 'flatbuffers' },
  // The engine is loaded at run time from /engine/origami.js.
  external: ['../engine/origami.js'],
  // Split so the Firebase SDK (src/cloud.js) loads only when saving is set up.
  splitting: true,
  outdir: 'dist',
  entryNames: 'app',
  chunkNames: 'chunks/[name]-[hash]',
  sourcemap: true,
  minify: true,
  logLevel: 'warning',
});

for (const f of ['index.html', 'style.css', '.htaccess']) fs.copyFileSync(f, 'dist/' + f);
for (const d of ['engine', 'samples', 'assets']) fs.cpSync(d, 'dist/' + d, { recursive: true });
