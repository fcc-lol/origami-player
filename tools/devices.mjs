// Builds assets/devices/ from Origami's device bundles (.origamidevice folders
// of origami-oss: Apps/Diamond/Editor/ViewerEditorLib/ViewerEditorLib/Devices).
//
//   node tools/devices.mjs <path to that Devices folder>
//
// Writes one folder of WebP frame images per device and index.json, the list
// the player reads. Needs `cwebp` and ImageMagick's `magick` on the PATH. The
// output is committed; this only runs again when Origami's devices change.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const src = process.argv[2];
if (!src || !fs.existsSync(src)) {
  console.error('usage: node tools/devices.mjs <Devices folder of origami-oss>');
  process.exit(1);
}
const out = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'assets', 'devices');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// Frames are stored at no more than this many pixels a point.
const MAX_DENSITY = 2;
const slug = s => s.toLowerCase().replace(/\+/g, '-plus').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const round = v => Math.round(v * 100) / 100;

// The order of Origami's device menu (DEDeviceInfo.mm).
const TYPES = ['phone', 'tablet', 'watch', 'computer', 'tv', 'window'];
const ORDER = [
  'iphone17pro', 'iphone17promax', 'iphone17', 'iphoneair', 'iphone16', 'iphone16plus', 'iphone15pro', 'iphone15promax',
  'iphone15', 'iphone15plus', 'iphone14pro', 'iphone14promax', 'iphone14', 'iphone14plus', 'iphone13pro', 'iphone13promax',
  'iphone13', 'iphone13mini', 'iphonex', 'iphonexs max', 'iphonexr', 'iphone6plus', 'iphone6', 'iphone5',
  'samsunggalaxys20+', 'samsunggalaxys20', 'samsunggalaxys10+', 'samsunggalaxys10', 'samsunggalaxys8', 'googlepixelxl4',
  'googlepixel4', 'googlepixelxl3', 'googlepixel3', 'galaxynote5', 'nexus5x', 'nexus5-3x', 'motog', 'motoe', 'galaxysduos', 'galaxyy',
];
const rank = d => {
  const i = ORDER.indexOf(d.key.toLowerCase());
  return TYPES.indexOf(d.type) * 1000 + (i < 0 ? 500 : i);
};

// Where the screen's hole is in an overlay image, in points from its top left:
// the clear run through a row and a column that miss notches and islands. An
// axis whose run is not the screen's size keeps the bundle's own figure.
function hole(file, device) {
  const [w, h] = execFileSync('magick', ['identify', '-format', '%w %h', file]).toString().split(' ').map(Number);
  const k = w / device.image[0];
  const run = (crop, length, from) => {
    const px = execFileSync('magick', [file, '-crop', crop, '+repage', '-depth', '8', 'rgba:-'], { maxBuffer: 1 << 28 });
    const clear = i => px[i * 4 + 3] < 128;
    if (from < 0 || from >= length || !clear(from)) return null;
    let a = from, b = from;
    while (a > 0 && clear(a - 1)) a--;
    while (b < length - 1 && clear(b + 1)) b++;
    return [a / k, (b + 1) / k];
  };
  const [x, y] = device.at, [sw, sh] = device.size;
  const col = Math.round((x + sw * 0.15) * k), row = Math.round((y + sh * 0.6) * k);
  const across = run(`x1+0+${row}`, w, Math.round((x + sw / 2) * k));
  const down = run(`1x+${col}+0`, h, Math.round((y + sh / 2) * k));
  const fit = (r, size, was) => (r && Math.abs(r[1] - r[0] - size) < 2 ? round((r[0] + r[1] - size) / 2) : was);
  return [fit(across, sw, x), fit(down, sh, y)];
}

const devices = [];
const credits = [];
for (const bundle of fs.readdirSync(src).sort()) {
  if (!bundle.endsWith('.origamidevice')) continue;
  const dir = path.join(src, bundle);
  const info = JSON.parse(fs.readFileSync(path.join(dir, 'info.json'), 'utf8'));
  const folder = slug(bundle.replace(/\.origamidevice$/, ''));
  const density = info.screenScale * (info.deviceImageScale || 1); // image pixels a point
  const frames = info.deviceImages || {};
  const overlays = info.deviceOverlayImages || {};
  const names = [...new Set([...Object.keys(frames), ...Object.keys(overlays)])];
  const safe = info.safeArea || {};
  const device = {
    key: info.key,
    name: info.displayName || info.key,
    type: info.type || 'phone',
    platform: info.platform || '',
    size: info.screenSize,
    scale: info.screenScale,
    safe: { portrait: safe.portrait || [0, 0, 0, 0], landscape: safe.landscape || safe.portrait || [0, 0, 0, 0] },
  };
  if (info.mouseInput) device.mouse = true;
  if (info.viewerWindowNative) device.window = true;
  if (info.deviceCornerRadius) device.radius = info.deviceCornerRadius;
  if (info.deviceIdentifier) device.identifier = info.deviceIdentifier;
  if (info.defaultDeviceOrientation) device.orientation = info.defaultDeviceOrientation;

  if (names.length) {
    fs.mkdirSync(path.join(out, folder));
    const written = new Map(); // source file -> written name
    let pixels = null;
    const convert = file => {
      if (!file) return null;
      if (written.has(file)) return written.get(file);
      const from = path.join(dir, file);
      // A bundle can name an image it does not ship.
      if (!fs.existsSync(from)) return null;
      const [w, h] = execFileSync('magick', ['identify', '-format', '%w %h', from]).toString().split(' ').map(Number);
      if (!pixels) pixels = [w, h];
      const k = Math.min(1, MAX_DENSITY / density);
      const name = slug(file.replace(/\.png$/i, '')) + '.webp';
      execFileSync('cwebp', ['-quiet', '-q', '88', '-alpha_q', '100', '-m', '6',
        ...(k < 1 ? ['-resize', String(Math.round(w * k)), String(Math.round(h * k))] : []), from, '-o', path.join(out, folder, name)]);
      written.set(file, name);
      return name;
    };
    device.colors = names.map(name => {
      const c = { name };
      const frame = convert(frames[name]);
      const overlay = convert(overlays[name]);
      if (frame) c.frame = frame;
      if (overlay) c.overlay = overlay;
      return c;
    }).filter(c => c.frame || c.overlay);
    const preferred = [info.deviceImageDefault, 'Space Grey', 'Space Gray', 'Space Black', 'Black', 'Just Black', 'Silver'];
    const kept = device.colors.map(c => c.name);
    device.color = preferred.find(n => n && kept.includes(n)) || kept[0];
    device.folder = folder;
    // The frame image in points, and where the screen sits in it: centred,
    // moved by half the bundle's image offset (DEViewerView.mm).
    const [pw, ph] = pixels;
    const [ox, oy] = info.deviceImageOffset || [0, 0];
    device.image = [round(pw / density), round(ph / density)];
    device.at = [round((pw / density - info.screenSize[0]) / 2 + ox / density / 2), round((ph / density - info.screenSize[1]) / 2 + oy / density / 2)];
    // A bundle's offset can be a point or so out from its own image, which
    // leaves a strip of the frame showing beside the screen. Where the image
    // has a clear hole the size of the screen, the screen goes in the hole.
    const shown = device.colors.find(c => c.name === device.color) || device.colors[0];
    if (shown && shown.overlay) device.at = hole(path.join(out, folder, shown.overlay), device);
    // How far the device reaches past the screen: top, left, bottom, right.
    device.insets = (info.deviceInsets || [0, 0, 0, 0]).map(v => round(v / density));
    const license = path.join(dir, 'LICENSE.txt');
    if (fs.existsSync(license)) {
      fs.copyFileSync(license, path.join(out, folder, 'LICENSE.txt'));
      credits.push(device.name);
    }
  }
  devices.push(device);
  console.log(device.name);
}

devices.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ devices }) + '\n');
fs.writeFileSync(path.join(out, 'README.md'), `# Device frames

Generated by \`tools/devices.mjs\` from the device bundles of
[origami-oss](https://github.com/facebookincubator/origami-oss) (Apache 2.0):
the frame images, converted to WebP, and \`index.json\`, which lists each
device's screen, frame colours and where the screen sits in the frame.

The frames of these devices derive from a Figma Community file under CC BY 4.0;
each of their folders has the bundle's own LICENSE.txt with the attribution:
${credits.join(', ')}.
`);
console.log(`${devices.length} devices`);
