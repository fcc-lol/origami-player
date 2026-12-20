#!/bin/bash
# Usage: test/run.sh <test.mjs> [args...]  (bundles the test with esbuild, runs it in Node)
cd "$(dirname "$0")/.." && t="$1" && shift
node_modules/.bin/esbuild "$t" --bundle --format=esm --platform=node --alias:dflatbuffers=flatbuffers \
  --external:../engine/origami.js --outfile="test/out-$(basename "$t")" --log-level=error --log-limit=5 \
  && node "test/out-$(basename "$t")" "$@"
