// Short links: /<code> stands for a longer address, kept in Firestore at
// links/<code> as {query}. The code is the start of the query's SHA-256, so the
// same link always has the same code, and what a code stands for never changes.
// Plain requests, so that the page needs no Firebase SDK.
import { firebaseConfig, useEmulators } from './config.js';

const CODE_LENGTH = 10;
const CODE = new RegExp(`/([0-9a-f]{${CODE_LENGTH}})$`);
const PATIENCE = 5000;

/** The code at the end of an address's path, or null. */
export const codeIn = pathname => (CODE.exec(pathname) || [])[1] || null;

async function request(path, search = {}, options = {}) {
  const host = useEmulators ? 'http://127.0.0.1:8085' : 'https://firestore.googleapis.com';
  const u = new URL(`${host}/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/${path}`);
  for (const [name, value] of Object.entries({ ...search, key: firebaseConfig.apiKey })) u.searchParams.set(name, value);
  const ask = () => fetch(u, { ...options, signal: AbortSignal.timeout(PATIENCE) });
  try {
    return await ask();
  } catch (err) {
    if (err.name === 'TimeoutError') throw err; // waited for long enough
    return ask(); // the connection dropped: a new one will usually do
  }
}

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
    const r = await request('links', { documentId: code }, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { query: { stringValue: query } } }),
    });
    // Refused when it is there already, which is fine if it is the same link.
    return r.ok || await queryFor(code) === query ? code : null;
  } catch (err) {
    console.warn(err);
    return null;
  }
}
