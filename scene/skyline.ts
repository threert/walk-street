// Zone 4 — Vast Backlit Tokyo Metropolis, Iconic Skyscraper Horizon & Dense Urban Carpet (`rewind_f01.jpg`)
// Seamlessly surrounds Zone 1 (Aoyama-Koji), Zone 2 (Shitamachi Rooftops) & Zone 3 (Multi-Level Railway Viaduct)
// out to 3.4+ km so the aerial 300 m view melts organically into silvery-warm backlit horizon haze with ZERO ground cutoff!

import { Color, InstancedMesh, type Object3D } from "@threert/scene";
import { MaterialBatcher, MeshBuilder, MultiMatBuilder, makeRng } from "./builder.ts";
import type { StreetMaterials } from "./materials.ts";
import { placeMeshyBuilding, type MeshyBuildingId } from "./meshy-buildings.ts";
import { recordInteriorWindows } from "./modular-facades.ts";
import { isClearOfRailway } from "./railway.ts";

/** Adds a sculpted iconic Tokyo skyscraper (supports tapered Toranomon tower, rounded twin-peak, finned slab & stepped crown). */
function addTokyoLandmarkTower(
  batch: MaterialBatcher,
  M: StreetMaterials,
  cx: number,
  cz: number,
  w: number,
  d: number,
  h: number,
  matKind: "blue" | "silver" | "emerald" | "metro" | "ivory",
  style: "stepped" | "finned" | "tapered" | "twinpeak" | "slab",
  rng: ReturnType<typeof makeRng>,
) {
  const mat =
    matKind === "blue"
      ? M.skyGlassBlue
      : matKind === "silver"
        ? M.skyGlassSilver
        : matKind === "emerald"
          ? M.skyGlassEmerald
          : matKind === "metro"
            ? M.skyPrecastMetro
            : M.skyPrecastIvory;
  const b = batch.get(mat);
  const dark = batch.get(M.tokyoDarkTrim);
  const steel = batch.get(M.tokyoHvacSteel);
  const silver = batch.get(M.tokyoPipeSilver);
  const red = batch.get(M.aviationRed);
  const hw = w * 0.5, hd = d * 0.5;

  if (style === "tapered") {
    const tiers = 5;
    for (let ti = 0; ti < tiers; ti++) {
      const f0 = ti / tiers;
      const f1 = (ti + 1) / tiers;
      const y0 = f0 * h, y1 = f1 * h;
      const s0 = 1.0 - f0 * 0.30;
      const s1 = 1.0 - f1 * 0.30;
      const x0a = cx - hw * s0, x1a = cx + hw * s0, z0a = cz - hd * s0, z1a = cz + hd * s0;
      const x0b = cx - hw * s1, x1b = cx + hw * s1, z0b = cz - hd * s1, z1b = cz + hd * s1;
      b.quad([x0a, y0, z1a], [x1a, y0, z1a], [x1b, y1, z1b], [x0b, y1, z1b]);
      b.quad([x1a, y0, z0a], [x0a, y0, z0a], [x0b, y1, z0b], [x1b, y1, z0b]);
      b.quad([x1a, y0, z1a], [x1a, y0, z0a], [x1b, y1, z0b], [x1b, y1, z1b]);
      b.quad([x0a, y0, z0a], [x0a, y0, z1a], [x0b, y1, z1b], [x0b, y1, z0b]);
    }
    const st = 0.70;
    silver.box(cx - hw * st, h, cz - hd * st, cx + hw * st, h + 3.2, cz + hd * st, 1);
    dark.box(cx - hw * st * 0.85, h + 0.4, cz - hd * st * 0.85, cx + hw * st * 0.85, h + 3.4, cz + hd * st * 0.85, 1);
  } else if (style === "twinpeak") {
    b.box(cx - hw, 0, cz - hd, cx + hw, h * 0.72, cz + hd, 1);
    b.box(cx - hw * 0.84, h * 0.72, cz - hd * 0.84, cx + hw * 0.84, h * 0.89, cz + hd * 0.84, 1);
    b.box(cx - hw * 0.62, h * 0.89, cz - hd * 0.62, cx + hw * 0.62, h, cz + hd * 0.62, 1);
    steel.box(cx - hw * 0.56, h, cz - hd * 0.56, cx + hw * 0.56, h + 4.5, cz + hd * 0.56, 1);
  } else if (style === "finned") {
    b.box(cx - hw, 0, cz - hd, cx + hw, h, cz + hd, 1);
    const nFins = Math.max(4, Math.round(w / 5.2));
    for (let i = 0; i <= nFins; i++) {
      const fx = cx - hw + (i / nFins) * w;
      steel.box(fx - 0.35, 0, cz - hd - 0.55, fx + 0.35, h + 2.5, cz - hd + 0.2, 1);
    }
    dark.box(cx - hw * 0.82, h, cz - hd * 0.82, cx + hw * 0.82, h + 3.6, cz + hd * 0.82, 1);
  } else if (style === "stepped") {
    const h1 = h * 0.78;
    b.box(cx - hw, 0, cz - hd, cx + hw, h1, cz + hd, 1);
    b.box(cx - hw * 0.82, h1, cz - hd * 0.84, cx + hw * 0.82, h, cz + hd * 0.84, 1);
    steel.box(cx - hw * 0.85, h - 0.5, cz - hd * 0.86, cx + hw * 0.85, h + 2.8, cz + hd * 0.86, 1);
  } else {
    b.box(cx - hw, 0, cz - hd, cx + hw * 0.45, h, cz + hd * 0.75, 1);
    b.box(cx - hw * 0.30, 0, cz - hd * 0.70, cx + hw, h * 0.87, cz + hd, 1);
    dark.box(cx - hw * 0.7, h, cz - hd * 0.7, cx + hw * 0.35, h + 3.0, cz + hd * 0.65, 1);
  }

  const phH = rng.range(4.5, 9.0);
  dark.box(cx - hw * 0.42, h + 1.0, cz - hd * 0.42, cx + hw * 0.42, h + 1.0 + phH, cz + hd * 0.42, 1);
  if (h > 190) {
    const mastH = rng.range(10, 22);
    silver.cylinder(cx, h + 1.0 + phH, cz, 0.32, 0.08, mastH, 5);
    red.cbox(cx, h + 1.2 + phH + mastH, cz, 0.75, 0.75, 0.75);
  }
}

/** Adds an iconic Tokyo red-and-white steel lattice broadcast spire (Tokyo Tower silhouette on far backlit horizon!). */
function addBroadcastSpire(batch: MaterialBatcher, M: StreetMaterials, cx: number, cz: number, totalH: number, isRedWhite: boolean) {
  const red = batch.get(isRedWhite ? M.broadcastRed : M.tokyoPipeSilver);
  const white = batch.get(isRedWhite ? M.broadcastWhite : M.tokyoHvacSteel);
  const deckH1 = totalH * 0.44;
  const deckH2 = totalH * 0.72;
  const baseR = totalH * 0.095;
  const midR = totalH * 0.030;
  const topR = totalH * 0.014;

  const legPos = (corner: number, y: number): [number, number, number] => {
    const sx = corner === 0 || corner === 3 ? -1 : 1;
    const sz = corner === 0 || corner === 1 ? -1 : 1;
    const u = y / deckH2;
    const r = u < 0.5
      ? baseR * Math.pow(1 - u, 1.45) + midR * (u * 2) * 0.35
      : midR + (topR - midR) * ((u - 0.5) * 2);
    return [cx + sx * r, y, cz + sz * r];
  };

  const bands = 8;
  for (let b = 0; b < bands; b++) {
    const y0 = (b / bands) * deckH2;
    const y1 = ((b + 1) / bands) * deckH2;
    const matB = b % 2 === 0 ? red : white;
    const rad = Math.max(0.45, 1.35 - b * 0.11);
    for (let c = 0; c < 4; c++) {
      const n = (c + 1) % 4;
      const p0 = legPos(c, y0), p1 = legPos(c, y1);
      const q0 = legPos(n, y0), q1 = legPos(n, y1);
      matB.tube([p0, p1], rad, 5);
      matB.tube([p1, q1], rad * 0.65, 4);
      matB.tube([p0, q1], rad * 0.48, 4);
      matB.tube([q0, p1], rad * 0.48, 4);
    }
  }
  white.box(cx - midR * 1.45, deckH1 - 3.5, cz - midR * 1.45, cx + midR * 1.45, deckH1 + 4.0, cz + midR * 1.45, 1);
  red.box(cx - topR * 1.5, deckH2 - 2.5, cz - topR * 1.5, cx + topR * 1.5, deckH2 + 3.0, cz + topR * 1.5, 1);
  red.cylinder(cx, deckH2 + 3.0, cz, topR * 0.55, 0.22, totalH - deckH2 - 3.0, 7);
}

/** Compiles 4 articulated 4-sided Tokyo mid-rise building archetypes for the distant 350m..1.5km urban carpet. */
function compileUrbanCarpetArchetypes(M: StreetMaterials) {
  const addPunchedGrid4Sides = (
    wall: MeshBuilder,
    glass: MeshBuilder,
    trim: MeshBuilder,
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    yStart: number,
    yEnd: number,
    floorH: number,
    withBalconies: boolean,
  ) => {
    const w = x1 - x0, d = z1 - z0;
    const nX = Math.max(3, Math.round(w / 3.1));
    const nZ = Math.max(2, Math.round(d / 3.2));
    // Vertical structural pier mullions breaking up flat box walls on all 4 facades
    for (let ix = 0; ix <= nX; ix++) {
      const px = x0 + (ix / nX) * w;
      trim.box(px - 0.18, 0, z0 - 0.14, px + 0.18, yEnd, z0 + 0.04, 1);
      trim.box(px - 0.18, 0, z1 - 0.04, px + 0.18, yEnd, z1 + 0.14, 1);
    }
    for (let iz = 0; iz <= nZ; iz++) {
      const pz = z0 + (iz / nZ) * d;
      trim.box(x0 - 0.14, 0, pz - 0.18, x0 + 0.04, yEnd, pz + 0.18, 1);
      trim.box(x1 - 0.04, 0, pz - 0.18, x1 + 0.14, yEnd, pz + 0.18, 1);
    }
    for (let fy = yStart; fy < yEnd - 1.4; fy += floorH) {
      // 4-sided horizontal spandrel slab band
      trim.box(x0 - 0.16, fy - 0.16, z0 - 0.16, x1 + 0.16, fy + 0.04, z1 + 0.16, 1);
      for (let ix = 0; ix < nX; ix++) {
        const bx0 = x0 + (ix / nX) * w + 0.34;
        const bx1 = x0 + ((ix + 1) / nX) * w - 0.34;
        if (bx1 > bx0) {
          glass.box(bx0, fy + 0.10, z1 - 0.04, bx1, fy + 1.65, z1 + 0.07, 1);
          glass.box(bx0, fy + 0.10, z0 - 0.07, bx1, fy + 1.65, z0 + 0.04, 1);
          recordInteriorWindows(2);
        }
      }
      for (let iz = 0; iz < nZ; iz++) {
        const bz0 = z0 + (iz / nZ) * d + 0.34;
        const bz1 = z0 + ((iz + 1) / nZ) * d - 0.34;
        if (bz1 > bz0) {
          glass.box(x1 - 0.04, fy + 0.10, bz0, x1 + 0.07, fy + 1.65, bz1, 1);
          glass.box(x0 - 0.07, fy + 0.10, bz0, x0 + 0.04, fy + 1.65, bz1, 1);
          recordInteriorWindows(2);
        }
      }
      if (withBalconies) {
        wall.box(x0 + 0.35, fy - 0.14, z1, x1 - 0.35, fy + 0.88, z1 + 0.92, 2);
        // Balcony privacy partition fins
        for (let ix = 1; ix < nX; ix++) {
          const px = x0 + (ix / nX) * w;
          trim.box(px - 0.08, fy + 0.04, z1, px + 0.08, fy + 2.1, z1 + 0.90, 1);
        }
      }
    }
  };

  const mkArch = (kind: 0 | 1 | 2 | 3) => {
    const mb = new MultiMatBuilder();
    const wall = mb.get(kind === 2 ? M.tokyoMidTerracotta : kind === 3 ? M.tokyoMidSlate : M.tokyoMidWhite);
    const trim = mb.get(M.tokyoMidGrey);
    const roof = mb.get(M.shitamachiRoofMembrane);
    const glass = mb.get(M.interiorParallaxMidrise);
    const silver = mb.get(M.tokyoPipeSilver);
    const steel = mb.get(M.tokyoHvacSteel);
    const hvac = mb.get(M.tokyoHvacWhite);
    const kawara = mb.get(M.kawaraBlueTile);

    const hw = 7.4, hd = 6.2, h = 14.0;
    if (kind === 0) {
      // Articulated Japanese residential manshon with 4-sided structural grid, partitioned balconies, stair tower & rooftop chillers
      wall.box(-hw, 0, -hd, hw, h, hd, 3.0);
      addPunchedGrid4Sides(wall, glass, trim, -hw, hw, -hd, hd, 2.8, h, 2.95, true);
      // Side external stair & elevator shaft
      trim.box(hw - 0.2, 0, -2.6, hw + 1.45, h + 2.4, 1.8, 2);
      roof.box(-hw + 0.45, h - 0.05, -hd + 0.45, hw - 0.45, h + 0.06, hd - 0.45, 2);
      wall.box(-hw, h, -hd, hw, h + 0.95, -hd + 0.42, 2);
      wall.box(-hw, h, hd - 0.42, hw, h + 0.95, hd, 2);
      wall.box(-hw, h, -hd + 0.42, -hw + 0.42, h + 0.95, hd - 0.42, 2);
      wall.box(hw - 0.42, h, -hd + 0.42, hw, h + 0.95, hd - 0.42, 2);
      silver.box(-hw - 0.05, h + 0.95, -hd - 0.05, hw + 0.05, h + 1.07, -hd + 0.46, 1);
      silver.box(-hw - 0.05, h + 0.95, hd - 0.46, hw + 0.05, h + 1.07, hd + 0.05, 1);
      wall.box(-2.4, h, -2.4, 2.0, h + 2.75, 1.8, 2);
      silver.cylinder(-0.4, h + 2.75, -0.3, 0.85, 0.85, 1.65, 10);
      for (const ux of [2.8, 4.4]) {
        hvac.box(ux, h + 0.06, -3.4, ux + 1.15, h + 1.15, -1.8, 1);
        steel.box(ux + 0.15, h + 1.15, -3.2, ux + 1.0, h + 1.24, -2.0, 1);
      }
    } else if (kind === 1) {
      // Multi-tier stepped Tokyo corner office block with recessed podium, upper setback tower & chiller deck
      const h1 = h * 0.64;
      wall.box(-hw, 0, -hd, hw, h1, hd, 3.0);
      addPunchedGrid4Sides(wall, glass, trim, -hw, hw, -hd, hd, 2.9, h1, 3.0, false);
      wall.box(-hw + 0.6, h1, -hd + 0.6, hw * 0.55, h + 3.2, hd - 0.4, 3.0);
      addPunchedGrid4Sides(wall, glass, trim, -hw + 0.6, hw * 0.55, -hd + 0.6, hd - 0.4, h1 + 0.4, h + 3.2, 2.9, false);
      roof.box(-hw + 0.4, h1 - 0.04, -hd + 0.4, hw - 0.4, h1 + 0.06, hd - 0.4, 2);
      roof.box(-hw + 0.95, h + 3.15, -hd + 0.95, hw * 0.55 - 0.35, h + 3.26, hd - 0.75, 2);
      silver.box(-hw + 0.55, h + 3.2, -hd + 0.55, hw * 0.55 + 0.05, h + 3.36, hd - 0.35, 1);
      hvac.box(hw * 0.55 + 0.6, h1 + 0.06, -2.5, hw - 0.8, h1 + 1.45, 2.2, 1);
      steel.cylinder(-2.0, h + 3.26, 0.0, 0.12, 0.04, 4.2, 5);
    } else if (kind === 2) {
      // Warm terracotta L-wing urban apartment building with wrap-around gallery corridors & pitched mechanical crown
      wall.box(-hw, 0, -hd, hw * 0.38, h + 1.4, hd, 3.0);
      wall.box(hw * 0.38, 0, -hd, hw, h * 0.78, hd * 0.42, 3.0);
      addPunchedGrid4Sides(wall, glass, trim, -hw, hw * 0.38, -hd, hd, 2.85, h + 1.4, 2.9, true);
      addPunchedGrid4Sides(wall, glass, trim, hw * 0.38, hw, -hd, hd * 0.42, 2.85, h * 0.78, 2.9, false);
      roof.box(-hw + 0.4, h + 1.35, -hd + 0.4, hw * 0.38 - 0.4, h + 1.46, hd - 0.4, 2);
      roof.box(hw * 0.38 + 0.3, h * 0.78 - 0.04, -hd + 0.4, hw - 0.4, h * 0.78 + 0.06, hd * 0.42 - 0.4, 2);
      wall.box(-hw, h + 1.4, -hd, hw * 0.38, h + 2.25, -hd + 0.4, 2);
      wall.box(-hw, h + 1.4, hd - 0.4, hw * 0.38, h + 2.25, hd, 2);
      hvac.box(-5.2, h + 1.46, -2.6, -2.2, h + 2.65, 1.4, 1);
      steel.box(-1.4, h + 1.46, -1.8, 1.4, h + 3.6, 1.6, 1);
    } else {
      // Articulated 4-house Shitamachi residential compound with varied heights, eaves, balconies & pitched kawara roofs
      const subs: [sx: number, sz: number, eh: number, alongZ: boolean][] = [
        [-3.8, -3.2, 6.8, false],
        [ 3.7, -3.0, 7.9, true],
        [-3.6,  3.2, 7.6, true],
        [ 3.8,  3.1, 6.5, false],
      ];
      for (const [sx, sz, eh, alongZ] of subs) {
        wall.box(sx - 3.0, 0, sz - 2.5, sx + 3.0, eh, sz + 2.5, 2.4);
        trim.box(sx - 3.12, eh * 0.52 - 0.1, sz - 2.62, sx + 3.12, eh * 0.52 + 0.08, sz + 2.62, 1);
        glass.box(sx - 1.8, eh - 2.1, sz - 2.56, sx + 1.8, eh - 0.85, sz + 2.56, 1);
        glass.box(sx - 3.06, eh - 2.1, sz - 1.5, sx + 3.06, eh - 0.85, sz + 1.5, 1);
        // Projecting 2F veranda & ground porch eave
        trim.box(sx - 1.8, eh * 0.52, sz + 2.5, sx + 1.6, eh * 0.52 + 0.85, sz + 3.15, 1);
        const topY = eh + 2.45;
        if (!alongZ) {
          kawara.quad([sx - 3.35, eh - 0.15, sz - 2.85], [sx + 3.35, eh - 0.15, sz - 2.85], [sx + 2.2, topY, sz], [sx - 2.2, topY, sz]);
          kawara.quad([sx + 3.35, eh - 0.15, sz + 2.85], [sx - 3.35, eh - 0.15, sz + 2.85], [sx - 2.2, topY, sz], [sx + 2.2, topY, sz]);
          kawara.tri([sx - 3.35, eh - 0.15, sz + 2.85], [sx - 3.35, eh - 0.15, sz - 2.85], [sx - 2.2, topY, sz]);
          kawara.tri([sx + 3.35, eh - 0.15, sz - 2.85], [sx + 3.35, eh - 0.15, sz + 2.85], [sx + 2.2, topY, sz]);
        } else {
          kawara.quad([sx - 3.35, eh - 0.15, sz + 2.85], [sx - 3.35, eh - 0.15, sz - 2.85], [sx, topY, sz - 1.8], [sx, topY, sz + 1.8]);
          kawara.quad([sx + 3.35, eh - 0.15, sz - 2.85], [sx + 3.35, eh - 0.15, sz + 2.85], [sx, topY, sz + 1.8], [sx, topY, sz - 1.8]);
          kawara.tri([sx - 3.35, eh - 0.15, sz - 2.85], [sx + 3.35, eh - 0.15, sz - 2.85], [sx, topY, sz - 1.8]);
          kawara.tri([sx + 3.35, eh - 0.15, sz + 2.85], [sx - 3.35, eh - 0.15, sz + 2.85], [sx, topY, sz + 1.8]);
        }
      }
    }
    return mb.buildParts().parts;
  };
  return [mkArch(0), mkArch(1), mkArch(2), mkArch(3)];
}

/** Check whether point (x, z) is clear of the sweeping curved Shuto Expressway interchange footprint (generous breathing buffer!). */
function isClearOfExpressway(x: number, z: number): boolean {
  const checkSeg = (ax: number, az: number, bx: number, bz: number, halfW: number) => {
    const abx = bx - ax, abz = bz - az;
    const len2 = abx * abx + abz * abz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / len2));
    const px = ax + abx * t, pz = az + abz * t;
    return Math.hypot(x - px, z - pz) > halfW;
  };
  const mainPts: [number, number][] = [
    [540, -160], [445, 20], [365, 160], [285, 265], [160, 395], [-60, 535], [-340, 680],
  ];
  for (let i = 0; i < mainPts.length - 1; i++) {
    if (!checkSeg(mainPts[i][0], mainPts[i][1], mainPts[i + 1][0], mainPts[i + 1][1], 25)) return false;
  }
  const rampA: [number, number][] = [
    [315, 215], [345, 285], [415, 365], [520, 425], [680, 445], [860, 420],
  ];
  for (let i = 0; i < rampA.length - 1; i++) {
    if (!checkSeg(rampA[i][0], rampA[i][1], rampA[i + 1][0], rampA[i + 1][1], 20)) return false;
  }
  const rampB: [number, number][] = [
    [165, 385], [255, 330], [350, 295], [475, 258], [650, 218],
  ];
  for (let i = 0; i < rampB.length - 1; i++) {
    if (!checkSeg(rampB[i][0], rampB[i][1], rampB[i + 1][0], rampB[i + 1][1], 19)) return false;
  }
  return true;
}

/** Builds Zone 4: Vast Backlit Tokyo Metropolis, Dense Varied Low/Mid-Rise Carpet & Iconic Horizon Skyline! */
export function buildShinjukuSkyline(batch: MaterialBatcher, parent: Object3D, M: StreetMaterials) {
  const rng = makeRng(20261210);
  const skyBatch = new MaterialBatcher();

  // 1. Vast DRY matte dark urban ground slab out to 4.5 km (ZERO wet puddles leaking around railway piers!)
  batch.get(M.urbanDryAsphalt).box(-3200, -0.55, -3200, 4800, -0.22, 4800, 16);

  // 2. MONUMENTAL BACKLIT TOKYO SKYLINE CLUSTER (distance ~1,050..1,750 m along NE horizon — matches rewind_f01!)
  // Carefully positioned at distance >= 1,050 m so Shot 2 (Shitamachi rooftops) sees soft hazy horizon, NOT looming dark towers!
  const landmarkTowers: [
    x: number, z: number, w: number, d: number, h: number,
    mat: "blue" | "silver" | "emerald" | "metro" | "ivory",
    style: "stepped" | "finned" | "tapered" | "twinpeak" | "slab",
  ][] = [
    // Iconic hero left-center tapered trapezoid tower (Toranomon / Mori JP Tower!)
    [ 980,  690, 48, 42, 265, "silver",  "tapered"],
    // Iconic center-left twin-peak rounded/stepped towers right next to each other!
    [ 855,  845, 38, 36, 238, "blue",    "twinpeak"],
    [ 818,  882, 38, 36, 234, "silver",  "twinpeak"],

    // Organic skyline ridge from far-left (+X, -Z) across center to far-right (-X, +Z)
    [1180,  430, 42, 36, 175, "emerald", "finned"],
    [1120,  500, 40, 34, 152, "metro",   "stepped"],
    [1065,  575, 44, 38, 198, "blue",    "finned"],
    [1025,  635, 38, 34, 176, "ivory",   "slab"],
    [1040,  725, 42, 36, 186, "emerald", "stepped"],
    [ 935,  760, 40, 36, 180, "blue",    "finned"],
    [ 900,  800, 42, 36, 202, "metro",   "stepped"],
    [ 965,  840, 44, 38, 165, "silver",  "slab"],
    [ 885,  905, 40, 36, 190, "emerald", "finned"],
    [ 775,  925, 44, 38, 212, "blue",    "stepped"],
    [ 720,  960, 42, 38, 224, "metro",   "finned"],
    [ 675, 1015, 38, 34, 172, "ivory",   "slab"],
    [ 625, 1065, 44, 38, 196, "emerald", "stepped"],
    [ 575, 1120, 40, 36, 184, "blue",    "finned"],
    [ 515, 1170, 46, 40, 218, "silver",  "finned"],
    [ 455, 1220, 38, 34, 168, "metro",   "stepped"],
    [ 390, 1270, 42, 36, 182, "blue",    "slab"],
    [ 320, 1325, 44, 38, 214, "emerald", "finned"],
    [ 250, 1380, 40, 36, 170, "ivory",   "stepped"],
    [ 180, 1430, 44, 38, 188, "blue",    "finned"],
    [  95, 1485, 42, 36, 162, "metro",   "stepped"],

    // Secondary mid-distance skyscrapers stepping organically up beyond the Shuto Expressway!
    [ 820,  515, 36, 32, 128, "metro",   "stepped"],
    [ 780,  590, 38, 34, 146, "blue",    "finned"],
    [ 725,  665, 36, 32, 140, "emerald", "slab"],
    [ 670,  740, 40, 34, 158, "silver",  "finned"],
    [ 605,  815, 38, 32, 164, "blue",    "stepped"],
    [ 545,  890, 36, 32, 142, "ivory",   "slab"],
    [ 480,  960, 42, 36, 170, "emerald", "finned"],
    [ 415, 1025, 38, 34, 152, "metro",   "stepped"],
    [ 345, 1090, 40, 34, 160, "blue",    "finned"],
    [ 275, 1155, 36, 32, 136, "silver",  "slab"],
    [ 205, 1220, 42, 36, 182, "emerald", "finned"],
    [ 135, 1275, 38, 32, 146, "metro",   "stepped"],

    // Distant rear skyline depth layer fading softly into horizon mist (1.5..2.1 km!)
    [1300,  720, 44, 38, 178, "silver",  "stepped"],
    [1220,  840, 46, 40, 208, "blue",    "finned"],
    [1140,  950, 44, 38, 192, "emerald", "slab"],
    [1040, 1050, 48, 42, 222, "metro",   "finned"],
    [ 950, 1150, 44, 38, 190, "silver",  "stepped"],
    [ 850, 1245, 46, 40, 206, "blue",    "finned"],
    [ 740, 1345, 44, 38, 184, "ivory",   "slab"],
    [ 620, 1445, 46, 40, 198, "emerald", "finned"],
    [ 495, 1535, 44, 38, 186, "blue",    "stepped"],
    [ 360, 1615, 44, 38, 172, "metro",   "slab"],

    // Subtle North backdrop towers far behind Aoyama-Koji street (for Shot 4 skyline glimpse!)
    [ -52,  145, 28, 24,  76, "blue",    "finned"],
    [  18,  185, 30, 26,  90, "metro",   "stepped"],
    [ -98,  220, 32, 26, 102, "emerald", "finned"],
  ];

  for (const [tx, tz, tw, td, th, mk, st] of landmarkTowers) {
    addTokyoLandmarkTower(skyBatch, M, tx, tz, tw, td, th, mk, st, rng);
  }

  // Two iconic Tokyo broadcast spires on the backlit skyline (Tokyo Tower red/white left-center + distant spire right-center!)
  addBroadcastSpire(skyBatch, M, 932, 742, 256, true);
  addBroadcastSpire(skyBatch, M, 635, 1155, 245, false);

  skyBatch.flushInto(parent, "tokyo_horizon_skyline");

  // =========================================================================
  // 3. DENSE VARIED LOW/MID-RISE TOKYO URBAN CARPET (NEAR/MID 0..1.5 km)
  //    Calibrated to authentic 3-7 story (9-24 m) heights around the Shuto Expressway so the sweeping highway POPS!
  // =========================================================================
  const archetypes = compileUrbanCarpetArchetypes(M);
  const pools: { x: number; z: number; sx: number; sy: number; sz: number; rot: number; tint: number }[][] = [[], [], [], []];

  const wallTints = [
    0xd4d0c8, // weathered off-white concrete
    0xbcb8b0, // medium grey concrete
    0xaea498, // muted beige-taupe
    0x948a7e, // Showa concrete
    0xc09b86, // warm terracotta
    0x82868e, // cool slate concrete
    0x9c887a, // dusty brown brick
    0xdcd8d0, // pale concrete
  ];

  for (let gx = -1080; gx <= 1520; gx += 22) {
    for (let gz = -960; gz <= 1620; gz += 22) {
      // Keep Zone 1 (Aoyama-Koji hero street) untouched
      if (gx > -52 && gx < 36 && gz > -66 && gz < 88) continue;
      // Keep Zone 2 (Shitamachi rooftop quarter) untouched
      if (gx >= 32 && gx <= 162 && gz >= -56 && gz <= 74) continue;
      // Keep Zone 3 curated railway-side apartment band untouched (`s in [-76..118], |lat| < 68`)
      const dxR = gx - 182, dzR = gz - 56;
      const sR = dxR * 0.58 + dzR * 0.8146;
      const latR = dxR * -0.8146 + dzR * 0.58;
      if (sR > -78 && sR < 120 && Math.abs(latR) < 69) continue;
      if (!isClearOfRailway(gx, gz, 13.0)) continue;
      // Keep generous breathing corridor around the sweeping curved Shuto Expressway interchange!
      if (!isClearOfExpressway(gx, gz)) continue;

      // Carve organic major Tokyo arterial avenues every ~154 m
      const inAveX = Math.abs(((gx + 770) % 154) - 77) < 8.5;
      const inAveZ = Math.abs(((gz + 770) % 154) - 77) < 8.5;
      if (inAveX || inAveZ) continue;
      if (gx < -240 && gz < -150) continue; // behind View 1 camera!

      const ox = gx + rng.range(-4.0, 4.0);
      const oz = gz + rng.range(-4.0, 4.0);
      if (!isClearOfRailway(ox, oz, 11.0) || !isClearOfExpressway(ox, oz)) continue;

      // Rich blend of broad 4-7 story Japanese apartment slabs + kawara-roofed residential clusters!
      const roll = rng.next();
      const archIdx = roll < 0.34 ? 0 : roll < 0.50 ? 1 : roll < 0.68 ? 2 : 3;

      const sx = rng.range(0.90, 1.48);
      const sz = rng.range(0.90, 1.48);
      // Keep heights cleanly at 9-24 m around expressway (below/at highway canopy height so curved decks pop!),
      // rising gently to 22-42 m approaching the distant skyscraper skyline!
      const nearExpressway = Math.hypot(ox - 310, oz - 280) < 340;
      let sy = archIdx === 3
        ? rng.range(0.85, 1.15)
        : nearExpressway
          ? rng.range(0.62, 1.38)
          : rng.range(0.75, 1.85);
      if (ox + oz > 1150 && archIdx !== 3) sy *= rng.range(1.15, 1.65);

      const rot = rng.next() < 0.5 ? 0 : Math.PI * 0.5;
      // Within 260 m of the fly-in / railway / Shitamachi corridor, place real high-detail 18k-tri Meshy PBR buildings
      // (sharing the 8 GPU BLASes!) so mid-altitude shots see zero procedural low-poly blocks!
      const nearFlyCorridor = Math.hypot(ox - 115, oz - 25) < 265;
      if (nearFlyCorridor) {
        const midIds: MeshyBuildingId[] = [
          "jp_apt_cream_5f",
          "jp_apt_brick_6f",
          "jp_apt_grey_7f",
          "jp_commercial_back_4f",
          "jp_office_midrise_8f",
          "jp_house_kawara_2f_a",
          "jp_house_kawara_2f_b",
        ];
        const midId = archIdx === 3
          ? (rng.next() < 0.5 ? "jp_house_kawara_2f_a" : "jp_house_kawara_2f_b")
          : midIds[Math.floor(rng.next() * 5)];
        const targetH = archIdx === 3 ? 9.5 * sy : 14.5 * sy;
        placeMeshyBuilding(parent, midId, ox, oz, {
          w: 13.5 * sx,
          d: 11.5 * sz,
          h: targetH,
          yaw: rot + (rng.next() < 0.5 ? Math.PI : 0),
        });
      } else {
        pools[archIdx].push({ x: ox, z: oz, sx, sy, sz, rot, tint: rng.pick(wallTints) });
      }
    }
  }

  for (let a = 0; a < archetypes.length; a++) {
    const items = pools[a];
    if (items.length === 0) continue;
    const parts = archetypes[a];
    for (let pi = 0; pi < parts.length; pi++) {
      const part = parts[pi];
      const im = new InstancedMesh(part.geometry, part.material, items.length);
      im.name = `tokyo_carpet_a${a}_p${pi}`;
      const arr = im.instanceMatrix.array as Float32Array;
      const tintable = pi === 0;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const c = Math.cos(it.rot), s = Math.sin(it.rot);
        const o = i * 16;
        arr[o + 0] = c * it.sx;  arr[o + 1] = 0;     arr[o + 2] = -s * it.sx; arr[o + 3] = 0;
        arr[o + 4] = 0;          arr[o + 5] = it.sy; arr[o + 6] = 0;          arr[o + 7] = 0;
        arr[o + 8] = s * it.sz;  arr[o + 9] = 0;     arr[o + 10] = c * it.sz; arr[o + 11] = 0;
        arr[o + 12] = it.x;      arr[o + 13] = -0.2; arr[o + 14] = it.z;      arr[o + 15] = 1;
        if (tintable) im.setColorAt(i, new Color(it.tint));
      }
      im.instanceMatrix.needsUpdate = true;
      parent.add(im);
    }
  }

  // =========================================================================
  // 4. ULTRA-LIGHTWEIGHT FAR HORIZON TOKYO SPRAWL RING (1.5 km -> 3.6 km!)
  //    100% eliminates ANY bare ground slab edge on upper-left or upper-right of the 300 m Aerial View!
  // =========================================================================
  const farMb = new MultiMatBuilder();
  const fw = farMb.get(M.tokyoMidGrey);
  const fr = farMb.get(M.shitamachiRoofMembrane);
  fw.box(-14, 0, -12, 14, 18, 12, 6);
  fr.box(-14.1, 18, -12.1, 14.1, 18.6, 12.1, 6);
  const farParts = farMb.buildParts().parts;
  const farBlocks: { x: number; z: number; sx: number; sy: number; sz: number; tint: number }[] = [];

  for (let gx = -1000; gx <= 3800; gx += 46) {
    for (let gz = -800; gz <= 3800; gz += 46) {
      // Skip inner region already densely populated by high-detail carpet above
      if (gx >= -1080 && gx <= 1520 && gz >= -960 && gz <= 1620) continue;
      // Only populate forward/flanking horizon visible from View 1 looking NE (+X, +Z)
      if (gx + gz < -250) continue;
      const dist = Math.hypot(gx + 200, gz + 200);
      if (dist > 4400) continue;
      const hVar = dist < 2400 ? rng.range(0.75, 2.8) : rng.range(0.65, 2.3);
      farBlocks.push({
        x: gx + rng.range(-13, 13),
        z: gz + rng.range(-13, 13),
        sx: rng.range(0.75, 1.65),
        sy: hVar,
        sz: rng.range(0.75, 1.65),
        tint: rng.pick(wallTints),
      });
    }
  }
  for (let pi = 0; pi < farParts.length; pi++) {
    const part = farParts[pi];
    const im = new InstancedMesh(part.geometry, part.material, farBlocks.length);
    im.name = `tokyo_far_horizon_p${pi}`;
    const arr = im.instanceMatrix.array as Float32Array;
    for (let i = 0; i < farBlocks.length; i++) {
      const it = farBlocks[i];
      const o = i * 16;
      arr[o + 0] = it.sx; arr[o + 1] = 0;     arr[o + 2] = 0;     arr[o + 3] = 0;
      arr[o + 4] = 0;     arr[o + 5] = it.sy; arr[o + 6] = 0;     arr[o + 7] = 0;
      arr[o + 8] = 0;     arr[o + 9] = 0;     arr[o + 10] = it.sz; arr[o + 11] = 0;
      arr[o + 12] = it.x; arr[o + 13] = -0.3; arr[o + 14] = it.z; arr[o + 15] = 1;
      if (pi === 0) im.setColorAt(i, new Color(it.tint));
    }
    im.instanceMatrix.needsUpdate = true;
    parent.add(im);
  }
}
