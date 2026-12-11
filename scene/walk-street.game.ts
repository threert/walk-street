// WalkRT — 58.98 km² Seamless Walkable Tokyo Open World in ThreeRT (HW Path Tracer)
//
// ONE continuous 7.68 km × 7.68 km (58.98 km²) 3D Tokyo world uniting 5 connected districts via
// Nanite-style Locked-Boundary QEM Cluster-DAG Streaming + 2D World Partition (900 × 256m cells + 225 Auto-HLODs):
//   1. Aoyama-Koji & Lantern Alley Commercial Core (1.66 m eye level: sliding storefront doors, 348 walkers, 4-wheel traffic)
//   2. Shitamachi Residential Rooftop Quarter (20 m: kawara tile roofs, rooftop gardens, laundry racks, tripod water tank)
//   3. Multi-Track Rail Hub & Viaduct Corridor (56 m: 6 ground tracks, blue steel viaduct, station canopies, bullet trains)
//   4. Midtown High-Rise Financial Towers & Elevated Shuto Loop (294 m aerial skyline, 420 expressway cars)
//   5. Tokyo Bay Waterfront, Container Port Gantry Cranes, Specular Ocean Waves & 1.99 km Twin-Pylon Rainbow Bay Bridge
//
// Controls (click viewport to capture mouse; Esc to release):
//   W A S D   Walk (1.8 m/s stroll; Shift to jog 4.2 m/s; seamless entry through open sliding shop doors!)
//   Mouse     Look around
//   E         Open / close nearest sliding storefront door (also auto-opens within < 2.2 m proximity!)
//   B         Board / cycle Vehicle Ride-Along Camera across live moving Tokyo taxis & sedans (with 2-DOF pitch/roll!)
//   C         Continuous 294 m -> 1.66 m Unbroken Fly-In Tour (with live lighting sweep, Nanite & World Partition streaming!)
//   1 / 2 / 3 / 4   Golden Hour / Daylight / Blue-Hour Dusk / Filmic Rainy Night (T cycles)
//   R         Toggle Rain & Wet Puddles (smooth real-time wetness ramp)
//   V         Cycle curated Hero Viewpoints across all 5 unified Tokyo districts
//   G         Toggle Street-Level Guided Walking Stroll
//   F         Toggle Walking vs Free-Fly camera (Space up, Q/Ctrl down)
//   N         Print live Nanite Cluster-DAG, 58.98 km² World Partition, Rapier Physics & Spatial Audio telemetry
//   M         Toggle Native 1.0x Built-in Denoiser (default) vs Upscaled MetalFX / DLSS-RR

import {
  Color,
  DirectionalLight,
  ExponentialHeightFog,
  Group,
  PerspectiveCamera,
  PointLight,
  RainCurtain,
  Scene,
  SkyAtmosphere,
  SpotLight,
  rendering,
  type MeshStandardMaterial,
} from "@threert/scene";
import { defineGame, type FrameContext } from "@threert/gameplay";
import type { V3 } from "./builder.ts";
import { CrowdSystem, streetGroundHeightAt } from "./crowd.ts";
import { LivingTokyoSystem, sampleExpresswayCurves } from "./living.ts";
import { createStreetMaterials, type StreetMaterials } from "./materials.ts";
import { NaniteClusterDAG } from "./nanite-dag.ts";
import { PhysicsGameplaySystem } from "./physics-gameplay.ts";
import { RailwayTrainSystem } from "./railway.ts";
import { SpatialAudioSystem } from "./spatial-audio.ts";
import { TrafficSystem } from "./traffic.ts";
import { EaveDripSystem, WindField } from "./weather-physics.ts";
import { WorldPartitionStreamer } from "./world-partition.ts";

type Mood = "golden" | "day" | "dusk" | "night";

interface MoodPreset {
  sunElev: number;
  sunAzim: number;
  sunLux: number;
  sunColor: number;
  ev: number;
  mieScale: number;
  cloudCover: number;
  cloudSilver: number;
  cloudNightGlow: number;
  wetTarget: number;
  rainTarget: number;
  fogDensity: number;
  fogFalloff: number;
  fogColor: [number, number, number];
  fogVol: boolean;
  signNits: number;
  interiorNits: number;
  lampNits: number;
  lightScale: number;
  facadeWinPower: number;
  leafBacklit: number;
  canvasBacklit: number;
  winDayNits: number;
  winNightNits: number;
}

const MOODS: Record<Mood, MoodPreset> = {
  golden: {
    sunElev: 16.0,
    sunAzim: 25,
    sunLux: 96000,
    sunColor: 0xffe5c2,
    ev: 10.95,
    mieScale: 3.4,
    cloudCover: 0.42,
    cloudSilver: 1.45,
    cloudNightGlow: 0.0,
    wetTarget: 0.08,
    rainTarget: 0.0,
    fogDensity: 0.00044,
    fogFalloff: 0.0024,
    fogColor: [0.80, 0.82, 0.84],
    fogVol: false,
    signNits: 64,
    interiorNits: 175,
    lampNits: 380,
    lightScale: 1.15,
    facadeWinPower: 0.68,
    leafBacklit: 220,
    canvasBacklit: 105,
    winDayNits: 65,
    winNightNits: 0,
  },
  day: {
    sunElev: 32.0,
    sunAzim: 68,
    sunLux: 96000,
    sunColor: 0xffefd9,
    ev: 11.75,
    mieScale: 2.5,
    cloudCover: 0.34,
    cloudSilver: 1.15,
    cloudNightGlow: 0.0,
    wetTarget: 0.0,
    rainTarget: 0.0,
    fogDensity: 0.00024,
    fogFalloff: 0.004,
    fogColor: [0.70, 0.78, 0.90],
    fogVol: false,
    signNits: 18,
    interiorNits: 210,
    lampNits: 60,
    lightScale: 0.78,
    facadeWinPower: 0.04,
    leafBacklit: 320,
    canvasBacklit: 125,
    winDayNits: 110,
    winNightNits: 0,
  },
  dusk: {
    sunElev: 3.0,
    sunAzim: 26,
    sunLux: 26000,
    sunColor: 0xffad78,
    ev: 6.85,
    mieScale: 5.4,
    cloudCover: 0.52,
    cloudSilver: 1.35,
    cloudNightGlow: 4.5,
    wetTarget: 0.82,
    rainTarget: 0.14,
    fogDensity: 0.00095,
    fogFalloff: 0.0085,
    fogColor: [0.14, 0.17, 0.24],
    fogVol: false,
    signNits: 44,
    interiorNits: 38,
    lampNits: 190,
    lightScale: 0.92,
    facadeWinPower: 0.92,
    leafBacklit: 0,
    canvasBacklit: 0,
    winDayNits: 0,
    winNightNits: 24,
  },
  night: {
    sunElev: -32,
    sunAzim: 0,
    sunLux: 0,
    sunColor: 0x99b2dd,
    ev: 4.85,
    mieScale: 5.5,
    cloudCover: 0.78,
    cloudSilver: 0.50,
    cloudNightGlow: 2.8,
    wetTarget: 0.94,
    rainTarget: 0.42,
    fogDensity: 0.00135,
    fogFalloff: 0.0095,
    fogColor: [0.052, 0.064, 0.086],
    fogVol: false,
    signNits: 30,
    interiorNits: 24,
    lampNits: 165,
    lightScale: 0.78,
    facadeWinPower: 0.82,
    leafBacklit: 0,
    canvasBacklit: 0,
    winDayNits: 0,
    winNightNits: 19,
  },
};

export interface HeroView {
  name: string;
  pos: V3;
  target: V3;
  fov: number;
  fly: boolean;
}

const HERO_VIEWS: HeroView[] = [
  { name: "Aoyama-Koji Shopping Street (1.66 m)", pos: [-0.35, 1.66, -24.5], target: [0.15, 2.55, 12.0], fov: 47, fly: false },
  { name: "Shitamachi Rooftops & Tripod Tank (20 m)", pos: [74.0, 19.6, 8.0], target: [148.0, 13.5, 42.0], fov: 34, fly: true },
  { name: "Multi-Level Railway Viaduct & Bullet Trains (56 m)", pos: [96.0, 56.0, 10.0], target: [182.0, 8.5, 56.0], fov: 34, fly: true },
  { name: "58.98 km² Tokyo Bay Panorama, Rainbow Bridge & Skyline (294 m)", pos: [-235.0, 294.0, -265.0], target: [620.0, 54.0, 195.0], fov: 35.5, fly: true },
  { name: "Tokyo Bay Container Port, Gantry Cranes & Rainbow Bridge (46 m)", pos: [705.0, 46.0, -210.0], target: [1420.0, 46.0, 185.0], fov: 39, fly: true },
  { name: "Lantern Alley (Yokocho)", pos: [2.2, 1.66, 6.7], target: [18.0, 2.5, 6.7], fov: 47, fly: false },
];

// =============================================================================
// Unbroken Single-Take 294 m -> 1.66 m Continuous Fly-In Spline (Zero Cuts!)
// Fritsch-Butland Monotone Piecewise Cubic Hermite interpolation guarantees C1
// velocity continuity with strictly zero vertical overshoot when settling onto
// 1.66 m eye-level walking!
// =============================================================================
export const FLYIN_DURATION = 16.0;
const FLYIN_RAIL_CROSS_SEC = 0.34 * FLYIN_DURATION; // 5.44 s: exact crossing of both bullet trains at u = 0.34

interface FlyInKeyframe {
  u: number;
  pos: V3;
  target: V3;
  fov: number;
}

const FLYIN_KEYS: FlyInKeyframe[] = [
  // 0.00 (0.0s): 294 m 58.98 km² panorama uniting Tokyo Bay, Rainbow Bridge, Port Cranes, Shuto Loop & Skyline
  { u: 0.00, pos: [-235.0, 294.0, -265.0], target: [620.0, 54.0, 195.0], fov: 35.5 },
  // 0.14 (2.2s): Descending smoothly across southwest Tokyo blocks while keeping Tokyo Bay & viaduct in view
  { u: 0.14, pos: [-102.0, 172.0, -130.0], target: [410.0, 46.0, 215.0], fov: 34.4 },
  // 0.24 (3.8s): Sweeping northeast toward multi-level railway junction
  { u: 0.24, pos: [  16.0,  94.0,  -38.0], target: [225.0, 20.0, 118.0], fov: 33.5 },
  // 0.34 (5.44s): 57 m hero railway viaduct & crossing Shinkansen bullet trains!
  { u: 0.34, pos: [  88.0,  57.0,    6.0], target: [182.0,  9.2,  56.0], fov: 34.0 },
  // 0.43 (6.9s): Banking gently down toward Shitamachi residential rooftops
  { u: 0.43, pos: [  89.0,  34.5,   11.5], target: [164.0, 12.2,  48.5], fov: 34.5 },
  // 0.52 (8.3s): 20 m hero Shitamachi kawara rooftops, laundry & stainless tripod water tank!
  { u: 0.52, pos: [  73.5,  20.2,    7.8], target: [148.0, 13.5,  42.0], fov: 34.8 },
  // 0.61 (9.8s): Gliding 8 m cleanly above rooftop parapets while banking toward Aoyama-Koji & skyline
  { u: 0.61, pos: [  40.0,  25.2,  -23.0], target: [  4.0, 11.5,  16.0], fov: 37.5 },
  // 0.69 (11.0s): Aligning into open Aoyama-Koji south plaza in luminous blue-hour dusk
  { u: 0.69, pos: [   1.8,  17.6,  -42.0], target: [  0.1,  5.2,   6.0], fov: 41.5 },
  // 0.76 (12.2s): Smooth descent down open 12.2 m avenue as dusk settles into rainy night
  { u: 0.76, pos: [   0.14,  5.6,  -34.2], target: [  0.12, 2.7,   8.0], fov: 45.2 },
  // 0.82 (13.1s): Passing 7.46 m cleanly beneath first overhead wire (z=-26.8, y=9.2m)
  { u: 0.82, pos: [   0.06,  1.74, -26.8], target: [  0.10, 2.40, 13.0], fov: 46.8 },
  // 0.91 (14.6s): Calm human eye-level walk (1.66 m) past damp asphalt, bistro tables & rigged walkers
  { u: 0.91, pos: [   0.05,  1.66, -21.8], target: [  0.10, 2.36, 17.5], fov: 47.0 },
  // 1.00 (16.0s): Continuing unhurried 1.66 m walk down filmic rainy-night Aoyama-Koji
  { u: 1.00, pos: [   0.05,  1.66, -17.0], target: [  0.12, 2.34, 22.0], fov: 47.0 },
];

function buildMonotoneChannel(us: number[], vs: number[], softStart = true) {
  const n = us.length;
  const d = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i++) {
    d[i] = (vs[i + 1] - vs[i]) / Math.max(1e-6, us[i + 1] - us[i]);
  }
  const m = new Array<number>(n);
  m[0] = softStart ? d[0] * 0.45 : d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) {
      m[i] = 0;
    } else {
      const h0 = us[i] - us[i - 1];
      const h1 = us[i + 1] - us[i];
      const w1 = 2 * h1 + h0;
      const w2 = h1 + 2 * h0;
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
    }
  }
  return (rawU: number): number => {
    const u = Math.max(us[0], Math.min(us[n - 1], rawU));
    let i = 0;
    while (i + 2 < n && us[i + 1] <= u) i++;
    const h = Math.max(1e-6, us[i + 1] - us[i]);
    const t = (u - us[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * vs[i] +
      (t3 - 2 * t2 + t) * h * m[i] +
      (-2 * t3 + 3 * t2) * vs[i + 1] +
      (t3 - t2) * h * m[i + 1]
    );
  };
}

const FLYIN_US = FLYIN_KEYS.map((k) => k.u);
const evalPosX = buildMonotoneChannel(FLYIN_US, FLYIN_KEYS.map((k) => k.pos[0]));
const evalPosY = buildMonotoneChannel(FLYIN_US, FLYIN_KEYS.map((k) => k.pos[1]));
const evalPosZ = buildMonotoneChannel(FLYIN_US, FLYIN_KEYS.map((k) => k.pos[2]));
const evalTgtX = buildMonotoneChannel(FLYIN_US, FLYIN_KEYS.map((k) => k.target[0]));
const evalTgtY = buildMonotoneChannel(FLYIN_US, FLYIN_KEYS.map((k) => k.target[1]));
const evalTgtZ = buildMonotoneChannel(FLYIN_US, FLYIN_KEYS.map((k) => k.target[2]));
const evalFov  = buildMonotoneChannel(FLYIN_US, FLYIN_KEYS.map((k) => k.fov));

export function sampleFlyInPose(rawU: number): {
  pos: V3;
  target: V3;
  fov: number;
  mood: { from: Mood; to: Mood; t: number };
} {
  const u = Math.max(0, Math.min(1, rawU));
  const pos: V3 = [evalPosX(u), evalPosY(u), evalPosZ(u)];
  const target: V3 = [evalTgtX(u), evalTgtY(u), evalTgtZ(u)];
  const fov = evalFov(u);

  // Synchronized continuous atmosphere transition:
  //   0.00..0.34 (Aerial -> Railway): Golden Afternoon -> Warm Grazing Sunset
  //   0.34..0.68 (Railway -> Rooftops -> Canyon mouth): Warm Sunset -> Luminous Blue-Hour Dusk
  //   0.68..0.86 (Street canyon descent): Blue-Hour Dusk -> Restrained 35mm Filmic Rainy Night
  //   0.86..1.00 (1.66 m street walk): Settled Filmic Rainy Night
  let moodSpec: { from: Mood; to: Mood; t: number };
  if (u < 0.34) {
    moodSpec = { from: "golden", to: "dusk", t: (u / 0.34) * 0.36 };
  } else if (u < 0.68) {
    moodSpec = { from: "golden", to: "dusk", t: 0.36 + ((u - 0.34) / 0.34) * 0.64 };
  } else {
    moodSpec = { from: "dusk", to: "night", t: Math.min(1, (u - 0.68) / 0.18) };
  }

  return { pos, target, fov, mood: moodSpec };
}

// ---------------------------------------------------------------- runtime state
let scene: Scene;
let sun: DirectionalLight;
let sky: SkyAtmosphere;
let fog: ExponentialHeightFog;
let rainCurtain: RainCurtain;
let mats: StreetMaterials;
let lightsGroup: Group;
let facadeGroup: Group;
let naniteDag: NaniteClusterDAG | null = null;
let worldPartition: WorldPartitionStreamer | null = null;
let physicsGameplay: PhysicsGameplaySystem | null = null;
let spatialAudio: SpatialAudioSystem | null = null;
let rideLookYaw = 0;
let rideLookPitch = 0;
let mood: Mood = "golden";
let activePreset: MoodPreset = MOODS.golden;
let blendActive = false;
let curNightFactor = 0;
let trainTimeOffset = 0;
let metalfx = false;
let rainOverride: boolean | null = null;
let weatherLocked = false;
let curWet = 0.08;
let curRain = 0.0;
let livingCity: LivingTokyoSystem | null = null;
let crowdSystem: CrowdSystem | null = null;
let trafficSystem: TrafficSystem | null = null;
let trainSystem: RailwayTrainSystem | null = null;
let eaveDrips: EaveDripSystem | null = null;
let windField: WindField | null = null;
let lastNaniteLogSec = -10;
let simElapsedSec = 0;

function currentSssNits(p: MoodPreset): number {
  return 1.9 * Math.pow(2, (p.ev - 4.85) * 0.85);
}

function currentSunElevFactor(p: MoodPreset): number {
  return Math.max(-1, Math.min(1, p.sunElev / 34.0));
}

function syncCrowdAndTrafficZeroDt() {
  if (crowdSystem) {
    crowdSystem.update(0, cam.pos, curRain, currentSssNits(activePreset), currentSunElevFactor(activePreset));
  }
  if (trafficSystem) {
    trafficSystem.update(0, crowdSystem, curRain, curNightFactor > 0.35);
  }
}

const cam = {
  pos: [...HERO_VIEWS[0].pos] as V3,
  yaw: 0,
  pitch: 0,
  fly: false,
  tour: false,
  flyIn: false,
  flyInT: 0,
  tourT: 0,
  viewIdx: 0,
  stridePhase: 0,
  bobAmp: 0,
  eyeY: 1.66,
  flySpeed: 12,
};

function setView(v: HeroView, camera: PerspectiveCamera) {
  cam.pos = [...v.pos];
  const dx = v.target[0] - v.pos[0];
  const dy = v.target[1] - v.pos[1];
  const dz = v.target[2] - v.pos[2];
  cam.yaw = Math.atan2(dz, dx);
  cam.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  cam.fly = v.fly;
  cam.eyeY = v.pos[1];
  camera.fov = v.fov;
  aimCamera(camera);
}

function groundHeightAt(x: number, z: number): number {
  const shop = physicsGameplay?.getContainingShop([x, 1.0, z]);
  if (shop) return shop.groundY + 0.04;
  return streetGroundHeightAt(x, z);
}

function clampWalkPos(x: number, z: number): [number, number] {
  if (x > 5.0 && z >= 4.2 && z <= 9.2) {
    return [Math.min(24.5, x), Math.max(4.45, Math.min(8.95, z))];
  }
  if (x < -5.35 && z >= -25.6 && z <= -14.0) return [Math.max(-10.5, x), Math.max(-25.4, Math.min(-14.1, z))];
  if (x < -5.35 && z >= -12.2 && z <= -2.0) return [Math.max(-9.8, x), Math.max(-12.0, Math.min(-2.1, z))];
  if (x < -5.35 && z >= -0.2 && z <= 11.4) return [Math.max(-11.0, x), Math.max(0.0, Math.min(11.2, z))];
  if (x > 5.35 && z >= -12.2 && z <= -4.1) return [Math.min(9.6, x), Math.max(-12.0, Math.min(-4.2, z))];
  return [Math.max(-5.35, Math.min(5.35, x)), Math.max(-42.5, Math.min(43.5, z))];
}

function setDenoiser(upscaled: boolean) {
  metalfx = upscaled;
  rendering.set(
    upscaled
      ? { quality: "quality", reconstruction: ["metalfx-denoised", "dlss-rr", "builtin"] }
      : { quality: "native", reconstruction: "builtin" },
  );
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpHex(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 0xff, ag = (a >> 8) & 0xff, ab = a & 0xff;
  const br = (b >> 16) & 0xff, bg = (b >> 8) & 0xff, bb = b & 0xff;
  const r = Math.round(lerp(ar, br, t));
  const g = Math.round(lerp(ag, bg, t));
  const bl = Math.round(lerp(ab, bb, t));
  return (r << 16) | (g << 8) | bl;
}

function moodSkyLight(m: Mood): number {
  return m === "day" ? 1.15 : m === "golden" ? 1.28 : 1.0;
}

function updateLightIntensities(p: MoodPreset, nightLampFactor: number, cameraPos: V3) {
  // Smoothly attenuate local street PointLights/SpotLights beyond 140..260 m so high-altitude aerial views
  // pay zero local-light sampling noise and descend into the street with zero light popping!
  const distStreet = Math.hypot(cameraPos[0], Math.max(0, cameraPos[1] - 6), cameraPos[2]);
  const distFade = 1 - Math.max(0, Math.min(1, (distStreet - 135) / 115));
  const smoothFade = distFade * distFade * (3 - 2 * distFade);

  for (const child of lightsGroup.children) {
    if (child instanceof PointLight || child instanceof SpotLight) {
      const base = (child.userData.baseIntensity as number | undefined) ?? child.intensity;
      const grp = child.userData.group as string | undefined;
      const isNightFixture = grp === "lamp" || grp === "lantern" || grp === "sign";
      const nextInt = base * p.lightScale * (isNightFixture ? nightLampFactor : 1) * smoothFade;
      if (Math.abs(child.intensity - nextInt) > 1e-3 * Math.max(1, nextInt)) {
        child.intensity = nextInt;
      }
    }
  }
}

function applyPresetState(
  p: MoodPreset,
  nightLampFactor: number,
  skyLightIntensity: number,
  volScattering: number,
  camera: PerspectiveCamera,
  snapWeather: boolean,
) {
  activePreset = p;
  sun.setSunAngles(p.sunElev, p.sunAzim);
  sun.intensity = p.sunLux;
  sun.color.set(p.sunColor);
  sky.mieScale = p.mieScale;
  sky.skyLightIntensity = skyLightIntensity;
  if (p.cloudCover <= 0.001) {
    sky.clouds = null;
  } else {
    const prev = sky.clouds;
    if (
      !prev ||
      Math.abs(prev.coverage - p.cloudCover) > 1e-3 ||
      Math.abs((prev.silverLining ?? 1.25) - p.cloudSilver) > 1e-2 ||
      Math.abs((prev.nightGlow ?? 0) - p.cloudNightGlow) > 1e-2
    ) {
      sky.setClouds(+p.cloudCover.toFixed(4), {
        altitude: 1350,
        thickness: 1350,
        density: 0.058,
        wind: [22, 34],
        silverLining: +p.cloudSilver.toFixed(3),
        nightGlow: +p.cloudNightGlow.toFixed(3),
      });
    }
  }
  camera.setManualExposure(p.ev);

  const el = (p.sunElev * Math.PI) / 180;
  const az = (p.sunAzim * Math.PI) / 180;
  mats.updateDaylightShaders(
    [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)],
    p.leafBacklit,
    p.canvasBacklit,
    p.winDayNits,
    p.winNightNits,
  );

  fog.density = p.fogDensity;
  fog.heightFalloff = p.fogFalloff;
  fog.color.setRGB(p.fogColor[0], p.fogColor[1], p.fogColor[2]);
  if (volScattering > 0.02) {
    fog.setVolumetric(volScattering, 0.55);
  } else {
    fog.volumetric = null;
  }

  mats.atlasSignLit.emissiveIntensity = p.signNits;
  mats.atlasLanternWarm.emissiveIntensity = p.signNits * 0.92;
  mats.atlasLanternRed.emissiveIntensity = p.signNits * 0.85;
  mats.atlasVendingLit.emissiveIntensity = Math.min(28, p.signNits * 0.42);
  mats.atlasInteriorLit.emissiveIntensity = p.interiorNits;
  mats.cafePendant.emissiveIntensity = p.interiorNits * 1.9;
  mats.warmBulb.emissiveIntensity = p.interiorNits * 2.1;
  mats.streetLampGlobe.emissiveIntensity = p.lampNits;
  facadeGroup.power = p.facadeWinPower;

  updateLightIntensities(p, nightLampFactor, cam.pos);

  if (snapWeather) {
    curWet = rainOverride === null ? p.wetTarget : rainOverride ? 1.0 : 0.0;
    curRain = rainOverride === null ? p.rainTarget : rainOverride ? 0.48 : 0.0;
    scene.wetness = curWet;
    scene.rain = curRain;
  }
}

function applyMood(next: Mood, camera: PerspectiveCamera, snapWeather = false) {
  blendActive = false;
  mood = next;
  curNightFactor = next === "dusk" || next === "night" ? 1 : 0;
  if (next === "night") {
    sky.glow.setRGB(0.36, 0.44, 0.56);
    sky.glowIntensity = 1.05;
    sky.horizonGlow.setRGB(0.44, 0.49, 0.58);
    sky.horizonGlowIntensity = 0.72;
  } else if (next === "dusk") {
    sky.glow.setRGB(0.42, 0.50, 0.66);
    sky.glowIntensity = 0.42;
    sky.horizonGlow.setRGB(0.82, 0.72, 0.66);
    sky.horizonGlowIntensity = 0.44;
  } else {
    sky.glow.setRGB(0.76, 0.86, 1.18);
    sky.glowIntensity = 0.045;
    sky.horizonGlow.setRGB(1.12, 1.05, 0.94);
    sky.horizonGlowIntensity = 0.24;
  }
  const p = MOODS[mood];
  applyPresetState(
    p,
    mood === "day" ? 0 : 1,
    moodSkyLight(mood),
    p.fogVol ? 0.22 : 0,
    camera,
    snapWeather,
  );
  console.log(`WalkRT · mood=${mood} · C 300m→1.66m Fly-In · N Nanite Stats · 1-4 Mood · V Views`);
}

function blendMood(from: Mood, to: Mood, rawT: number, camera: PerspectiveCamera) {
  const t = Math.max(0, Math.min(1, rawT));
  const a = MOODS[from];
  const b = MOODS[to];
  blendActive = true;
  mood = t < 0.5 ? from : to;

  const goldenToDusk = a.sunElev >= 10 && b.sunElev <= 5 && b.sunElev >= 0;
  const duskToNight = a.sunElev > 0 && a.sunElev <= 6 && b.sunElev < -10;
  const s = t * t * (3 - 2 * t);
  const tEv = goldenToDusk ? Math.pow(t, 1.55) : duskToNight ? Math.pow(t, 0.72) : t;
  const tFog = goldenToDusk ? Math.pow(t, 1.45) : s;

  const sunElev = duskToNight ? lerp(a.sunElev, -14, t) : lerp(a.sunElev, b.sunElev, t);
  const sunLux = duskToNight
    ? a.sunLux * Math.pow(Math.max(0, 1 - t * 1.45), 2.0)
    : goldenToDusk
      ? lerp(a.sunLux, b.sunLux, Math.pow(t, 1.35))
      : lerp(a.sunLux, b.sunLux, t);

  const effectiveMieB = to === "dusk" ? Math.min(b.mieScale, 5.2) : b.mieScale;
  const effectiveFogB = to === "dusk" ? Math.min(b.fogDensity, 0.00085) : b.fogDensity;

  const p: MoodPreset = {
    sunElev,
    sunAzim: lerp(a.sunAzim, b.sunAzim, t),
    sunLux,
    sunColor: lerpHex(a.sunColor, b.sunColor, t),
    ev: lerp(a.ev, b.ev, tEv),
    mieScale: lerp(a.mieScale, effectiveMieB, s),
    cloudCover: lerp(a.cloudCover, b.cloudCover, s),
    cloudSilver: lerp(a.cloudSilver, b.cloudSilver, s),
    cloudNightGlow: lerp(a.cloudNightGlow, b.cloudNightGlow, s),
    wetTarget: lerp(a.wetTarget, b.wetTarget, s),
    rainTarget: lerp(a.rainTarget, b.rainTarget, s),
    fogDensity: lerp(a.fogDensity, effectiveFogB, tFog),
    fogFalloff: lerp(a.fogFalloff, b.fogFalloff, tFog),
    fogColor: [
      lerp(a.fogColor[0], b.fogColor[0], tFog),
      lerp(a.fogColor[1], b.fogColor[1], tFog),
      lerp(a.fogColor[2], b.fogColor[2], tFog),
    ],
    fogVol: false,
    signNits: lerp(a.signNits, b.signNits, s),
    interiorNits: lerp(a.interiorNits, b.interiorNits, s),
    lampNits: lerp(a.lampNits, b.lampNits, s),
    lightScale: lerp(a.lightScale, b.lightScale, s),
    facadeWinPower: lerp(a.facadeWinPower, b.facadeWinPower, s),
    leafBacklit: lerp(a.leafBacklit, b.leafBacklit, s),
    canvasBacklit: lerp(a.canvasBacklit, b.canvasBacklit, s),
    winDayNits: lerp(a.winDayNits, b.winDayNits, s),
    winNightNits: lerp(a.winNightNits, b.winNightNits, s),
  };

  if (duskToNight) {
    sky.glow.setRGB(lerp(0.42, 0.36, s), lerp(0.50, 0.44, s), lerp(0.66, 0.56, s));
    sky.glowIntensity = lerp(0.42, 1.05, s);
    sky.horizonGlow.setRGB(lerp(0.82, 0.44, s), lerp(0.72, 0.49, s), lerp(0.66, 0.58, s));
    sky.horizonGlowIntensity = lerp(0.44, 0.72, s);
  } else if (goldenToDusk) {
    sky.glow.setRGB(lerp(0.76, 0.42, s), lerp(0.86, 0.50, s), lerp(1.18, 0.66, s));
    sky.glowIntensity = lerp(0.045, 0.42, s);
    sky.horizonGlow.setRGB(lerp(1.12, 0.82, s), lerp(1.05, 0.72, s), lerp(0.94, 0.66, s));
    sky.horizonGlowIntensity = lerp(0.24, 0.44, s);
  } else {
    sky.glow.setRGB(0.76, 0.86, 1.18);
    sky.glowIntensity = 0.045;
    sky.horizonGlow.setRGB(1.12, 1.05, 0.94);
    sky.horizonGlowIntensity = 0.24;
  }

  curNightFactor = lerp(
    from === "dusk" || from === "night" ? 1 : 0,
    to === "dusk" || to === "night" ? 1 : 0,
    s,
  );
  const nightLampFactor = lerp(from === "day" ? 0 : 1, to === "day" ? 0 : 1, Math.min(1, t * 1.4));
  const skyLightIntensity = lerp(moodSkyLight(from), moodSkyLight(to), s);
  const volScattering = duskToNight && t > 0.4 ? lerp(0, 0.20, (t - 0.4) / 0.6) : 0;
  applyPresetState(p, nightLampFactor, skyLightIntensity, volScattering, camera, true);
}

function aimCamera(camera: PerspectiveCamera, bobY = 0) {
  camera.up.set(0, 1, 0);
  camera.position.set(cam.pos[0], cam.pos[1] + bobY, cam.pos[2]);
  const c = Math.cos(cam.pitch);
  camera.lookAt(
    cam.pos[0] + Math.cos(cam.yaw) * c * 10,
    cam.pos[1] + bobY + Math.sin(cam.pitch) * 10,
    cam.pos[2] + Math.sin(cam.yaw) * c * 10,
  );
}

function buildMaterialLookup(M: StreetMaterials): Record<string, MeshStandardMaterial> {
  const out: Record<string, MeshStandardMaterial> = {};
  for (const [k, v] of Object.entries(M)) {
    if (v && typeof v === "object" && "isMaterial" in (v as Record<string, unknown>)) {
      out[k] = v as MeshStandardMaterial;
    } else if (Array.isArray(v)) {
      v.forEach((item, idx) => {
        if (item && typeof item === "object" && "isMaterial" in item) {
          out[`${k}_${idx}`] = item as MeshStandardMaterial;
        }
      });
    }
  }
  return out;
}

function printNaniteTelemetry() {
  if (naniteDag) console.log(naniteDag.formatSummary(cam.pos));
  if (worldPartition) console.log(worldPartition.formatSummary(cam.pos, naniteDag?.residentMB ?? 0));
  if (physicsGameplay) console.log(physicsGameplay.formatSummary(cam.pos));
  if (spatialAudio) console.log(spatialAudio.formatSummary());
}

function buildScene(room: string) {
  const [roomBase, posHintRaw] = room.split("@");
  const requested = roomBase.replace(/^walk-/, "").split("-")[0];
  mood = requested === "day" || requested === "dusk" || requested === "night" ? requested : "golden";

  scene = new Scene();
  mats = createStreetMaterials();

  sun = new DirectionalLight(0xffe5c2, 96000);
  scene.add(sun);
  sky = new SkyAtmosphere({
    sun,
    dynamic: true,
    aerialPerspective: 1.55,
    glow: new Color().setRGB(0.76, 0.86, 1.18),
    glowIntensity: 0.045,
    horizonGlow: new Color().setRGB(1.12, 1.05, 0.94),
    horizonGlowIntensity: 0.24,
    horizonGlowHeight: 5.5 * (Math.PI / 180),
  });
  sky.rayleighScale = 1.48;
  sky.mieScale = 3.4;
  scene.environment = sky;

  fog = new ExponentialHeightFog(0.00044, 0.0024, new Color().setRGB(0.80, 0.82, 0.84));
  fog.maxOpacity = 0.90;
  scene.fog = fog;

  rainCurtain = new RainCurtain({ drops: 6000 });
  scene.add(rainCurtain);

  eaveDrips = new EaveDripSystem();
  scene.add(eaveDrips);

  lightsGroup = new Group();
  lightsGroup.name = "lights";
  scene.add(lightsGroup);

  const staticGroup = new Group();
  staticGroup.name = "nanite_static_clusters";
  scene.add(staticGroup);

  facadeGroup = new Group();
  facadeGroup.name = "nanite_facade_clusters";
  scene.add(facadeGroup);

  // 1. Boot Out-of-Core Nanite Cluster-DAG (loads only Tier-3 Macro Root pages at cold boot!)
  naniteDag = new NaniteClusterDAG(
    "clusters/manifest.json",
    buildMaterialLookup(mats),
    staticGroup,
    facadeGroup,
    lightsGroup,
    1080,
  );

  // 2. 58.98 km² 2D World Partition Streamer (Tokyo Bay Waterfront, Rainbow Bridge, Auto-HLODs & Demand-Paged VT Pool)
  worldPartition = new WorldPartitionStreamer(scene, mats);

  // 3. Dynamic Live Systems: Trains + Shuto Traffic + 348-Agent Crowd + 4-Wheel Traffic + Rapier 3D Doors/Props + Ray-Traced Spatial Audio
  trainSystem = new RailwayTrainSystem(scene, mats);
  livingCity = new LivingTokyoSystem(scene, mats, sampleExpresswayCurves(), false);
  crowdSystem = new CrowdSystem(scene);
  trafficSystem = new TrafficSystem(scene, mats);
  physicsGameplay = new PhysicsGameplaySystem(scene, mats);
  spatialAudio = new SpatialAudioSystem();
  windField = new WindField(scene, mats);
  windField.update(0, curRain);

  const startFlyIn = roomBase.includes("-flyin");
  const initialView: HeroView = startFlyIn ? { ...HERO_VIEWS[3] } : { ...HERO_VIEWS[0] };
  if (posHintRaw) {
    const coords = posHintRaw.split(",").map(Number);
    if (coords.length === 3 && coords.every((n) => Number.isFinite(n))) {
      initialView.pos = [coords[0], coords[1], coords[2]];
    }
  }
  const camera = new PerspectiveCamera(initialView.fov, 16 / 9, 0.05, 12000);
  camera.name = "camera";
  setView(initialView, camera);
  scene.add(camera);

  setDenoiser(roomBase.includes("-metalfx"));
  if (startFlyIn) {
    cam.flyIn = true;
    cam.flyInT = 0;
    // Align bullet trains so both cross right over the viaduct junction when the fly-in passes u = 0.34 (5.44 s)
    trainTimeOffset = -FLYIN_RAIL_CROSS_SEC;
    if (trainSystem) trainSystem.update(trainTimeOffset);
    const pose = sampleFlyInPose(0);
    setView({ name: "FlyIn", pos: pose.pos, target: pose.target, fov: pose.fov, fly: true }, camera);
    blendMood(pose.mood.from, pose.mood.to, pose.mood.t, camera);
  } else {
    applyMood(mood, camera, true);
  }

  // Optional deterministic weather / simulation warm-up modifiers in room string (e.g. `walk-night-rain0.46-wet0.95-cloud0.05-sim23.5@x,y,z`)
  const rainMatch = roomBase.match(/-rain([0-9.]+)/);
  const wetMatch = roomBase.match(/-wet([0-9.]+)/);
  const cloudMatch = roomBase.match(/-cloud([0-9.]+)/);
  const simMatch = roomBase.match(/-sim([0-9.]+)/);
  if (cloudMatch) {
    const cov = Math.max(0, Math.min(1, Number(cloudMatch[1])));
    if (cov <= 0.001) {
      sky.clouds = null;
    } else {
      sky.setClouds(+cov.toFixed(4), {
        altitude: 1350,
        thickness: 1350,
        density: 0.058,
        wind: [22, 34],
        silverLining: +activePreset.cloudSilver.toFixed(3),
        nightGlow: +activePreset.cloudNightGlow.toFixed(3),
      });
    }
  }
  if (wetMatch) {
    weatherLocked = true;
    curWet = Math.max(0, Math.min(1, Number(wetMatch[1])));
    scene.wetness = curWet;
  }
  if (rainMatch) {
    weatherLocked = true;
    curRain = Math.max(0, Math.min(1, Number(rainMatch[1])));
    scene.rain = curRain;
  }
  if (simMatch) {
    const targetSec = Math.max(0, Math.min(120, Number(simMatch[1])));
    const stepDt = 1 / 30;
    const steps = Math.round(targetSec / stepDt);
    const sssNits = currentSssNits(activePreset);
    const sunElevF = currentSunElevFactor(activePreset);
    const nightMode = curNightFactor > 0.35;
    for (let s = 0; s < steps; s++) {
      simElapsedSec += stepDt;
      if (trainSystem) trainSystem.update(simElapsedSec + trainTimeOffset);
      if (livingCity) livingCity.update(stepDt, nightMode);
      if (crowdSystem) crowdSystem.update(stepDt, cam.pos, curRain, sssNits, sunElevF);
      if (trafficSystem) trafficSystem.update(stepDt, crowdSystem, curRain, nightMode);
      if (physicsGameplay) physicsGameplay.update(stepDt, cam.pos, !cam.fly && !cam.flyIn);
    }
    if (windField) windField.update(simElapsedSec, curRain);
  }

  // Stream initial DAG + 58.98 km² World Partition cuts for starting camera pose so frame 0 has zero missing foreground or horizon cells
  naniteDag.flushImmediate(camera);
  worldPartition.flushImmediate(camera, curNightFactor > 0.35, naniteDag.residentMB);
  physicsGameplay.update(0, cam.pos, !cam.fly && !cam.flyIn);
  spatialAudio.update(0, simElapsedSec, cam.pos, cam.yaw, curRain, physicsGameplay, trafficSystem, trainSystem, true);
  updateLightIntensities(activePreset, mood === "day" && !blendActive ? 0 : 1, cam.pos);
  syncCrowdAndTrafficZeroDt();
  printNaniteTelemetry();

  return {
    scene,
    camera,
    options: {
      name: `walk-street-${mood}`,
      width: 1920,
      height: 1080,
      overrides: {
        native: { energyCompensation: 0.88 },
        post: {
          bloom: { intensity: 0.14, threshold: 2.35, sizeScale: 3.4 },
          vignette: 0.06,
          chromaticAberration: 0.015,
          filmGrain: 0.018,
          localExposure: {
            highlightContrast: 0.92,
            shadowContrast: 0.92,
            detailStrength: 0.98,
            blurredLuminanceBlend: 0.32,
          },
          colorGrading: {
            whiteTemp: 6050,
            saturation: 0.88,
            contrast: 0.97,
            shadowsGain: 1.06,
            highlightsGain: 0.89,
          },
        },
      },
    },
  };
}

const STROLL_KEYS: [t: number, x: number, z: number, yawDeg: number, pitchDeg: number][] = [
  [0, -4.1, -28.0, 84, 3],
  [9, -4.1, -13.0, 74, 2],
  [16, -2.5, -1.5, 45, 2],
  [23, 2.0, 6.5, 4, 3],
  [32, 13.5, 6.7, 0, 2],
  [38, 13.5, 6.7, -172, 2],
  [46, 1.5, 6.7, -108, 3],
  [58, -1.2, -24.0, 86, 4],
];

function sampleStroll(t: number) {
  const dur = STROLL_KEYS[STROLL_KEYS.length - 1][0];
  const u = t % dur;
  let k = 0;
  while (k + 2 < STROLL_KEYS.length && STROLL_KEYS[k + 1][0] <= u) k++;
  const a = STROLL_KEYS[k], b = STROLL_KEYS[k + 1];
  const f = Math.min(1, Math.max(0, (u - a[0]) / (b[0] - a[0])));
  const s = f * f * (3 - 2 * f);
  return {
    x: a[1] + (b[1] - a[1]) * s,
    z: a[2] + (b[2] - a[2]) * s,
    yaw: ((a[3] + (b[3] - a[3]) * s) * Math.PI) / 180,
    pitch: ((a[4] + (b[4] - a[4]) * s) * Math.PI) / 180,
  };
}

export default defineGame<Record<string, never>>({
  state: {},
  keys: {
    "1": "golden",
    "2": "day",
    "3": "dusk",
    "4": "night",
    T: "cycleMood",
    R: "toggleRain",
    V: "nextView",
    C: "toggleFlyIn",
    G: "toggleTour",
    F: "toggleFly",
    E: "interactDoor",
    B: "toggleRideVehicle",
    N: "logNaniteStats",
    M: "toggleDenoiser",
  },
  on: {
    set_camera: (w, payload: unknown) => {
      const pl = payload as { pos: V3; target: V3; fov?: number; flushNanite?: boolean; walkMode?: boolean } | undefined;
      if (!pl?.pos || !pl?.target) return;
      cam.tour = false;
      cam.flyIn = false;
      physicsGameplay?.setRideVehicle(null);
      setView({ name: "Custom", pos: pl.pos, target: pl.target, fov: pl.fov ?? w.camera.fov, fly: !pl.walkMode }, w.camera);
      updateLightIntensities(activePreset, mood === "day" && !blendActive ? 0 : 1, cam.pos);
      if (pl.flushNanite) {
        if (naniteDag) naniteDag.flushImmediate(w.camera);
        if (worldPartition) worldPartition.flushImmediate(w.camera, curNightFactor > 0.35, naniteDag?.residentMB ?? 0);
        if (physicsGameplay) physicsGameplay.update(0, cam.pos, Boolean(pl.walkMode));
        if (spatialAudio && physicsGameplay) {
          spatialAudio.update(0, simElapsedSec, cam.pos, cam.yaw, curRain, physicsGameplay, trafficSystem, trainSystem, true);
        }
        syncCrowdAndTrafficZeroDt();
      }
    },
    set_door_state: (_w, payload: unknown) => {
      const pl = payload as { shopId?: string; mode?: "auto" | "open" | "closed"; snap?: boolean } | undefined;
      if (!pl?.shopId || !pl?.mode || !physicsGameplay) return;
      physicsGameplay.setDoorState(pl.shopId, pl.mode, pl.snap ?? true);
      if (spatialAudio) {
        spatialAudio.update(0, simElapsedSec, cam.pos, cam.yaw, curRain, physicsGameplay, trafficSystem, trainSystem, true);
      }
    },
    set_ride_vehicle: (w, payload: unknown) => {
      const pl = payload as { index?: number | null } | undefined;
      if (!physicsGameplay || pl === undefined) return;
      cam.flyIn = false;
      cam.tour = false;
      physicsGameplay.setRideVehicle(pl.index ?? null);
      rideLookYaw = 0;
      rideLookPitch = 0;
      if (physicsGameplay.isRidingVehicle) {
        cam.fly = false;
        w.camera.fov = 52;
        const pose = physicsGameplay.applyRideCamera(trafficSystem, w.camera, 0, 0);
        if (pose) cam.pos = [...pose.pos];
      } else {
        w.camera.fov = 47;
        aimCamera(w.camera);
      }
    },
    set_flyin: (w, payload: unknown) => {
      const pl = payload as { u?: number; dt?: number; flush?: boolean } | undefined;
      if (typeof pl?.u !== "number") return;
      cam.tour = false;
      cam.flyIn = false;
      physicsGameplay?.setRideVehicle(null);
      const pose = sampleFlyInPose(pl.u);
      setView({ name: "FlyIn", pos: pose.pos, target: pose.target, fov: pose.fov, fly: true }, w.camera);
      blendMood(pose.mood.from, pose.mood.to, pose.mood.t, w.camera);
      if (naniteDag) {
        if (pl.flush) naniteDag.flushImmediate(w.camera);
        else naniteDag.update(w.camera, pl.dt ?? 1 / 24);
      }
      if (worldPartition) {
        if (pl.flush) worldPartition.flushImmediate(w.camera, curNightFactor > 0.35, naniteDag?.residentMB ?? 0);
        else worldPartition.update(w.camera, pl.dt ?? 1 / 24, curNightFactor > 0.35, naniteDag?.residentMB ?? 0);
      }
      syncCrowdAndTrafficZeroDt();
    },
    advance_flyin_sim: (w, payload: unknown) => {
      // Fast-forwards `steps` simulation ticks (camera, mood, Nanite DAG + World Partition streaming, trains, crowd & traffic)
      // without GPU ray passes; used by `--smoke` to test the exact 384-tick progressive streaming state.
      const pl = payload as { steps?: number; dt?: number } | undefined;
      const steps = Math.max(0, Math.round(pl?.steps ?? 0));
      const stepDt = pl?.dt ?? 1 / 24;
      for (let s = 0; s < steps; s++) {
        simElapsedSec += stepDt;
        cam.flyInT += stepDt;
        const u = Math.min(1, cam.flyInT / FLYIN_DURATION);
        const pose = sampleFlyInPose(u);
        setView({ name: "FlyIn", pos: pose.pos, target: pose.target, fov: pose.fov, fly: true }, w.camera);
        blendMood(pose.mood.from, pose.mood.to, pose.mood.t, w.camera);
        if (naniteDag) naniteDag.update(w.camera, stepDt);
        if (worldPartition) worldPartition.update(w.camera, stepDt, curNightFactor > 0.35, naniteDag?.residentMB ?? 0);
        if (trainSystem) trainSystem.update(simElapsedSec + trainTimeOffset);
        if (livingCity) livingCity.update(stepDt, curNightFactor > 0.35);
        if (crowdSystem) {
          crowdSystem.update(stepDt, cam.pos, curRain, currentSssNits(activePreset), currentSunElevFactor(activePreset));
        }
        if (trafficSystem) {
          trafficSystem.update(stepDt, crowdSystem, curRain, curNightFactor > 0.35);
        }
        if (physicsGameplay) physicsGameplay.update(stepDt, cam.pos, false);
        if (spatialAudio && physicsGameplay) {
          spatialAudio.update(stepDt, simElapsedSec, cam.pos, cam.yaw, curRain, physicsGameplay, trafficSystem, trainSystem);
        }
        if (windField) windField.update(simElapsedSec, curRain);
      }
      printNaniteTelemetry();
    },
    advance_street_sim: (_w, payload: unknown) => {
      // Fast-forwards coupled Phase 3-4 pedestrian crowd + vehicle traffic + Rapier doors/props + spatial audio simulation
      const pl = payload as { steps?: number; dt?: number } | undefined;
      const rawSteps = Math.max(0, Math.round(pl?.steps ?? 0));
      const rawDt = pl?.dt ?? 1 / 30;
      const totalSec = rawSteps * rawDt;
      const steps = rawSteps > 50 ? 50 : rawSteps;
      const stepDt = steps > 0 ? Math.min(0.2, totalSec / steps) : rawDt;
      const sssNits = currentSssNits(activePreset);
      const sunElevF = currentSunElevFactor(activePreset);
      const nightMode = curNightFactor > 0.35;
      for (let s = 0; s < steps; s++) {
        simElapsedSec += stepDt;
        if (livingCity) livingCity.update(stepDt, nightMode);
        if (crowdSystem) crowdSystem.update(stepDt, cam.pos, curRain, sssNits, sunElevF);
        if (trafficSystem) trafficSystem.update(stepDt, crowdSystem, curRain, nightMode);
      }
      if (trainSystem) trainSystem.update(simElapsedSec + trainTimeOffset);
      if (physicsGameplay) physicsGameplay.update(stepDt, cam.pos, !cam.fly && !cam.flyIn);
      if (spatialAudio && physicsGameplay) {
        spatialAudio.update(stepDt, simElapsedSec, cam.pos, cam.yaw, curRain, physicsGameplay, trafficSystem, trainSystem, true);
      }
      if (windField) windField.update(simElapsedSec, curRain);
    },
    set_mood_blend: (w, payload: unknown) => {
      const pl = payload as { from?: Mood; to?: Mood; t?: number } | undefined;
      if (!pl?.from || !pl?.to || typeof pl.t !== "number") return;
      if (!(pl.from in MOODS) || !(pl.to in MOODS)) return;
      weatherLocked = false;
      blendMood(pl.from, pl.to, pl.t, w.camera);
      syncCrowdAndTrafficZeroDt();
    },
    set_weather: (_w, payload: unknown) => {
      const pl = payload as { wetness?: number; rain?: number; cloudCover?: number; wind?: [number, number] } | undefined;
      if (!pl) return;
      if (typeof pl.wetness === "number") {
        weatherLocked = true;
        curWet = Math.max(0, Math.min(1, pl.wetness));
        scene.wetness = curWet;
      }
      if (typeof pl.rain === "number") {
        weatherLocked = true;
        curRain = Math.max(0, Math.min(1, pl.rain));
        scene.rain = curRain;
      }
      if (typeof pl.cloudCover === "number") {
        if (pl.cloudCover <= 0.001) {
          sky.clouds = null;
        } else {
          sky.setClouds(Math.max(0, Math.min(1, pl.cloudCover)), {
            altitude: 1350,
            thickness: 1350,
            density: 0.058,
            wind: pl.wind ?? [22, 34],
            silverLining: activePreset.cloudSilver,
            nightGlow: activePreset.cloudNightGlow,
          });
        }
      }
      if (windField) windField.update(simElapsedSec, curRain);
      syncCrowdAndTrafficZeroDt();
    },
    set_train_offset: (_w, payload: unknown) => {
      const pl = payload as { offset?: number } | undefined;
      if (typeof pl?.offset === "number") trainTimeOffset = pl.offset;
    },
    logNaniteStats: () => printNaniteTelemetry(),
    golden: (w) => { cam.flyIn = false; rainOverride = null; weatherLocked = false; applyMood("golden", w.camera); },
    day: (w) => { cam.flyIn = false; rainOverride = null; weatherLocked = false; applyMood("day", w.camera); },
    dusk: (w) => { cam.flyIn = false; rainOverride = null; weatherLocked = false; applyMood("dusk", w.camera); },
    night: (w) => { cam.flyIn = false; rainOverride = null; weatherLocked = false; applyMood("night", w.camera); },
    cycleMood: (w) => {
      cam.flyIn = false;
      rainOverride = null;
      weatherLocked = false;
      const order: Mood[] = ["golden", "day", "dusk", "night"];
      applyMood(order[(order.indexOf(mood) + 1) % order.length], w.camera);
    },
    toggleRain: () => {
      weatherLocked = false;
      const targetNow = rainOverride === null ? activePreset.rainTarget > 0.1 : rainOverride;
      rainOverride = !targetNow;
      console.log(`WalkRT · rain=${rainOverride ? "ON" : "OFF"}`);
    },
    nextView: (w) => {
      cam.tour = false;
      cam.flyIn = false;
      physicsGameplay?.setRideVehicle(null);
      cam.viewIdx = (cam.viewIdx + 1) % HERO_VIEWS.length;
      const v = HERO_VIEWS[cam.viewIdx];
      setView(v, w.camera);
      updateLightIntensities(activePreset, mood === "day" && !blendActive ? 0 : 1, cam.pos);
      if (naniteDag) naniteDag.flushImmediate(w.camera);
      if (worldPartition) worldPartition.flushImmediate(w.camera, curNightFactor > 0.35, naniteDag?.residentMB ?? 0);
      console.log(`WalkRT · View ${cam.viewIdx + 1}/${HERO_VIEWS.length}: ${v.name}`);
      printNaniteTelemetry();
    },
    toggleFlyIn: (w) => {
      cam.flyIn = !cam.flyIn;
      cam.tour = false;
      physicsGameplay?.setRideVehicle(null);
      if (cam.flyIn) {
        cam.flyInT = 0;
        trainTimeOffset = -simElapsedSec - FLYIN_RAIL_CROSS_SEC;
        if (trainSystem) trainSystem.update(simElapsedSec + trainTimeOffset);
        const pose = sampleFlyInPose(0);
        setView({ name: "FlyIn", pos: pose.pos, target: pose.target, fov: pose.fov, fly: true }, w.camera);
        blendMood(pose.mood.from, pose.mood.to, pose.mood.t, w.camera);
        if (naniteDag) naniteDag.flushImmediate(w.camera);
        if (worldPartition) worldPartition.flushImmediate(w.camera, curNightFactor > 0.35, naniteDag?.residentMB ?? 0);
        console.log("WalkRT · Unbroken 294m → 1.66m Continuous Fly-In Tour STARTED (Nanite + 58.98 km² World Partition active)");
        printNaniteTelemetry();
      } else {
        cam.fly = false;
        console.log("WalkRT · Continuous Fly-In Tour STOPPED (Walking mode)");
      }
    },
    toggleTour: () => {
      cam.tour = !cam.tour;
      cam.flyIn = false;
      cam.fly = false;
      physicsGameplay?.setRideVehicle(null);
      cam.tourT = 0;
      console.log(`WalkRT · Street Guided Stroll ${cam.tour ? "ON" : "OFF"}`);
    },
    toggleFly: () => {
      cam.fly = !cam.fly;
      cam.tour = false;
      cam.flyIn = false;
      physicsGameplay?.setRideVehicle(null);
      console.log(`WalkRT · Camera mode=${cam.fly ? "Free-Fly" : "Walking (1.66 m eye)"}`);
    },
    interactDoor: () => {
      if (!physicsGameplay) return;
      const d = physicsGameplay.interactNearestDoor(cam.pos);
      if (d) {
        console.log(`WalkRT · Sliding Storefront Door [${d.label}]: ${d.targetOpen > 0.5 ? "OPENING" : "CLOSING"}`);
      } else {
        console.log("WalkRT · Move within 3.6 m of a ground-floor shop door (Cafe, Bookstore, Gallery, Ramen) to slide open/close");
      }
    },
    toggleRideVehicle: (w) => {
      if (!physicsGameplay) return;
      cam.flyIn = false;
      cam.tour = false;
      const boarded = physicsGameplay.cycleRideVehicle(trafficSystem, cam.pos);
      rideLookYaw = 0;
      rideLookPitch = 0;
      if (boarded) {
        cam.fly = false;
        w.camera.fov = 52;
        const pose = physicsGameplay.applyRideCamera(trafficSystem, w.camera, 0, 0);
        if (pose) cam.pos = [...pose.pos];
        console.log(`WalkRT · Boarded vehicle ${boarded.id} (${boarded.kind}) — press B to cycle vehicles or unboard`);
      } else {
        w.camera.fov = 47;
        aimCamera(w.camera);
        console.log("WalkRT · Unboarded vehicle — back to 1.66 m street walking");
      }
    },
    toggleDenoiser: () => setDenoiser(!metalfx),
  },
  pointer: "look",
  setup(ctx) {
    return buildScene(ctx.roomId || "walk-golden");
  },
  frame(f: FrameContext<Record<string, never>>) {
    const dt = f.dt;
    if (dt <= 0 && !f.snap) return;
    simElapsedSec += Math.max(0, dt);

    // 1. Unbroken 300m -> 1.66m Continuous Fly-In Camera & Synchronized Atmosphere
    let bobY = 0;
    if (cam.flyIn) {
      cam.flyInT += dt;
      const u = Math.min(1, cam.flyInT / FLYIN_DURATION);
      const pose = sampleFlyInPose(u);
      setView({ name: "FlyIn", pos: pose.pos, target: pose.target, fov: pose.fov, fly: true }, f.camera);
      blendMood(pose.mood.from, pose.mood.to, pose.mood.t, f.camera);
      if (simElapsedSec - lastNaniteLogSec >= 2.0) {
        lastNaniteLogSec = simElapsedSec;
        printNaniteTelemetry();
      }
      if (cam.flyInT >= FLYIN_DURATION) {
        // Seamlessly hand over control at 1.66 m street level into interactive walking!
        cam.flyIn = false;
        cam.fly = false;
        blendActive = false;
        mood = "night";
        console.log("WalkRT · Arrived at Aoyama-Koji 1.66 m eye level — interactive walking active!");
        printNaniteTelemetry();
      }
    } else if (cam.tour) {
      cam.tourT += dt;
      const st = sampleStroll(cam.tourT);
      const gh = groundHeightAt(st.x, st.z);
      cam.eyeY += (gh + 1.66 - cam.eyeY) * Math.min(1, dt * 8);
      cam.pos = [st.x, cam.eyeY, st.z];
      cam.yaw = st.yaw;
      cam.pitch = st.pitch;
      bobY = Math.sin(cam.tourT * 6.2) * 0.015;
      aimCamera(f.camera, bobY);
    } else if (physicsGameplay?.isRidingVehicle) {
      const inp = f.input;
      rideLookYaw += inp.look.dx;
      rideLookPitch = Math.max(-0.75, Math.min(0.65, rideLookPitch - inp.look.dy));
    } else {
      const inp = f.input;
      cam.yaw += inp.look.dx;
      cam.pitch = Math.max(-1.42, Math.min(1.42, cam.pitch - inp.look.dy));

      const mv = inp.move;
      const moving = Math.hypot(mv.x, mv.y) > 0.01;
      if (cam.fly) {
        if (inp.wheel) cam.flySpeed = Math.max(2, Math.min(320, cam.flySpeed * Math.pow(1.3, inp.wheel)));
        const speed = cam.flySpeed * (inp.down("Shift") ? 4 : 1) * dt;
        const fx = Math.cos(cam.yaw) * Math.cos(cam.pitch);
        const fy = Math.sin(cam.pitch);
        const fz = Math.sin(cam.yaw) * Math.cos(cam.pitch);
        const rx = -Math.sin(cam.yaw);
        const rz = Math.cos(cam.yaw);
        const up = (inp.down("Space") ? 1 : 0) - (inp.down("Q") || inp.down("ControlLeft") ? 1 : 0);
        cam.pos = [
          cam.pos[0] + (fx * mv.y + rx * mv.x) * speed,
          Math.max(0.5, cam.pos[1] + (fy * mv.y + up) * speed),
          cam.pos[2] + (fz * mv.y + rz * mv.x) * speed,
        ];
        cam.eyeY = cam.pos[1];
      } else {
        const jog = inp.down("Shift");
        const speed = (jog ? 4.2 : 1.8) * dt;
        const fx = Math.cos(cam.yaw);
        const fz = Math.sin(cam.yaw);
        const rx = -Math.sin(cam.yaw);
        const rz = Math.cos(cam.yaw);
        const nx = cam.pos[0] + (fx * mv.y + rx * mv.x) * speed;
        const nz = cam.pos[2] + (fz * mv.y + rz * mv.x) * speed;
        const [cx, cz] = physicsGameplay
          ? physicsGameplay.resolvePlayerWalk(cam.pos[0], cam.pos[2], nx, nz)
          : clampWalkPos(nx, nz);
        const stepDist = Math.hypot(cx - cam.pos[0], cz - cam.pos[2]);
        const targetEye = groundHeightAt(cx, cz) + 1.66;
        cam.eyeY += (targetEye - cam.eyeY) * Math.min(1, dt * 10);
        cam.pos = [cx, cam.eyeY, cz];

        if (moving && stepDist > 1e-4) {
          cam.stridePhase += stepDist * (jog ? 2.8 : 3.7);
          cam.bobAmp += (1 - cam.bobAmp) * Math.min(1, dt * 8);
        } else {
          cam.bobAmp *= Math.max(0, 1 - dt * 10);
        }
        bobY = Math.sin(cam.stridePhase * 2) * (jog ? 0.028 : 0.016) * cam.bobAmp;
      }
      aimCamera(f.camera, bobY);
    }

    // 2. Weather ramp (when not driven externally by blendMood or explicit set_weather lock)
    const preset = activePreset;
    if (!blendActive && !weatherLocked) {
      const targetWet = rainOverride === null ? preset.wetTarget : rainOverride ? 0.95 : 0.0;
      const targetRain = rainOverride === null ? preset.rainTarget : rainOverride ? 0.45 : 0.0;
      const rate = Math.min(1, dt * 0.7);
      curWet += (targetWet - curWet) * rate;
      curRain += (targetRain - curRain) * rate;
      if (Math.abs(curWet - targetWet) < 1e-4) curWet = targetWet;
      if (Math.abs(curRain - targetRain) < 1e-4) curRain = targetRain;
      if (Math.abs(scene.wetness - curWet) > 5e-4) scene.wetness = curWet;
      if (Math.abs(scene.rain - curRain) > 5e-4) scene.rain = curRain;
    }

    // 3. Live animated trains + Shuto traffic + 348-agent crowd + 4-wheel street traffic + Rapier doors/props + Spatial Audio + Wind
    const nightMode = curNightFactor > 0.35;
    if (trainSystem) {
      trainSystem.update(simElapsedSec + trainTimeOffset);
    }
    if (livingCity) {
      livingCity.update(dt, nightMode);
    }
    if (crowdSystem) {
      crowdSystem.update(dt, cam.pos, curRain, currentSssNits(preset), currentSunElevFactor(preset));
    }
    if (trafficSystem) {
      trafficSystem.update(dt, crowdSystem, curRain, nightMode);
    }
    if (physicsGameplay?.isRidingVehicle) {
      const pose = physicsGameplay.applyRideCamera(trafficSystem, f.camera, rideLookYaw, rideLookPitch);
      if (pose) {
        cam.pos = [...pose.pos];
        cam.eyeY = pose.pos[1];
      }
    }
    if (physicsGameplay) {
      physicsGameplay.update(dt, cam.pos, !cam.fly && !cam.flyIn && !physicsGameplay.isRidingVehicle);
    }
    if (spatialAudio && physicsGameplay) {
      const activeYaw = physicsGameplay.isRidingVehicle ? cam.yaw + rideLookYaw : cam.yaw;
      spatialAudio.update(dt, simElapsedSec, cam.pos, activeYaw, curRain, physicsGameplay, trafficSystem, trainSystem);
    }
    if (windField) {
      windField.update(f.time, curRain);
    }

    // 4. Evaluate Nanite Cluster-DAG + 58.98 km² World Partition cuts & bounded memory budget
    if (naniteDag) {
      naniteDag.update(f.camera, dt);
    }
    if (worldPartition) {
      worldPartition.update(f.camera, dt, nightMode, naniteDag?.residentMB ?? 0);
    }
    updateLightIntensities(preset, mood === "day" && !blendActive ? 0 : 1, cam.pos);

    // 5. Subtle lantern shimmer at dusk/night
    if (curNightFactor > 0.25 && f.time > 0.001) {
      const pulse = 1 + 0.02 * Math.sin(f.time * 2.1) + 0.01 * Math.sin(f.time * 6.3);
      const nextLantern = preset.signNits * 0.94 * pulse;
      if (Math.abs(mats.atlasLanternWarm.emissiveIntensity - nextLantern) > 0.008 * Math.max(1, preset.signNits)) {
        mats.atlasLanternWarm.emissiveIntensity = nextLantern;
      }
    }
  },
});
