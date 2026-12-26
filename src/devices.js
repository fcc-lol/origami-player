// Origami's devices: their screens and frame images (assets/devices, built by
// tools/devices.mjs from origami-oss), and where a frame goes around a screen.
let list = [];
let hands = {};
const byKey = new Map();
let ready = null;

/** Loads the device list once; resolves when it is in (or could not be had). */
export function loadDevices() {
  if (!ready) {
    ready = fetch('assets/devices/index.json')
      .then(r => (r.ok ? r.json() : null))
      .then(json => {
        list = (json && json.devices) || [];
        hands = (json && json.hands) || {};
        // Documents name devices in whatever case their version of Origami did.
        for (const d of list) byKey.set(d.key.toLowerCase(), d);
      })
      .catch(() => {});
  }
  return ready;
}

export const allDevices = () => list;
export const findDevice = key => byKey.get(String(key || '').toLowerCase()) || null;

/**
 * The frame to draw around a screen of `size` points on `device` (a player's
 * device), in the colour named, or null when there is none: the device has no
 * frame, or the screen is not the size of the device's.
 *
 * Returns {frame, overlay, image, centre, angle, insets, radius}: the image
 * under the screen and the one over it (either may be null), their size in
 * points, where their centre is from the screen's top left, how far they are
 * turned, and how far the device reaches past the screen (top, left, bottom, right).
 */
export function frameFor(device, size, colorName) {
  const info = device && device.info;
  if (!info || !info.colors || !info.colors.length || !info.image) return null;
  const [w, h] = size;
  const [dw, dh] = info.size;
  const same = (a, b) => Math.abs(a - b) < 0.75;
  let turned = false;
  if (!(same(w, dw) && same(h, dh))) {
    // A phone or tablet held the other way: the frame turns with it.
    if (!(same(w, dh) && same(h, dw)) || !(info.type === 'phone' || info.type === 'tablet')) return null;
    turned = true;
  }
  const color = info.colors.find(c => c.name === colorName) || info.colors.find(c => c.name === info.color) || info.colors[0];
  const url = file => (file ? `assets/devices/${info.folder}/${file}` : null);
  const [iw, ih] = info.image;
  // From the screen's centre to the image's, in the frame's own orientation.
  let dx = iw / 2 - (info.at[0] + dw / 2), dy = ih / 2 - (info.at[1] + dh / 2);
  let [top, left, bottom, right] = info.insets;
  if (turned) {
    // Turned a quarter anticlockwise (landscape left): the device's top is on the left.
    [dx, dy] = [dy, -dx];
    [top, left, bottom, right] = [right, top, left, bottom];
  }
  return {
    color: color.name,
    // An image that is both frame and overlay is drawn once, over the screen.
    frame: color.frame && color.frame !== color.overlay ? url(color.frame) : null,
    overlay: url(color.overlay),
    image: [iw, ih],
    centre: [w / 2 + dx, h / 2 + dy],
    angle: turned ? -90 : 0,
    insets: [top, left, bottom, right],
    radius: info.radius || 0,
    // How far the black around a rounded screen goes, inside the metal's edge.
    bezel: info.radius ? Math.max(0, Math.min(...info.insets, ...info.at, iw - info.at[0] - dw, ih - info.at[1] - dh) - 2) : 0,
    hand: turned ? null : handFor(info), // as in Origami, only held the usual way
  };
}

// The hand that holds a device: its images, one of which is shown; the size of
// one in points; where its top left is from the middle of the device; and
// whether it is in front of the device or behind.
function handFor(info) {
  const set = info.hand && hands[info.hand.set];
  if (!set) return null;
  const { scale, offset, top } = info.hand;
  const [w, h] = set.size;
  return {
    images: set.files.map(f => `assets/hands/${f}`),
    size: [w * scale, h * scale],
    // Mirrored, as Origami shows it by default. Its offsets count down the screen,
    // but up it for devices whose usual way is on their side (DEViewerView.mm).
    at: [-(set.at[0] + w) * scale + offset[0], set.at[1] * scale + (info.orientation ? -offset[1] : offset[1])],
    top: !!top,
  };
}

const DEVICE_LABELS = {
  AppleThunderbolt: 'Apple Display',
  'AppleWatch-38mm': 'Apple Watch 38mm',
  'AppleWatch-42mm': 'Apple Watch 42mm',
  DellUltraSharpHD: 'Dell UltraSharp',
  DellXPS15: 'Dell XPS 15',
  GalaxyNote5: 'Galaxy Note 5',
  GalaxySDuos: 'Galaxy S Duos',
  GalaxyY: 'Galaxy Y',
  GooglePixel: 'Google Pixel',
  GooglePixelXL: 'Google Pixel XL',
  'MacBookPro-15': 'MacBook Pro 15"',
  MotoE: 'Moto E',
  MotoG: 'Moto G',
  'Nexus5-3x': 'Nexus 5',
  Nexus5x: 'Nexus 5X',
  Nexus9: 'Nexus 9',
  SamsungGalaxyS8: 'Galaxy S8',
  SonyTV: 'Sony TV',
  SonySmartWatch: 'SmartWatch',
  MacWindow: 'Mac Window',
  iPad: 'iPad',
  iPadPro: 'iPad Pro',
  iPhone5: 'iPhone 5',
  iPhone6: 'iPhone 6',
  iPhone6Plus: 'iPhone 6 Plus',
  iPhoneX: 'iPhone X',
  iPhoneXS: 'iPhone XS',
  'iPhoneXS Max': 'iPhone XS Max',
  iPhoneXR: 'iPhone XR',
  iPhone12Pro: 'iPhone 12 Pro',
  iPhone13: 'iPhone 13',
  iPhone13Pro: 'iPhone 13 Pro',
  iPhone13ProMax: 'iPhone 13 Pro Max',
  iPhone13Mini: 'iPhone 13 Mini',
};

/** Formats an Origami device key like `iPhone13Pro` into a readable label. */
export function formatDeviceLabel(key) {
  if (!key) return 'Custom';
  if (DEVICE_LABELS[key]) return DEVICE_LABELS[key];
  return String(key)
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .replace(/([0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .trim()
    // Each word with a capital, but for Apple's own (iPhone, iPad).
    .replace(/(^|\s)(?!i[A-Z])([a-z])/g, (_, gap, letter) => gap + letter.toUpperCase());
}
