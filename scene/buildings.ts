// WalkRT v2 Modular Urban Street Architecture:
// - Crowned parabolic asphalt roadbed sloping into segmented precast concrete L-gutters (L字溝)
// - Recessed storm-drain catch basins with inset slotted steel grates
// - Block-by-block chamfered granite curbstones with mortar expansion joints & sloped crosswalk ramps
// - True flush embedded road manhole assemblies (cut-asphalt collar, flanged iron frame, recessed ribbed lid)
// - 12 hero buildings with stepped chamfered stone water-table plinths, recessed shadow grooves,
//   door thresholds, bolted steel wall mounting flanges, downspout drain shoes, and 3D recessed interiors.
import {
  Group,
  PointLight,
  RectAreaLight,
  type MeshStandardMaterial,
  type Object3D,
} from "@threert/scene";
import { ATLAS_RECTS, ATLAS_SIZE } from "./atlas-rects.ts";
import { MaterialBatcher, MeshBuilder, atlasUV, makeRng } from "./builder.ts";
import type { StreetMaterials } from "./materials.ts";
import { placeMeshyBuilding, type MeshyBuildingId } from "./meshy-buildings.ts";
import {
  addModularAcCondenser,
  addModularBalconyDivider,
  addModularCasementWindow,
  addModularLouverGrille,
  addModularMeterAndConduitRiser,
  addModularRollupShutterHood,
  recordInteriorWindows,
} from "./modular-facades.ts";

const uv = (key: string) => atlasUV(ATLAS_RECTS[key], ATLAS_SIZE);

/** Exact crowned roadway elevation at lateral offset x (metres): +4.2 cm at center, 0 at gutter seam |x|=2.35. */
export function roadCrownY(x: number): number {
  const u = Math.min(1, Math.abs(x) / 2.35);
  return 0.042 * (1 - u * u);
}

export interface BuildingSpec {
  id: string;
  side: "west" | "east";
  z0: number;
  z1: number;
  depth: number;
  floors: number;
  floorH: number;
  facade: keyof Pick<
    StreetMaterials,
    "brickWarm" | "brickDark" | "brickWhite" | "tileCream" | "tileSlate" | "concreteArch" | "plasterBeige" | "stuccoWhite" | "claddingDark"
  >;
  trim: "concrete" | "plaster" | "cedar" | "darkWood";
  fascia: string;
  blade?: string;
  bladeY?: number;
  interior: string;
  canopy: "awning_navy" | "awning_burgundy" | "awning_forest" | "awning_ochre" | "flat_dark" | "eaves_tile" | "none";
  noren?: "n_ramen" | "n_sake" | "n_tea";
  koshi?: boolean;
  balconies?: boolean;
  pitchedRoof?: boolean;
  shopLightColor: number;
  shopLightIntensity: number;
  poster?: "poster_art" | "poster_jazz";
}

/**
 * Embedded road/alley manhole assembly: NO floating cylinder!
 * Built as a flush cast-iron flanged frame seated inside the road crown, dark 7mm annular expansion gap,
 * recessed cast-iron lid with concentric anti-slip ribs & twin pry-bar keyways.
 */
export function addEmbeddedManhole(batch: MaterialBatcher, M: StreetMaterials, cx: number, cy: number, cz: number, scale = 1) {
  const iron = batch.get(M.castIronWeathered);
  const seam = batch.get(M.mortarSeam);
  const rFrameOut = 0.43 * scale;
  const rFrameIn = 0.372 * scale;
  const rLid = 0.362 * scale;

  // Flush weathered cast-iron outer collar ring (top sits only +3mm proud of crowned asphalt)
  iron.annulus(cx, cy - 0.035, cz, rFrameIn, rFrameOut, 0.038, 28);
  // Dark recessed annular clearance gap between frame and lid (collects grit & shadow!)
  seam.annulus(cx, cy - 0.012, cz, rLid, rFrameIn, 0.011, 24);
  // Recessed cast-iron lid sitting flush inside the collar (1mm below collar top)
  iron.cylinder(cx, cy - 0.02, cz, rLid, rLid, 0.022, 28, true);
  // Concentric raised anti-slip tread rings (2.5mm relief catching crisp grazing specular!)
  for (const rf of [0.14, 0.23, 0.31]) {
    iron.annulus(cx, cy + 0.001, cz, (rf - 0.012) * scale, (rf + 0.012) * scale, 0.0035, 24);
  }
  // Radial ribs & twin dark recessed pry-bar keyhole slots
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const x0 = cx + Math.cos(a) * 0.14 * scale, z0 = cz + Math.sin(a) * 0.14 * scale;
    const x1 = cx + Math.cos(a) * 0.32 * scale, z1 = cz + Math.sin(a) * 0.32 * scale;
    iron.tube([[x0, cy + 0.0025, z0], [x1, cy + 0.0025, z1]], 0.004 * scale, 4);
  }
  for (const s of [-1, 1]) {
    seam.cbox(cx + s * 0.33 * scale, cy + 0.002, cz, 0.026 * scale, 0.004, 0.055 * scale);
  }
}

/** Builds crowned roadway, precast concrete L-gutters, recessed catch basins, adaptive RT micro-displaced granite curbstones & brick sidewalks. */
export function buildStreetscape(batch: MaterialBatcher, M: StreetMaterials, procParent?: Object3D, unifiedPocket = false) {
  const asphalt = batch.get(M.asphalt);
  const sidewalk = batch.get(M.sidewalk);
  const curb = batch.get(M.curb);
  const gutter = batch.get(M.gutterConcrete);
  const alley = batch.get(M.alleyStone);
  const yellow = batch.get(M.tactileYellow);
  const seam = batch.get(M.mortarSeam);
  const iron = batch.get(M.castIronWeathered);

  // 1. Sub-base dark earth/asphalt apron (clipped cleanly to [-46, +46] x [-52, +52] when embedded in M13 6.14 km city!)
  const ax = unifiedPocket ? 45.8 : 60;
  const az = unifiedPocket ? 51.8 : 90;
  asphalt.box(-ax, -0.35, -az, ax, -0.05, az, 1);

  // 2. Crowned parabolic asphalt roadway (x in [-2.35, +2.35], 8 longitudinal strips for smooth drainage camber!)
  const strips = 8;
  const xMinR = -2.35, xMaxR = 2.35;
  const roadZ = 41.0;
  for (let s = 0; s < strips; s++) {
    const xa = xMinR + (s / strips) * (xMaxR - xMinR);
    const xb = xMinR + ((s + 1) / strips) * (xMaxR - xMinR);
    const ya = roadCrownY(xa);
    const yb = roadCrownY(xb);
    asphalt.quad([xa, ya, roadZ], [xb, yb, roadZ], [xb, yb, -roadZ], [xa, ya, -roadZ]);
  }
  // North T-Junction East-West Avenue (z in [41.0, 48.8]) & South Cross-Avenue (z in [-48.8, -41.0]):
  // Flush crowned wet-reflective asphalt so turning vehicles, brake lights & tire spray reflect continuously!
  for (const zCenter of [44.9, -44.9]) {
    const zHalf = 3.9;
    const aveStrips = 6;
    for (let s = 0; s < aveStrips; s++) {
      const za = zCenter - zHalf + (s / aveStrips) * (zHalf * 2);
      const zb = zCenter - zHalf + ((s + 1) / aveStrips) * (zHalf * 2);
      const ua = (za - zCenter) / zHalf;
      const ub = (zb - zCenter) / zHalf;
      const ya = 0.028 * (1 - ua * ua);
      const yb = 0.028 * (1 - ub * ub);
      asphalt.quad([-46.0, ya, zb], [46.0, ya, zb], [46.0, yb, za], [-46.0, yb, za]);
    }
  }
  // Cross-street asphalt aprons (seamlessly meeting cooked 6.14 km road at y = 0.0 when unified!)
  if (!unifiedPocket) {
    asphalt.box(-60, -0.02, 54, 60, 0.01, 90, 1);
    asphalt.box(-60, -0.02, -90, 60, 0.01, -54, 1);
  } else {
    asphalt.box(-45.8, -0.06, 40.5, 45.8, -0.005, 51.8, 1);
    asphalt.box(-45.8, -0.06, -51.8, 45.8, -0.005, -40.5, 1);
    asphalt.box(-45.8, -0.06, -40.5, -18.5, -0.005, 40.5, 1);
    asphalt.box(18.5, -0.06, -40.5, 45.8, -0.005, 40.5, 1);
  }

  // 3. Precast concrete L-shaped drainage gutter channels (x in [-2.75..-2.35] and [2.35..2.75], z in [-41..+41])
  // Slopes smoothly from y = 0.0 at asphalt edge down to y = -0.022 at curb toe, segmented with dark expansion joints!
  const catchBasinZs = [-36, -28, -20, -12, 12, 20, 28, 36];
  const isCatchBasin = (z: number) => catchBasinZs.some((bz) => Math.abs(z - bz) < 0.42);

  for (const side of [-1, 1] as const) {
    const xRoad = side * 2.35;
    const xCurb = side * 2.75;
    const xLo = Math.min(xRoad, xCurb);
    const xHi = Math.max(xRoad, xCurb);

    // Dark recessed bitumen expansion joint between asphalt and precast concrete gutter
    seam.box(xRoad - 0.014, -0.008, -41.0, xRoad + 0.014, 0.002, 41.0, 1);
    // Sub-gutter dark drainage pit floor under catch basins
    seam.box(xLo, -0.09, -41.0, xHi, -0.06, 41.0, 1);

    for (let z = -40.8; z < 40.8; z += 1.2) {
      const z0 = z, z1 = Math.min(41.0, z + 1.185);
      const zMid = (z0 + z1) * 0.5;
      if (isCatchBasin(zMid)) {
        // Recessed storm-drain catch basin: concrete end cheeks + sunken cast-iron frame + 9 individual flush grate bars!
        const gZ0 = zMid - 0.34, gZ1 = zMid + 0.34;
        // Concrete slab before & after grate pocket
        if (side === -1) {
          gutter.quad([xCurb, -0.022, gZ0], [xRoad, 0.0, gZ0], [xRoad, 0.0, z0], [xCurb, -0.022, z0]);
          gutter.quad([xCurb, -0.022, z1], [xRoad, 0.0, z1], [xRoad, 0.0, gZ1], [xCurb, -0.022, gZ1]);
        } else {
          gutter.quad([xRoad, 0.0, gZ0], [xCurb, -0.022, gZ0], [xCurb, -0.022, z0], [xRoad, 0.0, z0]);
          gutter.quad([xRoad, 0.0, z1], [xCurb, -0.022, z1], [xCurb, -0.022, gZ1], [xRoad, 0.0, gZ1]);
        }
        // Cast-iron perimeter seat frame flush with gutter slope
        iron.box(xLo + 0.02, -0.03, gZ0, xHi - 0.02, -0.004, gZ0 + 0.04, 1);
        iron.box(xLo + 0.02, -0.03, gZ1 - 0.04, xHi - 0.02, -0.004, gZ1, 1);
        iron.box(xLo + 0.02, -0.03, gZ0, xLo + 0.06, -0.004, gZ1, 1);
        iron.box(xHi - 0.06, -0.03, gZ0, xHi - 0.02, -0.004, gZ1, 1);
        // Individual transverse slotted steel grate bars spanning the dark drainage pit
        const nBars = 9;
        for (let b = 0; b < nBars; b++) {
          const bz = gZ0 + 0.06 + (b / (nBars - 1)) * (gZ1 - gZ0 - 0.12);
          iron.box(xLo + 0.055, -0.024, bz - 0.013, xHi - 0.055, -0.006, bz + 0.013, 1);
        }
      } else {
        // Sloped concrete gutter block (slightly crowned into the curb toe)
        if (side === -1) {
          gutter.quad([xCurb, -0.022, z1], [xRoad, 0.0, z1], [xRoad, 0.0, z0], [xCurb, -0.022, z0]);
        } else {
          gutter.quad([xRoad, 0.0, z1], [xCurb, -0.022, z1], [xCurb, -0.022, z0], [xRoad, 0.0, z0]);
        }
      }
      // Dark recessed 1.5 cm mortar joint between gutter blocks
      seam.box(xLo, -0.025, z1, xHi, -0.006, Math.min(41.0, z + 1.2), 1);
    }
  }

  // 4. Sidewalks (y = SH = 0.15 m) & Chamfered Granite Curbstones (terminating cleanly at z = ±41.0 cross-avenues!)
  const SH = 0.15;
  const heroSidewalkY = SH;
  sidewalk.box(-6.4, -0.03, -41.0, -2.97, SH, -36, 1);
  sidewalk.box(-6.4, -0.03, -36, -2.97, heroSidewalkY, 24, 1);
  sidewalk.box(-6.4, -0.03, 24, -2.97, SH, 41.0, 1);
  // Crosswalk flush apron (west & east)
  sidewalk.box(-6.4, -0.03, -2.8, -2.97, SH, 2.8, 1);
  sidewalk.box(2.97, -0.03, -41.0, 6.4, SH, -36, 1);
  sidewalk.box(2.97, -0.03, -36, 6.4, heroSidewalkY, 3.6, 1);
  sidewalk.box(2.97, -0.03, -2.8, 6.4, SH, 2.8, 1);
  sidewalk.box(2.97, -0.03, 3.6, 6.4, SH, 3.8, 1);
  sidewalk.box(2.97, -0.03, 9.6, 6.4, SH, 41.0, 1);

  // North T-Junction & South Avenue flanking sidewalks + granite curbs
  sidewalk.box(-46.0, -0.03, 49.02, 46.0, SH, 54.0, 1);
  sidewalk.box(-46.0, -0.03, 38.6, -6.4, SH, 40.78, 1);
  sidewalk.box(6.4, -0.03, 38.6, 46.0, SH, 40.78, 1);
  curb.chamferBox(-46.0, -0.03, 48.8, 46.0, SH, 49.02, 0.025);
  curb.chamferBox(-46.0, -0.03, 40.78, -2.75, SH, 41.0, 0.025);
  curb.chamferBox(2.75, -0.03, 40.78, 46.0, SH, 41.0, 0.025);

  sidewalk.box(-46.0, -0.03, -54.0, 46.0, SH, -49.02, 1);
  sidewalk.box(-46.0, -0.03, -40.78, -6.4, SH, -38.6, 1);
  sidewalk.box(6.4, -0.03, -40.78, 46.0, SH, -38.6, 1);
  curb.chamferBox(-46.0, -0.03, -49.02, 46.0, SH, -48.8, 0.025);
  curb.chamferBox(-46.0, -0.03, -41.0, -2.75, SH, -40.78, 0.025);
  curb.chamferBox(2.75, -0.03, -41.0, 46.0, SH, -40.78, 0.025);

  // Dark recessed mortar expansion joint between curb back and interlocking sidewalk pavers
  seam.box(-2.985, 0.0, -41.0, -2.96, SH - 0.008, 41.0, 1);
  seam.box(2.96, 0.0, -41.0, 2.985, SH - 0.008, 3.8, 1);
  seam.box(2.96, 0.0, 9.6, 2.985, SH - 0.008, 41.0, 1);

  // Chamfered Granite Curbstones with mortar expansion joints
  const layCurbRun = (side: -1 | 1, zStart: number, zEnd: number, yTop: number) => {
    const x0 = side === -1 ? -2.97 : 2.75;
    const x1 = side === -1 ? -2.75 : 2.97;
    const roadDir: 1 | -1 = side === -1 ? 1 : -1;
    const step = 1.2;
    for (let z = zStart; z < zEnd - 0.05; z += step) {
      const z1 = Math.min(zEnd, z + step - 0.018);
      const bev = Math.min(0.032, (yTop + 0.01) * 0.42);
      curb.curbBlock(x0, -0.03, z, x1, yTop, z1, roadDir, bev);
      if (z1 < zEnd - 0.02) {
        seam.box(x0 + 0.008, -0.03, z1, x1 - 0.008, yTop - 0.018, Math.min(zEnd, z + step), 1);
      }
    }
  };

  // Helper for sloped granite curb ramp block transitioning smoothly from yA to yB along Z
  const curbRamp = (side: -1 | 1, zA: number, yA: number, zB: number, yB: number) => {
    const x0 = side === -1 ? -2.97 : 2.75;
    const x1 = side === -1 ? -2.75 : 2.97;
    // Sloped top & vertical sides
    curb.quad([x0, yB, zB], [x1, yB, zB], [x1, yA, zA], [x0, yA, zA]);
    curb.quad([x1, -0.03, zB], [x1, -0.03, zA], [x1, yA, zA], [x1, yB, zB]);
    curb.quad([x0, -0.03, zA], [x0, -0.03, zB], [x0, yB, zB], [x0, yA, zA]);
  };

  // West curb (continuous across [-41.0, +41.0] with smooth sloped drop at central crosswalk [-2.3, 2.3])
  layCurbRun(-1, -41.0, -2.9, SH);
  curbRamp(-1, -2.9, SH, -2.3, 0.025);
  layCurbRun(-1, -2.3, 2.3, 0.025);
  curbRamp(-1, 2.3, 0.025, 2.9, SH);
  layCurbRun(-1, 2.9, 41.0, SH);

  // East curb (with central crosswalk drop AND smooth sloped apron into East Lantern Alley [3.8, 9.6])
  layCurbRun(1, -41.0, -2.9, SH);
  curbRamp(1, -2.9, SH, -2.3, 0.025);
  layCurbRun(1, -2.3, 2.3, 0.025);
  curbRamp(1, 2.3, 0.025, 2.9, SH);
  layCurbRun(1, 2.9, 3.6, SH);
  curbRamp(1, 3.6, SH, 4.0, 0.045);
  layCurbRun(1, 4.0, 9.4, 0.045);
  curbRamp(1, 9.4, 0.045, 9.8, SH);
  layCurbRun(1, 9.8, 41.0, SH);

  // East lantern alley stone paving + beveled border curbstones along alley edges
  alley.box(2.97, -0.02, 3.8, 28, SH, 9.6, 1);
  // Sloped stone threshold ramp connecting gutter into alley
  alley.quad([2.75, 0.045, 9.5], [2.97, SH, 9.5], [2.97, SH, 3.9], [2.75, 0.045, 3.9]);
  curb.chamferBox(2.97, 0, 3.65, 28, SH + 0.018, 3.84, 0.01);
  curb.chamferBox(2.97, 0, 9.56, 28, SH + 0.018, 9.75, 0.01);

  // 5. Yellow tactile paving strips (flush chamfered inset tiles, seated into sidewalk with dark micro-joint!)
  yellow.chamferBox(-3.62, SH - 0.005, -40.6, -3.32, SH + 0.007, 40.6, 0.005);
  yellow.chamferBox(3.32, SH - 0.005, -40.6, 3.62, SH + 0.007, 3.4, 0.005);
  yellow.chamferBox(3.32, SH - 0.005, 10.0, 3.62, SH + 0.007, 40.6, 0.005);
  yellow.chamferBox(-3.32, SH - 0.005, -1.5, -2.97, SH + 0.007, 1.5, 0.005);
  yellow.chamferBox(2.97, SH - 0.005, -1.5, 3.32, SH + 0.007, 1.5, 0.005);

  // 6. True Embedded Structural Road & Alley Manholes (seated flush to exact crown elevation + uphill lip clearance!)
  addEmbeddedManhole(batch, M, 0.82, roadCrownY(0.82) + 0.008, -18.5, 1.0);
  addEmbeddedManhole(batch, M, -0.88, roadCrownY(-0.88) + 0.008, 16.0, 1.0);
  addEmbeddedManhole(batch, M, 11.5, SH + 0.002, 6.7, 0.88);
}

/** Helper: square steel wall mounting flange with 4 oxidized hex anchor bolts on an X-facing facade wall. */
function addWallFlangeX(batch: MaterialBatcher, M: StreetMaterials, xWall: number, dir: 1 | -1, cy: number, cz: number, hw = 0.075, hh = 0.075) {
  const iron = batch.get(M.castIronWeathered);
  const bolt = batch.get(M.rustBoltSteel);
  const xOut = xWall + dir * 0.018;
  iron.box(Math.min(xWall, xOut), cy - hh, cz - hw, Math.max(xWall, xOut), cy + hh, cz + hw, 1);
  // 4 corner bolt heads protruding slightly from flange
  const bx0 = xOut, bx1 = xOut + dir * 0.012;
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bolt.box(Math.min(bx0, bx1), cy + sy * (hh - 0.022) - 0.011, cz + sz * (hw - 0.022) - 0.011, Math.max(bx0, bx1), cy + sy * (hh - 0.022) + 0.011, cz + sz * (hw - 0.022) + 0.011, 1);
    }
  }
}

/** Builds one hero street-front building with stepped stone plinths, shadow-gap joints, bolted brackets & 3D shop interior. */
export function buildHeroBuilding(
  batch: MaterialBatcher,
  parent: Object3D,
  lights: Object3D,
  M: StreetMaterials,
  spec: BuildingSpec,
  seed: number,
) {
  const r = makeRng(seed);
  const isWest = spec.side === "west";
  const dir: 1 | -1 = isWest ? 1 : -1;
  const xFront = isWest ? -6.1 : 6.1;
  const xBack = xFront - dir * spec.depth;
  const xMin = Math.min(xFront, xBack);
  const xMax = Math.max(xFront, xBack);

  const groundY = 0.15;
  const gfH = 3.75;
  const totalH = groundY + gfH + (spec.floors - 1) * spec.floorH;
  const zMin = spec.z0;
  const zMax = spec.z1;
  const zMid = (zMin + zMax) * 0.5;
  const width = zMax - zMin;

  const facadeMat = M[spec.facade];
  const facadeB = batch.get(facadeMat);
  const trimMat =
    spec.trim === "cedar"
      ? M.cedarWood
      : spec.trim === "darkWood"
        ? M.darkWood
        : spec.trim === "plaster"
          ? M.plasterTrim
          : M.concreteTrim;
  const trimB = batch.get(trimMat);
  const ironB = batch.get(M.darkIron);
  const weatheredIronB = batch.get(M.castIronWeathered);
  const bronzeB = batch.get(M.anodizedBronze);
  const woodB = batch.get(M.interiorWood);
  const plasterIntB = batch.get(M.interiorPlaster);
  const roofB = batch.get(M.roofTile);
  const glassB = batch.get(M.shopGlass);
  const plinthB = batch.get(M.concreteTrim);
  const seamB = batch.get(M.mortarSeam);

  // 1. Upper-floor main building mass — M2 high-texel (0.430 mm/px) modular ceramic tile & fair-faced concrete + 3D casement windows!
  const heroUpperMap: Record<BuildingSpec["facade"], MeshStandardMaterial> = {
    brickWarm: M.modTileTerracotta,
    brickDark: M.heroBrickDark,
    brickWhite: M.modTileWarm,
    stuccoWhite: M.heroStuccoRough,
    tileCream: M.modTileWarm,
    concreteArch: M.modConcreteForm,
    claddingDark: M.modTileSlate,
    plasterBeige: M.modTileWarm,
    tileSlate: M.modTileSlate,
  };
  const upperWallMat = heroUpperMap[spec.facade] ?? facadeMat;
  const upperWallB = batch.get(upperWallMat);
  upperWallB.box(xMin, groundY + gfH, zMin, xMax, totalH, zMax, 1);

  const kitRefs = {
    frameMat: spec.trim === "cedar" || spec.trim === "darkWood" ? M.modAnodizedBronze : M.modAnodizedSilver,
    sillMat: M.concreteTrim,
    glassMat: M.interiorParallaxHero,
    galvMat: M.modGalvanizedSteel,
    silverMat: M.modAnodizedSilver,
    hvacBodyMat: M.tokyoHvacWhite,
    darkIronMat: M.darkIron,
    copperWrapMat: M.modCopperWrap,
    brassMat: M.warmBrass,
    gasketMat: M.modRubberGasket,
  };

  // REAL 3D RECESSED MODULAR CASEMENT WINDOWS + INTERIOR PARALLAX ON FRONT (`xFront`), REAR (`xBack`), AND EXPOSED FLANKS!
  {
    const bayTarget = 2.35;
    const nWin = Math.max(2, Math.floor((width - 1.1) / bayTarget));
    const span = width - 1.1;

    for (let fl = 1; fl < spec.floors; fl++) {
      const wy0 = groundY + gfH + (fl - 1) * spec.floorH + 0.78;
      const wy1 = wy0 + 1.62;
      // Front street-facing windows (skip 2F where cedar kōshi covers front)
      if (!(spec.koshi && fl === 1)) {
        for (let b = 0; b < nWin; b++) {
          const wcz = zMin + 0.55 + ((b + 0.5) / nWin) * span;
          const whw = Math.min(0.76, (span / nWin) * 0.36);
          addModularCasementWindow(batch, kitRefs, "x", xFront, dir, wcz - whw, wcz + whw, wy0, wy1, true);
        }

        // Extruded ventilation louver grilles mounted neatly on selected spandrel piers
        if (nWin >= 3 && (fl + seed) % 2 === 0) {
          const pierZ = zMin + 0.55 + (1.0 / nWin) * span;
          addModularLouverGrille(batch, kitRefs, "x", xFront, dir, pierZ - 0.16, pierZ + 0.16, wy1 - 0.38, wy1 - 0.04);
        }

        // Wall-mounted split AC condenser units with bolted L-brackets & copper piping on clear non-balcony 2F piers
        if (fl === 1 && nWin >= 4 && (!spec.blade || spec.id === "e_tailor" || spec.id === "w_mart")) {
          const pierBetween01 = zMin + 0.55 + (1.0 / nWin) * span;
          addModularAcCondenser(batch, kitRefs, "x", xFront, dir, pierBetween01, wy0 + 0.14, 0.80);
        }
      }

      // Rear back-alley facade (`xBack`, facing `-dir`): modular casements + split AC condensers!
      const backDir = (dir === 1 ? -1 : 1) as 1 | -1;
      for (let b = 0; b < nWin; b++) {
        if (b === nWin - 1) continue; // reserve last bay for exterior steel fire-escape stair & exhaust duct
        const wcz = zMin + 0.55 + ((b + 0.5) / nWin) * span;
        const whw = Math.min(0.66, (span / nWin) * 0.32);
        addModularCasementWindow(batch, kitRefs, "x", xBack, backDir, wcz - whw, wcz + whw, wy0 + 0.08, wy1 - 0.08, false);
      }
      if (fl <= 2 && nWin >= 3) {
        const rearAcZ = zMin + 0.55 + (1.0 / nWin) * span;
        addModularAcCondenser(batch, kitRefs, "x", xBack, backDir, rearAcZ, wy0 + 0.12, 0.85);
      }

      // Exposed corner & upper-story Z-flanks (any floor >= 3 rising above adjacent roofs, plus block ends & Lantern Alley)
      const exposeSouth = fl >= 3 || zMin <= -39.5 || Math.abs(zMin - 9.7) < 0.25;
      const exposeNorth = fl >= 3 || zMax >= 39.5 || Math.abs(zMax - 3.7) < 0.25;
      const nSide = Math.max(2, Math.floor((spec.depth - 1.4) / 2.8));
      const sideSpan = spec.depth - 1.4;
      for (const [expose, zWall, zDir] of [
        [exposeSouth, zMin, -1],
        [exposeNorth, zMax, 1],
      ] as const) {
        if (!expose) continue;
        for (let sb = 0; sb < nSide; sb++) {
          const wcx = xMin + 0.7 + ((sb + 0.5) / nSide) * sideSpan;
          const whw = Math.min(0.62, (sideSpan / nSide) * 0.32);
          addModularCasementWindow(batch, kitRefs, "z", zWall, zDir, wcx - whw, wcx + whw, wy0, wy1, true);
        }
        if (fl === 3) {
          const midFlankX = xMin + 0.7 + (1.0 / nSide) * sideSpan;
          addModularLouverGrille(batch, kitRefs, "z", zWall, zDir, midFlankX - 0.18, midFlankX + 0.18, wy1 - 0.42, wy1 - 0.06);
        }
      }
    }

    // Authentic Tokyo back-alley service architecture on `xBack`: galvanized kitchen exhaust riser + steel fire-escape stair landings!
    const backDir = (dir === 1 ? -1 : 1) as 1 | -1;
    const steelRiser = batch.get(M.brushedSteel);
    const ductZ = zMax - 1.15;
    const ductX = xBack + backDir * 0.24;
    steelRiser.box(ductX - 0.18, groundY + 1.8, ductZ - 0.18, ductX + 0.18, totalH + 1.15, ductZ + 0.18, 1);
    steelRiser.cylinder(ductX, totalH + 1.15, ductZ, 0.24, 0.18, 0.32, 8);
    for (let fl = 1; fl < spec.floors; fl++) {
      const ly = groundY + gfH + (fl - 1) * spec.floorH;
      const lxOut = xBack + backDir * 1.05;
      const lz0 = zMin + 0.8, lz1 = Math.min(zMax - 1.8, zMin + 4.2);
      if (lz1 > lz0 + 1.2) {
        weatheredIronB.box(Math.min(xBack, lxOut), ly - 0.08, lz0, Math.max(xBack, lxOut), ly + 0.04, lz1, 1);
        ironB.tube([[lxOut, ly + 0.95, lz0], [lxOut, ly + 0.95, lz1]], 0.022, 5);
        ironB.tube([[xBack, ly + 0.95, lz0], [lxOut, ly + 0.95, lz0]], 0.022, 5);
        ironB.tube([[xBack, ly + 0.95, lz1], [lxOut, ly + 0.95, lz1]], 0.022, 5);
        for (let pz = lz0; pz <= lz1; pz += 0.34) {
          ironB.cylinder(lxOut, ly + 0.04, pz, 0.011, 0.011, 0.91, 4);
        }
        if (fl > 1) {
          // Diagonal steel stair stringers descending to floor below
          const prevY = ly - spec.floorH;
          weatheredIronB.tube([[lxOut - backDir * 0.18, ly, lz0 + 0.2], [lxOut - backDir * 0.18, prevY, lz1 - 0.2]], 0.035, 5);
          weatheredIronB.tube([[lxOut - backDir * 0.72, ly, lz0 + 0.2], [lxOut - backDir * 0.72, prevY, lz1 - 0.2]], 0.035, 5);
        }
      }
    }
  }

  // 2. Ground floor solid structural core behind shop interior
  // M9: 4 full walkable enterable interiors (Kissa Kagero Café, Aoyama Bookstore, Menya Kamogawa Ramen, Gallery Tower Lobby)
  const isEnterableCafe = spec.id === "w_cafe";
  const isEnterableBooks = spec.id === "w_books";
  const isEnterableRamen = spec.id === "e_ramen";
  const isEnterableLobby = spec.id === "w_gallery";
  const isEnterable = isEnterableCafe || isEnterableBooks || isEnterableRamen || isEnterableLobby;
  const intDepth = isEnterableLobby ? 5.8 : isEnterableCafe ? 5.4 : isEnterableBooks ? 4.6 : isEnterableRamen ? 4.4 : 2.4;
  const xIntBack = xFront - dir * (0.45 + intDepth);
  const xCoreMin = Math.min(xIntBack, xBack);
  const xCoreMax = Math.max(xIntBack, xBack);
  trimB.box(xCoreMin, groundY, zMin, xCoreMax, groundY + gfH, zMax, 1);

  const pierW = 0.62;
  const shopZ0 = zMin + pierW;
  const shopZ1 = zMax - pierW;
  const xShopFace = xFront - dir * 0.45;

  const xp0 = Math.min(xFront, xIntBack);
  const xp1 = Math.max(xFront, xIntBack);
  trimB.box(xp0, groundY, zMin, xp1, groundY + gfH, shopZ0, 1);
  trimB.box(xp0, groundY, shopZ1, xp1, groundY + gfH, zMax, 1);
  // Clad street-facing ground-floor piers in the building's high-texel 0.430 mm/px ceramic tile / concrete veneer!
  upperWallB.box(Math.min(xFront, xFront + dir * 0.022), groundY + 0.34, zMin + 0.01, Math.max(xFront, xFront + dir * 0.022), groundY + gfH, shopZ0 - 0.01, 1);
  upperWallB.box(Math.min(xFront, xFront + dir * 0.022), groundY + 0.34, shopZ1 + 0.01, Math.max(xFront, xFront + dir * 0.022), groundY + gfH, zMax - 0.01, 1);
  trimB.box(Math.min(xFront, xShopFace), groundY + gfH - 0.48, shopZ0, Math.max(xFront, xShopFace), groundY + gfH, shopZ1, 1);

  // Exterior TEPCO-style electric meter & twin clamped steel conduit risers on non-poster side piers!
  if (!spec.poster) {
    addModularMeterAndConduitRiser(batch, kitRefs, xFront + dir * 0.022, dir, zMin + pierW * 0.46, groundY + 0.34, groundY + gfH - 0.18);
  }
  // Commercial steel roll-up shutter (`shattaa`) hood housing & guide tracks on flat-canopy storefronts!
  if (spec.canopy === "flat_dark" || spec.canopy === "none") {
    addModularRollupShutterHood(batch, kitRefs, xShopFace, dir, shopZ0 + 0.04, shopZ1 - 1.27, groundY, groundY + gfH - 0.78);
  }

  // Structural Transition at Sidewalk Contact:
  // Recessed 2.5cm dark mortar/caulk shadow groove + chamfered granite water-table plinth shedding rain!
  seamB.box(Math.min(xFront + dir * 0.02, xShopFace), groundY, zMin, Math.max(xFront + dir * 0.02, xShopFace), groundY + 0.025, shopZ0 + 0.04, 1);
  seamB.box(Math.min(xFront + dir * 0.02, xShopFace), groundY, shopZ1 - 0.04, Math.max(xFront + dir * 0.02, xShopFace), groundY + 0.025, zMax, 1);
  plinthB.chamferBox(Math.min(xFront + dir * 0.065, xShopFace), groundY + 0.02, zMin, Math.max(xFront + dir * 0.065, xShopFace), groundY + 0.34, shopZ0 + 0.055, 0.022);
  plinthB.chamferBox(Math.min(xFront + dir * 0.065, xShopFace), groundY + 0.02, shopZ1 - 0.055, Math.max(xFront + dir * 0.065, xShopFace), groundY + 0.34, zMax, 0.022);

  // 3. REAL 3D RECESSED SHOP INTERIOR ROOM
  const rx0 = Math.min(xShopFace, xIntBack);
  const rx1 = Math.max(xShopFace, xIntBack);
  woodB.box(rx0, groundY, shopZ0, rx1, groundY + 0.05, shopZ1, 1);
  plasterIntB.box(rx0, groundY + gfH - 0.42, shopZ0, rx1, groundY + gfH - 0.34, shopZ1, 1);
  plasterIntB.box(rx0, groundY + 0.05, shopZ0, rx1, groundY + gfH - 0.42, shopZ0 + 0.06, 1);
  plasterIntB.box(rx0, groundY + 0.05, shopZ1 - 0.06, rx1, groundY + gfH - 0.42, shopZ1, 1);

  const intBackB = batch.get(M.atlasInteriorLit);
  const xArt = xIntBack + dir * 0.06;
  const intUV = uv(spec.interior);
  if (isWest) {
    intBackB.quad(
      [xArt, groundY + 0.06, shopZ1 - 0.08],
      [xArt, groundY + 0.06, shopZ0 + 0.08],
      [xArt, groundY + gfH - 0.44, shopZ0 + 0.08],
      [xArt, groundY + gfH - 0.44, shopZ1 - 0.08],
      intUV,
    );
  } else {
    intBackB.quad(
      [xArt, groundY + 0.06, shopZ0 + 0.08],
      [xArt, groundY + 0.06, shopZ1 - 0.08],
      [xArt, groundY + gfH - 0.44, shopZ1 - 0.08],
      [xArt, groundY + gfH - 0.44, shopZ0 + 0.08],
      intUV,
    );
  }

  // Interior counter, hanging pendant lamps & REAL 3D BOOKSTORE SHELVES / CAFE / RAMEN / LOBBY interiors!
  const xCounter = isEnterable ? xIntBack + dir * 1.35 : xShopFace - dir * 0.95;
  woodB.box(xCounter - 0.28, groundY + 0.05, shopZ0 + 0.45, xCounter + 0.28, groundY + 0.94, shopZ1 - 1.45, 1);
  plasterIntB.chamferBox(xCounter - 0.32, groundY + 0.94, shopZ0 + 0.42, xCounter + 0.32, groundY + 0.995, shopZ1 - 1.42, 0.008);

  if (isEnterableCafe) {
    // M9.2: Full Walkable Enterable 3D Kissa Kagero Café Interior (espresso bar, cedar ceiling beams, tables & chairs!)
    const steelB = batch.get(M.brushedSteel);
    const ceramicB = batch.get(M.canvasCream);
    const jarB = batch.get(M.warmBrass);
    const greenB = batch.get(M.canvasTeal);
    const sz0 = shopZ0 + 0.35, sz1 = shopZ1 - 1.55;
    // Exposed cedar ceiling beams spanning the walkable café lounge
    for (let bz = shopZ0 + 0.9; bz < shopZ1 - 0.6; bz += 1.75) {
      woodB.box(rx0 + 0.05, groundY + gfH - 0.56, bz - 0.06, rx1 - 0.05, groundY + gfH - 0.42, bz + 0.06, 1);
    }
    // Two cozy indoor wooden dining tables + chairs inside the walkable café lounge!
    const tableX = xShopFace - dir * 1.75;
    for (const tz of [shopZ0 + 2.4, shopZ0 + 5.6]) {
      // Round-top pedestal café table
      ironB.cylinder(tableX, groundY + 0.05, tz, 0.26, 0.24, 0.03, 10);
      ironB.cylinder(tableX, groundY + 0.08, tz, 0.032, 0.032, 0.66, 8);
      woodB.cylinder(tableX, groundY + 0.74, tz, 0.46, 0.46, 0.035, 14);
      ceramicB.cylinder(tableX + 0.10, groundY + 0.775, tz - 0.08, 0.038, 0.032, 0.085, 8);
      // Pair of timber chairs flanking each table
      for (const sgn of [-1, 1]) {
        const cz = tz + sgn * 0.66;
        woodB.box(tableX - 0.21, groundY + 0.43, cz - 0.20, tableX + 0.21, groundY + 0.465, cz + 0.20, 1);
        woodB.box(tableX - 0.20, groundY + 0.465, cz + sgn * 0.16, tableX + 0.20, groundY + 0.86, cz + sgn * 0.20, 1);
        for (const lx of [-0.18, 0.18]) {
          for (const lz of [-0.17, 0.17]) {
            ironB.cylinder(tableX + lx, groundY + 0.05, cz + lz, 0.014, 0.014, 0.39, 6);
          }
        }
      }
    }
    // Brushed-steel & brass vintage Japanese siphon/espresso machine on rear timber counter
    const emZ = sz0 + 1.85;
    steelB.chamferBox(xCounter - 0.22, groundY + 0.995, emZ - 0.32, xCounter + 0.18, groundY + 1.44, emZ + 0.32, 0.015);
    jarB.cylinder(xCounter + dir * 0.18, groundY + 1.16, emZ - 0.14, 0.035, 0.035, 0.14, 8);
    jarB.cylinder(xCounter + dir * 0.18, groundY + 1.16, emZ + 0.14, 0.035, 0.035, 0.14, 8);
    // Row of ceramic coffee cups & cake cloche along front counter
    for (let c = 0; c < 6; c++) {
      const cz = sz0 + 2.5 + c * 0.24;
      if (cz < sz1 - 0.2) ceramicB.cylinder(xCounter + dir * 0.12, groundY + 0.995, cz, 0.042, 0.036, 0.095, 8);
    }
    // 3 tiers of warm timber back-bar shelving packed with coffee canisters, mugs & glass jars
    const xBackShelf = xIntBack + dir * 0.36;
    for (let row = 0; row < 3; row++) {
      const sy = groundY + 1.22 + row * 0.44;
      woodB.box(xBackShelf - 0.16, sy - 0.025, sz0, xBackShelf + 0.16, sy, sz1, 1);
      for (let j = 0; j < 14; j++) {
        const jz = sz0 + 0.18 + j * 0.36;
        if (jz > sz1 - 0.18) break;
        const pick = (row * 7 + j * 3) % 4;
        if (pick === 0) ceramicB.cylinder(xBackShelf, sy, jz, 0.055, 0.05, 0.16, 8);
        else if (pick === 1) jarB.cylinder(xBackShelf, sy, jz, 0.048, 0.048, 0.22, 8);
        else if (pick === 2) steelB.cylinder(xBackShelf, sy, jz, 0.052, 0.044, 0.19, 8);
        else greenB.sphere(xBackShelf, sy + 0.11, jz, 0.095, 8, 6);
      }
    }
    // Window-side indoor wooden counter ledge + ceramic flower vases catching daylight!
    const xWinLedge = xShopFace - dir * 0.24;
    woodB.box(xWinLedge - 0.18, groundY + 0.92, sz0, xWinLedge + 0.18, groundY + 0.96, sz0 + 2.8, 1);
    for (let v = 0; v < 3; v++) {
      const vz = sz0 + 0.45 + v * 0.92;
      ceramicB.cylinder(xWinLedge, groundY + 0.96, vz, 0.055, 0.042, 0.18, 8);
      greenB.sphere(xWinLedge, groundY + 1.20, vz, 0.11, 8, 6);
    }
    // Extra deep interior pendant lamps + warm interior counter light
    const deepPL = new PointLight(0xffc988, 320, 9.5);
    deepPL.radius = 0.35;
    deepPL.position.set(xCounter + dir * 0.55, groundY + 2.25, zMid);
    deepPL.userData = { group: "shop", baseIntensity: 320 };
    lights.add(deepPL);
  }

  if (spec.id === "w_books") {
    // Real 3D wooden shelving bays packed with individual varied-height/color 3D books/bottles visible through mullions!
    const xShelf = xShopFace - dir * 0.42;
    const bookMats = [M.canvasBurgundy, M.canvasTeal, M.canvasCream, M.interiorWood, M.anodizedBronze, M.warmBrass];
    const sz0 = shopZ0 + 0.25, sz1 = shopZ1 - 1.55;
    for (let row = 0; row < 4; row++) {
      const sy = groundY + 0.72 + row * 0.48;
      woodB.box(xShelf - 0.16, sy - 0.025, sz0, xShelf + 0.16, sy, sz1, 1);
      // Individual 3D books / ceramic jars along each shelf
      let bz = sz0 + 0.04;
      let bi = 0;
      while (bz < sz1 - 0.08) {
        const bw = 0.035 + ((row * 17 + bi * 13) % 5) * 0.012;
        const bh = 0.22 + ((row * 11 + bi * 7) % 6) * 0.028;
        const bd = 0.18 + ((bi * 5) % 3) * 0.025;
        if ((row + bi) % 9 !== 0) {
          const bm = batch.get(bookMats[(row * 5 + bi * 3) % bookMats.length]);
          bm.box(xShelf - bd * 0.5, sy, bz, xShelf + bd * 0.5, sy + bh, bz + bw - 0.004, 1);
        }
        bz += bw + 0.006;
        bi++;
      }
    }
    // M9: Enterable Bookstore interior reading table, back bookcases & warm ceiling lamp
    const readX = xShopFace - dir * 2.15;
    woodB.box(readX - 0.48, groundY + 0.74, zMid - 1.1, readX + 0.48, groundY + 0.79, zMid + 1.1, 1);
    for (const lx of [-0.42, 0.42]) {
      for (const lz of [-0.96, 0.96]) {
        ironB.cylinder(readX + lx, groundY + 0.05, zMid + lz, 0.025, 0.025, 0.70, 6);
      }
    }
    const bookPL = new PointLight(0xffd28f, 280, 9.0);
    bookPL.radius = 0.35;
    bookPL.position.set(readX, groundY + 2.35, zMid);
    bookPL.userData = { group: "shop", baseIntensity: 280 };
    lights.add(bookPL);
  }

  if (isEnterableRamen) {
    // M9: Enterable Menya Kamogawa Ramen counter shop (cedar bar, wooden stools, steel exhaust hood, warm lighting)
    const steelB = batch.get(M.brushedSteel);
    const ceramicB = batch.get(M.canvasCream);
    const barX = xIntBack + dir * 1.55;
    woodB.box(barX - 0.34, groundY + 0.05, shopZ0 + 0.45, barX + 0.34, groundY + 0.98, shopZ1 - 1.4, 1);
    steelB.box(xIntBack + dir * 0.65, groundY + 2.05, shopZ0 + 0.55, xIntBack + dir * 1.45, groundY + 2.55, shopZ1 - 1.5, 1);
    for (let s = 0; s < 5; s++) {
      const sz = shopZ0 + 0.95 + s * 1.05;
      if (sz > shopZ1 - 1.7) break;
      const sx = barX + dir * 0.68;
      ironB.cylinder(sx, groundY + 0.05, sz, 0.028, 0.028, 0.62, 6);
      woodB.cylinder(sx, groundY + 0.67, sz, 0.17, 0.17, 0.04, 10);
      ceramicB.cylinder(barX + dir * 0.12, groundY + 0.98, sz, 0.095, 0.065, 0.085, 8);
    }
    const ramPL = new PointLight(0xffb562, 310, 9.0);
    ramPL.radius = 0.35;
    ramPL.position.set(barX + dir * 0.35, groundY + 2.25, zMid);
    ramPL.userData = { group: "shop", baseIntensity: 310 };
    lights.add(ramPL);
  }

  if (isEnterableLobby) {
    // M9: Enterable Gallery Minami Tower Lobby (travertine reception desk, sculptural plinths, crisp gallery downlights)
    const steelB = batch.get(M.brushedSteel);
    const recX = xIntBack + dir * 1.65;
    plinthB.chamferBox(recX - 0.42, groundY + 0.05, zMid - 1.8, recX + 0.42, groundY + 1.05, zMid + 1.8, 0.015);
    for (const pz of [shopZ0 + 1.8, shopZ1 - 2.6]) {
      const px = xShopFace - dir * 2.2;
      plinthB.box(px - 0.36, groundY + 0.05, pz - 0.36, px + 0.36, groundY + 1.02, pz + 0.36, 1);
      steelB.sphere(px, groundY + 1.32, pz, 0.24, 12, 8);
    }
    const lobPL = new PointLight(0xf6f3ec, 380, 12.0);
    lobPL.radius = 0.45;
    lobPL.position.set(xShopFace - dir * 2.6, groundY + 2.75, zMid);
    lobPL.userData = { group: "shop", baseIntensity: 380 };
    lights.add(lobPL);
  }
  const pendantB = batch.get(M.cafePendant);
  const brassB = batch.get(M.warmBrass);
  const nLamps = Math.max(2, Math.floor((shopZ1 - shopZ0) / 2.2));
  for (let k = 0; k < nLamps; k++) {
    const lz = shopZ0 + ((k + 0.5) / nLamps) * (shopZ1 - shopZ0);
    const lx = xShopFace - dir * 1.15;
    ironB.cylinder(lx, groundY + 2.55, lz, 0.008, 0.008, 0.8, 5);
    brassB.cylinder(lx, groundY + 2.46, lz, 0.14, 0.05, 0.11, 10, false);
    pendantB.sphere(lx, groundY + 2.42, lz, 0.075, 10, 6);
  }

  // 4. Shopfront Framing, Chamfered Stone Threshold Sill, Mullions & Drip Flashing
  const frameB = spec.trim === "cedar" || spec.trim === "darkWood" ? batch.get(M.darkWood) : bronzeB;
  const doorW = 1.05;
  const doorZ0 = shopZ1 - doorW - 0.18;
  const doorZ1 = shopZ1 - 0.18;
  const sillH = groundY + 0.58;
  // Base stallriser + chamfered stone sill cap under display window
  frameB.box(xShopFace - 0.07, groundY + 0.02, shopZ0, xShopFace + 0.07, sillH - 0.05, doorZ0, 1);
  plinthB.chamferBox(xShopFace - 0.08, sillH - 0.05, shopZ0, xShopFace + 0.11, sillH + 0.02, doorZ0, 0.012);
  // Chamfered granite entry threshold bridging sidewalk into doorway
  plinthB.chamferBox(Math.min(xFront + dir * 0.06, xShopFace - dir * 0.08), groundY, shopZ0, Math.max(xFront + dir * 0.06, xShopFace - dir * 0.08), groundY + 0.035, shopZ1, 0.012);
  // Transom bar & header
  const transomY = groundY + 2.68;
  frameB.box(xShopFace - 0.06, transomY, shopZ0, xShopFace + 0.06, transomY + 0.08, shopZ1, 1);
  frameB.box(xShopFace - 0.07, groundY + gfH - 0.5, shopZ0, xShopFace + 0.07, groundY + gfH - 0.4, shopZ1, 1);
  const winSpan = doorZ0 - shopZ0;
  const nBays = Math.max(2, Math.round(winSpan / 1.55));
  for (let b = 0; b <= nBays; b++) {
    const mz = shopZ0 + (b / nBays) * winSpan;
    frameB.box(xShopFace - 0.055, groundY, mz - 0.04, xShopFace + 0.055, groundY + gfH - 0.42, mz + 0.04, 1);
  }
  frameB.box(xShopFace - 0.055, groundY, doorZ1 - 0.04, xShopFace + 0.055, groundY + gfH - 0.42, doorZ1 + 0.04, 1);
  if (!isEnterable) {
    frameB.box(xShopFace - 0.05, groundY + 0.05, doorZ0 + 0.04, xShopFace + 0.05, groundY + 0.24, doorZ1 - 0.04, 1);
    brassB.cylinder(xShopFace + dir * 0.07, groundY + 0.88, doorZ0 + 0.14, 0.014, 0.014, 0.36, 8);
  } else {
    // M8: Precision bronze/cedar sliding storefront door guide tracks (top header track + recessed brass threshold rail).
    // The movable Rapier-backed wooden-lattice & glass sliding door leaf is instantiated dynamically in PhysicsGameplaySystem
    // (`scene/physics-gameplay.ts`) so approaching within < 2.2 m or pressing `E` physically slides the door open!
    const xSlide = xShopFace + dir * 0.055;
    const trackZ0 = Math.max(shopZ0 + 0.04, doorZ0 - doorW - 0.06);
    const trackZ1 = doorZ1 + 0.04;
    frameB.box(xSlide - 0.032, transomY - 0.045, trackZ0, xSlide + 0.032, transomY + 0.02, trackZ1, 1);
    brassB.box(xSlide - 0.018, groundY + 0.034, trackZ0, xSlide + 0.018, groundY + 0.046, trackZ1, 1);

    // M9: Rectangular Doorway & Storefront Window Light Portals guiding outdoor sky NEE directly into the interior!
    // RectAreaLight local -Z points inward (`rotY = +PI/2` -> -X for West shops; `-PI/2` -> +X for East shops).
    const portalRotY = isWest ? Math.PI * 0.5 : -Math.PI * 0.5;
    const doorPortal = new RectAreaLight(0xffffff, 0, doorW - 0.08, transomY - groundY - 0.12);
    doorPortal.portal = true;
    doorPortal.card = false;
    doorPortal.distance = 6.8;
    doorPortal.position.set(xShopFace, groundY + 0.5 * (transomY - groundY), 0.5 * (doorZ0 + doorZ1));
    doorPortal.rotation.y = portalRotY;
    lights.add(doorPortal);

    const winPortal = new RectAreaLight(0xffffff, 0, Math.max(1.2, winSpan - 0.16), transomY - sillH - 0.08);
    winPortal.portal = true;
    winPortal.card = false;
    winPortal.distance = 6.8;
    winPortal.position.set(xShopFace, 0.5 * (sillH + transomY), 0.5 * (shopZ0 + doorZ0));
    winPortal.rotation.y = portalRotY;
    lights.add(winPortal);
  }

  const bulbB = batch.get(M.warmBulb);
  for (let k = 0; k < 2; k++) {
    const bz = shopZ0 + ((k + 0.5) / 2) * (shopZ1 - shopZ0);
    bulbB.sphere(xFront - dir * 0.22, groundY + gfH - 0.49, bz, 0.045, 8, 5);
  }

  glassB.box(xShopFace - 0.006, transomY + 0.08, shopZ0 + 0.05, xShopFace + 0.006, groundY + gfH - 0.5, shopZ1 - 0.05, 1);

  // Shopfront & Interior PointLights
  const shopPL = new PointLight(spec.shopLightColor, spec.shopLightIntensity * 1.45, 14.5);
  shopPL.radius = 0.4;
  shopPL.position.set(xFront + dir * 0.45, groundY + 2.45, zMid);
  shopPL.userData = { group: "shop", baseIntensity: spec.shopLightIntensity * 1.45 };
  lights.add(shopPL);

  const intPL = new PointLight(spec.shopLightColor, spec.shopLightIntensity * 0.52, 8.0);
  intPL.radius = 0.35;
  intPL.position.set(xShopFace - dir * 1.05, groundY + 2.15, zMid);
  intPL.userData = { group: "shop", baseIntensity: spec.shopLightIntensity * 0.52 };
  lights.add(intPL);

  // 5. Horizontal Illuminated Fascia Signboard positioned CLEANLY ABOVE the awning roller bar (zero occlusion!)
  const signB = batch.get(M.atlasSignLit);
  const fY0 = groundY + gfH - 0.14;
  const fY1 = fY0 + 0.56;
  const fZ0 = zMin + 0.55;
  const fZ1 = zMax - 0.55;
  const fX = xFront + dir * 0.14;
  bronzeB.box(Math.min(xFront, fX), fY0 - 0.03, fZ0 - 0.04, Math.max(xFront, fX), fY1 + 0.03, fZ1 + 0.04, 1);
  weatheredIronB.box(Math.min(xFront, fX + dir * 0.04), fY1 + 0.025, fZ0 - 0.06, Math.max(xFront, fX + dir * 0.04), fY1 + 0.055, fZ1 + 0.06, 1);
  const fUV = uv(spec.fascia);
  const faceX = fX + dir * 0.008;
  if (isWest) {
    signB.quad([faceX, fY0, fZ1], [faceX, fY0, fZ0], [faceX, fY1, fZ0], [faceX, fY1, fZ1], fUV);
  } else {
    signB.quad([faceX, fY0, fZ0], [faceX, fY0, fZ1], [faceX, fY1, fZ1], [faceX, fY1, fZ0], fUV);
  }

  // 6. Softly Draped Scalloped Canvas Awning mounted cleanly BELOW the fascia sign (ayTop = fY0 - 0.38!)
  if (spec.canopy.startsWith("awning_")) {
    const awMat =
      spec.canopy === "awning_ochre" || spec.canopy === "awning_navy"
        ? M.canvasCream
        : spec.canopy === "awning_forest"
          ? M.canvasTeal
          : M.canvasBurgundy;
    const awB = batch.get(awMat);
    const ayTop = groundY + gfH - 0.54;
    const ayBot = ayTop - 0.52;
    const axOut = xFront + dir * 1.24;
    const az0 = shopZ0 - 0.15;
    const az1 = shopZ1 + 0.15;
    // Aluminum roller-hood housing bolted cleanly under the fascia board
    ironB.box(Math.min(xFront, xFront + dir * 0.12), ayTop - 0.05, az0 - 0.04, Math.max(xFront, xFront + dir * 0.12), ayTop + 0.07, az1 + 0.04, 1);
    const nz = 14, nx = 4;
    const pt = (ix: number, iz: number): [number, number, number] => {
      const fx = ix / nx;
      const fz = iz / nz;
      const z = az0 + fz * (az1 - az0);
      const x = xFront + dir * (fx * 1.24);
      const sag = -Math.sin(fx * Math.PI) * 0.055;
      const fold = Math.sin(fz * Math.PI * 5.0) * 0.016 * Math.sin(fx * Math.PI);
      const y = ayTop + (ayBot - ayTop) * fx + sag + fold;
      return [x, y, z];
    };
    for (let ix = 0; ix < nx; ix++) {
      for (let iz = 0; iz < nz; iz++) {
        const a = pt(ix, iz), b = pt(ix + 1, iz), c = pt(ix + 1, iz + 1), d = pt(ix, iz + 1);
        if (isWest) awB.quad(b, c, d, a);
        else awB.quad(c, b, a, d);
      }
    }
    for (let iz = 0; iz < nz; iz++) {
      const topA = pt(nx, iz), topB = pt(nx, iz + 1);
      const waveA = 0.15 + 0.028 * Math.sin((iz / nz) * Math.PI * 10);
      const waveB = 0.15 + 0.028 * Math.sin(((iz + 1) / nz) * Math.PI * 10);
      const botA: [number, number, number] = [topA[0], topA[1] - waveA, topA[2]];
      const botB: [number, number, number] = [topB[0], topB[1] - waveB, topB[2]];
      if (isWest) awB.quad(botB, botA, topA, topB);
      else awB.quad(botA, botB, topB, topA);
    }
    for (const az of [az0 + 0.14, az1 - 0.14]) {
      addWallFlangeX(batch, M, xFront, dir, ayBot - 0.08, az, 0.06, 0.075);
      ironB.tube([[xFront, ayBot - 0.08, az], [axOut, ayBot, az]], 0.018, 5);
      ironB.tube([[xFront, ayTop, az], [axOut, ayBot, az]], 0.016, 5);
    }
  } else if (spec.canopy === "flat_dark") {
    const cy = groundY + gfH - 0.54;
    const cxOut = xFront + dir * 0.95;
    ironB.box(Math.min(xFront, cxOut), cy - 0.09, shopZ0 - 0.15, Math.max(xFront, cxOut), cy + 0.03, shopZ1 + 0.15, 1);
    for (const tz of [shopZ0 + 0.3, shopZ1 - 0.3]) {
      addWallFlangeX(batch, M, xFront, dir, cy + 0.95, tz, 0.065, 0.065);
      ironB.tube([[xFront, cy + 0.95, tz], [cxOut - dir * 0.12, cy + 0.03, tz]], 0.013, 5);
    }
  } else if (spec.canopy === "eaves_tile") {
    const eyTop = groundY + gfH - 0.50;
    const eyBot = eyTop - 0.36;
    const exOut = xFront + dir * 0.92;
    const woodEave = batch.get(M.cedarWood);
    if (isWest) {
      roofB.quad([exOut, eyBot, zMax - 0.05], [exOut, eyBot, zMin + 0.05], [xFront, eyTop, zMin + 0.05], [xFront, eyTop, zMax - 0.05], [0, 0, width / 1.5, 1]);
      woodEave.quad([xFront, eyTop - 0.08, zMax - 0.05], [xFront, eyTop - 0.08, zMin + 0.05], [exOut, eyBot - 0.06, zMin + 0.05], [exOut, eyBot - 0.06, zMax - 0.05]);
    } else {
      roofB.quad([exOut, eyBot, zMin + 0.05], [exOut, eyBot, zMax - 0.05], [xFront, eyTop, zMax - 0.05], [xFront, eyTop, zMin + 0.05], [0, 0, width / 1.5, 1]);
      woodEave.quad([xFront, eyTop - 0.08, zMin + 0.05], [xFront, eyTop - 0.08, zMax - 0.05], [exOut, eyBot - 0.06, zMax - 0.05], [exOut, eyBot - 0.06, zMin + 0.05]);
    }
    for (let rz = zMin + 0.3; rz <= zMax - 0.3; rz += 0.45) {
      woodEave.tube([[xFront, eyTop - 0.12, rz], [exOut, eyBot - 0.07, rz]], 0.025, 4);
    }
    ironB.tube([[exOut + dir * 0.03, eyBot - 0.04, zMin + 0.05], [exOut + dir * 0.03, eyBot - 0.04, zMax - 0.05]], 0.032, 6);
  }

  // Noren Curtain (with bamboo rod wall sockets & wind sway — instantiated dynamically by WindField!)
  if (spec.noren) {
    const norenGroup = new Group();
    norenGroup.name = `noren_${spec.id}`;
    norenGroup.movable = true;
    const nx = xFront + dir * 0.18;
    const nyTop = groundY + 2.48;
    norenGroup.position.set(nx, nyTop, (doorZ0 + doorZ1) * 0.5);
    const nb = new MeshBuilder();
    const nUV = uv(spec.noren);
    const poleB = new MeshBuilder();
    poleB.tube([[0, 0, -0.78], [0, 0, 0.78]], 0.016, 6);
    norenGroup.add(poleB.toMesh(M.cedarWood, "noren_pole"));
    const panelW = 0.44, gap = 0.05, h = 0.78;
    for (let p = 0; p < 3; p++) {
      const cz = (p - 1) * (panelW + gap);
      nb.quad([0, -h, cz + panelW / 2], [0, -h, cz - panelW / 2], [0, 0, cz - panelW / 2], [0, 0, cz + panelW / 2], nUV);
    }
    norenGroup.add(nb.toMesh(M.atlasFabric, "noren_cloth"));
    norenGroup.sway = { direction: 0.4, strength: 0.04, frequency: 0.55, stiffness: 1.5 };
    parent.add(norenGroup);
  }

  // Cedar kōshi latticework on 2F
  if (spec.koshi && spec.floors >= 2) {
    const cedar = batch.get(M.cedarWood);
    const ky0 = groundY + gfH + 0.35;
    const ky1 = groundY + gfH + spec.floorH - 0.35;
    const kx = xFront + dir * 0.09;
    cedar.box(Math.min(xFront, kx), ky0, zMin + 0.65, Math.max(xFront, kx), ky0 + 0.06, zMax - 0.65, 1);
    cedar.box(Math.min(xFront, kx), ky1 - 0.06, zMin + 0.65, Math.max(xFront, kx), ky1, zMax - 0.65, 1);
    for (let kz = zMin + 0.75; kz <= zMax - 0.75; kz += 0.14) {
      cedar.box(kx - 0.02, ky0, kz - 0.018, kx + 0.02, ky1, kz + 0.018, 1);
    }
  }

  // 7. Projecting Vertical Illuminated Blade Sign with Bolted Steel Wall Flange Plates!
  if (spec.blade) {
    const by0 = spec.bladeY ?? groundY + gfH + 0.7;
    const bh = 2.05;
    const bw = 0.62;
    const bz = spec.id === "e_wagashi" ? zMax - 0.85 : zMin + 0.75;
    const bx0 = xFront + dir * 0.28;
    const bx1 = bx0 + dir * bw;
    addWallFlangeX(batch, M, xFront, dir, by0 + 0.3, bz, 0.075, 0.085);
    addWallFlangeX(batch, M, xFront, dir, by0 + bh - 0.3, bz, 0.075, 0.085);
    ironB.tube([[xFront, by0 + 0.3, bz], [bx0, by0 + 0.3, bz]], 0.022, 6);
    ironB.tube([[xFront, by0 + bh - 0.3, bz], [bx0, by0 + bh - 0.3, bz]], 0.022, 6);
    // Diagonal shear brace
    ironB.tube([[xFront, by0 + 0.05, bz], [bx0 + dir * 0.06, by0 + 0.3, bz]], 0.014, 5);
    const bxMin = Math.min(bx0, bx1), bxMax = Math.max(bx0, bx1);
    ironB.box(bxMin, by0, bz - 0.06, bxMax, by0 + bh, bz + 0.06, 1);
    const bUV = uv(spec.blade);
    signB.quad([bxMin + 0.02, by0 + 0.02, bz + 0.065], [bxMax - 0.02, by0 + 0.02, bz + 0.065], [bxMax - 0.02, by0 + bh - 0.02, bz + 0.065], [bxMin + 0.02, by0 + bh - 0.02, bz + 0.065], bUV);
    signB.quad([bxMax - 0.02, by0 + 0.02, bz - 0.065], [bxMin + 0.02, by0 + 0.02, bz - 0.065], [bxMin + 0.02, by0 + bh - 0.02, bz - 0.065], [bxMax - 0.02, by0 + bh - 0.02, bz - 0.065], bUV);
  }

  // Framed poster on pier
  if (spec.poster) {
    const pz = zMin + pierW * 0.5;
    const px = xFront + dir * 0.028;
    const pUV = uv(spec.poster);
    const posterB = batch.get(M.atlasMatte);
    ironB.box(Math.min(xFront, px), groundY + 1.05, pz - 0.24, Math.max(xFront, px), groundY + 1.73, pz + 0.24, 1);
    const pfx = px + dir * 0.008;
    if (isWest) {
      posterB.quad([pfx, groundY + 1.08, pz + 0.21], [pfx, groundY + 1.08, pz - 0.21], [pfx, groundY + 1.7, pz - 0.21], [pfx, groundY + 1.7, pz + 0.21], pUV);
    } else {
      posterB.quad([pfx, groundY + 1.08, pz - 0.21], [pfx, groundY + 1.08, pz + 0.21], [pfx, groundY + 1.7, pz + 0.21], [pfx, groundY + 1.7, pz - 0.21], pUV);
    }
  }

  // 8. Upper-Floor Stringcourses (wrapping all 4 sides!), Balconies & Clamped Rain Downspout with Cast-Iron Drain Boot!
  for (let fl = 1; fl < spec.floors; fl++) {
    const fy = groundY + gfH + (fl - 1) * spec.floorH;
    trimB.chamferBox(
      xMin - 0.14,
      fy - 0.09,
      zMin - 0.08,
      xMax + 0.14,
      fy + 0.1,
      zMax + 0.08,
      0.018,
    );
    if (spec.balconies && fl >= 2) {
      const bxOut = xFront + dir * 0.72;
      const bz0 = zMin + 0.9;
      const bz1 = zMax - 0.9;
      plinthB.chamferBox(Math.min(xFront, bxOut), fy, bz0, Math.max(xFront, bxOut), fy + 0.15, bz1, 0.015);
      ironB.tube([[bxOut, fy + 1.02, bz0], [bxOut, fy + 1.02, bz1]], 0.022, 6);
      ironB.tube([[xFront, fy + 1.02, bz0], [bxOut, fy + 1.02, bz0]], 0.022, 6);
      ironB.tube([[xFront, fy + 1.02, bz1], [bxOut, fy + 1.02, bz1]], 0.022, 6);
      const nBars = Math.max(6, Math.round((bz1 - bz0) / 0.24));
      for (let k = 0; k <= nBars; k++) {
        const bzk = bz0 + (k / nBars) * (bz1 - bz0);
        ironB.cylinder(bxOut, fy + 0.15, bzk, 0.01, 0.01, 0.87, 5);
      }
      // M2: Modular balcony fire-escape privacy partition fin (`hedate-ita`) at balcony mid-span
      if (bz1 - bz0 > 4.5) {
        addModularBalconyDivider(batch, kitRefs, xFront, bxOut, (bz0 + bz1) * 0.5, fy + 0.15);
      }
      if (r.next() < 0.7) {
        const py = fy + 0.15;
        const pz = bz0 + 0.75;
        const px = xFront + dir * 0.42;
        batch.get(M.interiorWood).cbox(px, py + 0.14, pz, 0.34, 0.28, 0.72);
        const lb = batch.get(M.leafMats[fl % M.leafMats.length]);
        for (let t = 0; t < 8; t++) {
          const lz = pz - 0.28 + t * 0.08;
          lb.quad([px, py + 0.26, lz], [px + dir * 0.2, py + 0.45, lz - 0.06], [px + dir * 0.26, py + 0.36, lz], [px + dir * 0.06, py + 0.52, lz + 0.06]);
        }
      }
    }
  }

  // Corner pilasters + Rain Downspout held by wall saddle-clamps + cast-iron ground drain boot!
  trimB.box(Math.min(xFront, xFront + dir * 0.1), groundY + gfH, zMin, Math.max(xFront, xFront + dir * 0.1), totalH, zMin + 0.24, 1);
  trimB.box(Math.min(xFront, xFront + dir * 0.1), groundY + gfH, zMax - 0.24, Math.max(xFront, xFront + dir * 0.1), totalH, zMax, 1);
  const dpX = xFront + dir * 0.095;
  const dpZ = zMax - 0.14;
  ironB.cylinder(dpX, groundY + 0.14, dpZ, 0.036, 0.036, totalH - groundY - 0.34, 8);
  // Saddle wall clamps every 2.2 m anchoring the downspout to the masonry
  for (let cy = groundY + 1.2; cy < totalH - 0.5; cy += 2.2) {
    weatheredIronB.box(Math.min(xFront, dpX + dir * 0.045), cy - 0.025, dpZ - 0.05, Math.max(xFront, dpX + dir * 0.045), cy + 0.025, dpZ + 0.05, 1);
  }
  // Cast-iron ground boot elbow + flush sidewalk storm-drain shoe!
  weatheredIronB.tube([
    [dpX, groundY + 0.28, dpZ],
    [dpX + dir * 0.04, groundY + 0.08, dpZ],
    [dpX + dir * 0.14, groundY + 0.035, dpZ],
  ], 0.042, 8);
  plinthB.chamferBox(dpX - 0.06, groundY - 0.01, dpZ - 0.11, dpX + dir * 0.22, groundY + 0.028, dpZ + 0.11, 0.008);

  // 9. Roofline: Pitched Kawara Tile Roof OR Architectural Parapet + Galvanized Flashing Coping
  if (spec.pitchedRoof) {
    const ridgeH = 2.1;
    const xMid = (xFront + xBack) * 0.5;
    const exFront = xFront + dir * 0.55;
    const exBack = xBack - dir * 0.4;
    if (isWest) {
      roofB.quad([exFront, totalH - 0.15, zMax + 0.1], [exFront, totalH - 0.15, zMin - 0.1], [xMid, totalH + ridgeH, zMin - 0.1], [xMid, totalH + ridgeH, zMax + 0.1], [0, 0, width / 1.5, 3]);
      roofB.quad([exBack, totalH - 0.15, zMin - 0.1], [exBack, totalH - 0.15, zMax + 0.1], [xMid, totalH + ridgeH, zMax + 0.1], [xMid, totalH + ridgeH, zMin - 0.1], [0, 0, width / 1.5, 3]);
    } else {
      roofB.quad([exFront, totalH - 0.15, zMin - 0.1], [exFront, totalH - 0.15, zMax + 0.1], [xMid, totalH + ridgeH, zMax + 0.1], [xMid, totalH + ridgeH, zMin - 0.1], [0, 0, width / 1.5, 3]);
      roofB.quad([exBack, totalH - 0.15, zMax + 0.1], [exBack, totalH - 0.15, zMin - 0.1], [xMid, totalH + ridgeH, zMin - 0.1], [xMid, totalH + ridgeH, zMax + 0.1], [0, 0, width / 1.5, 3]);
    }
    plinthB.chamferBox(xMid - 0.18, totalH + ridgeH - 0.12, zMin - 0.12, xMid + 0.18, totalH + ridgeH + 0.18, zMax + 0.12, 0.03);
  } else {
    // M15: Full 4-sided recessed parapet well + anodized metal coping + waterproof roof deck + penthouse + chillers & ducts
    // so looking down onto Aoyama-Koji from 55–120 m aerial views shows dense authentic Tokyo rooftops (zero bare grey slabs!)
    const parH = 0.95;
    const parT = 0.34;
    trimB.chamferBox(Math.min(xFront, xFront + dir * 0.24), totalH - 0.22, zMin - 0.04, Math.max(xFront, xFront + dir * 0.24), totalH + 0.06, zMax + 0.04, 0.025);
    // Recessed weathered concrete/gravel waterproof roof deck (never pitch-black iron!)
    plinthB.box(xMin + parT, totalH - 0.04, zMin + parT, xMax - parT, totalH + 0.04, zMax - parT, 1);
    // 4-sided perimeter parapet wall
    plinthB.box(Math.min(xFront, xFront - dir * parT), totalH, zMin, Math.max(xFront, xFront - dir * parT), totalH + parH, zMax, 1);
    plinthB.box(Math.min(xBack, xBack + dir * parT), totalH, zMin, Math.max(xBack, xBack + dir * parT), totalH + parH, zMax, 1);
    plinthB.box(xMin, totalH, zMin, xMax, totalH + parH, zMin + parT, 1);
    plinthB.box(xMin, totalH, zMax - parT, xMax, totalH + parH, zMax, 1);
    // Overhanging metal coping cap around all 4 parapet sides
    weatheredIronB.box(Math.min(xFront + dir * 0.04, xFront - dir * (parT + 0.04)), totalH + parH, zMin - 0.03, Math.max(xFront + dir * 0.04, xFront - dir * (parT + 0.04)), totalH + parH + 0.07, zMax + 0.03, 1);
    weatheredIronB.box(Math.min(xBack - dir * 0.04, xBack + dir * (parT + 0.04)), totalH + parH, zMin - 0.03, Math.max(xBack - dir * 0.04, xBack + dir * (parT + 0.04)), totalH + parH + 0.07, zMax + 0.03, 1);
    weatheredIronB.box(xMin - 0.03, totalH + parH, zMin - 0.03, xMax + 0.03, totalH + parH + 0.07, zMin + parT + 0.03, 1);
    weatheredIronB.box(xMin - 0.03, totalH + parH, zMax - parT - 0.03, xMax + 0.03, totalH + parH + 0.07, zMax + 0.03, 1);
    // Louvered mechanical penthouse bulkhead + coping cap + dark vent grille
    const mx = xFront - dir * (spec.depth * 0.56);
    const penW = Math.min(2.6, spec.depth * 0.36);
    const penD = Math.min(3.4, width * 0.38);
    const penZ = zMin + parT + penD * 0.5 + 0.65;
    plinthB.box(mx - penW * 0.5, totalH, penZ - penD * 0.5, mx + penW * 0.5, totalH + 2.35, penZ + penD * 0.5, 1);
    weatheredIronB.box(mx - penW * 0.5 - 0.06, totalH + 2.35, penZ - penD * 0.5 - 0.06, mx + penW * 0.5 + 0.06, totalH + 2.46, penZ + penD * 0.5 + 0.06, 1);
    ironB.box(mx - penW * 0.5 - 0.04, totalH + 0.75, penZ - penD * 0.36, mx + penW * 0.5 + 0.04, totalH + 1.85, penZ + penD * 0.36, 1);
    // Clustered HVAC condensers w/ dark top fan grilles + galvanized steel duct bridge + exhaust stack!
    const hvacB = batch.get(M.shutterMetal);
    const nUnits = Math.max(2, Math.min(4, Math.floor((width - 2.2) / 2.2)));
    for (let u = 0; u < nUnits; u++) {
      const uz = zMax - parT - 1.15 - u * 1.45;
      if (uz < penZ + penD * 0.5 + 0.45) break;
      const ux = xFront - dir * (spec.depth * (u % 2 === 0 ? 0.34 : 0.62));
      hvacB.box(ux - 0.55, totalH + 0.04, uz - 0.42, ux + 0.55, totalH + 1.05, uz + 0.42, 1);
      ironB.box(ux - 0.38, totalH + 1.05, uz - 0.28, ux + 0.38, totalH + 1.16, uz + 0.28, 1);
      hvacB.box(Math.min(ux, mx) - 0.14, totalH + 0.48, uz - 0.14, Math.max(ux, mx) + 0.14, totalH + 0.76, uz + 0.14, 1);
    }
    hvacB.box(mx - 0.16, totalH + 0.48, penZ + penD * 0.5, mx + 0.16, totalH + 0.78, Math.max(penZ + penD * 0.5 + 0.2, zMax - parT - 1.1), 1);
    weatheredIronB.cylinder(xFront - dir * (spec.depth * 0.28), totalH + 0.04, zMin + parT + 0.9, 0.22, 0.22, 1.35, 8);
  }
}

/** Builds flanking timber machiya walls, stone plinths, bolted wall sconces & Meshy PBR 3D machiya townhouses along the East Lantern Alley. */
export function buildAlleyWalls(batch: MaterialBatcher, parent: Object3D, lights: Object3D, M: StreetMaterials) {
  const cedar = batch.get(M.cedarWood);
  const darkW = batch.get(M.darkWood);
  const roof = batch.get(M.roofTile);
  const intLit = batch.get(M.atlasInteriorLit);
  const signLit = batch.get(M.atlasSignLit);
  const iron = batch.get(M.darkIron);
  const weathered = batch.get(M.castIronWeathered);
  const brass = batch.get(M.warmBrass);
  const bulb = batch.get(M.warmBulb);
  const poster = batch.get(M.atlasMatte);
  const plinth = batch.get(M.concreteTrim);
  const seam = batch.get(M.mortarSeam);

  // Alley entrance walls (x = 6.4..13.5): chamfered granite water-table plinth + shadow gap + timber pilasters + bolted sconces
  for (const side of [-1, 1] as const) {
    const zW = side === -1 ? 3.74 : 9.66;
    const inward = -side;
    seam.box(6.4, 0.15, zW - 0.04, 13.5, 0.175, zW + 0.04, 1);
    plinth.chamferBox(6.4, 0.17, zW - 0.08, 13.5, 0.46, zW + 0.08, 0.02);
    for (let px = 7.0; px <= 13.2; px += 2.05) {
      darkW.box(px - 0.075, 0.45, zW - 0.075, px + 0.075, 3.65, zW + 0.075, 1);
    }
    darkW.box(6.4, 2.75, zW - 0.06, 13.5, 2.88, zW + 0.06, 1);
    // Galvanized conduit pipe clamped to masonry wall
    iron.tube([[6.5, 3.25, zW + inward * 0.07], [13.4, 3.25, zW + inward * 0.07]], 0.022, 6);
    for (const cx of [7.6, 10.2, 12.8]) {
      weathered.cbox(cx, 3.25, zW + inward * 0.04, 0.04, 0.07, 0.09);
    }
    for (const sx of [8.1, 11.8]) {
      const sz = zW + inward * 0.14;
      weathered.box(sx - 0.08, 2.18, zW, sx + 0.08, 2.52, zW + inward * 0.03, 1);
      brass.box(sx - 0.06, 2.22, zW + inward * 0.02, sx + 0.06, 2.48, sz, 1);
      bulb.sphere(sx, 2.34, sz + inward * 0.06, 0.065, 10, 6);
      const spl = new PointLight(0xffb868, 190, 8.5);
      spl.radius = 0.18;
      spl.position.set(sx, 2.32, sz + inward * 0.22);
      spl.userData = { group: "lantern", baseIntensity: 190 };
      lights.add(spl);
    }
    const px = side === -1 ? 9.95 : 9.85;
    const pz = zW + inward * 0.04;
    iron.box(px - 0.36, 1.32, pz - 0.02, px + 0.36, 2.24, pz + 0.02, 1);
    const pUV = uv(side === -1 ? "poster_jazz" : "poster_art");
    const pfz = pz + inward * 0.025;
    if (side === -1) {
      poster.quad([px - 0.32, 1.36, pfz], [px + 0.32, 1.36, pfz], [px + 0.32, 2.2, pfz], [px - 0.32, 2.2, pfz], pUV);
    } else {
      poster.quad([px + 0.32, 1.36, pfz], [px - 0.32, 1.36, pfz], [px - 0.32, 2.2, pfz], [px + 0.32, 2.2, pfz], pUV);
    }
  }

  // Deep alley ground-floor shoji & timber shopfronts (x = 13.5..26.5, y = 0.15..3.65 m) — ZERO raw white stucco cubes above!
  for (const side of [-1, 1] as const) {
    const zFace = side === -1 ? 3.8 : 9.6;
    const zBack = zFace + side * 0.85;
    const z0 = Math.min(zFace, zBack);
    const z1 = Math.max(zFace, zBack);
    darkW.box(13.5, 0.15, z0, 26.5, 3.62, z1, 1);
    plinth.chamferBox(13.5, 0.15, zFace - 0.07, 26.5, 0.42, zFace + 0.07, 0.018);
    const ezOut = zFace - side * 0.65;
    if (side === -1) {
      roof.quad([13.5, 3.35, ezOut], [26.5, 3.35, ezOut], [26.5, 3.7, zFace], [13.5, 3.7, zFace], [0, 0, 8, 1]);
    } else {
      roof.quad([26.5, 3.35, ezOut], [13.5, 3.35, ezOut], [13.5, 3.7, zFace], [26.5, 3.7, zFace], [0, 0, 8, 1]);
    }
    for (const wx of [15.8, 19.6, 23.4]) {
      const fz = zFace - side * 0.04;
      const rUV = uv(wx === 19.6 ? "int_ramen" : "int_cafe");
      if (side === -1) {
        intLit.quad([wx - 0.9, 1.0, fz], [wx + 0.9, 1.0, fz], [wx + 0.9, 2.55, fz], [wx - 0.9, 2.55, fz], rUV);
      } else {
        intLit.quad([wx + 0.9, 1.0, fz], [wx - 0.9, 1.0, fz], [wx - 0.9, 2.55, fz], [wx + 0.9, 2.55, fz], rUV);
      }
      darkW.box(wx - 0.96, 0.94, fz - 0.06, wx + 0.96, 1.01, fz + 0.06, 1);
      darkW.box(wx - 0.96, 2.55, fz - 0.06, wx + 0.96, 2.62, fz + 0.06, 1);
      for (let lx = wx - 0.85; lx <= wx + 0.85; lx += 0.22) {
        cedar.box(lx - 0.015, 0.98, fz - 0.03, lx + 0.015, 2.57, fz + 0.03, 1);
      }
    }
  }
  // Ground-floor alley-end izakaya timber facade + glowing fascia sign (`x = 26.5`, `y = 0.15..3.9 m`)
  darkW.box(26.5, 0.15, 3.4, 27.3, 3.92, 10.0, 1);
  const sUV = uv("f_izakaya");
  signLit.quad([26.44, 3.1, 5.1], [26.44, 3.1, 8.3], [26.44, 3.75, 8.3], [26.44, 3.75, 5.1], sUV);

  // Authentic Meshy PBR 3-story Yokocho Machiya Townhouses & Kawara Houses flanking and terminating Lantern Alley
  // (replaces the 3 giant flat-topped white stucco boxes that previously appeared from aerial views!)
  placeMeshyBuilding(parent, "jp_machiya_alley_3f", 19.6, 0.1,  { w: 7.4, d: 6.8, h: 11.2, yaw: 0 });
  placeMeshyBuilding(parent, "jp_house_kawara_2f_a", 25.8, -0.3, { w: 7.8, d: 7.2, h: 10.2, yaw: Math.PI * 0.5 });
  placeMeshyBuilding(parent, "jp_machiya_alley_3f", 19.8, 13.3, { w: 7.4, d: 6.8, h: 11.4, yaw: Math.PI });
  placeMeshyBuilding(parent, "jp_house_kawara_2f_b", 26.0, 13.6, { w: 8.2, d: 7.4, h: 10.4, yaw: -Math.PI * 0.5 });
  placeMeshyBuilding(parent, "jp_machiya_alley_3f", 30.8, 6.7,  { w: 7.6, d: 7.4, h: 12.2, yaw: -Math.PI * 0.5 });

  const alleyEndPL = new PointLight(0xffb566, 360, 14);
  alleyEndPL.radius = 0.3;
  alleyEndPL.position.set(25.2, 2.9, 6.7);
  alleyEndPL.userData = { group: "lantern", baseIntensity: 360 };
  lights.add(alleyEndPL);
}

/** Street-end T-junction vista building & Meshy PBR mid-rise Tokyo commercial/residential blocks surrounding Aoyama-Koji. */
export function buildUrbanBackdrop(batch: MaterialBatcher, parent: Object3D, M: StreetMaterials) {
  const trim = batch.get(M.concreteTrim);
  const winGlass = batch.get(M.interiorParallaxOffice);
  const alum = batch.get(M.modAnodizedSilver);
  const iron = batch.get(M.darkIron);

  // North T-junction hero mid-rise office tower (z = +50..+64): fair-faced modular concrete + 3D InteriorParallax office bays!
  const heroConc = batch.get(M.modConcreteForm);
  const shutterB = batch.get(M.shutterMetal);
  const weatheredB = batch.get(M.castIronWeathered);
  heroConc.box(-14, 4.5, 50.2, 14, 24, 64, 1);
  // Solid ground-level side return walls at x = ±14 (closes the arcade flanks cleanly down to y = 0!)
  trim.box(-14.2, 0, 50.0, -13.3, 4.55, 64.1, 1);
  trim.box(13.3, 0, 50.0, 14.2, 4.55, 64.1, 1);
  const officeLouverRefs = { silverMat: M.modAnodizedSilver, darkIronMat: M.darkIron };
  for (let fl = 0; fl < 5; fl++) {
    const fy0 = 5.2 + fl * 3.45;
    const fy1 = fy0 + 2.35;
    trim.chamferBox(-14.25, fy0 - 0.9, 49.75, 14.25, fy0, 64.25, 0.03);
    for (let bx = -12; bx <= 12; bx += 3.0) {
      trim.box(bx - 0.28, fy0, 49.82, bx + 0.28, fy1 + 0.25, 50.3, 1);
      trim.box(bx - 0.28, fy0, 63.7, bx + 0.28, fy1 + 0.25, 64.18, 1);
      if (bx < 12) {
        const xm = bx + 1.5;
        alum.box(xm - 0.025, fy0, 50.02, xm + 0.025, fy1, 50.12, 1);
        alum.box(bx + 0.28, fy0 + 1.62, 50.02, bx + 2.72, fy0 + 1.67, 50.12, 1);
        winGlass.quad([bx + 2.72, fy0, 50.06], [bx + 0.28, fy0, 50.06], [bx + 0.28, fy1, 50.06], [bx + 2.72, fy1, 50.06], [0, 1, 1, 0]);
        winGlass.quad([bx + 0.28, fy0, 63.94], [bx + 2.72, fy0, 63.94], [bx + 2.72, fy1, 63.94], [bx + 0.28, fy1, 63.94], [0, 1, 1, 0]);
        recordInteriorWindows(2);
        if ((fl + Math.abs(Math.round(bx))) % 3 === 0) {
          addModularLouverGrille(batch, officeLouverRefs, "z", 49.75, -1, xm - 0.24, xm + 0.24, fy0 - 0.62, fy0 - 0.22);
        }
      }
    }
    // Articulated ±X side-flank mullions & recessed 3D InteriorParallax windows (z = 50.6..63.4)
    for (let bz = 51.0; bz <= 63.0; bz += 3.0) {
      trim.box(-14.22, fy0, bz - 0.26, -13.85, fy1 + 0.25, bz + 0.26, 1);
      trim.box(13.85, fy0, bz - 0.26, 14.22, fy1 + 0.25, bz + 0.26, 1);
      if (bz < 62.5) {
        winGlass.quad([-14.04, fy0, bz + 0.26], [-14.04, fy0, bz + 2.74], [-14.04, fy1, bz + 2.74], [-14.04, fy1, bz + 0.26], [0, 1, 1, 0]);
        winGlass.quad([14.04, fy0, bz + 2.74], [14.04, fy0, bz + 0.26], [14.04, fy1, bz + 0.26], [14.04, fy1, bz + 2.74], [0, 1, 1, 0]);
        recordInteriorWindows(2);
      }
    }
  }
  // 4-sided parapet wall + metal coping + recessed dark waterproof roof + articulated HVAC chiller & penthouse complex
  batch.get(M.shitamachiRoofMembrane).box(-13.7, 23.95, 50.5, 13.7, 24.08, 63.5, 2);
  trim.chamferBox(-14.3, 23.6, 49.65, 14.3, 24.75, 50.45, 0.04);
  trim.chamferBox(-14.3, 23.6, 63.55, 14.3, 24.75, 64.35, 0.04);
  trim.chamferBox(-14.3, 23.6, 50.4, -13.55, 24.75, 63.6, 0.04);
  trim.chamferBox(13.55, 23.6, 50.4, 14.3, 24.75, 63.6, 0.04);
  heroConc.box(-6.8, 24.08, 53.4, 3.2, 27.6, 60.4, 1);
  weatheredB.box(-6.95, 27.6, 53.25, 3.35, 27.76, 60.55, 1);
  iron.box(-6.86, 25.0, 54.4, 3.26, 26.8, 59.4, 1);
  // Paired rooftop cooling towers + ductwork beside penthouse
  for (const cxT of [6.4, 9.8]) {
    shutterB.box(cxT - 1.3, 24.08, 54.6, cxT + 1.3, 26.05, 58.8, 1);
    iron.cylinder(cxT, 26.05, 56.7, 0.92, 0.86, 0.35, 12);
  }
  shutterB.box(3.2, 24.85, 56.1, 5.2, 25.45, 57.3, 1);
  iron.cylinder(-3.5, 27.76, 55.2, 0.06, 0.02, 5.5, 6);
  // Ground-floor open arcade piers + softly lit shadowed lobby
  trim.box(-14.2, 0, 49.7, -7.2, 4.5, 50.4, 1);
  trim.box(-2.4, 0, 49.7, -1.5, 4.5, 50.4, 1);
  trim.box(1.5, 0, 49.7, 2.4, 4.5, 50.4, 1);
  trim.box(7.2, 0, 49.7, 14.2, 4.5, 50.4, 1);
  trim.chamferBox(-14.2, 3.85, 49.6, 14.2, 4.55, 50.5, 0.03);
  batch.get(M.atlasInteriorLit).quad([7.2, 0.2, 51.8], [-7.2, 0.2, 51.8], [-7.2, 3.9, 51.8], [7.2, 3.9, 51.8], uv("int_cafe"));
  batch.get(M.interiorWood).box(-7.5, 0, 50.2, 7.5, 0.2, 52.0, 1);
  iron.box(-14.2, 4.5, 49.4, 14.2, 4.65, 50.0, 1);

  // Flanking & backdrop commercial/residential blocks around Aoyama-Koji — 100% Meshy PBR 3D buildings (ZERO strip-window boxes!)
  placeMeshyBuilding(parent, "jp_office_midrise_8f", -24.5, 57.5, { w: 17.5, d: 15.5, h: 28.5, yaw: 0 });
  placeMeshyBuilding(parent, "jp_apt_grey_7f",        24.5, 57.5, { w: 14.5, d: 14.0, h: 22.5, yaw: Math.PI * 0.5 });
  placeMeshyBuilding(parent, "jp_office_midrise_8f", -15.0, 78.0, { w: 18.0, d: 16.0, h: 33.5, yaw: Math.PI });
  placeMeshyBuilding(parent, "jp_apt_grey_7f",        14.0, 79.0, { w: 16.5, d: 14.5, h: 30.0, yaw: -Math.PI * 0.5 });

  // South plaza perimeter (`z = -58`, kept <= 18.5 m at x = 0 so the 300m->1.66m fly-in canyon entry has wide clearance!)
  placeMeshyBuilding(parent, "jp_apt_brick_6f",       -7.2, -58.5, { w: 12.8, d: 10.5, h: 18.2, yaw: 0 });
  placeMeshyBuilding(parent, "jp_apt_cream_5f",        7.2, -58.5, { w: 12.5, d: 11.5, h: 17.2, yaw: Math.PI * 0.5 });
  placeMeshyBuilding(parent, "jp_office_midrise_8f", -24.5, -58.0, { w: 17.0, d: 15.0, h: 25.5, yaw: Math.PI * 0.5 });
  placeMeshyBuilding(parent, "jp_apt_grey_7f",        24.5, -57.5, { w: 14.0, d: 13.5, h: 22.8, yaw: Math.PI });

  // West flank mid-rise blocks behind Aoyama-Koji West storefronts (`x ~ -27.5`, seen prominently during rooftop glide!)
  const westArchetypes: [id: MeshyBuildingId, h: number, yaw: number][] = [
    ["jp_apt_brick_6f",      19.8, Math.PI * 0.5],
    ["jp_apt_cream_5f",      16.8, 0],
    ["jp_office_midrise_8f", 26.2, -Math.PI * 0.5],
    ["jp_apt_grey_7f",       23.0, Math.PI],
    ["jp_commercial_back_4f", 15.4, Math.PI * 0.5],
    ["jp_apt_brick_6f",      20.6, -Math.PI * 0.5],
  ];
  for (let i = 0; i < 6; i++) {
    const z = -37.5 + i * 15.0;
    const [arch, h, yaw] = westArchetypes[i];
    placeMeshyBuilding(parent, arch, -27.5, z, { w: 14.5, d: 13.0, h, yaw });
    // Second row further West (`x ~ -44`) so aerial turns never reveal empty ground behind West storefronts
    const [arch2, h2, yaw2] = westArchetypes[(i + 3) % westArchetypes.length];
    placeMeshyBuilding(parent, arch2, -44.0, z + 3.0, { w: 14.0, d: 12.8, h: h2 * 0.92, yaw: yaw2 + Math.PI * 0.5 });
  }
}
