# WalkRT / ThreeRT Phase 1–4 Engineering Blueprint & Acceptance Specification

This document is the authoritative engineering specification shared between the **Supervisor Session** (`443dde47-8c57-4875-82ac-3092010e0f2d`) and independent **Phase Worker Sessions** executing Phases 1–4 of the WalkRT next-generation open-world architecture on top of ThreeRT (`walk-street/engine`).

---

## Global Rules & Guardrails (Mandatory for All Worker Sessions)

1. **Workspace & Submodule Hygiene**
   - Work **ONLY** inside `/Users/evan/code/3rt/walk-street` and its submodule `/Users/evan/code/3rt/walk-street/engine`.
   - **NEVER read, modify, or touch `/Users/evan/code/3rt/ThreeRT`** (that checkout belongs to an unrelated active workstream).
   - Whenever `/Users/evan/code/3rt/walk-street/engine` (`https://github.com/meshy-dev/ThreeRT.git`) is modified:
     - Work on branch `feat/walkrt-nextgen` inside `/Users/evan/code/3rt/walk-street/engine` (create from current HEAD `36f7ea3` if not yet created, or fast-forward on `feat/walkrt-nextgen`).
     - Run `cargo test` and `cargo build --release` in `/Users/evan/code/3rt/walk-street/engine/renderer` and ensure 100% pass with zero regressions.
     - Push `feat/walkrt-nextgen` to `origin` (`meshy-dev/ThreeRT`) **before** committing the updated `engine` gitlink SHA in `/Users/evan/code/3rt/walk-street`, so `git clone --recursive https://github.com/threert/walk-street.git` always resolves cleanly.
   - Never commit `MESHY_API_KEY` (load from `~/code/.env` only at tool runtime), and keep `out/`, `clusters/`, and `assets/` gitignored.

2. **No Mock Stubs — Real Running Engine & Scene Code Only**
   - Every milestone must run end-to-end on Apple M3 Max Metal hardware ray tracing (`walk-street/engine/renderer/target/release/threert-render`) and produce real 1080p diagnostic renders in `/Users/evan/code/3rt/walk-street/out/verify/` plus automated quantitative test scripts (`node tools/test-m<N>.ts`).
   - Update `/Users/evan/code/3rt/walk-street/docs/roadmap-state.json` after each sub-milestone with exact measured telemetry, commit SHAs, and verification image paths.

3. **Existing ThreeRT Capabilities to Build Upon (Do Not Reinvent)**
   - `engine/packages/scene/src/materials.ts` & `engine/docs/MATERIAL_FUNCTIONS.md`: `MaterialFunction` & `LibraryMaterial` compile custom WGSL directly into the hardware path-tracing kernel.
   - `engine/renderer/src/live/edits.rs`: supports dynamic in-place instance movement, visibility toggling, and single-geometry BLAS deletion/compaction (`Geometry.dispose()`).
   - `engine/renderer/src/physics.rs`: native multi-threaded Rapier 3D world (`__engine.physics(op, args)`, `__engine.physicsPoses()`).
   - `engine/renderer/src/audio/` & `engine/packages/gameplay/src/audio.ts`: native Rust Web Audio mixer, buffers, biquad filters, stereo/spatial panners.
   - `engine/renderer/src/sky.rs`: Hillaire 2020 spherical atmosphere LUTs & aerial perspective (`pathtrace.wgsl`).
   - `RainCurtain` rule: keep `rainCurtain.visible = true` permanently (gated by `scene.rain` in WGSL); do not pass `--frame-log` during `RainCurtain` + live skinning recording.

---

## Milestone Breakdown & Hard Acceptance Gates

### Phase 1: True Locked-Boundary Meshlet QEM DAG, LRU GPU BLAS Pool, Modular Facade Kit & Interior Parallax

#### M1 — True Locked-Boundary QEM Meshlet Simplifier DAG & Fixed-Budget LRU GPU Eviction Pool
- **Scope**:
  1. Build a real **Garland–Heckbert Quadric Error Metrics (QEM) Mesh Simplifier + Spatial Meshlet Group DAG Builder** (`tools/qem-simplify.ts` integrated into `tools/bake-nanite.ts`):
     - Partition large procedural meshes AND high-poly architectural GLBs into `128–512` triangle meshlets.
     - Group adjacent meshlets (`4–8` clusters per group), **lock group-boundary vertices/edges** (preserving position, normal, and UV seam continuity across adjacent cuts), simplify interior edges via QEM (`50%` triangle reduction per level across 4–5 hierarchy levels), and re-partition simplified groups into parent meshlets with strictly monotonic `parentError > childError >= 0` world-space error bounds.
  2. Upgrade `scene/nanite-dag.ts` (and `engine` `dispose()` wiring if needed) with a **Fixed-Budget Resident Geometry & BLAS LRU Cache Pool**:
     - Track per-cluster last-used frame stamp, triangle count, and byte footprint.
     - Enforce a configurable memory/triangle cap (`maxResidentMB` / `maxResidentPages`): when resident non-cut pages exceed budget, evict cold unreferenced clusters in LRU order (`scene.remove(mesh)` + `mesh.geometry.dispose()`), reclaiming GPU vertex/BLAS buffers dynamically while maintaining parent-waits-for-children atomic crack-free swaps.
- **Acceptance Gates**:
  - `node tools/test-m1.ts`: verifies monotonic DAG error bounds, boundary-vertex invariance across mixed-LOD cuts (0 boundary cracks), and deterministic LRU eviction reclaiming `> 30%` cold pages when camera flies from street level back to 300 m altitude or pans across districts.
  - Render 1080p diagnostic shots `out/verify/m1_cut_aerial.png`, `out/verify/m1_cut_mid.png`, `out/verify/m1_cut_street.png` showing crisp crack-free transitions and `[Nanite DAG]` telemetry logging `qemLevels`, `residentMB`, and `evictedPages`.

#### M2 — High-Texel-Density Generative Modular Facade Kit & Interior Cubemap Parallax Windows
- **Scope**:
  1. Implement **`InteriorParallaxMaterial`** (`scene/interior-parallax.ts`) using ThreeRT `MaterialFunction` (WGSL ray-box interior mapping):
     - Given window UV + world/tangent view ray, analytically intersect virtual 3D interior rooms (`depth = 2.8–4.2 m`) with randomized per-room seed (ceiling fluorescent panels or warm pendant glow, back/side walls with bookshelf/office-desk/curtain procedural & atlas patterns, floor bounce, day/night emission schedule, and exterior dielectric glass Fresnel reflection).
  2. Build **High-Texel-Density Modular Tokyo Architectural Kit + Micro-Detail Layering** (`tools/gen-modular-kit.ts` + `scene/modular-facades.ts`):
     - Generate/curate high-detail modular Japanese facade components (recessed aluminum window casements, AC condenser units on wall brackets, louver vents, metal roll-up shutters, balcony dividers, ceramic tile piers, shopfront transoms) + micro-detail normal/roughness tiling so close-up walls at `0.4 m` distance resolve sharp mortar joints, brushed metal, and tile bevels (`<= 2 mm/px` effective detail).
     - Upgrade hero street upper stories, mid-rise office buildings, and corridor blocks to combine modular high-detail structural elements with `InteriorParallaxMaterial` windows (so thousands of upper-floor windows show real 3D room depth at dusk/night and sky reflections by day!).
- **Acceptance Gates**:
  - `node tools/test-m2.ts`: validates shader compilation, zero NaNs/fireflies, and texel density metrics.
  - Render 1080p verification shots: `out/verify/m2_closeup_04m.png` (`0.4 m` oblique wall/window close-up), `out/verify/m2_interior_parallax_dusk.png` (showing unmistakable 3D room ceilings/walls/furniture parallax across building windows), and `out/verify/m2_street_night.png`.

---

### Phase 2: 1–2 spp High-FPS Real-Time Path Tracing Kernel & 3D Volumetric Clouds / Rain Physics

#### M3 — 1–2 spp Path Tracing Variance Compression & Specular/Reactive Temporal Reconstruction (`engine/renderer`)
- **Scope**:
  1. Benchmark `walk-street` 1080p `1 spp` live frame timings and noise (`PSNR` vs `128 spp` reference) on Apple M3 Max Metal HW RT.
  2. Enhance `walk-street/engine/renderer` (`pathtrace.wgsl`, `live/reconstruction.rs`, `cutout.rs`, `metalfx.rs`):
     - Improve **1–2 spp direct + indirect reservoir / path reuse & BSDF-emitter MIS clamping** to suppress dark-alley GI variance and glossy fireflies without darkening energy.
     - Add **Specular Hit-Distance Reprojection & Reactive Disocclusion Masking** in `reconstruction.rs` / `pathtrace.wgsl` so moving vehicles, pedestrians, rain streaks, and wet-asphalt planar reflections reproject sharply at `1–2 spp` with minimal ghosting or boiling.
     - Optimize alpha-cutout foliage/railing traversal & shadow rays.
- **Acceptance Gates**:
  - `cargo test` in `walk-street/engine/renderer` passes 100%.
  - `node tools/test-m3.ts`: measures `1 spp` + temporal reconstruction PSNR improvement (`>= +2.0 dB` or `>= 25%` variance reduction in wet-night street benchmark vs baseline) and logs live 1080p Metal HW RT FPS / frame-time breakdown.
  - Render `out/verify/m3_1spp_reconstructed_night.png` vs `out/verify/m3_reference_64spp_night.png` and `out/verify/m3_foliage_golden.png`.

#### M4 — 3D Ray-Marched Volumetric Cloudscape, Moving Cloud Shadows & Dynamic Rain Ripples / Eave Drips
- **Scope**:
  1. Implement **3D Volumetric Cloudscape & Cloud Ground Shadowing** (`engine/renderer` sky/pathtrace integration or physical volumetric cloud layer + analytic/LUT cloud transmittance map over the 3.6+ km world):
     - Multi-octave FBM + Worley 3D cumulus/stratocumulus deck (`altitude 1,400–2,800 m`) with silver-lining forward Mie phase (`Henyey-Greenstein`), Beer-Powder self-shadowing, and **world-space drifting cloud shadows** modulating sunlight across the Tokyo skyline and streets!
  2. Implement **Dynamic Raindrop Puddle Ripples, Eave Drips & Coherent Wind Field** (`scene/weather-physics.ts` + asphalt `MaterialFunction`):
     - Multi-layered animated concentric normal-wave splash rings inside wet asphalt puddles (`intensity` scaled by `scene.rain`).
     - GPU particle emitters for **awning/roof-eave water drips & street puddle micro-splashes**.
     - Unified gusting wind field coherently driving street trees, shop `noren` curtains, banners, and rooftop hanging laundry.
- **Acceptance Gates**:
  - `node tools/test-m4.ts` + 1080p renders: `out/verify/m4_volumetric_clouds_skyline.png` (showing sculpted 3D backlit clouds & cloud shadow patches across the city), `out/verify/m4_puddle_ripples_closeup.png` (showing crisp concentric raindrop rings in wet asphalt reflections), and `out/verify/m4_eave_drips_alley.png`.

---

### Phase 3: Next-Gen Living Crowd (SSS/Sheen, Motion Matching, Foot-IK, 300+ VAT Crowd) & Physical Traffic

#### M5 — Skin SSS / Fabric Sheen Shading, Multi-State Motion Matching, Umbrellas, Foot-IK & 300+ Hybrid VAT Crowd
- **Scope**:
  1. **Character Subsurface & Fabric BSDFs** (`scene/character-materials.ts`):
     - `SkinSSSMaterial` (wrapped diffuse subsurface scatter + dual-lobe skin specular) & `FabricSheenMaterial` (Charlie/microfiber grazing sheen + rain-darkened wet coat shoulders).
  2. **Multi-Pose Motion State Machine, Rain Umbrellas & Analytical Terrain Foot-IK** (`scene/crowd.ts`):
     - Synthesize/blend multi-state locomotion clips (relaxed stroll, brisk walk, idle window-shopping turn, crosswalk wait, umbrella-holding posture automatically equipped when `scene.rain > 0.12`, smooth yaw-rate body lean & head gaze targets).
     - **Analytical Two-Bone Leg/Ankle Terrain Foot-IK** sampling exact sidewalk/curb/step/road-crown surface height (`groundHeightAt(x, z)`) during stance phase so zero feet float or penetrate curbs.
  3. **300+ Agent Hybrid Crowd (`Near Skeletal < 38 m` ↔ `Mid/Far Instanced Pose-Baked / VAT Crowd 38–400 m`) + Social Force / Crosswalk AI**:
     - Scale active Tokyo pedestrians from 7 to **320+ simultaneous agents** across Aoyama-Koji, Lantern Alley, crosswalks, station platforms, and side streets using Helbing social-force collision avoidance and traffic-signal crosswalk obedience, keeping per-frame CPU+GPU crowd update `< 2.5 ms`!
- **Acceptance Gates**:
  - `node tools/test-m5.ts`: asserts `>= 300` active agents, `< 2.5 ms` crowd tick time, 0 NaN transforms, and Foot-IK contact error `< 1.5 cm` on curbs/steps.
  - Render 1080p shots: `out/verify/m5_pedestrian_sss_umbrella.png` (close-up rainy pedestrian with umbrella, fabric sheen & skin SSS), `out/verify/m5_foot_ik_curb.png` (stepping off granite curb cleanly), and `out/verify/m5_crowd_300_overview.png`.

#### M6 — 4-Wheel Suspension Vehicle Dynamics, Signalized Intersection Traffic Graph & Wet Tire Spray
- **Scope**:
  1. **Articulated 4-Wheel Vehicles with Spring-Damper Pitch/Roll Suspension** (`scene/traffic.ts`):
     - Separate wheel rotation (`ω = v / r`) and front-axle Ackermann steering angle + chassis pitch (braking dive / acceleration squat) & cornering roll spring-damper dynamics.
     - Dynamic brake lights, amber turn blinkers, rainy-night volumetric headlamp cones, and **wet-road rear-tire water-mist spray trails**.
  2. **Signalized Urban Intersection & Crosswalk Traffic Graph**:
     - Functional Japanese 3-aspect LED traffic signals + pedestrian walk/don't-walk signals at Aoyama-Koji intersections; vehicles smoothly decelerate via IDM (Intelligent Driver Model) car-following, queue behind stop lines on red, yield to crossing pedestrians, and accelerate smoothly on green.
- **Acceptance Gates**:
  - `node tools/test-m6.ts`: simulates 60 s of intersection traffic, asserting zero vehicle-vehicle overlaps, zero vehicle-pedestrian collisions in crosswalks, and accurate wheel angular velocity.
  - Render 1080p shots: `out/verify/m6_intersection_redlight_crosswalk.png` and `out/verify/m6_wet_headlamps_tirespray.png`.

---

### Phase 4: 50+ km² World Partition, Streaming Virtual Texturing, Ray-Traced Spatial Audio & AI World Compiler

#### M7 — `50+ km²` 2D World Partition (`256m × 256m` Cells), Auto-HLOD Baker & Demand-Paged Virtual Material Streaming
- **Scope**:
  1. **`50+ km²` (`>= 7.2 km × 7.2 km`) Multi-District Seamless Tokyo World Partition** (`tools/bake-world-partition.ts` + `scene/world-partition.ts`):
     - Partition the world into a `256 m × 256 m` 2D streaming grid spanning 5 connected Tokyo districts:
       1. Aoyama-Koji & Lantern Alley Commercial Core
       2. Shitamachi Residential Quarter
       3. Multi-Track Rail Hub & Viaduct Corridor
       4. **Tokyo Bay Waterfront, Container Pier & Suspension Bridge (`z / x` coastal expansion to `±3,800 m`)**
       5. **Midtown High-Rise Financial Cluster & Elevated Loop**
     - Offline **Auto-HLOD Baker** compiles merged low-draw-call proxy clusters + baked distant horizon albedo/emission atlases for far cells (`> 900 m`) while streaming full QEM Nanite clusters + modular facades for near cells (`< 900 m`).
  2. **Demand-Paged Texture / Material Residency Pool**:
     - Track per-cell material/texture residency and unload cold cell geometry & material bindings outside the hysteresis ring so a full `7.2 km` cross-city flight runs inside a bounded memory envelope (`<= 512 MB` GPU geometry+texture pool).
- **Acceptance Gates**:
  - `node tools/test-m7.ts`: simulates a `7.2 km` cross-city flight across `>= 30` world partition cells, verifying `>= 50 km²` world bounds, zero missing cells, and bounded peak resident memory.
  - Render 1080p shots: `out/verify/m7_50km2_tokyo_bay_panorama.png` (high-altitude panorama showing bay bridge, waterfront, rail corridor, and skyline across `50+ km²`) and `out/verify/m7_waterfront_closeup.png`.

#### M8 — Rapier Physics Interactions, Ray-Traced Spatial Acoustics, Closed-Loop VLM World Compiler & Final Master Reel
- **Scope**:
  1. **Rapier 3D Physics Interactions & Seamless Storefront Entry / Vehicle Ride Camera** (`scene/physics-gameplay.ts`):
     - Integrate ThreeRT's native Rapier physics (`__engine.physics`) for player capsule / interactive street props, automatic/interactive sliding shoji/glass shop doors allowing players to walk seamlessly inside furnished ground-floor shops, and `B` key vehicle ride-along camera mode.
  2. **Ray-Cast Occlusion & Early-Reflection Spatial Acoustics** (`scene/spatial-audio.ts` on ThreeRT Web Audio):
     - Procedural + synthesized multi-source 3D urban soundscape (rain on canvas awnings vs asphalt, passing bullet-train rumble on viaduct, izakaya alley chatter/shamisen murmur, car tires on wet pavement, crosswalk chime) modulated in real time by **3D ray-traced line-of-sight occlusion (`lowpass biquad cutoff`) and canyon/interior enclosure reverb (`early-reflection delay network`)**!
  3. **Closed-Loop AI World Compiler (`tools/world-compiler.ts`)**:
     - End-to-end automated pipeline: takes a JSON/OSM block graph (`tools/specs/sample-block.json`) -> generates parcels, roads, modular buildings, props & QEM Nanite clusters -> renders 4 diagnostic 1080p views with `threert-render` -> runs automated geometric + visual QA gates (checking silhouette entropy / non-boxiness, ground contact, exposure/contrast balance, triangle/memory budget) and emits a structured QA report + auto-regeneration hook!
  4. **Final Phase 1–4 Master 1080p24 Single-Take Showcase Video & Repo Documentation**:
     - Re-record the upgraded unbroken 1080p24 showcase reel (`out/reel/walk-street-nextgen-1080p.mp4` + `< 4.8 MB` preview GIF), refresh `docs/img/*.jpg` & `README.md` with full Phase 1–4 architecture & controls, run final clean check (no leaked secrets, clean `git status`), and push to `https://github.com/threert/walk-street`.
- **Acceptance Gates**:
  - `node tools/test-m8.ts` + `node tools/world-compiler.ts --verify` pass 100%.
  - Final 1080p24 MP4, preview GIF, and 1080p showcase stills verified visually by Supervisor and delivered to user.
