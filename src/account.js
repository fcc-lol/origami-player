// Signing in with Google, through Firebase Authentication. This is a script of its
// own (see build.mjs), so that playing a prototype does not wait for the SDK.
import { initializeApp } from 'firebase/app';
import {
  initializeAuth, connectAuthEmulator, onAuthStateChanged, signInWithPopup, signInWithCredential, signOut,
  browserPopupRedirectResolver, browserLocalPersistence, indexedDBLocalPersistence, GoogleAuthProvider,
} from 'firebase/auth';

// Closing Google's window is an answer, not a problem.
const CHANGED_MIND = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled'];
const PROBLEMS = {
  'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site and try again.',
  'auth/network-request-failed': 'Could not reach Google. Check your connection and try again.',
  'auth/too-many-requests': 'Too many tries. Wait a moment and try again.',
};

/** Calls onUser with {name, email, photo}, or null, now and whenever it changes. */
export function connect(config, emulators, onUser) {
  const auth = initializeAuth(initializeApp(config), {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
    popupRedirectResolver: browserPopupRedirectResolver,
  });
  if (emulators) connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  onAuthStateChanged(auth, user => onUser(user && {
    id: user.uid, name: user.displayName || user.email || 'Account', email: user.email || '', photo: user.photoURL || '',
  }));
  return {
    /** Resolves to whether someone signed in; throws with words to show if it went wrong. */
    async signIn() {
      const google = new GoogleAuthProvider();
      google.setCustomParameters({ prompt: 'select_account' });
      try {
        await signInWithPopup(auth, google);
        return true;
      } catch (err) {
        if (CHANGED_MIND.includes(err.code)) return false;
        console.warn(err);
        throw new Error(PROBLEMS[err.code] || 'Could not sign in. Try again.');
      }
    },
    signOut: () => signOut(auth),
    async token() {
      await auth.authStateReady(); // it may still be finding out who is signed in
      return auth.currentUser.getIdToken();
    },
    // With the emulator only: a made-up account, without the window.
    test: emulators ? claims => signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify(claims))) : null,
  };
}
