// WalkRT v2 High-Precision Urban Props with Real Structural Grounding:
// Every fixture mounts via chamfered concrete footings, grout expansion seams, bolted steel flanges,
// oxidized hex anchor bolts, stiffening gussets, and recessed tree grates — zero poles poked into bare ground!
import { Color, Group, InstancedMesh, PointLight, SpotLight, type Object3D } from "@threert/scene";
import { ATLAS_RECTS, ATLAS_SIZE } from "./atlas-rects.ts";
import { MaterialBatcher, MeshBuilder, atlasUV, makeRng, type V3 } from "./builder.ts";
import type { StreetMaterials } from "./materials.ts";

const uv = (key: string) => atlasUV(ATLAS_RECTS[key], ATLAS_SIZE);

/** Structural mounting footing pad (chamfered concrete apron + dark recessed grout joint + bolted steel flange + 4 hex bolts). */
export function addAnchoredPad(
  batch: MaterialBatcher,
  M: StreetMaterials,
  x: number,
  y0: number,
  z: number,
  padHalf = 0.27,
  flangeHalf = 0.19,
  withBolts = true,
) {
  const seam = batch.get(M.mortarSeam);
  const pad = batch.get(M.gutterConcrete);
  const iron = batch.get(M.castIronWeathered);
  const bolt = batch.get(M.rustBoltSteel);

  // Dark recessed mortar/expansion seam cutting cleanly into surrounding pavers
  seam.box(x - padHalf - 0.022, y0 - 0.005, z - padHalf - 0.022, x + padHalf + 0.022, y0 + 0.008, z + padHalf + 0.022, 1);
  // Stepped chamfered concrete foundation pad (+3.2 cm proud of pavers)
  pad.chamferBox(x - padHalf, y0 - 0.01, z - padHalf, x + padHalf, y0 + 0.032, z + padHalf, 0.012);
  // Thin leveling grout shim under steel flange
  seam.box(x - flangeHalf - 0.008, y0 + 0.03, z - flangeHalf - 0.008, x + flangeHalf + 0.008, y0 + 0.037, z + flangeHalf + 0.008, 1);
  // Heavy weathered cast-iron base flange plate (2.4 cm thick)
  iron.chamferBox(x - flangeHalf, y0 + 0.036, z - flangeHalf, x + flangeHalf, y0 + 0.06, z + flangeHalf, 0.006);

  if (withBolts) {
    const bo = flangeHalf - 0.042;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        bolt.hexBolt(x + sx * bo, y0 + 0.06, z + sz * bo, 0.014, 0.013);
      }
    }
  }
  return y0 + 0.06;
}

/** Builds a detailed urban street tree in a recessed chamfered granite tree well with slotted iron grate & root flare. */
export function addStreetTree(
  batch: MaterialBatcher,
  M: StreetMaterials,
  x: number,
  y0: number,
  z: number,
  height: number,
  seed: number,
  rtBarkOut?: unknown[],
) {
  const r = makeRng(seed);
  const bark = batch.get(M.bark);
  const iron = batch.get(M.castIronWeathered);
  const soil = batch.get(M.soil);
  const curb = batch.get(M.curb);
  const seam = batch.get(M.mortarSeam);

  // Recessed outer expansion groove cutting into interlocking sidewalk pavers
  seam.box(x - 0.83, y0 - 0.005, z - 0.83, x + 0.83, y0 + 0.006, z + 0.83, 1);
  // 4-piece chamfered granite curb surround with dark recessed miter/corner joints
  const o = 0.81, inn = 0.67;
  curb.chamferBox(x - o, y0 - 0.02, z - o, x + o, y0 + 0.068, z - inn, 0.015);
  curb.chamferBox(x - o, y0 - 0.02, z + inn, x + o, y0 + 0.068, z + o, 0.015);
  curb.chamferBox(x - o, y0 - 0.02, z - inn + 0.008, x - inn, y0 + 0.068, z + inn - 0.008, 0.015);
  curb.chamferBox(x + inn, y0 - 0.02, z - inn + 0.008, x + o, y0 + 0.068, z + inn - 0.008, 0.015);

  // Sunken dark damp soil/mulch bed (-4 cm below sidewalk!)
  soil.box(x - inn, y0 - 0.06, z - inn, x + inn, y0 - 0.012, z + inn, 1);
  // Inner cast-iron angle seat frame + bolted two-half slotted tree grate flush inside the granite surround!
  iron.box(x - inn, y0 + 0.008, z - inn, x + inn, y0 + 0.028, z - inn + 0.045, 1);
  iron.box(x - inn, y0 + 0.008, z + inn - 0.045, x + inn, y0 + 0.028, z + inn, 1);
  iron.box(x - inn, y0 + 0.008, z - inn, x - inn + 0.045, y0 + 0.028, z + inn, 1);
  iron.box(x + inn - 0.045, y0 + 0.008, z - inn, x + inn, y0 + 0.028, z + inn, 1);
  // Circular trunk collar ring in center of grate
  iron.annulus(x, y0 + 0.008, z, 0.25, 0.30, 0.022, 20);
  // Slotted iron grate bars radiating around trunk collar
  for (let i = -5; i <= 5; i++) {
    const off = i * 0.115;
    if (Math.abs(off) > 0.28) {
      iron.box(x - inn + 0.04, y0 + 0.012, z + off - 0.015, x + inn - 0.04, y0 + 0.028, z + off + 0.015, 1);
    } else {
      iron.box(x - inn + 0.04, y0 + 0.012, z + off - 0.015, x - 0.29, y0 + 0.028, z + off + 0.015, 1);
      iron.box(x + 0.29, y0 + 0.012, z + off - 0.015, x + inn - 0.04, y0 + 0.028, z + off + 0.015, 1);
    }
  }
  // 4 root-flare buttresses anchoring trunk naturally into soil bed
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + r.range(-0.2, 0.2);
    bark.tube([
      [x + Math.cos(a) * 0.08, y0 + 0.22, z + Math.sin(a) * 0.08],
      [x + Math.cos(a) * 0.22, y0 - 0.02, z + Math.sin(a) * 0.22],
    ], [0.065, 0.032], 6);
  }

  // Slender, organically curving Japanese zelkova trunk (proportional to Tokyo sidewalks — NOT oversized!)
  const trunkH = height * 0.34;
  const archTowardRoad = x < 0 ? 1 : -1;
  const leanX = archTowardRoad * r.range(0.14, 0.24);
  const leanZ = r.range(-0.12, 0.12);
  const trunkPts: V3[] = [
    [x, y0 - 0.02, z],
    [x + leanX * 0.25 + r.range(-0.04, 0.04), y0 + trunkH * 0.32, z + leanZ * 0.3],
    [x + leanX * 0.68 + r.range(-0.04, 0.04), y0 + trunkH * 0.68, z + leanZ * 0.72],
    [x + leanX, y0 + trunkH, z + leanZ],
  ];
  if (rtBarkOut) {
    // Engine-native GPU adaptive ray-traced 3D furrowed bark SDF trunk (sub-mm bark ridges < 10m, 1-step far!)
    rtBarkOut.push({ x, y0: y0 - 0.02, z, height: trunkH + 0.08, r0: 0.165, r1: 0.095, bendX: leanX * 0.45, material: 0 });
    // Upper collar joint bridging procedural SDF trunk top into upper branching fork cleanly
    bark.tube([
      [x + leanX * 0.45, y0 + trunkH - 0.12, z + leanX * 0.45 * 0.6],
      trunkPts[3],
    ], [0.098, 0.092], 10);
  } else {
    bark.tube(trunkPts, [0.165, 0.135, 0.11, 0.092], 12);
  }

  // Curved V-folded botanical leaf-bough card (natural small zelkova foliage scale — 0.60..0.95 m!)
  const leafB = batch.get(M.foliageCard);
  const addLeafBough = (orig: V3, dirX: number, dirY: number, dirZ: number, len: number, wid: number, roll: number) => {
    const dl = Math.hypot(dirX, dirY, dirZ) || 1;
    const fx = dirX / dl, fy = dirY / dl, fz = dirZ / dl;
    const ux = Math.abs(fy) < 0.9 ? 0 : 1, uy = Math.abs(fy) < 0.9 ? 1 : 0, uz = 0;
    let rx = fy * uz - fz * uy, ry = fz * ux - fx * uz, rz = fx * uy - fy * ux;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; ry /= rl; rz /= rl;
    let bx = ry * fz - rz * fy, by = rz * fx - rx * fz, bz = rx * fy - ry * fx;
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const sx = (rx * cr + bx * sr) * (wid * 0.5);
    const sy = (ry * cr + by * sr) * (wid * 0.5);
    const sz = (rz * cr + bz * sr) * (wid * 0.5);
    const vx = (bx * cr - rx * sr) * (wid * 0.14);
    const vy = (by * cr - ry * sr) * (wid * 0.14);
    const vz = (bz * cr - rz * sr) * (wid * 0.14);

    const p0: V3 = orig;
    const p1: V3 = [orig[0] + fx * len, orig[1] + fy * len, orig[2] + fz * len];
    const l0: V3 = [p0[0] - sx + vx, p0[1] - sy + vy, p0[2] - sz + vz];
    const l1: V3 = [p1[0] - sx + vx, p1[1] - sy + vy, p1[2] - sz + vz];
    const r0: V3 = [p0[0] + sx + vx, p0[1] + sy + vy, p0[2] + sz + vz];
    const r1: V3 = [p1[0] + sx + vx, p1[1] + sy + vy, p1[2] + sz + vz];
    leafB.quad(l0, p0, p1, l1, [0, 0, 0.5, 1]);
    leafB.quad(p0, r0, r1, p1, [0.5, 0, 1, 1]);
  };

  const fork = trunkPts[3];
  const nMain = 6;
  for (let b = 0; b < nMain; b++) {
    const baseAng = (b / nMain) * Math.PI * 2 + r.range(-0.22, 0.22);
    const roadBias = Math.cos(baseAng) * archTowardRoad > 0 ? 1.25 : 0.78;
    const reach = height * r.range(0.26, 0.36) * roadBias;
    const rise = height * r.range(0.36, 0.56);
    // Organically arched 4-point sinuous limb (no stiff straight sticks!)
    const p1: V3 = [
      fork[0] + Math.cos(baseAng + 0.12) * reach * 0.34,
      fork[1] + rise * 0.44,
      fork[2] + Math.sin(baseAng + 0.12) * reach * 0.34,
    ];
    const p2: V3 = [
      fork[0] + Math.cos(baseAng - 0.08) * reach * 0.72,
      fork[1] + rise * 0.78,
      fork[2] + Math.sin(baseAng - 0.08) * reach * 0.72,
    ];
    const tip: V3 = [
      fork[0] + Math.cos(baseAng) * reach,
      fork[1] + rise,
      fork[2] + Math.sin(baseAng) * reach,
    ];
    bark.tube([fork, p1, p2, tip], [0.058, 0.042, 0.026, 0.012], 7);

    // Delicate crooked secondary twigs + fine natural-scale leaf sprays (0.58..0.95 m!)
    for (let s = 0; s < 6; s++) {
      const sa = baseAng + (s - 2.5) * 0.52 + r.range(-0.22, 0.22);
      const sr = reach * r.range(0.24, 0.46);
      const orig = s < 2 ? p1 : s < 4 ? p2 : tip;
      const midSub: V3 = [
        orig[0] + Math.cos(sa + 0.15) * sr * 0.52,
        orig[1] + r.range(0.12, 0.48),
        orig[2] + Math.sin(sa + 0.15) * sr * 0.52,
      ];
      const subTip: V3 = [
        orig[0] + Math.cos(sa) * sr,
        orig[1] + r.range(0.22, 0.75),
        orig[2] + Math.sin(sa) * sr,
      ];
      bark.tube([orig, midSub, subTip], [0.018, 0.012, 0.006], 5);

      for (let c = 0; c < 6; c++) {
        const ca = sa + r.range(-1.4, 1.4);
        const cy = r.range(-0.28, 0.62);
        const anchor: V3 = [
          (c < 2 ? midSub[0] : subTip[0]) + r.range(-0.28, 0.28),
          (c < 2 ? midSub[1] : subTip[1]) + r.range(-0.20, 0.24),
          (c < 2 ? midSub[2] : subTip[2]) + r.range(-0.28, 0.28),
        ];
        const bLen = r.range(0.62, 0.98);
        const bWid = bLen * r.range(0.86, 1.12);
        addLeafBough(anchor, Math.cos(ca), cy, Math.sin(ca), bLen, bWid, r.range(-0.95, 0.95));
      }
    }
  }
}

/**
 * Hero Close-Up 3D Micro-Geometry Sidewalk Bricks via ThreeRT InstancedMesh!
 * Lays ~2,600 individual 3D chamfered clay bricks (21x10cm running bond) with +-2.5mm height/tilt settlement jitter
 * and brick-by-brick natural clay color variation over a dark sand-mortar bed (zero extra BLAS bloat!).
 */
export function add3DHeroBrickPavers(parent: Object3D, M: StreetMaterials) {
  const SH = 0.15;
  const r = makeRng(88421);
  // Single chamfered clay brick geometry (20.4 x 9.6 x 2.4 cm -> leaves 6mm recessed dark sand joints!)
  const brickB = new MeshBuilder();
  brickB.chamferBox(-0.102, -0.014, -0.048, 0.102, 0.009, 0.048, 0.0045, 0.4);
  const brickGeo = brickB.toGeometry();
  const brickMat = M.heroBrick;

  const transforms: { x: number; y: number; z: number; rx: number; rz: number; ry: number; col: [number, number, number] }[] = [];
  const zStart = -23.5, zEnd = -10.2;
  const rowStep = 0.104;
  const colStep = 0.212;
  let rowIdx = 0;

  const pushBrick = (x: number, z: number, ryBase = 0) => {
    if (Math.hypot(x + 3.22, z + 18.0) < 0.30) return;
    if (Math.hypot(x + 3.22, z + 13.2) < 0.30) return;
    if (Math.abs(x + 3.55) < 0.84 && Math.abs(z + 15.2) < 0.84) return;
    // Aged Japanese kiln-fired terracotta / warm brown / weathered charcoal-buff brick palette!
    const pick = r.next();
    let br = 0.58, bg = 0.39, bb = 0.33; // warm rose-terracotta
    if (pick < 0.30) { br = 0.46; bg = 0.34; bb = 0.29; }       // deep weathered clay brown
    else if (pick < 0.55) { br = 0.52; bg = 0.46; bb = 0.41; }  // muted granite-buff brick
    else if (pick < 0.72) { br = 0.36; bg = 0.33; bb = 0.31; }  // soot-darkened charcoal brick
    const tint = r.range(0.82, 1.12);
    const wallAO = x < -5.5 ? 0.72 + ((x + 6.02) / 0.52) * 0.28 : 1.0;
    const lampAO = Math.min(1, Math.hypot(x + 3.22, z + 18.0) / 0.85) * 0.34 + 0.66;
    const k = tint * wallAO * lampAO;
    transforms.push({
      x,
      y: SH + r.range(-0.0022, 0.0028),
      z,
      rx: r.range(-0.018, 0.018),
      rz: r.range(-0.016, 0.016),
      ry: ryBase + r.range(-0.014, 0.014),
      col: [Math.min(1, br * k), Math.min(1, bg * k), Math.min(1, bb * k)],
    });
  };

  for (let z = zStart; z < zEnd; z += rowStep) {
    const stagger = (rowIdx % 2) * (colStep * 0.5);
    // Main sidewalk field (building wall x=-6.02 to tactile strip x=-3.66)
    for (let x = -6.02 + stagger; x < -3.72; x += colStep) {
      pushBrick(x, z, 0);
    }
    // Tight continuous curb-edge soldier course (between tactile strip x=-3.30 and granite curb x=-2.97 -> ZERO gaps!)
    pushBrick(-3.135, z, 0);
    rowIdx++;
  }

  const inst = new InstancedMesh(brickGeo, brickMat, transforms.length);
  inst.name = "hero_3d_sidewalk_bricks";
  const arr = inst.instanceMatrix.array;
  const c = new Color();
  for (let i = 0; i < transforms.length; i++) {
    const t = transforms[i];
    const cx = Math.cos(t.rx), sx = Math.sin(t.rx);
    const cy = Math.cos(t.ry), sy = Math.sin(t.ry);
    const cz = Math.cos(t.rz), sz = Math.sin(t.rz);
    const o = i * 16;
    arr[o] = cy * cz; arr[o + 1] = sz; arr[o + 2] = -sy; arr[o + 3] = 0;
    arr[o + 4] = -sz; arr[o + 5] = cx * cz; arr[o + 6] = sx; arr[o + 7] = 0;
    arr[o + 8] = sy; arr[o + 9] = -sx; arr[o + 10] = cx * cy; arr[o + 11] = 0;
    arr[o + 12] = t.x; arr[o + 13] = t.y; arr[o + 14] = t.z; arr[o + 15] = 1;
    c.setRGB(t.col[0], t.col[1], t.col[2]);
    inst.setColorAt(i, c);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  parent.add(inst);
}

/** Tiny moss & urban weed tufts sprouting naturally out of concrete joints, hydrant pads & tree wells! */
export function addCurbWeeds(batch: MaterialBatcher, M: StreetMaterials, spots: [number, number, number][]) {
  const r = makeRng(44123);
  for (const [cx, cy, cz] of spots) {
    for (let k = 0; k < 14; k++) {
      const a = r.range(0, Math.PI * 2);
      const rad = r.range(0.02, 0.16);
      const bx = cx + Math.cos(a) * rad, bz = cz + Math.sin(a) * rad;
      const h = r.range(0.035, 0.105);
      const lean = r.range(0.015, 0.055);
      const w = r.range(0.006, 0.013);
      const lb = batch.get(M.leafMats[Math.floor(r.next() * 3)]);
      const dx = Math.cos(a) * lean, dz = Math.sin(a) * lean;
      const sx = -Math.sin(a) * w, sz = Math.cos(a) * w;
      lb.tri([bx - sx, cy, bz - sz], [bx + sx, cy, bz + sz], [bx + dx, cy + h, bz + dz]);
    }
  }
}

// ---------------------------------------------------------------- Procedural A/B Counterparts for all Meshy 7.5 Hero Props!
/** Procedural Japanese Red Pillar Postbox (郵便ポスト) — A/B comparison counterpart to meshy/postbox_jp.glb. */
export function addProcPostbox(batch: MaterialBatcher, M: StreetMaterials, x: number, y0: number, z: number) {
  const iron = batch.get(M.darkIron);
  const red = batch.get(M.canvasBurgundy);
  const steel = batch.get(M.brushedSteel);
  iron.cylinder(x, y0, z, 0.095, 0.085, 0.68, 12);
  red.chamferBox(x - 0.24, y0 + 0.68, z - 0.24, x + 0.24, y0 + 1.38, z + 0.24, 0.022);
  red.chamferBox(x - 0.26, y0 + 1.36, z - 0.26, x + 0.26, y0 + 1.44, z + 0.26, 0.02);
  steel.box(x - 0.25, y0 + 1.18, z - 0.14, x - 0.23, y0 + 1.24, z + 0.14, 1);
}

/** Procedural Vintage Delivery Scooter — A/B comparison counterpart to meshy/scooter_cub.glb. */
export function addProcScooter(batch: MaterialBatcher, M: StreetMaterials, x: number, y0: number, z: number, yaw: number) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const T = (lx: number, ly: number, lz: number): V3 => [x + lx * cy - lz * sy, y0 + ly, z + lx * sy + lz * cy];
  const tire = batch.get(M.darkFrame);
  const body = batch.get(M.canvasTeal);
  const cream = batch.get(M.canvasCream);
  const chrome = batch.get(M.brushedSteel);
  const leather = batch.get(M.interiorWood);
  for (const wx of [-0.56, 0.56]) {
    const pts: V3[] = [];
    for (let k = 0; k <= 14; k++) {
      const a = (k / 14) * Math.PI * 2;
      pts.push(T(wx + Math.cos(a) * 0.27, 0.27 + Math.sin(a) * 0.27, 0));
    }
    tire.tube(pts, 0.055, 6);
  }
  body.tube([T(-0.62, 0.52, 0), T(0.02, 0.44, 0), T(0.42, 0.78, 0)], [0.14, 0.12, 0.09], 8);
  cream.tube([T(0.32, 0.34, -0.18), T(0.46, 0.82, -0.16), T(0.46, 0.82, 0.16), T(0.32, 0.34, 0.18)], 0.035, 6);
  leather.tube([T(-0.34, 0.72, 0), T(0.06, 0.72, 0)], [0.12, 0.09], 8);
  chrome.tube([T(-0.56, 0.26, 0.14), T(0.12, 0.22, 0.14)], 0.032, 6);
  chrome.tube([T(0.42, 0.96, -0.32), T(0.42, 0.96, 0.32)], 0.016, 6);
}

/** Procedural Single Cast-Iron Fire Hydrant — A/B comparison counterpart to meshy/hydrant_jp.glb. */
export function addProcHydrant(batch: MaterialBatcher, M: StreetMaterials, x: number, y0: number, z: number) {
  const red = batch.get(M.canvasBurgundy);
  const iron = batch.get(M.castIronWeathered);
  red.cylinder(x, y0, z, 0.14, 0.125, 0.62, 14);
  red.cylinder(x, y0 + 0.62, z, 0.155, 0.155, 0.055, 14);
  red.sphere(x, y0 + 0.68, z, 0.12, 12, 6, [0, 0, 1, 1], 0.65);
  iron.cylinder(x, y0 + 0.75, z, 0.035, 0.035, 0.06, 6);
  red.tube([[x - 0.19, y0 + 0.48, z], [x + 0.19, y0 + 0.48, z]], 0.052, 8);
  iron.tube([[x, y0 + 0.48, z - 0.17], [x, y0 + 0.48, z + 0.17]], 0.042, 8);
}

/** Procedural Terracotta Planter with Shrub/Hydrangea — A/B comparison counterpart to meshy hydrangea & olive planters. */
export function addProcPlanter(batch: MaterialBatcher, M: StreetMaterials, x: number, y0: number, z: number, height: number, isFlower: boolean) {
  const pot = batch.get(isFlower ? M.interiorWood : M.gutterConcrete);
  const soil = batch.get(M.soil);
  const r = makeRng(Math.round((x * 31 + z * 17) * 100));
  const potH = height * 0.42;
  pot.cylinder(x, y0, z, 0.18, 0.24, potH, 14);
  soil.cylinder(x, y0 + potH - 0.04, z, 0.22, 0.22, 0.04, 12);
  for (let k = 0; k < 22; k++) {
    const a = r.range(0, Math.PI * 2);
    const rad = r.range(0.05, 0.28);
    const h = potH + r.range(0.08, height * 0.58);
    const lb = batch.get(M.leafMats[Math.floor(r.next() * 3)]);
    lb.sphere(x + Math.cos(a) * rad, y0 + h, z + Math.sin(a) * rad, r.range(0.08, 0.14), 7, 5);
  }
}

/** Scatters tiny curled dry autumn leaves tucked organically along the L-gutter curb seams & tree grates! */
export function addFallenLeaves(batch: MaterialBatcher, M: StreetMaterials, seed = 7741) {
  const r = makeRng(seed);
  const SH = 0.15;
  for (let i = 0; i < 240; i++) {
    const side = r.next() < 0.5 ? -1 : 1;
    const z = r.range(-34, 34);
    if (Math.abs(z) < 2.8) continue;
    const onCurbGutter = r.next() < 0.65;
    const x = onCurbGutter ? side * r.range(2.42, 2.72) : side * r.range(3.05, 4.1);
    const y = onCurbGutter ? -0.012 + (2.75 - Math.abs(x)) * 0.045 : SH + 0.005;
    const lb = batch.get(M.fallenLeafMats[Math.floor(r.next() * M.fallenLeafMats.length)]);
    const ang = r.range(0, Math.PI * 2);
    const len = r.range(0.045, 0.085);
    const wid = len * 0.48;
    const dx = Math.cos(ang) * len, dz = Math.sin(ang) * len;
    const sx = -Math.sin(ang) * wid, sz = Math.cos(ang) * wid;
    const p0: V3 = [x, y + 0.004, z];
    const p1: V3 = [x + dx * 0.5 - sx, y + 0.014, z + dz * 0.5 - sz];
    const p2: V3 = [x + dx, y + 0.006, z + dz];
    const p3: V3 = [x + dx * 0.5 + sx, y + 0.012, z + dz * 0.5 + sz];
    lb.quad(p0, p1, p2, p3);
  }
}

/** Procedural fallback bicycle (for distant slots; hero foreground bicycles use Meshy 7.5 GLB!). */
export function addBicycle(
  batch: MaterialBatcher,
  M: StreetMaterials,
  x: number,
  y0: number,
  z: number,
  yaw: number,
  frameHex: number,
) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const T = (lx: number, ly: number, lz: number): V3 => [
    x + lx * cy - lz * sy,
    y0 + ly,
    z + lx * sy + lz * cy,
  ];
  const tire = batch.get(M.darkFrame);
  const chrome = batch.get(M.brushedSteel);
  const leather = batch.get(M.interiorWood);
  const frameMat = frameHex === 0 ? M.anodizedBronze : frameHex === 1 ? M.darkIron : M.warmBrass;
  const frame = batch.get(frameMat);

  for (const wx of [-0.52, 0.52]) {
    const rimPts: V3[] = [];
    for (let k = 0; k <= 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      rimPts.push(T(wx + Math.cos(a) * 0.33, 0.33 + Math.sin(a) * 0.33, 0));
    }
    tire.tube(rimPts, 0.024, 5);
    for (let s = 0; s < 8; s++) {
      const a = (s / 8) * Math.PI;
      chrome.tube([
        T(wx + Math.cos(a) * 0.31, 0.33 + Math.sin(a) * 0.31, 0),
        T(wx - Math.cos(a) * 0.31, 0.33 - Math.sin(a) * 0.31, 0),
      ], 0.004, 4);
    }
  }
  const bb = T(-0.08, 0.28, 0);
  const seatTop = T(-0.22, 0.78, 0);
  const headTop = T(0.36, 0.82, 0);
  const headBot = T(0.39, 0.68, 0);
  const rearHub = T(-0.52, 0.33, 0);
  const frontHub = T(0.52, 0.33, 0);
  frame.tube([bb, seatTop], 0.017, 5);
  frame.tube([bb, headBot], 0.018, 5);
  frame.tube([seatTop, headTop], 0.016, 5);
  frame.tube([headTop, headBot], 0.02, 5);
  frame.tube([rearHub, bb], 0.013, 5);
  frame.tube([rearHub, seatTop], 0.012, 5);
  frame.tube([headBot, frontHub], 0.015, 5);
  const stem = T(0.34, 0.98, 0);
  chrome.tube([headTop, stem], 0.013, 5);
  chrome.tube([T(0.28, 0.99, -0.25), stem, T(0.28, 0.99, 0.25)], 0.012, 5);
  chrome.tube([seatTop, T(-0.24, 0.89, 0)], 0.013, 5);
  leather.tube([T(-0.34, 0.9, 0), T(-0.15, 0.9, 0)], [0.055, 0.028], 6);
  // Rear kickstand resting firmly on pavement!
  chrome.tube([rearHub, T(-0.56, 0.0, 0.14)], 0.009, 4);
  chrome.tube([rearHub, T(-0.56, 0.0, -0.14)], 0.009, 4);
  chrome.tube([T(-0.56, 0.008, -0.14), T(-0.56, 0.008, 0.14)], 0.009, 4);
}

/** Sidewalk bistro café table with cast-iron weighted tripod/disc foot, chairs with rubber foot caps & warm brass lamp. */
export function addCafeTableSet(
  batch: MaterialBatcher,
  M: StreetMaterials,
  x: number,
  y0: number,
  z: number,
  rotY: number,
) {
  const iron = batch.get(M.darkIron);
  const weathered = batch.get(M.castIronWeathered);
  const wood = batch.get(M.interiorWood);
  const brass = batch.get(M.warmBrass);
  const bulb = batch.get(M.cafePendant);

  // Weighted stepped cast-iron pedestal base with rubber leveling pads (smooth 28-segment curves for close-up inspection)
  weathered.cylinder(x, y0, z, 0.25, 0.22, 0.022, 28);
  weathered.cylinder(x, y0 + 0.022, z, 0.18, 0.08, 0.045, 24);
  iron.cylinder(x, y0 + 0.065, z, 0.028, 0.024, 0.665, 14);
  iron.cylinder(x, y0 + 0.71, z, 0.08, 0.14, 0.02, 14);
  wood.cylinder(x, y0 + 0.73, z, 0.34, 0.34, 0.032, 32);
  brass.cylinder(x, y0 + 0.728, z, 0.345, 0.345, 0.034, 32, false);

  brass.cylinder(x + 0.05, y0 + 0.76, z - 0.04, 0.045, 0.035, 0.02, 10);
  brass.cylinder(x + 0.05, y0 + 0.78, z - 0.04, 0.01, 0.01, 0.16, 8);
  bulb.sphere(x + 0.05, y0 + 0.96, z - 0.04, 0.042, 10, 6);
  brass.cylinder(x + 0.05, y0 + 0.96, z - 0.04, 0.085, 0.045, 0.065, 12, false);

  for (const side of [-1, 1]) {
    const cx = x + Math.cos(rotY) * side * 0.56;
    const cz = z + Math.sin(rotY) * side * 0.56;
    for (const [dx, dz] of [[-0.16, -0.16], [0.16, -0.16], [0.16, 0.16], [-0.16, 0.16]]) {
      // Rubber foot ferrule on pavement
      weathered.cylinder(cx + dx, y0, cz + dz, 0.016, 0.014, 0.024, 6);
      iron.cylinder(cx + dx, y0 + 0.024, cz + dz, 0.012, 0.012, 0.426, 6);
    }
    wood.cylinder(cx, y0 + 0.45, cz, 0.2, 0.2, 0.025, 14);
    const bx = cx + Math.cos(rotY) * side * 0.18;
    const bz = cz + Math.sin(rotY) * side * 0.18;
    const tx = -Math.sin(rotY) * 0.16;
    const tz = Math.cos(rotY) * 0.16;
    iron.tube([[bx - tx, y0 + 0.45, bz - tz], [bx - tx, y0 + 0.84, bz - tz], [bx + tx, y0 + 0.84, bz + tz], [bx + tx, y0 + 0.45, bz + tz]], 0.012, 5);
    wood.cbox(bx, y0 + 0.74, bz, Math.abs(tx) * 2 + 0.04, 0.12, Math.abs(tz) * 2 + 0.04);
  }
}

/** Wooden A-frame sidewalk chalkboard menu easel with rubber foot caps & brass hinge/stay chain. */
export function addMenuEasel(
  batch: MaterialBatcher,
  M: StreetMaterials,
  x: number,
  y0: number,
  z: number,
  yaw: number,
  menuKey: string,
) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const T = (lx: number, ly: number, lz: number): V3 => [
    x + lx * cy - lz * sy,
    y0 + ly,
    z + lx * sy + lz * cy,
  ];
  const wood = batch.get(M.interiorWood);
  const iron = batch.get(M.darkIron);
  const brass = batch.get(M.warmBrass);
  const face = batch.get(M.atlasMatte);
  const r = uv(menuKey);
  const w = 0.26, h = 0.86, spread = 0.24;

  for (const s of [-1, 1]) {
    // Rubber leveling foot caps
    iron.tube([T(-w, 0, s * spread), T(-w, 0.035, s * spread * 0.96)], 0.022, 5);
    iron.tube([T(w, 0, s * spread), T(w, 0.035, s * spread * 0.96)], 0.022, 5);
    wood.tube([T(-w, 0.03, s * spread * 0.96), T(-w, h, s * 0.02)], 0.018, 5);
    wood.tube([T(w, 0.03, s * spread * 0.96), T(w, h, s * 0.02)], 0.018, 5);
    wood.tube([T(-w, h, s * 0.02), T(w, h, s * 0.02)], 0.018, 5);
    wood.tube([T(-w, 0.14, s * spread * 0.85), T(w, 0.14, s * spread * 0.85)], 0.014, 5);
  }
  // Brass side stay chains preventing easel from splaying
  brass.cable(T(-w, 0.34, -spread * 0.6), T(-w, 0.34, spread * 0.6), 0.05, 0.005, 6);
  brass.cable(T(w, 0.34, -spread * 0.6), T(w, 0.34, spread * 0.6), 0.05, 0.005, 6);

  const p0 = T(-w + 0.02, 0.16, spread * 0.8);
  const p1 = T(w - 0.02, 0.16, spread * 0.8);
  const p2 = T(w - 0.02, h - 0.03, 0.03);
  const p3 = T(-w + 0.02, h - 0.03, 0.03);
  face.quad(p0, p1, p2, p3, r);
  const b0 = T(w - 0.02, 0.16, -spread * 0.8);
  const b1 = T(-w + 0.02, 0.16, -spread * 0.8);
  const b2 = T(-w + 0.02, h - 0.03, -0.03);
  const b3 = T(w - 0.02, h - 0.03, -0.03);
  face.quad(b0, b1, b2, b3, r);
}

/** Backlit Japanese urban vending machine mounted on concrete anti-tip curb blocks & seismic anchor feet! */
export function addVendingMachine(
  batch: MaterialBatcher,
  M: StreetMaterials,
  lights: Object3D,
  x: number,
  y0: number,
  z: number,
  facingX: 1 | -1,
) {
  const body = batch.get(M.plasterTrim);
  const dark = batch.get(M.darkFrame);
  const concrete = batch.get(M.gutterConcrete);
  const iron = batch.get(M.castIronWeathered);
  const front = batch.get(M.atlasVendingLit);
  const w = 0.68, h = 1.84, d = 1.06;

  // Concrete seismic leveling blocks + steel anchor L-brackets (classic Japanese vending machine grounding!)
  concrete.chamferBox(x - w / 2 - 0.04, y0, z - d / 2 - 0.04, x + w / 2 + 0.04, y0 + 0.055, z + d / 2 + 0.04, 0.012);
  for (const sx of [-w / 2 + 0.08, w / 2 - 0.08]) {
    for (const sz of [-d / 2 + 0.12, d / 2 - 0.12]) {
      iron.cylinder(x + sx, y0 + 0.05, z + sz, 0.032, 0.026, 0.045, 8);
    }
  }
  const by = y0 + 0.08;
  body.box(x - w / 2, by, z - d / 2, x + w / 2, by + h, z + d / 2, 1.5);
  dark.box(x - w / 2 + 0.02, by - 0.02, z - d / 2 + 0.02, x + w / 2 - 0.02, by + 0.04, z + d / 2 - 0.02, 1);

  const fx = x + facingX * (w / 2 + 0.008);
  const r = uv("vending_front");
  if (facingX === 1) {
    front.quad([fx, by + 0.56, z + d / 2 - 0.07], [fx, by + 0.56, z - d / 2 + 0.07], [fx, by + h - 0.08, z - d / 2 + 0.07], [fx, by + h - 0.08, z + d / 2 - 0.07], r);
    dark.box(fx - 0.02, by + 0.14, z - d / 2 + 0.12, fx + 0.01, by + 0.44, z + d / 2 - 0.12, 1);
  } else {
    front.quad([fx, by + 0.56, z - d / 2 + 0.07], [fx, by + 0.56, z + d / 2 - 0.07], [fx, by + h - 0.08, z + d / 2 - 0.07], [fx, by + h - 0.08, z - d / 2 + 0.07], r);
    dark.box(fx - 0.01, by + 0.14, z - d / 2 + 0.12, fx + 0.02, by + 0.44, z + d / 2 - 0.12, 1);
  }

  const pl = new PointLight(0xdceeff, 85, 6.5);
  pl.radius = 0.35;
  pl.position.set(x + facingX * 0.65, by + 1.25, z);
  pl.userData = { group: "sign", baseIntensity: 85 };
  lights.add(pl);
}

/**
 * Architectural Cast-Iron Pedestrian Street Lamp with FULL Civil-Engineering Grounding:
 * Recessed grout expansion seam -> chamfered concrete footing pad -> bolted steel flange plate ->
 * 4 hex anchor bolts & washers -> 4 welded triangular gusset ribs -> stepped pedestal with bolted wiring hatch!
 */
export function addPedestrianLamp(
  batch: MaterialBatcher,
  M: StreetMaterials,
  lights: Object3D,
  x: number,
  y0: number,
  z: number,
  armDirX: number,
) {
  const iron = batch.get(M.darkIron);
  const weathered = batch.get(M.castIronWeathered);
  const brass = batch.get(M.warmBrass);
  const bolt = batch.get(M.rustBoltSteel);
  const seam = batch.get(M.mortarSeam);
  const globe = batch.get(M.streetLampGlobe);

  // 1. Concrete foundation pad, recessed grout joint, bolted cast-iron flange & 4 oxidized hex anchor bolts!
  const yFlange = addAnchoredPad(batch, M, x, y0, z, 0.27, 0.19, true);

  // 2. Stepped cast-iron pedestal collar + 4 welded triangular stiffening gusset fins!
  weathered.cylinder(x, yFlange, z, 0.155, 0.135, 0.09, 12);
  for (let g = 0; g < 4; g++) {
    weathered.gusset(x, yFlange, z, (g * Math.PI) / 2, 0.12, 0.18, 0.14, 0.016);
  }
  // Fluted cast-iron base pedestal + recessed bolted electrical access hatch
  iron.cylinder(x, yFlange + 0.09, z, 0.13, 0.105, 0.56, 12);
  // Access hatch door facing sidewalk (opposite roadway)
  const hx = x - armDirX * 0.115;
  seam.cbox(hx, yFlange + 0.34, z, 0.025, 0.28, 0.11);
  weathered.cbox(hx - armDirX * 0.008, yFlange + 0.34, z, 0.015, 0.25, 0.09);
  bolt.cbox(hx - armDirX * 0.018, yFlange + 0.43, z, 0.01, 0.014, 0.014);
  bolt.cbox(hx - armDirX * 0.018, yFlange + 0.25, z, 0.01, 0.014, 0.014);

  // Decorative cast-iron & brass transition moldings into tapered shaft
  brass.cylinder(x, yFlange + 0.65, z, 0.12, 0.088, 0.075, 12);
  iron.cylinder(x, yFlange + 0.72, z, 0.082, 0.052, 3.18, 10);
  brass.cylinder(x, yFlange + 3.88, z, 0.076, 0.076, 0.06, 10);

  // Curved bracket arm + wrought-iron collar clamp + scroll brace
  const armEndX = x + armDirX * 0.72;
  iron.tube([
    [x, yFlange + 3.85, z],
    [x + armDirX * 0.25, yFlange + 4.18, z],
    [x + armDirX * 0.55, yFlange + 4.24, z],
    [armEndX, yFlange + 4.1, z],
  ], 0.028, 7);
  iron.tube([
    [x, yFlange + 3.5, z],
    [x + armDirX * 0.28, yFlange + 3.82, z],
    [x + armDirX * 0.45, yFlange + 4.16, z],
  ], 0.014, 5);
  iron.cylinder(armEndX, yFlange + 4.02, z, 0.22, 0.08, 0.11, 12);
  brass.cylinder(armEndX, yFlange + 4.12, z, 0.04, 0.01, 0.08, 8);
  globe.sphere(armEndX, yFlange + 3.88, z, 0.15, 12, 8);

  const spot = new SpotLight(0xe6ecf4, 1150, 20, Math.PI * 0.48, 0.65);
  spot.radius = 0.22;
  spot.position.set(armEndX, yFlange + 3.74, z);
  spot.target.position.set(armEndX + armDirX * 0.6, y0, z);
  spot.userData = { group: "lamp", baseIntensity: 1150 };
  lights.add(spot);
  lights.add(spot.target);

  const fill = new PointLight(0xeaf0f6, 210, 14);
  fill.radius = 0.25;
  fill.position.set(armEndX, yFlange + 3.88, z);
  fill.userData = { group: "lamp", baseIntensity: 210 };
  lights.add(fill);
}

/** Pedestrian crossing signal mounted on bolted steel flange, concrete pad & external electrical conduit stub! */
export function addCrossingSignal(
  batch: MaterialBatcher,
  M: StreetMaterials,
  x: number,
  y0: number,
  z: number,
  faceZ: 1 | -1,
  withStreetSign = false,
) {
  const steel = batch.get(M.brushedSteel);
  const dark = batch.get(M.darkIron);
  const weathered = batch.get(M.castIronWeathered);
  const walk = batch.get(M.signalWalk);
  const stop = batch.get(M.signalStop);

  // Anchored concrete footing + bolted flange + gussets + underground electrical conduit elbow
  const yBase = addAnchoredPad(batch, M, x, y0, z, 0.24, 0.16, true);
  for (let g = 0; g < 4; g++) {
    weathered.gusset(x, yBase, z, (g * Math.PI) / 2 + Math.PI / 4, 0.068, 0.12, 0.11, 0.012);
  }
  weathered.tube([[x + 0.11, y0 + 0.02, z], [x + 0.11, yBase + 0.18, z], [x + 0.06, yBase + 0.24, z]], 0.016, 6);
  steel.cylinder(x, yBase, z, 0.068, 0.056, 3.55, 10);

  const hz = z + faceZ * 0.14;
  dark.cbox(x, yBase + 2.8, hz, 0.3, 0.62, 0.24);
  dark.cbox(x, yBase + 3.01, hz + faceZ * 0.14, 0.24, 0.02, 0.14);
  dark.cbox(x, yBase + 2.73, hz + faceZ * 0.14, 0.24, 0.02, 0.14);
  const lz = hz + faceZ * 0.125;
  if (faceZ === -1) {
    stop.quad([x + 0.09, yBase + 2.84, lz], [x - 0.09, yBase + 2.84, lz], [x - 0.09, yBase + 3.0, lz], [x + 0.09, yBase + 3.0, lz]);
    walk.quad([x + 0.09, yBase + 2.57, lz], [x - 0.09, yBase + 2.57, lz], [x - 0.09, yBase + 2.73, lz], [x + 0.09, yBase + 2.73, lz]);
  } else {
    stop.quad([x - 0.09, yBase + 2.84, lz], [x + 0.09, yBase + 2.84, lz], [x + 0.09, yBase + 3.0, lz], [x - 0.09, yBase + 3.0, lz]);
    walk.quad([x - 0.09, yBase + 2.57, lz], [x + 0.09, yBase + 2.57, lz], [x + 0.09, yBase + 2.73, lz], [x - 0.09, yBase + 2.73, lz]);
  }

  if (withStreetSign) {
    const plaque = batch.get(M.atlasMatte);
    const sx = x + (x < 0 ? 0.45 : -0.45);
    dark.cbox(sx, yBase + 3.27, z, 0.88, 0.32, 0.035);
    const r = uv("street_sign");
    plaque.quad([sx - 0.42, yBase + 3.12, z - 0.02], [sx + 0.42, yBase + 3.12, z - 0.02], [sx + 0.42, yBase + 3.42, z - 0.02], [sx - 0.42, yBase + 3.42, z - 0.02], r, true);
    plaque.quad([sx + 0.42, yBase + 3.12, z + 0.02], [sx - 0.42, yBase + 3.12, z + 0.02], [sx - 0.42, yBase + 3.42, z + 0.02], [sx + 0.42, yBase + 3.42, z + 0.02], r, true);
  }
}

/** Cast-iron sidewalk safety bollards anchored via circular bolted steel flange collars & dark grout rings! */
export function addBollards(batch: MaterialBatcher, M: StreetMaterials, positions: [number, number, number][]) {
  const iron = batch.get(M.darkIron);
  const weathered = batch.get(M.castIronWeathered);
  const bolt = batch.get(M.rustBoltSteel);
  const seam = batch.get(M.mortarSeam);
  const brass = batch.get(M.warmBrass);

  for (const [x, y0, z] of positions) {
    // Dark recessed mortar collar ring cutting into sidewalk pavers
    seam.cylinder(x, y0 - 0.004, z, 0.145, 0.145, 0.008, 16);
    // Bolted circular steel mounting flange (1.8 cm thick)
    weathered.cylinder(x, y0, z, 0.132, 0.125, 0.018, 16);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 0.3;
      bolt.hexBolt(x + Math.cos(a) * 0.098, y0 + 0.018, z + Math.sin(a) * 0.098, 0.01, 0.009);
    }
    // Tapered cast-iron skirt collar into bollard shaft
    weathered.cylinder(x, y0 + 0.018, z, 0.092, 0.075, 0.055, 12);
    iron.cylinder(x, y0 + 0.07, z, 0.074, 0.062, 0.71, 10);
    brass.cylinder(x, y0 + 0.64, z, 0.066, 0.066, 0.04, 10);
    iron.sphere(x, y0 + 0.78, z, 0.062, 10, 6);
  }
}

/** Hanging tapered chōchin paper lantern garland strung across alley spans. */
export function addLanternGarland(
  parent: Object3D,
  lights: Object3D,
  M: StreetMaterials,
  a: V3,
  b: V3,
  sag: number,
  count: number,
) {
  const group = new Group();
  group.name = "lantern_garland";
  group.movable = true;
  const wire = new MeshBuilder();
  wire.cable(a, b, sag, 0.01, 14);
  group.add(wire.toMesh(M.darkIron, "garland_wire"));

  const warmB = new MeshBuilder();
  const redB = new MeshBuilder();
  const capB = new MeshBuilder();
  const rWarm = uv("lantern_warm");
  const rRed = uv("lantern_red");

  for (let k = 1; k <= count; k++) {
    const f = k / (count + 1);
    const dip = 4 * f * (1 - f) * sag;
    const lx = a[0] + (b[0] - a[0]) * f;
    const ly = a[1] + (b[1] - a[1]) * f - dip - 0.22;
    const lz = a[2] + (b[2] - a[2]) * f;

    capB.cylinder(lx, ly + 0.17, lz, 0.08, 0.06, 0.035, 10);
    capB.cylinder(lx, ly - 0.20, lz, 0.06, 0.08, 0.035, 10);
    capB.tube([[lx, ly + 0.20, lz], [lx, ly + 0.24, lz]], 0.008, 4);
    const isRed = k % 2 === 0;
    const lb = isRed ? redB : warmB;
    const r = isRed ? rRed : rWarm;
    lb.cylinder(lx, ly - 0.17, lz, 0.085, 0.14, 0.08, 12, false, [r[0], r[1], r[2], r[1] + (r[3] - r[1]) * 0.2]);
    lb.cylinder(lx, ly - 0.09, lz, 0.14, 0.14, 0.18, 12, false, [r[0], r[1] + (r[3] - r[1]) * 0.15, r[2], r[1] + (r[3] - r[1]) * 0.85]);
    lb.cylinder(lx, ly + 0.09, lz, 0.14, 0.085, 0.08, 12, false, [r[0], r[1] + (r[3] - r[1]) * 0.8, r[2], r[3]]);

    if (k === Math.ceil(count / 2)) {
      const pl = new PointLight(0xffcfa0, 320, 13);
      pl.radius = 0.35;
      pl.position.set(lx, ly - 0.3, lz);
      pl.userData = { group: "lantern", baseIntensity: 320 };
      lights.add(pl);
    }
  }
  group.add(capB.toMesh(M.darkIron, "lantern_caps"));
  if (warmB.i.length) group.add(warmB.toMesh(M.atlasLanternWarm, "lanterns_warm"));
  if (redB.i.length) group.add(redB.toMesh(M.atlasLanternRed, "lanterns_red"));
  parent.add(group);
}
