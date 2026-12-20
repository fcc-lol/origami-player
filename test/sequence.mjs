// Loads several prototypes one after another in one engine, stepping each a few frames.
import createOrigami from '../engine/origami.js';
import { Engine } from '../src/engine.js';
import fs from 'node:fs';
const e = await Engine.create(createOrigami, { measureText: (s) => [(s.text || '').length * s.fontSize * 0.55, s.fontSize * 1.2, s.fontSize * 0.2, s.fontSize] });
const m = e.m;
const orig = m._og_load;
m._og_load = (...a) => { try { return orig(...a); } catch (err) { console.log('THROW in og_load:', err.stack || err, err.message, m.getExceptionMessage ? m.getExceptionMessage(err) : ''); throw err; } };
for (const f of process.argv.slice(2)) {
  const r = e.load(fs.readFileSync(f));
  console.log(f.split('/').pop(), r.ok ? 'ok' : JSON.stringify(r));
  if (!r.ok) continue;
  const size = r.editorData.selectedScreenSize || [375, 667];
  e.setConfig('deviceInfo', { screenSize: size, defaultScreenSize: size, safeArea: [0, 0, 0, 0], screenScale: 2, key: 'iPhone6', displayName: 'x', deviceIdentifier: 'x', defaultDeviceOrientation: 'Portrait', deviceCornerRadius: 0 });
  let t = 0, last = 0;
  for (let i = 0; i < 5; i++) { t += 1 / 60; e.step(t); e.pump(); const L = e.getLayers(t, last); last = Number(L.engineFrameNumber()); }
}
