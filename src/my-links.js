// The account: signing in, its picture, and My Prototypes, the links that were opened, or
// copied from Share, while signed in. Each is kept in Firestore at users/<id>/links/<code>
// as {name, query, kind, height, at}; what the short link itself needs is at links/<code>.
import { firebaseConfig, useEmulators } from './config.js';
import { documentName, request } from './firestore.js';
import { displayName } from './links.js';

const $ = id => document.getElementById(id);
const PROFILE = 'origami-player.account'; // so that the picture is there as the page opens

let user = null; // {id, name, email, photo}
let account = null; // the SDK's side (account.js), once it is asked for
let waiting = []; // opened or copied while signed out: kept if someone signs in on this page

/**
 * Sets it all up. `page` has what the player gives: addressFor(code),
 * embedCode(address, name, height), copy(text promise), showCopied(button, label), complain(text).
 */
export function setUpAccount(page) {
  if (!firebaseConfig) return;
  const dialog = $('my-links'), list = $('my-links-list'), note = $('my-links-note'), menu = $('account-menu');

  function show(next) {
    user = next;
    try { if (user) localStorage.setItem(PROFILE, JSON.stringify(user)); else localStorage.removeItem(PROFILE); } catch {}
    $('sign-in').hidden = !!user;
    for (const button of document.querySelectorAll('.account-btn')) {
      button.hidden = !user;
      button.replaceChildren();
      if (!user) continue;
      button.textContent = user.name.trim()[0].toUpperCase();
      if (!user.photo) continue;
      const img = new Image();
      img.alt = '';
      img.draggable = false;
      img.referrerPolicy = 'no-referrer'; // Google refuses some pictures to other sites
      img.onerror = () => img.remove(); // the letter is under it
      img.src = user.photo;
      button.append(img);
    }
    $('account-name').textContent = user ? user.name : '';
    $('account-email').textContent = user && user.email !== user.name ? user.email : '';
    showShareNote();
    if (user) return;
    menu.hidePopover();
    if (dialog.open) dialog.close();
  }

  function connect() {
    // Its address is put in by build.mjs, with its version.
    account ||= import(ACCOUNT_SCRIPT).then(m => m.connect(firebaseConfig, useEmulators, next => {
      show(next);
      if (next) for (const entry of waiting.splice(0)) keep(entry);
    }));
    account.catch(() => { account = null; }); // to be tried again
    return account;
  }

  async function signIn(complain) {
    try {
      return await (await connect()).signIn();
    } catch (err) {
      complain(account ? err.message : 'Could not load the sign in window. Check your connection and try again.');
      return false;
    }
  }

  // ---- Firestore ----

  const ask = async (path, options) => {
    const r = await request(path, { ...options, token: await (await connect()).token() });
    if (!r.ok) throw new Error(`My Prototypes: ${r.status}`);
    return r.json();
  };
  const save = ({ code, name, query, kind, height }) => ask(':commit', { body: { writes: [{
    update: { name: documentName(`users/${user.id}/links/${code}`), fields: {
      name: { stringValue: name.slice(0, 200) }, query: { stringValue: query },
      kind: { stringValue: kind }, height: { integerValue: String(height || 0) },
    } },
    updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }],
  }] } });
  const remove = code => ask(`users/${user.id}/links/${code}`, { method: 'DELETE' });
  async function load() {
    const all = [];
    let pageToken = '';
    do {
      const answer = await ask(`users/${user.id}/links`, { search: { pageSize: 300, ...(pageToken && { pageToken }) } });
      for (const { name: path, fields } of answer.documents || []) {
        all.push({
          code: path.split('/').pop(), name: displayName(fields.name.stringValue), query: fields.query.stringValue,
          kind: fields.kind.stringValue, height: Number(fields.height.integerValue), at: new Date(fields.at.timestampValue),
        });
      }
      pageToken = answer.nextPageToken;
    } while (pageToken);
    return all.sort((a, b) => b.at - a.at);
  }

  /**
   * Keeps a link: {code, name, query, kind, height}. Its kind is 'file' for a prototype
   * that was opened, or 'link' or 'embed' for what was copied from Share.
   */
  async function keep(entry) {
    if (!entry.code) return; // a whole address, given when a short one could not be had
    if (!user) {
      waiting = [...waiting.filter(e => e.code !== entry.code), entry];
      return;
    }
    try {
      await save(entry);
    } catch (err) {
      console.warn(err);
      if (entry.kind !== 'file') showShareNote('This link could not be saved to My Prototypes.');
    }
  }

  // ---- under the links in Share ----

  function textButton(label, run) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'text-btn';
    button.textContent = label;
    button.onclick = run;
    return button;
  }
  function showShareNote(problem) {
    const p = $('share-note');
    p.classList.toggle('error', !!problem);
    if (problem) p.textContent = problem;
    else if (user) p.replaceChildren();
    else p.replaceChildren(textButton('Sign in with Google', () => signIn(showShareNote)), ' to keep a list of your prototypes.');
  }
  $('share').addEventListener('close', () => showShareNote());

  // ---- My Prototypes ----

  function button(className, label, run) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.textContent = label;
    b.onclick = () => run(b);
    return b;
  }
  function row(link) {
    const li = document.createElement('li');
    const text = document.createElement('div'), name = document.createElement('p'), url = document.createElement('p');
    const address = page.addressFor(link.code);
    text.className = 'link-text';
    name.className = 'link-name';
    name.textContent = link.name;
    url.className = 'link-url';
    url.textContent = address.replace(/^https?:\/\//, '');
    text.append(name, url);
    const copy = button('btn', 'Copy', async b => {
      try {
        await page.copy(Promise.resolve(link.kind === 'embed' ? page.embedCode(address, link.name, link.height) : address));
        page.showCopied(b, 'Copy');
      } catch (err) { console.warn(err); note.textContent = 'Your browser did not allow copying.'; }
    });
    copy.setAttribute('aria-label', `Copy ${link.name}`);
    const del = button('btn destructive', 'Delete', async () => {
      del.disabled = true;
      note.textContent = '';
      try {
        await remove(link.code);
      } catch (err) {
        console.warn(err);
        del.disabled = false;
        note.textContent = 'This link could not be deleted. Try again.';
        return;
      }
      const undo = button('btn', 'Undo', async () => {
        undo.disabled = true;
        try { await save(link); li.replaceWith(row(link)); } catch (err) { console.warn(err); undo.disabled = false; note.textContent = 'This link could not be put back. Try again.'; }
      });
      const gone = document.createElement('div');
      gone.className = 'link-gone';
      gone.textContent = 'Deleted. The link still works.';
      li.replaceChildren(gone, undo);
      undo.focus();
    });
    del.setAttribute('aria-label', `Delete ${link.name}`);
    li.append(text, copy, del);
    return li;
  }

  let asked = 0;
  async function openLinks() {
    const here = ++asked;
    note.textContent = '';
    list.replaceChildren();
    dialog.classList.add('loading');
    dialog.showModal();
    try {
      const links = await load();
      if (here !== asked) return;
      list.replaceChildren(...links.map(row));
      if (!links.length) note.textContent = 'Prototypes you open or share will be here.';
    } catch (err) {
      console.warn(err);
      if (here === asked) note.textContent = 'Your prototypes could not be loaded. Check your connection and try again.';
    } finally {
      if (here === asked) dialog.classList.remove('loading');
    }
  }

  // ---- the picture's menu ----

  for (const b of document.querySelectorAll('.account-btn')) {
    b.addEventListener('click', () => { // before the menu opens
      const r = b.getBoundingClientRect();
      menu.style.top = `${r.bottom + 8}px`;
      menu.style.right = `${document.documentElement.clientWidth - r.right}px`;
    });
  }
  menu.addEventListener('click', ev => { if (ev.target.closest('.menu-item')) menu.hidePopover(); }, true);
  addEventListener('resize', () => menu.hidePopover());
  $('my-links-open').onclick = openLinks;
  $('my-links-close').onclick = () => dialog.close();
  $('sign-out').onclick = async () => {
    try { await (await connect()).signOut(); waiting = []; } catch (err) { console.warn(err); page.complain('Could not sign out. Try again.'); }
  };
  $('sign-in').onclick = () => signIn(page.complain);

  let known = null;
  try { known = JSON.parse(localStorage.getItem(PROFILE)); } catch {}
  show(known && known.id && known.name ? known : null);
  // Loaded ahead, or the browser may not take Google's window for the click's doing.
  setTimeout(() => connect().catch(() => {}), known ? 0 : 1500);
  return { keep, get account() { return connect(); } };
}
