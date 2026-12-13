#!/bin/sh
# Rebuild the optional YouTube browser bundle without adding dependencies to normal browsing.
set -eu
cd "$(dirname "$0")/.."
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp scripts/yt-media-entry.mjs "$work/entry.mjs"
npm install --prefix "$work" --no-audit --no-fund --ignore-scripts \
  googlevideo@5.2.0 mediabunny@1.66.7 @bufbuild/protobuf@2.17.0 esbuild@0.28.2
"$work/node_modules/.bin/esbuild" "$work/entry.mjs" --bundle --minify --format=iife \
  --target=chrome120 --outfile="$work/yt-media.js"
node --check "$work/yt-media.js"
cp "$work/yt-media.js" shared/yt-media.js
