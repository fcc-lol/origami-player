// Thin wrapper over the WebAssembly engine: load a prototype, send wire
// requests (flatbuffers, the same protocol the native renderer speaks).
import * as fb from 'flatbuffers';
import { WireRendererRequestFT, WireRendererRequestF } from './gen/diamond/engine/wire-renderer-request-f';
import { WireRendererResponseF } from './gen/diamond/engine/wire-renderer-response-f';
import { WireRendererRequestType as RT } from './gen/diamond/engine/wire-renderer-request-type';
import { WireGetLayersRequestFT } from './gen/diamond/engine/wire-get-layers-request-f';
import { WireStepRequestFT } from './gen/diamond/engine/wire-step-request-f';
import { WireGetResourceRequestFT } from './gen/diamond/engine/wire-get-resource-request-f';
import { WireGetSoundsRequestFT } from './gen/diamond/engine/wire-get-sounds-request-f';
import { WireGetMouseCursorRequestFT } from './gen/diamond/engine/wire-get-mouse-cursor-request-f';
import { WireGetOpenURLRequestFT } from './gen/diamond/engine/wire-get-open-urlrequest-f';
import { TextSettingsF } from './gen/diamond/engine/text-settings-f';
import { TouchF } from './gen/diamond/engine/touch-f';
import { RenderLayerHierarchyF } from './gen/diamond/engine/render-layer-hierarchy-f';
import { PatchIndexPathFT } from './gen/diamond/engine/patch-index-path-f';

export { RT as RequestType };

export class Engine {
  /** @param createModule the Emscripten factory (engine/origami.js default export) */
  static async create(createModule, host) {
    const e = new Engine();
    e.host = host;
    e.textCache = new Map();
    e.m = await createModule({
      host: {
        measureText: (bytes, w, h) => {
          // The engine asks for the same text many times; answer from a cache
          // keyed by the settings' bytes.
          let key = w + '|';
          for (let i = 0; i < bytes.length; i += 4096) {
            key += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
          }
          let result = e.textCache.get(key);
          if (!result) {
            const settings = TextSettingsF.getRootAsTextSettingsF(new fb.ByteBuffer(bytes.slice())).unpack();
            result = host.measureText(settings, w, h);
            if (e.textCache.size > 5000) e.textCache.clear();
            e.textCache.set(key, result);
          }
          return result;
        },
      },
      print: s => console.log('[engine]', s),
      printErr: s => console.warn('[engine]', s),
    });
    e.builder = new fb.Builder(4096);
    e.docCount = 0;
    return e;
  }

  _str(s) {
    const n = this.m.lengthBytesUTF8(s) + 1;
    const p = this.m._malloc(n);
    this.m.stringToUTF8(s, p, n);
    return p;
  }

  /** Loads a .origami file's bytes. Returns {ok, editorData, ...} or {ok:false, error}. */
  load(bytes) {
    const m = this.m;
    const FS = m.FS;
    const rmrf = path => {
      let st;
      try { st = FS.stat(path); } catch { return; }
      if (FS.isDir(st.mode)) {
        for (const n of FS.readdir(path)) if (n !== '.' && n !== '..') rmrf(path + '/' + n);
        FS.rmdir(path);
      } else {
        FS.unlink(path);
      }
    };
    // Each load gets fresh directories; drop the previous document's files.
    rmrf('/doc');
    FS.mkdir('/doc');
    const id = ++this.docCount;
    const file = `/doc/prototype${id}.origami`;
    FS.writeFile(file, bytes);
    const a = this._str(file), b = this._str(`/doc/unzipped${id}`), c = this._str(`/doc/cache${id}`);
    let result;
    try {
      result = JSON.parse(m.UTF8ToString(m._og_load(a, b, c)));
    } catch (err) {
      result = { ok: false, error: String(err && err.message || err) };
    }
    m._free(a); m._free(b); m._free(c);
    try { FS.unlink(file); } catch {}
    return result;
  }

  /** Whether the loaded document's graph has this name in it. */
  mentions(name) {
    const FS = this.m.FS, root = `/doc/unzipped${this.docCount}`;
    const wanted = new TextEncoder().encode(name);
    const has = bytes => {
      for (let i = bytes.indexOf(wanted[0]); i >= 0; i = bytes.indexOf(wanted[0], i + 1)) {
        let j = 1;
        while (j < wanted.length && bytes[i + j] === wanted[j]) j++;
        if (j === wanted.length) return true;
      }
      return false;
    };
    const look = dir => FS.readdir(dir).some(n => {
      if (n === '.' || n === '..') return false;
      const path = `${dir}/${n}`;
      return FS.isDir(FS.stat(path).mode) ? look(path) : n === 'graph' && has(FS.readFile(path));
    });
    try { return look(root); } catch { return false; }
  }

  setConfig(key, value) {
    const k = this._str(key), v = this._str(JSON.stringify(value));
    const ok = this.m._og_set_config(k, v);
    this.m._free(k); this.m._free(v);
    return !!ok;
  }

  restart() { this.m._og_restart(); }
  pump() { this.m._og_pump(); }

  /** Sends a request object (WireRendererRequestFT); returns the response accessor or null. */
  request(req) {
    const m = this.m, b = this.builder;
    b.clear();
    b.finish(req.pack(b));
    const bytes = b.asUint8Array();
    const p = m._malloc(bytes.length);
    m.HEAPU8.set(bytes, p);
    const out = m._og_request(p, bytes.length);
    m._free(p);
    if (!out) return null;
    const size = m._og_result_size();
    // A view into the engine's memory: valid until the next request.
    const bb = new fb.ByteBuffer(m.HEAPU8.subarray(out, out + size));
    return WireRendererResponseF.getRootAsWireRendererResponseF(bb);
  }

  _req(type, time) {
    const r = new WireRendererRequestFT();
    r.requestType = type;
    r.currentTime = time ?? 0;
    return r;
  }

  sendInput(input, time) {
    const r = this._req(RT.UPDATE_CLIENT_STATE, time);
    r.updateInputRequest = input;
    this.request(r);
  }

  step(time) {
    const r = this._req(RT.STEP_FRAME, time);
    r.stepRequest = new WireStepRequestFT();
    this.request(r);
  }

  /** Returns WireGetLayersResponseF (accessor) for layers changed since lastRenderedFrame. */
  getLayers(time, lastRenderedFrame) {
    const r = this._req(RT.GET_LAYERS, time);
    r.getLayersRequest = new WireGetLayersRequestFT(time, true, BigInt(lastRenderedFrame));
    const res = this.request(r);
    return res && res.getLayersResponse();
  }

  getSounds(time) {
    const r = this._req(RT.GET_SOUNDS, time);
    r.getSoundsRequest = new WireGetSoundsRequestFT();
    const res = this.request(r);
    return res && res.getSoundsResponse();
  }

  getMouseCursor(time) {
    const r = this._req(RT.GET_MOUSE_CURSOR, time);
    r.getMouseCursorRequest = new WireGetMouseCursorRequestFT();
    const res = this.request(r);
    return res && res.getMouseCursorResponse();
  }

  getOpenURL(time) {
    const r = this._req(RT.OPEN_URL, time);
    r.getOpenUrlrequest = new WireGetOpenURLRequestFT();
    const res = this.request(r);
    return res && res.getOpenUrlresponse();
  }

  /**
   * The engine Touch (TouchFT) for a pointer at (x, y), in points from the top
   * left of the screen; the engine hit-tests it against the layers.
   * mode: 0 the touch begins, 1 it continues, 2 a mouse hover.
   */
  touch(identifier, x, y, force, button, mode) {
    const m = this.m;
    const out = m._og_touch(identifier, x, y, force, button, mode);
    if (!out) return null;
    const bytes = m.HEAPU8.subarray(out, out + m._og_result_size());
    return TouchF.getRootAsTouchF(new fb.ByteBuffer(bytes)).unpack();
  }

  touchEnd(identifier) { this.m._og_touch_end(identifier); }

  /** The frame at which the layer hierarchy last changed. */
  hierarchyFrame() { return this.m._og_hierarchy_frame(); }

  /** The full layer hierarchy (RenderLayerHierarchyFT). */
  hierarchy() {
    const m = this.m;
    const out = m._og_hierarchy();
    if (!out) return null;
    const bytes = m.HEAPU8.subarray(out, out + m._og_result_size());
    return RenderLayerHierarchyF.getRootAsRenderLayerHierarchyF(new fb.ByteBuffer(bytes)).unpack();
  }

  /**
   * SVG path data of a layer's outline (see og_layer_outline): its shape path
   * stretched to w x h, or its rounded rectangle/ellipse inset by `adjustment`.
   */
  layerOutline(layerPath, w, h, adjustment = 0, minRadius = 0) {
    const m = this.m;
    const b = this.pathBuilder || (this.pathBuilder = new fb.Builder(256));
    b.clear();
    b.finish(layerPath.pack(b));
    const bytes = b.asUint8Array();
    const p = m._malloc(bytes.length);
    m.HEAPU8.set(bytes, p);
    const d = m.UTF8ToString(m._og_layer_outline(p, w, h, adjustment, minRadius));
    m._free(p);
    return d;
  }

  /** Returns WireGetResourceResponseF with the file's data. */
  getResource(id) {
    const r = this._req(RT.GET_RESOURCE, 0);
    r.getResourceRequest = new WireGetResourceRequestFT(BigInt(id), true, BigInt(0), BigInt(0));
    const res = this.request(r);
    return res && res.getResourceResponse();
  }
}
