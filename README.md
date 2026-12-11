# Walk Street — Unified Walkable Tokyo in ThreeRT

A single continuous, real-time hardware path-traced 3D Tokyo cityscape built on [ThreeRT](https://github.com/meshy-dev/ThreeRT) and backed by a **Nanite-style out-of-core hierarchical Cluster-DAG streamer**. All four scales below — from a 1.66 m eye-level walkable shopping street to Shitamachi rooftops, a multi-level railway junction with live crossing bullet trains, and a 3.6 km backlit skyline with a curved Shuto Expressway interchange — coexist seamlessly in **one unified scene** (`--room walk-golden`) under one shared physical atmosphere, supporting an unbroken single-take 300 m → 1.66 m dive with zero cuts and zero LOD popping.

![Backlit Tokyo Skyline & Curved Shuto Expressway](docs/img/01-aerial-skyline.jpg)

| Shitamachi Rooftops (20 m) | Multi-Level Railway Viaduct & Bullet Trains (56 m) |
| :---: | :---: |
| ![Shitamachi Rooftops](docs/img/02-shitamachi-rooftops.jpg) | ![Multi-Level Railway Viaduct](docs/img/03-railway-viaduct.jpg) |

![Aoyama-Koji Walkable Shopping Street (1.66 m)](docs/img/04-aoyama-street.jpg)

| Late Sunset · Shitamachi Rooftops (1080p) | Filmic Rainy Night · Aoyama-Koji Street (1080p) |
| :---: | :---: |
| ![Shitamachi Rooftops at Late Sunset](docs/img/05-rooftops-sunset.jpg) | ![Aoyama-Koji Street on a Filmic Rainy Night](docs/img/06-aoyama-rainy-night.jpg) |

*All stills above come from the exact same unified `out/walk-street.js` scene rendered on Apple M3 Max Metal hardware ray tracing at native `1920×1080` (`scale = 1.0`, `builtin` denoiser), with continuous dynamic atmosphere transitions from golden afternoon to a restrained 35mm filmic rainy night.*

---

## Nanite-Style Hierarchical Cluster-DAG Streaming

Static geometry across the 3.6 km city is compiled offline by `tools/bake-nanite.ts` (invoked automatically by `tools/bundle.ts`) into `clusters/manifest.json` and `clusters/pages.bin` (~21.4 MB, 752 spatial clusters, 19.51M static virtual instanced/meshlet triangles in 77.15 MB shared GPU BLAS + dynamic instanced vehicles, trains, and skinned walkers):

- **Spatial KD-Tree Meshlet Partitioning**: Architectural, street, rooftop, viaduct, and skyline meshes are recursively split along their longest axis into compact spatial meshlets (`<= 2,048` triangles) with tight bounding spheres `[cx, cy, cz, r]`.
- **Monotonic Screen-Space Error Cut**: Every DAG node carries strictly monotonic geometric error bounds (`parentError > selfError >= 0` in metres). Each frame, `NaniteClusterDAG` (`scene/nanite-dag.ts`) evaluates projected screen-space error against a `1.05 px` threshold with `0.78×` hysteresis and `0.65 s` camera-velocity lookahead.
- **Out-of-Core Byte-Range Page Streaming**: Only the high-altitude cut loads at cold boot; approaching binary meshlet pages stream on demand via ThreeRT's native byte-range `readAsset("clusters/pages.bin", byteOffset, byteLength)`, while GLB leaf assets warm on background worker threads via `preloadModel()`.
- **Parent-Waits-For-Children Atomic Swap**: Coarse proxy hulls remain visible in the GPU BLAS until 100% of their refined child clusters are resident, eliminating geometric cracks, stalls, and LOD popping throughout continuous 300 m → 1.66 m flight.

---

## Unified Four-Zone World

Every viewpoint and flight path operates inside one continuous coordinate space (metres, Y-up):

1. **Zone 1 — Aoyama-Koji Walkable Shopping Street (`scene/buildings.ts`, `scene/props.ts`, `scene/living.ts`)**
   - Crowned parabolic damp asphalt roadbed with porous roughness variation and feathered gutter/wheel-rut water films, recessed L-gutters, storm-drain catch basins, chamfered granite curbstones, cast-iron manholes, and 3D chamfered sidewalk brick pavers.
   - 12 storefronts + East Lantern Alley (Yokocho) with wooden koshi lattices, draped canvas awnings, noren curtains, interior shop rooms, Meshy PBR street furniture (`postbox_jp`, `hydrant_jp`, `scooter_cub`, `bicycle_jp`, `cafe_bistro_set`, `hydrangea_pot`, `planter_olive`), cruising Japanese sedans (`jp_sedan.glb`), and **skeletal rigged Tokyo pedestrians** (`jp_ped_coat_m_walk.glb`, `jp_ped_trench_f_walk.glb`, `jp_ped_jacket_m_walk.glb`) walking closed Catmull-Rom sidewalk circuits with stride-locked animation.
2. **Zone 2 — Shitamachi Residential Rooftop Quarter (`scene/shitamachi.ts`)**
   - Concrete residential apartment terraces with recessed waterproof flat roofs, perimeter iron railings, rooftop potted greenery, hanging laundry drying racks, and an elevated corrugated penthouse crowned by an X-braced steel lattice tripod stainless water tank.
   - Surrounding 2–3 story traditional houses with pitched blue-grey glazed kawara tile roofs and concrete utility poles carrying sagging multi-strand overhead cables.
3. **Zone 3 — Multi-Level Railway Viaduct Junction (`scene/railway.ts`)**
   - Ground-level 6-track ballasted corridor with dark crushed granite ballast, instanced sleepers, gleaming twin steel rails, green trackside safety fences, steel Warren-truss overhead catenary gantries, and two commuter station platforms with pitched silver canopies.
   - Diagonal elevated steel-blue box-girder railway viaduct (`y = 12.2 m`) with cylindrical concrete support piers and `RailwayTrainSystem` animating 3 streamlined 5-car bullet/express trains simultaneously along upper and lower tracks.
4. **Zone 4 — Backlit Tokyo Skyline & Curved Shuto Expressway (`scene/skyline.ts`, `scene/living.ts`)**
   - Sweeping 3-branch multi-level curved Catmull-Rom Shuto Expressway interchange carrying 420 live illuminated vehicles.
   - Sculpted Tokyo horizon skyline (tapered landmark tower, twin-peak towers, red-and-white lattice broadcast spire, and 50+ high-rises) extending 3.6+ km into horizon haze.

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

### 2. Interactive Real-Time Path Tracing
```bash
./tools/demo.sh flyin    # Unbroken 300 m -> 1.66 m Fly-In Tour, handing over seamlessly to street walking
./tools/demo.sh golden   # Unified late-afternoon backlit golden hour (default)
./tools/demo.sh day      # Midday daylight
./tools/demo.sh dusk     # Wet blue-hour dusk
./tools/demo.sh night    # Restrained 35mm filmic rainy night
```

### 3. Unbroken 300 m → 1.66 m Continuous Fly-In Video Recorder
```bash
node tools/record-reel.ts           # Default: 1920x1080 @ 24 fps, 16.0 s (384f) native 1.0x converged single-take
node tools/record-reel.ts --fast    # Optional 1280x720 @ 30 fps 1-spp live preview (MetalFX / DLSS-RR)
node tools/record-reel.ts --smoke   # 12-waypoint 1080p diagnostic check along the progressive streaming flight
```

### 4. Offline Path-Traced Stills
```bash
# Usage: node tools/shot.ts <out.png> <mood> <x,y,z> <tx,ty,tz> [fov] [spp] [width] [height]
node tools/shot.ts out/aerial.png   golden "-195,275,-215" "440,76,440"   31 128 1920 1080
node tools/shot.ts out/rooftops.png golden "74,19.6,8"     "148,13.5,42"  34 128 1920 1080
node tools/shot.ts out/railway.png  golden "96,56,10"      "182,8.5,56"   34 128 1920 1080
node tools/shot.ts out/street.png   night  "0.06,1.66,-21" "0.1,2.36,18"  47 128 1920 1080
```

---

## Interactive Controls

Click the viewport to capture mouse look (`Esc` to release):

| Key | Action |
| --- | --- |
| `W` `A` `S` `D` | Walk at 1.66 m eye height (`Shift` to jog / boost fly speed) |
| `C` | Start / stop unbroken 300 m → 1.66 m continuous fly-in tour |
| `N` | Print live Nanite Cluster-DAG cut & out-of-core streaming telemetry |
| `V` | Cycle curated Hero Viewpoints across all 4 unified city zones |
| `F` | Toggle Walking (1.66 m eye) vs Free-Fly camera (`Space`/`E` up, `Q`/`Ctrl` down) |
| `1` / `2` / `3` / `4` | Switch mood: Golden Hour / Daylight / Blue-Hour Dusk / Filmic Rainy Night (`T` cycles) |
| `R` | Toggle rain & smooth wet puddle ramp |
| `G` | Toggle street-level guided walking stroll along Aoyama-Koji & Lantern Alley |
| `M` | Toggle native 1.0x built-in denoiser (default) vs upscaled MetalFX / DLSS-RR |

---

## Asset Credits & License

- **Engine**: [ThreeRT](https://github.com/meshy-dev/ThreeRT) (included as `engine/` git submodule)
- **PBR Textures & Architectural/Botanical Models**: [Poly Haven](https://polyhaven.com/license) (CC0 — fetched on demand via `tools/setup.sh`)
- **Hero Street Props, Vehicles, Rigged Pedestrians & Tokyo Building Archetypes (`meshy/*.glb`)**: Generated & rigged via Meshy PBR + Neural Auto-Rigging (`tools/gen-buildings.ts`, `tools/rig-commuters.ts` — optimized 1K embedded textures, normalized grounded footprints, standard glTF 2.0)
- **Code**: MIT License — see [LICENSE](LICENSE)
