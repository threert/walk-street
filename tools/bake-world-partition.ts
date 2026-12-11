// Offline 58.98 km² 2D World Partition & Auto-HLOD Baker (`clusters/world-partition.bin` + `clusters/world-partition.json`)
//
// Compiles a seamless 7.68 km x 7.68 km = 58.9824 km² Tokyo world ([-3840, +3840]^2):
//   - 30 x 30 = 900 World Partition Near cells (256 m x 256 m each)
//   - 15 x 15 = 225 Offline Auto-HLOD Supercells (512 m x 512 m each)
//   - 5 connected Tokyo districts:
//       1. aoyama_core   (Aoyama-Koji & Lantern Alley Commercial Core)
//       2. shitamachi    (Shitamachi Residential Quarter)
//       3. rail_viaduct  (Multi-Track Rail Hub & Viaduct Corridor)
//       4. midtown_fin   (Midtown High-Rise Financial Towers & Elevated Shuto Loop)
//       5. tokyo_bay     (Tokyo Bay Waterfront, Container Port Gantry Cranes, Ocean Waves & 1.90 km Twin-Pylon Rainbow Bay Bridge)
//
// Compact quantized binary page encoding (16 bytes/vertex + Uint16 indices, < 25 MB total disk footprint):
//   Per page header (16 bytes):
//     u32 vertexCount, u32 indexCount, u32 groupCount, u32 reserved
//   Group table (groupCount * 12 bytes):
//     u32 indexStart, u32 indexCount, u32 materialSlot (0=vtArch, 1=glass, 2=bayWater, 3=paintedSteel, 4=emissiveBeacon)
//   Vertex stream (vertexCount * 16 bytes):
//     u16 px, py, pz (quantized inside page AABB [min..max], 6 bytes)
//     i8  nx, ny, nz, pad (4 bytes)
//     u8  u, v (0..255 -> 0..8 UV tiles, 2 bytes)
//     u8  r, g, b, a (sRGB vertex color tint, 4 bytes)
//   Index stream (indexCount * 2 bytes if vertexCount <= 65535 else 4 bytes, padded to 4-byte boundary)

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

function makeRng(seed: number) {
  let s = seed >>> 0 || 1;
  return {
    next(): number {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    },
    range(a: number, b: number): number {
      return a + (b - a) * this.next();
    },
    pick<T>(arr: readonly T[]): T {
      return arr[Math.floor(this.next() * arr.length)];
    },
  };
}
import {
  ODAIBA_ISLAND,
  RAINBOW_BRIDGE_SPEC,
  TOKYO_BAY_PIERS,
  WORLD_AREA_KM2,
  WORLD_MAX,
  WORLD_MIN,
  WORLD_SPAN,
  WP_CELL_SIZE,
  WP_GRID_DIM,
  WP_HLOD_DIM,
  WP_HLOD_MAX_M,
  WP_HLOD_SIZE,
  WP_NEAR_ENTER_M,
  WP_NEAR_EXIT_M,
  WP_TOTAL_CELLS,
  WP_TOTAL_HLODS,
  classifyWorldCellDistrict,
  isInnerNaniteCoreOwned,
  isTokyoBayBasinOrPort,
  isTokyoBayWater,
  sampleRainbowBridgeSpan,
  sampleRainbowCableY,
  type PierRect,
  type TokyoDistrictId,
} from "../scene/world-layout.ts";

export const WP_MAT_ARCH = 0;
export const WP_MAT_GLASS = 1;
export const WP_MAT_WATER = 2;
export const WP_MAT_STEEL = 3;
export const WP_MAT_BEACON = 4;
export const WP_MAT_COUNT = 5;

export interface WpPageEntry {
  id: number;
  cx: number;
  cz: number;
  district: TokyoDistrictId;
  aabbMin: [number, number, number];
  aabbMax: [number, number, number];
  byteOffset: number;
  byteLength: number;
  vertexCount: number;
  triangleCount: number;
  vtSeed: number;
  vtTheme: number;
}

export interface WpHlodEntry {
  id: number;
  sx: number;
  sz: number;
  district: TokyoDistrictId;
  childCells: [number, number, number, number];
  aabbMin: [number, number, number];
  aabbMax: [number, number, number];
  byteOffset: number;
  byteLength: number;
  vertexCount: number;
  triangleCount: number;
}

export interface WorldPartitionManifest {
  version: 1;
  worldMin: [number, number];
  worldMax: [number, number];
  worldSpanM: [number, number];
  worldAreaKm2: number;
  cellSizeM: number;
  gridDim: number;
  totalCells: number;
  hlodSizeM: number;
  hlodDim: number;
  totalHlods: number;
  nearEnterM: number;
  nearExitM: number;
  hlodMaxM: number;
  districtCounts: Record<TokyoDistrictId, number>;
  binFile: string;
  totalBinBytes: number;
  cells: WpPageEntry[];
  hlods: WpHlodEntry[];
}

interface SubBucket {
  pos: number[];
  nor: number[];
  uv: number[];
  col: number[];
  idx: number[];
}

class CompactPageBuilder {
  readonly buckets: SubBucket[] = Array.from({ length: WP_MAT_COUNT }, () => ({
    pos: [],
    nor: [],
    uv: [],
    col: [],
    idx: [],
  }));
  minX = Infinity;
  minY = Infinity;
  minZ = Infinity;
  maxX = -Infinity;
  maxY = -Infinity;
  maxZ = -Infinity;

  private touch(x: number, y: number, z: number) {
    if (x < this.minX) this.minX = x;
    if (y < this.minY) this.minY = y;
    if (z < this.minZ) this.minZ = z;
    if (x > this.maxX) this.maxX = x;
    if (y > this.maxY) this.maxY = y;
    if (z > this.maxZ) this.maxZ = z;
  }

  quad(
    slot: number,
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    rgbHex: number,
    uvScale = 1.0,
  ) {
    const b = this.buckets[slot];
    const base = b.pos.length / 3;
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p3[0] - p0[0], vy = p3[1] - p0[1], vz = p3[2] - p0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;

    const r = (rgbHex >> 16) & 0xff;
    const g = (rgbHex >> 8) & 0xff;
    const bl = rgbHex & 0xff;
    const w = Math.min(8, Math.hypot(ux, uy, uz) * uvScale * 0.08);
    const h = Math.min(8, Math.hypot(vx, vy, vz) * uvScale * 0.08);
    const pts = [p0, p1, p2, p3];
    const uvs: [number, number][] = [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ];
    for (let i = 0; i < 4; i++) {
      const p = pts[i];
      this.touch(p[0], p[1], p[2]);
      b.pos.push(p[0], p[1], p[2]);
      b.nor.push(nx, ny, nz);
      b.uv.push(uvs[i][0], uvs[i][1]);
      b.col.push(r, g, bl);
    }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Axis-aligned 3D box (`includeBottom = false` skips unseen underside face to save triangles). */
  box(
    slot: number,
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    rgbHex: number,
    includeBottom = false,
    roofHex = rgbHex,
  ) {
    // +Z
    this.quad(slot, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], rgbHex);
    // -Z
    this.quad(slot, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], rgbHex);
    // +X
    this.quad(slot, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], rgbHex);
    // -X
    this.quad(slot, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], rgbHex);
    // +Y (roof)
    this.quad(slot, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], roofHex);
    if (includeBottom) {
      this.quad(slot, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], rgbHex);
    }
  }

  /** Arbitrary 3D beam / strut / cable segment between `a` and `b` with square cross-section radius `rad`. */
  beam(
    slot: number,
    a: [number, number, number],
    b: [number, number, number],
    rad: number,
    rgbHex: number,
  ) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-3) return;
    const fx = dx / len, fy = dy / len, fz = dz / len;
    // Choose orthogonal basis u, v
    const upX = Math.abs(fy) > 0.9 ? 1 : 0;
    const upY = Math.abs(fy) > 0.9 ? 0 : 1;
    let ux = upY * fz - 0 * fy;
    let uy = 0 * fx - upX * fz;
    let uz = upX * fy - upY * fx;
    const uLen = Math.hypot(ux, uy, uz) || 1;
    ux = (ux / uLen) * rad;
    uy = (uy / uLen) * rad;
    uz = (uz / uLen) * rad;
    const vx = (fy * (uz / rad) - fz * (uy / rad)) * rad;
    const vy = (fz * (ux / rad) - fx * (uz / rad)) * rad;
    const vz = (fx * (uy / rad) - fy * (ux / rad)) * rad;

    const a0: [number, number, number] = [a[0] - ux - vx, a[1] - uy - vy, a[2] - uz - vz];
    const a1: [number, number, number] = [a[0] + ux - vx, a[1] + uy - vy, a[2] + uz - vz];
    const a2: [number, number, number] = [a[0] + ux + vx, a[1] + uy + vy, a[2] + uz + vz];
    const a3: [number, number, number] = [a[0] - ux + vx, a[1] - uy + vy, a[2] - uz + vz];

    const b0: [number, number, number] = [b[0] - ux - vx, b[1] - uy - vy, b[2] - uz - vz];
    const b1: [number, number, number] = [b[0] + ux - vx, b[1] + uy - vy, b[2] + uz - vz];
    const b2: [number, number, number] = [b[0] + ux + vx, b[1] + uy + vy, b[2] + uz + vz];
    const b3: [number, number, number] = [b[0] - ux + vx, b[1] - uy + vy, b[2] - uz + vz];

    this.quad(slot, a0, a1, b1, b0, rgbHex);
    this.quad(slot, a1, a2, b2, b1, rgbHex);
    this.quad(slot, a2, a3, b3, b2, rgbHex);
    this.quad(slot, a3, a0, b0, b3, rgbHex);
  }

  /** Pitched Japanese kawara gable roof atop `[x0..x1, z0..z1]` from `eaveY` to `ridgeY`. */
  gableRoof(
    slot: number,
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    eaveY: number,
    ridgeY: number,
    roofHex: number,
    wallHex: number,
    alongX: boolean,
  ) {
    if (alongX) {
      const zm = 0.5 * (z0 + z1);
      this.quad(slot, [x0, eaveY, z1], [x1, eaveY, z1], [x1, ridgeY, zm], [x0, ridgeY, zm], roofHex);
      this.quad(slot, [x1, eaveY, z0], [x0, eaveY, z0], [x0, ridgeY, zm], [x1, ridgeY, zm], roofHex);
      this.quad(slot, [x1, eaveY, z1], [x1, eaveY, z0], [x1, ridgeY, zm], [x1, ridgeY, zm], wallHex);
      this.quad(slot, [x0, eaveY, z0], [x0, eaveY, z1], [x0, ridgeY, zm], [x0, ridgeY, zm], wallHex);
    } else {
      const xm = 0.5 * (x0 + x1);
      this.quad(slot, [x1, eaveY, z1], [x1, eaveY, z0], [xm, ridgeY, z0], [xm, ridgeY, z1], roofHex);
      this.quad(slot, [x0, eaveY, z0], [x0, eaveY, z1], [xm, ridgeY, z1], [xm, ridgeY, z0], roofHex);
      this.quad(slot, [x0, eaveY, z1], [x1, eaveY, z1], [xm, ridgeY, z1], [xm, ridgeY, z1], wallHex);
      this.quad(slot, [x1, eaveY, z0], [x0, eaveY, z0], [xm, ridgeY, z0], [xm, ridgeY, z0], wallHex);
    }
  }

  encode(fallbackMin: [number, number, number], fallbackMax: [number, number, number]): {
    buf: Buffer;
    aabbMin: [number, number, number];
    aabbMax: [number, number, number];
    vertexCount: number;
    triangleCount: number;
  } {
    let totalVerts = 0;
    let totalIdx = 0;
    const activeGroups: { slot: number; start: number; count: number }[] = [];
    for (let s = 0; s < WP_MAT_COUNT; s++) {
      const b = this.buckets[s];
      if (b.idx.length === 0) continue;
      activeGroups.push({ slot: s, start: totalIdx, count: b.idx.length });
      totalVerts += b.pos.length / 3;
      totalIdx += b.idx.length;
    }

    if (totalVerts === 0) {
      // Minimal 1-tri degenerate/hidden anchor inside cell bounds
      this.box(WP_MAT_ARCH, fallbackMin[0] + 1, -1.2, fallbackMin[2] + 1, fallbackMin[0] + 2, -1.0, fallbackMin[2] + 2, 0x222428);
      return this.encode(fallbackMin, fallbackMax);
    }

    const aabbMin: [number, number, number] = [
      Number.isFinite(this.minX) ? this.minX : fallbackMin[0],
      Number.isFinite(this.minY) ? this.minY : fallbackMin[1],
      Number.isFinite(this.minZ) ? this.minZ : fallbackMin[2],
    ];
    const aabbMax: [number, number, number] = [
      Number.isFinite(this.maxX) ? Math.max(aabbMin[0] + 0.1, this.maxX) : fallbackMax[0],
      Number.isFinite(this.maxY) ? Math.max(aabbMin[1] + 0.1, this.maxY) : fallbackMax[1],
      Number.isFinite(this.maxZ) ? Math.max(aabbMin[2] + 0.1, this.maxZ) : fallbackMax[2],
    ];

    const useU32 = totalVerts > 65535;
    const headerBytes = 16;
    const groupBytes = activeGroups.length * 12;
    const vertBytes = totalVerts * 16;
    const rawIdxBytes = totalIdx * (useU32 ? 4 : 2);
    const idxBytes = (rawIdxBytes + 3) & ~3;
    const buf = Buffer.alloc(headerBytes + groupBytes + vertBytes + idxBytes);

    buf.writeUInt32LE(totalVerts, 0);
    buf.writeUInt32LE(totalIdx, 4);
    buf.writeUInt32LE(activeGroups.length, 8);
    buf.writeUInt32LE(useU32 ? 1 : 0, 12);

    let off = 16;
    for (const g of activeGroups) {
      buf.writeUInt32LE(g.start, off);
      buf.writeUInt32LE(g.count, off + 4);
      buf.writeUInt32LE(g.slot, off + 8);
      off += 12;
    }

    const sx = 65535 / Math.max(1e-4, aabbMax[0] - aabbMin[0]);
    const sy = 65535 / Math.max(1e-4, aabbMax[1] - aabbMin[1]);
    const sz = 65535 / Math.max(1e-4, aabbMax[2] - aabbMin[2]);

    const idxOffsetBase = headerBytes + groupBytes + vertBytes;
    let vBase = 0;
    let iCursor = idxOffsetBase;

    for (let s = 0; s < WP_MAT_COUNT; s++) {
      const b = this.buckets[s];
      if (b.idx.length === 0) continue;
      const nv = b.pos.length / 3;
      for (let i = 0; i < nv; i++) {
        const px = Math.max(0, Math.min(65535, Math.round((b.pos[i * 3] - aabbMin[0]) * sx)));
        const py = Math.max(0, Math.min(65535, Math.round((b.pos[i * 3 + 1] - aabbMin[1]) * sy)));
        const pz = Math.max(0, Math.min(65535, Math.round((b.pos[i * 3 + 2] - aabbMin[2]) * sz)));
        buf.writeUInt16LE(px, off);
        buf.writeUInt16LE(py, off + 2);
        buf.writeUInt16LE(pz, off + 4);
        buf.writeInt8(Math.max(-127, Math.min(127, Math.round(b.nor[i * 3] * 127))), off + 6);
        buf.writeInt8(Math.max(-127, Math.min(127, Math.round(b.nor[i * 3 + 1] * 127))), off + 7);
        buf.writeInt8(Math.max(-127, Math.min(127, Math.round(b.nor[i * 3 + 2] * 127))), off + 8);
        buf.writeInt8(0, off + 9);
        const qu = Math.max(0, Math.min(255, Math.round((b.uv[i * 2] / 8.0) * 255)));
        const qv = Math.max(0, Math.min(255, Math.round((b.uv[i * 2 + 1] / 8.0) * 255)));
        buf.writeUInt8(qu, off + 10);
        buf.writeUInt8(qv, off + 11);
        buf.writeUInt8(b.col[i * 3], off + 12);
        buf.writeUInt8(b.col[i * 3 + 1], off + 13);
        buf.writeUInt8(b.col[i * 3 + 2], off + 14);
        buf.writeUInt8(255, off + 15);
        off += 16;
      }
      for (let k = 0; k < b.idx.length; k++) {
        const vi = vBase + b.idx[k];
        if (useU32) {
          buf.writeUInt32LE(vi, iCursor);
          iCursor += 4;
        } else {
          buf.writeUInt16LE(vi, iCursor);
          iCursor += 2;
        }
      }
      vBase += nv;
    }

    return {
      buf,
      aabbMin,
      aabbMax,
      vertexCount: totalVerts,
      triangleCount: totalIdx / 3,
    };
  }
}

// =============================================================================
// District 5: Tokyo Bay Waterfront, Gantry Cranes, Container Ships & Rainbow Bridge
// =============================================================================

const CONTAINER_COLORS = [
  0xb6382c, // rusty crimson ISO container
  0x1e5c8a, // Maersk / ocean blue
  0x246b4b, // Evergreen deep green
  0xc87d28, // weathered ochre-amber
  0xb84668, // ONE coral-magenta
  0x2d3f54, // NYK navy steel
  0x8b4a34, // weathered corten brown
];

function addPortGantryCrane(pb: CompactPageBuilder, cx: number, cz: number, deckY: number, detail: "near" | "hlod") {
  const red = 0xc83226;
  const white = 0xebe9e2;
  const darkSteel = 0x30363e;
  const legSpanZ = 16.0;
  const portalSpanX = 18.0;
  const xL = cx - portalSpanX * 0.5;
  const xR = cx + portalSpanX * 0.5;
  const z0 = cz - legSpanZ * 0.5;
  const z1 = cz + legSpanZ * 0.5;
  const boomY = deckY + 44.0;
  const apexY = deckY + 68.0;

  if (detail === "hlod") {
    // Clean macro A-frame crane silhouette + cantilevered boom + beacon for 1..5.6 km horizon
    pb.beam(WP_MAT_STEEL, [xL, deckY, z0], [xL + 2, boomY, z0 + 2], 1.15, red);
    pb.beam(WP_MAT_STEEL, [xR, deckY, z0], [xR - 2, boomY, z0 + 2], 1.15, red);
    pb.beam(WP_MAT_STEEL, [xL, deckY, z1], [xL + 2, boomY, z1 - 2], 1.15, white);
    pb.beam(WP_MAT_STEEL, [xR, deckY, z1], [xR - 2, boomY, z1 - 2], 1.15, white);
    pb.beam(WP_MAT_STEEL, [cx - 32, boomY, cz], [cx + 58, boomY, cz], 1.45, red);
    pb.beam(WP_MAT_STEEL, [cx, boomY, cz - 4], [cx, apexY, cz], 1.05, white);
    pb.beam(WP_MAT_STEEL, [cx, apexY, cz], [cx + 52, boomY + 0.8, cz], 0.45, white);
    pb.beam(WP_MAT_STEEL, [cx, apexY, cz], [cx - 28, boomY + 0.8, cz], 0.45, white);
    pb.box(WP_MAT_BEACON, cx - 0.8, apexY, cz - 0.8, cx + 0.8, apexY + 1.5, cz + 0.8, 0xff2a1e, true);
    return;
  }

  // Full Near-tier Red-and-White striped Japanese container terminal STS gantry crane
  const bands = 4;
  for (let b = 0; b < bands; b++) {
    const t0 = b / bands;
    const t1 = (b + 1) / bands;
    const col = b % 2 === 0 ? red : white;
    const yA = deckY + (boomY - deckY) * t0;
    const yB = deckY + (boomY - deckY) * t1;
    for (const sz of [-1, 1]) {
      const zb0 = cz + sz * (legSpanZ * 0.5 - t0 * 1.6);
      const zb1 = cz + sz * (legSpanZ * 0.5 - t1 * 1.6);
      pb.beam(WP_MAT_STEEL, [xL + t0 * 1.8, yA, zb0], [xL + t1 * 1.8, yB, zb1], 0.78, col);
      pb.beam(WP_MAT_STEEL, [xR - t0 * 1.8, yA, zb0], [xR - t1 * 1.8, yB, zb1], 0.78, col);
    }
  }
  // Portal sill bogies & cross beams
  pb.box(WP_MAT_STEEL, xL - 1.2, deckY, z0 - 1.4, xL + 1.2, deckY + 2.2, z1 + 1.4, darkSteel);
  pb.box(WP_MAT_STEEL, xR - 1.2, deckY, z0 - 1.4, xR + 1.2, deckY + 2.2, z1 + 1.4, darkSteel);
  pb.box(WP_MAT_STEEL, xL, deckY + 16.0, z0, xR, deckY + 17.6, z0 + 1.3, white);
  pb.box(WP_MAT_STEEL, xL, deckY + 16.0, z1 - 1.3, xR, deckY + 17.6, z1, white);

  // Twin cantilevered horizontal box-girder booms reaching +60 m seaward over docked container vessel
  pb.beam(WP_MAT_STEEL, [cx - 34, boomY, cz - 4.2], [cx + 60, boomY, cz - 4.2], 0.95, red);
  pb.beam(WP_MAT_STEEL, [cx - 34, boomY, cz + 4.2], [cx + 60, boomY, cz + 4.2], 0.95, red);
  for (let bx = cx - 30; bx <= cx + 56; bx += 14) {
    pb.beam(WP_MAT_STEEL, [bx, boomY, cz - 4.2], [bx, boomY, cz + 4.2], 0.45, white);
  }
  // White machinery house & operator cab
  pb.box(WP_MAT_STEEL, cx - 7.5, boomY + 1.0, cz - 4.0, cx + 4.5, boomY + 6.4, cz + 4.0, white);
  // Upper A-frame pylon mast (striped red/white) + forestay & backstay tension rods
  const midMastY = 0.5 * (boomY + apexY);
  for (const sz of [-1, 1]) {
    pb.beam(WP_MAT_STEEL, [cx, boomY + 1.0, cz + sz * 4.0], [cx, midMastY, cz + sz * 2.1], 0.68, white);
    pb.beam(WP_MAT_STEEL, [cx, midMastY, cz + sz * 2.1], [cx, apexY, cz + sz * 0.6], 0.62, red);
    pb.beam(WP_MAT_STEEL, [cx, apexY, cz + sz * 0.5], [cx + 54, boomY + 0.6, cz + sz * 4.0], 0.24, white);
    pb.beam(WP_MAT_STEEL, [cx, apexY, cz + sz * 0.5], [cx + 26, boomY + 0.6, cz + sz * 4.0], 0.22, white);
    pb.beam(WP_MAT_STEEL, [cx, apexY, cz + sz * 0.5], [cx - 30, boomY + 0.6, cz + sz * 4.0], 0.26, white);
  }
  // Suspended container trolley, hoist cables & 40-ft spreader holding a container over ship deck
  const trolleyX = cx + 32;
  pb.box(WP_MAT_STEEL, trolleyX - 2.6, boomY - 1.8, cz - 3.6, trolleyX + 2.6, boomY - 0.3, cz + 3.6, darkSteel, true);
  pb.beam(WP_MAT_STEEL, [trolleyX, boomY - 1.8, cz - 2.5], [trolleyX, deckY + 18.0, cz - 2.5], 0.10, darkSteel);
  pb.beam(WP_MAT_STEEL, [trolleyX, boomY - 1.8, cz + 2.5], [trolleyX, deckY + 18.0, cz + 2.5], 0.10, darkSteel);
  pb.box(WP_MAT_STEEL, trolleyX - 1.5, deckY + 15.2, cz - 6.1, trolleyX + 1.5, deckY + 17.9, cz + 6.1, 0xc87d28, true);

  // Red aviation warning beacon at crane apex
  pb.box(WP_MAT_BEACON, cx - 0.55, apexY, cz - 0.55, cx + 0.55, apexY + 1.1, cz + 0.55, 0xff2a1e, true);
}

function addContainerShipInCell(
  pb: CompactPageBuilder,
  shipX: number,
  shipZ0: number,
  shipZ1: number,
  cellX0: number,
  cellX1: number,
  cellZ0: number,
  cellZ1: number,
  hullColor: number,
  detail: "near" | "hlod",
) {
  const halfBeam = 15.0;
  if (shipX + halfBeam < cellX0 || shipX - halfBeam > cellX1) return;
  const zA = Math.max(shipZ0, cellZ0);
  const zB = Math.min(shipZ1, cellZ1);
  if (zB - zA < 1.0) return;

  // Waterline anti-fouling red boot-top + dark marine hull
  pb.box(WP_MAT_STEEL, shipX - halfBeam + 0.6, -0.25, zA, shipX + halfBeam - 0.6, 1.8, zB, 0x7c221c);
  pb.box(WP_MAT_STEEL, shipX - halfBeam, 1.8, zA, shipX + halfBeam, 8.6, zB, hullColor);

  // Aft white multi-deck bridge superstructure if inside this cell
  const bridgeZ0 = shipZ0 + 18;
  const bridgeZ1 = shipZ0 + 38;
  if (bridgeZ1 > cellZ0 && bridgeZ0 < cellZ1) {
    const bzA = Math.max(bridgeZ0, cellZ0);
    const bzB = Math.min(bridgeZ1, cellZ1);
    pb.box(WP_MAT_STEEL, shipX - 12.5, 8.6, bzA, shipX + 12.5, 24.5, bzB, 0xeae8e1);
    pb.box(WP_MAT_GLASS, shipX - 12.8, 21.6, bzA, shipX + 12.8, 23.4, Math.min(bzB, bzA + 3.5), 0x16283a);
    if (detail === "near") {
      pb.box(WP_MAT_STEEL, shipX - 3.2, 24.5, 0.5 * (bzA + bzB) - 2.8, shipX + 3.2, 31.0, 0.5 * (bzA + bzB) + 2.8, 0xc83226);
      pb.box(WP_MAT_BEACON, shipX - 0.4, 31.0, 0.5 * (bzA + bzB) - 0.4, shipX + 0.4, 32.0, 0.5 * (bzA + bzB) + 0.4, 0xff3020);
    }
  }

  // On-deck stacked ISO container bays
  const bayStep = detail === "near" ? 13.5 : 27.0;
  let ci = 0;
  for (let cz = shipZ0 + 44; cz + 12.2 < shipZ1 - 16; cz += bayStep, ci++) {
    if (cz + 12.2 < cellZ0 || cz > cellZ1) continue;
    const z0 = Math.max(cz, cellZ0);
    const z1 = Math.min(cz + 12.0, cellZ1);
    if (z1 - z0 < 1.5) continue;
    const tiers = 2 + (ci % 3);
    const cols = detail === "near" ? 4 : 2;
    const colW = (halfBeam * 1.75) / cols;
    for (let c = 0; c < cols; c++) {
      const x0 = shipX - halfBeam * 0.875 + c * colW + 0.25;
      const x1 = x0 + colW - 0.5;
      const colHex = CONTAINER_COLORS[(ci * 3 + c * 5) % CONTAINER_COLORS.length];
      pb.box(WP_MAT_STEEL, x0, 8.6, z0, x1, 8.6 + tiers * 2.55, z1, colHex);
    }
  }
}

function addRainbowBridgePylon(pb: CompactPageBuilder, px: number, pz: number, detail: "near" | "hlod") {
  const B = RAINBOW_BRIDGE_SPEC;
  const whiteSteel = 0xf0efe9;
  const caissonConcrete = 0x8d8b84;
  // Direction perpendicular to bridge centerline
  const span = sampleRainbowBridgeSpan(0.5);
  const nx = -span.tz;
  const nz = span.tx;
  const halfW = B.deckWidthM * 0.5 + 3.2;

  // Marine concrete caisson foundation pier sitting in Tokyo Bay water
  pb.box(WP_MAT_ARCH, px - 14, -1.5, pz - 20, px + 14, 7.8, pz + 20, caissonConcrete);
  pb.box(WP_MAT_ARCH, px - 15.2, -0.4, pz - 21.2, px + 15.2, 3.2, pz + 21.2, 0x6b6a64);

  const legL: [number, number] = [px - nx * halfW, pz - nz * halfW];
  const legR: [number, number] = [px + nx * halfW, pz + nz * halfW];
  const topInward = 2.2;
  const topL: [number, number] = [px - nx * (halfW - topInward), pz - nz * (halfW - topInward)];
  const topR: [number, number] = [px + nx * (halfW - topInward), pz + nz * (halfW - topInward)];

  const shaftRad = detail === "near" ? 2.6 : 3.0;
  pb.beam(WP_MAT_STEEL, [legL[0], 7.5, legL[1]], [topL[0], B.pylonHeightM, topL[1]], shaftRad, whiteSteel);
  pb.beam(WP_MAT_STEEL, [legR[0], 7.5, legR[1]], [topR[0], B.pylonHeightM, topR[1]], shaftRad, whiteSteel);

  // Horizontal portal cross-beams & iconic X-bracing struts
  const crossHeights = detail === "near" ? [28, 50, 84, 114, 125] : [48, 92, 124];
  for (let i = 0; i < crossHeights.length; i++) {
    const yh = crossHeights[i];
    const f = (yh - 7.5) / (B.pylonHeightM - 7.5);
    const lx = legL[0] + (topL[0] - legL[0]) * f;
    const lz = legL[1] + (topL[1] - legL[1]) * f;
    const rx = legR[0] + (topR[0] - legR[0]) * f;
    const rz = legR[1] + (topR[1] - legR[1]) * f;
    pb.beam(WP_MAT_STEEL, [lx, yh, lz], [rx, yh, rz], detail === "near" ? 1.55 : 1.9, whiteSteel);

    if (detail === "near" && i >= 1 && i + 1 < crossHeights.length) {
      const yh2 = crossHeights[i + 1];
      const f2 = (yh2 - 7.5) / (B.pylonHeightM - 7.5);
      const lx2 = legL[0] + (topL[0] - legL[0]) * f2;
      const lz2 = legL[1] + (topL[1] - legL[1]) * f2;
      const rx2 = legR[0] + (topR[0] - legR[0]) * f2;
      const rz2 = legR[1] + (topR[1] - legR[1]) * f2;
      pb.beam(WP_MAT_STEEL, [lx, yh, lz], [rx2, yh2, rz2], 0.72, whiteSteel);
      pb.beam(WP_MAT_STEEL, [rx, yh, rz], [lx2, yh2, lz2], 0.72, whiteSteel);
    }
  }

  // Twin red aviation warning beacons at y = 129.5 m + warm architectural tower flood-wash highlights
  pb.box(
    WP_MAT_BEACON,
    topL[0] - 1.1,
    B.pylonHeightM + 0.2,
    topL[1] - 1.1,
    topL[0] + 1.1,
    B.pylonHeightM + 2.4,
    topL[1] + 1.1,
    0xff261b,
    true,
  );
  pb.box(
    WP_MAT_BEACON,
    topR[0] - 1.1,
    B.pylonHeightM + 0.2,
    topR[1] - 1.1,
    topR[0] + 1.1,
    B.pylonHeightM + 2.4,
    topR[1] + 1.1,
    0xff261b,
    true,
  );
}

function addRainbowBridgeInBounds(
  pb: CompactPageBuilder,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  detail: "near" | "hlod",
) {
  const B = RAINBOW_BRIDGE_SPEC;
  if (x1 < B.westRampStart[0] - 25 || x0 > B.eastRampEnd[0] + 25) return;
  if (z1 < B.eastRampEnd[1] - 40 || z0 > B.westRampStart[1] + 40) return;

  const whiteSteel = 0xECEBE4;
  const roadDeck = 0x262930;
  const cableSteel = 0xdadfe6;

  // 1. Pylons & Anchorages whose center falls strictly inside [x0, x1) x [z0, z1)
  for (const [px, pz] of [B.westPylon, B.eastPylon]) {
    if (px >= x0 && px < x1 && pz >= z0 && pz < z1) {
      addRainbowBridgePylon(pb, px, pz, detail);
    }
  }
  for (const [ax, az] of [B.westAnchorage, B.eastAnchorage]) {
    if (ax >= x0 && ax < x1 && az >= z0 && az < z1) {
      pb.box(WP_MAT_ARCH, ax - 18, -1.2, az - 17, ax + 18, B.anchorageDeckY + 4.5, az + 17, 0x9b9890);
      pb.box(WP_MAT_STEEL, ax - 15, B.anchorageDeckY + 4.5, az - 15, ax + 15, B.anchorageDeckY + 8.0, az + 15, whiteSteel);
    }
  }

  // 2. Bridge double-deck truss roadway, main parabolic catenary cables & vertical stay hangers
  const steps = detail === "near" ? 96 : 44;
  const halfDeck = B.deckWidthM * 0.5;
  const cableOff = halfDeck + 1.8;

  for (let i = 0; i < steps; i++) {
    const uA = i / steps;
    const uB = (i + 1) / steps;
    const uMid = 0.5 * (uA + uB);
    const sM = sampleRainbowBridgeSpan(uMid);
    if (sM.x < x0 || sM.x >= x1 || sM.z < z0 || sM.z >= z1) continue;

    const sA = sampleRainbowBridgeSpan(uA);
    const sB = sampleRainbowBridgeSpan(uB);
    const nx = -sM.tz;
    const nz = sM.tx;

    // Upper expressway asphalt deck + white side truss chords
    const pA_L: [number, number, number] = [sA.x - nx * halfDeck, sA.deckY, sA.z - nz * halfDeck];
    const pA_R: [number, number, number] = [sA.x + nx * halfDeck, sA.deckY, sA.z + nz * halfDeck];
    const pB_L: [number, number, number] = [sB.x - nx * halfDeck, sB.deckY, sB.z - nz * halfDeck];
    const pB_R: [number, number, number] = [sB.x + nx * halfDeck, sB.deckY, sB.z + nz * halfDeck];
    pb.quad(WP_MAT_ARCH, pA_L, pB_L, pB_R, pA_R, roadDeck);

    // Side steel truss girders (depth = 5.4 m)
    const trussRad = detail === "near" ? 1.05 : 1.55;
    pb.beam(
      WP_MAT_STEEL,
      [sA.x - nx * halfDeck, sA.deckY - 1.8, sA.z - nz * halfDeck],
      [sB.x - nx * halfDeck, sB.deckY - 1.8, sB.z - nz * halfDeck],
      trussRad,
      whiteSteel,
    );
    pb.beam(
      WP_MAT_STEEL,
      [sA.x + nx * halfDeck, sA.deckY - 1.8, sA.z + nz * halfDeck],
      [sB.x + nx * halfDeck, sB.deckY - 1.8, sB.z + nz * halfDeck],
      trussRad,
      whiteSteel,
    );
    if (detail === "near") {
      // Lower deck chord + underslung cross girder + warm bridge deck illumination strip
      pb.beam(
        WP_MAT_STEEL,
        [sA.x - nx * halfDeck, sA.deckY - B.trussDepthM, sA.z - nz * halfDeck],
        [sB.x - nx * halfDeck, sB.deckY - B.trussDepthM, sB.z - nz * halfDeck],
        0.65,
        whiteSteel,
      );
      pb.beam(
        WP_MAT_STEEL,
        [sA.x + nx * halfDeck, sA.deckY - B.trussDepthM, sA.z + nz * halfDeck],
        [sB.x + nx * halfDeck, sB.deckY - B.trussDepthM, sB.z + nz * halfDeck],
        0.65,
        whiteSteel,
      );
      pb.beam(
        WP_MAT_STEEL,
        [sM.x - nx * halfDeck, sM.deckY - B.trussDepthM, sM.z - nz * halfDeck],
        [sM.x + nx * halfDeck, sM.deckY - B.trussDepthM, sM.z + nz * halfDeck],
        0.48,
        whiteSteel,
      );
      if (i % 2 === 0) {
        pb.box(WP_MAT_BEACON, sM.x - 1.2, sM.deckY - 1.4, sM.z - nz * (halfDeck + 0.5) - 0.5, sM.x + 1.2, sM.deckY - 0.5, sM.z - nz * (halfDeck + 0.5) + 0.5, 0xffe4b5);
        pb.box(WP_MAT_BEACON, sM.x - 1.2, sM.deckY - 1.4, sM.z + nz * (halfDeck + 0.5) - 0.5, sM.x + 1.2, sM.deckY - 0.5, sM.z + nz * (halfDeck + 0.5) + 0.5, 0xffe4b5);
      }
    }

    // Approach viaduct support piers outside suspension anchorages
    if (!sM.inMainCableSpan && i % (detail === "near" ? 3 : 2) === 0) {
      pb.box(WP_MAT_ARCH, sM.x - 2.4, -1.0, sM.z - halfDeck + 1.5, sM.x + 2.4, sM.deckY - 2.2, sM.z - halfDeck + 5.0, 0x8e8c86);
      pb.box(WP_MAT_ARCH, sM.x - 2.4, -1.0, sM.z + halfDeck - 5.0, sM.x + 2.4, sM.deckY - 2.2, sM.z + halfDeck - 1.5, 0x8e8c86);
    }

    // Main suspension catenary cables + vertical stay hangers
    const cYA = sampleRainbowCableY(sA.x);
    const cYB = sampleRainbowCableY(sB.x);
    const cYM = sampleRainbowCableY(sM.x);
    if (cYA !== null && cYB !== null) {
      const cRad = detail === "near" ? 0.62 : 0.85;
      for (const side of [-1, 1]) {
        pb.beam(
          WP_MAT_STEEL,
          [sA.x + nx * cableOff * side, cYA, sA.z + nz * cableOff * side],
          [sB.x + nx * cableOff * side, cYB, sB.z + nz * cableOff * side],
          cRad,
          cableSteel,
        );
        // Vertical hanger stay cables
        if (cYM !== null && cYM > sM.deckY + 2.5 && (detail === "near" || i % 2 === 0)) {
          pb.beam(
            WP_MAT_STEEL,
            [sM.x + nx * cableOff * side, sM.deckY + 0.4, sM.z + nz * cableOff * side],
            [sM.x + nx * cableOff * side, cYM, sM.z + nz * cableOff * side],
            detail === "near" ? 0.16 : 0.24,
            cableSteel,
          );
        }
      }
    }
  }
}

function addContainerPierInBounds(
  pb: CompactPageBuilder,
  pier: PierRect,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  detail: "near" | "hlod",
) {
  const ix0 = Math.max(pier.x0, x0);
  const ix1 = Math.min(pier.x1, x1);
  const iz0 = Math.max(pier.z0, z0);
  const iz1 = Math.min(pier.z1, z1);
  if (ix1 > ix0 && iz1 > iz0) {
    // Concrete terminal wharf slab & granite sea-coping down to y = -1.2 m
    pb.box(WP_MAT_ARCH, ix0, -1.2, iz0, ix1, pier.deckY, iz1, 0x76787c, false, 0x565960);
    if (detail === "near" && pier.x1 > x0 && pier.x1 <= x1) {
      // Yellow/black safety quay edge coping & mooring bollards
      pb.box(WP_MAT_STEEL, pier.x1 - 1.4, pier.deckY, iz0, pier.x1, pier.deckY + 0.35, iz1, 0xd4a428);
    }

    // Stacked ISO shipping container rows & port logistics warehouse on pier
    const stepX = detail === "near" ? 32 : 56;
    const stepZ = detail === "near" ? 18 : 34;
    let idx = 0;
    for (let cx = pier.x0 + 28; cx + 22 < pier.x1 - 48; cx += stepX) {
      for (let cz = pier.z0 + 18; cz + 13 < pier.z1 - 18; cz += stepZ, idx++) {
        if (cx < x0 || cx >= x1 || cz < z0 || cz >= z1) continue;
        if (idx % 5 === 0) {
          // Port customs / logistics transit warehouse shed
          pb.box(WP_MAT_ARCH, cx, pier.deckY, cz, cx + 24, pier.deckY + 10.5, cz + 14, 0xb8bcc2, false, 0x6e747c);
          if (detail === "near") {
            pb.gableRoof(WP_MAT_STEEL, cx - 0.4, cz - 0.4, cx + 24.4, cz + 14.4, pier.deckY + 10.5, pier.deckY + 13.0, 0x4c6882, 0xb8bcc2, true);
          }
        } else {
          const tiers = 2 + (idx % 4);
          const colA = CONTAINER_COLORS[idx % CONTAINER_COLORS.length];
          const colB = CONTAINER_COLORS[(idx + 3) % CONTAINER_COLORS.length];
          pb.box(WP_MAT_STEEL, cx, pier.deckY, cz, cx + 12.2, pier.deckY + tiers * 2.55, cz + 5.2, colA);
          if (detail === "near") {
            pb.box(WP_MAT_STEEL, cx + 13.0, pier.deckY, cz, cx + 25.2, pier.deckY + Math.max(1, tiers - 1) * 2.55, cz + 5.2, colB);
          }
        }
      }
    }

    // Red-and-white STS port gantry cranes along the seaward head & south berth of the pier
    for (let k = 0; k < pier.craneCount; k++) {
      const craneX = pier.x1 - 16;
      const craneZ = pier.z0 + ((k + 0.5) / pier.craneCount) * (pier.z1 - pier.z0);
      if (craneX >= x0 && craneX < x1 && craneZ >= z0 && craneZ < z1) {
        addPortGantryCrane(pb, craneX, craneZ, pier.deckY, detail);
      }
    }

    // High-mast container yard floodlight towers
    if (detail === "near") {
      const mastX = pier.x0 + 95;
      const mastZ = 0.5 * (pier.z0 + pier.z1);
      if (mastX >= x0 && mastX < x1 && mastZ >= z0 && mastZ < z1) {
        pb.beam(WP_MAT_STEEL, [mastX, pier.deckY, mastZ], [mastX, pier.deckY + 34, mastZ], 0.42, 0xc8cdd4);
        pb.box(WP_MAT_BEACON, mastX - 2.2, pier.deckY + 33.8, mastZ - 1.2, mastX + 2.2, pier.deckY + 34.8, mastZ + 1.2, 0xfff0d2, true);
      }
    }
  }

  // Docked 190m Ocean Container Ship moored right outside the pier head (`pier.x1 + 24`)
  addContainerShipInCell(
    pb,
    pier.x1 + 24,
    pier.z0 - 10,
    pier.z1 + 12,
    x0,
    x1,
    z0,
    z1,
    pier.id === "pier_north" ? 0x1c324a : pier.id === "pier_central" ? 0x5c2024 : 0x223b38,
    detail,
  );
}

// =============================================================================
// Articulated Multi-District Building & Infrastructure Generators
// =============================================================================

const WALL_PALETTES: Record<TokyoDistrictId, number[]> = {
  aoyama_core: [0xc8beb0, 0xb6957e, 0xd4cec4, 0x8e7c70, 0xa89f94],
  shitamachi: [0xcac2b4, 0xb8a894, 0x9c8676, 0xd6d0c4, 0x888a8e],
  rail_viaduct: [0xbec0c4, 0xa8acb2, 0xc8c2b8, 0x8e9298, 0xb49c8a],
  midtown_fin: [0x9ea6b2, 0xb8bec8, 0x7c8694, 0xd0d4da, 0x8a909a],
  tokyo_bay: [0xd2d6dc, 0xaab4c0, 0x8896a6, 0xe0e2e6, 0x9aa4b0],
};

function addArticulatedDistrictBuilding(
  pb: CompactPageBuilder,
  district: TokyoDistrictId,
  cx: number,
  cz: number,
  w: number,
  d: number,
  h: number,
  baseY: number,
  rng: ReturnType<typeof makeRng>,
  detail: "near" | "hlod",
) {
  const palette = WALL_PALETTES[district];
  const wallCol = rng.pick(palette);
  const roofCol = 0x464a50;
  const glassCol = district === "midtown_fin" || h > 42 ? 0x263c54 : 0x2b3642;
  const x0 = cx - w * 0.5;
  const x1 = cx + w * 0.5;
  const z0 = cz - d * 0.5;
  const z1 = cz + d * 0.5;

  if (detail === "hlod") {
    // Stepped 2-tier HLOD proxy with night-lit window band & aviation beacon on high-rises
    const podH = h > 34 ? h * 0.42 : h;
    pb.box(h > 48 ? WP_MAT_GLASS : WP_MAT_ARCH, x0, baseY, z0, x1, baseY + podH, z1, wallCol, false, roofCol);
    if (h > 34) {
      const sw = w * 0.36;
      const sd = d * 0.36;
      pb.box(WP_MAT_GLASS, cx - sw, baseY + podH, cz - sd, cx + sw, baseY + h, cz + sd, glassCol, false, roofCol);
      if (rng.next() < 0.65) {
        pb.box(
          WP_MAT_BEACON,
          cx - sw * 0.65,
          baseY + h * 0.68,
          cz - sd - 0.15,
          cx + sw * 0.65,
          baseY + h * 0.75,
          cz + sd + 0.15,
          0xffd89c,
        );
      }
      if (h > 95) {
        pb.box(WP_MAT_BEACON, cx - 0.9, baseY + h, cz - 0.9, cx + 0.9, baseY + h + 1.8, cz + 0.9, 0xff281e);
      }
    } else if (district === "shitamachi" && h < 14 && rng.next() < 0.58) {
      pb.gableRoof(WP_MAT_ARCH, x0 - 0.3, z0 - 0.3, x1 + 0.3, z1 + 0.3, baseY + h, baseY + h + 2.2, 0x2c3a4c, wallCol, w >= d);
    }
    return;
  }

  // Full Near-tier articulated multi-massing Tokyo building (podium + recessed glass core + upper setback + parapet + HVAC penthouse)
  if (district === "shitamachi" && h < 14.5) {
    pb.box(WP_MAT_ARCH, x0, baseY, z0, x1, baseY + h, z1, wallCol, false, roofCol);
    // Ground-floor balcony / entrance canopy + recessed window ribbon
    pb.box(WP_MAT_GLASS, x0 - 0.08, baseY + h * 0.42, z0 + 1.2, x1 + 0.08, baseY + h * 0.72, z1 - 1.2, glassCol);
    const kawaraHex = rng.next() < 0.6 ? 0x273648 : 0x353c44;
    pb.gableRoof(WP_MAT_ARCH, x0 - 0.45, z0 - 0.45, x1 + 0.45, z1 + 0.45, baseY + h, baseY + h + 2.5, kawaraHex, wallCol, w >= d);
    return;
  }

  const podiumH = Math.min(h * 0.36, 16.5);
  pb.box(WP_MAT_ARCH, x0, baseY, z0, x1, baseY + podiumH, z1, wallCol, false, roofCol);

  // Mid shaft with recessed curtain glass & architectural corner spandrel piers
  const s1 = h > 28 ? 0.84 : 0.94;
  const mx0 = cx - w * 0.5 * s1;
  const mx1 = cx + w * 0.5 * s1;
  const mz0 = cz - d * 0.5 * s1;
  const mz1 = cz + d * 0.5 * s1;
  const topMidY = h > 52 ? baseY + h * 0.76 : baseY + h;

  pb.box(WP_MAT_GLASS, mx0 + 0.35, baseY + podiumH, mz0 + 0.35, mx1 - 0.35, topMidY - 0.4, mz1 - 0.35, glassCol, false, roofCol);
  // Extruded architectural spandrel bands & corner pilasters (strictly non-boxy!)
  const nBands = Math.min(6, Math.max(2, Math.floor((topMidY - (baseY + podiumH)) / 9.5)));
  for (let b = 0; b <= nBands; b++) {
    const by = baseY + podiumH + (b / nBands) * (topMidY - (baseY + podiumH) - 0.8);
    pb.box(WP_MAT_ARCH, mx0, by, mz0, mx1, by + 0.85, mz1, wallCol, false, roofCol);
  }

  let crownBaseY = topMidY;
  let cw = w * s1;
  let cd = d * s1;
  if (h > 52) {
    // Upper tower crown setback
    cw = w * 0.62;
    cd = d * 0.62;
    pb.box(
      WP_MAT_GLASS,
      cx - cw * 0.5,
      topMidY,
      cz - cd * 0.5,
      cx + cw * 0.5,
      baseY + h,
      cz + cd * 0.5,
      glassCol,
      false,
      roofCol,
    );
    pb.box(
      WP_MAT_ARCH,
      cx - cw * 0.52,
      baseY + h - 1.4,
      cz - cd * 0.52,
      cx + cw * 0.52,
      baseY + h + 0.6,
      cz + cd * 0.52,
      wallCol,
      false,
      roofCol,
    );
    crownBaseY = baseY + h + 0.6;
  }

  // Rooftop mechanical penthouse & HVAC chiller units
  const pw = Math.max(2.6, cw * 0.34);
  const pd = Math.max(2.4, cd * 0.32);
  const ph = Math.min(4.6, 2.2 + h * 0.025);
  pb.box(WP_MAT_ARCH, cx - pw * 0.5, crownBaseY, cz - pd * 0.5, cx + pw * 0.5, crownBaseY + ph, cz + pd * 0.5, 0x8e9298, false, 0x585c62);
  pb.box(WP_MAT_STEEL, cx + pw * 0.5 + 0.5, crownBaseY, cz - 1.2, cx + pw * 0.5 + 2.3, crownBaseY + 1.5, cz + 1.2, 0xcfd4da);

  // Night warm lit window accent band & aviation warning beacon on tall towers
  if (rng.next() < 0.55) {
    const wy = baseY + podiumH + (topMidY - (baseY + podiumH)) * rng.range(0.28, 0.76);
    pb.box(WP_MAT_BEACON, mx0 - 0.05, wy, mz0 + 1.2, mx1 + 0.05, wy + 1.35, mz1 - 1.2, 0xffe0a8);
  }
  if (h > 85) {
    pb.box(WP_MAT_BEACON, cx - 0.55, crownBaseY + ph, cz - 0.55, cx + 0.55, crownBaseY + ph + 1.4, cz + 0.55, 0xff261b, true);
  }
}

function populateRegionGeometry(
  pb: CompactPageBuilder,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  district: TokyoDistrictId,
  seed: number,
  detail: "near" | "hlod",
) {
  const rng = makeRng(seed);

  // 1. Continuous Tokyo Bay Ocean Wave surface (`y = -0.18 m`) across all bay/port sub-quadrants (zero gaps around piers/seawalls!)
  const waterSub = detail === "near" ? 4 : 2;
  const wxStep = (x1 - x0) / waterSub;
  const wzStep = (z1 - z0) / waterSub;
  let hasAnyWater = false;
  for (let ix = 0; ix < waterSub; ix++) {
    for (let iz = 0; iz < waterSub; iz++) {
      const sx0 = x0 + ix * wxStep;
      const sx1 = sx0 + wxStep;
      const sz0 = z0 + iz * wzStep;
      const sz1 = sz0 + wzStep;
      const mx = 0.5 * (sx0 + sx1);
      const mz = 0.5 * (sz0 + sz1);
      if (isTokyoBayBasinOrPort(mx, mz) || isTokyoBayBasinOrPort(sx0 + 2, sz0 + 2) || isTokyoBayBasinOrPort(sx1 - 2, sz1 - 2)) {
        hasAnyWater = isTokyoBayWater(mx, mz);
        pb.quad(
          WP_MAT_WATER,
          [sx0, -0.18, sz1],
          [sx1, -0.18, sz1],
          [sx1, -0.18, sz0],
          [sx0, -0.18, sz0],
          0xffffff,
          1.0,
        );
      }
    }
  }

  // 2. Mainland Concrete Harbor Quay Seawall along x = 768 (z in [-768..368]), z = -768 (x in [-1536..768]), z = 368 (x in [768..1792])
  if (768 >= x0 && 768 <= x1 && z1 > -768 && z0 < 368) {
    const qz0 = Math.max(-768, z0);
    const qz1 = Math.min(368, z1);
    pb.box(WP_MAT_ARCH, 754, -1.4, qz0, 768.5, 2.4, qz1, 0x828488, false, 0x606368);
  }
  if (-768 >= z0 && -768 <= z1 && x1 > -1536 && x0 < 768) {
    const qx0 = Math.max(-1536, x0);
    const qx1 = Math.min(768, x1);
    pb.box(WP_MAT_ARCH, qx0, -1.4, -768.5, qx1, 2.4, -754, 0x828488, false, 0x606368);
  }
  if (368 >= z0 && 368 <= z1 && x1 > 768 && x0 < 1792) {
    const qx0 = Math.max(768, x0);
    const qx1 = Math.min(1792, x1);
    pb.box(WP_MAT_ARCH, qx0, -1.4, 367.5, qx1, 2.4, 382, 0x828488, false, 0x606368);
  }

  // 3. Container Terminal Finger Piers, Red/White Gantry Cranes & Docked Container Ships
  for (const pier of TOKYO_BAY_PIERS) {
    addContainerPierInBounds(pb, pier, x0, x1, z0, z1, detail);
  }

  // 4. Iconic 1.90 km Twin-Pylon Suspension Rainbow Bay Bridge
  addRainbowBridgeInBounds(pb, x0, x1, z0, z1, detail);

  // 5. Odaiba Waterfront Island (seawall deck + stepped waterfront towers + exhibition domes + illuminated Ferris wheel)
  const ox0 = Math.max(ODAIBA_ISLAND.x0, x0);
  const ox1 = Math.min(ODAIBA_ISLAND.x1, x1);
  const oz0 = Math.max(ODAIBA_ISLAND.z0, z0);
  const oz1 = Math.min(ODAIBA_ISLAND.z1, z1);
  if (ox1 > ox0 && oz1 > oz0) {
    pb.box(WP_MAT_ARCH, ox0, -1.4, oz0, ox1, ODAIBA_ISLAND.deckY, oz1, 0x7a7d82, false, 0x3b3f46);
    const step = detail === "near" ? 74 : 118;
    for (let bx = ox0 + 36; bx < ox1 - 28; bx += step) {
      for (let bz = oz0 + 36; bz < oz1 - 28; bz += step) {
        // Leave clear corridor for Rainbow Bridge Odaiba landing ramp (`z in [95..165]`)
        if (bz > 85 && bz < 175 && bx < 2740) continue;
        const h = rng.range(36, 118);
        addArticulatedDistrictBuilding(
          pb,
          "tokyo_bay",
          bx + rng.range(-10, 10),
          bz + rng.range(-10, 10),
          rng.range(24, 42),
          rng.range(22, 38),
          h,
          ODAIBA_ISLAND.deckY,
          rng,
          detail,
        );
      }
    }
    // Iconic Odaiba 115 m Waterfront Giant Ferris Wheel at (2620, -210)
    const fwX = 2620;
    const fwZ = -210;
    if (fwX >= x0 && fwX < x1 && fwZ >= z0 && fwZ < z1) {
      const wheelR = 52;
      const hubY = ODAIBA_ISLAND.deckY + 62;
      pb.beam(WP_MAT_STEEL, [fwX - 18, ODAIBA_ISLAND.deckY, fwZ - 14], [fwX, hubY, fwZ], 1.3, 0xe6e8ec);
      pb.beam(WP_MAT_STEEL, [fwX + 18, ODAIBA_ISLAND.deckY, fwZ - 14], [fwX, hubY, fwZ], 1.3, 0xe6e8ec);
      pb.beam(WP_MAT_STEEL, [fwX - 18, ODAIBA_ISLAND.deckY, fwZ + 14], [fwX, hubY, fwZ], 1.3, 0xe6e8ec);
      pb.beam(WP_MAT_STEEL, [fwX + 18, ODAIBA_ISLAND.deckY, fwZ + 14], [fwX, hubY, fwZ], 1.3, 0xe6e8ec);
      const segs = detail === "near" ? 20 : 12;
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2;
        const a1 = ((s + 1) / segs) * Math.PI * 2;
        const p0: [number, number, number] = [fwX, hubY + Math.sin(a0) * wheelR, fwZ + Math.cos(a0) * wheelR];
        const p1: [number, number, number] = [fwX, hubY + Math.sin(a1) * wheelR, fwZ + Math.cos(a1) * wheelR];
        pb.beam(WP_MAT_BEACON, p0, p1, 0.85, s % 2 === 0 ? 0xffb347 : 0x5ce1e6);
        if (detail === "near" || s % 2 === 0) {
          pb.beam(WP_MAT_STEEL, [fwX, hubY, fwZ], p0, 0.28, 0xd8dce2);
        }
      }
    }
  }

  // 6. Extended Multi-Track Rail Viaduct Corridor (`rail_viaduct` diagonal alignment outside inner 260m junction)
  if (!hasAnyWater) {
    const midX = 0.5 * (x0 + x1);
    const midZ = 0.5 * (z0 + z1);
    const sRail = (midX - 182) * 0.58 + (midZ - 56) * 0.8146;
    const latRail = (midX - 182) * -0.8146 + (midZ - 56) * 0.58;
    if (Math.abs(latRail) < 160 && Math.abs(sRail) > 275) {
      // Sample elevated rail viaduct & tracks passing through this cell
      const sMin = sRail - 190;
      const sMax = sRail + 190;
      const stepS = detail === "near" ? 32 : 64;
      for (let s = sMin; s < sMax; s += stepS) {
        const rx = 182 + s * 0.58;
        const rz = 56 + s * 0.8146;
        if (rx < x0 || rx >= x1 || rz < z0 || rz >= z1) continue;
        const rx2 = 182 + (s + stepS) * 0.58;
        const rz2 = 56 + (s + stepS) * 0.8146;
        if (isTokyoBayWater(rx, rz)) continue;
        pb.beam(WP_MAT_STEEL, [rx, 9.6, rz], [rx2, 9.6, rz2], 5.6, 0x4b749e);
        pb.box(WP_MAT_ARCH, rx - 2.6, -0.3, rz - 2.6, rx + 2.6, 8.8, rz + 2.6, 0x96989c);
      }
    }
  }

  // 7. Mainland District Urban Blocks (Midtown Financial High-Rises, Aoyama Commercial, Shitamachi Residential, Rail Corridor)
  const gridStep = detail === "near"
    ? (district === "shitamachi" ? 50 : district === "midtown_fin" ? 72 : 60)
    : (district === "midtown_fin" ? 120 : 106);

  for (let gx = x0 + gridStep * 0.5; gx < x1 - 12; gx += gridStep) {
    for (let gz = z0 + gridStep * 0.5; gz < z1 - 12; gz += gridStep) {
      const bx = gx + rng.range(-6, 6);
      const bz = gz + rng.range(-6, 6);
      if (isTokyoBayWater(bx, bz, -18)) continue;
      if (
        bx >= ODAIBA_ISLAND.x0 - 15 &&
        bx <= ODAIBA_ISLAND.x1 + 15 &&
        bz >= ODAIBA_ISLAND.z0 - 15 &&
        bz <= ODAIBA_ISLAND.z1 + 15
      ) {
        continue;
      }
      // Keep piers clean
      let onPier = false;
      for (const p of TOKYO_BAY_PIERS) {
        if (bx >= p.x0 - 12 && bx <= p.x1 + 40 && bz >= p.z0 - 12 && bz <= p.z1 + 12) {
          onPier = true;
          break;
        }
      }
      if (onPier) continue;

      // Near tier yields to NaniteClusterDAG inside the central hero core so zero buildings overlap;
      // HLOD tier (> 950 m) still builds ultra-light distant horizon silhouettes for outer flight views!
      if (detail === "near" && isInnerNaniteCoreOwned(bx, bz)) continue;
      if (detail === "hlod" && Math.abs(bx) < 320 && Math.abs(bz) < 320) continue;

      // Respect arterial 256 m avenue grid & rail viaduct clearance
      if (Math.abs(((bx + 3840) % 256) - 128) > 114 || Math.abs(((bz + 3840) % 256) - 128) > 114) continue;
      const latRail = Math.abs((bx - 182) * -0.8146 + (bz - 56) * 0.58);
      if (latRail < 22) continue;

      let w: number;
      let d: number;
      let h: number;
      if (district === "midtown_fin") {
        const hubDist = Math.min(
          Math.hypot(bx - 700, bz - 1450),
          Math.hypot(bx + 1450, bz - 1100),
          Math.hypot(bx + 2100, bz - 1850),
        );
        const tallCluster = hubDist < 850;
        w = rng.range(22, tallCluster ? 44 : 34);
        d = rng.range(20, tallCluster ? 38 : 32);
        h = tallCluster
          ? (rng.next() < 0.38 ? rng.range(82, 178) : rng.range(34, 78))
          : rng.range(22, 68);
      } else if (district === "aoyama_core") {
        w = rng.range(16, 28);
        d = rng.range(15, 26);
        h = rng.range(14, 38);
      } else if (district === "rail_viaduct") {
        w = rng.range(18, 32);
        d = rng.range(14, 24);
        h = rng.range(15, 44);
      } else {
        // shitamachi
        w = rng.range(12, 24);
        d = rng.range(11, 21);
        h = rng.next() < 0.62 ? rng.range(7.5, 13.5) : rng.range(14, 24);
      }

      if (detail === "hlod") {
        w *= 1.38;
        d *= 1.38;
      } else {
        w *= 1.12;
        d *= 1.12;
      }

      addArticulatedDistrictBuilding(pb, district, bx, bz, w, d, h, -0.22, rng, detail);
    }
  }

  // Ensure every mainland cell has at least an arterial ground/plaza anchor if all lots were road/corridor
  if (!hasAnyWater && pb.buckets[WP_MAT_ARCH].idx.length === 0 && pb.buckets[WP_MAT_WATER].idx.length === 0) {
    const mx = 0.5 * (x0 + x1);
    const mz = 0.5 * (z0 + z1);
    pb.box(WP_MAT_ARCH, mx - 8, -0.45, mz - 8, mx + 8, -0.21, mz + 8, 0x303238);
  }
}

export function bakeWorldPartitionToDisk(rootDir: string): WorldPartitionManifest {
  const t0 = performance.now();
  const clustersDir = join(rootDir, "clusters");
  mkdirSync(clustersDir, { recursive: true });

  const chunks: Buffer[] = [];
  let byteCursor = 0;

  const cells: WpPageEntry[] = [];
  const districtCounts: Record<TokyoDistrictId, number> = {
    aoyama_core: 0,
    shitamachi: 0,
    rail_viaduct: 0,
    midtown_fin: 0,
    tokyo_bay: 0,
  };

  let nearTris = 0;
  for (let cz = 0; cz < WP_GRID_DIM; cz++) {
    for (let cx = 0; cx < WP_GRID_DIM; cx++) {
      const id = cz * WP_GRID_DIM + cx;
      const x0 = WORLD_MIN + cx * WP_CELL_SIZE;
      const z0 = WORLD_MIN + cz * WP_CELL_SIZE;
      const x1 = x0 + WP_CELL_SIZE;
      const z1 = z0 + WP_CELL_SIZE;
      const district = classifyWorldCellDistrict(cx, cz);
      districtCounts[district]++;

      const pb = new CompactPageBuilder();
      populateRegionGeometry(pb, x0, x1, z0, z1, district, 20260700 + id * 97, "near");
      const enc = pb.encode([x0, -1.5, z0], [x1, 24, z1]);

      const vtTheme =
        district === "aoyama_core"
          ? 0
          : district === "shitamachi"
            ? 1
            : district === "rail_viaduct"
              ? 2
              : district === "midtown_fin"
                ? 3
                : 4;

      cells.push({
        id,
        cx,
        cz,
        district,
        aabbMin: [+enc.aabbMin[0].toFixed(2), +enc.aabbMin[1].toFixed(2), +enc.aabbMin[2].toFixed(2)],
        aabbMax: [+enc.aabbMax[0].toFixed(2), +enc.aabbMax[1].toFixed(2), +enc.aabbMax[2].toFixed(2)],
        byteOffset: byteCursor,
        byteLength: enc.buf.byteLength,
        vertexCount: enc.vertexCount,
        triangleCount: enc.triangleCount,
        vtSeed: (cx * 73856093) ^ (cz * 19349663) ^ 0x5f3759df,
        vtTheme,
      });
      chunks.push(enc.buf);
      byteCursor += enc.buf.byteLength;
      nearTris += enc.triangleCount;
    }
  }

  const hlods: WpHlodEntry[] = [];
  let hlodTris = 0;
  for (let sz = 0; sz < WP_HLOD_DIM; sz++) {
    for (let sx = 0; sx < WP_HLOD_DIM; sx++) {
      const id = sz * WP_HLOD_DIM + sx;
      const x0 = WORLD_MIN + sx * WP_HLOD_SIZE;
      const z0 = WORLD_MIN + sz * WP_HLOD_SIZE;
      const x1 = x0 + WP_HLOD_SIZE;
      const z1 = z0 + WP_HLOD_SIZE;
      const c00 = (sz * 2) * WP_GRID_DIM + (sx * 2);
      const c10 = (sz * 2) * WP_GRID_DIM + (sx * 2 + 1);
      const c01 = (sz * 2 + 1) * WP_GRID_DIM + (sx * 2);
      const c11 = (sz * 2 + 1) * WP_GRID_DIM + (sx * 2 + 1);
      const district = cells[c00].district;

      const pb = new CompactPageBuilder();
      populateRegionGeometry(pb, x0, x1, z0, z1, district, 20269900 + id * 131, "hlod");
      const enc = pb.encode([x0, -1.5, z0], [x1, 30, z1]);

      hlods.push({
        id,
        sx,
        sz,
        district,
        childCells: [c00, c10, c01, c11],
        aabbMin: [+enc.aabbMin[0].toFixed(2), +enc.aabbMin[1].toFixed(2), +enc.aabbMin[2].toFixed(2)],
        aabbMax: [+enc.aabbMax[0].toFixed(2), +enc.aabbMax[1].toFixed(2), +enc.aabbMax[2].toFixed(2)],
        byteOffset: byteCursor,
        byteLength: enc.buf.byteLength,
        vertexCount: enc.vertexCount,
        triangleCount: enc.triangleCount,
      });
      chunks.push(enc.buf);
      byteCursor += enc.buf.byteLength;
      hlodTris += enc.triangleCount;
    }
  }

  const binPath = join(clustersDir, "world-partition.bin");
  const jsonPath = join(clustersDir, "world-partition.json");
  writeFileSync(binPath, Buffer.concat(chunks));

  const manifest: WorldPartitionManifest = {
    version: 1,
    worldMin: [WORLD_MIN, WORLD_MIN],
    worldMax: [WORLD_MAX, WORLD_MAX],
    worldSpanM: [WORLD_SPAN, WORLD_SPAN],
    worldAreaKm2: WORLD_AREA_KM2,
    cellSizeM: WP_CELL_SIZE,
    gridDim: WP_GRID_DIM,
    totalCells: WP_TOTAL_CELLS,
    hlodSizeM: WP_HLOD_SIZE,
    hlodDim: WP_HLOD_DIM,
    totalHlods: WP_TOTAL_HLODS,
    nearEnterM: WP_NEAR_ENTER_M,
    nearExitM: WP_NEAR_EXIT_M,
    hlodMaxM: WP_HLOD_MAX_M,
    districtCounts,
    binFile: "clusters/world-partition.bin",
    totalBinBytes: byteCursor,
    cells,
    hlods,
  };
  writeFileSync(jsonPath, JSON.stringify(manifest));

  const mb = byteCursor / (1024 * 1024);
  if (mb >= 30.0) {
    throw new Error(`world-partition.bin exceeded 30 MB disk budget (${mb.toFixed(2)} MB)`);
  }
  console.log(
    `[WorldPartition Baker] Compiled ${WORLD_AREA_KM2.toFixed(2)} km² (${WP_TOTAL_CELLS} 256m cells, ${nearTris.toLocaleString()} Near tris + ` +
      `${WP_TOTAL_HLODS} 512m Auto-HLOD supercells, ${hlodTris.toLocaleString()} HLOD tris) -> ${mb.toFixed(2)} MB in ${(performance.now() - t0).toFixed(0)} ms`,
  );
  return manifest;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = resolve(import.meta.dirname, "..");
  bakeWorldPartitionToDisk(root);
}
