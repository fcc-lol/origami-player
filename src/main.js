// The page: pick or drop a .origami file, then play it in a screen the size of
// the prototype's device, scaled to fit the window.
//
// Address parameters: ?file=<url> opens a hosted file, ?p=<id> a saved
// prototype, #<code> is a short link for such an address, and ?embed shows the prototype alone, for use in an iframe.
import createOrigami from '../engine/origami.js';
import { Player, deviceOf } from './player.js';
import { timeNow } from './renderer.js';
import { firebaseConfig, useEmulators } from './config.js';
import { isOrigamiName, origamiUrl } from './links.js';
import { codeIn, codeFor, queryFor } from './short.js';
import { remember, recall, forget } from './recent.js';
import { capturePreview, extractPrototypeMeta, formatBytes, formatDeviceLabel } from './preview.js';
import { allDevices, findDevice, frameFor, loadDevices } from './devices.js';

// A short link is looked up first: everything below goes by the address it stands for.
const shortCode = codeIn(location.hash);
let shortProblem = '';
const shortQuery = shortCode && await queryFor(shortCode).then(query => {
  if (!query) shortProblem = 'This link does not lead to a prototype.';
  return query;
}, () => { shortProblem = 'Could not look up this link. Check your connection and try again.'; });
const params = new URLSearchParams(shortQuery || location.search);
addEventListener('hashchange', () => { if (codeIn(location.hash)) location.reload(); });
const embedded = params.has('embed');
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
document.body.classList.toggle('embed', embedded);

const $ = id => document.getElementById(id);
const bar = $('bar'), welcome = $('welcome'), viewer = $('viewer'), screen = $('screen'), fitBox = $('fit-box');
const statusEl = $('status'), fileInput = $('file'), toast = $('toast'), overlay = $('overlay');
const frameUnder = $('frame-under'), frameOver = $('frame-over'), touchCursor = $('touch-cursor');
const handBox = $('hand-box'), hand = $('hand');

// Remembered between visits: whether device frames show, and each device's colour.
const stored = (key, fallback) => { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } };
const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };
let showFrame = stored('origami-player.frame', true) !== false;
let showHand = stored('origami-player.hand', false) === true;
// Which hand comes first is left to chance, so that none is the default one.
let handAt = Math.floor(Math.random() * 4);
// Held in the other hand.
let flipHand = stored('origami-player.flip', false) === true;
// The status bar's clock: the time now, or 9:41.
let currentTime = stored('origami-player.current-time', false) === true;
// What the address says goes before what this browser remembers.
if (params.has('time')) currentTime = params.get('time') === 'current';
else if (params.has('frame')) currentTime = false;
if (params.has('frame')) {
  showFrame = params.get('frame') !== '0';
  showHand = /^[1-4]$/.test(params.get('hand') || '');
  if (showHand) handAt = Number(params.get('hand')) - 1;
  flipHand = params.get('flip') === '1';
}
// A copied link (?header=none) is for the prototype alone:
// the header cannot be brought back there, and the shortcuts are off. In one's own address it is ?header=0.
const headerLocked = params.get('header') === 'none';
// Such a link stays short in the address, as nothing about it can be changed.
let addressPinned = headerLocked && !!shortQuery;
let headerHidden = headerLocked || params.get('header') === '0';
// The device and colour in the address are for the first file opened.
let addressDevice = params.get('device'), addressColor = params.get('color');
const frameColors = stored('origami-player.frame-colors', {}) || {};
loadDevices();

const ZOOM_MIN = 10;
const ZOOM_MAX = 400;
const ZOOM_STEP = 10;

function parseZoom(raw) {
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(n)));
}

function stepZoom(currentPct, dir) {
  const snapped = dir > 0
    ? Math.floor(currentPct / ZOOM_STEP) * ZOOM_STEP + ZOOM_STEP
    : Math.ceil(currentPct / ZOOM_STEP) * ZOOM_STEP - ZOOM_STEP;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, snapped));
}

// Progressive enhancement fallback for <dialog closedby="any"> (e.g. Safari).
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const isOutside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', e => { pressedOutside = isOutside(e, dialog); });
    dialog.addEventListener('pointerup', e => { if (pressedOutside && isOutside(e, dialog)) dialog.close(); });
  }
}

let player = null;
let playerPromise = null;
let screenSize = [375, 667];
let zoomPercent = parseZoom(params.get('zoom'));
// 'fit' to the window, 'actual' size, or a 'custom' percentage, which is the only one with a number to set.
let zoomMode = zoomPercent === null ? 'fit' : zoomPercent === 100 ? 'actual' : 'custom';
let currentScale = 1;
// What is playing: {name, bytes, source, device, saving, saveError}.
// source says where others can get it: {file: url}, {id: saved prototype id}, or null for a local file.
let current = null;

function getPlayer() {
  if (!playerPromise) {
    playerPromise = Promise.all([Player.create(createOrigami, screen), loadDevices()]).then(([p]) => {
      player = p;
      p.findDevice = findDevice;
      p.onFrame = size => {
        if (size && (size.x !== screenSize[0] || size.y !== screenSize[1]) && size.x > 0 && size.y > 0) {
          screenSize = [size.x, size.y];
          layout();
          updateDeviceUI();
        }
      };
      p.onError = err => showToast(`The prototype stopped: ${err && err.message ? err.message : err}`);
      p.onOpenUrl = url => {
        // A prototype may ask to open a link; offer it instead of navigating.
        let safe = null;
        try { const u = new URL(url); if (u.protocol === 'http:' || u.protocol === 'https:') safe = u.href; } catch {}
        showToast(safe ? 'The prototype opens a link:' : `The prototype opens: ${url}`, safe);
      };
      return p;
    });
  }
  return playerPromise;
}

function setStatus(text, error) {
  if (error && loading) stopLoading(false);
  statusEl.textContent = text || '';
  statusEl.classList.toggle('error', !!error);
}

let toastTimer = 0;
function showToast(text, href) {
  toast.textContent = '';
  const span = document.createElement('span');
  span.textContent = text;
  toast.appendChild(span);
  if (href) {
    const a = document.createElement('a');
    a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = href.length > 48 ? href.slice(0, 47) + '…' : href;
    toast.appendChild(a);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Dismiss');
  close.onclick = () => { toast.hidden = true; };
  toast.appendChild(close);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 9000);
}

const effectiveZoomPercent = () => (
  zoomPercent !== null ? zoomPercent : Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(currentScale * 100)))
);

// What the menu says is left as it is while the menu goes away, and brought up
// to date once it is gone.
let menuGoing = 0;
const menuLater = new Map();
function inMenu(what, update) {
  if (menuGoing) menuLater.set(what, update); else update();
}
function menuGone() {
  clearTimeout(menuGoing);
  menuGoing = 0;
  const updates = [...menuLater.values()];
  menuLater.clear();
  for (const update of updates) update();
}
$('menu').addEventListener('beforetoggle', ev => {
  if (ev.newState === 'open') { menuGone(); return; }
  clearTimeout(menuGoing);
  menuGoing = setTimeout(menuGone, calm.matches ? 0 : 160); // a little over its 0.12s
});
const setMenuLabel = (id, text) => { $(id).querySelector('.menu-label').textContent = text; };

function updateZoomUI() {
  const pct = effectiveZoomPercent();
  fitBox.classList.toggle('actual', zoomPercent !== null);
  inMenu('zoom', () => showZoom(pct));
}
function showZoom(pct) {
  for (const b of document.querySelectorAll('#zoom-modes button')) b.setAttribute('aria-pressed', b.dataset.zoom === zoomMode);
  $('zoom-custom').hidden = zoomMode !== 'custom';
  $('zoom-now').textContent = zoomMode === 'fit' ? 'Fit' : zoomMode === 'actual' ? 'Actual' : `${pct}%`;
  $('zoom-value').textContent = `${pct}%`;
  $('zoom-out').disabled = pct <= ZOOM_MIN;
  $('zoom-in').disabled = pct >= ZOOM_MAX;
}

const deviceName = device => (device.info && device.info.name) || formatDeviceLabel(device.key);

// The frame for the device being played, shown or not, if it has one.
function currentFrame() {
  if (embedded || !current || !player || !player.device) return null;
  return frameFor(player.device, screenSize, frameColors[player.device.key]);
}

// How far the frame and the hand are in: 0 is away, 1 is shown. Both move on the
// same quick spring, which does not overshoot, so that together they are one motion.
const springs = {
  frame: { tension: 500, friction: 45, at: showFrame ? 1 : 0, v: 0, to: () => (showFrame ? 1 : 0) },
  hand: { tension: 500, friction: 45, at: showHand && showFrame ? 1 : 0, v: 0, to: () => (showHand && showFrame && handReady() ? 1 : 0) },
};
const handReady = () => hand.complete && hand.naturalWidth > 0;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let headerMoving = false;
let springFrame = 0, springTime = 0;

function animateFrame() {
  if (springFrame) return;
  springTime = performance.now();
  const step = now => {
    // Small steps, so a slow frame does not throw the spring off.
    let left = Math.min(now - springTime, 64) / 1000;
    springTime = now;
    let moving = false;
    for (; left > 0; left -= 0.004) {
      const dt = Math.min(left, 0.004);
      for (const s of Object.values(springs)) {
        s.v += (s.tension * (s.to() - s.at) - s.friction * s.v) * dt;
        s.at += s.v * dt;
      }
    }
    for (const s of Object.values(springs)) {
      if (calm.matches || (Math.abs(s.to() - s.at) < 0.0005 && Math.abs(s.v) < 0.005)) { s.at = s.to(); s.v = 0; }
      else moving = true;
    }
    springFrame = moving ? requestAnimationFrame(step) : 0;
    layout();
  };
  springFrame = requestAnimationFrame(step);
}

// Places the screen, and its device's frame around it: scaled down to fit the
// window (never up past 1:1 unless zoomed), or at an explicit zoom percentage
// with scrolling.
function layout() {
  const [w, h] = screenSize;
  screen.style.width = w + 'px';
  screen.style.height = h + 'px';
  const frame = currentFrame();
  const framed = frame ? springs.frame.at : 0;
  const held = frame && frame.hand ? springs.hand.at : 0;
  const insets = frame ? frame.insets : [0, 0, 0, 0];
  const [top, left, bottom, right] = insets.map(v => v * framed);
  const availW = fitBox.clientWidth, availH = fitBox.clientHeight;
  const header = fitBox.getBoundingClientRect().top;
  const headerIn = embedded ? 0 : Math.min(1, Math.max(0, header / (bar.offsetHeight || 1)));

  // The scale, and the middle of the device, at rest with or without its frame
  // and a hand.
  const rest = (on, hand) => {
    const fullW = w + (insets[1] + insets[3]) * on, fullH = h + (insets[0] + insets[2]) * on;
    // A held device is drawn smaller, to leave room for the hand.
    const near = embedded ? 0 : 28 + 8 * on, pad = near + (embedded ? 0 : 48 * hand);
    const scale = Math.max(0.05, zoomPercent !== null
      ? zoomPercent / 100
      : Math.min((availW - pad * 2) / fullW, (availH - pad * 2) / fullH, 1));
    // Between the middle of the window and the middle of what the header leaves of
    // it, which look too high and too low, and a bit up from there, unless that is
    // too near the header. With no header it is simply in the middle.
    const lift = embedded ? 0 : 7 * headerIn + 12 * hand;
    return [
      scale,
      Math.max(pad, (availW - fullW * scale) / 2) + fullW * scale / 2,
      Math.max(embedded ? 0 : near - 7 * headerIn, (availH - header / 2 - fullH * scale) / 2 - lift) + fullH * scale / 2,
    ];
  };
  // On the way from one to another all three go together, so that it is one motion.
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const [scale, midX, midY] = mix(
    mix(rest(0, 0), rest(0, 1), held), mix(rest(1, 0), rest(1, 1), held), framed);
  currentScale = scale;
  let x = midX + (left - right - w) / 2 * scale;
  let y = midY + (top - bottom - h) / 2 * scale;
  // On whole pixels at rest; between them while moving, or it would shiver.
  // The screen's size too, in pixels of the display: less than one is added or taken.
  let scaleX = scale, scaleY = scale;
  if (!springFrame && !headerMoving) {
    x = Math.round(x); y = Math.round(y);
    const dpr = window.devicePixelRatio || 1, whole = size => Math.max(1, Math.round(size * scale * dpr)) / dpr / size;
    if (w > 0 && h > 0) { scaleX = whole(w); scaleY = whole(h); }
  }
  screen.style.transform = `translate(${x}px, ${y}px) scale(${scaleX}, ${scaleY})`;
  const margin = embedded ? 0 : 28 + 8 * framed;
  $('scroll-room').style.transform =
    `translate(${Math.floor(x + (w + right) * scale + margin - 1)}px, ${Math.floor(y + (h + bottom) * scale + margin - 1)}px)`;
  // The frame grows out of the screen, solid all the way: a black edge widens as
  // the corners round, and its metal comes in at the end, following that edge.
  const rounded = Math.min(1, framed / 0.7);
  const solid = !!frame && frame.radius > 0;
  const shown = solid ? Math.min(1, Math.max(0, (framed - 0.7) / 0.3)) : framed > 0.001 ? 1 : 0;
  const bezel = solid ? frame.bezel * framed : 0;
  const bezelBox = $('bezel');
  bezelBox.hidden = !solid || framed <= 0.001;
  if (!bezelBox.hidden) {
    bezelBox.style.width = `${w + 2 * bezel}px`;
    bezelBox.style.height = `${h + 2 * bezel}px`;
    bezelBox.style.borderRadius = `${(frame.radius + frame.bezel) * rounded}px`;
    bezelBox.style.transform = `translate(${x - bezel * scale}px, ${y - bezel * scale}px) scale(${scale})`;
  }
  screen.style.borderRadius = `${frame ? Math.max(0, frame.radius * rounded) : 0}px`;
  screen.classList.toggle('framed', framed > 0.5);
  // A finger's touch is shown on devices that are touched; the mouse's own cursor on the others.
  const touch = !!(player && player.device && !player.device.mouseInput);
  fitBox.classList.toggle('touch', touch);
  if (!touch) touchCursor.classList.remove('on', 'down');
  touchCursor.style.setProperty('--scale', scale);
  for (const [img, src] of [[frameUnder, frame && frame.frame], [frameOver, frame && frame.overlay]]) {
    img.hidden = !src;
    if (!src) continue;
    if (img.getAttribute('src') !== src) img.src = src;
    const [iw, ih] = frame.image;
    img.style.width = iw + 'px';
    img.style.height = ih + 'px';
    img.style.opacity = shown;
    img.style.visibility = shown > 0.001 ? '' : 'hidden';
    // From the screen's middle to the picture's, and how far in the edge still is.
    const dx = frame.centre[0] - w / 2, dy = frame.centre[1] - h / 2;
    const edge = solid ? frame.bezel + 2 : 0;
    const sx = (w + 2 * edge * framed) / (w + 2 * edge), sy = (h + 2 * edge * framed) / (h + 2 * edge);
    img.style.transform = `translate(${x + (w / 2 + dx * sx) * scale}px, ${y + (h / 2 + dy * sy) * scale}px) scale(${scale * sx}, ${scale * sy}) rotate(${frame.angle}deg) translate(${-iw / 2}px, ${-ih / 2}px)`;
    // Around a square screen the picture is uncovered from the screen outwards.
    if (solid || framed >= 1) {
      img.style.clipPath = '';
    } else {
      const turned = frame.angle !== 0;
      const cx = iw / 2 - (turned ? -dy : dx), cy = ih / 2 - (turned ? dx : dy);
      const hw = (turned ? h : w) / 2, hh = (turned ? w : h) / 2, out = 1 - framed;
      img.style.clipPath = `inset(${(cy - hh) * out}px ${(iw - cx - hw) * out}px ${(ih - cy - hh) * out}px ${(cx - hw) * out}px)`;
    }
  }
  layoutHand(frame && frame.hand, x + (w + right - left) / 2 * scale, y + (h + bottom - top) / 2 * scale, scale, held);
  if (springFrame) return; // the figures wait for it to settle
  updateZoomUI();
}

// The hand holding the device, whose middle is at (cx, cy). It fades in where it is.
let nextHandSrc = ''; // on its way in
function layoutHand(info, cx, cy, scale, held) {
  // Fetched when it is first asked for.
  if (info && showHand && showFrame) {
    const src = info.images[handAt % info.images.length];
    const flipped = String(flipHand);
    const shown = hand.getAttribute('src');
    if (shown !== src && shown && handReady() && held > 0) {
      // Another hand takes this one's place at once, when it is ready to be drawn.
      if (nextHandSrc !== src) {
        nextHandSrc = src;
        pictureReady(src).then(() => {
          if (nextHandSrc !== src) return;
          nextHandSrc = '';
          hand.src = src;
          hand.dataset.flipped = String(flipHand);
          layout();
        });
      }
    } else {
      nextHandSrc = '';
      if (shown !== src) hand.src = src;
      hand.dataset.flipped = flipped;
    }
  }
  handBox.hidden = !info || held <= 0.001;
  if (handBox.hidden) return;
  handBox.classList.toggle('front', info.top);
  // It runs far past the window; its box keeps that from being scrolled to.
  handBox.style.width = `${fitBox.classList.contains('actual') ? Math.max(fitBox.clientWidth, Math.floor(cx * 2)) : fitBox.clientWidth}px`;
  handBox.style.height = `${fitBox.classList.contains('actual') ? Math.max(fitBox.clientHeight, Math.floor(cy * 2)) : fitBox.clientHeight}px`;
  const [w, h] = info.size;
  handBox.style.opacity = Math.min(1, Math.max(0, held));
  for (const img of handBox.children) {
    img.style.width = `${w}px`;
    img.style.height = `${h}px`;
    // The pictures are of the other hand from the one Origami shows.
    img.style.transform = img.dataset.flipped === 'true'
      ? `translate(${cx - (info.at[0] + w) * scale}px, ${cy + info.at[1] * scale}px) scale(${scale})`
      : `translate(${cx + info.at[0] * scale}px, ${cy + info.at[1] * scale}px) scale(${scale}) translate(${w}px, 0) scale(-1, 1)`;
  }
}


// Zoomed in past the window, the wheel scrolls the page, over the prototype too.
// Where the page has no further to go that way, a new turn of it is the prototype's.
{
  let last = 0, page = false;
  fitBox.addEventListener('wheel', ev => {
    if (ev.timeStamp - last > 200) {
      const can = (delta, at, room) => (delta > 0 ? at < room - 1 : delta < 0 && at > 0);
      page = Math.abs(ev.deltaY) >= Math.abs(ev.deltaX)
        ? can(ev.deltaY, fitBox.scrollTop, fitBox.scrollHeight - fitBox.clientHeight)
        : can(ev.deltaX, fitBox.scrollLeft, fitBox.scrollWidth - fitBox.clientWidth);
      page &&= fitBox.classList.contains('actual');
    }
    last = ev.timeStamp;
    if (page) ev.stopPropagation();
  }, { capture: true, passive: true });
}

// ---- the touch cursor: Origami's ring where the finger is ----

{
  const HEADER_MARGIN = 24;
  const move = ev => {
    touchCursor.style.setProperty('--x', `${ev.clientX}px`);
    touchCursor.style.setProperty('--y', `${ev.clientY}px`);
    // The usual cursor carries on a little way below the header, except over the screen.
    const on = headerHidden || touchCursor.classList.contains('down') || screen.contains(ev.target)
      || ev.clientY - fitBox.getBoundingClientRect().top > HEADER_MARGIN;
    fitBox.classList.toggle('touching', on);
    touchCursor.classList.toggle('on', on);
  };
  const shows = ev => ev.pointerType === 'mouse' && fitBox.classList.contains('touch') && current;
  let inside = false;
  fitBox.addEventListener('pointerenter', ev => { inside = true; if (shows(ev)) { move(ev); } });
  fitBox.addEventListener('pointermove', ev => { if (shows(ev)) { move(ev); } });
  fitBox.addEventListener('pointerdown', ev => { if (shows(ev)) { move(ev); touchCursor.classList.toggle('down', touchCursor.classList.contains('on')); } });
  const up = () => {
    touchCursor.classList.remove('down');
    if (!inside) touchCursor.classList.remove('on');
  };
  fitBox.addEventListener('pointerup', up);
  fitBox.addEventListener('pointercancel', up);
  fitBox.addEventListener('pointerleave', () => {
    inside = false;
    // A drag keeps its touch past the area's edge, until it is let go.
    if (!touchCursor.classList.contains('down')) touchCursor.classList.remove('on');
  });
}

// ---- device: which one the prototype plays on, and its frame ----

const TYPE_NAMES = { phone: 'Phones', tablet: 'Tablets', watch: 'Watches', computer: 'Computers', tv: 'TVs', window: 'Windows' };

// One choice of a submenu: ticked when it is the current one.
function choice(label, value, pick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'menu-item';
  button.dataset.value = value;
  const text = document.createElement('span');
  text.className = 'menu-label';
  text.textContent = label;
  button.append(text);
  button.insertAdjacentHTML('beforeend', '<svg class="icon tick" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 12.500 4 4 8-9"/></svg>');
  button.onclick = pick;
  return button;
}
function tick(box, value) {
  for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', b.dataset.value === String(value));
}

const updateDeviceUI = () => inMenu('device', showDevice);
function showDevice() {
  if (!current || !player || !player.device) return;
  const own = current.device;
  const nameOf = device => (findDevice(device.key) || {}).name || (device.info && device.info.name) || formatDeviceLabel(device.key);
  const box = $('device-menu');
  if (!box.children.length) {
    let type = null;
    for (const d of allDevices()) {
      if (d.type !== type) {
        type = d.type;
        const head = document.createElement('p');
        head.className = 'menu-head';
        head.textContent = TYPE_NAMES[type] || type;
        box.append(head);
      }
      box.append(choice(d.name, d.key, () => chooseDevice(d)));
    }
  }
  // The prototype's own device is ticked in the list; one that Origami does not
  // list goes above it.
  const extra = box.querySelector('[data-value=""]');
  if (extra) extra.remove();
  if (!findDevice(own.key)) box.prepend(choice(nameOf(own), '', () => chooseDevice(null)));
  // The prototype's own device says so.
  const hint = box.querySelector('.menu-hint') || document.createElement('span');
  hint.className = 'menu-value menu-hint';
  hint.textContent = 'File Default';
  const ownRow = box.querySelector(`[data-value="${CSS.escape(findDevice(own.key) ? own.key : '')}"]`);
  if (hint.parentElement !== ownRow) ownRow.querySelector('.menu-label').after(hint);
  const listed = findDevice(player.device.key);
  tick(box, listed ? listed.key : '');
  $('device-now').textContent = nameOf(player.device);

  const info = player.device.info;
  const colors = (info && info.colors) || [];
  const frame = currentFrame();
  $('color-menu').replaceChildren(...colors.map(c => choice(c.name, c.name, () => chooseColor(c.name))));
  if (frame) tick($('color-menu'), frame.color);
  $('color-now').textContent = frame ? frame.color : '';

  setMenuLabel('device-frame', showFrame ? 'Hide Device Frame' : 'Show Device Frame');
  // What goes with the frame is under its row, which itself stays put.
  $('device-row').hidden = !showFrame;
  $('color-row').hidden = !showFrame || !frame || colors.length < 2;
  $('device-note').hidden = !showFrame || !!frame;
  $('device-note').textContent = !info || !colors.length
    ? 'Origami has no frame for this device.'
    : 'The prototype\'s screen is not this device\'s size, so its frame is not shown.';
  updateHands(frame && frame.hand);
}

// Whether a hand holds the device, and which. A tablet has one pair.
function updateHands(info) {
  const held = !!info && showHand && showFrame;
  $('toggle-hand').hidden = !info || !showFrame;
  setMenuLabel('toggle-hand', held ? 'Hide Hand' : 'Show Hand');
  $('hand-row').hidden = !held || info.images.length < 2;
  $('flip-hand').hidden = !held;
  if (!info) return;
  const box = $('hand-menu'), count = info.images.length;
  if (box.children.length !== count) {
    box.replaceChildren(
      ...info.images.map((_, i) => choice(`Hand ${i + 1}`, i, () => {
        if (count > 1) handAt = i;
        setFrame(true, true);
      })),
    );
  }
  tick(box, handAt % count);
  $('hand-now').textContent = `Hand ${handAt % count + 1}`;
}

// A frame's pictures, loaded and decoded, so that they can take the place of
// others within one frame of the page.
const pictures = new Map();
function pictureReady(src) {
  if (!pictures.has(src)) {
    const img = new Image();
    img.src = src;
    pictures.set(src, img);
  }
  return pictures.get(src).decode().catch(() => { pictures.delete(src); });
}
function frameReady(device, color = frameColors[device.key]) {
  const frame = showFrame && frameFor(device, [device.width, device.height], color);
  if (!frame) return Promise.resolve();
  const wanted = [frame.frame, frame.overlay];
  if (showHand && frame.hand) wanted.push(frame.hand.images[handAt % frame.hand.images.length]);
  return Promise.race([
    Promise.all(wanted.filter(Boolean).map(pictureReady)),
    new Promise(done => setTimeout(done, 1500)), // a slow connection is not waited for longer
  ]);
}

// ---- the header can be put away, to leave only the prototype ----

const headerToast = $('header-toast');
const touchOnly = matchMedia('(hover: none)');
let headerToastTimer = 0;
if (touchOnly.matches) {
  $('header-toast-how').textContent = 'Tap to Show';
} else {
  const key = document.createElement('kbd');
  key.textContent = isMac ? '⌥F' : 'Alt+F';
  key.classList.toggle('mac', isMac);
  $('header-toast-how').append(key, ' to Show');
}

// Says how to get the header back, for a while. Without a mouse or keys, it stays.
function showHeaderToast(on) {
  clearTimeout(headerToastTimer);
  headerToast.classList.toggle('on', on);
  if (on && !touchOnly.matches) {
    headerToastTimer = setTimeout(() => showHeaderToast(headerToast.matches(':hover, :has(:focus-visible)')), 4500);
  }
}
// With what is playing: at once, and without a word, unless it was just asked for.
function updateHeader(asked = false) {
  const away = headerHidden && (!!current || loading) && !embedded;
  if (!asked) bar.style.transition = 'none';
  bar.style.setProperty('--height', `${bar.offsetHeight}px`);
  bar.classList.toggle('away', away);
  if (!asked) {
    getComputedStyle(bar).marginTop; // takes effect before it can move again
    bar.style.transition = '';
  }
  showHeaderToast(away && asked);
}
function setHeader(hidden) {
  if (headerLocked) return;
  headerHidden = hidden;
  if (hidden) $('menu').hidePopover(); // it hangs from the header
  headerMoving = !calm.matches;
  setTimeout(() => { headerMoving = false; layout(); }, 350);
  updateHeader(true);
  saveSettings();
}
if (touchOnly.matches) $('header-hidden').onclick = () => setHeader(false);

let asked = 0; // only the last choice counts, if several are waited for
async function chooseDevice(info) {
  if (!current || !player) return;
  const entry = current, ask = ++asked;
  const other = info && info !== findDevice(current.device.key);
  await frameReady(other ? deviceOf(info) : current.device);
  if (ask !== asked || current !== entry || !player) return;
  if (other) {
    player.setDevice(info);
  } else {
    player.device = current.device;
    player._sendDevice();
  }
  // The prototype, its screen and the frame around it all change at once.
  screenSize = [player.device.width, player.device.height];
  player.settle();
  layout();
  updateDeviceUI();
  saveSettings();
}
async function chooseColor(name) {
  if (!player || !player.device) return;
  const device = player.device, ask = ++asked;
  await frameReady(device, name);
  if (ask !== asked || !player || player.device !== device) return;
  frameColors[device.key] = name;
  store('origami-player.frame-colors', frameColors);
  layout();
  updateDeviceUI();
  saveSettings();
}
function setFrame(frame, held) {
  showFrame = frame;
  showHand = held;
  store('origami-player.frame', showFrame);
  store('origami-player.hand', showHand);
  updateDeviceUI();
  animateFrame();
  saveSettings();
}
$('device-frame').onclick = () => setFrame(!showFrame, showHand);
$('toggle-hand').onclick = () => setFrame(true, !showHand);
$('flip-hand').onclick = () => {
  flipHand = !flipHand;
  store('origami-player.flip', flipHand);
  layout();
  saveSettings();
};
hand.onload = () => { if (current) animateFrame(); };
// Option-H: each hand in turn, then none, then the first again.
function nextHand() {
  const frame = currentFrame();
  // A hand has to have a device to hold.
  if (!frame || !frame.hand || !showFrame) return;
  const count = frame.hand.images.length;
  if (!showHand) {
    setFrame(true, true);
  } else if (handAt % count < count - 1) {
    handAt++;
    setFrame(true, true);
  } else {
    if (count > 1) handAt = 0;
    setFrame(true, false);
  }
}

// While something is on its way the player is there already, with a spinner. What
// is playing goes on until another prototype takes its place.
let loading = false;
let homeGone = null; // when the home page has faded out, as a promise
let fetching = null; // to call off what is being fetched
let visit = 0; // goes up on leaving, so that what was on its way is not opened after all
function showLoading(name) {
  if (goingHome) arriveHome(); // something else is opened already
  if (current) return;
  const already = loading;
  loading = true;
  if ($('link-dialog').open) $('link-dialog').close();
  $('doc-name').textContent = String(name || '').replace(/\.origami$/i, '');
  document.querySelector('.bar-file').style.visibility = name ? '' : 'hidden';
  if (already) return;
  // The home page fades out, and after a beat the device can come in.
  const leaving = !welcome.hidden && document.body.classList.contains('ready');
  $('menu-btn').disabled = $('share-open').disabled = true;
  viewer.classList.add('loading');
  setStatus('');
  bar.classList.add('waiting');
  showPlayer();
  if (leaving) {
    const here = visit;
    welcome.hidden = false;
    welcome.classList.add('leaving');
    setTimeout(() => { if (here === visit && welcome.classList.contains('leaving')) { welcome.hidden = true; welcome.classList.remove('leaving'); } }, 260);
  }
  homeGone = new Promise(done => setTimeout(done, leaving ? 420 : 0));
  document.body.classList.add('ready');
}
function stopLoading(playing) {
  if (!loading) return;
  loading = false;
  document.querySelector('.bar-file').style.visibility = '';
  $('menu-btn').disabled = $('share-open').disabled = false;
  viewer.classList.remove('loading');
  if (playing) {
    setTimeout(() => bar.classList.remove('waiting'), 400); // once the device is in
  } else {
    showWelcome();
  }
}
function showPlayer() {
  toast.hidden = true;
  welcome.hidden = true;
  document.body.classList.toggle('playing', !embedded);
  bar.hidden = embedded;
  updateHeader();
  viewer.hidden = false;
}
function showWelcome() {
  bar.classList.remove('waiting');
  welcome.classList.remove('leaving');
  bar.hidden = true;
  updateHeader();
  viewer.hidden = true;
  welcome.hidden = false;
  document.body.classList.remove('playing');
}
// The player fades out, and after a beat the home page fades in.
let goingHome = 0;
function goHome() {
  if (goingHome) return;
  visit++;
  if (fetching) fetching.abort();
  if (viewer.hidden) { arriveHome(); return; }
  document.body.classList.add('going-home');
  goingHome = setTimeout(arriveHome, 400);
}
function arriveHome() {
  clearTimeout(goingHome);
  goingHome = 0;
  document.body.classList.remove('going-home');
  if (player) player.unload();
  current = null;
  setAddress(null);
  saveSettings();
  forget();
  document.title = 'Origami Player';
  toast.hidden = true;
  touchCursor.classList.remove('on', 'down');
  stopLoading(false);
  showWelcome();
  setStatus('');
  if (cloudEnabled) refreshMine();
}

async function open(name, bytes, source = null) {
  showLoading(name);
  const here = visit;
  let p;
  try {
    p = await getPlayer();
  } catch (err) {
    setStatus(`The player could not start: ${err && err.message ? err.message : err}`, true);
    return;
  }
  if (here !== visit) return;
  p.renderer.currentTime = currentTime;
  const result = p.load(bytes);
  if (!result.ok) {
    const message = [result.title, result.error].filter(Boolean).join(': ') || 'This file could not be opened.';
    if (current) {
      // Keep what was playing; reload it since the engine was reset.
      complain(`${name}: ${message}`);
      p.load(current.bytes);
      p.start();
    } else {
      setStatus(message, true);
    }
    return;
  }
  const entry = { name, bytes, source, device: result.device, saving: false, saveError: null };
  current = entry;
  setAddress(source);
  if (source) forget(); else if (!embedded) remember(name, bytes);
  if (addressDevice || addressColor) {
    await loadDevices();
    const info = findDevice(addressDevice);
    if (info) p.setDevice(info);
    if (addressColor) frameColors[p.device.key] = addressColor;
    addressDevice = addressColor = null;
  }
  screenSize = [p.device.width, p.device.height];
  document.title = `${name.replace(/\.origami$/i, '')} · Origami Player`;
  $('doc-name').textContent = name.replace(/\.origami$/i, '');
  setStatus('');
  if (loading) {
    await loadDevices();
    await frameReady(p.device); // so that the device is there with what it plays
    await homeGone;
    if (current !== entry) return;
    stopLoading(true);
  }
  showPlayer();
  layout();
  updateDeviceUI();
  saveSettings();
  p.start();
  screen.focus({ preventScroll: true });

  // Say once what this player cannot draw in this prototype.
  setTimeout(() => {
    if (current === entry && p.renderer.unsupported.size) {
      showToast(`Not drawn in this player: ${[...p.renderer.unsupported].join(', ')}.`);
    }
  }, 600);

}

// Keeps the address in step with what is playing, so it can be copied or reloaded.
function setAddress(source) {
  if (addressPinned && source && (source.id ? source.id === params.get('p') : source.file === params.get('file'))) return;
  addressPinned = false;
  const u = new URL(location.href);
  u.hash = '';
  u.searchParams.delete('file');
  u.searchParams.delete('p');
  if (source && source.id) u.searchParams.set('p', source.id);
  else if (source && source.file) u.searchParams.set('file', source.file);
  history.replaceState(null, '', readable(u));
}

// Said where it will be seen: on the welcome page, or over what is playing.
let complaint = null; // where a dialog that is up wants to be told instead, as {text}
function complain(text) {
  if (complaint) { complaint.text = text; return; }
  if (current) showToast(text); else setStatus(text, true);
}

// Opens the .origami file at an address: one of this site's own (an example),
// or an https link to one hosted elsewhere. `id` is its saved record, if any.
// The address as a URL, if it is a prototype's: on https, or on this site. Or null.
function playable(url) {
  let address;
  try { address = new URL(url, location.href); } catch { return null; }
  const own = address.origin === location.origin;
  return isOrigamiName(address.pathname) && (own || origamiUrl(address.href)) ? address : null;
}
async function openUrl(url, id = null) {
  url = String(url || '').trim();
  const address = playable(url);
  if (!address) {
    complain('Only a link to an .origami file can be opened (https://….origami).');
    return;
  }
  const name = decodeURIComponent(address.pathname.split('/').pop() || 'prototype');
  showLoading(name);
  const here = visit;
  let bytes;
  try {
    fetching = new AbortController();
    const r = await fetch(address.href, { signal: fetching.signal });
    if (!r.ok) throw new Error(r.statusText);
    bytes = new Uint8Array(await r.arrayBuffer());
  } catch (err) {
    if (here !== visit) return;
    complain(`Could not load ${name}. Its host must let other sites read it.`);
    return;
  }
  if (here !== visit) return;
  await open(name, bytes, id ? { id, file: url } : { file: url });
}

async function openFile(file) {
  if (!file) return;
  if (!isOrigamiName(file.name)) {
    complain(`${file.name} is not an .origami file.`);
    return;
  }
  try {
    await open(file.name, new Uint8Array(await file.arrayBuffer()));
  } catch (err) {
    console.error(err);
    complain(`Could not read ${file.name}.`);
  }
}

// Opening by link: a dialog with a field, which stays up to say what went wrong.
const linkDialog = $('link-dialog');
function setLinkStatus(text, error) {
  $('link-status').textContent = text;
  $('link-status').classList.toggle('error', !!error);
}
// It can be opened once there is a whole link to a prototype in the field.
const isPrototypeLink = text => /^https?:/i.test(text.trim()) && !!playable(text.trim());
const updateLinkSubmit = () => { $('link-submit').disabled = !isPrototypeLink($('link-url').value); };
$('link-url').oninput = () => { setLinkStatus(''); updateLinkSubmit(); };
$('link-open').onclick = () => {
  setLinkStatus('');
  updateLinkSubmit();
  linkDialog.showModal();
  $('link-url').select();
};
$('link-close').onclick = () => linkDialog.close();
$('link-form').onsubmit = async ev => {
  ev.preventDefault();
  const field = $('link-url');
  if (!field.value.trim() || $('link-submit').disabled) return;
  const before = current, here = visit;
  $('link-submit').disabled = true;
  setLinkStatus('');
  try {
    await openUrl(field.value);
  } finally {
    updateLinkSubmit();
  }
  if (here !== visit) return; // gone back meanwhile
  if (current !== before) {
    field.value = '';
    linkDialog.close();
    screen.focus({ preventScroll: true });
  } else {
    // What the page behind was told is said here instead.
    if (!linkDialog.open) linkDialog.showModal();
    setLinkStatus(statusEl.textContent || 'This link could not be opened.', true);
    setStatus('');
  }
};

$('home-btn').onclick = () => goHome();
$('choose').onclick = () => fileInput.click();
fileInput.onchange = () => { openFile(fileInput.files[0]); fileInput.value = ''; };

// The player's menu.
const menu = $('menu');
menu.addEventListener('click', ev => {
  // A choice closes it, except Custom, whose - and + come next.
  const item = ev.target.closest('.menu-item');
  if (item && !item.dataset.submenu && item.dataset.zoom !== 'custom') menu.hidePopover();
}, true);

// It is under the file's name, or as far to the left of that as its submenus need
// to fit beside it.
const SIDE = 230; // the narrowest a long submenu gets
function placeMenu() {
  const w = Math.min(252, innerWidth - 32), middle = (innerWidth - w) / 2;
  const left = Math.min(middle, innerWidth - 12 - SIDE - 3 - w);
  menu.style.marginLeft = left >= 12 && left < middle ? `${left}px` : '';
}
menu.addEventListener('beforetoggle', ev => { if (ev.newState === 'open') { showTime(); placeMenu(); } });
addEventListener('resize', placeMenu);

// Its submenus open beside their row, on a press or when the mouse rests there.
// They are popovers inside the menu's, so opening one closes the other, and a
// press outside closes them all.
const subRows = [...menu.querySelectorAll('[data-submenu]')];
let subTimer = 0;
function openSubmenu(row) {
  const sub = $(row.dataset.submenu);
  if (sub.matches(':popover-open')) return;
  // The one it takes over from goes at once, so that two are never seen.
  for (const other of subRows) {
    const old = $(other.dataset.submenu);
    if (old === sub) continue;
    old.style.transition = 'none';
    old.hidePopover();
    getComputedStyle(old).opacity;
    old.style.transition = '';
  }
  sub.showPopover();
  // At the right of the menu, or its left, or under the row where neither has room.
  for (const a of menu.getAnimations()) a.finish(); // it is measured where it ends up
  const m = menu.getBoundingClientRect(), r = row.getBoundingClientRect();
  // As wide as its longest row, or as there is room for.
  sub.style.maxWidth = '';
  const edge = 12, gap = 3, wide = sub.offsetWidth, enough = Math.min(wide, SIDE);
  const right = innerWidth - edge - gap - m.right, before = m.left - gap - edge;
  const room = right >= enough ? right : before >= enough ? before : innerWidth - 2 * edge;
  const w = Math.min(wide, Math.floor(room));
  sub.style.maxWidth = `${Math.floor(room)}px`;
  const left = right >= enough ? m.right + gap : before >= enough ? m.left - gap - w : null;
  sub.style.transformOrigin = left !== null && left < m.left ? '100% 0' : '0 0';
  sub.style.maxHeight = `${Math.min(480, innerHeight - 2 * edge)}px`;
  const top = left === null ? r.bottom + 4 : r.top - 6;
  sub.style.left = `${left === null ? Math.max(edge, m.right - w) : left}px`;
  sub.style.top = `${Math.max(edge, Math.min(top, innerHeight - edge - sub.offsetHeight))}px`;
  cutShadow(sub);
  const ticked = sub.querySelector('.menu-item[aria-pressed="true"]');
  if (ticked && sub.scrollHeight > sub.clientHeight) sub.scrollTop = ticked.offsetTop - sub.clientHeight / 2;
  fadeEnds(sub, true);
}
// The menu and its open submenu cast their shadow as one: the submenu's is cut
// away where the menu is. (Over the menu, as on a narrow window, it keeps it.)
function cutShadow(sub) {
  if (!sub.matches(':popover-open')) return;
  const m = menu.getBoundingClientRect(), r = parseFloat(getComputedStyle(menu).borderTopLeftRadius);
  const w = sub.offsetWidth, h = sub.offsetHeight, far = 120;
  const x = m.left - parseFloat(sub.style.left), y = m.top - parseFloat(sub.style.top);
  const apart = x + m.width <= 0 || x >= w;
  sub.style.clipPath = !apart ? '' : `path(evenodd, "M${-far} ${-far}H${w + far}V${h + far}H${-far}Z`
    + `M${x + r} ${y}h${m.width - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${m.height - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}`
    + `h${2 * r - m.width}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - m.height}a${r} ${r} 0 0 1 ${r} ${-r}Z")`;
}

// A menu too long for the window fades out at the ends that have more.
function fadeEnds(box, resized) {
  if (resized) {
    // Not in a short one: they are taller than it.
    box.classList.remove('long');
    box.classList.toggle('long', box.scrollHeight > box.clientHeight);
  }
  const near = d => Math.min(1, Math.max(0, d / 72));
  box.style.setProperty('--above', near(box.scrollTop));
  box.style.setProperty('--below', near(box.scrollHeight - box.clientHeight - box.scrollTop));
}
for (const box of [menu, ...menu.querySelectorAll('.submenu')]) {
  const fade = () => fadeEnds(box);
  box.addEventListener('scroll', fade, { passive: true });
  new ResizeObserver(() => {
    fadeEnds(box, true);
    for (const row of subRows) cutShadow($(row.dataset.submenu));
  }).observe(box);
}
const closeSubmenus = () => { for (const row of subRows) $(row.dataset.submenu).hidePopover(); };
for (const row of subRows) {
  const sub = $(row.dataset.submenu);
  row.onclick = ev => {
    clearTimeout(subTimer);
    openSubmenu(row);
    // Pressed with the keyboard, the keys go on into it.
    if (ev.detail === 0) sub.querySelector('button, input, select').focus();
  };
  sub.addEventListener('beforetoggle', ev => row.setAttribute('aria-expanded', ev.newState === 'open'));
  sub.addEventListener('keydown', ev => {
    if (ev.key !== 'ArrowLeft') return;
    sub.hidePopover();
    row.focus();
  });
  row.addEventListener('keydown', ev => { if (ev.key === 'ArrowRight') row.click(); });
}
// The mouse moves on to another row at once, unless it is on its way across it to
// the open submenu: then that has a moment to be reached.
let lastX = 0;
menu.addEventListener('pointermove', ev => {
  if (ev.pointerType !== 'mouse') return;
  const dx = ev.clientX - lastX, dy = ev.movementY;
  lastX = ev.clientX;
  const item = ev.target.closest('.submenu') ? null : ev.target.closest('.menu-item, .menu-row');
  clearTimeout(subTimer);
  if (!item || item.getAttribute('aria-expanded') === 'true') return;
  const go = () => (item.dataset.submenu ? openSubmenu(item) : closeSubmenus());
  const open = subRows.find(row => row.getAttribute('aria-expanded') === 'true');
  const side = open ? Math.sign($(open.dataset.submenu).getBoundingClientRect().left - menu.getBoundingClientRect().left) : 0;
  if (side && dx * side > 0 && dx * side > Math.abs(dy) * 0.4) subTimer = setTimeout(go, 160);
  else go();
});
menu.addEventListener('pointerleave', () => clearTimeout(subTimer));

// Light, dark or the system's; index.html applies it before the page is drawn.
const updateAppearanceUI = () => inMenu('appearance', showAppearance);
function showAppearance() {
  const now = document.documentElement.dataset.appearance;
  tick($('appearance-menu'), now);
  $('appearance-now').textContent = now[0].toUpperCase() + now.slice(1);
}
// The clock in the prototype's status bar, if it has one.
function showTime() {
  $('time-row').hidden = !(player && player.renderer.statusBar);
  tick($('time-menu'), currentTime ? 'current' : 'default');
  $('time-current').textContent = timeNow();
  $('time-now').textContent = currentTime ? 'Current' : 'Default';
}
for (const button of $('time-menu').querySelectorAll('button')) {
  button.addEventListener('click', () => {
    currentTime = button.dataset.value === 'current';
    store('origami-player.current-time', currentTime);
    if (player) player.renderer.currentTime = currentTime;
    inMenu('time', showTime);
    saveSettings();
  });
}
for (const button of $('appearance-menu').querySelectorAll('button')) {
  button.onclick = () => {
    window.setAppearance(button.dataset.value);
    store('origami-player.appearance', button.dataset.value);
    updateAppearanceUI();
  };
}
updateAppearanceUI();

$('restart').onclick = () => { if (player) player.restart(); screen.focus({ preventScroll: true }); };
$('mute').onclick = () => {
  if (!player) return;
  player.setMuted(!player.muted);
  inMenu('mute', () => {
    setMenuLabel('mute', player.muted ? 'Unmute' : 'Mute');
    $('mute').setAttribute('aria-pressed', player.muted);
  });
};
function setZoom(mode, percent = effectiveZoomPercent()) {
  zoomMode = mode;
  zoomPercent = mode === 'fit' ? null : mode === 'actual' ? 100 : percent;
  layout();
  updateZoomUI();
  saveSettings();
}
// Custom starts from the size on screen.
$('zoom-modes').onclick = ev => {
  const button = ev.target.closest('button');
  if (button) setZoom(button.dataset.zoom);
};
$('zoom-out').onclick = () => setZoom('custom', stepZoom(effectiveZoomPercent(), -1));
$('zoom-in').onclick = () => setZoom('custom', stepZoom(effectiveZoomPercent(), 1));

// Focus is ringed only while moving through the page with the Tab key.
window.addEventListener('keydown', ev => {
  if (ev.key === 'Tab') document.documentElement.classList.add('tabbing');
}, true);
window.addEventListener('pointerdown', () => document.documentElement.classList.remove('tabbing'), true);

// Shortcuts, all with Option (Alt) so that the letters are the prototype's own.
// Command-R (Control-R off a Mac) also restarts the prototype and not the page;
// with Shift it still reloads the page. Taken on the way down, so that the
// prototype does not get them as well.
const SHORTCUTS = {
  KeyR: () => $('restart').click(),
  KeyM: () => $('mute').click(),
  KeyD: () => $('device-frame').click(),
  KeyH: () => nextHand(),
  KeyF: () => setHeader(!headerHidden),
};
menu.classList.toggle('mac', isMac);
// Restart shows its Command key; Option-R does the same.
for (const kbd of menu.querySelectorAll('kbd')) {
  const command = kbd.parentElement.id === 'restart';
  kbd.textContent = (command ? (isMac ? '⌘' : 'Ctrl+') : (isMac ? '⌥' : 'Alt+')) + kbd.textContent;
}
window.addEventListener('keydown', ev => {
  if (!current || embedded || headerLocked || ev.shiftKey || document.querySelector('dialog[open]')) return;
  const command = isMac ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey;
  const option = ev.altKey && !ev.metaKey && !ev.ctrlKey;
  // By the key's place: with Option held, a Mac says it typed "∂" or "˙".
  const run = option ? SHORTCUTS[ev.code]
    : command && !ev.altKey && ev.key.toLowerCase() === 'r' ? SHORTCUTS.KeyR : null;
  if (!run) return;
  ev.preventDefault();
  ev.stopPropagation();
  if (!ev.repeat) run();
}, true);

let dragDepth = 0;
// A file held over the window lights up the drop zone, or covers what is playing.
function showDropping(on) {
  $('drop').classList.toggle('dropping', on && !current);
  overlay.hidden = !(on && current);
}
const hasFiles = ev => ev.dataTransfer && [...ev.dataTransfer.types].includes('Files');
// Listened for on the way down, so nothing on the page can take a drop first.
window.addEventListener('dragenter', ev => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  if (embedded) return;
  dragDepth++;
  showDropping(true);
}, true);
window.addEventListener('dragover', ev => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = embedded ? 'none' : 'copy';
}, true);
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) showDropping(false);
}, true);
window.addEventListener('drop', ev => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  if (embedded) return;
  dragDepth = 0;
  showDropping(false);
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  const file = ev.dataTransfer.files[0];
  if (file) openFile(file);
  else complain('That could not be read as a file. Save it to disk first, then drop it from there.');
}, true);

new ResizeObserver(layout).observe(fitBox);

// The drop zone's outline holds a whole number of dashes at any size, so the
// last one never runs into the first where the line closes.
const DASH = 13; // a dash and its gap, as in style.css
const dropLine = document.querySelector('.drop-line rect');
new ResizeObserver(() => {
  dropLine.removeAttribute('pathLength');
  const length = dropLine.getTotalLength();
  if (length) dropLine.setAttribute('pathLength', Math.round(length / DASH) * DASH);
}).observe($('drop'));

// ---- Firebase Auth & Firestore saved prototypes ----

let signedInUser = null;
let mineCount = 0;
let mineLoading = false;

const cloudEnabled = !!firebaseConfig;
let cloudPromise = null;
function getCloud() {
  if (!cloudEnabled) return Promise.resolve(null);
  if (!cloudPromise) {
    cloudPromise = import('./cloud.js').then(m => m.createCloud(firebaseConfig, { emulators: useEmulators }));
  }
  return cloudPromise;
}
const message = err => (err && err.message ? err.message : String(err));

function waitFrames(count = 2) {
  return new Promise(resolve => {
    let n = count;
    const step = () => {
      if (--n <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

// A link from elsewhere can be saved to the account; a file on this computer,
// or one of the site's own examples, cannot.
const savable = entry => !!(entry && entry.source && !entry.source.id && origamiUrl(entry.source.file));

// Saves the link of what is playing to the account: its address, name and a
// thumbnail. The file itself is never uploaded.
async function saveEntryToCloud(entry) {
  if (!savable(entry) || entry.saving) return null;
  const cloud = await getCloud();
  if (!cloud || !cloud.user) return null;

  entry.saving = true;
  entry.saveError = null;

  try {
    // Let the renderer draw initial frames so thumbnail & layer stats are populated.
    if (current === entry && player) {
      await waitFrames(3);
    }
    const { info: _info, mouseInput: _mouse, ...ownDevice } = entry.device;
    const meta = current === entry && player ? extractPrototypeMeta(player) : { device: ownDevice, stats: null };
    const preview = current === entry && player ? await capturePreview(player) : null;

    const id = await cloud.save({
      name: entry.name,
      url: entry.source.file,
      device: meta.device || ownDevice,
      preview,
      stats: meta.stats,
    });
    entry.source = { id, file: entry.source.file };
    entry.saving = false;
    if (current === entry) {
      setAddress(entry.source);
      refreshShare();
    }
    refreshMine();
    return id;
  } catch (err) {
    entry.saving = false;
    const msg = cloud.formatError(err);
    entry.saveError = msg;
    showToast(`Could not save the link: ${msg}`);
    throw err;
  }
}

async function openSaved(id) {
  showLoading('');
  const here = visit;
  try {
    const cloud = await getCloud();
    const saved = cloud && await cloud.load(id);
    if (here !== visit) return;
    if (!saved) { setStatus('This prototype is no longer available.', true); return; }
    if (saved.url) await openUrl(saved.url, id);
    else await open(saved.name, saved.bytes, { id }); // saved when files were stored
  } catch (err) {
    console.error(err);
    setStatus('Could not load this prototype.', true);
  }
}

function formatSavedDate(ts) {
  if (!ts || !ts.toDate) return 'Saved just now';
  const d = ts.toDate();
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  if (diffMs < 60 * 1000) return 'Saved just now';
  if (d.toDateString() === now.toDateString()) {
    return `Today, ${d.toLocaleTimeString(undefined, { timeStyle: 'short' })}`;
  }
  return d.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

function renderPrototypeCard(item, cloud) {
  const card = document.createElement('article');
  card.className = 'proto-card';

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'proto-open';
  openBtn.onclick = () => openSaved(item.id);

  // Preview thumbnail stage
  const deviceType = (item.device && item.device.type) || 'phone';
  const thumb = document.createElement('div');
  thumb.className = `proto-thumb ${deviceType}`;
  if (item.preview) {
    const img = document.createElement('img');
    img.src = item.preview;
    img.alt = '';
    img.loading = 'lazy';
    thumb.appendChild(img);
  } else {
    const fb = document.createElement('div');
    fb.className = 'proto-thumb-fallback';
    const mark = document.createElement('span');
    mark.className = 'mark';
    fb.appendChild(mark);
    thumb.appendChild(fb);
  }

  // Card body with rich Origami prototype metadata
  const body = document.createElement('div');
  body.className = 'proto-body';

  const title = document.createElement('div');
  title.className = 'proto-title';
  const displayName = String(item.name || 'Untitled').replace(/\.origami$/i, '');
  title.textContent = displayName;

  const deviceLine = document.createElement('div');
  deviceLine.className = 'proto-device';
  if (item.device && item.device.width && item.device.height) {
    const label = item.device.label || formatDeviceLabel(item.device.key);
    const orient = item.device.width > item.device.height && (deviceType === 'phone' || deviceType === 'tablet')
      ? ' · Landscape' : '';
    deviceLine.textContent = `${label} · ${Math.round(item.device.width)} × ${Math.round(item.device.height)}${orient}`;
  } else {
    deviceLine.textContent = 'Origami Prototype';
  }

  const pills = document.createElement('div');
  pills.className = 'proto-pills';
  const addPill = (text, accent = false) => {
    const p = document.createElement('span');
    p.className = accent ? 'proto-pill accent' : 'proto-pill';
    p.textContent = text;
    pills.appendChild(p);
  };
  if (item.stats && typeof item.stats.layers === 'number') {
    addPill(`${item.stats.layers} ${item.stats.layers === 1 ? 'layer' : 'layers'}`);
  }
  if (item.url) {
    try { addPill(new URL(item.url).hostname); } catch {}
  } else if (item.size) {
    addPill(formatBytes(item.size));
  }
  if (item.stats && item.stats.hasVideo) addPill('Video', true);
  if (item.stats && item.stats.hasAudio) addPill('Audio', true);

  const dateEl = document.createElement('div');
  dateEl.className = 'proto-date';
  dateEl.textContent = formatSavedDate(item.createdAt);

  body.append(title, deviceLine, pills, dateEl);
  openBtn.append(thumb, body);

  // Quick card actions: Copy link + two-step Delete
  const actions = document.createElement('div');
  actions.className = 'proto-actions';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'card-action';
  copyBtn.textContent = 'Link';
  copyBtn.setAttribute('aria-label', `Copy Share Link for ${displayName}`);
  copyBtn.onclick = async ev => {
    ev.stopPropagation();
    const url = shareAddress({ id: item.id }, false); // short as it is
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      showToast('Share Link:', url);
      return;
    }
    showCopied(copyBtn, 'Link');
  };

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'card-action';
  removeBtn.textContent = '✕';
  removeBtn.setAttribute('aria-label', `Delete ${displayName}`);
  removeBtn.onclick = async ev => {
    ev.stopPropagation();
    if (!removeBtn.dataset.armed) {
      removeBtn.dataset.armed = '1';
      removeBtn.textContent = 'Delete?';
      removeBtn.classList.add('armed');
      setTimeout(() => {
        delete removeBtn.dataset.armed;
        removeBtn.textContent = '✕';
        removeBtn.classList.remove('armed');
      }, 4000);
      return;
    }
    removeBtn.disabled = true;
    try {
      await cloud.remove(item.id);
      if (current && current.source && current.source.id === item.id) {
        current.source = current.source.file ? { file: current.source.file } : null;
        setAddress(current.source);
      }
    } catch (err) {
      showToast(`Could not delete: ${cloud.formatError(err)}`);
    }
    refreshMine();
  };

  actions.append(copyBtn, removeBtn);
  card.append(openBtn, actions);
  return card;
}

function updateAccountChrome(user) {
  const label = user ? (user.displayName || user.email || 'Signed In') : '';
  $('account-user').textContent = label;

  // Nothing offers to sign in; whoever still is can sign out.
  $('sign').hidden = !user;
}

async function refreshMine() {
  const cloud = await getCloud();
  if (!cloud) return;
  const user = cloud.user;
  signedInUser = user;
  updateAccountChrome(user);

  const box = $('mine');
  const countBadge = $('mine-count');
  box.textContent = '';

  if (!user) {
    mineCount = 0;
    mineLoading = false;
    countBadge.hidden = true;
    $('account').hidden = true;
    return;
  }

  $('account').hidden = false;
  mineLoading = true;
  $('mine-note').textContent = 'Loading your saved links…';

  let list;
  try {
    list = await cloud.list();
  } catch (err) {
    console.error(err);
    mineLoading = false;
    mineCount = 0;
    countBadge.hidden = true;
    $('mine-note').textContent = `Could not load your prototypes. ${cloud.formatError(err)}`;
    return;
  }
  if (cloud.user !== user) return;

  mineLoading = false;
  mineCount = list.length;
  countBadge.hidden = list.length === 0;
  countBadge.textContent = String(list.length);
  $('mine-note').textContent = list.length
    ? ''
    : 'No saved links yet. Open an .origami file by its link, then choose Save link.';
  box.textContent = '';

  for (const item of list) {
    box.appendChild(renderPrototypeCard(item, cloud));
  }
}

// ---- Sign-in dialog (Google only) ----

const authDialog = $('auth-dialog');
const authGoogleBtn = $('auth-google');
function setAuthStatus(text) {
  $('auth-status').textContent = text;
  $('auth-status').classList.toggle('error', !!text);
}

function openAuthDialog() {
  setAuthStatus('');
  if (!authDialog.open) authDialog.showModal();
}

$('auth-close').onclick = () => authDialog.close();
authGoogleBtn.onclick = async () => {
  setAuthStatus('');
  authGoogleBtn.disabled = true;
  // The popup answers to this very page, so `npm run dev` holds its reload.
  window.__signingIn = true;
  let cloud;
  try {
    cloud = await getCloud();
    await cloud.signInWithGoogle();
    authDialog.close();
  } catch (err) {
    if (!/popup-closed|cancelled-popup/.test(err && err.code)) {
      setAuthStatus(cloud ? cloud.formatError(err) : message(err));
    }
  } finally {
    authGoogleBtn.disabled = false;
    window.__signingIn = false;
  }
};

if (cloudEnabled && !embedded) {
  $('sign').onclick = async () => {
    const cloud = await getCloud();
    if (cloud && cloud.user) {
      await cloud.signOut();
    } else {
      openAuthDialog();
    }
  };
  getCloud().then(cloud => cloud.onUser(user => {
    signedInUser = user;
    refreshMine();
    refreshShare();
  })).catch(err => console.error(err));
}

// ---- share: a link and an iframe embed code ----

const shareDialog = $('share');
let shareUrl = null; // the link in it, as a promise

// How the prototype is being shown, kept in the address: ?zoom ?device ?color
// ?frame ?hand ?flip ?time ?header. The zoom and the device are left out when they are the usual ones.
const SETTINGS = ['zoom', 'device', 'color', 'frame', 'hand', 'flip', 'time', 'header'];
function writeSettings(u) {
  for (const name of SETTINGS) u.searchParams.delete(name);
  if (!current || !player || !player.device) return;
  const set = (name, value) => u.searchParams.set(name, String(value));
  if (zoomPercent !== null) set('zoom', zoomPercent);
  if (player.device !== current.device) set('device', player.device.key);
  const frame = currentFrame();
  if (frame && showFrame && player.device.info.colors.length > 1) set('color', frame.color);
  set('frame', showFrame ? 1 : 0);
  if (showHand && showFrame) {
    set('hand', handAt + 1);
    if (flipHand) set('flip', 1);
  }
  if (currentTime && player.renderer.statusBar) set('time', 'current');
  if (headerHidden) set('header', headerLocked ? 'none' : 0);
}
function saveSettings() {
  if (embedded || addressPinned) return;
  const u = new URL(location.href);
  writeSettings(u);
  if (readable(u) !== location.href) history.replaceState(null, '', readable(u));
}

// An address in a query can keep its colons and slashes, and is easier to read with them.
const readable = u => u.href.replace(/%3A/gi, ':').replace(/%2F/gi, '/');

function shareAddress(source, embed) {
  const u = new URL(location.pathname, location.origin);
  if (source.id) u.searchParams.set('p', source.id); else u.searchParams.set('file', source.file);
  if (params.has('production')) u.searchParams.set('production', '1');
  if (embed) {
    u.searchParams.set('embed', '1');
  } else {
    writeSettings(u);
    u.searchParams.set('header', 'none'); // a shared link is the prototype alone
  }
  return readable(u);
}

// The link to copy: a short one, or the whole address where that cannot be had.
async function shareLink(source) {
  const long = shareAddress(source, false), u = new URL(long);
  u.searchParams.delete('production');
  const code = await codeFor(u.searchParams.toString());
  if (!code) return long;
  return `${location.origin}${location.pathname}${params.has('production') ? '?production=1' : ''}#${code}`;
}

// Copies a link that is still being made. The browser is told at once, while it
// still counts as the click's doing.
async function copyLink(link) {
  if (window.ClipboardItem) {
    const text = link.then(t => new Blob([t], { type: 'text/plain' }));
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]);
  } else {
    await navigator.clipboard.writeText(await link);
  }
}

// A copy button shows a check for a moment, at the size it had.
const copiedTimers = new WeakMap();
function showCopied(button, label) {
  clearTimeout(copiedTimers.get(button));
  if (!button.querySelector('svg')) button.style.width = getComputedStyle(button).width; // whole, though it is pressed in
  button.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg><span class="sr-only" role="status">Copied</span>';
  button.classList.add('copied');
  copiedTimers.set(button, setTimeout(() => {
    button.textContent = label;
    button.style.width = '';
    button.classList.remove('copied');
  }, 1500));
}

function embedCode(source, name, device) {
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const w = Math.round(device.width), h = Math.round(device.height);
  return `<iframe src="${esc(shareAddress(source, true))}" width="${w}" height="${h}" `
    + `title="${esc(name.replace(/\.origami$/i, ''))}" style="border:0" allow="autoplay; fullscreen"></iframe>`;
}

function refreshShare() {
  if (!shareDialog.open || !current) return;
  const source = current.source;
  $('share-links').hidden = !source;
  $('share-local').hidden = !!source;
  if (source) {
    // Shown once it is known, so that it does not change under the reader.
    const link = shareUrl = shareLink(source);
    $('share-url').value = '';
    link.then(t => { if (shareUrl === link) $('share-url').value = t; });
    $('share-embed').value = embedCode(source, current.name, current.device);
    return;
  }
}

$('share-open').onclick = () => {
  setShareStatus('');
  shareDialog.showModal();
  refreshShare();
  if (!$('share-local').hidden) $('share-file').focus();
};
// A file from this computer is opened by its link instead, and can then be shared.
const updateShareSubmit = () => { $('share-submit').disabled = !isPrototypeLink($('share-file').value); };
function setShareStatus(text) {
  $('share-status').textContent = text;
  $('share-status').classList.toggle('error', !!text);
}
$('share-file').oninput = () => { setShareStatus(''); updateShareSubmit(); };
$('share-form').onsubmit = async ev => {
  ev.preventDefault();
  if ($('share-submit').disabled) return;
  const before = current;
  $('share-submit').disabled = true;
  complaint = { text: '' };
  try {
    await openUrl($('share-file').value);
  } finally {
    const { text } = complaint;
    complaint = null;
    if (current !== before) $('share-file').value = '';
    else setShareStatus(text || 'This link could not be opened.');
    updateShareSubmit();
  }
  refreshShare();
};
$('share-close').onclick = () => shareDialog.close();

for (const button of document.querySelectorAll('[data-copy]')) {
  button.onclick = async () => {
    const field = $(button.dataset.copy);
    try {
      await copyLink(field.id === 'share-url' ? shareUrl : Promise.resolve(field.value));
    } catch {
      field.select();
      document.execCommand('copy');
    }
    showCopied(button, 'Copy');
  };
}

// A prototype named in the address opens at once: ?file=<url> or ?p=<saved link's id>.
// So does one dropped before this script was in (caught by index.html).
const early = window.__earlyDrop || {};
early.ready = true;
const opening = early.file && !embedded ? openFile(early.file)
  : shortProblem ? Promise.resolve(complain(shortProblem))
  : params.get('p') ? openSaved(params.get('p'))
    : params.get('file') ? openUrl(params.get('file'))
      : recall().then(file => (file && !embedded
        ? open(file.name, file.bytes) // the page was reloaded while playing it
        : $('drop').querySelector('.file-icon').decode()));

// The page fades in once it has what it opens with, or soon after regardless.
Promise.race([Promise.resolve(opening).catch(() => {}), new Promise(done => setTimeout(done, 1200))])
  .then(() => document.body.classList.add('ready'));

// Warm the engine up so the first file opens quickly.
getPlayer().catch(err => setStatus(`The player could not start: ${err && err.message ? err.message : err}`, true));
window.__origami = { get player() { return player; }, getCloud, goHome, openFile, openAuthDialog };
