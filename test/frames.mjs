import createOrigami from '../engine/origami.js';
import { Engine } from '../src/engine.js';
import fs from 'node:fs';
const e = await Engine.create(createOrigami, { measureText: (s, w, h) => [(s.text || "").length * s.fontSize * 0.55, s.fontSize * 1.2, s.fontSize * 0.2, s.fontSize] });
const r = e.load(fs.readFileSync(process.argv[2]));
console.log(JSON.stringify(r).slice(0, 300));
const ed = r.editorData || {};
const size = ed.selectedScreenSize || [375, 667];
e.setConfig('deviceInfo', { screenSize: size, defaultScreenSize: size, safeArea: [0, 0, 0, 0], screenScale: ed.selectedScreenScale || 2, deviceCornerRadius: 0, key: 'iPhone', displayName: 'Web', defaultDeviceOrientation: 'Portrait', deviceIdentifier: 'web' });
let last = 0, t = 0;
for (let f = 0; f < 4; f++) {
  t += 1 / 60;
  e.step(t); e.pump();
  const L = e.getLayers(t, last).unpack();
  const rs = L.renderState;
  console.log('frame', L.engineFrameNumber, 'layers', rs?.layers?.value?.length, 'sparseAfter', rs?.sparseUpdateAfterFrame, 'diff', !!L.renderLayerDiff);
  if (f === 0) {
    const J = (k, v) => typeof v === 'bigint' ? v.toString() : v;
    console.log(JSON.stringify(rs.hierarchy, J).slice(0, 600));
    for (const l of rs.layers.value.slice(0, 3)) console.log(JSON.stringify(l, J).slice(0, 1800));
  }
  last = Number(L.engineFrameNumber);
}
