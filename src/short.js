// Short links: /<code> stands for a longer address, kept in Firestore at
// links/<code> as {query}. The code is the start of the query's SHA-256, so the
// same link always has the same code, and what that stands for never changes.
//
// A link made while signed in is the account's own, {query, n}: its code is of the
// account, n and the query, so that no one else has it and the account can delete it.
// Edited, it is {query, owner}. Deleted, it is {gone: true} for good. Either way, the
// address it was made for gets the next n if it is shared again.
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
  return (await r.json()).fields.query?.stringValue ?? null; // none if it was deleted
}

async function hash(text) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('').slice(0, CODE_LENGTH);
}

/**
 * Whether a link was made signed out: it is no one's, and cannot be deleted, unless
 * it was given to the account since (its {owner}, which only the project can set).
 */
export async function isShared(code, query, id) {
  if (code !== await hash(query)) return false;
  const r = await request(`links/${code}`);
  if (r.status === 404) return true;
  if (!r.ok) throw new Error(`Short link: ${r.status}`);
  return (await r.json()).fields.owner?.stringValue !== id;
}

/**
 * Keeps the query and returns its code, or null if that cannot be done. The link is
 * the owner's, {id, token}, if there is one.
 */
export async function codeFor(query, owner = null) {
  if (!firebaseConfig) return null;
  try {
    for (let n = 0; n < 100; n++) {
      const code = await hash(owner ? `${owner.id} ${n} ${query}` : query);
      const fields = { query: { stringValue: query }, ...(owner && { n: { integerValue: String(n) } }) };
      const r = await request('links', { search: { documentId: code }, body: { fields }, token: owner && owner.token });
      if (r.ok) return code;
      // Refused when it is there already, which is fine if it is the same link.
      const kept = await queryFor(code);
      if (kept === query) return code;
      if (!owner) return null;
      if (kept !== null) continue; // edited since
      const there = await request(`links/${code}`);
      if (!there.ok) return null; // refused for another reason than having been deleted
    }
  } catch (err) {
    console.warn(err);
  }
  return null;
}
