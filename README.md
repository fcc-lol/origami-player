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

Saving is off in production until `src/config.js` holds a Firebase web app's
config. With it, people can sign in with Google or Email/Password; any local
prototype they open or drop is saved automatically to their account in
Firestore, shown as a preview card on the home page, and given a shareable link
that anyone can open. Example prototypes are shown when signed out or on a
signed-in user's empty state.

- Metadata, device info, layer stats, and a compact WebP preview thumbnail are
  stored at `prototypes/<id>`, and the `.origami` binary is chunked into
  850 KiB `Bytes` documents at `prototypes/<id>/chunks/<index>` (up to 20 MB,
  no Cloud Storage / Blaze plan required).
- `cloud/firestore.rules`: anyone with an id can read that prototype and its
  chunks; only the owner can list, create or delete theirs.
- The Firebase SDK is a separate chunk, loaded only when saving is configured.

To turn it on for a production project:

1. In the Firebase console: add a web app, enable **Google** and
   **Email/Password** sign-in, create a **Cloud Firestore** database, and add
   the site's domain under Authentication > Settings > Authorized domains.
2. Paste the web app's config into `src/config.js`.
3. `npx -y firebase-tools@latest deploy --only firestore:rules --project <id>`

To try it locally with no Firebase project, run the Auth & Firestore emulators
(needs Java) and start the local server — on `localhost`, emulators are used
automatically while `production` is `null`:

    npm run emulators        # in one terminal
    npm run dev              # in another, then http://localhost:5173/

## Not supported yet

- Text fields (typing into a prototype), camera and microphone input
- Particle emitters, maps, Lottie, shaders, clone layers, 3D models and views
- Files that need migrating by a newer Origami first
- Sound playback is implemented but untested; tested in Chrome only
- Saving has been tried against the Firebase emulators only, not a real project
