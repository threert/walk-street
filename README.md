# Walk Street — Unified Walkable Tokyo in ThreeRT

A single continuous, real-time hardware path-traced 3D Tokyo cityscape built on [ThreeRT](https://github.com/meshy-dev/ThreeRT). All four scales below — from a 1.65 m eye-level walkable shopping street to Shitamachi rooftops, a multi-level railway junction with live crossing bullet trains, and a 3.6 km backlit skyline with a curved Shuto Expressway interchange — coexist seamlessly in **one unified scene** (`--room walk-golden`) under one shared physical atmosphere.

![Backlit Tokyo Skyline & Curved Shuto Expressway](docs/img/01-aerial-skyline.jpg)

| Shitamachi Rooftops (19 m) | Multi-Level Railway Viaduct & Bullet Trains (55 m) |
| :---: | :---: |
| ![Shitamachi Rooftops](docs/img/02-shitamachi-rooftops.jpg) | ![Multi-Level Railway Viaduct](docs/img/03-railway-viaduct.jpg) |

![Aoyama-Koji Walkable Shopping Street (1.65 m)](docs/img/04-aoyama-street.jpg)

| Late Sunset · Shitamachi Rooftops (1080p) | Rainy Neon Night · Aoyama-Koji Street (1080p) |
| :---: | :---: |
| ![Shitamachi Rooftops at Late Sunset](docs/img/05-rooftops-sunset.jpg) | ![Aoyama-Koji Street on a Rainy Neon Night](docs/img/06-aoyama-rainy-night.jpg) |

*All six stills above come from the exact same unified `out/walk-street.js` scene rendered on Apple M3 Max Metal hardware ray tracing (~4.37M instanced triangles, 76.4 MB BLAS), with continuous dynamic atmosphere and weather transitions from daylight to rainy neon night.*

---

## Unified Four-Zone Architecture

Every view is simply a different camera inside one continuous coordinate space (metres, Y-up):

1. **Zone 1 — Aoyama-Koji Walkable Shopping Street (`scene/buildings.ts`, `scene/props.ts`)**
   - Crowned parabolic asphalt roadbed with puddle wetness shader, recessed L-gutters, storm-drain catch basins, chamfered granite curbstones, embedded cast-iron manholes, and tactile yellow paving.
   - 12 storefronts + East Lantern Alley (Yokocho) with wooden koshi lattices, draped canvas awnings, noren curtains, interior shop rooms, Meshy PBR street furniture (`postbox_jp`, `hydrant_jp`, `scooter_cub`, `bicycle_jp`, `cafe_bistro_set`, `hydrangea_pot`, `planter_olive`), cruising Japanese sedans (`jp_sedan.glb`), and strolling clothed commuters (`jp_commuter_m.glb`, `jp_commuter_f.glb`).
2. **Zone 2 — Shitamachi Residential Rooftop Quarter (`scene/shitamachi.ts`)**
   - Concrete residential apartment terraces with recessed dark waterproof flat roofs, perimeter iron railings, lush rooftop potted greenery, hanging laundry drying racks, and an elevated corrugated penthouse crowned by an X-braced steel lattice tripod stainless water tank.
   - Dense surrounding cluster of 2–3 story traditional houses with pitched blue-grey glazed kawara tile roofs (procedural corrugated tile normal/roughness shader) and concrete utility poles carrying sagging multi-strand catenary overhead cables.
3. **Zone 3 — Multi-Level Railway Viaduct Junction (`scene/railway.ts`)**
   - Ground-level 6-track ballasted corridor with dark crushed granite ballast, instanced sleepers, gleaming twin steel rails, green trackside safety fences, steel Warren-truss overhead catenary gantries, and two commuter station platforms with pitched silver canopies.
   - Diagonal elevated Japanese steel-blue box-girder railway viaduct (`y = 12.2 m`) with cylindrical concrete support piers and recessed twin ballasted tracks.
   - `RailwayTrainSystem` animating 3 streamlined 5-car aerodynamic bullet/express trains simultaneously along both upper and lower levels in `frame(f)`, flanked by tightly packed 4–8 story Japanese apartment blocks and a side parking lot.
4. **Zone 4 — Backlit Tokyo Skyline & Curved Shuto Expressway (`scene/skyline.ts`, `scene/living.ts`)**
   - Sweeping 3-branch multi-level curved Catmull-Rom Shuto Expressway interchange (`buildSplineExpressway`) carrying 420 live illuminated vehicles (`LivingTokyoSystem`).
   - Sculpted Tokyo horizon skyline (tapered trapezoid landmark tower, twin-peak towers, red-and-white steel lattice broadcast spire, and 50+ varied high-rises) surrounded by an instanced urban carpet extending 3.6+ km into silvery-warm late-afternoon horizon haze.

---

## Quick Start

### Prerequisites
- Node.js 22+ (native TypeScript execution)
- Rust toolchain (`cargo`) for building ThreeRT's native hardware ray-tracing renderer (`engine/renderer`)
- macOS with Apple Silicon (Metal HW RT) or Vulkan/DX12 ray-tracing GPU

### 1. Setup (Submodule, CC0 Assets & Renderer)
```bash
git clone --recursive https://github.com/threert/walk-street.git
cd walk-street
./tools/setup.sh
```
`tools/setup.sh` initializes the `engine/` ThreeRT submodule, installs its Node dependencies, downloads the required CC0 Poly Haven PBR textures & models into `engine/assets/polyhaven/`, symlinks `./assets -> engine/assets`, and builds `engine/renderer/target/release/threert-render` (unless `THREERT_RENDER` points to a prebuilt binary).

### 2. Interactive Real-Time Path Tracing
```bash
./tools/demo.sh golden   # Default unified late-afternoon backlit golden hour
./tools/demo.sh day      # Midday daylight
./tools/demo.sh dusk     # Wet blue-hour dusk
./tools/demo.sh night    # Rainy neon night
```

### 3. Lighting-Transition Video Reel (Default: Native 1080p Converged)
```bash
node tools/record-reel.ts           # Default: 1920x1080 @ 24 fps, native 1.0x builtin converged (zero noise / flicker)
node tools/record-reel.ts --fast    # Optional 720p @ 30 fps 1-spp live preview (MetalFX / DLSS-RR)
node tools/record-reel.ts --smoke   # Quick 12-frame lighting check across all 4 acts
```

### 4. Offline Path-Traced Stills
```bash
# Usage: node tools/shot.ts <out.png> <mood> <x,y,z> <tx,ty,tz> [fov] [spp] [width] [height]
node tools/shot.ts out/aerial.png   golden "-195,275,-215" "440,76,440"   31 128 1280 720
node tools/shot.ts out/rooftops.png golden "74,19.6,8"     "148,13.5,42"  34 128 1280 720
node tools/shot.ts out/railway.png  golden "96,56,10"      "182,8.5,56"   34 128 1280 720
node tools/shot.ts out/street.png   golden "-1.1,1.65,-24.5" "0.2,3.0,12" 48 128 1280 720
```

---

## Interactive Controls

Click the viewport to capture mouse look (`Esc` to release):

| Key | Action |
| --- | --- |
| `W` `A` `S` `D` | Walk (`Shift` to jog / boost fly speed) |
| `V` | Cycle curated Hero Viewpoints across all 4 unified city zones |
| `F` | Toggle Walking (1.65 m eye) vs Free-Fly camera (`Space`/`E` up, `C`/`Q` down) |
| `1` / `2` / `3` / `4` | Switch mood: Golden Hour / Daylight / Dusk / Rainy Night (`T` cycles) |
| `R` | Toggle rain & smooth wet puddle ramp |
| `G` | Toggle guided walking stroll along Aoyama-Koji & Lantern Alley |
| `M` | Toggle native built-in denoiser (default, 1.0x) vs upscaled MetalFX / DLSS-RR |
| `B` | Toggle Meshy PBR hero props vs procedural counterparts |

---

## Asset Credits & License

- **Engine**: [ThreeRT](https://github.com/meshy-dev/ThreeRT) (included as `engine/` git submodule)
- **PBR Textures & Architectural/Botanical Models**: [Poly Haven](https://polyhaven.com/license) (CC0 — fetched on demand via `tools/setup.sh`)
- **Hero Street Props, Vehicles & Commuters (`meshy/*.glb`)**: Generated with Meshy PBR (optimized 1K embedded textures, uncompressed standard glTF 2.0)
- **Code**: MIT License — see [LICENSE](LICENSE)
