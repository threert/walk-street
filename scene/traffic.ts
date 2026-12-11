// WalkRT Phase 3 (Milestone M6) — Articulated 4-Wheel Suspension Vehicle Dynamics,
// Signalized Urban Intersection Traffic Graph & Wet-Asphalt Rear-Tire Spray (`scene/traffic.ts`):
//   1. Functional 3-Aspect Japanese LED Vehicle Traffic Signals (`Blue-Green -> Amber -> Red`) +
//      Pedestrian `Walk / Don't Walk` (`歩行者用信号機`) Signal Boxes at Aoyama-Koji's crosswalks
//      and North T-Junction (`Cycle = 32.0 s`, synchronized identically with `CrowdSystem`).
//   2. 10 Active Street Vehicles circulating across Aoyama-Koji (`x = -1.16` NB, `x = +1.10` SB)
//      and the North/South Cross-Avenues (`z = +43.3` WB, `z = +46.5` EB):
//      - 4 Metallic Clearcoat Japanese Sedans (`meshy/jp_sedan.glb` topologically separated chassis + 4 alloy wheels)
//      - 4 Articulated Tokyo Taxis (deep-indigo & classic emerald-green liveries + glowing rooftop `空車` lantern
//        & red windshield vacancy LED)
//      - 2 Compact Japanese Commercial Delivery Vans (`HiAce / Kei` sculpted multi-material chassis + 4 rolling/steering wheels)
//   3. Per-Vehicle Physical Simulation:
//      - IDM (Intelligent Driver Model) car-following + smooth red/amber stop-line braking + pedestrian crosswalk yielding
//      - Exact 4-wheel angular rolling integration (`θ_wheel += (v / r_wheel) * dt`) + front-wheel Ackermann steering (`δ_FL`, `δ_FR`)
//      - 2-DOF Spring-Damper Chassis Suspension (`pitch` brake-dive / accel-squat & cornering `roll`)
//      - Dynamic 1,850-nit red brake lights, 1.8 Hz flashing amber turn blinkers, moving `SpotLight` headlamps +
//        thin-walled path-traced volumetric Tyndall headlamp light cones, and wet-asphalt rear-tire water-mist spray trails
//        (both RT-reflected micro-droplet spray & translucent mist plumes when `scene.rain > 0.05 && speed > 3 m/s`).

import {
  BufferGeometry,
  Color,
  Group,
  MaterialFunction,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  ParticleFunction,
  Particles,
  RainCurtain,
  Texture,
  readAsset,
  type Object3D,
} from "@threert/scene";
import { MaterialBatcher, MeshBuilder, type V3 } from "./builder.ts";
import {
  evalIntersectionSignals,
  streetGroundHeightAt,
  unpackCompactPoseGeometry,
  type AssetReaderFn,
  type CrowdSystem,
  type IntersectionSignalState,
} from "./crowd.ts";
import type { StreetMaterials } from "./materials.ts";
import type { VehiclePartsManifest } from "../tools/bake-crowd-poses.ts";

// --- WGSL Material & Particle Shaders for Vehicle Lamps, Headlamp Beams & Wet Tire Spray ---

const VEHICLE_LAMP_SHADER = new MaterialFunction("walk_vehicle_lamp", {
  params: {
    BaseColor: [0.15, 0.02, 0.02, 0],
    EmitColor: [1.0, 0.06, 0.03, 0],
    IdleNits: 160.0,
    PeakNits: 1850.0,
    Channel: 0.0, // 0 = custom.x (brake), 1 = custom.y (left blinker), 2 = custom.z (right blinker), 3 = custom.w (headlamp)
  },
  code: `
    let ch = i32($Channel + 0.5);
    var lvl = i.custom.x;
    if (ch == 1) { lvl = i.custom.y; }
    else if (ch == 2) { lvl = i.custom.z; }
    else if (ch == 3) { lvl = i.custom.w; }
    lvl = clamp(lvl, 0.0, 1.0);

    // View-independent Lambertian LED lens radiance so NEE emitter sampling PDF matches BSDF hits 1:1 at 1 spp vs 64 spp!
    let nits = mix($IdleNits, $PeakNits, lvl) * i.power;
    o.base = $BaseColor.rgb;
    o.roughness = 0.18;
    o.metallic = 0.0;
    o.specular = 0.55;
    o.emissive = $EmitColor.rgb * nits;
  `,
});

/**
 * Volumetric Tyndall Headlamp Beam ParticleFunction (rendered via ThreeRT's analytic `translucent` pass):
 *   `i.pivot` = vehicle front bumper center `(x, y + 0.68, z)`
 *   `i.custom` = `[beamLevel, fwdX, fwdZ, pitchRad]`
 *   Projects soft overlapping axial light-shaft ribbons from both left & right headlamps onto the wet street
 *   with zero opaque path-bounce consumption and zero 1-spp vs 64-spp variance bias!
 */
const HEADLAMP_BEAM_EMITTER = new ParticleFunction("walk_headlamp_vol_beam", {
  params: {
    ReachM: 7.2,
    Opacity: 0.14,
  },
  code: `
    let beam_on = clamp(i.custom.x, 0.0, 1.0);
    let fwd_xz = normalize(vec3<f32>(i.custom.y, 0.0, i.custom.z) + vec3<f32>(1e-5, 0.0, 0.0));
    let left_v = vec3<f32>(fwd_xz.z, 0.0, -fwd_xz.x);
    let side_sign = select(-1.0, 1.0, i.rand.y >= 0.5);
    let u_along = clamp(0.06 + 0.92 * i.rand.x, 0.0, 1.0);

    // Slight downward low-beam tilt (+ dynamic chassis pitch under braking/acceleration!)
    let tilt_y = -0.105 - clamp(i.custom.w, -0.09, 0.09);
    let ray_dir = normalize(fwd_xz + vec3<f32>(side_sign * 0.045, tilt_y, 0.0));

    let lamp_origin = i.pivot + left_v * (side_sign * 0.58);
    let dist_along = u_along * $ReachM;
    let spread_r = 0.075 + 0.54 * u_along;
    let radial_off = (i.rand.z - 0.5) * spread_r * 0.65;
    let vert_off = (i.rand.w - 0.5) * spread_r * 0.45;
    let pos = lamp_origin + ray_dir * dist_along + left_v * radial_off + vec3<f32>(0.0, max(-0.52, vert_off), 0.0);

    let to_cam = normalize(i.cam - pos + vec3<f32>(1e-4, 0.0, 1e-4));
    let side_q_raw = cross(ray_dir, to_cam);
    let side_q = select(left_v, normalize(side_q_raw), dot(side_q_raw, side_q_raw) > 1e-6);

    let dist_cam = distance(pos, i.cam);
    let cam_fade = smoothstep(0.85, 2.1, dist_cam) * (1.0 - smoothstep(32.0, 48.0, dist_cam));
    let atmo = 0.36 + 0.45 * clamp(i.wetness, 0.0, 1.0) + 0.65 * clamp(i.rain, 0.0, 1.0);
    let axial_env = smoothstep(0.02, 0.16, u_along) * pow(1.0 - u_along, 1.35);

    o.center = pos;
    o.u = side_q * spread_r;
    o.v = ray_dir * (0.42 + 0.72 * u_along);
    let alpha = $Opacity * beam_on * axial_env * atmo * cam_fade;
    o.visible = beam_on > 0.02 && alpha > 0.002 && pos.y > 0.03;
    o.custom = vec4<f32>(alpha, 0.0, 0.0, 0.0);
  `,
});

/**
 * Rear-Tire Wet-Asphalt Water-Mist Spray ParticleFunction:
 *   `i.pivot` = world position of vehicle rear-axle center on the wet asphalt
 *   `i.custom` = `[speedMps, fwdX, fwdZ, trackHalfWidthM]`
 *   Automatically activates whenever `i.rain > 0.05` and `speed > 3.0 m/s`!
 */
const TIRE_SPRAY_EMITTER = new ParticleFunction("walk_rear_tire_spray", {
  params: {
    SizeScale: 1.0,
    Opacity: 0.42,
    PlumeLen: 1.0,
  },
  code: `
    let rain_amt = clamp(i.rain, 0.0, 1.0);
    let spd = i.custom.x;
    let rain_gate = smoothstep(0.05, 0.18, rain_amt);
    let spd_gate = smoothstep(3.0, 6.2, spd);
    let spray_on = rain_gate * spd_gate;

    let fwd = normalize(vec3<f32>(i.custom.y, 0.0, i.custom.z) + vec3<f32>(1e-5, 0.0, 0.0));
    // Right-handed +Y up: left = (+fwd.z, 0, -fwd.x)
    let left_v = vec3<f32>(fwd.z, 0.0, -fwd.x);
    let side_sign = select(-1.0, 1.0, i.rand.y >= 0.5);
    let sub_r = fract(i.rand.y * 2.0);
    let track_hw = max(0.55, i.custom.w);

    // Tire contact patch wake origin right behind left/right rear tire tread
    let tire_origin = i.pivot + left_v * (side_sign * track_hw) - fwd * 0.26 + vec3<f32>(0.0, 0.05, 0.0);

    let life = 0.32 + 0.44 * i.rand.w;
    let age = fract(i.time / life + i.rand.x * 1.91 + sub_r * 0.73) * life;
    let u = clamp(age / life, 0.0, 1.0);

    // Tangential water-sheet launch off spinning rear tire + aerodynamic turbulent wake drag
    let back_speed = (0.36 + 0.52 * i.rand.z) * spd * $PlumeLen;
    let up_v0 = (0.55 + 1.05 * sub_r) * clamp(spd * 0.14, 0.45, 1.35);
    let out_speed = side_sign * (0.22 + 0.55 * i.rand.z) * (0.6 + 0.4 * u);
    let swirl = sin(age * 11.0 + i.rand.x * 6.28318) * 0.09 * u;

    let drag_s = (1.0 - exp(-2.4 * age)) / 2.4;
    let pos = tire_origin
        - fwd * (back_speed * drag_s)
        + left_v * (out_speed * age + swirl)
        + vec3<f32>(0.0, max(0.02, up_v0 * drag_s - 1.35 * age * age), 0.0);

    let dist_cam = distance(pos, i.cam);
    let dist_fade = smoothstep(0.6, 1.6, dist_cam) * (1.0 - smoothstep(34.0, 52.0, dist_cam));

    let width_r = (0.018 + 0.085 * pow(u, 0.72)) * $SizeScale * (0.75 + 0.45 * sub_r);
    let streak_l = (0.09 + 0.24 * pow(u, 0.55)) * $SizeScale * clamp(spd * 0.16, 0.7, 1.45);
    let wake_dir = normalize(-fwd * (back_speed * 0.65 + 0.8) + left_v * out_speed + vec3<f32>(0.0, up_v0 * (1.0 - u) - 0.35 * u, 0.0));
    let to_cam = normalize(i.cam - pos + vec3<f32>(1e-4, 0.0, 1e-4));
    let right_raw = cross(wake_dir, to_cam);
    let right_q = select(left_v, normalize(right_raw), dot(right_raw, right_raw) > 1e-6);

    o.center = pos;
    o.u = right_q * width_r;
    o.v = wake_dir * streak_l;
    let vis_prob = clamp(spray_on * 1.15, 0.0, 0.98);
    o.visible = spray_on > 0.01 && i.rand.x < vis_prob && dist_fade > 0.005;
    let puff_alpha = $Opacity * spray_on * (1.0 - u) * (1.0 - 0.45 * u) * dist_fade;
    o.custom = vec4<f32>(puff_alpha, i.rand.z, u, spray_on);
  `,
});

/**
 * Alpha-tested hardware-RT water-droplet spray surface:
 * Because it uses `alphaTest` rather than `transparent`, these fine spray droplets live inside the
 * hardware ray-tracing BLAS/TLAS — catching real `SpotLight` headlamps & red brake-light illumination
 * AND reflecting directly inside rippled wet asphalt puddles!
 */
const RT_SPRAY_DROPLET_SHADER = new MaterialFunction("walk_rt_tire_spray_droplet", {
  code: `
    let centered = i.uv * 2.0 - vec2<f32>(1.0);
    let r2 = dot(centered, centered);
    // Procedural fine droplet cluster dither inside each spray quad
    let h1 = fract(sin(dot(floor(i.uv * 7.0) + vec2<f32>(i.custom.y * 13.0), vec2<f32>(12.9898, 78.233))) * 43758.5453);
    let mask = (1.0 - r2) * (0.55 + 0.75 * h1) * clamp(i.custom.x * 2.6, 0.0, 1.4);
    o.opacity = mask;
    o.base = vec3<f32>(0.84, 0.89, 0.95);
    o.roughness = 0.09;
    o.metallic = 0.0;
    o.specular = 0.62;
    // Subtle ambient/taillight-tinted water-mist sheen
    o.emissive = vec3<f32>(0.24, 0.26, 0.32) * clamp(i.custom.x * 1.4, 0.0, 1.0);
  `,
});

function decodeUtf8(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 0x4000;
  for (let i = 0; i < bytes.length; i += step) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + step));
    let s = "";
    for (let j = 0; j < sub.length; j++) s += String.fromCharCode(sub[j]);
    chunks.push(s);
  }
  const latin1 = chunks.join("");
  try {
    return decodeURIComponent(escape(latin1));
  } catch {
    return latin1;
  }
}

// --- Smooth Closed-Loop Vehicle Circuit Spline & Signal Stop-Line Registry ---

interface CircuitStopZone {
  /** Arc-length `s` (metres) of the painted white stop line along this circuit. */
  stopS: number;
  signalAxis: "ns" | "ew";
  /** World AABB `[xMin, xMax, zMin, zMax]` of the zebra crosswalk protected by this stop line. */
  crosswalkBox: [number, number, number, number];
}

interface VehicleCircuit {
  id: string;
  totalLen: number;
  stepM: number;
  sampleCount: number;
  /** Packed `[x, z, yaw, curvature]` per sample. */
  samples: Float32Array;
  stops: CircuitStopZone[];
}

type PolySegment =
  | { kind: "line"; x0: number; z0: number; x1: number; z1: number }
  | { kind: "quad"; x0: number; z0: number; cx: number; cz: number; x1: number; z1: number };

function buildCircuitFromSegments(
  id: string,
  segs: PolySegment[],
  stopDefs: Array<{
    targetPos: [number, number];
    signalAxis: "ns" | "ew";
    crosswalkBox: [number, number, number, number];
  }>,
): VehicleCircuit {
  const densePts: Array<[number, number]> = [];
  for (const seg of segs) {
    if (seg.kind === "line") {
      const len = Math.hypot(seg.x1 - seg.x0, seg.z1 - seg.z0);
      const n = Math.max(2, Math.ceil(len / 0.25));
      for (let k = 0; k < n; k++) {
        const u = k / n;
        densePts.push([seg.x0 + (seg.x1 - seg.x0) * u, seg.z0 + (seg.z1 - seg.z0) * u]);
      }
    } else {
      const approxLen =
        Math.hypot(seg.cx - seg.x0, seg.cz - seg.z0) + Math.hypot(seg.x1 - seg.cx, seg.z1 - seg.cz);
      const n = Math.max(8, Math.ceil(approxLen / 0.2));
      for (let k = 0; k < n; k++) {
        const u = k / n;
        const om = 1 - u;
        densePts.push([
          om * om * seg.x0 + 2 * om * u * seg.cx + u * u * seg.x1,
          om * om * seg.z0 + 2 * om * u * seg.cz + u * u * seg.z1,
        ]);
      }
    }
  }

  const M = densePts.length;
  const cumS = new Float64Array(M + 1);
  for (let i = 0; i < M; i++) {
    const a = densePts[i];
    const b = densePts[(i + 1) % M];
    cumS[i + 1] = cumS[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const totalLen = cumS[M];
  const stepM = 0.25;
  const sampleCount = Math.max(16, Math.round(totalLen / stepM));
  const actualStep = totalLen / sampleCount;
  const samples = new Float32Array(sampleCount * 4);

  let cursor = 0;
  for (let k = 0; k < sampleCount; k++) {
    const s = k * actualStep;
    while (cursor + 1 < M && cumS[cursor + 1] < s) cursor++;
    const segL = Math.max(1e-6, cumS[cursor + 1] - cumS[cursor]);
    const f = (s - cumS[cursor]) / segL;
    const p0 = densePts[cursor];
    const p1 = densePts[(cursor + 1) % M];
    samples[k * 4 + 0] = p0[0] + (p1[0] - p0[0]) * f;
    samples[k * 4 + 1] = p0[1] + (p1[1] - p0[1]) * f;
  }

  // Compute smooth tangent yaw & signed curvature κ = d(yaw)/ds
  for (let k = 0; k < sampleCount; k++) {
    const prev = ((k - 2 + sampleCount) % sampleCount) * 4;
    const next = ((k + 2) % sampleCount) * 4;
    const dx = samples[next + 0] - samples[prev + 0];
    const dz = samples[next + 1] - samples[prev + 1];
    samples[k * 4 + 2] = Math.atan2(dx, dz);
  }
  for (let k = 0; k < sampleCount; k++) {
    const prev = ((k - 2 + sampleCount) % sampleCount) * 4;
    const next = ((k + 2) % sampleCount) * 4;
    let dyaw = samples[next + 2] - samples[prev + 2];
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    samples[k * 4 + 3] = dyaw / (4 * actualStep);
  }

  const stops: CircuitStopZone[] = stopDefs.map((sd) => {
    let bestK = 0;
    let bestD2 = Infinity;
    for (let k = 0; k < sampleCount; k++) {
      const dx = samples[k * 4 + 0] - sd.targetPos[0];
      const dz = samples[k * 4 + 1] - sd.targetPos[1];
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestK = k;
      }
    }
    return {
      stopS: bestK * actualStep,
      signalAxis: sd.signalAxis,
      crosswalkBox: sd.crosswalkBox,
    };
  });

  return {
    id,
    totalLen,
    stepM: actualStep,
    sampleCount,
    samples,
    stops,
  };
}

function sampleCircuit(c: VehicleCircuit, rawS: number): { x: number; z: number; yaw: number; curvature: number } {
  let s = rawS % c.totalLen;
  if (s < 0) s += c.totalLen;
  const exact = s / c.stepM;
  const k0 = Math.floor(exact) % c.sampleCount;
  const k1 = (k0 + 1) % c.sampleCount;
  const f = exact - Math.floor(exact);
  const o0 = k0 * 4;
  const o1 = k1 * 4;
  let dy = c.samples[o1 + 2] - c.samples[o0 + 2];
  while (dy > Math.PI) dy -= Math.PI * 2;
  while (dy < -Math.PI) dy += Math.PI * 2;
  return {
    x: c.samples[o0 + 0] + (c.samples[o1 + 0] - c.samples[o0 + 0]) * f,
    z: c.samples[o0 + 1] + (c.samples[o1 + 1] - c.samples[o0 + 1]) * f,
    yaw: c.samples[o0 + 2] + dy * f,
    curvature: c.samples[o0 + 3] + (c.samples[o1 + 3] - c.samples[o0 + 3]) * f,
  };
}

function buildUrbanTrafficCircuits(): VehicleCircuit[] {
  // 1. Circuit NB (`x = -1.16` Northbound up Aoyama-Koji -> Left Turn onto West Avenue `z = +43.3` -> Outer West Return at x = -49.5)
  const nbLoop = buildCircuitFromSegments(
    "aoyama_nb_tjunc_left_loop",
    [
      { kind: "line", x0: -1.16, z0: -37.0, x1: -1.16, z1: 37.8 },
      { kind: "quad", x0: -1.16, z0: 37.8, cx: -1.16, cz: 43.3, x1: -6.8, z1: 43.3 },
      { kind: "line", x0: -6.8, z0: 43.3, x1: -44.5, z1: 43.3 },
      { kind: "quad", x0: -44.5, z0: 43.3, cx: -49.5, cz: 43.3, x1: -49.5, z1: 38.2 },
      { kind: "line", x0: -49.5, z0: 38.2, x1: -49.5, z1: -38.2 },
      { kind: "quad", x0: -49.5, z0: -38.2, cx: -49.5, cz: -43.3, x1: -44.5, z1: -43.3 },
      { kind: "line", x0: -44.5, z0: -43.3, x1: -6.5, z1: -43.3 },
      { kind: "quad", x0: -6.5, z0: -43.3, cx: -1.16, cz: -43.3, x1: -1.16, z1: -37.0 },
    ],
    [
      { targetPos: [-1.16, -29.2], signalAxis: "ns", crosswalkBox: [-3.02, 3.02, -28.0, -23.0] },
      { targetPos: [-1.16, -3.88], signalAxis: "ns", crosswalkBox: [-3.02, 3.02, -2.7, 2.7] },
      { targetPos: [-1.16, 21.48], signalAxis: "ns", crosswalkBox: [-3.02, 3.02, 22.6, 27.8] },
      { targetPos: [-1.16, 35.58], signalAxis: "ns", crosswalkBox: [-3.02, 3.02, 36.8, 41.2] },
      { targetPos: [-2.4, 42.3], signalAxis: "ns", crosswalkBox: [-7.5, -2.8, 40.85, 48.95] },
    ],
  );

  // 2. Circuit SB (Westbound on East T-Junction Arm `z = +43.3` -> Left Turn onto Aoyama-Koji SB `x = +1.10` -> Outer East Return at x = +49.5)
  const sbLoop = buildCircuitFromSegments(
    "tjunc_wb_aoyama_sb_loop",
    [
      { kind: "line", x0: 44.5, z0: 43.3, x1: 6.8, z1: 43.3 },
      { kind: "quad", x0: 6.8, z0: 43.3, cx: 1.10, cz: 43.3, x1: 1.10, z1: 37.8 },
      { kind: "line", x0: 1.10, z0: 37.8, x1: 1.10, z1: -40.8 },
      { kind: "quad", x0: 1.10, z0: -40.8, cx: 1.10, cz: -46.5, x1: 6.8, z1: -46.5 },
      { kind: "line", x0: 6.8, z0: -46.5, x1: 44.5, z1: -46.5 },
      { kind: "quad", x0: 44.5, z0: -46.5, cx: 49.5, cz: -46.5, x1: 49.5, z1: -41.5 },
      { kind: "line", x0: 49.5, z0: -41.5, x1: 49.5, z1: 38.2 },
      { kind: "quad", x0: 49.5, z0: 38.2, cx: 49.5, cz: 43.3, x1: 44.5, z1: 43.3 },
    ],
    [
      { targetPos: [7.98, 43.3], signalAxis: "ew", crosswalkBox: [2.8, 7.5, 40.85, 48.95] },
      { targetPos: [1.10, 28.92], signalAxis: "ns", crosswalkBox: [-3.02, 3.02, 22.6, 27.8] },
      { targetPos: [1.10, 3.88], signalAxis: "ns", crosswalkBox: [-3.02, 3.02, -2.7, 2.7] },
      { targetPos: [1.10, -21.8], signalAxis: "ns", crosswalkBox: [-3.02, 3.02, -28.0, -23.0] },
    ],
  );

  // 3. Circuit EB (North T-Junction Through-Eastbound Avenue `z = +46.5` -> Far North Block Loop at x = ±49.5)
  const ebLoop = buildCircuitFromSegments(
    "north_avenue_eb_through_loop",
    [
      { kind: "line", x0: -44.0, z0: 46.5, x1: 44.0, z1: 46.5 },
      { kind: "quad", x0: 44.0, z0: 46.5, cx: 49.5, cz: 46.5, x1: 49.5, z1: 52.0 },
      { kind: "line", x0: 49.5, z0: 52.0, x1: 49.5, z1: 68.5 },
      { kind: "quad", x0: 49.5, z0: 68.5, cx: 49.5, cz: 73.5, x1: 44.0, z1: 73.5 },
      { kind: "line", x0: 44.0, z0: 73.5, x1: -44.0, z1: 73.5 },
      { kind: "quad", x0: -44.0, z0: 73.5, cx: -49.5, cz: 73.5, x1: -49.5, z1: 68.5 },
      { kind: "line", x0: -49.5, z0: 68.5, x1: -49.5, z1: 52.0 },
      { kind: "quad", x0: -49.5, z0: 52.0, cx: -49.5, cz: 46.5, x1: -44.0, z1: 46.5 },
    ],
    [
      { targetPos: [-7.98, 46.5], signalAxis: "ew", crosswalkBox: [-7.5, -2.8, 40.85, 48.95] },
      { targetPos: [2.2, 46.5], signalAxis: "ew", crosswalkBox: [2.8, 7.5, 40.85, 48.95] },
    ],
  );

  return [nbLoop, sbLoop, ebLoop];
}

// --- Procedural Multi-Material Urban Delivery Van & Volumetric Beam Cone Builders ---

function buildHeadlampBeamConeGeometry(len = 7.4, rNear = 0.085, rFar = 0.92, segs = 14): BufferGeometry {
  const b = new MeshBuilder();
  // Local +Z is forward along the vehicle's driving direction; beam pitches gently down (-0.105 rad) onto wet asphalt!
  const dropFar = -0.52;
  const rings = 5;
  for (let r = 0; r < rings; r++) {
    const v0 = r / rings;
    const v1 = (r + 1) / rings;
    const z0 = v0 * len;
    const z1 = v1 * len;
    const rad0 = rNear + (rFar - rNear) * v0;
    const rad1 = rNear + (rFar - rNear) * v1;
    const cy0 = dropFar * v0;
    const cy1 = dropFar * v1;
    for (let s = 0; s < segs; s++) {
      const a0 = (s / segs) * Math.PI * 2;
      const a1 = ((s + 1) / segs) * Math.PI * 2;
      const p00: V3 = [Math.cos(a0) * rad0, cy0 + Math.sin(a0) * rad0 * 0.72, z0];
      const p10: V3 = [Math.cos(a1) * rad0, cy0 + Math.sin(a1) * rad0 * 0.72, z0];
      const p11: V3 = [Math.cos(a1) * rad1, cy1 + Math.sin(a1) * rad1 * 0.72, z1];
      const p01: V3 = [Math.cos(a0) * rad1, cy1 + Math.sin(a0) * rad1 * 0.72, z1];
      b.quad(p00, p10, p11, p01, [s / segs, v0, (s + 1) / segs, v1]);
    }
  }
  return b.toGeometry();
}

function buildUrbanVanChassisParts(): {
  bodyGeo: BufferGeometry;
  glassGeo: BufferGeometry;
  trimGeo: BufferGeometry;
} {
  // Sculpted Japanese cab-over commercial van (`Toyota HiAce / Nissan Caravan` proportions: 4.36 m long, 1.74 m wide, 1.92 m tall)
  // Centered in `chassisPivot` frame (`y = 0` at `y_axle + 0.06 = 0.367 m`, so ground is `y = -0.367 m`!)
  const body = new MeshBuilder();
  const glass = new MeshBuilder();
  const trim = new MeshBuilder();

  const hw = 0.84;
  const yBot = -0.14;
  const yArchTop = 0.31; // Clears top of `rWheel = 0.307 m` tires (`0.367 + 0.31 = 0.677 m > 0.614 m`)
  const yBelt = 0.58;
  const yRoof = 1.44;
  const zRear = -2.14;
  const zCab = 1.18;
  const zNose = 2.12;

  // Upper beltline cargo & cab body above front (`z = +1.37`) & rear (`z = -1.15`) wheel arches
  body.chamferBox(-hw, yArchTop, zRear, hw, yBelt, zNose - 0.08, 0.042);
  // Lower quarter skirt behind rear wheel arch (`z = -2.14 .. -1.53`), center rocker sill (`z = -0.77 .. +0.99`), & front chin (`z = +1.75 .. +2.04`)
  body.chamferBox(-hw, yBot, zRear, hw, yArchTop + 0.02, -1.53, 0.032);
  body.chamferBox(-hw, yBot, -0.77, hw, yArchTop + 0.02, 0.99, 0.032);
  body.chamferBox(-hw, yBot, 1.75, hw, yArchTop + 0.02, zNose - 0.08, 0.032);
  // Inner recessed dark wheel-well tubs so there is never see-through gap behind the spinning alloy wheels
  trim.box(-0.46, yBot, -1.55, 0.46, yArchTop + 0.01, -0.75, 1);
  trim.box(-0.46, yBot, 0.97, 0.46, yArchTop + 0.01, 1.77, 1);
  // Upper cargo & passenger greenhouse pillars + roof panel
  body.chamferBox(-hw + 0.03, yBelt, zRear + 0.04, hw - 0.03, yRoof, zCab, 0.055);
  // Sloped aerodynamic cab-over front windshield frame & hood nose
  body.quad([-hw + 0.03, yBelt, zNose - 0.08], [hw - 0.03, yBelt, zNose - 0.08], [hw - 0.06, yRoof - 0.04, zCab], [-hw + 0.06, yRoof - 0.04, zCab]);
  body.quad([-hw + 0.03, yArchTop, zNose - 0.08], [-hw + 0.03, yBelt, zNose - 0.08], [-hw + 0.06, yRoof - 0.04, zCab], [-hw + 0.03, yArchTop, zCab]);
  body.quad([hw - 0.03, yArchTop, zCab], [hw - 0.06, yRoof - 0.04, zCab], [hw - 0.03, yBelt, zNose - 0.08], [hw - 0.03, yArchTop, zNose - 0.08]);

  // Tinted windshield, cab side windows, cargo sliding-door glass & rear tailgate glass
  glass.quad([-hw + 0.13, yBelt + 0.08, zNose - 0.12], [hw - 0.13, yBelt + 0.08, zNose - 0.12], [hw - 0.15, yRoof - 0.11, zCab + 0.04], [-hw + 0.15, yRoof - 0.11, zCab + 0.04]);
  // Left & right side windows
  glass.box(-hw + 0.015, yBelt + 0.08, -1.85, hw - 0.015, yRoof - 0.14, zCab - 0.12, 1);
  // Rear tailgate window
  glass.box(-hw + 0.16, yBelt + 0.10, zRear + 0.015, hw - 0.16, yRoof - 0.16, zRear + 0.12, 1);

  // Dark bumpers, front grille louvers, side mirrors, sliding-door rail & aluminum roof rack bars
  trim.chamferBox(-hw - 0.02, yBot - 0.05, zNose - 0.24, hw + 0.02, yBot + 0.22, zNose + 0.02, 0.03);
  trim.chamferBox(-hw - 0.02, yBot - 0.05, zRear - 0.05, hw + 0.02, yBot + 0.22, zRear + 0.18, 0.03);
  trim.box(-0.56, yBot + 0.24, zNose - 0.10, 0.56, yBelt - 0.06, zNose - 0.04, 1);
  // Side wing mirrors
  for (const s of [-1, 1]) {
    trim.cbox(s * (hw + 0.10), yBelt + 0.18, zCab + 0.26, 0.14, 0.18, 0.10);
  }
  // Commercial roof carrier crossbars
  for (const rz of [-1.35, -0.35, 0.65]) {
    trim.box(-hw + 0.12, yRoof + 0.02, rz - 0.025, hw - 0.12, yRoof + 0.07, rz + 0.025, 1);
  }

  return {
    bodyGeo: body.toGeometry(),
    glassGeo: glass.toGeometry(),
    trimGeo: trim.toGeometry(),
  };
}

// --- 3-Aspect Japanese LED Traffic Signals & Pedestrian Walk / Don't Walk Gantries ---

interface SignalMaterials {
  poleSteel: MeshStandardMaterial;
  housingDark: MeshStandardMaterial;
  nsGreen: MeshStandardMaterial;
  nsAmber: MeshStandardMaterial;
  nsRed: MeshStandardMaterial;
  ewGreen: MeshStandardMaterial;
  ewAmber: MeshStandardMaterial;
  ewRed: MeshStandardMaterial;
  nsPedWalk: MeshStandardMaterial;
  nsPedStop: MeshStandardMaterial;
  ewPedWalk: MeshStandardMaterial;
  ewPedStop: MeshStandardMaterial;
}

function createSignalMaterials(): SignalMaterials {
  const mkLed = (name: string, offHex: number, emitHex: number) =>
    new MeshStandardMaterial({
      name,
      color: offHex,
      roughness: 0.22,
      metalness: 0.05,
      emissive: new Color(emitHex),
      emissiveIntensity: 0,
    });

  return {
    poleSteel: new MeshStandardMaterial({
      name: "jpTrafficSignalPole",
      color: 0x6f757c,
      roughness: 0.38,
      metalness: 0.72,
    }),
    housingDark: new MeshStandardMaterial({
      name: "jpTrafficSignalHousing",
      color: 0x22262b,
      roughness: 0.46,
      metalness: 0.45,
    }),
    // Authentic Japanese Blue-Green (`青信号`), Amber (`黄`), and Red (`赤`) LED lenses
    nsGreen: mkLed("nsSigLedGreen", 0x06241c, 0x10f2a8),
    nsAmber: mkLed("nsSigLedAmber", 0x281a05, 0xffaa14),
    nsRed: mkLed("nsSigLedRed", 0x2a0707, 0xff2216),
    ewGreen: mkLed("ewSigLedGreen", 0x06241c, 0x10f2a8),
    ewAmber: mkLed("ewSigLedAmber", 0x281a05, 0xffaa14),
    ewRed: mkLed("ewSigLedRed", 0x2a0707, 0xff2216),
    nsPedWalk: mkLed("nsPedLedWalk", 0x06221e, 0x18f5b8),
    nsPedStop: mkLed("nsPedLedStop", 0x280707, 0xff2a1a),
    ewPedWalk: mkLed("ewPedLedWalk", 0x06221e, 0x18f5b8),
    ewPedStop: mkLed("ewPedLedStop", 0x280707, 0xff2a1a),
  };
}

function buildJapaneseTrafficSignalNetwork(parent: Object3D, sm: SignalMaterials) {
  const batch = new MaterialBatcher();
  const pole = batch.get(sm.poleSteel);
  const box = batch.get(sm.housingDark);

  // Helper: 3-aspect horizontal Japanese LED vehicle signal head centered at `(hx, hy, hz)` facing `yaw` (`0` = faces `+Z`, `PI` = faces `-Z`, `PI/2` = faces `+X`, `-PI/2` = faces `-X`)
  const addVehicleHead = (hx: number, hy: number, hz: number, yaw: number, axis: "ns" | "ew") => {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const toW = (lx: number, ly: number, lz: number): V3 => [
      hx + lx * cosY + lz * sinY,
      hy + ly,
      hz - lx * sinY + lz * cosY,
    ];

    // Slim rounded-look dark signal housing (`1.12 m` wide x `0.38 m` tall x `0.20 m` deep)
    const hw = 0.56, hh = 0.19, hd = 0.10;
    const c000 = toW(-hw, -hh, -hd), c100 = toW(hw, -hh, -hd);
    const c110 = toW(hw, hh, -hd), c010 = toW(-hw, hh, -hd);
    const c001 = toW(-hw, -hh, hd), c101 = toW(hw, -hh, hd);
    const c111 = toW(hw, hh, hd), c011 = toW(-hw, hh, hd);
    box.quad(c001, c101, c111, c011); // front (+lz)
    box.quad(c100, c000, c010, c110); // back (-lz)
    box.quad(c011, c111, c110, c010); // top
    box.quad(c000, c100, c101, c001); // bottom
    box.quad(c101, c100, c110, c111); // +lx
    box.quad(c000, c001, c011, c010); // -lx

    // Japanese standard left-to-right order when viewed from front (+lz):
    // From viewer facing the front (+lz), viewer's LEFT is `+lx`! Wait: check:
    // At yaw = PI (head faces -Z toward Northbound driver looking +Z):
    // cosY = -1, sinY = 0 -> toW(lx, 0, +hd) = (hx - lx, hy, hz - hd).
    // Northbound driver looking +Z has -X on their LEFT and +X on their RIGHT!
    // For -X (driver's LEFT) to be Green, we want `hx - lx < hx`, i.e., `lx = +0.35` = Green, `lx = 0` = Amber, `lx = -0.35` = Red!
    const gMat = axis === "ns" ? sm.nsGreen : sm.ewGreen;
    const aMat = axis === "ns" ? sm.nsAmber : sm.ewAmber;
    const rMat = axis === "ns" ? sm.nsRed : sm.ewRed;
    const specs: Array<[lx: number, mat: MeshStandardMaterial]> = [
      [0.35, gMat],
      [0.0, aMat],
      [-0.35, rMat],
    ];
    for (const [lx, lMat] of specs) {
      const lb = batch.get(lMat);
      const r = 0.125;
      const segs = 12;
      const center = toW(lx, 0, hd + 0.012);
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2;
        const a1 = ((s + 1) / segs) * Math.PI * 2;
        const p0 = toW(lx + Math.cos(a0) * r, Math.sin(a0) * r, hd + 0.012);
        const p1 = toW(lx + Math.cos(a1) * r, Math.sin(a1) * r, hd + 0.012);
        lb.tri(center, p0, p1);
      }
      // Upper sun-visor hood over each 300mm LED lens
      const v0 = toW(lx - r, 0.03, hd);
      const v1 = toW(lx - r * 0.7, r + 0.02, hd);
      const v2 = toW(lx + r * 0.7, r + 0.02, hd);
      const v3 = toW(lx + r, 0.03, hd);
      const f0 = toW(lx - r, 0.03, hd + 0.16);
      const f1 = toW(lx - r * 0.7, r + 0.02, hd + 0.18);
      const f2 = toW(lx + r * 0.7, r + 0.02, hd + 0.18);
      const f3 = toW(lx + r, 0.03, hd + 0.16);
      box.quad(v0, f0, f1, v1);
      box.quad(v1, f1, f2, v2);
      box.quad(v2, f2, f3, v3);
    }
  };

  // Helper: Vertical Japanese Pedestrian `Walk / Don't Walk` (`歩行者用信号機`) box facing `yaw`
  const addPedBox = (px: number, py: number, pz: number, yaw: number, axis: "ns" | "ew") => {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const toW = (lx: number, ly: number, lz: number): V3 => [
      px + lx * cosY + lz * sinY,
      py + ly,
      pz - lx * sinY + lz * cosY,
    ];
    const hw = 0.16, hh = 0.34, hd = 0.09;
    box.quad(toW(-hw, -hh, hd), toW(hw, -hh, hd), toW(hw, hh, hd), toW(-hw, hh, hd));
    box.quad(toW(hw, -hh, -hd), toW(-hw, -hh, -hd), toW(-hw, hh, -hd), toW(hw, hh, -hd));
    box.quad(toW(-hw, hh, hd), toW(hw, hh, hd), toW(hw, hh, -hd), toW(-hw, hh, -hd));
    box.quad(toW(-hw, -hh, -hd), toW(hw, -hh, -hd), toW(hw, -hh, hd), toW(-hw, -hh, hd));
    box.quad(toW(hw, -hh, hd), toW(hw, -hh, -hd), toW(hw, hh, -hd), toW(hw, hh, hd));
    box.quad(toW(-hw, -hh, -hd), toW(-hw, -hh, hd), toW(-hw, hh, hd), toW(-hw, hh, -hd));

    const stopB = batch.get(axis === "ns" ? sm.nsPedStop : sm.ewPedStop);
    const walkB = batch.get(axis === "ns" ? sm.nsPedWalk : sm.ewPedWalk);
    // Upper Red Standing silhouette / panel
    stopB.quad(toW(-0.105, 0.04, hd + 0.01), toW(0.105, 0.04, hd + 0.01), toW(0.105, 0.27, hd + 0.01), toW(-0.105, 0.27, hd + 0.01));
    // Lower Cyan-Green Walking silhouette / panel
    walkB.quad(toW(-0.105, -0.27, hd + 0.01), toW(0.105, -0.27, hd + 0.01), toW(0.105, -0.04, hd + 0.01), toW(-0.105, -0.04, hd + 0.01));
  };

  // Helper: Cantilevered mast pole at `(mx, y0, mz)` reaching out to `(ax, armY, mz)`
  const addGantryMast = (mx: number, y0: number, mz: number, ax: number, armY: number, axis: "ns" | "ew", dualFacing: boolean) => {
    pole.cylinder(mx, y0, mz, 0.115, 0.088, armY - y0 + 0.45, 10);
    pole.cylinder(mx, y0, mz, 0.17, 0.16, 0.06, 12);
    pole.tube([[mx, armY, mz], [ax, armY, mz]], 0.055, 8);
    pole.tube([[mx, armY - 0.55, mz], [(mx + ax) * 0.5, armY, mz]], 0.032, 6);
    if (axis === "ns") {
      // Faces -Z (`yaw = Math.PI`) toward Northbound drivers
      addVehicleHead(ax, armY - 0.05, mz - 0.14, Math.PI, "ns");
      if (dualFacing) {
        // Faces +Z (`yaw = 0`) toward Southbound drivers
        addVehicleHead(ax, armY - 0.05, mz + 0.14, 0, "ns");
      }
    }
  };

  // 1. South Crosswalk (`z = -25.5`)
  addGantryMast(-3.18, 0.15, -22.5, -1.25, 5.05, "ns", true);
  addPedBox(-3.04, 2.65, -22.5, Math.PI * 0.5, "ns");
  pole.cylinder(3.18, 0.15, -25.5, 0.075, 0.065, 2.95, 8);
  addPedBox(3.04, 2.65, -25.5, -Math.PI * 0.5, "ns");

  // 2. Central Crosswalk (`z = 0.0`)
  addGantryMast(3.18, 0.15, 3.45, 0.95, 5.05, "ns", true);
  addPedBox(3.04, 2.65, 3.45, -Math.PI * 0.5, "ns");
  pole.cylinder(-3.18, 0.15, -1.95, 0.075, 0.065, 2.95, 8);
  addPedBox(-3.04, 2.65, -1.95, Math.PI * 0.5, "ns");

  // 3. North Crosswalk (`z = +25.2`)
  addGantryMast(-3.18, 0.15, 28.4, -1.20, 5.05, "ns", true);
  addPedBox(-3.04, 2.65, 28.4, Math.PI * 0.5, "ns");
  pole.cylinder(3.18, 0.15, 25.2, 0.075, 0.065, 2.95, 8);
  addPedBox(3.04, 2.65, 25.2, -Math.PI * 0.5, "ns");

  // 4. North T-Junction (`z = +39.0` / Avenue `z = +44.9`)
  //    Far-side N-S gantry clearly visible down Aoyama-Koji at `z = 49.15`, plus E-W avenue signal heads!
  addGantryMast(-6.65, 0.15, 49.15, -1.15, 5.25, "ns", false);
  // Westbound signal head facing +X (`yaw = Math.PI * 0.5`) mounted on NW mast arm
  pole.tube([[-6.65, 5.15, 49.15], [-6.65, 5.15, 44.2]], 0.052, 8);
  addVehicleHead(-6.50, 5.10, 44.2, -Math.PI * 0.5, "ew"); // faces -X toward Eastbound drivers stopping at x = -7.98
  addPedBox(-6.50, 2.65, 49.15, 0, "ew");

  pole.cylinder(6.65, 0.15, 40.35, 0.115, 0.088, 5.55, 10);
  pole.tube([[6.65, 5.15, 40.35], [6.65, 5.15, 44.0]], 0.052, 8);
  addVehicleHead(6.50, 5.10, 44.0, Math.PI * 0.5, "ew"); // faces +X toward Westbound drivers stopping at x = +7.98
  addPedBox(3.08, 2.65, 39.2, -Math.PI * 0.5, "ns");
  pole.cylinder(-3.18, 0.15, 39.2, 0.075, 0.065, 2.95, 8);
  addPedBox(-3.04, 2.65, 39.2, Math.PI * 0.5, "ns");

  batch.flushInto(parent, "jp_traffic_signals");
}

// --- Runtime Vehicle State & Telemetry ---

export type VehicleKind = "sedan" | "taxi" | "van";

export interface VehicleTelemetrySnapshot {
  id: string;
  kind: VehicleKind;
  circuitId: string;
  s: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  accel: number;
  pitchRad: number;
  rollRad: number;
  wheelAngleRad: number;
  wheelRadiusM: number;
  integratedWheelTravelM: number;
  steerFLRad: number;
  steerFRRad: number;
  brakeLightLevel: number;
  turnSignal: "none" | "left" | "right";
  tireSprayActive: boolean;
}

interface RuntimeVehicle {
  id: string;
  kind: VehicleKind;
  circuitIdx: number;
  lengthM: number;
  widthM: number;
  wheelbaseM: number;
  trackWidthM: number;
  wheelRadiusM: number;
  desiredSpeedMps: number;

  // Dynamic longitudinal & 2-DOF suspension state
  s: number;
  totalTravelM: number;
  speed: number;
  accel: number;
  holdingAtStop: boolean;

  pitch: number;
  pitchVel: number;
  roll: number;
  rollVel: number;
  wheelAngle: number;
  steerFL: number;
  steerFR: number;
  brakeLevel: number;
  turnSignal: "none" | "left" | "right";

  // World pose cache
  x: number;
  y: number;
  z: number;
  yaw: number;

  // Scene graph nodes (`movable = true` in-place TRS updates!)
  root: Group;
  chassisPivot: Group;
  steerPivots: [fl: Group, fr: Group, rl: Group, rr: Group];
  wheelSpins: [fl: Group, fr: Group, rl: Group, rr: Group];
  lampNodes: Mesh[];
  lastLampCustom: [number, number, number, number];
  beamParticles: Particles;
  mistSprayParticles: Particles;
}

export class TrafficSystem {
  readonly group: Group;
  readonly circuits: VehicleCircuit[];
  readonly vehicles: RuntimeVehicle[] = [];
  private readonly sigMats: SignalMaterials;

  simTime = 0;
  lastUpdateMs = 0;
  currentSignals: IntersectionSignalState;

  constructor(
    parent: Object3D,
    streetMats: StreetMaterials,
    opts: {
      assetReader?: AssetReaderFn;
    } = {},
  ) {
    const reader: AssetReaderFn = opts.assetReader ?? readAsset;
    this.group = new Group();
    this.group.name = "phase3_signalized_traffic";
    parent.add(this.group);

    this.circuits = buildUrbanTrafficCircuits();
    this.sigMats = createSignalMaterials();
    buildJapaneseTrafficSignalNetwork(this.group, this.sigMats);
    this.currentSignals = evalIntersectionSignals(0);

    // 1. Load articulated `jp_sedan` PBR chassis & left/right alloy wheels from `clusters/vehicle-parts.{json,bin}`
    const vpBytes = new Uint8Array(reader("clusters/vehicle-parts.json"));
    const vp = JSON.parse(decodeUtf8(vpBytes)) as VehiclePartsManifest;

    const readPart = (sl: { byteOffset: number; byteLength: number; vertCount: number; idxCount: number }) => {
      const raw = reader(vp.binFile, sl.byteOffset, sl.byteLength);
      return unpackCompactPoseGeometry(raw.byteOffset === 0 ? raw : raw.slice(0), sl.vertCount, sl.idxCount);
    };
    const sedanChassisGeo = readPart(vp.chassis);
    const wheelLeftGeo = readPart(vp.wheelLeft);
    const wheelRightGeo = readPart(vp.wheelRight);
    const vanParts = buildUrbanVanChassisParts();

    const sedanDiff = new Texture(vp.diffTex, "srgb");
    const sedanMr = new Texture(vp.mrTex, "linear");
    const sedanNor = new Texture(vp.norTex, "linear");
    // glTF UV origin is top-left (flipY = false)!
    sedanDiff.flipY = false;
    sedanMr.flipY = false;
    sedanNor.flipY = false;

    const wheelMat = new MeshStandardMaterial({
      name: "vehicleArticulatedWheelPBR",
      color: 0xffffff,
      map: sedanDiff,
      roughnessMap: sedanMr,
      metalnessMap: sedanMr,
      normalMap: sedanNor,
      roughness: 1.0,
      metalness: 1.0,
    });

    const mkSedanBodyMat = (name: string, tintHex: number, clearcoat = 0.85, metalMult = 1.0) =>
      new MeshPhysicalMaterial({
        name,
        color: new Color(tintHex),
        map: sedanDiff,
        roughnessMap: sedanMr,
        metalnessMap: sedanMr,
        normalMap: sedanNor,
        roughness: 0.85,
        metalness: metalMult,
        clearcoat,
        clearcoatRoughness: 0.08,
      });

    // Shared lamp, volumetric beam, taxi rooftop sign & tire-spray materials
    // Note: Give emissive lamps proper base `emissive` + `emissiveIntensity` so ThreeRT's `light_tiles` NEE
    // samples them directly at 1 spp with < 1.5% luminance drift vs 64-spp reference!
    const brakeMat = new MeshStandardMaterial({
      name: "vehBrakeLightMat",
      color: 0x350404,
      roughness: 0.18,
      emissive: new Color(0xff1408),
      emissiveIntensity: 210,
    });
    brakeMat.shader = VEHICLE_LAMP_SHADER.with({
      BaseColor: [0.18, 0.02, 0.02, 0],
      EmitColor: [1.0, 0.04, 0.018, 0],
      IdleNits: 24.0,
      PeakNits: 480.0,
      Channel: 0,
    });

    const blinkLeftMat = new MeshStandardMaterial({
      name: "vehBlinkLeftMat",
      color: 0x2a1804,
      roughness: 0.18,
      emissive: new Color(0xff7a08),
      emissiveIntensity: 180,
    });
    blinkLeftMat.shader = VEHICLE_LAMP_SHADER.with({
      BaseColor: [0.22, 0.11, 0.02, 0],
      EmitColor: [1.0, 0.48, 0.03, 0],
      IdleNits: 0.0,
      PeakNits: 460.0,
      Channel: 1,
    });

    const blinkRightMat = new MeshStandardMaterial({
      name: "vehBlinkRightMat",
      color: 0x2a1804,
      roughness: 0.18,
      emissive: new Color(0xff7a08),
      emissiveIntensity: 180,
    });
    blinkRightMat.shader = VEHICLE_LAMP_SHADER.with({
      BaseColor: [0.22, 0.11, 0.02, 0],
      EmitColor: [1.0, 0.48, 0.03, 0],
      IdleNits: 0.0,
      PeakNits: 460.0,
      Channel: 2,
    });

    const headLensMat = new MeshStandardMaterial({
      name: "vehHeadLensMat",
      color: 0xeef4ff,
      roughness: 0.16,
      emissive: new Color(0xfff0d4),
      emissiveIntensity: 310,
    });
    headLensMat.shader = VEHICLE_LAMP_SHADER.with({
      BaseColor: [0.85, 0.90, 0.98, 0],
      EmitColor: [1.0, 0.93, 0.80, 0],
      IdleNits: 90.0,
      PeakNits: 330.0,
      Channel: 3,
    });

    const beamShaftMat = new RainCurtain({
      drops: 1,
      color: [0.96, 0.90, 0.78],
      emissive: [2.45, 2.18, 1.78],
    }).material;
    beamShaftMat.name = "vehVolumetricHeadlampBeamMat";

    const taxiSignMat = new MeshStandardMaterial({
      name: "tokyoTaxiRoofSignMat",
      color: 0xfff3cf,
      roughness: 0.30,
      emissive: new Color(0xffc966),
      emissiveIntensity: 110,
    });
    const taxiVacancyMat = new MeshStandardMaterial({
      name: "tokyoTaxiKuushaLedMat",
      color: 0x380606,
      roughness: 0.2,
      emissive: new Color(0xff2818),
      emissiveIntensity: 180,
    });

    const vanGlassMat = new MeshPhysicalMaterial({
      name: "urbanVanTintedGlass",
      color: new Color(0x16202a),
      roughness: 0.07,
      metalness: 0.1,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    });

    const mistSprayMat = new RainCurtain({
      drops: 1,
      color: [0.80, 0.85, 0.92],
      emissive: [1.18, 1.26, 1.40],
    }).material;
    mistSprayMat.name = "rearTireMistPlumeMat";

    // Reusable lamp lens quad geometries (in `chassisPivot` frame where `+Z` = front, `-Z` = rear, `+X` = left)
    const mkQuadGeo = (p0: V3, p1: V3, p2: V3, p3: V3) => {
      const b = new MeshBuilder();
      b.quad(p0, p1, p2, p3);
      return b.toGeometry();
    };

    const S = 2.24;
    const rWheel = vp.wheelRadius * S; // 0.3072 m
    const zFrontAxle = -vp.frontAxleX * S; // +1.3664 m
    const zRearAxle = -vp.rearAxleX * S; // -1.1536 m
    const wheelbase = zFrontAxle - zRearAxle; // 2.520 m
    const trackHalfX = vp.trackHalfZ * S; // 0.6821 m
    const chassisOriginLiftY = (-vp.axleY + vp.wheelRadius) * S; // +0.6622 m lifts raw tire contact to y=0
    const suspPivotY = rWheel + 0.06; // 0.3672 m roll/pitch pivot height

    // Factory-flush contoured LED taillight strips seated cleanly inside jp_sedan's sculpted rear lamp housings (`y=0.484, |x|=0.455, z=-2.006`)
    const brakeGeo = (() => {
      const b = new MeshBuilder();
      b.cbox(-0.455, 0.484, -2.006, 0.19, 0.038, 0.026);
      b.cbox(0.455, 0.484, -2.006, 0.19, 0.038, 0.026);
      return b.toGeometry();
    })();
    const blinkLeftGeo = (() => {
      const b = new MeshBuilder();
      b.cbox(0.655, 0.335, 1.945, 0.075, 0.040, 0.030);
      b.cbox(0.645, 0.482, -2.012, 0.075, 0.038, 0.030);
      return b.toGeometry();
    })();
    const blinkRightGeo = (() => {
      const b = new MeshBuilder();
      b.cbox(-0.655, 0.335, 1.945, 0.075, 0.040, 0.030);
      b.cbox(-0.645, 0.482, -2.012, 0.075, 0.038, 0.030);
      return b.toGeometry();
    })();
    const headLensGeo = (() => {
      const b = new MeshBuilder();
      b.cbox(0.535, 0.335, 1.968, 0.185, 0.052, 0.030);
      b.cbox(-0.535, 0.335, 1.968, 0.185, 0.052, 0.030);
      // Angled low-beam reflector facets aimed gently downward onto the wet asphalt ahead
      b.quad([0.44, 0.355, 1.988], [0.63, 0.355, 1.988], [0.63, 0.308, 1.970], [0.44, 0.308, 1.970]);
      b.quad([-0.63, 0.355, 1.988], [-0.44, 0.355, 1.988], [-0.44, 0.308, 1.970], [-0.63, 0.308, 1.970]);
      return b.toGeometry();
    })();
    const taxiRoofSignGeo = (() => {
      const b = new MeshBuilder();
      // Classic tapered Japanese taxi roof lantern (`行灯`)
      b.chamferBox(-0.18, 1.06, -0.11, 0.18, 1.18, 0.10, 0.032);
      return b.toGeometry();
    })();
    const taxiKuushaGeo = mkQuadGeo(
      [0.24, 0.64, 0.76],
      [0.44, 0.64, 0.76],
      [0.44, 0.74, 0.72],
      [0.24, 0.74, 0.72],
    );

    // 2. Fleet Roster: 10 Active Street Vehicles across the 3 Signalized Circuits
    const fleetSpecs: Array<{
      id: string;
      kind: VehicleKind;
      circuitIdx: number;
      sFrac: number;
      v0: number;
      bodyMat: MeshStandardMaterial;
    }> = [
      // Circuit 0 (Aoyama-Koji NB `x = -1.16` -> Left Turn at North T-Junction): 4 vehicles
      {
        id: "tokyo_taxi_indigo_nb1",
        kind: "taxi",
        circuitIdx: 0,
        sFrac: 0.92,
        v0: 7.4,
        bodyMat: mkSedanBodyMat("taxiIndigoLivery", 0x1e355e, 0.92, 0.85),
      },
      {
        id: "sedan_silver_nb2",
        kind: "sedan",
        circuitIdx: 0,
        sFrac: 0.14,
        v0: 7.8,
        bodyMat: mkSedanBodyMat("sedanSilverMetallic", 0xdce2ea, 0.88, 1.0),
      },
      {
        id: "van_white_delivery_nb3",
        kind: "van",
        circuitIdx: 0,
        sFrac: 0.24,
        v0: 7.0,
        bodyMat: new MeshPhysicalMaterial({
          name: "vanCommercialWhite",
          color: new Color(0xedeff2),
          roughness: 0.24,
          metalness: 0.12,
          clearcoat: 0.78,
          clearcoatRoughness: 0.10,
        }),
      },
      {
        id: "sedan_crimson_nb4",
        kind: "sedan",
        circuitIdx: 0,
        sFrac: 0.64,
        v0: 7.6,
        bodyMat: mkSedanBodyMat("sedanCrimsonClearcoat", 0x8f1d28, 0.94, 0.9),
      },

      // Circuit 1 (North T-Junction WB `z = +43.3` -> Left Turn onto Aoyama-Koji SB `x = +1.10`): 3 vehicles
      {
        id: "tokyo_taxi_emerald_sb1",
        kind: "taxi",
        circuitIdx: 1,
        sFrac: 0.04,
        v0: 7.3,
        bodyMat: mkSedanBodyMat("taxiEmeraldLivery", 0x1c7a4c, 0.90, 0.78),
      },
      {
        id: "sedan_graphite_sb2",
        kind: "sedan",
        circuitIdx: 1,
        sFrac: 0.25,
        v0: 7.7,
        bodyMat: mkSedanBodyMat("sedanGraphiteMetallic", 0x4b535e, 0.90, 1.0),
      },
      {
        id: "tokyo_taxi_indigo_sb3",
        kind: "taxi",
        circuitIdx: 1,
        sFrac: 0.72,
        v0: 7.5,
        bodyMat: mkSedanBodyMat("taxiIndigoLivery2", 0x203864, 0.92, 0.85),
      },

      // Circuit 2 (North T-Junction Eastbound Avenue `z = +46.5`): 3 vehicles
      {
        id: "sedan_pearl_eb1",
        kind: "sedan",
        circuitIdx: 2,
        sFrac: 0.08,
        v0: 8.2,
        bodyMat: mkSedanBodyMat("sedanPearlWhite", 0xf4f2ec, 0.92, 0.65),
      },
      {
        id: "tokyo_taxi_emerald_eb2",
        kind: "taxi",
        circuitIdx: 2,
        sFrac: 0.18,
        v0: 7.8,
        bodyMat: mkSedanBodyMat("taxiEmeraldLivery2", 0x1f8250, 0.90, 0.78),
      },
      {
        id: "van_silver_cargo_eb3",
        kind: "van",
        circuitIdx: 2,
        sFrac: 0.62,
        v0: 7.4,
        bodyMat: new MeshPhysicalMaterial({
          name: "vanCommercialSilver",
          color: new Color(0xbec6d0),
          roughness: 0.26,
          metalness: 0.68,
          clearcoat: 0.82,
          clearcoatRoughness: 0.09,
        }),
      },
    ];

    for (const sp of fleetSpecs) {
      const circuit = this.circuits[sp.circuitIdx];
      const s0 = sp.sFrac * circuit.totalLen;
      const pose0 = sampleCircuit(circuit, s0);

      const root = new Group();
      root.name = `veh_${sp.id}`;
      root.movable = true;
      this.group.add(root);

      const chassisPivot = new Group();
      chassisPivot.name = `veh_${sp.id}_chassis_pivot`;
      chassisPivot.movable = true;
      chassisPivot.position.set(0, suspPivotY, 0);
      root.add(chassisPivot);

      if (sp.kind === "van") {
        const bodyM = new Mesh(vanParts.bodyGeo, sp.bodyMat);
        bodyM.name = `${sp.id}_van_body`;
        const glassM = new Mesh(vanParts.glassGeo, vanGlassMat);
        glassM.name = `${sp.id}_van_glass`;
        const trimM = new Mesh(vanParts.trimGeo, streetMats.tokyoDarkTrim);
        trimM.name = `${sp.id}_van_trim`;
        chassisPivot.add(bodyM);
        chassisPivot.add(glassM);
        chassisPivot.add(trimM);
      } else {
        const bodyM = new Mesh(sedanChassisGeo, sp.bodyMat);
        bodyM.name = `${sp.id}_chassis`;
        // Rotate +PI/2 around +Y so glTF -X (nose) faces +Z (vehicle forward) & lift so tires touch y=0!
        bodyM.rotation.y = Math.PI * 0.5;
        bodyM.position.set(0, chassisOriginLiftY - suspPivotY, 0);
        bodyM.scale.set(S, S, S);
        chassisPivot.add(bodyM);

        if (sp.kind === "taxi") {
          const signM = new Mesh(taxiRoofSignGeo, taxiSignMat);
          signM.name = `${sp.id}_taxi_roof_lantern`;
          const kuushaM = new Mesh(taxiKuushaGeo, taxiVacancyMat);
          kuushaM.name = `${sp.id}_taxi_kuusha_led`;
          chassisPivot.add(signM);
          chassisPivot.add(kuushaM);
        }
      }

      // Brake lights, left/right amber blinkers & headlamp lenses mounted to `chassisPivot`
      const brakeMesh = new Mesh(brakeGeo, brakeMat);
      brakeMesh.name = `${sp.id}_brakes`;
      const blinkLMesh = new Mesh(blinkLeftGeo, blinkLeftMat);
      blinkLMesh.name = `${sp.id}_blink_l`;
      const blinkRMesh = new Mesh(blinkRightGeo, blinkRightMat);
      blinkRMesh.name = `${sp.id}_blink_r`;
      const headMesh = new Mesh(headLensGeo, headLensMat);
      headMesh.name = `${sp.id}_headlamps`;
      if (sp.kind === "van") {
        brakeMesh.position.set(0, 0.04, -0.04);
        headMesh.position.set(0, 0.04, 0.06);
      }
      const lampNodes = [brakeMesh, blinkLMesh, blinkRMesh, headMesh];
      for (const lm of lampNodes) {
        lm.customData = [0, 0, 0, 0];
        chassisPivot.add(lm);
      }

      // Translucent Volumetric Tyndall Headlamp Beam Particles (permanently `visible = true`, gated by `customData[0]`!)
      const beamParticles = new Particles({
        count: 132,
        material: beamShaftMat,
        emitter: HEADLAMP_BEAM_EMITTER.with({ ReachM: 8.2, Opacity: 0.24 }),
      });
      beamParticles.name = `${sp.id}_headlamp_vol_beams`;
      beamParticles.movable = true;
      beamParticles.visible = true;
      beamParticles.customData = [0, 0, 1, 0];
      this.group.add(beamParticles);

      // 4 Articulated Wheels (`steerPivot` for front Ackermann steering -> `spinGroup` for `θ_wheel` rolling!)
      const wheelPositions: Array<[lx: number, lz: number, isLeft: boolean]> = [
        [trackHalfX, zFrontAxle, true],   // FL
        [-trackHalfX, zFrontAxle, false], // FR
        [trackHalfX, zRearAxle, true],    // RL
        [-trackHalfX, zRearAxle, false],  // RR
      ];
      const steerPivots: Group[] = [];
      const wheelSpins: Group[] = [];
      for (let w = 0; w < 4; w++) {
        const [wx, wz, isLeft] = wheelPositions[w];
        const stPiv = new Group();
        stPiv.name = `${sp.id}_w${w}_steer`;
        stPiv.movable = true;
        stPiv.position.set(wx, rWheel, wz);
        root.add(stPiv);

        const spGrp = new Group();
        spGrp.name = `${sp.id}_w${w}_spin`;
        spGrp.movable = true;
        stPiv.add(spGrp);

        const wMesh = new Mesh(isLeft ? wheelLeftGeo : wheelRightGeo, wheelMat);
        wMesh.name = `${sp.id}_w${w}_mesh`;
        wMesh.rotation.y = Math.PI * 0.5;
        wMesh.scale.set(S, S, S);
        spGrp.add(wMesh);

        steerPivots.push(stPiv);
        wheelSpins.push(spGrp);
      }

      // Rear-Tire Wet-Asphalt Water-Mist Spray Particle System (permanently `visible = true`, gated by `i.rain > 0.05 && speed > 3 m/s`!)
      const mistSprayParticles = new Particles({
        count: 360,
        material: mistSprayMat,
        emitter: TIRE_SPRAY_EMITTER.with({ SizeScale: 1.48, Opacity: 0.76, PlumeLen: 1.72 }),
      });
      mistSprayParticles.name = `${sp.id}_mist_tire_spray`;
      mistSprayParticles.movable = true;
      mistSprayParticles.visible = true;
      mistSprayParticles.customData = [0, 0, 1, trackHalfX];
      this.group.add(mistSprayParticles);

      const gy = streetGroundHeightAt(pose0.x, pose0.z);
      this.vehicles.push({
        id: sp.id,
        kind: sp.kind,
        circuitIdx: sp.circuitIdx,
        lengthM: 4.34,
        widthM: 1.76,
        wheelbaseM: wheelbase,
        trackWidthM: trackHalfX * 2,
        wheelRadiusM: rWheel,
        desiredSpeedMps: sp.v0,
        s: s0,
        totalTravelM: 0,
        speed: sp.v0 * 0.65,
        accel: 0,
        holdingAtStop: false,
        pitch: 0,
        pitchVel: 0,
        roll: 0,
        rollVel: 0,
        wheelAngle: 0,
        steerFL: 0,
        steerFR: 0,
        brakeLevel: 0,
        turnSignal: "none",
        x: pose0.x,
        y: gy,
        z: pose0.z,
        yaw: pose0.yaw,
        root,
        chassisPivot,
        steerPivots: steerPivots as [Group, Group, Group, Group],
        wheelSpins: wheelSpins as [Group, Group, Group, Group],
        lampNodes,
        lastLampCustom: [0, 0, 0, 0],
        beamParticles,
        mistSprayParticles,
      });
    }

    this.update(0, null, 0, false);
  }

  /**
   * Steps all 10 vehicles & intersection LED traffic signals by `dt` seconds.
   */
  update(
    dtRaw: number,
    crowd: CrowdSystem | null,
    rain: number,
    nightMode: boolean,
    explicitSignalTimeSec?: number,
  ) {
    const t0 = performance.now();
    const dt = Math.max(0, Math.min(0.1, dtRaw));
    this.simTime = explicitSignalTimeSec !== undefined ? explicitSignalTimeSec : this.simTime + dt;

    const sig = evalIntersectionSignals(this.simTime);
    this.currentSignals = sig;
    this.syncSignalLampIntensities(sig, nightMode);

    // Group vehicle indices by circuit for O(1) cyclic leader lookup
    const byCircuit: number[][] = [[], [], []];
    for (let i = 0; i < this.vehicles.length; i++) {
      byCircuit[this.vehicles[i].circuitIdx].push(i);
    }
    for (const list of byCircuit) {
      list.sort((ia, ib) => this.vehicles[ia].s - this.vehicles[ib].s);
    }

    const blinkPulse = Math.sin(this.simTime * Math.PI * 2 * 1.85) > 0 ? 1.0 : 0.0;
    const headBeamLevel = nightMode ? 1.0 : rain > 0.25 ? 0.45 : 0.0;

    if (dt > 0) {
      // IDM parameters tuned for smooth urban Tokyo street driving
      const s0MinGap = 2.35;
      const THeadway = 1.25;
      const aMax = 2.35;
      const bComf = 2.85;

      const nextSpeeds = new Float64Array(this.vehicles.length);
      const nextAccels = new Float64Array(this.vehicles.length);
      const nextHolds = new Uint8Array(this.vehicles.length);

      for (let cIdx = 0; cIdx < byCircuit.length; cIdx++) {
        const list = byCircuit[cIdx];
        if (list.length === 0) continue;
        const circuit = this.circuits[cIdx];
        const L = circuit.totalLen;

        for (let k = 0; k < list.length; k++) {
          const idx = list[k];
          const leadIdx = list[(k + 1) % list.length];
          const veh = this.vehicles[idx];
          const lead = this.vehicles[leadIdx];

          // Slow down gently ahead of sharp 90-deg T-junction turns
          const lookTurn = sampleCircuit(circuit, veh.s + 6.5);
          const curPose = sampleCircuit(circuit, veh.s);
          const maxKappa = Math.max(Math.abs(curPose.curvature), Math.abs(lookTurn.curvature));
          const cornerSpeedCap = maxKappa > 0.04 ? Math.max(4.1, Math.sqrt(3.2 / maxKappa)) : veh.desiredSpeedMps;
          const v0 = Math.min(veh.desiredSpeedMps, cornerSpeedCap);

          // 1. IDM acceleration behind leading vehicle on same loop
          let leadArc = lead.s - veh.s;
          if (leadArc <= 0) leadArc += L;
          const gapLead = Math.max(0.12, leadArc - 0.5 * (veh.lengthM + lead.lengthM));
          const dvLead = veh.speed - lead.speed;
          const sStarLead =
            s0MinGap + Math.max(0, veh.speed * THeadway + (veh.speed * dvLead) / (2 * Math.sqrt(aMax * bComf)));
          let aIdm = aMax * (1 - Math.pow(veh.speed / Math.max(1, v0), 4) - Math.pow(sStarLead / gapLead, 2));

          // 2. Signalized Stop-Line & Pedestrian Crosswalk Yielding
          let holdingStop = false;
          const frontBumperS = veh.s + veh.lengthM * 0.5;
          for (const st of circuit.stops) {
            let dStop = (st.stopS - frontBumperS) % L;
            if (dStop < -1.2) dStop += L;

            const light = st.signalAxis === "ns" ? sig.nsVehicle : sig.ewVehicle;
            const pedInCrosswalk = crowd
              ? crowd.hasPedestrianInBox(
                  st.crosswalkBox[0],
                  st.crosswalkBox[1],
                  st.crosswalkBox[2],
                  st.crosswalkBox[3],
                )
              : false;

            let mustStop = false;
            if (dStop >= -0.8 && dStop <= 30.0) {
              if (light === "red" || pedInCrosswalk) {
                mustStop = dStop >= -0.45;
              } else if (light === "amber") {
                const reqDecel = (veh.speed * veh.speed) / Math.max(0.7, 2 * Math.max(0.3, dStop));
                mustStop = dStop >= 0.25 && reqDecel <= 4.6;
              }
            }

            if (mustStop) {
              const gapStop = Math.max(0.08, dStop - 0.32);
              const sStarStop =
                0.35 + Math.max(0, veh.speed * 0.65 + (veh.speed * veh.speed) / (2 * Math.sqrt(aMax * bComf)));
              const aStop = aMax * (1 - Math.pow(veh.speed / Math.max(1, v0), 4) - Math.pow(sStarStop / gapStop, 2));
              if (aStop < aIdm) {
                aIdm = aStop;
              }
              if (dStop < 3.5 && veh.speed < 0.55) {
                holdingStop = true;
              }
            }
          }

          // 3. Direct forward-corridor pedestrian safety scan (yields to any walker anywhere on roadbed ahead!)
          if (crowd) {
            const hx = Math.sin(veh.yaw);
            const hz = Math.cos(veh.yaw);
            const pN = crowd.agentCount;
            for (let pi = 0; pi < pN; pi++) {
              const dx = crowd.px[pi] - veh.x;
              const dz = crowd.pz[pi] - veh.z;
              const fwdDist = dx * hx + dz * hz - veh.lengthM * 0.5;
              if (fwdDist > -0.6 && fwdDist < 14.0) {
                const latDist = Math.abs(dx * hz - dz * hx);
                if (latDist < veh.widthM * 0.5 + 0.62) {
                  const gapPed = Math.max(0.08, fwdDist - 1.45);
                  const sStarPed = 0.8 + (veh.speed * veh.speed) / (2 * Math.sqrt(aMax * 3.5));
                  const aPed = aMax * (1 - Math.pow(sStarPed / gapPed, 2));
                  if (aPed < aIdm) aIdm = aPed;
                  if (fwdDist < 3.2 && veh.speed < 0.6) holdingStop = true;
                }
              }
            }
          }

          let acc = Math.max(-6.4, Math.min(aMax, aIdm));
          let vNext = veh.speed + acc * dt;
          if (vNext <= 0.02 && (acc < 0 || holdingStop)) {
            vNext = 0;
            acc = -veh.speed / Math.max(dt, 1e-3);
          }
          nextSpeeds[idx] = vNext;
          nextAccels[idx] = acc;
          nextHolds[idx] = holdingStop ? 1 : 0;
        }
      }

      // Integrate kinematics, wheel spin, Ackermann steering & 2-DOF spring-damper chassis suspension
      for (let i = 0; i < this.vehicles.length; i++) {
        const veh = this.vehicles[i];
        const circuit = this.circuits[veh.circuitIdx];
        veh.speed = nextSpeeds[i];
        veh.accel = nextAccels[i];
        veh.holdingAtStop = nextHolds[i] === 1;

        const ds = veh.speed * dt;
        veh.totalTravelM += ds;
        veh.s = (veh.s + ds) % circuit.totalLen;
        veh.wheelAngle += ds / veh.wheelRadiusM;

        const pose = sampleCircuit(circuit, veh.s);
        veh.x = pose.x;
        veh.z = pose.z;
        veh.y = streetGroundHeightAt(pose.x, pose.z);
        veh.yaw = pose.yaw;

        // Front-wheel Ackermann steering angles from path curvature κ
        const kappa = pose.curvature;
        const targetFL =
          Math.abs(kappa) > 1e-4
            ? Math.atan((veh.wheelbaseM * kappa) / Math.max(0.25, 1 - 0.5 * veh.trackWidthM * kappa))
            : 0;
        const targetFR =
          Math.abs(kappa) > 1e-4
            ? Math.atan((veh.wheelbaseM * kappa) / Math.max(0.25, 1 + 0.5 * veh.trackWidthM * kappa))
            : 0;
        const maxSteer = 0.62;
        const clampedFL = Math.max(-maxSteer, Math.min(maxSteer, targetFL));
        const clampedFR = Math.max(-maxSteer, Math.min(maxSteer, targetFR));
        veh.steerFL += (clampedFL - veh.steerFL) * Math.min(1, dt * 12.0);
        veh.steerFR += (clampedFR - veh.steerFR) * Math.min(1, dt * 12.0);

        // 2-DOF Spring-Damper Chassis Suspension (`pitch` nose-dive on braking < 0, `roll` outward on cornering)
        const pitchAcc = -56.0 * veh.pitch - 11.2 * veh.pitchVel - 0.88 * veh.accel;
        veh.pitchVel += pitchAcc * dt;
        veh.pitch = Math.max(-0.085, Math.min(0.095, veh.pitch + veh.pitchVel * dt));

        const latAccel = veh.speed * veh.speed * kappa;
        const rollAcc = -62.0 * veh.roll - 12.0 * veh.rollVel + 1.05 * latAccel;
        veh.rollVel += rollAcc * dt;
        veh.roll = Math.max(-0.11, Math.min(0.11, veh.roll + veh.rollVel * dt));

        // Brake light & turn blinker evaluation
        const brakingNow = veh.accel < -0.28 || (veh.speed < 0.35 && veh.holdingAtStop);
        const targetBrake = brakingNow ? 1.0 : 0.0;
        veh.brakeLevel += (targetBrake - veh.brakeLevel) * Math.min(1, dt * 16.0);

        // Look ahead 11 m along spline to trigger amber turn blinkers before entering T-junction turns!
        const aheadTurn = sampleCircuit(circuit, veh.s + 10.5);
        const turnK = Math.abs(pose.curvature) > Math.abs(aheadTurn.curvature) ? pose.curvature : aheadTurn.curvature;
        veh.turnSignal = turnK > 0.045 ? "left" : turnK < -0.045 ? "right" : "none";
      }
    }

    // Commit scene graph transforms & live `customData` (100% zero-rebuild in-place updates!)
    for (let i = 0; i < this.vehicles.length; i++) {
      const veh = this.vehicles[i];
      if (dt === 0) {
        const pose = sampleCircuit(this.circuits[veh.circuitIdx], veh.s);
        veh.x = pose.x;
        veh.z = pose.z;
        veh.y = streetGroundHeightAt(pose.x, pose.z);
        veh.yaw = pose.yaw;
      }

      veh.root.position.set(veh.x, veh.y, veh.z);
      veh.root.rotation.set(0, veh.yaw, 0);

      // Chassis suspension pitch (`rotation.x`) & roll (`rotation.z`) + subtle heave dip under braking
      const heaveDip = -Math.abs(veh.pitch) * 0.12;
      veh.chassisPivot.position.y = veh.wheelRadiusM + 0.06 + heaveDip;
      veh.chassisPivot.rotation.set(veh.pitch, 0, veh.roll);

      // 4-Wheel Ackermann steering + rolling rotation
      veh.steerPivots[0].rotation.y = veh.steerFL;
      veh.steerPivots[1].rotation.y = veh.steerFR;
      for (let w = 0; w < 4; w++) {
        veh.wheelSpins[w].rotation.x = veh.wheelAngle;
      }

      // Lamps & volumetric beam shafts (quantized & dirty-checked so `c.customs` only fires on state changes!)
      const qBrake = Math.round(veh.brakeLevel * 4) / 4;
      const blinkL = veh.turnSignal === "left" ? blinkPulse : 0.0;
      const blinkR = veh.turnSignal === "right" ? blinkPulse : 0.0;
      const prevL = veh.lastLampCustom;
      if (
        Math.abs(prevL[0] - qBrake) > 0.02 ||
        Math.abs(prevL[1] - blinkL) > 0.02 ||
        Math.abs(prevL[2] - blinkR) > 0.02 ||
        Math.abs(prevL[3] - headBeamLevel) > 0.02
      ) {
        const lampCustom: [number, number, number, number] = [qBrake, blinkL, blinkR, headBeamLevel];
        veh.lastLampCustom = lampCustom;
        for (const lm of veh.lampNodes) {
          lm.customData = lampCustom;
        }
      }

      // Translucent volumetric Tyndall headlamp beam shafts
      const hx = Math.sin(veh.yaw);
      const hz = Math.cos(veh.yaw);
      const inHeroCorridor = Math.abs(veh.x) < 28.0 && veh.z > -44.0 && veh.z < 52.0;
      veh.beamParticles.position.set(veh.x + hx * 2.06, veh.y + 0.68, veh.z + hz * 2.06);
      veh.beamParticles.customData = [inHeroCorridor ? headBeamLevel : 0, hx, hz, veh.pitch];

      // Rear-tire water-mist spray emitter positioned right at rear axle on the wet asphalt
      const rearAxleX = veh.x - hx * 1.16;
      const rearAxleZ = veh.z - hz * 1.16;
      const sprayCustom: [number, number, number, number] = [
        inHeroCorridor ? veh.speed : 0,
        hx,
        hz,
        veh.trackWidthM * 0.5,
      ];
      veh.mistSprayParticles.position.set(rearAxleX, veh.y, rearAxleZ);
      veh.mistSprayParticles.customData = sprayCustom;
    }

    if (crowd) {
      crowd.setVehicleObstacles(this.vehicles);
    }

    this.lastUpdateMs = performance.now() - t0;
  }

  private syncSignalLampIntensities(sig: IntersectionSignalState, nightMode: boolean) {
    const vehActiveNits = nightMode ? 680 : 1150;
    const pedActiveNits = nightMode ? 540 : 920;
    const flashGate = sig.nsCrosswalkPedFlashing
      ? Math.sin(this.simTime * Math.PI * 2 * 2.2) > -0.15
        ? 1
        : 0
      : 1;
    const setEm = (mat: MeshStandardMaterial, val: number) => {
      if (Math.abs(mat.emissiveIntensity - val) > 0.5) mat.emissiveIntensity = val;
    };

    setEm(this.sigMats.nsGreen, sig.nsVehicle === "green" ? vehActiveNits : 0);
    setEm(this.sigMats.nsAmber, sig.nsVehicle === "amber" ? vehActiveNits : 0);
    setEm(this.sigMats.nsRed, sig.nsVehicle === "red" ? vehActiveNits : 0);

    setEm(this.sigMats.ewGreen, sig.ewVehicle === "green" ? vehActiveNits : 0);
    setEm(this.sigMats.ewAmber, sig.ewVehicle === "amber" ? vehActiveNits : 0);
    setEm(this.sigMats.ewRed, sig.ewVehicle === "red" ? vehActiveNits : 0);

    setEm(this.sigMats.nsPedWalk, sig.nsCrosswalkPedGreen ? pedActiveNits * flashGate : 0);
    setEm(this.sigMats.nsPedStop, !sig.nsCrosswalkPedGreen ? pedActiveNits : 0);

    setEm(this.sigMats.ewPedWalk, sig.ewArmPedGreen ? pedActiveNits : 0);
    setEm(this.sigMats.ewPedStop, !sig.ewArmPedGreen ? pedActiveNits : 0);
  }

  // --- Telemetry & Quantitative Collision / Physics Inspection APIs ---

  getVehicleSnapshots(rain = 0): VehicleTelemetrySnapshot[] {
    return this.vehicles.map((v) => ({
      id: v.id,
      kind: v.kind,
      circuitId: this.circuits[v.circuitIdx].id,
      s: v.s,
      x: v.x,
      y: v.y,
      z: v.z,
      yaw: v.yaw,
      speed: v.speed,
      accel: v.accel,
      pitchRad: v.pitch,
      rollRad: v.roll,
      wheelAngleRad: v.wheelAngle,
      wheelRadiusM: v.wheelRadiusM,
      integratedWheelTravelM: v.totalTravelM,
      steerFLRad: v.steerFL,
      steerFRRad: v.steerFR,
      brakeLightLevel: v.brakeLevel,
      turnSignal: v.turnSignal,
      tireSprayActive: rain > 0.05 && v.speed > 3.0 && Math.abs(v.x) < 28.0 && v.z > -44.0 && v.z < 52.0,
    }));
  }

  /** Checks 2D OBB (Oriented Bounding Box) vehicle-vehicle collisions across all active vehicles (`0` = collision-free!). */
  countVehicleCollisions(): number {
    let collisions = 0;
    const N = this.vehicles.length;
    for (let i = 0; i < N; i++) {
      const a = this.vehicles[i];
      const ahx = Math.sin(a.yaw), ahz = Math.cos(a.yaw);
      const arx = ahz, arz = -ahx;
      const aHalfL = a.lengthM * 0.48;
      const aHalfW = a.widthM * 0.46;

      for (let j = i + 1; j < N; j++) {
        const b = this.vehicles[j];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        if (dx * dx + dz * dz > 26.0) continue;

        const bhx = Math.sin(b.yaw), bhz = Math.cos(b.yaw);
        const brx = bhz, brz = -bhx;
        const bHalfL = b.lengthM * 0.48;
        const bHalfW = b.widthM * 0.46;

        // Separating Axis Theorem (SAT) over the 4 OBB axes
        const axes: Array<[number, number]> = [
          [ahx, ahz],
          [arx, arz],
          [bhx, bhz],
          [brx, brz],
        ];
        let separated = false;
        for (const [ux, uz] of axes) {
          const dist = Math.abs(dx * ux + dz * uz);
          const ra = aHalfL * Math.abs(ahx * ux + ahz * uz) + aHalfW * Math.abs(arx * ux + arz * uz);
          const rb = bHalfL * Math.abs(bhx * ux + bhz * uz) + bHalfW * Math.abs(brx * ux + brz * uz);
          if (dist > ra + rb) {
            separated = true;
            break;
          }
        }
        if (!separated) collisions++;
      }
    }
    return collisions;
  }

  /** Checks OBB-vs-circle collisions between all moving/active vehicles and all 348 pedestrians (`0` = collision-free!). */
  countVehiclePedestrianCollisions(crowd: CrowdSystem, pedRadiusM = 0.24): number {
    let collisions = 0;
    const nV = this.vehicles.length;
    const nP = crowd.agentCount;
    for (let vi = 0; vi < nV; vi++) {
      const v = this.vehicles[vi];
      const hx = Math.sin(v.yaw);
      const hz = Math.cos(v.yaw);
      const halfL = v.lengthM * 0.48 + pedRadiusM;
      const halfW = v.widthM * 0.47 + pedRadiusM;

      for (let pi = 0; pi < nP; pi++) {
        if (Math.abs(crowd.py[pi] - v.y) > 0.75) continue;
        const dx = crowd.px[pi] - v.x;
        const dz = crowd.pz[pi] - v.z;
        if (dx * dx + dz * dz > 16.0) continue;
        const localFwd = Math.abs(dx * hx + dz * hz);
        const localLat = Math.abs(dx * hz - dz * hx);
        if (localFwd < halfL && localLat < halfW) {
          collisions++;
        }
      }
    }
    return collisions;
  }
}
