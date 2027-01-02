// The Firebase project that short links and accounts are kept in. These values are
// not secrets: access is enforced by the rules in cloud/firestore.rules.
export const production = {
  apiKey: 'AIzaSyDHEA1p_xAP5UThcgbbOGV1gGXdVf9tEec',
  projectId: 'origami-player',
  authDomain: 'origami-player.firebaseapp.com', // where Google's window comes back to
};

// The emulators' (npm run emulators).
export const emulated = {
  apiKey: 'demo-key',
  projectId: 'demo-origami-player',
  authDomain: 'demo-origami-player.firebaseapp.com',
};
