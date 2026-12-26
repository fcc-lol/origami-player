// Builds the whole site into dist/: the bundled app plus the static files.
import { build } from 'esbuild';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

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

// A cache in front of the site keeps the script and the styles for hours, but not
// the page: the page asks for each by its contents, so that it never gets old ones.
let page = fs.readFileSync('dist/index.html', 'utf8');
for (const [name, attribute] of [['app.js', 'src'], ['style.css', 'href']]) {
  const from = `${attribute}="${name}"`;
  if (!page.includes(from)) throw new Error(`index.html has no ${from}`);
  const version = createHash('sha256').update(fs.readFileSync(`dist/${name}`)).digest('hex').slice(0, 10);
  page = page.replace(from, `${attribute}="${name}?v=${version}"`);
}
fs.writeFileSync('dist/index.html', page);
