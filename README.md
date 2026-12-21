# Origami Studio Web Player

Plays Origami Studio prototypes (`.origami` files) in the browser:
https://origami-player.fcc.lol

Drop a file on the page or choose one. It runs in the tab; nothing is uploaded.

The prototype engine is the cross-platform C++ engine from
[origami-oss](https://github.com/facebookincubator/origami-oss) (Apache 2.0),
compiled to WebAssembly (`engine/origami.wasm`). Layers are drawn by a
DOM/CSS/SVG renderer in `src/`. The prototypes in `samples/` come from
origami-oss.

## Develop

    npm install
    npm run build      # builds the site into dist/
    npm start          # serves dist/ at http://localhost:5173/

Pushing to `main` deploys: the server runs `npm run build` and serves `dist/`.
`engine/` holds the compiled engine and is committed.

Keys: R restart, Space pause, M mute, F actual size / fit.

## Links and embeds

- `?file=<url>` opens a hosted `.origami` file (the host must allow
  cross-origin requests). The samples use this, so every sample has a link.
- `?p=<id>` opens a saved prototype (see below).
- Adding `&embed=1` shows the prototype alone, with no toolbar, for iframes.
- Adding `&zoom=<percent>` (e.g. `&zoom=75`) sets an explicit zoom percentage.

**Share** in the toolbar gives the link and an iframe embed code, sized to the
prototype's device, for whatever is playing. A file opened from your computer
has no link until it is saved.

## Saving prototypes (Firebase)

Saving is off until `src/config.js` holds a Firebase web app's config. With
it, people can sign in with Google, save the prototype they have open, see
their saved prototypes on the start page, and delete them. A saved prototype
gets a link that anyone can open; nothing is uploaded unless someone saves.

- The file goes to Cloud Storage at `prototypes/<uid>/<id>.origami` (up to
  50 MB); Firestore keeps a record at `prototypes/<id>` with the owner, name,
  size and device. Prototypes are too large for Firestore documents (1 MiB).
- `cloud/firestore.rules` and `cloud/storage.rules`: anyone with an id can
  read that prototype; only the owner can list, create or delete theirs.
- The Firebase SDK is a separate chunk, loaded only when saving is configured.

To turn it on for a project:

1. In the Firebase console: add a web app, enable Google sign-in, Firestore
   and Cloud Storage, and add the site's domain under Authentication >
   Settings > Authorized domains. Cloud Storage may need the Blaze plan.
2. Paste the web app's config into `src/config.js`.
3. `npx firebase-tools deploy --only firestore:rules,storage --project <id>`
4. Let the site read files from the bucket:
   `gsutil cors set cloud/cors.json gs://<bucket>`

To try it with no Firebase project, run the emulators (needs Java) and open
the page with `?emulator`:

    npm run emulators        # in one terminal
    npm run dev              # in another, then http://localhost:5173/?emulator

With the emulators, "Sign in with Google" opens a made-up account picker.

## Not supported yet

- Text fields (typing into a prototype), camera and microphone input
- Particle emitters, maps, Lottie, shaders, clone layers, 3D models and views
- Files that need migrating by a newer Origami first
- Sound playback is implemented but untested; tested in Chrome only
- Saving has been tried against the Firebase emulators only, not a real project
