// What may be opened: .origami files, and https links to them.
const MAX_URL_CHARS = 2000;

/** Whether a file's name, or an address's path, is that of an .origami file. */
export const isOrigamiName = name => /\.origami$/i.test(String(name || ''));

/** The address as an https link to an .origami file, or null if it is not one. */
export function origamiUrl(address) {
  let u;
  try { u = new URL(String(address || '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' || !isOrigamiName(u.pathname) || u.href.length > MAX_URL_CHARS) return null;
  return u.href;
}

/** A file's name as it is shown: "Travel_Guide.origami" is "Travel Guide". */
export const displayName = name => String(name || '').replace(/\.origami$/i, '').replace(/[_\s]+/g, ' ').trim() || 'Untitled';
