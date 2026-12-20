// Development helpers, loaded in the page on demand:
//   const dev = await import('/test/devtools.js')
//   await dev.gallery(0, 24)     draws samples side by side (static snapshots)
//   await dev.dump('X.origami')  prints a sample's layer tree
const P = () => window.__origami.player;
const fetchBytes = async name => new Uint8Array(await fetch('samples/' + encodeURIComponent(name)).then(r => r.arrayBuffer()));

export async function run(name, frames = 30) {
  const p = P();
  p.stop();
  const r = p.load(await fetchBytes(name));
  if (!r.ok) return r;
  let now = performance.now();
  for (let i = 0; i < frames; i++) { now += 16.7; p._frame(now); }
  return r;
}

export async function gallery(start, count, frames = 30, cols = 12, rows = 2) {
  const list = await fetch('samples/index.json').then(r => r.json());
  const p = P();
  p.renderer.resources.clear = function () { this.cache.clear(); };
  document.getElementById('gal')?.remove();
  const g = document.createElement('div');
  g.id = 'gal';
  g.style.cssText = `position:fixed;inset:0;z-index:99;background:#888;display:grid;grid-template-columns:repeat(${cols},1fr);gap:2px;overflow:hidden`;
  document.body.appendChild(g);
  const cw = innerWidth / cols - 2, ch = innerHeight / rows - 2;
  for (const f of list.slice(start, start + count)) {
    const cell = document.createElement('div');
    cell.style.cssText = `position:relative;width:${cw}px;height:${ch}px;overflow:hidden;background:#444;font:9px sans-serif;color:#fff`;
    g.appendChild(cell);
    try {
      const r = await run(f, frames);
      if (!r.ok) { cell.textContent = r.error; continue; }
      const s = p.stage.cloneNode(true);
      s.removeAttribute('id');
      // Mask and gradient ids must stay unique in the page.
      const tag = 'g' + Math.random().toString(36).slice(2, 7);
      s.innerHTML = s.innerHTML.replace(/og-([mgc])(\d+)/g, `og-$1$2${tag}`);
      const W = r.device.width, H = r.device.height;
      const k = Math.min(cw / W, ch / H);
      s.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;transform-origin:0 0;transform:scale(${k});overflow:hidden;background:#000`;
      s.className = '';
      cell.appendChild(s);
    } catch (e) {
      cell.textContent = 'THROW ' + e.message;
    }
  }
  return 'done';
}

export function closeGallery() { document.getElementById('gal')?.remove(); }

export async function dump(name, frames = 5) {
  await run(name, frames);
  const R = P().renderer;
  const lines = [];
  const col = g => (g && g.gradientStops.length ? g.gradientStops.map(s => [s.color.x, s.color.y, s.color.z, s.color.w].map(v => +v.toFixed(2)).join(',')).join('>') : '-');
  const walk = (h, d, tag) => {
    const k = h.layerPath.path.map(e => e.patchId + ':' + e.loopIndex).join('/');
    const L = R.layers.get(k);
    if (L) {
      lines.push('  '.repeat(d) + tag + 't' + L.type + ' ' + [L.size.x, L.size.y].map(v => +v.toFixed(1)).join('x') + ' @' + [L.origin.x, L.origin.y].map(v => +v.toFixed(1)).join(',') +
        ' op' + +L.opacity.toFixed(2) + ' bg[' + col(L.backgroundColor) + '] fg[' + col(L.foregroundColor) + ']' + (L.contents ? ' img' + L.contentMode : '') + (L.masksToBounds ? ' clip' : '') +
        (L.path ? ' path' + L.path.elements.length : '') + (L.stroke ? ' stroke' + L.stroke.strokeWidth + '/' + L.stroke.borderPosition + '[' + col(L.stroke.strokeColor) + ']' + L.stroke.strokeStart + '-' + L.stroke.strokeEnd : '') +
        (L.shadow ? ' shadow' : '') + (L.gradient ? ' grad[' + col(L.gradient.gradient) + ']' : '') + (L.scale.x !== 1 ? ' sc' + +L.scale.x.toFixed(2) : '') + (L.rotation.z ? ' rot' + L.rotation.z : '') +
        (L.cornerRadius.x ? ' r' + L.cornerRadius.x : '') + (L.widthIsAuto || L.heightIsAuto ? ' auto' : '') + (L.blendMode ? ' blend' + L.blendMode : '') +
        (L.text ? ' "' + (L.text.text || '').slice(0, 16) + '" ' + L.text.fontName + ' ' + L.text.fontSize : '') + (R.nodes.has(k) ? '' : R.maskOf.has(k) ? ' (mask)' : ' (no node)'));
    } else lines.push('  '.repeat(d) + tag + '?? ' + k);
    for (const m of h.maskedLayers) walk(m, d + 1, 'MASKED ');
    for (const s of h.sublayers) walk(s, d + 1, '');
  };
  walk(R.tree, 0, '');
  return lines.join('\n');
}
