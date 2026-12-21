// The page: pick or drop a .origami file, then play it in a screen the size of
// the prototype's device, scaled to fit the window.
//
// Address parameters: ?file=<url> opens a hosted file, ?p=<id> a saved
// prototype, and ?embed shows the prototype alone, for use in an iframe.
import createOrigami from '../engine/origami.js';
import { Player } from './player.js';
import { firebaseConfig, useEmulators } from './config.js';

const params = new URLSearchParams(location.search);
const embedded = params.has('embed');
document.body.classList.toggle('embed', embedded);

const $ = id => document.getElementById(id);
const bar = $('bar'), welcome = $('welcome'), viewer = $('viewer'), screen = $('screen'), fitBox = $('fit-box');
const statusEl = $('status'), fileInput = $('file'), toast = $('toast'), overlay = $('overlay');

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

let player = null;
let playerPromise = null;
let screenSize = [375, 667];
let zoomPercent = parseZoom(params.get('zoom'));
let currentScale = 1;
let shareZoomPercent = 100;
// What is playing: {name, bytes, source}. source says where others can get it:
// {file: url}, {id: saved prototype id}, or null for a file from this computer.
let current = null;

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

const effectiveZoomPercent = () => (
  zoomPercent !== null ? zoomPercent : Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(currentScale * 100)))
);

function updateZoomUI() {
  const pct = effectiveZoomPercent();
  fitBox.classList.toggle('actual', zoomPercent !== null);
  $('fit').setAttribute('aria-pressed', zoomPercent !== null);
  $('zoom-value').textContent = `${pct}%`;
  $('zoom-out').disabled = pct <= ZOOM_MIN;
  $('zoom-in').disabled = pct >= ZOOM_MAX;
  $('zoom-reset').disabled = pct === 100;
  $('zoom-fit').disabled = zoomPercent === null;
}

// Places the screen: scaled down to fit the window (never up past 1:1 unless
// zoomed), or at an explicit zoom percentage with scrolling.
function layout() {
  const [w, h] = screenSize;
  screen.style.width = w + 'px';
  screen.style.height = h + 'px';
  const pad = embedded ? 0 : 28;
  const availW = fitBox.clientWidth, availH = fitBox.clientHeight;
  let scale = zoomPercent !== null
    ? zoomPercent / 100
    : Math.min((availW - pad * 2) / w, (availH - pad * 2) / h, 1);
  scale = Math.max(scale, 0.05);
  currentScale = scale;
  const x = Math.max(pad, (availW - w * scale) / 2), y = Math.max(pad, (availH - h * scale) / 2);
  screen.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(${scale})`;
  const phone = player && player.device && /phone|watch/.test(player.device.type);
  screen.style.borderRadius = embedded ? '0' : phone ? '14px' : '4px';
  $('doc-meta').textContent = current && player && player.device
    ? `${player.device.key} · ${Math.round(w)} × ${Math.round(h)}${Math.abs(scale - 1) > 0.005 ? ` · ${Math.round(scale * 100)}%` : ''}`
    : '';
  updateZoomUI();
}

async function open(name, bytes, source = null) {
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
  current = { name, bytes, source, device: result.device };
  setAddress(source);
  screenSize = [result.device.width, result.device.height];
  document.title = `${name.replace(/\.origami$/i, '')} · Origami Player`;
  $('doc-name').textContent = name.replace(/\.origami$/i, '');
  setStatus('');
  toast.hidden = true;
  welcome.hidden = true;
  bar.hidden = embedded;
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

// Keeps the address in step with what is playing, so it can be copied or reloaded.
function setAddress(source) {
  const u = new URL(location.href);
  u.searchParams.delete('file');
  u.searchParams.delete('p');
  if (source && source.file) u.searchParams.set('file', source.file);
  if (source && source.id) u.searchParams.set('p', source.id);
  history.replaceState(null, '', u);
}

async function openUrl(url) {
  const name = decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || 'prototype');
  setStatus(`Loading ${name}…`);
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(r.statusText);
    await open(name, new Uint8Array(await r.arrayBuffer()), { file: url });
  } catch (err) {
    setStatus(`Could not load ${name}.`, true);
  }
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
  setAddress(null);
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
  zoomPercent = zoomPercent === null ? 100 : null;
  layout();
};
$('zoom-reset').onclick = () => {
  zoomPercent = 100;
  layout();
};
$('zoom-out').onclick = () => {
  zoomPercent = stepZoom(effectiveZoomPercent(), -1);
  layout();
};
$('zoom-in').onclick = () => {
  zoomPercent = stepZoom(effectiveZoomPercent(), 1);
  layout();
};
$('zoom-fit').onclick = () => {
  zoomPercent = null;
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
window.addEventListener('dragenter', ev => { if (hasFiles(ev) && !embedded) { ev.preventDefault(); dragDepth++; overlay.hidden = false; } });
window.addEventListener('dragover', ev => { if (hasFiles(ev)) ev.preventDefault(); });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) overlay.hidden = true; });
window.addEventListener('drop', ev => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  if (embedded) return;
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
    b.onclick = () => openUrl('samples/' + file);
    box.appendChild(b);
  }
  $('samples').hidden = false;
}).catch(() => {});

// ---- saved prototypes (Firebase; off unless config.js has a project) ----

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

async function openSaved(id) {
  setStatus('Loading…');
  try {
    const cloud = await getCloud();
    const saved = cloud && await cloud.load(id);
    if (!saved) { setStatus('This prototype is no longer available.', true); return; }
    await open(saved.name, saved.bytes, { id });
  } catch (err) {
    console.error(err);
    setStatus('Could not load this prototype.', true);
  }
}

async function refreshMine() {
  const cloud = await getCloud();
  const user = cloud.user;
  const box = $('mine');
  $('sign').textContent = user ? 'Sign out' : 'Sign in with Google';
  $('account-user').textContent = user ? (user.displayName || user.email || '') : '';
  box.textContent = '';
  if (!user) { $('mine-note').textContent = 'Sign in to save prototypes and get a link for each.'; return; }
  let list;
  try {
    list = await cloud.list();
  } catch (err) {
    console.error(err);
    $('mine-note').textContent = 'Could not load your prototypes.';
    return;
  }
  if (cloud.user !== user) return;
  $('mine-note').textContent = list.length ? '' : 'Nothing saved yet. Open a prototype, then choose Share to save it.';
  box.textContent = '';
  for (const item of list) {
    const tile = document.createElement('div');
    tile.className = 'sample mine';
    const openBtn = document.createElement('button');
    openBtn.className = 'mine-open';
    openBtn.innerHTML = '<span></span><small></small>';
    openBtn.firstChild.textContent = item.name.replace(/\.origami$/i, '');
    openBtn.lastChild.textContent = item.createdAt && item.createdAt.toDate
      ? item.createdAt.toDate().toLocaleDateString(undefined, { dateStyle: 'medium' }) : 'Saved';
    openBtn.onclick = () => openSaved(item.id);
    const remove = document.createElement('button');
    remove.className = 'remove';
    remove.textContent = '✕';
    remove.title = 'Delete';
    remove.setAttribute('aria-label', `Delete ${item.name}`);
    remove.onclick = async () => {
      // Two clicks: the first arms the button, the second deletes.
      if (!remove.dataset.armed) {
        remove.dataset.armed = '1';
        remove.textContent = 'Delete?';
        remove.classList.add('armed');
        setTimeout(() => { delete remove.dataset.armed; remove.textContent = '✕'; remove.classList.remove('armed'); }, 4000);
        return;
      }
      try {
        await cloud.remove(item.id);
        if (current && current.source && current.source.id === item.id) { current.source = null; setAddress(null); }
      } catch (err) {
        showToast(`Could not delete: ${message(err)}`);
      }
      refreshMine();
    };
    tile.append(openBtn, remove);
    box.appendChild(tile);
  }
}

if (cloudEnabled && !embedded) {
  $('privacy').textContent = 'Nothing is uploaded unless you save it.';
  $('account').hidden = false;
  $('sign').onclick = async () => {
    try {
      const cloud = await getCloud();
      if (cloud.user) await cloud.signOut(); else await cloud.signIn();
    } catch (err) {
      if (!/popup-closed|cancelled-popup/.test(err && err.code)) showToast(`Could not sign in: ${message(err)}`);
    }
  };
  getCloud().then(cloud => cloud.onUser(() => { refreshMine(); refreshShare(); })).catch(err => console.error(err));
}

// ---- share: a link and an iframe embed code ----

const shareDialog = $('share');

function shareAddress(source, embed, zoom) {
  const u = new URL(location.pathname, location.origin);
  if (source.id) u.searchParams.set('p', source.id); else u.searchParams.set('file', source.file);
  if (useEmulators) u.searchParams.set('emulator', '1');
  if (embed) {
    u.searchParams.set('embed', '1');
    if (zoom != null) u.searchParams.set('zoom', String(zoom));
  }
  return u.href;
}

function embedCode(source, name, device, zoom = 100) {
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const scale = zoom / 100;
  const w = Math.round(device.width * scale), h = Math.round(device.height * scale);
  return `<iframe src="${esc(shareAddress(source, true, zoom))}" width="${w}" height="${h}" `
    + `title="${esc(name.replace(/\.origami$/i, ''))}" style="border:0" allow="autoplay; fullscreen"></iframe>`;
}

function updateShareZoomUI() {
  $('share-zoom-value').textContent = `${shareZoomPercent}%`;
  $('share-zoom-out').disabled = shareZoomPercent <= ZOOM_MIN;
  $('share-zoom-in').disabled = shareZoomPercent >= ZOOM_MAX;
  if (current && current.source) {
    $('share-embed').value = embedCode(current.source, current.name, current.device, shareZoomPercent);
  }
}

async function refreshShare() {
  if (!shareDialog.open || !current) return;
  const source = current.source;
  $('share-links').hidden = !source;
  $('share-local').hidden = !!source;
  if (source) {
    $('share-url').value = shareAddress(source, false);
    updateShareZoomUI();
    return;
  }
  const save = $('share-save');
  if (!cloudEnabled) {
    $('share-local-text').textContent = 'This file is only on your computer, so it has no link yet. '
      + 'Saving is not set up on this site. A file hosted elsewhere can be opened, shared and embedded '
      + 'by adding ?file= and its address to this page.';
    save.hidden = true;
    return;
  }
  const cloud = await getCloud();
  save.hidden = false;
  save.disabled = false;
  save.textContent = cloud.user ? 'Save and get a link' : 'Sign in with Google to save';
  $('share-local-text').textContent = 'This file is only on your computer. Saving uploads it to your account '
    + 'and gives it a link; anyone with the link can play it.';
}

$('share-open').onclick = () => {
  $('share-status').textContent = '';
  shareZoomPercent = effectiveZoomPercent();
  shareDialog.showModal();
  refreshShare();
};
$('share-zoom-out').onclick = () => {
  shareZoomPercent = stepZoom(shareZoomPercent, -1);
  updateShareZoomUI();
};
$('share-zoom-in').onclick = () => {
  shareZoomPercent = stepZoom(shareZoomPercent, 1);
  updateShareZoomUI();
};
$('share-close').onclick = () => shareDialog.close();
shareDialog.addEventListener('click', ev => { if (ev.target === shareDialog) shareDialog.close(); });

$('share-save').onclick = async () => {
  const status = $('share-status'), save = $('share-save');
  const saving = current;
  status.classList.remove('error');
  try {
    const cloud = await getCloud();
    if (!cloud.user) { await cloud.signIn(); return; }
    save.disabled = true;
    status.textContent = 'Saving…';
    const id = await cloud.save(saving.name, saving.bytes, saving.device, f => {
      status.textContent = `Saving… ${Math.round(f * 100)}%`;
    });
    saving.source = { id };
    if (current === saving) setAddress(saving.source);
    status.textContent = '';
    refreshMine();
  } catch (err) {
    if (/popup-closed|cancelled-popup/.test(err && err.code)) return;
    console.error(err);
    status.textContent = `Could not save: ${message(err)}`;
    status.classList.add('error');
  } finally {
    save.disabled = false;
    refreshShare();
  }
};

for (const button of document.querySelectorAll('[data-copy]')) {
  button.onclick = async () => {
    const field = $(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(field.value);
    } catch {
      field.select();
      document.execCommand('copy');
    }
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = 'Copy'; }, 1500);
  };
}

// A prototype named in the address opens at once: ?file=<url> or ?p=<saved id>.
if (params.get('p')) openSaved(params.get('p'));
else if (params.get('file')) openUrl(params.get('file'));

// Warm the engine up so the first file opens quickly.
getPlayer().catch(err => setStatus(`The player could not start: ${err && err.message ? err.message : err}`, true));
window.__origami = { get player() { return player; }, getCloud };
