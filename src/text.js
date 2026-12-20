// Text: one function builds the DOM for a TextSettings, used both to draw text
// layers and to answer the engine's measurement calls, so layout and drawing
// always agree.
import { cssColor, firstColor } from './paint.js';

const AUTO_CHARACTER_SPACING = -10000;

const WEIGHTS = [
  ['ultralight', 200], ['extralight', 200], ['thin', 100], ['semibold', 600], ['demibold', 600],
  ['extrabold', 800], ['ultrabold', 800], ['heavy', 800], ['black', 900], ['bold', 700],
  ['medium', 500], ['light', 300], ['regular', 400], ['book', 400], ['roman', 400],
];

const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Helvetica Neue", "Segoe UI", Roboto, Arial, sans-serif';
const SYSTEM_FAMILIES = [
  [/^\.?sf(pro|ui|compact)?rounded/i, `ui-rounded, "SF Pro Rounded", ${SANS}`],
  [/^\.?sf(ns)?mono/i, 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'],
  [/^\.?newyork/i, 'ui-serif, "New York", Georgia, serif'],
  [/^\.?(sf(pro|ui|ns|compact)?(text|display)?|applesystemuifont|helveticaneuedeskinterface)$/i, SANS],
];

const fontCache = new Map();

/** A PostScript font name ("SFProRounded-Semibold") as CSS font properties. */
export function fontFor(psName) {
  const name = psName || '';
  let font = fontCache.get(name);
  if (font) return font;
  const dash = name.indexOf('-');
  const base = dash >= 0 ? name.slice(0, dash) : name;
  const variant = (dash >= 0 ? name.slice(dash + 1) : '').toLowerCase();
  let weight = 400;
  for (const [token, w] of WEIGHTS) {
    if (variant.includes(token)) { weight = w; break; }
  }
  const style = /italic|oblique/.test(variant) ? 'italic' : 'normal';
  let family = null;
  for (const [re, css] of SYSTEM_FAMILIES) {
    if (re.test(base.replace(/\s+/g, ''))) { family = css; break; }
  }
  if (!family) {
    // Browsers match installed fonts by PostScript name too; then try the
    // family name ("HelveticaNeue" -> "Helvetica Neue").
    const spaced = base.replace(/([a-z])([A-Z0-9])/g, '$1 $2');
    const quoted = [...new Set([name, base, spaced])].filter(Boolean).map(n => `"${n.replace(/["\\]/g, '')}"`);
    family = `${quoted.join(', ')}, ${SANS}`;
  }
  font = { family, weight, style };
  fontCache.set(name, font);
  return font;
}

const DECORATION = { 1: ['underline', 'solid'], 2: ['underline', 'double'], 3: ['line-through', 'solid'], 4: ['line-through', 'double'] };
const TRANSFORM = { 1: 'uppercase', 2: 'lowercase', 3: 'capitalize' };
const ALIGN = ['left', 'center', 'right', 'justify'];

function applyRunStyle(style, r) {
  const font = fontFor(r.fontName);
  style.fontFamily = font.family;
  style.fontWeight = font.weight;
  style.fontStyle = font.style;
  style.fontSize = r.fontSize + 'px';
  style.letterSpacing = r.characterSpacing === AUTO_CHARACTER_SPACING ? 'normal' : r.characterSpacing + 'px';
  style.lineHeight = r.lineHeight > 0 ? r.lineHeight + 'px' : 'normal';
  const deco = DECORATION[r.decoratorStyle];
  style.textDecorationLine = deco ? deco[0] : 'none';
  if (deco) style.textDecorationStyle = deco[1];
  style.textTransform = TRANSFORM[r.textTransform] || 'none';
  if (r.color) style.color = r.color;
  if (r.background) style.backgroundColor = r.background;
  if (r.strokeWidth > 0 && r.strokeColor) {
    style.webkitTextStroke = `${r.strokeWidth}px ${r.strokeColor}`;
    style.paintOrder = 'stroke fill';
  }
}

const opt = (o, fallback) => (o && o.hasValue ? o.value : fallback);

/**
 * Builds the element for a text. `paint` carries what the layer adds to the
 * settings: {color, strokeColor, strokeWidth} (CSS colors), or null to measure.
 * Returns {el, firstProbe, lastProbe}: zero-size probes sit on the first and
 * last baselines when `probes` is set.
 */
export function buildText(settings, paint, probes) {
  const text = settings.text || '';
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
    background: null,
  };
  const el = document.createElement('div');
  el.className = 'og-text';
  applyRunStyle(el.style, base);
  el.style.textAlign = ALIGN[settings.alignment] || 'left';

  // Attribute ranges are in UTF-16 units, like the string's own indices.
  const attrs = (settings.attributes && settings.attributes.attributes) || [];
  const cuts = new Set([0, text.length]);
  for (const a of attrs) {
    if (!a.range) continue;
    const start = Number(a.range.location), end = start + Number(a.range.length);
    if (start >= 0 && start <= text.length) cuts.add(start);
    if (end >= 0 && end <= text.length) cuts.add(end);
  }
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) { cuts.add(i); cuts.add(i + 1); }
  const points = [...cuts].sort((a, b) => a - b);

  const paragraphs = [];
  let p = null;
  const newParagraph = () => {
    p = document.createElement('div');
    p.className = 'og-p';
    paragraphs.push(p);
    el.appendChild(p);
  };
  newParagraph();
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i], end = points[i + 1];
    const piece = text.slice(start, end);
    if (piece === '\n') { newParagraph(); continue; }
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
      const span = document.createElement('span');
      applyRunStyle(span.style, run);
      span.textContent = piece;
      p.appendChild(span);
    } else {
      p.appendChild(document.createTextNode(piece));
    }
  }
  paragraphs.forEach((para, i) => {
    // An empty paragraph (and an empty text) is still one line tall.
    if (!para.firstChild) para.appendChild(document.createTextNode('\u200b'));
    const spacing = para.__spacing !== undefined ? para.__spacing : settings.paragraphSpacing;
    if (spacing && i < paragraphs.length - 1) para.style.marginBottom = spacing + 'px';
  });

  let firstProbe = null, lastProbe = null;
  if (probes) {
    const probe = () => {
      const s = document.createElement('span');
      s.className = 'og-probe';
      return s;
    };
    firstProbe = probe();
    lastProbe = probe();
    paragraphs[0].insertBefore(firstProbe, paragraphs[0].firstChild);
    paragraphs[paragraphs.length - 1].appendChild(lastProbe);
  }
  return { el, firstProbe, lastProbe };
}

let measureHost = null;
let measureCanvas = null;
const capHeights = new Map();
const measureCache = new Map();

function capHeight(fontName, fontSize) {
  const key = fontName + '|' + fontSize;
  let cap = capHeights.get(key);
  if (cap === undefined) {
    measureCanvas = measureCanvas || document.createElement('canvas').getContext('2d');
    const f = fontFor(fontName);
    measureCanvas.font = `${f.style} ${f.weight} ${fontSize}px ${f.family}`;
    const m = measureCanvas.measureText('H');
    cap = m.actualBoundingBoxAscent || fontSize * 0.7;
    capHeights.set(key, cap);
  }
  return cap;
}

/** Forget measurements (after fonts load, metrics change). */
export function resetTextMeasurements() {
  capHeights.clear();
  measureCache.clear();
}

/**
 * Lays out a text within `width` (0: unlimited) and returns
 * [width, height, top to first line's cap height, top to last baseline].
 */
export function measureText(settings, width, height, cacheKey) {
  const key = cacheKey ? cacheKey + '|' + width : null;
  if (key) {
    const hit = measureCache.get(key);
    if (hit) return hit;
  }
  if (!measureHost) {
    measureHost = document.createElement('div');
    measureHost.className = 'og-measure';
    document.body.appendChild(measureHost);
  }
  const { el, firstProbe, lastProbe } = buildText(settings, null, true);
  el.style.width = width > 0 ? width + 'px' : 'max-content';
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
  const first = attrs && attrs.find(a => a.range && Number(a.range.location) === 0 && Number(a.range.length) > 0);
  const cap = capHeight(
    (first && first.fontName) || settings.fontName,
    first && first.fontSize && first.fontSize.hasValue ? first.fontSize.value : settings.fontSize);
  measureHost.removeChild(el);
  const result = [Math.ceil(w - 0.01), box.height, Math.max(0, firstBaseline - cap), lastBaseline];
  if (key) {
    if (measureCache.size > 4000) measureCache.clear();
    measureCache.set(key, result);
  }
  return result;
}
