// The page: pick or drop a .origami file, then play it in a screen the size of
// the prototype's device, scaled to fit the window.
//
// Address parameters: ?file=<url> opens a hosted file, ?p=<id> a saved
// prototype, and ?embed shows the prototype alone, for use in an iframe.
import createOrigami from '../engine/origami.js';
import { Player } from './player.js';
import { firebaseConfig, useEmulators } from './config.js';
import { capturePreview, extractPrototypeMeta, formatBytes, formatDeviceLabel } from './preview.js';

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
let currentScale = 1;
let shareZoomPercent = 100;
// What is playing: {name, bytes, source, device, saving, saveError}.
// source says where others can get it: {file: url}, {id: saved prototype id}, or null for a local file.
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
    ? `${formatDeviceLabel(player.device.key)} · ${Math.round(w)} × ${Math.round(h)}${Math.abs(scale - 1) > 0.005 ? ` · ${Math.round(scale * 100)}%` : ''}`
    : '';
  updateZoomUI();
}

function goHome() {
  if (player) player.unload();
  current = null;
  $('pause').textContent = 'Pause';
  $('pause').setAttribute('aria-pressed', 'false');
  setAddress(null);
  document.title = 'Origami Player';
  toast.hidden = true;
  bar.hidden = true;
  viewer.hidden = true;
  welcome.hidden = false;
  setStatus('');
  if (cloudEnabled) refreshMine();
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
  const entry = { name, bytes, source, device: result.device, saving: false, saveError: null };
  current = entry;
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
  updateSaveBar();

  // Say once what this player cannot draw in this prototype.
  setTimeout(() => {
    if (current === entry && p.renderer.unsupported.size) {
      showToast(`Not drawn in this player: ${[...p.renderer.unsupported].join(', ')}.`);
    }
  }, 600);

  // Auto-save any local file opened/dropped while signed in.
  if (cloudEnabled && !embedded && !entry.source) {
    getCloud().then(cloud => {
      if (cloud && cloud.user && current === entry && !entry.source) {
        saveEntryToCloud(entry);
      }
    }).catch(() => {});
  }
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

$('home-btn').onclick = () => goHome();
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

// Shortcuts, when the prototype itself or a dialog/input is not taking keys.
window.addEventListener('keydown', ev => {
  if (!current || ev.metaKey || ev.ctrlKey || ev.altKey || document.activeElement === screen) return;
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || document.querySelector('dialog[open]')) return;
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

// ---- example prototypes (shown when signed out, or on signed-in empty state) ----

let samplesLoaded = false;
let signedInUser = null;
let mineCount = 0;
let mineLoading = false;

function updateSamplesVisibility() {
  const samplesEl = $('samples');
  if (!samplesLoaded || embedded) {
    samplesEl.hidden = true;
    return;
  }
  if (cloudEnabled && signedInUser) {
    // Only show example prototypes on the signed-in empty state (0 saved prototypes).
    samplesEl.hidden = mineLoading || mineCount > 0;
    $('samples-heading').textContent = 'Or try an example prototype';
  } else {
    samplesEl.hidden = false;
    $('samples-heading').textContent = 'Or try an example';
  }
}

fetch('samples/index.json').then(r => (r.ok ? r.json() : null)).then(list => {
  if (!Array.isArray(list) || !list.length) return;
  const box = $('sample-list');
  for (const file of list) {
    const [group, ...rest] = file.replace(/\.origami$/i, '').split('_');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sample';
    b.innerHTML = '<span></span><small></small>';
    b.firstChild.textContent = rest.join(' ') || group;
    b.lastChild.textContent = rest.length ? group : 'Example';
    b.onclick = () => openUrl('samples/' + file);
    box.appendChild(b);
  }
  samplesLoaded = true;
  updateSamplesVisibility();
}).catch(() => {});

// ---- Firebase Auth & Firestore saved prototypes ----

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

function updateSaveBar(progressText = '') {
  const pill = $('save-pill');
  if (!cloudEnabled || embedded || !current) {
    pill.hidden = true;
    return;
  }
  pill.classList.remove('saved', 'error');
  if (current.source && current.source.id) {
    pill.hidden = false;
    pill.disabled = true;
    pill.textContent = 'Saved';
    pill.classList.add('saved');
    pill.title = 'Saved to your account';
  } else if (current.source && current.source.file) {
    pill.hidden = true;
  } else if (current.saving) {
    pill.hidden = false;
    pill.disabled = true;
    pill.textContent = progressText || 'Saving…';
    pill.title = 'Saving prototype to Firestore';
  } else if (current.saveError) {
    pill.hidden = false;
    pill.disabled = false;
    pill.textContent = 'Save failed · Retry';
    pill.classList.add('error');
    pill.title = current.saveError;
  } else if (signedInUser) {
    pill.hidden = false;
    pill.disabled = false;
    pill.textContent = 'Save';
    pill.title = 'Save prototype to your account';
  } else {
    pill.hidden = false;
    pill.disabled = false;
    pill.textContent = 'Sign in to save';
    pill.title = 'Sign in to save this prototype to your account';
  }
}

async function saveEntryToCloud(entry, { onStatus } = {}) {
  if (!entry || entry.source || entry.saving) return null;
  const cloud = await getCloud();
  if (!cloud || !cloud.user) return null;

  entry.saving = true;
  entry.saveError = null;
  if (current === entry) updateSaveBar('Preparing…');
  if (onStatus) onStatus('Saving…');

  try {
    // Let the renderer draw initial frames so thumbnail & layer stats are populated.
    if (current === entry && player) {
      await waitFrames(3);
    }
    const meta = current === entry && player ? extractPrototypeMeta(player) : { device: entry.device, stats: null };
    const preview = current === entry && player ? await capturePreview(player) : null;

    const id = await cloud.save({
      name: entry.name,
      bytes: entry.bytes,
      device: meta.device || entry.device,
      preview,
      stats: meta.stats,
      onProgress: f => {
        const text = `Saving… ${Math.round(f * 100)}%`;
        if (current === entry) updateSaveBar(text);
        if (onStatus) onStatus(text);
      },
    });
    entry.source = { id };
    entry.saving = false;
    entry.saveError = null;
    if (current === entry) {
      setAddress(entry.source);
      updateSaveBar();
      refreshShare();
    }
    refreshMine();
    return id;
  } catch (err) {
    entry.saving = false;
    const msg = cloud.formatError(err);
    entry.saveError = msg;
    if (current === entry) updateSaveBar();
    showToast(`Could not save prototype: ${msg}`);
    throw err;
  }
}

$('save-pill').onclick = () => {
  if (!current || current.source || current.saving) return;
  if (!signedInUser) {
    openAuthDialog('signin');
    return;
  }
  saveEntryToCloud(current).catch(() => {});
};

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
    deviceLine.textContent = 'Origami prototype';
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
  if (item.size) addPill(formatBytes(item.size));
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
  copyBtn.title = 'Copy share link';
  copyBtn.setAttribute('aria-label', `Copy share link for ${displayName}`);
  copyBtn.onclick = async ev => {
    ev.stopPropagation();
    const url = shareAddress({ id: item.id }, false);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      showToast('Share link:', url);
      return;
    }
    copyBtn.textContent = 'Copied';
    copyBtn.classList.add('copied');
    setTimeout(() => {
      copyBtn.textContent = 'Link';
      copyBtn.classList.remove('copied');
    }, 1500);
  };

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'card-action';
  removeBtn.textContent = '✕';
  removeBtn.title = 'Delete prototype';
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
        current.source = null;
        setAddress(null);
        updateSaveBar();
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
  const label = user ? (user.displayName || user.email || 'Signed in') : '';
  $('sign').textContent = user ? 'Sign out' : 'Sign in';
  $('account-user').textContent = label;
  $('privacy').textContent = user
    ? 'Files you open are saved automatically to your account.'
    : 'Sign in to automatically save prototypes to your account.';

  const barAccount = $('bar-account');
  if (cloudEnabled && !embedded) {
    barAccount.hidden = false;
    barAccount.textContent = user ? label : 'Sign in';
    barAccount.title = user ? `Signed in as ${user.email || label} — click to sign out` : 'Sign in or create an account';
  }
}

async function refreshMine() {
  const cloud = await getCloud();
  if (!cloud) return;
  const user = cloud.user;
  signedInUser = user;
  updateAccountChrome(user);
  updateSaveBar();

  const box = $('mine');
  const countBadge = $('mine-count');
  box.textContent = '';

  if (!user) {
    mineCount = 0;
    mineLoading = false;
    countBadge.hidden = true;
    $('account').hidden = true;
    updateSamplesVisibility();
    return;
  }

  $('account').hidden = false;
  mineLoading = true;
  $('mine-note').textContent = 'Loading your prototypes…';
  updateSamplesVisibility();

  let list;
  try {
    list = await cloud.list();
  } catch (err) {
    console.error(err);
    mineLoading = false;
    mineCount = 0;
    countBadge.hidden = true;
    $('mine-note').textContent = `Could not load your prototypes. ${cloud.formatError(err)}`;
    updateSamplesVisibility();
    return;
  }
  if (cloud.user !== user) return;

  mineLoading = false;
  mineCount = list.length;
  countBadge.hidden = list.length === 0;
  countBadge.textContent = String(list.length);
  $('mine-note').textContent = list.length
    ? ''
    : 'No saved prototypes yet. Drop or choose an .origami file above — it will save automatically to your account.';
  box.textContent = '';

  for (const item of list) {
    box.appendChild(renderPrototypeCard(item, cloud));
  }
  updateSamplesVisibility();
}

// ---- Auth modal dialog (Google + Email/Password + Password Reset) ----

const authDialog = $('auth-dialog');
const authForm = $('auth-form');
const authNameField = $('auth-name-field');
const authNameInput = $('auth-name');
const authEmailInput = $('auth-email');
const authPasswordField = $('auth-password-field');
const authPasswordInput = $('auth-password');
const authPwToggle = $('auth-pw-toggle');
const authPwHint = $('auth-pw-hint');
const authForgot = $('auth-forgot');
const authStatus = $('auth-status');
const authSubmit = $('auth-submit');
const authGoogleWrap = $('auth-google-wrap');
const authGoogleBtn = $('auth-google');
const authSwitchText = $('auth-switch-text');
const authSwitchBtn = $('auth-switch-btn');

let authMode = 'signin'; // 'signin' | 'signup' | 'reset'

function setAuthStatus(text = '', kind = '') {
  authStatus.textContent = text;
  authStatus.classList.toggle('error', kind === 'error');
  authStatus.classList.toggle('ok', kind === 'ok');
}

function setAuthMode(mode) {
  authMode = mode;
  setAuthStatus('');
  const isSignUp = mode === 'signup';
  const isReset = mode === 'reset';

  $('auth-title').textContent = isReset ? 'Reset password' : isSignUp ? 'Create account' : 'Sign in';
  $('auth-sub').textContent = isReset
    ? 'Enter your email and we’ll send you a link to reset your password.'
    : isSignUp
      ? 'Create an account to save your Origami prototypes and share links.'
      : 'Sign in to save your Origami prototypes and access them anywhere.';

  authGoogleWrap.hidden = isReset;
  authNameField.hidden = !isSignUp;
  authNameInput.disabled = !isSignUp;

  authPasswordField.hidden = isReset;
  authPasswordInput.disabled = isReset;
  authPasswordInput.required = !isReset;
  authPasswordInput.autocomplete = isSignUp ? 'new-password' : 'current-password';
  authPwHint.hidden = !isSignUp;
  authForgot.hidden = isSignUp || isReset;

  authEmailInput.enterKeyHint = isReset ? 'done' : 'next';
  authSubmit.textContent = isReset ? 'Send reset link' : isSignUp ? 'Create account' : 'Sign in';

  if (isReset) {
    authSwitchText.textContent = 'Remembered your password?';
    authSwitchBtn.textContent = 'Back to sign in';
  } else if (isSignUp) {
    authSwitchText.textContent = 'Already have an account?';
    authSwitchBtn.textContent = 'Sign in';
  } else {
    authSwitchText.textContent = 'Don’t have an account?';
    authSwitchBtn.textContent = 'Create account';
  }
}

function openAuthDialog(mode = 'signin') {
  setAuthMode(mode);
  authPasswordInput.value = '';
  authPasswordInput.type = 'password';
  authPwToggle.setAttribute('aria-pressed', 'false');
  authPwToggle.setAttribute('aria-label', 'Show password');
  authPwToggle.textContent = 'Show';
  if (!authDialog.open) authDialog.showModal();
  (mode === 'signup' ? authNameInput : authEmailInput).focus();
}

$('auth-close').onclick = () => authDialog.close();
authForgot.onclick = () => { setAuthMode('reset'); authEmailInput.focus(); };
authSwitchBtn.onclick = () => {
  setAuthMode(authMode === 'signin' ? 'signup' : 'signin');
  (authMode === 'signup' ? authNameInput : authEmailInput).focus();
};

authPwToggle.onclick = () => {
  const show = authPasswordInput.type === 'password';
  authPasswordInput.type = show ? 'text' : 'password';
  authPwToggle.setAttribute('aria-pressed', String(show));
  authPwToggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  authPwToggle.textContent = show ? 'Hide' : 'Show';
  authPasswordInput.focus();
};

authGoogleBtn.onclick = async () => {
  setAuthStatus('');
  authGoogleBtn.disabled = true;
  authSubmit.disabled = true;
  try {
    const cloud = await getCloud();
    await cloud.signInWithGoogle();
    authDialog.close();
  } catch (err) {
    if (!/popup-closed|cancelled-popup/.test(err && err.code)) {
      const cloud = await getCloud();
      setAuthStatus(cloud ? cloud.formatError(err) : message(err), 'error');
    }
  } finally {
    authGoogleBtn.disabled = false;
    authSubmit.disabled = false;
  }
};

authForm.addEventListener('submit', async ev => {
  ev.preventDefault();
  setAuthStatus('');
  if (!authForm.reportValidity()) return;

  const email = authEmailInput.value.trim();
  const password = authPasswordInput.value;
  const name = authNameInput.value.trim();

  authSubmit.disabled = true;
  authGoogleBtn.disabled = true;
  try {
    const cloud = await getCloud();
    if (authMode === 'reset') {
      await cloud.resetPassword(email);
      setAuthStatus('Password reset email sent. Check your inbox.', 'ok');
    } else if (authMode === 'signup') {
      await cloud.signUpWithEmail(email, password, name);
      updateAccountChrome(cloud.user);
      authDialog.close();
    } else {
      await cloud.signInWithEmail(email, password);
      authDialog.close();
    }
  } catch (err) {
    const cloud = await getCloud();
    setAuthStatus(cloud ? cloud.formatError(err) : message(err), 'error');
  } finally {
    authSubmit.disabled = false;
    authGoogleBtn.disabled = false;
  }
});

if (cloudEnabled && !embedded) {
  $('welcome-top').hidden = false;
  $('sign').onclick = async () => {
    const cloud = await getCloud();
    if (cloud && cloud.user) {
      await cloud.signOut();
    } else {
      openAuthDialog('signin');
    }
  };
  $('bar-account').onclick = async () => {
    const cloud = await getCloud();
    if (cloud && cloud.user) {
      await cloud.signOut();
      showToast('Signed out.');
    } else {
      openAuthDialog('signin');
    }
  };

  getCloud().then(cloud => cloud.onUser(user => {
    const wasSignedOut = !signedInUser;
    signedInUser = user;
    refreshMine();
    refreshShare();
    // If the user just signed in while viewing an unsaved local file, auto-save it.
    if (wasSignedOut && user && current && !current.source && !current.saving) {
      saveEntryToCloud(current).catch(() => {});
    }
  })).catch(err => console.error(err));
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
  save.disabled = !!current.saving;
  save.textContent = current.saving
    ? 'Saving…'
    : cloud.user
      ? 'Save and get a link'
      : 'Sign in to save';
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

$('share-save').onclick = async () => {
  const status = $('share-status'), save = $('share-save');
  const saving = current;
  status.classList.remove('error');
  try {
    const cloud = await getCloud();
    if (!cloud.user) {
      shareDialog.close();
      openAuthDialog('signin');
      return;
    }
    save.disabled = true;
    await saveEntryToCloud(saving, {
      onStatus: text => { status.textContent = text; },
    });
    status.textContent = '';
  } catch (err) {
    console.error(err);
    const cloud = await getCloud();
    status.textContent = `Could not save: ${cloud ? cloud.formatError(err) : message(err)}`;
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
window.__origami = { get player() { return player; }, getCloud, goHome, openFile, openAuthDialog };
