// Builds the whole site into dist/: the bundled app plus the static files.
import { build } from 'esbuild';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist');

const versionOf = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 10);

// Signing in is a script of its own, fetched when it is needed.
await build({
  entryPoints: ['src/account.js'],
  bundle: true, format: 'esm', target: 'es2022', outdir: 'dist', minify: true, sourcemap: true, logLevel: 'warning',
});

await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  alias: { dflatbuffers: 'flatbuffers' },
  // The engine is loaded at run time from /engine/origami.js.
  external: ['../engine/origami.js', './account.js?*'],
  define: { ACCOUNT_SCRIPT: JSON.stringify(`./account.js?v=${versionOf('dist/account.js')}`) },
  outdir: 'dist',
  entryNames: 'app',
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
  page = page.replace(from, `${attribute}="${name}?v=${versionOf(`dist/${name}`)}"`);
}
fs.writeFileSync('dist/index.html', page);
