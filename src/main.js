// The page: pick or drop a .origami file, then play it in a screen the size of
// the prototype's device, scaled to fit the window.
import createOrigami from '../engine/origami.js';
import { Player } from './player.js';

const $ = id => document.getElementById(id);
const bar = $('bar'), welcome = $('welcome'), viewer = $('viewer'), screen = $('screen'), fitBox = $('fit-box');
const statusEl = $('status'), fileInput = $('file'), toast = $('toast'), overlay = $('overlay');

let player = null;
let playerPromise = null;
let screenSize = [375, 667];
let actualSize = false;
let current = null; // {name, bytes}

function getPlayer() {
  if (!playerPromise) {
    playerPromise = Player.create(createOrigami, screen).then(p => {
      player = p;
      p.onFrame = size => {
        if (size && (size.x !== screenSize[0] || size.y !== screenSize[1]) && size.x > 0 && size.y > 0) {
          screenSize = [size.x, size.y];
          layout();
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
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Dismiss');
  close.onclick = () => { toast.hidden = true; };
  toast.appendChild(close);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 9000);
}

// Places the screen: scaled down to fit the window (never up past 1:1 unless
// the window is much larger), or at its actual size with scrolling.
function layout() {
  const [w, h] = screenSize;
  screen.style.width = w + 'px';
  screen.style.height = h + 'px';
  const pad = 28;
  const availW = fitBox.clientWidth, availH = fitBox.clientHeight;
  let scale = 1;
  if (!actualSize) scale = Math.min((availW - pad * 2) / w, (availH - pad * 2) / h, 1);
  scale = Math.max(scale, 0.05);
  const x = Math.max(pad, (availW - w * scale) / 2), y = Math.max(pad, (availH - h * scale) / 2);
  screen.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(${scale})`;
  const phone = player && player.device && /phone|watch/.test(player.device.type);
  screen.style.borderRadius = phone ? '14px' : '4px';
  $('doc-meta').textContent = current && player && player.device
    ? `${player.device.key} · ${Math.round(w)} × ${Math.round(h)}${scale < 0.995 ? ` · ${Math.round(scale * 100)}%` : ''}`
    : '';
}

async function open(name, bytes) {
  setStatus(`Loading ${name}…`);
  let p;
  try {
    p = await getPlayer();
  } catch (err) {
    setStatus(`The player could not start: ${err && err.message ? err.message : err}`, true);
    return;
  }
  const result = p.load(bytes);
  if (!result.ok) {
    const message = [result.title, result.error].filter(Boolean).join(': ') || 'This file could not be opened.';
    if (current) {
      // Keep what was playing; reload it since the engine was reset.
      showToast(`${name}: ${message}`);
      p.load(current.bytes);
      p.start();
    } else {
      setStatus(message, true);
    }
    return;
  }
  current = { name, bytes };
  screenSize = [result.device.width, result.device.height];
  document.title = `${name.replace(/\.origami$/i, '')} · Origami Player`;
  $('doc-name').textContent = name.replace(/\.origami$/i, '');
  setStatus('');
  toast.hidden = true;
  welcome.hidden = true;
  bar.hidden = false;
  viewer.hidden = false;
  $('pause').textContent = 'Pause';
  $('pause').setAttribute('aria-pressed', 'false');
  layout();
  p.start();
  screen.focus({ preventScroll: true });
  // Say once what this player cannot draw in this prototype.
  setTimeout(() => {
    if (current && current.name === name && p.renderer.unsupported.size) {
      showToast(`Not drawn in this player: ${[...p.renderer.unsupported].join(', ')}.`);
    }
  }, 600);
}

async function openFile(file) {
  if (!file) return;
  try {
    await open(file.name, new Uint8Array(await file.arrayBuffer()));
  } catch (err) {
    console.error(err);
    setStatus(`Could not read ${file.name}.`, true);
  }
}

function goHome() {
  if (player) player.unload();
  current = null;
  document.title = 'Origami Player';
  $('doc-name').textContent = '';
  $('doc-meta').textContent = '';
  $('pause').textContent = 'Pause';
  $('pause').setAttribute('aria-pressed', 'false');
  toast.hidden = true;
  clearTimeout(toastTimer);
  viewer.hidden = true;
  bar.hidden = true;
  welcome.hidden = false;
  setStatus('');
  const u = new URL(location.href);
  if (u.searchParams.has('file')) {
    u.searchParams.delete('file');
    history.replaceState(null, '', u);
  }
}

$('home').onclick = goHome;
$('choose').onclick = () => fileInput.click();
$('open').onclick = () => fileInput.click();
fileInput.onchange = () => { openFile(fileInput.files[0]); fileInput.value = ''; };

$('restart').onclick = () => { if (player) player.restart(); screen.focus({ preventScroll: true }); };
$('pause').onclick = () => {
  if (!player) return;
  player.setPaused(!player.paused);
  $('pause').textContent = player.paused ? 'Play' : 'Pause';
  $('pause').setAttribute('aria-pressed', player.paused);
};
$('mute').onclick = () => {
  if (!player) return;
  player.setMuted(!player.muted);
  $('mute').textContent = player.muted ? 'Unmute' : 'Mute';
  $('mute').setAttribute('aria-pressed', player.muted);
};
$('fit').onclick = () => {
  actualSize = !actualSize;
  fitBox.classList.toggle('actual', actualSize);
  $('fit').textContent = actualSize ? 'Fit window' : 'Actual size';
  layout();
};

// Shortcuts, when the prototype itself is not taking keys.
window.addEventListener('keydown', ev => {
  if (!current || ev.metaKey || ev.ctrlKey || ev.altKey || document.activeElement === screen) return;
  if (ev.key === 'r') $('restart').click();
  else if (ev.key === ' ') { ev.preventDefault(); $('pause').click(); }
  else if (ev.key === 'm') $('mute').click();
  else if (ev.key === 'f') $('fit').click();
});

let dragDepth = 0;
const hasFiles = ev => ev.dataTransfer && [...ev.dataTransfer.types].includes('Files');
window.addEventListener('dragenter', ev => { if (hasFiles(ev)) { ev.preventDefault(); dragDepth++; overlay.hidden = false; } });
window.addEventListener('dragover', ev => { if (hasFiles(ev)) ev.preventDefault(); });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) overlay.hidden = true; });
window.addEventListener('drop', ev => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  dragDepth = 0;
  overlay.hidden = true;
  openFile(ev.dataTransfer.files[0]);
});

new ResizeObserver(layout).observe(fitBox);

// Samples, when the server offers them (the dev server lists origami-oss's).
fetch('samples/index.json').then(r => (r.ok ? r.json() : null)).then(list => {
  if (!Array.isArray(list) || !list.length) return;
  const box = $('sample-list');
  for (const file of list) {
    const [group, ...rest] = file.replace(/\.origami$/i, '').split('_');
    const b = document.createElement('button');
    b.className = 'sample';
    b.innerHTML = '<span></span><small></small>';
    b.firstChild.textContent = rest.join(' ') || group;
    b.lastChild.textContent = rest.length ? group : 'Sample';
    b.onclick = async () => {
      setStatus(`Loading ${file}…`);
      try {
        const r = await fetch('samples/' + encodeURIComponent(file));
        if (!r.ok) throw new Error(r.statusText);
        await open(file, new Uint8Array(await r.arrayBuffer()));
      } catch (err) {
        setStatus(`Could not load ${file}.`, true);
      }
    };
    box.appendChild(b);
  }
  $('samples').hidden = false;
}).catch(() => {});

// A file named in the address (?file=samples/x.origami) opens at once.
const param = new URLSearchParams(location.search).get('file');
if (param) {
  fetch(param).then(r => { if (!r.ok) throw new Error(r.statusText); return r.arrayBuffer(); })
    .then(buf => open(param.split('/').pop(), new Uint8Array(buf)))
    .catch(() => setStatus(`Could not load ${param}.`, true));
}

// Warm the engine up so the first file opens quickly.
getPlayer().catch(err => setStatus(`The player could not start: ${err && err.message ? err.message : err}`, true));
window.__origami = { get player() { return player; } };
