// src/main.js
import createOrigami from "../engine/origami.js";

// src/paint.js
var c255 = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255);
function cssColor(c, alpha = 1) {
  if (!c) return "transparent";
  const a = Math.min(1, Math.max(0, c.w * alpha));
  return `rgba(${c255(c.x)},${c255(c.y)},${c255(c.z)},${+a.toFixed(4)})`;
}
function firstColor(g) {
  return g && g.gradientStops && g.gradientStops.length ? g.gradientStops[0].color : null;
}
function isGradient(g) {
  return !!g && g.gradientStops && g.gradientStops.length > 1;
}
function isVisiblePaint(g) {
  return !!g && g.gradientStops && g.gradientStops.some((s) => s.color.w > 0);
}
var RADIAL = 2;
function cssGradient(g, w, h) {
  const sx = g.startPosition.x * w, sy = g.startPosition.y * h;
  const ex = g.endPosition.x * w, ey = g.endPosition.y * h;
  const dx = ex - sx, dy = ey - sy;
  const len = Math.hypot(dx, dy);
  const stops = [...g.gradientStops].sort((a, b) => a.position - b.position);
  if (len < 1e-6) return `linear-gradient(${cssColor(stops[stops.length - 1].color)} 0 0)`;
  if (g.type === RADIAL) {
    const list2 = stops.map((s) => `${cssColor(s.color)} ${+(s.position * 100).toFixed(3)}%`).join(",");
    const ratio = g.ratio > 0 ? g.ratio : 1;
    return `radial-gradient(ellipse ${+len.toFixed(3)}px ${+(len * ratio).toFixed(3)}px at ${+sx.toFixed(3)}px ${+sy.toFixed(3)}px,${list2})`;
  }
  const ux = dx / len, uy = dy / len;
  const angle = Math.atan2(ux, -uy);
  const cssLen = Math.abs(w * Math.sin(angle)) + Math.abs(h * Math.cos(angle));
  if (cssLen < 1e-6) return `linear-gradient(${cssColor(stops[0].color)} 0 0)`;
  const offset = (sx - w / 2) * ux + (sy - h / 2) * uy;
  const list = stops.map((s) => `${cssColor(s.color)} ${+(((offset + s.position * len) / cssLen + 0.5) * 100).toFixed(3)}%`).join(",");
  return `linear-gradient(${+(angle * 180 / Math.PI).toFixed(3)}deg,${list})`;
}
function cssPaintImage(g, w, h) {
  if (!g || !g.gradientStops || !g.gradientStops.length) return null;
  if (g.gradientStops.length === 1) {
    const c = g.gradientStops[0].color;
    if (c.w <= 0) return null;
    const css = cssColor(c);
    return `linear-gradient(${css} 0 0)`;
  }
  return cssGradient(g, w, h);
}
var gradientSerial = 0;
function svgPaint(g, w, h) {
  if (!g || !g.gradientStops || !g.gradientStops.length) return { paint: "none", def: null };
  if (g.gradientStops.length === 1) return { paint: cssColor(g.gradientStops[0].color), def: null };
  const NS = "http://www.w3.org/2000/svg";
  const id = `og-g${++gradientSerial}`;
  const sx = g.startPosition.x * w, sy = g.startPosition.y * h;
  const ex = g.endPosition.x * w, ey = g.endPosition.y * h;
  let def;
  if (g.type === RADIAL) {
    def = document.createElementNS(NS, "radialGradient");
    const r = Math.hypot(ex - sx, ey - sy);
    def.setAttribute("cx", sx);
    def.setAttribute("cy", sy);
    def.setAttribute("r", Math.max(r, 1e-3));
    const ratio = g.ratio > 0 ? g.ratio : 1;
    if (ratio !== 1) {
      const a = Math.atan2(ey - sy, ex - sx) * 180 / Math.PI;
      def.setAttribute(
        "gradientTransform",
        `translate(${sx} ${sy}) rotate(${a}) scale(1 ${ratio}) rotate(${-a}) translate(${-sx} ${-sy})`
      );
    }
  } else {
    def = document.createElementNS(NS, "linearGradient");
    def.setAttribute("x1", sx);
    def.setAttribute("y1", sy);
    def.setAttribute("x2", ex);
    def.setAttribute("y2", ey);
  }
  def.setAttribute("id", id);
  def.setAttribute("gradientUnits", "userSpaceOnUse");
  for (const s of [...g.gradientStops].sort((a, b) => a.position - b.position)) {
    const stop = document.createElementNS(NS, "stop");
    stop.setAttribute("offset", s.position);
    stop.setAttribute("stop-color", cssColor(s.color));
    def.appendChild(stop);
  }
  return { paint: `url(#${id})`, def };
}

// src/text.js
var AUTO_CHARACTER_SPACING = -1e4;
var WEIGHTS = [
  ["ultralight", 200],
  ["extralight", 200],
  ["thin", 100],
  ["semibold", 600],
  ["demibold", 600],
  ["extrabold", 800],
  ["ultrabold", 800],
  ["heavy", 800],
  ["black", 900],
  ["bold", 700],
  ["medium", 500],
  ["light", 300],
  ["regular", 400],
  ["book", 400],
  ["roman", 400]
];
var SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Helvetica Neue", "Segoe UI", Roboto, Arial, sans-serif';
var SYSTEM_FAMILIES = [
  [/^\.?sf(pro|ui|compact)?rounded/i, `ui-rounded, "SF Pro Rounded", ${SANS}`],
  [/^\.?sf(ns)?mono/i, 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'],
  [/^\.?newyork/i, 'ui-serif, "New York", Georgia, serif'],
  [/^\.?(sf(pro|ui|ns|compact)?(text|display)?|applesystemuifont|helveticaneuedeskinterface)$/i, SANS]
];
var fontCache = /* @__PURE__ */ new Map();
function fontFor(psName) {
  const name = psName || "";
  let font = fontCache.get(name);
  if (font) return font;
  const dash = name.indexOf("-");
  const base = dash >= 0 ? name.slice(0, dash) : name;
  const variant = (dash >= 0 ? name.slice(dash + 1) : "").toLowerCase();
  let weight = 400;
  for (const [token, w] of WEIGHTS) {
    if (variant.includes(token)) {
      weight = w;
      break;
    }
  }
  const style = /italic|oblique/.test(variant) ? "italic" : "normal";
  let family = null;
  for (const [re, css] of SYSTEM_FAMILIES) {
    if (re.test(base.replace(/\s+/g, ""))) {
      family = css;
      break;
    }
  }
  if (!family) {
    const spaced = base.replace(/([a-z])([A-Z0-9])/g, "$1 $2");
    const quoted = [.../* @__PURE__ */ new Set([name, base, spaced])].filter(Boolean).map((n) => `"${n.replace(/["\\]/g, "")}"`);
    family = `${quoted.join(", ")}, ${SANS}`;
  }
  font = { family, weight, style };
  fontCache.set(name, font);
  return font;
}
var DECORATION = { 1: ["underline", "solid"], 2: ["underline", "double"], 3: ["line-through", "solid"], 4: ["line-through", "double"] };
var TRANSFORM = { 1: "uppercase", 2: "lowercase", 3: "capitalize" };
var ALIGN = ["left", "center", "right", "justify"];
function applyRunStyle(style, r) {
  const font = fontFor(r.fontName);
  style.fontFamily = font.family;
  style.fontWeight = font.weight;
  style.fontStyle = font.style;
  style.fontSize = r.fontSize + "px";
  style.letterSpacing = r.characterSpacing === AUTO_CHARACTER_SPACING ? "normal" : r.characterSpacing + "px";
  style.lineHeight = r.lineHeight > 0 ? r.lineHeight + "px" : "normal";
  const deco = DECORATION[r.decoratorStyle];
  style.textDecorationLine = deco ? deco[0] : "none";
  if (deco) style.textDecorationStyle = deco[1];
  style.textTransform = TRANSFORM[r.textTransform] || "none";
  if (r.color) style.color = r.color;
  if (r.background) style.backgroundColor = r.background;
  if (r.strokeWidth > 0 && r.strokeColor) {
    style.webkitTextStroke = `${r.strokeWidth}px ${r.strokeColor}`;
    style.paintOrder = "stroke fill";
  }
}
var opt = (o, fallback) => o && o.hasValue ? o.value : fallback;
function buildText(settings, paint, probes) {
  const text = settings.text || "";
  const base = {
    fontName: settings.fontName,
    fontSize: settings.fontSize,
    characterSpacing: settings.characterSpacing,
    lineHeight: settings.lineHeight,
    decoratorStyle: settings.decoratorStyle,
    textTransform: settings.textTransform,
    color: paint && paint.color,
    strokeColor: paint && paint.strokeColor,
    strokeWidth: paint ? paint.strokeWidth : 0,
    background: null
  };
  const el = document.createElement("div");
  el.className = "og-text";
  applyRunStyle(el.style, base);
  el.style.textAlign = ALIGN[settings.alignment] || "left";
  const attrs = settings.attributes && settings.attributes.attributes || [];
  const cuts = /* @__PURE__ */ new Set([0, text.length]);
  for (const a of attrs) {
    if (!a.range) continue;
    const start = Number(a.range.location), end = start + Number(a.range.length);
    if (start >= 0 && start <= text.length) cuts.add(start);
    if (end >= 0 && end <= text.length) cuts.add(end);
  }
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) {
    cuts.add(i);
    cuts.add(i + 1);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const paragraphs = [];
  let p = null;
  const newParagraph = () => {
    p = document.createElement("div");
    p.className = "og-p";
    paragraphs.push(p);
    el.appendChild(p);
  };
  newParagraph();
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i], end = points[i + 1];
    const piece = text.slice(start, end);
    if (piece === "\n") {
      newParagraph();
      continue;
    }
    let run = null;
    for (const a of attrs) {
      if (!a.range) continue;
      const s = Number(a.range.location), e = s + Number(a.range.length);
      if (start < s || end > e) continue;
      run = run || { ...base };
      if (a.fontName) run.fontName = a.fontName;
      run.fontSize = opt(a.fontSize, run.fontSize);
      run.characterSpacing = opt(a.characterSpacing, run.characterSpacing);
      run.lineHeight = opt(a.lineHeight, run.lineHeight);
      run.decoratorStyle = opt(a.decoratorStyle, run.decoratorStyle);
      run.textTransform = opt(a.textTransform, run.textTransform);
      if (paint) {
        const fg = firstColor(a.foregroundColor) || a.foregroundColorLegacy;
        if (fg) run.color = cssColor(fg);
        const bg = firstColor(a.backgroundColor) || a.backgroundColorLegacy;
        if (bg && bg.w > 0) run.background = cssColor(bg);
        const sc = firstColor(a.strokeColor) || a.strokeColorLegacy;
        if (sc) run.strokeColor = cssColor(sc);
        run.strokeWidth = opt(a.strokeWidth, run.strokeWidth);
      }
      const spacing = opt(a.paragraphSpacing, null);
      if (spacing !== null) p.__spacing = spacing;
    }
    if (run) {
      const span = document.createElement("span");
      applyRunStyle(span.style, run);
      span.textContent = piece;
      p.appendChild(span);
    } else {
      p.appendChild(document.createTextNode(piece));
    }
  }
  paragraphs.forEach((para, i) => {
    if (!para.firstChild) para.appendChild(document.createTextNode("\u200B"));
    const spacing = para.__spacing !== void 0 ? para.__spacing : settings.paragraphSpacing;
    if (spacing && i < paragraphs.length - 1) para.style.marginBottom = spacing + "px";
  });
  let firstProbe = null, lastProbe = null;
  if (probes) {
    const probe = () => {
      const s = document.createElement("span");
      s.className = "og-probe";
      return s;
    };
    firstProbe = probe();
    lastProbe = probe();
    paragraphs[0].insertBefore(firstProbe, paragraphs[0].firstChild);
    paragraphs[paragraphs.length - 1].appendChild(lastProbe);
  }
  return { el, firstProbe, lastProbe };
}
var measureHost = null;
var measureCanvas = null;
var capHeights = /* @__PURE__ */ new Map();
var measureCache = /* @__PURE__ */ new Map();
function capHeight(fontName, fontSize) {
  const key = fontName + "|" + fontSize;
  let cap = capHeights.get(key);
  if (cap === void 0) {
    measureCanvas = measureCanvas || document.createElement("canvas").getContext("2d");
    const f = fontFor(fontName);
    measureCanvas.font = `${f.style} ${f.weight} ${fontSize}px ${f.family}`;
    const m = measureCanvas.measureText("H");
    cap = m.actualBoundingBoxAscent || fontSize * 0.7;
    capHeights.set(key, cap);
  }
  return cap;
}
function resetTextMeasurements() {
  capHeights.clear();
  measureCache.clear();
}
function measureText(settings, width, height, cacheKey) {
  const key = cacheKey ? cacheKey + "|" + width : null;
  if (key) {
    const hit = measureCache.get(key);
    if (hit) return hit;
  }
  if (!measureHost) {
    measureHost = document.createElement("div");
    measureHost.className = "og-measure";
    document.body.appendChild(measureHost);
  }
  const { el, firstProbe, lastProbe } = buildText(settings, null, true);
  el.style.width = width > 0 ? width + "px" : "max-content";
  measureHost.appendChild(el);
  const box = el.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(el);
  let left = Infinity, right = -Infinity;
  for (const r of range.getClientRects()) {
    if (r.width <= 0) continue;
    left = Math.min(left, r.left);
    right = Math.max(right, r.right);
  }
  let w = right > left ? right - left : 0;
  if (width > 0) w = Math.min(w, width);
  const firstBaseline = firstProbe.getBoundingClientRect().bottom - box.top;
  const lastBaseline = lastProbe.getBoundingClientRect().bottom - box.top;
  const attrs = settings.attributes && settings.attributes.attributes;
  const first = attrs && attrs.find((a) => a.range && Number(a.range.location) === 0 && Number(a.range.length) > 0);
  const cap = capHeight(
    first && first.fontName || settings.fontName,
    first && first.fontSize && first.fontSize.hasValue ? first.fontSize.value : settings.fontSize
  );
  measureHost.removeChild(el);
  const result = [Math.ceil(w - 0.01), box.height, Math.max(0, firstBaseline - cap), lastBaseline];
  if (key) {
    if (measureCache.size > 4e3) measureCache.clear();
    measureCache.set(key, result);
  }
  return result;
}

// src/renderer.js
var SVG_NS = "http://www.w3.org/2000/svg";
var maskSerial = 0;
var clipSerial = 0;
var T = {
  DEFAULT: 0,
  TEXT: 1,
  SHAPE: 2,
  MODEL: 3,
  PARTICLE: 4,
  GRADIENT: 5,
  VIDEO: 6,
  COLOR_FILL: 7,
  PRIVATE_BLUR: 8,
  HLS: 9,
  KEYFRAMES1: 10,
  STANDARD_SHAPE: 11,
  KEYFRAMES: 12,
  ILLUSTRATION: 13,
  STATIC_MAP: 14,
  IMAGE: 15,
  LOTTIE: 16,
  PRIVATE_REFLECTIVE_LAYER: 17,
  EMBODIMENT_LAYER: 18,
  SCENE_GROUP: 19,
  SHADER: 20,
  CLONE_LAYER: 21,
  PRIVATE_REFLECTIVE_CONTAINER: 22,
  PRIVATE_REFLECTIVE_ELEMENT: 23,
  MAP_VIEW: 24,
  VIEW_3D: 25,
  MODEL_3D: 26,
  GROUP_3D: 27
};
var NO_SUBLAYERS = /* @__PURE__ */ new Set([
  T.GRADIENT,
  T.HLS,
  T.KEYFRAMES1,
  T.KEYFRAMES,
  T.PRIVATE_BLUR,
  T.PRIVATE_REFLECTIVE_LAYER,
  T.CLONE_LAYER,
  T.VIDEO,
  T.STATIC_MAP,
  T.LOTTIE,
  T.VIEW_3D,
  T.MODEL_3D,
  T.GROUP_3D
]);
var UNSUPPORTED = {
  [T.PARTICLE]: "Particle emitter",
  [T.HLS]: "Streaming video",
  [T.KEYFRAMES1]: "Keyframes animation",
  [T.KEYFRAMES]: "Keyframes animation",
  [T.STATIC_MAP]: "Map",
  [T.LOTTIE]: "Lottie animation",
  [T.SHADER]: "Shader",
  [T.CLONE_LAYER]: "Clone layer",
  [T.MAP_VIEW]: "Map",
  [T.VIEW_3D]: "3D view",
  [T.MODEL_3D]: "3D model",
  [T.GROUP_3D]: "3D group",
  [T.PRIVATE_REFLECTIVE_LAYER]: "Glass material",
  [T.PRIVATE_REFLECTIVE_CONTAINER]: "Glass material"
};
var BLEND = [
  "normal",
  "darken",
  "multiply",
  "color-burn",
  "lighten",
  "screen",
  "color-dodge",
  "overlay",
  "soft-light",
  "hard-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
  "plus-lighter",
  "normal"
];
var MODE = { ASPECT_FILL: 0, ASPECT: 1, RESIZE: 2, TILE: 3 };
var BORDER = { INSIDE: 0, CENTER: 1, OUTSIDE: 2 };
var ELLIPSE = 1;
var CAPS = ["butt", "round", "square"];
var JOINS = ["miter", "round", "bevel"];
var keyOf = (layerPath) => {
  const p = layerPath && layerPath.path;
  if (!p || !p.length) return "";
  let k = "";
  for (let i = 0; i < p.length; i++) k += (i ? "/" : "") + p[i].patchId + ":" + p[i].loopIndex;
  return k;
};
var px = (v) => +v.toFixed(3) + "px";
var n3 = (v) => +v.toFixed(4);
function sniffMime(b) {
  if (b[0] === 137 && b[1] === 80) return "image/png";
  if (b[0] === 255 && b[1] === 216) return "image/jpeg";
  if (b[0] === 71 && b[1] === 73) return "image/gif";
  if (b[0] === 82 && b[1] === 73 && b[8] === 87 && b[9] === 69) return "image/webp";
  if (b[0] === 82 && b[1] === 73 && b[8] === 87 && b[9] === 65) return "audio/wav";
  if (b[0] === 60 || b[0] === 239 && b[3] === 60) return "image/svg+xml";
  if (b[4] === 102 && b[5] === 116 && b[6] === 121 && b[7] === 112) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand.startsWith("M4A")) return "audio/mp4";
    if (brand === "qt  ") return "video/quicktime";
    return "video/mp4";
  }
  if (b[0] === 73 && b[1] === 68 && b[2] === 51 || b[0] === 255 && (b[1] & 224) === 224) return "audio/mpeg";
  if (b[0] === 70 && b[1] === 79 && b[2] === 82 && b[3] === 77) return "audio/aiff";
  if (b[0] === 99 && b[1] === 97 && b[2] === 102 && b[3] === 102) return "audio/x-caf";
  return "application/octet-stream";
}
var Resources = class {
  constructor(engine) {
    this.engine = engine;
    this.cache = /* @__PURE__ */ new Map();
  }
  /** {url, mime, width, height, scale} for a resource ID, or null. */
  get(id) {
    const key = String(id);
    if (this.cache.has(key)) return this.cache.get(key);
    let entry = null;
    try {
      const res = this.engine.getResource(id);
      if (res) {
        for (const kind of ["image", "video", "sound"]) {
          const part = res[kind]();
          const file = part && part.file();
          const data = file && file.dataArray();
          if (!data || !data.length) continue;
          const bytes = data.slice();
          const mime = sniffMime(bytes);
          entry = {
            kind,
            mime,
            url: URL.createObjectURL(new Blob([bytes], { type: mime })),
            width: Number(part.width()) || 0,
            height: Number(part.height()) || 0,
            scale: kind === "image" ? part.scale() || 1 : 1
          };
          break;
        }
      }
    } catch (err) {
      console.warn("resource", key, err);
    }
    this.cache.set(key, entry);
    return entry;
  }
  clear() {
    for (const e of this.cache.values()) if (e) URL.revokeObjectURL(e.url);
    this.cache.clear();
  }
};
var Renderer = class {
  constructor(engine, root) {
    this.engine = engine;
    this.root = root;
    this.resources = new Resources(engine);
    this.reset();
  }
  reset() {
    this.layers = /* @__PURE__ */ new Map();
    this.nodes = /* @__PURE__ */ new Map();
    this.masks = /* @__PURE__ */ new Map();
    this.maskOf = /* @__PURE__ */ new Map();
    this.videos = /* @__PURE__ */ new Map();
    this.hierarchyFrame = -2;
    this.tree = null;
    this.unsupported = /* @__PURE__ */ new Set();
    this.screenWidth = 375;
    this.root.textContent = "";
    this.resources.clear();
  }
  /** Applies a WireGetLayersResponseFT. Returns the root layer's size, or null. */
  update(response) {
    const rs = response.renderState;
    if (!rs) return null;
    const full = Number(rs.sparseUpdateAfterFrame) === 0;
    const dirty = /* @__PURE__ */ new Set();
    if (full) this.layers.clear();
    const list = rs.layers && rs.layers.value || [];
    for (let i = 0; i < list.length; i++) {
      const layer = list[i].second;
      if (!layer) continue;
      const key = keyOf(layer.layerPath);
      this.layers.set(key, layer);
      dirty.add(key);
    }
    const rootLayer = this.layers.get("");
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
    this.seen = /* @__PURE__ */ new Set();
    this.seenMasks = /* @__PURE__ */ new Set();
    this.maskOf = /* @__PURE__ */ new Map();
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
      this.destroyNode(node);
      this.nodes.delete(key);
    }
    if (!mask) {
      const el = document.createElement("div");
      el.className = "og-mask";
      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("class", "og-mask-defs");
      svg.__own = true;
      const maskEl = document.createElementNS(SVG_NS, "mask");
      const id = `og-m${++maskSerial}`;
      maskEl.setAttribute("id", id);
      maskEl.setAttribute("maskUnits", "userSpaceOnUse");
      maskEl.setAttribute("x", -2e4);
      maskEl.setAttribute("y", -2e4);
      maskEl.setAttribute("width", 4e4);
      maskEl.setAttribute("height", 4e4);
      maskEl.style.maskType = "alpha";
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
    const claim = (h) => {
      const k = keyOf(h.layerPath);
      this.seen.add(k);
      this.maskOf.set(k, mask);
      const stale = this.nodes.get(k);
      if (stale) {
        this.destroyNode(stale);
        this.nodes.delete(k);
      }
      for (const child of h.sublayers) claim(child);
    };
    claim(sub);
    this.buildSublayers(mask.el, { sublayers: sub.maskedLayers }, dirty);
    return mask.el;
  }
  createNode(key, layer) {
    const el = document.createElement("div");
    el.className = "og-l";
    const c = document.createElement("div");
    c.className = "og-c";
    el.appendChild(c);
    if (UNSUPPORTED[layer.type]) this.unsupported.add(UNSUPPORTED[layer.type]);
    return { key, el, c, b: null, type: layer.type, hasChildren: false, own: null, sig: {} };
  }
  destroyNode(node) {
    node.el.remove();
    if (node.video) {
      node.video.pause();
      node.video.removeAttribute("src");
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
    const takesImage = type === T.IMAGE || type === T.DEFAULT || type === T.SCENE_GROUP;
    const contents = L.contents && L.contents !== 0n ? L.contents : null;
    const image = takesImage && contents ? this.resources.get(contents) : null;
    if (image && image.kind === "image" && image.width && image.height && (L.widthIsAuto || L.heightIsAuto)) {
      w = image.width / image.scale;
      h = image.height / image.scale;
    }
    if (type === T.SHAPE) {
      if (w === 0 && h === 0) {
        const r = this.engine.layerOutline(L.layerPath, 0, 0);
        const at = r.indexOf(";");
        if (at > 0) {
          const dims = r.slice(0, at).trim().split(/\s+/).map(Number);
          w = dims[0] || 0;
          h = dims[1] || 0;
          outline = r.slice(at + 1);
        }
        pivotX = 0;
        pivotY = 0;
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
    s.opacity = L.opacity >= 1 ? "" : Math.max(0, L.opacity);
    s.mixBlendMode = L.blendMode ? BLEND[L.blendMode] || "" : "";
    s.zIndex = L.position.z ? Math.max(-2e9, Math.min(2e9, Math.round(L.position.z * 1e3))) : "";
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
    s.transformOrigin = `${n3(pivotX * 100)}% ${n3(pivotY * 100)}%${L.pivot.z ? " " + px(L.pivot.z) : ""}`;
    const preserve = L.isInsideScene3dgroup || topScene;
    s.transformStyle = preserve ? "preserve-3d" : "";
    c.style.transformStyle = preserve ? "preserve-3d" : "";
    if (topScene && L.perspective > 0) {
      c.style.perspective = px(L.perspective);
      c.style.perspectiveOrigin = `${n3(pivotX * 100)}% ${n3(pivotY * 100)}%`;
    } else if (c.style.perspective) {
      c.style.perspective = "";
    }
    const isShape = type === T.SHAPE;
    const ellipse = !isShape && L.standardShape === ELLIPSE && type === T.STANDARD_SHAPE;
    const maxR = Math.min(w, h) / 2;
    const cr = L.cornerRadius;
    const rr = [cr.x, cr.y, cr.w, cr.z].map((v) => Math.min(Math.max(v || 0, 0), maxR));
    const rounded = rr.some((v) => v > 0);
    const radius = ellipse ? "50%" : rounded ? rr.map(px).join(" ") : "";
    c.style.borderRadius = isShape ? "" : radius;
    const clips = L.masksToBounds && !isShape && type !== T.STANDARD_SHAPE;
    c.style.overflow = clips ? "hidden" : "";
    switch (type) {
      case T.TEXT:
        this.configureText(node, L, w, h);
        break;
      case T.SHAPE:
        this.configureShape(node, L, w, h, outline);
        break;
      case T.GRADIENT:
        this.setBackground(c, [L.gradient ? cssPaintImage(L.gradient.gradient, w, h) : null], ["100% 100%"], ["no-repeat"], ["0 0"]);
        break;
      case T.VIDEO:
        this.configureVideo(node, L);
        this.setBackground(c, [cssPaintImage(L.backgroundColor, w, h)], ["100% 100%"], ["no-repeat"], ["0 0"]);
        break;
      case T.PRIVATE_BLUR: {
        const blur = L.blur;
        const f = blur && blur.radius > 0 ? `blur(${px(blur.radius)})${blur.saturation && blur.saturation !== 1 ? ` saturate(${n3(blur.saturation)})` : ""}` : "";
        c.style.backdropFilter = f;
        c.style.webkitBackdropFilter = f;
        this.setBackground(c, [cssPaintImage(L.backgroundColor, w, h)], ["100% 100%"], ["no-repeat"], ["0 0"]);
        break;
      }
      default: {
        const images = [], sizes = [], repeats = [], positions = [];
        let fill = L.backgroundColor;
        if (image && image.kind === "image") {
          images.push(`url("${image.url}")`);
          if (L.contentMode === MODE.TILE) {
            sizes.push(`${px(image.width / image.scale)} ${px(image.height / image.scale)}`);
            repeats.push("repeat");
            positions.push("0 0");
            fill = null;
          } else {
            sizes.push(L.contentMode === MODE.ASPECT_FILL ? "cover" : L.contentMode === MODE.ASPECT ? "contain" : "100% 100%");
            repeats.push("no-repeat");
            positions.push("center");
          }
        }
        images.push(fill ? cssPaintImage(fill, w, h) : null);
        sizes.push("100% 100%");
        repeats.push("no-repeat");
        positions.push("0 0");
        this.setBackground(c, images, sizes, repeats, positions);
      }
    }
    this.configureBorder(node, L, w, h, { ellipse, rr, rounded, outline });
    this.configureShadow(node, L, radius);
  }
  setBackground(c, images, sizes, repeats, positions) {
    const keep = images.map((img, i) => img ? i : -1).filter((i) => i >= 0);
    const s = c.style;
    const value = keep.map((i) => images[i]).join(",");
    if (c.__bg !== value) {
      c.__bg = value;
      s.backgroundImage = value;
    }
    s.backgroundSize = keep.map((i) => sizes[i]).join(",");
    s.backgroundRepeat = keep.map((i) => repeats[i]).join(",");
    s.backgroundPosition = keep.map((i) => positions[i]).join(",");
  }
  ownElement(node, tag, className, svg) {
    if (node.own && node.own.__tag === tag) return node.own;
    if (node.own) node.own.remove();
    const el = svg ? document.createElementNS(SVG_NS, tag) : document.createElement(tag);
    el.__tag = tag;
    el.__own = true;
    if (svg) el.setAttribute("class", className);
    else el.className = className;
    node.c.insertBefore(el, node.c.firstChild);
    node.own = el;
    return el;
  }
  configureText(node, L, w, h) {
    const settings = L.text;
    const c = node.c;
    this.setBackground(c, [cssPaintImage(L.backgroundColor, w, h)], ["100% 100%"], ["no-repeat"], ["0 0"]);
    if (!settings) {
      if (node.own) {
        node.own.remove();
        node.own = null;
      }
      return;
    }
    const holder = this.ownElement(node, "div", "og-text-holder");
    holder.style.justifyContent = settings.verticalAlignment === 1 ? "center" : settings.verticalAlignment === 2 ? "flex-end" : "flex-start";
    const stroke = L.stroke && L.stroke.strokeWidth > 0 ? L.stroke : null;
    const paint = {
      color: cssColor(firstColor(L.foregroundColor)),
      strokeColor: stroke ? cssColor(firstColor(stroke.strokeColor)) : null,
      strokeWidth: stroke ? stroke.strokeWidth : 0
    };
    const sig = JSON.stringify([settings, paint], (k, v) => typeof v === "bigint" ? String(v) : v);
    if (node.sig.text !== sig) {
      node.sig.text = sig;
      holder.textContent = "";
      const { el } = buildText(settings, paint, false);
      if (isGradient(L.foregroundColor)) {
        el.style.backgroundImage = cssPaintImage(L.foregroundColor, w, h);
        el.style.webkitBackgroundClip = "text";
        el.style.backgroundClip = "text";
        el.style.color = "transparent";
      }
      if (settings.truncation === 1) el.classList.add("og-truncate");
      holder.appendChild(el);
      node.textEl = el;
    }
    if (settings.truncation === 1 && node.textEl) {
      const lh = settings.lineHeight > 0 ? settings.lineHeight : settings.fontSize * 1.2;
      node.textEl.style.webkitLineClamp = Math.max(1, Math.floor((h + 1) / lh));
    }
  }
  configureShape(node, L, w, h, d) {
    const svg = this.ownElement(node, "svg", "og-svg", true);
    const stroke = L.stroke && L.stroke.strokeWidth > 0 ? L.stroke : null;
    const sig = `${d}|${w}|${h}|${JSON.stringify([L.foregroundColor, stroke], (k, v) => typeof v === "bigint" ? String(v) : v)}`;
    if (node.sig.shape === sig) return;
    node.sig.shape = sig;
    svg.textContent = "";
    if (!d) return;
    const defs = document.createElementNS(SVG_NS, "defs");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill-rule", "evenodd");
    const fill = svgPaint(L.foregroundColor, w, h);
    if (fill.def) defs.appendChild(fill.def);
    path.setAttribute("fill", fill.paint);
    if (stroke) this.strokePath(path, defs, stroke, w, h);
    if (defs.firstChild) svg.appendChild(defs);
    svg.appendChild(path);
  }
  strokePath(path, defs, stroke, w, h) {
    const paint = svgPaint(stroke.strokeColor, w, h);
    if (paint.def) defs.appendChild(paint.def);
    path.setAttribute("stroke", paint.paint);
    path.setAttribute("stroke-width", stroke.strokeWidth);
    path.setAttribute("stroke-linecap", CAPS[stroke.lineCap] || "butt");
    path.setAttribute("stroke-linejoin", JOINS[stroke.lineJoin] || "miter");
    path.setAttribute("stroke-miterlimit", 10);
    const start = Math.max(0, stroke.strokeStart), end = Math.min(1, stroke.strokeEnd);
    if (start > 0 || end < 1) {
      path.setAttribute("pathLength", 1);
      path.setAttribute("stroke-dasharray", `${Math.max(0, end - start)} 2`);
      path.setAttribute("stroke-dashoffset", -start);
      if (end <= start) path.setAttribute("stroke", "none");
    }
  }
  configureBorder(node, L, w, h, shape) {
    const stroke = L.stroke && L.stroke.strokeWidth > 0 && isVisiblePaint(L.stroke.strokeColor) ? L.stroke : null;
    if (!stroke || node.type === T.SHAPE || node.type === T.TEXT) {
      if (node.b) {
        node.b.remove();
        node.b = null;
      }
      return;
    }
    let width = stroke.strokeWidth;
    let adjustment = 0;
    if (stroke.borderPosition === BORDER.INSIDE) {
      adjustment = Math.min(width / 2, Math.min(w, h) / 4);
      width = adjustment * 2;
    } else if (stroke.borderPosition === BORDER.OUTSIDE) {
      adjustment = -width / 2;
    }
    const partial = stroke.strokeStart > 0 || stroke.strokeEnd < 1;
    const simple = !partial && !isGradient(stroke.strokeColor);
    const tag = simple ? "div" : "svg";
    if (node.b && node.b.__tag !== tag) {
      node.b.remove();
      node.b = null;
    }
    if (!node.b) {
      node.b = simple ? document.createElement("div") : document.createElementNS(SVG_NS, "svg");
      node.b.__tag = tag;
      node.b.setAttribute("class", simple ? "og-b" : "og-b og-svg");
      node.el.appendChild(node.b);
    }
    const b = node.b;
    if (simple) {
      const out = width / 2 - adjustment;
      const s = b.style;
      s.inset = px(-out);
      s.border = `${px(width)} solid ${cssColor(firstColor(stroke.strokeColor))}`;
      s.borderRadius = shape.ellipse ? "50%" : shape.rounded ? shape.rr.map((r) => px(r > 0 ? Math.max(r + out, 0) : 0)).join(" ") : "";
      return;
    }
    const minRadius = stroke.borderPosition === BORDER.INSIDE && node.type === T.STANDARD_SHAPE ? stroke.strokeWidth / 2 : 0;
    const d = this.engine.layerOutline(L.layerPath, w, h, adjustment, minRadius);
    b.textContent = "";
    const defs = document.createElementNS(SVG_NS, "defs");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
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
        c.style.boxShadow = "";
        el.style.filter = "";
        node.shadow = false;
      }
      return;
    }
    node.shadow = true;
    const css = cssColor(color, sh.opacity);
    const blur = px(Math.max(0, sh.radius) * 2);
    if (node.hasChildren || node.type === T.TEXT || node.type === T.SHAPE) {
      c.style.boxShadow = "";
      el.style.filter = `drop-shadow(${px(sh.offset.x)} ${px(sh.offset.y)} ${blur} ${css})`;
    } else {
      el.style.filter = "";
      c.style.boxShadow = `${px(sh.offset.x)} ${px(sh.offset.y)} ${blur} ${css}`;
    }
  }
  configureVideo(node, L) {
    const contents = L.contents && L.contents !== 0n ? L.contents : null;
    const res = contents ? this.resources.get(contents) : null;
    if (!res || res.kind !== "video") {
      if (node.own) {
        node.own.remove();
        node.own = null;
        node.video = null;
        this.videos.delete(node.key);
      }
      return;
    }
    const video = this.ownElement(node, "video", "og-video");
    if (node.video !== video) {
      node.video = video;
      video.playsInline = true;
      video.preload = "auto";
      video.src = res.url;
      this.videos.set(node.key, node);
    }
    node.layerPath = L.layerPath;
    video.style.objectFit = L.contentMode === MODE.ASPECT_FILL ? "cover" : L.contentMode === MODE.ASPECT ? "contain" : "fill";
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
          video.muted = true;
          video.play().catch(() => {
          });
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
    m.textContent = "";
    const defs = document.createElementNS(SVG_NS, "defs");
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
    if (image && image.kind === "image" && image.width && image.height && (L.widthIsAuto || L.heightIsAuto)) {
      w = image.width / image.scale;
      h = image.height / image.scale;
    }
    if (type === T.SHAPE) {
      if (w === 0 && h === 0) {
        const r = this.engine.layerOutline(L.layerPath, 0, 0);
        const at = r.indexOf(";");
        if (at > 0) {
          const dims = r.slice(0, at).trim().split(/\s+/).map(Number);
          w = dims[0] || 0;
          h = dims[1] || 0;
          d = r.slice(at + 1);
        }
        pivotX = 0;
        pivotY = 0;
      } else {
        d = this.engine.layerOutline(L.layerPath, w, h);
      }
    } else if (type !== T.TEXT) {
      d = this.engine.layerOutline(L.layerPath, w, h);
    }
    const g = document.createElementNS(SVG_NS, "g");
    const cx = pivotX * w, cy = pivotY * h;
    let t = `translate(${n3(L.origin.x - cx)} ${n3(L.origin.y - cy)})`;
    const sx = L.scale.x * Math.cos(L.rotation.y * Math.PI / 180);
    const sy = L.scale.y * Math.cos(L.rotation.x * Math.PI / 180);
    if (L.rotation.z || sx !== 1 || sy !== 1) {
      t += ` translate(${n3(cx)} ${n3(cy)}) rotate(${n3(L.rotation.z)}) scale(${n3(sx)} ${n3(sy)}) translate(${n3(-cx)} ${n3(-cy)})`;
    }
    g.setAttribute("transform", t);
    if (L.opacity < 1) g.setAttribute("opacity", n3(L.opacity));
    parent.appendChild(g);
    const fillPath = (paintSource, rule) => {
      if (!d || !isVisiblePaint(paintSource)) return;
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      if (rule) path.setAttribute("fill-rule", "evenodd");
      const paint = svgPaint(paintSource, w, h);
      if (paint.def) defs.appendChild(paint.def);
      path.setAttribute("fill", paint.paint);
      g.appendChild(path);
      return path;
    };
    let inner = g;
    const clips = L.masksToBounds && type !== T.SHAPE && type !== T.STANDARD_SHAPE && d;
    if (clips && (sub.sublayers.length || image)) {
      const clip = document.createElementNS(SVG_NS, "clipPath");
      const id = `og-c${++clipSerial}`;
      clip.setAttribute("id", id);
      const cp = document.createElementNS(SVG_NS, "path");
      cp.setAttribute("d", d);
      clip.appendChild(cp);
      defs.appendChild(clip);
      inner = document.createElementNS(SVG_NS, "g");
      inner.setAttribute("clip-path", `url(#${id})`);
    }
    if (type === T.SHAPE) {
      const path = fillPath(L.foregroundColor, true);
      if (L.stroke && L.stroke.strokeWidth > 0) {
        const sp = path || document.createElementNS(SVG_NS, "path");
        if (!path) {
          sp.setAttribute("d", d || "");
          sp.setAttribute("fill", "none");
          g.appendChild(sp);
        }
        this.strokePath(sp, defs, L.stroke, w, h);
      }
    } else if (type === T.GRADIENT) {
      if (L.gradient) fillPath(L.gradient.gradient);
    } else if (type === T.TEXT) {
      this.paintMaskText(g, L, w, h);
    } else if (type !== T.PARTICLE) {
      if (!(image && L.contentMode === MODE.TILE)) fillPath(L.backgroundColor);
      if (image && image.kind === "image") {
        const img = document.createElementNS(SVG_NS, "image");
        img.setAttribute("href", image.url);
        img.setAttribute("width", w);
        img.setAttribute("height", h);
        img.setAttribute(
          "preserveAspectRatio",
          L.contentMode === MODE.ASPECT_FILL ? "xMidYMid slice" : L.contentMode === MODE.ASPECT ? "xMidYMid meet" : "none"
        );
        inner.appendChild(img);
      }
      if (L.stroke && L.stroke.strokeWidth > 0 && isVisiblePaint(L.stroke.strokeColor)) {
        const sp = document.createElementNS(SVG_NS, "path");
        sp.setAttribute("d", d || "");
        sp.setAttribute("fill", "none");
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
    const lines = settings.text.split("\n");
    const lineHeight = settings.lineHeight > 0 ? settings.lineHeight : settings.fontSize * 1.2;
    const total = lineHeight * lines.length;
    const top = settings.verticalAlignment === 1 ? (h - total) / 2 : settings.verticalAlignment === 2 ? h - total : 0;
    const anchor = settings.alignment === 1 ? "middle" : settings.alignment === 2 ? "end" : "start";
    const x = settings.alignment === 1 ? w / 2 : settings.alignment === 2 ? w : 0;
    const color = firstColor(L.foregroundColor);
    lines.forEach((line, i) => {
      const text = document.createElementNS(SVG_NS, "text");
      text.setAttribute("x", n3(x));
      text.setAttribute("y", n3(top + i * lineHeight + (lineHeight - settings.fontSize * 1.2) / 2 + settings.fontSize * 0.95));
      text.setAttribute("text-anchor", anchor);
      text.setAttribute("font-family", font.family);
      text.setAttribute("font-weight", font.weight);
      text.setAttribute("font-style", font.style);
      text.setAttribute("font-size", settings.fontSize);
      if (settings.characterSpacing !== -1e4) text.setAttribute("letter-spacing", settings.characterSpacing);
      text.setAttribute("fill", color ? cssColor(color) : "#000");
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
};

// node_modules/flatbuffers/mjs/constants.js
var SIZEOF_SHORT = 2;
var SIZEOF_INT = 4;
var FILE_IDENTIFIER_LENGTH = 4;
var SIZE_PREFIX_LENGTH = 4;

// node_modules/flatbuffers/mjs/utils.js
var int32 = new Int32Array(2);
var float32 = new Float32Array(int32.buffer);
var float64 = new Float64Array(int32.buffer);
var isLittleEndian = new Uint16Array(new Uint8Array([1, 0]).buffer)[0] === 1;

// node_modules/flatbuffers/mjs/encoding.js
var Encoding;
(function(Encoding2) {
  Encoding2[Encoding2["UTF8_BYTES"] = 1] = "UTF8_BYTES";
  Encoding2[Encoding2["UTF16_STRING"] = 2] = "UTF16_STRING";
})(Encoding || (Encoding = {}));

// node_modules/flatbuffers/mjs/byte-buffer.js
var ByteBuffer = class _ByteBuffer {
  /**
   * Create a new ByteBuffer with a given array of bytes (`Uint8Array`)
   */
  constructor(bytes_) {
    this.bytes_ = bytes_;
    this.position_ = 0;
    this.text_decoder_ = new TextDecoder();
  }
  /**
   * Create and allocate a new ByteBuffer with a given size.
   */
  static allocate(byte_size) {
    return new _ByteBuffer(new Uint8Array(byte_size));
  }
  clear() {
    this.position_ = 0;
  }
  /**
   * Get the underlying `Uint8Array`.
   */
  bytes() {
    return this.bytes_;
  }
  /**
   * Get the buffer's position.
   */
  position() {
    return this.position_;
  }
  /**
   * Set the buffer's position.
   */
  setPosition(position) {
    this.position_ = position;
  }
  /**
   * Get the buffer's capacity.
   */
  capacity() {
    return this.bytes_.length;
  }
  readInt8(offset) {
    return this.readUint8(offset) << 24 >> 24;
  }
  readUint8(offset) {
    return this.bytes_[offset];
  }
  readInt16(offset) {
    return this.readUint16(offset) << 16 >> 16;
  }
  readUint16(offset) {
    return this.bytes_[offset] | this.bytes_[offset + 1] << 8;
  }
  readInt32(offset) {
    return this.bytes_[offset] | this.bytes_[offset + 1] << 8 | this.bytes_[offset + 2] << 16 | this.bytes_[offset + 3] << 24;
  }
  readUint32(offset) {
    return this.readInt32(offset) >>> 0;
  }
  readInt64(offset) {
    return BigInt.asIntN(64, BigInt(this.readUint32(offset)) + (BigInt(this.readUint32(offset + 4)) << BigInt(32)));
  }
  readUint64(offset) {
    return BigInt.asUintN(64, BigInt(this.readUint32(offset)) + (BigInt(this.readUint32(offset + 4)) << BigInt(32)));
  }
  readFloat32(offset) {
    int32[0] = this.readInt32(offset);
    return float32[0];
  }
  readFloat64(offset) {
    int32[isLittleEndian ? 0 : 1] = this.readInt32(offset);
    int32[isLittleEndian ? 1 : 0] = this.readInt32(offset + 4);
    return float64[0];
  }
  writeInt8(offset, value) {
    this.bytes_[offset] = value;
  }
  writeUint8(offset, value) {
    this.bytes_[offset] = value;
  }
  writeInt16(offset, value) {
    this.bytes_[offset] = value;
    this.bytes_[offset + 1] = value >> 8;
  }
  writeUint16(offset, value) {
    this.bytes_[offset] = value;
    this.bytes_[offset + 1] = value >> 8;
  }
  writeInt32(offset, value) {
    this.bytes_[offset] = value;
    this.bytes_[offset + 1] = value >> 8;
    this.bytes_[offset + 2] = value >> 16;
    this.bytes_[offset + 3] = value >> 24;
  }
  writeUint32(offset, value) {
    this.bytes_[offset] = value;
    this.bytes_[offset + 1] = value >> 8;
    this.bytes_[offset + 2] = value >> 16;
    this.bytes_[offset + 3] = value >> 24;
  }
  writeInt64(offset, value) {
    this.writeInt32(offset, Number(BigInt.asIntN(32, value)));
    this.writeInt32(offset + 4, Number(BigInt.asIntN(32, value >> BigInt(32))));
  }
  writeUint64(offset, value) {
    this.writeUint32(offset, Number(BigInt.asUintN(32, value)));
    this.writeUint32(offset + 4, Number(BigInt.asUintN(32, value >> BigInt(32))));
  }
  writeFloat32(offset, value) {
    float32[0] = value;
    this.writeInt32(offset, int32[0]);
  }
  writeFloat64(offset, value) {
    float64[0] = value;
    this.writeInt32(offset, int32[isLittleEndian ? 0 : 1]);
    this.writeInt32(offset + 4, int32[isLittleEndian ? 1 : 0]);
  }
  /**
   * Return the file identifier.   Behavior is undefined for FlatBuffers whose
   * schema does not include a file_identifier (likely points at padding or the
   * start of a the root vtable).
   */
  getBufferIdentifier() {
    if (this.bytes_.length < this.position_ + SIZEOF_INT + FILE_IDENTIFIER_LENGTH) {
      throw new Error("FlatBuffers: ByteBuffer is too short to contain an identifier.");
    }
    let result = "";
    for (let i = 0; i < FILE_IDENTIFIER_LENGTH; i++) {
      result += String.fromCharCode(this.readInt8(this.position_ + SIZEOF_INT + i));
    }
    return result;
  }
  /**
   * Look up a field in the vtable, return an offset into the object, or 0 if the
   * field is not present.
   */
  __offset(bb_pos, vtable_offset) {
    const vtable = bb_pos - this.readInt32(bb_pos);
    return vtable_offset < this.readInt16(vtable) ? this.readInt16(vtable + vtable_offset) : 0;
  }
  /**
   * Initialize any Table-derived type to point to the union at the given offset.
   */
  __union(t, offset) {
    t.bb_pos = offset + this.readInt32(offset);
    t.bb = this;
    return t;
  }
  /**
   * Create a JavaScript string from UTF-8 data stored inside the FlatBuffer.
   * This allocates a new string and converts to wide chars upon each access.
   *
   * To avoid the conversion to string, pass Encoding.UTF8_BYTES as the
   * "optionalEncoding" argument. This is useful for avoiding conversion when
   * the data will just be packaged back up in another FlatBuffer later on.
   *
   * @param offset
   * @param opt_encoding Defaults to UTF16_STRING
   */
  __string(offset, opt_encoding) {
    offset += this.readInt32(offset);
    const length = this.readInt32(offset);
    offset += SIZEOF_INT;
    const utf8bytes = this.bytes_.subarray(offset, offset + length);
    if (opt_encoding === Encoding.UTF8_BYTES)
      return utf8bytes;
    else
      return this.text_decoder_.decode(utf8bytes);
  }
  /**
   * Handle unions that can contain string as its member, if a Table-derived type then initialize it,
   * if a string then return a new one
   *
   * WARNING: strings are immutable in JS so we can't change the string that the user gave us, this
   * makes the behaviour of __union_with_string different compared to __union
   */
  __union_with_string(o, offset) {
    if (typeof o === "string") {
      return this.__string(offset);
    }
    return this.__union(o, offset);
  }
  /**
   * Retrieve the relative offset stored at "offset"
   */
  __indirect(offset) {
    return offset + this.readInt32(offset);
  }
  /**
   * Get the start of data of a vector whose offset is stored at "offset" in this object.
   */
  __vector(offset) {
    return offset + this.readInt32(offset) + SIZEOF_INT;
  }
  /**
   * Get the length of a vector whose offset is stored at "offset" in this object.
   */
  __vector_len(offset) {
    return this.readInt32(offset + this.readInt32(offset));
  }
  __has_identifier(ident) {
    if (ident.length != FILE_IDENTIFIER_LENGTH) {
      throw new Error("FlatBuffers: file identifier must be length " + FILE_IDENTIFIER_LENGTH);
    }
    for (let i = 0; i < FILE_IDENTIFIER_LENGTH; i++) {
      if (ident.charCodeAt(i) != this.readInt8(this.position() + SIZEOF_INT + i)) {
        return false;
      }
    }
    return true;
  }
  /**
   * A helper function for generating list for obj api
   */
  createScalarList(listAccessor, listLength) {
    const ret = [];
    for (let i = 0; i < listLength; ++i) {
      const val = listAccessor(i);
      if (val !== null) {
        ret.push(val);
      }
    }
    return ret;
  }
  /**
   * A helper function for generating list for obj api
   * @param listAccessor function that accepts an index and return data at that index
   * @param listLength listLength
   * @param res result list
   */
  createObjList(listAccessor, listLength) {
    const ret = [];
    for (let i = 0; i < listLength; ++i) {
      const val = listAccessor(i);
      if (val !== null) {
        ret.push(val.unpack());
      }
    }
    return ret;
  }
};

// node_modules/flatbuffers/mjs/builder.js
var Builder = class _Builder {
  /**
   * Create a FlatBufferBuilder.
   */
  constructor(opt_initial_size) {
    this.minalign = 1;
    this.vtable = null;
    this.vtable_in_use = 0;
    this.isNested = false;
    this.object_start = 0;
    this.vtables = [];
    this.vector_num_elems = 0;
    this.force_defaults = false;
    this.string_maps = null;
    this.text_encoder = new TextEncoder();
    let initial_size;
    if (!opt_initial_size) {
      initial_size = 1024;
    } else {
      initial_size = opt_initial_size;
    }
    this.bb = ByteBuffer.allocate(initial_size);
    this.space = initial_size;
  }
  clear() {
    this.bb.clear();
    this.space = this.bb.capacity();
    this.minalign = 1;
    this.vtable = null;
    this.vtable_in_use = 0;
    this.isNested = false;
    this.object_start = 0;
    this.vtables = [];
    this.vector_num_elems = 0;
    this.force_defaults = false;
    this.string_maps = null;
  }
  /**
   * In order to save space, fields that are set to their default value
   * don't get serialized into the buffer. Forcing defaults provides a
   * way to manually disable this optimization.
   *
   * @param forceDefaults true always serializes default values
   */
  forceDefaults(forceDefaults) {
    this.force_defaults = forceDefaults;
  }
  /**
   * Get the ByteBuffer representing the FlatBuffer. Only call this after you've
   * called finish(). The actual data starts at the ByteBuffer's current position,
   * not necessarily at 0.
   */
  dataBuffer() {
    return this.bb;
  }
  /**
   * Get the bytes representing the FlatBuffer. Only call this after you've
   * called finish().
   */
  asUint8Array() {
    return this.bb.bytes().subarray(this.bb.position(), this.bb.position() + this.offset());
  }
  /**
   * Prepare to write an element of `size` after `additional_bytes` have been
   * written, e.g. if you write a string, you need to align such the int length
   * field is aligned to 4 bytes, and the string data follows it directly. If all
   * you need to do is alignment, `additional_bytes` will be 0.
   *
   * @param size This is the of the new element to write
   * @param additional_bytes The padding size
   */
  prep(size, additional_bytes) {
    if (size > this.minalign) {
      this.minalign = size;
    }
    const align_size = ~(this.bb.capacity() - this.space + additional_bytes) + 1 & size - 1;
    while (this.space < align_size + size + additional_bytes) {
      const old_buf_size = this.bb.capacity();
      this.bb = _Builder.growByteBuffer(this.bb);
      this.space += this.bb.capacity() - old_buf_size;
    }
    this.pad(align_size);
  }
  pad(byte_size) {
    for (let i = 0; i < byte_size; i++) {
      this.bb.writeInt8(--this.space, 0);
    }
  }
  writeInt8(value) {
    this.bb.writeInt8(this.space -= 1, value);
  }
  writeInt16(value) {
    this.bb.writeInt16(this.space -= 2, value);
  }
  writeInt32(value) {
    this.bb.writeInt32(this.space -= 4, value);
  }
  writeInt64(value) {
    this.bb.writeInt64(this.space -= 8, value);
  }
  writeFloat32(value) {
    this.bb.writeFloat32(this.space -= 4, value);
  }
  writeFloat64(value) {
    this.bb.writeFloat64(this.space -= 8, value);
  }
  /**
   * Add an `int8` to the buffer, properly aligned, and grows the buffer (if necessary).
   * @param value The `int8` to add the buffer.
   */
  addInt8(value) {
    this.prep(1, 0);
    this.writeInt8(value);
  }
  /**
   * Add an `int16` to the buffer, properly aligned, and grows the buffer (if necessary).
   * @param value The `int16` to add the buffer.
   */
  addInt16(value) {
    this.prep(2, 0);
    this.writeInt16(value);
  }
  /**
   * Add an `int32` to the buffer, properly aligned, and grows the buffer (if necessary).
   * @param value The `int32` to add the buffer.
   */
  addInt32(value) {
    this.prep(4, 0);
    this.writeInt32(value);
  }
  /**
   * Add an `int64` to the buffer, properly aligned, and grows the buffer (if necessary).
   * @param value The `int64` to add the buffer.
   */
  addInt64(value) {
    this.prep(8, 0);
    this.writeInt64(value);
  }
  /**
   * Add a `float32` to the buffer, properly aligned, and grows the buffer (if necessary).
   * @param value The `float32` to add the buffer.
   */
  addFloat32(value) {
    this.prep(4, 0);
    this.writeFloat32(value);
  }
  /**
   * Add a `float64` to the buffer, properly aligned, and grows the buffer (if necessary).
   * @param value The `float64` to add the buffer.
   */
  addFloat64(value) {
    this.prep(8, 0);
    this.writeFloat64(value);
  }
  addFieldInt8(voffset, value, defaultValue) {
    if (this.force_defaults || value != defaultValue) {
      this.addInt8(value);
      this.slot(voffset);
    }
  }
  addFieldInt16(voffset, value, defaultValue) {
    if (this.force_defaults || value != defaultValue) {
      this.addInt16(value);
      this.slot(voffset);
    }
  }
  addFieldInt32(voffset, value, defaultValue) {
    if (this.force_defaults || value != defaultValue) {
      this.addInt32(value);
      this.slot(voffset);
    }
  }
  addFieldInt64(voffset, value, defaultValue) {
    if (this.force_defaults || value !== defaultValue) {
      this.addInt64(value);
      this.slot(voffset);
    }
  }
  addFieldFloat32(voffset, value, defaultValue) {
    if (this.force_defaults || value != defaultValue) {
      this.addFloat32(value);
      this.slot(voffset);
    }
  }
  addFieldFloat64(voffset, value, defaultValue) {
    if (this.force_defaults || value != defaultValue) {
      this.addFloat64(value);
      this.slot(voffset);
    }
  }
  addFieldOffset(voffset, value, defaultValue) {
    if (this.force_defaults || value != defaultValue) {
      this.addOffset(value);
      this.slot(voffset);
    }
  }
  /**
   * Structs are stored inline, so nothing additional is being added. `d` is always 0.
   */
  addFieldStruct(voffset, value, defaultValue) {
    if (value != defaultValue) {
      this.nested(value);
      this.slot(voffset);
    }
  }
  /**
   * Structures are always stored inline, they need to be created right
   * where they're used.  You'll get this assertion failure if you
   * created it elsewhere.
   */
  nested(obj) {
    if (obj != this.offset()) {
      throw new Error("FlatBuffers: struct must be serialized inline.");
    }
  }
  /**
   * Should not be creating any other object, string or vector
   * while an object is being constructed
   */
  notNested() {
    if (this.isNested) {
      throw new Error("FlatBuffers: object serialization must not be nested.");
    }
  }
  /**
   * Set the current vtable at `voffset` to the current location in the buffer.
   */
  slot(voffset) {
    if (this.vtable !== null)
      this.vtable[voffset] = this.offset();
  }
  /**
   * @returns Offset relative to the end of the buffer.
   */
  offset() {
    return this.bb.capacity() - this.space;
  }
  /**
   * Doubles the size of the backing ByteBuffer and copies the old data towards
   * the end of the new buffer (since we build the buffer backwards).
   *
   * @param bb The current buffer with the existing data
   * @returns A new byte buffer with the old data copied
   * to it. The data is located at the end of the buffer.
   *
   * uint8Array.set() formally takes {Array<number>|ArrayBufferView}, so to pass
   * it a uint8Array we need to suppress the type check:
   * @suppress {checkTypes}
   */
  static growByteBuffer(bb) {
    const old_buf_size = bb.capacity();
    if (old_buf_size & 3221225472) {
      throw new Error("FlatBuffers: cannot grow buffer beyond 2 gigabytes.");
    }
    const new_buf_size = old_buf_size << 1;
    const nbb = ByteBuffer.allocate(new_buf_size);
    nbb.setPosition(new_buf_size - old_buf_size);
    nbb.bytes().set(bb.bytes(), new_buf_size - old_buf_size);
    return nbb;
  }
  /**
   * Adds on offset, relative to where it will be written.
   *
   * @param offset The offset to add.
   */
  addOffset(offset) {
    this.prep(SIZEOF_INT, 0);
    this.writeInt32(this.offset() - offset + SIZEOF_INT);
  }
  /**
   * Start encoding a new object in the buffer.  Users will not usually need to
   * call this directly. The FlatBuffers compiler will generate helper methods
   * that call this method internally.
   */
  startObject(numfields) {
    this.notNested();
    if (this.vtable == null) {
      this.vtable = [];
    }
    this.vtable_in_use = numfields;
    for (let i = 0; i < numfields; i++) {
      this.vtable[i] = 0;
    }
    this.isNested = true;
    this.object_start = this.offset();
  }
  /**
   * Finish off writing the object that is under construction.
   *
   * @returns The offset to the object inside `dataBuffer`
   */
  endObject() {
    if (this.vtable == null || !this.isNested) {
      throw new Error("FlatBuffers: endObject called without startObject");
    }
    this.addInt32(0);
    const vtableloc = this.offset();
    let i = this.vtable_in_use - 1;
    for (; i >= 0 && this.vtable[i] == 0; i--) {
    }
    const trimmed_size = i + 1;
    for (; i >= 0; i--) {
      this.addInt16(this.vtable[i] != 0 ? vtableloc - this.vtable[i] : 0);
    }
    const standard_fields = 2;
    this.addInt16(vtableloc - this.object_start);
    const len = (trimmed_size + standard_fields) * SIZEOF_SHORT;
    this.addInt16(len);
    let existing_vtable = 0;
    const vt1 = this.space;
    outer_loop: for (i = 0; i < this.vtables.length; i++) {
      const vt2 = this.bb.capacity() - this.vtables[i];
      if (len == this.bb.readInt16(vt2)) {
        for (let j = SIZEOF_SHORT; j < len; j += SIZEOF_SHORT) {
          if (this.bb.readInt16(vt1 + j) != this.bb.readInt16(vt2 + j)) {
            continue outer_loop;
          }
        }
        existing_vtable = this.vtables[i];
        break;
      }
    }
    if (existing_vtable) {
      this.space = this.bb.capacity() - vtableloc;
      this.bb.writeInt32(this.space, existing_vtable - vtableloc);
    } else {
      this.vtables.push(this.offset());
      this.bb.writeInt32(this.bb.capacity() - vtableloc, this.offset() - vtableloc);
    }
    this.isNested = false;
    return vtableloc;
  }
  /**
   * Finalize a buffer, poiting to the given `root_table`.
   */
  finish(root_table, opt_file_identifier, opt_size_prefix) {
    const size_prefix = opt_size_prefix ? SIZE_PREFIX_LENGTH : 0;
    if (opt_file_identifier) {
      const file_identifier = opt_file_identifier;
      this.prep(this.minalign, SIZEOF_INT + FILE_IDENTIFIER_LENGTH + size_prefix);
      if (file_identifier.length != FILE_IDENTIFIER_LENGTH) {
        throw new Error("FlatBuffers: file identifier must be length " + FILE_IDENTIFIER_LENGTH);
      }
      for (let i = FILE_IDENTIFIER_LENGTH - 1; i >= 0; i--) {
        this.writeInt8(file_identifier.charCodeAt(i));
      }
    }
    this.prep(this.minalign, SIZEOF_INT + size_prefix);
    this.addOffset(root_table);
    if (size_prefix) {
      this.addInt32(this.bb.capacity() - this.space);
    }
    this.bb.setPosition(this.space);
  }
  /**
   * Finalize a size prefixed buffer, pointing to the given `root_table`.
   */
  finishSizePrefixed(root_table, opt_file_identifier) {
    this.finish(root_table, opt_file_identifier, true);
  }
  /**
   * This checks a required field has been set in a given table that has
   * just been constructed.
   */
  requiredField(table, field) {
    const table_start = this.bb.capacity() - table;
    const vtable_start = table_start - this.bb.readInt32(table_start);
    const ok = this.bb.readInt16(vtable_start + field) != 0;
    if (!ok) {
      throw new Error("FlatBuffers: field " + field + " must be set");
    }
  }
  /**
   * Start a new array/vector of objects.  Users usually will not call
   * this directly. The FlatBuffers compiler will create a start/end
   * method for vector types in generated code.
   *
   * @param elem_size The size of each element in the array
   * @param num_elems The number of elements in the array
   * @param alignment The alignment of the array
   */
  startVector(elem_size, num_elems, alignment) {
    this.notNested();
    this.vector_num_elems = num_elems;
    this.prep(SIZEOF_INT, elem_size * num_elems);
    this.prep(alignment, elem_size * num_elems);
  }
  /**
   * Finish off the creation of an array and all its elements. The array must be
   * created with `startVector`.
   *
   * @returns The offset at which the newly created array
   * starts.
   */
  endVector() {
    this.writeInt32(this.vector_num_elems);
    return this.offset();
  }
  /**
   * Encode the string `s` in the buffer using UTF-8. If the string passed has
   * already been seen, we return the offset of the already written string
   *
   * @param s The string to encode
   * @return The offset in the buffer where the encoded string starts
   */
  createSharedString(s) {
    if (!s) {
      return 0;
    }
    if (!this.string_maps) {
      this.string_maps = /* @__PURE__ */ new Map();
    }
    if (this.string_maps.has(s)) {
      return this.string_maps.get(s);
    }
    const offset = this.createString(s);
    this.string_maps.set(s, offset);
    return offset;
  }
  /**
   * Encode the string `s` in the buffer using UTF-8. If a Uint8Array is passed
   * instead of a string, it is assumed to contain valid UTF-8 encoded data.
   *
   * @param s The string to encode
   * @return The offset in the buffer where the encoded string starts
   */
  createString(s) {
    if (s === null || s === void 0) {
      return 0;
    }
    let utf8;
    if (s instanceof Uint8Array) {
      utf8 = s;
    } else {
      utf8 = this.text_encoder.encode(s);
    }
    this.addInt8(0);
    this.startVector(1, utf8.length, 1);
    this.bb.setPosition(this.space -= utf8.length);
    for (let i = 0, offset = this.space, bytes = this.bb.bytes(); i < utf8.length; i++) {
      bytes[offset++] = utf8[i];
    }
    return this.endVector();
  }
  /**
   * A helper function to pack an object
   *
   * @returns offset of obj
   */
  createObjectOffset(obj) {
    if (obj === null) {
      return 0;
    }
    if (typeof obj === "string") {
      return this.createString(obj);
    } else {
      return obj.pack(this);
    }
  }
  /**
   * A helper function to pack a list of object
   *
   * @returns list of offsets of each non null object
   */
  createObjectOffsetList(list) {
    const ret = [];
    for (let i = 0; i < list.length; ++i) {
      const val = list[i];
      if (val !== null) {
        ret.push(this.createObjectOffset(val));
      } else {
        throw new Error("FlatBuffers: Argument for createObjectOffsetList cannot contain null.");
      }
    }
    return ret;
  }
  createStructOffsetList(list, startFunc) {
    startFunc(this, list.length);
    this.createObjectOffsetList(list.slice().reverse());
    return this.endVector();
  }
};

// src/gen/diamond/engine/patch-idloop-index-f.ts
var PatchIDLoopIndexF = class _PatchIDLoopIndexF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPatchIDLoopIndexF(bb, obj) {
    return (obj || new _PatchIDLoopIndexF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPatchIDLoopIndexF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PatchIDLoopIndexF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  patchId() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  loopIndex() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  static startPatchIDLoopIndexF(builder) {
    builder.startObject(2);
  }
  static addPatchId(builder, patchId) {
    builder.addFieldInt64(0, patchId, BigInt("0"));
  }
  static addLoopIndex(builder, loopIndex) {
    builder.addFieldInt64(1, loopIndex, BigInt("0"));
  }
  static endPatchIDLoopIndexF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createPatchIDLoopIndexF(builder, patchId, loopIndex) {
    _PatchIDLoopIndexF.startPatchIDLoopIndexF(builder);
    _PatchIDLoopIndexF.addPatchId(builder, patchId);
    _PatchIDLoopIndexF.addLoopIndex(builder, loopIndex);
    return _PatchIDLoopIndexF.endPatchIDLoopIndexF(builder);
  }
  unpack() {
    return new PatchIDLoopIndexFT(
      this.patchId(),
      this.loopIndex()
    );
  }
  unpackTo(_o) {
    _o.patchId = this.patchId();
    _o.loopIndex = this.loopIndex();
  }
};
var PatchIDLoopIndexFT = class {
  constructor(patchId = BigInt("0"), loopIndex = BigInt("0")) {
    this.patchId = patchId;
    this.loopIndex = loopIndex;
  }
  pack(builder) {
    return PatchIDLoopIndexF.createPatchIDLoopIndexF(
      builder,
      this.patchId,
      this.loopIndex
    );
  }
};

// src/gen/diamond/engine/patch-index-path-f.ts
var PatchIndexPathF = class _PatchIndexPathF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPatchIndexPathF(bb, obj) {
    return (obj || new _PatchIndexPathF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPatchIndexPathF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PatchIndexPathF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  path(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIDLoopIndexF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  pathLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startPatchIndexPathF(builder) {
    builder.startObject(1);
  }
  static addPath(builder, pathOffset) {
    builder.addFieldOffset(0, pathOffset, 0);
  }
  static createPathVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startPathVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endPatchIndexPathF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createPatchIndexPathF(builder, pathOffset) {
    _PatchIndexPathF.startPatchIndexPathF(builder);
    _PatchIndexPathF.addPath(builder, pathOffset);
    return _PatchIndexPathF.endPatchIndexPathF(builder);
  }
  unpack() {
    return new PatchIndexPathFT(
      this.bb.createObjList(this.path.bind(this), this.pathLength())
    );
  }
  unpackTo(_o) {
    _o.path = this.bb.createObjList(this.path.bind(this), this.pathLength());
  }
};
var PatchIndexPathFT = class {
  constructor(path = []) {
    this.path = path;
  }
  pack(builder) {
    const path = PatchIndexPathF.createPathVector(builder, builder.createObjectOffsetList(this.path));
    return PatchIndexPathF.createPatchIndexPathF(
      builder,
      path
    );
  }
};

// src/gen/diamond/engine/wire-evaluator-observe-execution-request-f.ts
var WireEvaluatorObserveExecutionRequestF = class _WireEvaluatorObserveExecutionRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireEvaluatorObserveExecutionRequestF(bb, obj) {
    return (obj || new _WireEvaluatorObserveExecutionRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireEvaluatorObserveExecutionRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireEvaluatorObserveExecutionRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  evaluatorId() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  fullLoopPorts(index) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb.__vector(this.bb_pos + offset) + index * 8) : BigInt(0);
  }
  fullLoopPortsLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  loopIndex() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  instancePath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startWireEvaluatorObserveExecutionRequestF(builder) {
    builder.startObject(4);
  }
  static addEvaluatorId(builder, evaluatorId) {
    builder.addFieldInt64(0, evaluatorId, BigInt("0"));
  }
  static addFullLoopPorts(builder, fullLoopPortsOffset) {
    builder.addFieldOffset(1, fullLoopPortsOffset, 0);
  }
  static createFullLoopPortsVector(builder, data) {
    builder.startVector(8, data.length, 8);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addInt64(data[i]);
    }
    return builder.endVector();
  }
  static startFullLoopPortsVector(builder, numElems) {
    builder.startVector(8, numElems, 8);
  }
  static addLoopIndex(builder, loopIndex) {
    builder.addFieldInt64(2, loopIndex, BigInt("0"));
  }
  static addInstancePath(builder, instancePathOffset) {
    builder.addFieldOffset(3, instancePathOffset, 0);
  }
  static endWireEvaluatorObserveExecutionRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new WireEvaluatorObserveExecutionRequestFT(
      this.evaluatorId(),
      this.bb.createScalarList(this.fullLoopPorts.bind(this), this.fullLoopPortsLength()),
      this.loopIndex(),
      this.instancePath() !== null ? this.instancePath().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.evaluatorId = this.evaluatorId();
    _o.fullLoopPorts = this.bb.createScalarList(this.fullLoopPorts.bind(this), this.fullLoopPortsLength());
    _o.loopIndex = this.loopIndex();
    _o.instancePath = this.instancePath() !== null ? this.instancePath().unpack() : null;
  }
};
var WireEvaluatorObserveExecutionRequestFT = class {
  constructor(evaluatorId = BigInt("0"), fullLoopPorts = [], loopIndex = BigInt("0"), instancePath = null) {
    this.evaluatorId = evaluatorId;
    this.fullLoopPorts = fullLoopPorts;
    this.loopIndex = loopIndex;
    this.instancePath = instancePath;
  }
  pack(builder) {
    const fullLoopPorts = WireEvaluatorObserveExecutionRequestF.createFullLoopPortsVector(builder, this.fullLoopPorts);
    const instancePath = this.instancePath !== null ? this.instancePath.pack(builder) : 0;
    WireEvaluatorObserveExecutionRequestF.startWireEvaluatorObserveExecutionRequestF(builder);
    WireEvaluatorObserveExecutionRequestF.addEvaluatorId(builder, this.evaluatorId);
    WireEvaluatorObserveExecutionRequestF.addFullLoopPorts(builder, fullLoopPorts);
    WireEvaluatorObserveExecutionRequestF.addLoopIndex(builder, this.loopIndex);
    WireEvaluatorObserveExecutionRequestF.addInstancePath(builder, instancePath);
    return WireEvaluatorObserveExecutionRequestF.endWireEvaluatorObserveExecutionRequestF(builder);
  }
};

// src/gen/diamond/engine/wire-evaluator-snapshot-execution-request-f.ts
var WireEvaluatorSnapshotExecutionRequestF = class _WireEvaluatorSnapshotExecutionRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireEvaluatorSnapshotExecutionRequestF(bb, obj) {
    return (obj || new _WireEvaluatorSnapshotExecutionRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireEvaluatorSnapshotExecutionRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireEvaluatorSnapshotExecutionRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  evaluatorId() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  instancePath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  loopIndex() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  fullLoopPorts(index) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readUint64(this.bb.__vector(this.bb_pos + offset) + index * 8) : BigInt(0);
  }
  fullLoopPortsLength() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startWireEvaluatorSnapshotExecutionRequestF(builder) {
    builder.startObject(4);
  }
  static addEvaluatorId(builder, evaluatorId) {
    builder.addFieldInt64(0, evaluatorId, BigInt("0"));
  }
  static addInstancePath(builder, instancePathOffset) {
    builder.addFieldOffset(1, instancePathOffset, 0);
  }
  static addLoopIndex(builder, loopIndex) {
    builder.addFieldInt64(2, loopIndex, BigInt("0"));
  }
  static addFullLoopPorts(builder, fullLoopPortsOffset) {
    builder.addFieldOffset(3, fullLoopPortsOffset, 0);
  }
  static createFullLoopPortsVector(builder, data) {
    builder.startVector(8, data.length, 8);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addInt64(data[i]);
    }
    return builder.endVector();
  }
  static startFullLoopPortsVector(builder, numElems) {
    builder.startVector(8, numElems, 8);
  }
  static endWireEvaluatorSnapshotExecutionRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new WireEvaluatorSnapshotExecutionRequestFT(
      this.evaluatorId(),
      this.instancePath() !== null ? this.instancePath().unpack() : null,
      this.loopIndex(),
      this.bb.createScalarList(this.fullLoopPorts.bind(this), this.fullLoopPortsLength())
    );
  }
  unpackTo(_o) {
    _o.evaluatorId = this.evaluatorId();
    _o.instancePath = this.instancePath() !== null ? this.instancePath().unpack() : null;
    _o.loopIndex = this.loopIndex();
    _o.fullLoopPorts = this.bb.createScalarList(this.fullLoopPorts.bind(this), this.fullLoopPortsLength());
  }
};
var WireEvaluatorSnapshotExecutionRequestFT = class {
  constructor(evaluatorId = BigInt("0"), instancePath = null, loopIndex = BigInt("0"), fullLoopPorts = []) {
    this.evaluatorId = evaluatorId;
    this.instancePath = instancePath;
    this.loopIndex = loopIndex;
    this.fullLoopPorts = fullLoopPorts;
  }
  pack(builder) {
    const instancePath = this.instancePath !== null ? this.instancePath.pack(builder) : 0;
    const fullLoopPorts = WireEvaluatorSnapshotExecutionRequestF.createFullLoopPortsVector(builder, this.fullLoopPorts);
    WireEvaluatorSnapshotExecutionRequestF.startWireEvaluatorSnapshotExecutionRequestF(builder);
    WireEvaluatorSnapshotExecutionRequestF.addEvaluatorId(builder, this.evaluatorId);
    WireEvaluatorSnapshotExecutionRequestF.addInstancePath(builder, instancePath);
    WireEvaluatorSnapshotExecutionRequestF.addLoopIndex(builder, this.loopIndex);
    WireEvaluatorSnapshotExecutionRequestF.addFullLoopPorts(builder, fullLoopPorts);
    return WireEvaluatorSnapshotExecutionRequestF.endWireEvaluatorSnapshotExecutionRequestF(builder);
  }
};

// src/gen/diamond/engine/wire-get-bluetooth-info-request-f.ts
var WireGetBluetoothInfoRequestF = class _WireGetBluetoothInfoRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetBluetoothInfoRequestF(bb, obj) {
    return (obj || new _WireGetBluetoothInfoRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetBluetoothInfoRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetBluetoothInfoRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireGetBluetoothInfoRequestF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireGetBluetoothInfoRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetBluetoothInfoRequestF(builder, o_) {
    _WireGetBluetoothInfoRequestF.startWireGetBluetoothInfoRequestF(builder);
    _WireGetBluetoothInfoRequestF.addO_(builder, o_);
    return _WireGetBluetoothInfoRequestF.endWireGetBluetoothInfoRequestF(builder);
  }
  unpack() {
    return new WireGetBluetoothInfoRequestFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireGetBluetoothInfoRequestFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireGetBluetoothInfoRequestF.createWireGetBluetoothInfoRequestF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/wire-get-config-request-f.ts
var WireGetConfigRequestF = class _WireGetConfigRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetConfigRequestF(bb, obj) {
    return (obj || new _WireGetConfigRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetConfigRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetConfigRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireGetConfigRequestF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireGetConfigRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetConfigRequestF(builder, o_) {
    _WireGetConfigRequestF.startWireGetConfigRequestF(builder);
    _WireGetConfigRequestF.addO_(builder, o_);
    return _WireGetConfigRequestF.endWireGetConfigRequestF(builder);
  }
  unpack() {
    return new WireGetConfigRequestFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireGetConfigRequestFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireGetConfigRequestF.createWireGetConfigRequestF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/wire-get-data-channel-info-request-f.ts
var WireGetDataChannelInfoRequestF = class _WireGetDataChannelInfoRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetDataChannelInfoRequestF(bb, obj) {
    return (obj || new _WireGetDataChannelInfoRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetDataChannelInfoRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetDataChannelInfoRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireGetDataChannelInfoRequestF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireGetDataChannelInfoRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetDataChannelInfoRequestF(builder, o_) {
    _WireGetDataChannelInfoRequestF.startWireGetDataChannelInfoRequestF(builder);
    _WireGetDataChannelInfoRequestF.addO_(builder, o_);
    return _WireGetDataChannelInfoRequestF.endWireGetDataChannelInfoRequestF(builder);
  }
  unpack() {
    return new WireGetDataChannelInfoRequestFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireGetDataChannelInfoRequestFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireGetDataChannelInfoRequestF.createWireGetDataChannelInfoRequestF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/wire-get-gpssettings-request-f.ts
var WireGetGPSSettingsRequestF = class _WireGetGPSSettingsRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetGPSSettingsRequestF(bb, obj) {
    return (obj || new _WireGetGPSSettingsRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetGPSSettingsRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetGPSSettingsRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireGetGPSSettingsRequestF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireGetGPSSettingsRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetGPSSettingsRequestF(builder, o_) {
    _WireGetGPSSettingsRequestF.startWireGetGPSSettingsRequestF(builder);
    _WireGetGPSSettingsRequestF.addO_(builder, o_);
    return _WireGetGPSSettingsRequestF.endWireGetGPSSettingsRequestF(builder);
  }
  unpack() {
    return new WireGetGPSSettingsRequestFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireGetGPSSettingsRequestFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireGetGPSSettingsRequestF.createWireGetGPSSettingsRequestF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/wire-get-layers-request-f.ts
var WireGetLayersRequestF = class _WireGetLayersRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetLayersRequestF(bb, obj) {
    return (obj || new _WireGetLayersRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetLayersRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetLayersRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  frameRenderTime() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  partial() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  lastRenderedFrame() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  static startWireGetLayersRequestF(builder) {
    builder.startObject(3);
  }
  static addFrameRenderTime(builder, frameRenderTime) {
    builder.addFieldFloat64(0, frameRenderTime, 0);
  }
  static addPartial(builder, partial) {
    builder.addFieldInt8(1, +partial, 0);
  }
  static addLastRenderedFrame(builder, lastRenderedFrame) {
    builder.addFieldInt64(2, lastRenderedFrame, BigInt("0"));
  }
  static endWireGetLayersRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetLayersRequestF(builder, frameRenderTime, partial, lastRenderedFrame) {
    _WireGetLayersRequestF.startWireGetLayersRequestF(builder);
    _WireGetLayersRequestF.addFrameRenderTime(builder, frameRenderTime);
    _WireGetLayersRequestF.addPartial(builder, partial);
    _WireGetLayersRequestF.addLastRenderedFrame(builder, lastRenderedFrame);
    return _WireGetLayersRequestF.endWireGetLayersRequestF(builder);
  }
  unpack() {
    return new WireGetLayersRequestFT(
      this.frameRenderTime(),
      this.partial(),
      this.lastRenderedFrame()
    );
  }
  unpackTo(_o) {
    _o.frameRenderTime = this.frameRenderTime();
    _o.partial = this.partial();
    _o.lastRenderedFrame = this.lastRenderedFrame();
  }
};
var WireGetLayersRequestFT = class {
  constructor(frameRenderTime = 0, partial = false, lastRenderedFrame = BigInt("0")) {
    this.frameRenderTime = frameRenderTime;
    this.partial = partial;
    this.lastRenderedFrame = lastRenderedFrame;
  }
  pack(builder) {
    return WireGetLayersRequestF.createWireGetLayersRequestF(
      builder,
      this.frameRenderTime,
      this.partial,
      this.lastRenderedFrame
    );
  }
};

// src/gen/diamond/engine/wire-get-media-captures-request-f.ts
var WireGetMediaCapturesRequestF = class _WireGetMediaCapturesRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetMediaCapturesRequestF(bb, obj) {
    return (obj || new _WireGetMediaCapturesRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetMediaCapturesRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetMediaCapturesRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireGetMediaCapturesRequestF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireGetMediaCapturesRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetMediaCapturesRequestF(builder, o_) {
    _WireGetMediaCapturesRequestF.startWireGetMediaCapturesRequestF(builder);
    _WireGetMediaCapturesRequestF.addO_(builder, o_);
    return _WireGetMediaCapturesRequestF.endWireGetMediaCapturesRequestF(builder);
  }
  unpack() {
    return new WireGetMediaCapturesRequestFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireGetMediaCapturesRequestFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireGetMediaCapturesRequestF.createWireGetMediaCapturesRequestF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/wire-get-motion-data-info-request-f.ts
var WireGetMotionDataInfoRequestF = class _WireGetMotionDataInfoRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetMotionDataInfoRequestF(bb, obj) {
    return (obj || new _WireGetMotionDataInfoRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetMotionDataInfoRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetMotionDataInfoRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireGetMotionDataInfoRequestF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireGetMotionDataInfoRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetMotionDataInfoRequestF(builder, o_) {
    _WireGetMotionDataInfoRequestF.startWireGetMotionDataInfoRequestF(builder);
    _WireGetMotionDataInfoRequestF.addO_(builder, o_);
    return _WireGetMotionDataInfoRequestF.endWireGetMotionDataInfoRequestF(builder);
  }
  unpack() {
    return new WireGetMotionDataInfoRequestFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireGetMotionDataInfoRequestFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireGetMotionDataInfoRequestF.createWireGetMotionDataInfoRequestF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/wire-get-mouse-cursor-request-f.ts
var WireGetMouseCursorRequestF = class _WireGetMouseCursorRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetMouseCursorRequestF(bb, obj) {
    return (obj || new _WireGetMouseCursorRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetMouseCursorRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetMouseCursorRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireGetMouseCursorRequestF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireGetMouseCursorRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetMouseCursorRequestF(builder, o_) {
    _WireGetMouseCursorRequestF.startWireGetMouseCursorRequestF(builder);
    _WireGetMouseCursorRequestF.addO_(builder, o_);
    return _WireGetMouseCursorRequestF.endWireGetMouseCursorRequestF(builder);
  }
  unpack() {
    return new WireGetMouseCursorRequestFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireGetMouseCursorRequestFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireGetMouseCursorRequestF.createWireGetMouseCursorRequestF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/wire-get-open-urlrequest-f.ts
var WireGetOpenURLRequestF = class _WireGetOpenURLRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetOpenURLRequestF(bb, obj) {
    return (obj || new _WireGetOpenURLRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetOpenURLRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetOpenURLRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  url(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  static startWireGetOpenURLRequestF(builder) {
    builder.startObject(1);
  }
  static addUrl(builder, urlOffset) {
    builder.addFieldOffset(0, urlOffset, 0);
  }
  static endWireGetOpenURLRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetOpenURLRequestF(builder, urlOffset) {
    _WireGetOpenURLRequestF.startWireGetOpenURLRequestF(builder);
    _WireGetOpenURLRequestF.addUrl(builder, urlOffset);
    return _WireGetOpenURLRequestF.endWireGetOpenURLRequestF(builder);
  }
  unpack() {
    return new WireGetOpenURLRequestFT(
      this.url()
    );
  }
  unpackTo(_o) {
    _o.url = this.url();
  }
};
var WireGetOpenURLRequestFT = class {
  constructor(url = null) {
    this.url = url;
  }
  pack(builder) {
    const url = this.url !== null ? builder.createString(this.url) : 0;
    return WireGetOpenURLRequestF.createWireGetOpenURLRequestF(
      builder,
      url
    );
  }
};

// src/gen/diamond/engine/wire-get-resource-request-f.ts
var WireGetResourceRequestF = class _WireGetResourceRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetResourceRequestF(bb, obj) {
    return (obj || new _WireGetResourceRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetResourceRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetResourceRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  opaque() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  includeData() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  byteOffset() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  byteLimit() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  static startWireGetResourceRequestF(builder) {
    builder.startObject(4);
  }
  static addOpaque(builder, opaque) {
    builder.addFieldInt64(0, opaque, BigInt("0"));
  }
  static addIncludeData(builder, includeData) {
    builder.addFieldInt8(1, +includeData, 0);
  }
  static addByteOffset(builder, byteOffset) {
    builder.addFieldInt64(2, byteOffset, BigInt("0"));
  }
  static addByteLimit(builder, byteLimit) {
    builder.addFieldInt64(3, byteLimit, BigInt("0"));
  }
  static endWireGetResourceRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetResourceRequestF(builder, opaque, includeData, byteOffset, byteLimit) {
    _WireGetResourceRequestF.startWireGetResourceRequestF(builder);
    _WireGetResourceRequestF.addOpaque(builder, opaque);
    _WireGetResourceRequestF.addIncludeData(builder, includeData);
    _WireGetResourceRequestF.addByteOffset(builder, byteOffset);
    _WireGetResourceRequestF.addByteLimit(builder, byteLimit);
    return _WireGetResourceRequestF.endWireGetResourceRequestF(builder);
  }
  unpack() {
    return new WireGetResourceRequestFT(
      this.opaque(),
      this.includeData(),
      this.byteOffset(),
      this.byteLimit()
    );
  }
  unpackTo(_o) {
    _o.opaque = this.opaque();
    _o.includeData = this.includeData();
    _o.byteOffset = this.byteOffset();
    _o.byteLimit = this.byteLimit();
  }
};
var WireGetResourceRequestFT = class {
  constructor(opaque = BigInt("0"), includeData = false, byteOffset = BigInt("0"), byteLimit = BigInt("0")) {
    this.opaque = opaque;
    this.includeData = includeData;
    this.byteOffset = byteOffset;
    this.byteLimit = byteLimit;
  }
  pack(builder) {
    return WireGetResourceRequestF.createWireGetResourceRequestF(
      builder,
      this.opaque,
      this.includeData,
      this.byteOffset,
      this.byteLimit
    );
  }
};

// src/gen/diamond/engine/wire-get-sounds-request-f.ts
var WireGetSoundsRequestF = class _WireGetSoundsRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetSoundsRequestF(bb, obj) {
    return (obj || new _WireGetSoundsRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetSoundsRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetSoundsRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireGetSoundsRequestF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireGetSoundsRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetSoundsRequestF(builder, o_) {
    _WireGetSoundsRequestF.startWireGetSoundsRequestF(builder);
    _WireGetSoundsRequestF.addO_(builder, o_);
    return _WireGetSoundsRequestF.endWireGetSoundsRequestF(builder);
  }
  unpack() {
    return new WireGetSoundsRequestFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireGetSoundsRequestFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireGetSoundsRequestF.createWireGetSoundsRequestF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/wire-get-speech-synthesis-info-request-f.ts
var WireGetSpeechSynthesisInfoRequestF = class _WireGetSpeechSynthesisInfoRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetSpeechSynthesisInfoRequestF(bb, obj) {
    return (obj || new _WireGetSpeechSynthesisInfoRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetSpeechSynthesisInfoRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetSpeechSynthesisInfoRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireGetSpeechSynthesisInfoRequestF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireGetSpeechSynthesisInfoRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetSpeechSynthesisInfoRequestF(builder, o_) {
    _WireGetSpeechSynthesisInfoRequestF.startWireGetSpeechSynthesisInfoRequestF(builder);
    _WireGetSpeechSynthesisInfoRequestF.addO_(builder, o_);
    return _WireGetSpeechSynthesisInfoRequestF.endWireGetSpeechSynthesisInfoRequestF(builder);
  }
  unpack() {
    return new WireGetSpeechSynthesisInfoRequestFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireGetSpeechSynthesisInfoRequestFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireGetSpeechSynthesisInfoRequestF.createWireGetSpeechSynthesisInfoRequestF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/wire-get-world-tracking-info-request-f.ts
var WireGetWorldTrackingInfoRequestF = class _WireGetWorldTrackingInfoRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetWorldTrackingInfoRequestF(bb, obj) {
    return (obj || new _WireGetWorldTrackingInfoRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetWorldTrackingInfoRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetWorldTrackingInfoRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireGetWorldTrackingInfoRequestF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireGetWorldTrackingInfoRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetWorldTrackingInfoRequestF(builder, o_) {
    _WireGetWorldTrackingInfoRequestF.startWireGetWorldTrackingInfoRequestF(builder);
    _WireGetWorldTrackingInfoRequestF.addO_(builder, o_);
    return _WireGetWorldTrackingInfoRequestF.endWireGetWorldTrackingInfoRequestF(builder);
  }
  unpack() {
    return new WireGetWorldTrackingInfoRequestFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireGetWorldTrackingInfoRequestFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireGetWorldTrackingInfoRequestF.createWireGetWorldTrackingInfoRequestF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/resource-file-f.ts
var ResourceFileF = class _ResourceFileF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsResourceFileF(bb, obj) {
    return (obj || new _ResourceFileF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsResourceFileF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _ResourceFileF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* INVALID */;
  }
  data(index) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint8(this.bb.__vector(this.bb_pos + offset) + index) : 0;
  }
  dataLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  dataArray() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? new Uint8Array(this.bb.bytes().buffer, this.bb.bytes().byteOffset + this.bb.__vector(this.bb_pos + offset), this.bb.__vector_len(this.bb_pos + offset)) : null;
  }
  cacheFileName(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  sourceFilePath(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  dataOffset() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  dataSize() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  static startResourceFileF(builder) {
    builder.startObject(6);
  }
  static addType(builder, type) {
    builder.addFieldInt8(0, type, 0 /* INVALID */);
  }
  static addData(builder, dataOffset) {
    builder.addFieldOffset(1, dataOffset, 0);
  }
  static createDataVector(builder, data) {
    builder.startVector(1, data.length, 1);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addInt8(data[i]);
    }
    return builder.endVector();
  }
  static startDataVector(builder, numElems) {
    builder.startVector(1, numElems, 1);
  }
  static addCacheFileName(builder, cacheFileNameOffset) {
    builder.addFieldOffset(2, cacheFileNameOffset, 0);
  }
  static addSourceFilePath(builder, sourceFilePathOffset) {
    builder.addFieldOffset(3, sourceFilePathOffset, 0);
  }
  static addDataOffset(builder, dataOffset) {
    builder.addFieldInt64(4, dataOffset, BigInt("0"));
  }
  static addDataSize(builder, dataSize) {
    builder.addFieldInt64(5, dataSize, BigInt("0"));
  }
  static endResourceFileF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createResourceFileF(builder, type, dataOffset, cacheFileNameOffset, sourceFilePathOffset, dataOffsetValue, dataSize) {
    _ResourceFileF.startResourceFileF(builder);
    _ResourceFileF.addType(builder, type);
    _ResourceFileF.addData(builder, dataOffset);
    _ResourceFileF.addCacheFileName(builder, cacheFileNameOffset);
    _ResourceFileF.addSourceFilePath(builder, sourceFilePathOffset);
    _ResourceFileF.addDataOffset(builder, dataOffsetValue);
    _ResourceFileF.addDataSize(builder, dataSize);
    return _ResourceFileF.endResourceFileF(builder);
  }
  unpack() {
    return new ResourceFileFT(
      this.type(),
      this.bb.createScalarList(this.data.bind(this), this.dataLength()),
      this.cacheFileName(),
      this.sourceFilePath(),
      this.dataOffset(),
      this.dataSize()
    );
  }
  unpackTo(_o) {
    _o.type = this.type();
    _o.data = this.bb.createScalarList(this.data.bind(this), this.dataLength());
    _o.cacheFileName = this.cacheFileName();
    _o.sourceFilePath = this.sourceFilePath();
    _o.dataOffset = this.dataOffset();
    _o.dataSize = this.dataSize();
  }
};
var ResourceFileFT = class {
  constructor(type = 0 /* INVALID */, data = [], cacheFileName = null, sourceFilePath = null, dataOffset = BigInt("0"), dataSize = BigInt("0")) {
    this.type = type;
    this.data = data;
    this.cacheFileName = cacheFileName;
    this.sourceFilePath = sourceFilePath;
    this.dataOffset = dataOffset;
    this.dataSize = dataSize;
  }
  pack(builder) {
    const data = ResourceFileF.createDataVector(builder, this.data);
    const cacheFileName = this.cacheFileName !== null ? builder.createString(this.cacheFileName) : 0;
    const sourceFilePath = this.sourceFilePath !== null ? builder.createString(this.sourceFilePath) : 0;
    return ResourceFileF.createResourceFileF(
      builder,
      this.type,
      data,
      cacheFileName,
      sourceFilePath,
      this.dataOffset,
      this.dataSize
    );
  }
};

// src/gen/diamond/engine/image-resource-data-f.ts
var ImageResourceDataF = class _ImageResourceDataF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsImageResourceDataF(bb, obj) {
    return (obj || new _ImageResourceDataF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsImageResourceDataF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _ImageResourceDataF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  width() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  height() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  scale() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 1;
  }
  format() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* INVALID */;
  }
  file(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new ResourceFileF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  bookmark(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new ResourceFileF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startImageResourceDataF(builder) {
    builder.startObject(6);
  }
  static addWidth(builder, width) {
    builder.addFieldFloat64(0, width, 0);
  }
  static addHeight(builder, height) {
    builder.addFieldFloat64(1, height, 0);
  }
  static addScale(builder, scale) {
    builder.addFieldFloat64(2, scale, 1);
  }
  static addFormat(builder, format) {
    builder.addFieldInt8(3, format, 0 /* INVALID */);
  }
  static addFile(builder, fileOffset) {
    builder.addFieldOffset(4, fileOffset, 0);
  }
  static addBookmark(builder, bookmarkOffset) {
    builder.addFieldOffset(5, bookmarkOffset, 0);
  }
  static endImageResourceDataF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new ImageResourceDataFT(
      this.width(),
      this.height(),
      this.scale(),
      this.format(),
      this.file() !== null ? this.file().unpack() : null,
      this.bookmark() !== null ? this.bookmark().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.width = this.width();
    _o.height = this.height();
    _o.scale = this.scale();
    _o.format = this.format();
    _o.file = this.file() !== null ? this.file().unpack() : null;
    _o.bookmark = this.bookmark() !== null ? this.bookmark().unpack() : null;
  }
};
var ImageResourceDataFT = class {
  constructor(width = 0, height = 0, scale = 1, format = 0 /* INVALID */, file = null, bookmark = null) {
    this.width = width;
    this.height = height;
    this.scale = scale;
    this.format = format;
    this.file = file;
    this.bookmark = bookmark;
  }
  pack(builder) {
    const file = this.file !== null ? this.file.pack(builder) : 0;
    const bookmark = this.bookmark !== null ? this.bookmark.pack(builder) : 0;
    ImageResourceDataF.startImageResourceDataF(builder);
    ImageResourceDataF.addWidth(builder, this.width);
    ImageResourceDataF.addHeight(builder, this.height);
    ImageResourceDataF.addScale(builder, this.scale);
    ImageResourceDataF.addFormat(builder, this.format);
    ImageResourceDataF.addFile(builder, file);
    ImageResourceDataF.addBookmark(builder, bookmark);
    return ImageResourceDataF.endImageResourceDataF(builder);
  }
};

// src/gen/diamond/engine/keyframes-resource-data-f.ts
var KeyframesResourceDataF = class _KeyframesResourceDataF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsKeyframesResourceDataF(bb, obj) {
    return (obj || new _KeyframesResourceDataF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsKeyframesResourceDataF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _KeyframesResourceDataF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  width() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  height() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  duration() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  format() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* INVALID */;
  }
  file(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new ResourceFileF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  bookmark(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new ResourceFileF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startKeyframesResourceDataF(builder) {
    builder.startObject(6);
  }
  static addWidth(builder, width) {
    builder.addFieldInt64(0, width, BigInt("0"));
  }
  static addHeight(builder, height) {
    builder.addFieldInt64(1, height, BigInt("0"));
  }
  static addDuration(builder, duration) {
    builder.addFieldFloat64(2, duration, 0);
  }
  static addFormat(builder, format) {
    builder.addFieldInt8(3, format, 0 /* INVALID */);
  }
  static addFile(builder, fileOffset) {
    builder.addFieldOffset(4, fileOffset, 0);
  }
  static addBookmark(builder, bookmarkOffset) {
    builder.addFieldOffset(5, bookmarkOffset, 0);
  }
  static endKeyframesResourceDataF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new KeyframesResourceDataFT(
      this.width(),
      this.height(),
      this.duration(),
      this.format(),
      this.file() !== null ? this.file().unpack() : null,
      this.bookmark() !== null ? this.bookmark().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.width = this.width();
    _o.height = this.height();
    _o.duration = this.duration();
    _o.format = this.format();
    _o.file = this.file() !== null ? this.file().unpack() : null;
    _o.bookmark = this.bookmark() !== null ? this.bookmark().unpack() : null;
  }
};
var KeyframesResourceDataFT = class {
  constructor(width = BigInt("0"), height = BigInt("0"), duration = 0, format = 0 /* INVALID */, file = null, bookmark = null) {
    this.width = width;
    this.height = height;
    this.duration = duration;
    this.format = format;
    this.file = file;
    this.bookmark = bookmark;
  }
  pack(builder) {
    const file = this.file !== null ? this.file.pack(builder) : 0;
    const bookmark = this.bookmark !== null ? this.bookmark.pack(builder) : 0;
    KeyframesResourceDataF.startKeyframesResourceDataF(builder);
    KeyframesResourceDataF.addWidth(builder, this.width);
    KeyframesResourceDataF.addHeight(builder, this.height);
    KeyframesResourceDataF.addDuration(builder, this.duration);
    KeyframesResourceDataF.addFormat(builder, this.format);
    KeyframesResourceDataF.addFile(builder, file);
    KeyframesResourceDataF.addBookmark(builder, bookmark);
    return KeyframesResourceDataF.endKeyframesResourceDataF(builder);
  }
};

// src/gen/diamond/engine/lottie-animation-resource-data-f.ts
var LottieAnimationResourceDataF = class _LottieAnimationResourceDataF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsLottieAnimationResourceDataF(bb, obj) {
    return (obj || new _LottieAnimationResourceDataF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsLottieAnimationResourceDataF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _LottieAnimationResourceDataF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  format() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* INVALID */;
  }
  file(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new ResourceFileF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  preview(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new ResourceFileF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  bookmark(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new ResourceFileF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  width() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  height() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  duration() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  static startLottieAnimationResourceDataF(builder) {
    builder.startObject(7);
  }
  static addFormat(builder, format) {
    builder.addFieldInt8(0, format, 0 /* INVALID */);
  }
  static addFile(builder, fileOffset) {
    builder.addFieldOffset(1, fileOffset, 0);
  }
  static addPreview(builder, previewOffset) {
    builder.addFieldOffset(2, previewOffset, 0);
  }
  static addBookmark(builder, bookmarkOffset) {
    builder.addFieldOffset(3, bookmarkOffset, 0);
  }
  static addWidth(builder, width) {
    builder.addFieldInt64(4, width, BigInt("0"));
  }
  static addHeight(builder, height) {
    builder.addFieldInt64(5, height, BigInt("0"));
  }
  static addDuration(builder, duration) {
    builder.addFieldFloat64(6, duration, 0);
  }
  static endLottieAnimationResourceDataF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new LottieAnimationResourceDataFT(
      this.format(),
      this.file() !== null ? this.file().unpack() : null,
      this.preview() !== null ? this.preview().unpack() : null,
      this.bookmark() !== null ? this.bookmark().unpack() : null,
      this.width(),
      this.height(),
      this.duration()
    );
  }
  unpackTo(_o) {
    _o.format = this.format();
    _o.file = this.file() !== null ? this.file().unpack() : null;
    _o.preview = this.preview() !== null ? this.preview().unpack() : null;
    _o.bookmark = this.bookmark() !== null ? this.bookmark().unpack() : null;
    _o.width = this.width();
    _o.height = this.height();
    _o.duration = this.duration();
  }
};
var LottieAnimationResourceDataFT = class {
  constructor(format = 0 /* INVALID */, file = null, preview = null, bookmark = null, width = BigInt("0"), height = BigInt("0"), duration = 0) {
    this.format = format;
    this.file = file;
    this.preview = preview;
    this.bookmark = bookmark;
    this.width = width;
    this.height = height;
    this.duration = duration;
  }
  pack(builder) {
    const file = this.file !== null ? this.file.pack(builder) : 0;
    const preview = this.preview !== null ? this.preview.pack(builder) : 0;
    const bookmark = this.bookmark !== null ? this.bookmark.pack(builder) : 0;
    LottieAnimationResourceDataF.startLottieAnimationResourceDataF(builder);
    LottieAnimationResourceDataF.addFormat(builder, this.format);
    LottieAnimationResourceDataF.addFile(builder, file);
    LottieAnimationResourceDataF.addPreview(builder, preview);
    LottieAnimationResourceDataF.addBookmark(builder, bookmark);
    LottieAnimationResourceDataF.addWidth(builder, this.width);
    LottieAnimationResourceDataF.addHeight(builder, this.height);
    LottieAnimationResourceDataF.addDuration(builder, this.duration);
    return LottieAnimationResourceDataF.endLottieAnimationResourceDataF(builder);
  }
};

// src/gen/diamond/engine/sound-resource-data-f.ts
var SoundResourceDataF = class _SoundResourceDataF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsSoundResourceDataF(bb, obj) {
    return (obj || new _SoundResourceDataF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsSoundResourceDataF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _SoundResourceDataF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  container() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* INVALID */;
  }
  duration() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  file(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new ResourceFileF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  bookmark(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new ResourceFileF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startSoundResourceDataF(builder) {
    builder.startObject(4);
  }
  static addContainer(builder, container) {
    builder.addFieldInt8(0, container, 0 /* INVALID */);
  }
  static addDuration(builder, duration) {
    builder.addFieldFloat64(1, duration, 0);
  }
  static addFile(builder, fileOffset) {
    builder.addFieldOffset(2, fileOffset, 0);
  }
  static addBookmark(builder, bookmarkOffset) {
    builder.addFieldOffset(3, bookmarkOffset, 0);
  }
  static endSoundResourceDataF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new SoundResourceDataFT(
      this.container(),
      this.duration(),
      this.file() !== null ? this.file().unpack() : null,
      this.bookmark() !== null ? this.bookmark().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.container = this.container();
    _o.duration = this.duration();
    _o.file = this.file() !== null ? this.file().unpack() : null;
    _o.bookmark = this.bookmark() !== null ? this.bookmark().unpack() : null;
  }
};
var SoundResourceDataFT = class {
  constructor(container = 0 /* INVALID */, duration = 0, file = null, bookmark = null) {
    this.container = container;
    this.duration = duration;
    this.file = file;
    this.bookmark = bookmark;
  }
  pack(builder) {
    const file = this.file !== null ? this.file.pack(builder) : 0;
    const bookmark = this.bookmark !== null ? this.bookmark.pack(builder) : 0;
    SoundResourceDataF.startSoundResourceDataF(builder);
    SoundResourceDataF.addContainer(builder, this.container);
    SoundResourceDataF.addDuration(builder, this.duration);
    SoundResourceDataF.addFile(builder, file);
    SoundResourceDataF.addBookmark(builder, bookmark);
    return SoundResourceDataF.endSoundResourceDataF(builder);
  }
};

// src/gen/diamond/engine/video-resource-data-f.ts
var VideoResourceDataF = class _VideoResourceDataF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsVideoResourceDataF(bb, obj) {
    return (obj || new _VideoResourceDataF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsVideoResourceDataF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _VideoResourceDataF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  width() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  height() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  container() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* INVALID */;
  }
  duration() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  file(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new ResourceFileF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  preview(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new ResourceFileF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  bookmark(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new ResourceFileF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startVideoResourceDataF(builder) {
    builder.startObject(7);
  }
  static addWidth(builder, width) {
    builder.addFieldInt64(0, width, BigInt("0"));
  }
  static addHeight(builder, height) {
    builder.addFieldInt64(1, height, BigInt("0"));
  }
  static addContainer(builder, container) {
    builder.addFieldInt8(2, container, 0 /* INVALID */);
  }
  static addDuration(builder, duration) {
    builder.addFieldFloat64(3, duration, 0);
  }
  static addFile(builder, fileOffset) {
    builder.addFieldOffset(4, fileOffset, 0);
  }
  static addPreview(builder, previewOffset) {
    builder.addFieldOffset(5, previewOffset, 0);
  }
  static addBookmark(builder, bookmarkOffset) {
    builder.addFieldOffset(6, bookmarkOffset, 0);
  }
  static endVideoResourceDataF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new VideoResourceDataFT(
      this.width(),
      this.height(),
      this.container(),
      this.duration(),
      this.file() !== null ? this.file().unpack() : null,
      this.preview() !== null ? this.preview().unpack() : null,
      this.bookmark() !== null ? this.bookmark().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.width = this.width();
    _o.height = this.height();
    _o.container = this.container();
    _o.duration = this.duration();
    _o.file = this.file() !== null ? this.file().unpack() : null;
    _o.preview = this.preview() !== null ? this.preview().unpack() : null;
    _o.bookmark = this.bookmark() !== null ? this.bookmark().unpack() : null;
  }
};
var VideoResourceDataFT = class {
  constructor(width = BigInt("0"), height = BigInt("0"), container = 0 /* INVALID */, duration = 0, file = null, preview = null, bookmark = null) {
    this.width = width;
    this.height = height;
    this.container = container;
    this.duration = duration;
    this.file = file;
    this.preview = preview;
    this.bookmark = bookmark;
  }
  pack(builder) {
    const file = this.file !== null ? this.file.pack(builder) : 0;
    const preview = this.preview !== null ? this.preview.pack(builder) : 0;
    const bookmark = this.bookmark !== null ? this.bookmark.pack(builder) : 0;
    VideoResourceDataF.startVideoResourceDataF(builder);
    VideoResourceDataF.addWidth(builder, this.width);
    VideoResourceDataF.addHeight(builder, this.height);
    VideoResourceDataF.addContainer(builder, this.container);
    VideoResourceDataF.addDuration(builder, this.duration);
    VideoResourceDataF.addFile(builder, file);
    VideoResourceDataF.addPreview(builder, preview);
    VideoResourceDataF.addBookmark(builder, bookmark);
    return VideoResourceDataF.endVideoResourceDataF(builder);
  }
};

// src/gen/diamond/engine/wire-put-resource-request-f.ts
var WirePutResourceRequestF = class _WirePutResourceRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWirePutResourceRequestF(bb, obj) {
    return (obj || new _WirePutResourceRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWirePutResourceRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WirePutResourceRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* IMAGE */;
  }
  opaque() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  recorderPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  captureRequestNum() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  image(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new ImageResourceDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  video(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new VideoResourceDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  sound(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new SoundResourceDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  keyframes(obj) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? (obj || new KeyframesResourceDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  lottie(obj) {
    const offset = this.bb.__offset(this.bb_pos, 24);
    return offset ? (obj || new LottieAnimationResourceDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startWirePutResourceRequestF(builder) {
    builder.startObject(11);
  }
  static addType(builder, type) {
    builder.addFieldInt8(0, type, 0 /* IMAGE */);
  }
  static addOpaque(builder, opaque) {
    builder.addFieldInt64(1, opaque, BigInt("0"));
  }
  static addRecorderPath(builder, recorderPathOffset) {
    builder.addFieldOffset(2, recorderPathOffset, 0);
  }
  static addCaptureRequestNum(builder, captureRequestNum) {
    builder.addFieldInt64(3, captureRequestNum, BigInt("0"));
  }
  static addImage(builder, imageOffset) {
    builder.addFieldOffset(4, imageOffset, 0);
  }
  static addVideo(builder, videoOffset) {
    builder.addFieldOffset(5, videoOffset, 0);
  }
  static addSound(builder, soundOffset) {
    builder.addFieldOffset(6, soundOffset, 0);
  }
  static addKeyframes(builder, keyframesOffset) {
    builder.addFieldOffset(7, keyframesOffset, 0);
  }
  static addLottie(builder, lottieOffset) {
    builder.addFieldOffset(10, lottieOffset, 0);
  }
  static endWirePutResourceRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new WirePutResourceRequestFT(
      this.type(),
      this.opaque(),
      this.recorderPath() !== null ? this.recorderPath().unpack() : null,
      this.captureRequestNum(),
      this.image() !== null ? this.image().unpack() : null,
      this.video() !== null ? this.video().unpack() : null,
      this.sound() !== null ? this.sound().unpack() : null,
      this.keyframes() !== null ? this.keyframes().unpack() : null,
      this.lottie() !== null ? this.lottie().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.type = this.type();
    _o.opaque = this.opaque();
    _o.recorderPath = this.recorderPath() !== null ? this.recorderPath().unpack() : null;
    _o.captureRequestNum = this.captureRequestNum();
    _o.image = this.image() !== null ? this.image().unpack() : null;
    _o.video = this.video() !== null ? this.video().unpack() : null;
    _o.sound = this.sound() !== null ? this.sound().unpack() : null;
    _o.keyframes = this.keyframes() !== null ? this.keyframes().unpack() : null;
    _o.lottie = this.lottie() !== null ? this.lottie().unpack() : null;
  }
};
var WirePutResourceRequestFT = class {
  constructor(type = 0 /* IMAGE */, opaque = BigInt("0"), recorderPath = null, captureRequestNum = BigInt("0"), image = null, video = null, sound = null, keyframes = null, lottie = null) {
    this.type = type;
    this.opaque = opaque;
    this.recorderPath = recorderPath;
    this.captureRequestNum = captureRequestNum;
    this.image = image;
    this.video = video;
    this.sound = sound;
    this.keyframes = keyframes;
    this.lottie = lottie;
  }
  pack(builder) {
    const recorderPath = this.recorderPath !== null ? this.recorderPath.pack(builder) : 0;
    const image = this.image !== null ? this.image.pack(builder) : 0;
    const video = this.video !== null ? this.video.pack(builder) : 0;
    const sound = this.sound !== null ? this.sound.pack(builder) : 0;
    const keyframes = this.keyframes !== null ? this.keyframes.pack(builder) : 0;
    const lottie = this.lottie !== null ? this.lottie.pack(builder) : 0;
    WirePutResourceRequestF.startWirePutResourceRequestF(builder);
    WirePutResourceRequestF.addType(builder, this.type);
    WirePutResourceRequestF.addOpaque(builder, this.opaque);
    WirePutResourceRequestF.addRecorderPath(builder, recorderPath);
    WirePutResourceRequestF.addCaptureRequestNum(builder, this.captureRequestNum);
    WirePutResourceRequestF.addImage(builder, image);
    WirePutResourceRequestF.addVideo(builder, video);
    WirePutResourceRequestF.addSound(builder, sound);
    WirePutResourceRequestF.addKeyframes(builder, keyframes);
    WirePutResourceRequestF.addLottie(builder, lottie);
    return WirePutResourceRequestF.endWirePutResourceRequestF(builder);
  }
};

// src/gen/diamond/engine/btcharacteristic-f.ts
var BTCharacteristicF = class _BTCharacteristicF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsBTCharacteristicF(bb, obj) {
    return (obj || new _BTCharacteristicF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsBTCharacteristicF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _BTCharacteristicF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  identifier(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  static startBTCharacteristicF(builder) {
    builder.startObject(1);
  }
  static addIdentifier(builder, identifierOffset) {
    builder.addFieldOffset(0, identifierOffset, 0);
  }
  static endBTCharacteristicF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createBTCharacteristicF(builder, identifierOffset) {
    _BTCharacteristicF.startBTCharacteristicF(builder);
    _BTCharacteristicF.addIdentifier(builder, identifierOffset);
    return _BTCharacteristicF.endBTCharacteristicF(builder);
  }
  unpack() {
    return new BTCharacteristicFT(
      this.identifier()
    );
  }
  unpackTo(_o) {
    _o.identifier = this.identifier();
  }
};
var BTCharacteristicFT = class {
  constructor(identifier = null) {
    this.identifier = identifier;
  }
  pack(builder) {
    const identifier = this.identifier !== null ? builder.createString(this.identifier) : 0;
    return BTCharacteristicF.createBTCharacteristicF(
      builder,
      identifier
    );
  }
};

// src/gen/diamond/engine/btservice-f.ts
var BTServiceF = class _BTServiceF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsBTServiceF(bb, obj) {
    return (obj || new _BTServiceF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsBTServiceF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _BTServiceF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  identifier(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  isPrimary() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  characteristics(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new BTCharacteristicF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  characteristicsLength() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startBTServiceF(builder) {
    builder.startObject(3);
  }
  static addIdentifier(builder, identifierOffset) {
    builder.addFieldOffset(0, identifierOffset, 0);
  }
  static addIsPrimary(builder, isPrimary) {
    builder.addFieldInt8(1, +isPrimary, 0);
  }
  static addCharacteristics(builder, characteristicsOffset) {
    builder.addFieldOffset(2, characteristicsOffset, 0);
  }
  static createCharacteristicsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startCharacteristicsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endBTServiceF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createBTServiceF(builder, identifierOffset, isPrimary, characteristicsOffset) {
    _BTServiceF.startBTServiceF(builder);
    _BTServiceF.addIdentifier(builder, identifierOffset);
    _BTServiceF.addIsPrimary(builder, isPrimary);
    _BTServiceF.addCharacteristics(builder, characteristicsOffset);
    return _BTServiceF.endBTServiceF(builder);
  }
  unpack() {
    return new BTServiceFT(
      this.identifier(),
      this.isPrimary(),
      this.bb.createObjList(this.characteristics.bind(this), this.characteristicsLength())
    );
  }
  unpackTo(_o) {
    _o.identifier = this.identifier();
    _o.isPrimary = this.isPrimary();
    _o.characteristics = this.bb.createObjList(this.characteristics.bind(this), this.characteristicsLength());
  }
};
var BTServiceFT = class {
  constructor(identifier = null, isPrimary = false, characteristics = []) {
    this.identifier = identifier;
    this.isPrimary = isPrimary;
    this.characteristics = characteristics;
  }
  pack(builder) {
    const identifier = this.identifier !== null ? builder.createString(this.identifier) : 0;
    const characteristics = BTServiceF.createCharacteristicsVector(builder, builder.createObjectOffsetList(this.characteristics));
    return BTServiceF.createBTServiceF(
      builder,
      identifier,
      this.isPrimary,
      characteristics
    );
  }
};

// src/gen/diamond/engine/raw-data-f.ts
var RawDataF = class _RawDataF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsRawDataF(bb, obj) {
    return (obj || new _RawDataF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsRawDataF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _RawDataF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  data_(index) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb.__vector(this.bb_pos + offset) + index) : 0;
  }
  data_length() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  data_array() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? new Uint8Array(this.bb.bytes().buffer, this.bb.bytes().byteOffset + this.bb.__vector(this.bb_pos + offset), this.bb.__vector_len(this.bb_pos + offset)) : null;
  }
  static startRawDataF(builder) {
    builder.startObject(1);
  }
  static addData_(builder, data_Offset) {
    builder.addFieldOffset(0, data_Offset, 0);
  }
  static createData_vector(builder, data) {
    builder.startVector(1, data.length, 1);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addInt8(data[i]);
    }
    return builder.endVector();
  }
  static startData_vector(builder, numElems) {
    builder.startVector(1, numElems, 1);
  }
  static endRawDataF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createRawDataF(builder, data_Offset) {
    _RawDataF.startRawDataF(builder);
    _RawDataF.addData_(builder, data_Offset);
    return _RawDataF.endRawDataF(builder);
  }
  unpack() {
    return new RawDataFT(
      this.bb.createScalarList(this.data_.bind(this), this.data_length())
    );
  }
  unpackTo(_o) {
    _o.data_ = this.bb.createScalarList(this.data_.bind(this), this.data_length());
  }
};
var RawDataFT = class {
  constructor(data_ = []) {
    this.data_ = data_;
  }
  pack(builder) {
    const data_ = RawDataF.createData_vector(builder, this.data_);
    return RawDataF.createRawDataF(
      builder,
      data_
    );
  }
};

// src/gen/diamond/engine/string-raw-data.ts
var StringRawData = class _StringRawData {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsStringRawData(bb, obj) {
    return (obj || new _StringRawData()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsStringRawData(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _StringRawData()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new RawDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startStringRawData(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, firstOffset) {
    builder.addFieldOffset(0, firstOffset, 0);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endStringRawData(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new StringRawDataT(
      this.first(),
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first();
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var StringRawDataT = class {
  constructor(first = null, second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const first = this.first !== null ? builder.createString(this.first) : 0;
    const second = this.second !== null ? this.second.pack(builder) : 0;
    StringRawData.startStringRawData(builder);
    StringRawData.addFirst(builder, first);
    StringRawData.addSecond(builder, second);
    return StringRawData.endStringRawData(builder);
  }
};

// src/gen/diamond/engine/map-string-raw-data.ts
var MapStringRawData = class _MapStringRawData {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapStringRawData(bb, obj) {
    return (obj || new _MapStringRawData()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapStringRawData(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapStringRawData()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new StringRawData()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapStringRawData(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapStringRawData(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapStringRawData(builder, valueOffset) {
    _MapStringRawData.startMapStringRawData(builder);
    _MapStringRawData.addValue(builder, valueOffset);
    return _MapStringRawData.endMapStringRawData(builder);
  }
  unpack() {
    return new MapStringRawDataT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapStringRawDataT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapStringRawData.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapStringRawData.createMapStringRawData(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/btperipheral-f.ts
var BTPeripheralF = class _BTPeripheralF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsBTPeripheralF(bb, obj) {
    return (obj || new _BTPeripheralF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsBTPeripheralF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _BTPeripheralF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  identifier(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  name(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  rssi() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  isConnected() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  services(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new BTServiceF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  servicesLength() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  isConnectable() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  txPower() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  manufacturerData(obj) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? (obj || new RawDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  serviceData(obj) {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? (obj || new MapStringRawData()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startBTPeripheralF(builder) {
    builder.startObject(9);
  }
  static addIdentifier(builder, identifierOffset) {
    builder.addFieldOffset(0, identifierOffset, 0);
  }
  static addName(builder, nameOffset) {
    builder.addFieldOffset(1, nameOffset, 0);
  }
  static addRssi(builder, rssi) {
    builder.addFieldFloat64(2, rssi, 0);
  }
  static addIsConnected(builder, isConnected) {
    builder.addFieldInt8(3, +isConnected, 0);
  }
  static addServices(builder, servicesOffset) {
    builder.addFieldOffset(4, servicesOffset, 0);
  }
  static createServicesVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startServicesVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addIsConnectable(builder, isConnectable) {
    builder.addFieldInt8(5, +isConnectable, 0);
  }
  static addTxPower(builder, txPower) {
    builder.addFieldFloat64(6, txPower, 0);
  }
  static addManufacturerData(builder, manufacturerDataOffset) {
    builder.addFieldOffset(7, manufacturerDataOffset, 0);
  }
  static addServiceData(builder, serviceDataOffset) {
    builder.addFieldOffset(8, serviceDataOffset, 0);
  }
  static endBTPeripheralF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new BTPeripheralFT(
      this.identifier(),
      this.name(),
      this.rssi(),
      this.isConnected(),
      this.bb.createObjList(this.services.bind(this), this.servicesLength()),
      this.isConnectable(),
      this.txPower(),
      this.manufacturerData() !== null ? this.manufacturerData().unpack() : null,
      this.serviceData() !== null ? this.serviceData().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.identifier = this.identifier();
    _o.name = this.name();
    _o.rssi = this.rssi();
    _o.isConnected = this.isConnected();
    _o.services = this.bb.createObjList(this.services.bind(this), this.servicesLength());
    _o.isConnectable = this.isConnectable();
    _o.txPower = this.txPower();
    _o.manufacturerData = this.manufacturerData() !== null ? this.manufacturerData().unpack() : null;
    _o.serviceData = this.serviceData() !== null ? this.serviceData().unpack() : null;
  }
};
var BTPeripheralFT = class {
  constructor(identifier = null, name = null, rssi = 0, isConnected = false, services = [], isConnectable = false, txPower = 0, manufacturerData = null, serviceData = null) {
    this.identifier = identifier;
    this.name = name;
    this.rssi = rssi;
    this.isConnected = isConnected;
    this.services = services;
    this.isConnectable = isConnectable;
    this.txPower = txPower;
    this.manufacturerData = manufacturerData;
    this.serviceData = serviceData;
  }
  pack(builder) {
    const identifier = this.identifier !== null ? builder.createString(this.identifier) : 0;
    const name = this.name !== null ? builder.createString(this.name) : 0;
    const services = BTPeripheralF.createServicesVector(builder, builder.createObjectOffsetList(this.services));
    const manufacturerData = this.manufacturerData !== null ? this.manufacturerData.pack(builder) : 0;
    const serviceData = this.serviceData !== null ? this.serviceData.pack(builder) : 0;
    BTPeripheralF.startBTPeripheralF(builder);
    BTPeripheralF.addIdentifier(builder, identifier);
    BTPeripheralF.addName(builder, name);
    BTPeripheralF.addRssi(builder, this.rssi);
    BTPeripheralF.addIsConnected(builder, this.isConnected);
    BTPeripheralF.addServices(builder, services);
    BTPeripheralF.addIsConnectable(builder, this.isConnectable);
    BTPeripheralF.addTxPower(builder, this.txPower);
    BTPeripheralF.addManufacturerData(builder, manufacturerData);
    BTPeripheralF.addServiceData(builder, serviceData);
    return BTPeripheralF.endBTPeripheralF(builder);
  }
};

// src/gen/diamond/engine/bluetooth-info-f.ts
var BluetoothInfoF = class _BluetoothInfoF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsBluetoothInfoF(bb, obj) {
    return (obj || new _BluetoothInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsBluetoothInfoF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _BluetoothInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  status() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNKNOWN */;
  }
  isScanning() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  peripherals(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new BTPeripheralF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  peripheralsLength() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startBluetoothInfoF(builder) {
    builder.startObject(3);
  }
  static addStatus(builder, status) {
    builder.addFieldInt8(0, status, 0 /* UNKNOWN */);
  }
  static addIsScanning(builder, isScanning) {
    builder.addFieldInt8(1, +isScanning, 0);
  }
  static addPeripherals(builder, peripheralsOffset) {
    builder.addFieldOffset(2, peripheralsOffset, 0);
  }
  static createPeripheralsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startPeripheralsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endBluetoothInfoF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createBluetoothInfoF(builder, status, isScanning, peripheralsOffset) {
    _BluetoothInfoF.startBluetoothInfoF(builder);
    _BluetoothInfoF.addStatus(builder, status);
    _BluetoothInfoF.addIsScanning(builder, isScanning);
    _BluetoothInfoF.addPeripherals(builder, peripheralsOffset);
    return _BluetoothInfoF.endBluetoothInfoF(builder);
  }
  unpack() {
    return new BluetoothInfoFT(
      this.status(),
      this.isScanning(),
      this.bb.createObjList(this.peripherals.bind(this), this.peripheralsLength())
    );
  }
  unpackTo(_o) {
    _o.status = this.status();
    _o.isScanning = this.isScanning();
    _o.peripherals = this.bb.createObjList(this.peripherals.bind(this), this.peripheralsLength());
  }
};
var BluetoothInfoFT = class {
  constructor(status = 0 /* UNKNOWN */, isScanning = false, peripherals = []) {
    this.status = status;
    this.isScanning = isScanning;
    this.peripherals = peripherals;
  }
  pack(builder) {
    const peripherals = BluetoothInfoF.createPeripheralsVector(builder, builder.createObjectOffsetList(this.peripherals));
    return BluetoothInfoF.createBluetoothInfoF(
      builder,
      this.status,
      this.isScanning,
      peripherals
    );
  }
};

// src/gen/diamond/engine/client-buttons-f.ts
var ClientButtonsF = class _ClientButtonsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsClientButtonsF(bb, obj) {
    return (obj || new _ClientButtonsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsClientButtonsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _ClientButtonsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  browserBackButton() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  browserForwardButton() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  hardwareBackButton() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  static startClientButtonsF(builder) {
    builder.startObject(3);
  }
  static addBrowserBackButton(builder, browserBackButton) {
    builder.addFieldInt8(0, +browserBackButton, 0);
  }
  static addBrowserForwardButton(builder, browserForwardButton) {
    builder.addFieldInt8(1, +browserForwardButton, 0);
  }
  static addHardwareBackButton(builder, hardwareBackButton) {
    builder.addFieldInt8(2, +hardwareBackButton, 0);
  }
  static endClientButtonsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createClientButtonsF(builder, browserBackButton, browserForwardButton, hardwareBackButton) {
    _ClientButtonsF.startClientButtonsF(builder);
    _ClientButtonsF.addBrowserBackButton(builder, browserBackButton);
    _ClientButtonsF.addBrowserForwardButton(builder, browserForwardButton);
    _ClientButtonsF.addHardwareBackButton(builder, hardwareBackButton);
    return _ClientButtonsF.endClientButtonsF(builder);
  }
  unpack() {
    return new ClientButtonsFT(
      this.browserBackButton(),
      this.browserForwardButton(),
      this.hardwareBackButton()
    );
  }
  unpackTo(_o) {
    _o.browserBackButton = this.browserBackButton();
    _o.browserForwardButton = this.browserForwardButton();
    _o.hardwareBackButton = this.hardwareBackButton();
  }
};
var ClientButtonsFT = class {
  constructor(browserBackButton = false, browserForwardButton = false, hardwareBackButton = false) {
    this.browserBackButton = browserBackButton;
    this.browserForwardButton = browserForwardButton;
    this.hardwareBackButton = hardwareBackButton;
  }
  pack(builder) {
    return ClientButtonsF.createClientButtonsF(
      builder,
      this.browserBackButton,
      this.browserForwardButton,
      this.hardwareBackButton
    );
  }
};

// src/gen/diamond/engine/float-vec2f.ts
var FloatVec2F = class {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  x() {
    return this.bb.readFloat64(this.bb_pos);
  }
  y() {
    return this.bb.readFloat64(this.bb_pos + 8);
  }
  static sizeOf() {
    return 16;
  }
  static createFloatVec2F(builder, x, y) {
    builder.prep(8, 16);
    builder.writeFloat64(y);
    builder.writeFloat64(x);
    return builder.offset();
  }
  unpack() {
    return new FloatVec2FT(
      this.x(),
      this.y()
    );
  }
  unpackTo(_o) {
    _o.x = this.x();
    _o.y = this.y();
  }
};
var FloatVec2FT = class {
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }
  pack(builder) {
    return FloatVec2F.createFloatVec2F(
      builder,
      this.x,
      this.y
    );
  }
};

// src/gen/diamond/engine/float-vec3f.ts
var FloatVec3F = class {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  x() {
    return this.bb.readFloat64(this.bb_pos);
  }
  y() {
    return this.bb.readFloat64(this.bb_pos + 8);
  }
  z() {
    return this.bb.readFloat64(this.bb_pos + 16);
  }
  static sizeOf() {
    return 24;
  }
  static createFloatVec3F(builder, x, y, z) {
    builder.prep(8, 24);
    builder.writeFloat64(z);
    builder.writeFloat64(y);
    builder.writeFloat64(x);
    return builder.offset();
  }
  unpack() {
    return new FloatVec3FT(
      this.x(),
      this.y(),
      this.z()
    );
  }
  unpackTo(_o) {
    _o.x = this.x();
    _o.y = this.y();
    _o.z = this.z();
  }
};
var FloatVec3FT = class {
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
  pack(builder) {
    return FloatVec3F.createFloatVec3F(
      builder,
      this.x,
      this.y,
      this.z
    );
  }
};

// src/gen/diamond/engine/game-controller-f.ts
var GameControllerF = class _GameControllerF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsGameControllerF(bb, obj) {
    return (obj || new _GameControllerF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsGameControllerF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _GameControllerF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  connected() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  triggerL1() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  triggerL2() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  triggerR1() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  triggerR2() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  buttonX() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  buttonY() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  buttonA() {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  buttonB() {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  dPad(obj) {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  thumbStickLeft(obj) {
    const offset = this.bb.__offset(this.bb_pos, 24);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  thumbStickRight(obj) {
    const offset = this.bb.__offset(this.bb_pos, 26);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  pause() {
    const offset = this.bb.__offset(this.bb_pos, 28);
    return offset ? this.bb.readUint32(this.bb_pos + offset) : 0;
  }
  buttonL3() {
    const offset = this.bb.__offset(this.bb_pos, 30);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  buttonR3() {
    const offset = this.bb.__offset(this.bb_pos, 32);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  buttonMenu() {
    const offset = this.bb.__offset(this.bb_pos, 34);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  buttonHome() {
    const offset = this.bb.__offset(this.bb_pos, 36);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  acceleration(obj) {
    const offset = this.bb.__offset(this.bb_pos, 38);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  rotationRate(obj) {
    const offset = this.bb.__offset(this.bb_pos, 40);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  triggerL2value() {
    const offset = this.bb.__offset(this.bb_pos, 42);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  triggerR2value() {
    const offset = this.bb.__offset(this.bb_pos, 44);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  static startGameControllerF(builder) {
    builder.startObject(21);
  }
  static addConnected(builder, connected) {
    builder.addFieldInt8(0, +connected, 0);
  }
  static addTriggerL1(builder, triggerL1) {
    builder.addFieldInt8(1, +triggerL1, 0);
  }
  static addTriggerL2(builder, triggerL2) {
    builder.addFieldInt8(2, +triggerL2, 0);
  }
  static addTriggerR1(builder, triggerR1) {
    builder.addFieldInt8(3, +triggerR1, 0);
  }
  static addTriggerR2(builder, triggerR2) {
    builder.addFieldInt8(4, +triggerR2, 0);
  }
  static addButtonX(builder, buttonX) {
    builder.addFieldInt8(5, +buttonX, 0);
  }
  static addButtonY(builder, buttonY) {
    builder.addFieldInt8(6, +buttonY, 0);
  }
  static addButtonA(builder, buttonA) {
    builder.addFieldInt8(7, +buttonA, 0);
  }
  static addButtonB(builder, buttonB) {
    builder.addFieldInt8(8, +buttonB, 0);
  }
  static addDPad(builder, dPadOffset) {
    builder.addFieldStruct(9, dPadOffset, 0);
  }
  static addThumbStickLeft(builder, thumbStickLeftOffset) {
    builder.addFieldStruct(10, thumbStickLeftOffset, 0);
  }
  static addThumbStickRight(builder, thumbStickRightOffset) {
    builder.addFieldStruct(11, thumbStickRightOffset, 0);
  }
  static addPause(builder, pause) {
    builder.addFieldInt32(12, pause, 0);
  }
  static addButtonL3(builder, buttonL3) {
    builder.addFieldInt8(13, +buttonL3, 0);
  }
  static addButtonR3(builder, buttonR3) {
    builder.addFieldInt8(14, +buttonR3, 0);
  }
  static addButtonMenu(builder, buttonMenu) {
    builder.addFieldInt8(15, +buttonMenu, 0);
  }
  static addButtonHome(builder, buttonHome) {
    builder.addFieldInt8(16, +buttonHome, 0);
  }
  static addAcceleration(builder, accelerationOffset) {
    builder.addFieldStruct(17, accelerationOffset, 0);
  }
  static addRotationRate(builder, rotationRateOffset) {
    builder.addFieldStruct(18, rotationRateOffset, 0);
  }
  static addTriggerL2value(builder, triggerL2value) {
    builder.addFieldFloat64(19, triggerL2value, 0);
  }
  static addTriggerR2value(builder, triggerR2value) {
    builder.addFieldFloat64(20, triggerR2value, 0);
  }
  static endGameControllerF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new GameControllerFT(
      this.connected(),
      this.triggerL1(),
      this.triggerL2(),
      this.triggerR1(),
      this.triggerR2(),
      this.buttonX(),
      this.buttonY(),
      this.buttonA(),
      this.buttonB(),
      this.dPad() !== null ? this.dPad().unpack() : null,
      this.thumbStickLeft() !== null ? this.thumbStickLeft().unpack() : null,
      this.thumbStickRight() !== null ? this.thumbStickRight().unpack() : null,
      this.pause(),
      this.buttonL3(),
      this.buttonR3(),
      this.buttonMenu(),
      this.buttonHome(),
      this.acceleration() !== null ? this.acceleration().unpack() : null,
      this.rotationRate() !== null ? this.rotationRate().unpack() : null,
      this.triggerL2value(),
      this.triggerR2value()
    );
  }
  unpackTo(_o) {
    _o.connected = this.connected();
    _o.triggerL1 = this.triggerL1();
    _o.triggerL2 = this.triggerL2();
    _o.triggerR1 = this.triggerR1();
    _o.triggerR2 = this.triggerR2();
    _o.buttonX = this.buttonX();
    _o.buttonY = this.buttonY();
    _o.buttonA = this.buttonA();
    _o.buttonB = this.buttonB();
    _o.dPad = this.dPad() !== null ? this.dPad().unpack() : null;
    _o.thumbStickLeft = this.thumbStickLeft() !== null ? this.thumbStickLeft().unpack() : null;
    _o.thumbStickRight = this.thumbStickRight() !== null ? this.thumbStickRight().unpack() : null;
    _o.pause = this.pause();
    _o.buttonL3 = this.buttonL3();
    _o.buttonR3 = this.buttonR3();
    _o.buttonMenu = this.buttonMenu();
    _o.buttonHome = this.buttonHome();
    _o.acceleration = this.acceleration() !== null ? this.acceleration().unpack() : null;
    _o.rotationRate = this.rotationRate() !== null ? this.rotationRate().unpack() : null;
    _o.triggerL2value = this.triggerL2value();
    _o.triggerR2value = this.triggerR2value();
  }
};
var GameControllerFT = class {
  constructor(connected = false, triggerL1 = false, triggerL2 = false, triggerR1 = false, triggerR2 = false, buttonX = false, buttonY = false, buttonA = false, buttonB = false, dPad = null, thumbStickLeft = null, thumbStickRight = null, pause = 0, buttonL3 = false, buttonR3 = false, buttonMenu = false, buttonHome = false, acceleration = null, rotationRate = null, triggerL2value = 0, triggerR2value = 0) {
    this.connected = connected;
    this.triggerL1 = triggerL1;
    this.triggerL2 = triggerL2;
    this.triggerR1 = triggerR1;
    this.triggerR2 = triggerR2;
    this.buttonX = buttonX;
    this.buttonY = buttonY;
    this.buttonA = buttonA;
    this.buttonB = buttonB;
    this.dPad = dPad;
    this.thumbStickLeft = thumbStickLeft;
    this.thumbStickRight = thumbStickRight;
    this.pause = pause;
    this.buttonL3 = buttonL3;
    this.buttonR3 = buttonR3;
    this.buttonMenu = buttonMenu;
    this.buttonHome = buttonHome;
    this.acceleration = acceleration;
    this.rotationRate = rotationRate;
    this.triggerL2value = triggerL2value;
    this.triggerR2value = triggerR2value;
  }
  pack(builder) {
    GameControllerF.startGameControllerF(builder);
    GameControllerF.addConnected(builder, this.connected);
    GameControllerF.addTriggerL1(builder, this.triggerL1);
    GameControllerF.addTriggerL2(builder, this.triggerL2);
    GameControllerF.addTriggerR1(builder, this.triggerR1);
    GameControllerF.addTriggerR2(builder, this.triggerR2);
    GameControllerF.addButtonX(builder, this.buttonX);
    GameControllerF.addButtonY(builder, this.buttonY);
    GameControllerF.addButtonA(builder, this.buttonA);
    GameControllerF.addButtonB(builder, this.buttonB);
    GameControllerF.addDPad(builder, this.dPad !== null ? this.dPad.pack(builder) : 0);
    GameControllerF.addThumbStickLeft(builder, this.thumbStickLeft !== null ? this.thumbStickLeft.pack(builder) : 0);
    GameControllerF.addThumbStickRight(builder, this.thumbStickRight !== null ? this.thumbStickRight.pack(builder) : 0);
    GameControllerF.addPause(builder, this.pause);
    GameControllerF.addButtonL3(builder, this.buttonL3);
    GameControllerF.addButtonR3(builder, this.buttonR3);
    GameControllerF.addButtonMenu(builder, this.buttonMenu);
    GameControllerF.addButtonHome(builder, this.buttonHome);
    GameControllerF.addAcceleration(builder, this.acceleration !== null ? this.acceleration.pack(builder) : 0);
    GameControllerF.addRotationRate(builder, this.rotationRate !== null ? this.rotationRate.pack(builder) : 0);
    GameControllerF.addTriggerL2value(builder, this.triggerL2value);
    GameControllerF.addTriggerR2value(builder, this.triggerR2value);
    return GameControllerF.endGameControllerF(builder);
  }
};

// src/gen/diamond/engine/location-info-f.ts
var LocationInfoF = class _LocationInfoF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsLocationInfoF(bb, obj) {
    return (obj || new _LocationInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsLocationInfoF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _LocationInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  authorized() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  longitude() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  latitude() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  currentLocationName(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  static startLocationInfoF(builder) {
    builder.startObject(4);
  }
  static addAuthorized(builder, authorized) {
    builder.addFieldInt8(0, +authorized, 0);
  }
  static addLongitude(builder, longitude) {
    builder.addFieldFloat64(1, longitude, 0);
  }
  static addLatitude(builder, latitude) {
    builder.addFieldFloat64(2, latitude, 0);
  }
  static addCurrentLocationName(builder, currentLocationNameOffset) {
    builder.addFieldOffset(3, currentLocationNameOffset, 0);
  }
  static endLocationInfoF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createLocationInfoF(builder, authorized, longitude, latitude, currentLocationNameOffset) {
    _LocationInfoF.startLocationInfoF(builder);
    _LocationInfoF.addAuthorized(builder, authorized);
    _LocationInfoF.addLongitude(builder, longitude);
    _LocationInfoF.addLatitude(builder, latitude);
    _LocationInfoF.addCurrentLocationName(builder, currentLocationNameOffset);
    return _LocationInfoF.endLocationInfoF(builder);
  }
  unpack() {
    return new LocationInfoFT(
      this.authorized(),
      this.longitude(),
      this.latitude(),
      this.currentLocationName()
    );
  }
  unpackTo(_o) {
    _o.authorized = this.authorized();
    _o.longitude = this.longitude();
    _o.latitude = this.latitude();
    _o.currentLocationName = this.currentLocationName();
  }
};
var LocationInfoFT = class {
  constructor(authorized = false, longitude = 0, latitude = 0, currentLocationName = null) {
    this.authorized = authorized;
    this.longitude = longitude;
    this.latitude = latitude;
    this.currentLocationName = currentLocationName;
  }
  pack(builder) {
    const currentLocationName = this.currentLocationName !== null ? builder.createString(this.currentLocationName) : 0;
    return LocationInfoF.createLocationInfoF(
      builder,
      this.authorized,
      this.longitude,
      this.latitude,
      currentLocationName
    );
  }
};

// src/gen/diamond/engine/data-channel-connection-response-f.ts
var DataChannelConnectionResponseF = class _DataChannelConnectionResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDataChannelConnectionResponseF(bb, obj) {
    return (obj || new _DataChannelConnectionResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDataChannelConnectionResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DataChannelConnectionResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  status() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNKNOWN */;
  }
  static startDataChannelConnectionResponseF(builder) {
    builder.startObject(1);
  }
  static addStatus(builder, status) {
    builder.addFieldInt8(0, status, 0 /* UNKNOWN */);
  }
  static endDataChannelConnectionResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createDataChannelConnectionResponseF(builder, status) {
    _DataChannelConnectionResponseF.startDataChannelConnectionResponseF(builder);
    _DataChannelConnectionResponseF.addStatus(builder, status);
    return _DataChannelConnectionResponseF.endDataChannelConnectionResponseF(builder);
  }
  unpack() {
    return new DataChannelConnectionResponseFT(
      this.status()
    );
  }
  unpackTo(_o) {
    _o.status = this.status();
  }
};
var DataChannelConnectionResponseFT = class {
  constructor(status = 0 /* UNKNOWN */) {
    this.status = status;
  }
  pack(builder) {
    return DataChannelConnectionResponseF.createDataChannelConnectionResponseF(
      builder,
      this.status
    );
  }
};

// src/gen/diamond/engine/data-channel-context-f.ts
var DataChannelContextF = class _DataChannelContextF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDataChannelContextF(bb, obj) {
    return (obj || new _DataChannelContextF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDataChannelContextF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DataChannelContextF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  connectionId(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  event() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNKNOWN */;
  }
  static startDataChannelContextF(builder) {
    builder.startObject(2);
  }
  static addConnectionId(builder, connectionIdOffset) {
    builder.addFieldOffset(0, connectionIdOffset, 0);
  }
  static addEvent(builder, event) {
    builder.addFieldInt8(1, event, 0 /* UNKNOWN */);
  }
  static endDataChannelContextF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createDataChannelContextF(builder, connectionIdOffset, event) {
    _DataChannelContextF.startDataChannelContextF(builder);
    _DataChannelContextF.addConnectionId(builder, connectionIdOffset);
    _DataChannelContextF.addEvent(builder, event);
    return _DataChannelContextF.endDataChannelContextF(builder);
  }
  unpack() {
    return new DataChannelContextFT(
      this.connectionId() !== null ? this.connectionId().unpack() : null,
      this.event()
    );
  }
  unpackTo(_o) {
    _o.connectionId = this.connectionId() !== null ? this.connectionId().unpack() : null;
    _o.event = this.event();
  }
};
var DataChannelContextFT = class {
  constructor(connectionId = null, event = 0 /* UNKNOWN */) {
    this.connectionId = connectionId;
    this.event = event;
  }
  pack(builder) {
    const connectionId = this.connectionId !== null ? this.connectionId.pack(builder) : 0;
    return DataChannelContextF.createDataChannelContextF(
      builder,
      connectionId,
      this.event
    );
  }
};

// src/gen/diamond/engine/array-f.ts
var ArrayF = class _ArrayF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsArrayF(bb, obj) {
    return (obj || new _ArrayF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsArrayF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _ArrayF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startArrayF(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endArrayF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createArrayF(builder, valueOffset) {
    _ArrayF.startArrayF(builder);
    _ArrayF.addValue(builder, valueOffset);
    return _ArrayF.endArrayF(builder);
  }
  unpack() {
    return new ArrayFT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var ArrayFT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = ArrayF.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return ArrayF.createArrayF(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/map-f.ts
var MapF = class _MapF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapF(bb, obj) {
    return (obj || new _MapF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  key(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  value(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startMapF(builder) {
    builder.startObject(2);
  }
  static addKey(builder, keyOffset) {
    builder.addFieldOffset(0, keyOffset, 0);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(1, valueOffset, 0);
  }
  static endMapF(builder) {
    const offset = builder.endObject();
    builder.requiredField(offset, 4);
    return offset;
  }
  unpack() {
    return new MapFT(
      this.key(),
      this.value() !== null ? this.value().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.key = this.key();
    _o.value = this.value() !== null ? this.value().unpack() : null;
  }
};
var MapFT = class {
  constructor(key = null, value = null) {
    this.key = key;
    this.value = value;
  }
  pack(builder) {
    const key = this.key !== null ? builder.createString(this.key) : 0;
    const value = this.value !== null ? this.value.pack(builder) : 0;
    MapF.startMapF(builder);
    MapF.addKey(builder, key);
    MapF.addValue(builder, value);
    return MapF.endMapF(builder);
  }
};

// src/gen/diamond/engine/resource-reference-f.ts
var ResourceReferenceF = class _ResourceReferenceF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsResourceReferenceF(bb, obj) {
    return (obj || new _ResourceReferenceF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsResourceReferenceF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _ResourceReferenceF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 7 /* IMAGE */;
  }
  identifier() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  static startResourceReferenceF(builder) {
    builder.startObject(2);
  }
  static addType(builder, type) {
    builder.addFieldInt8(0, type, 7 /* IMAGE */);
  }
  static addIdentifier(builder, identifier) {
    builder.addFieldInt64(1, identifier, BigInt("0"));
  }
  static endResourceReferenceF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createResourceReferenceF(builder, type, identifier) {
    _ResourceReferenceF.startResourceReferenceF(builder);
    _ResourceReferenceF.addType(builder, type);
    _ResourceReferenceF.addIdentifier(builder, identifier);
    return _ResourceReferenceF.endResourceReferenceF(builder);
  }
  unpack() {
    return new ResourceReferenceFT(
      this.type(),
      this.identifier()
    );
  }
  unpackTo(_o) {
    _o.type = this.type();
    _o.identifier = this.identifier();
  }
};
var ResourceReferenceFT = class {
  constructor(type = 7 /* IMAGE */, identifier = BigInt("0")) {
    this.type = type;
    this.identifier = identifier;
  }
  pack(builder) {
    return ResourceReferenceF.createResourceReferenceF(
      builder,
      this.type,
      this.identifier
    );
  }
};

// src/gen/diamond/engine/unstructured-f.ts
var UnstructuredF = class _UnstructuredF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsUnstructuredF(bb, obj) {
    return (obj || new _UnstructuredF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsUnstructuredF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _UnstructuredF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNDEFINED */;
  }
  mapVal(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new MapF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  mapValLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  arrayVal(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new ArrayF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  floatVal() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  intVal() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  strVal(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  resourceVal(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new ResourceReferenceF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  boolVal() {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  static startUnstructuredF(builder) {
    builder.startObject(8);
  }
  static addType(builder, type) {
    builder.addFieldInt8(0, type, 0 /* UNDEFINED */);
  }
  static addMapVal(builder, mapValOffset) {
    builder.addFieldOffset(1, mapValOffset, 0);
  }
  static createMapValVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startMapValVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addArrayVal(builder, arrayValOffset) {
    builder.addFieldOffset(2, arrayValOffset, 0);
  }
  static addFloatVal(builder, floatVal) {
    builder.addFieldFloat64(3, floatVal, 0);
  }
  static addIntVal(builder, intVal) {
    builder.addFieldInt64(4, intVal, BigInt("0"));
  }
  static addStrVal(builder, strValOffset) {
    builder.addFieldOffset(5, strValOffset, 0);
  }
  static addResourceVal(builder, resourceValOffset) {
    builder.addFieldOffset(6, resourceValOffset, 0);
  }
  static addBoolVal(builder, boolVal) {
    builder.addFieldInt8(7, +boolVal, 0);
  }
  static endUnstructuredF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new UnstructuredFT3(
      this.type(),
      this.bb.createObjList(this.mapVal.bind(this), this.mapValLength()),
      this.arrayVal() !== null ? this.arrayVal().unpack() : null,
      this.floatVal(),
      this.intVal(),
      this.strVal(),
      this.resourceVal() !== null ? this.resourceVal().unpack() : null,
      this.boolVal()
    );
  }
  unpackTo(_o) {
    _o.type = this.type();
    _o.mapVal = this.bb.createObjList(this.mapVal.bind(this), this.mapValLength());
    _o.arrayVal = this.arrayVal() !== null ? this.arrayVal().unpack() : null;
    _o.floatVal = this.floatVal();
    _o.intVal = this.intVal();
    _o.strVal = this.strVal();
    _o.resourceVal = this.resourceVal() !== null ? this.resourceVal().unpack() : null;
    _o.boolVal = this.boolVal();
  }
};
var UnstructuredFT3 = class {
  constructor(type = 0 /* UNDEFINED */, mapVal = [], arrayVal = null, floatVal = 0, intVal = BigInt("0"), strVal = null, resourceVal = null, boolVal = false) {
    this.type = type;
    this.mapVal = mapVal;
    this.arrayVal = arrayVal;
    this.floatVal = floatVal;
    this.intVal = intVal;
    this.strVal = strVal;
    this.resourceVal = resourceVal;
    this.boolVal = boolVal;
  }
  pack(builder) {
    const mapVal = UnstructuredF.createMapValVector(builder, builder.createObjectOffsetList(this.mapVal));
    const arrayVal = this.arrayVal !== null ? this.arrayVal.pack(builder) : 0;
    const strVal = this.strVal !== null ? builder.createString(this.strVal) : 0;
    const resourceVal = this.resourceVal !== null ? this.resourceVal.pack(builder) : 0;
    UnstructuredF.startUnstructuredF(builder);
    UnstructuredF.addType(builder, this.type);
    UnstructuredF.addMapVal(builder, mapVal);
    UnstructuredF.addArrayVal(builder, arrayVal);
    UnstructuredF.addFloatVal(builder, this.floatVal);
    UnstructuredF.addIntVal(builder, this.intVal);
    UnstructuredF.addStrVal(builder, strVal);
    UnstructuredF.addResourceVal(builder, resourceVal);
    UnstructuredF.addBoolVal(builder, this.boolVal);
    return UnstructuredF.endUnstructuredF(builder);
  }
};

// src/gen/diamond/engine/data-channel-content-f.ts
var DataChannelContentF = class _DataChannelContentF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDataChannelContentF(bb, obj) {
    return (obj || new _DataChannelContentF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDataChannelContentF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DataChannelContentF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNKNOWN */;
  }
  text(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  json(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  rawData(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new RawDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startDataChannelContentF(builder) {
    builder.startObject(4);
  }
  static addType(builder, type) {
    builder.addFieldInt8(0, type, 0 /* UNKNOWN */);
  }
  static addText(builder, textOffset) {
    builder.addFieldOffset(1, textOffset, 0);
  }
  static addJson(builder, jsonOffset) {
    builder.addFieldOffset(2, jsonOffset, 0);
  }
  static addRawData(builder, rawDataOffset) {
    builder.addFieldOffset(3, rawDataOffset, 0);
  }
  static endDataChannelContentF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new DataChannelContentFT(
      this.type(),
      this.text(),
      this.json() !== null ? this.json().unpack() : null,
      this.rawData() !== null ? this.rawData().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.type = this.type();
    _o.text = this.text();
    _o.json = this.json() !== null ? this.json().unpack() : null;
    _o.rawData = this.rawData() !== null ? this.rawData().unpack() : null;
  }
};
var DataChannelContentFT = class {
  constructor(type = 0 /* UNKNOWN */, text = null, json = null, rawData = null) {
    this.type = type;
    this.text = text;
    this.json = json;
    this.rawData = rawData;
  }
  pack(builder) {
    const text = this.text !== null ? builder.createString(this.text) : 0;
    const json = this.json !== null ? this.json.pack(builder) : 0;
    const rawData = this.rawData !== null ? this.rawData.pack(builder) : 0;
    DataChannelContentF.startDataChannelContentF(builder);
    DataChannelContentF.addType(builder, this.type);
    DataChannelContentF.addText(builder, text);
    DataChannelContentF.addJson(builder, json);
    DataChannelContentF.addRawData(builder, rawData);
    return DataChannelContentF.endDataChannelContentF(builder);
  }
};

// src/gen/diamond/engine/data-channel-receive-response-f.ts
var DataChannelReceiveResponseF = class _DataChannelReceiveResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDataChannelReceiveResponseF(bb, obj) {
    return (obj || new _DataChannelReceiveResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDataChannelReceiveResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DataChannelReceiveResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  content(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new DataChannelContentF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startDataChannelReceiveResponseF(builder) {
    builder.startObject(1);
  }
  static addContent(builder, contentOffset) {
    builder.addFieldOffset(0, contentOffset, 0);
  }
  static endDataChannelReceiveResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createDataChannelReceiveResponseF(builder, contentOffset) {
    _DataChannelReceiveResponseF.startDataChannelReceiveResponseF(builder);
    _DataChannelReceiveResponseF.addContent(builder, contentOffset);
    return _DataChannelReceiveResponseF.endDataChannelReceiveResponseF(builder);
  }
  unpack() {
    return new DataChannelReceiveResponseFT(
      this.content() !== null ? this.content().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.content = this.content() !== null ? this.content().unpack() : null;
  }
};
var DataChannelReceiveResponseFT = class {
  constructor(content = null) {
    this.content = content;
  }
  pack(builder) {
    const content = this.content !== null ? this.content.pack(builder) : 0;
    return DataChannelReceiveResponseF.createDataChannelReceiveResponseF(
      builder,
      content
    );
  }
};

// src/gen/diamond/engine/data-channel-response-f.ts
var DataChannelResponseF = class _DataChannelResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDataChannelResponseF(bb, obj) {
    return (obj || new _DataChannelResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDataChannelResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DataChannelResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  context(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new DataChannelContextF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  error(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  channelSpecificInfo(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  connection(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new DataChannelConnectionResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  receive(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new DataChannelReceiveResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startDataChannelResponseF(builder) {
    builder.startObject(5);
  }
  static addContext(builder, contextOffset) {
    builder.addFieldOffset(0, contextOffset, 0);
  }
  static addError(builder, errorOffset) {
    builder.addFieldOffset(1, errorOffset, 0);
  }
  static addChannelSpecificInfo(builder, channelSpecificInfoOffset) {
    builder.addFieldOffset(2, channelSpecificInfoOffset, 0);
  }
  static addConnection(builder, connectionOffset) {
    builder.addFieldOffset(3, connectionOffset, 0);
  }
  static addReceive(builder, receiveOffset) {
    builder.addFieldOffset(4, receiveOffset, 0);
  }
  static endDataChannelResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new DataChannelResponseFT(
      this.context() !== null ? this.context().unpack() : null,
      this.error(),
      this.channelSpecificInfo() !== null ? this.channelSpecificInfo().unpack() : null,
      this.connection() !== null ? this.connection().unpack() : null,
      this.receive() !== null ? this.receive().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.context = this.context() !== null ? this.context().unpack() : null;
    _o.error = this.error();
    _o.channelSpecificInfo = this.channelSpecificInfo() !== null ? this.channelSpecificInfo().unpack() : null;
    _o.connection = this.connection() !== null ? this.connection().unpack() : null;
    _o.receive = this.receive() !== null ? this.receive().unpack() : null;
  }
};
var DataChannelResponseFT = class {
  constructor(context = null, error = null, channelSpecificInfo = null, connection = null, receive = null) {
    this.context = context;
    this.error = error;
    this.channelSpecificInfo = channelSpecificInfo;
    this.connection = connection;
    this.receive = receive;
  }
  pack(builder) {
    const context = this.context !== null ? this.context.pack(builder) : 0;
    const error = this.error !== null ? builder.createString(this.error) : 0;
    const channelSpecificInfo = this.channelSpecificInfo !== null ? this.channelSpecificInfo.pack(builder) : 0;
    const connection = this.connection !== null ? this.connection.pack(builder) : 0;
    const receive = this.receive !== null ? this.receive.pack(builder) : 0;
    DataChannelResponseF.startDataChannelResponseF(builder);
    DataChannelResponseF.addContext(builder, context);
    DataChannelResponseF.addError(builder, error);
    DataChannelResponseF.addChannelSpecificInfo(builder, channelSpecificInfo);
    DataChannelResponseF.addConnection(builder, connection);
    DataChannelResponseF.addReceive(builder, receive);
    return DataChannelResponseF.endDataChannelResponseF(builder);
  }
};

// src/gen/diamond/engine/data-channel-event-response.ts
var DataChannelEventResponse = class _DataChannelEventResponse {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDataChannelEventResponse(bb, obj) {
    return (obj || new _DataChannelEventResponse()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDataChannelEventResponse(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DataChannelEventResponse()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNKNOWN */;
  }
  second(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new DataChannelResponseF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  secondLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startDataChannelEventResponse(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, first) {
    builder.addFieldInt8(0, first, 0 /* UNKNOWN */);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static createSecondVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startSecondVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endDataChannelEventResponse(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createDataChannelEventResponse(builder, first, secondOffset) {
    _DataChannelEventResponse.startDataChannelEventResponse(builder);
    _DataChannelEventResponse.addFirst(builder, first);
    _DataChannelEventResponse.addSecond(builder, secondOffset);
    return _DataChannelEventResponse.endDataChannelEventResponse(builder);
  }
  unpack() {
    return new DataChannelEventResponseT(
      this.first(),
      this.bb.createObjList(this.second.bind(this), this.secondLength())
    );
  }
  unpackTo(_o) {
    _o.first = this.first();
    _o.second = this.bb.createObjList(this.second.bind(this), this.secondLength());
  }
};
var DataChannelEventResponseT = class {
  constructor(first = 0 /* UNKNOWN */, second = []) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const second = DataChannelEventResponse.createSecondVector(builder, builder.createObjectOffsetList(this.second));
    return DataChannelEventResponse.createDataChannelEventResponse(
      builder,
      this.first,
      second
    );
  }
};

// src/gen/diamond/engine/map-data-channel-event-response.ts
var MapDataChannelEventResponse = class _MapDataChannelEventResponse {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapDataChannelEventResponse(bb, obj) {
    return (obj || new _MapDataChannelEventResponse()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapDataChannelEventResponse(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapDataChannelEventResponse()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new DataChannelEventResponse()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapDataChannelEventResponse(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapDataChannelEventResponse(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapDataChannelEventResponse(builder, valueOffset) {
    _MapDataChannelEventResponse.startMapDataChannelEventResponse(builder);
    _MapDataChannelEventResponse.addValue(builder, valueOffset);
    return _MapDataChannelEventResponse.endMapDataChannelEventResponse(builder);
  }
  unpack() {
    return new MapDataChannelEventResponseT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapDataChannelEventResponseT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapDataChannelEventResponse.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapDataChannelEventResponse.createMapDataChannelEventResponse(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/data-channel-connection-event-response.ts
var DataChannelConnectionEventResponse = class _DataChannelConnectionEventResponse {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDataChannelConnectionEventResponse(bb, obj) {
    return (obj || new _DataChannelConnectionEventResponse()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDataChannelConnectionEventResponse(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DataChannelConnectionEventResponse()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new MapDataChannelEventResponse()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startDataChannelConnectionEventResponse(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, firstOffset) {
    builder.addFieldOffset(0, firstOffset, 0);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endDataChannelConnectionEventResponse(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new DataChannelConnectionEventResponseT(
      this.first() !== null ? this.first().unpack() : null,
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first() !== null ? this.first().unpack() : null;
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var DataChannelConnectionEventResponseT = class {
  constructor(first = null, second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const first = this.first !== null ? this.first.pack(builder) : 0;
    const second = this.second !== null ? this.second.pack(builder) : 0;
    DataChannelConnectionEventResponse.startDataChannelConnectionEventResponse(builder);
    DataChannelConnectionEventResponse.addFirst(builder, first);
    DataChannelConnectionEventResponse.addSecond(builder, second);
    return DataChannelConnectionEventResponse.endDataChannelConnectionEventResponse(builder);
  }
};

// src/gen/diamond/engine/map-data-channel-connection-event-response.ts
var MapDataChannelConnectionEventResponse = class _MapDataChannelConnectionEventResponse {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapDataChannelConnectionEventResponse(bb, obj) {
    return (obj || new _MapDataChannelConnectionEventResponse()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapDataChannelConnectionEventResponse(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapDataChannelConnectionEventResponse()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new DataChannelConnectionEventResponse()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapDataChannelConnectionEventResponse(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapDataChannelConnectionEventResponse(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapDataChannelConnectionEventResponse(builder, valueOffset) {
    _MapDataChannelConnectionEventResponse.startMapDataChannelConnectionEventResponse(builder);
    _MapDataChannelConnectionEventResponse.addValue(builder, valueOffset);
    return _MapDataChannelConnectionEventResponse.endMapDataChannelConnectionEventResponse(builder);
  }
  unpack() {
    return new MapDataChannelConnectionEventResponseT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapDataChannelConnectionEventResponseT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapDataChannelConnectionEventResponse.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapDataChannelConnectionEventResponse.createMapDataChannelConnectionEventResponse(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/optional-float.ts
var OptionalFloat = class _OptionalFloat {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsOptionalFloat(bb, obj) {
    return (obj || new _OptionalFloat()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsOptionalFloat(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _OptionalFloat()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  hasValue() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  value() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  static startOptionalFloat(builder) {
    builder.startObject(2);
  }
  static addHasValue(builder, hasValue) {
    builder.addFieldInt8(0, +hasValue, 0);
  }
  static addValue(builder, value) {
    builder.addFieldFloat64(1, value, 0);
  }
  static endOptionalFloat(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createOptionalFloat(builder, hasValue, value) {
    _OptionalFloat.startOptionalFloat(builder);
    _OptionalFloat.addHasValue(builder, hasValue);
    _OptionalFloat.addValue(builder, value);
    return _OptionalFloat.endOptionalFloat(builder);
  }
  unpack() {
    return new OptionalFloatT(
      this.hasValue(),
      this.value()
    );
  }
  unpackTo(_o) {
    _o.hasValue = this.hasValue();
    _o.value = this.value();
  }
};
var OptionalFloatT = class {
  constructor(hasValue = false, value = 0) {
    this.hasValue = hasValue;
    this.value = value;
  }
  pack(builder) {
    return OptionalFloat.createOptionalFloat(
      builder,
      this.hasValue,
      this.value
    );
  }
};

// src/gen/diamond/engine/audio-metering-info-f.ts
var AudioMeteringInfoF = class _AudioMeteringInfoF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsAudioMeteringInfoF(bb, obj) {
    return (obj || new _AudioMeteringInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsAudioMeteringInfoF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _AudioMeteringInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  peakPowerLevel(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new OptionalFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  averagePowerLevel(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new OptionalFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  fftData(index) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat32(this.bb.__vector(this.bb_pos + offset) + index * 4) : 0;
  }
  fftDataLength() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  fftDataArray() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? new Float32Array(this.bb.bytes().buffer, this.bb.bytes().byteOffset + this.bb.__vector(this.bb_pos + offset), this.bb.__vector_len(this.bb_pos + offset)) : null;
  }
  static startAudioMeteringInfoF(builder) {
    builder.startObject(3);
  }
  static addPeakPowerLevel(builder, peakPowerLevelOffset) {
    builder.addFieldOffset(0, peakPowerLevelOffset, 0);
  }
  static addAveragePowerLevel(builder, averagePowerLevelOffset) {
    builder.addFieldOffset(1, averagePowerLevelOffset, 0);
  }
  static addFftData(builder, fftDataOffset) {
    builder.addFieldOffset(2, fftDataOffset, 0);
  }
  static createFftDataVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addFloat32(data[i]);
    }
    return builder.endVector();
  }
  static startFftDataVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endAudioMeteringInfoF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new AudioMeteringInfoFT(
      this.peakPowerLevel() !== null ? this.peakPowerLevel().unpack() : null,
      this.averagePowerLevel() !== null ? this.averagePowerLevel().unpack() : null,
      this.bb.createScalarList(this.fftData.bind(this), this.fftDataLength())
    );
  }
  unpackTo(_o) {
    _o.peakPowerLevel = this.peakPowerLevel() !== null ? this.peakPowerLevel().unpack() : null;
    _o.averagePowerLevel = this.averagePowerLevel() !== null ? this.averagePowerLevel().unpack() : null;
    _o.fftData = this.bb.createScalarList(this.fftData.bind(this), this.fftDataLength());
  }
};
var AudioMeteringInfoFT = class {
  constructor(peakPowerLevel = null, averagePowerLevel = null, fftData = []) {
    this.peakPowerLevel = peakPowerLevel;
    this.averagePowerLevel = averagePowerLevel;
    this.fftData = fftData;
  }
  pack(builder) {
    const peakPowerLevel = this.peakPowerLevel !== null ? this.peakPowerLevel.pack(builder) : 0;
    const averagePowerLevel = this.averagePowerLevel !== null ? this.averagePowerLevel.pack(builder) : 0;
    const fftData = AudioMeteringInfoF.createFftDataVector(builder, this.fftData);
    AudioMeteringInfoF.startAudioMeteringInfoF(builder);
    AudioMeteringInfoF.addPeakPowerLevel(builder, peakPowerLevel);
    AudioMeteringInfoF.addAveragePowerLevel(builder, averagePowerLevel);
    AudioMeteringInfoF.addFftData(builder, fftData);
    return AudioMeteringInfoF.endAudioMeteringInfoF(builder);
  }
};

// src/gen/diamond/engine/patch-index-path-audio-metering-info.ts
var PatchIndexPathAudioMeteringInfo = class _PatchIndexPathAudioMeteringInfo {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPatchIndexPathAudioMeteringInfo(bb, obj) {
    return (obj || new _PatchIndexPathAudioMeteringInfo()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPatchIndexPathAudioMeteringInfo(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PatchIndexPathAudioMeteringInfo()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new AudioMeteringInfoF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startPatchIndexPathAudioMeteringInfo(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, firstOffset) {
    builder.addFieldOffset(0, firstOffset, 0);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endPatchIndexPathAudioMeteringInfo(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new PatchIndexPathAudioMeteringInfoT(
      this.first() !== null ? this.first().unpack() : null,
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first() !== null ? this.first().unpack() : null;
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var PatchIndexPathAudioMeteringInfoT = class {
  constructor(first = null, second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const first = this.first !== null ? this.first.pack(builder) : 0;
    const second = this.second !== null ? this.second.pack(builder) : 0;
    PatchIndexPathAudioMeteringInfo.startPatchIndexPathAudioMeteringInfo(builder);
    PatchIndexPathAudioMeteringInfo.addFirst(builder, first);
    PatchIndexPathAudioMeteringInfo.addSecond(builder, second);
    return PatchIndexPathAudioMeteringInfo.endPatchIndexPathAudioMeteringInfo(builder);
  }
};

// src/gen/diamond/engine/map-patch-index-path-audio-metering-info.ts
var MapPatchIndexPathAudioMeteringInfo = class _MapPatchIndexPathAudioMeteringInfo {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapPatchIndexPathAudioMeteringInfo(bb, obj) {
    return (obj || new _MapPatchIndexPathAudioMeteringInfo()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapPatchIndexPathAudioMeteringInfo(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapPatchIndexPathAudioMeteringInfo()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathAudioMeteringInfo()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapPatchIndexPathAudioMeteringInfo(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapPatchIndexPathAudioMeteringInfo(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapPatchIndexPathAudioMeteringInfo(builder, valueOffset) {
    _MapPatchIndexPathAudioMeteringInfo.startMapPatchIndexPathAudioMeteringInfo(builder);
    _MapPatchIndexPathAudioMeteringInfo.addValue(builder, valueOffset);
    return _MapPatchIndexPathAudioMeteringInfo.endMapPatchIndexPathAudioMeteringInfo(builder);
  }
  unpack() {
    return new MapPatchIndexPathAudioMeteringInfoT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapPatchIndexPathAudioMeteringInfoT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapPatchIndexPathAudioMeteringInfo.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapPatchIndexPathAudioMeteringInfo.createMapPatchIndexPathAudioMeteringInfo(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/audio-streaming-format-f.ts
var AudioStreamingFormatF = class _AudioStreamingFormatF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsAudioStreamingFormatF(bb, obj) {
    return (obj || new _AudioStreamingFormatF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsAudioStreamingFormatF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _AudioStreamingFormatF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  sampleType(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  channels() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  sampleRate() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  static startAudioStreamingFormatF(builder) {
    builder.startObject(3);
  }
  static addSampleType(builder, sampleTypeOffset) {
    builder.addFieldOffset(0, sampleTypeOffset, 0);
  }
  static addChannels(builder, channels) {
    builder.addFieldInt64(1, channels, BigInt("0"));
  }
  static addSampleRate(builder, sampleRate) {
    builder.addFieldFloat64(2, sampleRate, 0);
  }
  static endAudioStreamingFormatF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createAudioStreamingFormatF(builder, sampleTypeOffset, channels, sampleRate) {
    _AudioStreamingFormatF.startAudioStreamingFormatF(builder);
    _AudioStreamingFormatF.addSampleType(builder, sampleTypeOffset);
    _AudioStreamingFormatF.addChannels(builder, channels);
    _AudioStreamingFormatF.addSampleRate(builder, sampleRate);
    return _AudioStreamingFormatF.endAudioStreamingFormatF(builder);
  }
  unpack() {
    return new AudioStreamingFormatFT(
      this.sampleType(),
      this.channels(),
      this.sampleRate()
    );
  }
  unpackTo(_o) {
    _o.sampleType = this.sampleType();
    _o.channels = this.channels();
    _o.sampleRate = this.sampleRate();
  }
};
var AudioStreamingFormatFT = class {
  constructor(sampleType = null, channels = BigInt("0"), sampleRate = 0) {
    this.sampleType = sampleType;
    this.channels = channels;
    this.sampleRate = sampleRate;
  }
  pack(builder) {
    const sampleType = this.sampleType !== null ? builder.createString(this.sampleType) : 0;
    return AudioStreamingFormatF.createAudioStreamingFormatF(
      builder,
      sampleType,
      this.channels,
      this.sampleRate
    );
  }
};

// src/gen/diamond/engine/audio-streaming-info-f.ts
var AudioStreamingInfoF = class _AudioStreamingInfoF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsAudioStreamingInfoF(bb, obj) {
    return (obj || new _AudioStreamingInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsAudioStreamingInfoF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _AudioStreamingInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  format(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new AudioStreamingFormatF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  rawData(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new RawDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startAudioStreamingInfoF(builder) {
    builder.startObject(2);
  }
  static addFormat(builder, formatOffset) {
    builder.addFieldOffset(0, formatOffset, 0);
  }
  static addRawData(builder, rawDataOffset) {
    builder.addFieldOffset(1, rawDataOffset, 0);
  }
  static endAudioStreamingInfoF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new AudioStreamingInfoFT(
      this.format() !== null ? this.format().unpack() : null,
      this.rawData() !== null ? this.rawData().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.format = this.format() !== null ? this.format().unpack() : null;
    _o.rawData = this.rawData() !== null ? this.rawData().unpack() : null;
  }
};
var AudioStreamingInfoFT = class {
  constructor(format = null, rawData = null) {
    this.format = format;
    this.rawData = rawData;
  }
  pack(builder) {
    const format = this.format !== null ? this.format.pack(builder) : 0;
    const rawData = this.rawData !== null ? this.rawData.pack(builder) : 0;
    AudioStreamingInfoF.startAudioStreamingInfoF(builder);
    AudioStreamingInfoF.addFormat(builder, format);
    AudioStreamingInfoF.addRawData(builder, rawData);
    return AudioStreamingInfoF.endAudioStreamingInfoF(builder);
  }
};

// src/gen/diamond/engine/patch-index-path-audio-streaming-info.ts
var PatchIndexPathAudioStreamingInfo = class _PatchIndexPathAudioStreamingInfo {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPatchIndexPathAudioStreamingInfo(bb, obj) {
    return (obj || new _PatchIndexPathAudioStreamingInfo()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPatchIndexPathAudioStreamingInfo(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PatchIndexPathAudioStreamingInfo()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new AudioStreamingInfoF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startPatchIndexPathAudioStreamingInfo(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, firstOffset) {
    builder.addFieldOffset(0, firstOffset, 0);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endPatchIndexPathAudioStreamingInfo(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new PatchIndexPathAudioStreamingInfoT(
      this.first() !== null ? this.first().unpack() : null,
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first() !== null ? this.first().unpack() : null;
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var PatchIndexPathAudioStreamingInfoT = class {
  constructor(first = null, second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const first = this.first !== null ? this.first.pack(builder) : 0;
    const second = this.second !== null ? this.second.pack(builder) : 0;
    PatchIndexPathAudioStreamingInfo.startPatchIndexPathAudioStreamingInfo(builder);
    PatchIndexPathAudioStreamingInfo.addFirst(builder, first);
    PatchIndexPathAudioStreamingInfo.addSecond(builder, second);
    return PatchIndexPathAudioStreamingInfo.endPatchIndexPathAudioStreamingInfo(builder);
  }
};

// src/gen/diamond/engine/map-patch-index-path-audio-streaming-info.ts
var MapPatchIndexPathAudioStreamingInfo = class _MapPatchIndexPathAudioStreamingInfo {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapPatchIndexPathAudioStreamingInfo(bb, obj) {
    return (obj || new _MapPatchIndexPathAudioStreamingInfo()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapPatchIndexPathAudioStreamingInfo(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapPatchIndexPathAudioStreamingInfo()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathAudioStreamingInfo()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapPatchIndexPathAudioStreamingInfo(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapPatchIndexPathAudioStreamingInfo(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapPatchIndexPathAudioStreamingInfo(builder, valueOffset) {
    _MapPatchIndexPathAudioStreamingInfo.startMapPatchIndexPathAudioStreamingInfo(builder);
    _MapPatchIndexPathAudioStreamingInfo.addValue(builder, valueOffset);
    return _MapPatchIndexPathAudioStreamingInfo.endMapPatchIndexPathAudioStreamingInfo(builder);
  }
  unpack() {
    return new MapPatchIndexPathAudioStreamingInfoT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapPatchIndexPathAudioStreamingInfoT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapPatchIndexPathAudioStreamingInfo.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapPatchIndexPathAudioStreamingInfo.createMapPatchIndexPathAudioStreamingInfo(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/hand-joint-f.ts
var HandJointF = class _HandJointF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsHandJointF(bb, obj) {
    return (obj || new _HandJointF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsHandJointF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _HandJointF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  position(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  static startHandJointF(builder) {
    builder.startObject(1);
  }
  static addPosition(builder, positionOffset) {
    builder.addFieldStruct(0, positionOffset, 0);
  }
  static endHandJointF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createHandJointF(builder, positionOffset) {
    _HandJointF.startHandJointF(builder);
    _HandJointF.addPosition(builder, positionOffset);
    return _HandJointF.endHandJointF(builder);
  }
  unpack() {
    return new HandJointFT(
      this.position() !== null ? this.position().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.position = this.position() !== null ? this.position().unpack() : null;
  }
};
var HandJointFT = class {
  constructor(position = null) {
    this.position = position;
  }
  pack(builder) {
    return HandJointF.createHandJointF(
      builder,
      this.position !== null ? this.position.pack(builder) : 0
    );
  }
};

// src/gen/diamond/engine/hand-joint-group-f.ts
var HandJointGroupF = class _HandJointGroupF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsHandJointGroupF(bb, obj) {
    return (obj || new _HandJointGroupF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsHandJointGroupF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _HandJointGroupF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  tip(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new HandJointF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  dip(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new HandJointF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  pip(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new HandJointF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  mcp(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new HandJointF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startHandJointGroupF(builder) {
    builder.startObject(4);
  }
  static addTip(builder, tipOffset) {
    builder.addFieldOffset(0, tipOffset, 0);
  }
  static addDip(builder, dipOffset) {
    builder.addFieldOffset(1, dipOffset, 0);
  }
  static addPip(builder, pipOffset) {
    builder.addFieldOffset(2, pipOffset, 0);
  }
  static addMcp(builder, mcpOffset) {
    builder.addFieldOffset(3, mcpOffset, 0);
  }
  static endHandJointGroupF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new HandJointGroupFT(
      this.tip() !== null ? this.tip().unpack() : null,
      this.dip() !== null ? this.dip().unpack() : null,
      this.pip() !== null ? this.pip().unpack() : null,
      this.mcp() !== null ? this.mcp().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.tip = this.tip() !== null ? this.tip().unpack() : null;
    _o.dip = this.dip() !== null ? this.dip().unpack() : null;
    _o.pip = this.pip() !== null ? this.pip().unpack() : null;
    _o.mcp = this.mcp() !== null ? this.mcp().unpack() : null;
  }
};
var HandJointGroupFT = class {
  constructor(tip = null, dip = null, pip = null, mcp = null) {
    this.tip = tip;
    this.dip = dip;
    this.pip = pip;
    this.mcp = mcp;
  }
  pack(builder) {
    const tip = this.tip !== null ? this.tip.pack(builder) : 0;
    const dip = this.dip !== null ? this.dip.pack(builder) : 0;
    const pip = this.pip !== null ? this.pip.pack(builder) : 0;
    const mcp = this.mcp !== null ? this.mcp.pack(builder) : 0;
    HandJointGroupF.startHandJointGroupF(builder);
    HandJointGroupF.addTip(builder, tip);
    HandJointGroupF.addDip(builder, dip);
    HandJointGroupF.addPip(builder, pip);
    HandJointGroupF.addMcp(builder, mcp);
    return HandJointGroupF.endHandJointGroupF(builder);
  }
};

// src/gen/diamond/engine/detected-hand-f.ts
var DetectedHandF = class _DetectedHandF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDetectedHandF(bb, obj) {
    return (obj || new _DetectedHandF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDetectedHandF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DetectedHandF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  chirality() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* Unknown */;
  }
  imageSize(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  wrist(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new HandJointF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  thumb(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new HandJointGroupF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  index(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new HandJointGroupF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  middle(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new HandJointGroupF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  ring(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new HandJointGroupF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  little(obj) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? (obj || new HandJointGroupF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startDetectedHandF(builder) {
    builder.startObject(8);
  }
  static addChirality(builder, chirality) {
    builder.addFieldInt8(0, chirality, 0 /* Unknown */);
  }
  static addImageSize(builder, imageSizeOffset) {
    builder.addFieldStruct(1, imageSizeOffset, 0);
  }
  static addWrist(builder, wristOffset) {
    builder.addFieldOffset(2, wristOffset, 0);
  }
  static addThumb(builder, thumbOffset) {
    builder.addFieldOffset(3, thumbOffset, 0);
  }
  static addIndex(builder, indexOffset) {
    builder.addFieldOffset(4, indexOffset, 0);
  }
  static addMiddle(builder, middleOffset) {
    builder.addFieldOffset(5, middleOffset, 0);
  }
  static addRing(builder, ringOffset) {
    builder.addFieldOffset(6, ringOffset, 0);
  }
  static addLittle(builder, littleOffset) {
    builder.addFieldOffset(7, littleOffset, 0);
  }
  static endDetectedHandF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new DetectedHandFT(
      this.chirality(),
      this.imageSize() !== null ? this.imageSize().unpack() : null,
      this.wrist() !== null ? this.wrist().unpack() : null,
      this.thumb() !== null ? this.thumb().unpack() : null,
      this.index() !== null ? this.index().unpack() : null,
      this.middle() !== null ? this.middle().unpack() : null,
      this.ring() !== null ? this.ring().unpack() : null,
      this.little() !== null ? this.little().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.chirality = this.chirality();
    _o.imageSize = this.imageSize() !== null ? this.imageSize().unpack() : null;
    _o.wrist = this.wrist() !== null ? this.wrist().unpack() : null;
    _o.thumb = this.thumb() !== null ? this.thumb().unpack() : null;
    _o.index = this.index() !== null ? this.index().unpack() : null;
    _o.middle = this.middle() !== null ? this.middle().unpack() : null;
    _o.ring = this.ring() !== null ? this.ring().unpack() : null;
    _o.little = this.little() !== null ? this.little().unpack() : null;
  }
};
var DetectedHandFT = class {
  constructor(chirality = 0 /* Unknown */, imageSize = null, wrist = null, thumb = null, index = null, middle = null, ring = null, little = null) {
    this.chirality = chirality;
    this.imageSize = imageSize;
    this.wrist = wrist;
    this.thumb = thumb;
    this.index = index;
    this.middle = middle;
    this.ring = ring;
    this.little = little;
  }
  pack(builder) {
    const wrist = this.wrist !== null ? this.wrist.pack(builder) : 0;
    const thumb = this.thumb !== null ? this.thumb.pack(builder) : 0;
    const index = this.index !== null ? this.index.pack(builder) : 0;
    const middle = this.middle !== null ? this.middle.pack(builder) : 0;
    const ring = this.ring !== null ? this.ring.pack(builder) : 0;
    const little = this.little !== null ? this.little.pack(builder) : 0;
    DetectedHandF.startDetectedHandF(builder);
    DetectedHandF.addChirality(builder, this.chirality);
    DetectedHandF.addImageSize(builder, this.imageSize !== null ? this.imageSize.pack(builder) : 0);
    DetectedHandF.addWrist(builder, wrist);
    DetectedHandF.addThumb(builder, thumb);
    DetectedHandF.addIndex(builder, index);
    DetectedHandF.addMiddle(builder, middle);
    DetectedHandF.addRing(builder, ring);
    DetectedHandF.addLittle(builder, little);
    return DetectedHandF.endDetectedHandF(builder);
  }
};

// src/gen/diamond/engine/face-f.ts
var FaceF = class _FaceF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsFaceF(bb, obj) {
    return (obj || new _FaceF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsFaceF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _FaceF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  identifier() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  imageSize(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  facePosition(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  faceSize(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  faceAngle(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new OptionalFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  leftEyePosition(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  rightEyePosition(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  mouthPosition(obj) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  static startFaceF(builder) {
    builder.startObject(8);
  }
  static addIdentifier(builder, identifier) {
    builder.addFieldInt64(0, identifier, BigInt("0"));
  }
  static addImageSize(builder, imageSizeOffset) {
    builder.addFieldStruct(1, imageSizeOffset, 0);
  }
  static addFacePosition(builder, facePositionOffset) {
    builder.addFieldStruct(2, facePositionOffset, 0);
  }
  static addFaceSize(builder, faceSizeOffset) {
    builder.addFieldStruct(3, faceSizeOffset, 0);
  }
  static addFaceAngle(builder, faceAngleOffset) {
    builder.addFieldOffset(4, faceAngleOffset, 0);
  }
  static addLeftEyePosition(builder, leftEyePositionOffset) {
    builder.addFieldStruct(5, leftEyePositionOffset, 0);
  }
  static addRightEyePosition(builder, rightEyePositionOffset) {
    builder.addFieldStruct(6, rightEyePositionOffset, 0);
  }
  static addMouthPosition(builder, mouthPositionOffset) {
    builder.addFieldStruct(7, mouthPositionOffset, 0);
  }
  static endFaceF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new FaceFT(
      this.identifier(),
      this.imageSize() !== null ? this.imageSize().unpack() : null,
      this.facePosition() !== null ? this.facePosition().unpack() : null,
      this.faceSize() !== null ? this.faceSize().unpack() : null,
      this.faceAngle() !== null ? this.faceAngle().unpack() : null,
      this.leftEyePosition() !== null ? this.leftEyePosition().unpack() : null,
      this.rightEyePosition() !== null ? this.rightEyePosition().unpack() : null,
      this.mouthPosition() !== null ? this.mouthPosition().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.identifier = this.identifier();
    _o.imageSize = this.imageSize() !== null ? this.imageSize().unpack() : null;
    _o.facePosition = this.facePosition() !== null ? this.facePosition().unpack() : null;
    _o.faceSize = this.faceSize() !== null ? this.faceSize().unpack() : null;
    _o.faceAngle = this.faceAngle() !== null ? this.faceAngle().unpack() : null;
    _o.leftEyePosition = this.leftEyePosition() !== null ? this.leftEyePosition().unpack() : null;
    _o.rightEyePosition = this.rightEyePosition() !== null ? this.rightEyePosition().unpack() : null;
    _o.mouthPosition = this.mouthPosition() !== null ? this.mouthPosition().unpack() : null;
  }
};
var FaceFT = class {
  constructor(identifier = BigInt("0"), imageSize = null, facePosition = null, faceSize = null, faceAngle = null, leftEyePosition = null, rightEyePosition = null, mouthPosition = null) {
    this.identifier = identifier;
    this.imageSize = imageSize;
    this.facePosition = facePosition;
    this.faceSize = faceSize;
    this.faceAngle = faceAngle;
    this.leftEyePosition = leftEyePosition;
    this.rightEyePosition = rightEyePosition;
    this.mouthPosition = mouthPosition;
  }
  pack(builder) {
    const faceAngle = this.faceAngle !== null ? this.faceAngle.pack(builder) : 0;
    FaceF.startFaceF(builder);
    FaceF.addIdentifier(builder, this.identifier);
    FaceF.addImageSize(builder, this.imageSize !== null ? this.imageSize.pack(builder) : 0);
    FaceF.addFacePosition(builder, this.facePosition !== null ? this.facePosition.pack(builder) : 0);
    FaceF.addFaceSize(builder, this.faceSize !== null ? this.faceSize.pack(builder) : 0);
    FaceF.addFaceAngle(builder, faceAngle);
    FaceF.addLeftEyePosition(builder, this.leftEyePosition !== null ? this.leftEyePosition.pack(builder) : 0);
    FaceF.addRightEyePosition(builder, this.rightEyePosition !== null ? this.rightEyePosition.pack(builder) : 0);
    FaceF.addMouthPosition(builder, this.mouthPosition !== null ? this.mouthPosition.pack(builder) : 0);
    return FaceF.endFaceF(builder);
  }
};

// src/gen/diamond/engine/float-vec4f.ts
var FloatVec4F = class {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  x() {
    return this.bb.readFloat64(this.bb_pos);
  }
  y() {
    return this.bb.readFloat64(this.bb_pos + 8);
  }
  z() {
    return this.bb.readFloat64(this.bb_pos + 16);
  }
  w() {
    return this.bb.readFloat64(this.bb_pos + 24);
  }
  static sizeOf() {
    return 32;
  }
  static createFloatVec4F(builder, x, y, z, w) {
    builder.prep(8, 32);
    builder.writeFloat64(w);
    builder.writeFloat64(z);
    builder.writeFloat64(y);
    builder.writeFloat64(x);
    return builder.offset();
  }
  unpack() {
    return new FloatVec4FT(
      this.x(),
      this.y(),
      this.z(),
      this.w()
    );
  }
  unpackTo(_o) {
    _o.x = this.x();
    _o.y = this.y();
    _o.z = this.z();
    _o.w = this.w();
  }
};
var FloatVec4FT = class {
  constructor(x = 0, y = 0, z = 0, w = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
  }
  pack(builder) {
    return FloatVec4F.createFloatVec4F(
      builder,
      this.x,
      this.y,
      this.z,
      this.w
    );
  }
};

// src/gen/diamond/engine/detected-object-f.ts
var DetectedObjectF = class _DetectedObjectF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDetectedObjectF(bb, obj) {
    return (obj || new _DetectedObjectF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDetectedObjectF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DetectedObjectF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  identifier() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  label(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  boundingBox(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new FloatVec4F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  static startDetectedObjectF(builder) {
    builder.startObject(3);
  }
  static addIdentifier(builder, identifier) {
    builder.addFieldInt64(0, identifier, BigInt("0"));
  }
  static addLabel(builder, labelOffset) {
    builder.addFieldOffset(1, labelOffset, 0);
  }
  static addBoundingBox(builder, boundingBoxOffset) {
    builder.addFieldStruct(2, boundingBoxOffset, 0);
  }
  static endDetectedObjectF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new DetectedObjectFT(
      this.identifier(),
      this.label(),
      this.boundingBox() !== null ? this.boundingBox().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.identifier = this.identifier();
    _o.label = this.label();
    _o.boundingBox = this.boundingBox() !== null ? this.boundingBox().unpack() : null;
  }
};
var DetectedObjectFT = class {
  constructor(identifier = BigInt("0"), label = null, boundingBox = null) {
    this.identifier = identifier;
    this.label = label;
    this.boundingBox = boundingBox;
  }
  pack(builder) {
    const label = this.label !== null ? builder.createString(this.label) : 0;
    DetectedObjectF.startDetectedObjectF(builder);
    DetectedObjectF.addIdentifier(builder, this.identifier);
    DetectedObjectF.addLabel(builder, label);
    DetectedObjectF.addBoundingBox(builder, this.boundingBox !== null ? this.boundingBox.pack(builder) : 0);
    return DetectedObjectF.endDetectedObjectF(builder);
  }
};

// src/gen/diamond/engine/object-feature-f.ts
var ObjectFeatureF = class _ObjectFeatureF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsObjectFeatureF(bb, obj) {
    return (obj || new _ObjectFeatureF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsObjectFeatureF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _ObjectFeatureF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  imageSize(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  detectedObjects(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new DetectedObjectF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  detectedObjectsLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  error(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  static startObjectFeatureF(builder) {
    builder.startObject(3);
  }
  static addImageSize(builder, imageSizeOffset) {
    builder.addFieldStruct(0, imageSizeOffset, 0);
  }
  static addDetectedObjects(builder, detectedObjectsOffset) {
    builder.addFieldOffset(1, detectedObjectsOffset, 0);
  }
  static createDetectedObjectsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startDetectedObjectsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addError(builder, errorOffset) {
    builder.addFieldOffset(2, errorOffset, 0);
  }
  static endObjectFeatureF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createObjectFeatureF(builder, imageSizeOffset, detectedObjectsOffset, errorOffset) {
    _ObjectFeatureF.startObjectFeatureF(builder);
    _ObjectFeatureF.addImageSize(builder, imageSizeOffset);
    _ObjectFeatureF.addDetectedObjects(builder, detectedObjectsOffset);
    _ObjectFeatureF.addError(builder, errorOffset);
    return _ObjectFeatureF.endObjectFeatureF(builder);
  }
  unpack() {
    return new ObjectFeatureFT(
      this.imageSize() !== null ? this.imageSize().unpack() : null,
      this.bb.createObjList(this.detectedObjects.bind(this), this.detectedObjectsLength()),
      this.error()
    );
  }
  unpackTo(_o) {
    _o.imageSize = this.imageSize() !== null ? this.imageSize().unpack() : null;
    _o.detectedObjects = this.bb.createObjList(this.detectedObjects.bind(this), this.detectedObjectsLength());
    _o.error = this.error();
  }
};
var ObjectFeatureFT = class {
  constructor(imageSize = null, detectedObjects = [], error = null) {
    this.imageSize = imageSize;
    this.detectedObjects = detectedObjects;
    this.error = error;
  }
  pack(builder) {
    const detectedObjects = ObjectFeatureF.createDetectedObjectsVector(builder, builder.createObjectOffsetList(this.detectedObjects));
    const error = this.error !== null ? builder.createString(this.error) : 0;
    return ObjectFeatureF.createObjectFeatureF(
      builder,
      this.imageSize !== null ? this.imageSize.pack(builder) : 0,
      detectedObjects,
      error
    );
  }
};

// src/gen/diamond/engine/qrcode-feature-f.ts
var QRCodeFeatureF = class _QRCodeFeatureF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsQRCodeFeatureF(bb, obj) {
    return (obj || new _QRCodeFeatureF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsQRCodeFeatureF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _QRCodeFeatureF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  message(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  imageSize(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  topLeft(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  topRight(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  bottomLeft(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  bottomRight(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  static startQRCodeFeatureF(builder) {
    builder.startObject(6);
  }
  static addMessage(builder, messageOffset) {
    builder.addFieldOffset(0, messageOffset, 0);
  }
  static addImageSize(builder, imageSizeOffset) {
    builder.addFieldStruct(1, imageSizeOffset, 0);
  }
  static addTopLeft(builder, topLeftOffset) {
    builder.addFieldStruct(2, topLeftOffset, 0);
  }
  static addTopRight(builder, topRightOffset) {
    builder.addFieldStruct(3, topRightOffset, 0);
  }
  static addBottomLeft(builder, bottomLeftOffset) {
    builder.addFieldStruct(4, bottomLeftOffset, 0);
  }
  static addBottomRight(builder, bottomRightOffset) {
    builder.addFieldStruct(5, bottomRightOffset, 0);
  }
  static endQRCodeFeatureF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new QRCodeFeatureFT(
      this.message(),
      this.imageSize() !== null ? this.imageSize().unpack() : null,
      this.topLeft() !== null ? this.topLeft().unpack() : null,
      this.topRight() !== null ? this.topRight().unpack() : null,
      this.bottomLeft() !== null ? this.bottomLeft().unpack() : null,
      this.bottomRight() !== null ? this.bottomRight().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.message = this.message();
    _o.imageSize = this.imageSize() !== null ? this.imageSize().unpack() : null;
    _o.topLeft = this.topLeft() !== null ? this.topLeft().unpack() : null;
    _o.topRight = this.topRight() !== null ? this.topRight().unpack() : null;
    _o.bottomLeft = this.bottomLeft() !== null ? this.bottomLeft().unpack() : null;
    _o.bottomRight = this.bottomRight() !== null ? this.bottomRight().unpack() : null;
  }
};
var QRCodeFeatureFT = class {
  constructor(message = null, imageSize = null, topLeft = null, topRight = null, bottomLeft = null, bottomRight = null) {
    this.message = message;
    this.imageSize = imageSize;
    this.topLeft = topLeft;
    this.topRight = topRight;
    this.bottomLeft = bottomLeft;
    this.bottomRight = bottomRight;
  }
  pack(builder) {
    const message = this.message !== null ? builder.createString(this.message) : 0;
    QRCodeFeatureF.startQRCodeFeatureF(builder);
    QRCodeFeatureF.addMessage(builder, message);
    QRCodeFeatureF.addImageSize(builder, this.imageSize !== null ? this.imageSize.pack(builder) : 0);
    QRCodeFeatureF.addTopLeft(builder, this.topLeft !== null ? this.topLeft.pack(builder) : 0);
    QRCodeFeatureF.addTopRight(builder, this.topRight !== null ? this.topRight.pack(builder) : 0);
    QRCodeFeatureF.addBottomLeft(builder, this.bottomLeft !== null ? this.bottomLeft.pack(builder) : 0);
    QRCodeFeatureF.addBottomRight(builder, this.bottomRight !== null ? this.bottomRight.pack(builder) : 0);
    return QRCodeFeatureF.endQRCodeFeatureF(builder);
  }
};

// src/gen/diamond/engine/saliency-info-f.ts
var SaliencyInfoF = class _SaliencyInfoF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsSaliencyInfoF(bb, obj) {
    return (obj || new _SaliencyInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsSaliencyInfoF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _SaliencyInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  identifier() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  region(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new FloatVec4F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  payload(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  static startSaliencyInfoF(builder) {
    builder.startObject(3);
  }
  static addIdentifier(builder, identifier) {
    builder.addFieldInt64(0, identifier, BigInt("0"));
  }
  static addRegion(builder, regionOffset) {
    builder.addFieldStruct(1, regionOffset, 0);
  }
  static addPayload(builder, payloadOffset) {
    builder.addFieldOffset(2, payloadOffset, 0);
  }
  static endSaliencyInfoF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new SaliencyInfoFT(
      this.identifier(),
      this.region() !== null ? this.region().unpack() : null,
      this.payload()
    );
  }
  unpackTo(_o) {
    _o.identifier = this.identifier();
    _o.region = this.region() !== null ? this.region().unpack() : null;
    _o.payload = this.payload();
  }
};
var SaliencyInfoFT = class {
  constructor(identifier = BigInt("0"), region = null, payload = null) {
    this.identifier = identifier;
    this.region = region;
    this.payload = payload;
  }
  pack(builder) {
    const payload = this.payload !== null ? builder.createString(this.payload) : 0;
    SaliencyInfoF.startSaliencyInfoF(builder);
    SaliencyInfoF.addIdentifier(builder, this.identifier);
    SaliencyInfoF.addRegion(builder, this.region !== null ? this.region.pack(builder) : 0);
    SaliencyInfoF.addPayload(builder, payload);
    return SaliencyInfoF.endSaliencyInfoF(builder);
  }
};

// src/gen/diamond/engine/saliency-feature-f.ts
var SaliencyFeatureF = class _SaliencyFeatureF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsSaliencyFeatureF(bb, obj) {
    return (obj || new _SaliencyFeatureF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsSaliencyFeatureF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _SaliencyFeatureF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  imageSize(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  relevantRegions(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new SaliencyInfoF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  relevantRegionsLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  error(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  static startSaliencyFeatureF(builder) {
    builder.startObject(3);
  }
  static addImageSize(builder, imageSizeOffset) {
    builder.addFieldStruct(0, imageSizeOffset, 0);
  }
  static addRelevantRegions(builder, relevantRegionsOffset) {
    builder.addFieldOffset(1, relevantRegionsOffset, 0);
  }
  static createRelevantRegionsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startRelevantRegionsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addError(builder, errorOffset) {
    builder.addFieldOffset(2, errorOffset, 0);
  }
  static endSaliencyFeatureF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createSaliencyFeatureF(builder, imageSizeOffset, relevantRegionsOffset, errorOffset) {
    _SaliencyFeatureF.startSaliencyFeatureF(builder);
    _SaliencyFeatureF.addImageSize(builder, imageSizeOffset);
    _SaliencyFeatureF.addRelevantRegions(builder, relevantRegionsOffset);
    _SaliencyFeatureF.addError(builder, errorOffset);
    return _SaliencyFeatureF.endSaliencyFeatureF(builder);
  }
  unpack() {
    return new SaliencyFeatureFT(
      this.imageSize() !== null ? this.imageSize().unpack() : null,
      this.bb.createObjList(this.relevantRegions.bind(this), this.relevantRegionsLength()),
      this.error()
    );
  }
  unpackTo(_o) {
    _o.imageSize = this.imageSize() !== null ? this.imageSize().unpack() : null;
    _o.relevantRegions = this.bb.createObjList(this.relevantRegions.bind(this), this.relevantRegionsLength());
    _o.error = this.error();
  }
};
var SaliencyFeatureFT = class {
  constructor(imageSize = null, relevantRegions = [], error = null) {
    this.imageSize = imageSize;
    this.relevantRegions = relevantRegions;
    this.error = error;
  }
  pack(builder) {
    const relevantRegions = SaliencyFeatureF.createRelevantRegionsVector(builder, builder.createObjectOffsetList(this.relevantRegions));
    const error = this.error !== null ? builder.createString(this.error) : 0;
    return SaliencyFeatureF.createSaliencyFeatureF(
      builder,
      this.imageSize !== null ? this.imageSize.pack(builder) : 0,
      relevantRegions,
      error
    );
  }
};

// src/gen/diamond/engine/detected-feature-f.ts
var DetectedFeatureF = class _DetectedFeatureF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDetectedFeatureF(bb, obj) {
    return (obj || new _DetectedFeatureF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDetectedFeatureF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DetectedFeatureF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  faces(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new FaceF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  facesLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  qrCodes(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new QRCodeFeatureF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  qrCodesLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  saliencyFeature(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new SaliencyFeatureF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  objectFeature(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new ObjectFeatureF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  hands(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new DetectedHandF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  handsLength() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startDetectedFeatureF(builder) {
    builder.startObject(5);
  }
  static addFaces(builder, facesOffset) {
    builder.addFieldOffset(0, facesOffset, 0);
  }
  static createFacesVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startFacesVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addQrCodes(builder, qrCodesOffset) {
    builder.addFieldOffset(1, qrCodesOffset, 0);
  }
  static createQrCodesVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startQrCodesVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addSaliencyFeature(builder, saliencyFeatureOffset) {
    builder.addFieldOffset(2, saliencyFeatureOffset, 0);
  }
  static addObjectFeature(builder, objectFeatureOffset) {
    builder.addFieldOffset(3, objectFeatureOffset, 0);
  }
  static addHands(builder, handsOffset) {
    builder.addFieldOffset(4, handsOffset, 0);
  }
  static createHandsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startHandsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endDetectedFeatureF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new DetectedFeatureFT(
      this.bb.createObjList(this.faces.bind(this), this.facesLength()),
      this.bb.createObjList(this.qrCodes.bind(this), this.qrCodesLength()),
      this.saliencyFeature() !== null ? this.saliencyFeature().unpack() : null,
      this.objectFeature() !== null ? this.objectFeature().unpack() : null,
      this.bb.createObjList(this.hands.bind(this), this.handsLength())
    );
  }
  unpackTo(_o) {
    _o.faces = this.bb.createObjList(this.faces.bind(this), this.facesLength());
    _o.qrCodes = this.bb.createObjList(this.qrCodes.bind(this), this.qrCodesLength());
    _o.saliencyFeature = this.saliencyFeature() !== null ? this.saliencyFeature().unpack() : null;
    _o.objectFeature = this.objectFeature() !== null ? this.objectFeature().unpack() : null;
    _o.hands = this.bb.createObjList(this.hands.bind(this), this.handsLength());
  }
};
var DetectedFeatureFT = class {
  constructor(faces = [], qrCodes = [], saliencyFeature = null, objectFeature = null, hands = []) {
    this.faces = faces;
    this.qrCodes = qrCodes;
    this.saliencyFeature = saliencyFeature;
    this.objectFeature = objectFeature;
    this.hands = hands;
  }
  pack(builder) {
    const faces = DetectedFeatureF.createFacesVector(builder, builder.createObjectOffsetList(this.faces));
    const qrCodes = DetectedFeatureF.createQrCodesVector(builder, builder.createObjectOffsetList(this.qrCodes));
    const saliencyFeature = this.saliencyFeature !== null ? this.saliencyFeature.pack(builder) : 0;
    const objectFeature = this.objectFeature !== null ? this.objectFeature.pack(builder) : 0;
    const hands = DetectedFeatureF.createHandsVector(builder, builder.createObjectOffsetList(this.hands));
    DetectedFeatureF.startDetectedFeatureF(builder);
    DetectedFeatureF.addFaces(builder, faces);
    DetectedFeatureF.addQrCodes(builder, qrCodes);
    DetectedFeatureF.addSaliencyFeature(builder, saliencyFeature);
    DetectedFeatureF.addObjectFeature(builder, objectFeature);
    DetectedFeatureF.addHands(builder, hands);
    return DetectedFeatureF.endDetectedFeatureF(builder);
  }
};

// src/gen/diamond/engine/patch-index-path-detected-feature.ts
var PatchIndexPathDetectedFeature = class _PatchIndexPathDetectedFeature {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPatchIndexPathDetectedFeature(bb, obj) {
    return (obj || new _PatchIndexPathDetectedFeature()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPatchIndexPathDetectedFeature(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PatchIndexPathDetectedFeature()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new DetectedFeatureF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startPatchIndexPathDetectedFeature(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, firstOffset) {
    builder.addFieldOffset(0, firstOffset, 0);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endPatchIndexPathDetectedFeature(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new PatchIndexPathDetectedFeatureT(
      this.first() !== null ? this.first().unpack() : null,
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first() !== null ? this.first().unpack() : null;
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var PatchIndexPathDetectedFeatureT = class {
  constructor(first = null, second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const first = this.first !== null ? this.first.pack(builder) : 0;
    const second = this.second !== null ? this.second.pack(builder) : 0;
    PatchIndexPathDetectedFeature.startPatchIndexPathDetectedFeature(builder);
    PatchIndexPathDetectedFeature.addFirst(builder, first);
    PatchIndexPathDetectedFeature.addSecond(builder, second);
    return PatchIndexPathDetectedFeature.endPatchIndexPathDetectedFeature(builder);
  }
};

// src/gen/diamond/engine/map-patch-index-path-detected-feature.ts
var MapPatchIndexPathDetectedFeature = class _MapPatchIndexPathDetectedFeature {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapPatchIndexPathDetectedFeature(bb, obj) {
    return (obj || new _MapPatchIndexPathDetectedFeature()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapPatchIndexPathDetectedFeature(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapPatchIndexPathDetectedFeature()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathDetectedFeature()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapPatchIndexPathDetectedFeature(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapPatchIndexPathDetectedFeature(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapPatchIndexPathDetectedFeature(builder, valueOffset) {
    _MapPatchIndexPathDetectedFeature.startMapPatchIndexPathDetectedFeature(builder);
    _MapPatchIndexPathDetectedFeature.addValue(builder, valueOffset);
    return _MapPatchIndexPathDetectedFeature.endMapPatchIndexPathDetectedFeature(builder);
  }
  unpack() {
    return new MapPatchIndexPathDetectedFeatureT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapPatchIndexPathDetectedFeatureT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapPatchIndexPathDetectedFeature.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapPatchIndexPathDetectedFeature.createMapPatchIndexPathDetectedFeature(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/map-view-output-f.ts
var MapViewOutputF = class _MapViewOutputF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapViewOutputF(bb, obj) {
    return (obj || new _MapViewOutputF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapViewOutputF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapViewOutputF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  loading() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  regionChangeSequence() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  visibleCenter(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  visibleSpan(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  locatingUser() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  userLocationAvailable() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  userLocation(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  static startMapViewOutputF(builder) {
    builder.startObject(7);
  }
  static addLoading(builder, loading) {
    builder.addFieldInt8(0, +loading, 0);
  }
  static addRegionChangeSequence(builder, regionChangeSequence) {
    builder.addFieldInt64(1, regionChangeSequence, BigInt("0"));
  }
  static addVisibleCenter(builder, visibleCenterOffset) {
    builder.addFieldStruct(2, visibleCenterOffset, 0);
  }
  static addVisibleSpan(builder, visibleSpanOffset) {
    builder.addFieldStruct(3, visibleSpanOffset, 0);
  }
  static addLocatingUser(builder, locatingUser) {
    builder.addFieldInt8(4, +locatingUser, 0);
  }
  static addUserLocationAvailable(builder, userLocationAvailable) {
    builder.addFieldInt8(5, +userLocationAvailable, 0);
  }
  static addUserLocation(builder, userLocationOffset) {
    builder.addFieldStruct(6, userLocationOffset, 0);
  }
  static endMapViewOutputF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new MapViewOutputFT(
      this.loading(),
      this.regionChangeSequence(),
      this.visibleCenter() !== null ? this.visibleCenter().unpack() : null,
      this.visibleSpan() !== null ? this.visibleSpan().unpack() : null,
      this.locatingUser(),
      this.userLocationAvailable(),
      this.userLocation() !== null ? this.userLocation().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.loading = this.loading();
    _o.regionChangeSequence = this.regionChangeSequence();
    _o.visibleCenter = this.visibleCenter() !== null ? this.visibleCenter().unpack() : null;
    _o.visibleSpan = this.visibleSpan() !== null ? this.visibleSpan().unpack() : null;
    _o.locatingUser = this.locatingUser();
    _o.userLocationAvailable = this.userLocationAvailable();
    _o.userLocation = this.userLocation() !== null ? this.userLocation().unpack() : null;
  }
};
var MapViewOutputFT = class {
  constructor(loading = false, regionChangeSequence = BigInt("0"), visibleCenter = null, visibleSpan = null, locatingUser = false, userLocationAvailable = false, userLocation = null) {
    this.loading = loading;
    this.regionChangeSequence = regionChangeSequence;
    this.visibleCenter = visibleCenter;
    this.visibleSpan = visibleSpan;
    this.locatingUser = locatingUser;
    this.userLocationAvailable = userLocationAvailable;
    this.userLocation = userLocation;
  }
  pack(builder) {
    MapViewOutputF.startMapViewOutputF(builder);
    MapViewOutputF.addLoading(builder, this.loading);
    MapViewOutputF.addRegionChangeSequence(builder, this.regionChangeSequence);
    MapViewOutputF.addVisibleCenter(builder, this.visibleCenter !== null ? this.visibleCenter.pack(builder) : 0);
    MapViewOutputF.addVisibleSpan(builder, this.visibleSpan !== null ? this.visibleSpan.pack(builder) : 0);
    MapViewOutputF.addLocatingUser(builder, this.locatingUser);
    MapViewOutputF.addUserLocationAvailable(builder, this.userLocationAvailable);
    MapViewOutputF.addUserLocation(builder, this.userLocation !== null ? this.userLocation.pack(builder) : 0);
    return MapViewOutputF.endMapViewOutputF(builder);
  }
};

// src/gen/diamond/engine/patch-index-path-map-view-output.ts
var PatchIndexPathMapViewOutput = class _PatchIndexPathMapViewOutput {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPatchIndexPathMapViewOutput(bb, obj) {
    return (obj || new _PatchIndexPathMapViewOutput()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPatchIndexPathMapViewOutput(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PatchIndexPathMapViewOutput()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new MapViewOutputF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startPatchIndexPathMapViewOutput(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, firstOffset) {
    builder.addFieldOffset(0, firstOffset, 0);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endPatchIndexPathMapViewOutput(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new PatchIndexPathMapViewOutputT(
      this.first() !== null ? this.first().unpack() : null,
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first() !== null ? this.first().unpack() : null;
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var PatchIndexPathMapViewOutputT = class {
  constructor(first = null, second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const first = this.first !== null ? this.first.pack(builder) : 0;
    const second = this.second !== null ? this.second.pack(builder) : 0;
    PatchIndexPathMapViewOutput.startPatchIndexPathMapViewOutput(builder);
    PatchIndexPathMapViewOutput.addFirst(builder, first);
    PatchIndexPathMapViewOutput.addSecond(builder, second);
    return PatchIndexPathMapViewOutput.endPatchIndexPathMapViewOutput(builder);
  }
};

// src/gen/diamond/engine/map-patch-index-path-map-view-output.ts
var MapPatchIndexPathMapViewOutput = class _MapPatchIndexPathMapViewOutput {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapPatchIndexPathMapViewOutput(bb, obj) {
    return (obj || new _MapPatchIndexPathMapViewOutput()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapPatchIndexPathMapViewOutput(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapPatchIndexPathMapViewOutput()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathMapViewOutput()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapPatchIndexPathMapViewOutput(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapPatchIndexPathMapViewOutput(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapPatchIndexPathMapViewOutput(builder, valueOffset) {
    _MapPatchIndexPathMapViewOutput.startMapPatchIndexPathMapViewOutput(builder);
    _MapPatchIndexPathMapViewOutput.addValue(builder, valueOffset);
    return _MapPatchIndexPathMapViewOutput.endMapPatchIndexPathMapViewOutput(builder);
  }
  unpack() {
    return new MapPatchIndexPathMapViewOutputT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapPatchIndexPathMapViewOutputT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapPatchIndexPathMapViewOutput.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapPatchIndexPathMapViewOutput.createMapPatchIndexPathMapViewOutput(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/timed-asset-info-f.ts
var TimedAssetInfoF = class _TimedAssetInfoF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsTimedAssetInfoF(bb, obj) {
    return (obj || new _TimedAssetInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsTimedAssetInfoF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _TimedAssetInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  duration(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new OptionalFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  currentTime(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new OptionalFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  naturalSize(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  static startTimedAssetInfoF(builder) {
    builder.startObject(3);
  }
  static addDuration(builder, durationOffset) {
    builder.addFieldOffset(0, durationOffset, 0);
  }
  static addCurrentTime(builder, currentTimeOffset) {
    builder.addFieldOffset(1, currentTimeOffset, 0);
  }
  static addNaturalSize(builder, naturalSizeOffset) {
    builder.addFieldStruct(2, naturalSizeOffset, 0);
  }
  static endTimedAssetInfoF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new TimedAssetInfoFT(
      this.duration() !== null ? this.duration().unpack() : null,
      this.currentTime() !== null ? this.currentTime().unpack() : null,
      this.naturalSize() !== null ? this.naturalSize().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.duration = this.duration() !== null ? this.duration().unpack() : null;
    _o.currentTime = this.currentTime() !== null ? this.currentTime().unpack() : null;
    _o.naturalSize = this.naturalSize() !== null ? this.naturalSize().unpack() : null;
  }
};
var TimedAssetInfoFT = class {
  constructor(duration = null, currentTime = null, naturalSize = null) {
    this.duration = duration;
    this.currentTime = currentTime;
    this.naturalSize = naturalSize;
  }
  pack(builder) {
    const duration = this.duration !== null ? this.duration.pack(builder) : 0;
    const currentTime = this.currentTime !== null ? this.currentTime.pack(builder) : 0;
    TimedAssetInfoF.startTimedAssetInfoF(builder);
    TimedAssetInfoF.addDuration(builder, duration);
    TimedAssetInfoF.addCurrentTime(builder, currentTime);
    TimedAssetInfoF.addNaturalSize(builder, this.naturalSize !== null ? this.naturalSize.pack(builder) : 0);
    return TimedAssetInfoF.endTimedAssetInfoF(builder);
  }
};

// src/gen/diamond/engine/patch-index-path-timed-asset-info.ts
var PatchIndexPathTimedAssetInfo = class _PatchIndexPathTimedAssetInfo {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPatchIndexPathTimedAssetInfo(bb, obj) {
    return (obj || new _PatchIndexPathTimedAssetInfo()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPatchIndexPathTimedAssetInfo(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PatchIndexPathTimedAssetInfo()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new TimedAssetInfoF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startPatchIndexPathTimedAssetInfo(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, firstOffset) {
    builder.addFieldOffset(0, firstOffset, 0);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endPatchIndexPathTimedAssetInfo(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new PatchIndexPathTimedAssetInfoT(
      this.first() !== null ? this.first().unpack() : null,
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first() !== null ? this.first().unpack() : null;
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var PatchIndexPathTimedAssetInfoT = class {
  constructor(first = null, second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const first = this.first !== null ? this.first.pack(builder) : 0;
    const second = this.second !== null ? this.second.pack(builder) : 0;
    PatchIndexPathTimedAssetInfo.startPatchIndexPathTimedAssetInfo(builder);
    PatchIndexPathTimedAssetInfo.addFirst(builder, first);
    PatchIndexPathTimedAssetInfo.addSecond(builder, second);
    return PatchIndexPathTimedAssetInfo.endPatchIndexPathTimedAssetInfo(builder);
  }
};

// src/gen/diamond/engine/map-patch-index-path-timed-asset-info.ts
var MapPatchIndexPathTimedAssetInfo = class _MapPatchIndexPathTimedAssetInfo {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapPatchIndexPathTimedAssetInfo(bb, obj) {
    return (obj || new _MapPatchIndexPathTimedAssetInfo()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapPatchIndexPathTimedAssetInfo(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapPatchIndexPathTimedAssetInfo()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathTimedAssetInfo()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapPatchIndexPathTimedAssetInfo(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapPatchIndexPathTimedAssetInfo(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapPatchIndexPathTimedAssetInfo(builder, valueOffset) {
    _MapPatchIndexPathTimedAssetInfo.startMapPatchIndexPathTimedAssetInfo(builder);
    _MapPatchIndexPathTimedAssetInfo.addValue(builder, valueOffset);
    return _MapPatchIndexPathTimedAssetInfo.endMapPatchIndexPathTimedAssetInfo(builder);
  }
  unpack() {
    return new MapPatchIndexPathTimedAssetInfoT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapPatchIndexPathTimedAssetInfoT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapPatchIndexPathTimedAssetInfo.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapPatchIndexPathTimedAssetInfo.createMapPatchIndexPathTimedAssetInfo(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/open-urlresponse-f.ts
var OpenURLResponseF = class _OpenURLResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsOpenURLResponseF(bb, obj) {
    return (obj || new _OpenURLResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsOpenURLResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _OpenURLResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  url(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  success() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  static startOpenURLResponseF(builder) {
    builder.startObject(2);
  }
  static addUrl(builder, urlOffset) {
    builder.addFieldOffset(0, urlOffset, 0);
  }
  static addSuccess(builder, success) {
    builder.addFieldInt8(1, +success, 0);
  }
  static endOpenURLResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createOpenURLResponseF(builder, urlOffset, success) {
    _OpenURLResponseF.startOpenURLResponseF(builder);
    _OpenURLResponseF.addUrl(builder, urlOffset);
    _OpenURLResponseF.addSuccess(builder, success);
    return _OpenURLResponseF.endOpenURLResponseF(builder);
  }
  unpack() {
    return new OpenURLResponseFT(
      this.url(),
      this.success()
    );
  }
  unpackTo(_o) {
    _o.url = this.url();
    _o.success = this.success();
  }
};
var OpenURLResponseFT = class {
  constructor(url = null, success = false) {
    this.url = url;
    this.success = success;
  }
  pack(builder) {
    const url = this.url !== null ? builder.createString(this.url) : 0;
    return OpenURLResponseF.createOpenURLResponseF(
      builder,
      url,
      this.success
    );
  }
};

// src/gen/diamond/engine/photo-library-asset-f.ts
var PhotoLibraryAssetF = class _PhotoLibraryAssetF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPhotoLibraryAssetF(bb, obj) {
    return (obj || new _PhotoLibraryAssetF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPhotoLibraryAssetF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PhotoLibraryAssetF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  identifier() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNKNOWN */;
  }
  naturalSize(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  creationDate() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  duration() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  isFavorite() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  static startPhotoLibraryAssetF(builder) {
    builder.startObject(6);
  }
  static addIdentifier(builder, identifier) {
    builder.addFieldInt64(0, identifier, BigInt("0"));
  }
  static addType(builder, type) {
    builder.addFieldInt8(1, type, 0 /* UNKNOWN */);
  }
  static addNaturalSize(builder, naturalSizeOffset) {
    builder.addFieldStruct(2, naturalSizeOffset, 0);
  }
  static addCreationDate(builder, creationDate) {
    builder.addFieldInt64(3, creationDate, BigInt("0"));
  }
  static addDuration(builder, duration) {
    builder.addFieldFloat64(4, duration, 0);
  }
  static addIsFavorite(builder, isFavorite) {
    builder.addFieldInt8(5, +isFavorite, 0);
  }
  static endPhotoLibraryAssetF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new PhotoLibraryAssetFT(
      this.identifier(),
      this.type(),
      this.naturalSize() !== null ? this.naturalSize().unpack() : null,
      this.creationDate(),
      this.duration(),
      this.isFavorite()
    );
  }
  unpackTo(_o) {
    _o.identifier = this.identifier();
    _o.type = this.type();
    _o.naturalSize = this.naturalSize() !== null ? this.naturalSize().unpack() : null;
    _o.creationDate = this.creationDate();
    _o.duration = this.duration();
    _o.isFavorite = this.isFavorite();
  }
};
var PhotoLibraryAssetFT = class {
  constructor(identifier = BigInt("0"), type = 0 /* UNKNOWN */, naturalSize = null, creationDate = BigInt("0"), duration = 0, isFavorite = false) {
    this.identifier = identifier;
    this.type = type;
    this.naturalSize = naturalSize;
    this.creationDate = creationDate;
    this.duration = duration;
    this.isFavorite = isFavorite;
  }
  pack(builder) {
    PhotoLibraryAssetF.startPhotoLibraryAssetF(builder);
    PhotoLibraryAssetF.addIdentifier(builder, this.identifier);
    PhotoLibraryAssetF.addType(builder, this.type);
    PhotoLibraryAssetF.addNaturalSize(builder, this.naturalSize !== null ? this.naturalSize.pack(builder) : 0);
    PhotoLibraryAssetF.addCreationDate(builder, this.creationDate);
    PhotoLibraryAssetF.addDuration(builder, this.duration);
    PhotoLibraryAssetF.addIsFavorite(builder, this.isFavorite);
    return PhotoLibraryAssetF.endPhotoLibraryAssetF(builder);
  }
};

// src/gen/diamond/engine/string-photo-library-asset.ts
var StringPhotoLibraryAsset = class _StringPhotoLibraryAsset {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsStringPhotoLibraryAsset(bb, obj) {
    return (obj || new _StringPhotoLibraryAsset()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsStringPhotoLibraryAsset(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _StringPhotoLibraryAsset()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  second(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new PhotoLibraryAssetF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  secondLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startStringPhotoLibraryAsset(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, firstOffset) {
    builder.addFieldOffset(0, firstOffset, 0);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static createSecondVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startSecondVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endStringPhotoLibraryAsset(builder) {
    const offset = builder.endObject();
    builder.requiredField(offset, 4);
    return offset;
  }
  static createStringPhotoLibraryAsset(builder, firstOffset, secondOffset) {
    _StringPhotoLibraryAsset.startStringPhotoLibraryAsset(builder);
    _StringPhotoLibraryAsset.addFirst(builder, firstOffset);
    _StringPhotoLibraryAsset.addSecond(builder, secondOffset);
    return _StringPhotoLibraryAsset.endStringPhotoLibraryAsset(builder);
  }
  unpack() {
    return new StringPhotoLibraryAssetT(
      this.first(),
      this.bb.createObjList(this.second.bind(this), this.secondLength())
    );
  }
  unpackTo(_o) {
    _o.first = this.first();
    _o.second = this.bb.createObjList(this.second.bind(this), this.secondLength());
  }
};
var StringPhotoLibraryAssetT = class {
  constructor(first = null, second = []) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const first = this.first !== null ? builder.createString(this.first) : 0;
    const second = StringPhotoLibraryAsset.createSecondVector(builder, builder.createObjectOffsetList(this.second));
    return StringPhotoLibraryAsset.createStringPhotoLibraryAsset(
      builder,
      first,
      second
    );
  }
};

// src/gen/diamond/engine/map-string-photo-library-asset.ts
var MapStringPhotoLibraryAsset = class _MapStringPhotoLibraryAsset {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapStringPhotoLibraryAsset(bb, obj) {
    return (obj || new _MapStringPhotoLibraryAsset()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapStringPhotoLibraryAsset(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapStringPhotoLibraryAsset()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new StringPhotoLibraryAsset()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapStringPhotoLibraryAsset(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapStringPhotoLibraryAsset(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapStringPhotoLibraryAsset(builder, valueOffset) {
    _MapStringPhotoLibraryAsset.startMapStringPhotoLibraryAsset(builder);
    _MapStringPhotoLibraryAsset.addValue(builder, valueOffset);
    return _MapStringPhotoLibraryAsset.endMapStringPhotoLibraryAsset(builder);
  }
  unpack() {
    return new MapStringPhotoLibraryAssetT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapStringPhotoLibraryAssetT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapStringPhotoLibraryAsset.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapStringPhotoLibraryAsset.createMapStringPhotoLibraryAsset(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/photo-album-f.ts
var PhotoAlbumF = class _PhotoAlbumF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPhotoAlbumF(bb, obj) {
    return (obj || new _PhotoAlbumF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPhotoAlbumF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PhotoAlbumF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  title(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* NONE */;
  }
  estimatedCount() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readUint32(this.bb_pos + offset) : 0;
  }
  startDate() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  endDate() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  static startPhotoAlbumF(builder) {
    builder.startObject(5);
  }
  static addTitle(builder, titleOffset) {
    builder.addFieldOffset(0, titleOffset, 0);
  }
  static addType(builder, type) {
    builder.addFieldInt8(1, type, 0 /* NONE */);
  }
  static addEstimatedCount(builder, estimatedCount) {
    builder.addFieldInt32(2, estimatedCount, 0);
  }
  static addStartDate(builder, startDate) {
    builder.addFieldInt64(3, startDate, BigInt("0"));
  }
  static addEndDate(builder, endDate) {
    builder.addFieldInt64(4, endDate, BigInt("0"));
  }
  static endPhotoAlbumF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createPhotoAlbumF(builder, titleOffset, type, estimatedCount, startDate, endDate) {
    _PhotoAlbumF.startPhotoAlbumF(builder);
    _PhotoAlbumF.addTitle(builder, titleOffset);
    _PhotoAlbumF.addType(builder, type);
    _PhotoAlbumF.addEstimatedCount(builder, estimatedCount);
    _PhotoAlbumF.addStartDate(builder, startDate);
    _PhotoAlbumF.addEndDate(builder, endDate);
    return _PhotoAlbumF.endPhotoAlbumF(builder);
  }
  unpack() {
    return new PhotoAlbumFT(
      this.title(),
      this.type(),
      this.estimatedCount(),
      this.startDate(),
      this.endDate()
    );
  }
  unpackTo(_o) {
    _o.title = this.title();
    _o.type = this.type();
    _o.estimatedCount = this.estimatedCount();
    _o.startDate = this.startDate();
    _o.endDate = this.endDate();
  }
};
var PhotoAlbumFT = class {
  constructor(title = null, type = 0 /* NONE */, estimatedCount = 0, startDate = BigInt("0"), endDate = BigInt("0")) {
    this.title = title;
    this.type = type;
    this.estimatedCount = estimatedCount;
    this.startDate = startDate;
    this.endDate = endDate;
  }
  pack(builder) {
    const title = this.title !== null ? builder.createString(this.title) : 0;
    return PhotoAlbumF.createPhotoAlbumF(
      builder,
      title,
      this.type,
      this.estimatedCount,
      this.startDate,
      this.endDate
    );
  }
};

// src/gen/diamond/engine/photo-library-f.ts
var PhotoLibraryF = class _PhotoLibraryF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPhotoLibraryF(bb, obj) {
    return (obj || new _PhotoLibraryF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPhotoLibraryF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PhotoLibraryF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  authorized() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  albums(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new PhotoAlbumF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  albumsLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  assetsByAlbum(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new MapStringPhotoLibraryAsset()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  allAssets(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new PhotoLibraryAssetF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  allAssetsLength() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startPhotoLibraryF(builder) {
    builder.startObject(4);
  }
  static addAuthorized(builder, authorized) {
    builder.addFieldInt8(0, +authorized, 0);
  }
  static addAlbums(builder, albumsOffset) {
    builder.addFieldOffset(1, albumsOffset, 0);
  }
  static createAlbumsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startAlbumsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addAssetsByAlbum(builder, assetsByAlbumOffset) {
    builder.addFieldOffset(2, assetsByAlbumOffset, 0);
  }
  static addAllAssets(builder, allAssetsOffset) {
    builder.addFieldOffset(3, allAssetsOffset, 0);
  }
  static createAllAssetsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startAllAssetsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endPhotoLibraryF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new PhotoLibraryFT(
      this.authorized(),
      this.bb.createObjList(this.albums.bind(this), this.albumsLength()),
      this.assetsByAlbum() !== null ? this.assetsByAlbum().unpack() : null,
      this.bb.createObjList(this.allAssets.bind(this), this.allAssetsLength())
    );
  }
  unpackTo(_o) {
    _o.authorized = this.authorized();
    _o.albums = this.bb.createObjList(this.albums.bind(this), this.albumsLength());
    _o.assetsByAlbum = this.assetsByAlbum() !== null ? this.assetsByAlbum().unpack() : null;
    _o.allAssets = this.bb.createObjList(this.allAssets.bind(this), this.allAssetsLength());
  }
};
var PhotoLibraryFT = class {
  constructor(authorized = false, albums = [], assetsByAlbum = null, allAssets = []) {
    this.authorized = authorized;
    this.albums = albums;
    this.assetsByAlbum = assetsByAlbum;
    this.allAssets = allAssets;
  }
  pack(builder) {
    const albums = PhotoLibraryF.createAlbumsVector(builder, builder.createObjectOffsetList(this.albums));
    const assetsByAlbum = this.assetsByAlbum !== null ? this.assetsByAlbum.pack(builder) : 0;
    const allAssets = PhotoLibraryF.createAllAssetsVector(builder, builder.createObjectOffsetList(this.allAssets));
    PhotoLibraryF.startPhotoLibraryF(builder);
    PhotoLibraryF.addAuthorized(builder, this.authorized);
    PhotoLibraryF.addAlbums(builder, albums);
    PhotoLibraryF.addAssetsByAlbum(builder, assetsByAlbum);
    PhotoLibraryF.addAllAssets(builder, allAssets);
    return PhotoLibraryF.endPhotoLibraryF(builder);
  }
};

// src/gen/diamond/engine/renderer-motion-info-f.ts
var RendererMotionInfoF = class _RendererMotionInfoF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsRendererMotionInfoF(bb, obj) {
    return (obj || new _RendererMotionInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsRendererMotionInfoF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _RendererMotionInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  hasAccelerationData() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  acceleration(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  hasRotationData() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  rotationRate(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  static startRendererMotionInfoF(builder) {
    builder.startObject(4);
  }
  static addHasAccelerationData(builder, hasAccelerationData) {
    builder.addFieldInt8(0, +hasAccelerationData, 0);
  }
  static addAcceleration(builder, accelerationOffset) {
    builder.addFieldStruct(1, accelerationOffset, 0);
  }
  static addHasRotationData(builder, hasRotationData) {
    builder.addFieldInt8(2, +hasRotationData, 0);
  }
  static addRotationRate(builder, rotationRateOffset) {
    builder.addFieldStruct(3, rotationRateOffset, 0);
  }
  static endRendererMotionInfoF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new RendererMotionInfoFT(
      this.hasAccelerationData(),
      this.acceleration() !== null ? this.acceleration().unpack() : null,
      this.hasRotationData(),
      this.rotationRate() !== null ? this.rotationRate().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.hasAccelerationData = this.hasAccelerationData();
    _o.acceleration = this.acceleration() !== null ? this.acceleration().unpack() : null;
    _o.hasRotationData = this.hasRotationData();
    _o.rotationRate = this.rotationRate() !== null ? this.rotationRate().unpack() : null;
  }
};
var RendererMotionInfoFT = class {
  constructor(hasAccelerationData = false, acceleration = null, hasRotationData = false, rotationRate = null) {
    this.hasAccelerationData = hasAccelerationData;
    this.acceleration = acceleration;
    this.hasRotationData = hasRotationData;
    this.rotationRate = rotationRate;
  }
  pack(builder) {
    RendererMotionInfoF.startRendererMotionInfoF(builder);
    RendererMotionInfoF.addHasAccelerationData(builder, this.hasAccelerationData);
    RendererMotionInfoF.addAcceleration(builder, this.acceleration !== null ? this.acceleration.pack(builder) : 0);
    RendererMotionInfoF.addHasRotationData(builder, this.hasRotationData);
    RendererMotionInfoF.addRotationRate(builder, this.rotationRate !== null ? this.rotationRate.pack(builder) : 0);
    return RendererMotionInfoF.endRendererMotionInfoF(builder);
  }
};

// src/gen/diamond/engine/renderer-text-input-f.ts
var RendererTextInputF = class _RendererTextInputF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsRendererTextInputF(bb, obj) {
    return (obj || new _RendererTextInputF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsRendererTextInputF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _RendererTextInputF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  layerPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  lastChangedFrame() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  text(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  enterPressed() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  keyboardHeight() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  fakeKeyboardTapped() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  keyboardProgress() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  static startRendererTextInputF(builder) {
    builder.startObject(7);
  }
  static addLayerPath(builder, layerPathOffset) {
    builder.addFieldOffset(0, layerPathOffset, 0);
  }
  static addLastChangedFrame(builder, lastChangedFrame) {
    builder.addFieldInt64(1, lastChangedFrame, BigInt("0"));
  }
  static addText(builder, textOffset) {
    builder.addFieldOffset(2, textOffset, 0);
  }
  static addEnterPressed(builder, enterPressed) {
    builder.addFieldInt8(3, +enterPressed, 0);
  }
  static addKeyboardHeight(builder, keyboardHeight) {
    builder.addFieldFloat64(4, keyboardHeight, 0);
  }
  static addFakeKeyboardTapped(builder, fakeKeyboardTapped) {
    builder.addFieldInt8(5, +fakeKeyboardTapped, 0);
  }
  static addKeyboardProgress(builder, keyboardProgress) {
    builder.addFieldFloat64(6, keyboardProgress, 0);
  }
  static endRendererTextInputF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createRendererTextInputF(builder, layerPathOffset, lastChangedFrame, textOffset, enterPressed, keyboardHeight, fakeKeyboardTapped, keyboardProgress) {
    _RendererTextInputF.startRendererTextInputF(builder);
    _RendererTextInputF.addLayerPath(builder, layerPathOffset);
    _RendererTextInputF.addLastChangedFrame(builder, lastChangedFrame);
    _RendererTextInputF.addText(builder, textOffset);
    _RendererTextInputF.addEnterPressed(builder, enterPressed);
    _RendererTextInputF.addKeyboardHeight(builder, keyboardHeight);
    _RendererTextInputF.addFakeKeyboardTapped(builder, fakeKeyboardTapped);
    _RendererTextInputF.addKeyboardProgress(builder, keyboardProgress);
    return _RendererTextInputF.endRendererTextInputF(builder);
  }
  unpack() {
    return new RendererTextInputFT(
      this.layerPath() !== null ? this.layerPath().unpack() : null,
      this.lastChangedFrame(),
      this.text(),
      this.enterPressed(),
      this.keyboardHeight(),
      this.fakeKeyboardTapped(),
      this.keyboardProgress()
    );
  }
  unpackTo(_o) {
    _o.layerPath = this.layerPath() !== null ? this.layerPath().unpack() : null;
    _o.lastChangedFrame = this.lastChangedFrame();
    _o.text = this.text();
    _o.enterPressed = this.enterPressed();
    _o.keyboardHeight = this.keyboardHeight();
    _o.fakeKeyboardTapped = this.fakeKeyboardTapped();
    _o.keyboardProgress = this.keyboardProgress();
  }
};
var RendererTextInputFT = class {
  constructor(layerPath = null, lastChangedFrame = BigInt("0"), text = null, enterPressed = false, keyboardHeight = 0, fakeKeyboardTapped = false, keyboardProgress = 0) {
    this.layerPath = layerPath;
    this.lastChangedFrame = lastChangedFrame;
    this.text = text;
    this.enterPressed = enterPressed;
    this.keyboardHeight = keyboardHeight;
    this.fakeKeyboardTapped = fakeKeyboardTapped;
    this.keyboardProgress = keyboardProgress;
  }
  pack(builder) {
    const layerPath = this.layerPath !== null ? this.layerPath.pack(builder) : 0;
    const text = this.text !== null ? builder.createString(this.text) : 0;
    return RendererTextInputF.createRendererTextInputF(
      builder,
      layerPath,
      this.lastChangedFrame,
      text,
      this.enterPressed,
      this.keyboardHeight,
      this.fakeKeyboardTapped,
      this.keyboardProgress
    );
  }
};

// src/gen/diamond/engine/sg-emg-gesture-state-f.ts
var SgEmgGestureStateF = class _SgEmgGestureStateF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsSgEmgGestureStateF(bb, obj) {
    return (obj || new _SgEmgGestureStateF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsSgEmgGestureStateF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _SgEmgGestureStateF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  isPinching() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  rawPosition(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  rawWristOrientation() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  wristRollPercentage(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new OptionalFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  panPosition(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  static startSgEmgGestureStateF(builder) {
    builder.startObject(5);
  }
  static addIsPinching(builder, isPinching) {
    builder.addFieldInt8(0, +isPinching, 0);
  }
  static addRawPosition(builder, rawPositionOffset) {
    builder.addFieldStruct(1, rawPositionOffset, 0);
  }
  static addRawWristOrientation(builder, rawWristOrientation) {
    builder.addFieldFloat64(2, rawWristOrientation, 0);
  }
  static addWristRollPercentage(builder, wristRollPercentageOffset) {
    builder.addFieldOffset(3, wristRollPercentageOffset, 0);
  }
  static addPanPosition(builder, panPositionOffset) {
    builder.addFieldStruct(4, panPositionOffset, 0);
  }
  static endSgEmgGestureStateF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new SgEmgGestureStateFT(
      this.isPinching(),
      this.rawPosition() !== null ? this.rawPosition().unpack() : null,
      this.rawWristOrientation(),
      this.wristRollPercentage() !== null ? this.wristRollPercentage().unpack() : null,
      this.panPosition() !== null ? this.panPosition().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.isPinching = this.isPinching();
    _o.rawPosition = this.rawPosition() !== null ? this.rawPosition().unpack() : null;
    _o.rawWristOrientation = this.rawWristOrientation();
    _o.wristRollPercentage = this.wristRollPercentage() !== null ? this.wristRollPercentage().unpack() : null;
    _o.panPosition = this.panPosition() !== null ? this.panPosition().unpack() : null;
  }
};
var SgEmgGestureStateFT = class {
  constructor(isPinching = false, rawPosition = null, rawWristOrientation = 0, wristRollPercentage = null, panPosition = null) {
    this.isPinching = isPinching;
    this.rawPosition = rawPosition;
    this.rawWristOrientation = rawWristOrientation;
    this.wristRollPercentage = wristRollPercentage;
    this.panPosition = panPosition;
  }
  pack(builder) {
    const wristRollPercentage = this.wristRollPercentage !== null ? this.wristRollPercentage.pack(builder) : 0;
    SgEmgGestureStateF.startSgEmgGestureStateF(builder);
    SgEmgGestureStateF.addIsPinching(builder, this.isPinching);
    SgEmgGestureStateF.addRawPosition(builder, this.rawPosition !== null ? this.rawPosition.pack(builder) : 0);
    SgEmgGestureStateF.addRawWristOrientation(builder, this.rawWristOrientation);
    SgEmgGestureStateF.addWristRollPercentage(builder, wristRollPercentage);
    SgEmgGestureStateF.addPanPosition(builder, this.panPosition !== null ? this.panPosition.pack(builder) : 0);
    return SgEmgGestureStateF.endSgEmgGestureStateF(builder);
  }
};

// src/gen/diamond/engine/speech-synthesis-response-f.ts
var SpeechSynthesisResponseF = class _SpeechSynthesisResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsSpeechSynthesisResponseF(bb, obj) {
    return (obj || new _SpeechSynthesisResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsSpeechSynthesisResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _SpeechSynthesisResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  indexPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  text(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  rangeStart() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readInt32(this.bb_pos + offset) : 0;
  }
  rangeLength() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readInt32(this.bb_pos + offset) : 0;
  }
  static startSpeechSynthesisResponseF(builder) {
    builder.startObject(4);
  }
  static addIndexPath(builder, indexPathOffset) {
    builder.addFieldOffset(0, indexPathOffset, 0);
  }
  static addText(builder, textOffset) {
    builder.addFieldOffset(1, textOffset, 0);
  }
  static addRangeStart(builder, rangeStart) {
    builder.addFieldInt32(2, rangeStart, 0);
  }
  static addRangeLength(builder, rangeLength) {
    builder.addFieldInt32(3, rangeLength, 0);
  }
  static endSpeechSynthesisResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createSpeechSynthesisResponseF(builder, indexPathOffset, textOffset, rangeStart, rangeLength) {
    _SpeechSynthesisResponseF.startSpeechSynthesisResponseF(builder);
    _SpeechSynthesisResponseF.addIndexPath(builder, indexPathOffset);
    _SpeechSynthesisResponseF.addText(builder, textOffset);
    _SpeechSynthesisResponseF.addRangeStart(builder, rangeStart);
    _SpeechSynthesisResponseF.addRangeLength(builder, rangeLength);
    return _SpeechSynthesisResponseF.endSpeechSynthesisResponseF(builder);
  }
  unpack() {
    return new SpeechSynthesisResponseFT(
      this.indexPath() !== null ? this.indexPath().unpack() : null,
      this.text(),
      this.rangeStart(),
      this.rangeLength()
    );
  }
  unpackTo(_o) {
    _o.indexPath = this.indexPath() !== null ? this.indexPath().unpack() : null;
    _o.text = this.text();
    _o.rangeStart = this.rangeStart();
    _o.rangeLength = this.rangeLength();
  }
};
var SpeechSynthesisResponseFT = class {
  constructor(indexPath = null, text = null, rangeStart = 0, rangeLength = 0) {
    this.indexPath = indexPath;
    this.text = text;
    this.rangeStart = rangeStart;
    this.rangeLength = rangeLength;
  }
  pack(builder) {
    const indexPath = this.indexPath !== null ? this.indexPath.pack(builder) : 0;
    const text = this.text !== null ? builder.createString(this.text) : 0;
    return SpeechSynthesisResponseF.createSpeechSynthesisResponseF(
      builder,
      indexPath,
      text,
      this.rangeStart,
      this.rangeLength
    );
  }
};

// src/gen/diamond/engine/idtouch.ts
var IDTouch = class _IDTouch {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsIDTouch(bb, obj) {
    return (obj || new _IDTouch()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsIDTouch(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _IDTouch()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new TouchF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startIDTouch(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, first) {
    builder.addFieldInt64(0, first, BigInt("0"));
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endIDTouch(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new IDTouchT(
      this.first(),
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first();
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var IDTouchT = class {
  constructor(first = BigInt("0"), second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const second = this.second !== null ? this.second.pack(builder) : 0;
    IDTouch.startIDTouch(builder);
    IDTouch.addFirst(builder, this.first);
    IDTouch.addSecond(builder, second);
    return IDTouch.endIDTouch(builder);
  }
};

// src/gen/diamond/engine/map-idtouch.ts
var MapIDTouch = class _MapIDTouch {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapIDTouch(bb, obj) {
    return (obj || new _MapIDTouch()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapIDTouch(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapIDTouch()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new IDTouch()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapIDTouch(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapIDTouch(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapIDTouch(builder, valueOffset) {
    _MapIDTouch.startMapIDTouch(builder);
    _MapIDTouch.addValue(builder, valueOffset);
    return _MapIDTouch.endMapIDTouch(builder);
  }
  unpack() {
    return new MapIDTouchT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapIDTouchT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapIDTouch.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapIDTouch.createMapIDTouch(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/touch-f.ts
var TouchF = class _TouchF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsTouchF(bb, obj) {
    return (obj || new _TouchF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsTouchF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _TouchF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  identifier() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  location(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  force() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  layerLocation(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  ancestorTouches(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new MapIDTouch()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  mouseButton() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* None */;
  }
  layerPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startTouchF(builder) {
    builder.startObject(7);
  }
  static addIdentifier(builder, identifier) {
    builder.addFieldInt64(0, identifier, BigInt("0"));
  }
  static addLocation(builder, locationOffset) {
    builder.addFieldStruct(1, locationOffset, 0);
  }
  static addForce(builder, force) {
    builder.addFieldFloat64(2, force, 0);
  }
  static addLayerLocation(builder, layerLocationOffset) {
    builder.addFieldStruct(3, layerLocationOffset, 0);
  }
  static addAncestorTouches(builder, ancestorTouchesOffset) {
    builder.addFieldOffset(4, ancestorTouchesOffset, 0);
  }
  static addMouseButton(builder, mouseButton) {
    builder.addFieldInt8(5, mouseButton, 0 /* None */);
  }
  static addLayerPath(builder, layerPathOffset) {
    builder.addFieldOffset(6, layerPathOffset, 0);
  }
  static endTouchF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new TouchFT2(
      this.identifier(),
      this.location() !== null ? this.location().unpack() : null,
      this.force(),
      this.layerLocation() !== null ? this.layerLocation().unpack() : null,
      this.ancestorTouches() !== null ? this.ancestorTouches().unpack() : null,
      this.mouseButton(),
      this.layerPath() !== null ? this.layerPath().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.identifier = this.identifier();
    _o.location = this.location() !== null ? this.location().unpack() : null;
    _o.force = this.force();
    _o.layerLocation = this.layerLocation() !== null ? this.layerLocation().unpack() : null;
    _o.ancestorTouches = this.ancestorTouches() !== null ? this.ancestorTouches().unpack() : null;
    _o.mouseButton = this.mouseButton();
    _o.layerPath = this.layerPath() !== null ? this.layerPath().unpack() : null;
  }
};
var TouchFT2 = class {
  constructor(identifier = BigInt("0"), location2 = null, force = 0, layerLocation = null, ancestorTouches = null, mouseButton = 0 /* None */, layerPath = null) {
    this.identifier = identifier;
    this.location = location2;
    this.force = force;
    this.layerLocation = layerLocation;
    this.ancestorTouches = ancestorTouches;
    this.mouseButton = mouseButton;
    this.layerPath = layerPath;
  }
  pack(builder) {
    const ancestorTouches = this.ancestorTouches !== null ? this.ancestorTouches.pack(builder) : 0;
    const layerPath = this.layerPath !== null ? this.layerPath.pack(builder) : 0;
    TouchF.startTouchF(builder);
    TouchF.addIdentifier(builder, this.identifier);
    TouchF.addLocation(builder, this.location !== null ? this.location.pack(builder) : 0);
    TouchF.addForce(builder, this.force);
    TouchF.addLayerLocation(builder, this.layerLocation !== null ? this.layerLocation.pack(builder) : 0);
    TouchF.addAncestorTouches(builder, ancestorTouches);
    TouchF.addMouseButton(builder, this.mouseButton);
    TouchF.addLayerPath(builder, layerPath);
    return TouchF.endTouchF(builder);
  }
};

// src/gen/diamond/engine/world-tracking-response-f.ts
var WorldTrackingResponseF = class _WorldTrackingResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWorldTrackingResponseF(bb, obj) {
    return (obj || new _WorldTrackingResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWorldTrackingResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WorldTrackingResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  indexPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  screenPoint(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  metadata(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  distance() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readFloat32(this.bb_pos + offset) : 0;
  }
  static startWorldTrackingResponseF(builder) {
    builder.startObject(4);
  }
  static addIndexPath(builder, indexPathOffset) {
    builder.addFieldOffset(0, indexPathOffset, 0);
  }
  static addScreenPoint(builder, screenPointOffset) {
    builder.addFieldStruct(1, screenPointOffset, 0);
  }
  static addMetadata(builder, metadataOffset) {
    builder.addFieldOffset(2, metadataOffset, 0);
  }
  static addDistance(builder, distance) {
    builder.addFieldFloat32(3, distance, 0);
  }
  static endWorldTrackingResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new WorldTrackingResponseFT(
      this.indexPath() !== null ? this.indexPath().unpack() : null,
      this.screenPoint() !== null ? this.screenPoint().unpack() : null,
      this.metadata(),
      this.distance()
    );
  }
  unpackTo(_o) {
    _o.indexPath = this.indexPath() !== null ? this.indexPath().unpack() : null;
    _o.screenPoint = this.screenPoint() !== null ? this.screenPoint().unpack() : null;
    _o.metadata = this.metadata();
    _o.distance = this.distance();
  }
};
var WorldTrackingResponseFT = class {
  constructor(indexPath = null, screenPoint = null, metadata = null, distance = 0) {
    this.indexPath = indexPath;
    this.screenPoint = screenPoint;
    this.metadata = metadata;
    this.distance = distance;
  }
  pack(builder) {
    const indexPath = this.indexPath !== null ? this.indexPath.pack(builder) : 0;
    const metadata = this.metadata !== null ? builder.createString(this.metadata) : 0;
    WorldTrackingResponseF.startWorldTrackingResponseF(builder);
    WorldTrackingResponseF.addIndexPath(builder, indexPath);
    WorldTrackingResponseF.addScreenPoint(builder, this.screenPoint !== null ? this.screenPoint.pack(builder) : 0);
    WorldTrackingResponseF.addMetadata(builder, metadata);
    WorldTrackingResponseF.addDistance(builder, this.distance);
    return WorldTrackingResponseF.endWorldTrackingResponseF(builder);
  }
};

// src/gen/diamond/engine/wire-renderer-update-input-request-f.ts
var WireRendererUpdateInputRequestF = class _WireRendererUpdateInputRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireRendererUpdateInputRequestF(bb, obj) {
    return (obj || new _WireRendererUpdateInputRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireRendererUpdateInputRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireRendererUpdateInputRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  isPrimary() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  currentTouches(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new TouchF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  currentTouchesLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  trackpadTouches(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new TouchF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  trackpadTouchesLength() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  keysDown(index, optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.__string(this.bb.__vector(this.bb_pos + offset) + index * 4, optionalEncoding) : null;
  }
  keysDownLength() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  clientButtons(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new ClientButtonsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  mousePosition(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new TouchF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  mouseHovers(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new TouchF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  mouseHoversLength() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  motion(obj) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? (obj || new RendererMotionInfoF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  gameController(obj) {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? (obj || new GameControllerF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  textInput(obj) {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? (obj || new RendererTextInputF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  deviceOrientation() {
    const offset = this.bb.__offset(this.bb_pos, 24);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  interfaceOrientation() {
    const offset = this.bb.__offset(this.bb_pos, 26);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  photoLibrary(obj) {
    const offset = this.bb.__offset(this.bb_pos, 28);
    return offset ? (obj || new PhotoLibraryF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  locationInfo(obj) {
    const offset = this.bb.__offset(this.bb_pos, 30);
    return offset ? (obj || new LocationInfoF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  appearance() {
    const offset = this.bb.__offset(this.bb_pos, 32);
    return offset ? this.bb.readInt32(this.bb_pos + offset) : 0 /* Light */;
  }
  frameNumber() {
    const offset = this.bb.__offset(this.bb_pos, 34);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  timedAssetInfos(obj) {
    const offset = this.bb.__offset(this.bb_pos, 36);
    return offset ? (obj || new MapPatchIndexPathTimedAssetInfo()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  audioMeteringInfos(obj) {
    const offset = this.bb.__offset(this.bb_pos, 38);
    return offset ? (obj || new MapPatchIndexPathAudioMeteringInfo()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  audioStreamingInfos(obj) {
    const offset = this.bb.__offset(this.bb_pos, 40);
    return offset ? (obj || new MapPatchIndexPathAudioStreamingInfo()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  mouseScrollingDelta(obj) {
    const offset = this.bb.__offset(this.bb_pos, 42);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  detectedFeatures(obj) {
    const offset = this.bb.__offset(this.bb_pos, 44);
    return offset ? (obj || new MapPatchIndexPathDetectedFeature()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  openUrlresponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 48);
    return offset ? (obj || new OpenURLResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  headphoneMotion(obj) {
    const offset = this.bb.__offset(this.bb_pos, 50);
    return offset ? (obj || new RendererMotionInfoF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  dataChannelResponses(obj) {
    const offset = this.bb.__offset(this.bb_pos, 54);
    return offset ? (obj || new MapDataChannelConnectionEventResponse()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  bluetoothInfo(obj) {
    const offset = this.bb.__offset(this.bb_pos, 56);
    return offset ? (obj || new BluetoothInfoF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  sgEmgGestureState(obj) {
    const offset = this.bb.__offset(this.bb_pos, 58);
    return offset ? (obj || new SgEmgGestureStateF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  speechSynthesisResponses(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 60);
    return offset ? (obj || new SpeechSynthesisResponseF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  speechSynthesisResponsesLength() {
    const offset = this.bb.__offset(this.bb_pos, 60);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  worldTrackingResponses(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 62);
    return offset ? (obj || new WorldTrackingResponseF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  worldTrackingResponsesLength() {
    const offset = this.bb.__offset(this.bb_pos, 62);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  mapViewOutputs(obj) {
    const offset = this.bb.__offset(this.bb_pos, 64);
    return offset ? (obj || new MapPatchIndexPathMapViewOutput()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startWireRendererUpdateInputRequestF(builder) {
    builder.startObject(31);
  }
  static addIsPrimary(builder, isPrimary) {
    builder.addFieldInt8(0, +isPrimary, 0);
  }
  static addCurrentTouches(builder, currentTouchesOffset) {
    builder.addFieldOffset(1, currentTouchesOffset, 0);
  }
  static createCurrentTouchesVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startCurrentTouchesVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addTrackpadTouches(builder, trackpadTouchesOffset) {
    builder.addFieldOffset(2, trackpadTouchesOffset, 0);
  }
  static createTrackpadTouchesVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startTrackpadTouchesVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addKeysDown(builder, keysDownOffset) {
    builder.addFieldOffset(3, keysDownOffset, 0);
  }
  static createKeysDownVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startKeysDownVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addClientButtons(builder, clientButtonsOffset) {
    builder.addFieldOffset(4, clientButtonsOffset, 0);
  }
  static addMousePosition(builder, mousePositionOffset) {
    builder.addFieldOffset(5, mousePositionOffset, 0);
  }
  static addMouseHovers(builder, mouseHoversOffset) {
    builder.addFieldOffset(6, mouseHoversOffset, 0);
  }
  static createMouseHoversVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startMouseHoversVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addMotion(builder, motionOffset) {
    builder.addFieldOffset(7, motionOffset, 0);
  }
  static addGameController(builder, gameControllerOffset) {
    builder.addFieldOffset(8, gameControllerOffset, 0);
  }
  static addTextInput(builder, textInputOffset) {
    builder.addFieldOffset(9, textInputOffset, 0);
  }
  static addDeviceOrientation(builder, deviceOrientation) {
    builder.addFieldInt64(10, deviceOrientation, BigInt("0"));
  }
  static addInterfaceOrientation(builder, interfaceOrientation) {
    builder.addFieldInt64(11, interfaceOrientation, BigInt("0"));
  }
  static addPhotoLibrary(builder, photoLibraryOffset) {
    builder.addFieldOffset(12, photoLibraryOffset, 0);
  }
  static addLocationInfo(builder, locationInfoOffset) {
    builder.addFieldOffset(13, locationInfoOffset, 0);
  }
  static addAppearance(builder, appearance) {
    builder.addFieldInt32(14, appearance, 0 /* Light */);
  }
  static addFrameNumber(builder, frameNumber) {
    builder.addFieldInt64(15, frameNumber, BigInt("0"));
  }
  static addTimedAssetInfos(builder, timedAssetInfosOffset) {
    builder.addFieldOffset(16, timedAssetInfosOffset, 0);
  }
  static addAudioMeteringInfos(builder, audioMeteringInfosOffset) {
    builder.addFieldOffset(17, audioMeteringInfosOffset, 0);
  }
  static addAudioStreamingInfos(builder, audioStreamingInfosOffset) {
    builder.addFieldOffset(18, audioStreamingInfosOffset, 0);
  }
  static addMouseScrollingDelta(builder, mouseScrollingDeltaOffset) {
    builder.addFieldStruct(19, mouseScrollingDeltaOffset, 0);
  }
  static addDetectedFeatures(builder, detectedFeaturesOffset) {
    builder.addFieldOffset(20, detectedFeaturesOffset, 0);
  }
  static addOpenUrlresponse(builder, openUrlresponseOffset) {
    builder.addFieldOffset(22, openUrlresponseOffset, 0);
  }
  static addHeadphoneMotion(builder, headphoneMotionOffset) {
    builder.addFieldOffset(23, headphoneMotionOffset, 0);
  }
  static addDataChannelResponses(builder, dataChannelResponsesOffset) {
    builder.addFieldOffset(25, dataChannelResponsesOffset, 0);
  }
  static addBluetoothInfo(builder, bluetoothInfoOffset) {
    builder.addFieldOffset(26, bluetoothInfoOffset, 0);
  }
  static addSgEmgGestureState(builder, sgEmgGestureStateOffset) {
    builder.addFieldOffset(27, sgEmgGestureStateOffset, 0);
  }
  static addSpeechSynthesisResponses(builder, speechSynthesisResponsesOffset) {
    builder.addFieldOffset(28, speechSynthesisResponsesOffset, 0);
  }
  static createSpeechSynthesisResponsesVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startSpeechSynthesisResponsesVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addWorldTrackingResponses(builder, worldTrackingResponsesOffset) {
    builder.addFieldOffset(29, worldTrackingResponsesOffset, 0);
  }
  static createWorldTrackingResponsesVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startWorldTrackingResponsesVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addMapViewOutputs(builder, mapViewOutputsOffset) {
    builder.addFieldOffset(30, mapViewOutputsOffset, 0);
  }
  static endWireRendererUpdateInputRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static finishWireRendererUpdateInputRequestFBuffer(builder, offset) {
    builder.finish(offset);
  }
  static finishSizePrefixedWireRendererUpdateInputRequestFBuffer(builder, offset) {
    builder.finish(offset, void 0, true);
  }
  unpack() {
    return new WireRendererUpdateInputRequestFT(
      this.isPrimary(),
      this.bb.createObjList(this.currentTouches.bind(this), this.currentTouchesLength()),
      this.bb.createObjList(this.trackpadTouches.bind(this), this.trackpadTouchesLength()),
      this.bb.createScalarList(this.keysDown.bind(this), this.keysDownLength()),
      this.clientButtons() !== null ? this.clientButtons().unpack() : null,
      this.mousePosition() !== null ? this.mousePosition().unpack() : null,
      this.bb.createObjList(this.mouseHovers.bind(this), this.mouseHoversLength()),
      this.motion() !== null ? this.motion().unpack() : null,
      this.gameController() !== null ? this.gameController().unpack() : null,
      this.textInput() !== null ? this.textInput().unpack() : null,
      this.deviceOrientation(),
      this.interfaceOrientation(),
      this.photoLibrary() !== null ? this.photoLibrary().unpack() : null,
      this.locationInfo() !== null ? this.locationInfo().unpack() : null,
      this.appearance(),
      this.frameNumber(),
      this.timedAssetInfos() !== null ? this.timedAssetInfos().unpack() : null,
      this.audioMeteringInfos() !== null ? this.audioMeteringInfos().unpack() : null,
      this.audioStreamingInfos() !== null ? this.audioStreamingInfos().unpack() : null,
      this.mouseScrollingDelta() !== null ? this.mouseScrollingDelta().unpack() : null,
      this.detectedFeatures() !== null ? this.detectedFeatures().unpack() : null,
      this.openUrlresponse() !== null ? this.openUrlresponse().unpack() : null,
      this.headphoneMotion() !== null ? this.headphoneMotion().unpack() : null,
      this.dataChannelResponses() !== null ? this.dataChannelResponses().unpack() : null,
      this.bluetoothInfo() !== null ? this.bluetoothInfo().unpack() : null,
      this.sgEmgGestureState() !== null ? this.sgEmgGestureState().unpack() : null,
      this.bb.createObjList(this.speechSynthesisResponses.bind(this), this.speechSynthesisResponsesLength()),
      this.bb.createObjList(this.worldTrackingResponses.bind(this), this.worldTrackingResponsesLength()),
      this.mapViewOutputs() !== null ? this.mapViewOutputs().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.isPrimary = this.isPrimary();
    _o.currentTouches = this.bb.createObjList(this.currentTouches.bind(this), this.currentTouchesLength());
    _o.trackpadTouches = this.bb.createObjList(this.trackpadTouches.bind(this), this.trackpadTouchesLength());
    _o.keysDown = this.bb.createScalarList(this.keysDown.bind(this), this.keysDownLength());
    _o.clientButtons = this.clientButtons() !== null ? this.clientButtons().unpack() : null;
    _o.mousePosition = this.mousePosition() !== null ? this.mousePosition().unpack() : null;
    _o.mouseHovers = this.bb.createObjList(this.mouseHovers.bind(this), this.mouseHoversLength());
    _o.motion = this.motion() !== null ? this.motion().unpack() : null;
    _o.gameController = this.gameController() !== null ? this.gameController().unpack() : null;
    _o.textInput = this.textInput() !== null ? this.textInput().unpack() : null;
    _o.deviceOrientation = this.deviceOrientation();
    _o.interfaceOrientation = this.interfaceOrientation();
    _o.photoLibrary = this.photoLibrary() !== null ? this.photoLibrary().unpack() : null;
    _o.locationInfo = this.locationInfo() !== null ? this.locationInfo().unpack() : null;
    _o.appearance = this.appearance();
    _o.frameNumber = this.frameNumber();
    _o.timedAssetInfos = this.timedAssetInfos() !== null ? this.timedAssetInfos().unpack() : null;
    _o.audioMeteringInfos = this.audioMeteringInfos() !== null ? this.audioMeteringInfos().unpack() : null;
    _o.audioStreamingInfos = this.audioStreamingInfos() !== null ? this.audioStreamingInfos().unpack() : null;
    _o.mouseScrollingDelta = this.mouseScrollingDelta() !== null ? this.mouseScrollingDelta().unpack() : null;
    _o.detectedFeatures = this.detectedFeatures() !== null ? this.detectedFeatures().unpack() : null;
    _o.openUrlresponse = this.openUrlresponse() !== null ? this.openUrlresponse().unpack() : null;
    _o.headphoneMotion = this.headphoneMotion() !== null ? this.headphoneMotion().unpack() : null;
    _o.dataChannelResponses = this.dataChannelResponses() !== null ? this.dataChannelResponses().unpack() : null;
    _o.bluetoothInfo = this.bluetoothInfo() !== null ? this.bluetoothInfo().unpack() : null;
    _o.sgEmgGestureState = this.sgEmgGestureState() !== null ? this.sgEmgGestureState().unpack() : null;
    _o.speechSynthesisResponses = this.bb.createObjList(this.speechSynthesisResponses.bind(this), this.speechSynthesisResponsesLength());
    _o.worldTrackingResponses = this.bb.createObjList(this.worldTrackingResponses.bind(this), this.worldTrackingResponsesLength());
    _o.mapViewOutputs = this.mapViewOutputs() !== null ? this.mapViewOutputs().unpack() : null;
  }
};
var WireRendererUpdateInputRequestFT = class {
  constructor(isPrimary = false, currentTouches = [], trackpadTouches = [], keysDown = [], clientButtons = null, mousePosition = null, mouseHovers = [], motion = null, gameController = null, textInput = null, deviceOrientation = BigInt("0"), interfaceOrientation = BigInt("0"), photoLibrary = null, locationInfo = null, appearance = 0 /* Light */, frameNumber = BigInt("0"), timedAssetInfos = null, audioMeteringInfos = null, audioStreamingInfos = null, mouseScrollingDelta = null, detectedFeatures = null, openUrlresponse = null, headphoneMotion = null, dataChannelResponses = null, bluetoothInfo = null, sgEmgGestureState = null, speechSynthesisResponses = [], worldTrackingResponses = [], mapViewOutputs = null) {
    this.isPrimary = isPrimary;
    this.currentTouches = currentTouches;
    this.trackpadTouches = trackpadTouches;
    this.keysDown = keysDown;
    this.clientButtons = clientButtons;
    this.mousePosition = mousePosition;
    this.mouseHovers = mouseHovers;
    this.motion = motion;
    this.gameController = gameController;
    this.textInput = textInput;
    this.deviceOrientation = deviceOrientation;
    this.interfaceOrientation = interfaceOrientation;
    this.photoLibrary = photoLibrary;
    this.locationInfo = locationInfo;
    this.appearance = appearance;
    this.frameNumber = frameNumber;
    this.timedAssetInfos = timedAssetInfos;
    this.audioMeteringInfos = audioMeteringInfos;
    this.audioStreamingInfos = audioStreamingInfos;
    this.mouseScrollingDelta = mouseScrollingDelta;
    this.detectedFeatures = detectedFeatures;
    this.openUrlresponse = openUrlresponse;
    this.headphoneMotion = headphoneMotion;
    this.dataChannelResponses = dataChannelResponses;
    this.bluetoothInfo = bluetoothInfo;
    this.sgEmgGestureState = sgEmgGestureState;
    this.speechSynthesisResponses = speechSynthesisResponses;
    this.worldTrackingResponses = worldTrackingResponses;
    this.mapViewOutputs = mapViewOutputs;
  }
  pack(builder) {
    const currentTouches = WireRendererUpdateInputRequestF.createCurrentTouchesVector(builder, builder.createObjectOffsetList(this.currentTouches));
    const trackpadTouches = WireRendererUpdateInputRequestF.createTrackpadTouchesVector(builder, builder.createObjectOffsetList(this.trackpadTouches));
    const keysDown = WireRendererUpdateInputRequestF.createKeysDownVector(builder, builder.createObjectOffsetList(this.keysDown));
    const clientButtons = this.clientButtons !== null ? this.clientButtons.pack(builder) : 0;
    const mousePosition = this.mousePosition !== null ? this.mousePosition.pack(builder) : 0;
    const mouseHovers = WireRendererUpdateInputRequestF.createMouseHoversVector(builder, builder.createObjectOffsetList(this.mouseHovers));
    const motion = this.motion !== null ? this.motion.pack(builder) : 0;
    const gameController = this.gameController !== null ? this.gameController.pack(builder) : 0;
    const textInput = this.textInput !== null ? this.textInput.pack(builder) : 0;
    const photoLibrary = this.photoLibrary !== null ? this.photoLibrary.pack(builder) : 0;
    const locationInfo = this.locationInfo !== null ? this.locationInfo.pack(builder) : 0;
    const timedAssetInfos = this.timedAssetInfos !== null ? this.timedAssetInfos.pack(builder) : 0;
    const audioMeteringInfos = this.audioMeteringInfos !== null ? this.audioMeteringInfos.pack(builder) : 0;
    const audioStreamingInfos = this.audioStreamingInfos !== null ? this.audioStreamingInfos.pack(builder) : 0;
    const detectedFeatures = this.detectedFeatures !== null ? this.detectedFeatures.pack(builder) : 0;
    const openUrlresponse = this.openUrlresponse !== null ? this.openUrlresponse.pack(builder) : 0;
    const headphoneMotion = this.headphoneMotion !== null ? this.headphoneMotion.pack(builder) : 0;
    const dataChannelResponses = this.dataChannelResponses !== null ? this.dataChannelResponses.pack(builder) : 0;
    const bluetoothInfo = this.bluetoothInfo !== null ? this.bluetoothInfo.pack(builder) : 0;
    const sgEmgGestureState = this.sgEmgGestureState !== null ? this.sgEmgGestureState.pack(builder) : 0;
    const speechSynthesisResponses = WireRendererUpdateInputRequestF.createSpeechSynthesisResponsesVector(builder, builder.createObjectOffsetList(this.speechSynthesisResponses));
    const worldTrackingResponses = WireRendererUpdateInputRequestF.createWorldTrackingResponsesVector(builder, builder.createObjectOffsetList(this.worldTrackingResponses));
    const mapViewOutputs = this.mapViewOutputs !== null ? this.mapViewOutputs.pack(builder) : 0;
    WireRendererUpdateInputRequestF.startWireRendererUpdateInputRequestF(builder);
    WireRendererUpdateInputRequestF.addIsPrimary(builder, this.isPrimary);
    WireRendererUpdateInputRequestF.addCurrentTouches(builder, currentTouches);
    WireRendererUpdateInputRequestF.addTrackpadTouches(builder, trackpadTouches);
    WireRendererUpdateInputRequestF.addKeysDown(builder, keysDown);
    WireRendererUpdateInputRequestF.addClientButtons(builder, clientButtons);
    WireRendererUpdateInputRequestF.addMousePosition(builder, mousePosition);
    WireRendererUpdateInputRequestF.addMouseHovers(builder, mouseHovers);
    WireRendererUpdateInputRequestF.addMotion(builder, motion);
    WireRendererUpdateInputRequestF.addGameController(builder, gameController);
    WireRendererUpdateInputRequestF.addTextInput(builder, textInput);
    WireRendererUpdateInputRequestF.addDeviceOrientation(builder, this.deviceOrientation);
    WireRendererUpdateInputRequestF.addInterfaceOrientation(builder, this.interfaceOrientation);
    WireRendererUpdateInputRequestF.addPhotoLibrary(builder, photoLibrary);
    WireRendererUpdateInputRequestF.addLocationInfo(builder, locationInfo);
    WireRendererUpdateInputRequestF.addAppearance(builder, this.appearance);
    WireRendererUpdateInputRequestF.addFrameNumber(builder, this.frameNumber);
    WireRendererUpdateInputRequestF.addTimedAssetInfos(builder, timedAssetInfos);
    WireRendererUpdateInputRequestF.addAudioMeteringInfos(builder, audioMeteringInfos);
    WireRendererUpdateInputRequestF.addAudioStreamingInfos(builder, audioStreamingInfos);
    WireRendererUpdateInputRequestF.addMouseScrollingDelta(builder, this.mouseScrollingDelta !== null ? this.mouseScrollingDelta.pack(builder) : 0);
    WireRendererUpdateInputRequestF.addDetectedFeatures(builder, detectedFeatures);
    WireRendererUpdateInputRequestF.addOpenUrlresponse(builder, openUrlresponse);
    WireRendererUpdateInputRequestF.addHeadphoneMotion(builder, headphoneMotion);
    WireRendererUpdateInputRequestF.addDataChannelResponses(builder, dataChannelResponses);
    WireRendererUpdateInputRequestF.addBluetoothInfo(builder, bluetoothInfo);
    WireRendererUpdateInputRequestF.addSgEmgGestureState(builder, sgEmgGestureState);
    WireRendererUpdateInputRequestF.addSpeechSynthesisResponses(builder, speechSynthesisResponses);
    WireRendererUpdateInputRequestF.addWorldTrackingResponses(builder, worldTrackingResponses);
    WireRendererUpdateInputRequestF.addMapViewOutputs(builder, mapViewOutputs);
    return WireRendererUpdateInputRequestF.endWireRendererUpdateInputRequestF(builder);
  }
};

// src/gen/diamond/engine/wire-set-render-disabled-artboards-request-f.ts
var WireSetRenderDisabledArtboardsRequestF = class _WireSetRenderDisabledArtboardsRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireSetRenderDisabledArtboardsRequestF(bb, obj) {
    return (obj || new _WireSetRenderDisabledArtboardsRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireSetRenderDisabledArtboardsRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireSetRenderDisabledArtboardsRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  shouldRenderDisabledArtboards() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  static startWireSetRenderDisabledArtboardsRequestF(builder) {
    builder.startObject(1);
  }
  static addShouldRenderDisabledArtboards(builder, shouldRenderDisabledArtboards) {
    builder.addFieldInt8(0, +shouldRenderDisabledArtboards, 0);
  }
  static endWireSetRenderDisabledArtboardsRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireSetRenderDisabledArtboardsRequestF(builder, shouldRenderDisabledArtboards) {
    _WireSetRenderDisabledArtboardsRequestF.startWireSetRenderDisabledArtboardsRequestF(builder);
    _WireSetRenderDisabledArtboardsRequestF.addShouldRenderDisabledArtboards(builder, shouldRenderDisabledArtboards);
    return _WireSetRenderDisabledArtboardsRequestF.endWireSetRenderDisabledArtboardsRequestF(builder);
  }
  unpack() {
    return new WireSetRenderDisabledArtboardsRequestFT(
      this.shouldRenderDisabledArtboards()
    );
  }
  unpackTo(_o) {
    _o.shouldRenderDisabledArtboards = this.shouldRenderDisabledArtboards();
  }
};
var WireSetRenderDisabledArtboardsRequestFT = class {
  constructor(shouldRenderDisabledArtboards = false) {
    this.shouldRenderDisabledArtboards = shouldRenderDisabledArtboards;
  }
  pack(builder) {
    return WireSetRenderDisabledArtboardsRequestF.createWireSetRenderDisabledArtboardsRequestF(
      builder,
      this.shouldRenderDisabledArtboards
    );
  }
};

// src/gen/diamond/engine/wire-step-request-f.ts
var WireStepRequestF = class _WireStepRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireStepRequestF(bb, obj) {
    return (obj || new _WireStepRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireStepRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireStepRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireStepRequestF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireStepRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireStepRequestF(builder, o_) {
    _WireStepRequestF.startWireStepRequestF(builder);
    _WireStepRequestF.addO_(builder, o_);
    return _WireStepRequestF.endWireStepRequestF(builder);
  }
  unpack() {
    return new WireStepRequestFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireStepRequestFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireStepRequestF.createWireStepRequestF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/wire-renderer-request-f.ts
var WireRendererRequestF = class _WireRendererRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireRendererRequestF(bb, obj) {
    return (obj || new _WireRendererRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireRendererRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireRendererRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  requestId() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  requestType() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNKNOWN */;
  }
  currentTime() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  measurePerformance() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  getLayersRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new WireGetLayersRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getSoundsRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new WireGetSoundsRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getMediaCapturesRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new WireGetMediaCapturesRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getResourceRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? (obj || new WireGetResourceRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  putResourceRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? (obj || new WirePutResourceRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  stepRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? (obj || new WireStepRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  updateInputRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 24);
    return offset ? (obj || new WireRendererUpdateInputRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getConfigRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 26);
    return offset ? (obj || new WireGetConfigRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  setRenderDisabledArtboardsRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 28);
    return offset ? (obj || new WireSetRenderDisabledArtboardsRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  observeExecutionRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 30);
    return offset ? (obj || new WireEvaluatorObserveExecutionRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getGpssettingsRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 32);
    return offset ? (obj || new WireGetGPSSettingsRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getMotionDataInfoRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 34);
    return offset ? (obj || new WireGetMotionDataInfoRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getMouseCursorRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 36);
    return offset ? (obj || new WireGetMouseCursorRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getOpenUrlrequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 40);
    return offset ? (obj || new WireGetOpenURLRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getDataChannelRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 44);
    return offset ? (obj || new WireGetDataChannelInfoRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getBluetoothRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 46);
    return offset ? (obj || new WireGetBluetoothInfoRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getSpeechSynthesisRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 48);
    return offset ? (obj || new WireGetSpeechSynthesisInfoRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getWorldTrackingRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 50);
    return offset ? (obj || new WireGetWorldTrackingInfoRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  snapshotExecutionRequest(obj) {
    const offset = this.bb.__offset(this.bb_pos, 52);
    return offset ? (obj || new WireEvaluatorSnapshotExecutionRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startWireRendererRequestF(builder) {
    builder.startObject(25);
  }
  static addRequestId(builder, requestId) {
    builder.addFieldInt64(0, requestId, BigInt("0"));
  }
  static addRequestType(builder, requestType) {
    builder.addFieldInt8(1, requestType, 0 /* UNKNOWN */);
  }
  static addCurrentTime(builder, currentTime) {
    builder.addFieldFloat64(2, currentTime, 0);
  }
  static addMeasurePerformance(builder, measurePerformance) {
    builder.addFieldInt8(3, +measurePerformance, 0);
  }
  static addGetLayersRequest(builder, getLayersRequestOffset) {
    builder.addFieldOffset(4, getLayersRequestOffset, 0);
  }
  static addGetSoundsRequest(builder, getSoundsRequestOffset) {
    builder.addFieldOffset(5, getSoundsRequestOffset, 0);
  }
  static addGetMediaCapturesRequest(builder, getMediaCapturesRequestOffset) {
    builder.addFieldOffset(6, getMediaCapturesRequestOffset, 0);
  }
  static addGetResourceRequest(builder, getResourceRequestOffset) {
    builder.addFieldOffset(7, getResourceRequestOffset, 0);
  }
  static addPutResourceRequest(builder, putResourceRequestOffset) {
    builder.addFieldOffset(8, putResourceRequestOffset, 0);
  }
  static addStepRequest(builder, stepRequestOffset) {
    builder.addFieldOffset(9, stepRequestOffset, 0);
  }
  static addUpdateInputRequest(builder, updateInputRequestOffset) {
    builder.addFieldOffset(10, updateInputRequestOffset, 0);
  }
  static addGetConfigRequest(builder, getConfigRequestOffset) {
    builder.addFieldOffset(11, getConfigRequestOffset, 0);
  }
  static addSetRenderDisabledArtboardsRequest(builder, setRenderDisabledArtboardsRequestOffset) {
    builder.addFieldOffset(12, setRenderDisabledArtboardsRequestOffset, 0);
  }
  static addObserveExecutionRequest(builder, observeExecutionRequestOffset) {
    builder.addFieldOffset(13, observeExecutionRequestOffset, 0);
  }
  static addGetGpssettingsRequest(builder, getGpssettingsRequestOffset) {
    builder.addFieldOffset(14, getGpssettingsRequestOffset, 0);
  }
  static addGetMotionDataInfoRequest(builder, getMotionDataInfoRequestOffset) {
    builder.addFieldOffset(15, getMotionDataInfoRequestOffset, 0);
  }
  static addGetMouseCursorRequest(builder, getMouseCursorRequestOffset) {
    builder.addFieldOffset(16, getMouseCursorRequestOffset, 0);
  }
  static addGetOpenUrlrequest(builder, getOpenUrlrequestOffset) {
    builder.addFieldOffset(18, getOpenUrlrequestOffset, 0);
  }
  static addGetDataChannelRequest(builder, getDataChannelRequestOffset) {
    builder.addFieldOffset(20, getDataChannelRequestOffset, 0);
  }
  static addGetBluetoothRequest(builder, getBluetoothRequestOffset) {
    builder.addFieldOffset(21, getBluetoothRequestOffset, 0);
  }
  static addGetSpeechSynthesisRequest(builder, getSpeechSynthesisRequestOffset) {
    builder.addFieldOffset(22, getSpeechSynthesisRequestOffset, 0);
  }
  static addGetWorldTrackingRequest(builder, getWorldTrackingRequestOffset) {
    builder.addFieldOffset(23, getWorldTrackingRequestOffset, 0);
  }
  static addSnapshotExecutionRequest(builder, snapshotExecutionRequestOffset) {
    builder.addFieldOffset(24, snapshotExecutionRequestOffset, 0);
  }
  static endWireRendererRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new WireRendererRequestFT(
      this.requestId(),
      this.requestType(),
      this.currentTime(),
      this.measurePerformance(),
      this.getLayersRequest() !== null ? this.getLayersRequest().unpack() : null,
      this.getSoundsRequest() !== null ? this.getSoundsRequest().unpack() : null,
      this.getMediaCapturesRequest() !== null ? this.getMediaCapturesRequest().unpack() : null,
      this.getResourceRequest() !== null ? this.getResourceRequest().unpack() : null,
      this.putResourceRequest() !== null ? this.putResourceRequest().unpack() : null,
      this.stepRequest() !== null ? this.stepRequest().unpack() : null,
      this.updateInputRequest() !== null ? this.updateInputRequest().unpack() : null,
      this.getConfigRequest() !== null ? this.getConfigRequest().unpack() : null,
      this.setRenderDisabledArtboardsRequest() !== null ? this.setRenderDisabledArtboardsRequest().unpack() : null,
      this.observeExecutionRequest() !== null ? this.observeExecutionRequest().unpack() : null,
      this.getGpssettingsRequest() !== null ? this.getGpssettingsRequest().unpack() : null,
      this.getMotionDataInfoRequest() !== null ? this.getMotionDataInfoRequest().unpack() : null,
      this.getMouseCursorRequest() !== null ? this.getMouseCursorRequest().unpack() : null,
      this.getOpenUrlrequest() !== null ? this.getOpenUrlrequest().unpack() : null,
      this.getDataChannelRequest() !== null ? this.getDataChannelRequest().unpack() : null,
      this.getBluetoothRequest() !== null ? this.getBluetoothRequest().unpack() : null,
      this.getSpeechSynthesisRequest() !== null ? this.getSpeechSynthesisRequest().unpack() : null,
      this.getWorldTrackingRequest() !== null ? this.getWorldTrackingRequest().unpack() : null,
      this.snapshotExecutionRequest() !== null ? this.snapshotExecutionRequest().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.requestId = this.requestId();
    _o.requestType = this.requestType();
    _o.currentTime = this.currentTime();
    _o.measurePerformance = this.measurePerformance();
    _o.getLayersRequest = this.getLayersRequest() !== null ? this.getLayersRequest().unpack() : null;
    _o.getSoundsRequest = this.getSoundsRequest() !== null ? this.getSoundsRequest().unpack() : null;
    _o.getMediaCapturesRequest = this.getMediaCapturesRequest() !== null ? this.getMediaCapturesRequest().unpack() : null;
    _o.getResourceRequest = this.getResourceRequest() !== null ? this.getResourceRequest().unpack() : null;
    _o.putResourceRequest = this.putResourceRequest() !== null ? this.putResourceRequest().unpack() : null;
    _o.stepRequest = this.stepRequest() !== null ? this.stepRequest().unpack() : null;
    _o.updateInputRequest = this.updateInputRequest() !== null ? this.updateInputRequest().unpack() : null;
    _o.getConfigRequest = this.getConfigRequest() !== null ? this.getConfigRequest().unpack() : null;
    _o.setRenderDisabledArtboardsRequest = this.setRenderDisabledArtboardsRequest() !== null ? this.setRenderDisabledArtboardsRequest().unpack() : null;
    _o.observeExecutionRequest = this.observeExecutionRequest() !== null ? this.observeExecutionRequest().unpack() : null;
    _o.getGpssettingsRequest = this.getGpssettingsRequest() !== null ? this.getGpssettingsRequest().unpack() : null;
    _o.getMotionDataInfoRequest = this.getMotionDataInfoRequest() !== null ? this.getMotionDataInfoRequest().unpack() : null;
    _o.getMouseCursorRequest = this.getMouseCursorRequest() !== null ? this.getMouseCursorRequest().unpack() : null;
    _o.getOpenUrlrequest = this.getOpenUrlrequest() !== null ? this.getOpenUrlrequest().unpack() : null;
    _o.getDataChannelRequest = this.getDataChannelRequest() !== null ? this.getDataChannelRequest().unpack() : null;
    _o.getBluetoothRequest = this.getBluetoothRequest() !== null ? this.getBluetoothRequest().unpack() : null;
    _o.getSpeechSynthesisRequest = this.getSpeechSynthesisRequest() !== null ? this.getSpeechSynthesisRequest().unpack() : null;
    _o.getWorldTrackingRequest = this.getWorldTrackingRequest() !== null ? this.getWorldTrackingRequest().unpack() : null;
    _o.snapshotExecutionRequest = this.snapshotExecutionRequest() !== null ? this.snapshotExecutionRequest().unpack() : null;
  }
};
var WireRendererRequestFT = class {
  constructor(requestId = BigInt("0"), requestType = 0 /* UNKNOWN */, currentTime = 0, measurePerformance = false, getLayersRequest = null, getSoundsRequest = null, getMediaCapturesRequest = null, getResourceRequest = null, putResourceRequest = null, stepRequest = null, updateInputRequest = null, getConfigRequest = null, setRenderDisabledArtboardsRequest = null, observeExecutionRequest = null, getGpssettingsRequest = null, getMotionDataInfoRequest = null, getMouseCursorRequest = null, getOpenUrlrequest = null, getDataChannelRequest = null, getBluetoothRequest = null, getSpeechSynthesisRequest = null, getWorldTrackingRequest = null, snapshotExecutionRequest = null) {
    this.requestId = requestId;
    this.requestType = requestType;
    this.currentTime = currentTime;
    this.measurePerformance = measurePerformance;
    this.getLayersRequest = getLayersRequest;
    this.getSoundsRequest = getSoundsRequest;
    this.getMediaCapturesRequest = getMediaCapturesRequest;
    this.getResourceRequest = getResourceRequest;
    this.putResourceRequest = putResourceRequest;
    this.stepRequest = stepRequest;
    this.updateInputRequest = updateInputRequest;
    this.getConfigRequest = getConfigRequest;
    this.setRenderDisabledArtboardsRequest = setRenderDisabledArtboardsRequest;
    this.observeExecutionRequest = observeExecutionRequest;
    this.getGpssettingsRequest = getGpssettingsRequest;
    this.getMotionDataInfoRequest = getMotionDataInfoRequest;
    this.getMouseCursorRequest = getMouseCursorRequest;
    this.getOpenUrlrequest = getOpenUrlrequest;
    this.getDataChannelRequest = getDataChannelRequest;
    this.getBluetoothRequest = getBluetoothRequest;
    this.getSpeechSynthesisRequest = getSpeechSynthesisRequest;
    this.getWorldTrackingRequest = getWorldTrackingRequest;
    this.snapshotExecutionRequest = snapshotExecutionRequest;
  }
  pack(builder) {
    const getLayersRequest = this.getLayersRequest !== null ? this.getLayersRequest.pack(builder) : 0;
    const getSoundsRequest = this.getSoundsRequest !== null ? this.getSoundsRequest.pack(builder) : 0;
    const getMediaCapturesRequest = this.getMediaCapturesRequest !== null ? this.getMediaCapturesRequest.pack(builder) : 0;
    const getResourceRequest = this.getResourceRequest !== null ? this.getResourceRequest.pack(builder) : 0;
    const putResourceRequest = this.putResourceRequest !== null ? this.putResourceRequest.pack(builder) : 0;
    const stepRequest = this.stepRequest !== null ? this.stepRequest.pack(builder) : 0;
    const updateInputRequest = this.updateInputRequest !== null ? this.updateInputRequest.pack(builder) : 0;
    const getConfigRequest = this.getConfigRequest !== null ? this.getConfigRequest.pack(builder) : 0;
    const setRenderDisabledArtboardsRequest = this.setRenderDisabledArtboardsRequest !== null ? this.setRenderDisabledArtboardsRequest.pack(builder) : 0;
    const observeExecutionRequest = this.observeExecutionRequest !== null ? this.observeExecutionRequest.pack(builder) : 0;
    const getGpssettingsRequest = this.getGpssettingsRequest !== null ? this.getGpssettingsRequest.pack(builder) : 0;
    const getMotionDataInfoRequest = this.getMotionDataInfoRequest !== null ? this.getMotionDataInfoRequest.pack(builder) : 0;
    const getMouseCursorRequest = this.getMouseCursorRequest !== null ? this.getMouseCursorRequest.pack(builder) : 0;
    const getOpenUrlrequest = this.getOpenUrlrequest !== null ? this.getOpenUrlrequest.pack(builder) : 0;
    const getDataChannelRequest = this.getDataChannelRequest !== null ? this.getDataChannelRequest.pack(builder) : 0;
    const getBluetoothRequest = this.getBluetoothRequest !== null ? this.getBluetoothRequest.pack(builder) : 0;
    const getSpeechSynthesisRequest = this.getSpeechSynthesisRequest !== null ? this.getSpeechSynthesisRequest.pack(builder) : 0;
    const getWorldTrackingRequest = this.getWorldTrackingRequest !== null ? this.getWorldTrackingRequest.pack(builder) : 0;
    const snapshotExecutionRequest = this.snapshotExecutionRequest !== null ? this.snapshotExecutionRequest.pack(builder) : 0;
    WireRendererRequestF.startWireRendererRequestF(builder);
    WireRendererRequestF.addRequestId(builder, this.requestId);
    WireRendererRequestF.addRequestType(builder, this.requestType);
    WireRendererRequestF.addCurrentTime(builder, this.currentTime);
    WireRendererRequestF.addMeasurePerformance(builder, this.measurePerformance);
    WireRendererRequestF.addGetLayersRequest(builder, getLayersRequest);
    WireRendererRequestF.addGetSoundsRequest(builder, getSoundsRequest);
    WireRendererRequestF.addGetMediaCapturesRequest(builder, getMediaCapturesRequest);
    WireRendererRequestF.addGetResourceRequest(builder, getResourceRequest);
    WireRendererRequestF.addPutResourceRequest(builder, putResourceRequest);
    WireRendererRequestF.addStepRequest(builder, stepRequest);
    WireRendererRequestF.addUpdateInputRequest(builder, updateInputRequest);
    WireRendererRequestF.addGetConfigRequest(builder, getConfigRequest);
    WireRendererRequestF.addSetRenderDisabledArtboardsRequest(builder, setRenderDisabledArtboardsRequest);
    WireRendererRequestF.addObserveExecutionRequest(builder, observeExecutionRequest);
    WireRendererRequestF.addGetGpssettingsRequest(builder, getGpssettingsRequest);
    WireRendererRequestF.addGetMotionDataInfoRequest(builder, getMotionDataInfoRequest);
    WireRendererRequestF.addGetMouseCursorRequest(builder, getMouseCursorRequest);
    WireRendererRequestF.addGetOpenUrlrequest(builder, getOpenUrlrequest);
    WireRendererRequestF.addGetDataChannelRequest(builder, getDataChannelRequest);
    WireRendererRequestF.addGetBluetoothRequest(builder, getBluetoothRequest);
    WireRendererRequestF.addGetSpeechSynthesisRequest(builder, getSpeechSynthesisRequest);
    WireRendererRequestF.addGetWorldTrackingRequest(builder, getWorldTrackingRequest);
    WireRendererRequestF.addSnapshotExecutionRequest(builder, snapshotExecutionRequest);
    return WireRendererRequestF.endWireRendererRequestF(builder);
  }
};

// src/gen/diamond/engine/string-float.ts
var StringFloat = class _StringFloat {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsStringFloat(bb, obj) {
    return (obj || new _StringFloat()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsStringFloat(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _StringFloat()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  second() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  static startStringFloat(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, firstOffset) {
    builder.addFieldOffset(0, firstOffset, 0);
  }
  static addSecond(builder, second) {
    builder.addFieldFloat64(1, second, 0);
  }
  static endStringFloat(builder) {
    const offset = builder.endObject();
    builder.requiredField(offset, 4);
    return offset;
  }
  static createStringFloat(builder, firstOffset, second) {
    _StringFloat.startStringFloat(builder);
    _StringFloat.addFirst(builder, firstOffset);
    _StringFloat.addSecond(builder, second);
    return _StringFloat.endStringFloat(builder);
  }
  unpack() {
    return new StringFloatT(
      this.first(),
      this.second()
    );
  }
  unpackTo(_o) {
    _o.first = this.first();
    _o.second = this.second();
  }
};
var StringFloatT = class {
  constructor(first = null, second = 0) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const first = this.first !== null ? builder.createString(this.first) : 0;
    return StringFloat.createStringFloat(
      builder,
      first,
      this.second
    );
  }
};

// src/gen/diamond/engine/map-string-float.ts
var MapStringFloat = class _MapStringFloat {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapStringFloat(bb, obj) {
    return (obj || new _MapStringFloat()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapStringFloat(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapStringFloat()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new StringFloat()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapStringFloat(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapStringFloat(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapStringFloat(builder, valueOffset) {
    _MapStringFloat.startMapStringFloat(builder);
    _MapStringFloat.addValue(builder, valueOffset);
    return _MapStringFloat.endMapStringFloat(builder);
  }
  unpack() {
    return new MapStringFloatT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapStringFloatT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapStringFloat.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapStringFloat.createMapStringFloat(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/connection-f.ts
var ConnectionF = class _ConnectionF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsConnectionF(bb, obj) {
    return (obj || new _ConnectionF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsConnectionF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _ConnectionF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  fromPatch() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  fromPort() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  toPatch() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  toPort() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  static startConnectionF(builder) {
    builder.startObject(4);
  }
  static addFromPatch(builder, fromPatch) {
    builder.addFieldInt64(0, fromPatch, BigInt("0"));
  }
  static addFromPort(builder, fromPort) {
    builder.addFieldInt64(1, fromPort, BigInt("0"));
  }
  static addToPatch(builder, toPatch) {
    builder.addFieldInt64(2, toPatch, BigInt("0"));
  }
  static addToPort(builder, toPort) {
    builder.addFieldInt64(3, toPort, BigInt("0"));
  }
  static endConnectionF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createConnectionF(builder, fromPatch, fromPort, toPatch, toPort) {
    _ConnectionF.startConnectionF(builder);
    _ConnectionF.addFromPatch(builder, fromPatch);
    _ConnectionF.addFromPort(builder, fromPort);
    _ConnectionF.addToPatch(builder, toPatch);
    _ConnectionF.addToPort(builder, toPort);
    return _ConnectionF.endConnectionF(builder);
  }
  unpack() {
    return new ConnectionFT(
      this.fromPatch(),
      this.fromPort(),
      this.toPatch(),
      this.toPort()
    );
  }
  unpackTo(_o) {
    _o.fromPatch = this.fromPatch();
    _o.fromPort = this.fromPort();
    _o.toPatch = this.toPatch();
    _o.toPort = this.toPort();
  }
};
var ConnectionFT = class {
  constructor(fromPatch = BigInt("0"), fromPort = BigInt("0"), toPatch = BigInt("0"), toPort = BigInt("0")) {
    this.fromPatch = fromPatch;
    this.fromPort = fromPort;
    this.toPatch = toPatch;
    this.toPort = toPort;
  }
  pack(builder) {
    return ConnectionF.createConnectionF(
      builder,
      this.fromPatch,
      this.fromPort,
      this.toPatch,
      this.toPort
    );
  }
};

// src/gen/diamond/engine/idfloat.ts
var IDFloat = class _IDFloat {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsIDFloat(bb, obj) {
    return (obj || new _IDFloat()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsIDFloat(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _IDFloat()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  second() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  static startIDFloat(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, first) {
    builder.addFieldInt64(0, first, BigInt("0"));
  }
  static addSecond(builder, second) {
    builder.addFieldFloat64(1, second, 0);
  }
  static endIDFloat(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createIDFloat(builder, first, second) {
    _IDFloat.startIDFloat(builder);
    _IDFloat.addFirst(builder, first);
    _IDFloat.addSecond(builder, second);
    return _IDFloat.endIDFloat(builder);
  }
  unpack() {
    return new IDFloatT(
      this.first(),
      this.second()
    );
  }
  unpackTo(_o) {
    _o.first = this.first();
    _o.second = this.second();
  }
};
var IDFloatT = class {
  constructor(first = BigInt("0"), second = 0) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    return IDFloat.createIDFloat(
      builder,
      this.first,
      this.second
    );
  }
};

// src/gen/diamond/engine/map-idfloat.ts
var MapIDFloat = class _MapIDFloat {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapIDFloat(bb, obj) {
    return (obj || new _MapIDFloat()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapIDFloat(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapIDFloat()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new IDFloat()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapIDFloat(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapIDFloat(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapIDFloat(builder, valueOffset) {
    _MapIDFloat.startMapIDFloat(builder);
    _MapIDFloat.addValue(builder, valueOffset);
    return _MapIDFloat.endMapIDFloat(builder);
  }
  unpack() {
    return new MapIDFloatT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapIDFloatT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapIDFloat.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapIDFloat.createMapIDFloat(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/dimension-f.ts
var DimensionF = class _DimensionF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDimensionF(bb, obj) {
    return (obj || new _DimensionF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDimensionF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DimensionF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* FIXED */;
  }
  value() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  static startDimensionF(builder) {
    builder.startObject(2);
  }
  static addType(builder, type) {
    builder.addFieldInt8(0, type, 0 /* FIXED */);
  }
  static addValue(builder, value) {
    builder.addFieldFloat64(1, value, 0);
  }
  static endDimensionF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createDimensionF(builder, type, value) {
    _DimensionF.startDimensionF(builder);
    _DimensionF.addType(builder, type);
    _DimensionF.addValue(builder, value);
    return _DimensionF.endDimensionF(builder);
  }
  unpack() {
    return new DimensionFT(
      this.type(),
      this.value()
    );
  }
  unpackTo(_o) {
    _o.type = this.type();
    _o.value = this.value();
  }
};
var DimensionFT = class {
  constructor(type = 0 /* FIXED */, value = 0) {
    this.type = type;
    this.value = value;
  }
  pack(builder) {
    return DimensionF.createDimensionF(
      builder,
      this.type,
      this.value
    );
  }
};

// src/gen/diamond/engine/dimension-vec2f.ts
var DimensionVec2F = class _DimensionVec2F {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDimensionVec2F(bb, obj) {
    return (obj || new _DimensionVec2F()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDimensionVec2F(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DimensionVec2F()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  x(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new DimensionF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  y(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new DimensionF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startDimensionVec2F(builder) {
    builder.startObject(2);
  }
  static addX(builder, xOffset) {
    builder.addFieldOffset(0, xOffset, 0);
  }
  static addY(builder, yOffset) {
    builder.addFieldOffset(1, yOffset, 0);
  }
  static endDimensionVec2F(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new DimensionVec2FT(
      this.x() !== null ? this.x().unpack() : null,
      this.y() !== null ? this.y().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.x = this.x() !== null ? this.x().unpack() : null;
    _o.y = this.y() !== null ? this.y().unpack() : null;
  }
};
var DimensionVec2FT = class {
  constructor(x = null, y = null) {
    this.x = x;
    this.y = y;
  }
  pack(builder) {
    const x = this.x !== null ? this.x.pack(builder) : 0;
    const y = this.y !== null ? this.y.pack(builder) : 0;
    DimensionVec2F.startDimensionVec2F(builder);
    DimensionVec2F.addX(builder, x);
    DimensionVec2F.addY(builder, y);
    return DimensionVec2F.endDimensionVec2F(builder);
  }
};

// src/gen/diamond/engine/gradient-stop-f.ts
var GradientStopF = class _GradientStopF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsGradientStopF(bb, obj) {
    return (obj || new _GradientStopF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsGradientStopF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _GradientStopF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  position() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  color(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new FloatVec4F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  static startGradientStopF(builder) {
    builder.startObject(2);
  }
  static addPosition(builder, position) {
    builder.addFieldFloat64(0, position, 0);
  }
  static addColor(builder, colorOffset) {
    builder.addFieldStruct(1, colorOffset, 0);
  }
  static endGradientStopF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new GradientStopFT(
      this.position(),
      this.color() !== null ? this.color().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.position = this.position();
    _o.color = this.color() !== null ? this.color().unpack() : null;
  }
};
var GradientStopFT = class {
  constructor(position = 0, color = null) {
    this.position = position;
    this.color = color;
  }
  pack(builder) {
    GradientStopF.startGradientStopF(builder);
    GradientStopF.addPosition(builder, this.position);
    GradientStopF.addColor(builder, this.color !== null ? this.color.pack(builder) : 0);
    return GradientStopF.endGradientStopF(builder);
  }
};

// src/gen/diamond/engine/gradient-color-f.ts
var GradientColorF = class _GradientColorF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsGradientColorF(bb, obj) {
    return (obj || new _GradientColorF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsGradientColorF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _GradientColorF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  gradientStops(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new GradientStopF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  gradientStopsLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* NONE */;
  }
  startPosition(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  endPosition(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  ratio() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readFloat32(this.bb_pos + offset) : 1;
  }
  static startGradientColorF(builder) {
    builder.startObject(5);
  }
  static addGradientStops(builder, gradientStopsOffset) {
    builder.addFieldOffset(0, gradientStopsOffset, 0);
  }
  static createGradientStopsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startGradientStopsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addType(builder, type) {
    builder.addFieldInt8(1, type, 0 /* NONE */);
  }
  static addStartPosition(builder, startPositionOffset) {
    builder.addFieldStruct(2, startPositionOffset, 0);
  }
  static addEndPosition(builder, endPositionOffset) {
    builder.addFieldStruct(3, endPositionOffset, 0);
  }
  static addRatio(builder, ratio) {
    builder.addFieldFloat32(4, ratio, 1);
  }
  static endGradientColorF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new GradientColorFT(
      this.bb.createObjList(this.gradientStops.bind(this), this.gradientStopsLength()),
      this.type(),
      this.startPosition() !== null ? this.startPosition().unpack() : null,
      this.endPosition() !== null ? this.endPosition().unpack() : null,
      this.ratio()
    );
  }
  unpackTo(_o) {
    _o.gradientStops = this.bb.createObjList(this.gradientStops.bind(this), this.gradientStopsLength());
    _o.type = this.type();
    _o.startPosition = this.startPosition() !== null ? this.startPosition().unpack() : null;
    _o.endPosition = this.endPosition() !== null ? this.endPosition().unpack() : null;
    _o.ratio = this.ratio();
  }
};
var GradientColorFT = class {
  constructor(gradientStops = [], type = 0 /* NONE */, startPosition = null, endPosition = null, ratio = 1) {
    this.gradientStops = gradientStops;
    this.type = type;
    this.startPosition = startPosition;
    this.endPosition = endPosition;
    this.ratio = ratio;
  }
  pack(builder) {
    const gradientStops = GradientColorF.createGradientStopsVector(builder, builder.createObjectOffsetList(this.gradientStops));
    GradientColorF.startGradientColorF(builder);
    GradientColorF.addGradientStops(builder, gradientStops);
    GradientColorF.addType(builder, this.type);
    GradientColorF.addStartPosition(builder, this.startPosition !== null ? this.startPosition.pack(builder) : 0);
    GradientColorF.addEndPosition(builder, this.endPosition !== null ? this.endPosition.pack(builder) : 0);
    GradientColorF.addRatio(builder, this.ratio);
    return GradientColorF.endGradientColorF(builder);
  }
};

// src/gen/diamond/engine/layer-effect-f.ts
var LayerEffectF = class _LayerEffectF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsLayerEffectF(bb, obj) {
    return (obj || new _LayerEffectF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsLayerEffectF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _LayerEffectF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  filterName(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  filterInputKey(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  currentValue() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  additionalParameters(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startLayerEffectF(builder) {
    builder.startObject(4);
  }
  static addFilterName(builder, filterNameOffset) {
    builder.addFieldOffset(0, filterNameOffset, 0);
  }
  static addFilterInputKey(builder, filterInputKeyOffset) {
    builder.addFieldOffset(1, filterInputKeyOffset, 0);
  }
  static addCurrentValue(builder, currentValue) {
    builder.addFieldFloat64(2, currentValue, 0);
  }
  static addAdditionalParameters(builder, additionalParametersOffset) {
    builder.addFieldOffset(3, additionalParametersOffset, 0);
  }
  static endLayerEffectF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new LayerEffectFT(
      this.filterName(),
      this.filterInputKey(),
      this.currentValue(),
      this.additionalParameters() !== null ? this.additionalParameters().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.filterName = this.filterName();
    _o.filterInputKey = this.filterInputKey();
    _o.currentValue = this.currentValue();
    _o.additionalParameters = this.additionalParameters() !== null ? this.additionalParameters().unpack() : null;
  }
};
var LayerEffectFT = class {
  constructor(filterName = null, filterInputKey = null, currentValue = 0, additionalParameters = null) {
    this.filterName = filterName;
    this.filterInputKey = filterInputKey;
    this.currentValue = currentValue;
    this.additionalParameters = additionalParameters;
  }
  pack(builder) {
    const filterName = this.filterName !== null ? builder.createString(this.filterName) : 0;
    const filterInputKey = this.filterInputKey !== null ? builder.createString(this.filterInputKey) : 0;
    const additionalParameters = this.additionalParameters !== null ? this.additionalParameters.pack(builder) : 0;
    LayerEffectF.startLayerEffectF(builder);
    LayerEffectF.addFilterName(builder, filterName);
    LayerEffectF.addFilterInputKey(builder, filterInputKey);
    LayerEffectF.addCurrentValue(builder, this.currentValue);
    LayerEffectF.addAdditionalParameters(builder, additionalParameters);
    return LayerEffectF.endLayerEffectF(builder);
  }
};

// src/gen/diamond/engine/layer-effects-f.ts
var LayerEffectsF = class _LayerEffectsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsLayerEffectsF(bb, obj) {
    return (obj || new _LayerEffectsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsLayerEffectsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _LayerEffectsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  effects(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new LayerEffectF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  effectsLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startLayerEffectsF(builder) {
    builder.startObject(1);
  }
  static addEffects(builder, effectsOffset) {
    builder.addFieldOffset(0, effectsOffset, 0);
  }
  static createEffectsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startEffectsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endLayerEffectsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createLayerEffectsF(builder, effectsOffset) {
    _LayerEffectsF.startLayerEffectsF(builder);
    _LayerEffectsF.addEffects(builder, effectsOffset);
    return _LayerEffectsF.endLayerEffectsF(builder);
  }
  unpack() {
    return new LayerEffectsFT(
      this.bb.createObjList(this.effects.bind(this), this.effectsLength())
    );
  }
  unpackTo(_o) {
    _o.effects = this.bb.createObjList(this.effects.bind(this), this.effectsLength());
  }
};
var LayerEffectsFT = class {
  constructor(effects = []) {
    this.effects = effects;
  }
  pack(builder) {
    const effects = LayerEffectsF.createEffectsVector(builder, builder.createObjectOffsetList(this.effects));
    return LayerEffectsF.createLayerEffectsF(
      builder,
      effects
    );
  }
};

// src/gen/diamond/engine/path-element-f.ts
var PathElementF = class _PathElementF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPathElementF(bb, obj) {
    return (obj || new _PathElementF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPathElementF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PathElementF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  instruction() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* MoveTo */;
  }
  points(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new FloatVec2F()).__init(this.bb.__vector(this.bb_pos + offset) + index * 16, this.bb) : null;
  }
  pointsLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startPathElementF(builder) {
    builder.startObject(2);
  }
  static addInstruction(builder, instruction) {
    builder.addFieldInt8(0, instruction, 0 /* MoveTo */);
  }
  static addPoints(builder, pointsOffset) {
    builder.addFieldOffset(1, pointsOffset, 0);
  }
  static startPointsVector(builder, numElems) {
    builder.startVector(16, numElems, 8);
  }
  static endPathElementF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createPathElementF(builder, instruction, pointsOffset) {
    _PathElementF.startPathElementF(builder);
    _PathElementF.addInstruction(builder, instruction);
    _PathElementF.addPoints(builder, pointsOffset);
    return _PathElementF.endPathElementF(builder);
  }
  unpack() {
    return new PathElementFT(
      this.instruction(),
      this.bb.createObjList(this.points.bind(this), this.pointsLength())
    );
  }
  unpackTo(_o) {
    _o.instruction = this.instruction();
    _o.points = this.bb.createObjList(this.points.bind(this), this.pointsLength());
  }
};
var PathElementFT = class {
  constructor(instruction = 0 /* MoveTo */, points = []) {
    this.instruction = instruction;
    this.points = points;
  }
  pack(builder) {
    const points = builder.createStructOffsetList(this.points, PathElementF.startPointsVector);
    return PathElementF.createPathElementF(
      builder,
      this.instruction,
      points
    );
  }
};

// src/gen/diamond/engine/path-f.ts
var PathF = class _PathF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPathF(bb, obj) {
    return (obj || new _PathF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPathF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PathF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  elements(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PathElementF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  elementsLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  identifier() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  static startPathF(builder) {
    builder.startObject(2);
  }
  static addElements(builder, elementsOffset) {
    builder.addFieldOffset(0, elementsOffset, 0);
  }
  static createElementsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startElementsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addIdentifier(builder, identifier) {
    builder.addFieldInt64(1, identifier, BigInt("0"));
  }
  static endPathF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createPathF(builder, elementsOffset, identifier) {
    _PathF.startPathF(builder);
    _PathF.addElements(builder, elementsOffset);
    _PathF.addIdentifier(builder, identifier);
    return _PathF.endPathF(builder);
  }
  unpack() {
    return new PathFT(
      this.bb.createObjList(this.elements.bind(this), this.elementsLength()),
      this.identifier()
    );
  }
  unpackTo(_o) {
    _o.elements = this.bb.createObjList(this.elements.bind(this), this.elementsLength());
    _o.identifier = this.identifier();
  }
};
var PathFT = class {
  constructor(elements = [], identifier = BigInt("0")) {
    this.elements = elements;
    this.identifier = identifier;
  }
  pack(builder) {
    const elements = PathF.createElementsVector(builder, builder.createObjectOffsetList(this.elements));
    return PathF.createPathF(
      builder,
      elements,
      this.identifier
    );
  }
};

// src/gen/diamond/engine/spacing-f.ts
var SpacingF = class _SpacingF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsSpacingF(bb, obj) {
    return (obj || new _SpacingF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsSpacingF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _SpacingF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* FIXED */;
  }
  value() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  static startSpacingF(builder) {
    builder.startObject(2);
  }
  static addType(builder, type) {
    builder.addFieldInt8(0, type, 0 /* FIXED */);
  }
  static addValue(builder, value) {
    builder.addFieldFloat64(1, value, 0);
  }
  static endSpacingF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createSpacingF(builder, type, value) {
    _SpacingF.startSpacingF(builder);
    _SpacingF.addType(builder, type);
    _SpacingF.addValue(builder, value);
    return _SpacingF.endSpacingF(builder);
  }
  unpack() {
    return new SpacingFT(
      this.type(),
      this.value()
    );
  }
  unpackTo(_o) {
    _o.type = this.type();
    _o.value = this.value();
  }
};
var SpacingFT = class {
  constructor(type = 0 /* FIXED */, value = 0) {
    this.type = type;
    this.value = value;
  }
  pack(builder) {
    return SpacingF.createSpacingF(
      builder,
      this.type,
      this.value
    );
  }
};

// src/gen/diamond/engine/spacing-vec2f.ts
var SpacingVec2F = class _SpacingVec2F {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsSpacingVec2F(bb, obj) {
    return (obj || new _SpacingVec2F()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsSpacingVec2F(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _SpacingVec2F()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  x(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new SpacingF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  y(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new SpacingF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startSpacingVec2F(builder) {
    builder.startObject(2);
  }
  static addX(builder, xOffset) {
    builder.addFieldOffset(0, xOffset, 0);
  }
  static addY(builder, yOffset) {
    builder.addFieldOffset(1, yOffset, 0);
  }
  static endSpacingVec2F(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new SpacingVec2FT(
      this.x() !== null ? this.x().unpack() : null,
      this.y() !== null ? this.y().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.x = this.x() !== null ? this.x().unpack() : null;
    _o.y = this.y() !== null ? this.y().unpack() : null;
  }
};
var SpacingVec2FT = class {
  constructor(x = null, y = null) {
    this.x = x;
    this.y = y;
  }
  pack(builder) {
    const x = this.x !== null ? this.x.pack(builder) : 0;
    const y = this.y !== null ? this.y.pack(builder) : 0;
    SpacingVec2F.startSpacingVec2F(builder);
    SpacingVec2F.addX(builder, x);
    SpacingVec2F.addY(builder, y);
    return SpacingVec2F.endSpacingVec2F(builder);
  }
};

// src/gen/diamond/engine/optional-text-decorator.ts
var OptionalTextDecorator = class _OptionalTextDecorator {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsOptionalTextDecorator(bb, obj) {
    return (obj || new _OptionalTextDecorator()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsOptionalTextDecorator(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _OptionalTextDecorator()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  hasValue() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  value() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* None */;
  }
  static startOptionalTextDecorator(builder) {
    builder.startObject(2);
  }
  static addHasValue(builder, hasValue) {
    builder.addFieldInt8(0, +hasValue, 0);
  }
  static addValue(builder, value) {
    builder.addFieldInt8(1, value, 0 /* None */);
  }
  static endOptionalTextDecorator(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createOptionalTextDecorator(builder, hasValue, value) {
    _OptionalTextDecorator.startOptionalTextDecorator(builder);
    _OptionalTextDecorator.addHasValue(builder, hasValue);
    _OptionalTextDecorator.addValue(builder, value);
    return _OptionalTextDecorator.endOptionalTextDecorator(builder);
  }
  unpack() {
    return new OptionalTextDecoratorT(
      this.hasValue(),
      this.value()
    );
  }
  unpackTo(_o) {
    _o.hasValue = this.hasValue();
    _o.value = this.value();
  }
};
var OptionalTextDecoratorT = class {
  constructor(hasValue = false, value = 0 /* None */) {
    this.hasValue = hasValue;
    this.value = value;
  }
  pack(builder) {
    return OptionalTextDecorator.createOptionalTextDecorator(
      builder,
      this.hasValue,
      this.value
    );
  }
};

// src/gen/diamond/engine/optional-text-transform.ts
var OptionalTextTransform = class _OptionalTextTransform {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsOptionalTextTransform(bb, obj) {
    return (obj || new _OptionalTextTransform()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsOptionalTextTransform(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _OptionalTextTransform()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  hasValue() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  value() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* None */;
  }
  static startOptionalTextTransform(builder) {
    builder.startObject(2);
  }
  static addHasValue(builder, hasValue) {
    builder.addFieldInt8(0, +hasValue, 0);
  }
  static addValue(builder, value) {
    builder.addFieldInt8(1, value, 0 /* None */);
  }
  static endOptionalTextTransform(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createOptionalTextTransform(builder, hasValue, value) {
    _OptionalTextTransform.startOptionalTextTransform(builder);
    _OptionalTextTransform.addHasValue(builder, hasValue);
    _OptionalTextTransform.addValue(builder, value);
    return _OptionalTextTransform.endOptionalTextTransform(builder);
  }
  unpack() {
    return new OptionalTextTransformT(
      this.hasValue(),
      this.value()
    );
  }
  unpackTo(_o) {
    _o.hasValue = this.hasValue();
    _o.value = this.value();
  }
};
var OptionalTextTransformT = class {
  constructor(hasValue = false, value = 0 /* None */) {
    this.hasValue = hasValue;
    this.value = value;
  }
  pack(builder) {
    return OptionalTextTransform.createOptionalTextTransform(
      builder,
      this.hasValue,
      this.value
    );
  }
};

// src/gen/diamond/engine/range-f.ts
var RangeF = class _RangeF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsRangeF(bb, obj) {
    return (obj || new _RangeF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsRangeF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _RangeF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  location() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  length() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  static startRangeF(builder) {
    builder.startObject(2);
  }
  static addLocation(builder, location2) {
    builder.addFieldInt64(0, location2, BigInt("0"));
  }
  static addLength(builder, length) {
    builder.addFieldInt64(1, length, BigInt("0"));
  }
  static endRangeF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createRangeF(builder, location2, length) {
    _RangeF.startRangeF(builder);
    _RangeF.addLocation(builder, location2);
    _RangeF.addLength(builder, length);
    return _RangeF.endRangeF(builder);
  }
  unpack() {
    return new RangeFT(
      this.location(),
      this.length()
    );
  }
  unpackTo(_o) {
    _o.location = this.location();
    _o.length = this.length();
  }
};
var RangeFT = class {
  constructor(location2 = BigInt("0"), length = BigInt("0")) {
    this.location = location2;
    this.length = length;
  }
  pack(builder) {
    return RangeF.createRangeF(
      builder,
      this.location,
      this.length
    );
  }
};

// src/gen/diamond/engine/text-attribute-f.ts
var TextAttributeF = class _TextAttributeF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsTextAttributeF(bb, obj) {
    return (obj || new _TextAttributeF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsTextAttributeF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _TextAttributeF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  range(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new RangeF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  fontName(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  fontSize(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new OptionalFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  foregroundColorLegacy(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new FloatVec4F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  backgroundColorLegacy(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new FloatVec4F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  strokeColorLegacy(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new FloatVec4F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  strokeWidth(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new OptionalFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  characterSpacing(obj) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? (obj || new OptionalFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  lineHeight(obj) {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? (obj || new OptionalFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  paragraphSpacing(obj) {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? (obj || new OptionalFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  decoratorStyle(obj) {
    const offset = this.bb.__offset(this.bb_pos, 24);
    return offset ? (obj || new OptionalTextDecorator()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  textTransform(obj) {
    const offset = this.bb.__offset(this.bb_pos, 26);
    return offset ? (obj || new OptionalTextTransform()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  link(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 28);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  textStyleIdentifier(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 30);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  colorStyleIdentifier(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 32);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  foregroundColor(obj) {
    const offset = this.bb.__offset(this.bb_pos, 34);
    return offset ? (obj || new GradientColorF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  backgroundColor(obj) {
    const offset = this.bb.__offset(this.bb_pos, 36);
    return offset ? (obj || new GradientColorF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  strokeColor(obj) {
    const offset = this.bb.__offset(this.bb_pos, 38);
    return offset ? (obj || new GradientColorF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  fontDescriptor(obj) {
    const offset = this.bb.__offset(this.bb_pos, 40);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startTextAttributeF(builder) {
    builder.startObject(19);
  }
  static addRange(builder, rangeOffset) {
    builder.addFieldOffset(0, rangeOffset, 0);
  }
  static addFontName(builder, fontNameOffset) {
    builder.addFieldOffset(1, fontNameOffset, 0);
  }
  static addFontSize(builder, fontSizeOffset) {
    builder.addFieldOffset(2, fontSizeOffset, 0);
  }
  static addForegroundColorLegacy(builder, foregroundColorLegacyOffset) {
    builder.addFieldStruct(3, foregroundColorLegacyOffset, 0);
  }
  static addBackgroundColorLegacy(builder, backgroundColorLegacyOffset) {
    builder.addFieldStruct(4, backgroundColorLegacyOffset, 0);
  }
  static addStrokeColorLegacy(builder, strokeColorLegacyOffset) {
    builder.addFieldStruct(5, strokeColorLegacyOffset, 0);
  }
  static addStrokeWidth(builder, strokeWidthOffset) {
    builder.addFieldOffset(6, strokeWidthOffset, 0);
  }
  static addCharacterSpacing(builder, characterSpacingOffset) {
    builder.addFieldOffset(7, characterSpacingOffset, 0);
  }
  static addLineHeight(builder, lineHeightOffset) {
    builder.addFieldOffset(8, lineHeightOffset, 0);
  }
  static addParagraphSpacing(builder, paragraphSpacingOffset) {
    builder.addFieldOffset(9, paragraphSpacingOffset, 0);
  }
  static addDecoratorStyle(builder, decoratorStyleOffset) {
    builder.addFieldOffset(10, decoratorStyleOffset, 0);
  }
  static addTextTransform(builder, textTransformOffset) {
    builder.addFieldOffset(11, textTransformOffset, 0);
  }
  static addLink(builder, linkOffset) {
    builder.addFieldOffset(12, linkOffset, 0);
  }
  static addTextStyleIdentifier(builder, textStyleIdentifierOffset) {
    builder.addFieldOffset(13, textStyleIdentifierOffset, 0);
  }
  static addColorStyleIdentifier(builder, colorStyleIdentifierOffset) {
    builder.addFieldOffset(14, colorStyleIdentifierOffset, 0);
  }
  static addForegroundColor(builder, foregroundColorOffset) {
    builder.addFieldOffset(15, foregroundColorOffset, 0);
  }
  static addBackgroundColor(builder, backgroundColorOffset) {
    builder.addFieldOffset(16, backgroundColorOffset, 0);
  }
  static addStrokeColor(builder, strokeColorOffset) {
    builder.addFieldOffset(17, strokeColorOffset, 0);
  }
  static addFontDescriptor(builder, fontDescriptorOffset) {
    builder.addFieldOffset(18, fontDescriptorOffset, 0);
  }
  static endTextAttributeF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new TextAttributeFT(
      this.range() !== null ? this.range().unpack() : null,
      this.fontName(),
      this.fontSize() !== null ? this.fontSize().unpack() : null,
      this.foregroundColorLegacy() !== null ? this.foregroundColorLegacy().unpack() : null,
      this.backgroundColorLegacy() !== null ? this.backgroundColorLegacy().unpack() : null,
      this.strokeColorLegacy() !== null ? this.strokeColorLegacy().unpack() : null,
      this.strokeWidth() !== null ? this.strokeWidth().unpack() : null,
      this.characterSpacing() !== null ? this.characterSpacing().unpack() : null,
      this.lineHeight() !== null ? this.lineHeight().unpack() : null,
      this.paragraphSpacing() !== null ? this.paragraphSpacing().unpack() : null,
      this.decoratorStyle() !== null ? this.decoratorStyle().unpack() : null,
      this.textTransform() !== null ? this.textTransform().unpack() : null,
      this.link(),
      this.textStyleIdentifier(),
      this.colorStyleIdentifier(),
      this.foregroundColor() !== null ? this.foregroundColor().unpack() : null,
      this.backgroundColor() !== null ? this.backgroundColor().unpack() : null,
      this.strokeColor() !== null ? this.strokeColor().unpack() : null,
      this.fontDescriptor() !== null ? this.fontDescriptor().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.range = this.range() !== null ? this.range().unpack() : null;
    _o.fontName = this.fontName();
    _o.fontSize = this.fontSize() !== null ? this.fontSize().unpack() : null;
    _o.foregroundColorLegacy = this.foregroundColorLegacy() !== null ? this.foregroundColorLegacy().unpack() : null;
    _o.backgroundColorLegacy = this.backgroundColorLegacy() !== null ? this.backgroundColorLegacy().unpack() : null;
    _o.strokeColorLegacy = this.strokeColorLegacy() !== null ? this.strokeColorLegacy().unpack() : null;
    _o.strokeWidth = this.strokeWidth() !== null ? this.strokeWidth().unpack() : null;
    _o.characterSpacing = this.characterSpacing() !== null ? this.characterSpacing().unpack() : null;
    _o.lineHeight = this.lineHeight() !== null ? this.lineHeight().unpack() : null;
    _o.paragraphSpacing = this.paragraphSpacing() !== null ? this.paragraphSpacing().unpack() : null;
    _o.decoratorStyle = this.decoratorStyle() !== null ? this.decoratorStyle().unpack() : null;
    _o.textTransform = this.textTransform() !== null ? this.textTransform().unpack() : null;
    _o.link = this.link();
    _o.textStyleIdentifier = this.textStyleIdentifier();
    _o.colorStyleIdentifier = this.colorStyleIdentifier();
    _o.foregroundColor = this.foregroundColor() !== null ? this.foregroundColor().unpack() : null;
    _o.backgroundColor = this.backgroundColor() !== null ? this.backgroundColor().unpack() : null;
    _o.strokeColor = this.strokeColor() !== null ? this.strokeColor().unpack() : null;
    _o.fontDescriptor = this.fontDescriptor() !== null ? this.fontDescriptor().unpack() : null;
  }
};
var TextAttributeFT = class {
  constructor(range = null, fontName = null, fontSize = null, foregroundColorLegacy = null, backgroundColorLegacy = null, strokeColorLegacy = null, strokeWidth = null, characterSpacing = null, lineHeight = null, paragraphSpacing = null, decoratorStyle = null, textTransform = null, link = null, textStyleIdentifier = null, colorStyleIdentifier = null, foregroundColor = null, backgroundColor = null, strokeColor = null, fontDescriptor = null) {
    this.range = range;
    this.fontName = fontName;
    this.fontSize = fontSize;
    this.foregroundColorLegacy = foregroundColorLegacy;
    this.backgroundColorLegacy = backgroundColorLegacy;
    this.strokeColorLegacy = strokeColorLegacy;
    this.strokeWidth = strokeWidth;
    this.characterSpacing = characterSpacing;
    this.lineHeight = lineHeight;
    this.paragraphSpacing = paragraphSpacing;
    this.decoratorStyle = decoratorStyle;
    this.textTransform = textTransform;
    this.link = link;
    this.textStyleIdentifier = textStyleIdentifier;
    this.colorStyleIdentifier = colorStyleIdentifier;
    this.foregroundColor = foregroundColor;
    this.backgroundColor = backgroundColor;
    this.strokeColor = strokeColor;
    this.fontDescriptor = fontDescriptor;
  }
  pack(builder) {
    const range = this.range !== null ? this.range.pack(builder) : 0;
    const fontName = this.fontName !== null ? builder.createString(this.fontName) : 0;
    const fontSize = this.fontSize !== null ? this.fontSize.pack(builder) : 0;
    const strokeWidth = this.strokeWidth !== null ? this.strokeWidth.pack(builder) : 0;
    const characterSpacing = this.characterSpacing !== null ? this.characterSpacing.pack(builder) : 0;
    const lineHeight = this.lineHeight !== null ? this.lineHeight.pack(builder) : 0;
    const paragraphSpacing = this.paragraphSpacing !== null ? this.paragraphSpacing.pack(builder) : 0;
    const decoratorStyle = this.decoratorStyle !== null ? this.decoratorStyle.pack(builder) : 0;
    const textTransform = this.textTransform !== null ? this.textTransform.pack(builder) : 0;
    const link = this.link !== null ? builder.createString(this.link) : 0;
    const textStyleIdentifier = this.textStyleIdentifier !== null ? builder.createString(this.textStyleIdentifier) : 0;
    const colorStyleIdentifier = this.colorStyleIdentifier !== null ? builder.createString(this.colorStyleIdentifier) : 0;
    const foregroundColor = this.foregroundColor !== null ? this.foregroundColor.pack(builder) : 0;
    const backgroundColor = this.backgroundColor !== null ? this.backgroundColor.pack(builder) : 0;
    const strokeColor = this.strokeColor !== null ? this.strokeColor.pack(builder) : 0;
    const fontDescriptor = this.fontDescriptor !== null ? this.fontDescriptor.pack(builder) : 0;
    TextAttributeF.startTextAttributeF(builder);
    TextAttributeF.addRange(builder, range);
    TextAttributeF.addFontName(builder, fontName);
    TextAttributeF.addFontSize(builder, fontSize);
    TextAttributeF.addForegroundColorLegacy(builder, this.foregroundColorLegacy !== null ? this.foregroundColorLegacy.pack(builder) : 0);
    TextAttributeF.addBackgroundColorLegacy(builder, this.backgroundColorLegacy !== null ? this.backgroundColorLegacy.pack(builder) : 0);
    TextAttributeF.addStrokeColorLegacy(builder, this.strokeColorLegacy !== null ? this.strokeColorLegacy.pack(builder) : 0);
    TextAttributeF.addStrokeWidth(builder, strokeWidth);
    TextAttributeF.addCharacterSpacing(builder, characterSpacing);
    TextAttributeF.addLineHeight(builder, lineHeight);
    TextAttributeF.addParagraphSpacing(builder, paragraphSpacing);
    TextAttributeF.addDecoratorStyle(builder, decoratorStyle);
    TextAttributeF.addTextTransform(builder, textTransform);
    TextAttributeF.addLink(builder, link);
    TextAttributeF.addTextStyleIdentifier(builder, textStyleIdentifier);
    TextAttributeF.addColorStyleIdentifier(builder, colorStyleIdentifier);
    TextAttributeF.addForegroundColor(builder, foregroundColor);
    TextAttributeF.addBackgroundColor(builder, backgroundColor);
    TextAttributeF.addStrokeColor(builder, strokeColor);
    TextAttributeF.addFontDescriptor(builder, fontDescriptor);
    return TextAttributeF.endTextAttributeF(builder);
  }
};

// src/gen/diamond/engine/text-attributes-f.ts
var TextAttributesF = class _TextAttributesF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsTextAttributesF(bb, obj) {
    return (obj || new _TextAttributesF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsTextAttributesF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _TextAttributesF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  length() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  attributes(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new TextAttributeF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  attributesLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startTextAttributesF(builder) {
    builder.startObject(2);
  }
  static addLength(builder, length) {
    builder.addFieldInt64(0, length, BigInt("0"));
  }
  static addAttributes(builder, attributesOffset) {
    builder.addFieldOffset(1, attributesOffset, 0);
  }
  static createAttributesVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startAttributesVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endTextAttributesF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createTextAttributesF(builder, length, attributesOffset) {
    _TextAttributesF.startTextAttributesF(builder);
    _TextAttributesF.addLength(builder, length);
    _TextAttributesF.addAttributes(builder, attributesOffset);
    return _TextAttributesF.endTextAttributesF(builder);
  }
  unpack() {
    return new TextAttributesFT(
      this.length(),
      this.bb.createObjList(this.attributes.bind(this), this.attributesLength())
    );
  }
  unpackTo(_o) {
    _o.length = this.length();
    _o.attributes = this.bb.createObjList(this.attributes.bind(this), this.attributesLength());
  }
};
var TextAttributesFT = class {
  constructor(length = BigInt("0"), attributes = []) {
    this.length = length;
    this.attributes = attributes;
  }
  pack(builder) {
    const attributes = TextAttributesF.createAttributesVector(builder, builder.createObjectOffsetList(this.attributes));
    return TextAttributesF.createTextAttributesF(
      builder,
      this.length,
      attributes
    );
  }
};

// src/gen/diamond/engine/value-f.ts
var ValueF = class _ValueF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsValueF(bb, obj) {
    return (obj || new _ValueF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsValueF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _ValueF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* FLOAT */;
  }
  floatVal() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  float2val(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  float3val(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  float4val(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new FloatVec4F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  boolVal() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  intVal() {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  strVal(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  pathVal(obj) {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? (obj || new PathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  unstructuredVal(obj) {
    const offset = this.bb.__offset(this.bb_pos, 24);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  dimensionVal(obj) {
    const offset = this.bb.__offset(this.bb_pos, 26);
    return offset ? (obj || new DimensionF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  dimensionVec2val(obj) {
    const offset = this.bb.__offset(this.bb_pos, 28);
    return offset ? (obj || new DimensionVec2F()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  textAttributesVal(obj) {
    const offset = this.bb.__offset(this.bb_pos, 30);
    return offset ? (obj || new TextAttributesF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  spacingVal(obj) {
    const offset = this.bb.__offset(this.bb_pos, 32);
    return offset ? (obj || new SpacingF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  spacingVec2val(obj) {
    const offset = this.bb.__offset(this.bb_pos, 34);
    return offset ? (obj || new SpacingVec2F()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  patchIndexPathVal(obj) {
    const offset = this.bb.__offset(this.bb_pos, 36);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  sourcePortId() {
    const offset = this.bb.__offset(this.bb_pos, 38);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  layerEffectsVal(obj) {
    const offset = this.bb.__offset(this.bb_pos, 40);
    return offset ? (obj || new LayerEffectsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  rawDataVal(obj) {
    const offset = this.bb.__offset(this.bb_pos, 42);
    return offset ? (obj || new RawDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  gradientColorVal(obj) {
    const offset = this.bb.__offset(this.bb_pos, 44);
    return offset ? (obj || new GradientColorF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startValueF(builder) {
    builder.startObject(21);
  }
  static addType(builder, type) {
    builder.addFieldInt8(0, type, 0 /* FLOAT */);
  }
  static addFloatVal(builder, floatVal) {
    builder.addFieldFloat64(1, floatVal, 0);
  }
  static addFloat2val(builder, float2valOffset) {
    builder.addFieldStruct(2, float2valOffset, 0);
  }
  static addFloat3val(builder, float3valOffset) {
    builder.addFieldStruct(3, float3valOffset, 0);
  }
  static addFloat4val(builder, float4valOffset) {
    builder.addFieldStruct(4, float4valOffset, 0);
  }
  static addBoolVal(builder, boolVal) {
    builder.addFieldInt8(6, +boolVal, 0);
  }
  static addIntVal(builder, intVal) {
    builder.addFieldInt64(7, intVal, BigInt("0"));
  }
  static addStrVal(builder, strValOffset) {
    builder.addFieldOffset(8, strValOffset, 0);
  }
  static addPathVal(builder, pathValOffset) {
    builder.addFieldOffset(9, pathValOffset, 0);
  }
  static addUnstructuredVal(builder, unstructuredValOffset) {
    builder.addFieldOffset(10, unstructuredValOffset, 0);
  }
  static addDimensionVal(builder, dimensionValOffset) {
    builder.addFieldOffset(11, dimensionValOffset, 0);
  }
  static addDimensionVec2val(builder, dimensionVec2valOffset) {
    builder.addFieldOffset(12, dimensionVec2valOffset, 0);
  }
  static addTextAttributesVal(builder, textAttributesValOffset) {
    builder.addFieldOffset(13, textAttributesValOffset, 0);
  }
  static addSpacingVal(builder, spacingValOffset) {
    builder.addFieldOffset(14, spacingValOffset, 0);
  }
  static addSpacingVec2val(builder, spacingVec2valOffset) {
    builder.addFieldOffset(15, spacingVec2valOffset, 0);
  }
  static addPatchIndexPathVal(builder, patchIndexPathValOffset) {
    builder.addFieldOffset(16, patchIndexPathValOffset, 0);
  }
  static addSourcePortId(builder, sourcePortId) {
    builder.addFieldInt64(17, sourcePortId, BigInt("0"));
  }
  static addLayerEffectsVal(builder, layerEffectsValOffset) {
    builder.addFieldOffset(18, layerEffectsValOffset, 0);
  }
  static addRawDataVal(builder, rawDataValOffset) {
    builder.addFieldOffset(19, rawDataValOffset, 0);
  }
  static addGradientColorVal(builder, gradientColorValOffset) {
    builder.addFieldOffset(20, gradientColorValOffset, 0);
  }
  static endValueF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new ValueFT(
      this.type(),
      this.floatVal(),
      this.float2val() !== null ? this.float2val().unpack() : null,
      this.float3val() !== null ? this.float3val().unpack() : null,
      this.float4val() !== null ? this.float4val().unpack() : null,
      this.boolVal(),
      this.intVal(),
      this.strVal(),
      this.pathVal() !== null ? this.pathVal().unpack() : null,
      this.unstructuredVal() !== null ? this.unstructuredVal().unpack() : null,
      this.dimensionVal() !== null ? this.dimensionVal().unpack() : null,
      this.dimensionVec2val() !== null ? this.dimensionVec2val().unpack() : null,
      this.textAttributesVal() !== null ? this.textAttributesVal().unpack() : null,
      this.spacingVal() !== null ? this.spacingVal().unpack() : null,
      this.spacingVec2val() !== null ? this.spacingVec2val().unpack() : null,
      this.patchIndexPathVal() !== null ? this.patchIndexPathVal().unpack() : null,
      this.sourcePortId(),
      this.layerEffectsVal() !== null ? this.layerEffectsVal().unpack() : null,
      this.rawDataVal() !== null ? this.rawDataVal().unpack() : null,
      this.gradientColorVal() !== null ? this.gradientColorVal().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.type = this.type();
    _o.floatVal = this.floatVal();
    _o.float2val = this.float2val() !== null ? this.float2val().unpack() : null;
    _o.float3val = this.float3val() !== null ? this.float3val().unpack() : null;
    _o.float4val = this.float4val() !== null ? this.float4val().unpack() : null;
    _o.boolVal = this.boolVal();
    _o.intVal = this.intVal();
    _o.strVal = this.strVal();
    _o.pathVal = this.pathVal() !== null ? this.pathVal().unpack() : null;
    _o.unstructuredVal = this.unstructuredVal() !== null ? this.unstructuredVal().unpack() : null;
    _o.dimensionVal = this.dimensionVal() !== null ? this.dimensionVal().unpack() : null;
    _o.dimensionVec2val = this.dimensionVec2val() !== null ? this.dimensionVec2val().unpack() : null;
    _o.textAttributesVal = this.textAttributesVal() !== null ? this.textAttributesVal().unpack() : null;
    _o.spacingVal = this.spacingVal() !== null ? this.spacingVal().unpack() : null;
    _o.spacingVec2val = this.spacingVec2val() !== null ? this.spacingVec2val().unpack() : null;
    _o.patchIndexPathVal = this.patchIndexPathVal() !== null ? this.patchIndexPathVal().unpack() : null;
    _o.sourcePortId = this.sourcePortId();
    _o.layerEffectsVal = this.layerEffectsVal() !== null ? this.layerEffectsVal().unpack() : null;
    _o.rawDataVal = this.rawDataVal() !== null ? this.rawDataVal().unpack() : null;
    _o.gradientColorVal = this.gradientColorVal() !== null ? this.gradientColorVal().unpack() : null;
  }
};
var ValueFT = class {
  constructor(type = 0 /* FLOAT */, floatVal = 0, float2val = null, float3val = null, float4val = null, boolVal = false, intVal = BigInt("0"), strVal = null, pathVal = null, unstructuredVal = null, dimensionVal = null, dimensionVec2val = null, textAttributesVal = null, spacingVal = null, spacingVec2val = null, patchIndexPathVal = null, sourcePortId = BigInt("0"), layerEffectsVal = null, rawDataVal = null, gradientColorVal = null) {
    this.type = type;
    this.floatVal = floatVal;
    this.float2val = float2val;
    this.float3val = float3val;
    this.float4val = float4val;
    this.boolVal = boolVal;
    this.intVal = intVal;
    this.strVal = strVal;
    this.pathVal = pathVal;
    this.unstructuredVal = unstructuredVal;
    this.dimensionVal = dimensionVal;
    this.dimensionVec2val = dimensionVec2val;
    this.textAttributesVal = textAttributesVal;
    this.spacingVal = spacingVal;
    this.spacingVec2val = spacingVec2val;
    this.patchIndexPathVal = patchIndexPathVal;
    this.sourcePortId = sourcePortId;
    this.layerEffectsVal = layerEffectsVal;
    this.rawDataVal = rawDataVal;
    this.gradientColorVal = gradientColorVal;
  }
  pack(builder) {
    const strVal = this.strVal !== null ? builder.createString(this.strVal) : 0;
    const pathVal = this.pathVal !== null ? this.pathVal.pack(builder) : 0;
    const unstructuredVal = this.unstructuredVal !== null ? this.unstructuredVal.pack(builder) : 0;
    const dimensionVal = this.dimensionVal !== null ? this.dimensionVal.pack(builder) : 0;
    const dimensionVec2val = this.dimensionVec2val !== null ? this.dimensionVec2val.pack(builder) : 0;
    const textAttributesVal = this.textAttributesVal !== null ? this.textAttributesVal.pack(builder) : 0;
    const spacingVal = this.spacingVal !== null ? this.spacingVal.pack(builder) : 0;
    const spacingVec2val = this.spacingVec2val !== null ? this.spacingVec2val.pack(builder) : 0;
    const patchIndexPathVal = this.patchIndexPathVal !== null ? this.patchIndexPathVal.pack(builder) : 0;
    const layerEffectsVal = this.layerEffectsVal !== null ? this.layerEffectsVal.pack(builder) : 0;
    const rawDataVal = this.rawDataVal !== null ? this.rawDataVal.pack(builder) : 0;
    const gradientColorVal = this.gradientColorVal !== null ? this.gradientColorVal.pack(builder) : 0;
    ValueF.startValueF(builder);
    ValueF.addType(builder, this.type);
    ValueF.addFloatVal(builder, this.floatVal);
    ValueF.addFloat2val(builder, this.float2val !== null ? this.float2val.pack(builder) : 0);
    ValueF.addFloat3val(builder, this.float3val !== null ? this.float3val.pack(builder) : 0);
    ValueF.addFloat4val(builder, this.float4val !== null ? this.float4val.pack(builder) : 0);
    ValueF.addBoolVal(builder, this.boolVal);
    ValueF.addIntVal(builder, this.intVal);
    ValueF.addStrVal(builder, strVal);
    ValueF.addPathVal(builder, pathVal);
    ValueF.addUnstructuredVal(builder, unstructuredVal);
    ValueF.addDimensionVal(builder, dimensionVal);
    ValueF.addDimensionVec2val(builder, dimensionVec2val);
    ValueF.addTextAttributesVal(builder, textAttributesVal);
    ValueF.addSpacingVal(builder, spacingVal);
    ValueF.addSpacingVec2val(builder, spacingVec2val);
    ValueF.addPatchIndexPathVal(builder, patchIndexPathVal);
    ValueF.addSourcePortId(builder, this.sourcePortId);
    ValueF.addLayerEffectsVal(builder, layerEffectsVal);
    ValueF.addRawDataVal(builder, rawDataVal);
    ValueF.addGradientColorVal(builder, gradientColorVal);
    return ValueF.endValueF(builder);
  }
};

// src/gen/diamond/engine/idloop.ts
var IDLoop = class _IDLoop {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsIDLoop(bb, obj) {
    return (obj || new _IDLoop()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsIDLoop(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _IDLoop()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  second(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new ValueF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  secondLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startIDLoop(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, first) {
    builder.addFieldInt64(0, first, BigInt("0"));
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static createSecondVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startSecondVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endIDLoop(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createIDLoop(builder, first, secondOffset) {
    _IDLoop.startIDLoop(builder);
    _IDLoop.addFirst(builder, first);
    _IDLoop.addSecond(builder, secondOffset);
    return _IDLoop.endIDLoop(builder);
  }
  unpack() {
    return new IDLoopT(
      this.first(),
      this.bb.createObjList(this.second.bind(this), this.secondLength())
    );
  }
  unpackTo(_o) {
    _o.first = this.first();
    _o.second = this.bb.createObjList(this.second.bind(this), this.secondLength());
  }
};
var IDLoopT = class {
  constructor(first = BigInt("0"), second = []) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const second = IDLoop.createSecondVector(builder, builder.createObjectOffsetList(this.second));
    return IDLoop.createIDLoop(
      builder,
      this.first,
      second
    );
  }
};

// src/gen/diamond/engine/map-idloop.ts
var MapIDLoop = class _MapIDLoop {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapIDLoop(bb, obj) {
    return (obj || new _MapIDLoop()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapIDLoop(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapIDLoop()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new IDLoop()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapIDLoop(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapIDLoop(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapIDLoop(builder, valueOffset) {
    _MapIDLoop.startMapIDLoop(builder);
    _MapIDLoop.addValue(builder, valueOffset);
    return _MapIDLoop.endMapIDLoop(builder);
  }
  unpack() {
    return new MapIDLoopT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapIDLoopT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapIDLoop.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapIDLoop.createMapIDLoop(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/idloop-count.ts
var IDLoopCount = class _IDLoopCount {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsIDLoopCount(bb, obj) {
    return (obj || new _IDLoopCount()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsIDLoopCount(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _IDLoopCount()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  second() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  static startIDLoopCount(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, first) {
    builder.addFieldInt64(0, first, BigInt("0"));
  }
  static addSecond(builder, second) {
    builder.addFieldInt64(1, second, BigInt("0"));
  }
  static endIDLoopCount(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createIDLoopCount(builder, first, second) {
    _IDLoopCount.startIDLoopCount(builder);
    _IDLoopCount.addFirst(builder, first);
    _IDLoopCount.addSecond(builder, second);
    return _IDLoopCount.endIDLoopCount(builder);
  }
  unpack() {
    return new IDLoopCountT(
      this.first(),
      this.second()
    );
  }
  unpackTo(_o) {
    _o.first = this.first();
    _o.second = this.second();
  }
};
var IDLoopCountT = class {
  constructor(first = BigInt("0"), second = BigInt("0")) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    return IDLoopCount.createIDLoopCount(
      builder,
      this.first,
      this.second
    );
  }
};

// src/gen/diamond/engine/map-idloop-count.ts
var MapIDLoopCount = class _MapIDLoopCount {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapIDLoopCount(bb, obj) {
    return (obj || new _MapIDLoopCount()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapIDLoopCount(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapIDLoopCount()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new IDLoopCount()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapIDLoopCount(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapIDLoopCount(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapIDLoopCount(builder, valueOffset) {
    _MapIDLoopCount.startMapIDLoopCount(builder);
    _MapIDLoopCount.addValue(builder, valueOffset);
    return _MapIDLoopCount.endMapIDLoopCount(builder);
  }
  unpack() {
    return new MapIDLoopCountT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapIDLoopCountT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapIDLoopCount.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapIDLoopCount.createMapIDLoopCount(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/idvalue.ts
var IDValue = class _IDValue {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsIDValue(bb, obj) {
    return (obj || new _IDValue()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsIDValue(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _IDValue()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new ValueF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startIDValue(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, first) {
    builder.addFieldInt64(0, first, BigInt("0"));
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endIDValue(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new IDValueT(
      this.first(),
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first();
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var IDValueT = class {
  constructor(first = BigInt("0"), second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const second = this.second !== null ? this.second.pack(builder) : 0;
    IDValue.startIDValue(builder);
    IDValue.addFirst(builder, this.first);
    IDValue.addSecond(builder, second);
    return IDValue.endIDValue(builder);
  }
};

// src/gen/diamond/engine/map-idvalue.ts
var MapIDValue = class _MapIDValue {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapIDValue(bb, obj) {
    return (obj || new _MapIDValue()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapIDValue(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapIDValue()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new IDValue()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapIDValue(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapIDValue(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapIDValue(builder, valueOffset) {
    _MapIDValue.startMapIDValue(builder);
    _MapIDValue.addValue(builder, valueOffset);
    return _MapIDValue.endMapIDValue(builder);
  }
  unpack() {
    return new MapIDValueT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapIDValueT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapIDValue.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapIDValue.createMapIDValue(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/wire-console-message-f.ts
var WireConsoleMessageF = class _WireConsoleMessageF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireConsoleMessageF(bb, obj) {
    return (obj || new _WireConsoleMessageF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireConsoleMessageF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireConsoleMessageF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  patchPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  message(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* WATCH */;
  }
  value(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  frame() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  time() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  loopIndex() {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("-1");
  }
  valueType(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  static startWireConsoleMessageF(builder) {
    builder.startObject(9);
  }
  static addPatchPath(builder, patchPathOffset) {
    builder.addFieldOffset(0, patchPathOffset, 0);
  }
  static addMessage(builder, messageOffset) {
    builder.addFieldOffset(1, messageOffset, 0);
  }
  static addType(builder, type) {
    builder.addFieldInt8(3, type, 0 /* WATCH */);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(4, valueOffset, 0);
  }
  static addFrame(builder, frame) {
    builder.addFieldInt64(5, frame, BigInt("0"));
  }
  static addTime(builder, time) {
    builder.addFieldFloat64(6, time, 0);
  }
  static addLoopIndex(builder, loopIndex) {
    builder.addFieldInt64(7, loopIndex, BigInt("-1"));
  }
  static addValueType(builder, valueTypeOffset) {
    builder.addFieldOffset(8, valueTypeOffset, 0);
  }
  static endWireConsoleMessageF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireConsoleMessageF(builder, patchPathOffset, messageOffset, type, valueOffset, frame, time, loopIndex, valueTypeOffset) {
    _WireConsoleMessageF.startWireConsoleMessageF(builder);
    _WireConsoleMessageF.addPatchPath(builder, patchPathOffset);
    _WireConsoleMessageF.addMessage(builder, messageOffset);
    _WireConsoleMessageF.addType(builder, type);
    _WireConsoleMessageF.addValue(builder, valueOffset);
    _WireConsoleMessageF.addFrame(builder, frame);
    _WireConsoleMessageF.addTime(builder, time);
    _WireConsoleMessageF.addLoopIndex(builder, loopIndex);
    _WireConsoleMessageF.addValueType(builder, valueTypeOffset);
    return _WireConsoleMessageF.endWireConsoleMessageF(builder);
  }
  unpack() {
    return new WireConsoleMessageFT(
      this.patchPath() !== null ? this.patchPath().unpack() : null,
      this.message(),
      this.type(),
      this.value(),
      this.frame(),
      this.time(),
      this.loopIndex(),
      this.valueType()
    );
  }
  unpackTo(_o) {
    _o.patchPath = this.patchPath() !== null ? this.patchPath().unpack() : null;
    _o.message = this.message();
    _o.type = this.type();
    _o.value = this.value();
    _o.frame = this.frame();
    _o.time = this.time();
    _o.loopIndex = this.loopIndex();
    _o.valueType = this.valueType();
  }
};
var WireConsoleMessageFT = class {
  constructor(patchPath = null, message = null, type = 0 /* WATCH */, value = null, frame = BigInt("0"), time = 0, loopIndex = BigInt("-1"), valueType = null) {
    this.patchPath = patchPath;
    this.message = message;
    this.type = type;
    this.value = value;
    this.frame = frame;
    this.time = time;
    this.loopIndex = loopIndex;
    this.valueType = valueType;
  }
  pack(builder) {
    const patchPath = this.patchPath !== null ? this.patchPath.pack(builder) : 0;
    const message = this.message !== null ? builder.createString(this.message) : 0;
    const value = this.value !== null ? builder.createString(this.value) : 0;
    const valueType = this.valueType !== null ? builder.createString(this.valueType) : 0;
    return WireConsoleMessageF.createWireConsoleMessageF(
      builder,
      patchPath,
      message,
      this.type,
      value,
      this.frame,
      this.time,
      this.loopIndex,
      valueType
    );
  }
};

// src/gen/diamond/engine/wire-evaluator-observe-execution-response-f.ts
var WireEvaluatorObserveExecutionResponseF = class _WireEvaluatorObserveExecutionResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireEvaluatorObserveExecutionResponseF(bb, obj) {
    return (obj || new _WireEvaluatorObserveExecutionResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireEvaluatorObserveExecutionResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireEvaluatorObserveExecutionResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  portValues(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new MapIDValue()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  fullLoopValues(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new MapIDLoop()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  patchLoopCounts(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new MapIDLoopCount()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  layerLoopCounts(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new MapIDLoopCount()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  backwardsEdges(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new ConnectionF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  backwardsEdgesLength() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  errorPatches(index) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readUint64(this.bb.__vector(this.bb_pos + offset) + index * 8) : BigInt(0);
  }
  errorPatchesLength() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  consoleLogMessages(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new WireConsoleMessageF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  consoleLogMessagesLength() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  removedValues(index) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? this.bb.readUint64(this.bb.__vector(this.bb_pos + offset) + index * 8) : BigInt(0);
  }
  removedValuesLength() {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  loopedPortIds(index) {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? this.bb.readUint64(this.bb.__vector(this.bb_pos + offset) + index * 8) : BigInt(0);
  }
  loopedPortIdsLength() {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  evaluationTimes(obj) {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? (obj || new MapIDFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startWireEvaluatorObserveExecutionResponseF(builder) {
    builder.startObject(10);
  }
  static addPortValues(builder, portValuesOffset) {
    builder.addFieldOffset(0, portValuesOffset, 0);
  }
  static addFullLoopValues(builder, fullLoopValuesOffset) {
    builder.addFieldOffset(1, fullLoopValuesOffset, 0);
  }
  static addPatchLoopCounts(builder, patchLoopCountsOffset) {
    builder.addFieldOffset(2, patchLoopCountsOffset, 0);
  }
  static addLayerLoopCounts(builder, layerLoopCountsOffset) {
    builder.addFieldOffset(3, layerLoopCountsOffset, 0);
  }
  static addBackwardsEdges(builder, backwardsEdgesOffset) {
    builder.addFieldOffset(4, backwardsEdgesOffset, 0);
  }
  static createBackwardsEdgesVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startBackwardsEdgesVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addErrorPatches(builder, errorPatchesOffset) {
    builder.addFieldOffset(5, errorPatchesOffset, 0);
  }
  static createErrorPatchesVector(builder, data) {
    builder.startVector(8, data.length, 8);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addInt64(data[i]);
    }
    return builder.endVector();
  }
  static startErrorPatchesVector(builder, numElems) {
    builder.startVector(8, numElems, 8);
  }
  static addConsoleLogMessages(builder, consoleLogMessagesOffset) {
    builder.addFieldOffset(6, consoleLogMessagesOffset, 0);
  }
  static createConsoleLogMessagesVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startConsoleLogMessagesVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addRemovedValues(builder, removedValuesOffset) {
    builder.addFieldOffset(7, removedValuesOffset, 0);
  }
  static createRemovedValuesVector(builder, data) {
    builder.startVector(8, data.length, 8);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addInt64(data[i]);
    }
    return builder.endVector();
  }
  static startRemovedValuesVector(builder, numElems) {
    builder.startVector(8, numElems, 8);
  }
  static addLoopedPortIds(builder, loopedPortIdsOffset) {
    builder.addFieldOffset(8, loopedPortIdsOffset, 0);
  }
  static createLoopedPortIdsVector(builder, data) {
    builder.startVector(8, data.length, 8);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addInt64(data[i]);
    }
    return builder.endVector();
  }
  static startLoopedPortIdsVector(builder, numElems) {
    builder.startVector(8, numElems, 8);
  }
  static addEvaluationTimes(builder, evaluationTimesOffset) {
    builder.addFieldOffset(9, evaluationTimesOffset, 0);
  }
  static endWireEvaluatorObserveExecutionResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new WireEvaluatorObserveExecutionResponseFT(
      this.portValues() !== null ? this.portValues().unpack() : null,
      this.fullLoopValues() !== null ? this.fullLoopValues().unpack() : null,
      this.patchLoopCounts() !== null ? this.patchLoopCounts().unpack() : null,
      this.layerLoopCounts() !== null ? this.layerLoopCounts().unpack() : null,
      this.bb.createObjList(this.backwardsEdges.bind(this), this.backwardsEdgesLength()),
      this.bb.createScalarList(this.errorPatches.bind(this), this.errorPatchesLength()),
      this.bb.createObjList(this.consoleLogMessages.bind(this), this.consoleLogMessagesLength()),
      this.bb.createScalarList(this.removedValues.bind(this), this.removedValuesLength()),
      this.bb.createScalarList(this.loopedPortIds.bind(this), this.loopedPortIdsLength()),
      this.evaluationTimes() !== null ? this.evaluationTimes().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.portValues = this.portValues() !== null ? this.portValues().unpack() : null;
    _o.fullLoopValues = this.fullLoopValues() !== null ? this.fullLoopValues().unpack() : null;
    _o.patchLoopCounts = this.patchLoopCounts() !== null ? this.patchLoopCounts().unpack() : null;
    _o.layerLoopCounts = this.layerLoopCounts() !== null ? this.layerLoopCounts().unpack() : null;
    _o.backwardsEdges = this.bb.createObjList(this.backwardsEdges.bind(this), this.backwardsEdgesLength());
    _o.errorPatches = this.bb.createScalarList(this.errorPatches.bind(this), this.errorPatchesLength());
    _o.consoleLogMessages = this.bb.createObjList(this.consoleLogMessages.bind(this), this.consoleLogMessagesLength());
    _o.removedValues = this.bb.createScalarList(this.removedValues.bind(this), this.removedValuesLength());
    _o.loopedPortIds = this.bb.createScalarList(this.loopedPortIds.bind(this), this.loopedPortIdsLength());
    _o.evaluationTimes = this.evaluationTimes() !== null ? this.evaluationTimes().unpack() : null;
  }
};
var WireEvaluatorObserveExecutionResponseFT = class {
  constructor(portValues = null, fullLoopValues = null, patchLoopCounts = null, layerLoopCounts = null, backwardsEdges = [], errorPatches = [], consoleLogMessages = [], removedValues = [], loopedPortIds = [], evaluationTimes = null) {
    this.portValues = portValues;
    this.fullLoopValues = fullLoopValues;
    this.patchLoopCounts = patchLoopCounts;
    this.layerLoopCounts = layerLoopCounts;
    this.backwardsEdges = backwardsEdges;
    this.errorPatches = errorPatches;
    this.consoleLogMessages = consoleLogMessages;
    this.removedValues = removedValues;
    this.loopedPortIds = loopedPortIds;
    this.evaluationTimes = evaluationTimes;
  }
  pack(builder) {
    const portValues = this.portValues !== null ? this.portValues.pack(builder) : 0;
    const fullLoopValues = this.fullLoopValues !== null ? this.fullLoopValues.pack(builder) : 0;
    const patchLoopCounts = this.patchLoopCounts !== null ? this.patchLoopCounts.pack(builder) : 0;
    const layerLoopCounts = this.layerLoopCounts !== null ? this.layerLoopCounts.pack(builder) : 0;
    const backwardsEdges = WireEvaluatorObserveExecutionResponseF.createBackwardsEdgesVector(builder, builder.createObjectOffsetList(this.backwardsEdges));
    const errorPatches = WireEvaluatorObserveExecutionResponseF.createErrorPatchesVector(builder, this.errorPatches);
    const consoleLogMessages = WireEvaluatorObserveExecutionResponseF.createConsoleLogMessagesVector(builder, builder.createObjectOffsetList(this.consoleLogMessages));
    const removedValues = WireEvaluatorObserveExecutionResponseF.createRemovedValuesVector(builder, this.removedValues);
    const loopedPortIds = WireEvaluatorObserveExecutionResponseF.createLoopedPortIdsVector(builder, this.loopedPortIds);
    const evaluationTimes = this.evaluationTimes !== null ? this.evaluationTimes.pack(builder) : 0;
    WireEvaluatorObserveExecutionResponseF.startWireEvaluatorObserveExecutionResponseF(builder);
    WireEvaluatorObserveExecutionResponseF.addPortValues(builder, portValues);
    WireEvaluatorObserveExecutionResponseF.addFullLoopValues(builder, fullLoopValues);
    WireEvaluatorObserveExecutionResponseF.addPatchLoopCounts(builder, patchLoopCounts);
    WireEvaluatorObserveExecutionResponseF.addLayerLoopCounts(builder, layerLoopCounts);
    WireEvaluatorObserveExecutionResponseF.addBackwardsEdges(builder, backwardsEdges);
    WireEvaluatorObserveExecutionResponseF.addErrorPatches(builder, errorPatches);
    WireEvaluatorObserveExecutionResponseF.addConsoleLogMessages(builder, consoleLogMessages);
    WireEvaluatorObserveExecutionResponseF.addRemovedValues(builder, removedValues);
    WireEvaluatorObserveExecutionResponseF.addLoopedPortIds(builder, loopedPortIds);
    WireEvaluatorObserveExecutionResponseF.addEvaluationTimes(builder, evaluationTimes);
    return WireEvaluatorObserveExecutionResponseF.endWireEvaluatorObserveExecutionResponseF(builder);
  }
};

// src/gen/diamond/engine/wire-evaluator-snapshot-execution-response-f.ts
var WireEvaluatorSnapshotExecutionResponseF = class _WireEvaluatorSnapshotExecutionResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireEvaluatorSnapshotExecutionResponseF(bb, obj) {
    return (obj || new _WireEvaluatorSnapshotExecutionResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireEvaluatorSnapshotExecutionResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireEvaluatorSnapshotExecutionResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  found() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  frameNumber() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  portValues(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new MapIDValue()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  fullLoopValues(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new MapIDLoop()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  loopedPortIds(index) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readUint64(this.bb.__vector(this.bb_pos + offset) + index * 8) : BigInt(0);
  }
  loopedPortIdsLength() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  patchLoopCounts(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new MapIDLoopCount()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  layerLoopCounts(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new MapIDLoopCount()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  errorPatches(index) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? this.bb.readUint64(this.bb.__vector(this.bb_pos + offset) + index * 8) : BigInt(0);
  }
  errorPatchesLength() {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startWireEvaluatorSnapshotExecutionResponseF(builder) {
    builder.startObject(8);
  }
  static addFound(builder, found) {
    builder.addFieldInt8(0, +found, 0);
  }
  static addFrameNumber(builder, frameNumber) {
    builder.addFieldInt64(1, frameNumber, BigInt("0"));
  }
  static addPortValues(builder, portValuesOffset) {
    builder.addFieldOffset(2, portValuesOffset, 0);
  }
  static addFullLoopValues(builder, fullLoopValuesOffset) {
    builder.addFieldOffset(3, fullLoopValuesOffset, 0);
  }
  static addLoopedPortIds(builder, loopedPortIdsOffset) {
    builder.addFieldOffset(4, loopedPortIdsOffset, 0);
  }
  static createLoopedPortIdsVector(builder, data) {
    builder.startVector(8, data.length, 8);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addInt64(data[i]);
    }
    return builder.endVector();
  }
  static startLoopedPortIdsVector(builder, numElems) {
    builder.startVector(8, numElems, 8);
  }
  static addPatchLoopCounts(builder, patchLoopCountsOffset) {
    builder.addFieldOffset(5, patchLoopCountsOffset, 0);
  }
  static addLayerLoopCounts(builder, layerLoopCountsOffset) {
    builder.addFieldOffset(6, layerLoopCountsOffset, 0);
  }
  static addErrorPatches(builder, errorPatchesOffset) {
    builder.addFieldOffset(7, errorPatchesOffset, 0);
  }
  static createErrorPatchesVector(builder, data) {
    builder.startVector(8, data.length, 8);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addInt64(data[i]);
    }
    return builder.endVector();
  }
  static startErrorPatchesVector(builder, numElems) {
    builder.startVector(8, numElems, 8);
  }
  static endWireEvaluatorSnapshotExecutionResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new WireEvaluatorSnapshotExecutionResponseFT(
      this.found(),
      this.frameNumber(),
      this.portValues() !== null ? this.portValues().unpack() : null,
      this.fullLoopValues() !== null ? this.fullLoopValues().unpack() : null,
      this.bb.createScalarList(this.loopedPortIds.bind(this), this.loopedPortIdsLength()),
      this.patchLoopCounts() !== null ? this.patchLoopCounts().unpack() : null,
      this.layerLoopCounts() !== null ? this.layerLoopCounts().unpack() : null,
      this.bb.createScalarList(this.errorPatches.bind(this), this.errorPatchesLength())
    );
  }
  unpackTo(_o) {
    _o.found = this.found();
    _o.frameNumber = this.frameNumber();
    _o.portValues = this.portValues() !== null ? this.portValues().unpack() : null;
    _o.fullLoopValues = this.fullLoopValues() !== null ? this.fullLoopValues().unpack() : null;
    _o.loopedPortIds = this.bb.createScalarList(this.loopedPortIds.bind(this), this.loopedPortIdsLength());
    _o.patchLoopCounts = this.patchLoopCounts() !== null ? this.patchLoopCounts().unpack() : null;
    _o.layerLoopCounts = this.layerLoopCounts() !== null ? this.layerLoopCounts().unpack() : null;
    _o.errorPatches = this.bb.createScalarList(this.errorPatches.bind(this), this.errorPatchesLength());
  }
};
var WireEvaluatorSnapshotExecutionResponseFT = class {
  constructor(found = false, frameNumber = BigInt("0"), portValues = null, fullLoopValues = null, loopedPortIds = [], patchLoopCounts = null, layerLoopCounts = null, errorPatches = []) {
    this.found = found;
    this.frameNumber = frameNumber;
    this.portValues = portValues;
    this.fullLoopValues = fullLoopValues;
    this.loopedPortIds = loopedPortIds;
    this.patchLoopCounts = patchLoopCounts;
    this.layerLoopCounts = layerLoopCounts;
    this.errorPatches = errorPatches;
  }
  pack(builder) {
    const portValues = this.portValues !== null ? this.portValues.pack(builder) : 0;
    const fullLoopValues = this.fullLoopValues !== null ? this.fullLoopValues.pack(builder) : 0;
    const loopedPortIds = WireEvaluatorSnapshotExecutionResponseF.createLoopedPortIdsVector(builder, this.loopedPortIds);
    const patchLoopCounts = this.patchLoopCounts !== null ? this.patchLoopCounts.pack(builder) : 0;
    const layerLoopCounts = this.layerLoopCounts !== null ? this.layerLoopCounts.pack(builder) : 0;
    const errorPatches = WireEvaluatorSnapshotExecutionResponseF.createErrorPatchesVector(builder, this.errorPatches);
    WireEvaluatorSnapshotExecutionResponseF.startWireEvaluatorSnapshotExecutionResponseF(builder);
    WireEvaluatorSnapshotExecutionResponseF.addFound(builder, this.found);
    WireEvaluatorSnapshotExecutionResponseF.addFrameNumber(builder, this.frameNumber);
    WireEvaluatorSnapshotExecutionResponseF.addPortValues(builder, portValues);
    WireEvaluatorSnapshotExecutionResponseF.addFullLoopValues(builder, fullLoopValues);
    WireEvaluatorSnapshotExecutionResponseF.addLoopedPortIds(builder, loopedPortIds);
    WireEvaluatorSnapshotExecutionResponseF.addPatchLoopCounts(builder, patchLoopCounts);
    WireEvaluatorSnapshotExecutionResponseF.addLayerLoopCounts(builder, layerLoopCounts);
    WireEvaluatorSnapshotExecutionResponseF.addErrorPatches(builder, errorPatches);
    return WireEvaluatorSnapshotExecutionResponseF.endWireEvaluatorSnapshotExecutionResponseF(builder);
  }
};

// src/gen/diamond/engine/wire-get-bluetooth-info-response-f.ts
var WireGetBluetoothInfoResponseF = class _WireGetBluetoothInfoResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetBluetoothInfoResponseF(bb, obj) {
    return (obj || new _WireGetBluetoothInfoResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetBluetoothInfoResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetBluetoothInfoResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  scanPeripherals() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  static startWireGetBluetoothInfoResponseF(builder) {
    builder.startObject(1);
  }
  static addScanPeripherals(builder, scanPeripherals) {
    builder.addFieldInt8(0, +scanPeripherals, 0);
  }
  static endWireGetBluetoothInfoResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetBluetoothInfoResponseF(builder, scanPeripherals) {
    _WireGetBluetoothInfoResponseF.startWireGetBluetoothInfoResponseF(builder);
    _WireGetBluetoothInfoResponseF.addScanPeripherals(builder, scanPeripherals);
    return _WireGetBluetoothInfoResponseF.endWireGetBluetoothInfoResponseF(builder);
  }
  unpack() {
    return new WireGetBluetoothInfoResponseFT(
      this.scanPeripherals()
    );
  }
  unpackTo(_o) {
    _o.scanPeripherals = this.scanPeripherals();
  }
};
var WireGetBluetoothInfoResponseFT = class {
  constructor(scanPeripherals = false) {
    this.scanPeripherals = scanPeripherals;
  }
  pack(builder) {
    return WireGetBluetoothInfoResponseF.createWireGetBluetoothInfoResponseF(
      builder,
      this.scanPeripherals
    );
  }
};

// src/gen/diamond/engine/wire-get-config-response-f.ts
var WireGetConfigResponseF = class _WireGetConfigResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetConfigResponseF(bb, obj) {
    return (obj || new _WireGetConfigResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetConfigResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetConfigResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  config(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startWireGetConfigResponseF(builder) {
    builder.startObject(1);
  }
  static addConfig(builder, configOffset) {
    builder.addFieldOffset(0, configOffset, 0);
  }
  static endWireGetConfigResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetConfigResponseF(builder, configOffset) {
    _WireGetConfigResponseF.startWireGetConfigResponseF(builder);
    _WireGetConfigResponseF.addConfig(builder, configOffset);
    return _WireGetConfigResponseF.endWireGetConfigResponseF(builder);
  }
  unpack() {
    return new WireGetConfigResponseFT(
      this.config() !== null ? this.config().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.config = this.config() !== null ? this.config().unpack() : null;
  }
};
var WireGetConfigResponseFT = class {
  constructor(config = null) {
    this.config = config;
  }
  pack(builder) {
    const config = this.config !== null ? this.config.pack(builder) : 0;
    return WireGetConfigResponseF.createWireGetConfigResponseF(
      builder,
      config
    );
  }
};

// src/gen/diamond/engine/data-channel-connection-request-f.ts
var DataChannelConnectionRequestF = class _DataChannelConnectionRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDataChannelConnectionRequestF(bb, obj) {
    return (obj || new _DataChannelConnectionRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDataChannelConnectionRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DataChannelConnectionRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  service() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNKNOWN */;
  }
  address(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  action() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNKNOWN */;
  }
  static startDataChannelConnectionRequestF(builder) {
    builder.startObject(3);
  }
  static addService(builder, service) {
    builder.addFieldInt8(0, service, 0 /* UNKNOWN */);
  }
  static addAddress(builder, addressOffset) {
    builder.addFieldOffset(1, addressOffset, 0);
  }
  static addAction(builder, action) {
    builder.addFieldInt8(2, action, 0 /* UNKNOWN */);
  }
  static endDataChannelConnectionRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createDataChannelConnectionRequestF(builder, service, addressOffset, action) {
    _DataChannelConnectionRequestF.startDataChannelConnectionRequestF(builder);
    _DataChannelConnectionRequestF.addService(builder, service);
    _DataChannelConnectionRequestF.addAddress(builder, addressOffset);
    _DataChannelConnectionRequestF.addAction(builder, action);
    return _DataChannelConnectionRequestF.endDataChannelConnectionRequestF(builder);
  }
  unpack() {
    return new DataChannelConnectionRequestFT(
      this.service(),
      this.address(),
      this.action()
    );
  }
  unpackTo(_o) {
    _o.service = this.service();
    _o.address = this.address();
    _o.action = this.action();
  }
};
var DataChannelConnectionRequestFT = class {
  constructor(service = 0 /* UNKNOWN */, address = null, action = 0 /* UNKNOWN */) {
    this.service = service;
    this.address = address;
    this.action = action;
  }
  pack(builder) {
    const address = this.address !== null ? builder.createString(this.address) : 0;
    return DataChannelConnectionRequestF.createDataChannelConnectionRequestF(
      builder,
      this.service,
      address,
      this.action
    );
  }
};

// src/gen/diamond/engine/data-channel-send-request-f.ts
var DataChannelSendRequestF = class _DataChannelSendRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDataChannelSendRequestF(bb, obj) {
    return (obj || new _DataChannelSendRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDataChannelSendRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DataChannelSendRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  content(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new DataChannelContentF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startDataChannelSendRequestF(builder) {
    builder.startObject(1);
  }
  static addContent(builder, contentOffset) {
    builder.addFieldOffset(0, contentOffset, 0);
  }
  static endDataChannelSendRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createDataChannelSendRequestF(builder, contentOffset) {
    _DataChannelSendRequestF.startDataChannelSendRequestF(builder);
    _DataChannelSendRequestF.addContent(builder, contentOffset);
    return _DataChannelSendRequestF.endDataChannelSendRequestF(builder);
  }
  unpack() {
    return new DataChannelSendRequestFT(
      this.content() !== null ? this.content().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.content = this.content() !== null ? this.content().unpack() : null;
  }
};
var DataChannelSendRequestFT = class {
  constructor(content = null) {
    this.content = content;
  }
  pack(builder) {
    const content = this.content !== null ? this.content.pack(builder) : 0;
    return DataChannelSendRequestF.createDataChannelSendRequestF(
      builder,
      content
    );
  }
};

// src/gen/diamond/engine/data-channel-request-f.ts
var DataChannelRequestF = class _DataChannelRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDataChannelRequestF(bb, obj) {
    return (obj || new _DataChannelRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDataChannelRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DataChannelRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  context(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new DataChannelContextF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  channelSpecificInfo(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  connection(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new DataChannelConnectionRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  send(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new DataChannelSendRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startDataChannelRequestF(builder) {
    builder.startObject(4);
  }
  static addContext(builder, contextOffset) {
    builder.addFieldOffset(0, contextOffset, 0);
  }
  static addChannelSpecificInfo(builder, channelSpecificInfoOffset) {
    builder.addFieldOffset(1, channelSpecificInfoOffset, 0);
  }
  static addConnection(builder, connectionOffset) {
    builder.addFieldOffset(2, connectionOffset, 0);
  }
  static addSend(builder, sendOffset) {
    builder.addFieldOffset(3, sendOffset, 0);
  }
  static endDataChannelRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new DataChannelRequestFT(
      this.context() !== null ? this.context().unpack() : null,
      this.channelSpecificInfo() !== null ? this.channelSpecificInfo().unpack() : null,
      this.connection() !== null ? this.connection().unpack() : null,
      this.send() !== null ? this.send().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.context = this.context() !== null ? this.context().unpack() : null;
    _o.channelSpecificInfo = this.channelSpecificInfo() !== null ? this.channelSpecificInfo().unpack() : null;
    _o.connection = this.connection() !== null ? this.connection().unpack() : null;
    _o.send = this.send() !== null ? this.send().unpack() : null;
  }
};
var DataChannelRequestFT = class {
  constructor(context = null, channelSpecificInfo = null, connection = null, send = null) {
    this.context = context;
    this.channelSpecificInfo = channelSpecificInfo;
    this.connection = connection;
    this.send = send;
  }
  pack(builder) {
    const context = this.context !== null ? this.context.pack(builder) : 0;
    const channelSpecificInfo = this.channelSpecificInfo !== null ? this.channelSpecificInfo.pack(builder) : 0;
    const connection = this.connection !== null ? this.connection.pack(builder) : 0;
    const send = this.send !== null ? this.send.pack(builder) : 0;
    DataChannelRequestF.startDataChannelRequestF(builder);
    DataChannelRequestF.addContext(builder, context);
    DataChannelRequestF.addChannelSpecificInfo(builder, channelSpecificInfo);
    DataChannelRequestF.addConnection(builder, connection);
    DataChannelRequestF.addSend(builder, send);
    return DataChannelRequestF.endDataChannelRequestF(builder);
  }
};

// src/gen/diamond/engine/data-channel-event-request.ts
var DataChannelEventRequest = class _DataChannelEventRequest {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDataChannelEventRequest(bb, obj) {
    return (obj || new _DataChannelEventRequest()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDataChannelEventRequest(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DataChannelEventRequest()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNKNOWN */;
  }
  second(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new DataChannelRequestF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  secondLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startDataChannelEventRequest(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, first) {
    builder.addFieldInt8(0, first, 0 /* UNKNOWN */);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static createSecondVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startSecondVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endDataChannelEventRequest(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createDataChannelEventRequest(builder, first, secondOffset) {
    _DataChannelEventRequest.startDataChannelEventRequest(builder);
    _DataChannelEventRequest.addFirst(builder, first);
    _DataChannelEventRequest.addSecond(builder, secondOffset);
    return _DataChannelEventRequest.endDataChannelEventRequest(builder);
  }
  unpack() {
    return new DataChannelEventRequestT(
      this.first(),
      this.bb.createObjList(this.second.bind(this), this.secondLength())
    );
  }
  unpackTo(_o) {
    _o.first = this.first();
    _o.second = this.bb.createObjList(this.second.bind(this), this.secondLength());
  }
};
var DataChannelEventRequestT = class {
  constructor(first = 0 /* UNKNOWN */, second = []) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const second = DataChannelEventRequest.createSecondVector(builder, builder.createObjectOffsetList(this.second));
    return DataChannelEventRequest.createDataChannelEventRequest(
      builder,
      this.first,
      second
    );
  }
};

// src/gen/diamond/engine/map-data-channel-event-request.ts
var MapDataChannelEventRequest = class _MapDataChannelEventRequest {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapDataChannelEventRequest(bb, obj) {
    return (obj || new _MapDataChannelEventRequest()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapDataChannelEventRequest(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapDataChannelEventRequest()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new DataChannelEventRequest()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapDataChannelEventRequest(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapDataChannelEventRequest(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapDataChannelEventRequest(builder, valueOffset) {
    _MapDataChannelEventRequest.startMapDataChannelEventRequest(builder);
    _MapDataChannelEventRequest.addValue(builder, valueOffset);
    return _MapDataChannelEventRequest.endMapDataChannelEventRequest(builder);
  }
  unpack() {
    return new MapDataChannelEventRequestT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapDataChannelEventRequestT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapDataChannelEventRequest.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapDataChannelEventRequest.createMapDataChannelEventRequest(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/data-channel-connection-event-request.ts
var DataChannelConnectionEventRequest = class _DataChannelConnectionEventRequest {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDataChannelConnectionEventRequest(bb, obj) {
    return (obj || new _DataChannelConnectionEventRequest()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDataChannelConnectionEventRequest(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DataChannelConnectionEventRequest()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new MapDataChannelEventRequest()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startDataChannelConnectionEventRequest(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, firstOffset) {
    builder.addFieldOffset(0, firstOffset, 0);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endDataChannelConnectionEventRequest(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new DataChannelConnectionEventRequestT(
      this.first() !== null ? this.first().unpack() : null,
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first() !== null ? this.first().unpack() : null;
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var DataChannelConnectionEventRequestT = class {
  constructor(first = null, second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const first = this.first !== null ? this.first.pack(builder) : 0;
    const second = this.second !== null ? this.second.pack(builder) : 0;
    DataChannelConnectionEventRequest.startDataChannelConnectionEventRequest(builder);
    DataChannelConnectionEventRequest.addFirst(builder, first);
    DataChannelConnectionEventRequest.addSecond(builder, second);
    return DataChannelConnectionEventRequest.endDataChannelConnectionEventRequest(builder);
  }
};

// src/gen/diamond/engine/map-data-channel-connection-event-request.ts
var MapDataChannelConnectionEventRequest = class _MapDataChannelConnectionEventRequest {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapDataChannelConnectionEventRequest(bb, obj) {
    return (obj || new _MapDataChannelConnectionEventRequest()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapDataChannelConnectionEventRequest(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapDataChannelConnectionEventRequest()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new DataChannelConnectionEventRequest()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapDataChannelConnectionEventRequest(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapDataChannelConnectionEventRequest(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapDataChannelConnectionEventRequest(builder, valueOffset) {
    _MapDataChannelConnectionEventRequest.startMapDataChannelConnectionEventRequest(builder);
    _MapDataChannelConnectionEventRequest.addValue(builder, valueOffset);
    return _MapDataChannelConnectionEventRequest.endMapDataChannelConnectionEventRequest(builder);
  }
  unpack() {
    return new MapDataChannelConnectionEventRequestT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapDataChannelConnectionEventRequestT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapDataChannelConnectionEventRequest.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapDataChannelConnectionEventRequest.createMapDataChannelConnectionEventRequest(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/wire-get-data-channel-info-response-f.ts
var WireGetDataChannelInfoResponseF = class _WireGetDataChannelInfoResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetDataChannelInfoResponseF(bb, obj) {
    return (obj || new _WireGetDataChannelInfoResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetDataChannelInfoResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetDataChannelInfoResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  dataChannelInfo(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new MapDataChannelConnectionEventRequest()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startWireGetDataChannelInfoResponseF(builder) {
    builder.startObject(1);
  }
  static addDataChannelInfo(builder, dataChannelInfoOffset) {
    builder.addFieldOffset(0, dataChannelInfoOffset, 0);
  }
  static endWireGetDataChannelInfoResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetDataChannelInfoResponseF(builder, dataChannelInfoOffset) {
    _WireGetDataChannelInfoResponseF.startWireGetDataChannelInfoResponseF(builder);
    _WireGetDataChannelInfoResponseF.addDataChannelInfo(builder, dataChannelInfoOffset);
    return _WireGetDataChannelInfoResponseF.endWireGetDataChannelInfoResponseF(builder);
  }
  unpack() {
    return new WireGetDataChannelInfoResponseFT(
      this.dataChannelInfo() !== null ? this.dataChannelInfo().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.dataChannelInfo = this.dataChannelInfo() !== null ? this.dataChannelInfo().unpack() : null;
  }
};
var WireGetDataChannelInfoResponseFT = class {
  constructor(dataChannelInfo = null) {
    this.dataChannelInfo = dataChannelInfo;
  }
  pack(builder) {
    const dataChannelInfo = this.dataChannelInfo !== null ? this.dataChannelInfo.pack(builder) : 0;
    return WireGetDataChannelInfoResponseF.createWireGetDataChannelInfoResponseF(
      builder,
      dataChannelInfo
    );
  }
};

// src/gen/diamond/engine/wire-get-gpssettings-response-f.ts
var WireGetGPSSettingsResponseF = class _WireGetGPSSettingsResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetGPSSettingsResponseF(bb, obj) {
    return (obj || new _WireGetGPSSettingsResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetGPSSettingsResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetGPSSettingsResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  needsGps() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  static startWireGetGPSSettingsResponseF(builder) {
    builder.startObject(1);
  }
  static addNeedsGps(builder, needsGps) {
    builder.addFieldInt8(0, +needsGps, 0);
  }
  static endWireGetGPSSettingsResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetGPSSettingsResponseF(builder, needsGps) {
    _WireGetGPSSettingsResponseF.startWireGetGPSSettingsResponseF(builder);
    _WireGetGPSSettingsResponseF.addNeedsGps(builder, needsGps);
    return _WireGetGPSSettingsResponseF.endWireGetGPSSettingsResponseF(builder);
  }
  unpack() {
    return new WireGetGPSSettingsResponseFT(
      this.needsGps()
    );
  }
  unpackTo(_o) {
    _o.needsGps = this.needsGps();
  }
};
var WireGetGPSSettingsResponseFT = class {
  constructor(needsGps = false) {
    this.needsGps = needsGps;
  }
  pack(builder) {
    return WireGetGPSSettingsResponseF.createWireGetGPSSettingsResponseF(
      builder,
      this.needsGps
    );
  }
};

// src/gen/diamond/engine/device-orientation-state-f.ts
var DeviceOrientationStateF = class _DeviceOrientationStateF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsDeviceOrientationStateF(bb, obj) {
    return (obj || new _DeviceOrientationStateF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsDeviceOrientationStateF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _DeviceOrientationStateF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  deviceOrientation() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  interfaceOrientation() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  supportedInterfaceOrientations() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("1");
  }
  defaultInterfaceOrientation() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  supportedDeviceOrientations() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("1");
  }
  static startDeviceOrientationStateF(builder) {
    builder.startObject(5);
  }
  static addDeviceOrientation(builder, deviceOrientation) {
    builder.addFieldInt64(0, deviceOrientation, BigInt("0"));
  }
  static addInterfaceOrientation(builder, interfaceOrientation) {
    builder.addFieldInt64(1, interfaceOrientation, BigInt("0"));
  }
  static addSupportedInterfaceOrientations(builder, supportedInterfaceOrientations) {
    builder.addFieldInt64(2, supportedInterfaceOrientations, BigInt("1"));
  }
  static addDefaultInterfaceOrientation(builder, defaultInterfaceOrientation) {
    builder.addFieldInt64(3, defaultInterfaceOrientation, BigInt("0"));
  }
  static addSupportedDeviceOrientations(builder, supportedDeviceOrientations) {
    builder.addFieldInt64(4, supportedDeviceOrientations, BigInt("1"));
  }
  static endDeviceOrientationStateF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createDeviceOrientationStateF(builder, deviceOrientation, interfaceOrientation, supportedInterfaceOrientations, defaultInterfaceOrientation, supportedDeviceOrientations) {
    _DeviceOrientationStateF.startDeviceOrientationStateF(builder);
    _DeviceOrientationStateF.addDeviceOrientation(builder, deviceOrientation);
    _DeviceOrientationStateF.addInterfaceOrientation(builder, interfaceOrientation);
    _DeviceOrientationStateF.addSupportedInterfaceOrientations(builder, supportedInterfaceOrientations);
    _DeviceOrientationStateF.addDefaultInterfaceOrientation(builder, defaultInterfaceOrientation);
    _DeviceOrientationStateF.addSupportedDeviceOrientations(builder, supportedDeviceOrientations);
    return _DeviceOrientationStateF.endDeviceOrientationStateF(builder);
  }
  unpack() {
    return new DeviceOrientationStateFT(
      this.deviceOrientation(),
      this.interfaceOrientation(),
      this.supportedInterfaceOrientations(),
      this.defaultInterfaceOrientation(),
      this.supportedDeviceOrientations()
    );
  }
  unpackTo(_o) {
    _o.deviceOrientation = this.deviceOrientation();
    _o.interfaceOrientation = this.interfaceOrientation();
    _o.supportedInterfaceOrientations = this.supportedInterfaceOrientations();
    _o.defaultInterfaceOrientation = this.defaultInterfaceOrientation();
    _o.supportedDeviceOrientations = this.supportedDeviceOrientations();
  }
};
var DeviceOrientationStateFT = class {
  constructor(deviceOrientation = BigInt("0"), interfaceOrientation = BigInt("0"), supportedInterfaceOrientations = BigInt("1"), defaultInterfaceOrientation = BigInt("0"), supportedDeviceOrientations = BigInt("1")) {
    this.deviceOrientation = deviceOrientation;
    this.interfaceOrientation = interfaceOrientation;
    this.supportedInterfaceOrientations = supportedInterfaceOrientations;
    this.defaultInterfaceOrientation = defaultInterfaceOrientation;
    this.supportedDeviceOrientations = supportedDeviceOrientations;
  }
  pack(builder) {
    return DeviceOrientationStateF.createDeviceOrientationStateF(
      builder,
      this.deviceOrientation,
      this.interfaceOrientation,
      this.supportedInterfaceOrientations,
      this.defaultInterfaceOrientation,
      this.supportedDeviceOrientations
    );
  }
};

// src/gen/diamond/engine/blur-settings-f.ts
var BlurSettingsF = class _BlurSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsBlurSettingsF(bb, obj) {
    return (obj || new _BlurSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsBlurSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _BlurSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  radius() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  saturation() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  marginWidth() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  scale() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  static startBlurSettingsF(builder) {
    builder.startObject(4);
  }
  static addRadius(builder, radius) {
    builder.addFieldFloat64(0, radius, 0);
  }
  static addSaturation(builder, saturation) {
    builder.addFieldFloat64(1, saturation, 0);
  }
  static addMarginWidth(builder, marginWidth) {
    builder.addFieldFloat64(2, marginWidth, 0);
  }
  static addScale(builder, scale) {
    builder.addFieldFloat64(3, scale, 0);
  }
  static endBlurSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createBlurSettingsF(builder, radius, saturation, marginWidth, scale) {
    _BlurSettingsF.startBlurSettingsF(builder);
    _BlurSettingsF.addRadius(builder, radius);
    _BlurSettingsF.addSaturation(builder, saturation);
    _BlurSettingsF.addMarginWidth(builder, marginWidth);
    _BlurSettingsF.addScale(builder, scale);
    return _BlurSettingsF.endBlurSettingsF(builder);
  }
  unpack() {
    return new BlurSettingsFT(
      this.radius(),
      this.saturation(),
      this.marginWidth(),
      this.scale()
    );
  }
  unpackTo(_o) {
    _o.radius = this.radius();
    _o.saturation = this.saturation();
    _o.marginWidth = this.marginWidth();
    _o.scale = this.scale();
  }
};
var BlurSettingsFT = class {
  constructor(radius = 0, saturation = 0, marginWidth = 0, scale = 0) {
    this.radius = radius;
    this.saturation = saturation;
    this.marginWidth = marginWidth;
    this.scale = scale;
  }
  pack(builder) {
    return BlurSettingsF.createBlurSettingsF(
      builder,
      this.radius,
      this.saturation,
      this.marginWidth,
      this.scale
    );
  }
};

// src/gen/diamond/engine/gradient-settings-f.ts
var GradientSettingsF = class _GradientSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsGradientSettingsF(bb, obj) {
    return (obj || new _GradientSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsGradientSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _GradientSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  gradient(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new GradientColorF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startGradientSettingsF(builder) {
    builder.startObject(1);
  }
  static addGradient(builder, gradientOffset) {
    builder.addFieldOffset(0, gradientOffset, 0);
  }
  static endGradientSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createGradientSettingsF(builder, gradientOffset) {
    _GradientSettingsF.startGradientSettingsF(builder);
    _GradientSettingsF.addGradient(builder, gradientOffset);
    return _GradientSettingsF.endGradientSettingsF(builder);
  }
  unpack() {
    return new GradientSettingsFT(
      this.gradient() !== null ? this.gradient().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.gradient = this.gradient() !== null ? this.gradient().unpack() : null;
  }
};
var GradientSettingsFT = class {
  constructor(gradient = null) {
    this.gradient = gradient;
  }
  pack(builder) {
    const gradient = this.gradient !== null ? this.gradient.pack(builder) : 0;
    return GradientSettingsF.createGradientSettingsF(
      builder,
      gradient
    );
  }
};

// src/gen/diamond/engine/map-snapshot-settings-f.ts
var MapSnapshotSettingsF = class _MapSnapshotSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapSnapshotSettingsF(bb, obj) {
    return (obj || new _MapSnapshotSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapSnapshotSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapSnapshotSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  center(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  span(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  showPointsOfInterest() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : true;
  }
  appearance() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* Default */;
  }
  static startMapSnapshotSettingsF(builder) {
    builder.startObject(4);
  }
  static addCenter(builder, centerOffset) {
    builder.addFieldStruct(0, centerOffset, 0);
  }
  static addSpan(builder, spanOffset) {
    builder.addFieldStruct(1, spanOffset, 0);
  }
  static addShowPointsOfInterest(builder, showPointsOfInterest) {
    builder.addFieldInt8(2, +showPointsOfInterest, 1);
  }
  static addAppearance(builder, appearance) {
    builder.addFieldInt8(3, appearance, 0 /* Default */);
  }
  static endMapSnapshotSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new MapSnapshotSettingsFT(
      this.center() !== null ? this.center().unpack() : null,
      this.span() !== null ? this.span().unpack() : null,
      this.showPointsOfInterest(),
      this.appearance()
    );
  }
  unpackTo(_o) {
    _o.center = this.center() !== null ? this.center().unpack() : null;
    _o.span = this.span() !== null ? this.span().unpack() : null;
    _o.showPointsOfInterest = this.showPointsOfInterest();
    _o.appearance = this.appearance();
  }
};
var MapSnapshotSettingsFT = class {
  constructor(center = null, span = null, showPointsOfInterest = true, appearance = 0 /* Default */) {
    this.center = center;
    this.span = span;
    this.showPointsOfInterest = showPointsOfInterest;
    this.appearance = appearance;
  }
  pack(builder) {
    MapSnapshotSettingsF.startMapSnapshotSettingsF(builder);
    MapSnapshotSettingsF.addCenter(builder, this.center !== null ? this.center.pack(builder) : 0);
    MapSnapshotSettingsF.addSpan(builder, this.span !== null ? this.span.pack(builder) : 0);
    MapSnapshotSettingsF.addShowPointsOfInterest(builder, this.showPointsOfInterest);
    MapSnapshotSettingsF.addAppearance(builder, this.appearance);
    return MapSnapshotSettingsF.endMapSnapshotSettingsF(builder);
  }
};

// src/gen/diamond/engine/map-view-settings-f.ts
var MapViewSettingsF = class _MapViewSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapViewSettingsF(bb, obj) {
    return (obj || new _MapViewSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapViewSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapViewSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  center(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  span(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  annotations(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  configuration() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* Standard */;
  }
  showPointsOfInterest() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : true;
  }
  showScale() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  showCompass() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : true;
  }
  userLocationMode() {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* Off */;
  }
  appearance() {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* Default */;
  }
  static startMapViewSettingsF(builder) {
    builder.startObject(9);
  }
  static addCenter(builder, centerOffset) {
    builder.addFieldStruct(0, centerOffset, 0);
  }
  static addSpan(builder, spanOffset) {
    builder.addFieldStruct(1, spanOffset, 0);
  }
  static addAnnotations(builder, annotationsOffset) {
    builder.addFieldOffset(2, annotationsOffset, 0);
  }
  static addConfiguration(builder, configuration) {
    builder.addFieldInt8(3, configuration, 0 /* Standard */);
  }
  static addShowPointsOfInterest(builder, showPointsOfInterest) {
    builder.addFieldInt8(4, +showPointsOfInterest, 1);
  }
  static addShowScale(builder, showScale) {
    builder.addFieldInt8(5, +showScale, 0);
  }
  static addShowCompass(builder, showCompass) {
    builder.addFieldInt8(6, +showCompass, 1);
  }
  static addUserLocationMode(builder, userLocationMode) {
    builder.addFieldInt8(7, userLocationMode, 0 /* Off */);
  }
  static addAppearance(builder, appearance) {
    builder.addFieldInt8(8, appearance, 0 /* Default */);
  }
  static endMapViewSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new MapViewSettingsFT(
      this.center() !== null ? this.center().unpack() : null,
      this.span() !== null ? this.span().unpack() : null,
      this.annotations() !== null ? this.annotations().unpack() : null,
      this.configuration(),
      this.showPointsOfInterest(),
      this.showScale(),
      this.showCompass(),
      this.userLocationMode(),
      this.appearance()
    );
  }
  unpackTo(_o) {
    _o.center = this.center() !== null ? this.center().unpack() : null;
    _o.span = this.span() !== null ? this.span().unpack() : null;
    _o.annotations = this.annotations() !== null ? this.annotations().unpack() : null;
    _o.configuration = this.configuration();
    _o.showPointsOfInterest = this.showPointsOfInterest();
    _o.showScale = this.showScale();
    _o.showCompass = this.showCompass();
    _o.userLocationMode = this.userLocationMode();
    _o.appearance = this.appearance();
  }
};
var MapViewSettingsFT = class {
  constructor(center = null, span = null, annotations = null, configuration = 0 /* Standard */, showPointsOfInterest = true, showScale = false, showCompass = true, userLocationMode = 0 /* Off */, appearance = 0 /* Default */) {
    this.center = center;
    this.span = span;
    this.annotations = annotations;
    this.configuration = configuration;
    this.showPointsOfInterest = showPointsOfInterest;
    this.showScale = showScale;
    this.showCompass = showCompass;
    this.userLocationMode = userLocationMode;
    this.appearance = appearance;
  }
  pack(builder) {
    const annotations = this.annotations !== null ? this.annotations.pack(builder) : 0;
    MapViewSettingsF.startMapViewSettingsF(builder);
    MapViewSettingsF.addCenter(builder, this.center !== null ? this.center.pack(builder) : 0);
    MapViewSettingsF.addSpan(builder, this.span !== null ? this.span.pack(builder) : 0);
    MapViewSettingsF.addAnnotations(builder, annotations);
    MapViewSettingsF.addConfiguration(builder, this.configuration);
    MapViewSettingsF.addShowPointsOfInterest(builder, this.showPointsOfInterest);
    MapViewSettingsF.addShowScale(builder, this.showScale);
    MapViewSettingsF.addShowCompass(builder, this.showCompass);
    MapViewSettingsF.addUserLocationMode(builder, this.userLocationMode);
    MapViewSettingsF.addAppearance(builder, this.appearance);
    return MapViewSettingsF.endMapViewSettingsF(builder);
  }
};

// src/gen/diamond/engine/model3dplayback-settings-f.ts
var Model3DPlaybackSettingsF = class _Model3DPlaybackSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsModel3DPlaybackSettingsF(bb, obj) {
    return (obj || new _Model3DPlaybackSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsModel3DPlaybackSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _Model3DPlaybackSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  playing() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : true;
  }
  rate() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 1;
  }
  loop() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : true;
  }
  scrubbing() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  scrubTime() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  animationIndex() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  static startModel3DPlaybackSettingsF(builder) {
    builder.startObject(6);
  }
  static addPlaying(builder, playing) {
    builder.addFieldInt8(0, +playing, 1);
  }
  static addRate(builder, rate) {
    builder.addFieldFloat64(1, rate, 1);
  }
  static addLoop(builder, loop) {
    builder.addFieldInt8(2, +loop, 1);
  }
  static addScrubbing(builder, scrubbing) {
    builder.addFieldInt8(3, +scrubbing, 0);
  }
  static addScrubTime(builder, scrubTime) {
    builder.addFieldFloat64(4, scrubTime, 0);
  }
  static addAnimationIndex(builder, animationIndex) {
    builder.addFieldInt64(5, animationIndex, BigInt("0"));
  }
  static endModel3DPlaybackSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createModel3DPlaybackSettingsF(builder, playing, rate, loop, scrubbing, scrubTime, animationIndex) {
    _Model3DPlaybackSettingsF.startModel3DPlaybackSettingsF(builder);
    _Model3DPlaybackSettingsF.addPlaying(builder, playing);
    _Model3DPlaybackSettingsF.addRate(builder, rate);
    _Model3DPlaybackSettingsF.addLoop(builder, loop);
    _Model3DPlaybackSettingsF.addScrubbing(builder, scrubbing);
    _Model3DPlaybackSettingsF.addScrubTime(builder, scrubTime);
    _Model3DPlaybackSettingsF.addAnimationIndex(builder, animationIndex);
    return _Model3DPlaybackSettingsF.endModel3DPlaybackSettingsF(builder);
  }
  unpack() {
    return new Model3DPlaybackSettingsFT(
      this.playing(),
      this.rate(),
      this.loop(),
      this.scrubbing(),
      this.scrubTime(),
      this.animationIndex()
    );
  }
  unpackTo(_o) {
    _o.playing = this.playing();
    _o.rate = this.rate();
    _o.loop = this.loop();
    _o.scrubbing = this.scrubbing();
    _o.scrubTime = this.scrubTime();
    _o.animationIndex = this.animationIndex();
  }
};
var Model3DPlaybackSettingsFT = class {
  constructor(playing = true, rate = 1, loop = true, scrubbing = false, scrubTime = 0, animationIndex = BigInt("0")) {
    this.playing = playing;
    this.rate = rate;
    this.loop = loop;
    this.scrubbing = scrubbing;
    this.scrubTime = scrubTime;
    this.animationIndex = animationIndex;
  }
  pack(builder) {
    return Model3DPlaybackSettingsF.createModel3DPlaybackSettingsF(
      builder,
      this.playing,
      this.rate,
      this.loop,
      this.scrubbing,
      this.scrubTime,
      this.animationIndex
    );
  }
};

// src/gen/diamond/engine/particle-layer-f.ts
var ParticleLayerF = class _ParticleLayerF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsParticleLayerF(bb, obj) {
    return (obj || new _ParticleLayerF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsParticleLayerF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _ParticleLayerF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  lifetime() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  birthrate() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  velocity() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  velocityRange() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  angle() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  angleRange() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  acceleration(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  colorChange(obj) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? (obj || new GradientColorF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  scaleChange() {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  randomSeed() {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? this.bb.readUint32(this.bb_pos + offset) : 0;
  }
  static startParticleLayerF(builder) {
    builder.startObject(10);
  }
  static addLifetime(builder, lifetime) {
    builder.addFieldFloat64(0, lifetime, 0);
  }
  static addBirthrate(builder, birthrate) {
    builder.addFieldFloat64(1, birthrate, 0);
  }
  static addVelocity(builder, velocity) {
    builder.addFieldFloat64(2, velocity, 0);
  }
  static addVelocityRange(builder, velocityRange) {
    builder.addFieldFloat64(3, velocityRange, 0);
  }
  static addAngle(builder, angle) {
    builder.addFieldFloat64(4, angle, 0);
  }
  static addAngleRange(builder, angleRange) {
    builder.addFieldFloat64(5, angleRange, 0);
  }
  static addAcceleration(builder, accelerationOffset) {
    builder.addFieldStruct(6, accelerationOffset, 0);
  }
  static addColorChange(builder, colorChangeOffset) {
    builder.addFieldOffset(7, colorChangeOffset, 0);
  }
  static addScaleChange(builder, scaleChange) {
    builder.addFieldFloat64(8, scaleChange, 0);
  }
  static addRandomSeed(builder, randomSeed) {
    builder.addFieldInt32(9, randomSeed, 0);
  }
  static endParticleLayerF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new ParticleLayerFT(
      this.lifetime(),
      this.birthrate(),
      this.velocity(),
      this.velocityRange(),
      this.angle(),
      this.angleRange(),
      this.acceleration() !== null ? this.acceleration().unpack() : null,
      this.colorChange() !== null ? this.colorChange().unpack() : null,
      this.scaleChange(),
      this.randomSeed()
    );
  }
  unpackTo(_o) {
    _o.lifetime = this.lifetime();
    _o.birthrate = this.birthrate();
    _o.velocity = this.velocity();
    _o.velocityRange = this.velocityRange();
    _o.angle = this.angle();
    _o.angleRange = this.angleRange();
    _o.acceleration = this.acceleration() !== null ? this.acceleration().unpack() : null;
    _o.colorChange = this.colorChange() !== null ? this.colorChange().unpack() : null;
    _o.scaleChange = this.scaleChange();
    _o.randomSeed = this.randomSeed();
  }
};
var ParticleLayerFT = class {
  constructor(lifetime = 0, birthrate = 0, velocity = 0, velocityRange = 0, angle = 0, angleRange = 0, acceleration = null, colorChange = null, scaleChange = 0, randomSeed = 0) {
    this.lifetime = lifetime;
    this.birthrate = birthrate;
    this.velocity = velocity;
    this.velocityRange = velocityRange;
    this.angle = angle;
    this.angleRange = angleRange;
    this.acceleration = acceleration;
    this.colorChange = colorChange;
    this.scaleChange = scaleChange;
    this.randomSeed = randomSeed;
  }
  pack(builder) {
    const colorChange = this.colorChange !== null ? this.colorChange.pack(builder) : 0;
    ParticleLayerF.startParticleLayerF(builder);
    ParticleLayerF.addLifetime(builder, this.lifetime);
    ParticleLayerF.addBirthrate(builder, this.birthrate);
    ParticleLayerF.addVelocity(builder, this.velocity);
    ParticleLayerF.addVelocityRange(builder, this.velocityRange);
    ParticleLayerF.addAngle(builder, this.angle);
    ParticleLayerF.addAngleRange(builder, this.angleRange);
    ParticleLayerF.addAcceleration(builder, this.acceleration !== null ? this.acceleration.pack(builder) : 0);
    ParticleLayerF.addColorChange(builder, colorChange);
    ParticleLayerF.addScaleChange(builder, this.scaleChange);
    ParticleLayerF.addRandomSeed(builder, this.randomSeed);
    return ParticleLayerF.endParticleLayerF(builder);
  }
};

// src/gen/diamond/engine/shader-settings-f.ts
var ShaderSettingsF = class _ShaderSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsShaderSettingsF(bb, obj) {
    return (obj || new _ShaderSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsShaderSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _ShaderSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  skslSource(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  metalSource(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  uniforms(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startShaderSettingsF(builder) {
    builder.startObject(3);
  }
  static addSkslSource(builder, skslSourceOffset) {
    builder.addFieldOffset(0, skslSourceOffset, 0);
  }
  static addMetalSource(builder, metalSourceOffset) {
    builder.addFieldOffset(1, metalSourceOffset, 0);
  }
  static addUniforms(builder, uniformsOffset) {
    builder.addFieldOffset(2, uniformsOffset, 0);
  }
  static endShaderSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new ShaderSettingsFT(
      this.skslSource(),
      this.metalSource(),
      this.uniforms() !== null ? this.uniforms().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.skslSource = this.skslSource();
    _o.metalSource = this.metalSource();
    _o.uniforms = this.uniforms() !== null ? this.uniforms().unpack() : null;
  }
};
var ShaderSettingsFT = class {
  constructor(skslSource = null, metalSource = null, uniforms = null) {
    this.skslSource = skslSource;
    this.metalSource = metalSource;
    this.uniforms = uniforms;
  }
  pack(builder) {
    const skslSource = this.skslSource !== null ? builder.createString(this.skslSource) : 0;
    const metalSource = this.metalSource !== null ? builder.createString(this.metalSource) : 0;
    const uniforms = this.uniforms !== null ? this.uniforms.pack(builder) : 0;
    ShaderSettingsF.startShaderSettingsF(builder);
    ShaderSettingsF.addSkslSource(builder, skslSource);
    ShaderSettingsF.addMetalSource(builder, metalSource);
    ShaderSettingsF.addUniforms(builder, uniforms);
    return ShaderSettingsF.endShaderSettingsF(builder);
  }
};

// src/gen/diamond/engine/shadow-settings-f.ts
var ShadowSettingsF = class _ShadowSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsShadowSettingsF(bb, obj) {
    return (obj || new _ShadowSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsShadowSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _ShadowSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  opacity() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  radius() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  offset(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  color(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new GradientColorF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startShadowSettingsF(builder) {
    builder.startObject(4);
  }
  static addOpacity(builder, opacity) {
    builder.addFieldFloat64(0, opacity, 0);
  }
  static addRadius(builder, radius) {
    builder.addFieldFloat64(1, radius, 0);
  }
  static addOffset(builder, offsetOffset) {
    builder.addFieldStruct(2, offsetOffset, 0);
  }
  static addColor(builder, colorOffset) {
    builder.addFieldOffset(3, colorOffset, 0);
  }
  static endShadowSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new ShadowSettingsFT(
      this.opacity(),
      this.radius(),
      this.offset() !== null ? this.offset().unpack() : null,
      this.color() !== null ? this.color().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.opacity = this.opacity();
    _o.radius = this.radius();
    _o.offset = this.offset() !== null ? this.offset().unpack() : null;
    _o.color = this.color() !== null ? this.color().unpack() : null;
  }
};
var ShadowSettingsFT = class {
  constructor(opacity = 0, radius = 0, offset = null, color = null) {
    this.opacity = opacity;
    this.radius = radius;
    this.offset = offset;
    this.color = color;
  }
  pack(builder) {
    const color = this.color !== null ? this.color.pack(builder) : 0;
    ShadowSettingsF.startShadowSettingsF(builder);
    ShadowSettingsF.addOpacity(builder, this.opacity);
    ShadowSettingsF.addRadius(builder, this.radius);
    ShadowSettingsF.addOffset(builder, this.offset !== null ? this.offset.pack(builder) : 0);
    ShadowSettingsF.addColor(builder, color);
    return ShadowSettingsF.endShadowSettingsF(builder);
  }
};

// src/gen/diamond/engine/stroke-settings-f.ts
var StrokeSettingsF = class _StrokeSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsStrokeSettingsF(bb, obj) {
    return (obj || new _StrokeSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsStrokeSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _StrokeSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  strokeColor(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new GradientColorF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  strokeWidth() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  strokeStart() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  strokeEnd() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 1;
  }
  lineCap() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* Butt */;
  }
  borderPosition() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 1 /* Center */;
  }
  lineJoin() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* Miter */;
  }
  static startStrokeSettingsF(builder) {
    builder.startObject(7);
  }
  static addStrokeColor(builder, strokeColorOffset) {
    builder.addFieldOffset(0, strokeColorOffset, 0);
  }
  static addStrokeWidth(builder, strokeWidth) {
    builder.addFieldFloat64(1, strokeWidth, 0);
  }
  static addStrokeStart(builder, strokeStart) {
    builder.addFieldFloat64(2, strokeStart, 0);
  }
  static addStrokeEnd(builder, strokeEnd) {
    builder.addFieldFloat64(3, strokeEnd, 1);
  }
  static addLineCap(builder, lineCap) {
    builder.addFieldInt8(4, lineCap, 0 /* Butt */);
  }
  static addBorderPosition(builder, borderPosition) {
    builder.addFieldInt8(5, borderPosition, 1 /* Center */);
  }
  static addLineJoin(builder, lineJoin) {
    builder.addFieldInt8(6, lineJoin, 0 /* Miter */);
  }
  static endStrokeSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createStrokeSettingsF(builder, strokeColorOffset, strokeWidth, strokeStart, strokeEnd, lineCap, borderPosition, lineJoin) {
    _StrokeSettingsF.startStrokeSettingsF(builder);
    _StrokeSettingsF.addStrokeColor(builder, strokeColorOffset);
    _StrokeSettingsF.addStrokeWidth(builder, strokeWidth);
    _StrokeSettingsF.addStrokeStart(builder, strokeStart);
    _StrokeSettingsF.addStrokeEnd(builder, strokeEnd);
    _StrokeSettingsF.addLineCap(builder, lineCap);
    _StrokeSettingsF.addBorderPosition(builder, borderPosition);
    _StrokeSettingsF.addLineJoin(builder, lineJoin);
    return _StrokeSettingsF.endStrokeSettingsF(builder);
  }
  unpack() {
    return new StrokeSettingsFT(
      this.strokeColor() !== null ? this.strokeColor().unpack() : null,
      this.strokeWidth(),
      this.strokeStart(),
      this.strokeEnd(),
      this.lineCap(),
      this.borderPosition(),
      this.lineJoin()
    );
  }
  unpackTo(_o) {
    _o.strokeColor = this.strokeColor() !== null ? this.strokeColor().unpack() : null;
    _o.strokeWidth = this.strokeWidth();
    _o.strokeStart = this.strokeStart();
    _o.strokeEnd = this.strokeEnd();
    _o.lineCap = this.lineCap();
    _o.borderPosition = this.borderPosition();
    _o.lineJoin = this.lineJoin();
  }
};
var StrokeSettingsFT = class {
  constructor(strokeColor = null, strokeWidth = 0, strokeStart = 0, strokeEnd = 1, lineCap = 0 /* Butt */, borderPosition = 1 /* Center */, lineJoin = 0 /* Miter */) {
    this.strokeColor = strokeColor;
    this.strokeWidth = strokeWidth;
    this.strokeStart = strokeStart;
    this.strokeEnd = strokeEnd;
    this.lineCap = lineCap;
    this.borderPosition = borderPosition;
    this.lineJoin = lineJoin;
  }
  pack(builder) {
    const strokeColor = this.strokeColor !== null ? this.strokeColor.pack(builder) : 0;
    return StrokeSettingsF.createStrokeSettingsF(
      builder,
      strokeColor,
      this.strokeWidth,
      this.strokeStart,
      this.strokeEnd,
      this.lineCap,
      this.borderPosition,
      this.lineJoin
    );
  }
};

// src/gen/diamond/engine/text-settings-f.ts
var TextSettingsF = class _TextSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsTextSettingsF(bb, obj) {
    return (obj || new _TextSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsTextSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _TextSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  text(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  fontName(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  fontSize() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 30;
  }
  characterSpacing() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : -1e4;
  }
  lineHeight() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  paragraphSpacing() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  alignment() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? this.bb.readInt8(this.bb_pos + offset) : 0 /* LEFT */;
  }
  verticalAlignment() {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? this.bb.readInt8(this.bb_pos + offset) : 0 /* TOP */;
  }
  decoratorStyle() {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* None */;
  }
  textTransform() {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* None */;
  }
  link(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 24);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  attributes(obj) {
    const offset = this.bb.__offset(this.bb_pos, 26);
    return offset ? (obj || new TextAttributesF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  truncation() {
    const offset = this.bb.__offset(this.bb_pos, 28);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* None */;
  }
  static startTextSettingsF(builder) {
    builder.startObject(13);
  }
  static addText(builder, textOffset) {
    builder.addFieldOffset(0, textOffset, 0);
  }
  static addFontName(builder, fontNameOffset) {
    builder.addFieldOffset(1, fontNameOffset, 0);
  }
  static addFontSize(builder, fontSize) {
    builder.addFieldFloat64(2, fontSize, 30);
  }
  static addCharacterSpacing(builder, characterSpacing) {
    builder.addFieldFloat64(3, characterSpacing, -1e4);
  }
  static addLineHeight(builder, lineHeight) {
    builder.addFieldFloat64(4, lineHeight, 0);
  }
  static addParagraphSpacing(builder, paragraphSpacing) {
    builder.addFieldFloat64(5, paragraphSpacing, 0);
  }
  static addAlignment(builder, alignment) {
    builder.addFieldInt8(6, alignment, 0 /* LEFT */);
  }
  static addVerticalAlignment(builder, verticalAlignment) {
    builder.addFieldInt8(7, verticalAlignment, 0 /* TOP */);
  }
  static addDecoratorStyle(builder, decoratorStyle) {
    builder.addFieldInt8(8, decoratorStyle, 0 /* None */);
  }
  static addTextTransform(builder, textTransform) {
    builder.addFieldInt8(9, textTransform, 0 /* None */);
  }
  static addLink(builder, linkOffset) {
    builder.addFieldOffset(10, linkOffset, 0);
  }
  static addAttributes(builder, attributesOffset) {
    builder.addFieldOffset(11, attributesOffset, 0);
  }
  static addTruncation(builder, truncation) {
    builder.addFieldInt8(12, truncation, 0 /* None */);
  }
  static endTextSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new TextSettingsFT(
      this.text(),
      this.fontName(),
      this.fontSize(),
      this.characterSpacing(),
      this.lineHeight(),
      this.paragraphSpacing(),
      this.alignment(),
      this.verticalAlignment(),
      this.decoratorStyle(),
      this.textTransform(),
      this.link(),
      this.attributes() !== null ? this.attributes().unpack() : null,
      this.truncation()
    );
  }
  unpackTo(_o) {
    _o.text = this.text();
    _o.fontName = this.fontName();
    _o.fontSize = this.fontSize();
    _o.characterSpacing = this.characterSpacing();
    _o.lineHeight = this.lineHeight();
    _o.paragraphSpacing = this.paragraphSpacing();
    _o.alignment = this.alignment();
    _o.verticalAlignment = this.verticalAlignment();
    _o.decoratorStyle = this.decoratorStyle();
    _o.textTransform = this.textTransform();
    _o.link = this.link();
    _o.attributes = this.attributes() !== null ? this.attributes().unpack() : null;
    _o.truncation = this.truncation();
  }
};
var TextSettingsFT = class {
  constructor(text = null, fontName = null, fontSize = 30, characterSpacing = -1e4, lineHeight = 0, paragraphSpacing = 0, alignment = 0 /* LEFT */, verticalAlignment = 0 /* TOP */, decoratorStyle = 0 /* None */, textTransform = 0 /* None */, link = null, attributes = null, truncation = 0 /* None */) {
    this.text = text;
    this.fontName = fontName;
    this.fontSize = fontSize;
    this.characterSpacing = characterSpacing;
    this.lineHeight = lineHeight;
    this.paragraphSpacing = paragraphSpacing;
    this.alignment = alignment;
    this.verticalAlignment = verticalAlignment;
    this.decoratorStyle = decoratorStyle;
    this.textTransform = textTransform;
    this.link = link;
    this.attributes = attributes;
    this.truncation = truncation;
  }
  pack(builder) {
    const text = this.text !== null ? builder.createString(this.text) : 0;
    const fontName = this.fontName !== null ? builder.createString(this.fontName) : 0;
    const link = this.link !== null ? builder.createString(this.link) : 0;
    const attributes = this.attributes !== null ? this.attributes.pack(builder) : 0;
    TextSettingsF.startTextSettingsF(builder);
    TextSettingsF.addText(builder, text);
    TextSettingsF.addFontName(builder, fontName);
    TextSettingsF.addFontSize(builder, this.fontSize);
    TextSettingsF.addCharacterSpacing(builder, this.characterSpacing);
    TextSettingsF.addLineHeight(builder, this.lineHeight);
    TextSettingsF.addParagraphSpacing(builder, this.paragraphSpacing);
    TextSettingsF.addAlignment(builder, this.alignment);
    TextSettingsF.addVerticalAlignment(builder, this.verticalAlignment);
    TextSettingsF.addDecoratorStyle(builder, this.decoratorStyle);
    TextSettingsF.addTextTransform(builder, this.textTransform);
    TextSettingsF.addLink(builder, link);
    TextSettingsF.addAttributes(builder, attributes);
    TextSettingsF.addTruncation(builder, this.truncation);
    return TextSettingsF.endTextSettingsF(builder);
  }
};

// src/gen/diamond/engine/video-settings-f.ts
var VideoSettingsF = class _VideoSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsVideoSettingsF(bb, obj) {
    return (obj || new _VideoSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsVideoSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _VideoSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  currentTime() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  duration() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  naturalSize(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  playing() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  scrubbing() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  rate() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  volume() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  loop() {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  playbackType() {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? this.bb.readInt8(this.bb_pos + offset) : 0 /* SYNCHRONOUS */;
  }
  hlsurl(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  vectorData(obj) {
    const offset = this.bb.__offset(this.bb_pos, 24);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  scrubTime() {
    const offset = this.bb.__offset(this.bb_pos, 26);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  static startVideoSettingsF(builder) {
    builder.startObject(12);
  }
  static addCurrentTime(builder, currentTime) {
    builder.addFieldFloat64(0, currentTime, 0);
  }
  static addDuration(builder, duration) {
    builder.addFieldFloat64(1, duration, 0);
  }
  static addNaturalSize(builder, naturalSizeOffset) {
    builder.addFieldStruct(2, naturalSizeOffset, 0);
  }
  static addPlaying(builder, playing) {
    builder.addFieldInt8(3, +playing, 0);
  }
  static addScrubbing(builder, scrubbing) {
    builder.addFieldInt8(4, +scrubbing, 0);
  }
  static addRate(builder, rate) {
    builder.addFieldFloat64(5, rate, 0);
  }
  static addVolume(builder, volume) {
    builder.addFieldFloat64(6, volume, 0);
  }
  static addLoop(builder, loop) {
    builder.addFieldInt8(7, +loop, 0);
  }
  static addPlaybackType(builder, playbackType) {
    builder.addFieldInt8(8, playbackType, 0 /* SYNCHRONOUS */);
  }
  static addHlsurl(builder, hlsurlOffset) {
    builder.addFieldOffset(9, hlsurlOffset, 0);
  }
  static addVectorData(builder, vectorDataOffset) {
    builder.addFieldOffset(10, vectorDataOffset, 0);
  }
  static addScrubTime(builder, scrubTime) {
    builder.addFieldFloat64(11, scrubTime, 0);
  }
  static endVideoSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new VideoSettingsFT(
      this.currentTime(),
      this.duration(),
      this.naturalSize() !== null ? this.naturalSize().unpack() : null,
      this.playing(),
      this.scrubbing(),
      this.rate(),
      this.volume(),
      this.loop(),
      this.playbackType(),
      this.hlsurl(),
      this.vectorData() !== null ? this.vectorData().unpack() : null,
      this.scrubTime()
    );
  }
  unpackTo(_o) {
    _o.currentTime = this.currentTime();
    _o.duration = this.duration();
    _o.naturalSize = this.naturalSize() !== null ? this.naturalSize().unpack() : null;
    _o.playing = this.playing();
    _o.scrubbing = this.scrubbing();
    _o.rate = this.rate();
    _o.volume = this.volume();
    _o.loop = this.loop();
    _o.playbackType = this.playbackType();
    _o.hlsurl = this.hlsurl();
    _o.vectorData = this.vectorData() !== null ? this.vectorData().unpack() : null;
    _o.scrubTime = this.scrubTime();
  }
};
var VideoSettingsFT = class {
  constructor(currentTime = 0, duration = 0, naturalSize = null, playing = false, scrubbing = false, rate = 0, volume = 0, loop = false, playbackType = 0 /* SYNCHRONOUS */, hlsurl = null, vectorData = null, scrubTime = 0) {
    this.currentTime = currentTime;
    this.duration = duration;
    this.naturalSize = naturalSize;
    this.playing = playing;
    this.scrubbing = scrubbing;
    this.rate = rate;
    this.volume = volume;
    this.loop = loop;
    this.playbackType = playbackType;
    this.hlsurl = hlsurl;
    this.vectorData = vectorData;
    this.scrubTime = scrubTime;
  }
  pack(builder) {
    const hlsurl = this.hlsurl !== null ? builder.createString(this.hlsurl) : 0;
    const vectorData = this.vectorData !== null ? this.vectorData.pack(builder) : 0;
    VideoSettingsF.startVideoSettingsF(builder);
    VideoSettingsF.addCurrentTime(builder, this.currentTime);
    VideoSettingsF.addDuration(builder, this.duration);
    VideoSettingsF.addNaturalSize(builder, this.naturalSize !== null ? this.naturalSize.pack(builder) : 0);
    VideoSettingsF.addPlaying(builder, this.playing);
    VideoSettingsF.addScrubbing(builder, this.scrubbing);
    VideoSettingsF.addRate(builder, this.rate);
    VideoSettingsF.addVolume(builder, this.volume);
    VideoSettingsF.addLoop(builder, this.loop);
    VideoSettingsF.addPlaybackType(builder, this.playbackType);
    VideoSettingsF.addHlsurl(builder, hlsurl);
    VideoSettingsF.addVectorData(builder, vectorData);
    VideoSettingsF.addScrubTime(builder, this.scrubTime);
    return VideoSettingsF.endVideoSettingsF(builder);
  }
};

// src/gen/diamond/engine/view3dsettings-f.ts
var View3DSettingsF = class _View3DSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsView3DSettingsF(bb, obj) {
    return (obj || new _View3DSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsView3DSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _View3DSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  imageBasedLightingId() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  imageBasedLightingIntensity() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 1;
  }
  showImageBasedLightingBackground() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  cameraProjectionType() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readInt32(this.bb_pos + offset) : 0;
  }
  fieldOfView() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 60;
  }
  cameraNear() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  cameraFar() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  cameraPosition(obj) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  cameraRotation(obj) {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  imageBasedLightingEnabled() {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : true;
  }
  static startView3DSettingsF(builder) {
    builder.startObject(10);
  }
  static addImageBasedLightingId(builder, imageBasedLightingId) {
    builder.addFieldInt64(0, imageBasedLightingId, BigInt("0"));
  }
  static addImageBasedLightingIntensity(builder, imageBasedLightingIntensity) {
    builder.addFieldFloat64(1, imageBasedLightingIntensity, 1);
  }
  static addShowImageBasedLightingBackground(builder, showImageBasedLightingBackground) {
    builder.addFieldInt8(2, +showImageBasedLightingBackground, 0);
  }
  static addCameraProjectionType(builder, cameraProjectionType) {
    builder.addFieldInt32(3, cameraProjectionType, 0);
  }
  static addFieldOfView(builder, fieldOfView) {
    builder.addFieldFloat64(4, fieldOfView, 60);
  }
  static addCameraNear(builder, cameraNear) {
    builder.addFieldFloat64(5, cameraNear, 0);
  }
  static addCameraFar(builder, cameraFar) {
    builder.addFieldFloat64(6, cameraFar, 0);
  }
  static addCameraPosition(builder, cameraPositionOffset) {
    builder.addFieldStruct(7, cameraPositionOffset, 0);
  }
  static addCameraRotation(builder, cameraRotationOffset) {
    builder.addFieldStruct(8, cameraRotationOffset, 0);
  }
  static addImageBasedLightingEnabled(builder, imageBasedLightingEnabled) {
    builder.addFieldInt8(9, +imageBasedLightingEnabled, 1);
  }
  static endView3DSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new View3DSettingsFT(
      this.imageBasedLightingId(),
      this.imageBasedLightingIntensity(),
      this.showImageBasedLightingBackground(),
      this.cameraProjectionType(),
      this.fieldOfView(),
      this.cameraNear(),
      this.cameraFar(),
      this.cameraPosition() !== null ? this.cameraPosition().unpack() : null,
      this.cameraRotation() !== null ? this.cameraRotation().unpack() : null,
      this.imageBasedLightingEnabled()
    );
  }
  unpackTo(_o) {
    _o.imageBasedLightingId = this.imageBasedLightingId();
    _o.imageBasedLightingIntensity = this.imageBasedLightingIntensity();
    _o.showImageBasedLightingBackground = this.showImageBasedLightingBackground();
    _o.cameraProjectionType = this.cameraProjectionType();
    _o.fieldOfView = this.fieldOfView();
    _o.cameraNear = this.cameraNear();
    _o.cameraFar = this.cameraFar();
    _o.cameraPosition = this.cameraPosition() !== null ? this.cameraPosition().unpack() : null;
    _o.cameraRotation = this.cameraRotation() !== null ? this.cameraRotation().unpack() : null;
    _o.imageBasedLightingEnabled = this.imageBasedLightingEnabled();
  }
};
var View3DSettingsFT = class {
  constructor(imageBasedLightingId = BigInt("0"), imageBasedLightingIntensity = 1, showImageBasedLightingBackground = false, cameraProjectionType = 0, fieldOfView = 60, cameraNear = 0, cameraFar = 0, cameraPosition = null, cameraRotation = null, imageBasedLightingEnabled = true) {
    this.imageBasedLightingId = imageBasedLightingId;
    this.imageBasedLightingIntensity = imageBasedLightingIntensity;
    this.showImageBasedLightingBackground = showImageBasedLightingBackground;
    this.cameraProjectionType = cameraProjectionType;
    this.fieldOfView = fieldOfView;
    this.cameraNear = cameraNear;
    this.cameraFar = cameraFar;
    this.cameraPosition = cameraPosition;
    this.cameraRotation = cameraRotation;
    this.imageBasedLightingEnabled = imageBasedLightingEnabled;
  }
  pack(builder) {
    View3DSettingsF.startView3DSettingsF(builder);
    View3DSettingsF.addImageBasedLightingId(builder, this.imageBasedLightingId);
    View3DSettingsF.addImageBasedLightingIntensity(builder, this.imageBasedLightingIntensity);
    View3DSettingsF.addShowImageBasedLightingBackground(builder, this.showImageBasedLightingBackground);
    View3DSettingsF.addCameraProjectionType(builder, this.cameraProjectionType);
    View3DSettingsF.addFieldOfView(builder, this.fieldOfView);
    View3DSettingsF.addCameraNear(builder, this.cameraNear);
    View3DSettingsF.addCameraFar(builder, this.cameraFar);
    View3DSettingsF.addCameraPosition(builder, this.cameraPosition !== null ? this.cameraPosition.pack(builder) : 0);
    View3DSettingsF.addCameraRotation(builder, this.cameraRotation !== null ? this.cameraRotation.pack(builder) : 0);
    View3DSettingsF.addImageBasedLightingEnabled(builder, this.imageBasedLightingEnabled);
    return View3DSettingsF.endView3DSettingsF(builder);
  }
};

// src/gen/diamond/engine/render-layer-f.ts
var RenderLayerF = class _RenderLayerF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsRenderLayerF(bb, obj) {
    return (obj || new _RenderLayerF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsRenderLayerF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _RenderLayerF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* DEFAULT */;
  }
  layerPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  parentLayerPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  hitTest() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  wantsHover() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  isPartOfLayoutSystem() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  position(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  relativeTo(obj) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  size(obj) {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  pivot(obj) {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  rotation(obj) {
    const offset = this.bb.__offset(this.bb_pos, 24);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  backgroundColor(obj) {
    const offset = this.bb.__offset(this.bb_pos, 26);
    return offset ? (obj || new GradientColorF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  opacity() {
    const offset = this.bb.__offset(this.bb_pos, 28);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 1;
  }
  contents() {
    const offset = this.bb.__offset(this.bb_pos, 32);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  contentMode() {
    const offset = this.bb.__offset(this.bb_pos, 34);
    return offset ? this.bb.readInt8(this.bb_pos + offset) : 0 /* RESIZE_ASPECT_FILL */;
  }
  foregroundColor(obj) {
    const offset = this.bb.__offset(this.bb_pos, 36);
    return offset ? (obj || new GradientColorF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  particles(obj) {
    const offset = this.bb.__offset(this.bb_pos, 38);
    return offset ? (obj || new ParticleLayerF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  shadow(obj) {
    const offset = this.bb.__offset(this.bb_pos, 40);
    return offset ? (obj || new ShadowSettingsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  stroke(obj) {
    const offset = this.bb.__offset(this.bb_pos, 42);
    return offset ? (obj || new StrokeSettingsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  path(obj) {
    const offset = this.bb.__offset(this.bb_pos, 44);
    return offset ? (obj || new PathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  gradient(obj) {
    const offset = this.bb.__offset(this.bb_pos, 46);
    return offset ? (obj || new GradientSettingsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  video(obj) {
    const offset = this.bb.__offset(this.bb_pos, 48);
    return offset ? (obj || new VideoSettingsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  blur(obj) {
    const offset = this.bb.__offset(this.bb_pos, 50);
    return offset ? (obj || new BlurSettingsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  text(obj) {
    const offset = this.bb.__offset(this.bb_pos, 52);
    return offset ? (obj || new TextSettingsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  masksToBounds() {
    const offset = this.bb.__offset(this.bb_pos, 54);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : true;
  }
  standardShape() {
    const offset = this.bb.__offset(this.bb_pos, 56);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* RECTANGLE */;
  }
  shouldSizeToParentWidth() {
    const offset = this.bb.__offset(this.bb_pos, 60);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  shouldSizeToParentHeight() {
    const offset = this.bb.__offset(this.bb_pos, 62);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  widthIsAuto() {
    const offset = this.bb.__offset(this.bb_pos, 64);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  heightIsAuto() {
    const offset = this.bb.__offset(this.bb_pos, 66);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  cornerRadius(obj) {
    const offset = this.bb.__offset(this.bb_pos, 68);
    return offset ? (obj || new FloatVec4F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  alignmentInsets(obj) {
    const offset = this.bb.__offset(this.bb_pos, 70);
    return offset ? (obj || new FloatVec4F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  origin(obj) {
    const offset = this.bb.__offset(this.bb_pos, 72);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  lastDirtiedEngineFrame() {
    const offset = this.bb.__offset(this.bb_pos, 74);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  mapSnapshot(obj) {
    const offset = this.bb.__offset(this.bb_pos, 76);
    return offset ? (obj || new MapSnapshotSettingsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  blendMode() {
    const offset = this.bb.__offset(this.bb_pos, 78);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* Normal */;
  }
  contentLayerEffects(obj) {
    const offset = this.bb.__offset(this.bb_pos, 80);
    return offset ? (obj || new LayerEffectsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  smoothCorners() {
    const offset = this.bb.__offset(this.bb_pos, 82);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  scale(obj) {
    const offset = this.bb.__offset(this.bb_pos, 84);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  maskLayerPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 86);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  reflectiveProps(obj) {
    const offset = this.bb.__offset(this.bb_pos, 88);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  perspective() {
    const offset = this.bb.__offset(this.bb_pos, 92);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 500;
  }
  sceneOrigin(obj) {
    const offset = this.bb.__offset(this.bb_pos, 94);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  sceneRotation(obj) {
    const offset = this.bb.__offset(this.bb_pos, 96);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  isInsideScene3dgroup() {
    const offset = this.bb.__offset(this.bb_pos, 98);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  shader(obj) {
    const offset = this.bb.__offset(this.bb_pos, 100);
    return offset ? (obj || new ShaderSettingsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  isOcclusionCulled() {
    const offset = this.bb.__offset(this.bb_pos, 102);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  cloneSourceLayerPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 104);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  reflectiveContainerSmoothness() {
    const offset = this.bb.__offset(this.bb_pos, 106);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 40;
  }
  reflectiveContainerProps(obj) {
    const offset = this.bb.__offset(this.bb_pos, 108);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  reflectiveContainerGaussianRadius() {
    const offset = this.bb.__offset(this.bb_pos, 110);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  reflectiveElementOperation() {
    const offset = this.bb.__offset(this.bb_pos, 112);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  mapView(obj) {
    const offset = this.bb.__offset(this.bb_pos, 114);
    return offset ? (obj || new MapViewSettingsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  view3d(obj) {
    const offset = this.bb.__offset(this.bb_pos, 116);
    return offset ? (obj || new View3DSettingsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  model3dorigin(obj) {
    const offset = this.bb.__offset(this.bb_pos, 118);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  model3doriginRotation(obj) {
    const offset = this.bb.__offset(this.bb_pos, 120);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  model3doriginScale() {
    const offset = this.bb.__offset(this.bb_pos, 122);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 1;
  }
  model3doriginOrientation() {
    const offset = this.bb.__offset(this.bb_pos, 124);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("2");
  }
  model3dplayback(obj) {
    const offset = this.bb.__offset(this.bb_pos, 126);
    return offset ? (obj || new Model3DPlaybackSettingsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  setup3d() {
    const offset = this.bb.__offset(this.bb_pos, 128);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  static startRenderLayerF(builder) {
    builder.startObject(63);
  }
  static addType(builder, type) {
    builder.addFieldInt8(0, type, 0 /* DEFAULT */);
  }
  static addLayerPath(builder, layerPathOffset) {
    builder.addFieldOffset(1, layerPathOffset, 0);
  }
  static addParentLayerPath(builder, parentLayerPathOffset) {
    builder.addFieldOffset(2, parentLayerPathOffset, 0);
  }
  static addHitTest(builder, hitTest) {
    builder.addFieldInt8(3, +hitTest, 0);
  }
  static addWantsHover(builder, wantsHover) {
    builder.addFieldInt8(4, +wantsHover, 0);
  }
  static addIsPartOfLayoutSystem(builder, isPartOfLayoutSystem) {
    builder.addFieldInt8(5, +isPartOfLayoutSystem, 0);
  }
  static addPosition(builder, positionOffset) {
    builder.addFieldStruct(6, positionOffset, 0);
  }
  static addRelativeTo(builder, relativeToOffset) {
    builder.addFieldStruct(7, relativeToOffset, 0);
  }
  static addSize(builder, sizeOffset) {
    builder.addFieldStruct(8, sizeOffset, 0);
  }
  static addPivot(builder, pivotOffset) {
    builder.addFieldStruct(9, pivotOffset, 0);
  }
  static addRotation(builder, rotationOffset) {
    builder.addFieldStruct(10, rotationOffset, 0);
  }
  static addBackgroundColor(builder, backgroundColorOffset) {
    builder.addFieldOffset(11, backgroundColorOffset, 0);
  }
  static addOpacity(builder, opacity) {
    builder.addFieldFloat64(12, opacity, 1);
  }
  static addContents(builder, contents) {
    builder.addFieldInt64(14, contents, BigInt("0"));
  }
  static addContentMode(builder, contentMode) {
    builder.addFieldInt8(15, contentMode, 0 /* RESIZE_ASPECT_FILL */);
  }
  static addForegroundColor(builder, foregroundColorOffset) {
    builder.addFieldOffset(16, foregroundColorOffset, 0);
  }
  static addParticles(builder, particlesOffset) {
    builder.addFieldOffset(17, particlesOffset, 0);
  }
  static addShadow(builder, shadowOffset) {
    builder.addFieldOffset(18, shadowOffset, 0);
  }
  static addStroke(builder, strokeOffset) {
    builder.addFieldOffset(19, strokeOffset, 0);
  }
  static addPath(builder, pathOffset) {
    builder.addFieldOffset(20, pathOffset, 0);
  }
  static addGradient(builder, gradientOffset) {
    builder.addFieldOffset(21, gradientOffset, 0);
  }
  static addVideo(builder, videoOffset) {
    builder.addFieldOffset(22, videoOffset, 0);
  }
  static addBlur(builder, blurOffset) {
    builder.addFieldOffset(23, blurOffset, 0);
  }
  static addText(builder, textOffset) {
    builder.addFieldOffset(24, textOffset, 0);
  }
  static addMasksToBounds(builder, masksToBounds) {
    builder.addFieldInt8(25, +masksToBounds, 1);
  }
  static addStandardShape(builder, standardShape) {
    builder.addFieldInt8(26, standardShape, 0 /* RECTANGLE */);
  }
  static addShouldSizeToParentWidth(builder, shouldSizeToParentWidth) {
    builder.addFieldInt8(28, +shouldSizeToParentWidth, 0);
  }
  static addShouldSizeToParentHeight(builder, shouldSizeToParentHeight) {
    builder.addFieldInt8(29, +shouldSizeToParentHeight, 0);
  }
  static addWidthIsAuto(builder, widthIsAuto) {
    builder.addFieldInt8(30, +widthIsAuto, 0);
  }
  static addHeightIsAuto(builder, heightIsAuto) {
    builder.addFieldInt8(31, +heightIsAuto, 0);
  }
  static addCornerRadius(builder, cornerRadiusOffset) {
    builder.addFieldStruct(32, cornerRadiusOffset, 0);
  }
  static addAlignmentInsets(builder, alignmentInsetsOffset) {
    builder.addFieldStruct(33, alignmentInsetsOffset, 0);
  }
  static addOrigin(builder, originOffset) {
    builder.addFieldStruct(34, originOffset, 0);
  }
  static addLastDirtiedEngineFrame(builder, lastDirtiedEngineFrame) {
    builder.addFieldInt64(35, lastDirtiedEngineFrame, BigInt("0"));
  }
  static addMapSnapshot(builder, mapSnapshotOffset) {
    builder.addFieldOffset(36, mapSnapshotOffset, 0);
  }
  static addBlendMode(builder, blendMode) {
    builder.addFieldInt8(37, blendMode, 0 /* Normal */);
  }
  static addContentLayerEffects(builder, contentLayerEffectsOffset) {
    builder.addFieldOffset(38, contentLayerEffectsOffset, 0);
  }
  static addSmoothCorners(builder, smoothCorners) {
    builder.addFieldFloat64(39, smoothCorners, 0);
  }
  static addScale(builder, scaleOffset) {
    builder.addFieldStruct(40, scaleOffset, 0);
  }
  static addMaskLayerPath(builder, maskLayerPathOffset) {
    builder.addFieldOffset(41, maskLayerPathOffset, 0);
  }
  static addReflectiveProps(builder, reflectivePropsOffset) {
    builder.addFieldOffset(42, reflectivePropsOffset, 0);
  }
  static addPerspective(builder, perspective) {
    builder.addFieldFloat64(44, perspective, 500);
  }
  static addSceneOrigin(builder, sceneOriginOffset) {
    builder.addFieldStruct(45, sceneOriginOffset, 0);
  }
  static addSceneRotation(builder, sceneRotationOffset) {
    builder.addFieldStruct(46, sceneRotationOffset, 0);
  }
  static addIsInsideScene3dgroup(builder, isInsideScene3dgroup) {
    builder.addFieldInt8(47, +isInsideScene3dgroup, 0);
  }
  static addShader(builder, shaderOffset) {
    builder.addFieldOffset(48, shaderOffset, 0);
  }
  static addIsOcclusionCulled(builder, isOcclusionCulled) {
    builder.addFieldInt8(49, +isOcclusionCulled, 0);
  }
  static addCloneSourceLayerPath(builder, cloneSourceLayerPathOffset) {
    builder.addFieldOffset(50, cloneSourceLayerPathOffset, 0);
  }
  static addReflectiveContainerSmoothness(builder, reflectiveContainerSmoothness) {
    builder.addFieldFloat64(51, reflectiveContainerSmoothness, 40);
  }
  static addReflectiveContainerProps(builder, reflectiveContainerPropsOffset) {
    builder.addFieldOffset(52, reflectiveContainerPropsOffset, 0);
  }
  static addReflectiveContainerGaussianRadius(builder, reflectiveContainerGaussianRadius) {
    builder.addFieldFloat64(53, reflectiveContainerGaussianRadius, 0);
  }
  static addReflectiveElementOperation(builder, reflectiveElementOperation) {
    builder.addFieldInt64(54, reflectiveElementOperation, BigInt("0"));
  }
  static addMapView(builder, mapViewOffset) {
    builder.addFieldOffset(55, mapViewOffset, 0);
  }
  static addView3d(builder, view3dOffset) {
    builder.addFieldOffset(56, view3dOffset, 0);
  }
  static addModel3dorigin(builder, model3doriginOffset) {
    builder.addFieldStruct(57, model3doriginOffset, 0);
  }
  static addModel3doriginRotation(builder, model3doriginRotationOffset) {
    builder.addFieldStruct(58, model3doriginRotationOffset, 0);
  }
  static addModel3doriginScale(builder, model3doriginScale) {
    builder.addFieldFloat64(59, model3doriginScale, 1);
  }
  static addModel3doriginOrientation(builder, model3doriginOrientation) {
    builder.addFieldInt64(60, model3doriginOrientation, BigInt("2"));
  }
  static addModel3dplayback(builder, model3dplaybackOffset) {
    builder.addFieldOffset(61, model3dplaybackOffset, 0);
  }
  static addSetup3d(builder, setup3d) {
    builder.addFieldInt8(62, +setup3d, 0);
  }
  static endRenderLayerF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new RenderLayerFT(
      this.type(),
      this.layerPath() !== null ? this.layerPath().unpack() : null,
      this.parentLayerPath() !== null ? this.parentLayerPath().unpack() : null,
      this.hitTest(),
      this.wantsHover(),
      this.isPartOfLayoutSystem(),
      this.position() !== null ? this.position().unpack() : null,
      this.relativeTo() !== null ? this.relativeTo().unpack() : null,
      this.size() !== null ? this.size().unpack() : null,
      this.pivot() !== null ? this.pivot().unpack() : null,
      this.rotation() !== null ? this.rotation().unpack() : null,
      this.backgroundColor() !== null ? this.backgroundColor().unpack() : null,
      this.opacity(),
      this.contents(),
      this.contentMode(),
      this.foregroundColor() !== null ? this.foregroundColor().unpack() : null,
      this.particles() !== null ? this.particles().unpack() : null,
      this.shadow() !== null ? this.shadow().unpack() : null,
      this.stroke() !== null ? this.stroke().unpack() : null,
      this.path() !== null ? this.path().unpack() : null,
      this.gradient() !== null ? this.gradient().unpack() : null,
      this.video() !== null ? this.video().unpack() : null,
      this.blur() !== null ? this.blur().unpack() : null,
      this.text() !== null ? this.text().unpack() : null,
      this.masksToBounds(),
      this.standardShape(),
      this.shouldSizeToParentWidth(),
      this.shouldSizeToParentHeight(),
      this.widthIsAuto(),
      this.heightIsAuto(),
      this.cornerRadius() !== null ? this.cornerRadius().unpack() : null,
      this.alignmentInsets() !== null ? this.alignmentInsets().unpack() : null,
      this.origin() !== null ? this.origin().unpack() : null,
      this.lastDirtiedEngineFrame(),
      this.mapSnapshot() !== null ? this.mapSnapshot().unpack() : null,
      this.blendMode(),
      this.contentLayerEffects() !== null ? this.contentLayerEffects().unpack() : null,
      this.smoothCorners(),
      this.scale() !== null ? this.scale().unpack() : null,
      this.maskLayerPath() !== null ? this.maskLayerPath().unpack() : null,
      this.reflectiveProps() !== null ? this.reflectiveProps().unpack() : null,
      this.perspective(),
      this.sceneOrigin() !== null ? this.sceneOrigin().unpack() : null,
      this.sceneRotation() !== null ? this.sceneRotation().unpack() : null,
      this.isInsideScene3dgroup(),
      this.shader() !== null ? this.shader().unpack() : null,
      this.isOcclusionCulled(),
      this.cloneSourceLayerPath() !== null ? this.cloneSourceLayerPath().unpack() : null,
      this.reflectiveContainerSmoothness(),
      this.reflectiveContainerProps() !== null ? this.reflectiveContainerProps().unpack() : null,
      this.reflectiveContainerGaussianRadius(),
      this.reflectiveElementOperation(),
      this.mapView() !== null ? this.mapView().unpack() : null,
      this.view3d() !== null ? this.view3d().unpack() : null,
      this.model3dorigin() !== null ? this.model3dorigin().unpack() : null,
      this.model3doriginRotation() !== null ? this.model3doriginRotation().unpack() : null,
      this.model3doriginScale(),
      this.model3doriginOrientation(),
      this.model3dplayback() !== null ? this.model3dplayback().unpack() : null,
      this.setup3d()
    );
  }
  unpackTo(_o) {
    _o.type = this.type();
    _o.layerPath = this.layerPath() !== null ? this.layerPath().unpack() : null;
    _o.parentLayerPath = this.parentLayerPath() !== null ? this.parentLayerPath().unpack() : null;
    _o.hitTest = this.hitTest();
    _o.wantsHover = this.wantsHover();
    _o.isPartOfLayoutSystem = this.isPartOfLayoutSystem();
    _o.position = this.position() !== null ? this.position().unpack() : null;
    _o.relativeTo = this.relativeTo() !== null ? this.relativeTo().unpack() : null;
    _o.size = this.size() !== null ? this.size().unpack() : null;
    _o.pivot = this.pivot() !== null ? this.pivot().unpack() : null;
    _o.rotation = this.rotation() !== null ? this.rotation().unpack() : null;
    _o.backgroundColor = this.backgroundColor() !== null ? this.backgroundColor().unpack() : null;
    _o.opacity = this.opacity();
    _o.contents = this.contents();
    _o.contentMode = this.contentMode();
    _o.foregroundColor = this.foregroundColor() !== null ? this.foregroundColor().unpack() : null;
    _o.particles = this.particles() !== null ? this.particles().unpack() : null;
    _o.shadow = this.shadow() !== null ? this.shadow().unpack() : null;
    _o.stroke = this.stroke() !== null ? this.stroke().unpack() : null;
    _o.path = this.path() !== null ? this.path().unpack() : null;
    _o.gradient = this.gradient() !== null ? this.gradient().unpack() : null;
    _o.video = this.video() !== null ? this.video().unpack() : null;
    _o.blur = this.blur() !== null ? this.blur().unpack() : null;
    _o.text = this.text() !== null ? this.text().unpack() : null;
    _o.masksToBounds = this.masksToBounds();
    _o.standardShape = this.standardShape();
    _o.shouldSizeToParentWidth = this.shouldSizeToParentWidth();
    _o.shouldSizeToParentHeight = this.shouldSizeToParentHeight();
    _o.widthIsAuto = this.widthIsAuto();
    _o.heightIsAuto = this.heightIsAuto();
    _o.cornerRadius = this.cornerRadius() !== null ? this.cornerRadius().unpack() : null;
    _o.alignmentInsets = this.alignmentInsets() !== null ? this.alignmentInsets().unpack() : null;
    _o.origin = this.origin() !== null ? this.origin().unpack() : null;
    _o.lastDirtiedEngineFrame = this.lastDirtiedEngineFrame();
    _o.mapSnapshot = this.mapSnapshot() !== null ? this.mapSnapshot().unpack() : null;
    _o.blendMode = this.blendMode();
    _o.contentLayerEffects = this.contentLayerEffects() !== null ? this.contentLayerEffects().unpack() : null;
    _o.smoothCorners = this.smoothCorners();
    _o.scale = this.scale() !== null ? this.scale().unpack() : null;
    _o.maskLayerPath = this.maskLayerPath() !== null ? this.maskLayerPath().unpack() : null;
    _o.reflectiveProps = this.reflectiveProps() !== null ? this.reflectiveProps().unpack() : null;
    _o.perspective = this.perspective();
    _o.sceneOrigin = this.sceneOrigin() !== null ? this.sceneOrigin().unpack() : null;
    _o.sceneRotation = this.sceneRotation() !== null ? this.sceneRotation().unpack() : null;
    _o.isInsideScene3dgroup = this.isInsideScene3dgroup();
    _o.shader = this.shader() !== null ? this.shader().unpack() : null;
    _o.isOcclusionCulled = this.isOcclusionCulled();
    _o.cloneSourceLayerPath = this.cloneSourceLayerPath() !== null ? this.cloneSourceLayerPath().unpack() : null;
    _o.reflectiveContainerSmoothness = this.reflectiveContainerSmoothness();
    _o.reflectiveContainerProps = this.reflectiveContainerProps() !== null ? this.reflectiveContainerProps().unpack() : null;
    _o.reflectiveContainerGaussianRadius = this.reflectiveContainerGaussianRadius();
    _o.reflectiveElementOperation = this.reflectiveElementOperation();
    _o.mapView = this.mapView() !== null ? this.mapView().unpack() : null;
    _o.view3d = this.view3d() !== null ? this.view3d().unpack() : null;
    _o.model3dorigin = this.model3dorigin() !== null ? this.model3dorigin().unpack() : null;
    _o.model3doriginRotation = this.model3doriginRotation() !== null ? this.model3doriginRotation().unpack() : null;
    _o.model3doriginScale = this.model3doriginScale();
    _o.model3doriginOrientation = this.model3doriginOrientation();
    _o.model3dplayback = this.model3dplayback() !== null ? this.model3dplayback().unpack() : null;
    _o.setup3d = this.setup3d();
  }
};
var RenderLayerFT = class {
  constructor(type = 0 /* DEFAULT */, layerPath = null, parentLayerPath = null, hitTest = false, wantsHover = false, isPartOfLayoutSystem = false, position = null, relativeTo = null, size = null, pivot = null, rotation = null, backgroundColor = null, opacity = 1, contents = BigInt("0"), contentMode = 0 /* RESIZE_ASPECT_FILL */, foregroundColor = null, particles = null, shadow = null, stroke = null, path = null, gradient = null, video = null, blur = null, text = null, masksToBounds = true, standardShape = 0 /* RECTANGLE */, shouldSizeToParentWidth = false, shouldSizeToParentHeight = false, widthIsAuto = false, heightIsAuto = false, cornerRadius = null, alignmentInsets = null, origin = null, lastDirtiedEngineFrame = BigInt("0"), mapSnapshot = null, blendMode = 0 /* Normal */, contentLayerEffects = null, smoothCorners = 0, scale = null, maskLayerPath = null, reflectiveProps = null, perspective = 500, sceneOrigin = null, sceneRotation = null, isInsideScene3dgroup = false, shader = null, isOcclusionCulled = false, cloneSourceLayerPath = null, reflectiveContainerSmoothness = 40, reflectiveContainerProps = null, reflectiveContainerGaussianRadius = 0, reflectiveElementOperation = BigInt("0"), mapView = null, view3d = null, model3dorigin = null, model3doriginRotation = null, model3doriginScale = 1, model3doriginOrientation = BigInt("2"), model3dplayback = null, setup3d = false) {
    this.type = type;
    this.layerPath = layerPath;
    this.parentLayerPath = parentLayerPath;
    this.hitTest = hitTest;
    this.wantsHover = wantsHover;
    this.isPartOfLayoutSystem = isPartOfLayoutSystem;
    this.position = position;
    this.relativeTo = relativeTo;
    this.size = size;
    this.pivot = pivot;
    this.rotation = rotation;
    this.backgroundColor = backgroundColor;
    this.opacity = opacity;
    this.contents = contents;
    this.contentMode = contentMode;
    this.foregroundColor = foregroundColor;
    this.particles = particles;
    this.shadow = shadow;
    this.stroke = stroke;
    this.path = path;
    this.gradient = gradient;
    this.video = video;
    this.blur = blur;
    this.text = text;
    this.masksToBounds = masksToBounds;
    this.standardShape = standardShape;
    this.shouldSizeToParentWidth = shouldSizeToParentWidth;
    this.shouldSizeToParentHeight = shouldSizeToParentHeight;
    this.widthIsAuto = widthIsAuto;
    this.heightIsAuto = heightIsAuto;
    this.cornerRadius = cornerRadius;
    this.alignmentInsets = alignmentInsets;
    this.origin = origin;
    this.lastDirtiedEngineFrame = lastDirtiedEngineFrame;
    this.mapSnapshot = mapSnapshot;
    this.blendMode = blendMode;
    this.contentLayerEffects = contentLayerEffects;
    this.smoothCorners = smoothCorners;
    this.scale = scale;
    this.maskLayerPath = maskLayerPath;
    this.reflectiveProps = reflectiveProps;
    this.perspective = perspective;
    this.sceneOrigin = sceneOrigin;
    this.sceneRotation = sceneRotation;
    this.isInsideScene3dgroup = isInsideScene3dgroup;
    this.shader = shader;
    this.isOcclusionCulled = isOcclusionCulled;
    this.cloneSourceLayerPath = cloneSourceLayerPath;
    this.reflectiveContainerSmoothness = reflectiveContainerSmoothness;
    this.reflectiveContainerProps = reflectiveContainerProps;
    this.reflectiveContainerGaussianRadius = reflectiveContainerGaussianRadius;
    this.reflectiveElementOperation = reflectiveElementOperation;
    this.mapView = mapView;
    this.view3d = view3d;
    this.model3dorigin = model3dorigin;
    this.model3doriginRotation = model3doriginRotation;
    this.model3doriginScale = model3doriginScale;
    this.model3doriginOrientation = model3doriginOrientation;
    this.model3dplayback = model3dplayback;
    this.setup3d = setup3d;
  }
  pack(builder) {
    const layerPath = this.layerPath !== null ? this.layerPath.pack(builder) : 0;
    const parentLayerPath = this.parentLayerPath !== null ? this.parentLayerPath.pack(builder) : 0;
    const backgroundColor = this.backgroundColor !== null ? this.backgroundColor.pack(builder) : 0;
    const foregroundColor = this.foregroundColor !== null ? this.foregroundColor.pack(builder) : 0;
    const particles = this.particles !== null ? this.particles.pack(builder) : 0;
    const shadow = this.shadow !== null ? this.shadow.pack(builder) : 0;
    const stroke = this.stroke !== null ? this.stroke.pack(builder) : 0;
    const path = this.path !== null ? this.path.pack(builder) : 0;
    const gradient = this.gradient !== null ? this.gradient.pack(builder) : 0;
    const video = this.video !== null ? this.video.pack(builder) : 0;
    const blur = this.blur !== null ? this.blur.pack(builder) : 0;
    const text = this.text !== null ? this.text.pack(builder) : 0;
    const mapSnapshot = this.mapSnapshot !== null ? this.mapSnapshot.pack(builder) : 0;
    const contentLayerEffects = this.contentLayerEffects !== null ? this.contentLayerEffects.pack(builder) : 0;
    const maskLayerPath = this.maskLayerPath !== null ? this.maskLayerPath.pack(builder) : 0;
    const reflectiveProps = this.reflectiveProps !== null ? this.reflectiveProps.pack(builder) : 0;
    const shader = this.shader !== null ? this.shader.pack(builder) : 0;
    const cloneSourceLayerPath = this.cloneSourceLayerPath !== null ? this.cloneSourceLayerPath.pack(builder) : 0;
    const reflectiveContainerProps = this.reflectiveContainerProps !== null ? this.reflectiveContainerProps.pack(builder) : 0;
    const mapView = this.mapView !== null ? this.mapView.pack(builder) : 0;
    const view3d = this.view3d !== null ? this.view3d.pack(builder) : 0;
    const model3dplayback = this.model3dplayback !== null ? this.model3dplayback.pack(builder) : 0;
    RenderLayerF.startRenderLayerF(builder);
    RenderLayerF.addType(builder, this.type);
    RenderLayerF.addLayerPath(builder, layerPath);
    RenderLayerF.addParentLayerPath(builder, parentLayerPath);
    RenderLayerF.addHitTest(builder, this.hitTest);
    RenderLayerF.addWantsHover(builder, this.wantsHover);
    RenderLayerF.addIsPartOfLayoutSystem(builder, this.isPartOfLayoutSystem);
    RenderLayerF.addPosition(builder, this.position !== null ? this.position.pack(builder) : 0);
    RenderLayerF.addRelativeTo(builder, this.relativeTo !== null ? this.relativeTo.pack(builder) : 0);
    RenderLayerF.addSize(builder, this.size !== null ? this.size.pack(builder) : 0);
    RenderLayerF.addPivot(builder, this.pivot !== null ? this.pivot.pack(builder) : 0);
    RenderLayerF.addRotation(builder, this.rotation !== null ? this.rotation.pack(builder) : 0);
    RenderLayerF.addBackgroundColor(builder, backgroundColor);
    RenderLayerF.addOpacity(builder, this.opacity);
    RenderLayerF.addContents(builder, this.contents);
    RenderLayerF.addContentMode(builder, this.contentMode);
    RenderLayerF.addForegroundColor(builder, foregroundColor);
    RenderLayerF.addParticles(builder, particles);
    RenderLayerF.addShadow(builder, shadow);
    RenderLayerF.addStroke(builder, stroke);
    RenderLayerF.addPath(builder, path);
    RenderLayerF.addGradient(builder, gradient);
    RenderLayerF.addVideo(builder, video);
    RenderLayerF.addBlur(builder, blur);
    RenderLayerF.addText(builder, text);
    RenderLayerF.addMasksToBounds(builder, this.masksToBounds);
    RenderLayerF.addStandardShape(builder, this.standardShape);
    RenderLayerF.addShouldSizeToParentWidth(builder, this.shouldSizeToParentWidth);
    RenderLayerF.addShouldSizeToParentHeight(builder, this.shouldSizeToParentHeight);
    RenderLayerF.addWidthIsAuto(builder, this.widthIsAuto);
    RenderLayerF.addHeightIsAuto(builder, this.heightIsAuto);
    RenderLayerF.addCornerRadius(builder, this.cornerRadius !== null ? this.cornerRadius.pack(builder) : 0);
    RenderLayerF.addAlignmentInsets(builder, this.alignmentInsets !== null ? this.alignmentInsets.pack(builder) : 0);
    RenderLayerF.addOrigin(builder, this.origin !== null ? this.origin.pack(builder) : 0);
    RenderLayerF.addLastDirtiedEngineFrame(builder, this.lastDirtiedEngineFrame);
    RenderLayerF.addMapSnapshot(builder, mapSnapshot);
    RenderLayerF.addBlendMode(builder, this.blendMode);
    RenderLayerF.addContentLayerEffects(builder, contentLayerEffects);
    RenderLayerF.addSmoothCorners(builder, this.smoothCorners);
    RenderLayerF.addScale(builder, this.scale !== null ? this.scale.pack(builder) : 0);
    RenderLayerF.addMaskLayerPath(builder, maskLayerPath);
    RenderLayerF.addReflectiveProps(builder, reflectiveProps);
    RenderLayerF.addPerspective(builder, this.perspective);
    RenderLayerF.addSceneOrigin(builder, this.sceneOrigin !== null ? this.sceneOrigin.pack(builder) : 0);
    RenderLayerF.addSceneRotation(builder, this.sceneRotation !== null ? this.sceneRotation.pack(builder) : 0);
    RenderLayerF.addIsInsideScene3dgroup(builder, this.isInsideScene3dgroup);
    RenderLayerF.addShader(builder, shader);
    RenderLayerF.addIsOcclusionCulled(builder, this.isOcclusionCulled);
    RenderLayerF.addCloneSourceLayerPath(builder, cloneSourceLayerPath);
    RenderLayerF.addReflectiveContainerSmoothness(builder, this.reflectiveContainerSmoothness);
    RenderLayerF.addReflectiveContainerProps(builder, reflectiveContainerProps);
    RenderLayerF.addReflectiveContainerGaussianRadius(builder, this.reflectiveContainerGaussianRadius);
    RenderLayerF.addReflectiveElementOperation(builder, this.reflectiveElementOperation);
    RenderLayerF.addMapView(builder, mapView);
    RenderLayerF.addView3d(builder, view3d);
    RenderLayerF.addModel3dorigin(builder, this.model3dorigin !== null ? this.model3dorigin.pack(builder) : 0);
    RenderLayerF.addModel3doriginRotation(builder, this.model3doriginRotation !== null ? this.model3doriginRotation.pack(builder) : 0);
    RenderLayerF.addModel3doriginScale(builder, this.model3doriginScale);
    RenderLayerF.addModel3doriginOrientation(builder, this.model3doriginOrientation);
    RenderLayerF.addModel3dplayback(builder, model3dplayback);
    RenderLayerF.addSetup3d(builder, this.setup3d);
    return RenderLayerF.endRenderLayerF(builder);
  }
};

// src/gen/diamond/engine/patch-index-path-render-layer.ts
var PatchIndexPathRenderLayer = class _PatchIndexPathRenderLayer {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPatchIndexPathRenderLayer(bb, obj) {
    return (obj || new _PatchIndexPathRenderLayer()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPatchIndexPathRenderLayer(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PatchIndexPathRenderLayer()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new RenderLayerF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startPatchIndexPathRenderLayer(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, firstOffset) {
    builder.addFieldOffset(0, firstOffset, 0);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endPatchIndexPathRenderLayer(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new PatchIndexPathRenderLayerT(
      this.first() !== null ? this.first().unpack() : null,
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first() !== null ? this.first().unpack() : null;
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var PatchIndexPathRenderLayerT = class {
  constructor(first = null, second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const first = this.first !== null ? this.first.pack(builder) : 0;
    const second = this.second !== null ? this.second.pack(builder) : 0;
    PatchIndexPathRenderLayer.startPatchIndexPathRenderLayer(builder);
    PatchIndexPathRenderLayer.addFirst(builder, first);
    PatchIndexPathRenderLayer.addSecond(builder, second);
    return PatchIndexPathRenderLayer.endPatchIndexPathRenderLayer(builder);
  }
};

// src/gen/diamond/engine/map-patch-index-path-render-layer.ts
var MapPatchIndexPathRenderLayer = class _MapPatchIndexPathRenderLayer {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapPatchIndexPathRenderLayer(bb, obj) {
    return (obj || new _MapPatchIndexPathRenderLayer()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapPatchIndexPathRenderLayer(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapPatchIndexPathRenderLayer()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathRenderLayer()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapPatchIndexPathRenderLayer(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapPatchIndexPathRenderLayer(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapPatchIndexPathRenderLayer(builder, valueOffset) {
    _MapPatchIndexPathRenderLayer.startMapPatchIndexPathRenderLayer(builder);
    _MapPatchIndexPathRenderLayer.addValue(builder, valueOffset);
    return _MapPatchIndexPathRenderLayer.endMapPatchIndexPathRenderLayer(builder);
  }
  unpack() {
    return new MapPatchIndexPathRenderLayerT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapPatchIndexPathRenderLayerT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapPatchIndexPathRenderLayer.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapPatchIndexPathRenderLayer.createMapPatchIndexPathRenderLayer(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/render-layer-hierarchy-f.ts
var RenderLayerHierarchyF = class _RenderLayerHierarchyF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsRenderLayerHierarchyF(bb, obj) {
    return (obj || new _RenderLayerHierarchyF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsRenderLayerHierarchyF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _RenderLayerHierarchyF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  layerPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  maskedLayers(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new _RenderLayerHierarchyF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  maskedLayersLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  sublayers(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new _RenderLayerHierarchyF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  sublayersLength() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  recursiveChildAddedOrDeletedFrame() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  static startRenderLayerHierarchyF(builder) {
    builder.startObject(4);
  }
  static addLayerPath(builder, layerPathOffset) {
    builder.addFieldOffset(0, layerPathOffset, 0);
  }
  static addMaskedLayers(builder, maskedLayersOffset) {
    builder.addFieldOffset(1, maskedLayersOffset, 0);
  }
  static createMaskedLayersVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startMaskedLayersVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addSublayers(builder, sublayersOffset) {
    builder.addFieldOffset(2, sublayersOffset, 0);
  }
  static createSublayersVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startSublayersVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addRecursiveChildAddedOrDeletedFrame(builder, recursiveChildAddedOrDeletedFrame) {
    builder.addFieldInt64(3, recursiveChildAddedOrDeletedFrame, BigInt("0"));
  }
  static endRenderLayerHierarchyF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createRenderLayerHierarchyF(builder, layerPathOffset, maskedLayersOffset, sublayersOffset, recursiveChildAddedOrDeletedFrame) {
    _RenderLayerHierarchyF.startRenderLayerHierarchyF(builder);
    _RenderLayerHierarchyF.addLayerPath(builder, layerPathOffset);
    _RenderLayerHierarchyF.addMaskedLayers(builder, maskedLayersOffset);
    _RenderLayerHierarchyF.addSublayers(builder, sublayersOffset);
    _RenderLayerHierarchyF.addRecursiveChildAddedOrDeletedFrame(builder, recursiveChildAddedOrDeletedFrame);
    return _RenderLayerHierarchyF.endRenderLayerHierarchyF(builder);
  }
  unpack() {
    return new RenderLayerHierarchyFT(
      this.layerPath() !== null ? this.layerPath().unpack() : null,
      this.bb.createObjList(this.maskedLayers.bind(this), this.maskedLayersLength()),
      this.bb.createObjList(this.sublayers.bind(this), this.sublayersLength()),
      this.recursiveChildAddedOrDeletedFrame()
    );
  }
  unpackTo(_o) {
    _o.layerPath = this.layerPath() !== null ? this.layerPath().unpack() : null;
    _o.maskedLayers = this.bb.createObjList(this.maskedLayers.bind(this), this.maskedLayersLength());
    _o.sublayers = this.bb.createObjList(this.sublayers.bind(this), this.sublayersLength());
    _o.recursiveChildAddedOrDeletedFrame = this.recursiveChildAddedOrDeletedFrame();
  }
};
var RenderLayerHierarchyFT = class {
  constructor(layerPath = null, maskedLayers = [], sublayers = [], recursiveChildAddedOrDeletedFrame = BigInt("0")) {
    this.layerPath = layerPath;
    this.maskedLayers = maskedLayers;
    this.sublayers = sublayers;
    this.recursiveChildAddedOrDeletedFrame = recursiveChildAddedOrDeletedFrame;
  }
  pack(builder) {
    const layerPath = this.layerPath !== null ? this.layerPath.pack(builder) : 0;
    const maskedLayers = RenderLayerHierarchyF.createMaskedLayersVector(builder, builder.createObjectOffsetList(this.maskedLayers));
    const sublayers = RenderLayerHierarchyF.createSublayersVector(builder, builder.createObjectOffsetList(this.sublayers));
    return RenderLayerHierarchyF.createRenderLayerHierarchyF(
      builder,
      layerPath,
      maskedLayers,
      sublayers,
      this.recursiveChildAddedOrDeletedFrame
    );
  }
};

// src/gen/diamond/engine/render-layer-sub-hierarchy-f.ts
var RenderLayerSubHierarchyF = class _RenderLayerSubHierarchyF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsRenderLayerSubHierarchyF(bb, obj) {
    return (obj || new _RenderLayerSubHierarchyF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsRenderLayerSubHierarchyF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _RenderLayerSubHierarchyF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  parentPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  index() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  mask() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  subHierarchy(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new RenderLayerHierarchyF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startRenderLayerSubHierarchyF(builder) {
    builder.startObject(4);
  }
  static addParentPath(builder, parentPathOffset) {
    builder.addFieldOffset(0, parentPathOffset, 0);
  }
  static addIndex(builder, index) {
    builder.addFieldInt64(1, index, BigInt("0"));
  }
  static addMask(builder, mask) {
    builder.addFieldInt8(2, +mask, 0);
  }
  static addSubHierarchy(builder, subHierarchyOffset) {
    builder.addFieldOffset(3, subHierarchyOffset, 0);
  }
  static endRenderLayerSubHierarchyF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new RenderLayerSubHierarchyFT(
      this.parentPath() !== null ? this.parentPath().unpack() : null,
      this.index(),
      this.mask(),
      this.subHierarchy() !== null ? this.subHierarchy().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.parentPath = this.parentPath() !== null ? this.parentPath().unpack() : null;
    _o.index = this.index();
    _o.mask = this.mask();
    _o.subHierarchy = this.subHierarchy() !== null ? this.subHierarchy().unpack() : null;
  }
};
var RenderLayerSubHierarchyFT = class {
  constructor(parentPath = null, index = BigInt("0"), mask = false, subHierarchy = null) {
    this.parentPath = parentPath;
    this.index = index;
    this.mask = mask;
    this.subHierarchy = subHierarchy;
  }
  pack(builder) {
    const parentPath = this.parentPath !== null ? this.parentPath.pack(builder) : 0;
    const subHierarchy = this.subHierarchy !== null ? this.subHierarchy.pack(builder) : 0;
    RenderLayerSubHierarchyF.startRenderLayerSubHierarchyF(builder);
    RenderLayerSubHierarchyF.addParentPath(builder, parentPath);
    RenderLayerSubHierarchyF.addIndex(builder, this.index);
    RenderLayerSubHierarchyF.addMask(builder, this.mask);
    RenderLayerSubHierarchyF.addSubHierarchy(builder, subHierarchy);
    return RenderLayerSubHierarchyF.endRenderLayerSubHierarchyF(builder);
  }
};

// src/gen/diamond/engine/render-layers-diff-f.ts
var RenderLayersDiffF = class _RenderLayersDiffF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsRenderLayersDiffF(bb, obj) {
    return (obj || new _RenderLayersDiffF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsRenderLayersDiffF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _RenderLayersDiffF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  changedLayers(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new MapPatchIndexPathRenderLayer()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  addedLayers(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new MapPatchIndexPathRenderLayer()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  addedHierarchies(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new RenderLayerSubHierarchyF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  addedHierarchiesLength() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  removedTopLevelLayers(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  removedTopLevelLayersLength() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startRenderLayersDiffF(builder) {
    builder.startObject(4);
  }
  static addChangedLayers(builder, changedLayersOffset) {
    builder.addFieldOffset(0, changedLayersOffset, 0);
  }
  static addAddedLayers(builder, addedLayersOffset) {
    builder.addFieldOffset(1, addedLayersOffset, 0);
  }
  static addAddedHierarchies(builder, addedHierarchiesOffset) {
    builder.addFieldOffset(2, addedHierarchiesOffset, 0);
  }
  static createAddedHierarchiesVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startAddedHierarchiesVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static addRemovedTopLevelLayers(builder, removedTopLevelLayersOffset) {
    builder.addFieldOffset(3, removedTopLevelLayersOffset, 0);
  }
  static createRemovedTopLevelLayersVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startRemovedTopLevelLayersVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endRenderLayersDiffF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new RenderLayersDiffFT(
      this.changedLayers() !== null ? this.changedLayers().unpack() : null,
      this.addedLayers() !== null ? this.addedLayers().unpack() : null,
      this.bb.createObjList(this.addedHierarchies.bind(this), this.addedHierarchiesLength()),
      this.bb.createObjList(this.removedTopLevelLayers.bind(this), this.removedTopLevelLayersLength())
    );
  }
  unpackTo(_o) {
    _o.changedLayers = this.changedLayers() !== null ? this.changedLayers().unpack() : null;
    _o.addedLayers = this.addedLayers() !== null ? this.addedLayers().unpack() : null;
    _o.addedHierarchies = this.bb.createObjList(this.addedHierarchies.bind(this), this.addedHierarchiesLength());
    _o.removedTopLevelLayers = this.bb.createObjList(this.removedTopLevelLayers.bind(this), this.removedTopLevelLayersLength());
  }
};
var RenderLayersDiffFT = class {
  constructor(changedLayers = null, addedLayers = null, addedHierarchies = [], removedTopLevelLayers = []) {
    this.changedLayers = changedLayers;
    this.addedLayers = addedLayers;
    this.addedHierarchies = addedHierarchies;
    this.removedTopLevelLayers = removedTopLevelLayers;
  }
  pack(builder) {
    const changedLayers = this.changedLayers !== null ? this.changedLayers.pack(builder) : 0;
    const addedLayers = this.addedLayers !== null ? this.addedLayers.pack(builder) : 0;
    const addedHierarchies = RenderLayersDiffF.createAddedHierarchiesVector(builder, builder.createObjectOffsetList(this.addedHierarchies));
    const removedTopLevelLayers = RenderLayersDiffF.createRemovedTopLevelLayersVector(builder, builder.createObjectOffsetList(this.removedTopLevelLayers));
    RenderLayersDiffF.startRenderLayersDiffF(builder);
    RenderLayersDiffF.addChangedLayers(builder, changedLayers);
    RenderLayersDiffF.addAddedLayers(builder, addedLayers);
    RenderLayersDiffF.addAddedHierarchies(builder, addedHierarchies);
    RenderLayersDiffF.addRemovedTopLevelLayers(builder, removedTopLevelLayers);
    return RenderLayersDiffF.endRenderLayersDiffF(builder);
  }
};

// src/gen/diamond/engine/render-root-identifier-layer-hierarchy.ts
var RenderRootIdentifierLayerHierarchy = class _RenderRootIdentifierLayerHierarchy {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsRenderRootIdentifierLayerHierarchy(bb, obj) {
    return (obj || new _RenderRootIdentifierLayerHierarchy()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsRenderRootIdentifierLayerHierarchy(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _RenderRootIdentifierLayerHierarchy()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new RenderLayerHierarchyF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startRenderRootIdentifierLayerHierarchy(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, first) {
    builder.addFieldInt64(0, first, BigInt("0"));
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endRenderRootIdentifierLayerHierarchy(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new RenderRootIdentifierLayerHierarchyT(
      this.first(),
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first();
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var RenderRootIdentifierLayerHierarchyT = class {
  constructor(first = BigInt("0"), second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const second = this.second !== null ? this.second.pack(builder) : 0;
    RenderRootIdentifierLayerHierarchy.startRenderRootIdentifierLayerHierarchy(builder);
    RenderRootIdentifierLayerHierarchy.addFirst(builder, this.first);
    RenderRootIdentifierLayerHierarchy.addSecond(builder, second);
    return RenderRootIdentifierLayerHierarchy.endRenderRootIdentifierLayerHierarchy(builder);
  }
};

// src/gen/diamond/engine/map-render-root-identifier-layer-hierarchy.ts
var MapRenderRootIdentifierLayerHierarchy = class _MapRenderRootIdentifierLayerHierarchy {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapRenderRootIdentifierLayerHierarchy(bb, obj) {
    return (obj || new _MapRenderRootIdentifierLayerHierarchy()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapRenderRootIdentifierLayerHierarchy(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapRenderRootIdentifierLayerHierarchy()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new RenderRootIdentifierLayerHierarchy()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapRenderRootIdentifierLayerHierarchy(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapRenderRootIdentifierLayerHierarchy(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapRenderRootIdentifierLayerHierarchy(builder, valueOffset) {
    _MapRenderRootIdentifierLayerHierarchy.startMapRenderRootIdentifierLayerHierarchy(builder);
    _MapRenderRootIdentifierLayerHierarchy.addValue(builder, valueOffset);
    return _MapRenderRootIdentifierLayerHierarchy.endMapRenderRootIdentifierLayerHierarchy(builder);
  }
  unpack() {
    return new MapRenderRootIdentifierLayerHierarchyT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapRenderRootIdentifierLayerHierarchyT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapRenderRootIdentifierLayerHierarchy.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapRenderRootIdentifierLayerHierarchy.createMapRenderRootIdentifierLayerHierarchy(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/render-state-f.ts
var RenderStateF = class _RenderStateF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsRenderStateF(bb, obj) {
    return (obj || new _RenderStateF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsRenderStateF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _RenderStateF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  layers(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new MapPatchIndexPathRenderLayer()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  hierarchy(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new RenderLayerHierarchyF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  subHierarchiesByRenderRootIdentifier(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new MapRenderRootIdentifierLayerHierarchy()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  sparseUpdateAfterFrame() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  static startRenderStateF(builder) {
    builder.startObject(4);
  }
  static addLayers(builder, layersOffset) {
    builder.addFieldOffset(0, layersOffset, 0);
  }
  static addHierarchy(builder, hierarchyOffset) {
    builder.addFieldOffset(1, hierarchyOffset, 0);
  }
  static addSubHierarchiesByRenderRootIdentifier(builder, subHierarchiesByRenderRootIdentifierOffset) {
    builder.addFieldOffset(2, subHierarchiesByRenderRootIdentifierOffset, 0);
  }
  static addSparseUpdateAfterFrame(builder, sparseUpdateAfterFrame) {
    builder.addFieldInt64(3, sparseUpdateAfterFrame, BigInt("0"));
  }
  static endRenderStateF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new RenderStateFT(
      this.layers() !== null ? this.layers().unpack() : null,
      this.hierarchy() !== null ? this.hierarchy().unpack() : null,
      this.subHierarchiesByRenderRootIdentifier() !== null ? this.subHierarchiesByRenderRootIdentifier().unpack() : null,
      this.sparseUpdateAfterFrame()
    );
  }
  unpackTo(_o) {
    _o.layers = this.layers() !== null ? this.layers().unpack() : null;
    _o.hierarchy = this.hierarchy() !== null ? this.hierarchy().unpack() : null;
    _o.subHierarchiesByRenderRootIdentifier = this.subHierarchiesByRenderRootIdentifier() !== null ? this.subHierarchiesByRenderRootIdentifier().unpack() : null;
    _o.sparseUpdateAfterFrame = this.sparseUpdateAfterFrame();
  }
};
var RenderStateFT = class {
  constructor(layers = null, hierarchy = null, subHierarchiesByRenderRootIdentifier = null, sparseUpdateAfterFrame = BigInt("0")) {
    this.layers = layers;
    this.hierarchy = hierarchy;
    this.subHierarchiesByRenderRootIdentifier = subHierarchiesByRenderRootIdentifier;
    this.sparseUpdateAfterFrame = sparseUpdateAfterFrame;
  }
  pack(builder) {
    const layers = this.layers !== null ? this.layers.pack(builder) : 0;
    const hierarchy = this.hierarchy !== null ? this.hierarchy.pack(builder) : 0;
    const subHierarchiesByRenderRootIdentifier = this.subHierarchiesByRenderRootIdentifier !== null ? this.subHierarchiesByRenderRootIdentifier.pack(builder) : 0;
    RenderStateF.startRenderStateF(builder);
    RenderStateF.addLayers(builder, layers);
    RenderStateF.addHierarchy(builder, hierarchy);
    RenderStateF.addSubHierarchiesByRenderRootIdentifier(builder, subHierarchiesByRenderRootIdentifier);
    RenderStateF.addSparseUpdateAfterFrame(builder, this.sparseUpdateAfterFrame);
    return RenderStateF.endRenderStateF(builder);
  }
};

// src/gen/diamond/engine/renderer-browser-info-f.ts
var RendererBrowserInfoF = class _RendererBrowserInfoF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsRendererBrowserInfoF(bb, obj) {
    return (obj || new _RendererBrowserInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsRendererBrowserInfoF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _RendererBrowserInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  showBrowserChrome() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  enableBackButton() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  enableForwardButton() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  addressBarText(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  static startRendererBrowserInfoF(builder) {
    builder.startObject(4);
  }
  static addShowBrowserChrome(builder, showBrowserChrome) {
    builder.addFieldInt8(0, +showBrowserChrome, 0);
  }
  static addEnableBackButton(builder, enableBackButton) {
    builder.addFieldInt8(1, +enableBackButton, 0);
  }
  static addEnableForwardButton(builder, enableForwardButton) {
    builder.addFieldInt8(2, +enableForwardButton, 0);
  }
  static addAddressBarText(builder, addressBarTextOffset) {
    builder.addFieldOffset(3, addressBarTextOffset, 0);
  }
  static endRendererBrowserInfoF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createRendererBrowserInfoF(builder, showBrowserChrome, enableBackButton, enableForwardButton, addressBarTextOffset) {
    _RendererBrowserInfoF.startRendererBrowserInfoF(builder);
    _RendererBrowserInfoF.addShowBrowserChrome(builder, showBrowserChrome);
    _RendererBrowserInfoF.addEnableBackButton(builder, enableBackButton);
    _RendererBrowserInfoF.addEnableForwardButton(builder, enableForwardButton);
    _RendererBrowserInfoF.addAddressBarText(builder, addressBarTextOffset);
    return _RendererBrowserInfoF.endRendererBrowserInfoF(builder);
  }
  unpack() {
    return new RendererBrowserInfoFT(
      this.showBrowserChrome(),
      this.enableBackButton(),
      this.enableForwardButton(),
      this.addressBarText()
    );
  }
  unpackTo(_o) {
    _o.showBrowserChrome = this.showBrowserChrome();
    _o.enableBackButton = this.enableBackButton();
    _o.enableForwardButton = this.enableForwardButton();
    _o.addressBarText = this.addressBarText();
  }
};
var RendererBrowserInfoFT = class {
  constructor(showBrowserChrome = false, enableBackButton = false, enableForwardButton = false, addressBarText = null) {
    this.showBrowserChrome = showBrowserChrome;
    this.enableBackButton = enableBackButton;
    this.enableForwardButton = enableForwardButton;
    this.addressBarText = addressBarText;
  }
  pack(builder) {
    const addressBarText = this.addressBarText !== null ? builder.createString(this.addressBarText) : 0;
    return RendererBrowserInfoF.createRendererBrowserInfoF(
      builder,
      this.showBrowserChrome,
      this.enableBackButton,
      this.enableForwardButton,
      addressBarText
    );
  }
};

// src/gen/diamond/engine/renderer-text-input-status-f.ts
var RendererTextInputStatusF = class _RendererTextInputStatusF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsRendererTextInputStatusF(bb, obj) {
    return (obj || new _RendererTextInputStatusF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsRendererTextInputStatusF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _RendererTextInputStatusF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  editingTextLayerPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  currentText(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  keyboard() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  theme() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readUint16(this.bb_pos + offset) : 0 /* Default */;
  }
  spellcheck() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  editingTextLayerPathLastChangedFrame() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  static startRendererTextInputStatusF(builder) {
    builder.startObject(6);
  }
  static addEditingTextLayerPath(builder, editingTextLayerPathOffset) {
    builder.addFieldOffset(0, editingTextLayerPathOffset, 0);
  }
  static addCurrentText(builder, currentTextOffset) {
    builder.addFieldOffset(1, currentTextOffset, 0);
  }
  static addKeyboard(builder, keyboard) {
    builder.addFieldInt64(2, keyboard, BigInt("0"));
  }
  static addTheme(builder, theme) {
    builder.addFieldInt16(3, theme, 0 /* Default */);
  }
  static addSpellcheck(builder, spellcheck) {
    builder.addFieldInt8(4, +spellcheck, 0);
  }
  static addEditingTextLayerPathLastChangedFrame(builder, editingTextLayerPathLastChangedFrame) {
    builder.addFieldInt64(5, editingTextLayerPathLastChangedFrame, BigInt("0"));
  }
  static endRendererTextInputStatusF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createRendererTextInputStatusF(builder, editingTextLayerPathOffset, currentTextOffset, keyboard, theme, spellcheck, editingTextLayerPathLastChangedFrame) {
    _RendererTextInputStatusF.startRendererTextInputStatusF(builder);
    _RendererTextInputStatusF.addEditingTextLayerPath(builder, editingTextLayerPathOffset);
    _RendererTextInputStatusF.addCurrentText(builder, currentTextOffset);
    _RendererTextInputStatusF.addKeyboard(builder, keyboard);
    _RendererTextInputStatusF.addTheme(builder, theme);
    _RendererTextInputStatusF.addSpellcheck(builder, spellcheck);
    _RendererTextInputStatusF.addEditingTextLayerPathLastChangedFrame(builder, editingTextLayerPathLastChangedFrame);
    return _RendererTextInputStatusF.endRendererTextInputStatusF(builder);
  }
  unpack() {
    return new RendererTextInputStatusFT(
      this.editingTextLayerPath() !== null ? this.editingTextLayerPath().unpack() : null,
      this.currentText(),
      this.keyboard(),
      this.theme(),
      this.spellcheck(),
      this.editingTextLayerPathLastChangedFrame()
    );
  }
  unpackTo(_o) {
    _o.editingTextLayerPath = this.editingTextLayerPath() !== null ? this.editingTextLayerPath().unpack() : null;
    _o.currentText = this.currentText();
    _o.keyboard = this.keyboard();
    _o.theme = this.theme();
    _o.spellcheck = this.spellcheck();
    _o.editingTextLayerPathLastChangedFrame = this.editingTextLayerPathLastChangedFrame();
  }
};
var RendererTextInputStatusFT = class {
  constructor(editingTextLayerPath = null, currentText = null, keyboard = BigInt("0"), theme = 0 /* Default */, spellcheck = false, editingTextLayerPathLastChangedFrame = BigInt("0")) {
    this.editingTextLayerPath = editingTextLayerPath;
    this.currentText = currentText;
    this.keyboard = keyboard;
    this.theme = theme;
    this.spellcheck = spellcheck;
    this.editingTextLayerPathLastChangedFrame = editingTextLayerPathLastChangedFrame;
  }
  pack(builder) {
    const editingTextLayerPath = this.editingTextLayerPath !== null ? this.editingTextLayerPath.pack(builder) : 0;
    const currentText = this.currentText !== null ? builder.createString(this.currentText) : 0;
    return RendererTextInputStatusF.createRendererTextInputStatusF(
      builder,
      editingTextLayerPath,
      currentText,
      this.keyboard,
      this.theme,
      this.spellcheck,
      this.editingTextLayerPathLastChangedFrame
    );
  }
};

// src/gen/diamond/engine/wire-get-layers-response-f.ts
var WireGetLayersResponseF = class _WireGetLayersResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetLayersResponseF(bb, obj) {
    return (obj || new _WireGetLayersResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetLayersResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetLayersResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  info(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new RendererBrowserInfoF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  textInput(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new RendererTextInputStatusF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  engineFrameNumber() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  deviceOrientationState(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new DeviceOrientationStateF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  renderState(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new RenderStateF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  renderLayerDiff(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new RenderLayersDiffF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startWireGetLayersResponseF(builder) {
    builder.startObject(6);
  }
  static addInfo(builder, infoOffset) {
    builder.addFieldOffset(0, infoOffset, 0);
  }
  static addTextInput(builder, textInputOffset) {
    builder.addFieldOffset(1, textInputOffset, 0);
  }
  static addEngineFrameNumber(builder, engineFrameNumber) {
    builder.addFieldInt64(2, engineFrameNumber, BigInt("0"));
  }
  static addDeviceOrientationState(builder, deviceOrientationStateOffset) {
    builder.addFieldOffset(3, deviceOrientationStateOffset, 0);
  }
  static addRenderState(builder, renderStateOffset) {
    builder.addFieldOffset(4, renderStateOffset, 0);
  }
  static addRenderLayerDiff(builder, renderLayerDiffOffset) {
    builder.addFieldOffset(5, renderLayerDiffOffset, 0);
  }
  static endWireGetLayersResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new WireGetLayersResponseFT(
      this.info() !== null ? this.info().unpack() : null,
      this.textInput() !== null ? this.textInput().unpack() : null,
      this.engineFrameNumber(),
      this.deviceOrientationState() !== null ? this.deviceOrientationState().unpack() : null,
      this.renderState() !== null ? this.renderState().unpack() : null,
      this.renderLayerDiff() !== null ? this.renderLayerDiff().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.info = this.info() !== null ? this.info().unpack() : null;
    _o.textInput = this.textInput() !== null ? this.textInput().unpack() : null;
    _o.engineFrameNumber = this.engineFrameNumber();
    _o.deviceOrientationState = this.deviceOrientationState() !== null ? this.deviceOrientationState().unpack() : null;
    _o.renderState = this.renderState() !== null ? this.renderState().unpack() : null;
    _o.renderLayerDiff = this.renderLayerDiff() !== null ? this.renderLayerDiff().unpack() : null;
  }
};
var WireGetLayersResponseFT = class {
  constructor(info = null, textInput = null, engineFrameNumber = BigInt("0"), deviceOrientationState = null, renderState = null, renderLayerDiff = null) {
    this.info = info;
    this.textInput = textInput;
    this.engineFrameNumber = engineFrameNumber;
    this.deviceOrientationState = deviceOrientationState;
    this.renderState = renderState;
    this.renderLayerDiff = renderLayerDiff;
  }
  pack(builder) {
    const info = this.info !== null ? this.info.pack(builder) : 0;
    const textInput = this.textInput !== null ? this.textInput.pack(builder) : 0;
    const deviceOrientationState = this.deviceOrientationState !== null ? this.deviceOrientationState.pack(builder) : 0;
    const renderState = this.renderState !== null ? this.renderState.pack(builder) : 0;
    const renderLayerDiff = this.renderLayerDiff !== null ? this.renderLayerDiff.pack(builder) : 0;
    WireGetLayersResponseF.startWireGetLayersResponseF(builder);
    WireGetLayersResponseF.addInfo(builder, info);
    WireGetLayersResponseF.addTextInput(builder, textInput);
    WireGetLayersResponseF.addEngineFrameNumber(builder, this.engineFrameNumber);
    WireGetLayersResponseF.addDeviceOrientationState(builder, deviceOrientationState);
    WireGetLayersResponseF.addRenderState(builder, renderState);
    WireGetLayersResponseF.addRenderLayerDiff(builder, renderLayerDiff);
    return WireGetLayersResponseF.endWireGetLayersResponseF(builder);
  }
};

// src/gen/diamond/engine/image-detector-request-f.ts
var ImageDetectorRequestF = class _ImageDetectorRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsImageDetectorRequestF(bb, obj) {
    return (obj || new _ImageDetectorRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsImageDetectorRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _ImageDetectorRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  detectorType() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  layerPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  maxFeatures() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readInt32(this.bb_pos + offset) : 0;
  }
  quality() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* LOW */;
  }
  saliencyDetectorType() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* ObjectBased */;
  }
  objectDetectionModelType() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* YOLO */;
  }
  static startImageDetectorRequestF(builder) {
    builder.startObject(6);
  }
  static addDetectorType(builder, detectorType) {
    builder.addFieldInt8(0, detectorType, 0);
  }
  static addLayerPath(builder, layerPathOffset) {
    builder.addFieldOffset(1, layerPathOffset, 0);
  }
  static addMaxFeatures(builder, maxFeatures) {
    builder.addFieldInt32(2, maxFeatures, 0);
  }
  static addQuality(builder, quality) {
    builder.addFieldInt8(3, quality, 0 /* LOW */);
  }
  static addSaliencyDetectorType(builder, saliencyDetectorType) {
    builder.addFieldInt8(4, saliencyDetectorType, 0 /* ObjectBased */);
  }
  static addObjectDetectionModelType(builder, objectDetectionModelType) {
    builder.addFieldInt8(5, objectDetectionModelType, 0 /* YOLO */);
  }
  static endImageDetectorRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new ImageDetectorRequestFT(
      this.detectorType(),
      this.layerPath() !== null ? this.layerPath().unpack() : null,
      this.maxFeatures(),
      this.quality(),
      this.saliencyDetectorType(),
      this.objectDetectionModelType()
    );
  }
  unpackTo(_o) {
    _o.detectorType = this.detectorType();
    _o.layerPath = this.layerPath() !== null ? this.layerPath().unpack() : null;
    _o.maxFeatures = this.maxFeatures();
    _o.quality = this.quality();
    _o.saliencyDetectorType = this.saliencyDetectorType();
    _o.objectDetectionModelType = this.objectDetectionModelType();
  }
};
var ImageDetectorRequestFT = class {
  constructor(detectorType = 0, layerPath = null, maxFeatures = 0, quality = 0 /* LOW */, saliencyDetectorType = 0 /* ObjectBased */, objectDetectionModelType = 0 /* YOLO */) {
    this.detectorType = detectorType;
    this.layerPath = layerPath;
    this.maxFeatures = maxFeatures;
    this.quality = quality;
    this.saliencyDetectorType = saliencyDetectorType;
    this.objectDetectionModelType = objectDetectionModelType;
  }
  pack(builder) {
    const layerPath = this.layerPath !== null ? this.layerPath.pack(builder) : 0;
    ImageDetectorRequestF.startImageDetectorRequestF(builder);
    ImageDetectorRequestF.addDetectorType(builder, this.detectorType);
    ImageDetectorRequestF.addLayerPath(builder, layerPath);
    ImageDetectorRequestF.addMaxFeatures(builder, this.maxFeatures);
    ImageDetectorRequestF.addQuality(builder, this.quality);
    ImageDetectorRequestF.addSaliencyDetectorType(builder, this.saliencyDetectorType);
    ImageDetectorRequestF.addObjectDetectionModelType(builder, this.objectDetectionModelType);
    return ImageDetectorRequestF.endImageDetectorRequestF(builder);
  }
};

// src/gen/diamond/engine/patch-index-path-image-detector-request.ts
var PatchIndexPathImageDetectorRequest = class _PatchIndexPathImageDetectorRequest {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPatchIndexPathImageDetectorRequest(bb, obj) {
    return (obj || new _PatchIndexPathImageDetectorRequest()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPatchIndexPathImageDetectorRequest(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PatchIndexPathImageDetectorRequest()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  first(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  second(obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new ImageDetectorRequestF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startPatchIndexPathImageDetectorRequest(builder) {
    builder.startObject(2);
  }
  static addFirst(builder, firstOffset) {
    builder.addFieldOffset(0, firstOffset, 0);
  }
  static addSecond(builder, secondOffset) {
    builder.addFieldOffset(1, secondOffset, 0);
  }
  static endPatchIndexPathImageDetectorRequest(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new PatchIndexPathImageDetectorRequestT(
      this.first() !== null ? this.first().unpack() : null,
      this.second() !== null ? this.second().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.first = this.first() !== null ? this.first().unpack() : null;
    _o.second = this.second() !== null ? this.second().unpack() : null;
  }
};
var PatchIndexPathImageDetectorRequestT = class {
  constructor(first = null, second = null) {
    this.first = first;
    this.second = second;
  }
  pack(builder) {
    const first = this.first !== null ? this.first.pack(builder) : 0;
    const second = this.second !== null ? this.second.pack(builder) : 0;
    PatchIndexPathImageDetectorRequest.startPatchIndexPathImageDetectorRequest(builder);
    PatchIndexPathImageDetectorRequest.addFirst(builder, first);
    PatchIndexPathImageDetectorRequest.addSecond(builder, second);
    return PatchIndexPathImageDetectorRequest.endPatchIndexPathImageDetectorRequest(builder);
  }
};

// src/gen/diamond/engine/map-patch-index-path-image-detector-request.ts
var MapPatchIndexPathImageDetectorRequest = class _MapPatchIndexPathImageDetectorRequest {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMapPatchIndexPathImageDetectorRequest(bb, obj) {
    return (obj || new _MapPatchIndexPathImageDetectorRequest()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMapPatchIndexPathImageDetectorRequest(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MapPatchIndexPathImageDetectorRequest()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  value(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathImageDetectorRequest()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  valueLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMapPatchIndexPathImageDetectorRequest(builder) {
    builder.startObject(1);
  }
  static addValue(builder, valueOffset) {
    builder.addFieldOffset(0, valueOffset, 0);
  }
  static createValueVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startValueVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMapPatchIndexPathImageDetectorRequest(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMapPatchIndexPathImageDetectorRequest(builder, valueOffset) {
    _MapPatchIndexPathImageDetectorRequest.startMapPatchIndexPathImageDetectorRequest(builder);
    _MapPatchIndexPathImageDetectorRequest.addValue(builder, valueOffset);
    return _MapPatchIndexPathImageDetectorRequest.endMapPatchIndexPathImageDetectorRequest(builder);
  }
  unpack() {
    return new MapPatchIndexPathImageDetectorRequestT(
      this.bb.createObjList(this.value.bind(this), this.valueLength())
    );
  }
  unpackTo(_o) {
    _o.value = this.bb.createObjList(this.value.bind(this), this.valueLength());
  }
};
var MapPatchIndexPathImageDetectorRequestT = class {
  constructor(value = []) {
    this.value = value;
  }
  pack(builder) {
    const value = MapPatchIndexPathImageDetectorRequest.createValueVector(builder, builder.createObjectOffsetList(this.value));
    return MapPatchIndexPathImageDetectorRequest.createMapPatchIndexPathImageDetectorRequest(
      builder,
      value
    );
  }
};

// src/gen/diamond/engine/capture-settings-f.ts
var CaptureSettingsF = class _CaptureSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsCaptureSettingsF(bb, obj) {
    return (obj || new _CaptureSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsCaptureSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _CaptureSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  recorderPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  recorderType() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* INVALID */;
  }
  enabled() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  cameraType() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("-1");
  }
  recordVideoRequestNum() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  recordSoundRequestNum() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  captureImageRequestNum() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  quality() {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("1");
  }
  layerPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  desiredOutputAudioFormat(obj) {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? (obj || new AudioStreamingFormatF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  desiredOutput() {
    const offset = this.bb.__offset(this.bb_pos, 24);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 1 /* RESOURCE */;
  }
  static startCaptureSettingsF(builder) {
    builder.startObject(11);
  }
  static addRecorderPath(builder, recorderPathOffset) {
    builder.addFieldOffset(0, recorderPathOffset, 0);
  }
  static addRecorderType(builder, recorderType) {
    builder.addFieldInt8(1, recorderType, 0 /* INVALID */);
  }
  static addEnabled(builder, enabled) {
    builder.addFieldInt8(2, +enabled, 0);
  }
  static addCameraType(builder, cameraType) {
    builder.addFieldInt64(3, cameraType, BigInt("-1"));
  }
  static addRecordVideoRequestNum(builder, recordVideoRequestNum) {
    builder.addFieldInt64(4, recordVideoRequestNum, BigInt("0"));
  }
  static addRecordSoundRequestNum(builder, recordSoundRequestNum) {
    builder.addFieldInt64(5, recordSoundRequestNum, BigInt("0"));
  }
  static addCaptureImageRequestNum(builder, captureImageRequestNum) {
    builder.addFieldInt64(6, captureImageRequestNum, BigInt("0"));
  }
  static addQuality(builder, quality) {
    builder.addFieldInt64(7, quality, BigInt("1"));
  }
  static addLayerPath(builder, layerPathOffset) {
    builder.addFieldOffset(8, layerPathOffset, 0);
  }
  static addDesiredOutputAudioFormat(builder, desiredOutputAudioFormatOffset) {
    builder.addFieldOffset(9, desiredOutputAudioFormatOffset, 0);
  }
  static addDesiredOutput(builder, desiredOutput) {
    builder.addFieldInt8(10, desiredOutput, 1 /* RESOURCE */);
  }
  static endCaptureSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new CaptureSettingsFT(
      this.recorderPath() !== null ? this.recorderPath().unpack() : null,
      this.recorderType(),
      this.enabled(),
      this.cameraType(),
      this.recordVideoRequestNum(),
      this.recordSoundRequestNum(),
      this.captureImageRequestNum(),
      this.quality(),
      this.layerPath() !== null ? this.layerPath().unpack() : null,
      this.desiredOutputAudioFormat() !== null ? this.desiredOutputAudioFormat().unpack() : null,
      this.desiredOutput()
    );
  }
  unpackTo(_o) {
    _o.recorderPath = this.recorderPath() !== null ? this.recorderPath().unpack() : null;
    _o.recorderType = this.recorderType();
    _o.enabled = this.enabled();
    _o.cameraType = this.cameraType();
    _o.recordVideoRequestNum = this.recordVideoRequestNum();
    _o.recordSoundRequestNum = this.recordSoundRequestNum();
    _o.captureImageRequestNum = this.captureImageRequestNum();
    _o.quality = this.quality();
    _o.layerPath = this.layerPath() !== null ? this.layerPath().unpack() : null;
    _o.desiredOutputAudioFormat = this.desiredOutputAudioFormat() !== null ? this.desiredOutputAudioFormat().unpack() : null;
    _o.desiredOutput = this.desiredOutput();
  }
};
var CaptureSettingsFT = class {
  constructor(recorderPath = null, recorderType = 0 /* INVALID */, enabled = false, cameraType = BigInt("-1"), recordVideoRequestNum = BigInt("0"), recordSoundRequestNum = BigInt("0"), captureImageRequestNum = BigInt("0"), quality = BigInt("1"), layerPath = null, desiredOutputAudioFormat = null, desiredOutput = 1 /* RESOURCE */) {
    this.recorderPath = recorderPath;
    this.recorderType = recorderType;
    this.enabled = enabled;
    this.cameraType = cameraType;
    this.recordVideoRequestNum = recordVideoRequestNum;
    this.recordSoundRequestNum = recordSoundRequestNum;
    this.captureImageRequestNum = captureImageRequestNum;
    this.quality = quality;
    this.layerPath = layerPath;
    this.desiredOutputAudioFormat = desiredOutputAudioFormat;
    this.desiredOutput = desiredOutput;
  }
  pack(builder) {
    const recorderPath = this.recorderPath !== null ? this.recorderPath.pack(builder) : 0;
    const layerPath = this.layerPath !== null ? this.layerPath.pack(builder) : 0;
    const desiredOutputAudioFormat = this.desiredOutputAudioFormat !== null ? this.desiredOutputAudioFormat.pack(builder) : 0;
    CaptureSettingsF.startCaptureSettingsF(builder);
    CaptureSettingsF.addRecorderPath(builder, recorderPath);
    CaptureSettingsF.addRecorderType(builder, this.recorderType);
    CaptureSettingsF.addEnabled(builder, this.enabled);
    CaptureSettingsF.addCameraType(builder, this.cameraType);
    CaptureSettingsF.addRecordVideoRequestNum(builder, this.recordVideoRequestNum);
    CaptureSettingsF.addRecordSoundRequestNum(builder, this.recordSoundRequestNum);
    CaptureSettingsF.addCaptureImageRequestNum(builder, this.captureImageRequestNum);
    CaptureSettingsF.addQuality(builder, this.quality);
    CaptureSettingsF.addLayerPath(builder, layerPath);
    CaptureSettingsF.addDesiredOutputAudioFormat(builder, desiredOutputAudioFormat);
    CaptureSettingsF.addDesiredOutput(builder, this.desiredOutput);
    return CaptureSettingsF.endCaptureSettingsF(builder);
  }
};

// src/gen/diamond/engine/media-captures-f.ts
var MediaCapturesF = class _MediaCapturesF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMediaCapturesF(bb, obj) {
    return (obj || new _MediaCapturesF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMediaCapturesF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MediaCapturesF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  settings(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new CaptureSettingsF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  settingsLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startMediaCapturesF(builder) {
    builder.startObject(1);
  }
  static addSettings(builder, settingsOffset) {
    builder.addFieldOffset(0, settingsOffset, 0);
  }
  static createSettingsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startSettingsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endMediaCapturesF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createMediaCapturesF(builder, settingsOffset) {
    _MediaCapturesF.startMediaCapturesF(builder);
    _MediaCapturesF.addSettings(builder, settingsOffset);
    return _MediaCapturesF.endMediaCapturesF(builder);
  }
  unpack() {
    return new MediaCapturesFT(
      this.bb.createObjList(this.settings.bind(this), this.settingsLength())
    );
  }
  unpackTo(_o) {
    _o.settings = this.bb.createObjList(this.settings.bind(this), this.settingsLength());
  }
};
var MediaCapturesFT = class {
  constructor(settings = []) {
    this.settings = settings;
  }
  pack(builder) {
    const settings = MediaCapturesF.createSettingsVector(builder, builder.createObjectOffsetList(this.settings));
    return MediaCapturesF.createMediaCapturesF(
      builder,
      settings
    );
  }
};

// src/gen/diamond/engine/wire-get-media-captures-response-f.ts
var WireGetMediaCapturesResponseF = class _WireGetMediaCapturesResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetMediaCapturesResponseF(bb, obj) {
    return (obj || new _WireGetMediaCapturesResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetMediaCapturesResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetMediaCapturesResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  mediaCaptures(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new MediaCapturesF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  needsPhotoLibrary() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  imageDetectorRequests(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new MapPatchIndexPathImageDetectorRequest()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  audioMeteringRequests(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  audioMeteringRequestsLength() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startWireGetMediaCapturesResponseF(builder) {
    builder.startObject(4);
  }
  static addMediaCaptures(builder, mediaCapturesOffset) {
    builder.addFieldOffset(0, mediaCapturesOffset, 0);
  }
  static addNeedsPhotoLibrary(builder, needsPhotoLibrary) {
    builder.addFieldInt8(1, +needsPhotoLibrary, 0);
  }
  static addImageDetectorRequests(builder, imageDetectorRequestsOffset) {
    builder.addFieldOffset(2, imageDetectorRequestsOffset, 0);
  }
  static addAudioMeteringRequests(builder, audioMeteringRequestsOffset) {
    builder.addFieldOffset(3, audioMeteringRequestsOffset, 0);
  }
  static createAudioMeteringRequestsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startAudioMeteringRequestsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endWireGetMediaCapturesResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new WireGetMediaCapturesResponseFT(
      this.mediaCaptures() !== null ? this.mediaCaptures().unpack() : null,
      this.needsPhotoLibrary(),
      this.imageDetectorRequests() !== null ? this.imageDetectorRequests().unpack() : null,
      this.bb.createObjList(this.audioMeteringRequests.bind(this), this.audioMeteringRequestsLength())
    );
  }
  unpackTo(_o) {
    _o.mediaCaptures = this.mediaCaptures() !== null ? this.mediaCaptures().unpack() : null;
    _o.needsPhotoLibrary = this.needsPhotoLibrary();
    _o.imageDetectorRequests = this.imageDetectorRequests() !== null ? this.imageDetectorRequests().unpack() : null;
    _o.audioMeteringRequests = this.bb.createObjList(this.audioMeteringRequests.bind(this), this.audioMeteringRequestsLength());
  }
};
var WireGetMediaCapturesResponseFT = class {
  constructor(mediaCaptures = null, needsPhotoLibrary = false, imageDetectorRequests = null, audioMeteringRequests = []) {
    this.mediaCaptures = mediaCaptures;
    this.needsPhotoLibrary = needsPhotoLibrary;
    this.imageDetectorRequests = imageDetectorRequests;
    this.audioMeteringRequests = audioMeteringRequests;
  }
  pack(builder) {
    const mediaCaptures = this.mediaCaptures !== null ? this.mediaCaptures.pack(builder) : 0;
    const imageDetectorRequests = this.imageDetectorRequests !== null ? this.imageDetectorRequests.pack(builder) : 0;
    const audioMeteringRequests = WireGetMediaCapturesResponseF.createAudioMeteringRequestsVector(builder, builder.createObjectOffsetList(this.audioMeteringRequests));
    WireGetMediaCapturesResponseF.startWireGetMediaCapturesResponseF(builder);
    WireGetMediaCapturesResponseF.addMediaCaptures(builder, mediaCaptures);
    WireGetMediaCapturesResponseF.addNeedsPhotoLibrary(builder, this.needsPhotoLibrary);
    WireGetMediaCapturesResponseF.addImageDetectorRequests(builder, imageDetectorRequests);
    WireGetMediaCapturesResponseF.addAudioMeteringRequests(builder, audioMeteringRequests);
    return WireGetMediaCapturesResponseF.endWireGetMediaCapturesResponseF(builder);
  }
};

// src/gen/diamond/engine/wire-get-motion-data-info-response-f.ts
var WireGetMotionDataInfoResponseF = class _WireGetMotionDataInfoResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetMotionDataInfoResponseF(bb, obj) {
    return (obj || new _WireGetMotionDataInfoResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetMotionDataInfoResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetMotionDataInfoResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  needsDeviceMotionData() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  needsHeadphoneMotionData() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  static startWireGetMotionDataInfoResponseF(builder) {
    builder.startObject(2);
  }
  static addNeedsDeviceMotionData(builder, needsDeviceMotionData) {
    builder.addFieldInt8(0, +needsDeviceMotionData, 0);
  }
  static addNeedsHeadphoneMotionData(builder, needsHeadphoneMotionData) {
    builder.addFieldInt8(1, +needsHeadphoneMotionData, 0);
  }
  static endWireGetMotionDataInfoResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetMotionDataInfoResponseF(builder, needsDeviceMotionData, needsHeadphoneMotionData) {
    _WireGetMotionDataInfoResponseF.startWireGetMotionDataInfoResponseF(builder);
    _WireGetMotionDataInfoResponseF.addNeedsDeviceMotionData(builder, needsDeviceMotionData);
    _WireGetMotionDataInfoResponseF.addNeedsHeadphoneMotionData(builder, needsHeadphoneMotionData);
    return _WireGetMotionDataInfoResponseF.endWireGetMotionDataInfoResponseF(builder);
  }
  unpack() {
    return new WireGetMotionDataInfoResponseFT(
      this.needsDeviceMotionData(),
      this.needsHeadphoneMotionData()
    );
  }
  unpackTo(_o) {
    _o.needsDeviceMotionData = this.needsDeviceMotionData();
    _o.needsHeadphoneMotionData = this.needsHeadphoneMotionData();
  }
};
var WireGetMotionDataInfoResponseFT = class {
  constructor(needsDeviceMotionData = false, needsHeadphoneMotionData = false) {
    this.needsDeviceMotionData = needsDeviceMotionData;
    this.needsHeadphoneMotionData = needsHeadphoneMotionData;
  }
  pack(builder) {
    return WireGetMotionDataInfoResponseF.createWireGetMotionDataInfoResponseF(
      builder,
      this.needsDeviceMotionData,
      this.needsHeadphoneMotionData
    );
  }
};

// src/gen/diamond/engine/mouse-cursor-info-f.ts
var MouseCursorInfoF = class _MouseCursorInfoF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsMouseCursorInfoF(bb, obj) {
    return (obj || new _MouseCursorInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsMouseCursorInfoF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _MouseCursorInfoF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  cursor() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNSPECIFIED */;
  }
  customImage() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  customSize(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new FloatVec2F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  static startMouseCursorInfoF(builder) {
    builder.startObject(3);
  }
  static addCursor(builder, cursor) {
    builder.addFieldInt8(0, cursor, 0 /* UNSPECIFIED */);
  }
  static addCustomImage(builder, customImage) {
    builder.addFieldInt64(1, customImage, BigInt("0"));
  }
  static addCustomSize(builder, customSizeOffset) {
    builder.addFieldStruct(2, customSizeOffset, 0);
  }
  static endMouseCursorInfoF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new MouseCursorInfoFT(
      this.cursor(),
      this.customImage(),
      this.customSize() !== null ? this.customSize().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.cursor = this.cursor();
    _o.customImage = this.customImage();
    _o.customSize = this.customSize() !== null ? this.customSize().unpack() : null;
  }
};
var MouseCursorInfoFT = class {
  constructor(cursor = 0 /* UNSPECIFIED */, customImage = BigInt("0"), customSize = null) {
    this.cursor = cursor;
    this.customImage = customImage;
    this.customSize = customSize;
  }
  pack(builder) {
    MouseCursorInfoF.startMouseCursorInfoF(builder);
    MouseCursorInfoF.addCursor(builder, this.cursor);
    MouseCursorInfoF.addCustomImage(builder, this.customImage);
    MouseCursorInfoF.addCustomSize(builder, this.customSize !== null ? this.customSize.pack(builder) : 0);
    return MouseCursorInfoF.endMouseCursorInfoF(builder);
  }
};

// src/gen/diamond/engine/wire-get-mouse-cursor-response-f.ts
var WireGetMouseCursorResponseF = class _WireGetMouseCursorResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetMouseCursorResponseF(bb, obj) {
    return (obj || new _WireGetMouseCursorResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetMouseCursorResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetMouseCursorResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  cursorInfo(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new MouseCursorInfoF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startWireGetMouseCursorResponseF(builder) {
    builder.startObject(1);
  }
  static addCursorInfo(builder, cursorInfoOffset) {
    builder.addFieldOffset(0, cursorInfoOffset, 0);
  }
  static endWireGetMouseCursorResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetMouseCursorResponseF(builder, cursorInfoOffset) {
    _WireGetMouseCursorResponseF.startWireGetMouseCursorResponseF(builder);
    _WireGetMouseCursorResponseF.addCursorInfo(builder, cursorInfoOffset);
    return _WireGetMouseCursorResponseF.endWireGetMouseCursorResponseF(builder);
  }
  unpack() {
    return new WireGetMouseCursorResponseFT(
      this.cursorInfo() !== null ? this.cursorInfo().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.cursorInfo = this.cursorInfo() !== null ? this.cursorInfo().unpack() : null;
  }
};
var WireGetMouseCursorResponseFT = class {
  constructor(cursorInfo = null) {
    this.cursorInfo = cursorInfo;
  }
  pack(builder) {
    const cursorInfo = this.cursorInfo !== null ? this.cursorInfo.pack(builder) : 0;
    return WireGetMouseCursorResponseF.createWireGetMouseCursorResponseF(
      builder,
      cursorInfo
    );
  }
};

// src/gen/diamond/engine/wire-get-open-urlresponse-f.ts
var WireGetOpenURLResponseF = class _WireGetOpenURLResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetOpenURLResponseF(bb, obj) {
    return (obj || new _WireGetOpenURLResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetOpenURLResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetOpenURLResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  url(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  static startWireGetOpenURLResponseF(builder) {
    builder.startObject(1);
  }
  static addUrl(builder, urlOffset) {
    builder.addFieldOffset(0, urlOffset, 0);
  }
  static endWireGetOpenURLResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetOpenURLResponseF(builder, urlOffset) {
    _WireGetOpenURLResponseF.startWireGetOpenURLResponseF(builder);
    _WireGetOpenURLResponseF.addUrl(builder, urlOffset);
    return _WireGetOpenURLResponseF.endWireGetOpenURLResponseF(builder);
  }
  unpack() {
    return new WireGetOpenURLResponseFT(
      this.url()
    );
  }
  unpackTo(_o) {
    _o.url = this.url();
  }
};
var WireGetOpenURLResponseFT = class {
  constructor(url = null) {
    this.url = url;
  }
  pack(builder) {
    const url = this.url !== null ? builder.createString(this.url) : 0;
    return WireGetOpenURLResponseF.createWireGetOpenURLResponseF(
      builder,
      url
    );
  }
};

// src/gen/diamond/engine/wire-get-resource-response-f.ts
var WireGetResourceResponseF = class _WireGetResourceResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetResourceResponseF(bb, obj) {
    return (obj || new _WireGetResourceResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetResourceResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetResourceResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* IMAGE */;
  }
  opaque() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  resourceSize() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  image(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new ImageResourceDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  video(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new VideoResourceDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  sound(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new SoundResourceDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  keyframes(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new KeyframesResourceDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  lottie(obj) {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? (obj || new LottieAnimationResourceDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startWireGetResourceResponseF(builder) {
    builder.startObject(10);
  }
  static addType(builder, type) {
    builder.addFieldInt8(0, type, 0 /* IMAGE */);
  }
  static addOpaque(builder, opaque) {
    builder.addFieldInt64(1, opaque, BigInt("0"));
  }
  static addResourceSize(builder, resourceSize) {
    builder.addFieldInt64(2, resourceSize, BigInt("0"));
  }
  static addImage(builder, imageOffset) {
    builder.addFieldOffset(3, imageOffset, 0);
  }
  static addVideo(builder, videoOffset) {
    builder.addFieldOffset(4, videoOffset, 0);
  }
  static addSound(builder, soundOffset) {
    builder.addFieldOffset(5, soundOffset, 0);
  }
  static addKeyframes(builder, keyframesOffset) {
    builder.addFieldOffset(6, keyframesOffset, 0);
  }
  static addLottie(builder, lottieOffset) {
    builder.addFieldOffset(9, lottieOffset, 0);
  }
  static endWireGetResourceResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new WireGetResourceResponseFT(
      this.type(),
      this.opaque(),
      this.resourceSize(),
      this.image() !== null ? this.image().unpack() : null,
      this.video() !== null ? this.video().unpack() : null,
      this.sound() !== null ? this.sound().unpack() : null,
      this.keyframes() !== null ? this.keyframes().unpack() : null,
      this.lottie() !== null ? this.lottie().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.type = this.type();
    _o.opaque = this.opaque();
    _o.resourceSize = this.resourceSize();
    _o.image = this.image() !== null ? this.image().unpack() : null;
    _o.video = this.video() !== null ? this.video().unpack() : null;
    _o.sound = this.sound() !== null ? this.sound().unpack() : null;
    _o.keyframes = this.keyframes() !== null ? this.keyframes().unpack() : null;
    _o.lottie = this.lottie() !== null ? this.lottie().unpack() : null;
  }
};
var WireGetResourceResponseFT = class {
  constructor(type = 0 /* IMAGE */, opaque = BigInt("0"), resourceSize = BigInt("0"), image = null, video = null, sound = null, keyframes = null, lottie = null) {
    this.type = type;
    this.opaque = opaque;
    this.resourceSize = resourceSize;
    this.image = image;
    this.video = video;
    this.sound = sound;
    this.keyframes = keyframes;
    this.lottie = lottie;
  }
  pack(builder) {
    const image = this.image !== null ? this.image.pack(builder) : 0;
    const video = this.video !== null ? this.video.pack(builder) : 0;
    const sound = this.sound !== null ? this.sound.pack(builder) : 0;
    const keyframes = this.keyframes !== null ? this.keyframes.pack(builder) : 0;
    const lottie = this.lottie !== null ? this.lottie.pack(builder) : 0;
    WireGetResourceResponseF.startWireGetResourceResponseF(builder);
    WireGetResourceResponseF.addType(builder, this.type);
    WireGetResourceResponseF.addOpaque(builder, this.opaque);
    WireGetResourceResponseF.addResourceSize(builder, this.resourceSize);
    WireGetResourceResponseF.addImage(builder, image);
    WireGetResourceResponseF.addVideo(builder, video);
    WireGetResourceResponseF.addSound(builder, sound);
    WireGetResourceResponseF.addKeyframes(builder, keyframes);
    WireGetResourceResponseF.addLottie(builder, lottie);
    return WireGetResourceResponseF.endWireGetResourceResponseF(builder);
  }
};

// src/gen/diamond/engine/haptic-settings-f.ts
var HapticSettingsF = class _HapticSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsHapticSettingsF(bb, obj) {
    return (obj || new _HapticSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsHapticSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _HapticSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  playerPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  lastPlayFrameNumber() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* Vibrate */;
  }
  customPattern(obj) {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? (obj || new UnstructuredF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startHapticSettingsF(builder) {
    builder.startObject(4);
  }
  static addPlayerPath(builder, playerPathOffset) {
    builder.addFieldOffset(0, playerPathOffset, 0);
  }
  static addLastPlayFrameNumber(builder, lastPlayFrameNumber) {
    builder.addFieldInt64(1, lastPlayFrameNumber, BigInt("0"));
  }
  static addType(builder, type) {
    builder.addFieldInt8(2, type, 0 /* Vibrate */);
  }
  static addCustomPattern(builder, customPatternOffset) {
    builder.addFieldOffset(3, customPatternOffset, 0);
  }
  static endHapticSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new HapticSettingsFT(
      this.playerPath() !== null ? this.playerPath().unpack() : null,
      this.lastPlayFrameNumber(),
      this.type(),
      this.customPattern() !== null ? this.customPattern().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.playerPath = this.playerPath() !== null ? this.playerPath().unpack() : null;
    _o.lastPlayFrameNumber = this.lastPlayFrameNumber();
    _o.type = this.type();
    _o.customPattern = this.customPattern() !== null ? this.customPattern().unpack() : null;
  }
};
var HapticSettingsFT = class {
  constructor(playerPath = null, lastPlayFrameNumber = BigInt("0"), type = 0 /* Vibrate */, customPattern = null) {
    this.playerPath = playerPath;
    this.lastPlayFrameNumber = lastPlayFrameNumber;
    this.type = type;
    this.customPattern = customPattern;
  }
  pack(builder) {
    const playerPath = this.playerPath !== null ? this.playerPath.pack(builder) : 0;
    const customPattern = this.customPattern !== null ? this.customPattern.pack(builder) : 0;
    HapticSettingsF.startHapticSettingsF(builder);
    HapticSettingsF.addPlayerPath(builder, playerPath);
    HapticSettingsF.addLastPlayFrameNumber(builder, this.lastPlayFrameNumber);
    HapticSettingsF.addType(builder, this.type);
    HapticSettingsF.addCustomPattern(builder, customPattern);
    return HapticSettingsF.endHapticSettingsF(builder);
  }
};

// src/gen/diamond/engine/sound-settings-f.ts
var SoundSettingsF = class _SoundSettingsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsSoundSettingsF(bb, obj) {
    return (obj || new _SoundSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsSoundSettingsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _SoundSettingsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  playerPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  sound() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  play() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  reset() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  loop() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  volume() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  rate() {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  pitch() {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  pan() {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  rawData(obj) {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? (obj || new RawDataF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  format(obj) {
    const offset = this.bb.__offset(this.bb_pos, 24);
    return offset ? (obj || new AudioStreamingFormatF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  type() {
    const offset = this.bb.__offset(this.bb_pos, 26);
    return offset ? this.bb.readUint16(this.bb_pos + offset) : 0 /* SOUND_RESOURCE */;
  }
  static startSoundSettingsF(builder) {
    builder.startObject(12);
  }
  static addPlayerPath(builder, playerPathOffset) {
    builder.addFieldOffset(0, playerPathOffset, 0);
  }
  static addSound(builder, sound) {
    builder.addFieldInt64(1, sound, BigInt("0"));
  }
  static addPlay(builder, play) {
    builder.addFieldInt8(2, +play, 0);
  }
  static addReset(builder, reset) {
    builder.addFieldInt8(3, +reset, 0);
  }
  static addLoop(builder, loop) {
    builder.addFieldInt8(4, +loop, 0);
  }
  static addVolume(builder, volume) {
    builder.addFieldFloat64(5, volume, 0);
  }
  static addRate(builder, rate) {
    builder.addFieldFloat64(6, rate, 0);
  }
  static addPitch(builder, pitch) {
    builder.addFieldFloat64(7, pitch, 0);
  }
  static addPan(builder, pan) {
    builder.addFieldFloat64(8, pan, 0);
  }
  static addRawData(builder, rawDataOffset) {
    builder.addFieldOffset(9, rawDataOffset, 0);
  }
  static addFormat(builder, formatOffset) {
    builder.addFieldOffset(10, formatOffset, 0);
  }
  static addType(builder, type) {
    builder.addFieldInt16(11, type, 0 /* SOUND_RESOURCE */);
  }
  static endSoundSettingsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new SoundSettingsFT(
      this.playerPath() !== null ? this.playerPath().unpack() : null,
      this.sound(),
      this.play(),
      this.reset(),
      this.loop(),
      this.volume(),
      this.rate(),
      this.pitch(),
      this.pan(),
      this.rawData() !== null ? this.rawData().unpack() : null,
      this.format() !== null ? this.format().unpack() : null,
      this.type()
    );
  }
  unpackTo(_o) {
    _o.playerPath = this.playerPath() !== null ? this.playerPath().unpack() : null;
    _o.sound = this.sound();
    _o.play = this.play();
    _o.reset = this.reset();
    _o.loop = this.loop();
    _o.volume = this.volume();
    _o.rate = this.rate();
    _o.pitch = this.pitch();
    _o.pan = this.pan();
    _o.rawData = this.rawData() !== null ? this.rawData().unpack() : null;
    _o.format = this.format() !== null ? this.format().unpack() : null;
    _o.type = this.type();
  }
};
var SoundSettingsFT = class {
  constructor(playerPath = null, sound = BigInt("0"), play = false, reset = false, loop = false, volume = 0, rate = 0, pitch = 0, pan = 0, rawData = null, format = null, type = 0 /* SOUND_RESOURCE */) {
    this.playerPath = playerPath;
    this.sound = sound;
    this.play = play;
    this.reset = reset;
    this.loop = loop;
    this.volume = volume;
    this.rate = rate;
    this.pitch = pitch;
    this.pan = pan;
    this.rawData = rawData;
    this.format = format;
    this.type = type;
  }
  pack(builder) {
    const playerPath = this.playerPath !== null ? this.playerPath.pack(builder) : 0;
    const rawData = this.rawData !== null ? this.rawData.pack(builder) : 0;
    const format = this.format !== null ? this.format.pack(builder) : 0;
    SoundSettingsF.startSoundSettingsF(builder);
    SoundSettingsF.addPlayerPath(builder, playerPath);
    SoundSettingsF.addSound(builder, this.sound);
    SoundSettingsF.addPlay(builder, this.play);
    SoundSettingsF.addReset(builder, this.reset);
    SoundSettingsF.addLoop(builder, this.loop);
    SoundSettingsF.addVolume(builder, this.volume);
    SoundSettingsF.addRate(builder, this.rate);
    SoundSettingsF.addPitch(builder, this.pitch);
    SoundSettingsF.addPan(builder, this.pan);
    SoundSettingsF.addRawData(builder, rawData);
    SoundSettingsF.addFormat(builder, format);
    SoundSettingsF.addType(builder, this.type);
    return SoundSettingsF.endSoundSettingsF(builder);
  }
};

// src/gen/diamond/engine/playing-sounds-f.ts
var PlayingSoundsF = class _PlayingSoundsF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsPlayingSoundsF(bb, obj) {
    return (obj || new _PlayingSoundsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsPlayingSoundsF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _PlayingSoundsF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  settings(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new SoundSettingsF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  settingsLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startPlayingSoundsF(builder) {
    builder.startObject(1);
  }
  static addSettings(builder, settingsOffset) {
    builder.addFieldOffset(0, settingsOffset, 0);
  }
  static createSettingsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startSettingsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endPlayingSoundsF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createPlayingSoundsF(builder, settingsOffset) {
    _PlayingSoundsF.startPlayingSoundsF(builder);
    _PlayingSoundsF.addSettings(builder, settingsOffset);
    return _PlayingSoundsF.endPlayingSoundsF(builder);
  }
  unpack() {
    return new PlayingSoundsFT(
      this.bb.createObjList(this.settings.bind(this), this.settingsLength())
    );
  }
  unpackTo(_o) {
    _o.settings = this.bb.createObjList(this.settings.bind(this), this.settingsLength());
  }
};
var PlayingSoundsFT = class {
  constructor(settings = []) {
    this.settings = settings;
  }
  pack(builder) {
    const settings = PlayingSoundsF.createSettingsVector(builder, builder.createObjectOffsetList(this.settings));
    return PlayingSoundsF.createPlayingSoundsF(
      builder,
      settings
    );
  }
};

// src/gen/diamond/engine/wire-get-sounds-response-f.ts
var WireGetSoundsResponseF = class _WireGetSoundsResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetSoundsResponseF(bb, obj) {
    return (obj || new _WireGetSoundsResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetSoundsResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetSoundsResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  sounds(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PlayingSoundsF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  haptics(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? (obj || new HapticSettingsF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  hapticsLength() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startWireGetSoundsResponseF(builder) {
    builder.startObject(2);
  }
  static addSounds(builder, soundsOffset) {
    builder.addFieldOffset(0, soundsOffset, 0);
  }
  static addHaptics(builder, hapticsOffset) {
    builder.addFieldOffset(1, hapticsOffset, 0);
  }
  static createHapticsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startHapticsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endWireGetSoundsResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetSoundsResponseF(builder, soundsOffset, hapticsOffset) {
    _WireGetSoundsResponseF.startWireGetSoundsResponseF(builder);
    _WireGetSoundsResponseF.addSounds(builder, soundsOffset);
    _WireGetSoundsResponseF.addHaptics(builder, hapticsOffset);
    return _WireGetSoundsResponseF.endWireGetSoundsResponseF(builder);
  }
  unpack() {
    return new WireGetSoundsResponseFT(
      this.sounds() !== null ? this.sounds().unpack() : null,
      this.bb.createObjList(this.haptics.bind(this), this.hapticsLength())
    );
  }
  unpackTo(_o) {
    _o.sounds = this.sounds() !== null ? this.sounds().unpack() : null;
    _o.haptics = this.bb.createObjList(this.haptics.bind(this), this.hapticsLength());
  }
};
var WireGetSoundsResponseFT = class {
  constructor(sounds = null, haptics = []) {
    this.sounds = sounds;
    this.haptics = haptics;
  }
  pack(builder) {
    const sounds = this.sounds !== null ? this.sounds.pack(builder) : 0;
    const haptics = WireGetSoundsResponseF.createHapticsVector(builder, builder.createObjectOffsetList(this.haptics));
    return WireGetSoundsResponseF.createWireGetSoundsResponseF(
      builder,
      sounds,
      haptics
    );
  }
};

// src/gen/diamond/engine/speech-synthesis-request-f.ts
var SpeechSynthesisRequestF = class _SpeechSynthesisRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsSpeechSynthesisRequestF(bb, obj) {
    return (obj || new _SpeechSynthesisRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsSpeechSynthesisRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _SpeechSynthesisRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  indexPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  text(optionalEncoding) {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.__string(this.bb_pos + offset, optionalEncoding) : null;
  }
  language() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? this.bb.readInt32(this.bb_pos + offset) : 0 /* Default */;
  }
  voice() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readInt32(this.bb_pos + offset) : 0;
  }
  play() {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  reset() {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  static startSpeechSynthesisRequestF(builder) {
    builder.startObject(6);
  }
  static addIndexPath(builder, indexPathOffset) {
    builder.addFieldOffset(0, indexPathOffset, 0);
  }
  static addText(builder, textOffset) {
    builder.addFieldOffset(1, textOffset, 0);
  }
  static addLanguage(builder, language) {
    builder.addFieldInt32(2, language, 0 /* Default */);
  }
  static addVoice(builder, voice) {
    builder.addFieldInt32(3, voice, 0);
  }
  static addPlay(builder, play) {
    builder.addFieldInt8(4, +play, 0);
  }
  static addReset(builder, reset) {
    builder.addFieldInt8(5, +reset, 0);
  }
  static endSpeechSynthesisRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createSpeechSynthesisRequestF(builder, indexPathOffset, textOffset, language, voice, play, reset) {
    _SpeechSynthesisRequestF.startSpeechSynthesisRequestF(builder);
    _SpeechSynthesisRequestF.addIndexPath(builder, indexPathOffset);
    _SpeechSynthesisRequestF.addText(builder, textOffset);
    _SpeechSynthesisRequestF.addLanguage(builder, language);
    _SpeechSynthesisRequestF.addVoice(builder, voice);
    _SpeechSynthesisRequestF.addPlay(builder, play);
    _SpeechSynthesisRequestF.addReset(builder, reset);
    return _SpeechSynthesisRequestF.endSpeechSynthesisRequestF(builder);
  }
  unpack() {
    return new SpeechSynthesisRequestFT(
      this.indexPath() !== null ? this.indexPath().unpack() : null,
      this.text(),
      this.language(),
      this.voice(),
      this.play(),
      this.reset()
    );
  }
  unpackTo(_o) {
    _o.indexPath = this.indexPath() !== null ? this.indexPath().unpack() : null;
    _o.text = this.text();
    _o.language = this.language();
    _o.voice = this.voice();
    _o.play = this.play();
    _o.reset = this.reset();
  }
};
var SpeechSynthesisRequestFT = class {
  constructor(indexPath = null, text = null, language = 0 /* Default */, voice = 0, play = false, reset = false) {
    this.indexPath = indexPath;
    this.text = text;
    this.language = language;
    this.voice = voice;
    this.play = play;
    this.reset = reset;
  }
  pack(builder) {
    const indexPath = this.indexPath !== null ? this.indexPath.pack(builder) : 0;
    const text = this.text !== null ? builder.createString(this.text) : 0;
    return SpeechSynthesisRequestF.createSpeechSynthesisRequestF(
      builder,
      indexPath,
      text,
      this.language,
      this.voice,
      this.play,
      this.reset
    );
  }
};

// src/gen/diamond/engine/wire-get-speech-synthesis-info-response-f.ts
var WireGetSpeechSynthesisInfoResponseF = class _WireGetSpeechSynthesisInfoResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetSpeechSynthesisInfoResponseF(bb, obj) {
    return (obj || new _WireGetSpeechSynthesisInfoResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetSpeechSynthesisInfoResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetSpeechSynthesisInfoResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  speechSynthesisRequests(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new SpeechSynthesisRequestF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  speechSynthesisRequestsLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startWireGetSpeechSynthesisInfoResponseF(builder) {
    builder.startObject(1);
  }
  static addSpeechSynthesisRequests(builder, speechSynthesisRequestsOffset) {
    builder.addFieldOffset(0, speechSynthesisRequestsOffset, 0);
  }
  static createSpeechSynthesisRequestsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startSpeechSynthesisRequestsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endWireGetSpeechSynthesisInfoResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetSpeechSynthesisInfoResponseF(builder, speechSynthesisRequestsOffset) {
    _WireGetSpeechSynthesisInfoResponseF.startWireGetSpeechSynthesisInfoResponseF(builder);
    _WireGetSpeechSynthesisInfoResponseF.addSpeechSynthesisRequests(builder, speechSynthesisRequestsOffset);
    return _WireGetSpeechSynthesisInfoResponseF.endWireGetSpeechSynthesisInfoResponseF(builder);
  }
  unpack() {
    return new WireGetSpeechSynthesisInfoResponseFT(
      this.bb.createObjList(this.speechSynthesisRequests.bind(this), this.speechSynthesisRequestsLength())
    );
  }
  unpackTo(_o) {
    _o.speechSynthesisRequests = this.bb.createObjList(this.speechSynthesisRequests.bind(this), this.speechSynthesisRequestsLength());
  }
};
var WireGetSpeechSynthesisInfoResponseFT = class {
  constructor(speechSynthesisRequests = []) {
    this.speechSynthesisRequests = speechSynthesisRequests;
  }
  pack(builder) {
    const speechSynthesisRequests = WireGetSpeechSynthesisInfoResponseF.createSpeechSynthesisRequestsVector(builder, builder.createObjectOffsetList(this.speechSynthesisRequests));
    return WireGetSpeechSynthesisInfoResponseF.createWireGetSpeechSynthesisInfoResponseF(
      builder,
      speechSynthesisRequests
    );
  }
};

// src/gen/diamond/engine/world-tracking-request-f.ts
var WorldTrackingRequestF = class _WorldTrackingRequestF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWorldTrackingRequestF(bb, obj) {
    return (obj || new _WorldTrackingRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWorldTrackingRequestF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WorldTrackingRequestF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  indexPath(obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new PatchIndexPathF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  enabled() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  worldPoint(obj) {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? (obj || new FloatVec3F()).__init(this.bb_pos + offset, this.bb) : null;
  }
  captureImageRequestNum() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readInt64(this.bb_pos + offset) : BigInt("0");
  }
  static startWorldTrackingRequestF(builder) {
    builder.startObject(4);
  }
  static addIndexPath(builder, indexPathOffset) {
    builder.addFieldOffset(0, indexPathOffset, 0);
  }
  static addEnabled(builder, enabled) {
    builder.addFieldInt8(1, +enabled, 0);
  }
  static addWorldPoint(builder, worldPointOffset) {
    builder.addFieldStruct(2, worldPointOffset, 0);
  }
  static addCaptureImageRequestNum(builder, captureImageRequestNum) {
    builder.addFieldInt64(3, captureImageRequestNum, BigInt("0"));
  }
  static endWorldTrackingRequestF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new WorldTrackingRequestFT(
      this.indexPath() !== null ? this.indexPath().unpack() : null,
      this.enabled(),
      this.worldPoint() !== null ? this.worldPoint().unpack() : null,
      this.captureImageRequestNum()
    );
  }
  unpackTo(_o) {
    _o.indexPath = this.indexPath() !== null ? this.indexPath().unpack() : null;
    _o.enabled = this.enabled();
    _o.worldPoint = this.worldPoint() !== null ? this.worldPoint().unpack() : null;
    _o.captureImageRequestNum = this.captureImageRequestNum();
  }
};
var WorldTrackingRequestFT = class {
  constructor(indexPath = null, enabled = false, worldPoint = null, captureImageRequestNum = BigInt("0")) {
    this.indexPath = indexPath;
    this.enabled = enabled;
    this.worldPoint = worldPoint;
    this.captureImageRequestNum = captureImageRequestNum;
  }
  pack(builder) {
    const indexPath = this.indexPath !== null ? this.indexPath.pack(builder) : 0;
    WorldTrackingRequestF.startWorldTrackingRequestF(builder);
    WorldTrackingRequestF.addIndexPath(builder, indexPath);
    WorldTrackingRequestF.addEnabled(builder, this.enabled);
    WorldTrackingRequestF.addWorldPoint(builder, this.worldPoint !== null ? this.worldPoint.pack(builder) : 0);
    WorldTrackingRequestF.addCaptureImageRequestNum(builder, this.captureImageRequestNum);
    return WorldTrackingRequestF.endWorldTrackingRequestF(builder);
  }
};

// src/gen/diamond/engine/wire-get-world-tracking-info-response-f.ts
var WireGetWorldTrackingInfoResponseF = class _WireGetWorldTrackingInfoResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireGetWorldTrackingInfoResponseF(bb, obj) {
    return (obj || new _WireGetWorldTrackingInfoResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireGetWorldTrackingInfoResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireGetWorldTrackingInfoResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  worldTrackingRequests(index, obj) {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? (obj || new WorldTrackingRequestF()).__init(this.bb.__indirect(this.bb.__vector(this.bb_pos + offset) + index * 4), this.bb) : null;
  }
  worldTrackingRequestsLength() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.__vector_len(this.bb_pos + offset) : 0;
  }
  static startWireGetWorldTrackingInfoResponseF(builder) {
    builder.startObject(1);
  }
  static addWorldTrackingRequests(builder, worldTrackingRequestsOffset) {
    builder.addFieldOffset(0, worldTrackingRequestsOffset, 0);
  }
  static createWorldTrackingRequestsVector(builder, data) {
    builder.startVector(4, data.length, 4);
    for (let i = data.length - 1; i >= 0; i--) {
      builder.addOffset(data[i]);
    }
    return builder.endVector();
  }
  static startWorldTrackingRequestsVector(builder, numElems) {
    builder.startVector(4, numElems, 4);
  }
  static endWireGetWorldTrackingInfoResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireGetWorldTrackingInfoResponseF(builder, worldTrackingRequestsOffset) {
    _WireGetWorldTrackingInfoResponseF.startWireGetWorldTrackingInfoResponseF(builder);
    _WireGetWorldTrackingInfoResponseF.addWorldTrackingRequests(builder, worldTrackingRequestsOffset);
    return _WireGetWorldTrackingInfoResponseF.endWireGetWorldTrackingInfoResponseF(builder);
  }
  unpack() {
    return new WireGetWorldTrackingInfoResponseFT(
      this.bb.createObjList(this.worldTrackingRequests.bind(this), this.worldTrackingRequestsLength())
    );
  }
  unpackTo(_o) {
    _o.worldTrackingRequests = this.bb.createObjList(this.worldTrackingRequests.bind(this), this.worldTrackingRequestsLength());
  }
};
var WireGetWorldTrackingInfoResponseFT = class {
  constructor(worldTrackingRequests = []) {
    this.worldTrackingRequests = worldTrackingRequests;
  }
  pack(builder) {
    const worldTrackingRequests = WireGetWorldTrackingInfoResponseF.createWorldTrackingRequestsVector(builder, builder.createObjectOffsetList(this.worldTrackingRequests));
    return WireGetWorldTrackingInfoResponseF.createWireGetWorldTrackingInfoResponseF(
      builder,
      worldTrackingRequests
    );
  }
};

// src/gen/diamond/engine/wire-put-resource-response-f.ts
var WirePutResourceResponseF = class _WirePutResourceResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWirePutResourceResponseF(bb, obj) {
    return (obj || new _WirePutResourceResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWirePutResourceResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WirePutResourceResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  needsData() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  static startWirePutResourceResponseF(builder) {
    builder.startObject(1);
  }
  static addNeedsData(builder, needsData) {
    builder.addFieldInt8(0, +needsData, 0);
  }
  static endWirePutResourceResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWirePutResourceResponseF(builder, needsData) {
    _WirePutResourceResponseF.startWirePutResourceResponseF(builder);
    _WirePutResourceResponseF.addNeedsData(builder, needsData);
    return _WirePutResourceResponseF.endWirePutResourceResponseF(builder);
  }
  unpack() {
    return new WirePutResourceResponseFT(
      this.needsData()
    );
  }
  unpackTo(_o) {
    _o.needsData = this.needsData();
  }
};
var WirePutResourceResponseFT = class {
  constructor(needsData = false) {
    this.needsData = needsData;
  }
  pack(builder) {
    return WirePutResourceResponseF.createWirePutResourceResponseF(
      builder,
      this.needsData
    );
  }
};

// src/gen/diamond/engine/wire-renderer-set-touches-response-f.ts
var WireRendererSetTouchesResponseF = class _WireRendererSetTouchesResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireRendererSetTouchesResponseF(bb, obj) {
    return (obj || new _WireRendererSetTouchesResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireRendererSetTouchesResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireRendererSetTouchesResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireRendererSetTouchesResponseF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireRendererSetTouchesResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireRendererSetTouchesResponseF(builder, o_) {
    _WireRendererSetTouchesResponseF.startWireRendererSetTouchesResponseF(builder);
    _WireRendererSetTouchesResponseF.addO_(builder, o_);
    return _WireRendererSetTouchesResponseF.endWireRendererSetTouchesResponseF(builder);
  }
  unpack() {
    return new WireRendererSetTouchesResponseFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireRendererSetTouchesResponseFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireRendererSetTouchesResponseF.createWireRendererSetTouchesResponseF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/wire-step-response-f.ts
var WireStepResponseF = class _WireStepResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireStepResponseF(bb, obj) {
    return (obj || new _WireStepResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireStepResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireStepResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  o_() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0;
  }
  static startWireStepResponseF(builder) {
    builder.startObject(1);
  }
  static addO_(builder, o_) {
    builder.addFieldInt8(0, o_, 0);
  }
  static endWireStepResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  static createWireStepResponseF(builder, o_) {
    _WireStepResponseF.startWireStepResponseF(builder);
    _WireStepResponseF.addO_(builder, o_);
    return _WireStepResponseF.endWireStepResponseF(builder);
  }
  unpack() {
    return new WireStepResponseFT(
      this.o_()
    );
  }
  unpackTo(_o) {
    _o.o_ = this.o_();
  }
};
var WireStepResponseFT = class {
  constructor(o_ = 0) {
    this.o_ = o_;
  }
  pack(builder) {
    return WireStepResponseF.createWireStepResponseF(
      builder,
      this.o_
    );
  }
};

// src/gen/diamond/engine/wire-renderer-response-f.ts
var WireRendererResponseF = class _WireRendererResponseF {
  bb = null;
  bb_pos = 0;
  __init(i, bb) {
    this.bb_pos = i;
    this.bb = bb;
    return this;
  }
  static getRootAsWireRendererResponseF(bb, obj) {
    return (obj || new _WireRendererResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  static getSizePrefixedRootAsWireRendererResponseF(bb, obj) {
    bb.setPosition(bb.position() + SIZE_PREFIX_LENGTH);
    return (obj || new _WireRendererResponseF()).__init(bb.readInt32(bb.position()) + bb.position(), bb);
  }
  requestId() {
    const offset = this.bb.__offset(this.bb_pos, 4);
    return offset ? this.bb.readUint64(this.bb_pos + offset) : BigInt("0");
  }
  requestType() {
    const offset = this.bb.__offset(this.bb_pos, 6);
    return offset ? this.bb.readUint8(this.bb_pos + offset) : 0 /* UNKNOWN */;
  }
  isPrimary() {
    const offset = this.bb.__offset(this.bb_pos, 8);
    return offset ? !!this.bb.readInt8(this.bb_pos + offset) : false;
  }
  currentTime() {
    const offset = this.bb.__offset(this.bb_pos, 10);
    return offset ? this.bb.readFloat64(this.bb_pos + offset) : 0;
  }
  performanceMeasurements(obj) {
    const offset = this.bb.__offset(this.bb_pos, 12);
    return offset ? (obj || new MapStringFloat()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getLayersResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 14);
    return offset ? (obj || new WireGetLayersResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getSoundsResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 16);
    return offset ? (obj || new WireGetSoundsResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getMediaCapturesResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 18);
    return offset ? (obj || new WireGetMediaCapturesResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getResourceResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 20);
    return offset ? (obj || new WireGetResourceResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  putResourceResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 22);
    return offset ? (obj || new WirePutResourceResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  stepResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 24);
    return offset ? (obj || new WireStepResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  setTouchesResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 26);
    return offset ? (obj || new WireRendererSetTouchesResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getConfigResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 28);
    return offset ? (obj || new WireGetConfigResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  observeExecutionResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 30);
    return offset ? (obj || new WireEvaluatorObserveExecutionResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getGpssettingsResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 32);
    return offset ? (obj || new WireGetGPSSettingsResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getMotionDataInfoResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 34);
    return offset ? (obj || new WireGetMotionDataInfoResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getMouseCursorResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 36);
    return offset ? (obj || new WireGetMouseCursorResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getOpenUrlresponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 40);
    return offset ? (obj || new WireGetOpenURLResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getDataChannelResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 44);
    return offset ? (obj || new WireGetDataChannelInfoResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getBluetoothResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 46);
    return offset ? (obj || new WireGetBluetoothInfoResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getSpeechSynthesisResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 48);
    return offset ? (obj || new WireGetSpeechSynthesisInfoResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  getWorldTrackingResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 50);
    return offset ? (obj || new WireGetWorldTrackingInfoResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  snapshotExecutionResponse(obj) {
    const offset = this.bb.__offset(this.bb_pos, 52);
    return offset ? (obj || new WireEvaluatorSnapshotExecutionResponseF()).__init(this.bb.__indirect(this.bb_pos + offset), this.bb) : null;
  }
  static startWireRendererResponseF(builder) {
    builder.startObject(25);
  }
  static addRequestId(builder, requestId) {
    builder.addFieldInt64(0, requestId, BigInt("0"));
  }
  static addRequestType(builder, requestType) {
    builder.addFieldInt8(1, requestType, 0 /* UNKNOWN */);
  }
  static addIsPrimary(builder, isPrimary) {
    builder.addFieldInt8(2, +isPrimary, 0);
  }
  static addCurrentTime(builder, currentTime) {
    builder.addFieldFloat64(3, currentTime, 0);
  }
  static addPerformanceMeasurements(builder, performanceMeasurementsOffset) {
    builder.addFieldOffset(4, performanceMeasurementsOffset, 0);
  }
  static addGetLayersResponse(builder, getLayersResponseOffset) {
    builder.addFieldOffset(5, getLayersResponseOffset, 0);
  }
  static addGetSoundsResponse(builder, getSoundsResponseOffset) {
    builder.addFieldOffset(6, getSoundsResponseOffset, 0);
  }
  static addGetMediaCapturesResponse(builder, getMediaCapturesResponseOffset) {
    builder.addFieldOffset(7, getMediaCapturesResponseOffset, 0);
  }
  static addGetResourceResponse(builder, getResourceResponseOffset) {
    builder.addFieldOffset(8, getResourceResponseOffset, 0);
  }
  static addPutResourceResponse(builder, putResourceResponseOffset) {
    builder.addFieldOffset(9, putResourceResponseOffset, 0);
  }
  static addStepResponse(builder, stepResponseOffset) {
    builder.addFieldOffset(10, stepResponseOffset, 0);
  }
  static addSetTouchesResponse(builder, setTouchesResponseOffset) {
    builder.addFieldOffset(11, setTouchesResponseOffset, 0);
  }
  static addGetConfigResponse(builder, getConfigResponseOffset) {
    builder.addFieldOffset(12, getConfigResponseOffset, 0);
  }
  static addObserveExecutionResponse(builder, observeExecutionResponseOffset) {
    builder.addFieldOffset(13, observeExecutionResponseOffset, 0);
  }
  static addGetGpssettingsResponse(builder, getGpssettingsResponseOffset) {
    builder.addFieldOffset(14, getGpssettingsResponseOffset, 0);
  }
  static addGetMotionDataInfoResponse(builder, getMotionDataInfoResponseOffset) {
    builder.addFieldOffset(15, getMotionDataInfoResponseOffset, 0);
  }
  static addGetMouseCursorResponse(builder, getMouseCursorResponseOffset) {
    builder.addFieldOffset(16, getMouseCursorResponseOffset, 0);
  }
  static addGetOpenUrlresponse(builder, getOpenUrlresponseOffset) {
    builder.addFieldOffset(18, getOpenUrlresponseOffset, 0);
  }
  static addGetDataChannelResponse(builder, getDataChannelResponseOffset) {
    builder.addFieldOffset(20, getDataChannelResponseOffset, 0);
  }
  static addGetBluetoothResponse(builder, getBluetoothResponseOffset) {
    builder.addFieldOffset(21, getBluetoothResponseOffset, 0);
  }
  static addGetSpeechSynthesisResponse(builder, getSpeechSynthesisResponseOffset) {
    builder.addFieldOffset(22, getSpeechSynthesisResponseOffset, 0);
  }
  static addGetWorldTrackingResponse(builder, getWorldTrackingResponseOffset) {
    builder.addFieldOffset(23, getWorldTrackingResponseOffset, 0);
  }
  static addSnapshotExecutionResponse(builder, snapshotExecutionResponseOffset) {
    builder.addFieldOffset(24, snapshotExecutionResponseOffset, 0);
  }
  static endWireRendererResponseF(builder) {
    const offset = builder.endObject();
    return offset;
  }
  unpack() {
    return new WireRendererResponseFT(
      this.requestId(),
      this.requestType(),
      this.isPrimary(),
      this.currentTime(),
      this.performanceMeasurements() !== null ? this.performanceMeasurements().unpack() : null,
      this.getLayersResponse() !== null ? this.getLayersResponse().unpack() : null,
      this.getSoundsResponse() !== null ? this.getSoundsResponse().unpack() : null,
      this.getMediaCapturesResponse() !== null ? this.getMediaCapturesResponse().unpack() : null,
      this.getResourceResponse() !== null ? this.getResourceResponse().unpack() : null,
      this.putResourceResponse() !== null ? this.putResourceResponse().unpack() : null,
      this.stepResponse() !== null ? this.stepResponse().unpack() : null,
      this.setTouchesResponse() !== null ? this.setTouchesResponse().unpack() : null,
      this.getConfigResponse() !== null ? this.getConfigResponse().unpack() : null,
      this.observeExecutionResponse() !== null ? this.observeExecutionResponse().unpack() : null,
      this.getGpssettingsResponse() !== null ? this.getGpssettingsResponse().unpack() : null,
      this.getMotionDataInfoResponse() !== null ? this.getMotionDataInfoResponse().unpack() : null,
      this.getMouseCursorResponse() !== null ? this.getMouseCursorResponse().unpack() : null,
      this.getOpenUrlresponse() !== null ? this.getOpenUrlresponse().unpack() : null,
      this.getDataChannelResponse() !== null ? this.getDataChannelResponse().unpack() : null,
      this.getBluetoothResponse() !== null ? this.getBluetoothResponse().unpack() : null,
      this.getSpeechSynthesisResponse() !== null ? this.getSpeechSynthesisResponse().unpack() : null,
      this.getWorldTrackingResponse() !== null ? this.getWorldTrackingResponse().unpack() : null,
      this.snapshotExecutionResponse() !== null ? this.snapshotExecutionResponse().unpack() : null
    );
  }
  unpackTo(_o) {
    _o.requestId = this.requestId();
    _o.requestType = this.requestType();
    _o.isPrimary = this.isPrimary();
    _o.currentTime = this.currentTime();
    _o.performanceMeasurements = this.performanceMeasurements() !== null ? this.performanceMeasurements().unpack() : null;
    _o.getLayersResponse = this.getLayersResponse() !== null ? this.getLayersResponse().unpack() : null;
    _o.getSoundsResponse = this.getSoundsResponse() !== null ? this.getSoundsResponse().unpack() : null;
    _o.getMediaCapturesResponse = this.getMediaCapturesResponse() !== null ? this.getMediaCapturesResponse().unpack() : null;
    _o.getResourceResponse = this.getResourceResponse() !== null ? this.getResourceResponse().unpack() : null;
    _o.putResourceResponse = this.putResourceResponse() !== null ? this.putResourceResponse().unpack() : null;
    _o.stepResponse = this.stepResponse() !== null ? this.stepResponse().unpack() : null;
    _o.setTouchesResponse = this.setTouchesResponse() !== null ? this.setTouchesResponse().unpack() : null;
    _o.getConfigResponse = this.getConfigResponse() !== null ? this.getConfigResponse().unpack() : null;
    _o.observeExecutionResponse = this.observeExecutionResponse() !== null ? this.observeExecutionResponse().unpack() : null;
    _o.getGpssettingsResponse = this.getGpssettingsResponse() !== null ? this.getGpssettingsResponse().unpack() : null;
    _o.getMotionDataInfoResponse = this.getMotionDataInfoResponse() !== null ? this.getMotionDataInfoResponse().unpack() : null;
    _o.getMouseCursorResponse = this.getMouseCursorResponse() !== null ? this.getMouseCursorResponse().unpack() : null;
    _o.getOpenUrlresponse = this.getOpenUrlresponse() !== null ? this.getOpenUrlresponse().unpack() : null;
    _o.getDataChannelResponse = this.getDataChannelResponse() !== null ? this.getDataChannelResponse().unpack() : null;
    _o.getBluetoothResponse = this.getBluetoothResponse() !== null ? this.getBluetoothResponse().unpack() : null;
    _o.getSpeechSynthesisResponse = this.getSpeechSynthesisResponse() !== null ? this.getSpeechSynthesisResponse().unpack() : null;
    _o.getWorldTrackingResponse = this.getWorldTrackingResponse() !== null ? this.getWorldTrackingResponse().unpack() : null;
    _o.snapshotExecutionResponse = this.snapshotExecutionResponse() !== null ? this.snapshotExecutionResponse().unpack() : null;
  }
};
var WireRendererResponseFT = class {
  constructor(requestId = BigInt("0"), requestType = 0 /* UNKNOWN */, isPrimary = false, currentTime = 0, performanceMeasurements = null, getLayersResponse = null, getSoundsResponse = null, getMediaCapturesResponse = null, getResourceResponse = null, putResourceResponse = null, stepResponse = null, setTouchesResponse = null, getConfigResponse = null, observeExecutionResponse = null, getGpssettingsResponse = null, getMotionDataInfoResponse = null, getMouseCursorResponse = null, getOpenUrlresponse = null, getDataChannelResponse = null, getBluetoothResponse = null, getSpeechSynthesisResponse = null, getWorldTrackingResponse = null, snapshotExecutionResponse = null) {
    this.requestId = requestId;
    this.requestType = requestType;
    this.isPrimary = isPrimary;
    this.currentTime = currentTime;
    this.performanceMeasurements = performanceMeasurements;
    this.getLayersResponse = getLayersResponse;
    this.getSoundsResponse = getSoundsResponse;
    this.getMediaCapturesResponse = getMediaCapturesResponse;
    this.getResourceResponse = getResourceResponse;
    this.putResourceResponse = putResourceResponse;
    this.stepResponse = stepResponse;
    this.setTouchesResponse = setTouchesResponse;
    this.getConfigResponse = getConfigResponse;
    this.observeExecutionResponse = observeExecutionResponse;
    this.getGpssettingsResponse = getGpssettingsResponse;
    this.getMotionDataInfoResponse = getMotionDataInfoResponse;
    this.getMouseCursorResponse = getMouseCursorResponse;
    this.getOpenUrlresponse = getOpenUrlresponse;
    this.getDataChannelResponse = getDataChannelResponse;
    this.getBluetoothResponse = getBluetoothResponse;
    this.getSpeechSynthesisResponse = getSpeechSynthesisResponse;
    this.getWorldTrackingResponse = getWorldTrackingResponse;
    this.snapshotExecutionResponse = snapshotExecutionResponse;
  }
  pack(builder) {
    const performanceMeasurements = this.performanceMeasurements !== null ? this.performanceMeasurements.pack(builder) : 0;
    const getLayersResponse = this.getLayersResponse !== null ? this.getLayersResponse.pack(builder) : 0;
    const getSoundsResponse = this.getSoundsResponse !== null ? this.getSoundsResponse.pack(builder) : 0;
    const getMediaCapturesResponse = this.getMediaCapturesResponse !== null ? this.getMediaCapturesResponse.pack(builder) : 0;
    const getResourceResponse = this.getResourceResponse !== null ? this.getResourceResponse.pack(builder) : 0;
    const putResourceResponse = this.putResourceResponse !== null ? this.putResourceResponse.pack(builder) : 0;
    const stepResponse = this.stepResponse !== null ? this.stepResponse.pack(builder) : 0;
    const setTouchesResponse = this.setTouchesResponse !== null ? this.setTouchesResponse.pack(builder) : 0;
    const getConfigResponse = this.getConfigResponse !== null ? this.getConfigResponse.pack(builder) : 0;
    const observeExecutionResponse = this.observeExecutionResponse !== null ? this.observeExecutionResponse.pack(builder) : 0;
    const getGpssettingsResponse = this.getGpssettingsResponse !== null ? this.getGpssettingsResponse.pack(builder) : 0;
    const getMotionDataInfoResponse = this.getMotionDataInfoResponse !== null ? this.getMotionDataInfoResponse.pack(builder) : 0;
    const getMouseCursorResponse = this.getMouseCursorResponse !== null ? this.getMouseCursorResponse.pack(builder) : 0;
    const getOpenUrlresponse = this.getOpenUrlresponse !== null ? this.getOpenUrlresponse.pack(builder) : 0;
    const getDataChannelResponse = this.getDataChannelResponse !== null ? this.getDataChannelResponse.pack(builder) : 0;
    const getBluetoothResponse = this.getBluetoothResponse !== null ? this.getBluetoothResponse.pack(builder) : 0;
    const getSpeechSynthesisResponse = this.getSpeechSynthesisResponse !== null ? this.getSpeechSynthesisResponse.pack(builder) : 0;
    const getWorldTrackingResponse = this.getWorldTrackingResponse !== null ? this.getWorldTrackingResponse.pack(builder) : 0;
    const snapshotExecutionResponse = this.snapshotExecutionResponse !== null ? this.snapshotExecutionResponse.pack(builder) : 0;
    WireRendererResponseF.startWireRendererResponseF(builder);
    WireRendererResponseF.addRequestId(builder, this.requestId);
    WireRendererResponseF.addRequestType(builder, this.requestType);
    WireRendererResponseF.addIsPrimary(builder, this.isPrimary);
    WireRendererResponseF.addCurrentTime(builder, this.currentTime);
    WireRendererResponseF.addPerformanceMeasurements(builder, performanceMeasurements);
    WireRendererResponseF.addGetLayersResponse(builder, getLayersResponse);
    WireRendererResponseF.addGetSoundsResponse(builder, getSoundsResponse);
    WireRendererResponseF.addGetMediaCapturesResponse(builder, getMediaCapturesResponse);
    WireRendererResponseF.addGetResourceResponse(builder, getResourceResponse);
    WireRendererResponseF.addPutResourceResponse(builder, putResourceResponse);
    WireRendererResponseF.addStepResponse(builder, stepResponse);
    WireRendererResponseF.addSetTouchesResponse(builder, setTouchesResponse);
    WireRendererResponseF.addGetConfigResponse(builder, getConfigResponse);
    WireRendererResponseF.addObserveExecutionResponse(builder, observeExecutionResponse);
    WireRendererResponseF.addGetGpssettingsResponse(builder, getGpssettingsResponse);
    WireRendererResponseF.addGetMotionDataInfoResponse(builder, getMotionDataInfoResponse);
    WireRendererResponseF.addGetMouseCursorResponse(builder, getMouseCursorResponse);
    WireRendererResponseF.addGetOpenUrlresponse(builder, getOpenUrlresponse);
    WireRendererResponseF.addGetDataChannelResponse(builder, getDataChannelResponse);
    WireRendererResponseF.addGetBluetoothResponse(builder, getBluetoothResponse);
    WireRendererResponseF.addGetSpeechSynthesisResponse(builder, getSpeechSynthesisResponse);
    WireRendererResponseF.addGetWorldTrackingResponse(builder, getWorldTrackingResponse);
    WireRendererResponseF.addSnapshotExecutionResponse(builder, snapshotExecutionResponse);
    return WireRendererResponseF.endWireRendererResponseF(builder);
  }
};

// src/engine.js
var Engine = class _Engine {
  /** @param createModule the Emscripten factory (engine/origami.js default export) */
  static async create(createModule, host) {
    const e = new _Engine();
    e.host = host;
    e.textCache = /* @__PURE__ */ new Map();
    e.m = await createModule({
      host: {
        measureText: (bytes, w, h) => {
          let key = w + "|";
          for (let i = 0; i < bytes.length; i += 4096) {
            key += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
          }
          let result = e.textCache.get(key);
          if (!result) {
            const settings = TextSettingsF.getRootAsTextSettingsF(new ByteBuffer(bytes.slice())).unpack();
            result = host.measureText(settings, w, h);
            if (e.textCache.size > 5e3) e.textCache.clear();
            e.textCache.set(key, result);
          }
          return result;
        }
      },
      print: (s) => console.log("[engine]", s),
      printErr: (s) => console.warn("[engine]", s)
    });
    e.builder = new Builder(4096);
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
    const rmrf = (path) => {
      let st;
      try {
        st = FS.stat(path);
      } catch {
        return;
      }
      if (FS.isDir(st.mode)) {
        for (const n of FS.readdir(path)) if (n !== "." && n !== "..") rmrf(path + "/" + n);
        FS.rmdir(path);
      } else {
        FS.unlink(path);
      }
    };
    rmrf("/doc");
    FS.mkdir("/doc");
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
    m._free(a);
    m._free(b);
    m._free(c);
    try {
      FS.unlink(file);
    } catch {
    }
    return result;
  }
  setConfig(key, value) {
    const k = this._str(key), v = this._str(JSON.stringify(value));
    const ok = this.m._og_set_config(k, v);
    this.m._free(k);
    this.m._free(v);
    return !!ok;
  }
  restart() {
    this.m._og_restart();
  }
  pump() {
    this.m._og_pump();
  }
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
    const bb = new ByteBuffer(m.HEAPU8.subarray(out, out + size));
    return WireRendererResponseF.getRootAsWireRendererResponseF(bb);
  }
  _req(type, time) {
    const r = new WireRendererRequestFT();
    r.requestType = type;
    r.currentTime = time ?? 0;
    return r;
  }
  sendInput(input, time) {
    const r = this._req(7 /* UPDATE_CLIENT_STATE */, time);
    r.updateInputRequest = input;
    this.request(r);
  }
  step(time) {
    const r = this._req(8 /* STEP_FRAME */, time);
    r.stepRequest = new WireStepRequestFT();
    this.request(r);
  }
  /** Returns WireGetLayersResponseF (accessor) for layers changed since lastRenderedFrame. */
  getLayers(time, lastRenderedFrame) {
    const r = this._req(1 /* GET_LAYERS */, time);
    r.getLayersRequest = new WireGetLayersRequestFT(time, true, BigInt(lastRenderedFrame));
    const res = this.request(r);
    return res && res.getLayersResponse();
  }
  getSounds(time) {
    const r = this._req(2 /* GET_SOUNDS */, time);
    r.getSoundsRequest = new WireGetSoundsRequestFT();
    const res = this.request(r);
    return res && res.getSoundsResponse();
  }
  getMouseCursor(time) {
    const r = this._req(14 /* GET_MOUSE_CURSOR */, time);
    r.getMouseCursorRequest = new WireGetMouseCursorRequestFT();
    const res = this.request(r);
    return res && res.getMouseCursorResponse();
  }
  getOpenURL(time) {
    const r = this._req(16 /* OPEN_URL */, time);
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
    return TouchF.getRootAsTouchF(new ByteBuffer(bytes)).unpack();
  }
  touchEnd(identifier) {
    this.m._og_touch_end(identifier);
  }
  /** The frame at which the layer hierarchy last changed. */
  hierarchyFrame() {
    return this.m._og_hierarchy_frame();
  }
  /** The full layer hierarchy (RenderLayerHierarchyFT). */
  hierarchy() {
    const m = this.m;
    const out = m._og_hierarchy();
    if (!out) return null;
    const bytes = m.HEAPU8.subarray(out, out + m._og_result_size());
    return RenderLayerHierarchyF.getRootAsRenderLayerHierarchyF(new ByteBuffer(bytes)).unpack();
  }
  /**
   * SVG path data of a layer's outline (see og_layer_outline): its shape path
   * stretched to w x h, or its rounded rectangle/ellipse inset by `adjustment`.
   */
  layerOutline(layerPath, w, h, adjustment = 0, minRadius = 0) {
    const m = this.m;
    const b = this.pathBuilder || (this.pathBuilder = new Builder(256));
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
    const r = this._req(4 /* GET_RESOURCE */, 0);
    r.getResourceRequest = new WireGetResourceRequestFT(BigInt(id), true, BigInt(0), BigInt(0));
    const res = this.request(r);
    return res && res.getResourceResponse();
  }
};

// src/player.js
var DEVICES = {
  "AppleThunderbolt": [2560, 1440, 2, "computer"],
  "AppleWatch-38mm": [136, 170, 2, "watch"],
  "AppleWatch-42mm": [156, 195, 2, "watch"],
  "DellUltraSharpHD": [2560, 1440, 2, "computer"],
  "DellXPS15": [1920, 1080, 2, "computer"],
  "GalaxyNote5": [360, 640, 2, "phone"],
  "GalaxySDuos": [480, 800, 1, "phone"],
  "GalaxyY": [320, 427, 0.75, "phone"],
  "GooglePixel": [411, 731, 2.625, "phone"],
  "GooglePixelXL": [411.4859, 822.85718, 3.5, "phone"],
  "MacBookPro-15": [1440, 900, 2, "computer"],
  "MotoE": [360, 640, 1.5, "phone"],
  "MotoG": [360, 640, 2, "phone"],
  "Nexus5-3x": [360, 640, 3, "phone"],
  "Nexus5x": [411, 731, 2.57, "phone"],
  "Nexus9": [1024, 768, 2, "tablet"],
  "SamsungGalaxyS8": [360, 740, 4, "phone"],
  "SonyTV": [1280, 720, 1, "tv"],
  "SonySmartWatch": [213, 213, 1.5, "watch"],
  "MacWindow": [1440, 900, 2, "window"],
  "iPad": [1024, 768, 2, "tablet"],
  "iPadPro": [1366, 1024, 2, "tablet"],
  "iPhone6": [375, 667, 2, "phone"],
  "iPhone6Plus": [414, 736, 3, "phone"],
  "iPhone5": [320, 568, 2, "phone"],
  "iPhoneX": [375, 812, 3, "phone"],
  "iPhoneXS": [375, 812, 3, "phone"],
  "iPhoneXS Max": [414, 896, 2, "phone"],
  "iPhoneXR": [414, 896, 2, "phone"],
  "iPhone12Pro": [390, 844, 3, "phone"],
  "iPhone13": [390, 844, 3, "phone"],
  "iPhone13Pro": [390, 844, 3, "phone"],
  "iPhone13ProMax": [428, 926, 3, "phone"],
  "iPhone13Mini": [375, 812, 2.88, "phone"]
};
function deviceFromEditorData(editorData) {
  const ed = editorData || {};
  const key = typeof ed.selectedDevice === "string" && ed.selectedDevice ? ed.selectedDevice : "iPhone6";
  const known = DEVICES[key];
  let [width, height] = Array.isArray(ed.selectedScreenSize) ? ed.selectedScreenSize.map(Number) : [0, 0];
  if (!(width > 0 && height > 0)) [width, height] = known || DEVICES.iPhone6;
  const scale = Number(ed.selectedScreenScale) > 0 ? Number(ed.selectedScreenScale) : known ? known[2] : 2;
  const type = typeof ed.selectedType === "string" && ed.selectedType ? ed.selectedType : known ? known[3] : "phone";
  return { key, width, height, scale, type };
}
var KEYS = {
  ArrowUp: "\uF700",
  ArrowDown: "\uF701",
  ArrowLeft: "\uF702",
  ArrowRight: "\uF703",
  Enter: "\r",
  Tab: "	",
  Escape: "\x1B",
  Backspace: "\x7F",
  Delete: "\uF728"
};
var MOUSE_ID = 1;
var Player = class _Player {
  /** @param stage the element the prototype's screen is drawn in (sized in points) */
  static async create(createModule, stage) {
    const p = new _Player();
    p.stage = stage;
    p.engine = await Engine.create(createModule, { measureText });
    p.renderer = new Renderer(p.engine, stage);
    p.loaded = false;
    p.paused = false;
    p.scale = 1;
    p.pointers = /* @__PURE__ */ new Map();
    p.keys = /* @__PURE__ */ new Set();
    p.hover = null;
    p.scroll = [0, 0];
    p.sounds = /* @__PURE__ */ new Map();
    p.muted = false;
    p.onFrame = null;
    p.onError = null;
    p._tick = p._tick.bind(p);
    p._listen();
    if (document.fonts && document.fonts.addEventListener) {
      document.fonts.addEventListener("loadingdone", () => {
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
    this.openedUrls = /* @__PURE__ */ new Set();
    this.paused = false;
    this.renderer.setPaused(false);
    result.device = this.device;
    return result;
  }
  _sendDevice() {
    const d = this.device;
    const size = [d.width, d.height];
    const landscape = d.width > d.height && (d.type === "phone" || d.type === "tablet");
    this.engine.setConfig("deviceInfo", {
      key: d.key,
      deviceIdentifier: d.key,
      displayName: d.key,
      screenSize: size,
      defaultScreenSize: size,
      defaultInterfaceOrientationScreenSize: size,
      safeArea: [0, 0, 0, 0],
      screenScale: d.scale,
      deviceCornerRadius: 0,
      defaultDeviceOrientation: landscape ? "LandscapeLeft" : "Portrait",
      viewerWindowNative: d.type === "window",
      mouseInput: d.type === "computer" || d.type === "window",
      platform: /^(iPhone|iPad|AppleWatch)/.test(d.key) ? "iOS" : /^Mac|^Apple/.test(d.key) ? "macOS" : "Android",
      type: d.type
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
  setPaused(paused) {
    this.paused = paused;
    this.renderer.setPaused(paused);
    for (const s of this.sounds.values()) {
      if (paused) {
        s.wasPlaying = !s.audio.paused;
        s.audio.pause();
      } else if (s.wasPlaying) s.audio.play().catch(() => {
      });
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
    if (now - this.lastTick < 1e3 / 60 - 3) return;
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
    const time = now / 1e3;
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
    el.addEventListener("pointerdown", (ev) => {
      if (!this.loaded) return;
      ev.preventDefault();
      el.focus({ preventScroll: true });
      try {
        el.setPointerCapture(ev.pointerId);
      } catch {
      }
      const [x, y] = this._point(ev);
      const mouse = ev.pointerType === "mouse";
      this.pointers.set(ev.pointerId, {
        id: mouse ? MOUSE_ID : ev.pointerId + 16,
        x,
        y,
        began: true,
        ended: false,
        sent: false,
        button: mouse ? ev.button === 2 ? 2 : ev.button === 1 ? 3 : 1 : 0,
        force: ev.pressure > 0 && ev.pointerType !== "mouse" ? ev.pressure : mouse ? 0 : 1
      });
    });
    el.addEventListener("pointermove", (ev) => {
      const [x, y] = this._point(ev);
      const p = this.pointers.get(ev.pointerId);
      if (p && !p.ended) {
        p.x = x;
        p.y = y;
      }
      if (ev.pointerType === "mouse") this.hover = { x, y };
    });
    const end = (ev) => {
      const p = this.pointers.get(ev.pointerId);
      if (p) p.ended = true;
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("pointerleave", (ev) => {
      if (ev.pointerType === "mouse") this.hover = null;
    });
    el.addEventListener("contextmenu", (ev) => ev.preventDefault());
    el.addEventListener("dragstart", (ev) => ev.preventDefault());
    el.addEventListener("wheel", (ev) => {
      if (!this.loaded) return;
      ev.preventDefault();
      const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
      this.scroll[0] -= ev.deltaX * unit;
      this.scroll[1] -= ev.deltaY * unit;
    }, { passive: false });
    el.addEventListener("keydown", (ev) => {
      if (!this.loaded || ev.metaKey || ev.ctrlKey) return;
      const key = KEYS[ev.key] || (ev.key.length === 1 ? ev.key : null);
      if (!key) return;
      ev.preventDefault();
      this.keys.add(key);
    });
    el.addEventListener("keyup", (ev) => {
      const key = KEYS[ev.key] || (ev.key.length === 1 ? ev.key : null);
      if (!key) return;
      this.keys.delete(key);
      this.keys.delete(key.toLowerCase());
      this.keys.delete(key.toUpperCase());
    });
    el.addEventListener("blur", () => this.keys.clear());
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
        const position = new TouchFT2();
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
      input.timedAssetInfos = new MapPatchIndexPathTimedAssetInfoT(videos.map((v) => new PatchIndexPathTimedAssetInfoT(v.layerPath, new TimedAssetInfoFT(
        Number.isFinite(v.duration) ? new OptionalFloatT(true, v.duration) : null,
        new OptionalFloatT(true, v.currentTime),
        v.width ? new FloatVec2FT(v.width, v.height) : null
      ))));
    }
    return input;
  }
  // ---- sound ----
  _updateSounds(time) {
    const res = this.engine.getSounds(time);
    const playing = res && res.sounds();
    const count = playing ? playing.settingsLength() : 0;
    const seen = /* @__PURE__ */ new Set();
    for (let i = 0; i < count; i++) {
      const s = playing.settings(i).unpack();
      if (!s.sound || s.sound === 0n) continue;
      const key = (s.playerPath ? s.playerPath.path.map((p) => p.patchId + ":" + p.loopIndex).join("/") : "") + "|" + s.sound;
      seen.add(key);
      let entry = this.sounds.get(key);
      if (!entry) {
        const resource = this.renderer.resources.get(s.sound);
        if (!resource) continue;
        const audio = new Audio(resource.url);
        audio.preload = "auto";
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
        a.play().catch(() => {
        });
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
    const url = r && typeof r.url === "string" ? r.url : null;
    if (!url) return;
    this.urlAck = url;
    if (this.onOpenUrl) this.onOpenUrl(url);
  }
};

// src/main.js
var $ = (id) => document.getElementById(id);
var bar = $("bar");
var welcome = $("welcome");
var viewer = $("viewer");
var screen = $("screen");
var fitBox = $("fit-box");
var statusEl = $("status");
var fileInput = $("file");
var toast = $("toast");
var overlay = $("overlay");
var player = null;
var playerPromise = null;
var screenSize = [375, 667];
var actualSize = false;
var current = null;
function getPlayer() {
  if (!playerPromise) {
    playerPromise = Player.create(createOrigami, screen).then((p) => {
      player = p;
      p.onFrame = (size) => {
        if (size && (size.x !== screenSize[0] || size.y !== screenSize[1]) && size.x > 0 && size.y > 0) {
          screenSize = [size.x, size.y];
          layout();
        }
      };
      p.onError = (err) => showToast(`The prototype stopped: ${err && err.message ? err.message : err}`);
      p.onOpenUrl = (url) => {
        let safe = null;
        try {
          const u = new URL(url);
          if (u.protocol === "http:" || u.protocol === "https:") safe = u.href;
        } catch {
        }
        showToast(safe ? "The prototype opens a link:" : `The prototype opens: ${url}`, safe);
      };
      return p;
    });
  }
  return playerPromise;
}
function setStatus(text, error) {
  statusEl.textContent = text || "";
  statusEl.classList.toggle("error", !!error);
}
var toastTimer = 0;
function showToast(text, href) {
  toast.textContent = "";
  const span = document.createElement("span");
  span.textContent = text;
  toast.appendChild(span);
  if (href) {
    const a = document.createElement("a");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = href.length > 48 ? href.slice(0, 47) + "\u2026" : href;
    toast.appendChild(a);
  }
  const close = document.createElement("button");
  close.textContent = "\u2715";
  close.setAttribute("aria-label", "Dismiss");
  close.onclick = () => {
    toast.hidden = true;
  };
  toast.appendChild(close);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 9e3);
}
function layout() {
  const [w, h] = screenSize;
  screen.style.width = w + "px";
  screen.style.height = h + "px";
  const pad = 28;
  const availW = fitBox.clientWidth, availH = fitBox.clientHeight;
  let scale = 1;
  if (!actualSize) scale = Math.min((availW - pad * 2) / w, (availH - pad * 2) / h, 1);
  scale = Math.max(scale, 0.05);
  const x = Math.max(pad, (availW - w * scale) / 2), y = Math.max(pad, (availH - h * scale) / 2);
  screen.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(${scale})`;
  const phone = player && player.device && /phone|watch/.test(player.device.type);
  screen.style.borderRadius = phone ? "14px" : "4px";
  $("doc-meta").textContent = current && player && player.device ? `${player.device.key} \xB7 ${Math.round(w)} \xD7 ${Math.round(h)}${scale < 0.995 ? ` \xB7 ${Math.round(scale * 100)}%` : ""}` : "";
}
async function open(name, bytes) {
  setStatus(`Loading ${name}\u2026`);
  let p;
  try {
    p = await getPlayer();
  } catch (err) {
    setStatus(`The player could not start: ${err && err.message ? err.message : err}`, true);
    return;
  }
  const result = p.load(bytes);
  if (!result.ok) {
    const message = [result.title, result.error].filter(Boolean).join(": ") || "This file could not be opened.";
    if (current) {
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
  document.title = `${name.replace(/\.origami$/i, "")} \xB7 Origami Player`;
  $("doc-name").textContent = name.replace(/\.origami$/i, "");
  setStatus("");
  toast.hidden = true;
  welcome.hidden = true;
  bar.hidden = false;
  viewer.hidden = false;
  $("pause").textContent = "Pause";
  layout();
  p.start();
  screen.focus({ preventScroll: true });
  setTimeout(() => {
    if (current && current.name === name && p.renderer.unsupported.size) {
      showToast(`Not drawn in this player: ${[...p.renderer.unsupported].join(", ")}.`);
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
$("choose").onclick = () => fileInput.click();
$("open").onclick = () => fileInput.click();
fileInput.onchange = () => {
  openFile(fileInput.files[0]);
  fileInput.value = "";
};
$("restart").onclick = () => {
  if (player) player.restart();
  screen.focus({ preventScroll: true });
};
$("pause").onclick = () => {
  if (!player) return;
  player.setPaused(!player.paused);
  $("pause").textContent = player.paused ? "Play" : "Pause";
  $("pause").setAttribute("aria-pressed", player.paused);
};
$("mute").onclick = () => {
  if (!player) return;
  player.setMuted(!player.muted);
  $("mute").textContent = player.muted ? "Unmute" : "Mute";
  $("mute").setAttribute("aria-pressed", player.muted);
};
$("fit").onclick = () => {
  actualSize = !actualSize;
  fitBox.classList.toggle("actual", actualSize);
  $("fit").textContent = actualSize ? "Fit window" : "Actual size";
  layout();
};
window.addEventListener("keydown", (ev) => {
  if (!current || ev.metaKey || ev.ctrlKey || ev.altKey || document.activeElement === screen) return;
  if (ev.key === "r") $("restart").click();
  else if (ev.key === " ") {
    ev.preventDefault();
    $("pause").click();
  } else if (ev.key === "m") $("mute").click();
  else if (ev.key === "f") $("fit").click();
});
var dragDepth = 0;
var hasFiles = (ev) => ev.dataTransfer && [...ev.dataTransfer.types].includes("Files");
window.addEventListener("dragenter", (ev) => {
  if (hasFiles(ev)) {
    ev.preventDefault();
    dragDepth++;
    overlay.hidden = false;
  }
});
window.addEventListener("dragover", (ev) => {
  if (hasFiles(ev)) ev.preventDefault();
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) overlay.hidden = true;
});
window.addEventListener("drop", (ev) => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  dragDepth = 0;
  overlay.hidden = true;
  openFile(ev.dataTransfer.files[0]);
});
new ResizeObserver(layout).observe(fitBox);
fetch("samples/index.json").then((r) => r.ok ? r.json() : null).then((list) => {
  if (!Array.isArray(list) || !list.length) return;
  const box = $("sample-list");
  for (const file of list) {
    const [group, ...rest] = file.replace(/\.origami$/i, "").split("_");
    const b = document.createElement("button");
    b.className = "sample";
    b.innerHTML = "<span></span><small></small>";
    b.firstChild.textContent = rest.join(" ") || group;
    b.lastChild.textContent = rest.length ? group : "Sample";
    b.onclick = async () => {
      setStatus(`Loading ${file}\u2026`);
      try {
        const r = await fetch("samples/" + encodeURIComponent(file));
        if (!r.ok) throw new Error(r.statusText);
        await open(file, new Uint8Array(await r.arrayBuffer()));
      } catch (err) {
        setStatus(`Could not load ${file}.`, true);
      }
    };
    box.appendChild(b);
  }
  $("samples").hidden = false;
}).catch(() => {
});
var param = new URLSearchParams(location.search).get("file");
if (param) {
  fetch(param).then((r) => {
    if (!r.ok) throw new Error(r.statusText);
    return r.arrayBuffer();
  }).then((buf) => open(param.split("/").pop(), new Uint8Array(buf))).catch(() => setStatus(`Could not load ${param}.`, true));
}
getPlayer().catch((err) => setStatus(`The player could not start: ${err && err.message ? err.message : err}`, true));
window.__origami = { get player() {
  return player;
} };
//# sourceMappingURL=app.js.map
