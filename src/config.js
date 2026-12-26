// Short links are kept in Cloud Firestore, in the Firebase project below. These
// values are not secrets: access is enforced by the rules in cloud/firestore.rules.
const production = {
  apiKey: 'AIzaSyDHEA1p_xAP5UThcgbbOGV1gGXdVf9tEec',
  authDomain: 'origami-player.firebaseapp.com',
  projectId: 'origami-player',
  appId: '1:900926629939:web:19bf80e9987e7fe60e9b46',
};

// On localhost, use the Firebase emulators (npm run emulators), so that nothing
// tried there ends up in the real project. Pass ?production to use the real one,
// or ?offline to go without either.
const isLocalhost = ['localhost', '127.0.0.1'].includes(location.hostname);
const searchParams = new URLSearchParams(location.search);
const offline = isLocalhost && searchParams.has('offline');
export const useEmulators = isLocalhost && !offline && !searchParams.has('production');

export const firebaseConfig = offline ? null : useEmulators
  ? {
      apiKey: 'demo-key',
      authDomain: 'demo-origami-player.firebaseapp.com',
      projectId: 'demo-origami-player',
    }
  : production;
