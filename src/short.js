// Short links: /<code> stands for a longer address, kept in Firestore at
// links/<code> as {query}. The code is the start of the query's SHA-256, so the
// same link always has the same code, and what a code stands for never changes.
import { firebaseConfig } from './config.js';
import { request } from './firestore.js';

const CODE_LENGTH = 10;
const CODE = new RegExp(`/([0-9a-f]{${CODE_LENGTH}})$`);

/** The code at the end of an address's path, or null. */
export const codeIn = pathname => (CODE.exec(pathname) || [])[1] || null;

/** The query a code stands for, or null if there is none. Throws if it cannot be asked. */
export async function queryFor(code) {
  if (!firebaseConfig) return null;
  const r = await request(`links/${code}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Short link: ${r.status}`);
  return (await r.json()).fields.query.stringValue;
}

/** Keeps the query and returns its code, or null if that cannot be done. */
export async function codeFor(query) {
  if (!firebaseConfig) return null;
  try {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(query)));
    const code = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('').slice(0, CODE_LENGTH);
    const r = await request('links', { search: { documentId: code }, body: { fields: { query: { stringValue: query } } } });
    // Refused when it is there already, which is fine if it is the same link.
    return r.ok || await queryFor(code) === query ? code : null;
  } catch (err) {
    console.warn(err);
    return null;
  }
}
