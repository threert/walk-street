#!/bin/sh
# Launch the interactive unified walkable Tokyo city in ThreeRT's native real-time path tracer.
# Usage: ./tools/demo.sh [golden|day|dusk|night|flyin]
set -eu
cd "$(dirname "$0")/.."
arg="${1:-golden}"
if [ "$arg" = "flyin" ]; then
  room="walk-golden-flyin"
else
  room="walk-${arg}"
fi
node tools/bundle.ts >/dev/null

pixels_per_point=1
if [ "$(uname -s)" = Darwin ]; then
  pixels_per_point=$(osascript -l JavaScript -e 'ObjC.import("AppKit"); $.NSScreen.mainScreen.backingScaleFactor' 2>/dev/null) || pixels_per_point=1
fi
case "$pixels_per_point" in 2|3) ;; *) pixels_per_point=1 ;; esac
width=${W:-$((1920 / pixels_per_point))}
height=${H:-$((1080 / pixels_per_point))}

if [ -n "${THREERT_RENDER:-}" ] && [ -x "$THREERT_RENDER" ]; then
  BIN="$THREERT_RENDER"
elif [ -x "engine/renderer/target/release/threert-render" ]; then
  BIN="engine/renderer/target/release/threert-render"
elif [ -x "../wt/ThreeRT-three-path/renderer/target/release/threert-render" ]; then
  BIN="../wt/ThreeRT-three-path/renderer/target/release/threert-render"
elif [ -x "../ThreeRT/renderer/target/release/threert-render" ]; then
  BIN="../ThreeRT/renderer/target/release/threert-render"
else
  echo "Error: threert-render not found. Build it with: (cd engine/renderer && cargo build --release)" >&2
  exit 1
fi

exec "$BIN" play out/walk-street.js \
  --assets . \
  --room "$room" \
  --presets engine/presets \
  --width "$width" \
  --height "$height" \
  --scale 1.0 \
  --reconstruction builtin
