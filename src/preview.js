// Generates a lightweight visual preview thumbnail and upfront Origami metadata
// directly from the running Player/Renderer layer tree (no external libs).
import { cssColor, firstColor, isVisiblePaint } from './paint.js';
import { keyOf } from './renderer.js';

const T = {
  DEFAULT: 0,
  TEXT: 1,
  SHAPE: 2,
  GRADIENT: 5,
  VIDEO: 6,
  STANDARD_SHAPE: 11,
  IMAGE: 15,
  SCENE_GROUP: 19,
};

const MODE = { ASPECT_FILL: 0, ASPECT: 1, RESIZE: 2, TILE: 3 };
const ELLIPSE = 1;
const RADIAL = 2;

const DEVICE_LABELS = {
  AppleThunderbolt: 'Apple Display',
  'AppleWatch-38mm': 'Apple Watch 38mm',
  'AppleWatch-42mm': 'Apple Watch 42mm',
  DellUltraSharpHD: 'Dell UltraSharp',
  DellXPS15: 'Dell XPS 15',
  GalaxyNote5: 'Galaxy Note 5',
  GalaxySDuos: 'Galaxy S Duos',
  GalaxyY: 'Galaxy Y',
  GooglePixel: 'Google Pixel',
  GooglePixelXL: 'Google Pixel XL',
  'MacBookPro-15': 'MacBook Pro 15"',
  MotoE: 'Moto E',
  MotoG: 'Moto G',
  'Nexus5-3x': 'Nexus 5',
  Nexus5x: 'Nexus 5X',
  Nexus9: 'Nexus 9',
  SamsungGalaxyS8: 'Galaxy S8',
  SonyTV: 'Sony TV',
  SonySmartWatch: 'SmartWatch',
  MacWindow: 'Mac Window',
  iPad: 'iPad',
  iPadPro: 'iPad Pro',
  iPhone5: 'iPhone 5',
  iPhone6: 'iPhone 6',
  iPhone6Plus: 'iPhone 6 Plus',
  iPhoneX: 'iPhone X',
  iPhoneXS: 'iPhone XS',
  'iPhoneXS Max': 'iPhone XS Max',
  iPhoneXR: 'iPhone XR',
  iPhone12Pro: 'iPhone 12 Pro',
  iPhone13: 'iPhone 13',
  iPhone13Pro: 'iPhone 13 Pro',
  iPhone13ProMax: 'iPhone 13 Pro Max',
  iPhone13Mini: 'iPhone 13 Mini',
};

/** Formats an Origami device key like `iPhone13Pro` into a readable label. */
export function formatDeviceLabel(key) {
  if (!key) return 'Custom';
  if (DEVICE_LABELS[key]) return DEVICE_LABELS[key];
  return String(key)
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .replace(/([0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .trim()
    // Each word with a capital, but for Apple's own (iPhone, iPad).
    .replace(/(^|\s)(?!i[A-Z])([a-z])/g, (_, gap, letter) => gap + letter.toUpperCase());
}

/** Formats byte counts into compact human-readable strings (e.g. `567 KB`, `3.7 MB`). */
export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

/** Extracts device info + layer/media statistics from a loaded Player. */
export function extractPrototypeMeta(player) {
  const d = player && player.device ? player.device : null;
  const renderer = player && player.renderer ? player.renderer : null;
  const device = d
    ? {
        key: String(d.key || 'Custom'),
        label: formatDeviceLabel(d.key),
        type: String(d.type || 'phone'),
        width: Math.round(Number(d.width) || 375),
        height: Math.round(Number(d.height) || 667),
        scale: Number(d.scale) || 2,
      }
    : null;

  let layers = 0;
  let hasVideo = false;
  let hasAudio = false;
  const imageIds = new Set();

  if (renderer && renderer.layers) {
    layers = Math.max(0, renderer.layers.size - 1); // exclude root screen layer
    for (const L of renderer.layers.values()) {
      if (L.type === T.VIDEO) hasVideo = true;
      if (L.contents && L.contents !== 0n) imageIds.add(String(L.contents));
    }
  }
  if (renderer && renderer.resources && renderer.resources.cache) {
    for (const res of renderer.resources.cache.values()) {
      if (!res) continue;
      if (res.kind === 'video') hasVideo = true;
      if (res.kind === 'sound') hasAudio = true;
    }
  }
  if (player && player.sounds && player.sounds.size > 0) hasAudio = true;

  return {
    device,
    stats: {
      layers,
      images: imageIds.size,
      hasAudio,
      hasVideo,
    },
  };
}

function makeCanvasPaint(ctx, g, w, h) {
  if (!g || !g.gradientStops || !g.gradientStops.length) return null;
  if (g.gradientStops.length === 1) {
    const c = g.gradientStops[0].color;
    return c && c.w > 0 ? cssColor(c) : null;
  }
  const sx = g.startPosition.x * w;
  const sy = g.startPosition.y * h;
  const ex = g.endPosition.x * w;
  const ey = g.endPosition.y * h;
  const stops = [...g.gradientStops].sort((a, b) => a.position - b.position);
  let grad;
  if (g.type === RADIAL) {
    const r = Math.max(Math.hypot(ex - sx, ey - sy), 1);
    grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
  } else {
    grad = ctx.createLinearGradient(sx, sy, ex, ey);
  }
  for (const s of stops) {
    grad.addColorStop(Math.min(1, Math.max(0, s.position)), cssColor(s.color));
  }
  return grad;
}

function traceRoundedRect(ctx, w, h, rr, ellipse) {
  ctx.beginPath();
  if (ellipse) {
    ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    return;
  }
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(0, 0, w, h, rr);
  } else {
    ctx.rect(0, 0, w, h);
  }
}

function loadImage(url) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function drawImageFitted(ctx, img, w, h, mode) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!(iw > 0 && ih > 0 && w > 0 && h > 0)) return;
  if (mode === MODE.RESIZE) {
    ctx.drawImage(img, 0, 0, w, h);
    return;
  }
  const scale = mode === MODE.ASPECT ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

/**
 * Renders the current prototype frame from `player.renderer` onto an offscreen
 * Canvas 2D and returns a compact WebP (or JPEG) data URL, or null on failure.
 */
export async function capturePreview(player, { maxEdge = 360 } = {}) {
  try {
    const renderer = player && player.renderer;
    const engine = player && player.engine;
    if (!renderer || !renderer.tree || !renderer.layers) return null;

    const rootLayer = renderer.layers.get('');
    const srcW = (rootLayer && rootLayer.size && rootLayer.size.x) || (player.device && player.device.width) || 375;
    const srcH = (rootLayer && rootLayer.size && rootLayer.size.y) || (player.device && player.device.height) || 667;
    if (!(srcW > 0 && srcH > 0)) return null;

    const scale = Math.min(maxEdge / Math.max(srcW, srcH), 1);
    const cw = Math.max(1, Math.round(srcW * scale));
    const ch = Math.max(1, Math.round(srcH * scale));

    // Preload any image resources referenced by visible layers.
    const imageMap = new Map();
    const loads = [];
    for (const L of renderer.layers.values()) {
      const contents = L.contents && L.contents !== 0n ? L.contents : null;
      if (!contents) continue;
      const key = String(contents);
      if (imageMap.has(key)) continue;
      imageMap.set(key, null);
      const res = renderer.resources.get(contents);
      if (res && res.kind === 'image' && res.url) {
        loads.push(loadImage(res.url).then(img => { imageMap.set(key, { img, res }); }));
      }
    }
    await Promise.all(loads);

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Neutral dark canvas base (matching .screen background)
    ctx.fillStyle = '#0e0e0f';
    ctx.fillRect(0, 0, cw, ch);
    ctx.scale(cw / srcW, ch / srcH);

    // Paint root background if set
    if (rootLayer && isVisiblePaint(rootLayer.backgroundColor)) {
      const paint = makeCanvasPaint(ctx, rootLayer.backgroundColor, srcW, srcH);
      if (paint) {
        ctx.fillStyle = paint;
        ctx.fillRect(0, 0, srcW, srcH);
      }
    }

    const drawSublayers = sublayers => {
      if (!sublayers || !sublayers.length) return;
      // Sort by z-position (preserving tree order on ties)
      const ordered = sublayers
        .map((sub, idx) => {
          const k = keyOf(sub.layerPath);
          const L = renderer.layers.get(k);
          return { sub, L, z: L && L.position ? L.position.z || 0 : 0, idx };
        })
        .sort((a, b) => (a.z - b.z) || (a.idx - b.idx));

      for (const { sub, L } of ordered) {
        if (!L) continue;
        if (sub.maskedLayers && sub.maskedLayers.length) {
          drawSublayers(sub.maskedLayers);
          continue;
        }
        drawLayer(sub, L);
      }
    };

    const drawLayer = (sub, L) => {
      const opacity = L.opacity == null ? 1 : Math.max(0, Math.min(1, L.opacity));
      if (opacity <= 0.001) return;

      const type = L.type;
      let w = L.size.x;
      let h = L.size.y;
      let pivotX = L.pivot.x;
      let pivotY = L.pivot.y;
      let outline = null;

      const contents = L.contents && L.contents !== 0n ? String(L.contents) : null;
      const imgEntry = contents ? imageMap.get(contents) : null;
      if (imgEntry && imgEntry.res && imgEntry.res.width && imgEntry.res.height && (L.widthIsAuto || L.heightIsAuto)) {
        w = imgEntry.res.width / imgEntry.res.scale;
        h = imgEntry.res.height / imgEntry.res.scale;
      }

      if (type === T.SHAPE && engine) {
        try {
          if (w === 0 && h === 0) {
            const r = engine.layerOutline(L.layerPath, 0, 0);
            const at = r.indexOf(';');
            if (at > 0) {
              const dims = r.slice(0, at).trim().split(/\s+/).map(Number);
              w = dims[0] || 0;
              h = dims[1] || 0;
              outline = r.slice(at + 1);
            }
            pivotX = 0;
            pivotY = 0;
          } else {
            outline = engine.layerOutline(L.layerPath, w, h);
          }
        } catch {}
      }

      ctx.save();
      ctx.globalAlpha *= opacity;

      const tx = L.origin.x - pivotX * w;
      const ty = L.origin.y - pivotY * h;
      ctx.translate(tx + pivotX * w, ty + pivotY * h);
      if (L.rotation && L.rotation.z) ctx.rotate((L.rotation.z * Math.PI) / 180);
      if (L.scale && (L.scale.x !== 1 || L.scale.y !== 1)) ctx.scale(L.scale.x, L.scale.y);
      ctx.translate(-pivotX * w, -pivotY * h);

      const isShape = type === T.SHAPE;
      const ellipse = !isShape && L.standardShape === ELLIPSE && type === T.STANDARD_SHAPE;
      const maxR = Math.max(0, Math.min(w, h) / 2);
      const cr = L.cornerRadius || { x: 0, y: 0, z: 0, w: 0 };
      const rr = [cr.x, cr.y, cr.w, cr.z].map(v => Math.min(Math.max(v || 0, 0), maxR));
      const rounded = rr.some(v => v > 0);
      const clips = L.masksToBounds && !isShape && type !== T.STANDARD_SHAPE;

      ctx.save();
      if (clips || ellipse || rounded) {
        traceRoundedRect(ctx, w, h, rr, ellipse);
        if (clips) ctx.clip();
      }

      if (type === T.SHAPE && outline) {
        const path = new Path2D(outline);
        const fill = makeCanvasPaint(ctx, L.foregroundColor, w, h);
        if (fill) {
          ctx.fillStyle = fill;
          ctx.fill(path, 'evenodd');
        }
        if (L.stroke && L.stroke.strokeWidth > 0 && isVisiblePaint(L.stroke.strokeColor)) {
          const strokePaint = makeCanvasPaint(ctx, L.stroke.strokeColor, w, h);
          if (strokePaint) {
            ctx.strokeStyle = strokePaint;
            ctx.lineWidth = L.stroke.strokeWidth;
            ctx.stroke(path);
          }
        }
      } else if (type === T.GRADIENT && L.gradient && L.gradient.gradient) {
        const paint = makeCanvasPaint(ctx, L.gradient.gradient, w, h);
        if (paint) {
          traceRoundedRect(ctx, w, h, rr, ellipse);
          ctx.fillStyle = paint;
          ctx.fill();
        }
      } else {
        if (isVisiblePaint(L.backgroundColor)) {
          const fill = makeCanvasPaint(ctx, L.backgroundColor, w, h);
          if (fill) {
            traceRoundedRect(ctx, w, h, rr, ellipse);
            ctx.fillStyle = fill;
            ctx.fill();
          }
        }
        if (imgEntry && imgEntry.img) {
          ctx.save();
          traceRoundedRect(ctx, w, h, rr, ellipse);
          ctx.clip();
          drawImageFitted(ctx, imgEntry.img, w, h, L.contentMode);
          ctx.restore();
        }
        if (type === T.TEXT && L.text && L.text.text) {
          const ts = L.text;
          const fontSize = Math.max(4, Number(ts.fontSize) || 14);
          const color = cssColor(firstColor(L.foregroundColor)) || '#000';
          ctx.fillStyle = color;
          ctx.font = `${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif`;
          ctx.textBaseline = 'top';
          const align = ts.horizontalAlignment === 1 ? 'center' : ts.horizontalAlignment === 2 ? 'right' : 'left';
          ctx.textAlign = align;
          const x = align === 'center' ? w / 2 : align === 'right' ? w : 0;
          const lines = String(ts.text).split('\n').slice(0, 6);
          const lh = ts.lineHeight > 0 ? ts.lineHeight : fontSize * 1.25;
          const blockH = lines.length * lh;
          let y = ts.verticalAlignment === 1 ? (h - blockH) / 2 : ts.verticalAlignment === 2 ? h - blockH : 0;
          for (const line of lines) {
            ctx.fillText(line, x, y, Math.max(w, 1));
            y += lh;
          }
        }
      }

      if (sub.sublayers && sub.sublayers.length) {
        drawSublayers(sub.sublayers);
      }
      ctx.restore();

      // Simple border on non-shape, non-text layers
      if (!isShape && type !== T.TEXT && L.stroke && L.stroke.strokeWidth > 0 && isVisiblePaint(L.stroke.strokeColor)) {
        const strokePaint = makeCanvasPaint(ctx, L.stroke.strokeColor, w, h);
        if (strokePaint) {
          traceRoundedRect(ctx, w, h, rr, ellipse);
          ctx.strokeStyle = strokePaint;
          ctx.lineWidth = L.stroke.strokeWidth;
          ctx.stroke();
        }
      }

      ctx.restore();
    };

    drawSublayers(renderer.tree.sublayers);

    let dataUrl = canvas.toDataURL('image/webp', 0.82);
    if (!dataUrl || !dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    }
    return dataUrl && dataUrl.length <= 150000 ? dataUrl : null;
  } catch (err) {
    console.warn('Preview capture failed:', err);
    return null;
  }
}
