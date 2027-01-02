// The account: signing in, its picture, and My Prototypes, the links that were opened, or
// copied from Share, while signed in. Each is kept in Firestore at users/<id>/links/<code>
// as {name, query, kind, height, at}; what the short link itself needs is at links/<code>.
import { firebaseConfig, useEmulators } from './config.js';
import { documentName, request } from './firestore.js';
import { displayName } from './links.js';
import { codeFor, isShared } from './short.js';

const $ = id => document.getElementById(id);
const PROFILE = 'origami-player.account'; // so that the picture is there as the page opens

const NONE = 'Prototypes you open or share will be here.';

let user = null; // {id, name, email, photo}
let account = null; // the SDK's side (account.js), once it is asked for
let waiting = []; // opened or copied while signed out: kept if someone signs in on this page

/**
 * Sets it all up. `page` has what the player gives: share(link), edit(link), isEditing(code), deleted(code),
 * signedOut(), complain(text),
 * linksChanged() for when Share's links have to be made again.
 */
export function setUpAccount(page) {
  if (!firebaseConfig) return;
  const dialog = $('my-links'), list = $('my-links-list'), note = $('my-links-note'), menu = $('account-menu');

  let links = null;
  function show(next) {
    const same = (user && user.id) === (next && next.id);
    user = next;
    if (!same) { page.linksChanged(); links = null; } // they are the account's own
    if (!same && !next) page.signedOut();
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
      img.decoding = 'sync'; // there at once when the other header's takes over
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
      if (!next) return;
      for (const entry of waiting.splice(0)) keep(entry);
      refresh().catch(err => console.warn(err)); // there before My Prototypes is opened
    }));
    account.catch(() => { account = null; }); // to be tried again
    return account;
  }

  async function signIn(complain) {
    try {
      const signedIn = await (await connect()).signIn();
      if (signedIn) report('signin');
      return signedIn;
    } catch (err) {
      complain(account ? err.message : 'Could not load the sign in window. Check your connection and try again.');
      return false;
    }
  }

  /** Tells the site's server, which says it in Discord (server/events.mjs). Nothing waits for it. */
  async function report(event, code) {
    try {
      const token = await (await connect()).token();
      await fetch('/api/event', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event, token, code }), keepalive: true,
      });
    } catch (err) { console.warn(err); }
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
  // Off the list and, if it is the account's own, no longer a link: both or neither.
  const remove = (code, own) => ask(':commit', { body: { writes: [
    { delete: documentName(`users/${user.id}/links/${code}`) },
    ...(own ? [{ update: { name: documentName(`links/${code}`), fields: { gone: { booleanValue: true } } } }] : []),
  ] } });
  /** Makes a link of the account's own lead elsewhere. Throws if that cannot be done. */
  async function change(code, query, height) {
    if (!user) throw new Error('Signed out');
    const { fields } = await ask(`users/${user.id}/links/${code}`);
    await ask(':commit', { body: { writes: [
      { update: { name: documentName(`links/${code}`), fields: { query: { stringValue: query }, owner: { stringValue: user.id } } } },
      {
        update: { name: documentName(`users/${user.id}/links/${code}`), fields: {
          ...fields, query: { stringValue: query }, height: { integerValue: String(height) },
        } },
        updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }],
      },
    ] } });
    noteLink(code, { name: fields.name.stringValue, kind: fields.kind.stringValue, query, height });
  }
  /** Who a new link is for: {id, token}, or null if no one is signed in. */
  async function owner() {
    if (!user) return null;
    try {
      const token = await (await connect()).token();
      return user && { id: user.id, token };
    } catch (err) { console.warn(err); return null; }
  }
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

  // `links` is the list as it is known, or null: loaded with the page, kept up with what is done
  // here, and checked each time it is opened for what was done elsewhere.
  let edits = 0, refreshing = null;
  function refresh() {
    refreshing ||= (async () => {
      for (;;) {
        if (!user) throw new Error('Signed out');
        const { id } = user, before = edits;
        const all = await load();
        if (!user || user.id !== id || edits !== before) continue; // it may be out of date already
        links = all;
        return;
      }
    })().finally(() => { refreshing = null; });
    return refreshing;
  }
  /** Notes what became of a link here: its new entry, or null if it was deleted. */
  function noteLink(code, entry) {
    edits++;
    if (!links) return;
    links = links.filter(link => link.code !== code);
    if (entry) links.unshift({ ...entry, code, name: displayName(entry.name), height: entry.height || 0, at: new Date() });
  }

  /**
   * Keeps a link: {code, name, query, kind, height}. Its kind is 'file' for a prototype
   * that was opened, whose code is made here, or 'link' or 'embed' for what was
   * copied from Share. `kept` is told its code once it is in the list, or null.
   */
  async function keep({ kept, ...entry }) {
    if (!entry.code && entry.kind !== 'file') return; // a whole address, given when a short one could not be had
    if (!user) {
      waiting = [...waiting.filter(e => e.query !== entry.query || e.kind !== entry.kind), { ...entry, kept }];
      return;
    }
    let code = null;
    try {
      code = entry.code || await codeFor(entry.query, await owner());
      if (code && user) {
        await save({ ...entry, code });
        noteLink(code, entry);
        report('added', code); // the server leaves out one that was there already
      }
    } catch (err) {
      code = null;
      console.warn(err);
      if (entry.kind !== 'file') showShareNote('This link could not be saved to My Prototypes.');
    }
    if (kept) kept(code);
  }
  /** Whether a link is in the account's list. Taken to be, if that cannot be asked. */
  async function has(code) {
    try { await refresh(); } catch (err) { console.warn(err); return true; }
    return !!links && links.some(link => link.code === code);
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
    text.className = 'link-text';
    name.className = 'link-name';
    name.textContent = link.name;
    url.className = 'link-url';
    const open = page.isEditing(link.code);
    url.textContent = open ? `This Prototype · ${link.code}` : link.code;
    text.append(name, url);
    const share = button('btn', 'Share', () => page.share(link));
    share.setAttribute('aria-label', `Share ${link.name}`);
    const edit = button('btn', 'Edit', async () => {
      edit.disabled = true;
      note.textContent = '';
      try {
        if (!await isShared(link.code, link.query, user.id)) { page.edit(link); return; }
        note.textContent = 'This link was made without an account, so it cannot be edited.';
      } catch (err) {
        console.warn(err);
        note.textContent = 'This link could not be opened. Try again.';
      } finally {
        edit.disabled = false;
      }
    });
    edit.setAttribute('aria-label', `Edit ${link.name}`);
    const del = button('btn destructive', 'Delete', async () => {
      del.disabled = true;
      note.textContent = '';
      let stillWorks;
      try {
        stillWorks = await isShared(link.code, link.query, user.id);
        await remove(link.code, !stillWorks);
        noteLink(link.code, null);
        drawn = looks();
      } catch (err) {
        console.warn(err);
        del.disabled = false;
        note.textContent = 'This link could not be deleted. Try again.';
        return;
      }
      page.deleted(link.code);
      page.linksChanged();
      const next = li.nextElementSibling || li.previousElementSibling;
      li.remove();
      (next ? next.querySelector('.destructive') : $('my-links-title')).focus();
      if (stillWorks) note.textContent = 'Removed from your list. That link was made without an account, so it still works.';
      else if (!next) note.textContent = NONE;
    });
    del.setAttribute('aria-label', `Delete ${link.name}`);
    const buttons = document.createElement('div');
    buttons.className = 'link-buttons';
    buttons.append(share, ...(open ? [] : [edit]), del);
    li.append(text, buttons);
    return li;
  }

  let drawn = ''; // what the rows show, so that they are left alone if it is the same
  const looks = () => JSON.stringify(links.map(({ at, ...link }) => link));
  function draw() {
    drawn = looks();
    list.replaceChildren(...links.map(row));
    note.textContent = links.length ? '' : NONE;
  }
  let asked = 0;
  async function openLinks() {
    const here = ++asked;
    note.textContent = '';
    if (links) draw(); else list.replaceChildren();
    dialog.classList.toggle('loading', !links);
    dialog.showModal();
    try {
      await refresh();
      if (here === asked && dialog.open && (dialog.classList.contains('loading') || looks() !== drawn)) draw();
    } catch (err) {
      console.warn(err);
      if (here === asked && !links) note.textContent = 'Your prototypes could not be loaded. Check your connection and try again.';
    } finally {
      if (here === asked) dialog.classList.remove('loading');
    }
  }

  // ---- the picture's menu ----

  for (const b of document.querySelectorAll('.account-btn')) {
    // On the way to My Prototypes: the list is brought up to date.
    for (const type of ['pointerenter', 'focus']) b.addEventListener(type, () => { if (user) refresh().catch(err => console.warn(err)); });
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
  return { keep, change, owner, has, get signedIn() { return !!user; }, get account() { return connect(); } };
}
