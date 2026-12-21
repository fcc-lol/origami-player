// Saved prototypes: the file goes to Cloud Storage, and a small record (owner,
// name, size, device) to Firestore. This module is loaded only when saving is
// configured (see config.js), so the Firebase SDK stays out of the main bundle.
import { initializeApp } from 'firebase/app';
import {
  getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithCredential, signOut, connectAuthEmulator,
} from 'firebase/auth';
import {
  getFirestore, doc, getDoc, setDoc, deleteDoc, collection, query, where, getDocs, serverTimestamp,
  connectFirestoreEmulator,
} from 'firebase/firestore';
import { getStorage, ref, uploadBytesResumable, getBytes, deleteObject, connectStorageEmulator } from 'firebase/storage';

/** The largest file that can be saved; the storage rules enforce the same limit. */
export const MAX_BYTES = 50 * 1024 * 1024;

export function createCloud(config, { emulators = false } = {}) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const storage = getStorage(app);
  if (emulators) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8085);
    connectStorageEmulator(storage, '127.0.0.1', 9199);
  }
  const prototypes = collection(db, 'prototypes');

  return {
    get user() { return auth.currentUser; },

    /** Calls back with the signed-in user, or null, now and on every change. */
    onUser(callback) { return onAuthStateChanged(auth, callback); },

    signIn() { return signInWithPopup(auth, new GoogleAuthProvider()); },

    /** Emulator only: signs in as a made-up Google account, with no popup. */
    signInForTesting(email = 'tester@example.com') {
      if (!emulators) throw new Error('Only available with the emulators.');
      const token = JSON.stringify({ sub: email, email, email_verified: true, name: 'Tester' });
      return signInWithCredential(auth, GoogleAuthProvider.credential(token));
    },

    signOut() { return signOut(auth); },

    /**
     * Saves a prototype for the signed-in user and returns its id.
     * @param onProgress called with a fraction from 0 to 1 while uploading
     */
    async save(name, bytes, device, onProgress) {
      const user = auth.currentUser;
      if (!user) throw new Error('Sign in to save.');
      if (bytes.byteLength > MAX_BYTES) throw new Error('This file is larger than 50 MB.');
      const record = doc(prototypes);
      const path = `prototypes/${user.uid}/${record.id}.origami`;
      const task = uploadBytesResumable(ref(storage, path), bytes, { contentType: 'application/octet-stream' });
      if (onProgress) task.on('state_changed', s => onProgress(s.totalBytes ? s.bytesTransferred / s.totalBytes : 0));
      await task;
      try {
        await setDoc(record, {
          owner: user.uid,
          name: String(name).slice(0, 200),
          size: bytes.byteLength,
          path,
          device: device ? { key: String(device.key || ''), width: device.width, height: device.height } : null,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        // Without its record the file cannot be found again; take it back out.
        await deleteObject(ref(storage, path)).catch(() => {});
        throw err;
      }
      return record.id;
    },

    /** Fetches a saved prototype: {id, name, bytes, device}, or null when there is none. */
    async load(id) {
      const snap = await getDoc(doc(prototypes, id));
      if (!snap.exists()) return null;
      const data = snap.data();
      const bytes = new Uint8Array(await getBytes(ref(storage, data.path), MAX_BYTES));
      return { id, name: data.name, bytes, device: data.device };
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

    /** Deletes one of the signed-in user's prototypes; its link stops working. */
    async remove(id) {
      const record = doc(prototypes, id);
      const snap = await getDoc(record);
      if (!snap.exists()) return;
      await deleteDoc(record);
      await deleteObject(ref(storage, snap.data().path)).catch(() => {});
    },
  };
}
