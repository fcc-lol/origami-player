// Runs a loaded prototype: each animation frame it sends the user's input to
// the engine, steps it, and hands the changed layers to the renderer. This is
// the loop of the native viewer (DREvaluator), in one thread.
import { Renderer } from './renderer.js';
import { measureText, resetTextMeasurements } from './text.js';
import { Engine, RequestType } from './engine.js';
import { WireRendererUpdateInputRequestFT } from './gen/diamond/engine/wire-renderer-update-input-request-f';
import { TouchFT } from './gen/diamond/engine/touch-f';
import { FloatVec2FT } from './gen/diamond/engine/float-vec2f';
import { ClientButtonsFT } from './gen/diamond/engine/client-buttons-f';
import { OpenURLResponseFT } from './gen/diamond/engine/open-urlresponse-f';
import { OptionalFloatT } from './gen/diamond/engine/optional-float';
import { TimedAssetInfoFT } from './gen/diamond/engine/timed-asset-info-f';
import { PatchIndexPathTimedAssetInfoT } from './gen/diamond/engine/patch-index-path-timed-asset-info';
import { MapPatchIndexPathTimedAssetInfoT } from './gen/diamond/engine/map-patch-index-path-timed-asset-info';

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

/** The device a document was made for: {key, width, height, scale, type}. */
export function deviceFromEditorData(editorData) {
  const ed = editorData || {};
  const key = typeof ed.selectedDevice === 'string' && ed.selectedDevice ? ed.selectedDevice : 'iPhone6';
  const known = DEVICES[key];
  let [width, height] = Array.isArray(ed.selectedScreenSize) ? ed.selectedScreenSize.map(Number) : [0, 0];
  if (!(width > 0 && height > 0)) [width, height] = known || DEVICES.iPhone6;
  const scale = Number(ed.selectedScreenScale) > 0 ? Number(ed.selectedScreenScale) : known ? known[2] : 2;
  const type = typeof ed.selectedType === 'string' && ed.selectedType ? ed.selectedType : known ? known[3] : 'phone';
  return { key, width, height, scale, type };
}

// Keys as the native viewer names them (NSEvent characters).
const KEYS = {
  ArrowUp: '\uf700', ArrowDown: '\uf701', ArrowLeft: '\uf702', ArrowRight: '\uf703',
  Enter: '\r', Tab: '\t', Escape: '\u001b', Backspace: '\u007f', Delete: '\uf728',
};
const MOUSE_ID = 1;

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
    this.device = deviceFromEditorData(result.editorData);
    this._sendDevice();
    this.lastFrame = 0;
    this.pointers.clear();
    this.keys.clear();
    this.openedUrls = new Set();
    this.paused = false;
    this.renderer.setPaused(false);
    result.device = this.device;
    return result;
  }

  _sendDevice() {
    const d = this.device;
    const size = [d.width, d.height];
    const landscape = d.width > d.height && (d.type === 'phone' || d.type === 'tablet');
    this.engine.setConfig('deviceInfo', {
      key: d.key,
      deviceIdentifier: d.key,
      displayName: d.key,
      screenSize: size,
      defaultScreenSize: size,
      defaultInterfaceOrientationScreenSize: size,
      safeArea: [0, 0, 0, 0],
      screenScale: d.scale,
      deviceCornerRadius: 0,
      defaultDeviceOrientation: landscape ? 'LandscapeLeft' : 'Portrait',
      viewerWindowNative: d.type === 'window',
      mouseInput: d.type === 'computer' || d.type === 'window',
      platform: /^(iPhone|iPad|AppleWatch)/.test(d.key) ? 'iOS' : /^Mac|^Apple/.test(d.key) ? 'macOS' : 'Android',
      type: d.type,
    });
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
      if (this.onFrame) this.onFrame(size, frame);
    }
    this._updateSounds(time);
    this._openUrl(time);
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
      el.focus({ preventScroll: true });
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
