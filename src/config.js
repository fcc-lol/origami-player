import { emulated, production } from './firebase.js';

// On localhost, use the Firebase emulators (npm run emulators), so that nothing
// tried there ends up in the real project. Pass ?production to use the real one,
// or ?offline to go without either.
const isLocalhost = ['localhost', '127.0.0.1'].includes(location.hostname);
const searchParams = new URLSearchParams(location.search);
const offline = isLocalhost && searchParams.has('offline');
export const useEmulators = isLocalhost && !offline && !searchParams.has('production');

export const firebaseConfig = offline ? null : useEmulators ? emulated : production;
