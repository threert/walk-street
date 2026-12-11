// Living Tokyo Open-World Systems (`living.ts`):
//   1. Sweeping 3-Branch Multi-Level Curved Shuto Expressway Interchange (`sampleCatmullRom` matching `rewind_f01.jpg`)
//   2. Hero Street Real Meshy PBR Japanese Sedans (`meshy/jp_sedan.glb`) — ZERO boxy cars!
//   3. Express Traffic along ALL 3 curved Shuto Expressway decks (sculpted multi-material sedans/SUVs/taxis + glowing lights!)
//   4. Hero Street Rigged & Motion-Captured Clothed Tokyo Pedestrians (`meshy/jp_ped_*_walk.glb`) — stride-locked skeletal walk cycles!

import {
  Color,
  GLTFModel,
  Group,
  InstancedMesh,
  MeshStandardMaterial,
  type BufferGeometry,
  type Object3D,
} from "@threert/scene";
import { MaterialBatcher, MeshBuilder, MultiMatBuilder, makeRng, type V3 } from "./builder.ts";
import type { StreetMaterials } from "./materials.ts";

export interface SplinePoint {
  pos: V3;
  tangent: V3;
  right: V3;
  s: number;
}

interface SplineLut {
  len: number;
  count: number;
  data: Float32Array;
}

/** Catmull-Rom 3D cubic spline sampler for sweeping curved Shuto Expressway viaducts & interchange ramps. */
export function sampleCatmullRom(pts: V3[], samples: number): SplinePoint[] {
  const out: SplinePoint[] = [];
  const n = pts.length;
  if (n < 2) return out;
  const get = (i: number): V3 => pts[Math.max(0, Math.min(n - 1, i))];
  const evalAt = (t: number): V3 => {
    const seg = Math.min(n - 2, Math.floor(t * (n - 1)));
    const u = t * (n - 1) - seg;
    const u2 = u * u, u3 = u2 * u;
    const p0 = get(seg - 1), p1 = get(seg), p2 = get(seg + 1), p3 = get(seg + 2);
    const cr = (a: number, b: number, c: number, d: number) =>
      0.5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (-a + 3 * b - 3 * c + d) * u3);
    return [cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1]), cr(p0[2], p1[2], p2[2], p3[2])];
  };
  let accumS = 0;
  let prev: V3 | null = null;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const pos = evalAt(t);
    const pA = evalAt(Math.max(0, t - 0.002));
    const pB = evalAt(Math.min(1, t + 0.002));
    const tx = pB[0] - pA[0], ty = pB[1] - pA[1], tz = pB[2] - pA[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    const tangent: V3 = [tx / tl, ty / tl, tz / tl];
    const rx = -tangent[2], rz = tangent[0];
    const rl = Math.hypot(rx, rz) || 1;
    const right: V3 = [rx / rl, 0, rz / rl];
    if (prev) accumS += Math.hypot(pos[0] - prev[0], pos[1] - prev[1], pos[2] - prev[2]);
    out.push({ pos, tangent, right, s: accumS });
    prev = pos;
  }
  return out;
}

function buildSplineLut(curve: SplinePoint[], count = 256): SplineLut {
  const len = curve[curve.length - 1].s || 1;
  const data = new Float32Array(count * 7);
  for (let i = 0; i < count; i++) {
    const targetS = (i / (count - 1)) * len;
    let lo = 0, hi = curve.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (curve[mid].s <= targetS) lo = mid; else hi = mid;
    }
    const a = curve[lo], b = curve[hi];
    const f = (targetS - a.s) / Math.max(1e-5, b.s - a.s);
    const tx = a.tangent[0] + (b.tangent[0] - a.tangent[0]) * f;
    const tz = a.tangent[2] + (b.tangent[2] - a.tangent[2]) * f;
    const hLen = Math.hypot(tx, tz) || 1;
    const ntx = tx / hLen, ntz = tz / hLen;
    const o = i * 7;
    data[o + 0] = a.pos[0] + (b.pos[0] - a.pos[0]) * f;
    data[o + 1] = a.pos[1] + (b.pos[1] - a.pos[1]) * f;
    data[o + 2] = a.pos[2] + (b.pos[2] - a.pos[2]) * f;
    data[o + 3] = -ntz; // right.x
    data[o + 4] = ntx;  // right.z
    data[o + 5] = ntx;  // sin(yaw)
    data[o + 6] = ntz;  // cos(yaw)
  }
  return { len, count, data };
}

/** Returns the 3 sampled Shuto Expressway splines (used both by viaduct geometry baking and live vehicle traffic). */
export function sampleExpresswayCurves(): SplinePoint[][] {
  const mainPts: V3[] = [
    [ 540, 16.5, -160],
    [ 445, 16.5,   20],
    [ 365, 16.5,  160],
    [ 285, 16.5,  265],
    [ 160, 16.5,  395],
    [ -60, 16.5,  535],
    [-340, 16.5,  680],
  ];
  const rampAPts: V3[] = [
    [ 315, 16.6,  215],
    [ 345, 17.8,  285],
    [ 415, 18.8,  365],
    [ 520, 18.6,  425],
    [ 680, 18.0,  445],
    [ 860, 17.5,  420],
  ];
  const rampBPts: V3[] = [
    [ 165, 13.8,  385],
    [ 255, 14.0,  330],
    [ 350, 14.2,  295],
    [ 475, 14.6,  258],
    [ 650, 15.0,  218],
  ];
  return [
    sampleCatmullRom(mainPts, 84),
    sampleCatmullRom(rampAPts, 56),
    sampleCatmullRom(rampBPts, 48),
  ];
}

/**
 * Sweeps the dramatic 3-branch curved multi-level Shuto Expressway JCT interchange across View 1's midground!
 * Returns all 3 sampled splines so live expressway vehicles flow across every sweeping curve & ramp!
 */
export function buildSplineExpressway(parent: Object3D, M: StreetMaterials): SplinePoint[][] {
  const [mainCurve, rampACurve, rampBCurve] = sampleExpresswayCurves();

  const batch = new MaterialBatcher();
  const deck = batch.get(M.tokyoAvenueMat);
  const conc = batch.get(M.viaductPierConcrete);
  const steel = batch.get(M.tokyoHvacSteel);
  const silver = batch.get(M.tokyoPipeSilver);
  const sign = batch.get(M.tokyoBusGreen);

  const sweepDeck = (spCurve: SplinePoint[], halfW: number, slabH: number, wallH: number, withMedian: boolean, pierStep: number) => {
    const wallT = 0.45;
    for (let i = 0; i < spCurve.length - 1; i++) {
      const a = spCurve[i], b = spCurve[i + 1];
      const pt = (sp: SplinePoint, offR: number, offY: number): V3 => [
        sp.pos[0] + sp.right[0] * offR,
        sp.pos[1] + offY,
        sp.pos[2] + sp.right[2] * offR,
      ];
      // Grazing-reflective dark asphalt deck
      deck.quad(pt(a, -halfW, 0), pt(a, halfW, 0), pt(b, halfW, 0), pt(b, -halfW, 0), [0, i * 0.25, 1, (i + 1) * 0.25]);
      // Underside concrete box girder
      conc.quad(pt(a, halfW, -slabH), pt(a, -halfW, -slabH), pt(b, -halfW, -slabH), pt(b, halfW, -slabH));
      // Outer parapet walls
      conc.quad(pt(a, -halfW, -slabH), pt(a, -halfW, wallH), pt(b, -halfW, wallH), pt(b, -halfW, -slabH));
      conc.quad(pt(a, halfW, wallH), pt(a, halfW, -slabH), pt(b, halfW, -slabH), pt(b, halfW, wallH));
      // Inner parapet walls & crisp top coping rails (catches bright golden rim highlights in View 1!)
      conc.quad(pt(a, -halfW + wallT, wallH), pt(a, -halfW + wallT, 0), pt(b, -halfW + wallT, 0), pt(b, -halfW + wallT, wallH));
      silver.quad(pt(a, -halfW, wallH), pt(a, -halfW + wallT, wallH), pt(b, -halfW + wallT, wallH), pt(b, -halfW, wallH));
      conc.quad(pt(a, halfW - wallT, 0), pt(a, halfW - wallT, wallH), pt(b, halfW - wallT, wallH), pt(b, halfW - wallT, 0));
      silver.quad(pt(a, halfW - wallT, wallH), pt(a, halfW, wallH), pt(b, halfW, wallH), pt(b, halfW - wallT, wallH));
      if (withMedian) {
        conc.quad(pt(a, -0.26, 0.78), pt(a, 0.26, 0.78), pt(b, 0.26, 0.78), pt(b, -0.26, 0.78));
      }
    }
    // Piers, curved highway light standards & overhead green expressway sign gantries
    for (let i = 3; i < spCurve.length - 2; i += pierStep) {
      const sp = spCurve[i];
      const topY = sp.pos[1] - slabH;
      conc.cylinder(sp.pos[0], -0.5, sp.pos[2], 1.45, 1.25, topY + 0.5, 10);
      // Curved highway light mast on outer parapet
      const lx = sp.pos[0] + sp.right[0] * (halfW - 0.2), lz = sp.pos[2] + sp.right[2] * (halfW - 0.2);
      steel.cylinder(lx, sp.pos[1] + wallH, lz, 0.09, 0.06, 6.8, 5);
      steel.tube([[lx, sp.pos[1] + wallH + 6.7, lz], [lx - sp.right[0] * 2.2, sp.pos[1] + wallH + 7.2, lz - sp.right[2] * 2.2]], 0.05, 4);
      if (withMedian && i % (pierStep * 3) === 3) {
        const gy = sp.pos[1] + 6.0;
        const ax = sp.pos[0] - sp.right[0] * halfW, az = sp.pos[2] - sp.right[2] * halfW;
        const bx = sp.pos[0] + sp.right[0] * halfW, bz = sp.pos[2] + sp.right[2] * halfW;
        steel.cylinder(ax, sp.pos[1] + wallH, az, 0.16, 0.16, 5.5, 5);
        steel.cylinder(bx, sp.pos[1] + wallH, bz, 0.16, 0.16, 5.5, 5);
        steel.tube([[ax, gy, az], [bx, gy, bz]], 0.14, 5);
        sign.box(sp.pos[0] - 3.4, gy - 0.7, sp.pos[2] - 0.25, sp.pos[0] + 3.4, gy + 0.8, sp.pos[2] + 0.25, 1);
      }
    }
  };

  sweepDeck(mainCurve, 8.6, 1.35, 1.15, true, 4);
  sweepDeck(rampACurve, 5.4, 1.10, 1.05, false, 4);
  sweepDeck(rampBCurve, 5.0, 1.05, 1.00, false, 4);

  batch.flushInto(parent, "tokyo_shuto_viaduct");
  return [mainCurve, rampACurve, rampBCurve];
}

// --- Sculpted Multi-Material Expressway Vehicle Archetypes (for high-altitude sweeping Shuto Expressway traffic!) ---

interface VehicleMaterials {
  paint: MeshStandardMaterial;
  glass: MeshStandardMaterial;
  rubberTrim: MeshStandardMaterial;
  alloyChrome: MeshStandardMaterial;
}

interface CompiledVehicle {
  parts: { geometry: BufferGeometry; material: MeshStandardMaterial; isPaint: boolean }[];
}

function loftBodyProfile(b: MeshBuilder, secs: [number, number, number, number, number][]) {
  for (let i = 0; i < secs.length - 1; i++) {
    const [z0, yb0, yt0, wb0, wt0] = secs[i];
    const [z1, yb1, yt1, wb1, wt1] = secs[i + 1];
    b.quad([-wt0, yt0, z0], [ wt0, yt0, z0], [ wt1, yt1, z1], [-wt1, yt1, z1]);
    b.quad([ wb0, yb0, z0], [-wb0, yb0, z0], [-wb1, yb1, z1], [ wb1, yb1, z1]);
    b.quad([ wb0, yb0, z0], [ wb1, yb1, z1], [ wt1, yt1, z1], [ wt0, yt0, z0]);
    b.quad([-wb1, yb1, z1], [-wb0, yb0, z0], [-wt0, yt0, z0], [-wt1, yt1, z1]);
  }
  const f = secs[secs.length - 1];
  b.quad([-f[3], f[1], f[0]], [f[3], f[1], f[0]], [f[4], f[2], f[0]], [-f[4], f[2], f[0]]);
  const r = secs[0];
  b.quad([r[3], r[1], r[0]], [-r[3], r[1], r[0]], [-r[4], r[2], r[0]], [r[4], r[2], r[0]]);
}

function compileExpresswaySedan(mats: VehicleMaterials): CompiledVehicle {
  const mb = new MultiMatBuilder();
  const body = mb.get(mats.paint);
  const glass = mb.get(mats.glass);
  const trim = mb.get(mats.rubberTrim);
  loftBodyProfile(body, [
    [-2.22, 0.26, 0.86, 0.80, 0.82],
    [-1.94, 0.20, 0.92, 0.89, 0.88],
    [ 1.24, 0.20, 0.90, 0.90, 0.88],
    [ 2.02, 0.24, 0.78, 0.86, 0.82],
    [ 2.24, 0.30, 0.60, 0.78, 0.76],
  ]);
  loftBodyProfile(body, [
    [-1.56, 0.88, 0.94, 0.84, 0.76],
    [-0.96, 0.90, 1.42, 0.84, 0.68],
    [ 0.42, 0.89, 1.43, 0.85, 0.68],
    [ 1.18, 0.86, 0.90, 0.84, 0.78],
  ]);
  glass.quad([-0.72, 0.91, 1.15], [ 0.72, 0.91, 1.15], [ 0.64, 1.41, 0.44], [-0.64, 1.41, 0.44]);
  glass.quad([ 0.68, 0.92, -1.52], [-0.68, 0.92, -1.52], [-0.62, 1.40, -0.94], [ 0.62, 1.40, -0.94]);
  glass.quad([ 0.82, 0.91, -1.16], [ 0.83, 0.91,  0.96], [ 0.71, 1.39,  0.38], [ 0.71, 1.39, -0.92]);
  glass.quad([-0.83, 0.91,  0.96], [-0.82, 0.91, -1.16], [-0.71, 1.39, -0.92], [-0.71, 1.39,  0.38]);
  trim.box(-0.90, 0.18, -2.24, 0.90, 0.32, 2.26, 1);
  const { parts } = mb.buildParts();
  return {
    parts: parts.map((p) => ({ geometry: p.geometry, material: p.material, isPaint: p.material === mats.paint })),
  };
}

function makeHeadlightGeometry() {
  const b = new MeshBuilder();
  b.quad([-0.74, 0.56, 2.25], [-0.42, 0.56, 2.25], [-0.42, 0.72, 2.25], [-0.74, 0.72, 2.25]);
  b.quad([ 0.42, 0.56, 2.25], [ 0.74, 0.56, 2.25], [ 0.74, 0.72, 2.25], [ 0.42, 0.72, 2.25]);
  return b.toGeometry();
}

function makeTaillightGeometry() {
  const b = new MeshBuilder();
  b.quad([-0.40, 0.58, -2.25], [-0.78, 0.58, -2.25], [-0.78, 0.76, -2.25], [-0.40, 0.76, -2.25]);
  b.quad([ 0.78, 0.58, -2.25], [ 0.40, 0.58, -2.25], [ 0.40, 0.76, -2.25], [ 0.78, 0.76, -2.25]);
  return b.toGeometry();
}

interface HeroStreetCar {
  model: GLTFModel;
  laneX: number;
  z0: number;
  zMin: number;
  zMax: number;
  dir: 1 | -1;
  speed: number;
  y: number;
}

interface HeroPedestrian {
  model: GLTFModel;
  lut: SplineLut;
  s0: number;
  dir: 1 | -1;
  speed: number;
  strideLen: number;
  phase: number;
}

export class LivingTokyoSystem {
  private readonly luts: SplineLut[];
  private readonly carMeshes: InstancedMesh[] = [];
  private readonly headMesh: InstancedMesh;
  private readonly tailMesh: InstancedMesh;
  private readonly headMat: MeshStandardMaterial;
  private readonly tailMat: MeshStandardMaterial;

  private readonly carCount = 420;
  private readonly carCurveIdx: Uint8Array;
  private readonly carDir: Int8Array;
  private readonly carLane: Float32Array;
  private readonly carS0: Float32Array;
  private readonly carSpeed: Float32Array;

  private readonly heroCars: HeroStreetCar[] = [];
  private readonly heroPeds: HeroPedestrian[] = [];
  private time = 0;

  constructor(parent: Object3D, _M: StreetMaterials | null, curves: SplinePoint[][], enableHeroLiving = true) {
    this.luts = curves.map((c) => buildSplineLut(c, 256));
    const rng = makeRng(20261210);
    const group = new Group();
    group.name = "living_tokyo_ecs";
    parent.add(group);

    // 1. Live Expressway Traffic gliding smoothly along all 3 sweeping Shuto Expressway curves!
    const paint = new MeshStandardMaterial({ name: "shutoCarPaint", color: 0xffffff, roughness: 0.14, metalness: 0.52 });
    const glass = new MeshStandardMaterial({ name: "shutoCarGlass", color: 0x071018, roughness: 0.03, metalness: 0.14 });
    const rubber = new MeshStandardMaterial({ name: "shutoCarRubber", color: 0x14161a, roughness: 0.85, metalness: 0.04 });
    const alloy = new MeshStandardMaterial({ name: "shutoCarAlloy", color: 0xd0d6de, roughness: 0.24, metalness: 0.85 });
    const compiled = compileExpresswaySedan({ paint, glass, rubberTrim: rubber, alloyChrome: alloy });

    this.headMat = new MeshStandardMaterial({
      name: "shutoHeadlights",
      color: 0xfff6dc,
      emissive: new Color(0xfff0c8),
      emissiveIntensity: 680,
      roughness: 0.15,
    });
    this.tailMat = new MeshStandardMaterial({
      name: "shutoTaillights",
      color: 0xff2218,
      emissive: new Color(0xff1e14),
      emissiveIntensity: 480,
      roughness: 0.18,
    });

    const C = this.carCount;
    this.carCurveIdx = new Uint8Array(C);
    this.carDir = new Int8Array(C);
    this.carLane = new Float32Array(C);
    this.carS0 = new Float32Array(C);
    this.carSpeed = new Float32Array(C);

    const palette = [0xd8dde4, 0x222832, 0x8e98a4, 0x1e2c42, 0x722026, 0xbec2c8, 0x2c343e, 0xe8e6e0];
    for (let i = 0; i < C; i++) {
      const ci = i < 240 ? 0 : i < 330 ? 1 : 2;
      this.carCurveIdx[i] = Math.min(ci, this.luts.length - 1);
      const lut = this.luts[this.carCurveIdx[i]];
      if (ci === 0) {
        const laneIdx = i % 4;
        this.carDir[i] = laneIdx < 2 ? 1 : -1;
        this.carLane[i] = laneIdx === 0 ? -5.6 : laneIdx === 1 ? -2.2 : laneIdx === 2 ? 2.2 : 5.6;
      } else {
        const laneIdx = i % 2;
        this.carDir[i] = laneIdx === 0 ? 1 : -1;
        this.carLane[i] = laneIdx === 0 ? -2.1 : 2.1;
      }
      this.carS0[i] = rng.range(0, lut.len);
      this.carSpeed[i] = rng.range(18.0, 26.5);
    }

    for (let pi = 0; pi < compiled.parts.length; pi++) {
      const part = compiled.parts[pi];
      const im = new InstancedMesh(part.geometry, part.material, C);
      im.name = `shuto_expressway_car_p${pi}`;
      if (part.isPaint) {
        for (let i = 0; i < C; i++) {
          im.setColorAt(i, new Color(palette[Math.floor(rng.next() * palette.length)]));
        }
      }
      group.add(im);
      this.carMeshes.push(im);
    }

    this.headMesh = new InstancedMesh(makeHeadlightGeometry(), this.headMat, C);
    this.headMesh.name = "shuto_car_headlights";
    this.headMesh.castShadow = false;
    this.tailMesh = new InstancedMesh(makeTaillightGeometry(), this.tailMat, C);
    this.tailMesh.name = "shuto_car_taillights";
    this.tailMesh.castShadow = false;
    group.add(this.headMesh, this.tailMesh);

    // 2. Hero 1m Shopping Street Real GLB Vehicles (`meshy/jp_sedan.glb`) & Real Rigged Pedestrians (`UAL1_Standard.glb`)!
    if (enableHeroLiving) {
      // 2 realistic Meshy 7.5 PBR Japanese sedans cruising calmly along Aoyama-Koji street (ZERO boxy cars!)
      // jp_sedan.glb bounds: length along X = 1.904, minY = -0.296 -> scale = 2.30 (4.38 m long), y = roadY + 0.666
      const carSpecs: { laneX: number; z0: number; dir: 1 | -1; speed: number }[] = [
        { laneX: -1.15, z0: 14.5, dir: -1, speed: 5.2 }, // cruising gently South beyond crosswalk!
        { laneX:  1.15, z0: 30.0, dir:  1, speed: 5.8 }, // cruising gently North toward T-junction!
      ];
      for (let i = 0; i < carSpecs.length; i++) {
        const sp = carSpecs[i];
        const sc = 2.28;
        const m = new GLTFModel("meshy/jp_sedan.glb");
        m.name = `hero_street_jp_sedan_${i}`;
        m.movable = true;
        m.scale.set(sc, sc, sc);
        group.add(m);
        this.heroCars.push({
          model: m,
          laneX: sp.laneX,
          z0: sp.z0,
          zMin: -36,
          zMax: 42,
          dir: sp.dir,
          speed: sp.speed,
          y: 0.03 + 0.296 * sc - 0.015,
        });
      }

      // 7 Rigged & Motion-Captured Clothed Tokyo Pedestrians (`meshy/jp_ped_*_walk.glb`)
      // Walking along smooth closed Catmull-Rom sidewalk & crosswalk loops with stride-locked skeletal animation!
      const loopA = buildSplineLut(
        sampleCatmullRom(
          [
            [-4.25, 0.15, -28.5],
            [-4.20, 0.15, -18.5],
            [-4.32, 0.15, -9.5],
            [-3.75, 0.12, -2.4],
            [-1.20, 0.04, -1.3],
            [ 1.60, 0.04, -1.2],
            [ 3.85, 0.14, -2.2],
            [ 4.28, 0.15, -10.5],
            [ 4.22, 0.15, -20.5],
            [ 3.80, 0.14, -28.8],
            [ 0.00, 0.04, -30.2],
            [-3.80, 0.14, -29.8],
            [-4.25, 0.15, -28.5],
          ],
          320,
        ),
        320,
      );
      const loopB = buildSplineLut(
        sampleCatmullRom(
          [
            [ 4.32, 0.15, -16.0],
            [ 4.28, 0.15,  -6.5],
            [ 4.45, 0.15,   2.8],
            [ 7.20, 0.15,   5.7],
            [13.80, 0.15,   6.0],
            [15.40, 0.15,   7.1],
            [12.50, 0.15,   7.8],
            [ 6.80, 0.15,   7.6],
            [ 4.35, 0.15,  11.2],
            [ 4.30, 0.15,  21.5],
            [ 1.20, 0.04,  24.2],
            [-3.95, 0.14,  23.6],
            [-4.38, 0.15,  13.5],
            [-4.30, 0.15,   2.5],
            [-2.10, 0.04,   1.4],
            [ 2.10, 0.04,   1.3],
            [ 4.25, 0.15,  -3.5],
            [ 4.32, 0.15, -16.0],
          ],
          384,
        ),
        384,
      );
      const loopC = buildSplineLut(
        sampleCatmullRom(
          [
            [-4.42, 0.15, -23.0],
            [-4.35, 0.15, -11.0],
            [-4.40, 0.15,   2.0],
            [-4.36, 0.15,  15.5],
            [-3.80, 0.14,  25.0],
            [ 0.20, 0.04,  26.2],
            [ 4.10, 0.14,  24.8],
            [ 4.38, 0.15,  14.0],
            [ 4.32, 0.15,   0.5],
            [ 4.26, 0.15, -12.5],
            [ 4.20, 0.15, -23.5],
            [ 0.40, 0.04, -25.6],
            [-3.90, 0.14, -24.8],
            [-4.42, 0.15, -23.0],
          ],
          360,
        ),
        360,
      );

      const WALK_CLIP = "Armature|walking_man|baselayer";
      const pedSpecs: { file: string; scale: number; lut: SplineLut; u0: number; dir: 1 | -1; speed: number; stride: number }[] = [
        { file: "meshy/jp_ped_trench_f_walk.glb", scale: 1.0,  lut: loopA, u0: 0.04, dir:  1, speed: 1.18, stride: 1.26 },
        { file: "meshy/jp_ped_coat_m_walk.glb",   scale: 1.0,  lut: loopA, u0: 0.28, dir:  1, speed: 1.26, stride: 1.36 },
        { file: "meshy/jp_ped_jacket_m_walk.glb", scale: 0.99, lut: loopB, u0: 0.03, dir:  1, speed: 1.24, stride: 1.34 },
        { file: "meshy/jp_ped_trench_f_walk.glb", scale: 0.98, lut: loopB, u0: 0.52, dir: -1, speed: 1.14, stride: 1.24 },
        { file: "meshy/jp_ped_coat_m_walk.glb",   scale: 1.02, lut: loopC, u0: 0.06, dir:  1, speed: 1.26, stride: 1.38 },
        { file: "meshy/jp_ped_jacket_m_walk.glb", scale: 1.01, lut: loopC, u0: 0.48, dir: -1, speed: 1.22, stride: 1.33 },
        { file: "meshy/jp_ped_trench_f_walk.glb", scale: 1.01, lut: loopA, u0: 0.78, dir:  1, speed: 1.16, stride: 1.25 },
      ];
      for (let i = 0; i < pedSpecs.length; i++) {
        const sp = pedSpecs[i];
        const phase = i * 0.37;
        const m = new GLTFModel(sp.file, { animation: { clip: WALK_CLIP, time: phase, loop: true } });
        m.name = `hero_tokyo_commuter_${i}`;
        m.movable = true;
        if (sp.scale !== 1) m.scale.set(sp.scale, sp.scale, sp.scale);
        group.add(m);
        this.heroPeds.push({
          model: m,
          lut: sp.lut,
          s0: sp.u0 * sp.lut.len,
          dir: sp.dir,
          speed: sp.speed,
          strideLen: sp.stride,
          phase,
        });
      }
    }

    this.seekTo(0, false);
  }

  update(dt: number, nightMode: boolean) {
    this.seekTo(this.time + dt, nightMode);
  }

  seekTo(t: number, nightMode: boolean) {
    this.time = t;
    this.headMat.emissiveIntensity = nightMode ? 520 : 380;
    this.tailMat.emissiveIntensity = nightMode ? 360 : 260;

    // 1. Update Shuto Expressway spline vehicles
    const baseArr = this.carMeshes[0].instanceMatrix.array as Float32Array;
    const headArr = this.headMesh.instanceMatrix.array as Float32Array;
    const tailArr = this.tailMesh.instanceMatrix.array as Float32Array;
    const C = this.carCount;
    for (let i = 0; i < C; i++) {
      const lut = this.luts[this.carCurveIdx[i]];
      const dir = this.carDir[i];
      let rel = (this.carS0[i] + dir * this.carSpeed[i] * t) % lut.len;
      if (rel < 0) rel += lut.len;
      const li = Math.min(lut.count - 1, ((rel / lut.len) * (lut.count - 1)) | 0) * 7;
      const lane = this.carLane[i];
      const x = lut.data[li + 0] + lut.data[li + 3] * lane;
      const y = lut.data[li + 1] + 0.02;
      const z = lut.data[li + 2] + lut.data[li + 4] * lane;
      const sinY = lut.data[li + 5] * dir;
      const cosY = lut.data[li + 6] * dir;
      const o = i * 16;
      baseArr[o + 0] = cosY;  baseArr[o + 1] = 0; baseArr[o + 2] = -sinY; baseArr[o + 3] = 0;
      baseArr[o + 4] = 0;     baseArr[o + 5] = 1; baseArr[o + 6] = 0;     baseArr[o + 7] = 0;
      baseArr[o + 8] = sinY;  baseArr[o + 9] = 0; baseArr[o + 10] = cosY; baseArr[o + 11] = 0;
      baseArr[o + 12] = x;    baseArr[o + 13] = y; baseArr[o + 14] = z;   baseArr[o + 15] = 1;
    }
    this.carMeshes[0].instanceMatrix.needsUpdate = true;
    for (let pi = 1; pi < this.carMeshes.length; pi++) {
      (this.carMeshes[pi].instanceMatrix.array as Float32Array).set(baseArr);
      this.carMeshes[pi].instanceMatrix.needsUpdate = true;
    }
    headArr.set(baseArr);
    tailArr.set(baseArr);
    this.headMesh.instanceMatrix.needsUpdate = true;
    this.tailMesh.instanceMatrix.needsUpdate = true;

    // 2. Update Hero Street Meshy 7.5 Japanese Sedans
    for (const car of this.heroCars) {
      const span = car.zMax - car.zMin;
      let rel = (car.z0 - car.zMin + car.dir * car.speed * t) % span;
      if (rel < 0) rel += span;
      const z = car.zMin + rel;
      car.model.position.set(car.laneX, car.y, z);
      // jp_sedan.glb nose is along +X -> rotate +PI/2 to face -Z or -PI/2 to face +Z
      car.model.rotation.y = car.dir > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
    }

    // 3. Update Rigged Tokyo Pedestrians along smooth closed Catmull-Rom sidewalk circuits (stride-locked walk cycle!)
    const WALK_CLIP = "Armature|walking_man|baselayer";
    const CLIP_DUR = 1.0667;
    for (const p of this.heroPeds) {
      const lut = p.lut;
      const dist = p.speed * t;
      let rel = (p.s0 + p.dir * dist) % lut.len;
      if (rel < 0) rel += lut.len;
      const fIdx = (rel / lut.len) * (lut.count - 1);
      const i0 = Math.min(lut.count - 1, fIdx | 0);
      const i1 = Math.min(lut.count - 1, i0 + 1);
      const frac = fIdx - i0;
      const o0 = i0 * 7, o1 = i1 * 7;
      const x = lut.data[o0 + 0] + (lut.data[o1 + 0] - lut.data[o0 + 0]) * frac;
      const y = lut.data[o0 + 1] + (lut.data[o1 + 1] - lut.data[o0 + 1]) * frac;
      const z = lut.data[o0 + 2] + (lut.data[o1 + 2] - lut.data[o0 + 2]) * frac;
      const sinY = (lut.data[o0 + 5] + (lut.data[o1 + 5] - lut.data[o0 + 5]) * frac) * p.dir;
      const cosY = (lut.data[o0 + 6] + (lut.data[o1 + 6] - lut.data[o0 + 6]) * frac) * p.dir;
      p.model.position.set(x, y, z);
      p.model.rotation.y = Math.atan2(sinY, cosY);
      p.model.animation = {
        clip: WALK_CLIP,
        time: p.phase + (dist / p.strideLen) * CLIP_DUR,
        loop: true,
      };
    }
  }
}
