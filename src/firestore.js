// Plain requests to Cloud Firestore, so that the page needs no Firebase SDK for it.
import { firebaseConfig, useEmulators } from './config.js';

const PATIENCE = 5000;

/** Where documents are, for a name inside a request. */
export const documentName = path => `projects/${firebaseConfig.projectId}/databases/(default)/documents/${path}`;

/** Asks for `path` ("links/abc", or ":commit"), as the account whose token is given, if one is. */
export async function request(path, { search = {}, token = null, body = null, method = body ? 'POST' : 'GET' } = {}) {
  const host = useEmulators ? 'http://127.0.0.1:8085' : 'https://firestore.googleapis.com';
  const u = new URL(`${host}/v1/${documentName(path).replace(/\/(?=:)/, '')}`);
  for (const [name, value] of Object.entries({ ...search, key: firebaseConfig.apiKey })) u.searchParams.set(name, value);
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const ask = () => fetch(u, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(PATIENCE) });
  try {
    return await ask();
  } catch (err) {
    if (err.name === 'TimeoutError') throw err; // waited for long enough
    return ask(); // the connection dropped: a new one will usually do
  }
}
