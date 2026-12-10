#!/bin/sh
# One-command setup for threert/walk-street:
#   1. Initializes the ThreeRT engine submodule & installs JS tooling dependencies
#   2. Downloads required CC0 Poly Haven PBR textures & models into engine/assets/polyhaven/
#   3. Links ./assets -> engine/assets (if not already present)
#   4. Builds the native ThreeRT path-tracing binary if not already compiled
set -eu
cd "$(dirname "$0")/.."

echo "[walk-street] 1/4 Initializing ThreeRT engine submodule..."
git submodule update --init --recursive
if [ ! -d "engine/node_modules" ]; then
  (cd engine && npm ci)
fi

echo "[walk-street] 2/4 Fetching CC0 Poly Haven textures & models..."
(cd engine && node tools/fetch-polyhaven.ts --res 2k \
  --textures asphalt_02,brick_wall_10,brushed_concrete,square_tiles,brown_brick_02,painted_brick,white_stucco,worn_cracked_plaster,japanese_cedar_planks,dark_wooden_planks,grey_plaster_02,grey_roof_tiles,wood_peeling_paint_weathered \
  --models potted_plant_01,planter_box_01)

(cd engine && node tools/fetch-polyhaven.ts --res 1k \
  --textures rectangular_facade_tiles,concrete_tile_facade,precast_concrete_wall,beige_wall_001,exterior_wall_cladding,painted_metal_shutter \
  --models potted_plant_02,potted_plant_04,fern_02,utility_box_01,utility_box_02,metal_trash_can,plastic_crate_01,plastic_crate_02,propane_tank,cardboard_box_01,exterior_aircon_unit,security_camera_01)

echo "[walk-street] 3/4 Linking ./assets -> engine/assets..."
if [ ! -e "assets" ]; then
  ln -s engine/assets assets
fi

echo "[walk-street] 4/4 Checking ThreeRT native renderer binary..."
if [ ! -x "engine/renderer/target/release/threert-render" ] && [ -z "${THREERT_RENDER:-}" ]; then
  echo "[walk-street] Building engine/renderer/target/release/threert-render (Rust release build)..."
  (cd engine/renderer && cargo build --release)
fi

echo "[walk-street] Ready! Launch interactive mode with: ./tools/demo.sh golden"
