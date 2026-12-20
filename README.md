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

## Not supported yet

- Text fields (typing into a prototype), camera and microphone input
- Particle emitters, maps, Lottie, shaders, clone layers, 3D models and views
- Files that need migrating by a newer Origami first
- Sound playback is implemented but untested; tested in Chrome only
