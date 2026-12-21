// Saved prototypes: everything is stored in Cloud Firestore — a metadata +
// thumbnail document at prototypes/{id}, and the .origami file split into raw
// Bytes chunks at prototypes/{id}/chunks/{index}. This module is loaded lazily
// only when Firebase is configured (see config.js).
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithCredential,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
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
  Bytes,
  connectFirestoreEmulator,
} from 'firebase/firestore';

/** Max file size stored in Firestore chunks (~20 MiB = up to 24 × 850 KiB chunks). */
export const MAX_BYTES = 20 * 1024 * 1024;
/** Raw binary bytes per Firestore chunk document (safely below 1 MiB doc limit). */
export const CHUNK_BYTES = 850 * 1024;
const MAX_CHUNKS = 25;
const MAX_PREVIEW_CHARS = 150000;

/** Converts Firebase Auth / Firestore errors into clear, user-facing messages. */
export function friendlyError(err, { emulators = false } = {}) {
  const code = err && err.code ? String(err.code) : '';
  switch (code) {
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Choose a password with at least 6 characters.';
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

    signIn() {
      return signInWithPopup(auth, new GoogleAuthProvider());
    },

    signInWithEmail(email, password) {
      return signInWithEmailAndPassword(auth, email.trim(), password);
    },

    async signUpWithEmail(email, password, displayName = '') {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const cleanName = String(displayName || '').trim().slice(0, 80);
      if (cleanName) {
        await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
      }
      return cred;
    },

    resetPassword(email) {
      return sendPasswordResetEmail(auth, email.trim());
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
     * Saves a prototype for the signed-in user directly to Firestore and returns its id.
     * Chunks are written first, then the parent metadata document.
     *
     * @param {object} opts
     * @param {string} opts.name
     * @param {Uint8Array} opts.bytes
     * @param {object|null} [opts.device]
     * @param {string|null} [opts.preview] data URL thumbnail
     * @param {object|null} [opts.stats] {layers, images, hasAudio, hasVideo}
     * @param {(fraction: number) => void} [opts.onProgress]
     */
    async save({ name, bytes, device = null, preview = null, stats = null, onProgress } = {}) {
      const user = auth.currentUser;
      if (!user) throw new Error('Sign in to save.');
      if (!(bytes instanceof Uint8Array) || !bytes.byteLength) throw new Error('This file is empty.');
      if (bytes.byteLength > MAX_BYTES) {
        throw new Error(`This file is larger than ${Math.round(MAX_BYTES / (1024 * 1024))} MB.`);
      }

      const chunkCount = Math.ceil(bytes.byteLength / CHUNK_BYTES);
      if (chunkCount > MAX_CHUNKS) {
        throw new Error(`This file exceeds the ${Math.round(MAX_BYTES / (1024 * 1024))} MB limit.`);
      }

      const record = doc(prototypes);
      const chunksCol = collection(db, 'prototypes', record.id, 'chunks');
      const writtenChunkIds = [];
      const totalSteps = chunkCount + 1;

      if (onProgress) onProgress(0);

      try {
        for (let i = 0; i < chunkCount; i++) {
          const start = i * CHUNK_BYTES;
          const slice = bytes.subarray(start, Math.min(start + CHUNK_BYTES, bytes.byteLength));
          const chunkId = String(i);
          await setDoc(doc(chunksCol, chunkId), {
            owner: user.uid,
            index: i,
            data: Bytes.fromUint8Array(slice),
          });
          writtenChunkIds.push(chunkId);
          if (onProgress) onProgress((i + 1) / totalSteps);
        }

        const cleanName = String(name || 'Untitled.origami').trim().slice(0, 200) || 'Untitled.origami';
        await setDoc(record, {
          owner: user.uid,
          name: cleanName,
          size: bytes.byteLength,
          chunkCount,
          preview: sanitizePreview(preview),
          device: sanitizeDevice(device),
          stats: sanitizeStats(stats),
          createdAt: serverTimestamp(),
        });
        if (onProgress) onProgress(1);
      } catch (err) {
        // Clean up any chunks written before failure.
        await Promise.all(
          writtenChunkIds.map(id => deleteDoc(doc(chunksCol, id)).catch(() => {}))
        );
        throw err;
      }

      return record.id;
    },

    /** Fetches a saved prototype: {id, name, bytes, device, preview, stats}, or null. */
    async load(id) {
      const recordRef = doc(prototypes, id);
      const chunksCol = collection(db, 'prototypes', id, 'chunks');
      const [snap, chunksSnap] = await Promise.all([getDoc(recordRef), getDocs(chunksCol)]);
      if (!snap.exists()) return null;
      const data = snap.data();
      const chunks = chunksSnap.docs
        .map(d => d.data())
        .sort((a, b) => a.index - b.index);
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
      return {
        id,
        name: data.name,
        bytes,
        device: data.device || null,
        preview: data.preview || null,
        stats: data.stats || null,
      };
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

    /** Deletes one of the signed-in user's prototypes and all its binary chunks. */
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
