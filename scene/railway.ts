// Zone 3 — Multi-Level Japanese Railway Viaduct Junction & Live Animated Bullet Trains (`rewind_f05.jpg` / `rewind_f06.jpg`)
// Lives seamlessly inside the single unified continuous Tokyo world alongside Zone 1 (Aoyama-Koji) & Zone 2 (Shitamachi):
//   - Lower ground-level 6-track ballasted railway corridor (s in [-240..+360]): dark crushed granite ballast,
//     dense sleepers, 12 gleaming polished steel rails catching grazing golden sun, green mesh trackside fences,
//     steel truss overhead catenary portal gantries + contact wires, and 2 commuter station platforms with pitched silver canopies.
//   - Upper diagonal elevated blue steel box-girder viaduct (y = 12.2 m, s in [-300..+340]): Japanese steel-blue
//     girder fascia (#4b6d8a), cylindrical concrete support piers + T-cap beams, concrete noise barriers, twin ballasted tracks,
//     and steel portal catenary gantries.
//   - Live animated multi-car streamlined Japanese Bullet / Express Trains (`RailwayTrainSystem.update(t)` in `frame(f)`):
//     6-car articulated burgundy/silver bullet train on upper viaduct + 6-car slate-blue/silver bullet train on lower track
//     crossing simultaneously in the hero 45 m view, plus a 3rd commuter express near the NE station platform!
//   - Dense 4-8 story Japanese residential & commercial apartment blocks flanking all 4 quadrants of the crossing + side parking lot.

import {
  GLTFModel,
  Group,
  InstancedMesh,
  Mesh,
  type BufferGeometry,
  type MeshStandardMaterial,
  type Object3D,
} from "@threert/scene";
import { MaterialBatcher, MeshBuilder, MultiMatBuilder, makeRng, type V3 } from "./builder.ts";
import type { StreetMaterials } from "./materials.ts";
import { placeMeshyBuilding, type MeshyBuildingId } from "./meshy-buildings.ts";
import { recordInteriorWindows } from "./modular-facades.ts";

// --- Single Source of Truth for Railway Crossing Geometry (shared with shitamachi.ts & skyline.ts) ---
export const RAIL_CENTER: [number, number] = [182, 56];

// Lower 6-track ground railway direction (SW -> NE, bottom-left to top-right in 45 m View 3)
export const RAIL_LOWER_DIR: [number, number] = [0.58, 0.8146];
export const RAIL_LOWER_RIGHT: [number, number] = [-RAIL_LOWER_DIR[1], RAIL_LOWER_DIR[0]]; // (-0.8146, 0.58)
export const RAIL_LOWER_HALF_W = 16.5;

// Upper elevated blue steel viaduct direction (SE -> NW / top-left to bottom-right in 45 m View 3, horizontal in View 2!)
export const RAIL_UPPER_DIR: [number, number] = [-0.54, 0.8417];
export const RAIL_UPPER_RIGHT: [number, number] = [-RAIL_UPPER_DIR[1], RAIL_UPPER_DIR[0]]; // (-0.8417, -0.54)
export const RAIL_UPPER_HALF_W = 5.6;
export const RAIL_UPPER_Y = 12.2;

/** World (x, z) along the lower ground-level 6-track railway corridor. */
export function lowerRailPos(s: number, lateral = 0): [number, number] {
  return [
    RAIL_CENTER[0] + RAIL_LOWER_DIR[0] * s + RAIL_LOWER_RIGHT[0] * lateral,
    RAIL_CENTER[1] + RAIL_LOWER_DIR[1] * s + RAIL_LOWER_RIGHT[1] * lateral,
  ];
}

/** World (x, z) along the upper elevated blue steel viaduct. */
export function upperRailPos(s: number, lateral = 0): [number, number] {
  return [
    RAIL_CENTER[0] + RAIL_UPPER_DIR[0] * s + RAIL_UPPER_RIGHT[0] * lateral,
    RAIL_CENTER[1] + RAIL_UPPER_DIR[1] * s + RAIL_UPPER_RIGHT[1] * lateral,
  ];
}

/** Returns true if point (x, z) is outside both railway corridors by at least `margin` metres. */
export function isClearOfRailway(x: number, z: number, margin = 4.5): boolean {
  const dx = x - RAIL_CENTER[0];
  const dz = z - RAIL_CENTER[1];

  const sL = dx * RAIL_LOWER_DIR[0] + dz * RAIL_LOWER_DIR[1];
  const latL = Math.abs(dx * RAIL_LOWER_RIGHT[0] + dz * RAIL_LOWER_RIGHT[1]);
  if (sL > -255 && sL < 375 && latL < RAIL_LOWER_HALF_W + margin) return false;

  const sU = dx * RAIL_UPPER_DIR[0] + dz * RAIL_UPPER_DIR[1];
  const latU = Math.abs(dx * RAIL_UPPER_RIGHT[0] + dz * RAIL_UPPER_RIGHT[1]);
  if (sU > -315 && sU < 355 && latU < RAIL_UPPER_HALF_W + margin) return false;

  return true;
}

/** Helper to emit an oriented box in local (s, y, lat) frame along a corridor. */
function orientedBox(
  b: MeshBuilder,
  origin: [number, number],
  dir: [number, number],
  right: [number, number],
  s0: number,
  s1: number,
  y0: number,
  y1: number,
  l0: number,
  l1: number,
  uvScale = 1,
) {
  const p = (s: number, y: number, l: number): V3 => [
    origin[0] + dir[0] * s + right[0] * l,
    y,
    origin[1] + dir[1] * s + right[1] * l,
  ];
  const ds = (s1 - s0) / uvScale;
  const dy = (y1 - y0) / uvScale;
  const dl = (l1 - l0) / uvScale;
  // +lat face
  b.quad(p(s0, y0, l1), p(s1, y0, l1), p(s1, y1, l1), p(s0, y1, l1), [0, 0, ds, dy]);
  // -lat face
  b.quad(p(s1, y0, l0), p(s0, y0, l0), p(s0, y1, l0), p(s1, y1, l0), [0, 0, ds, dy]);
  // +s face
  b.quad(p(s1, y0, l1), p(s1, y0, l0), p(s1, y1, l0), p(s1, y1, l1), [0, 0, dl, dy]);
  // -s face
  b.quad(p(s0, y0, l0), p(s0, y0, l1), p(s0, y1, l1), p(s0, y1, l0), [0, 0, dl, dy]);
  // +Y top face
  b.quad(p(s0, y1, l1), p(s1, y1, l1), p(s1, y1, l0), p(s0, y1, l0), [0, 0, ds, dl]);
  // -Y bottom face
  b.quad(p(s0, y0, l0), p(s1, y0, l0), p(s1, y0, l1), p(s0, y0, l1), [0, 0, ds, dl]);
}

/** Adds an oriented steel overhead catenary portal gantry + truss crossbeam + drop insulators across tracks. */
function addCatenaryGantry(
  steel: MeshBuilder,
  silver: MeshBuilder,
  origin: [number, number],
  dir: [number, number],
  right: [number, number],
  s: number,
  yBase: number,
  latMin: number,
  latMax: number,
  beamH = 6.2,
) {
  const p = (ds: number, y: number, l: number): V3 => [
    origin[0] + dir[0] * (s + ds) + right[0] * l,
    y,
    origin[1] + dir[1] * (s + ds) + right[1] * l,
  ];
  const topY = yBase + beamH;
  const trussH = 0.72;
  // Left & right vertical H-masts
  for (const lat of [latMin, latMax]) {
    orientedBox(steel, origin, dir, right, s - 0.16, s + 0.16, yBase, topY + 0.65, lat - 0.16, lat + 0.16, 1);
  }
  // Upper & lower horizontal truss chords
  steel.tube([p(0, topY, latMin), p(0, topY, latMax)], 0.085, 5);
  steel.tube([p(0, topY - trussH, latMin), p(0, topY - trussH, latMax)], 0.085, 5);
  // Diagonal Warren truss web struts
  const span = latMax - latMin;
  const bays = Math.max(4, Math.round(span / 1.8));
  for (let i = 0; i < bays; i++) {
    const la = latMin + (i / bays) * span;
    const lb = latMin + ((i + 1) / bays) * span;
    const lm = (la + lb) * 0.5;
    steel.tube([p(0, topY - trussH, la), p(0, topY, lm)], 0.04, 4);
    steel.tube([p(0, topY, lm), p(0, topY - trussH, lb)], 0.04, 4);
    if (i % 2 === 1) {
      // Vertical ceramic insulator dropper down to contact wire
      silver.tube([p(0, topY - trussH, lm), p(0, topY - trussH - 0.85, lm)], 0.032, 4);
    }
  }
}

/** Adds a Japanese commuter station platform with concrete edge, yellow tactile line, steel columns & pitched silver canopy. */
function addStationPlatform(
  batch: MaterialBatcher,
  M: StreetMaterials,
  s0: number,
  s1: number,
  latCenter: number,
  halfW: number,
) {
  const conc = batch.get(M.viaductPierConcrete);
  const deck = batch.get(M.shitamachiRoofMembrane);
  const yellow = batch.get(M.tactileYellow);
  const canopy = batch.get(M.stationCanopyMetal);
  const steel = batch.get(M.tokyoHvacSteel);
  const dark = batch.get(M.tokyoDarkTrim);

  // Concrete platform body & asphalt top surface
  orientedBox(conc, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, s0, s1, 0.0, 1.05, latCenter - halfW, latCenter + halfW, 2);
  orientedBox(deck, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, s0 + 0.2, s1 - 0.2, 1.04, 1.12, latCenter - halfW + 0.25, latCenter + halfW - 0.25, 2);
  // Safety yellow tactile edge stripes along both platform edges
  orientedBox(yellow, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, s0 + 0.4, s1 - 0.4, 1.11, 1.15, latCenter - halfW + 0.35, latCenter - halfW + 0.62, 1);
  orientedBox(yellow, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, s0 + 0.4, s1 - 0.4, 1.11, 1.15, latCenter + halfW - 0.62, latCenter + halfW - 0.35, 1);

  // Steel V-columns supporting the pitched silver canopy every 8.5 m
  const cS0 = s0 + 3.0;
  const cS1 = s1 - 3.0;
  const canopyEaveY = 4.35;
  const canopyRidgeY = 5.15;
  const cHalfW = halfW + 0.55;
  for (let s = cS0 + 3; s <= cS1 - 3; s += 8.5) {
    orientedBox(steel, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, s - 0.14, s + 0.14, 1.1, canopyEaveY + 0.2, latCenter - 0.14, latCenter + 0.14, 1);
    const pBase: V3 = [
      RAIL_CENTER[0] + RAIL_LOWER_DIR[0] * s + RAIL_LOWER_RIGHT[0] * latCenter,
      canopyEaveY - 0.65,
      RAIL_CENTER[1] + RAIL_LOWER_DIR[1] * s + RAIL_LOWER_RIGHT[1] * latCenter,
    ];
    for (const side of [-1, 1]) {
      const pTop: V3 = [
        RAIL_CENTER[0] + RAIL_LOWER_DIR[0] * s + RAIL_LOWER_RIGHT[0] * (latCenter + side * (cHalfW - 0.4)),
        canopyEaveY,
        RAIL_CENTER[1] + RAIL_LOWER_DIR[1] * s + RAIL_LOWER_RIGHT[1] * (latCenter + side * (cHalfW - 0.4)),
      ];
      steel.tube([pBase, pTop], 0.075, 5);
    }
  }

  // Pitched silver-grey ribbed aluminum canopy (two sloped roof planes + dark fascia edges!)
  const p = (s: number, y: number, l: number): V3 => [
    RAIL_CENTER[0] + RAIL_LOWER_DIR[0] * s + RAIL_LOWER_RIGHT[0] * l,
    y,
    RAIL_CENTER[1] + RAIL_LOWER_DIR[1] * s + RAIL_LOWER_RIGHT[1] * l,
  ];
  const len = (cS1 - cS0) / 2.5;
  // Left & right top roof slopes
  canopy.quad(p(cS0, canopyEaveY, latCenter - cHalfW), p(cS1, canopyEaveY, latCenter - cHalfW), p(cS1, canopyRidgeY, latCenter), p(cS0, canopyRidgeY, latCenter), [0, 0, len, 1.5]);
  canopy.quad(p(cS1, canopyEaveY, latCenter + cHalfW), p(cS0, canopyEaveY, latCenter + cHalfW), p(cS0, canopyRidgeY, latCenter), p(cS1, canopyRidgeY, latCenter), [0, 0, len, 1.5]);
  // Underside soffits (thick 0.14 m canopy slab)
  dark.quad(p(cS1, canopyEaveY - 0.14, latCenter - cHalfW), p(cS0, canopyEaveY - 0.14, latCenter - cHalfW), p(cS0, canopyRidgeY - 0.14, latCenter), p(cS1, canopyRidgeY - 0.14, latCenter));
  dark.quad(p(cS0, canopyEaveY - 0.14, latCenter + cHalfW), p(cS1, canopyEaveY - 0.14, latCenter + cHalfW), p(cS1, canopyRidgeY - 0.14, latCenter), p(cS0, canopyRidgeY - 0.14, latCenter));
  // Side fascia trim strips
  orientedBox(dark, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, cS0, cS1, canopyEaveY - 0.22, canopyEaveY + 0.04, latCenter - cHalfW - 0.06, latCenter - cHalfW + 0.06, 1);
  orientedBox(dark, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, cS0, cS1, canopyEaveY - 0.22, canopyEaveY + 0.04, latCenter + cHalfW - 0.06, latCenter + cHalfW + 0.06, 1);
  // Subtle roof seam ribs along canopy length
  for (let s = cS0; s <= cS1; s += 2.2) {
    steel.tube([p(s, canopyEaveY + 0.02, latCenter - cHalfW), p(s, canopyRidgeY + 0.02, latCenter)], 0.032, 4);
    steel.tube([p(s, canopyEaveY + 0.02, latCenter + cHalfW), p(s, canopyRidgeY + 0.02, latCenter)], 0.032, 4);
  }
}

/** Builds a dense 4-8 story Japanese railway-side apartment block oriented cleanly along a local yaw angle! */
function addJapaneseApartmentBlock(
  batch: MaterialBatcher,
  M: StreetMaterials,
  cx: number,
  cz: number,
  w: number,
  d: number,
  floors: number,
  yaw: number,
  wallMat: MeshStandardMaterial,
  rng: ReturnType<typeof makeRng>,
) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const dir: [number, number] = [cy, sy];
  const right: [number, number] = [-sy, cy];
  const origin: [number, number] = [cx, cz];
  const floorH = 2.95;
  const h = floors * floorH + 0.8;
  const hw = w * 0.5, hd = d * 0.5;

  const wall = batch.get(wallMat);
  const roof = batch.get(M.shitamachiRoofMembrane);
  const glass = batch.get(M.interiorParallaxMidrise);
  const dark = batch.get(M.tokyoDarkTrim);
  const silver = batch.get(M.tokyoPipeSilver);
  const hvac = batch.get(M.tokyoHvacWhite);
  const steel = batch.get(M.tokyoHvacSteel);

  // Solid main structural core (inset slightly where recessed balconies sit)
  orientedBox(wall, origin, dir, right, -hw, hw, -0.2, h, -hd, hd, 2.8);

  // Recessed dark waterproof flat roof + parapet coping
  const pt = 0.34;
  const ph = 1.05;
  orientedBox(roof, origin, dir, right, -hw + pt, hw - pt, h - 0.05, h + 0.05, -hd + pt, hd - pt, 2);
  orientedBox(wall, origin, dir, right, -hw, hw, h, h + ph, -hd, -hd + pt, 2);
  orientedBox(wall, origin, dir, right, -hw, hw, h, h + ph, hd - pt, hd, 2);
  orientedBox(wall, origin, dir, right, -hw, -hw + pt, h, h + ph, -hd + pt, hd - pt, 2);
  orientedBox(wall, origin, dir, right, hw - pt, hw, h, h + ph, -hd + pt, hd - pt, 2);
  orientedBox(silver, origin, dir, right, -hw - 0.03, hw + 0.03, h + ph, h + ph + 0.10, -hd - 0.03, -hd + pt + 0.03, 1);
  orientedBox(silver, origin, dir, right, -hw - 0.03, hw + 0.03, h + ph, h + ph + 0.10, hd - pt - 0.03, hd + 0.03, 1);

  // Authentic Japanese horizontal balcony slabs + dark sliding doors on front & back facades
  const nBays = Math.max(2, Math.floor(w / 3.0));
  for (let fl = 1; fl < floors; fl++) {
    const fy = 0.6 + fl * floorH;
    // Projecting front (+lat) concrete balcony deck + solid/rail balustrade
    orientedBox(wall, origin, dir, right, -hw + 0.35, hw - 0.35, fy - 0.14, fy + 0.04, hd, hd + 1.05, 2);
    orientedBox(wall, origin, dir, right, -hw + 0.35, hw - 0.35, fy + 0.04, fy + 0.92, hd + 0.90, hd + 1.06, 2);
    orientedBox(silver, origin, dir, right, -hw + 0.35, hw - 0.35, fy + 0.92, fy + 0.98, hd + 0.90, hd + 1.07, 1);
    // Dark tinted balcony window openings recessed behind balconies
    for (let bi = 0; bi < nBays; bi++) {
      const s0 = -hw + 0.65 + (bi / nBays) * (w - 1.3);
      const s1 = s0 + (w - 1.3) / nBays - 0.45;
      orientedBox(glass, origin, dir, right, s0, s1, fy + 0.12, fy + 2.15, hd - 0.06, hd + 0.05, 1);
      // Small side/back punched windows
      orientedBox(glass, origin, dir, right, s0 + 0.2, s1 - 0.2, fy + 0.85, fy + 2.05, -hd - 0.05, -hd + 0.06, 1);
      recordInteriorWindows(2);
    }
    // Side corridor windows on ±s flanks
    const sBays = Math.max(1, Math.floor(d / 3.8));
    for (let si = 0; si < sBays; si++) {
      const l0 = -hd + 0.9 + (si / sBays) * (d - 1.8);
      const l1 = l0 + Math.min(1.5, (d - 1.8) / sBays - 0.6);
      orientedBox(glass, origin, dir, right, hw - 0.06, hw + 0.05, fy + 0.95, fy + 2.05, l0, l1, 1);
      orientedBox(glass, origin, dir, right, -hw - 0.05, -hw + 0.06, fy + 0.95, fy + 2.05, l0, l1, 1);
    }
  }

  // Rooftop elevator penthouse bulkhead + white AC condenser boxes
  const pw = Math.min(w * 0.36, 3.8);
  const pd = Math.min(d * 0.38, 3.6);
  const pH = rng.range(2.3, 3.3);
  const ps = rng.range(-hw * 0.35, hw * 0.35);
  const pl = rng.range(-hd * 0.30, hd * 0.30);
  orientedBox(wall, origin, dir, right, ps - pw * 0.5, ps + pw * 0.5, h, h + pH, pl - pd * 0.5, pl + pd * 0.5, 2);
  orientedBox(silver, origin, dir, right, ps - pw * 0.52, ps + pw * 0.52, h + pH, h + pH + 0.12, pl - pd * 0.52, pl + pd * 0.52, 1);
  // White HVAC boxes on rooftop
  for (let u = 0; u < 3; u++) {
    const us = -hw + 1.2 + u * 1.55;
    if (us + 0.9 > hw - 1.0) continue;
    orientedBox(hvac, origin, dir, right, us, us + 0.92, h + 0.06, h + 0.96, -hd + 1.0, -hd + 1.85, 1);
    orientedBox(dark, origin, dir, right, us + 0.1, us + 0.82, h + 0.96, h + 1.02, -hd + 1.1, -hd + 1.75, 1);
  }
  // Subtle rooftop telecom/TV mast
  if (rng.next() < 0.65) {
    const mx = cx + dir[0] * (ps + pw * 0.25) + right[0] * pl;
    const mz = cz + dir[1] * (ps + pw * 0.25) + right[1] * pl;
    steel.cylinder(mx, h + pH, mz, 0.04, 0.018, 3.8, 5);
  }
}

// --- Streamlined Aerodynamic Japanese Bullet / Express Train Mesh Compiler ---

interface TrainPart {
  geometry: BufferGeometry;
  material: MeshStandardMaterial;
}

/** Sweeps a smooth multi-station lofted streamlined bullet train car body along +Z. */
function loftTrainHull(b: MeshBuilder, stations: [z: number, yBot: number, yMid: number, yTop: number, wBot: number, wMid: number, wTop: number][]) {
  for (let i = 0; i < stations.length - 1; i++) {
    const [z0, yb0, ym0, yt0, wb0, wm0, wt0] = stations[i];
    const [z1, yb1, ym1, yt1, wb1, wm1, wt1] = stations[i + 1];
    // Lower right flank
    b.quad([ wb0, yb0, z0], [ wb1, yb1, z1], [ wm1, ym1, z1], [ wm0, ym0, z0]);
    // Upper right shoulder (tumblehome curve into roof)
    b.quad([ wm0, ym0, z0], [ wm1, ym1, z1], [ wt1, yt1, z1], [ wt0, yt0, z0]);
    // Crown roof
    b.quad([-wt0, yt0, z0], [ wt0, yt0, z0], [ wt1, yt1, z1], [-wt1, yt1, z1]);
    // Upper left shoulder
    b.quad([-wm1, ym1, z1], [-wm0, ym0, z0], [-wt0, yt0, z0], [-wt1, yt1, z1]);
    // Lower left flank
    b.quad([-wb1, yb1, z1], [-wb0, yb0, z0], [-wm0, ym0, z0], [-wm1, ym1, z1]);
    // Underbody belly
    b.quad([ wb0, yb0, z0], [-wb0, yb0, z0], [-wb1, yb1, z1], [ wb1, yb1, z1]);
  }
  // End bulkheads
  const sA = stations[0];
  b.quad([sA[4], sA[1], sA[0]], [-sA[4], sA[1], sA[0]], [-sA[5], sA[2], sA[0]], [sA[5], sA[2], sA[0]]);
  b.quad([sA[5], sA[2], sA[0]], [-sA[5], sA[2], sA[0]], [-sA[6], sA[3], sA[0]], [sA[6], sA[3], sA[0]]);
  const sB = stations[stations.length - 1];
  b.quad([-sB[4], sB[1], sB[0]], [sB[4], sB[1], sB[0]], [sB[5], sB[2], sB[0]], [-sB[5], sB[2], sB[0]]);
  b.quad([-sB[5], sB[2], sB[0]], [sB[5], sB[2], sB[0]], [sB[6], sB[3], sB[0]], [-sB[6], sB[3], sB[0]]);
}

/**
 * Compiles a complete 6-car (~112 m long) streamlined Japanese Express / Shinkansen trainset into a shared
 * multi-material Mesh array so one single `Group` transform glides smoothly along the track in `frame(f)`!
 */
function compileBulletTrain(M: StreetMaterials, liveryMat: MeshStandardMaterial, nCars = 5): TrainPart[] {
  const mb = new MultiMatBuilder();
  const silver = mb.get(M.trainSilver);
  const livery = mb.get(liveryMat);
  const glass = mb.get(M.trainGlass);
  const dark = mb.get(M.tokyoDarkTrim);
  const steel = mb.get(M.tokyoHvacSteel);
  const head = mb.get(M.trainHeadlight);
  const tail = mb.get(M.trainTaillight);

  const carLen = 17.8;
  const gap = 0.34;
  const pitch = carLen + gap;
  const totalSpan = nCars * pitch - gap;
  const zStart = -totalSpan * 0.5;

  for (let c = 0; c < nCars; c++) {
    const z0 = zStart + c * pitch;
    const z1 = z0 + carLen;
    const zc = (z0 + z1) * 0.5;
    const isRearNose = c === 0;
    const isFrontNose = c === nCars - 1;

    // Ultra-smooth 9-station sculpted aerodynamic Shinkansen bullet nose at both ends!
    if (isFrontNose) {
      const zB = z1 - 6.6;
      loftTrainHull(silver, [
        [z0, 0.72, 2.72, 3.68, 1.46, 1.50, 1.12],
        [zB, 0.72, 2.72, 3.68, 1.46, 1.50, 1.12],
        [zB + 1.1, 0.72, 2.62, 3.52, 1.45, 1.48, 1.04],
        [zB + 2.2, 0.72, 2.40, 3.18, 1.42, 1.40, 0.90],
        [zB + 3.4, 0.73, 2.08, 2.66, 1.35, 1.24, 0.72],
        [zB + 4.6, 0.75, 1.70, 2.10, 1.20, 1.02, 0.52],
        [zB + 5.7, 0.78, 1.34, 1.58, 0.96, 0.74, 0.34],
        [z1, 0.82, 1.06, 1.18, 0.52, 0.36, 0.16],
      ]);
      // Sleek wraparound dark cockpit canopy glass
      glass.quad([-0.92, 2.22, zB + 3.10], [0.92, 2.22, zB + 3.10], [0.98, 3.24, zB + 1.45], [-0.98, 3.24, zB + 1.45]);
      glass.box(-1.515, 1.82, z0 + 0.35, 1.515, 2.56, zB + 0.6, 1);
      livery.box(-1.512, 0.96, z0 + 0.02, 1.512, 1.78, zB + 2.2, 1);
      head.box(-0.70, 1.20, z1 - 0.65, -0.34, 1.40, z1 - 0.15, 1);
      head.box( 0.34, 1.20, z1 - 0.65,  0.70, 1.40, z1 - 0.15, 1);
    } else if (isRearNose) {
      const zB = z0 + 6.6;
      loftTrainHull(silver, [
        [z0, 0.82, 1.06, 1.18, 0.52, 0.36, 0.16],
        [zB - 5.7, 0.78, 1.34, 1.58, 0.96, 0.74, 0.34],
        [zB - 4.6, 0.75, 1.70, 2.10, 1.20, 1.02, 0.52],
        [zB - 3.4, 0.73, 2.08, 2.66, 1.35, 1.24, 0.72],
        [zB - 2.2, 0.72, 2.40, 3.18, 1.42, 1.40, 0.90],
        [zB - 1.1, 0.72, 2.62, 3.52, 1.45, 1.48, 1.04],
        [zB, 0.72, 2.72, 3.68, 1.46, 1.50, 1.12],
        [z1, 0.72, 2.72, 3.68, 1.46, 1.50, 1.12],
      ]);
      glass.quad([0.92, 2.22, zB - 3.10], [-0.92, 2.22, zB - 3.10], [-0.98, 3.24, zB - 1.45], [0.98, 3.24, zB - 1.45]);
      glass.box(-1.515, 1.82, zB - 0.6, 1.515, 2.56, z1 - 0.35, 1);
      livery.box(-1.512, 0.96, zB - 2.2, 1.512, 1.78, z1 - 0.02, 1);
      tail.box(-0.70, 1.20, z0 + 0.15, -0.34, 1.40, z0 + 0.65, 1);
      tail.box( 0.34, 1.20, z0 + 0.15,  0.70, 1.40, z0 + 0.65, 1);
    } else {
      loftTrainHull(silver, [
        [z0, 0.72, 2.72, 3.68, 1.46, 1.50, 1.12],
        [z1, 0.72, 2.72, 3.68, 1.46, 1.50, 1.12],
      ]);
      glass.box(-1.515, 1.82, z0 + 0.35, 1.515, 2.56, z1 - 0.35, 1);
      livery.box(-1.512, 0.96, z0 + 0.02, 1.512, 1.78, z1 - 0.02, 1);
    }

    // Full-skirt dark underbody equipment & bogie wheel trucks (zero underside gap!)
    dark.box(-1.38, 0.28, z0 + 0.6, 1.38, 0.76, z1 - 0.6, 1);
    for (const bz of [z0 + 3.2, z1 - 3.2]) {
      steel.box(-1.16, 0.10, bz - 1.25, 1.16, 0.50, bz + 1.25, 1);
    }

    silver.chamferBox(-0.78, 3.66, zc - 3.6, 0.78, 3.92, zc + 3.6, 0.08);

    if (c === 1 || c === nCars - 2) {
      steel.box(-0.62, 3.68, zc - 0.65, 0.62, 3.84, zc + 0.65, 1);
      steel.tube([[0, 3.84, zc - 0.3], [0, 4.45, zc + 0.55]], 0.04, 4);
      steel.tube([[0, 4.45, zc + 0.55], [0, 5.02, zc - 0.25]], 0.036, 4);
      steel.box(-0.82, 4.98, zc - 0.35, 0.82, 5.06, zc - 0.15, 1);
    }

    // Seamless full-height dark rubber inter-car accordion gangway bellows (zero sunlight leak between coaches!)
    if (c < nCars - 1) {
      dark.box(-1.42, 0.56, z1 - 0.18, 1.42, 3.58, z1 + gap + 0.18, 1);
    }
  }

  return mb.buildParts().parts;
}

export interface AnimatedTrain {
  group: Group;
  origin: [number, number];
  dir: [number, number];
  right: [number, number];
  lateral: number;
  y: number;
  s0: number;
  speed: number;
  sMin: number;
  sMax: number;
  forwardSign: 1 | -1;
}

export class RailwayTrainSystem {
  public readonly trains: AnimatedTrain[] = [];

  constructor(parent: Object3D, M: StreetMaterials) {
    const burgundyParts = compileBulletTrain(M, M.trainBurgundy, 5);
    const blueParts = compileBulletTrain(M, M.trainBlue, 5);

    const spawnTrain = (
      name: string,
      parts: TrainPart[],
      origin: [number, number],
      dir: [number, number],
      right: [number, number],
      lateral: number,
      y: number,
      s0: number,
      speed: number,
      sMin: number,
      sMax: number,
      forwardSign: 1 | -1,
    ) => {
      const g = new Group();
      g.name = name;
      g.movable = true;
      for (let i = 0; i < parts.length; i++) {
        const mesh = new Mesh(parts[i].geometry, parts[i].material);
        mesh.name = `${name}_p${i}`;
        g.add(mesh);
      }
      // Compute yaw aligning local +Z along dir * forwardSign
      const vx = dir[0] * forwardSign;
      const vz = dir[1] * forwardSign;
      g.rotation.y = Math.atan2(vx, vz);
      parent.add(g);
      this.trains.push({ group: g, origin, dir, right, lateral, y, s0, speed, sMin, sMax, forwardSign });
    };

    // 1. Hero Upper Elevated Blue Viaduct Bullet Train (5 cars = 90.4 m; BOTH tapered noses cleanly visible over crossing at t=0!)
    spawnTrain(
      "shinkansen_upper_hero",
      burgundyParts,
      RAIL_CENTER,
      RAIL_UPPER_DIR,
      RAIL_UPPER_RIGHT,
      -2.25,
      RAIL_UPPER_Y + 0.42,
      -4.0,
      24.0,
      -260,
      280,
      1,
    );

    // 2. Hero Lower Ground-Level Express Train (5 cars; tapered front nose emerging cleanly from under the blue viaduct at s = -27 m!)
    spawnTrain(
      "shinkansen_lower_hero",
      blueParts,
      RAIL_CENTER,
      RAIL_LOWER_DIR,
      RAIL_LOWER_RIGHT,
      -6.2,
      0.42,
      18.0,
      19.5,
      -210,
      300,
      -1,
    );

    // 3. Background Lower Commuter Express gliding past the NE station platform!
    spawnTrain(
      "shinkansen_lower_bg",
      burgundyParts,
      RAIL_CENTER,
      RAIL_LOWER_DIR,
      RAIL_LOWER_RIGHT,
      7.2,
      0.42,
      86.0,
      16.0,
      -210,
      300,
      1,
    );

    this.update(0);
  }

  /** Moves all trains smoothly along their tracks based on elapsed scene time `t` (seconds). */
  update(t: number) {
    for (const tr of this.trains) {
      const span = tr.sMax - tr.sMin;
      let rel = (tr.s0 - tr.sMin + tr.forwardSign * tr.speed * t) % span;
      if (rel < 0) rel += span;
      const s = tr.sMin + rel;
      tr.group.position.set(
        tr.origin[0] + tr.dir[0] * s + tr.right[0] * tr.lateral,
        tr.y,
        tr.origin[1] + tr.dir[1] * s + tr.right[1] * tr.lateral,
      );
    }
  }
}

/** Builds Zone 3: Multi-Level Railway Viaduct Junction, 6 Lower Tracks, Station Platforms, Surrounding Apartments & Live Trains. */
export function buildRailwayJunction(parent: Object3D, M: StreetMaterials, sedanGlbAvailable: boolean): RailwayTrainSystem {
  const rng = makeRng(20260505);
  const railBatch = new MaterialBatcher();
  const bldgBatch = new MaterialBatcher();

  const ballast = railBatch.get(M.railwayBallast);
  const sleeper = railBatch.get(M.railwaySleeper);
  const rail = railBatch.get(M.railwaySteelRail);
  const blueSteel = railBatch.get(M.viaductBlueSteel);
  const conc = railBatch.get(M.viaductPierConcrete);
  const steel = railBatch.get(M.tokyoHvacSteel);
  const silver = railBatch.get(M.tokyoPipeSilver);
  const fence = railBatch.get(M.railwayFenceGreen);
  const dark = railBatch.get(M.tokyoDarkTrim);

  // =========================================================================
  // 1. LOWER GROUND-LEVEL 6-TRACK RAILWAY CORRIDOR (s in [-240..+360])
  // =========================================================================
  const lowerS0 = -240, lowerS1 = 360;
  // Crushed dark granite gravel ballast bed
  orientedBox(ballast, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, lowerS0, lowerS1, -0.18, 0.24, -RAIL_LOWER_HALF_W, RAIL_LOWER_HALF_W, 4);

  // Concrete retaining curb walls + signature green mesh trackside safety fences along corridor flanks
  for (const side of [-1, 1]) {
    const fLat = side * (RAIL_LOWER_HALF_W - 0.35);
    orientedBox(conc, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, lowerS0, lowerS1, -0.1, 0.55, fLat - 0.22, fLat + 0.22, 2);
    orientedBox(fence, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, lowerS0, lowerS1, 0.55, 2.05, fLat - 0.06, fLat + 0.06, 2);
    // Green divider safety fence between inner express tracks & outer local tracks (signature detail in rewind_f05!)
    if (side === 1) {
      orientedBox(fence, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, lowerS0, lowerS1, 0.24, 1.55, 0.45, 0.57, 2);
    }
  }

  // 6 parallel railway tracks (lateral offsets leaving room for commuter platforms!)
  const lowerTrackLats = [-11.4, -6.2, -1.8, 3.0, 7.2, 12.2];
  const gaugeHalf = 0.62;
  for (const tLat of lowerTrackLats) {
    // Gleaming twin steel rails running full length (catches sharp golden grazing specular streaks!)
    orientedBox(rail, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, lowerS0, lowerS1, 0.28, 0.42, tLat - gaugeHalf - 0.045, tLat - gaugeHalf + 0.045, 2);
    orientedBox(rail, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, lowerS0, lowerS1, 0.28, 0.42, tLat + gaugeHalf - 0.045, tLat + gaugeHalf + 0.045, 2);
  }

  // Instanced sleepers along all 6 lower tracks (every 1.45 m in hero zone [-130..+150] -> ultra-crisp, tiny BLAS!)
  const sleeperGeo = (() => {
    const sb = new MeshBuilder();
    sb.box(-1.08, 0.22, -0.12, 1.08, 0.31, 0.12, 1);
    return sb.toGeometry();
  })();
  const sleeperPositions: [number, number, number][] = [];
  for (let s = -135; s <= 155; s += 1.45) {
    for (const tLat of lowerTrackLats) {
      const [wx, wz] = lowerRailPos(s, tLat);
      sleeperPositions.push([wx, 0, wz]);
    }
  }
  const lowerYaw = Math.atan2(RAIL_LOWER_DIR[0], RAIL_LOWER_DIR[1]);
  const lCos = Math.cos(lowerYaw), lSin = Math.sin(lowerYaw);
  const sleeperInst = new InstancedMesh(sleeperGeo, M.railwaySleeper, sleeperPositions.length);
  sleeperInst.name = "railway_lower_sleepers";
  const slArr = sleeperInst.instanceMatrix.array as Float32Array;
  for (let i = 0; i < sleeperPositions.length; i++) {
    const o = i * 16;
    slArr[o + 0] = lCos;  slArr[o + 1] = 0; slArr[o + 2] = -lSin; slArr[o + 3] = 0;
    slArr[o + 4] = 0;     slArr[o + 5] = 1; slArr[o + 6] = 0;     slArr[o + 7] = 0;
    slArr[o + 8] = lSin;  slArr[o + 9] = 0; slArr[o + 10] = lCos; slArr[o + 11] = 0;
    slArr[o + 12] = sleeperPositions[i][0];
    slArr[o + 13] = 0;
    slArr[o + 14] = sleeperPositions[i][2];
    slArr[o + 15] = 1;
  }
  sleeperInst.instanceMatrix.needsUpdate = true;
  parent.add(sleeperInst);

  // Two Commuter Station Platforms with pitched silver-grey canopies flanking the crossing (BOTH visible in View 3!)
  addStationPlatform(railBatch, M, -82, -30, -8.8, 2.25);  // SW foreground-left platform
  addStationPlatform(railBatch, M, 28, 86, 9.7, 2.30);     // NE upper-right platform

  // Overhead steel catenary portal gantries & contact wires along lower corridor every 28 m
  for (let s = -168; s <= 220; s += 28) {
    if (Math.abs(s) < 12) continue; // keep right underneath upper viaduct clear
    addCatenaryGantry(steel, silver, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, s, 0.2, -RAIL_LOWER_HALF_W + 0.5, RAIL_LOWER_HALF_W - 0.5, 6.2);
  }
  for (const tLat of lowerTrackLats) {
    const [x0, z0] = lowerRailPos(-170, tLat);
    const [x1, z1] = lowerRailPos(225, tLat);
    dark.tube([[x0, 5.55, z0], [x1, 5.55, z1]], 0.022, 4);
    dark.tube([[x0, 6.32, z0], [x1, 6.32, z1]], 0.020, 4);
  }

  // =========================================================================
  // 2. UPPER ELEVATED BLUE STEEL BOX-GIRDER VIADUCT (y = 12.2 m, s in [-300..+340])
  // =========================================================================
  const upS0 = -300, upS1 = 340;
  const uW = RAIL_UPPER_HALF_W;
  const uY = RAIL_UPPER_Y;

  // Signature Japanese steel-blue box-girder (#46729c): underside soffit + bold left/right outer fascia beams,
  // leaving the upper track trough recessed so dark gravel ballast, sleepers & gleaming twin steel rails shine cleanly!
  orientedBox(blueSteel, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, upS0, upS1, uY - 2.35, uY + 0.16, -uW - 0.30, uW + 0.30, 3);
  orientedBox(blueSteel, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, upS0, upS1, uY + 0.16, uY + 0.62, -uW - 0.30, -uW + 0.18, 2);
  orientedBox(blueSteel, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, upS0, upS1, uY + 0.16, uY + 0.62, uW - 0.18, uW + 0.30, 2);
  // Crisp slim light-grey concrete upper noise parapet + pale metal coping atop the blue steel flange
  orientedBox(conc, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, upS0, upS1, uY + 0.62, uY + 1.28, -uW - 0.24, -uW + 0.14, 2);
  orientedBox(conc, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, upS0, upS1, uY + 0.62, uY + 1.28, uW - 0.14, uW + 0.24, 2);
  orientedBox(silver, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, upS0, upS1, uY + 1.28, uY + 1.40, -uW - 0.26, -uW + 0.16, 1);
  orientedBox(silver, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, upS0, upS1, uY + 1.28, uY + 1.40, uW - 0.16, uW + 0.26, 1);

  // Upper viaduct ballasted twin tracks + gleaming steel rails
  orientedBox(ballast, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, upS0, upS1, uY + 0.18, uY + 0.34, -uW + 0.3, uW - 0.3, 3);
  for (const tLat of [-2.25, 2.25]) {
    orientedBox(rail, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, upS0, upS1, uY + 0.34, uY + 0.46, tLat - gaugeHalf - 0.045, tLat - gaugeHalf + 0.045, 2);
    orientedBox(rail, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, upS0, upS1, uY + 0.34, uY + 0.46, tLat + gaugeHalf - 0.045, tLat + gaugeHalf + 0.045, 2);
    const [x0, z0] = upperRailPos(-260, tLat);
    const [x1, z1] = upperRailPos(280, tLat);
    dark.tube([[x0, uY + 5.45, z0], [x1, uY + 5.45, z1]], 0.022, 4);
    dark.tube([[x0, uY + 6.20, z0], [x1, uY + 6.20, z1]], 0.020, 4);
  }
  // Upper viaduct sleepers (subtle cross-ties along the crossing span)
  for (let s = -120; s <= 120; s += 2.2) {
    for (const tLat of [-2.25, 2.25]) {
      orientedBox(sleeper, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, s - 0.12, s + 0.12, uY + 0.31, uY + 0.37, tLat - 1.0, tLat + 1.0, 1);
    }
  }

  // Heavy Cylindrical Concrete Support Piers + T-Head Hammer Cap Beams (skipping track hits!)
  for (let s = -260; s <= 280; s += 24) {
    // Shift piers right around the crossing so they stand cleanly between/outside the lower tracks
    const pierS = Math.abs(s) < 16 ? (s < 0 ? -20 : 20) : s;
    const [px, pz] = upperRailPos(pierS, 0);
    // Single massive cylindrical concrete column OR twin columns + broad T-head cap supporting the blue girder
    conc.cylinder(px, -0.4, pz, 1.38, 1.24, uY - 2.9, 14);
    orientedBox(conc, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, pierS - 1.15, pierS + 1.15, uY - 3.35, uY - 2.10, -uW + 0.6, uW - 0.6, 2);
  }

  // Upper Viaduct Overhead Steel Catenary Portal Gantries every 28 m
  for (let s = -252; s <= 280; s += 28) {
    addCatenaryGantry(steel, silver, RAIL_CENTER, RAIL_UPPER_DIR, RAIL_UPPER_RIGHT, s, uY + 0.25, -uW + 0.15, uW - 0.15, 6.1);
  }

  // =========================================================================
  // 3. DENSE 4-8 STORY MESHY PBR JAPANESE RAILWAY-SIDE APARTMENT BLOCKS (ALL 4 QUADRANTS!)
  // =========================================================================
  const lowerAngle = Math.atan2(RAIL_LOWER_DIR[1], RAIL_LOWER_DIR[0]);

  const corridorBlocks: [s: number, lat: number, w: number, d: number, floors: number, matIdx: number][] = [
    // NW side (lat > 0): keep s ∈ [-48..+24] strictly <= 3 stories (h <= 9.6 m) so View 2 sees 100% unobstructed
    // over them onto the full horizontal blue steel viaduct (y = 12.2 m), while View 3 gets rich sculpted roofs & facades!
    [-68, 25.5, 13.0, 10.5, 5, 4],
    [-54, 25.5, 12.0, 10.5, 4, 0],
    [-38, 25.5, 10.2,  9.2, 3, 4],
    [-24, 26.0, 10.0,  9.0, 3, 0],
    // Compact foreground parking lot pocket right at s ∈ [-12..+8], lat ∈ [18..28]
    [ 16, 26.0, 10.2,  9.2, 3, 3],
    [ 34, 26.5, 12.5, 10.5, 5, 1],
    [ 50, 26.0, 12.0, 10.2, 5, 5],
    [ 66, 26.0, 13.0, 11.0, 6, 0],
    [ 84, 26.5, 12.5, 10.5, 5, 3],
    [100, 26.5, 14.0, 12.0, 7, 4],
    // Tightly packed apartments filling the right-side patch beside/under the far-right viaduct pier!
    [  0, 48.0, 12.5, 11.0, 4, 0],
    [ 16, 52.0, 13.0, 11.0, 5, 3],
    [ 30, 46.0, 13.0, 11.0, 5, 2],
    [ 44, 42.0, 13.5, 11.5, 6, 6],
    [ 64, 42.0, 12.5, 11.0, 5, 1],
    [ 82, 42.5, 14.5, 12.0, 7, 2],
    [102, 42.5, 13.5, 11.5, 6, 5],
    [ 48, 56.5, 14.0, 11.5, 6, 1],
    [ 68, 56.5, 14.0, 11.5, 6, 4],

    // SE side (lat < 0): Foreground bottom-center & bottom-right of View 3 + sunlit backdrop behind blue viaduct in View 2!
    [-64, -26.5, 13.0, 11.0, 5, 0],
    [-48, -26.5, 12.5, 10.5, 6, 4],
    [-33, -27.0, 12.5, 10.5, 6, 0],
    [ 10, -27.5, 12.5, 11.0, 6, 2],
    [ 26, -27.0, 13.0, 11.0, 5, 3],
    [ 42, -26.5, 12.5, 10.5, 5, 0],
    [ 58, -26.0, 12.0, 10.5, 4, 5],
    [ 74, -26.5, 14.0, 11.5, 7, 1],
    [ 92, -27.0, 13.0, 11.0, 6, 4],
    [108, -27.5, 15.5, 13.5, 8, 2],
    // Second & third rows behind SE
    [-54, -43.0, 14.5, 12.0, 7, 2],
    [-34, -43.5, 13.5, 11.5, 6, 0],
    [-14, -44.0, 14.0, 11.5, 6, 1],
    [  8, -44.5, 15.0, 12.5, 7, 6],
    [ 28, -43.5, 13.5, 11.5, 6, 0],
    [ 48, -43.5, 14.5, 12.0, 7, 1],
    [ 68, -44.0, 16.0, 13.5, 8, 2],
    [ 90, -44.5, 15.0, 12.5, 7, 4],
    [-26, -61.0, 16.0, 13.5, 8, 0],
    [ -4, -61.0, 15.0, 12.5, 7, 1],
    [ 18, -61.0, 16.0, 13.5, 8, 2],
    [ 40, -61.0, 15.0, 12.5, 7, 6],
    [ 64, -61.0, 16.0, 13.5, 8, 0],
  ];

  const pickRailArchetype = (fl: number, variant: number): MeshyBuildingId => {
    if (fl <= 3) {
      const low: MeshyBuildingId[] = ["jp_machiya_alley_3f", "jp_house_kawara_2f_b", "jp_house_kawara_2f_a"];
      return low[variant % low.length];
    }
    if (fl === 4) {
      return variant % 2 === 0 ? "jp_commercial_back_4f" : "jp_apt_cream_5f";
    }
    if (fl === 5) {
      const mid5: MeshyBuildingId[] = ["jp_apt_cream_5f", "jp_apt_brick_6f", "jp_commercial_back_4f"];
      return mid5[variant % mid5.length];
    }
    if (fl === 6) {
      const mid6: MeshyBuildingId[] = ["jp_apt_brick_6f", "jp_apt_grey_7f", "jp_apt_cream_5f"];
      return mid6[variant % mid6.length];
    }
    if (fl === 7) {
      return variant % 2 === 0 ? "jp_apt_grey_7f" : "jp_office_midrise_8f";
    }
    return variant % 3 === 0 ? "jp_apt_grey_7f" : "jp_office_midrise_8f";
  };

  for (let bi = 0; bi < corridorBlocks.length; bi++) {
    const [s, lat, w, d, fl, mIdx] = corridorBlocks[bi];
    const [bx, bz] = lowerRailPos(s, lat);
    if (!isClearOfRailway(bx, bz, Math.max(w, d) * 0.50)) continue;
    const archId = pickRailArchetype(fl, bi + mIdx);
    const targetH = fl <= 3 ? Math.min(9.5, fl * 3.05) : fl * 2.98 + 0.8;
    const yaw = -lowerAngle + ((bi + mIdx) % 4) * (Math.PI * 0.5);
    placeMeshyBuilding(parent, archId, bx, bz, { w, d, h: targetH, yaw });
  }

  // Foreground Compact Parking Lot (`s ∈ [-13..+5], lat ∈ [18..28]`, ALL 5 parked cars clearly visible beside tracks in View 3!)
  const [lotX, lotZ] = lowerRailPos(-4, 22.5);
  if (isClearOfRailway(lotX, lotZ, 3.5)) {
    orientedBox(railBatch.get(M.urbanDryAsphalt), RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, -13.5, 5.5, -0.08, 0.04, 17.8, 28.5, 2);
    const white = railBatch.get(M.tokyoHvacWhite);
    for (let ps = -11.8; ps <= 3.8; ps += 2.75) {
      orientedBox(white, RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT, ps - 0.06, ps + 0.06, 0.04, 0.065, 19.2, 23.8, 1);
    }
    if (sedanGlbAvailable) {
      for (let ci = 0; ci < 5; ci++) {
        const [cx, cz] = lowerRailPos(-10.4 + ci * 2.75, 21.6);
        const car = new GLTFModel("meshy/jp_sedan.glb");
        const sc = 2.15;
        car.position.set(cx, 0.04 + 0.296 * sc - 0.015, cz);
        car.rotation.y = -lowerAngle + Math.PI * 0.5;
        car.scale.set(sc, sc, sc);
        parent.add(car);
      }
    }
  }

  railBatch.flushInto(parent, "tokyo_railway_viaduct");
  bldgBatch.flushInto(parent, "tokyo_railway_apartments");

  return new RailwayTrainSystem(parent, M);
}
