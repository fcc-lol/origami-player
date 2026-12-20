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
import { buildText, fontFor } from './text.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
let maskSerial = 0;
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
    this.reset();
  }

  reset() {
    this.layers = new Map(); // key -> RenderLayerFT (latest)
    this.nodes = new Map(); // key -> node
    this.masks = new Map(); // key -> mask group
    this.maskOf = new Map(); // key of a layer in a mask's tree -> mask group
    this.videos = new Map(); // key -> node (video layers)
    this.hierarchyFrame = -2;
    this.tree = null;
    this.unsupported = new Set();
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
    if (full) this.layers.clear();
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
    return rootLayer.size;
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
      mask = { key, el, maskEl };
      this.masks.set(key, mask);
    }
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
    return { key, el, c, b: null, type: layer.type, hasChildren: false, own: null, sig: {} };
  }

  destroyNode(node) {
    node.el.remove();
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
    if (image && image.kind === 'image' && image.width && image.height && (L.widthIsAuto || L.heightIsAuto)) {
      w = image.width / image.scale;
      h = image.height / image.scale;
    }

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
    s.opacity = L.opacity >= 1 ? '' : Math.max(0, L.opacity);
    s.mixBlendMode = L.blendMode ? BLEND[L.blendMode] || '' : '';
    // Core Animation orders sibling layers by depth; fractions of a point count.
    s.zIndex = L.position.z ? Math.max(-2e9, Math.min(2e9, Math.round(L.position.z * 1000))) : '';

    // Transform, composed as the native renderer does: perspective (only for
    // X/Y rotation or depth, and not inside a 3D scene), rotation, scale, depth.
    const topScene = type === T.SCENE_GROUP && !L.isInsideScene3dgroup;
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
    s.transformOrigin = `${n3(pivotX * 100)}% ${n3(pivotY * 100)}%${L.pivot.z ? ' ' + px(L.pivot.z) : ''}`;
    const preserve = L.isInsideScene3dgroup || topScene;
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
        c.style.backdropFilter = f;
        c.style.webkitBackdropFilter = f;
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
    if (image && image.kind === 'image' && image.width && image.height && (L.widthIsAuto || L.heightIsAuto)) {
      w = image.width / image.scale;
      h = image.height / image.scale;
    }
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
