// Adds the hands that hold Origami's phones and tablets: assets/hands/ and the
// `hands` of assets/devices/index.json. Run it after tools/devices.mjs:
//
//   node tools/hands.mjs <the same Devices folder of origami-oss>
//
// Needs `cwebp` and ImageMagick's `magick` on the PATH. The output is committed.
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

const run = promisify(execFile);
const src = process.argv[2];
if (!src || !fs.existsSync(src)) {
  console.error('usage: node tools/hands.mjs <Devices folder of origami-oss>');
  process.exit(1);
}
const shared = path.join(src, '..', 'SharedDeviceImages');
const assets = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'assets');
const out = path.join(assets, 'hands');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const SETS = {
  phone: ['iPhoneHands.png', 'iPhoneHands2.png', 'iPhoneHands3.png', 'iPhoneHands4.png'],
  tablet: ['iPadHands.png'],
};
const DENSITY = 0.6; // of the originals, which are far larger than they are shown

const hands = {};
for (const [set, files] of Object.entries(SETS)) {
  // Mostly clear pixels: every hand of a set is cut to the one box that holds them all.
  const boxes = await Promise.all(files.map(async f => {
    const { stdout } = await run('magick', [path.join(shared, f), '-alpha', 'extract', '-threshold', '1%', '-format', '%w %h %@', 'info:']);
    const [w, h, box] = stdout.trim().split(' ');
    const [bw, bh, bx, by] = box.split(/[x+]/).map(Number);
    return { w: +w, h: +h, x0: bx, y0: by, x1: bx + bw, y1: by + bh };
  }));
  const x0 = Math.min(...boxes.map(b => b.x0)), y0 = Math.min(...boxes.map(b => b.y0));
  const x1 = Math.max(...boxes.map(b => b.x1)), y1 = Math.max(...boxes.map(b => b.y1));
  const { w, h } = boxes[0];
  await Promise.all(files.map((f, i) => run('cwebp', ['-quiet', '-q', '86', '-alpha_q', '100', '-m', '6',
    '-crop', x0, y0, x1 - x0, y1 - y0, '-resize', Math.round((x1 - x0) * DENSITY), 0,
    path.join(shared, f), '-o', path.join(out, `${set}-${i + 1}.webp`)].map(String))));
  hands[set] = {
    files: files.map((_, i) => `${set}-${i + 1}.webp`),
    size: [x1 - x0, y1 - y0], // in the original's pixels, as is the next
    at: [x0 - w / 2, y0 - h / 2], // its top left, from the original's centre
  };
}

const index = path.join(assets, 'devices', 'index.json');
const json = JSON.parse(fs.readFileSync(index, 'utf8'));
const infos = new Map();
for (const bundle of fs.readdirSync(src)) {
  if (!bundle.endsWith('.origamidevice')) continue;
  const info = JSON.parse(fs.readFileSync(path.join(src, bundle, 'info.json'), 'utf8'));
  infos.set(info.key, info);
}
for (const device of json.devices) {
  delete device.hand;
  const info = infos.get(device.key);
  const file = ((info && info.handsImages) || [])[0];
  const set = Object.keys(SETS).find(s => file && file.endsWith(`/${SETS[s][0]}`));
  if (!set || !info.handsImageScale) continue;
  device.hand = {
    set,
    scale: Math.round(info.handsImageScale / info.screenScale * 1e4) / 1e4, // points a pixel
    offset: info.handsImageOffset || [0, 0],
  };
  if (info.handsOnTop) device.hand.top = true;
}
json.hands = hands;
fs.writeFileSync(index, JSON.stringify(json) + '\n');
console.log(`${json.devices.filter(d => d.hand).length} devices with hands`);
