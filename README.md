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
left out when the prototype's screen is not the device's size.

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
- `/<code>` is a short link: the ten-character code stands for one of the
  addresses here, kept in Firestore at `links/<code>`. **Share**
  gives these: its link has the header hidden (`header=none`), and its embed code
  has `embed=1`. If Firestore cannot be reached, it gives the whole address.
- Adding `&embed=1` shows the prototype with no toolbar, on a clear background, for
  iframes. It takes all the settings below but `header`, and also `&appearance=light` or
  `dark` (the system's without it) and `&muted=1`. It ignores what the browser
  remembers, and with no `frame` it is the screen alone. The iframe needs
  `color-scheme:light` in its style, or a dark page puts a solid colour behind it.
- Adding `&zoom=<percent>` (e.g. `&zoom=75`) sets an explicit zoom percentage.
- `&device=<key>`, `&color=<name>`, `&frame=1` or `0`, `&hand=1` to `4` and `&flip=1`
  (the other hand), `&time=current` (the status bar's clock, 9:41 without it) and
  `&header=0` (or `none`, which does not let it be shown again and turns the
  shortcuts off) say how it is shown. The player keeps all of these, and the zoom, in the address as
  they are changed, and **Share** puts them in its link.

**Share** gives the link and an iframe embed code, both as the prototype is
being shown, for whatever is playing. The iframe is as wide as
where it is put, and as tall as the device with its frame, hand and zoom. A file opened from your computer
has no link: put it somewhere public and paste its link in the same window.

## Short links (Firebase)

The player hosts no prototypes: a short link keeps only the address it stands
for, in Cloud Firestore, in the Firebase project named in `src/config.js`. That
config is public by design; `cloud/firestore.rules` says what is allowed.
Anyone can make a short link, without an account, and nobody can list
them. A code must be the start of its address's own SHA-256, or, for a link made while
signed in, of the account's id, a number and the address. Only the second kind can be
edited or deleted, and only by its account; a deleted one's code is never used again. To give one of the first
kind to an account, set `owner` to the account's id in the link's document, in the console.

## Accounts and My Prototypes

Signing in is with Google only, through Firebase Authentication (`src/account.js`,
a script of its own that embeds and shared links never load). While signed in, each
link that is opened, or copied from **Share**, is kept in the account's list, at
`users/<id>/links/<code>`, which only that account can read or change
(`src/my-links.js`). **Share** there gives its link
and embed code (`/<code>?embed=1` shows a link as an embed, and `?embed=0` an embed as a
link). **Edit** opens it in the player at `?edit=<code>`, where what is
changed is saved to the same link. A prototype opened from its address is edited like
that from the start. Deleting one also stops its short link from working, for
good; one that was made while signed out is no one's, and only leaves the list.

Signing up, signing in and adding a prototype to the list are said in #origami-player in
Discord, with the account's name, and the prototype's name and link. The page tells
`/api/event`, which `.htaccess` passes to a small service in `server/` (PM2's
`origami-player-events`, port 3123). It asks Firebase about the account's token before it
posts, so the page cannot make things up. Locally, `npm run dev` prints what would be said.

The Firebase project needs the Google provider turned on, and the site's domain among
Authentication's authorized domains. `npm run emulators` runs both locally.

The rules are not part of the site's deploy. After changing them:

    npx -y firebase-tools@latest deploy --only firestore:rules --project origami-player

On `localhost` the player uses the Firestore emulator (needs Java) instead, so
that nothing tried there is kept in the real project. `?production` uses the
real one, and `?offline` neither:

    npm run emulators        # in one terminal
    npm run dev              # in another, then http://localhost:5173/

## Not supported yet

- Camera and microphone input, and an on-screen keyboard for text fields
- Particle emitters, maps, Lottie, shaders, clone layers, 3D models and views
- Files that need migrating by a newer Origami first
- Sound playback is implemented but untested; tested in Chrome only
