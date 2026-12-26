// Draws the engine's render layers with DOM elements. It follows the native
// Core Animation renderer (Apps/Diamond/Renderer in origami-oss): a layer is
// placed by its origin and pivot, transformed, filled, clipped, bordered and
// shadowed the same way, with its sublayers inside it.
//
// Each layer is:
//   el  (.og-l)  position, transform, opacity, blend mode, shadow
//     c (.og-c)  fill, image, corner radius, clipping; own content, then sublayers
//     b (.og-b)  border, above the content and not clipped by it
import { cssColor, cssPaintImage, firstColor, isGradient, isVisiblePaint, svgPaint } from './paint.js';
import { buildText, fontFor, measureText } from './text.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
let maskSerial = 0;

// The size of an image layer with an automatic dimension: both automatic is
// the image's own size; one automatic follows the other at the image's shape.
function autoImageSize(L, image, w, h) {
  if (!image || image.kind !== 'image' || !image.width || !image.height) return [w, h];
  const iw = image.width / image.scale, ih = image.height / image.scale;
  if (L.widthIsAuto && L.heightIsAuto) return [iw, ih];
  if (L.heightIsAuto) return [w, w * ih / iw];
  if (L.widthIsAuto) return [h * iw / ih, h];
  return [w, h];
}

// The time as a status bar has it, with no AM or PM.
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
export function timeNow() {
  const parts = timeFormat.formatToParts(new Date());
  const part = type => (parts.find(p => p.type === type) || { value: '' }).value;
  return `${part('hour')}:${part('minute')}`;
}

// 2D affine transforms [a, b, c, d, e, f], as in CSS matrix().
const IDENTITY = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return null;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
const MASK_IMAGES = typeof navigator !== 'undefined' && /^Apple/.test(navigator.vendor || '');

// How far a mask reaches past a layer that does not clip its sublayers.
const MASK_REACH = 1500;
let clipSerial = 0;

// RenderLayerType
const T = {
  DEFAULT: 0, TEXT: 1, SHAPE: 2, MODEL: 3, PARTICLE: 4, GRADIENT: 5, VIDEO: 6, COLOR_FILL: 7,
  PRIVATE_BLUR: 8, HLS: 9, KEYFRAMES1: 10, STANDARD_SHAPE: 11, KEYFRAMES: 12, ILLUSTRATION: 13,
  STATIC_MAP: 14, IMAGE: 15, LOTTIE: 16, PRIVATE_REFLECTIVE_LAYER: 17, EMBODIMENT_LAYER: 18,
  SCENE_GROUP: 19, SHADER: 20, CLONE_LAYER: 21, PRIVATE_REFLECTIVE_CONTAINER: 22,
  PRIVATE_REFLECTIVE_ELEMENT: 23, MAP_VIEW: 24, VIEW_3D: 25, MODEL_3D: 26, GROUP_3D: 27,
};
const NO_SUBLAYERS = new Set([
  T.GRADIENT, T.HLS, T.KEYFRAMES1, T.KEYFRAMES, T.PRIVATE_BLUR, T.PRIVATE_REFLECTIVE_LAYER,
  T.CLONE_LAYER, T.VIDEO, T.STATIC_MAP, T.LOTTIE, T.VIEW_3D, T.MODEL_3D, T.GROUP_3D,
]);
// Layer types this renderer has no drawing for (they show as their plain box).
const UNSUPPORTED = {
  [T.PARTICLE]: 'Particle emitter', [T.HLS]: 'Streaming video', [T.KEYFRAMES1]: 'Keyframes animation',
  [T.KEYFRAMES]: 'Keyframes animation', [T.STATIC_MAP]: 'Map', [T.LOTTIE]: 'Lottie animation',
  [T.SHADER]: 'Shader', [T.CLONE_LAYER]: 'Clone layer', [T.MAP_VIEW]: 'Map', [T.VIEW_3D]: '3D view',
  [T.MODEL_3D]: '3D model', [T.GROUP_3D]: '3D group', [T.PRIVATE_REFLECTIVE_LAYER]: 'Glass material',
  [T.PRIVATE_REFLECTIVE_CONTAINER]: 'Glass material',
};
const BLEND = [
  'normal', 'darken', 'multiply', 'color-burn', 'lighten', 'screen', 'color-dodge', 'overlay',
  'soft-light', 'hard-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
  'plus-lighter', 'normal',
];
const MODE = { ASPECT_FILL: 0, ASPECT: 1, RESIZE: 2, TILE: 3 }; // ContentMode
const BORDER = { INSIDE: 0, CENTER: 1, OUTSIDE: 2 }; // BorderPosition
const ELLIPSE = 1; // StandardShape
const CAPS = ['butt', 'round', 'square'];
const JOINS = ['miter', 'round', 'bevel'];

// A spring settling around 1 is there: less than a shade of grey is not worth
// drawing the layer apart for, which can change how a blur in it looks.
const opacityOf = L => (L.opacity >= 0.996 ? '' : String(Math.max(0, L.opacity)));

export const keyOf = layerPath => {
  const p = layerPath && layerPath.path;
  if (!p || !p.length) return '';
  let k = '';
  for (let i = 0; i < p.length; i++) k += (i ? '/' : '') + p[i].patchId + ':' + p[i].loopIndex;
  return k;
};

const px = v => +v.toFixed(3) + 'px';
const n3 = v => +v.toFixed(4);

function sniffMime(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x41) return 'audio/wav';
  if (b[0] === 0x3c || (b[0] === 0xef && b[3] === 0x3c)) return 'image/svg+xml';
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand.startsWith('M4A')) return 'audio/mp4';
    if (brand === 'qt  ') return 'video/quicktime';
    return 'video/mp4';
  }
  if ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (b[0] === 0x46 && b[1] === 0x4f && b[2] === 0x52 && b[3] === 0x4d) return 'audio/aiff';
  if (b[0] === 0x63 && b[1] === 0x61 && b[2] === 0x66 && b[3] === 0x66) return 'audio/x-caf';
  return 'application/octet-stream';
}

/** The prototype's media, fetched from the engine once and kept as object URLs. */
export class Resources {
  constructor(engine) {
    this.engine = engine;
    this.cache = new Map();
  }

  /** {url, mime, width, height, scale} for a resource ID, or null. */
  get(id) {
    const key = String(id);
    if (this.cache.has(key)) return this.cache.get(key);
    let entry = null;
    try {
      const res = this.engine.getResource(id);
      if (res) {
        for (const kind of ['image', 'video', 'sound']) {
          const part = res[kind]();
          const file = part && part.file();
          const data = file && file.dataArray();
          if (!data || !data.length) continue;
          const bytes = data.slice(); // copy out of the engine's memory
          const mime = sniffMime(bytes);
          entry = {
            kind,
            mime,
            url: URL.createObjectURL(new Blob([bytes], { type: mime })),
            width: Number(part.width()) || 0,
            height: Number(part.height()) || 0,
            scale: kind === 'image' ? part.scale() || 1 : 1,
          };
          break;
        }
      }
    } catch (err) {
      console.warn('resource', key, err);
    }
    this.cache.set(key, entry);
    return entry;
  }

  clear() {
    for (const e of this.cache.values()) if (e) URL.revokeObjectURL(e.url);
    this.cache.clear();
  }
}

export class Renderer {
  constructor(engine, root) {
    this.engine = engine;
    this.root = root;
    this.resources = new Resources(engine);
    this.currentTime = false; // the status bar's clock: the time now, or 9:41
    this.reset();
  }

  reset() {
    this.layers = new Map(); // key -> RenderLayerFT (latest)
    this.nodes = new Map(); // key -> node
    this.masks = new Map(); // key -> mask group
    this.maskOf = new Map(); // key of a layer in a mask's tree -> mask group
    this.videos = new Map(); // key -> node (video layers)
    this.blurs = new Set(); // nodes of blur layers
    this.thinned = new Map(); // element -> the layer whose opacity it has by itself (see thinMaterials)
    this.thinFills = new Set(); // layers whose own fill is faded with them
    this.flat = new Set(); // content drawn flat before it is turned (see fitBlurs)
    this.maskDefs = null; // holds the masks of single elements (see setMask)
    this.hierarchyFrame = -2;
    this.tree = null;
    this.unsupported = new Set();
    this.statusBar = false; // whether the document has Origami's status bar
    this.clocks = new Map(); // key -> its text layer with no text, the time it shows
    this.screenWidth = 375;
    this.root.textContent = '';
    this.resources.clear();
  }

  /** Applies a WireGetLayersResponseFT. Returns the root layer's size, or null. */
  update(response) {
    const rs = response.renderState;
    if (!rs) return null;
    const full = Number(rs.sparseUpdateAfterFrame) === 0;
    const dirty = new Set();
    if (full) { this.layers.clear(); this.clocks.clear(); }
    const list = (rs.layers && rs.layers.value) || [];
    for (let i = 0; i < list.length; i++) {
      const layer = list[i].second;
      if (!layer) continue;
      const key = keyOf(layer.layerPath);
      this.layers.set(key, layer);
      dirty.add(key);
    }
    const rootLayer = this.layers.get('');
    if (!rootLayer) return null;
    this.screenWidth = rootLayer.size.x || this.screenWidth;
    if (this.statusBar) this.setClocks(dirty, rootLayer);

    const hierarchyFrame = this.engine.hierarchyFrame();
    if (full || hierarchyFrame !== this.hierarchyFrame || !this.tree) {
      this.hierarchyFrame = hierarchyFrame;
      this.tree = this.engine.hierarchy();
      this.rebuild(dirty);
    }
    for (const key of dirty) {
      const node = this.nodes.get(key);
      const layer = this.layers.get(key);
      if (node && layer) this.configure(node, layer);
      const mask = this.maskOf.get(key);
      if (mask) mask.dirty = true;
    }
    for (const mask of this.masks.values()) {
      if (mask.dirty) {
        mask.dirty = false;
        this.paintMask(mask);
      }
    }
    this.fitBlurs();
    return rootLayer.size;
  }

  // The engine's date formatter gives no text here, which leaves the clock of
  // Origami's status bar empty: it is filled in, as wide as its text and placed
  // as the engine places a layer. A bar given a time of its own keeps that.
  setClocks(dirty, root) {
    for (const key of dirty) {
      const L = this.layers.get(key);
      this.clocks.delete(key);
      if (L.type !== T.TEXT || !L.text || L.text.text || !L.widthIsAuto || L.layerPath.path.length < 2) continue;
      if (!/^System/.test(String(L.text.fontName || ''))) continue;
      // Only in a component along the whole top of the screen.
      const bar = this.layers.get(key.split('/')[0]);
      if (!bar || Math.abs(bar.size.x - root.size.x) > 1 || bar.size.y > 80) continue;
      if (Math.abs(bar.origin.y - bar.pivot.y * bar.size.y) > 1) continue;
      this.clocks.set(key, '');
    }
    if (!this.clocks.size) return;
    const time = this.currentTime ? timeNow() : '9:41';
    for (const [key, shown] of this.clocks) {
      if (shown === time) continue;
      const L = this.layers.get(key), parent = this.layers.get(keyOf(L.parentLayerPath));
      if (!parent) continue;
      L.text.text = time;
      const [w] = measureText(L.text, 0, L.size.y);
      L.size.x = w;
      L.origin.x = L.relativeTo.x * (parent.size.x - w) + L.position.x + L.pivot.x * w;
      this.clocks.set(key, time);
      dirty.add(key);
    }
  }

  // ---- hierarchy ----

  rebuild(dirty) {
    if (!this.tree) return;
    this.seen = new Set();
    this.seenMasks = new Set();
    this.maskOf = new Map();
    this.buildSublayers(this.root, this.tree, dirty);
    for (const [key, node] of this.nodes) {
      if (!this.seen.has(key)) {
        this.destroyNode(node);
        this.nodes.delete(key);
        this.layers.delete(key);
      }
    }
    for (const key of [...this.masks.keys()]) {
      if (!this.seenMasks.has(key)) this.masks.delete(key);
    }
  }

  buildSublayers(container, hierarchy, dirty) {
    const wanted = [];
    for (const sub of hierarchy.sublayers) {
      const key = keyOf(sub.layerPath);
      const layer = this.layers.get(key);
      if (!layer) continue;
      if (sub.maskedLayers.length) {
        wanted.push(this.buildMask(sub, key, layer, dirty));
        continue;
      }
      wanted.push(this.buildLayer(sub, key, layer, dirty).el);
    }
    // Reorder in place: own content first, then sublayers in order.
    let ref = container.firstChild;
    while (ref && ref.__own) ref = ref.nextSibling;
    for (const el of wanted) {
      if (ref === el) {
        ref = ref.nextSibling;
      } else {
        container.insertBefore(el, ref);
      }
    }
    while (ref) {
      const next = ref.nextSibling;
      if (!ref.__own) ref.remove();
      ref = next;
    }
  }

  buildLayer(sub, key, layer, dirty) {
    let node = this.nodes.get(key);
    if (node && node.type !== layer.type) {
      this.destroyNode(node);
      node = null;
    }
    if (!node) {
      node = this.createNode(key, layer);
      this.nodes.set(key, node);
      dirty.add(key);
    }
    this.seen.add(key);
    const hasChildren = sub.sublayers.length > 0;
    if (node.hasChildren !== hasChildren) {
      node.hasChildren = hasChildren;
      dirty.add(key);
    }
    if (!NO_SUBLAYERS.has(layer.type)) this.buildSublayers(node.c, sub, dirty);
    return node;
  }

  // A layer with masked layers: the layer and its sublayers are not shown;
  // their drawing (its alpha) masks a group that holds the masked layers. The
  // mask is drawn in SVG, which an element can reference as its mask.
  buildMask(sub, key, layer, dirty) {
    let mask = this.masks.get(key);
    const node = this.nodes.get(key);
    if (node) {
      // The layer was drawn before and is a mask now.
      this.destroyNode(node);
      this.nodes.delete(key);
    }
    if (!mask) {
      const el = document.createElement('div');
      el.className = 'og-mask';
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'og-mask-defs');
      svg.__own = true;
      const maskEl = document.createElementNS(SVG_NS, 'mask');
      const id = `og-m${++maskSerial}`;
      maskEl.setAttribute('id', id);
      maskEl.setAttribute('maskUnits', 'userSpaceOnUse');
      maskEl.setAttribute('x', -20000); maskEl.setAttribute('y', -20000);
      maskEl.setAttribute('width', 40000); maskEl.setAttribute('height', 40000);
      maskEl.style.maskType = 'alpha';
      svg.appendChild(maskEl);
      el.appendChild(svg);
      el.style.mask = `url(#${id})`;
      el.style.webkitMask = `url(#${id})`;
      mask = { key, el, maskEl, id, version: 0 };
      el.__mask = mask;
      this.masks.set(key, mask);
    }
    const hasBlur = h => {
      const L = this.layers.get(keyOf(h.layerPath));
      return !!L && (L.type === T.PRIVATE_BLUR || h.sublayers.some(hasBlur));
    };
    mask.blurred = sub.maskedLayers.some(hasBlur);
    mask.sub = sub;
    mask.dirty = true;
    this.seenMasks.add(key);
    // Every layer of the mask's own tree repaints the mask when it changes.
    const claim = h => {
      const k = keyOf(h.layerPath);
      this.seen.add(k);
      this.maskOf.set(k, mask);
      const stale = this.nodes.get(k);
      if (stale) { this.destroyNode(stale); this.nodes.delete(k); }
      for (const child of h.sublayers) claim(child);
    };
    claim(sub);
    this.buildSublayers(mask.el, { sublayers: sub.maskedLayers }, dirty);
    return mask.el;
  }

  createNode(key, layer) {
    const el = document.createElement('div');
    el.className = 'og-l';
    const c = document.createElement('div');
    c.className = 'og-c';
    el.appendChild(c);
    if (UNSUPPORTED[layer.type]) this.unsupported.add(UNSUPPORTED[layer.type]);
    const node = { key, el, c, b: null, type: layer.type, hasChildren: false, own: null, sig: {} };
    el.__node = node;
    if (layer.type === T.PRIVATE_BLUR) this.blurs.add(node);
    return node;
  }

  destroyNode(node) {
    node.el.remove();
    this.dropMask(node.el);
    this.dropMask(node.blurEl);
    this.blurs.delete(node);
    if (node.video) {
      node.video.pause();
      node.video.removeAttribute('src');
      this.videos.delete(node.key);
    }
  }

  // ---- one layer ----

  configure(node, L) {
    const { el, c } = node;
    const type = L.type;
    let w = L.size.x, h = L.size.y;
    let pivotX = L.pivot.x, pivotY = L.pivot.y;
    let outline = null;

    // Images size themselves when a dimension is automatic.
    const takesImage = type === T.IMAGE || type === T.DEFAULT || type === T.SCENE_GROUP;
    const contents = L.contents && L.contents !== 0n ? L.contents : null;
    const image = takesImage && contents ? this.resources.get(contents) : null;
    [w, h] = autoImageSize(L, image, w, h);

    if (type === T.SHAPE) {
      if (w === 0 && h === 0) {
        // A "legacy" shape draws its path as authored, from its top left.
        const r = this.engine.layerOutline(L.layerPath, 0, 0);
        const at = r.indexOf(';');
        if (at > 0) {
          const dims = r.slice(0, at).trim().split(/\s+/).map(Number);
          w = dims[0] || 0; h = dims[1] || 0;
          outline = r.slice(at + 1);
        }
        pivotX = 0; pivotY = 0;
      } else {
        const sig = `${L.path ? L.path.identifier : 0}|${w}|${h}`;
        if (node.sig.path !== sig) {
          node.sig.path = sig;
          node.sig.d = this.engine.layerOutline(L.layerPath, w, h);
        }
        outline = node.sig.d;
      }
    }

    const s = el.style;
    s.width = px(w);
    s.height = px(h);
    s.opacity = opacityOf(L);
    s.mixBlendMode = L.blendMode ? BLEND[L.blendMode] || '' : '';
    // Core Animation orders sibling layers by depth; fractions of a point count.
    s.zIndex = L.position.z ? Math.max(-2e9, Math.min(2e9, Math.round(L.position.z * 1000))) : '';

    // Transform, composed as the native renderer does: perspective (only for
    // X/Y rotation or depth, and not inside a 3D scene), rotation, scale, depth.
    const topScene = type === T.SCENE_GROUP && !L.isInsideScene3dgroup;
    const preserve = L.isInsideScene3dgroup || topScene;
    let t = `translate(${px(L.origin.x - pivotX * w)},${px(L.origin.y - pivotY * h)})`;
    if (!topScene) {
      const r = L.rotation, sc = L.scale, z = L.position.z;
      const inScene = L.isInsideScene3dgroup;
      if (inScene && z) t += ` translateZ(${px(z)})`;
      if (!inScene && (r.x || r.y || z)) t += ` perspective(${px(this.screenWidth)})`;
      if (r.x) t += ` rotateX(${n3(r.x)}deg)`;
      if (r.y) t += ` rotateY(${n3(r.y)}deg)`;
      if (r.z) t += ` rotateZ(${n3(r.z)}deg)`;
      if (sc.x !== 1 || sc.y !== 1 || sc.z !== 1) t += ` scale3d(${n3(sc.x)},${n3(sc.y)},${n3(sc.z)})`;
      if (!inScene && z) t += ` translateZ(${px(z)})`;
    }
    s.transform = t;
    // The same placement in two dimensions, for clips and masks worked out here.
    {
      const cx = pivotX * w, cy = pivotY * h;
      let m = [1, 0, 0, 1, L.origin.x - cx, L.origin.y - cy];
      if (!topScene) {
        const a = L.rotation.z * Math.PI / 180;
        const sx = L.scale.x * Math.cos(L.rotation.y * Math.PI / 180), sy = L.scale.y * Math.cos(L.rotation.x * Math.PI / 180);
        if (a || sx !== 1 || sy !== 1) {
          const cos = Math.cos(a), sin = Math.sin(a);
          m = mul(m, mul([1, 0, 0, 1, cx, cy], mul([cos * sx, sin * sx, -sin * sy, cos * sy, 0, 0], [1, 0, 0, 1, -cx, -cy])));
        }
      }
      node.m = m; node.w = w; node.h = h;
      // Nothing shows through it: a picture, or a plain fill.
      const stops = (L.backgroundColor && L.backgroundColor.gradientStops) || [];
      node.solid = (!!image && image.kind === 'image' && L.contentMode !== MODE.ASPECT)
        || (type !== T.SHAPE && stops.length > 0 && stops.every(s => s.color.w >= 1));
      node.turned = !topScene && !preserve && !!(L.rotation.x || L.rotation.y || L.rotation.z % 90);
    }
    s.transformOrigin = `${n3(pivotX * 100)}% ${n3(pivotY * 100)}%${L.pivot.z ? ' ' + px(L.pivot.z) : ''}`;
    s.transformStyle = preserve ? 'preserve-3d' : '';
    c.style.transformStyle = preserve ? 'preserve-3d' : '';
    if (topScene && L.perspective > 0) {
      c.style.perspective = px(L.perspective);
      c.style.perspectiveOrigin = `${n3(pivotX * 100)}% ${n3(pivotY * 100)}%`;
    } else if (c.style.perspective) {
      c.style.perspective = '';
    }

    // Corner radius (top left, top right, bottom left, bottom right), limited
    // to half the shorter side as Core Animation does.
    const isShape = type === T.SHAPE;
    const ellipse = !isShape && L.standardShape === ELLIPSE && type === T.STANDARD_SHAPE;
    const maxR = Math.min(w, h) / 2;
    const cr = L.cornerRadius;
    const rr = [cr.x, cr.y, cr.w, cr.z].map(v => Math.min(Math.max(v || 0, 0), maxR));
    const rounded = rr.some(v => v > 0);
    const radius = ellipse ? '50%' : rounded ? rr.map(px).join(' ') : '';
    c.style.borderRadius = isShape ? '' : radius;
    // Shapes draw with their path and never clip to their bounds.
    const clips = L.masksToBounds && !isShape && type !== T.STANDARD_SHAPE;
    c.style.overflow = clips ? 'hidden' : '';
    node.clips = clips;
    node.rr = rounded ? rr : null;

    // Fill and content.
    switch (type) {
      case T.TEXT:
        this.configureText(node, L, w, h);
        break;
      case T.SHAPE:
        this.configureShape(node, L, w, h, outline);
        break;
      case T.GRADIENT:
        this.setBackground(c, [L.gradient ? cssPaintImage(L.gradient.gradient, w, h) : null], ['100% 100%'], ['no-repeat'], ['0 0']);
        break;
      case T.VIDEO:
        this.configureVideo(node, L);
        this.setBackground(c, [cssPaintImage(L.backgroundColor, w, h)], ['100% 100%'], ['no-repeat'], ['0 0']);
        break;
      case T.PRIVATE_BLUR: {
        const blur = L.blur;
        const f = blur && blur.radius > 0
          ? `blur(${px(blur.radius)})${blur.saturation && blur.saturation !== 1 ? ` saturate(${n3(blur.saturation)})` : ''}`
          : '';
        // The blur is drawn by an element of its own, which fitBlurs() keeps to
        // the part of the layer that shows.
        const blurEl = this.ownElement(node, 'div', 'og-blur');
        blurEl.style.backdropFilter = f;
        blurEl.style.webkitBackdropFilter = f;
        node.blurEl = blurEl;
        this.setBackground(c, [cssPaintImage(L.backgroundColor, w, h)], ['100% 100%'], ['no-repeat'], ['0 0']);
        break;
      }
      default: {
        const images = [], sizes = [], repeats = [], positions = [];
        let fill = L.backgroundColor;
        if (image && image.kind === 'image') {
          images.push(`url("${image.url}")`);
          if (L.contentMode === MODE.TILE) {
            sizes.push(`${px(image.width / image.scale)} ${px(image.height / image.scale)}`);
            repeats.push('repeat');
            positions.push('0 0');
            fill = null; // the pattern replaces the fill
          } else {
            sizes.push(L.contentMode === MODE.ASPECT_FILL ? 'cover' : L.contentMode === MODE.ASPECT ? 'contain' : '100% 100%');
            repeats.push('no-repeat');
            positions.push('center');
          }
        }
        images.push(fill ? cssPaintImage(fill, w, h) : null);
        sizes.push('100% 100%'); repeats.push('no-repeat'); positions.push('0 0');
        this.setBackground(c, images, sizes, repeats, positions);
      }
    }

    this.configureBorder(node, L, w, h, { ellipse, rr, rounded, outline });
    this.configureShadow(node, L, radius);
  }

  setBackground(c, images, sizes, repeats, positions) {
    const keep = images.map((img, i) => (img ? i : -1)).filter(i => i >= 0);
    const s = c.style;
    const value = keep.map(i => images[i]).join(',');
    if (c.__bg !== value) {
      c.__bg = value;
      s.backgroundImage = value;
    }
    s.backgroundSize = keep.map(i => sizes[i]).join(',');
    s.backgroundRepeat = keep.map(i => repeats[i]).join(',');
    s.backgroundPosition = keep.map(i => positions[i]).join(',');
  }

  ownElement(node, tag, className, svg) {
    if (node.own && node.own.__tag === tag) return node.own;
    if (node.own) node.own.remove();
    const el = svg ? document.createElementNS(SVG_NS, tag) : document.createElement(tag);
    el.__tag = tag;
    el.__own = true;
    if (svg) el.setAttribute('class', className); else el.className = className;
    node.c.insertBefore(el, node.c.firstChild);
    node.own = el;
    return el;
  }

  configureText(node, L, w, h) {
    const settings = L.text;
    const c = node.c;
    this.setBackground(c, [cssPaintImage(L.backgroundColor, w, h)], ['100% 100%'], ['no-repeat'], ['0 0']);
    if (!settings) {
      if (node.own) { node.own.remove(); node.own = null; }
      return;
    }
    const holder = this.ownElement(node, 'div', 'og-text-holder');
    holder.style.justifyContent = settings.verticalAlignment === 1 ? 'center' : settings.verticalAlignment === 2 ? 'flex-end' : 'flex-start';
    const stroke = L.stroke && L.stroke.strokeWidth > 0 ? L.stroke : null;
    const paint = {
      color: cssColor(firstColor(L.foregroundColor)),
      strokeColor: stroke ? cssColor(firstColor(stroke.strokeColor)) : null,
      strokeWidth: stroke ? stroke.strokeWidth : 0,
    };
    // Rebuild only when the text or its look changed (layers move far more often).
    const sig = JSON.stringify([settings, paint], (k, v) => (typeof v === 'bigint' ? String(v) : v));
    if (node.sig.text !== sig) {
      node.sig.text = sig;
      holder.textContent = '';
      const { el } = buildText(settings, paint, false);
      if (isGradient(L.foregroundColor)) {
        // A gradient fill shows through the glyphs.
        el.style.backgroundImage = cssPaintImage(L.foregroundColor, w, h);
        el.style.webkitBackgroundClip = 'text';
        el.style.backgroundClip = 'text';
        el.style.color = 'transparent';
      }
      if (settings.truncation === 1) el.classList.add('og-truncate');
      holder.appendChild(el);
      node.textEl = el;
    }
    if (settings.truncation === 1 && node.textEl) {
      const lh = settings.lineHeight > 0 ? settings.lineHeight : settings.fontSize * 1.2;
      node.textEl.style.webkitLineClamp = Math.max(1, Math.floor((h + 1) / lh));
    }
  }

  configureShape(node, L, w, h, d) {
    const svg = this.ownElement(node, 'svg', 'og-svg', true);
    const stroke = L.stroke && L.stroke.strokeWidth > 0 ? L.stroke : null;
    const sig = `${d}|${w}|${h}|${JSON.stringify([L.foregroundColor, stroke], (k, v) => (typeof v === 'bigint' ? String(v) : v))}`;
    if (node.sig.shape === sig) return;
    node.sig.shape = sig;
    svg.textContent = '';
    if (!d) return;
    const defs = document.createElementNS(SVG_NS, 'defs');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill-rule', 'evenodd');
    const fill = svgPaint(L.foregroundColor, w, h);
    if (fill.def) defs.appendChild(fill.def);
    path.setAttribute('fill', fill.paint);
    if (stroke) this.strokePath(path, defs, stroke, w, h);
    if (defs.firstChild) svg.appendChild(defs);
    svg.appendChild(path);
  }

  strokePath(path, defs, stroke, w, h) {
    const paint = svgPaint(stroke.strokeColor, w, h);
    if (paint.def) defs.appendChild(paint.def);
    path.setAttribute('stroke', paint.paint);
    path.setAttribute('stroke-width', stroke.strokeWidth);
    path.setAttribute('stroke-linecap', CAPS[stroke.lineCap] || 'butt');
    path.setAttribute('stroke-linejoin', JOINS[stroke.lineJoin] || 'miter');
    path.setAttribute('stroke-miterlimit', 10);
    const start = Math.max(0, stroke.strokeStart), end = Math.min(1, stroke.strokeEnd);
    if (start > 0 || end < 1) {
      path.setAttribute('pathLength', 1);
      path.setAttribute('stroke-dasharray', `${Math.max(0, end - start)} 2`);
      path.setAttribute('stroke-dashoffset', -start);
      if (end <= start) path.setAttribute('stroke', 'none');
    }
  }

  configureBorder(node, L, w, h, shape) {
    const stroke = L.stroke && L.stroke.strokeWidth > 0 && isVisiblePaint(L.stroke.strokeColor) ? L.stroke : null;
    // Shapes stroke their own path; text strokes its glyphs.
    if (!stroke || node.type === T.SHAPE || node.type === T.TEXT) {
      if (node.b) { node.b.remove(); node.b = null; }
      return;
    }
    let width = stroke.strokeWidth;
    let adjustment = 0; // how far the stroke's center line sits inside the edge
    if (stroke.borderPosition === BORDER.INSIDE) {
      adjustment = Math.min(width / 2, Math.min(w, h) / 4);
      width = adjustment * 2;
    } else if (stroke.borderPosition === BORDER.OUTSIDE) {
      adjustment = -width / 2;
    }
    const partial = stroke.strokeStart > 0 || stroke.strokeEnd < 1;
    const simple = !partial && !isGradient(stroke.strokeColor);
    const tag = simple ? 'div' : 'svg';
    if (node.b && node.b.__tag !== tag) { node.b.remove(); node.b = null; }
    if (!node.b) {
      node.b = simple ? document.createElement('div') : document.createElementNS(SVG_NS, 'svg');
      node.b.__tag = tag;
      node.b.setAttribute('class', simple ? 'og-b' : 'og-b og-svg');
      node.el.appendChild(node.b);
    }
    const b = node.b;
    if (simple) {
      // A CSS border whose outer edge sits (width / 2 - adjustment) outside the layer.
      const out = width / 2 - adjustment;
      const s = b.style;
      s.inset = px(-out);
      s.border = `${px(width)} solid ${cssColor(firstColor(stroke.strokeColor))}`;
      s.borderRadius = shape.ellipse ? '50%' : shape.rounded ? shape.rr.map(r => px(r > 0 ? Math.max(r + out, 0) : 0)).join(' ') : '';
      return;
    }
    const minRadius = stroke.borderPosition === BORDER.INSIDE && node.type === T.STANDARD_SHAPE ? stroke.strokeWidth / 2 : 0;
    const d = this.engine.layerOutline(L.layerPath, w, h, adjustment, minRadius);
    b.textContent = '';
    const defs = document.createElementNS(SVG_NS, 'defs');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    const drawn = { ...stroke, strokeWidth: width };
    if (stroke.borderPosition === BORDER.INSIDE) drawn.lineJoin = 0;
    this.strokePath(path, defs, drawn, w, h);
    if (defs.firstChild) b.appendChild(defs);
    b.appendChild(path);
  }

  configureShadow(node, L, radius) {
    const sh = L.shadow;
    const c = node.c, el = node.el;
    const color = sh && firstColor(sh.color);
    if (!sh || !color || sh.opacity <= 0 || color.w <= 0) {
      if (node.shadow) {
        c.style.boxShadow = '';
        el.style.filter = '';
        node.shadow = false;
      }
      return;
    }
    node.shadow = true;
    const css = cssColor(color, sh.opacity);
    // Core Animation's shadowRadius is the blur's standard deviation; CSS takes twice that.
    const blur = px(Math.max(0, sh.radius) * 2);
    // Like the native renderer: a layer with sublayers (or text, or a path)
    // casts the shadow of what it draws; a plain box casts its box's shadow.
    if (node.hasChildren || node.type === T.TEXT || node.type === T.SHAPE) {
      c.style.boxShadow = '';
      el.style.filter = `drop-shadow(${px(sh.offset.x)} ${px(sh.offset.y)} ${blur} ${css})`;
    } else {
      el.style.filter = '';
      c.style.boxShadow = `${px(sh.offset.x)} ${px(sh.offset.y)} ${blur} ${css}`;
    }
  }

  configureVideo(node, L) {
    const contents = L.contents && L.contents !== 0n ? L.contents : null;
    const res = contents ? this.resources.get(contents) : null;
    if (!res || res.kind !== 'video') {
      if (node.own) { node.own.remove(); node.own = null; node.video = null; this.videos.delete(node.key); }
      return;
    }
    const video = this.ownElement(node, 'video', 'og-video');
    if (node.video !== video) {
      node.video = video;
      video.playsInline = true;
      video.preload = 'auto';
      video.src = res.url;
      this.videos.set(node.key, node);
    }
    node.layerPath = L.layerPath;
    video.style.objectFit = L.contentMode === MODE.ASPECT_FILL ? 'cover' : L.contentMode === MODE.ASPECT ? 'contain' : 'fill';
    const v = L.video;
    if (!v) return;
    video.loop = !!v.loop;
    video.volume = Math.min(1, Math.max(0, v.volume));
    video.muted = v.volume <= 0 || this.muted;
    if (v.rate > 0 && video.playbackRate !== v.rate) video.playbackRate = v.rate;
    if (v.scrubbing) {
      if (!video.paused) video.pause();
      if (Number.isFinite(v.scrubTime) && Math.abs(video.currentTime - v.scrubTime) > 0.02) video.currentTime = v.scrubTime;
    } else if (v.playing && !this.paused) {
      if (video.paused) {
        video.play().catch(() => {
          // Autoplay with sound needs a user gesture; fall back to silent playback.
          video.muted = true;
          video.play().catch(() => {});
        });
      }
    } else if (!video.paused) {
      video.pause();
    }
  }

  setPaused(paused) {
    this.paused = paused;
    for (const node of this.videos.values()) {
      if (paused && node.video && !node.video.paused) node.video.pause();
    }
  }

  // ---- masks ----

  paintMask(mask) {
    const m = mask.maskEl;
    m.textContent = '';
    const defs = document.createElementNS(SVG_NS, 'defs');
    m.appendChild(defs);
    this.paintMaskLayer(m, defs, mask.sub);
    mask.html = m.innerHTML;
    mask.version++;
  }

  // ---- blurs ----

  // Puts a mask on one element: the mask's drawing, moved into the element's
  // coordinates (toMask takes them to the mask's) and covering the box
  // [x, y, w, h] there. It is an SVG mask in the page, which is there in the frame
  // it is set in; a mask image would show nothing masked until it had loaded, each
  // time it changed. Safari has the image: it does not mask HTML by reference.
  setMask(el, key, mask, toMask, x, y, w, h) {
    if ((el.__maskKey || '') === key) return;
    el.__maskKey = key;
    const s = el.style;
    const inv = key && mask.html ? invert(toMask) : null;
    if (!inv) {
      this.dropMask(el);
      s.mask = ''; s.webkitMask = '';
      return;
    }
    const drawing = `<g transform="matrix(${inv.map(v => +v.toFixed(5)).join(' ')})">${mask.html}</g>`;
    if (MASK_IMAGES) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${n3(w)}" height="${n3(h)}" viewBox="${n3(x)} ${n3(y)} ${n3(w)} ${n3(h)}">${drawing}</svg>`;
      s.webkitMaskImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
      s.webkitMaskSize = `${px(w)} ${px(h)}`;
      s.webkitMaskPosition = `${px(x)} ${px(y)}`;
      s.webkitMaskRepeat = 'no-repeat';
      s.maskClip = 'no-clip';
      return;
    }
    let own = el.__ownMask;
    if (!own) {
      own = el.__ownMask = document.createElementNS(SVG_NS, 'mask');
      own.id = `og-m${++maskSerial}`;
      own.setAttribute('maskUnits', 'userSpaceOnUse');
      own.style.maskType = 'alpha';
      if (!this.maskDefs) {
        this.maskDefs = document.createElementNS(SVG_NS, 'svg');
        this.maskDefs.setAttribute('class', 'og-mask-defs');
        this.maskDefs.__own = true;
      }
      if (!this.maskDefs.parentNode) this.root.prepend(this.maskDefs);
      this.maskDefs.appendChild(own);
      s.mask = `url(#${own.id})`;
    }
    own.setAttribute('x', n3(x)); own.setAttribute('y', n3(y));
    own.setAttribute('width', n3(w)); own.setAttribute('height', n3(h));
    own.innerHTML = drawing;
  }

  dropMask(el) {
    if (!el || !el.__ownMask) return;
    el.__ownMask.remove();
    el.__ownMask = null;
  }

  // Browsers do not round a backdrop blur to the corners of a layer that
  // clips it, and do not blur what is outside a masked element. So each blur
  // is drawn in a box of its own: the part of the layer its ancestors let
  // show, with their corners, and with their mask applied to it directly.
  fitBlurs() {
    for (const mask of this.masks.values()) {
      this.placeMask(mask);
      if (mask.spread) for (const h of mask.sub.maskedLayers) this.spreadMask(mask, h, IDENTITY);
    }
    this.thinMaterials();
    const EPS = 0.01;
    const flat = new Set();
    for (const node of this.blurs) {
      const el = node.blurEl;
      if (!el || !node.m) continue;
      let box = [0, 0, node.w, node.h];
      const rounds = node.rr ? [{ box: box.slice(), rr: node.rr }] : [];
      let masked = null;
      let toParent = node.m; // the blur's coordinates -> those of the container reached
      let p = node.el.parentElement;
      while (p && p !== this.root) {
        if (p.__mask) {
          if (!masked && p.__mask.spread) masked = { mask: p.__mask, toMask: toParent };
          p = p.parentElement;
          continue;
        }
        const owner = p.parentElement && p.parentElement.__node;
        if (!owner || !owner.m) break;
        const [a, b, c, d, e, f] = toParent;
        if (owner.clips) {
          // Only clips that stay upright rectangles here are worked out.
          if (Math.abs(b) > 1e-6 || Math.abs(c) > 1e-6 || a <= 0 || d <= 0) break;
          const clip = [-e / a, -f / d, (owner.w - e) / a, (owner.h - f) / d];
          if (owner.rr) rounds.push({ box: clip, rr: owner.rr.map(r => r / a) });
          box = [Math.max(box[0], clip[0]), Math.max(box[1], clip[1]), Math.min(box[2], clip[2]), Math.min(box[3], clip[3])];
        }
        toParent = mul(owner.m, toParent);
        p = owner.el.parentElement;
      }
      const w = box[2] - box[0], h = box[3] - box[1];
      // A corner is rounded where the box still ends at a rounded ancestor's corner.
      const rr = [0, 0, 0, 0];
      for (const r of rounds) {
        const left = Math.abs(r.box[0] - box[0]) < EPS, top = Math.abs(r.box[1] - box[1]) < EPS;
        const right = Math.abs(r.box[2] - box[2]) < EPS, bottom = Math.abs(r.box[3] - box[3]) < EPS;
        if (left && top) rr[0] = Math.max(rr[0], r.rr[0]);
        if (right && top) rr[1] = Math.max(rr[1], r.rr[1]);
        if (right && bottom) rr[2] = Math.max(rr[2], r.rr[2]);
        if (left && bottom) rr[3] = Math.max(rr[3], r.rr[3]);
      }
      const sig = w > 0 && h > 0 && !this.seesThrough(node, box) ? `${n3(box[0])} ${n3(box[1])} ${n3(w)} ${n3(h)} ${rr.map(n3).join(' ')}` : '';
      if (el.__fit !== sig) {
        el.__fit = sig;
        const s = el.style;
        s.display = sig ? '' : 'none';
        s.left = px(box[0]); s.top = px(box[1]); s.width = px(w); s.height = px(h);
        s.borderRadius = rr.map(px).join(' ');
      }
      if (!sig) continue;
      if (masked) {
        // Chrome leaves the mask off a backdrop blur in a layer that is turned or
        // tilted. A filter has the layer drawn flat first, and turned as a picture.
        for (let e = node.el; e && e !== this.root; e = e.parentElement) {
          if (e.__node && e.__node.turned) { flat.add(e.__node.c); break; }
        }
      }
      const key = masked ? `${masked.mask.id}/${masked.mask.version}/${masked.toMask.map(n3).join(' ')}/${sig}` : '';
      // The element starts at the box's corner, not at its layer's.
      this.setMask(el, key, masked && masked.mask, masked && mul(masked.toMask, [1, 0, 0, 1, box[0], box[1]]), 0, 0, w, h);
    }
    for (const c of this.flat) if (!flat.has(c)) c.style.filter = '';
    for (const c of flat) if (!this.flat.has(c)) c.style.filter = 'opacity(1)';
    this.flat = flat;
  }

  // A layer with a blur in it is faded by fading what it holds, each on its own:
  // faded itself it would be drawn apart, the blur would have nothing behind it to
  // work on, and it would snap in when the fade is over. That is not for a layer
  // whose contents hide each other, which would show through one another half faded.
  thinMaterials() {
    const holding = new Set(); // the layers and masks with a blur somewhere in them
    const fading = new Set(); // blurs in a layer that is fading
    for (const node of this.blurs) {
      for (let e = node.el; e && e !== this.root; e = e.parentElement) {
        if (e.__node && e.__node !== node && opacityOf(this.layers.get(e.__node.key))) fading.add(node);
        if (e.__node || e.__mask) holding.add(e);
      }
    }
    const solids = new Map();
    const solidIn = n => { // how many pictures and plain fills a layer draws, up to two
      if (solids.has(n)) return solids.get(n);
      let count = n.solid ? 1 : 0;
      for (const e of n.c.querySelectorAll('.og-l')) {
        if (count > 1) break;
        if (e.__node && e.__node.solid) count++;
      }
      solids.set(n, count);
      return count;
    };
    const known = new Map();
    const canSplit = n => {
      if (known.has(n)) return known.get(n);
      const L = this.layers.get(n.key);
      let yes = !!L && !L.blendMode && !n.el.style.filter;
      if (yes && !n.blurEl) {
        yes = n.type === T.DEFAULT && !n.b && !L.contents && !n.c.style.boxShadow && !n.c.style.transformStyle
          && solidIn(n) < 2 && holdsParts(n.c);
      }
      known.set(n, yes);
      return yes;
    };
    const holdsParts = c => [...c.children].every(e => {
      if (e.style.mixBlendMode) return false;
      if (!holding.has(e)) return !!e.__node || !!e.__own || !!e.__mask;
      return e.__node ? canSplit(e.__node) : e.__mask.spread && holdsParts(e);
    });

    const thin = new Map(); // element -> its opacity
    const fills = new Map(); // layer -> the opacity of its own fill
    const tops = new Set();
    for (const node of fading) {
      let top = null;
      for (let e = node.el; e && e !== this.root; e = e.parentElement) {
        if (!e.__node) continue;
        if (!canSplit(e.__node)) break;
        if (opacityOf(this.layers.get(e.__node.key))) top = e.__node;
      }
      if (top) tops.add(top);
    }
    const split = (n, by) => {
      const opacity = by * Math.min(1, Math.max(0, this.layers.get(n.key).opacity));
      if (!holding.has(n.el)) { thin.set(n.el, opacity); return; }
      thin.set(n.el, 1);
      fills.set(n, opacity);
      if (n.blurEl) thin.set(n.blurEl, opacity);
      splitParts(n.c, opacity);
    };
    const splitParts = (c, by) => {
      for (const e of c.children) {
        if (e.__node) split(e.__node, by);
        else if (e.__mask && holding.has(e)) splitParts(e, by);
        else if (e.__mask) thin.set(e, by);
      }
    };
    for (const top of tops) split(top, 1);

    for (const [el, node] of this.thinned) {
      if (!thin.has(el)) el.style.opacity = node && el === node.el && this.layers.has(node.key) ? opacityOf(this.layers.get(node.key)) : '';
    }
    this.thinned = new Map();
    for (const [el, opacity] of thin) {
      el.style.opacity = opacity >= 0.996 ? '' : opacity;
      this.thinned.set(el, el.__node);
    }
    for (const n of this.thinFills) if (!fills.has(n) && this.layers.has(n.key)) this.fadeFill(n, 1);
    this.thinFills = new Set(fills.keys());
    for (const [n, opacity] of fills) this.fadeFill(n, opacity);
  }

  fadeFill(node, by) {
    const fill = this.layers.get(node.key).backgroundColor;
    if (!fill || !fill.gradientStops) return;
    const faded = by >= 0.996 ? fill : {
      ...fill,
      gradientStops: fill.gradientStops.map(s => ({ ...s, color: { x: s.color.x, y: s.color.y, z: s.color.z, w: s.color.w * by } })),
    };
    this.setBackground(node.c, [cssPaintImage(faded, node.w, node.h)], ['100% 100%'], ['no-repeat'], ['0 0']);
  }

  // Whether a blur has only see-through content to work on. A layer that is faded,
  // blended or filtered is drawn apart from what is behind it, and a blur in it
  // sees no further than that: where that is not solid, the blurred copy would add
  // to it, and the layer would jump in brightness as it starts or stops fading.
  // So is one with a blended layer right inside it, which blends with it alone.
  // `box` is the part of the blur that shows: [left, top, right, bottom].
  seesThrough(node, box) {
    const apart = n => {
      const s = n.el.style;
      return s.opacity !== '' || s.mixBlendMode !== '' || s.filter !== '' || n.c.style.filter !== '';
    };
    if (!node.m || apart(node)) return false;
    let m = node.m, el = node.el; // the blur's coordinates -> those of el's parent
    for (let p = el.parentElement; p && p !== this.root; p = el.parentElement) {
      const x0 = m[4] + m[0] * box[0], y0 = m[5] + m[3] * box[1], x1 = m[4] + m[0] * box[2], y1 = m[5] + m[3] * box[3];
      const owner = p.__mask ? null : p.parentElement.__node;
      if (!p.__mask && (!owner || !owner.m)) return false;
      if (owner && owner.solid) return false;
      for (let e = el.previousElementSibling; e; e = e.previousElementSibling) {
        const n = e.__node;
        if (!n || !n.solid || !n.m || n.el.style.opacity !== '') continue;
        const [a, , , d, x, y] = n.m;
        // Nearly all of it will do: while a card grows, its picture can be a bit behind.
        const over = Math.max(0, Math.min(x1, x + n.w * a) - Math.max(x0, x)) * Math.max(0, Math.min(y1, y + n.h * d) - Math.max(y0, y));
        if (over >= 0.8 * (x1 - x0) * (y1 - y0)) return false;
      }
      if ([...p.children].some(e => e.style.mixBlendMode)) return true;
      if (p.__mask) {
        if (!p.__mask.spread) return true;
        el = p;
        continue;
      }
      if (apart(owner)) return true;
      m = mul(owner.m, m);
      el = owner.el;
    }
    return false;
  }

  // A blur shows what is behind it, which it cannot see from inside a masked
  // element. Around a blur the mask goes on each masked layer instead, unless a
  // picture under the blur, itself masked, is all there is to see through it:
  // then the picture is blurred first and the outcome masked, as one.
  placeMask(mask) {
    const picture = mask.blurred && this.pictureBehind(mask);
    const spread = mask.blurred && !picture;
    // An edge between two pixels of the display is half covered, and what is under
    // the picture would show there as a line: it goes a little past its edges.
    let bleed = '', origin = '';
    if (picture) {
      const M = this.layers.get(mask.key), [w, h] = [M.size.x, M.size.y];
      if (w > 0 && h > 0) {
        bleed = `scale(${n3((w + 6) / w)},${n3((h + 6) / h)})`;
        origin = `${px(M.origin.x + (0.5 - M.pivot.x) * w)} ${px(M.origin.y + (0.5 - M.pivot.y) * h)}`;
      }
    }
    if (mask.bleed !== bleed + origin) {
      mask.bleed = bleed + origin;
      mask.el.style.transform = bleed;
      mask.el.style.transformOrigin = origin;
    }
    this.trimBelow(mask, picture);
    if (mask.spread === spread) return;
    if (mask.spread) {
      const clear = h => {
        const node = this.nodes.get(keyOf(h.layerPath));
        if (node) this.setMask(node.el, '');
        h.sublayers.forEach(clear);
      };
      mask.sub.maskedLayers.forEach(clear);
    }
    mask.spread = spread;
    const ref = spread ? '' : `url(#${mask.id})`;
    mask.el.style.mask = ref;
    mask.el.style.webkitMask = ref;
  }

  // What is right under a blurred picture stops just short of the bottom edge they
  // share, where the picture hides it: each softens that edge by itself, so the
  // one below would still show there, as a thin line.
  trimBelow(mask, on) {
    const box = mask.el.parentElement && mask.el.parentElement.parentElement.__node;
    const M = this.layers.get(mask.key);
    const trims = new Set();
    if (on && box && box.clips && M && this.solidAt(mask.sub, box.h)) {
      const top = M.origin.y - M.pivot.y * M.size.y;
      const left = M.origin.x - M.pivot.x * M.size.x;
      const reaches = left <= 1 && left + M.size.x >= box.w - 1 && Math.abs(top + M.size.y - box.h) <= 1;
      for (let e = mask.el.previousElementSibling; reaches && e; e = e.previousElementSibling) {
        const n = e.__node;
        if (!n || !n.m || n.turned || !n.solid || n.m[3] <= 0) continue;
        const past = (n.m[5] + n.h * n.m[3] - (box.h - 1.5)) / n.m[3];
        if (past <= 0) continue;
        e.style.clipPath = `inset(-9999px -9999px ${n3(past)}px -9999px)`;
        trims.add(e);
      }
    }
    for (const e of mask.trims || []) if (!trims.has(e)) e.style.clipPath = '';
    mask.trims = trims;
  }

  // Whether a mask lets everything through at its bottom edge, `bottom` down its
  // container: a plain fill or an upright gradient that ends solid there.
  solidAt(sub, bottom) {
    const L = this.layers.get(keyOf(sub.layerPath));
    if (!L || L.opacity < 1 || L.rotation.x || L.rotation.y || L.rotation.z || L.scale.x !== 1 || L.scale.y !== 1) return false;
    const top = L.origin.y - L.pivot.y * L.size.y;
    if (Math.abs(top + L.size.y - bottom) <= 1) {
      const g = L.type === T.GRADIENT ? L.gradient && L.gradient.gradient : L.type === T.SHAPE ? null : L.backgroundColor;
      const stops = (g && g.gradientStops) || [];
      if (stops.length && stops.every(s => s.color.w >= 0.99)) return true;
      if (stops.length > 1 && g.type <= 1 && Math.abs(g.startPosition.x - g.endPosition.x) < 0.001) {
        const down = g.endPosition.y > g.startPosition.y;
        if (down && g.endPosition.y <= 1 && stops.reduce((a, b) => (b.position >= a.position ? b : a)).color.w >= 0.99) return true;
        if (!down && g.startPosition.y <= 1 && stops.reduce((a, b) => (b.position < a.position ? b : a)).color.w >= 0.99) return true;
      }
    }
    return sub.sublayers.some(s => this.solidAt(s, bottom - top));
  }

  // Whether the first of the masked layers is a picture that fills the mask.
  pictureBehind(mask) {
    const M = this.layers.get(mask.key);
    const key = keyOf(mask.sub.maskedLayers[0].layerPath);
    const L = this.layers.get(key), node = this.nodes.get(key);
    if (!M || !L || !node || !node.m || node.turned || L.type !== T.IMAGE || L.opacity < 1) return false;
    if (L.contentMode === MODE.ASPECT || !L.contents || !this.resources.get(L.contents)) return false;
    const [a, , , d, x, y] = node.m, slack = 1;
    const left = M.origin.x - M.pivot.x * M.size.x, top = M.origin.y - M.pivot.y * M.size.y;
    return x <= left + slack && y <= top + slack
      && x + node.w * a >= left + M.size.x - slack && y + node.h * d >= top + M.size.y - slack;
  }

  // Puts a spread mask on the masked layers that hold no blur (blurs take it
  // in fitBlurs). toMask takes the coordinates h is placed in to the mask's.
  spreadMask(mask, h, toMask) {
    const key = keyOf(h.layerPath);
    const node = this.nodes.get(key);
    const L = this.layers.get(key);
    if (!node || !L || !node.m) return;
    if (L.type === T.PRIVATE_BLUR) return;
    const own = mul(toMask, node.m);
    const holdsBlur = k => {
      const l = this.layers.get(keyOf(k.layerPath));
      return !!l && (l.type === T.PRIVATE_BLUR || k.sublayers.some(holdsBlur));
    };
    if (h.sublayers.some(holdsBlur)) {
      this.setMask(node.el, '');
      for (const child of h.sublayers) this.spreadMask(mask, child, own);
      return;
    }
    const reach = node.clips ? 0 : MASK_REACH;
    const x = -reach, y = -reach, w = node.w + reach * 2, hh = node.h + reach * 2;
    const sig = `${mask.id}/${mask.version}/${own.map(n3).join(' ')}/${n3(w)} ${n3(hh)}`;
    this.setMask(node.el, sig, mask, own, x, y, w, hh);
  }

  // One layer of a mask's tree, as SVG in its parent's coordinates. Depth
  // (3D rotation, perspective) is not applied to masks.
  paintMaskLayer(parent, defs, sub) {
    const L = this.layers.get(keyOf(sub.layerPath));
    if (!L || L.opacity <= 0) return;
    const type = L.type;
    let w = L.size.x, h = L.size.y;
    let pivotX = L.pivot.x, pivotY = L.pivot.y;
    let d = null;
    const contents = L.contents && L.contents !== 0n ? L.contents : null;
    const image = (type === T.IMAGE || type === T.DEFAULT) && contents ? this.resources.get(contents) : null;
    [w, h] = autoImageSize(L, image, w, h);
    if (type === T.SHAPE) {
      if (w === 0 && h === 0) {
        const r = this.engine.layerOutline(L.layerPath, 0, 0);
        const at = r.indexOf(';');
        if (at > 0) {
          const dims = r.slice(0, at).trim().split(/\s+/).map(Number);
          w = dims[0] || 0; h = dims[1] || 0;
          d = r.slice(at + 1);
        }
        pivotX = 0; pivotY = 0;
      } else {
        d = this.engine.layerOutline(L.layerPath, w, h);
      }
    } else if (type !== T.TEXT) {
      d = this.engine.layerOutline(L.layerPath, w, h);
    }

    const g = document.createElementNS(SVG_NS, 'g');
    const cx = pivotX * w, cy = pivotY * h;
    let t = `translate(${n3(L.origin.x - cx)} ${n3(L.origin.y - cy)})`;
    // A turn about X or Y shows in a flat mask as a squash (and a flip past 90 degrees).
    const sx = L.scale.x * Math.cos(L.rotation.y * Math.PI / 180);
    const sy = L.scale.y * Math.cos(L.rotation.x * Math.PI / 180);
    if (L.rotation.z || sx !== 1 || sy !== 1) {
      t += ` translate(${n3(cx)} ${n3(cy)}) rotate(${n3(L.rotation.z)}) scale(${n3(sx)} ${n3(sy)}) translate(${n3(-cx)} ${n3(-cy)})`;
    }
    g.setAttribute('transform', t);
    if (L.opacity < 1) g.setAttribute('opacity', n3(L.opacity));
    parent.appendChild(g);

    const fillPath = (paintSource, rule) => {
      if (!d || !isVisiblePaint(paintSource)) return;
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      if (rule) path.setAttribute('fill-rule', 'evenodd');
      const paint = svgPaint(paintSource, w, h);
      if (paint.def) defs.appendChild(paint.def);
      path.setAttribute('fill', paint.paint);
      g.appendChild(path);
      return path;
    };

    let inner = g;
    const clips = L.masksToBounds && type !== T.SHAPE && type !== T.STANDARD_SHAPE && d;
    if (clips && (sub.sublayers.length || image)) {
      const clip = document.createElementNS(SVG_NS, 'clipPath');
      const id = `og-c${++clipSerial}`;
      clip.setAttribute('id', id);
      const cp = document.createElementNS(SVG_NS, 'path');
      cp.setAttribute('d', d);
      clip.appendChild(cp);
      defs.appendChild(clip);
      inner = document.createElementNS(SVG_NS, 'g');
      inner.setAttribute('clip-path', `url(#${id})`);
    }

    if (type === T.SHAPE) {
      const path = fillPath(L.foregroundColor, true);
      if (L.stroke && L.stroke.strokeWidth > 0) {
        const sp = path || document.createElementNS(SVG_NS, 'path');
        if (!path) { sp.setAttribute('d', d || ''); sp.setAttribute('fill', 'none'); g.appendChild(sp); }
        this.strokePath(sp, defs, L.stroke, w, h);
      }
    } else if (type === T.GRADIENT) {
      if (L.gradient) fillPath(L.gradient.gradient);
    } else if (type === T.TEXT) {
      this.paintMaskText(g, L, w, h);
    } else if (type !== T.PARTICLE) {
      if (!(image && L.contentMode === MODE.TILE)) fillPath(L.backgroundColor);
      if (image && image.kind === 'image') {
        const img = document.createElementNS(SVG_NS, 'image');
        img.setAttribute('href', image.url);
        img.setAttribute('width', w); img.setAttribute('height', h);
        img.setAttribute('preserveAspectRatio',
          L.contentMode === MODE.ASPECT_FILL ? 'xMidYMid slice' : L.contentMode === MODE.ASPECT ? 'xMidYMid meet' : 'none');
        inner.appendChild(img);
      }
      if (L.stroke && L.stroke.strokeWidth > 0 && isVisiblePaint(L.stroke.strokeColor)) {
        const sp = document.createElementNS(SVG_NS, 'path');
        sp.setAttribute('d', d || '');
        sp.setAttribute('fill', 'none');
        this.strokePath(sp, defs, L.stroke, w, h);
        g.appendChild(sp);
      }
    }
    if (inner !== g) g.appendChild(inner);
    if (!NO_SUBLAYERS.has(type)) {
      for (const child of sub.sublayers) this.paintMaskLayer(inner, defs, child);
    }
  }

  // Text in a mask: SVG text, one line per paragraph (it does not wrap).
  paintMaskText(g, L, w, h) {
    const settings = L.text;
    if (!settings || !settings.text) return;
    const font = fontFor(settings.fontName);
    const lines = settings.text.split('\n');
    const lineHeight = settings.lineHeight > 0 ? settings.lineHeight : settings.fontSize * 1.2;
    const total = lineHeight * lines.length;
    const top = settings.verticalAlignment === 1 ? (h - total) / 2 : settings.verticalAlignment === 2 ? h - total : 0;
    const anchor = settings.alignment === 1 ? 'middle' : settings.alignment === 2 ? 'end' : 'start';
    const x = settings.alignment === 1 ? w / 2 : settings.alignment === 2 ? w : 0;
    const color = firstColor(L.foregroundColor);
    lines.forEach((line, i) => {
      const text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('x', n3(x));
      // The baseline sits about 0.8 of the font size into a line of default height.
      text.setAttribute('y', n3(top + i * lineHeight + (lineHeight - settings.fontSize * 1.2) / 2 + settings.fontSize * 0.95));
      text.setAttribute('text-anchor', anchor);
      text.setAttribute('font-family', font.family);
      text.setAttribute('font-weight', font.weight);
      text.setAttribute('font-style', font.style);
      text.setAttribute('font-size', settings.fontSize);
      if (settings.characterSpacing !== -10000) text.setAttribute('letter-spacing', settings.characterSpacing);
      text.setAttribute('fill', color ? cssColor(color) : '#000');
      text.textContent = line;
      g.appendChild(text);
    });
  }

  /** What the engine needs to know about playing videos (TimedAssetInfo per layer). */
  videoStates() {
    const out = [];
    for (const node of this.videos.values()) {
      const v = node.video;
      if (!v || !node.layerPath || !(v.readyState >= 1)) continue;
      out.push({ layerPath: node.layerPath, duration: v.duration, currentTime: v.currentTime, width: v.videoWidth, height: v.videoHeight });
    }
    return out;
  }
}
