// WalkRT — Unified Walkable Tokyo City (ThreeRT real-time hardware path tracer)
//
// ONE continuous 3D Tokyo world uniting 4 scales simultaneously:
//   1. Aoyama-Koji Walkable Shopping Street (1.65 m eye level: wet asphalt, storefronts, Meshy PBR props, rigged commuters)
//   2. Shitamachi Residential Rooftop Quarter (19 m: kawara tile roofs, rooftop gardens, laundry racks, tripod water tank, power lines)
//   3. Multi-Level Japanese Railway Viaduct Junction (46 m: 6 ground tracks, blue steel viaduct, station canopies, animated bullet trains)
//   4. Vast Backlit Tokyo Skyline & Sweeping Curved Shuto Expressway Interchange (290 m aerial to 2.2+ km horizon)
//
// Controls (click viewport to capture mouse; Esc to release):
//   W A S D   Walk (1.8 m/s stroll; Shift to jog 4.2 m/s; auto curb step-up & wall collision)
//   Mouse     Look around
//   1 / 2 / 3 / 4   Golden Hour / Daylight / Blue-Hour Dusk / Rainy Night (T cycles)
//   R         Toggle Rain & Wet Puddles (smooth real-time wetness ramp)
//   V         Cycle curated Hero Viewpoints across all 4 unified city zones
//   G         Toggle Guided Walking Tour
//   F         Toggle Walking vs Free-Fly camera (Space/E up, C/Q down)
//   M         Toggle MetalFX / ThreeRT Built-in Denoiser
//   B         Toggle Meshy 7.5 vs Procedural street hero assets (A/B comparison)

import {
  Color,
  DirectionalLight,
  ExponentialHeightFog,
  GLTFModel,
  Group,
  PerspectiveCamera,
  PointLight,
  RainCurtain,
  Scene,
  SkyAtmosphere,
  SpotLight,
  rendering,
} from "@threert/scene";
import { defineGame, type FrameContext } from "@threert/gameplay";
import { MaterialBatcher, makeRng, type V3 } from "./builder.ts";
import { createStreetMaterials, type StreetMaterials } from "./materials.ts";
import { buildAlleyWalls, buildHeroBuilding, buildStreetscape, buildUrbanBackdrop, roadCrownY, type BuildingSpec } from "./buildings.ts";
import { buildShitamachiQuarter } from "./shitamachi.ts";
import { buildRailwayJunction, type RailwayTrainSystem } from "./railway.ts";
import { buildShinjukuSkyline } from "./skyline.ts";
import { buildSplineExpressway, LivingTokyoSystem } from "./living.ts";
import {
  addAnchoredPad,
  addBicycle,
  addBollards,
  addCafeTableSet,
  addCrossingSignal,
  addCurbWeeds,
  addFallenLeaves,
  addLanternGarland,
  addMenuEasel,
  addPedestrianLamp,
  addProcHydrant,
  addProcPlanter,
  addProcPostbox,
  addProcScooter,
  addStreetTree,
  addVendingMachine,
} from "./props.ts";

type Mood = "golden" | "day" | "dusk" | "night";

interface MoodPreset {
  sunElev: number;
  sunAzim: number;
  sunLux: number;
  sunColor: number;
  ev: number;
  mieScale: number;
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
    wetTarget: 0.08,
    rainTarget: 0.0,
    fogDensity: 0.00044,
    fogFalloff: 0.0024,
    fogColor: [0.80, 0.82, 0.84],
    fogVol: false,
    signNits: 72,
    interiorNits: 195,
    lampNits: 460,
    lightScale: 1.25,
    facadeWinPower: 0.72,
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
    wetTarget: 0.0,
    rainTarget: 0.0,
    fogDensity: 0.00024,
    fogFalloff: 0.004,
    fogColor: [0.70, 0.78, 0.90],
    fogVol: false,
    signNits: 18,
    interiorNits: 220,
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
    sunLux: 28000,
    sunColor: 0xff9a5a,
    ev: 6.6,
    mieScale: 9.0,
    wetTarget: 0.92,
    rainTarget: 0.12,
    fogDensity: 0.0018,
    fogFalloff: 0.012,
    fogColor: [0.10, 0.12, 0.22],
    fogVol: true,
    signNits: 95,
    interiorNits: 75,
    lampNits: 360,
    lightScale: 1.45,
    facadeWinPower: 1.35,
    leafBacklit: 0,
    canvasBacklit: 0,
    winDayNits: 0,
    winNightNits: 42,
  },
  night: {
    sunElev: -32,
    sunAzim: 0,
    sunLux: 0,
    sunColor: 0x99b2dd,
    ev: 4.3,
    mieScale: 9.0,
    wetTarget: 1.0,
    rainTarget: 0.55,
    fogDensity: 0.0028,
    fogFalloff: 0.018,
    fogColor: [0.018, 0.024, 0.045],
    fogVol: true,
    signNits: 72,
    interiorNits: 42,
    lampNits: 290,
    lightScale: 1.7,
    facadeWinPower: 1.45,
    leafBacklit: 0,
    canvasBacklit: 0,
    winDayNits: 0,
    winNightNits: 52,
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
  { name: "Aoyama-Koji Shopping Street (1.65 m)", pos: [-1.1, 1.65, -24.5], target: [0.2, 3.0, 12.0], fov: 48, fly: false },
  { name: "Shitamachi Rooftops & Tripod Tank (19 m)", pos: [74.0, 19.6, 8.0], target: [148.0, 13.5, 42.0], fov: 34, fly: true },
  { name: "Multi-Level Railway Viaduct & Bullet Trains (55 m)", pos: [96.0, 56.0, 10.0], target: [182.0, 8.5, 56.0], fov: 34, fly: true },
  { name: "Backlit Tokyo Skyline & Shuto Expressway (275 m)", pos: [-195.0, 275.0, -215.0], target: [440.0, 76.0, 440.0], fov: 31, fly: true },
  { name: "Lantern Alley (Yokocho)", pos: [2.2, 1.65, 6.7], target: [18.0, 2.5, 6.7], fov: 48, fly: false },
];

const BUILDINGS: BuildingSpec[] = [
  // West Side (x = -6.1, facing +X)
  {
    id: "w_bakery", side: "west", z0: -40, z1: -27.2, depth: 11, floors: 4, floorH: 3.15,
    facade: "brickWarm", trim: "concrete", fascia: "f_bakery", blade: "b_bakery", bladeY: 5.0,
    interior: "int_bakery", canopy: "awning_navy", balconies: true,
    shopLightColor: 0xffd59e, shopLightIntensity: 380,
  },
  {
    id: "w_cafe", side: "west", z0: -27, z1: -13.2, depth: 10.5, floors: 3, floorH: 3.25,
    facade: "brickDark", trim: "darkWood", fascia: "f_cafe", blade: "b_cafe", bladeY: 4.8,
    interior: "int_cafe", canopy: "awning_ochre", balconies: true,
    shopLightColor: 0xffc680, shopLightIntensity: 440,
  },
  {
    id: "w_books", side: "west", z0: -13, z1: -1.2, depth: 10, floors: 3, floorH: 3.1,
    facade: "tileCream", trim: "cedar", fascia: "f_books", blade: "b_books", bladeY: 5.2,
    interior: "int_books", canopy: "eaves_tile", koshi: true, pitchedRoof: true,
    shopLightColor: 0xffd28f, shopLightIntensity: 360, poster: "poster_jazz",
  },
  {
    id: "w_gallery", side: "west", z0: -1, z1: 12.2, depth: 12, floors: 5, floorH: 3.45,
    facade: "concreteArch", trim: "concrete", fascia: "f_gallery", blade: "b_gallery", bladeY: 7.4,
    interior: "int_gallery", canopy: "flat_dark", balconies: false,
    shopLightColor: 0xf4f1ea, shopLightIntensity: 420, poster: "poster_art",
  },
  {
    id: "w_vinyl", side: "west", z0: 12.4, z1: 25.8, depth: 11, floors: 4, floorH: 3.3,
    facade: "tileSlate", trim: "darkWood", fascia: "f_vinyl", blade: "b_vinyl", bladeY: 5.5,
    interior: "int_vinyl", canopy: "awning_burgundy", balconies: true,
    shopLightColor: 0xffbc68, shopLightIntensity: 390,
  },
  {
    id: "w_mart", side: "west", z0: 26, z1: 40, depth: 11.5, floors: 4, floorH: 3.1,
    facade: "plasterBeige", trim: "concrete", fascia: "f_mart",
    interior: "int_bakery", canopy: "flat_dark", balconies: true,
    shopLightColor: 0xecf6ff, shopLightIntensity: 480,
  },

  // East Side (x = +6.1, facing -X; split cleanly by Lantern Alley at z = 3.8..9.6)
  {
    id: "e_bar", side: "east", z0: -40, z1: -26.2, depth: 11, floors: 4, floorH: 3.35,
    facade: "claddingDark", trim: "concrete", fascia: "f_bar", blade: "b_bar", bladeY: 5.8,
    interior: "int_vinyl", canopy: "flat_dark", balconies: true,
    shopLightColor: 0xffbe73, shopLightIntensity: 340, poster: "poster_jazz",
  },
  {
    id: "e_florist", side: "east", z0: -26, z1: -13.2, depth: 10.5, floors: 3, floorH: 3.15,
    facade: "brickWhite", trim: "cedar", fascia: "f_florist", blade: "b_florist", bladeY: 4.9,
    interior: "int_gallery", canopy: "awning_forest", balconies: true,
    shopLightColor: 0xfff0d6, shopLightIntensity: 380,
  },
  {
    id: "e_ramen", side: "east", z0: -13, z1: -3.4, depth: 10, floors: 3, floorH: 3.05,
    facade: "stuccoWhite", trim: "darkWood", fascia: "f_ramen", blade: "b_ramen", bladeY: 4.7,
    interior: "int_ramen", canopy: "eaves_tile", noren: "n_ramen", koshi: true, pitchedRoof: true,
    shopLightColor: 0xffb35e, shopLightIntensity: 460,
  },
  {
    id: "e_wagashi", side: "east", z0: -3.2, z1: 3.7, depth: 8.5, floors: 2, floorH: 3.0,
    facade: "stuccoWhite", trim: "cedar", fascia: "f_wagashi", blade: "b_wagashi", bladeY: 4.4,
    interior: "int_cafe", canopy: "eaves_tile", noren: "n_tea", pitchedRoof: true,
    shopLightColor: 0xffcf88, shopLightIntensity: 370,
  },
  // --- East Lantern Alley Opening: z = 3.8 .. 9.6 ---
  {
    id: "e_izakaya", side: "east", z0: 9.7, z1: 23.8, depth: 10, floors: 3, floorH: 3.1,
    facade: "brickWarm", trim: "darkWood", fascia: "f_izakaya", blade: "b_izakaya", bladeY: 5.0,
    interior: "int_ramen", canopy: "eaves_tile", noren: "n_sake", koshi: true, pitchedRoof: true,
    shopLightColor: 0xffb15c, shopLightIntensity: 470,
  },
  {
    id: "e_tailor", side: "east", z0: 24, z1: 40, depth: 11.5, floors: 4, floorH: 3.25,
    facade: "tileCream", trim: "concrete", fascia: "f_tailor",
    interior: "int_books", canopy: "awning_burgundy", balconies: true,
    shopLightColor: 0xffd7a0, shopLightIntensity: 360, poster: "poster_art",
  },
];

// ---------------------------------------------------------------- runtime state
let scene: Scene;
let sun: DirectionalLight;
let sky: SkyAtmosphere;
let fog: ExponentialHeightFog;
let rainCurtain: RainCurtain;
let mats: StreetMaterials;
let lightsGroup: Group;
let facadeGroup: Group;
let meshyPropsGroup: Group;
let procPropsGroup: Group;
let useMeshy = true;
let mood: Mood = "golden";
let activePreset: MoodPreset = MOODS.golden;
let blendActive = false;
let curNightFactor = 0;
let trainTimeOffset = 0;
let metalfx = false;
let rainOverride: boolean | null = null;
let curWet = 0.08;
let curRain = 0.0;
let livingCity: LivingTokyoSystem | null = null;
let trainSystem: RailwayTrainSystem | null = null;

const cam = {
  pos: [...HERO_VIEWS[0].pos] as V3,
  yaw: 0,
  pitch: 0,
  fly: false,
  tour: false,
  tourT: 0,
  viewIdx: 0,
  stridePhase: 0,
  bobAmp: 0,
  eyeY: 1.65,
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
  if (Math.abs(x) < 2.35) return roadCrownY(x);
  if (Math.abs(x) < 2.75) return -0.01;
  if (Math.abs(z) < 2.4 && Math.abs(x) < 2.97) return 0.04;
  return 0.15;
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

function setMeshyMode(on: boolean) {
  useMeshy = on;
  meshyPropsGroup.visible = on;
  procPropsGroup.visible = !on;
  meshyPropsGroup.position.y = on ? 0 : -500;
  procPropsGroup.position.y = on ? -500 : 0;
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
  mats.atlasLanternWarm.emissiveIntensity = p.signNits * 0.95;
  mats.atlasLanternRed.emissiveIntensity = p.signNits * 0.88;
  mats.atlasVendingLit.emissiveIntensity = Math.min(34, p.signNits * 0.35);
  mats.atlasInteriorLit.emissiveIntensity = p.interiorNits;
  mats.cafePendant.emissiveIntensity = p.interiorNits * 2.1;
  mats.warmBulb.emissiveIntensity = p.interiorNits * 2.4;
  mats.streetLampGlobe.emissiveIntensity = p.lampNits;
  facadeGroup.power = p.facadeWinPower;

  for (const child of lightsGroup.children) {
    if (child instanceof PointLight || child instanceof SpotLight) {
      const base = (child.userData.baseIntensity as number | undefined) ?? child.intensity;
      const grp = child.userData.group as string | undefined;
      const isNightFixture = grp === "lamp" || grp === "lantern" || grp === "sign";
      child.intensity = base * p.lightScale * (isNightFixture ? nightLampFactor : 1);
    }
  }

  if (snapWeather) {
    curWet = rainOverride === null ? p.wetTarget : rainOverride ? 1.0 : 0.0;
    curRain = rainOverride === null ? p.rainTarget : rainOverride ? 0.65 : 0.0;
    scene.wetness = curWet;
    scene.rain = curRain;
    rainCurtain.visible = curRain > 0.002;
  }
}

function applyMood(next: Mood, camera: PerspectiveCamera, snapWeather = false) {
  blendActive = false;
  mood = next;
  curNightFactor = next === "dusk" || next === "night" ? 1 : 0;
  const p = MOODS[mood];
  applyPresetState(
    p,
    mood === "day" ? 0 : 1,
    moodSkyLight(mood),
    p.fogVol ? 0.55 : 0,
    camera,
    snapWeather,
  );
  console.log(`WalkRT · mood=${mood} · 1 Golden / 2 Day / 3 Dusk / 4 Night · V Cycle 4 Unified Views · F Fly`);
}

function blendMood(from: Mood, to: Mood, rawT: number, camera: PerspectiveCamera) {
  const t = Math.max(0, Math.min(1, rawT));
  const a = MOODS[from];
  const b = MOODS[to];
  blendActive = true;
  mood = t < 0.5 ? from : to;

  // Physically matched exposure & sun curves so mid-sunset and blue-hour twilight stay crisp & balanced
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

  // Keep Mie haze & fog crisp during continuous golden→dusk sweeps (prevents orange soup on elevated views)
  const effectiveMieB = to === "dusk" ? Math.min(b.mieScale, 5.2) : b.mieScale;
  const effectiveFogB = to === "dusk" ? Math.min(b.fogDensity, 0.00085) : b.fogDensity;

  const p: MoodPreset = {
    sunElev,
    sunAzim: lerp(a.sunAzim, b.sunAzim, t),
    sunLux,
    sunColor: lerpHex(a.sunColor, b.sunColor, t),
    ev: lerp(a.ev, b.ev, tEv),
    mieScale: lerp(a.mieScale, effectiveMieB, s),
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

  // Lift twilight blue-hour ambient sky glow smoothly so viaduct/rooftops keep cool blue fill as sun sets
  const blueHourGlow = duskToNight ? lerp(0.14, 0.09, s) : goldenToDusk ? lerp(0.045, 0.14, s) : 0.045;
  sky.glowIntensity = blueHourGlow;
  sky.horizonGlowIntensity = duskToNight ? lerp(0.32, 0.12, s) : goldenToDusk ? lerp(0.24, 0.32, s) : 0.24;

  curNightFactor = lerp(
    from === "dusk" || from === "night" ? 1 : 0,
    to === "dusk" || to === "night" ? 1 : 0,
    s,
  );
  const nightLampFactor = lerp(from === "day" ? 0 : 1, to === "day" ? 0 : 1, Math.min(1, t * 1.4));
  const skyLightIntensity = lerp(moodSkyLight(from), moodSkyLight(to), s);
  // Only enable volumetric scattering after direct sun drops below twilight threshold (avoids 1-spp sun-ray banding)
  const volScattering = duskToNight && t > 0.35 ? lerp(0, 0.48, (t - 0.35) / 0.65) : 0;
  applyPresetState(p, nightLampFactor, skyLightIntensity, volScattering, camera, true);
}

function aimCamera(camera: PerspectiveCamera, bobY = 0) {
  camera.position.set(cam.pos[0], cam.pos[1] + bobY, cam.pos[2]);
  const c = Math.cos(cam.pitch);
  camera.lookAt(
    cam.pos[0] + Math.cos(cam.yaw) * c * 10,
    cam.pos[1] + bobY + Math.sin(cam.pitch) * 10,
    cam.pos[2] + Math.sin(cam.yaw) * c * 10,
  );
}

/** Places scanned Poly Haven CC0 street-level props & Meshy 7.5 hero props grounded on Aoyama-Koji. */
function placeStreetProps(parent: Group, padBatch: MaterialBatcher, M: StreetMaterials) {
  const SH = 0.15;
  const put = (file: string, x: number, y: number, z: number, rotY = 0, scale = 1) => {
    const m = new GLTFModel(`assets/polyhaven/models/${file}`);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    if (scale !== 1) m.scale.set(scale, scale, scale);
    parent.add(m);
  };

  // Botanical florist greenery spilling onto the East sidewalk
  put("potted_plant_02_1k.glb", 5.25, SH, -22.2, 0.4, 1.15);
  put("potted_plant_04_1k.glb", 5.42, SH, -20.8, 1.8, 1.1);
  put("fern_02_1k.glb", 5.15, SH, -19.2, 0.7, 1.2);
  put("potted_plant_02_1k.glb", 5.38, SH, -17.1, 2.3, 1.05);
  put("fern_02_1k.glb", 5.2, SH, -15.4, 1.1, 1.15);
  put("potted_plant_04_1k.glb", 5.4, SH, -14.3, 0.2, 1.1);

  // Potted plants framing storefronts & Alley entrance
  put("potted_plant_02_1k.glb", -5.35, SH, -26.2, 0.9, 1.1);
  put("potted_plant_04_1k.glb", -5.35, SH, -14.1, 2.1, 1.05);
  put("fern_02_1k.glb", -5.35, SH, -11.9, 0.3, 1.0);
  put("potted_plant_02_1k.glb", 5.35, SH, 3.0, 1.4, 1.15);
  put("potted_plant_04_1k.glb", 5.35, SH, 10.5, 0.6, 1.15);
  put("fern_02_1k.glb", 14.2, SH, 4.35, 0.5, 1.0);
  put("potted_plant_02_1k.glb", 17.8, SH, 9.05, 2.4, 1.0);

  const yH1 = addAnchoredPad(padBatch, M, -3.22, SH, -13.2, 0.28, 0.20, true);
  const yH2 = addAnchoredPad(padBatch, M, 3.22, SH, 18.2, 0.28, 0.20, true);

  const yU1 = addAnchoredPad(padBatch, M, -3.35, SH, 12.2, 0.42, 0.34, false);
  put("utility_box_01_1k.glb", -3.35, yU1 - 0.025, 12.2, Math.PI * 0.5, 0.95);
  const yU2 = addAnchoredPad(padBatch, M, 3.35, SH, -26.2, 0.42, 0.34, false);
  put("utility_box_02_1k.glb", 3.35, yU2 - 0.025, -26.2, -Math.PI * 0.5, 0.95);

  put("metal_trash_can_1k.glb", -5.45, SH, -27.4, 0.2, 0.95);
  put("metal_trash_can_1k.glb", 5.45, SH, 23.6, -0.3, 0.95);
  put("plastic_crate_01_1k.glb", 13.8, SH, 9.05, 0.15, 1.0);
  put("plastic_crate_02_1k.glb", 14.5, SH, 9.1, -0.25, 1.0);
  put("propane_tank_1k.glb", 16.4, SH, 9.15, 0.4, 1.0);
  put("cardboard_box_01_1k.glb", -5.5, SH, 25.5, 0.3, 0.9);

  // Wall-mounted AC outdoor units on steel L-brackets + refrigerant pipes
  const ironB = padBatch.get(M.castIronWeathered);
  const pipeB = padBatch.get(M.plasterTrim);
  const mountAC = (x: number, y: number, z: number, rotY: number, scale: number, wallDirX: number, wallDirZ: number) => {
    for (const off of [-0.26, 0.26]) {
      const bx = x + wallDirZ * off;
      const bz = z + wallDirX * off;
      ironB.box(bx - 0.025, y - 0.05, bz - 0.025, bx + 0.025, y + 0.01, bz + 0.025, 1);
      ironB.tube([[bx - wallDirX * 0.18, y - 0.32, bz - wallDirZ * 0.18], [bx + wallDirX * 0.16, y - 0.01, bz + wallDirZ * 0.16]], 0.016, 5);
    }
    const px = x - wallDirX * 0.14 + wallDirZ * 0.42;
    const pz = z - wallDirZ * 0.14 + wallDirX * 0.42;
    pipeB.tube([[x + wallDirZ * 0.32, y + 0.15, z + wallDirX * 0.32], [px, y + 0.12, pz], [px, y - 1.15, pz]], 0.022, 6);
    put("exterior_aircon_unit_1k.glb", x, y, z, rotY, scale);
  };
  mountAC(15.2, 3.85, 4.15, 0, 0.95, 0, 1);
  mountAC(21.0, 3.85, 4.15, 0, 0.95, 0, 1);
  mountAC(18.2, 3.85, 9.25, Math.PI, 0.95, 0, -1);
  mountAC(-5.9, 4.25, -26.5, Math.PI * 0.5, 0.9, 1, 0);
  mountAC(5.9, 4.25, -12.6, -Math.PI * 0.5, 0.9, -1, 0);
  mountAC(-5.9, 7.6, 13.2, Math.PI * 0.5, 0.9, 1, 0);

  put("security_camera_01_1k.glb", -5.9, 3.55, -1.2, Math.PI * 0.35, 0.85);
  put("security_camera_01_1k.glb", 5.9, 3.55, 3.5, -Math.PI * 0.65, 0.85);

  // Meshy 7.5 PBR hero props (with Procedural A/B toggle via B key)
  const putMeshy = (file: string, x: number, y: number, z: number, rotY: number, scale: number) => {
    const m = new GLTFModel(`meshy/${file}`);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    m.scale.set(scale, scale, scale);
    meshyPropsGroup.add(m);
  };
  const procBatch = new MaterialBatcher();

  putMeshy("hydrant_jp.glb", -3.22, yH1 + 0.952 * 0.43 - 0.008, -13.2, Math.PI * 0.5, 0.43);
  putMeshy("hydrant_jp.glb", 3.22, yH2 + 0.952 * 0.43 - 0.008, 18.2, -Math.PI * 0.5, 0.43);
  addProcHydrant(procBatch, M, -3.22, yH1, -13.2);
  addProcHydrant(procBatch, M, 3.22, yH2, 18.2);

  const yPostPad = addAnchoredPad(padBatch, M, 3.28, SH, -14.8, 0.34, 0.25, true);
  putMeshy("postbox_jp.glb", 3.28, yPostPad + 0.952 * 0.746 - 0.014, -14.8, -Math.PI * 0.5, 0.746);
  addProcPostbox(procBatch, M, 3.28, yPostPad, -14.8);

  const scX = 2.08, scZ = -8.8;
  putMeshy("scooter_cub.glb", scX, roadCrownY(scX) + 0.627 * 0.92 - 0.012, scZ, Math.PI * 0.5 + 0.14, 0.92);
  addProcScooter(procBatch, M, scX, roadCrownY(scX), scZ, Math.PI * 0.5 + 0.14);

  const bikeY = SH + 0.633 * 0.86 - 0.01;
  putMeshy("bicycle_jp.glb", -4.92, bikeY, -10.8, Math.PI * 0.48, 0.86);
  putMeshy("bicycle_jp.glb", 4.92, bikeY, -4.6, Math.PI * 0.53, 0.86);
  putMeshy("bicycle_jp.glb", 16.5, bikeY, 4.48, 0.08, 0.86);
  addBicycle(procBatch, M, -4.92, SH, -10.8, Math.PI * 0.48, 0);
  addBicycle(procBatch, M, 4.92, SH, -4.6, Math.PI * 0.53, 1);
  addBicycle(procBatch, M, 16.5, SH, 4.48, 0.08, 2);

  const hydScale = 0.54;
  const hydY = SH + 0.952 * hydScale - 0.008;
  putMeshy("hydrangea_pot.glb", 4.35, hydY, -19.6, 0.4, hydScale);
  putMeshy("hydrangea_pot.glb", -5.22, hydY, -14.2, 2.2, 0.44);
  addProcPlanter(procBatch, M, 4.35, SH, -19.6, 0.95, true);
  addProcPlanter(procBatch, M, -5.22, SH, -14.2, 0.82, true);

  const bisScale = 0.76;
  const bisY = SH + 0.724 * bisScale - 0.008;
  putMeshy("cafe_bistro_set.glb", -4.62, bisY, -19.4, Math.PI * 0.5, bisScale);
  putMeshy("cafe_bistro_set.glb", -4.75, bisY, -23.4, Math.PI * 0.5, bisScale);
  addCafeTableSet(procBatch, M, -4.62, SH, -19.4, Math.PI * 0.5);
  addCafeTableSet(procBatch, M, -4.75, SH, -23.4, Math.PI * 0.5);

  const oliScale = 0.70;
  const oliY = SH + 0.949 * oliScale - 0.008;
  const olives: [number, number, number, number][] = [
    [5.10, -16.8, 0.6, oliScale], [5.15, -11.4, 1.9, 0.64], [5.10, -5.8, 3.1, 0.68],
    [-5.18, -15.8, 1.1, 0.66], [-5.18, -7.8, 2.5, 0.64],
  ];
  for (const [ox, oz, ory, osc] of olives) {
    putMeshy("planter_olive.glb", ox, oliY, oz, ory, osc);
    addProcPlanter(procBatch, M, ox, SH, oz, 1.25, false);
  }
  procBatch.flushInto(procPropsGroup, "proc_hero");
}

function buildScene(room: string) {
  const requested = room.replace(/^walk-/, "").split("-")[0];
  mood = requested === "day" || requested === "dusk" || requested === "night" ? requested : "golden";

  scene = new Scene();
  mats = createStreetMaterials();

  // Unified Clean Tokyo Late-Afternoon Backlit Atmosphere:
  // Crisp pale blue-grey upper-left sky melting into creamy golden-white backlit haze (zero amber/sepia smog!)
  sun = new DirectionalLight(0xffe5c2, 96000);
  scene.add(sun);
  sky = new SkyAtmosphere({
    sun,
    dynamic: true,
    aerialPerspective: 1.55,
    cirrus: 0.42,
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
  rainCurtain.visible = false;
  scene.add(rainCurtain);

  lightsGroup = new Group();
  lightsGroup.name = "lights";
  scene.add(lightsGroup);

  const staticGroup = new Group();
  staticGroup.name = "tokyo_static";
  scene.add(staticGroup);

  facadeGroup = new Group();
  facadeGroup.name = "building_facades";
  scene.add(facadeGroup);

  const batch = new MaterialBatcher();

  // =========================================================================
  // ZONE 1 — Aoyama-Koji Walkable Shopping Street (1.65 m hero corridor)
  // =========================================================================
  buildStreetscape(batch, mats);
  const bRng = makeRng(4207);
  for (let i = 0; i < BUILDINGS.length; i++) {
    buildHeroBuilding(batch, staticGroup, lightsGroup, mats, BUILDINGS[i], Math.floor(bRng.next() * 100000));
  }
  buildAlleyWalls(batch, lightsGroup, mats);
  buildUrbanBackdrop(batch, mats);

  // =========================================================================
  // ZONE 2 — Japanese Shitamachi Residential Rooftop Quarter (19 m hero)
  // =========================================================================
  buildShitamachiQuarter(staticGroup, mats);

  // =========================================================================
  // ZONE 3 — Multi-Level Railway Viaduct Junction & Crossing Bullet Trains (46 m hero)
  // =========================================================================
  trainSystem = buildRailwayJunction(staticGroup, mats, true);

  // =========================================================================
  // ZONE 4 — Vast Backlit Tokyo Skyline & Sweeping Curved Shuto Expressway (290 m aerial)
  // =========================================================================
  buildShinjukuSkyline(batch, staticGroup, mats);
  const expresswayCurves = buildSplineExpressway(staticGroup, mats);
  livingCity = new LivingTokyoSystem(scene, mats, expresswayCurves, true);

  // Separate facade materials into `facadeGroup` so upper-floor windows respond to mood
  const facadeSet = new Set(mats.facadeMats);
  const allRoot = new Group();
  batch.flushInto(allRoot, "arch");
  for (const child of [...allRoot.children]) {
    const mat = (child as { material?: unknown }).material;
    if (mat && facadeSet.has(mat as (typeof mats.facadeMats)[number])) {
      facadeGroup.add(child);
    } else {
      staticGroup.add(child);
    }
  }

  // Street trees, lamps, signals, bollards, menus, vending, cables & lantern garlands (Zone 1)
  const propBatch = new MaterialBatcher();
  const SH = 0.15;
  addStreetTree(propBatch, mats, -3.55, SH, -31.5, 8.2, 101);
  addStreetTree(propBatch, mats, -3.55, SH, -15.2, 8.6, 155);
  addStreetTree(propBatch, mats, -3.55, SH, -5.8, 8.4, 202);
  addStreetTree(propBatch, mats, -3.55, SH, 19.8, 8.0, 303);
  addStreetTree(propBatch, mats, 3.55, SH, -20.5, 8.4, 404);
  addStreetTree(propBatch, mats, 3.55, SH, 16.5, 7.8, 505);
  addStreetTree(propBatch, mats, 3.55, SH, 32.5, 8.2, 606);

  addFallenLeaves(propBatch, mats, 7741);
  addCurbWeeds(propBatch, mats, [
    [-3.18, SH, -17.68], [-3.28, SH, -18.32], [-3.12, SH, -13.45], [-3.32, SH, -12.95],
    [-2.96, SH - 0.01, -16.8], [-2.96, SH - 0.01, -14.4], [-3.15, SH, -15.95],
    [3.12, SH, -15.1], [3.15, SH, -10.8],
  ]);

  for (const z of [-34, -18, -3.6, 12.5, 29]) addPedestrianLamp(propBatch, mats, lightsGroup, -3.22, SH, z, 1);
  for (const z of [-28, -10.5, 11.2, 26.5]) addPedestrianLamp(propBatch, mats, lightsGroup, 3.22, SH, z, -1);
  addCrossingSignal(propBatch, mats, -3.15, SH, 2.8, -1, true);
  addCrossingSignal(propBatch, mats, 3.15, SH, -2.8, 1, false);
  addBollards(propBatch, mats, [
    [-3.12, SH, -5.2], [-3.12, SH, -3.6], [-3.12, SH, 4.2], [-3.12, SH, 6.0],
    [3.12, SH, -5.2], [3.12, SH, -3.6], [3.12, SH, 3.65], [3.12, SH, 9.75],
  ]);
  addMenuEasel(propBatch, mats, -4.48, SH, -17.3, 0.45, "m_cafe");
  addMenuEasel(propBatch, mats, -4.75, SH, -30.2, 0.25, "m_bakery");
  addMenuEasel(propBatch, mats, 4.75, SH, -12.6, -0.45, "m_ramen");
  addMenuEasel(propBatch, mats, -4.85, SH, 14.5, 0.4, "m_vinyl");
  addVendingMachine(propBatch, mats, lightsGroup, -5.68, SH, 27.6, 1);
  addVendingMachine(propBatch, mats, lightsGroup, 13.0, SH, 8.92, -1);
  addBicycle(propBatch, mats, 4.9, SH, 21.8, Math.PI * 0.46, 0);

  const wireB = propBatch.get(mats.darkIron);
  wireB.cable([-6.0, 9.6, -26.8], [6.0, 9.2, -25.8], 0.65, 0.012);
  wireB.cable([-6.0, 9.9, -26.8], [6.0, 9.5, -25.8], 0.55, 0.01);
  wireB.cable([-6.0, 10.2, 12.2], [6.0, 9.6, 10.2], 0.72, 0.012);
  wireB.cable([-6.0, 9.4, 25.8], [6.0, 9.8, 24.4], 0.6, 0.011);
  propBatch.flushInto(staticGroup, "props");

  addLanternGarland(staticGroup, lightsGroup, mats, [6.2, 4.5, 3.9], [6.2, 4.5, 9.5], 0.48, 7);
  addLanternGarland(staticGroup, lightsGroup, mats, [11.5, 4.35, 3.9], [11.5, 4.35, 9.5], 0.52, 7);
  addLanternGarland(staticGroup, lightsGroup, mats, [17.0, 4.35, 3.9], [17.0, 4.35, 9.5], 0.5, 7);
  addLanternGarland(staticGroup, lightsGroup, mats, [22.5, 4.35, 3.9], [22.5, 4.35, 9.5], 0.48, 7);

  // Scanned Poly Haven CC0 Props + Meshy 7.5 Hero Props
  const scannedGroup = new Group();
  scannedGroup.name = "polyhaven_props";
  meshyPropsGroup = new Group();
  meshyPropsGroup.name = "meshy_hero_props";
  procPropsGroup = new Group();
  procPropsGroup.name = "proc_hero_props";
  const padBatch = new MaterialBatcher();
  placeStreetProps(scannedGroup, padBatch, mats);
  padBatch.flushInto(staticGroup, "pads");
  scene.add(scannedGroup);
  scene.add(meshyPropsGroup);
  scene.add(procPropsGroup);
  setMeshyMode(!room.includes("-proc"));

  const camera = new PerspectiveCamera(HERO_VIEWS[0].fov, 16 / 9, 0.05, 5000);
  camera.name = "camera";
  setView(HERO_VIEWS[0], camera);
  scene.add(camera);

  setDenoiser(room.includes("-metalfx"));
  applyMood(mood, camera, true);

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
          bloom: { intensity: 0.26, threshold: 1.65, sizeScale: 4.0 },
          vignette: 0.08,
          chromaticAberration: 0.025,
          filmGrain: 0.02,
          localExposure: {
            highlightContrast: 0.80,
            shadowContrast: 0.78,
            detailStrength: 1.06,
            blurredLuminanceBlend: 0.55,
          },
          colorGrading: {
            whiteTemp: 6350,
            saturation: 1.02,
            contrast: 1.06,
            shadowsGain: 1.03,
            highlightsGain: 0.95,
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
    G: "toggleTour",
    F: "toggleFly",
    M: "toggleDenoiser",
    B: "toggleMeshy",
  },
  on: {
    set_camera: (w, payload: unknown) => {
      const pl = payload as { pos: V3; target: V3; fov?: number } | undefined;
      if (!pl?.pos || !pl?.target) return;
      cam.tour = false;
      setView({ name: "Custom", pos: pl.pos, target: pl.target, fov: pl.fov ?? w.camera.fov, fly: true }, w.camera);
    },
    set_mood_blend: (w, payload: unknown) => {
      const pl = payload as { from?: Mood; to?: Mood; t?: number } | undefined;
      if (!pl?.from || !pl?.to || typeof pl.t !== "number") return;
      if (!(pl.from in MOODS) || !(pl.to in MOODS)) return;
      blendMood(pl.from, pl.to, pl.t, w.camera);
    },
    set_train_offset: (_w, payload: unknown) => {
      const pl = payload as { offset?: number } | undefined;
      if (typeof pl?.offset === "number") trainTimeOffset = pl.offset;
    },
    toggleMeshy: () => setMeshyMode(!useMeshy),
    golden: (w) => { rainOverride = null; applyMood("golden", w.camera); },
    day: (w) => { rainOverride = null; applyMood("day", w.camera); },
    dusk: (w) => { rainOverride = null; applyMood("dusk", w.camera); },
    night: (w) => { rainOverride = null; applyMood("night", w.camera); },
    cycleMood: (w) => {
      rainOverride = null;
      const order: Mood[] = ["golden", "day", "dusk", "night"];
      applyMood(order[(order.indexOf(mood) + 1) % order.length], w.camera);
    },
    toggleRain: () => {
      const targetNow = rainOverride === null ? MOODS[mood].rainTarget > 0.1 : rainOverride;
      rainOverride = !targetNow;
      console.log(`WalkRT · rain=${rainOverride ? "ON" : "OFF"}`);
    },
    nextView: (w) => {
      cam.tour = false;
      cam.viewIdx = (cam.viewIdx + 1) % HERO_VIEWS.length;
      const v = HERO_VIEWS[cam.viewIdx];
      setView(v, w.camera);
      console.log(`WalkRT · View ${cam.viewIdx + 1}/${HERO_VIEWS.length}: ${v.name}`);
    },
    toggleTour: () => {
      cam.tour = !cam.tour;
      cam.fly = false;
      cam.tourT = 0;
      console.log(`WalkRT · Guided Stroll ${cam.tour ? "ON" : "OFF"}`);
    },
    toggleFly: () => {
      cam.fly = !cam.fly;
      cam.tour = false;
      console.log(`WalkRT · Camera mode=${cam.fly ? "Free-Fly" : "Walking (1.65 m eye)"}`);
    },
    toggleDenoiser: () => setDenoiser(!metalfx),
  },
  pointer: "look",
  setup(ctx) {
    return buildScene(ctx.roomId || "walk-golden");
  },
  frame(f: FrameContext<Record<string, never>>) {
    const dt = f.dt;
    if (dt <= 0) return;

    // 1. Weather ramp
    const preset = activePreset;
    if (!blendActive) {
      const targetWet = rainOverride === null ? preset.wetTarget : rainOverride ? 1.0 : 0.0;
      const targetRain = rainOverride === null ? preset.rainTarget : rainOverride ? 0.65 : 0.0;
      const rate = Math.min(1, dt * 0.7);
      curWet += (targetWet - curWet) * rate;
      curRain += (targetRain - curRain) * rate;
      scene.wetness = curWet;
      scene.rain = curRain;
      rainCurtain.visible = curRain > 0.002;
    }

    // 2. Live animated bullet trains (Zone 3) + Shuto Expressway traffic & street commuters (Zones 1 & 4)
    if (trainSystem) {
      trainSystem.update(f.time + trainTimeOffset);
    }
    if (livingCity) {
      livingCity.update(dt, curNightFactor > 0.35);
    }

    // 3. Subtle lantern shimmer at dusk/night
    if (curNightFactor > 0.25 && f.time > 0.001) {
      const pulse = 1 + 0.03 * Math.sin(f.time * 2.4) + 0.015 * Math.sin(f.time * 7.1);
      mats.atlasLanternWarm.emissiveIntensity = preset.signNits * 1.05 * pulse;
    }

    // 4. Camera controls (Guided Stroll / Walking / Free-Fly)
    let bobY = 0;
    if (cam.tour) {
      cam.tourT += dt;
      const st = sampleStroll(cam.tourT);
      const gh = groundHeightAt(st.x, st.z);
      cam.eyeY += (gh + 1.65 - cam.eyeY) * Math.min(1, dt * 8);
      cam.pos = [st.x, cam.eyeY, st.z];
      cam.yaw = st.yaw;
      cam.pitch = st.pitch;
      bobY = Math.sin(cam.tourT * 6.2) * 0.018;
    } else {
      const inp = f.input;
      cam.yaw += inp.look.dx;
      cam.pitch = Math.max(-1.42, Math.min(1.42, cam.pitch - inp.look.dy));

      const mv = inp.move;
      const moving = Math.hypot(mv.x, mv.y) > 0.01;
      if (cam.fly) {
        if (inp.wheel) cam.flySpeed = Math.max(2, Math.min(120, cam.flySpeed * Math.pow(1.3, inp.wheel)));
        const speed = cam.flySpeed * (inp.down("Shift") ? 4 : 1) * dt;
        const fx = Math.cos(cam.yaw) * Math.cos(cam.pitch);
        const fy = Math.sin(cam.pitch);
        const fz = Math.sin(cam.yaw) * Math.cos(cam.pitch);
        const rx = -Math.sin(cam.yaw);
        const rz = Math.cos(cam.yaw);
        const up = (inp.down("Space") || inp.down("E") ? 1 : 0) - (inp.down("C") || inp.down("Q") ? 1 : 0);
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
        const [cx, cz] = clampWalkPos(nx, nz);
        const stepDist = Math.hypot(cx - cam.pos[0], cz - cam.pos[2]);
        const targetEye = groundHeightAt(cx, cz) + 1.65;
        cam.eyeY += (targetEye - cam.eyeY) * Math.min(1, dt * 10);
        cam.pos = [cx, cam.eyeY, cz];

        if (moving && stepDist > 1e-4) {
          cam.stridePhase += stepDist * (jog ? 2.8 : 3.7);
          cam.bobAmp += (1 - cam.bobAmp) * Math.min(1, dt * 8);
        } else {
          cam.bobAmp *= Math.max(0, 1 - dt * 10);
        }
        bobY = Math.sin(cam.stridePhase * 2) * (jog ? 0.032 : 0.02) * cam.bobAmp;
      }
    }

    aimCamera(f.camera, bobY);
  },
});
