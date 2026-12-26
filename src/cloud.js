// Saved prototypes: an account keeps links to .origami files hosted elsewhere,
// one Firestore document each at prototypes/{id}: the file's address, its name
// and a thumbnail. No file is stored here. (Documents from when files were
// stored, in Bytes chunks at prototypes/{id}/chunks/{index}, can still be
// played and removed; no new ones are made.) This module is loaded lazily,
// only when Firebase is configured (see config.js).
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithCredential,
  signOut,
  connectAuthEmulator,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  query,
  where,
  getDocs,
  serverTimestamp,
  connectFirestoreEmulator,
} from 'firebase/firestore';
import { origamiUrl } from './links.js';

const MAX_PREVIEW_CHARS = 150000;

/** Converts Firebase Auth / Firestore errors into clear, user-facing messages. */
export function friendlyError(err, { emulators = false } = {}) {
  const code = err && err.code ? String(err.code) : '';
  switch (code) {
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a moment and try again.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Allow popups and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for sign-in in Firebase Authentication.';
    case 'auth/network-request-failed':
      return emulators
        ? 'Could not reach the local Firebase emulators. Start them with `npm run emulators`.'
        : 'Network error. Check your connection and try again.';
    case 'permission-denied':
      return 'You do not have permission to perform this action.';
    case 'unavailable':
      return emulators
        ? 'Firestore emulator is not running. Start it with `npm run emulators`.'
        : 'Firestore is temporarily unavailable. Try again in a moment.';
    default:
      return (err && err.message) ? err.message : String(err);
  }
}

function sanitizeDevice(device) {
  if (!device || typeof device !== 'object') return null;
  const width = Number(device.width);
  const height = Number(device.height);
  const scale = Number(device.scale) || 2;
  if (!(width > 0 && height > 0)) return null;
  return {
    key: String(device.key || 'Custom').slice(0, 64),
    label: String(device.label || device.key || 'Custom').slice(0, 64),
    type: String(device.type || 'phone').slice(0, 64),
    width,
    height,
    scale,
  };
}

function sanitizeStats(stats) {
  if (!stats || typeof stats !== 'object') return null;
  return {
    layers: Math.max(0, Math.round(Number(stats.layers) || 0)),
    images: Math.max(0, Math.round(Number(stats.images) || 0)),
    hasAudio: !!stats.hasAudio,
    hasVideo: !!stats.hasVideo,
  };
}

function sanitizePreview(preview) {
  if (typeof preview !== 'string' || !preview) return null;
  if (preview.length > MAX_PREVIEW_CHARS) return null;
  if (!/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(preview)) return null;
  return preview;
}

export function createCloud(config, { emulators = false } = {}) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  if (emulators) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8085);
  }
  const prototypes = collection(db, 'prototypes');

  return {
    emulators,

    get user() { return auth.currentUser; },

    /** Calls back with the signed-in user, or null, now and on every change. */
    onUser(callback) { return onAuthStateChanged(auth, callback); },

    signInWithGoogle() {
      return signInWithPopup(auth, new GoogleAuthProvider());
    },

    /** Emulator only: signs in as a made-up Google account, with no popup. */
    signInForTesting(email = 'tester@example.com') {
      if (!emulators) throw new Error('Only available with the emulators.');
      const token = JSON.stringify({ sub: email, email, email_verified: true, name: 'Tester' });
      return signInWithCredential(auth, GoogleAuthProvider.credential(token));
    },

    signOut() { return signOut(auth); },

    formatError(err) { return friendlyError(err, { emulators }); },

    /**
     * Saves a link to a hosted .origami file for the signed-in user and returns
     * the record's id. Only the address is kept, never the file.
     *
     * @param {object} opts
     * @param {string} opts.name
     * @param {string} opts.url https address of the .origami file
     * @param {object|null} [opts.device]
     * @param {string|null} [opts.preview] data URL thumbnail
     * @param {object|null} [opts.stats] {layers, images, hasAudio, hasVideo}
     */
    async save({ name, url, device = null, preview = null, stats = null } = {}) {
      const user = auth.currentUser;
      if (!user) throw new Error('Sign in to save.');
      const link = origamiUrl(url);
      if (!link) throw new Error('Only an https link to an .origami file can be saved.');
      const record = doc(prototypes);
      const cleanName = String(name || 'Untitled.origami').trim().slice(0, 200) || 'Untitled.origami';
      await setDoc(record, {
        owner: user.uid,
        name: cleanName,
        url: link,
        preview: sanitizePreview(preview),
        device: sanitizeDevice(device),
        stats: sanitizeStats(stats),
        createdAt: serverTimestamp(),
      });
      return record.id;
    },

    /**
     * Fetches a saved prototype: {id, name, url}, or null. One from when files
     * were stored has no url, and comes with its {bytes} instead.
     */
    async load(id) {
      const snap = await getDoc(doc(prototypes, id));
      if (!snap.exists()) return null;
      const data = snap.data();
      if (data.url) return { id, name: data.name, url: data.url };
      const chunksSnap = await getDocs(collection(db, 'prototypes', id, 'chunks'));
      const chunks = chunksSnap.docs.map(d => d.data()).sort((a, b) => a.index - b.index);
      if (chunks.length !== data.chunkCount) {
        throw new Error('This prototype is incomplete or corrupted.');
      }
      const total = chunks.reduce((sum, c) => sum + c.data.toUint8Array().byteLength, 0);
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        const arr = chunk.data.toUint8Array();
        bytes.set(arr, offset);
        offset += arr.byteLength;
      }
      return { id, name: data.name, bytes };
    },

    /** The signed-in user's prototypes, newest first. */
    async list() {
      const user = auth.currentUser;
      if (!user) return [];
      const snap = await getDocs(query(prototypes, where('owner', '==', user.uid)));
      return snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    },

    /** Deletes one of the signed-in user's saved prototypes (and the chunks of one stored as a file). */
    async remove(id) {
      const record = doc(prototypes, id);
      const chunksCol = collection(db, 'prototypes', id, 'chunks');
      const snap = await getDoc(record);
      if (!snap.exists()) return;
      const chunksSnap = await getDocs(chunksCol);
      await deleteDoc(record);
      await Promise.all(chunksSnap.docs.map(d => deleteDoc(d.ref).catch(() => {})));
    },
  };
}
