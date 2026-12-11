// WalkRT Phase 2 (Milestone M4) — Unified Atmospheric & Street Weather Physics (`weather-physics.ts`):
//   1. Procedural Multi-Ring Concentric Raindrop Puddle Ripples (`WK_PUDDLE_RIPPLES_WGSL`):
//      3-octave jittered impact lattice spawning dispersive capillary-gravity multi-ring wave packets
//      strictly inside wet puddles (`pud > 0.06`), scaled smoothly by `scene.rain` (flat mirror at `rain == 0`).
//   2. Awning & Roof-Eave Water Drip + Sidewalk/Puddle Micro-Splash System (`EaveDripSystem`):
//      GPU `Particles` emitting gravity-accelerated water droplets along 14 exact Aoyama-Koji storefront
//      awnings/eaves and Lantern Alley kawara eaves, bursting into crown micro-splashes at wet pavement impact,
//      paired with camera-wrapped street puddle raindrop micro-splashes.
//   3. Unified Coherent Gusting Wind Field (`WindField`):
//      2D spatial traveling gust wave field + altitude wind-shear profile coherently driving shop `noren`
//      curtains, Lantern Alley hanging `chōchin` lanterns, street zelkova foliage boughs, and Shitamachi
//      rooftop hanging laundry sheets.

import {
  Group,
  MeshStandardMaterial,
  ParticleFunction,
  Particles,
  RainCurtain,
  type Object3D,
} from "@threert/scene";
import { BUILDINGS } from "./aoyama-specs.ts";
import { ATLAS_RECTS, ATLAS_SIZE } from "./atlas-rects.ts";
import { MeshBuilder, atlasUV, makeRng, type V3 } from "./builder.ts";
import type { StreetMaterials } from "./materials.ts";

const uv = (k: keyof typeof ATLAS_RECTS) => atlasUV(ATLAS_RECTS[k], ATLAS_SIZE);

// =============================================================================
// 1. Procedural Animated Multi-Ring Concentric Raindrop Puddle Ripples (WGSL)
// =============================================================================
export const WK_PUDDLE_RIPPLES_WGSL = `
fn wk_ripple_octave(x: vec2<f32>, t: f32, cell_m: f32, rate: f32, max_r: f32, ring_k: f32, rain_prob: f32, seed_z: i32) -> vec2<f32> {
    let q = x / cell_m;
    let c = floor(q);
    let fq = q - c;
    let o = vec2<i32>(select(-1, 0, fq.x >= 0.5), select(-1, 0, fq.y >= 0.5));
    let n_cells = select(0, 4, rain_prob > 0.0);
    var grad = vec2<f32>(0.0);
    for (var k = 0; k < n_cells; k++) {
        let i = k & 1;
        let j = k >> 1;
        let ci = vec2<i32>(i32(c.x) + o.x + i, i32(c.y) + o.y + j);
        let ph = t * rate + wk_hash(ci.x, ci.y, seed_z);
        let age = fract(ph);
        let cyc = i32(floor(ph));
        if (wk_hash(ci.x * 37 + cyc * 13, ci.y * 17 - cyc * 7, seed_z + 19) > rain_prob) {
            continue;
        }
        let center = vec2<f32>(ci) + vec2<f32>(
            0.24 + 0.52 * wk_hash(ci.x + cyc * 5, ci.y, seed_z + 3),
            0.24 + 0.52 * wk_hash(ci.x, ci.y + cyc * 7, seed_z + 7)
        );
        let dv = (q - center) * cell_m;
        let dist = length(dv);
        let front = age * max_r;
        let band = 0.64 * max_r;
        let u = front - dist;
        if (dist > 1.5e-3 && u > -0.020 && u < band) {
            let norm_u = clamp(u / band, 0.0, 1.0);
            let packet = smoothstep(-0.020, 0.024, u) * (1.0 - norm_u) * (1.0 - 0.45 * norm_u);
            let life = (1.0 - age) * (1.0 - 0.55 * age);
            let spread = inverseSqrt(max(dist / max_r, 0.05));
            let slope = cos(u * ring_k) * packet * life * spread;
            grad += (dv / dist) * slope;
        }
    }
    return grad;
}

fn wk_puddle_ripples(x: vec2<f32>, t: f32, rain: f32, pud: f32) -> vec2<f32> {
    let r = clamp(rain, 0.0, 1.0);
    let pud_mask = smoothstep(0.06, 0.30, pud);
    if (r <= 1e-4 || pud_mask <= 1e-4) {
        return vec2<f32>(0.0);
    }
    let prob_macro = clamp(0.32 + 0.62 * r, 0.0, 0.94);
    let prob_med = clamp(0.36 + 0.60 * r, 0.0, 0.96);
    let prob_fine = clamp(0.35 + 0.62 * r, 0.0, 0.96);
    // 3 overlapping physical scales (2x2 quadrant search each): hero multi-ring drops (0.42 m), medium drops (0.27 m) & fine drizzle (0.16 m)
    var g = wk_ripple_octave(x, t, 0.42, 0.85, 0.34, 115.0, prob_macro, 11) * 0.64;
    let xr = vec2<f32>(x.x * 0.80 - x.y * 0.60, x.x * 0.60 + x.y * 0.80);
    g += wk_ripple_octave(xr + vec2<f32>(1.37, -0.83), t, 0.27, 1.18, 0.21, 165.0, prob_med, 37) * 0.48;
    g += wk_ripple_octave(x + vec2<f32>(-0.71, 1.93), t, 0.16, 1.55, 0.12, 230.0, prob_fine, 73) * 0.34;
    let amp = smoothstep(0.0, 0.18, r) * (0.11 + 0.15 * r) * pud_mask;
    return g * amp;
}
`;

// =============================================================================
// 2. Awning & Roof-Eave Water Drip + Puddle Micro-Splash Particle System
// =============================================================================
export interface EaveSegmentSpec {
  id: string;
  p0: V3;
  p1: V3;
  groundY: number;
}

/** Exact world-space awning hems & roof-eave drip lines matching `buildings.ts` & `aoyama-specs.ts`. */
export function collectEaveDripSegments(): EaveSegmentSpec[] {
  const groundY = 0.15;
  const gfH = 3.75;
  const pierW = 0.62;
  const segs: EaveSegmentSpec[] = [];

  for (const b of BUILDINGS) {
    const isWest = b.side === "west";
    const dir = isWest ? 1 : -1;
    const xFront = isWest ? -6.1 : 6.1;
    const shopZ0 = b.z0 + pierW;
    const shopZ1 = b.z1 - pierW;

    if (b.canopy.startsWith("awning_")) {
      const ayTop = groundY + gfH - 0.54;
      const ayBot = ayTop - 0.52 - 0.15; // bottom of scalloped canvas valence hem (2.69 m)
      const axOut = xFront + dir * 1.24;
      segs.push({
        id: `awning_${b.id}`,
        p0: [axOut, ayBot, shopZ0 - 0.12],
        p1: [axOut, ayBot, shopZ1 + 0.12],
        groundY,
      });
    } else if (b.canopy === "eaves_tile") {
      const eyBot = groundY + gfH - 0.50 - 0.36 - 0.04; // kawara eave front drip lip (3.00 m)
      const exOut = xFront + dir * 0.95;
      segs.push({
        id: `eave_${b.id}`,
        p0: [exOut, eyBot, b.z0 + 0.10],
        p1: [exOut, eyBot, b.z1 - 0.10],
        groundY,
      });
    } else if (b.canopy === "flat_dark") {
      const cy = groundY + gfH - 0.54 - 0.09; // steel canopy front fascia drip edge (3.27 m)
      const cxOut = xFront + dir * 0.95;
      segs.push({
        id: `canopy_${b.id}`,
        p0: [cxOut, cy, shopZ0 - 0.10],
        p1: [cxOut, cy, shopZ1 + 0.10],
        groundY,
      });
    }
  }

  // Lantern Alley (Yokocho) flanking kawara timber eaves (`x = 13.5..26.5, z = 4.45 & 8.95, y = 3.35 m`)
  segs.push({
    id: "alley_south_eave",
    p0: [6.5, 2.75, 3.82],
    p1: [13.4, 2.75, 3.82],
    groundY,
  });
  segs.push({
    id: "alley_north_eave",
    p0: [6.5, 2.75, 9.58],
    p1: [13.4, 2.75, 9.58],
    groundY,
  });
  segs.push({
    id: "alley_deep_south_eave",
    p0: [13.55, 3.34, 4.45],
    p1: [26.45, 3.34, 4.45],
    groundY,
  });
  segs.push({
    id: "alley_deep_north_eave",
    p0: [13.55, 3.34, 8.95],
    p1: [26.45, 3.34, 8.95],
    groundY,
  });

  return segs;
}

// Encodes all 16 architectural Aoyama-Koji storefront awning hems, kawara roof eaves, and Lantern Alley eaves
// inside one unified GPU ParticleFunction (1 TLAS instance instead of 16, zero extra MaterialFunction branches!).
const EAVE_DRIP_EMITTER = new ParticleFunction("walk_eave_drip", {
  params: {
    Wind: [0.65, 0.35, 0.0, 0.0],
    Opacity: 0.68,
  },
  code: `
    let rain_amt = clamp(i.rain, 0.0, 1.0);
    let active_frac = clamp(rain_amt * 2.2, 0.0, 1.0);
    let seg_id = u32(clamp(floor(i.rand.y * 16.0), 0.0, 15.0));
    let sub_r = fract(i.rand.y * 16.0);

    // Exact world-space awning hems & kawara roof-eave drip lines matching buildings.ts & aoyama-specs.ts:
    var p0 = vec3<f32>(-4.86, 2.69, -39.3);
    var p1 = vec3<f32>(-4.86, 2.69, -27.8);
    var flute_hz = 10.0;
    switch (seg_id) {
        case 0u:  { p0 = vec3<f32>(-4.86, 2.69, -39.30); p1 = vec3<f32>(-4.86, 2.69, -27.82); flute_hz = 10.0; } // w_bakery awning
        case 1u:  { p0 = vec3<f32>(-4.86, 2.69, -26.38); p1 = vec3<f32>(-4.86, 2.69, -13.82); flute_hz = 10.0; } // w_cafe awning
        case 2u:  { p0 = vec3<f32>(-5.15, 3.00, -12.90); p1 = vec3<f32>(-5.15, 3.00,  -1.30); flute_hz = 36.0; } // w_books kawara eave
        case 3u:  { p0 = vec3<f32>(-5.15, 3.27,  -0.38); p1 = vec3<f32>(-5.15, 3.27,  11.58); flute_hz =  0.0; } // w_gallery canopy
        case 4u:  { p0 = vec3<f32>(-4.86, 2.69,  13.02); p1 = vec3<f32>(-4.86, 2.69,  25.18); flute_hz = 10.0; } // w_vinyl awning
        case 5u:  { p0 = vec3<f32>(-5.15, 3.27,  26.62); p1 = vec3<f32>(-5.15, 3.27,  39.38); flute_hz =  0.0; } // w_mart canopy
        case 6u:  { p0 = vec3<f32>( 5.15, 3.27, -39.38); p1 = vec3<f32>( 5.15, 3.27, -26.82); flute_hz =  0.0; } // e_bar canopy
        case 7u:  { p0 = vec3<f32>( 4.86, 2.69, -25.38); p1 = vec3<f32>( 4.86, 2.69, -13.82); flute_hz = 10.0; } // e_florist awning
        case 8u:  { p0 = vec3<f32>( 5.15, 3.00, -12.90); p1 = vec3<f32>( 5.15, 3.00,  -3.50); flute_hz = 30.0; } // e_ramen kawara eave
        case 9u:  { p0 = vec3<f32>( 5.15, 3.00,  -3.10); p1 = vec3<f32>( 5.15, 3.00,   3.60); flute_hz = 22.0; } // e_wagashi kawara eave
        case 10u: { p0 = vec3<f32>( 5.15, 3.00,   9.80); p1 = vec3<f32>( 5.15, 3.00,  23.70); flute_hz = 42.0; } // e_izakaya kawara eave
        case 11u: { p0 = vec3<f32>( 4.86, 2.69,  24.62); p1 = vec3<f32>( 4.86, 2.69,  39.38); flute_hz = 10.0; } // e_tailor awning
        case 12u: { p0 = vec3<f32>( 6.50, 2.75,   3.84); p1 = vec3<f32>(13.40, 2.75,   3.84); flute_hz = 18.0; } // alley entrance south cornice
        case 13u: { p0 = vec3<f32>( 6.50, 2.75,   9.56); p1 = vec3<f32>(13.40, 2.75,   9.56); flute_hz = 18.0; } // alley entrance north cornice
        case 14u: { p0 = vec3<f32>(13.55, 3.34,   4.45); p1 = vec3<f32>(26.45, 3.34,   4.45); flute_hz = 40.0; } // alley deep south kawara eave
        default:  { p0 = vec3<f32>(13.55, 3.34,   8.95); p1 = vec3<f32>(26.45, 3.34,   8.95); flute_hz = 40.0; } // alley deep north kawara eave
    }

    var s_u = i.rand.z;
    if (flute_hz > 0.5) {
        s_u = clamp(s_u + 0.008 * sin(s_u * flute_hz * 6.2831853), 0.0, 1.0);
    }
    let eave_p = mix(p0, p1, s_u);
    let ground_y = 0.162;
    let fall_h = max(eave_p.y - ground_y, 0.35);
    let g = 9.81;
    let t_fall_max = sqrt(2.0 * fall_h / g);
    let t_hang = 0.14 + 0.10 * sub_r;
    let t_splash = 0.13;
    let t_cycle = t_hang + t_fall_max + t_splash + (0.14 + 0.38 * i.rand.w) * (1.30 - 0.55 * rain_amt);

    let local_t = fract(i.time / t_cycle + i.rand.x * 1.73 + i.rand.w) * t_cycle;
    var pos = eave_p;
    var u_vec = vec3<f32>(0.006, 0.0, 0.0);
    var v_vec = vec3<f32>(0.0, 0.010, 0.0);
    var alpha = 0.0;

    let dist_cam = distance(i.cam, eave_p);
    let dist_fade = smoothstep(0.30, 0.85, dist_cam) * (1.0 - smoothstep(19.0, 29.0, dist_cam));

    if (local_t < t_hang) {
        let f = local_t / t_hang;
        let swell = 0.60 + 0.55 * f;
        pos = eave_p - vec3<f32>(0.0, 0.012 * f, 0.0);
        let right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), normalize(i.cam - pos + vec3<f32>(1e-4, 0.0, 1e-4))));
        u_vec = right * (0.010 * swell);
        v_vec = vec3<f32>(0.0, 0.018 * swell, 0.0);
        alpha = $Opacity * (0.55 + 0.45 * f);
    } else if (local_t < t_hang + t_fall_max) {
        let tf = local_t - t_hang;
        let vy = g * tf;
        let wind_drift = vec2<f32>($Wind.x, $Wind.y) * (0.16 * tf * tf);
        pos = vec3<f32>(eave_p.x + wind_drift.x, eave_p.y - 0.5 * g * tf * tf, eave_p.z + wind_drift.y);
        let vel = vec3<f32>($Wind.x * 0.32 * tf, -vy, $Wind.y * 0.32 * tf);
        let up = normalize(-vel);
        let right = normalize(cross(up, normalize(i.cam - pos + vec3<f32>(1e-4, 0.0, 1e-4))));
        let streak_len = clamp(0.042 + vy * 0.032, 0.042, 0.28);
        u_vec = right * 0.0105;
        v_vec = up * (streak_len * 0.5);
        alpha = $Opacity;
    } else if (local_t < t_hang + t_fall_max + t_splash) {
        let ts = (local_t - t_hang - t_fall_max) / t_splash;
        let wind_end = vec2<f32>($Wind.x, $Wind.y) * (0.16 * t_fall_max * t_fall_max);
        let az = sub_r * 6.2831853;
        let rad = 0.012 + 0.055 * sqrt(ts);
        let crown_y = 0.032 * sin(ts * 3.14159265);
        pos = vec3<f32>(eave_p.x + wind_end.x + cos(az) * rad * 0.5, ground_y + crown_y, eave_p.z + wind_end.y + sin(az) * rad * 0.5);
        let right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), normalize(i.cam - pos + vec3<f32>(1e-4, 0.0, 1e-4))));
        u_vec = right * rad;
        v_vec = vec3<f32>(0.0, max(0.010, crown_y), 0.0);
        alpha = $Opacity * (1.0 - ts);
    }

    o.center = pos;
    o.u = u_vec;
    o.v = v_vec;
    o.visible = i.rand.x < active_frac && alpha > 0.005 && dist_fade > 0.005 && dot(pos - i.cam, i.fwd) > -0.35;
    o.custom = vec4<f32>(alpha * dist_fade * smoothstep(0.0, 0.15, rain_amt), 0.0, 0.0, 0.0);
  `,
});

const PUDDLE_SPLASH_EMITTER = new ParticleFunction("walk_puddle_micro_splash", {
  params: {
    Span: [18.0, 0.15, 18.0, 0.0],
    Opacity: 0.52,
  },
  code: `
    let rain_amt = clamp(i.rain, 0.0, 1.0);
    let active_frac = clamp(rain_amt * 1.85, 0.0, 1.0);
    let r3 = unit(pcg(bitcast<u32>(i.rand.z) ^ 0x517cc1b7u));
    let span = vec2<f32>($Span.x, $Span.z);
    let cell_xz = floor((i.cam.xz - span * 0.5) / span) * span;
    var pxz = cell_xz + vec2<f32>(i.rand.z, r3) * span;
    if (pxz.x - i.cam.x > span.x * 0.5) { pxz.x -= span.x; }
    if (pxz.x - i.cam.x < -span.x * 0.5) { pxz.x += span.x; }
    if (pxz.y - i.cam.z > span.y * 0.5) { pxz.y -= span.y; }
    if (pxz.y - i.cam.z < -span.y * 0.5) { pxz.y += span.y; }

    let on_road = abs(pxz.x) < 2.92 && abs(pxz.y) < 46.0;
    let road_y = 0.032 * (1.0 - min(1.0, (pxz.x / 2.95) * (pxz.x / 2.95)));
    let gy = select(0.154, road_y + 0.008, on_road);

    let period = (0.34 + 0.42 * i.rand.w) * (1.3 - 0.45 * rain_amt);
    let t_splash = 0.12;
    let lt = fract(i.time / period + i.rand.y) * period;
    let ts = clamp(lt / t_splash, 0.0, 1.0);

    let rad = 0.012 + 0.042 * sqrt(ts);
    let crown_h = 0.024 * sin(ts * 3.14159265);
    let pos = vec3<f32>(pxz.x, gy + crown_h * 0.5, pxz.y);
    let dist_cam = distance(pos, i.cam);
    let fade = smoothstep(0.45, 1.2, dist_cam) * (1.0 - smoothstep(9.5, 14.5, dist_cam));
    let right = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), normalize(i.cam - pos + vec3<f32>(1e-4, 0.0, 1e-4))));

    o.center = pos;
    o.u = right * rad;
    o.v = vec3<f32>(0.0, max(0.008, crown_h), 0.0);
    let in_corridor = (abs(pxz.x) < 6.0 && abs(pxz.y) < 44.0) || (pxz.x >= 5.8 && pxz.x <= 26.4 && pxz.y >= 3.85 && pxz.y <= 9.55);
    o.visible = in_corridor && lt < t_splash && i.rand.x < active_frac && fade > 0.005 && dot(pos - i.cam, i.fwd) > -0.25;
    o.custom = vec4<f32>($Opacity * (1.0 - ts) * fade * smoothstep(0.0, 0.18, rain_amt), 0.0, 0.0, 0.0);
  `,
});

export class EaveDripSystem extends Group {
  readonly segments: EaveSegmentSpec[];
  readonly totalParticles: number;

  constructor() {
    super();
    this.name = "eave_drip_system";
    this.segments = collectEaveDripSegments();

    // Share the built-in `rain_streak` MaterialFunction (`RainCurtain`) with glistening water-droplet parameters
    // so `pathtrace` & `translucent` add zero extra MaterialFunction switch branches on Metal AGX!
    const dripMat = new RainCurtain({
      drops: 1,
      color: [0.90, 0.93, 0.98],
      emissive: [1.35, 1.18, 0.96],
    }).material;
    dripMat.name = "eaveWaterDripMat";

    const eaveDrips = new Particles({
      count: 3800,
      material: dripMat,
      emitter: EAVE_DRIP_EMITTER.with({
        Wind: [0.65, 0.35, 0, 0],
        Opacity: 0.84,
      }),
    });
    eaveDrips.name = "eave_water_drips";
    eaveDrips.visible = true;
    this.add(eaveDrips);

    const puddleSplashes = new Particles({
      count: 1800,
      material: dripMat,
      emitter: PUDDLE_SPLASH_EMITTER.with({
        Span: [18.0, 0.15, 18.0, 0],
        Opacity: 0.68,
      }),
    });
    puddleSplashes.name = "street_puddle_micro_splashes";
    puddleSplashes.visible = true;
    this.add(puddleSplashes);

    this.totalParticles = 5600;
  }
}

// =============================================================================
// 3. Unified Coherent Gusting Wind Field (`WindField`)
// =============================================================================
export interface WindSample {
  /** Instantaneous wind velocity (m/s) along X and Z at `(x, y, z, t)`. */
  vx: number;
  vz: number;
  /** Magnitude (m/s). */
  speed: number;
  /** Normalized 0..1 gust envelope for phase-coherent cloth / lantern / foliage response. */
  gust: number;
}

interface SwayRig {
  kind: "noren" | "lantern" | "foliage" | "laundry";
  group: Group;
  anchor: V3;
  axis: "x" | "z" | "xz";
  stiffness: number;
  omega: number;
  phaseOffset: number;
  baseRotX: number;
  baseRotZ: number;
}

export class WindField {
  readonly root = new Group();
  private rigs: SwayRig[] = [];
  /** Prevailing breeze azimuth (~28 deg NNE along canyon & across Shitamachi rooftops). */
  baseDirX = 0.48;
  baseDirZ = 0.877;
  baseSpeed = 2.6;
  gustAmplitude = 2.4;

  constructor(scene: Object3D, M: StreetMaterials) {
    this.root.name = "wind_field_props";
    this.root.movable = true;
    scene.add(this.root);

    this.buildNorenRigs(M);
    this.buildLanternGarlandRigs(M);
    this.buildStreetFoliageBoughRigs(M);
    this.buildShitamachiLaundryRigs(M);
  }

  get rigCount(): number {
    return this.rigs.length;
  }

  /** Evaluates the spatially coherent traveling gust wave field at world point `(x, y, z)` and `time` (s). */
  sample(x: number, y: number, z: number, time: number, rain = 0): WindSample {
    // Power-law atmospheric boundary-layer wind shear (rooftop laundry at 15 m catches stronger wind than 2.5 m street!)
    const shear = Math.pow(Math.max(1.4, y) / 6.0, 0.24);
    const stormBoost = 1.0 + 0.42 * Math.max(0, Math.min(1, rain));

    // Projected coordinate along prevailing wind propagation vector (28 m primary gust wavelength traveling at 5.4 m/s)
    const along = x * this.baseDirX + z * this.baseDirZ;
    const cross = -x * this.baseDirZ + z * this.baseDirX;

    const w1 = Math.sin(along * 0.224 - time * 1.95);
    const w2 = Math.sin(along * 0.410 - time * 3.15 + cross * 0.11 + 1.3);
    const w3 = Math.sin(cross * 0.280 - time * 2.45 + 0.7);
    const gustRaw = 0.54 * w1 + 0.31 * w2 + 0.15 * w3; // [-1, 1]
    const gust = Math.max(0, Math.min(1, 0.5 + 0.5 * gustRaw));

    const speed = Math.max(0.25, (this.baseSpeed + this.gustAmplitude * gustRaw) * shear * stormBoost);
    // Subtle cross-wind turbulence swirl inside the street canyon
    const crossSwirl = 0.22 * w3 * shear * stormBoost;
    const vx = this.baseDirX * speed - this.baseDirZ * crossSwirl;
    const vz = this.baseDirZ * speed + this.baseDirX * crossSwirl;
    return { vx, vz, speed, gust };
  }

  /** Updates all live wind-driven noren, lantern garlands, zelkova foliage boughs, and Shitamachi rooftop laundry. */
  update(time: number, rain = 0): void {
    for (const rig of this.rigs) {
      const w = this.sample(rig.anchor[0], rig.anchor[1], rig.anchor[2], time, rain);
      // Aerodynamic drag torque ~ v^2 / stiffness + high-frequency cloth/leaf flutter
      const flutter =
        0.18 * Math.sin(time * rig.omega + rig.phaseOffset) +
        0.09 * Math.sin(time * (rig.omega * 1.83) + rig.phaseOffset * 1.7);
      const aero = (w.speed * (0.65 + 0.55 * w.gust)) / rig.stiffness;

      if (rig.kind === "noren") {
        // Hinged along top bamboo pole (parallel to Z), billowing in X + gentle Z wave
        const signX = rig.anchor[0] > 0 ? -1 : 1;
        const billowZ = signX * (0.045 * aero + 0.028 * flutter * w.speed * 0.35);
        const swayX = 0.018 * (w.vz / rig.stiffness) + 0.012 * flutter;
        rig.group.rotation.set(rig.baseRotX + swayX, 0, rig.baseRotZ + billowZ);
      } else if (rig.kind === "lantern") {
        // Catenary lantern garland spanned across Z (3.9..9.5) swinging primarily along alley X axis!
        const swingZ = -(w.vx / rig.stiffness) * 0.048 - 0.022 * flutter * (0.5 + w.gust);
        const swingX = (w.vz / rig.stiffness) * 0.018 + 0.010 * flutter;
        rig.group.rotation.set(rig.baseRotX + swingX, 0, rig.baseRotZ + swingZ);
      } else if (rig.kind === "foliage") {
        // Outer zelkova foliage bough dipping & swaying coherently with passing gusts
        const pitchX = (w.vz / rig.stiffness) * 0.036 + 0.024 * flutter * (0.5 + 0.6 * w.gust);
        const rollZ = -(w.vx / rig.stiffness) * 0.036 + 0.020 * Math.cos(time * rig.omega * 1.15 + rig.phaseOffset);
        rig.group.rotation.set(rig.baseRotX + pitchX, 0, rig.baseRotZ + rollZ);
      } else {
        // Shitamachi rooftop hanging laundry sheet hinged at horizontal drying pole (parallel to X), billowing in Z!
        const billowX = (w.vz / rig.stiffness) * 0.075 + 0.045 * flutter * (0.45 + 0.75 * w.gust);
        const twistZ = -(w.vx / rig.stiffness) * 0.020;
        rig.group.rotation.set(rig.baseRotX + billowX, 0, rig.baseRotZ + twistZ);
      }
    }
  }

  private buildNorenRigs(M: StreetMaterials): void {
    const groundY = 0.15;
    const doorW = 1.05;
    const pierW = 0.62;
    let idx = 0;
    for (const spec of BUILDINGS) {
      if (!spec.noren) continue;
      const isWest = spec.side === "west";
      const dir = isWest ? 1 : -1;
      const xFront = isWest ? -6.1 : 6.1;
      const shopZ1 = spec.z1 - pierW;
      const doorZ0 = shopZ1 - doorW - 0.18;
      const doorZ1 = shopZ1 - 0.18;
      const nx = xFront + dir * 0.18;
      const nyTop = groundY + 2.48;
      const nz = (doorZ0 + doorZ1) * 0.5;

      const poleGroup = new Group();
      poleGroup.name = `wind_noren_mount_${spec.id}`;
      poleGroup.movable = true;
      poleGroup.position.set(nx, nyTop, nz);
      const poleB = new MeshBuilder();
      poleB.tube([[0, 0, -0.78], [0, 0, 0.78]], 0.016, 6);
      const poleMesh = poleB.toMesh(M.cedarWood, `noren_pole_${spec.id}`);
      poleMesh.movable = true;
      poleGroup.add(poleMesh);
      this.root.add(poleGroup);

      // Individual split noren panels so neighboring cloth panels flutter with slight phase offset
      const nUV = uv(spec.noren);
      const panelW = 0.44, gap = 0.05, h = 0.78;
      for (let p = 0; p < 3; p++) {
        const cz = (p - 1) * (panelW + gap);
        const flap = new Group();
        flap.name = `wind_noren_${spec.id}_${p}`;
        flap.movable = true;
        flap.position.set(nx, nyTop, nz + cz);
        const nb = new MeshBuilder();
        nb.quad([0, -h, panelW * 0.5], [0, -h, -panelW * 0.5], [0, 0, -panelW * 0.5], [0, 0, panelW * 0.5], nUV);
        const m = nb.toMesh(M.atlasFabric, `noren_cloth_${spec.id}_${p}`);
        m.movable = true;
        flap.add(m);
        this.root.add(flap);

        this.rigs.push({
          kind: "noren",
          group: flap,
          anchor: [nx, nyTop, nz + cz],
          axis: "z",
          stiffness: 2.1 + p * 0.15,
          omega: 4.4 + p * 0.45,
          phaseOffset: idx * 1.1 + p * 0.85,
          baseRotX: 0,
          baseRotZ: 0,
        });
      }
      idx++;
    }
  }

  private buildLanternGarlandRigs(M: StreetMaterials): void {
    const spans: Array<{ a: V3; b: V3; sag: number; count: number }> = [
      { a: [6.2, 4.5, 3.9], b: [6.2, 4.5, 9.5], sag: 0.48, count: 7 },
      { a: [11.5, 4.35, 3.9], b: [11.5, 4.35, 9.5], sag: 0.52, count: 7 },
      { a: [17.0, 4.35, 3.9], b: [17.0, 4.35, 9.5], sag: 0.50, count: 7 },
      { a: [22.5, 4.35, 3.9], b: [22.5, 4.35, 9.5], sag: 0.48, count: 7 },
    ];
    const rWarm = uv("lantern_warm");
    const rRed = uv("lantern_red");

    spans.forEach((sp, sIdx) => {
      // Static catenary wire stays taut between wall anchors while each hanging chōchin lantern pendulums from its cord!
      const wireB = new MeshBuilder();
      wireB.cable(sp.a, sp.b, sp.sag, 0.01, 14);
      const wireMesh = wireB.toMesh(M.darkIron, `wind_garland_wire_${sIdx}`);
      wireMesh.movable = true;
      this.root.add(wireMesh);

      for (let k = 1; k <= sp.count; k++) {
        const f = k / (sp.count + 1);
        const dip = 4 * f * (1 - f) * sp.sag;
        const px = sp.a[0] + (sp.b[0] - sp.a[0]) * f;
        const pyPivot = sp.a[1] + (sp.b[1] - sp.a[1]) * f - dip + 0.02;
        const pz = sp.a[2] + (sp.b[2] - sp.a[2]) * f;

        const lg = new Group();
        lg.name = `wind_chochin_${sIdx}_${k}`;
        lg.movable = true;
        lg.position.set(px, pyPivot, pz);

        const capB = new MeshBuilder();
        const bodyB = new MeshBuilder();
        const dy = -0.24; // lantern center offset below wire pivot
        capB.tube([[0, -0.04, 0], [0, 0, 0]], 0.008, 4);
        capB.cylinder(0, dy + 0.17, 0, 0.08, 0.06, 0.035, 10);
        capB.cylinder(0, dy - 0.20, 0, 0.06, 0.08, 0.035, 10);

        const isRed = k % 2 === 0;
        const r = isRed ? rRed : rWarm;
        bodyB.cylinder(0, dy - 0.17, 0, 0.085, 0.14, 0.08, 12, false, [r[0], r[1], r[2], r[1] + (r[3] - r[1]) * 0.2]);
        bodyB.cylinder(0, dy - 0.09, 0, 0.14, 0.14, 0.18, 12, false, [r[0], r[1] + (r[3] - r[1]) * 0.15, r[2], r[1] + (r[3] - r[1]) * 0.85]);
        bodyB.cylinder(0, dy + 0.09, 0, 0.14, 0.085, 0.08, 12, false, [r[0], r[1] + (r[3] - r[1]) * 0.8, r[2], r[3]]);

        const capMesh = capB.toMesh(M.darkIron, `chochin_cap_${sIdx}_${k}`);
        const bodyMesh = bodyB.toMesh(isRed ? M.atlasLanternRed : M.atlasLanternWarm, `chochin_body_${sIdx}_${k}`);
        capMesh.movable = true;
        bodyMesh.movable = true;
        lg.add(capMesh);
        lg.add(bodyMesh);
        this.root.add(lg);

        this.rigs.push({
          kind: "lantern",
          group: lg,
          anchor: [px, pyPivot, pz],
          axis: "z",
          stiffness: 2.6 + 0.2 * Math.abs(k - 4),
          omega: 3.6 + 0.18 * (k % 3),
          phaseOffset: sIdx * 0.9 + k * 0.55,
          baseRotX: 0,
          baseRotZ: 0,
        });
      }
    });
  }

  private buildStreetFoliageBoughRigs(M: StreetMaterials): void {
    // 7 Aoyama-Koji street zelkova crowns (`bake-nanite.ts:874-880`): outer flexible wind-fluttering leaf boughs!
    const trees: Array<{ x: number; z: number; h: number; seed: number }> = [
      { x: -3.55, z: -31.5, h: 8.2, seed: 101 },
      { x: -3.55, z: -15.2, h: 8.6, seed: 155 },
      { x: -3.55, z: -5.8, h: 8.4, seed: 202 },
      { x: -3.55, z: 19.8, h: 8.0, seed: 303 },
      { x: 3.55, z: -20.5, h: 8.4, seed: 404 },
      { x: 3.55, z: 16.5, h: 7.8, seed: 505 },
      { x: 3.55, z: 32.5, h: 8.2, seed: 606 },
    ];

    for (const tr of trees) {
      const rng = makeRng(tr.seed + 900);
      const archDir = tr.x < 0 ? 1 : -1;
      for (let b = 0; b < 4; b++) {
        const ang = (b / 4) * Math.PI * 2 + rng.range(-0.25, 0.25);
        const rad = tr.h * rng.range(0.18, 0.26);
        const px = tr.x + archDir * 0.18 + Math.cos(ang) * rad;
        const py = 0.15 + tr.h * rng.range(0.56, 0.78);
        const pz = tr.z + Math.sin(ang) * rad;

        const bg = new Group();
        bg.name = `wind_bough_${tr.seed}_${b}`;
        bg.movable = true;
        bg.position.set(px, py, pz);

        const lb = new MeshBuilder();
        for (let k = 0; k < 3; k++) {
          const ka = ang + (k - 1) * 0.52;
          const len = rng.range(0.68, 0.92);
          const wid = rng.range(0.54, 0.72);
          const fx = Math.cos(ka) * 0.88, fy = 0.28 + k * 0.08, fz = Math.sin(ka) * 0.88;
          const sx = -Math.sin(ka) * wid * 0.5, sz = Math.cos(ka) * wid * 0.5;
          const p0: V3 = [0, 0, 0];
          const p1: V3 = [fx * len, fy * len, fz * len];
          lb.quad([p0[0] - sx, 0.05, p0[2] - sz], p0, p1, [p1[0] - sx, p1[1] + 0.05, p1[2] - sz], [0, 0, 0.5, 1]);
          lb.quad(p0, [p0[0] + sx, 0.05, p0[2] + sz], [p1[0] + sx, p1[1] + 0.05, p1[2] + sz], p1, [0.5, 0, 1, 1]);
        }
        const mesh = lb.toMesh(M.foliageCard, `bough_leaves_${tr.seed}_${b}`);
        mesh.movable = true;
        bg.add(mesh);
        this.root.add(bg);

        this.rigs.push({
          kind: "foliage",
          group: bg,
          anchor: [px, py, pz],
          axis: "xz",
          stiffness: 3.2 + rng.range(0, 0.6),
          omega: 3.1 + rng.range(0, 0.9),
          phaseOffset: tr.seed * 0.07 + b * 1.4,
          baseRotX: 0,
          baseRotZ: 0,
        });
      }
    }
  }

  private buildShitamachiLaundryRigs(M: StreetMaterials): void {
    // Exact Shitamachi hero rooftop drying racks (`shitamachi.ts:444, 536`)
    const racks: Array<{ cx: number; roofY: number; cz: number; w: number; d: number; h: number; mats: MeshStandardMaterial[]; seed: number }> = [
      {
        cx: 92.3,
        roofY: 12.64,
        cz: 11.6,
        w: 2.7,
        d: 2.0,
        h: 1.92,
        mats: [M.laundryRed, M.laundryWhite, M.laundryGrey, M.laundryBlue, M.laundryWhite],
        seed: 7101,
      },
      {
        cx: 89.9,
        roofY: 13.54,
        cz: 19.6,
        w: 2.7,
        d: 2.2,
        h: 1.92,
        mats: [M.laundryWhite, M.laundryBlue, M.laundryGrey, M.laundryWhite, M.laundryDenim],
        seed: 7202,
      },
    ];

    racks.forEach((rk, rIdx) => {
      const rng = makeRng(rk.seed);
      const hw = rk.w * 0.5;
      const hd = rk.d * 0.5;
      const topY = rk.roofY + rk.h - 0.12;
      const poleZs = [rk.cz - hd * 0.55, rk.cz + hd * 0.10, rk.cz + hd * 0.65];
      let ci = 0;

      poleZs.forEach((pz, pIdx) => {
        const nItems = 3 + (pIdx % 2);
        for (let k = 0; k < nItems; k++) {
          const mat = rk.mats[ci++ % rk.mats.length];
          const ix = rk.cx - hw + 0.34 + (k / Math.max(1, nItems - 1)) * Math.max(0.4, rk.w - 0.68) + rng.range(-0.06, 0.06);
          const cw = rng.range(0.32, 0.66);
          const ch = rng.range(0.50, 0.96);

          const sg = new Group();
          sg.name = `wind_laundry_${rIdx}_${pIdx}_${k}`;
          sg.movable = true;
          sg.position.set(ix, topY, pz);

          const cb = new MeshBuilder();
          cb.quad([-cw * 0.5, -ch, -0.025], [cw * 0.5, -ch, -0.025], [cw * 0.5, 0, -0.018], [-cw * 0.5, 0, -0.018]);
          cb.quad([cw * 0.5, -ch, 0.025], [-cw * 0.5, -ch, 0.025], [-cw * 0.5, 0, 0.018], [cw * 0.5, 0, 0.018]);
          const mesh = cb.toMesh(mat, `laundry_sheet_${rIdx}_${pIdx}_${k}`);
          mesh.movable = true;
          sg.add(mesh);
          this.root.add(sg);

          this.rigs.push({
            kind: "laundry",
            group: sg,
            anchor: [ix, topY, pz],
            axis: "x",
            stiffness: 2.3 + ch * 0.45,
            omega: 3.9 + rng.range(-0.4, 0.6),
            phaseOffset: rIdx * 1.7 + pIdx * 0.9 + k * 0.65,
            baseRotX: 0.06,
            baseRotZ: 0,
          });
        }
      });
    });
  }
}
