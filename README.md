# Origami Studio Web Player

Plays Origami Studio prototypes (`.origami` files) in the browser:
https://origami-player.fcc.lol

Drop an `.origami` file on the page, choose one, or paste a link to one. It
runs in the tab; nothing is uploaded.

The prototype engine is the cross-platform C++ engine from
[origami-oss](https://github.com/facebookincubator/origami-oss) (Apache 2.0),
compiled to WebAssembly (`engine/origami.wasm`). Layers are drawn by a
DOM/CSS/SVG renderer in `src/`. The prototypes in `samples/` come from
origami-oss.

## Develop

    npm install
    npm run build      # builds the site into dist/
    npm start          # serves dist/ at http://localhost:5173/
    npm run dev        # the same, rebuilding and reloading the page on changes

Pushing to `main` deploys: the server runs `npm run build` and serves `dist/`.
`engine/` holds the compiled engine and is committed.

Keys: R restart, M mute, F actual size / fit.

## Devices, the touch cursor and typing

A prototype plays inside the frame of the device it was made for, as in
Origami's own viewer. **Device** in the menu plays it on any other of
Origami's devices, picks the frame's colour, or hides the frame. The frame is
left out when the prototype's screen is not the device's size, and in embeds.

**Appearance** in the menu makes the player light, dark or as the system is, and
is remembered in the browser. A prototype that reads the appearance from Device
Info is given the same one.

Shortcuts: Command-R (or Option-R) restart, Option-M mute, Option-D the device's
frame, Option-H each hand in turn, Option-F the header (Control and Alt off a Mac). Command-Shift-R
reloads the page.

On a touch device the pointer is Origami's touch point, a ring that fills when
it presses; on a computer it is the cursor the prototype's Mouse Cursor patch
asks for. Tapping a text field takes the keyboard: what is typed goes into the
field, and Return is its action key. No on-screen keyboard is drawn.

`assets/devices/` holds the frames and `index.json`, the list of devices. They
are built from origami-oss's device bundles and committed; to rebuild them
(needs `cwebp` and ImageMagick):

    node tools/devices.mjs <origami-oss>/Apps/Diamond/Editor/ViewerEditorLib/ViewerEditorLib/Devices

`assets/hands/` holds the hands that can hold a device, built by
`tools/hands.mjs`. `assets/cursor/` holds the touch point's two images, also from origami-oss.

## Links and embeds

- `?file=<url>` opens a hosted `.origami` file: an https link whose path ends
  in `.origami`, on a host that allows cross-origin requests. The samples use
  this, so every sample has a link.
- `?p=<id>` opens a saved link (see below).
- `#<code>` is a short link: the ten-character code stands for one of the
  addresses here, kept in Firestore at `links/<code>`. **Share**
  gives these, always with the header hidden (`header=none`). Until Firebase is
  set up (see below), or if it cannot be reached, it gives the whole address.
- Adding `&embed=1` shows the prototype alone, with no toolbar, for iframes.
- Adding `&zoom=<percent>` (e.g. `&zoom=75`) sets an explicit zoom percentage.
- `&device=<key>`, `&color=<name>`, `&frame=1` or `0`, `&hand=1` to `4` and `&flip=1`
  (the other hand), `&time=current` (the status bar's clock, 9:41 without it) and
  `&header=0` (or `none`, which does not let it be shown again and turns the
  shortcuts off) say how it is shown. The player keeps all of these, and the zoom, in the address as
  they are changed, and **Share** puts them in its link.

**Share** gives the link and an iframe embed code, sized to the
prototype's device, for whatever is playing. A file opened from your computer
has no link: put it somewhere public and paste its link in the same window.

## Saving links (Firebase)

The page offers no sign-in or **Save link** button at present; the code behind them
is still here, and links saved earlier still open.

The player hosts no prototypes. Saving is off until `src/config.js` holds a
Firebase web app's config. With it, people can sign in with Google
and, while playing a prototype opened by its link, choose
**Save link**: the link is kept in their account in Firestore, shown as a
preview card on the home page, and given a short `?p=<id>` address. The file
stays where it is hosted; if it goes from there, the saved link stops playing.

- The file's address, its name, device info, layer stats and a compact WebP
  preview thumbnail are stored at `prototypes/<id>`. Nothing else is.
- `cloud/firestore.rules`: anyone with an id can read that record; only the
  owner can list, create or delete theirs, and only an https address ending in
  `.origami` is accepted.
- Short links need no account: anyone can make one, and nobody can list, change
  or delete them. A code must be the start of its address's own SHA-256.
- Prototypes saved when the player stored files (as `Bytes` chunks at
  `prototypes/<id>/chunks/<index>`) still play and can be deleted by their
  owner. No new ones can be made.
- The Firebase SDK is a separate chunk, loaded only when saving is configured.

To turn it on for a production project:

1. In the Firebase console: add a web app, enable **Google** sign-in,
   create a **Cloud Firestore** database, and add
   the site's domain under Authentication > Settings > Authorized domains.
2. Paste the web app's config into `src/config.js`.
3. `npx -y firebase-tools@latest deploy --only firestore:rules --project <id>`

To try it locally with no Firebase project, run the Auth & Firestore emulators
(needs Java) and start the local server — on `localhost`, emulators are used
automatically while `production` is `null`:

    npm run emulators        # in one terminal
    npm run dev              # in another, then http://localhost:5173/

## Not supported yet

- Camera and microphone input, and an on-screen keyboard for text fields
- Particle emitters, maps, Lottie, shaders, clone layers, 3D models and views
- Files that need migrating by a newer Origami first
- Sound playback is implemented but untested; tested in Chrome only
- Saving has been tried against the Firebase emulators only, not a real project
