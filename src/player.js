// Runs a loaded prototype: each animation frame it sends the user's input to
// the engine, steps it, and hands the changed layers to the renderer. This is
// the loop of the native viewer (DREvaluator), in one thread.
import { Renderer } from './renderer.js';
import { measureText, resetTextMeasurements } from './text.js';
import { Engine, RequestType } from './engine.js';
import { WireRendererUpdateInputRequestFT } from './gen/diamond/engine/wire-renderer-update-input-request-f';
import { DeviceAppearance } from './gen/diamond/engine/device-appearance';
import { TouchFT } from './gen/diamond/engine/touch-f';
import { FloatVec2FT } from './gen/diamond/engine/float-vec2f';
import { ClientButtonsFT } from './gen/diamond/engine/client-buttons-f';
import { OpenURLResponseFT } from './gen/diamond/engine/open-urlresponse-f';
import { OptionalFloatT } from './gen/diamond/engine/optional-float';
import { TimedAssetInfoFT } from './gen/diamond/engine/timed-asset-info-f';
import { PatchIndexPathTimedAssetInfoT } from './gen/diamond/engine/patch-index-path-timed-asset-info';
import { MapPatchIndexPathTimedAssetInfoT } from './gen/diamond/engine/map-patch-index-path-timed-asset-info';
import { RendererTextInputFT } from './gen/diamond/engine/renderer-text-input-f';

// Screen sizes (points) and scales of Origami's devices, for files that name a
// device without storing its size (DVDeviceFallbackInfo in origami-oss).
const DEVICES = {
  'AppleThunderbolt': [2560, 1440, 2, 'computer'], 'AppleWatch-38mm': [136, 170, 2, 'watch'],
  'AppleWatch-42mm': [156, 195, 2, 'watch'], 'DellUltraSharpHD': [2560, 1440, 2, 'computer'],
  'DellXPS15': [1920, 1080, 2, 'computer'], 'GalaxyNote5': [360, 640, 2, 'phone'],
  'GalaxySDuos': [480, 800, 1, 'phone'], 'GalaxyY': [320, 427, 0.75, 'phone'],
  'GooglePixel': [411, 731, 2.625, 'phone'], 'GooglePixelXL': [411.4859, 822.85718, 3.5, 'phone'],
  'MacBookPro-15': [1440, 900, 2, 'computer'], 'MotoE': [360, 640, 1.5, 'phone'], 'MotoG': [360, 640, 2, 'phone'],
  'Nexus5-3x': [360, 640, 3, 'phone'], 'Nexus5x': [411, 731, 2.57, 'phone'], 'Nexus9': [1024, 768, 2, 'tablet'],
  'SamsungGalaxyS8': [360, 740, 4, 'phone'], 'SonyTV': [1280, 720, 1, 'tv'], 'SonySmartWatch': [213, 213, 1.5, 'watch'],
  'MacWindow': [1440, 900, 2, 'window'], 'iPad': [1024, 768, 2, 'tablet'], 'iPadPro': [1366, 1024, 2, 'tablet'],
  'iPhone6': [375, 667, 2, 'phone'], 'iPhone6Plus': [414, 736, 3, 'phone'], 'iPhone5': [320, 568, 2, 'phone'],
  'iPhoneX': [375, 812, 3, 'phone'], 'iPhoneXS': [375, 812, 3, 'phone'], 'iPhoneXS Max': [414, 896, 2, 'phone'],
  'iPhoneXR': [414, 896, 2, 'phone'], 'iPhone12Pro': [390, 844, 3, 'phone'], 'iPhone13': [390, 844, 3, 'phone'],
  'iPhone13Pro': [390, 844, 3, 'phone'], 'iPhone13ProMax': [428, 926, 3, 'phone'], 'iPhone13Mini': [375, 812, 2.88, 'phone'],
};

/**
 * The device a document was made for: {key, width, height, scale, type, info}.
 * find looks a key up among Origami's devices (see devices.js); info is what
 * it found, or null for a device this player has no frame for.
 */
export function deviceFromEditorData(editorData, find) {
  const ed = editorData || {};
  const key = typeof ed.selectedDevice === 'string' && ed.selectedDevice ? ed.selectedDevice : 'iPhone6';
  const info = (find && find(key)) || null;
  const known = info ? [info.size[0], info.size[1], info.scale, info.type] : DEVICES[key];
  let [width, height] = Array.isArray(ed.selectedScreenSize) ? ed.selectedScreenSize.map(Number) : [0, 0];
  if (!(width > 0 && height > 0)) [width, height] = known || DEVICES.iPhone6;
  const scale = Number(ed.selectedScreenScale) > 0 ? Number(ed.selectedScreenScale) : known ? known[2] : 2;
  const type = typeof ed.selectedType === 'string' && ed.selectedType ? ed.selectedType : known ? known[3] : 'phone';
  return { key, width, height, scale, type, info };
}

// The system cursor for each cursor of the Mouse Cursor patch (MouseCursorType).
const CURSORS = [
  '', 'none', 'default', 'default', 'text', 'crosshair', 'grabbing', 'grab', 'pointer', 'w-resize', 'e-resize',
  'ew-resize', 'n-resize', 's-resize', 'ns-resize', 'default', 'vertical-text', 'not-allowed', 'alias', 'copy', 'context-menu',
];
// What a text field's keyboard type asks of an on-screen keyboard (KeyboardType).
const INPUT_MODES = { 3: 'url', 4: 'numeric', 5: 'tel', 7: 'email', 8: 'decimal', 10: 'search', 11: 'numeric' };

// Keys as the native viewer names them (NSEvent characters).
const KEYS = {
  ArrowUp: '\uf700', ArrowDown: '\uf701', ArrowLeft: '\uf702', ArrowRight: '\uf703',
  Enter: '\r', Tab: '\t', Escape: '\u001b', Backspace: '\u007f', Delete: '\uf728',
};
const MOUSE_ID = 1;

// One of Origami's devices, as the player keeps the one it plays on.
export const deviceOf = info => ({ key: info.key, width: info.size[0], height: info.size[1], scale: info.scale, type: info.type, info });

export class Player {
  /** @param stage the element the prototype's screen is drawn in (sized in points) */
  static async create(createModule, stage) {
    const p = new Player();
    p.stage = stage;
    p.engine = await Engine.create(createModule, { measureText });
    p.renderer = new Renderer(p.engine, stage);
    p.loaded = false;
    p.paused = false;
    p.scale = 1;
    p.pointers = new Map();
    p.keys = new Set();
    p.hover = null;
    p.scroll = [0, 0];
    p.sounds = new Map();
    p.muted = false;
    p.onFrame = null;
    p.onError = null;
    p.findDevice = null;
    // The text field being typed in: the engine names its layer, and keys go
    // to a hidden field whose text is sent back (as the native viewer does).
    p.typing = { key: '', path: null, text: '', enter: false, send: false, changedFrame: 0, field: p._typingField() };
    p._tick = p._tick.bind(p);
    p._listen();
    if (document.fonts && document.fonts.addEventListener) {
      // Text measured before a font finished loading must be measured again.
      document.fonts.addEventListener('loadingdone', () => {
        resetTextMeasurements();
        p.engine.textCache.clear();
      });
    }
    return p;
  }

  /** Loads a .origami file's bytes; returns {ok, device, ...} or {ok:false, error}. */
  load(bytes) {
    this.stop();
    this.renderer.reset();
    this._stopSounds();
    this.engine.textCache.clear();
    const result = this.engine.load(bytes);
    this.loaded = !!result.ok;
    if (!result.ok) return result;
    this.device = deviceFromEditorData(result.editorData, this.findDevice);
    this.renderer.statusBar = this.engine.mentions('ios.StatusBar');
    this._sendDevice();
    this._endTyping();
    this.lastFrame = 0;
    this.pointers.clear();
    this.keys.clear();
    this.openedUrls = new Set();
    this.paused = false;
    this.renderer.setPaused(false);
    result.device = this.device;
    return result;
  }

  /** Plays the prototype on another of Origami's devices (an entry of devices.js). */
  setDevice(info) {
    if (!this.loaded || !info) return;
    this.device = deviceOf(info);
    this._sendDevice();
  }

  // Draws the prototype as it is now, before the page is next painted. What
  // follows from a change of screen takes the engine a few steps.
  settle(steps = 4) {
    if (!this.loaded || this.paused || !this.raf) return;
    const now = performance.now();
    for (let i = 0; i < steps; i++) this._frame(now + i);
    this.lastTick = now;
  }

  _sendDevice() {
    const d = this.device;
    const info = d.info;
    const size = [d.width, d.height];
    const wide = d.width > d.height;
    const landscape = wide && (d.type === 'phone' || d.type === 'tablet');
    // A pointer is a mouse on a computer, and a finger elsewhere.
    d.mouseInput = info ? !!info.mouse : d.type === 'computer' || d.type === 'window' || d.type === 'tv';
    this.engine.setConfig('deviceInfo', {
      key: d.key,
      deviceIdentifier: (info && info.identifier) || d.key,
      displayName: (info && info.name) || d.key,
      screenSize: size,
      defaultScreenSize: size,
      defaultInterfaceOrientationScreenSize: size,
      // The parts of the screen a device covers (status bar, home indicator): top, left, bottom, right.
      safeArea: info ? (wide ? info.safe.landscape : info.safe.portrait) : [0, 0, 0, 0],
      screenScale: d.scale,
      deviceCornerRadius: (info && info.radius) || 0,
      defaultDeviceOrientation: landscape ? 'LandscapeLeft' : 'Portrait',
      viewerWindowNative: d.type === 'window',
      mouseInput: d.mouseInput,
      platform: (info && info.platform) || (/^(iPhone|iPad|AppleWatch)/.test(d.key) ? 'iOS' : /^Mac|^Apple/.test(d.key) ? 'macOS' : 'Android'),
      type: d.type,
    });
    if (!d.mouseInput) this.stage.style.cursor = '';
  }

  start() {
    if (!this.loaded || this.raf) return;
    this.lastTick = 0;
    this.raf = requestAnimationFrame(this._tick);
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  unload() {
    this.stop();
    this.renderer.reset();
    this._stopSounds();
    this.pointers.clear();
    this.keys.clear();
    this.hover = null;
    this.loaded = false;
    this._endTyping();
  }

  setPaused(paused) {
    this.paused = paused;
    this.renderer.setPaused(paused);
    for (const s of this.sounds.values()) {
      if (paused) { s.wasPlaying = !s.audio.paused; s.audio.pause(); } else if (s.wasPlaying) s.audio.play().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = muted;
    this.renderer.muted = muted;
    for (const s of this.sounds.values()) s.audio.muted = muted;
    for (const n of this.renderer.videos.values()) if (n.video) n.video.muted = muted;
  }

  restart() {
    if (!this.loaded) return;
    this.engine.restart();
    this.lastFrame = 0;
    this._stopSounds();
    this.pointers.clear();
    this._endTyping();
    if (this.paused) this._frame(performance.now());
  }

  _tick(now) {
    this.raf = requestAnimationFrame(this._tick);
    // The engine runs at 60 frames a second; skip the extra frames of faster displays.
    if (now - this.lastTick < 1000 / 60 - 3) return;
    this.lastTick = now;
    if (this.paused) return;
    try {
      this._frame(now);
    } catch (err) {
      this.stop();
      console.error(err);
      if (this.onError) this.onError(err);
    }
  }

  _frame(now) {
    const e = this.engine;
    const time = now / 1000;
    e.sendInput(this._input(), time);
    e.step(time);
    e.pump();
    const res = e.getLayers(time, this.lastFrame);
    if (res) {
      const layers = res.unpack();
      const frame = Number(layers.engineFrameNumber);
      const size = this.renderer.update(layers);
      this.lastFrame = frame;
      this._textStatus(layers.textInput, frame);
      if (this.onFrame) this.onFrame(size, frame);
    }
    if (this.device.mouseInput) this._mouseCursor(time);
    this._updateSounds(time);
    this._openUrl(time);
  }

  // ---- mouse cursor ----

  // On a device with a mouse, the cursor is the one the prototype asks for.
  _mouseCursor(time) {
    const res = this.engine.getMouseCursor(time);
    const info = res && res.cursorInfo();
    const cursor = (info && CURSORS[info.cursor()]) || '';
    if (this.stage.style.cursor !== cursor) this.stage.style.cursor = cursor;
  }

  // ---- typing ----

  _typingField() {
    const field = document.createElement('textarea');
    field.className = 'og-typing';
    field.setAttribute('aria-label', 'Text field of the prototype');
    field.autocomplete = 'off';
    field.autocapitalize = 'off';
    field.spellcheck = false;
    field.tabIndex = -1;
    document.body.appendChild(field);
    const changed = () => {
      const t = this.typing;
      t.changedFrame = this.lastFrame + 1;
      t.send = true;
    };
    field.addEventListener('input', () => {
      this.typing.text = field.value;
      changed();
    });
    field.addEventListener('keydown', ev => {
      if (ev.isComposing) return;
      if (ev.key === 'Enter') {
        // Return is the field's action key; the prototype decides what it does.
        ev.preventDefault();
        this.typing.enter = true;
        changed();
      } else if (/^(Arrow|Home|End|Page)/.test(ev.key)) {
        // Text is added and removed at its end only, as in the native viewer.
        ev.preventDefault();
      }
    });
    const toEnd = () => { try { field.setSelectionRange(field.value.length, field.value.length); } catch {} };
    field.addEventListener('focus', toEnd);
    return field;
  }

  // What the engine says about text editing, each frame (ITextInputManager).
  _textStatus(status, frame) {
    const t = this.typing;
    const path = status && status.editingTextLayerPath;
    const key = path && path.path && path.path.length ? path.path.map(e => e.patchId + ':' + e.loopIndex).join('/') : '';
    const text = status && typeof status.currentText === 'string' ? status.currentText : '';
    if (key !== t.key) {
      if (!key) { this._endTyping(); return; }
      t.key = key;
      t.path = path;
      t.text = text;
      t.enter = false;
      t.send = false;
      t.field.value = text;
      t.field.inputMode = INPUT_MODES[Number(status.keyboard)] || 'text';
      t.field.focus({ preventScroll: true });
    } else if (key && frame > t.changedFrame && t.field.value !== text) {
      // The prototype changed the text itself (and has seen what was typed).
      t.field.value = text;
      t.text = text;
    }
  }

  _endTyping() {
    const t = this.typing;
    if (!t) return;
    const had = document.activeElement === t.field;
    t.key = '';
    t.path = null;
    t.send = false;
    t.enter = false;
    t.field.value = '';
    if (had) this.stage.focus({ preventScroll: true });
  }

  // ---- input ----

  _point(ev) {
    const r = this.stage.getBoundingClientRect();
    const sx = r.width / (this.stage.offsetWidth || 1), sy = r.height / (this.stage.offsetHeight || 1);
    return [(ev.clientX - r.left) / (sx || 1), (ev.clientY - r.top) / (sy || 1)];
  }

  _listen() {
    const el = this.stage;
    el.addEventListener('pointerdown', ev => {
      if (!this.loaded) return;
      ev.preventDefault();
      // Keys go to the prototype, or to its text field while one is being typed in.
      (this.typing.key ? this.typing.field : el).focus({ preventScroll: true });
      try { el.setPointerCapture(ev.pointerId); } catch {}
      const [x, y] = this._point(ev);
      const mouse = ev.pointerType === 'mouse';
      this.pointers.set(ev.pointerId, {
        id: mouse ? MOUSE_ID : ev.pointerId + 16,
        x, y, began: true, ended: false, sent: false,
        button: mouse ? (ev.button === 2 ? 2 : ev.button === 1 ? 3 : 1) : 0,
        force: ev.pressure > 0 && ev.pointerType !== 'mouse' ? ev.pressure : mouse ? 0 : 1,
      });
    });
    el.addEventListener('pointermove', ev => {
      const [x, y] = this._point(ev);
      const p = this.pointers.get(ev.pointerId);
      if (p && !p.ended) { p.x = x; p.y = y; }
      if (ev.pointerType === 'mouse') this.hover = { x, y };
    });
    const end = ev => {
      const p = this.pointers.get(ev.pointerId);
      // A touch is always shown to the engine for a frame, however short.
      if (p) p.ended = true;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', ev => { if (ev.pointerType === 'mouse') this.hover = null; });
    // A press on the screen must not take the keys from a text field being typed in.
    el.addEventListener('mousedown', ev => { if (this.typing.key) ev.preventDefault(); });
    el.addEventListener('contextmenu', ev => ev.preventDefault());
    el.addEventListener('dragstart', ev => ev.preventDefault());
    el.addEventListener('wheel', ev => {
      if (!this.loaded) return;
      ev.preventDefault();
      const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
      this.scroll[0] -= ev.deltaX * unit;
      this.scroll[1] -= ev.deltaY * unit;
    }, { passive: false });
    el.addEventListener('keydown', ev => {
      if (!this.loaded || ev.metaKey || ev.ctrlKey) return;
      const key = KEYS[ev.key] || (ev.key.length === 1 ? ev.key : null);
      if (!key) return;
      ev.preventDefault();
      this.keys.add(key);
    });
    el.addEventListener('keyup', ev => {
      const key = KEYS[ev.key] || (ev.key.length === 1 ? ev.key : null);
      if (!key) return;
      this.keys.delete(key);
      // Releasing shift changes the character a key reports; drop both.
      this.keys.delete(key.toLowerCase());
      this.keys.delete(key.toUpperCase());
    });
    el.addEventListener('blur', () => this.keys.clear());
  }

  _input() {
    const e = this.engine;
    const input = new WireRendererUpdateInputRequestFT();
    input.isPrimary = true;
    // What Device Info gives as the device's appearance: the page's own.
    input.appearance = document.documentElement.classList.contains('dark') ? DeviceAppearance.Dark : DeviceAppearance.Light;
    input.frameNumber = BigInt(this.lastFrame);
    input.clientButtons = new ClientButtonsFT();
    for (const [pointerId, p] of this.pointers) {
      if (p.ended && p.sent) {
        e.touchEnd(p.id);
        this.pointers.delete(pointerId);
        continue;
      }
      const touch = e.touch(p.id, p.x, p.y, p.force, p.button, p.began ? 0 : 1);
      p.began = false;
      p.sent = true;
      if (touch) input.currentTouches.push(touch);
    }
    if (this.hover) {
      const hover = e.touch(MOUSE_ID, this.hover.x, this.hover.y, 0, 0, 2);
      if (hover) {
        input.mouseHovers.push(hover);
        const position = new TouchFT();
        position.identifier = BigInt(MOUSE_ID);
        position.location = hover.location;
        input.mousePosition = position;
      }
    }
    const t = this.typing;
    if (t.send && t.path) {
      input.textInput = new RendererTextInputFT(t.path, BigInt(t.changedFrame), t.text, t.enter, 0, false, 0);
      t.send = false;
      t.enter = false;
    }
    input.keysDown = [...this.keys];
    if (this.scroll[0] || this.scroll[1]) {
      input.mouseScrollingDelta = new FloatVec2FT(this.scroll[0], this.scroll[1]);
      this.scroll = [0, 0];
    }
    if (this.urlAck) {
      input.openUrlresponse = new OpenURLResponseFT(this.urlAck, true);
      this.urlAck = null;
    }
    const videos = this.renderer.videoStates();
    if (videos.length) {
      input.timedAssetInfos = new MapPatchIndexPathTimedAssetInfoT(videos.map(v =>
        new PatchIndexPathTimedAssetInfoT(v.layerPath, new TimedAssetInfoFT(
          Number.isFinite(v.duration) ? new OptionalFloatT(true, v.duration) : null,
          new OptionalFloatT(true, v.currentTime),
          v.width ? new FloatVec2FT(v.width, v.height) : null))));
    }
    return input;
  }

  // ---- sound ----

  _updateSounds(time) {
    const res = this.engine.getSounds(time);
    const playing = res && res.sounds();
    const count = playing ? playing.settingsLength() : 0;
    const seen = new Set();
    for (let i = 0; i < count; i++) {
      const s = playing.settings(i).unpack();
      if (!s.sound || s.sound === 0n) continue;
      const key = (s.playerPath ? s.playerPath.path.map(p => p.patchId + ':' + p.loopIndex).join('/') : '') + '|' + s.sound;
      seen.add(key);
      let entry = this.sounds.get(key);
      if (!entry) {
        const resource = this.renderer.resources.get(s.sound);
        if (!resource) continue;
        const audio = new Audio(resource.url);
        audio.preload = 'auto';
        entry = { audio, playing: false };
        this.sounds.set(key, entry);
      }
      const a = entry.audio;
      a.loop = !!s.loop;
      a.muted = this.muted;
      a.volume = Math.min(1, Math.max(0, s.volume));
      if (s.rate > 0) a.playbackRate = Math.min(4, Math.max(0.25, s.rate));
      if (s.reset) a.currentTime = 0;
      if (s.play && !entry.playing) {
        entry.playing = true;
        if (a.ended) a.currentTime = 0;
        a.play().catch(() => {});
      } else if (!s.play && entry.playing) {
        entry.playing = false;
        a.pause();
      }
    }
    for (const [key, entry] of this.sounds) {
      if (!seen.has(key) && entry.playing) {
        entry.playing = false;
        entry.audio.pause();
      }
    }
  }

  _stopSounds() {
    for (const s of this.sounds.values()) s.audio.pause();
    this.sounds.clear();
  }

  _openUrl(time) {
    const res = this.engine.getOpenURL(time);
    if (!res) return;
    const r = res.unpack();
    const url = r && typeof r.url === 'string' ? r.url : null;
    if (!url) return;
    // Tell the engine the request was taken, and let the page decide what to do with it.
    this.urlAck = url;
    if (this.onOpenUrl) this.onOpenUrl(url);
  }
}
