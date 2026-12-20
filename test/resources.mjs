import createOrigami from '../engine/origami.js';
import { Engine } from '../src/engine.js';
import fs from 'node:fs';
const e = await Engine.create(createOrigami, { measureText: (s, w, h) => [(s.text || "").length * s.fontSize * 0.55, s.fontSize * 1.2, s.fontSize * 0.2, s.fontSize] });
const J = (k, v) => typeof v === 'bigint' ? v.toString() : (v instanceof Uint8Array || (Array.isArray(v) && v.length > 64 && typeof v[0] === 'number')) ? `<${v.length} bytes>` : v;
for (const f of process.argv.slice(2)) {
  const r = e.load(fs.readFileSync(f));
  if (!r.ok) { console.log(f, r); continue; }
  const ed = r.editorData || {};
  const size = ed.selectedScreenSize || [375, 667];
  e.setConfig('deviceInfo', { screenSize: size, defaultScreenSize: size, safeArea: [0, 0, 0, 0], screenScale: ed.selectedScreenScale || 2, deviceCornerRadius: 0, key: 'iPhone', displayName: 'Web', defaultDeviceOrientation: 'Portrait', deviceIdentifier: 'web' });
  let t = 0, types = {}, ids = new Set(), n = 0;
  for (let i = 0; i < 3; i++) { t += 1 / 60; e.step(t); e.pump();
    const L = e.getLayers(t, 0).unpack();
    n = L.renderState.layers.value.length;
    for (const { second: l } of L.renderState.layers.value) { types[l.type] = (types[l.type] || 0) + 1; if (l.contents) ids.add(l.contents); }
  }
  console.log(f.split('/').pop(), 'device', ed.selectedDevice, size, 'layers', n, 'types', JSON.stringify(types), 'resources', ids.size);
  for (const id of [...ids].slice(0, 1)) console.log('  ', JSON.stringify(e.getResource(id).unpack(), J).slice(0, 700));
}
