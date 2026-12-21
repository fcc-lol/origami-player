// Saving prototypes uses Firebase (Auth + Cloud Firestore). It is off in
// production until `production` below holds a Firebase web app's config; the
// page then shows sign-in, "Your prototypes" and automatic saving. These values
// are not secrets: access is enforced by the rules in cloud/firestore.rules.
//
// const production = {
//   apiKey: '…',
//   authDomain: '<project>.firebaseapp.com',
//   projectId: '<project>',
//   appId: '…',
// };
const production = null;

// On localhost, use the Firebase emulators (npm run emulators) automatically
// while `production` is not configured, or whenever ?emulator is in the URL.
// Pass ?offline to test the logged-out local-only mode without emulators.
const isLocalhost = ['localhost', '127.0.0.1'].includes(location.hostname);
const searchParams = new URLSearchParams(location.search);
export const useEmulators =
  isLocalhost && !searchParams.has('offline') && (searchParams.has('emulator') || !production);

export const firebaseConfig = useEmulators
  ? {
      apiKey: 'demo-key',
      authDomain: 'demo-origami-player.firebaseapp.com',
      projectId: 'demo-origami-player',
    }
  : production;
