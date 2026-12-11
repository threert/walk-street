# Walk Street — 58.98 km² Seamless Walkable Tokyo in ThreeRT

A single continuous, real-time hardware path-traced `7.68 km × 7.68 km` (`58.98 km²`) 3D Tokyo open world built on [ThreeRT](https://github.com/meshy-dev/ThreeRT). From a `1.66 m` eye-level rain-slicked shopping street where sliding wooden-lattice shop doors open as you walk inside, out across Shitamachi residential rooftops, a multi-track railway viaduct with crossing Shinkansen bullet trains, Midtown financial towers on a curved Shuto Expressway loop, and a shimmering Tokyo Bay container port spanned by a `1.99 km` twin-pylon suspension Rainbow Bridge — all five districts coexist seamlessly in one unified coordinate space under one shared physical atmosphere.

![58.98 km² Tokyo Bay Panorama, Rainbow Bridge & Backlit Skyline](docs/img/01-aerial-skyline.jpg)

| Shitamachi Rooftops & Volumetric Clouds (20 m) | Multi-Level Railway Viaduct & Crossing Bullet Trains (57 m) |
| :---: | :---: |
| ![Shitamachi Rooftops](docs/img/02-shitamachi-rooftops.jpg) | ![Multi-Level Railway Viaduct](docs/img/03-railway-viaduct.jpg) |

![Aoyama-Koji Walkable Shopping Street, 3D Interior Parallax & Signalized Traffic](docs/img/04-aoyama-street.jpg)

| Late Sunset · Shitamachi Rooftops & Volumetric Cloud Shadows (1080p) | Filmic Rainy Night · Umbrella Crowd, Taxis & Rain Ripples (1.66 m) |
| :---: | :---: |
| ![Shitamachi Rooftops at Late Sunset](docs/img/05-rooftops-sunset.jpg) | ![Aoyama-Koji Street on a Filmic Rainy Night](docs/img/06-aoyama-rainy-night.jpg) |

*All 1080p stills and the unbroken `294 m → 1.66 m` single-take fly-in reel are rendered directly from `out/walk-street.js` on Apple Silicon Metal hardware ray tracing at native `1920×1080` (`scale = 1.0`, `builtin` denoiser).*

---

## Architecture & Phase 1–4 Systems

### 1. Locked-Boundary QEM Nanite Cluster-DAG & 58.98 km² 2D World Partition
- **5-Level Locked-Boundary Garland–Heckbert QEM DAG (`tools/qem-simplify.ts`, `scene/nanite-dag.ts`)**: Hero street, rooftop, viaduct, and skyline geometry is partitioned into `3,106` spatial meshlet clusters across 5 QEM levels with `35,843` locked boundary half-edges (zero cracks across mixed-level cuts, `1.01 px` max screen-space error) and a fixed-budget LRU GPU BLAS eviction pool.
- **58.98 km² 2D World Partition & Offline Auto-HLODs (`tools/bake-world-partition.ts`, `scene/world-partition.ts`)**: Partitions `[-3840, +3840]²` (`7.68 km × 7.68 km`) into `900` `256 m × 256 m` Near cells (`< 950 m`, `1,050 m` exit hysteresis) and `225` `512 m × 512 m` merged Far Auto-HLOD supercells (`950 m – 5,800 m`) stored in compact out-of-core binary pages (`clusters/world-partition.bin`, `20.76 MB`).
- **Demand-Paged Virtual Material Pool**: Allocates pooled `DataTexture` district detail pages on Near cell activation and disposes/recycles cold pages and geometries during cross-city flight, enforcing a strict `<= 256 MB` combined resident streaming budget across `NaniteClusterDAG + WorldPartitionStreamer`.

### 2. Five Connected Tokyo Districts
1. **Aoyama-Koji & Lantern Alley Commercial Core (`scene/buildings.ts`, `scene/modular-facades.ts`, `scene/interior-parallax.ts`)**: Parabolic crowned damp asphalt, recessed concrete L-gutters, chipped granite curbstones, 3D brick sidewalk pavers, 12 storefronts + East Lantern Alley (Yokocho), modular ceramic/metal facades (`0.43 mm/px` close-up micro-detail), and analytic 3D ray-box `InteriorParallaxMaterial` rooms across hundreds of thousands of windows.
2. **Shitamachi Residential Quarter (`scene/shitamachi.ts`)**: Glazed kawara tile houses, apartment roof terraces, hanging laundry racks driven by gusting wind, potted greenery, and an X-braced steel tripod stainless water tank.
3. **Multi-Track Rail Hub & Viaduct Corridor (`scene/railway.ts`)**: Six ballasted ground tracks, Warren-truss catenary gantries, commuter station platforms, and an elevated blue steel box-girder viaduct carrying crossing 5-car Shinkansen bullet trains.
4. **Midtown High-Rise Financial Towers & Elevated Shuto Loop (`scene/skyline.ts`, `scene/living.ts`)**: Sculpted financial skyscrapers, red-and-white lattice broadcast spire, and a 3-branch curved Catmull-Rom Shuto Expressway interchange carrying 420 illuminated vehicles.
5. **Tokyo Bay Waterfront & Rainbow Suspension Bridge (`scene/world-layout.ts`, `tools/bake-world-partition.ts`)**: Normal-mapped multi-swell specular ocean waves, concrete seawalls, three container terminal finger piers with 8 red-and-white STS gantry cranes, stacked ISO containers, 3 docked container ships, Odaiba Island with a `115 m` illuminated Ferris wheel, and a `1.99 km` twin-pylon suspension Rainbow Bridge with parabolic main cables, vertical stay hangers, aviation warning beacons, and 36 live illuminated vehicles.

### 3. Dynamic Volumetric Weather, 348-Agent Hybrid Crowd & 4-Wheel Signalized Traffic
- **Volumetric Clouds & Rain Physics (`scene/weather-physics.ts`, `scene/materials.ts`)**: 3D ray-marched cumulus/stratocumulus cloud slab (`1,350–2,700 m`) casting drifting ground shadows, animated multi-ring concentric raindrop puddle ripples, `EaveDripSystem` awning/roof water drips, and a coherent gusting `WindField` driving noren curtains, chōchin lanterns, trees, and laundry.
- **348-Agent Two-Tier Hybrid Crowd (`scene/crowd.ts`, `scene/character-materials.ts`)**: Near GPU-skinned `GLTFModel` commuters (`< 38 m`) with `CHARACTER_SKIN_AND_SHEEN` subsurface scattering, Analytical Two-Bone Terrain & Curb Foot-IK (`< 0.5 cm` stance error), Helbing Social-Force + Japanese left-keep avoidance, automatic 3D clear-vinyl (`ビニール傘`) and woven cloth umbrellas in rain, and seamless handover to 24 QEM pose-baked `InstancedMesh` cohorts (`38–420 m`).
- **4-Wheel Suspension Vehicles & Signalized Intersection Graph (`scene/traffic.ts`)**: Ten sedans, Tokyo taxis, and delivery vans obeying a shared `32.0 s` vehicle/pedestrian crosswalk signal schedule with 2-DOF spring-damper braking nose-dive pitch and cornering roll, Ackermann front-wheel steering, volumetric headlamps, amber turn blinkers, and wet-road rear-tire mist spray.

### 4. Rapier 3D Storefront Doors, Ride-Along Camera, Ray-Traced Spatial Audio & AI World Compiler
- **Rapier 3D Physics & Seamless Sliding Storefront Doors (`scene/physics-gameplay.ts`)**: Native ThreeRT Rapier 3D rigid-body street props, player capsule collision queries, and proximity-triggered (`< 2.2 m`) or `E`-key Japanese wooden-lattice sliding doors on ground-floor shops (`Kissa Kagero Café`, `Aoyama Shoten Bookstore`, `Gallery Aoyama`, `Menya Kamogawa Ramen`) allowing you to walk seamlessly from the rainy sidewalk right inside warm furnished shop interiors and back out. Pressing `B` boards active street taxis and sedans in a coupled 2-DOF ride-along camera.
- **3D Ray-Traced Spatial Acoustics (`scene/spatial-audio.ts`)**: Synthesizes procedural Web Audio beds (rain on asphalt vs canvas awnings, *Piyo-Piyo* bird crosswalk chimes synced to pedestrian green walk signals, wet-tire taxi hiss, Lantern Alley izakaya/shamisen ambience, and Shinkansen Doppler rumble) modulated by 3D ray-cast building/doorway occlusion (`16,000 Hz → 580 Hz`) and a 6-direction canyon/room early-reflection reverb solver.
- **Closed-Loop AI World Compiler (`tools/world-compiler.ts`)**: Compiles declarative JSON street/zoning block graphs (`tools/specs/tokyo-harbor-block.json`) into crowned roads, chamfered granite curbs, articulated stepped Tokyo buildings with `InteriorParallaxMaterial` windows, grounded street props, and locked-boundary QEM meshlets, then runs multi-view 1080p hardware path-traced inspection and automated self-repair (`0` floating props, `0` overlaps, anti-boxiness silhouette & normal-entropy gate, and raw PNG visual QA).

---

## Quick Start

### Prerequisites
- Node.js 22+ (native TypeScript execution)
- Rust toolchain (`cargo`) for building ThreeRT's native hardware ray-tracing renderer (`engine/renderer`)
- macOS with Apple Silicon (Metal HW RT) or Vulkan / DX12 ray-tracing GPU

### 1. Setup (Submodule, CC0 Assets & Renderer)
```bash
git clone --recursive https://github.com/threert/walk-street.git
cd walk-street
./tools/setup.sh
```

### 2. Interactive Real-Time Path Tracing
```bash
./tools/demo.sh flyin    # Unbroken 294 m -> 1.66 m single-take fly-in tour handing over to street walking
./tools/demo.sh golden   # Backlit golden hour across all 5 Tokyo districts (default)
./tools/demo.sh day      # Crisp midday daylight
./tools/demo.sh dusk     # Wet blue-hour dusk
./tools/demo.sh night    # Restrained 35mm filmic rainy night with umbrella commuters & glowing interiors
```

### 3. Closed-Loop AI World Compiler
```bash
node tools/world-compiler.ts --spec tools/specs/tokyo-harbor-block.json
node tools/world-compiler.ts --verify   # Runs live defect-injection -> QA rejection -> self-repair -> 1080p PASS loop
```

### 4. Unbroken 294 m → 1.66 m Master Reel Recorder & Quantitative Test Suites
```bash
node tools/record-reel.ts           # 1920x1080 @ 24 fps, 16.0 s (384 frames) native 1.0x converged single-take
node tools/record-reel.ts --fast    # 1280x720 @ 30 fps 1-spp live preview (MetalFX / DLSS-RR)
node tools/record-reel.ts --smoke   # 12-waypoint 1080p diagnostic check along the progressive streaming flight

node tools/test-m7.ts               # 58.98 km² World Partition, 9.4 km cross-city flight, HLOD & <= 256 MB budget suite
node tools/test-m8.ts               # Rapier sliding doors, ride camera, ray-traced spatial audio & AI World Compiler suite
```

---

## Interactive Controls

Click the viewport to capture mouse look (`Esc` to release):

| Key | Action |
| --- | --- |
| `W` `A` `S` `D` | Walk at 1.66 m eye height (`Shift` to jog / boost fly speed; walk straight through open shop doors) |
| `E` | Slide open / close nearest ground-floor shop door (doors also auto-open within `< 2.2 m`) |
| `B` | Board / cycle Vehicle Ride-Along Camera across live moving Tokyo taxis & sedans (with 2-DOF pitch & roll) |
| `C` | Start / stop unbroken `294 m → 1.66 m` continuous fly-in tour across all 5 districts |
| `N` | Print live Nanite Cluster-DAG, 58.98 km² World Partition, Rapier Physics & Spatial Audio telemetry |
| `V` | Cycle curated Hero Viewpoints (Aoyama-Koji, Shitamachi, Rail Viaduct, Tokyo Bay Panorama, Waterfront Port, Lantern Alley) |
| `F` | Toggle Walking (`1.66 m` eye) vs Free-Fly camera (`Space` up, `Q` / `Ctrl` down) |
| `1` / `2` / `3` / `4` | Switch mood: Golden Hour / Daylight / Blue-Hour Dusk / Filmic Rainy Night (`T` cycles) |
| `R` | Toggle rain, puddle ripples, awning drips & pedestrian umbrellas |
| `G` | Toggle street-level guided walking stroll along Aoyama-Koji & Lantern Alley |
| `M` | Toggle native `1.0x` built-in denoiser (default) vs upscaled MetalFX / DLSS-RR |

---

## Asset Credits & License

- **Engine**: [ThreeRT](https://github.com/meshy-dev/ThreeRT) (included as `engine/` git submodule)
- **PBR Textures & Botanical Models**: [Poly Haven](https://polyhaven.com/license) (CC0 — fetched on demand via `tools/setup.sh`)
- **Hero Street Props, Vehicles, Rigged Pedestrians & Tokyo Building Archetypes (`meshy/*.glb`)**: Generated & rigged via Meshy PBR + Neural Auto-Rigging (`tools/gen-buildings.ts`, `tools/rig-commuters.ts` — optimized 1K embedded textures, normalized grounded footprints, standard glTF 2.0)
- **Code**: MIT License — see [LICENSE](LICENSE)
