// Saving prototypes uses Firebase (sign-in, Firestore and Cloud Storage). It is
// off until `production` below holds a Firebase web app's config; the page then
// shows sign-in, "Your prototypes" and "Save and get a link". These values are
// not secrets: access is decided by the rules in cloud/.
//
// const production = {
//   apiKey: '…',
//   authDomain: '<project>.firebaseapp.com',
//   projectId: '<project>',
//   storageBucket: '<project>.firebasestorage.app',
//   appId: '…',
// };
const production = null;

// On localhost, ?emulator runs against the Firebase emulators instead
// (npm run emulators), with a made-up project and no account needed.
export const useEmulators =
  ['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('emulator');

export const firebaseConfig = useEmulators
  ? {
      apiKey: 'demo-key',
      authDomain: 'demo-origami-player.firebaseapp.com',
      projectId: 'demo-origami-player',
      storageBucket: 'demo-origami-player.appspot.com',
    }
  : production;
