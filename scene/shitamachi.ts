// Zone 2 — Japanese Shitamachi Residential Rooftop Quarter (`rewind_f03.jpg`)
// Seamlessly connects East of Aoyama-Koji (Zone 1) right up to the Elevated Blue Railway Viaduct (Zone 3):
//   - Foreground concrete Japanese apartment terraces with recessed dark waterproof roofs (#3b3c3e, NEVER white!),
//     perimeter iron handrails, lush rooftop garden planters (real CC0 Poly Haven + Meshy potted trees/bushes/ferns),
//     galvanized metal laundry drying frames with hanging colored cotton sheets (red, white, sky blue, denim),
//     recessed balconies, and central corrugated elevator penthouse crowned by a precision stainless-steel cylindrical
//     water tank on an X-braced steel lattice tripod!
//   - Dense organic cluster of 55+ traditional 2-3 story Japanese houses with pitched glazed blue-grey & slate kawara
//     tile roofs (gable & hip roofs with dark ridge tiles catching vivid golden specular glints!).
//   - Authentic Japanese concrete utility poles with cross-arms, pole transformers & dense multi-strand sagging
//     catenary overhead power cables running down the narrow residential lanes!

import { GLTFModel, type MeshStandardMaterial, type Object3D } from "@threert/scene";
import { MaterialBatcher, makeRng, type V3 } from "./builder.ts";
import type { StreetMaterials } from "./materials.ts";
import { placeMeshyBuilding, type MeshyBuildingId } from "./meshy-buildings.ts";
import { recordInteriorWindows } from "./modular-facades.ts";
import { isClearOfRailway } from "./railway.ts";

/** Precision Japanese Stainless-Steel Cylindrical Water Tank atop an X-braced steel lattice tripod (rewind_f03 centerpiece!). */
function addTripodWaterTank(batch: MaterialBatcher, M: StreetMaterials, cx: number, baseY: number, cz: number) {
  const steel = batch.get(M.tokyoPipeSilver);
  const darkSteel = batch.get(M.tokyoHvacSteel);
  const tank = batch.get(M.stainlessTankSteel);

  const legH = 2.35;
  const rBot = 0.96;
  const rTop = 0.62;
  const corners: [number, number][] = [
    [-1, -1],
    [ 1, -1],
    [ 1,  1],
    [-1,  1],
  ];
  const legPt = (idx: number, t: number): V3 => {
    const [sx, sz] = corners[idx];
    const r = rBot + (rTop - rBot) * t;
    return [cx + sx * r, baseY + legH * t, cz + sz * r];
  };

  // 4 splayed galvanized steel angle-iron legs + concrete anchor footpads
  for (let i = 0; i < 4; i++) {
    const p0 = legPt(i, 0);
    const p1 = legPt(i, 1);
    steel.tube([p0, p1], 0.038, 6);
    darkSteel.box(p0[0] - 0.10, baseY - 0.04, p0[2] - 0.10, p0[0] + 0.10, baseY + 0.09, p0[2] + 0.10, 1);
  }

  // 3 horizontal steel tie-rings + crisp criss-crossing diagonal X-braces on all 4 lattice faces!
  const tiers = [0.02, 0.36, 0.70, 1.0];
  for (let ti = 0; ti < tiers.length; ti++) {
    const t = tiers[ti];
    for (let i = 0; i < 4; i++) {
      steel.tube([legPt(i, t), legPt((i + 1) % 4, t)], ti === 3 ? 0.044 : 0.026, 5);
    }
    if (ti < tiers.length - 1) {
      const tNext = tiers[ti + 1];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        steel.tube([legPt(i, t), legPt(j, tNext)], 0.020, 4);
        steel.tube([legPt(j, t), legPt(i, tNext)], 0.020, 4);
      }
    }
  }

  // Support steel ring platform & cradle beams at top of tripod
  const platY = baseY + legH;
  darkSteel.box(cx - rTop - 0.16, platY - 0.06, cz - rTop - 0.16, cx + rTop + 0.16, platY + 0.05, cz + rTop + 0.16, 1);

  // Brushed stainless-steel cylindrical water tank with domed bottom & top caps + circumferential stiffening ribs!
  const tankR = 0.68;
  const tankY0 = platY + 0.16;
  const tankH = 1.92;
  // Lower tapered dome into cradle
  tank.cylinder(cx, platY + 0.02, cz, tankR * 0.68, tankR, 0.18, 24);
  // Main vertical stainless drum
  tank.cylinder(cx, tankY0, cz, tankR, tankR, tankH, 24);
  // Domed top cap + circular inspection hatch + breather gooseneck
  tank.cylinder(cx, tankY0 + tankH, cz, tankR, tankR * 0.76, 0.16, 24);
  tank.cylinder(cx, tankY0 + tankH + 0.16, cz, tankR * 0.76, tankR * 0.36, 0.10, 20);
  tank.cylinder(cx + 0.14, tankY0 + tankH + 0.14, cz - 0.12, 0.16, 0.16, 0.22, 12);
  // 3 raised circumferential stainless stiffening bands
  for (const ry of [tankY0 + 0.35, tankY0 + tankH * 0.5, tankY0 + tankH - 0.32]) {
    darkSteel.cylinder(cx, ry - 0.03, cz, tankR + 0.025, tankR + 0.025, 0.06, 24);
  }

  // Vertical galvanized access ladder ascending one face up past the tank rim
  const ladX = cx - rTop - 0.18;
  const ladTop = tankY0 + tankH + 0.45;
  steel.tube([[ladX, baseY, cz - 0.18], [ladX, ladTop, cz - 0.18]], 0.022, 5);
  steel.tube([[ladX, baseY, cz + 0.18], [ladX, ladTop, cz + 0.18]], 0.022, 5);
  for (let ry = baseY + 0.32; ry < ladTop - 0.1; ry += 0.32) {
    steel.tube([[ladX, ry, cz - 0.18], [ladX, ry, cz + 0.18]], 0.015, 4);
  }
  // Twin vertical insulated stainless water supply & overflow riser pipes descending into penthouse
  steel.cylinder(cx + 0.26, baseY - 0.1, cz + 0.24, 0.055, 0.055, legH + 0.25, 8);
  steel.cylinder(cx + 0.42, baseY - 0.1, cz + 0.18, 0.042, 0.042, legH + 0.25, 8);
}

/** Adds a Japanese rooftop metal-pipe laundry drying frame with softly draped colored laundry sheets & towels. */
function addLaundryRack(
  batch: MaterialBatcher,
  M: StreetMaterials,
  cx: number,
  roofY: number,
  cz: number,
  w: number,
  d: number,
  h: number,
  colors: MeshStandardMaterial[],
  rng: ReturnType<typeof makeRng>,
) {
  const pipe = batch.get(M.tokyoPipeSilver);
  const hw = w * 0.5, hd = d * 0.5;
  // 4 corner vertical pipe posts + perimeter top crossbars + 3 overhead hanging poles
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pipe.cylinder(cx + sx * hw, roofY, cz + sz * hd, 0.024, 0.024, h, 6);
    }
  }
  pipe.tube([[cx - hw, roofY + h, cz - hd], [cx + hw, roofY + h, cz - hd]], 0.024, 5);
  pipe.tube([[cx - hw, roofY + h, cz + hd], [cx + hw, roofY + h, cz + hd]], 0.024, 5);
  pipe.tube([[cx - hw, roofY + h, cz - hd], [cx - hw, roofY + h, cz + hd]], 0.024, 5);
  pipe.tube([[cx + hw, roofY + h, cz - hd], [cx + hw, roofY + h, cz + hd]], 0.024, 5);
  for (const fx of [-0.45, 0.0, 0.45]) {
    pipe.tube([[cx + fx * hw, roofY + h, cz - hd], [cx + fx * hw, roofY + h, cz + hd]], 0.018, 5);
  }
  // Hanging laundry sheets/towels draped across the poles with subtle organic vertical flutter!
  const poleZs = [cz - hd * 0.55, cz + hd * 0.10, cz + hd * 0.65];
  let ci = 0;
  for (const pz of poleZs) {
    pipe.tube([[cx - hw, roofY + h - 0.12, pz], [cx + hw, roofY + h - 0.12, pz]], 0.018, 4);
    const nItems = 3 + Math.floor(rng.next() * 2);
    for (let k = 0; k < nItems; k++) {
      const mat = colors[ci++ % colors.length];
      const cloth = batch.get(mat);
      const ix = cx - hw + 0.32 + (k / Math.max(1, nItems - 1)) * Math.max(0.4, w - 0.64) + rng.range(-0.08, 0.08);
      const cw = rng.range(0.30, 0.70);
      const ch = rng.range(0.46, 0.98);
      const topY = roofY + h - 0.12;
      const sway = rng.range(-0.08, 0.08);
      // Front & back hanging sheet halves (slight billow thickness!)
      cloth.quad([ix - cw * 0.5, topY - ch, pz - 0.03 + sway], [ix + cw * 0.5, topY - ch, pz - 0.03 + sway], [ix + cw * 0.5, topY, pz - 0.02], [ix - cw * 0.5, topY, pz - 0.02]);
      cloth.quad([ix + cw * 0.5, topY - ch, pz + 0.03 + sway], [ix - cw * 0.5, topY - ch, pz + 0.03 + sway], [ix - cw * 0.5, topY, pz + 0.02], [ix + cw * 0.5, topY, pz + 0.02]);
    }
  }
}

/** Adds an iron perimeter railing fence atop a concrete parapet wall. */
function addParapetRailing(batch: MaterialBatcher, M: StreetMaterials, x0: number, x1: number, z0: number, z1: number, yBase: number, railH = 0.92) {
  const iron = batch.get(M.darkIron);
  const runSide = (ax: number, az: number, bx: number, bz: number) => {
    iron.tube([[ax, yBase + railH, az], [bx, yBase + railH, bz]], 0.024, 5);
    iron.tube([[ax, yBase + railH * 0.14, az], [bx, yBase + railH * 0.14, bz]], 0.018, 4);
    const len = Math.hypot(bx - ax, bz - az);
    const nPickets = Math.max(4, Math.floor(len / 0.24));
    for (let i = 0; i <= nPickets; i++) {
      const f = i / nPickets;
      const px = ax + (bx - ax) * f;
      const pz = az + (bz - az) * f;
      const r = i % 6 === 0 ? 0.022 : 0.010;
      iron.cylinder(px, yBase, pz, r, r, railH, 4);
    }
  };
  runSide(x0, z0, x1, z0);
  runSide(x1, z0, x1, z1);
  runSide(x1, z1, x0, z1);
  runSide(x0, z1, x0, z0);
}

/** Adds a traditional 2-3 story Japanese Shitamachi house with pitched glazed blue-grey kawara tile roof & ridge tiles! */
function addKawaraHouse(
  batch: MaterialBatcher,
  M: StreetMaterials,
  cx: number,
  cz: number,
  w: number,
  d: number,
  eaveY: number,
  ridgeH: number,
  ridgeAlongX: boolean,
  isHip: boolean,
  wallMat: MeshStandardMaterial,
  roofMat: MeshStandardMaterial,
  rng: ReturnType<typeof makeRng>,
) {
  const wall = batch.get(wallMat);
  const roof = batch.get(roofMat);
  const ridge = batch.get(M.kawaraRidgeTile);
  const darkW = batch.get(M.darkWood);
  const glass = batch.get(M.interiorParallaxMidrise);
  const hvac = batch.get(M.tokyoHvacWhite);

  const hw = w * 0.5, hd = d * 0.5;
  const x0 = cx - hw, x1 = cx + hw;
  const z0 = cz - hd, z1 = cz + hd;

  // Main house volume + subtle 1st/2nd floor dark timber stringcourse
  wall.box(x0, -0.2, z0, x1, eaveY, z1, 2.4);
  darkW.box(x0 - 0.05, eaveY - 0.22, z0 - 0.05, x1 + 0.05, eaveY + 0.02, z1 + 0.05, 1);

  // Sliding windows with small projecting rain hoods on walls
  const floors = eaveY > 7.5 ? 2 : 1;
  for (let fl = 0; fl < floors; fl++) {
    const wy0 = eaveY - 2.35 - fl * 2.85;
    if (wy0 < 1.1) continue;
    const wy1 = wy0 + 1.35;
    // -X & +X faces
    for (const sx of [-1, 1]) {
      const fx = sx < 0 ? x0 - 0.04 : x1 + 0.04;
      const nW = Math.max(1, Math.floor(d / 3.2));
      for (let i = 0; i < nW; i++) {
        const wz = z0 + ((i + 0.5) / nW) * d;
        const ww = Math.min(1.5, d / nW - 0.9);
        glass.box(fx - 0.03, wy0, wz - ww * 0.5, fx + 0.03, wy1, wz + ww * 0.5, 1);
        darkW.box(fx - 0.14, wy1, wz - ww * 0.5 - 0.08, fx + 0.14, wy1 + 0.08, wz + ww * 0.5 + 0.08, 1);
      }
    }
    // -Z & +Z faces
    for (const sz of [-1, 1]) {
      const fz = sz < 0 ? z0 - 0.04 : z1 + 0.04;
      const nW = Math.max(1, Math.floor(w / 3.2));
      for (let i = 0; i < nW; i++) {
        const wx = x0 + ((i + 0.5) / nW) * w;
        const ww = Math.min(1.5, w / nW - 0.9);
        glass.box(wx - ww * 0.5, wy0, fz - 0.03, wx + ww * 0.5, wy1, fz + 0.03, 1);
        darkW.box(wx - ww * 0.5 - 0.08, wy1, fz - 0.14, wx + ww * 0.5 + 0.08, wy1 + 0.08, fz + 0.14, 1);
      }
    }
  }

  // Pitched Glazed Kawara Tile Roof (Gable OR Hipped) with 0.42 m overhanging eaves & raised ridge tiles!
  const ov = 0.42;
  const rx0 = x0 - ov, rx1 = x1 + ov;
  const rz0 = z0 - ov, rz1 = z1 + ov;
  const topY = eaveY + ridgeH;
  const eaveDrop = eaveY - 0.16;

  if (ridgeAlongX) {
    const hipIn = isHip ? Math.min(hw * 0.55, 2.0) : 0;
    const gx0 = x0 + hipIn, gx1 = x1 - hipIn;
    // South (-Z) & North (+Z) sloped kawara roof planes
    roof.quad([rx0, eaveDrop, rz0], [rx1, eaveDrop, rz0], [gx1, topY, cz], [gx0, topY, cz], [0, 0, (rx1 - rx0) * 0.5, 3.0]);
    roof.quad([rx1, eaveDrop, rz1], [rx0, eaveDrop, rz1], [gx0, topY, cz], [gx1, topY, cz], [0, 0, (rx1 - rx0) * 0.5, 3.0]);
    // Underside dark eave soffit
    darkW.quad([rx1, eaveDrop - 0.08, rz0], [rx0, eaveDrop - 0.08, rz0], [rx0, eaveDrop - 0.08, rz1], [rx1, eaveDrop - 0.08, rz1]);
    if (isHip) {
      // West (-X) & East (+X) triangular hip slopes
      roof.tri([rx0, eaveDrop, rz1], [rx0, eaveDrop, rz0], [gx0, topY, cz], [0, 0], [3, 0], [1.5, 2.5]);
      roof.tri([rx1, eaveDrop, rz0], [rx1, eaveDrop, rz1], [gx1, topY, cz], [0, 0], [3, 0], [1.5, 2.5]);
      // Diagonal hip ridge tiles
      ridge.tube([[rx0, eaveDrop + 0.05, rz0], [gx0, topY + 0.08, cz]], 0.11, 5);
      ridge.tube([[rx0, eaveDrop + 0.05, rz1], [gx0, topY + 0.08, cz]], 0.11, 5);
      ridge.tube([[rx1, eaveDrop + 0.05, rz0], [gx1, topY + 0.08, cz]], 0.11, 5);
      ridge.tube([[rx1, eaveDrop + 0.05, rz1], [gx1, topY + 0.08, cz]], 0.11, 5);
    } else {
      // Gable infill wall triangles
      wall.tri([x0, eaveY, z1], [x0, eaveY, z0], [x0, topY, cz]);
      wall.tri([x1, eaveY, z0], [x1, eaveY, z1], [x1, topY, cz]);
      // Bargeboard fascia along gable edges
      ridge.tube([[rx0, eaveDrop + 0.04, rz0], [rx0, topY + 0.06, cz]], 0.09, 4);
      ridge.tube([[rx0, eaveDrop + 0.04, rz1], [rx0, topY + 0.06, cz]], 0.09, 4);
      ridge.tube([[rx1, eaveDrop + 0.04, rz0], [rx1, topY + 0.06, cz]], 0.09, 4);
      ridge.tube([[rx1, eaveDrop + 0.04, rz1], [rx1, topY + 0.06, cz]], 0.09, 4);
    }
    // Raised main horizontal ridge beam tile (`mune-gawara`)
    ridge.box(gx0 - 0.15, topY - 0.04, cz - 0.14, gx1 + 0.15, topY + 0.22, cz + 0.14, 1);
  } else {
    const hipIn = isHip ? Math.min(hd * 0.55, 2.0) : 0;
    const gz0 = z0 + hipIn, gz1 = z1 - hipIn;
    // West (-X) & East (+X) sloped kawara roof planes
    roof.quad([rx0, eaveDrop, rz1], [rx0, eaveDrop, rz0], [cx, topY, gz0], [cx, topY, gz1], [0, 0, (rz1 - rz0) * 0.5, 3.0]);
    roof.quad([rx1, eaveDrop, rz0], [rx1, eaveDrop, rz1], [cx, topY, gz1], [cx, topY, gz0], [0, 0, (rz1 - rz0) * 0.5, 3.0]);
    darkW.quad([rx1, eaveDrop - 0.08, rz0], [rx0, eaveDrop - 0.08, rz0], [rx0, eaveDrop - 0.08, rz1], [rx1, eaveDrop - 0.08, rz1]);
    if (isHip) {
      roof.tri([rx0, eaveDrop, rz0], [rx1, eaveDrop, rz0], [cx, topY, gz0], [0, 0], [3, 0], [1.5, 2.5]);
      roof.tri([rx1, eaveDrop, rz1], [rx0, eaveDrop, rz1], [cx, topY, gz1], [0, 0], [3, 0], [1.5, 2.5]);
      ridge.tube([[rx0, eaveDrop + 0.05, rz0], [cx, topY + 0.08, gz0]], 0.11, 5);
      ridge.tube([[rx1, eaveDrop + 0.05, rz0], [cx, topY + 0.08, gz0]], 0.11, 5);
      ridge.tube([[rx0, eaveDrop + 0.05, rz1], [cx, topY + 0.08, gz1]], 0.11, 5);
      ridge.tube([[rx1, eaveDrop + 0.05, rz1], [cx, topY + 0.08, gz1]], 0.11, 5);
    } else {
      wall.tri([x0, eaveY, z0], [x1, eaveY, z0], [cx, topY, z0]);
      wall.tri([x1, eaveY, z1], [x0, eaveY, z1], [cx, topY, z1]);
      ridge.tube([[rx0, eaveDrop + 0.04, rz0], [cx, topY + 0.06, rz0]], 0.09, 4);
      ridge.tube([[rx1, eaveDrop + 0.04, rz0], [cx, topY + 0.06, rz0]], 0.09, 4);
      ridge.tube([[rx0, eaveDrop + 0.04, rz1], [cx, topY + 0.06, rz1]], 0.09, 4);
      ridge.tube([[rx1, eaveDrop + 0.04, rz1], [cx, topY + 0.06, rz1]], 0.09, 4);
    }
    ridge.box(cx - 0.14, topY - 0.04, gz0 - 0.15, cx + 0.14, topY + 0.22, gz1 + 0.15, 1);
  }

  // Subtle satellite dish or TV Yagi antenna on ~35% of Shitamachi roofs
  if (rng.next() < 0.38) {
    const ax = cx + rng.range(-hw * 0.4, hw * 0.4);
    const az = cz + rng.range(-hd * 0.4, hd * 0.4);
    batch.get(M.tokyoPipeSilver).cylinder(ax, topY - 0.2, az, 0.025, 0.015, 1.8, 4);
    hvac.cylinder(ax - 0.18, topY + 0.85, az, 0.24, 0.24, 0.05, 8);
  }
}

/** Adds an authentic Japanese tapered concrete utility pole (`denchu`) with steel cross-arms, insulators & pole transformer. */
function addUtilityPole(
  batch: MaterialBatcher,
  M: StreetMaterials,
  x: number,
  z: number,
  h: number,
  armYaw: number,
  hasTransformer: boolean,
): V3[] {
  const conc = batch.get(M.viaductPierConcrete);
  const steel = batch.get(M.tokyoHvacSteel);
  const silver = batch.get(M.tokyoPipeSilver);
  const white = batch.get(M.tokyoHvacWhite);

  // Tapered concrete shaft
  conc.cylinder(x, -0.3, z, 0.17, 0.105, h + 0.3, 9);

  const ca = Math.cos(armYaw), sa = Math.sin(armYaw);
  const anchors: V3[] = [];
  // Two horizontal steel cross-arms near pole top with porcelain insulators
  for (const [armY, halfSpan] of [[h - 0.45, 0.95], [h - 1.35, 0.82]] as const) {
    const lx = x - ca * halfSpan, lz = z - sa * halfSpan;
    const rx = x + ca * halfSpan, rz = z + sa * halfSpan;
    steel.tube([[lx, armY, lz], [rx, armY, rz]], 0.036, 5);
    // Diagonal steel V-braces
    steel.tube([[x, armY - 0.42, z], [x - ca * halfSpan * 0.55, armY, z - sa * halfSpan * 0.55]], 0.018, 4);
    steel.tube([[x, armY - 0.42, z], [x + ca * halfSpan * 0.55, armY, z + sa * halfSpan * 0.55]], 0.018, 4);
    for (const f of [-0.92, -0.36, 0.36, 0.92]) {
      const ix = x + ca * halfSpan * f;
      const iz = z + sa * halfSpan * f;
      white.cylinder(ix, armY + 0.02, iz, 0.042, 0.035, 0.14, 6);
      anchors.push([ix, armY + 0.15, iz]);
    }
  }
  // Lower telecom cable bracket
  anchors.push([x - ca * 0.25, h - 2.35, z - sa * 0.25]);
  anchors.push([x + ca * 0.25, h - 2.35, z + sa * 0.25]);

  // Classic cylindrical grey Japanese pole-mounted distribution transformer (`chuujo-henatsuki`)
  if (hasTransformer) {
    const tx = x - sa * 0.42;
    const tz = z + ca * 0.42;
    silver.cylinder(tx, h - 2.75, tz, 0.24, 0.24, 0.88, 10);
    steel.box(x - 0.12, h - 2.55, z - 0.12, tx + 0.12, h - 2.15, tz + 0.12, 1);
  }
  return anchors;
}

/** Builds Zone 2: Japanese Shitamachi Residential Rooftop Quarter (`x in [34..156], z in [-52..+66]`). */
export function buildShitamachiQuarter(parent: Object3D, M: StreetMaterials) {
  const rng = makeRng(20260303);
  const batch = new MaterialBatcher();

  const putGLB = (uri: string, x: number, y: number, z: number, rotY = 0, scale = 1) => {
    const m = new GLTFModel(uri);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    if (scale !== 1) m.scale.set(scale, scale, scale);
    parent.add(m);
  };

  // Narrow DRY asphalt Shitamachi residential lanes + crosswalk in lower-left foreground
  batch.get(M.urbanDryAsphalt).box(32, -0.18, -58, 165, -0.02, 74, 2);
  // Crisp white zebra crosswalk stripes on the left side-street (visible bottom-left of View 2!)
  const whiteStripe = batch.get(M.tokyoHvacWhite);
  for (let i = 0; i < 5; i++) {
    whiteStripe.box(85.2, -0.015, 2.2 + i * 0.72, 88.2, 0.01, 2.58 + i * 0.72, 1);
  }

  // Helper: articulates all 4 facades of the 3 foreground rooftop-garden apartment bases (floor bands, recessed windows, sills & drainpipes)
  const articulateTerraceBase = (x0: number, x1: number, z0: number, z1: number, roofY: number, trimMat: MeshStandardMaterial) => {
    const trim = batch.get(trimMat);
    const frame = batch.get(M.tokyoDarkTrim);
    const winG = batch.get(M.interiorParallaxMidrise);
    const pipe = batch.get(M.tokyoPipeSilver);
    // Corner vertical drainage downspouts
    pipe.cylinder(x0 - 0.05, 0, z0 + 0.22, 0.035, 0.035, roofY + 0.35, 6);
    pipe.cylinder(x1 + 0.05, 0, z1 - 0.22, 0.035, 0.035, roofY + 0.35, 6);
    for (let fy = 3.15; fy < roofY - 1.2; fy += 3.15) {
      // 4-sided concrete floor stringcourse
      trim.chamferBox(x0 - 0.10, fy - 0.10, z0 - 0.10, x1 + 0.10, fy + 0.06, z1 + 0.10, 0.015);
      const wy0 = fy + 0.72, wy1 = Math.min(roofY - 0.55, fy + 2.12);
      if (wy1 <= wy0 + 0.5) continue;
      // -Z & +Z recessed window bays
      const w = x1 - x0;
      const nX = Math.max(2, Math.floor((w - 1.2) / 2.6));
      for (let i = 0; i < nX; i++) {
        const cxW = x0 + 0.6 + ((i + 0.5) / nX) * (w - 1.2);
        const hw = Math.min(0.75, ((w - 1.2) / nX) * 0.34);
        for (const [zWall, dirZ] of [[z0, -1], [z1, 1]] as const) {
          const zG = zWall + dirZ * 0.025;
          frame.box(cxW - hw - 0.06, wy1, Math.min(zWall, zWall + dirZ * 0.14), cxW + hw + 0.06, wy1 + 0.08, Math.max(zWall, zWall + dirZ * 0.14), 1);
          trim.chamferBox(cxW - hw - 0.08, wy0 - 0.07, Math.min(zWall, zWall + dirZ * 0.12), cxW + hw + 0.08, wy0 + 0.01, Math.max(zWall, zWall + dirZ * 0.12), 0.01);
          const u0 = ((i + Math.round(fy)) % 4) * 0.25 + 0.01;
          if (dirZ > 0) winG.quad([cxW - hw, wy0, zG], [cxW + hw, wy0, zG], [cxW + hw, wy1, zG], [cxW - hw, wy1, zG], [0, 1, 1, 0]);
          else winG.quad([cxW + hw, wy0, zG], [cxW - hw, wy0, zG], [cxW - hw, wy1, zG], [cxW + hw, wy1, zG], [0, 1, 1, 0]);
          recordInteriorWindows(1);
        }
      }
      // +X rear recessed window bays
      const d = z1 - z0;
      const nZ = Math.max(2, Math.floor((d - 1.2) / 2.6));
      for (let i = 0; i < nZ; i++) {
        const czW = z0 + 0.6 + ((i + 0.5) / nZ) * (d - 1.2);
        const hd = Math.min(0.72, ((d - 1.2) / nZ) * 0.34);
        const xG = x1 + 0.025;
        frame.box(x1, wy1, czW - hd - 0.06, x1 + 0.14, wy1 + 0.08, czW + hd + 0.06, 1);
        const u0 = ((i + 2) % 4) * 0.25 + 0.01;
        winG.quad([xG, wy0, czW + hd], [xG, wy0, czW - hd], [xG, wy1, czW - hd], [xG, wy1, czW + hd], [0, 1, 1, 0]);
        recordInteriorWindows(1);
      }
    }
  };

  // =========================================================================
  // 1. FOREGROUND HERO ROOFTOP TERRACE — LEFT (`(92.0, 0, 10.6)`, roofY = 12.6 m)
  //    Recessed dark waterproof roof, iron perimeter railing, red/white hanging laundry, lush potted rooftop trees!
  // =========================================================================
  {
    const cx = 92.0, cz = 10.6, w = 8.4, d = 8.2, roofY = 12.6;
    const x0 = cx - w * 0.5, x1 = cx + w * 0.5, z0 = cz - d * 0.5, z1 = cz + d * 0.5;
    const wall = batch.get(M.heroConcreteArch);
    const deck = batch.get(M.shitamachiRoofMembrane);
    const glass = batch.get(M.interiorParallaxMidrise);
    const dark = batch.get(M.tokyoDarkTrim);

    wall.box(x0, -0.2, z0, x1, roofY, z1, 2.5);
    articulateTerraceBase(x0, x1, z0, z1, roofY, M.concreteTrim);
    // Camera-facing (-X) recessed sliding window + dark steel rain hood + exterior pipe
    glass.box(x0 - 0.05, roofY - 2.6, cz - 1.6, x0 + 0.08, roofY - 0.9, cz + 1.6, 1);
    dark.box(x0 - 0.22, roofY - 0.9, cz - 1.8, x0 + 0.04, roofY - 0.76, cz + 1.8, 1);
    // Recessed dark waterproof flat roof + low concrete parapet wall (0.52 m) + tall iron railing (0.95 m)!
    const pt = 0.34, ph = 0.52;
    deck.box(x0 + pt, roofY - 0.05, z0 + pt, x1 - pt, roofY + 0.04, z1 - pt, 2);
    wall.box(x0, roofY, z0, x1, roofY + ph, z0 + pt, 2);
    wall.box(x0, roofY, z1 - pt, x1, roofY + ph, z1, 2);
    wall.box(x0, roofY, z0 + pt, x0 + pt, roofY + ph, z1 - pt, 2);
    wall.box(x1 - pt, roofY, z0 + pt, x1, roofY + ph, z1 - pt, 2);
    addParapetRailing(batch, M, x0 + 0.16, x1 - 0.16, z0 + 0.16, z1 - 0.16, roofY + ph, 0.96);

    // Metal pipe laundry drying frame with natural varied laundry (coral cloth, white towels, blue & grey shirts!)
    addLaundryRack(batch, M, cx + 0.3, roofY + 0.04, cz + 1.0, 2.7, 2.0, 1.92, [M.laundryRed, M.laundryWhite, M.laundryGrey, M.laundryBlue, M.laundryWhite], rng);

    // Abundant lush backlit rooftop potted trees & bushes framing the iron railing (matches rewind_f03 bottom-left!)
    putGLB("assets/polyhaven/models/potted_plant_01_2k.glb", x0 + 1.15, roofY + 0.04, z0 + 1.05, 0.4, 2.65);
    putGLB("assets/polyhaven/models/potted_plant_01_2k.glb", x1 - 1.25, roofY + 0.04, z0 + 1.10, 1.9, 2.55);
    putGLB("assets/polyhaven/models/potted_plant_01_2k.glb", x0 + 2.55, roofY + 0.04, z0 + 1.05, 1.1, 2.15);
    putGLB("assets/polyhaven/models/potted_plant_02_1k.glb", x0 + 0.95, roofY + 0.16, z0 + 2.35, 0.8, 1.75);
    putGLB("assets/polyhaven/models/potted_plant_02_1k.glb", x0 + 0.95, roofY + 0.16, z1 - 2.30, 1.7, 1.65);
    putGLB("assets/polyhaven/models/fern_02_1k.glb", x0 + 1.15, roofY + 0.08, z1 - 1.25, 1.2, 1.75);
    putGLB("assets/polyhaven/models/potted_plant_02_1k.glb", x0 + 2.35, roofY + 0.16, z1 - 1.05, 2.1, 1.60);
    putGLB("meshy/planter_olive.glb", x1 - 1.2, roofY + 0.949 * 1.18, z1 - 1.15, 0.7, 1.18);
    putGLB("assets/polyhaven/models/planter_box_01_2k.glb", x0 + 1.1, roofY + 0.04, cz, 1.57, 1.30);
    putGLB("assets/polyhaven/models/exterior_aircon_unit_1k.glb", x0 + 1.15, roofY + 0.36, cz - 0.9, 0.0, 1.15);
  }

  // =========================================================================
  // 2. FOREGROUND HERO CENTER PENTHOUSE + STAINLESS STEEL TRIPOD WATER TANK (`(101.2, 0, 18.6)`)
  // =========================================================================
  {
    const cx = 101.2, cz = 18.6, w = 8.6, d = 8.2, roofY = 13.6;
    const x0 = cx - w * 0.5, x1 = cx + w * 0.5, z0 = cz - d * 0.5, z1 = cz + d * 0.5;
    const wall = batch.get(M.heroTileCream);
    const deck = batch.get(M.shitamachiRoofMembrane);
    const glass = batch.get(M.interiorParallaxMidrise);
    const pent = batch.get(M.penthouseCorrugated);
    const silver = batch.get(M.tokyoPipeSilver);
    const dark = batch.get(M.tokyoDarkTrim);

    wall.box(x0, -0.2, z0, x1, roofY, z1, 2.5);
    articulateTerraceBase(x0, x1, z0, z1, roofY, M.concreteTrim);
    // Deep recessed balconies facing -X (toward camera)
    for (const fy of [6.8, 10.0]) {
      wall.box(x0 - 0.95, fy - 0.12, z0 + 0.4, x0, fy + 0.04, z1 - 0.4, 2);
      wall.box(x0 - 0.98, fy + 0.04, z0 + 0.4, x0 - 0.82, fy + 0.95, z1 - 0.4, 2);
      glass.box(x0 - 0.06, fy + 0.12, z0 + 1.0, x0 + 0.06, fy + 2.1, z1 - 1.0, 1);
    }
    // Recessed dark roof + concrete parapet
    const pt = 0.34, ph = 0.72;
    deck.box(x0 + pt, roofY - 0.04, z0 + pt, x1 - pt, roofY + 0.04, z1 - pt, 2);
    wall.box(x0, roofY, z0, x1, roofY + ph, z0 + pt, 2);
    wall.box(x0, roofY, z1 - pt, x1, roofY + ph, z1, 2);
    wall.box(x0, roofY, z0 + pt, x0 + pt, roofY + ph, z1 - pt, 2);
    wall.box(x1 - pt, roofY, z0 + pt, x1, roofY + ph, z1 - pt, 2);

    // Pale grey-blue corrugated sheet-metal elevator penthouse (`y = 13.6..16.55 m`) with 3 round stainless wall exhaust vents!
    const px0 = cx - 2.35, px1 = cx + 2.35, pz0 = cz - 2.25, pz1 = cz + 2.25, py1 = roofY + 2.95;
    pent.box(px0, roofY, pz0, px1, py1, pz1, 1.8);
    silver.box(px0 - 0.08, py1, pz0 - 0.08, px1 + 0.08, py1 + 0.14, pz1 + 0.08, 1);
    // 3 round stainless exhaust cowls on camera-facing -X penthouse wall
    for (const vz of [cz - 1.1, cz - 0.25, cz + 0.6]) {
      silver.cylinder(px0 - 0.14, py1 - 0.82, vz, 0.20, 0.16, 0.26, 10);
    }
    // Steel penthouse access door on +Z edge
    dark.box(px0 - 0.04, roofY + 0.1, pz1 - 1.15, px0 + 0.05, roofY + 2.05, pz1 - 0.25, 1);

    // ICONIC JAPANESE STAINLESS-STEEL CYLINDRICAL WATER TANK ON X-BRACED STEEL LATTICE TRIPOD!
    addTripodWaterTank(batch, M, cx - 0.25, py1 + 0.14, cz - 0.35);
  }

  // =========================================================================
  // 3. FOREGROUND HERO ROOFTOP TERRACE — RIGHT (`(89.6, 0, 20.6)`, roofY = 13.5 m)
  //    Cream stucco block, deep upper recessed balcony, drying rack w/ white/blue/denim laundry, lush potted shrubs!
  // =========================================================================
  {
    const cx = 89.6, cz = 20.6, w = 8.8, d = 8.6, roofY = 13.5;
    const x0 = cx - w * 0.5, x1 = cx + w * 0.5, z0 = cz - d * 0.5, z1 = cz + d * 0.5;
    const wall = batch.get(M.heroStuccoRough);
    const deck = batch.get(M.shitamachiRoofMembrane);
    const glass = batch.get(M.interiorParallaxMidrise);
    const dark = batch.get(M.tokyoDarkTrim);

    wall.box(x0, -0.2, z0, x1, roofY, z1, 2.6);
    articulateTerraceBase(x0, x1, z0, z1, roofY, M.plasterTrim);
    // Deep recessed upper balcony on camera-facing (-X) facade with iron handrail pickets & sliding patio glass
    const balY = roofY - 3.2;
    glass.box(x0 - 0.05, balY + 0.15, cz - 2.3, x0 + 0.08, balY + 2.25, cz + 2.1, 1);
    dark.box(x0 - 0.22, balY + 2.25, cz - 2.4, x0 + 0.04, balY + 2.40, cz + 2.2, 1);
    wall.box(x0 - 1.15, balY - 0.14, z0 + 0.35, x0, balY + 0.04, z1 - 0.35, 2);
    // Side concrete balcony wings + front iron picket rail
    wall.box(x0 - 1.15, balY, z0 + 0.35, x0, balY + 1.05, z0 + 0.62, 2);
    wall.box(x0 - 1.15, balY, z1 - 0.62, x0, balY + 1.05, z1 - 0.35, 2);
    addParapetRailing(batch, M, x0 - 1.08, x0 - 1.02, z0 + 0.62, z1 - 0.62, balY + 0.04, 1.02);

    // Recessed dark waterproof flat roof + crisp concrete parapet walls (0.85 m tall)
    const pt = 0.36, ph = 0.85;
    deck.box(x0 + pt, roofY - 0.04, z0 + pt, x1 - pt, roofY + 0.04, z1 - pt, 2);
    wall.box(x0, roofY, z0, x1, roofY + ph, z0 + pt, 2);
    wall.box(x0, roofY, z1 - pt, x1, roofY + ph, z1, 2);
    wall.box(x0, roofY, z0 + pt, x0 + pt, roofY + ph, z1 - pt, 2);
    wall.box(x1 - pt, roofY, z0 + pt, x1, roofY + ph, z1 - pt, 2);

    // Metal pipe drying rack with natural varied laundry (white towels, sky-blue, grey & denim cloths!)
    addLaundryRack(batch, M, cx + 0.3, roofY + 0.04, cz - 1.0, 2.7, 2.2, 1.92, [M.laundryWhite, M.laundryBlue, M.laundryGrey, M.laundryWhite, M.laundryDenim], rng);

    // Lush dense rooftop garden greenery cascading along the right & back parapet edge (matches rewind_f03 bottom-right!)
    putGLB("assets/polyhaven/models/potted_plant_01_2k.glb", cx + 2.0, roofY + 0.04, z1 - 1.05, 0.5, 2.35);
    putGLB("assets/polyhaven/models/potted_plant_01_2k.glb", cx + 0.3, roofY + 0.04, z1 - 1.05, 2.2, 2.15);
    putGLB("assets/polyhaven/models/potted_plant_01_2k.glb", cx - 1.4, roofY + 0.04, z1 - 1.05, 1.4, 1.90);
    putGLB("assets/polyhaven/models/potted_plant_02_1k.glb", cx - 2.6, roofY + 0.16, z1 - 1.05, 1.1, 1.85);
    putGLB("assets/polyhaven/models/fern_02_1k.glb", x1 - 1.15, roofY + 0.08, cz + 0.4, 0.3, 1.85);
    putGLB("assets/polyhaven/models/potted_plant_02_1k.glb", x1 - 1.15, roofY + 0.16, cz + 1.8, 2.6, 1.80);
    putGLB("assets/polyhaven/models/potted_plant_02_1k.glb", x1 - 1.15, roofY + 0.16, cz - 0.8, 0.9, 1.75);
    putGLB("assets/polyhaven/models/fern_02_1k.glb", cx + 1.2, roofY + 0.08, z1 - 1.8, 1.8, 1.65);
    putGLB("meshy/planter_olive.glb", x1 - 1.2, roofY + 0.949 * 1.25, cz - 2.2, 0.9, 1.25);
  }

  // =========================================================================
  // 4. LEFT-EDGE FRAMING (Meshy PBR kawara house + 7-story slate-grey mansion!)
  // =========================================================================
  {
    placeMeshyBuilding(parent, "jp_house_kawara_2f_a", 91.5, 0.2, { w: 8.2, d: 7.4, h: 9.4, yaw: Math.PI * 0.5 });
    placeMeshyBuilding(parent, "jp_apt_grey_7f", 101.0, -12.0, { w: 12.0, d: 11.2, h: 23.8, yaw: Math.PI });
  }

  // =========================================================================
  // 5. DENSE ORGANIC CLUSTER OF MESHY PBR 2-3 STORY JAPANESE KAWARA HOUSES!
  // =========================================================================
  const houseArchetypes: MeshyBuildingId[] = [
    "jp_house_kawara_2f_a",
    "jp_house_kawara_2f_b",
    "jp_house_kawara_2f_a",
    "jp_machiya_alley_3f",
    "jp_house_kawara_2f_b",
  ];

  // Curated midground Kawara houses directly in View 2's sightline (`x in [98..158], z in [-8..+60]`)
  // Kept cleanly below 10.6 m so the horizontal blue elevated railway viaduct (y = 12.2 m) sweeps unobstructed above them!
  const heroHouses: [cx: number, cz: number, w: number, d: number, eaveY: number, ridgeH: number, alongX: boolean, isHip: boolean][] = [
    [ 98.5,  5.5, 7.8, 6.8,  7.2, 2.2, true,  false],
    [106.5,  8.8, 8.2, 7.6,  7.1, 2.3, false, true],
    [113.5, 14.5, 8.6, 7.8,  7.5, 2.4, true,  true],
    [111.5, 24.5, 8.4, 7.6,  7.3, 2.3, false, true],
    [103.5, 28.8, 8.2, 7.4,  7.6, 2.3, true,  false],
    [101.0, 36.8, 8.8, 7.8,  7.2, 2.3, true,  true],
    [122.0, 12.2, 8.5, 7.6,  7.2, 2.4, false, true],
    [123.5, 22.0, 9.2, 8.2,  7.5, 2.4, true,  true],
    [121.5, 32.5, 8.6, 7.8,  7.2, 2.3, false, false],
    [112.5, 35.8, 8.4, 7.4,  7.6, 2.3, true,  true],
    [132.5, 18.0, 8.8, 7.8,  7.1, 2.3, true,  true],
    [133.5, 28.5, 9.0, 8.0,  7.3, 2.4, false, true],
    [131.5, 39.2, 8.6, 7.8,  7.1, 2.3, true,  false],
    [142.0, 24.5, 8.4, 7.6,  7.1, 2.3, false, true],
    [142.5, 35.5, 8.8, 7.8,  7.3, 2.4, true,  true],
    [140.0, 46.5, 8.6, 7.6,  7.2, 2.3, false, true],
    [122.5, 44.5, 9.0, 8.0,  7.6, 2.4, true,  true],
    [112.0, 46.2, 8.6, 7.8,  7.3, 2.3, false, true],
    [129.0, 50.5, 8.8, 8.0,  7.2, 2.3, true,  true],
    [ 98.5, 45.5, 8.4, 7.6,  7.5, 2.3, false, false],
    [148.5, 31.0, 8.4, 7.6,  7.1, 2.3, true,  true],
    [151.0, 42.5, 8.6, 7.6,  7.1, 2.3, false, true],
    [137.0, 56.5, 8.8, 7.8,  7.3, 2.4, true,  true],
    [125.0, 58.0, 8.6, 7.8,  7.2, 2.3, false, true],
    [147.0, 54.0, 8.4, 7.4,  7.1, 2.3, true,  false],
  ];

  for (let i = 0; i < heroHouses.length; i++) {
    const [cx, cz, w, d, ey, rh, ax] = heroHouses[i];
    if (!isClearOfRailway(cx, cz, 6.2)) continue;
    const arch = houseArchetypes[i % houseArchetypes.length];
    const yaw = (ax ? 0 : Math.PI * 0.5) + ((i % 2) * Math.PI) + rng.range(-0.04, 0.04);
    placeMeshyBuilding(parent, arch, cx, cz, { w, d, h: Math.min(10.3, ey + rh), yaw });
  }

  // Fill surrounding Shitamachi residential fabric (`x in [36..152], z in [-52..+66]`) bridging seamlessly to Aoyama-Koji!
  const heroRects: [number, number, number, number][] = [
    [83, 108, -18, 32], // Hero rooftop terraces & left framing blocks
    [94, 155, 2, 61],   // Curated midground kawara houses
  ];
  const overlapsHero = (x: number, z: number) =>
    heroRects.some(([x0, x1, z0, z1]) => x > x0 && x < x1 && z > z0 && z < z1);

  let gridIdx = 0;
  for (let gx = 41; gx <= 148; gx += 11.2) {
    for (let gz = -48; gz <= 62; gz += 10.8) {
      if (overlapsHero(gx, gz)) continue;
      if (gx < 46 && gz > -4 && gz < 18) continue; // keep East Lantern Alley machiya cluster clear!
      const cx = gx + rng.range(-1.1, 1.1);
      const cz = gz + rng.range(-1.1, 1.1);
      if (!isClearOfRailway(cx, cz, 7.8)) continue;
      const w = rng.range(7.8, 9.8);
      const d = rng.range(7.4, 9.2);
      // Interleave 2-3 story houses with occasional 4-5 story Shitamachi corner apartment near outer lanes
      const isCornerApt = gx < 76 && (gz < -22 || gz > 26) && gridIdx % 5 === 0;
      const arch: MeshyBuildingId = isCornerApt
        ? (gridIdx % 2 === 0 ? "jp_commercial_back_4f" : "jp_apt_cream_5f")
        : houseArchetypes[gridIdx % houseArchetypes.length];
      const h = isCornerApt ? rng.range(13.2, 15.8) : rng.range(8.8, 11.2);
      const yaw = (gridIdx % 4) * (Math.PI * 0.5) + rng.range(-0.04, 0.04);
      placeMeshyBuilding(parent, arch, cx, cz, { w, d, h, yaw });
      gridIdx++;
    }
  }

  // =========================================================================
  // 6. CONCRETE UTILITY POLES + PROMINENT MULTI-STRAND SAGGING CATENARY POWER CABLES!
  // =========================================================================
  const wire = batch.get(M.darkIron);
  const poleSpecs: [x: number, z: number, h: number, yaw: number, hasTrans: boolean][] = [
    // Prominent far-left foreground concrete utility pole anchoring the left-margin overhead power cables (matches rewind_f03!)
    [ 84.4,  4.2, 16.8, 0.35, true],
    [ 96.8, 14.8, 14.8, 0.35, false],
    [108.5, 19.6, 14.2, 0.35, true],
    [120.5, 25.4, 13.6, 0.35, false],
    [133.5, 31.2, 13.4, 0.35, true],
    // Prominent foreground-right & mid-right alley pole line
    [ 83.8, 24.8, 15.8, 0.35, true],
    [ 95.8, 25.8, 14.8, 0.35, false],
    [107.8, 31.6, 14.2, 0.35, false],
    [119.5, 37.8, 13.6, 0.35, true],
    [132.0, 44.0, 13.4, 0.35, false],
  ];

  const poleAnchors: V3[][] = [];
  for (const [px, pz, ph, pyaw, tr] of poleSpecs) {
    if (!isClearOfRailway(px, pz, 4.0)) {
      poleAnchors.push([]);
      continue;
    }
    poleAnchors.push(addUtilityPole(batch, M, px, pz, ph, pyaw, tr));
  }

  // Span 8 crisp multi-strand sagging dark catenary cables along each utility line + cross-lane drops!
  const linkPoles = (ia: number, ib: number) => {
    const a = poleAnchors[ia], b = poleAnchors[ib];
    if (!a || !b || a.length < 6 || b.length < 6) return;
    for (const k of [0, 1, 2, 3, 4, 5, 7, 8, 9]) {
      if (a[k] && b[k]) wire.cable(a[k], b[k], 0.55 + (k % 3) * 0.16, 0.022);
    }
  };
  linkPoles(0, 1); linkPoles(1, 2); linkPoles(2, 3); linkPoles(3, 4);
  linkPoles(5, 6); linkPoles(6, 7); linkPoles(7, 8); linkPoles(8, 9);
  linkPoles(0, 5);
  linkPoles(1, 6);
  linkPoles(2, 7);
  linkPoles(3, 8);

  batch.flushInto(parent, "tokyo_shitamachi_quarter");
}
