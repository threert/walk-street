// Shared 58.98 km² Multi-District Tokyo World Partition Layout & Waterfront Geometry Contract
//
// World domain: [-3840, +3840] x [-3840, +3840] m = 7,680 m x 7,680 m = 58.9824 km²
// Near Tier:    30 x 30 = 900 World Partition cells (256 m x 256 m each)
// Auto-HLOD:    15 x 15 = 225 Supercells (512 m x 512 m each, 2x2 parent of Near cells)
//
// Five connected Tokyo districts:
//   1. aoyama_core   — Aoyama-Koji & Lantern Alley Commercial Core
//   2. shitamachi    — Shitamachi Residential Quarter
//   3. rail_viaduct  — Multi-Track Rail Hub & Viaduct Corridor
//   4. midtown_fin   — Midtown High-Rise Financial Towers & Elevated Shuto Loop
//   5. tokyo_bay     — Tokyo Bay Waterfront, Container Port Gantry Cranes, Ocean Waves & 1.9 km Twin-Pylon Rainbow Bay Bridge

export const WORLD_MIN = -3840;
export const WORLD_MAX = 3840;
export const WORLD_SPAN = WORLD_MAX - WORLD_MIN; // 7680 m (7.68 km)
export const WORLD_AREA_KM2 = +(WORLD_SPAN * WORLD_SPAN * 1e-6).toFixed(4); // 58.9824 km²

export const WP_CELL_SIZE = 256;
export const WP_GRID_DIM = 30; // 30 * 256 = 7680 m
export const WP_TOTAL_CELLS = WP_GRID_DIM * WP_GRID_DIM; // 900 cells

export const WP_HLOD_SIZE = 512;
export const WP_HLOD_DIM = 15; // 15 * 512 = 7680 m
export const WP_TOTAL_HLODS = WP_HLOD_DIM * WP_HLOD_DIM; // 225 supercells

export const WP_NEAR_ENTER_M = 950;
export const WP_NEAR_EXIT_M = 1050;
export const WP_HLOD_MAX_M = 5800;

export type TokyoDistrictId =
  | "aoyama_core"
  | "shitamachi"
  | "rail_viaduct"
  | "midtown_fin"
  | "tokyo_bay";

export interface PierRect {
  id: string;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  deckY: number;
  craneCount: number;
}

/** Three major Shinagawa / Shibaura container terminal finger piers jutting into Tokyo Bay. */
export const TOKYO_BAY_PIERS: readonly PierRect[] = [
  { id: "pier_north", x0: 768, x1: 1148, z0: 64, z1: 236, deckY: 2.4, craneCount: 3 },
  { id: "pier_central", x0: 768, x1: 1124, z0: -196, z1: -28, deckY: 2.4, craneCount: 3 },
  { id: "pier_south", x0: 768, x1: 1068, z0: -468, z1: -312, deckY: 2.4, craneCount: 2 },
];

/** Odaiba Waterfront Island across the shipping channel (`x in [2304, 3328], z in [-1024, 320]`). */
export const ODAIBA_ISLAND = {
  x0: 2304,
  x1: 3328,
  z0: -1024,
  z1: 320,
  deckY: 2.6,
} as const;

/** Iconic 1.90 km Twin-Pylon Cable-Suspended Rainbow Bay Bridge connecting Mainland Pier Quay to Odaiba Island. */
export const RAINBOW_BRIDGE_SPEC = {
  westRampStart: [690, 272] as const,
  westAnchorage: [960, 252] as const,
  westPylon: [1370, 222] as const,
  eastPylon: [2030, 174] as const,
  eastAnchorage: [2440, 144] as const,
  eastRampEnd: [2680, 126] as const,
  deckWidthM: 22.0,
  trussDepthM: 5.4,
  pylonHeightM: 128.0,
  cablePeakY: 123.5,
  midSpanDeckY: 52.0,
  anchorageDeckY: 26.0,
  rampStartY: 6.5,
} as const;

export function isInsidePierOrOdaiba(x: number, z: number, pad = 0): boolean {
  for (const p of TOKYO_BAY_PIERS) {
    if (x >= p.x0 - pad && x <= p.x1 + pad && z >= p.z0 - pad && z <= p.z1 + pad) {
      return true;
    }
  }
  if (
    x >= ODAIBA_ISLAND.x0 - pad &&
    x <= ODAIBA_ISLAND.x1 + pad &&
    z >= ODAIBA_ISLAND.z0 - pad &&
    z <= ODAIBA_ISLAND.z1 + pad
  ) {
    return true;
  }
  return false;
}

/** True when `(x, z)` lies in the Tokyo Bay ocean basin (excluding finger piers & Odaiba Island). */
export function isTokyoBayWater(x: number, z: number, pad = 0): boolean {
  const inBasin =
    (x >= 768 + pad && z <= 368 - pad) ||
    (z <= -768 + pad && x >= -1536 + pad) ||
    (x >= 1792 + pad && z <= 1280 - pad);
  if (!inBasin) return false;
  if (isInsidePierOrOdaiba(x, z, -pad)) return false;
  return true;
}

/** True when `(x, z)` is inside the Tokyo Bay ocean basin including piers & Odaiba (District 5 bounds). */
export function isTokyoBayBasinOrPort(x: number, z: number): boolean {
  return (
    (x >= 720 && z <= 384) ||
    (z <= -720 && x >= -1536) ||
    (x >= 1760 && z <= 1320)
  );
}

/** True when `(x, z)` is already populated by the inner Nanite hero core (`bake-nanite.ts`). */
export function isInnerNaniteCoreOwned(x: number, z: number): boolean {
  if (isTokyoBayBasinOrPort(x, z)) return false;
  // Central 1.53 km x 1.79 km inner hero core + NE landmark skyscraper ridge
  if (x >= -768 && x < 768 && z >= -768 && z < 1024) return true;
  if (x >= 90 && x <= 1360 && z >= 400 && z <= 1660) return true;
  return false;
}

/** Evaluates centerline `(x, z, deckY, tangentX, tangentZ)` along the 1.90 km Rainbow Bay Bridge (`u in [0, 1]`). */
export function sampleRainbowBridgeSpan(uRaw: number): {
  x: number;
  z: number;
  deckY: number;
  tx: number;
  tz: number;
  inMainCableSpan: boolean;
} {
  const u = Math.max(0, Math.min(1, uRaw));
  const B = RAINBOW_BRIDGE_SPEC;
  const x0 = B.westRampStart[0];
  const z0 = B.westRampStart[1];
  const x1 = B.eastRampEnd[0];
  const z1 = B.eastRampEnd[1];
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  const tx = dx / len;
  const tz = dz / len;
  const x = x0 + dx * u;
  const z = z0 + dz * u;

  const uWestAnch = (B.westAnchorage[0] - x0) / dx;
  const uEastAnch = (B.eastAnchorage[0] - x0) / dx;
  let deckY: number;
  if (u < uWestAnch) {
    const t = u / Math.max(1e-5, uWestAnch);
    const s = t * t * (3 - 2 * t);
    deckY = B.rampStartY + (B.anchorageDeckY - B.rampStartY) * s;
  } else if (u > uEastAnch) {
    const t = (u - uEastAnch) / Math.max(1e-5, 1 - uEastAnch);
    const s = t * t * (3 - 2 * t);
    deckY = B.anchorageDeckY + (B.rampStartY - B.anchorageDeckY) * s;
  } else {
    const t = (u - uWestAnch) / Math.max(1e-5, uEastAnch - uWestAnch);
    // Gentle parabolic camber peaking at 52 m shipping channel clearance
    const arch = 4 * t * (1 - t);
    deckY = B.anchorageDeckY + (B.midSpanDeckY - B.anchorageDeckY) * arch;
  }

  return {
    x,
    z,
    deckY,
    tx,
    tz,
    inMainCableSpan: u >= uWestAnch && u <= uEastAnch,
  };
}

/** Evaluates suspension main-cable elevation `y` at world `x` between West Anchorage and East Anchorage. */
export function sampleRainbowCableY(x: number): number | null {
  const B = RAINBOW_BRIDGE_SPEC;
  const xWA = B.westAnchorage[0];
  const xWP = B.westPylon[0];
  const xEP = B.eastPylon[0];
  const xEA = B.eastAnchorage[0];
  if (x < xWA || x > xEA) return null;

  const topY = B.cablePeakY;
  if (x >= xWP && x <= xEP) {
    // Main 660 m suspension span parabolic catenary
    const t = (x - xWP) / (xEP - xWP); // 0..1
    const sag = 4 * t * (1 - t); // 1 at center
    return topY - (topY - (B.midSpanDeckY + 7.2)) * sag;
  }
  if (x < xWP) {
    // West side suspension span (anchorage -> west pylon top)
    const t = (x - xWA) / (xWP - xWA); // 0 at anchorage, 1 at pylon
    const lin = (B.anchorageDeckY + 2.5) + (topY - (B.anchorageDeckY + 2.5)) * t;
    return lin - 11.5 * (4 * t * (1 - t)) * 0.45;
  }
  // East side suspension span (east pylon top -> anchorage)
  const t = (x - xEP) / (xEA - xEP); // 0 at pylon, 1 at anchorage
  const lin = topY + ((B.anchorageDeckY + 2.5) - topY) * t;
  return lin - 11.5 * (4 * t * (1 - t)) * 0.45;
}

/** Deterministic classification of any `(cx, cz)` 256m x 256m cell into the 5 connected Tokyo districts. */
export function classifyWorldCellDistrict(cx: number, cz: number): TokyoDistrictId {
  const centerX = WORLD_MIN + (cx + 0.5) * WP_CELL_SIZE;
  const centerZ = WORLD_MIN + (cz + 0.5) * WP_CELL_SIZE;

  // District 5: Tokyo Bay Waterfront, Container Port & Rainbow Bay Bridge
  if (isTokyoBayBasinOrPort(centerX, centerZ)) {
    return "tokyo_bay";
  }

  // District 3: Multi-Track Rail Hub & Viaduct Corridor (diagonal NE-SW rail alignment passing through (182, 56))
  const dxR = centerX - 182;
  const dzR = centerZ - 56;
  const latLower = Math.abs(dxR * -0.8146 + dzR * 0.58);
  const latUpper = Math.abs(dxR * 0.8417 + dzR * 0.54);
  if (latLower < 220 || (latUpper < 190 && centerZ > -900 && centerZ < 2200)) {
    if (Math.hypot(centerX, centerZ) > 360) {
      return "rail_viaduct";
    }
  }

  // District 1: Aoyama-Koji & Lantern Alley Commercial Core (central/west shopping & commercial avenues)
  if (centerX >= -1024 && centerX <= 256 && centerZ >= -768 && centerZ <= 512) {
    return "aoyama_core";
  }

  // District 4: Midtown High-Rise Financial Towers & Elevated Shuto Loop (northern & western high-rise corridors)
  if (centerZ >= 512 || (centerX <= -1024 && centerZ >= -512)) {
    return "midtown_fin";
  }

  // District 2: Shitamachi Residential Quarter (low/mid-rise kawara residential neighborhoods)
  return "shitamachi";
}
