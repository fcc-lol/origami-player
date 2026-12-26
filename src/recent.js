// The local file a tab is playing, kept in this browser so that reloading the
// page plays it again. Each tab has its own; nothing leaves the computer.
const DAY = 24 * 60 * 60 * 1000;
const TAB = 'origami-player.tab';

function store(mode, run) {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open('origami-player', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('files');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const tx = db.transaction('files', mode);
      const request = run(tx.objectStore('files'));
      tx.oncomplete = () => { db.close(); resolve(request && request.result); };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

/** Keeps the file for this tab, and clears out those of tabs long gone. */
export async function remember(name, bytes) {
  try {
    const id = sessionStorage.getItem(TAB) || crypto.randomUUID();
    await store('readwrite', files => {
      const all = files.openCursor();
      all.onsuccess = () => {
        const at = all.result;
        if (!at) return;
        if (at.key !== id && Date.now() - at.value.time > DAY) at.delete();
        at.continue();
      };
      files.put({ name, bytes, time: Date.now() }, id);
    });
    sessionStorage.setItem(TAB, id);
  } catch {} // A private window or a full disk: it is only not kept.
}

/** The file this tab was playing, {name, bytes}, or null. */
export async function recall() {
  try {
    const id = sessionStorage.getItem(TAB);
    return (id && await store('readonly', files => files.get(id))) || null;
  } catch { return null; }
}

export async function forget() {
  try {
    const id = sessionStorage.getItem(TAB);
    if (!id) return;
    sessionStorage.removeItem(TAB);
    await store('readwrite', files => files.delete(id));
  } catch {}
}
