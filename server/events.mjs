// Says in Discord when someone signs up, signs in or adds a prototype. The page only
// says that something happened, with its account's token: what is posted is what
// Firebase answers for that token, so nothing can be made up.
import { emulated, production } from '../src/firebase.js';

const RECENT = 5 * 60 * 1000; // what is older is not news: a prototype opened again, say
const HOURLY = 30; // messages about one account
const MAX_BODY = 8192;
const SITE = 'https://origami-player.fcc.lol';

/** A name as plain text: no formatting, links or new lines of its own. */
export const plain = text => String(text).replace(/\s+/g, ' ').trim().slice(0, 200).replace(/[\\`*_~|<>[\]():#@-]/g, '\\$&');

/** Makes the handler for POST /api/event. `post(text)` puts a message in the channel. */
export function events({ post, emulators = false }) {
  const { apiKey, projectId } = emulators ? emulated : production;
  const auth = emulators ? 'http://127.0.0.1:9099/identitytoolkit.googleapis.com' : 'https://identitytoolkit.googleapis.com';
  const firestore = emulators ? 'http://127.0.0.1:8085' : 'https://firestore.googleapis.com';

  const said = new Map(); // what was posted, and when, so that it is only once
  const counts = new Map(); // account -> when it was posted about
  const isRecent = time => Math.abs(Date.now() - time) < RECENT;

  async function ask(url, options) {
    const r = await fetch(url, { ...options, signal: AbortSignal.timeout(10000) });
    if (r.status >= 500) throw new Error(`Firebase: ${r.status}`);
    if (!r.ok) console.log(`Firebase: ${r.status} ${(await r.text()).match(/"(?:message|status)": *"([^"]*)/)?.[1] || ''}`);
    return r.ok ? r.json() : null;
  }

  // Says what became of an event, for the log: no names, as those are only for the channel.
  async function sayOnce(key, id, text) {
    const now = Date.now();
    for (const [k, time] of said) if (now - time > 2 * RECENT) said.delete(k);
    for (const [k, times] of counts) if (now - times.at(-1) > 3600e3) counts.delete(k);
    if (said.has(key)) return 'said already';
    const times = (counts.get(id) || []).filter(time => now - time < 3600e3);
    if (times.length >= HOURLY) return 'too many from this account';
    said.set(key, now);
    counts.set(id, [...times, now]);
    try { await post(text); } catch (err) { said.delete(key); throw err; }
    return 'posted';
  }

  async function take({ event, token, code }) {
    if (typeof token !== 'string' || !['signin', 'added'].includes(event)) return 'not an event';
    const found = await ask(`${auth}/v1/accounts:lookup?key=${apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token }),
    });
    const user = found?.users?.[0];
    if (!user) return 'no such account';
    const who = `**${plain(user.displayName || 'Someone')}**`;

    if (event === 'signin') {
      const at = Number(user.lastLoginAt);
      if (!isRecent(at)) return 'signed in a while ago';
      const isNew = at - Number(user.createdAt) < 10000;
      return sayOnce(`signin ${user.localId} ${at}`, user.localId, `${who} ${isNew ? 'signed up for' : 'signed in to'} Origami Player`);
    }
    if (!/^[0-9a-f]{10}$/.test(code)) return 'not a code';
    const link = await ask(
      `${firestore}/v1/projects/${projectId}/databases/(default)/documents/users/${user.localId}/links/${code}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!link) return 'not in the list';
    if (!isRecent(Date.parse(link.createTime))) return 'in the list already';
    return sayOnce(`added ${user.localId} ${code}`, user.localId,
      `${who} added a prototype: **${plain(link.fields.name.stringValue)}**\n${SITE}/${code}`);
  }

  return async function handle(req, res) {
    const answer = status => { res.writeHead(status, { 'Cache-Control': 'no-store' }).end(); };
    if (req.method !== 'POST') { answer(405); return; }
    try {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > MAX_BODY) { answer(413); return; }
      }
      let message;
      try { message = JSON.parse(body); } catch {}
      if (!message || typeof message !== 'object') { answer(400); return; }
      const outcome = await take(message);
      console.log(`${new Date().toISOString()} ${['signin', 'added'].includes(message.event) ? message.event : '?'}: ${outcome}`);
      answer(204); // whether or not it was news
    } catch (err) {
      console.error(err);
      if (!res.headersSent) answer(502);
    }
  };
}
