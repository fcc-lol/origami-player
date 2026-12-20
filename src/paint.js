// Colors and gradients: the engine's GradientColor (one stop is a plain color)
// to CSS and SVG paint.

const c255 = v => Math.round(Math.min(1, Math.max(0, v)) * 255);

/** FloatVec4 (r, g, b, a in 0..1) to a CSS color. */
export function cssColor(c, alpha = 1) {
  if (!c) return 'transparent';
  const a = Math.min(1, Math.max(0, c.w * alpha));
  return `rgba(${c255(c.x)},${c255(c.y)},${c255(c.z)},${+a.toFixed(4)})`;
}

export function firstColor(g) {
  return g && g.gradientStops && g.gradientStops.length ? g.gradientStops[0].color : null;
}

export function isGradient(g) {
  return !!g && g.gradientStops && g.gradientStops.length > 1;
}

export function isVisiblePaint(g) {
  return !!g && g.gradientStops && g.gradientStops.some(s => s.color.w > 0);
}

const RADIAL = 2; // GradientColorType

/**
 * A CSS <image> for a gradient painted over a w x h box. Start and end are in
 * unit coordinates of the box (as CAGradientLayer's); a radial gradient is
 * centered on start and reaches end, squashed across by `ratio`.
 */
export function cssGradient(g, w, h) {
  const sx = g.startPosition.x * w, sy = g.startPosition.y * h;
  const ex = g.endPosition.x * w, ey = g.endPosition.y * h;
  const dx = ex - sx, dy = ey - sy;
  const len = Math.hypot(dx, dy);
  const stops = [...g.gradientStops].sort((a, b) => a.position - b.position);
  if (len < 1e-6) return `linear-gradient(${cssColor(stops[stops.length - 1].color)} 0 0)`;
  if (g.type === RADIAL) {
    const list = stops.map(s => `${cssColor(s.color)} ${+(s.position * 100).toFixed(3)}%`).join(',');
    const ratio = g.ratio > 0 ? g.ratio : 1;
    // CSS ellipses are axis-aligned; a squashed, rotated one is drawn unrotated.
    return `radial-gradient(ellipse ${+len.toFixed(3)}px ${+(len * ratio).toFixed(3)}px at ${+sx.toFixed(3)}px ${+sy.toFixed(3)}px,${list})`;
  }
  // CSS places a linear gradient's line through the center of the box, with a
  // length set by the angle. Map our line's stops onto that line.
  const ux = dx / len, uy = dy / len;
  const angle = Math.atan2(ux, -uy);
  const cssLen = Math.abs(w * Math.sin(angle)) + Math.abs(h * Math.cos(angle));
  if (cssLen < 1e-6) return `linear-gradient(${cssColor(stops[0].color)} 0 0)`;
  const offset = (sx - w / 2) * ux + (sy - h / 2) * uy;
  const list = stops
    .map(s => `${cssColor(s.color)} ${+(((offset + s.position * len) / cssLen + 0.5) * 100).toFixed(3)}%`)
    .join(',');
  return `linear-gradient(${+(angle * 180 / Math.PI).toFixed(3)}deg,${list})`;
}

/** A CSS `background` layer for a GradientColor: a gradient image or a flat color image. */
export function cssPaintImage(g, w, h) {
  if (!g || !g.gradientStops || !g.gradientStops.length) return null;
  if (g.gradientStops.length === 1) {
    const c = g.gradientStops[0].color;
    if (c.w <= 0) return null;
    const css = cssColor(c);
    return `linear-gradient(${css} 0 0)`;
  }
  return cssGradient(g, w, h);
}

let gradientSerial = 0;

/**
 * SVG paint for a GradientColor over a w x h box: returns {paint, def} where
 * `def` is a gradient element to put in <defs> (or null for a flat color).
 */
export function svgPaint(g, w, h) {
  if (!g || !g.gradientStops || !g.gradientStops.length) return { paint: 'none', def: null };
  if (g.gradientStops.length === 1) return { paint: cssColor(g.gradientStops[0].color), def: null };
  const NS = 'http://www.w3.org/2000/svg';
  const id = `og-g${++gradientSerial}`;
  const sx = g.startPosition.x * w, sy = g.startPosition.y * h;
  const ex = g.endPosition.x * w, ey = g.endPosition.y * h;
  let def;
  if (g.type === RADIAL) {
    def = document.createElementNS(NS, 'radialGradient');
    const r = Math.hypot(ex - sx, ey - sy);
    def.setAttribute('cx', sx); def.setAttribute('cy', sy); def.setAttribute('r', Math.max(r, 1e-3));
    const ratio = g.ratio > 0 ? g.ratio : 1;
    if (ratio !== 1) {
      const a = Math.atan2(ey - sy, ex - sx) * 180 / Math.PI;
      def.setAttribute('gradientTransform',
        `translate(${sx} ${sy}) rotate(${a}) scale(1 ${ratio}) rotate(${-a}) translate(${-sx} ${-sy})`);
    }
  } else {
    def = document.createElementNS(NS, 'linearGradient');
    def.setAttribute('x1', sx); def.setAttribute('y1', sy);
    def.setAttribute('x2', ex); def.setAttribute('y2', ey);
  }
  def.setAttribute('id', id);
  def.setAttribute('gradientUnits', 'userSpaceOnUse');
  for (const s of [...g.gradientStops].sort((a, b) => a.position - b.position)) {
    const stop = document.createElementNS(NS, 'stop');
    stop.setAttribute('offset', s.position);
    stop.setAttribute('stop-color', cssColor(s.color));
    def.appendChild(stop);
  }
  return { paint: `url(#${id})`, def };
}
