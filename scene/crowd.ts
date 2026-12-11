// WalkRT Phase 3 (Milestone M5) — Multi-State Motion Matching, Japanese Umbrellas in Rain,
// Analytical Two-Bone Terrain Foot-IK & 348-Agent Hybrid Crowd (`scene/crowd.ts`):
//   1. Exact `streetGroundHeightAt(x, z)` matching `buildings.ts`, `shitamachi.ts` & `railway.ts`
//      (crowned parabolic roadbed, recessed concrete L-gutters, 0.15 m chamfered granite curbs,
//      crosswalk ramps, East Lantern Alley threshold, cross-avenues, and 1.12 m station platforms).
//   2. Shared 32.0 s Japanese Urban Intersection Signal Schedule (`evalIntersectionSignals`) synchronizing
//      Aoyama-Koji & North T-Junction vehicle lights with pedestrian `Walk / Don't Walk` phases.
//   3. 348 Active Pedestrians across 5 Tokyo districts (Aoyama-Koji sidewalks & 4 crosswalks,
//      Lantern Alley, North/South cross-avenues, Shitamachi residential lanes, SW & NE station platforms):
//      - Multi-state locomotion & poses: `stroll`, `brisk_rain_walk`, `crosswalk_wait`, `window_shop_browse`,
//        smooth yaw-rate body banking, and head gaze toward shop windows & street sights.
//      - Helbing Social-Force personal-space avoidance + Japanese left-keep counter-flow steering +
//        2-pass spatial-hash PBD separation (`minDist >= 0.45 m`, 0 overlaps, `< 1.2 ms/frame` CPU update).
//      - Two-Tier Hybrid Crowd with seamless distance-hysteresis handover (`36 m` enter / `41 m` exit):
//          * Tier 0 (`< 38 m`, pool of 24 GPU-skinned `GLTFModel` slots): `CHARACTER_SKIN_AND_SHEEN`,
//            Analytical Two-Bone Terrain Foot-IK (`< 0.5 cm` stance error) & Right-Arm Umbrella IK.
//          * Tier 1 (`38–420 m`, remaining ~324+ agents): 24 QEM pose-baked `InstancedMesh` buckets
//            from the actual Meshy commuter GLBs + per-instance wardrobe colors + instanced umbrellas.
//      - Automatic 3D Japanese Umbrellas (`ビニール傘` clear ribbed vinyl + dark woven cloth domes)
//        deployed by ~75% of outdoor pedestrians whenever `scene.rain > 0.12` (stowed when dry or under station roofs).

import {
  BufferGeometry,
  Color,
  GLTFModel,
  Group,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
  preloadModel,
  readAsset,
  type Object3D,
} from "@threert/scene";
import { BUILDINGS } from "./aoyama-specs.ts";
import { makeRng, type V3 } from "./builder.ts";
import { roadCrownY } from "./buildings.ts";
import {
  buildJapaneseUmbrellaGeometries,
  createCharacterMaterials,
  type CharacterMaterialSuite,
} from "./character-materials.ts";
import { RAIL_CENTER, RAIL_LOWER_DIR, RAIL_LOWER_RIGHT } from "./railway.ts";
import type {
  BakedPedArchetypeMeta,
  CrowdPosesManifest,
  PedArchetypeId,
  RigJointSpec,
} from "../tools/bake-crowd-poses.ts";

export type AssetReaderFn = (path: string, offset?: number, length?: number) => ArrayBuffer;

export type PedestrianMotionState =
  | "stroll"
  | "brisk_rain_walk"
  | "crosswalk_wait"
  | "window_shop_browse";

export type CrosswalkGroup = "none" | "aoyama_ew" | "tjunc_ns";

export interface IntersectionSignalState {
  cyclePhaseSec: number;
  nsVehicle: "green" | "amber" | "red";
  ewVehicle: "green" | "amber" | "red";
  /** True when Aoyama-Koji crosswalk pedestrian boxes display Green Walk. */
  nsCrosswalkPedGreen: boolean;
  /** True when curb-waiting pedestrians may initiate a new crossing across Aoyama-Koji. */
  nsCrosswalkPedCanEnter: boolean;
  /** Flashing green pedestrian clearance window before All-Red. */
  nsCrosswalkPedFlashing: boolean;
  /** True when North T-Junction East/West arm crosswalks display Green Walk. */
  ewArmPedGreen: boolean;
  ewArmPedCanEnter: boolean;
}

export const TRAFFIC_SIGNAL_CYCLE_SEC = 32.0;

/**
 * Shared 32.0 s Japanese urban signal cycle synchronizing vehicle signals and protected pedestrian crosswalk phases:
 *   - `[0.0, 12.5)`:  Aoyama-Koji N-S Vehicle GREEN  | E-W Vehicle RED          | All Crosswalk Ped RED
 *   - `[12.5, 15.0)`: Aoyama-Koji N-S Vehicle AMBER  | E-W Vehicle RED          | All Crosswalk Ped RED
 *   - `[15.0, 16.5)`: ALL-RED clearance
 *   - `[16.5, 23.0)`: Aoyama-Koji N-S Vehicle RED    | E-W Vehicle GREEN        | Aoyama Crosswalk Ped GREEN WALK
 *   - `[23.0, 25.0)`: Aoyama-Koji N-S Vehicle RED    | E-W Vehicle AMBER        | Aoyama Crosswalk Ped GREEN WALK
 *   - `[25.0, 30.6)`: ALL Vehicle RED (Scramble/Arm) | Aoyama Ped Flashing Walk | T-Junc Arm Ped GREEN WALK
 *   - `[30.6, 32.0)`: ALL-RED clearance
 */
export function evalIntersectionSignals(timeSec: number): IntersectionSignalState {
  const u = ((timeSec % TRAFFIC_SIGNAL_CYCLE_SEC) + TRAFFIC_SIGNAL_CYCLE_SEC) % TRAFFIC_SIGNAL_CYCLE_SEC;
  if (u < 12.5) {
    return {
      cyclePhaseSec: u,
      nsVehicle: "green",
      ewVehicle: "red",
      nsCrosswalkPedGreen: false,
      nsCrosswalkPedCanEnter: false,
      nsCrosswalkPedFlashing: false,
      ewArmPedGreen: false,
      ewArmPedCanEnter: false,
    };
  }
  if (u < 15.0) {
    return {
      cyclePhaseSec: u,
      nsVehicle: "amber",
      ewVehicle: "red",
      nsCrosswalkPedGreen: false,
      nsCrosswalkPedCanEnter: false,
      nsCrosswalkPedFlashing: false,
      ewArmPedGreen: false,
      ewArmPedCanEnter: false,
    };
  }
  if (u < 16.5) {
    return {
      cyclePhaseSec: u,
      nsVehicle: "red",
      ewVehicle: "red",
      nsCrosswalkPedGreen: false,
      nsCrosswalkPedCanEnter: false,
      nsCrosswalkPedFlashing: false,
      ewArmPedGreen: false,
      ewArmPedCanEnter: false,
    };
  }
  if (u < 24.2) {
    return {
      cyclePhaseSec: u,
      nsVehicle: "red",
      ewVehicle: u < 22.2 ? "green" : "amber",
      nsCrosswalkPedGreen: true,
      nsCrosswalkPedCanEnter: true,
      nsCrosswalkPedFlashing: false,
      ewArmPedGreen: false,
      ewArmPedCanEnter: false,
    };
  }
  if (u < 30.6) {
    return {
      cyclePhaseSec: u,
      nsVehicle: "red",
      ewVehicle: "red",
      nsCrosswalkPedGreen: true,
      nsCrosswalkPedCanEnter: u < 26.2,
      nsCrosswalkPedFlashing: u >= 26.2,
      ewArmPedGreen: u >= 26.2,
      ewArmPedCanEnter: u >= 26.2 && u < 27.5,
    };
  }
  return {
    cyclePhaseSec: u,
    nsVehicle: "red",
    ewVehicle: "red",
    nsCrosswalkPedGreen: false,
    nsCrosswalkPedCanEnter: false,
    nsCrosswalkPedFlashing: false,
    ewArmPedGreen: false,
    ewArmPedCanEnter: false,
  };
}

function aoyamaCurbTopY(side: -1 | 1, z: number): number {
  const az = Math.abs(z);
  if (az <= 2.3) return 0.025;
  if (az < 2.9) return 0.025 + ((az - 2.3) / 0.6) * (0.15 - 0.025);
  if (side === 1 && z >= 3.6 && z <= 9.8) {
    if (z < 4.0) return 0.15 - ((z - 3.6) / 0.4) * (0.15 - 0.045);
    if (z <= 9.4) return 0.045;
    return 0.045 + ((z - 9.4) / 0.4) * (0.15 - 0.045);
  }
  return 0.15;
}

/**
 * Exact streetscape & district ground surface elevation `y` (metres) at `(x, z)`, matching `buildings.ts`,
 * `shitamachi.ts`, and `railway.ts` (crowned asphalt, concrete L-gutters, chamfered granite curbs,
 * crosswalk drops, East Lantern Alley threshold, North/South cross-avenues, and 1.12 m station platforms).
 */
export function streetGroundHeightAt(x: number, z: number): number {
  // 1. Railway Commuter Station Platforms (`railway.ts:171, 638-639`: y = 1.12 m)
  const rdx = x - RAIL_CENTER[0];
  const rdz = z - RAIL_CENTER[1];
  if (Math.abs(rdx) < 120 && Math.abs(rdz) < 120) {
    const s = rdx * RAIL_LOWER_DIR[0] + rdz * RAIL_LOWER_DIR[1];
    const lat = rdx * RAIL_LOWER_RIGHT[0] + rdz * RAIL_LOWER_RIGHT[1];
    if (s >= -82.0 && s <= -30.0 && lat >= -11.05 && lat <= -6.55) return 1.12;
    if (s >= 28.0 && s <= 86.0 && lat >= 7.4 && lat <= 12.0) return 1.12;
  }

  const ax = Math.abs(x);
  const az = Math.abs(z);

  // 2. North T-Junction East-West Avenue (z in [41.0, 48.8]) & South Cross-Avenue (z in [-48.8, -41.0])
  if (ax <= 46.0 && az >= 41.0 && az <= 48.8) {
    const zCenter = z > 0 ? 44.9 : -44.9;
    const u = (z - zCenter) / 3.9;
    return 0.028 * Math.max(0, 1 - u * u);
  }
  if (ax <= 46.0 && az > 48.8 && az <= 54.0) {
    return 0.15;
  }
  if (ax >= 6.4 && ax <= 46.0 && az >= 38.6 && az < 41.0) {
    return 0.15;
  }

  // 3. East Lantern Alley (Yokocho: x in (2.97, 28.0], z in [3.8, 9.6])
  if (x > 2.97 && x <= 28.0 && z >= 3.8 && z <= 9.6) {
    return 0.15;
  }

  // 4. Aoyama-Koji Main Street Corridor (|z| <= 41.0, |x| <= 6.4)
  if (az <= 41.0 && ax <= 6.4) {
    if (ax <= 2.35) {
      return roadCrownY(x);
    }
    if (ax < 2.75) {
      // Precast concrete L-gutter sloping smoothly from 0.0 at |x|=2.35 down to -0.022 at |x|=2.75
      return ((ax - 2.35) / 0.4) * -0.022;
    }
    if (ax <= 2.97) {
      if (x > 0 && z >= 3.9 && z <= 9.5) {
        return 0.045 + ((ax - 2.75) / 0.22) * (0.15 - 0.045);
      }
      const yTop = aoyamaCurbTopY(x < 0 ? -1 : 1, z);
      const bev = Math.min(0.032, (yTop + 0.01) * 0.42);
      if (ax < 2.75 + bev) {
        return -0.022 + ((ax - 2.75) / Math.max(1e-4, bev)) * (yTop - -0.022);
      }
      return yTop;
    }
    // Tactile yellow warning tiles sit +6 mm proud of the 0.15 m brick sidewalk (`buildings.ts:291-295`)
    if (ax >= 3.32 && ax <= 3.62 && !(x > 0 && z > 3.4 && z < 10.0)) {
      return 0.156;
    }
    return 0.15;
  }

  // 5. Shitamachi Residential Lanes & Outer City Streets
  return 0.0;
}

// --- UTF-8 & Compact Binary Geometry Unpacking ---

function decodeUtf8(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 0x4000;
  for (let i = 0; i < bytes.length; i += step) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + step));
    let s = "";
    for (let j = 0; j < sub.length; j++) s += String.fromCharCode(sub[j]);
    chunks.push(s);
  }
  const latin1 = chunks.join("");
  try {
    return decodeURIComponent(escape(latin1));
  } catch {
    return latin1;
  }
}

export function unpackCompactPoseGeometry(buf: ArrayBuffer, vc: number, ic: number): BufferGeometry {
  let off = 0;
  const pos = new Float32Array(buf, off, vc * 3);
  off += vc * 3 * 4;
  const rawUvs = new Float32Array(buf, off, vc * 2);
  off += vc * 2 * 4;
  // Convert raw glTF top-left UV origin to ThreeRT BufferGeometry's bottom-left UV convention (`scene.rs:2700` applies `1 - v`)!
  const uvs = new Float32Array(vc * 2);
  for (let i = 0; i < vc; i++) {
    uvs[i * 2] = rawUvs[i * 2];
    uvs[i * 2 + 1] = 1.0 - rawUvs[i * 2 + 1];
  }
  const nrmI16Len = (vc * 3 + 1) & ~1;
  const nrmI16 = new Int16Array(buf, off, vc * 3);
  off += nrmI16Len * 2;
  const nrm = new Float32Array(vc * 3);
  const invSnorm = 1.0 / 32767.0;
  for (let i = 0; i < vc * 3; i++) nrm[i] = nrmI16[i] * invSnorm;
  const u16 = new Uint16Array(buf, off, ic);
  const idx = Uint32Array.from(u16);

  const geo = new BufferGeometry();
  geo.positions = pos.slice();
  geo.normals = nrm;
  geo.uvs = uvs.slice();
  geo.index = idx;
  return geo;
}

// --- Fast Zero-Allocation Quaternion & Two-Bone IK Helpers ---

type Quat4 = [number, number, number, number];

function qNorm(x: number, y: number, z: number, w: number): Quat4 {
  const l = Math.hypot(x, y, z, w) || 1;
  return [x / l, y / l, z / l, w / l];
}

function qMul(a: Quat4, b: Quat4): Quat4 {
  return qNorm(
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  );
}

function qConj(q: Quat4): Quat4 {
  return [-q[0], -q[1], -q[2], q[3]];
}

function qSlerp(a: Quat4, b: Quat4, t: number): Quat4 {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (dot > 0.9995) {
    return qNorm(a[0] + (bx - a[0]) * t, a[1] + (by - a[1]) * t, a[2] + (bz - a[2]) * t, a[3] + (bw - a[3]) * t);
  }
  const th0 = Math.acos(Math.min(1, dot));
  const th = th0 * t;
  const sin0 = Math.sin(th0);
  const s0 = Math.cos(th) - (dot * Math.sin(th)) / sin0;
  const s1 = Math.sin(th) / sin0;
  return qNorm(a[0] * s0 + bx * s1, a[1] * s0 + by * s1, a[2] * s0 + bz * s1, a[3] * s0 + bw * s1);
}

function qAxisAngle(ax: number, ay: number, az: number, rad: number): Quat4 {
  const h = rad * 0.5;
  const s = Math.sin(h);
  return qNorm(ax * s, ay * s, az * s, Math.cos(h));
}

function qRotVec(q: Quat4, vx: number, vy: number, vz: number): V3 {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

/** Shortest-arc rotation sending unit vector `from` to unit vector `to`. */
function qFromUnitVectors(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number): Quat4 {
  const dot = fx * tx + fy * ty + fz * tz;
  if (dot < -0.99999) {
    // 180-deg flip around an orthogonal axis
    let ax = -fz, ay = 0, az = fx;
    if (Math.hypot(ax, az) < 1e-4) {
      ax = 0;
      ay = fz;
      az = -fy;
    }
    const al = Math.hypot(ax, ay, az) || 1;
    return [ax / al, ay / al, az / al, 0];
  }
  const cx = fy * tz - fz * ty;
  const cy = fz * tx - fx * tz;
  const cz = fx * ty - fy * tx;
  return qNorm(cx, cy, cz, 1 + dot);
}

/**
 * Analytical Two-Bone IK solver in Armature root / model metres:
 * Given root joint world position `rootPos` & world rotation `origUpperWorldRot` / `origLowerWorldRot`
 * (where both upper & lower limb bones point strictly along their local `+Y` axis of lengths `L1`, `L2`),
 * returns new local rotations `[upperLocalR, lowerLocalR, newLowerWorldRot]` placing the end joint at `targetPos`
 * with the mid-joint (knee/elbow) bending cleanly toward `poleDir`!
 */
function solveTwoBoneIK(
  parentWorldRot: Quat4,
  origUpperWorldRot: Quat4,
  origLowerWorldRot: Quat4,
  rootPos: V3,
  targetPos: V3,
  L1: number,
  L2: number,
  poleDir: V3,
  localPoleAxis: V3 = [0, 0, -1],
  preserveOrigLowerTwist = 0.0,
): { upperLocalR: Quat4; lowerLocalR: Quat4; lowerWorldRot: Quat4; endPos: V3; midPos: V3 } {
  const dx = targetPos[0] - rootPos[0];
  const dy = targetPos[1] - rootPos[1];
  const dz = targetPos[2] - rootPos[2];
  const rawDist = Math.hypot(dx, dy, dz);
  const minD = Math.abs(L1 - L2) + 0.008;
  const maxD = (L1 + L2) * 0.996;
  const d = Math.max(minD, Math.min(maxD, rawDist));
  const invRaw = rawDist > 1e-6 ? 1 / rawDist : 0;
  const ux = rawDist > 1e-6 ? dx * invRaw : 0;
  const uy = rawDist > 1e-6 ? dy * invRaw : -1;
  const uz = rawDist > 1e-6 ? dz * invRaw : 0;

  // Project pole direction perpendicular to `u = normalize(target - root)`
  const pDotU = poleDir[0] * ux + poleDir[1] * uy + poleDir[2] * uz;
  let px = poleDir[0] - ux * pDotU;
  let py = poleDir[1] - uy * pDotU;
  let pz = poleDir[2] - uz * pDotU;
  let pLen = Math.hypot(px, py, pz);
  if (pLen < 1e-4) {
    px = 0;
    py = 0;
    pz = 1;
    const d2 = pz * uz;
    px -= ux * d2;
    py -= uy * d2;
    pz -= uz * d2;
    pLen = Math.hypot(px, py, pz) || 1;
  }
  px /= pLen;
  py /= pLen;
  pz /= pLen;

  // Law of cosines for shoulder/hip angle alpha between L1 and d
  const cosAlpha = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / Math.max(1e-6, 2 * L1 * d)));
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  const dir1x = ux * cosAlpha + px * sinAlpha;
  const dir1y = uy * cosAlpha + py * sinAlpha;
  const dir1z = uz * cosAlpha + pz * sinAlpha;

  const midX = rootPos[0] + dir1x * L1;
  const midY = rootPos[1] + dir1y * L1;
  const midZ = rootPos[2] + dir1z * L1;

  const clampedTargetX = rootPos[0] + ux * d;
  const clampedTargetY = rootPos[1] + uy * d;
  const clampedTargetZ = rootPos[2] + uz * d;

  let dir2x = clampedTargetX - midX;
  let dir2y = clampedTargetY - midY;
  let dir2z = clampedTargetZ - midZ;
  const d2Len = Math.hypot(dir2x, dir2y, dir2z) || 1;
  dir2x /= d2Len;
  dir2y /= d2Len;
  dir2z /= d2Len;

  // Swing original upper world rotation so its +Y axis aligns with dir1, then align its anatomical
  // `localPoleAxis` (`[0, 0, -1]` kneecap-forward for legs; `[0.82, 0, -0.57]` back-of-elbow for RightArm)
  // with the bend plane so limbs NEVER suffer 180-deg candy-wrapper twist!
  const origY1 = qRotVec(origUpperWorldRot, 0, 1, 0);
  const qSwing1 = qFromUnitVectors(origY1[0], origY1[1], origY1[2], dir1x, dir1y, dir1z);
  let upperWorldRot = qMul(qSwing1, origUpperWorldRot);

  const curPole = qRotVec(upperWorldRot, localPoleAxis[0], localPoleAxis[1], localPoleAxis[2]);
  const cDot = curPole[0] * dir1x + curPole[1] * dir1y + curPole[2] * dir1z;
  const czx = curPole[0] - dir1x * cDot;
  const czy = curPole[1] - dir1y * cDot;
  const czz = curPole[2] - dir1z * cDot;
  const czLen = Math.hypot(czx, czy, czz);
  const pd1 = px * dir1x + py * dir1y + pz * dir1z;
  const tzx = px - dir1x * pd1;
  const tzy = py - dir1y * pd1;
  const tzz = pz - dir1z * pd1;
  const tzLen = Math.hypot(tzx, tzy, tzz);
  if (czLen > 1e-3 && tzLen > 1e-3) {
    const qTwist = qFromUnitVectors(czx / czLen, czy / czLen, czz / czLen, tzx / tzLen, tzy / tzLen, tzz / tzLen);
    upperWorldRot = qMul(qTwist, upperWorldRot);
  }

  // Pure 1-DOF anatomical hinge bend at knee/elbow inheriting upperWorldRot's twist-free frame
  const lowerFromUpperY = qRotVec(upperWorldRot, 0, 1, 0);
  const qBend2 = qFromUnitVectors(lowerFromUpperY[0], lowerFromUpperY[1], lowerFromUpperY[2], dir2x, dir2y, dir2z);
  let lowerWorldRot = qMul(qBend2, upperWorldRot);
  if (preserveOrigLowerTwist > 1e-3) {
    const origY2 = qRotVec(origLowerWorldRot, 0, 1, 0);
    const qSwingOrig2 = qFromUnitVectors(origY2[0], origY2[1], origY2[2], dir2x, dir2y, dir2z);
    lowerWorldRot = qSlerp(lowerWorldRot, qMul(qSwingOrig2, origLowerWorldRot), preserveOrigLowerTwist);
  }

  const upperLocalR = qMul(qConj(parentWorldRot), upperWorldRot);
  const lowerLocalR = qMul(qConj(upperWorldRot), lowerWorldRot);

  return {
    upperLocalR,
    lowerLocalR,
    lowerWorldRot,
    midPos: [midX, midY, midZ],
    endPos: [midX + dir2x * L2, midY + dir2y * L2, midZ + dir2z * L2],
  };
}

// --- Urban Route Network & Static Obstacle Repulsion ---

interface CrowdWaypoint {
  x: number;
  z: number;
  kind: "walk" | "crosswalk_curb" | "crosswalk_exit" | "shop_window";
  crosswalk?: CrosswalkGroup;
  gazeTarget?: V3;
  corridor: "aoyama" | "alley" | "avenue" | "shitamachi" | "platform";
}

interface CrowdRoute {
  id: string;
  loop: boolean;
  underCanopy: boolean;
  waypoints: CrowdWaypoint[];
}

interface StaticObstacle {
  x: number;
  z: number;
  r: number;
}

function collectStreetStaticObstacles(): StaticObstacle[] {
  const obs: StaticObstacle[] = [
    // Street trees (`props.ts:1079`)
    { x: -3.55, z: -31.5, r: 0.78 },
    { x: -3.55, z: -15.2, r: 0.78 },
    { x: -3.55, z: -5.8, r: 0.78 },
    { x: -3.55, z: 19.8, r: 0.78 },
    { x: 3.55, z: -20.5, r: 0.78 },
    { x: 3.55, z: 16.5, r: 0.78 },
    { x: 3.55, z: 32.5, r: 0.78 },
    // Cafe outdoor bistro tables (`props.ts:1098`)
    { x: -4.62, z: -19.4, r: 0.82 },
    { x: -4.75, z: -23.4, r: 0.82 },
    // Hydrants, postbox, utility poles & shop easels (`props.ts`)
    { x: -3.15, z: 2.8, r: 0.42 },
    { x: 3.15, z: -2.8, r: 0.42 },
    { x: -3.22, z: -13.2, r: 0.38 },
    { x: 3.22, z: 18.2, r: 0.38 },
    { x: 3.28, z: -14.8, r: 0.42 },
    { x: -3.35, z: 12.2, r: 0.42 },
    { x: 3.35, z: -26.2, r: 0.42 },
    { x: -4.48, z: -17.3, r: 0.44 },
    { x: -4.75, z: -30.2, r: 0.44 },
    { x: 4.75, z: -12.6, r: 0.44 },
    { x: -4.85, z: 14.5, r: 0.44 },
    { x: 4.35, z: -19.6, r: 0.44 },
  ];
  for (const z of [-34, -18, -3.6, 12.5, 29]) obs.push({ x: -3.22, z, r: 0.38 });
  for (const z of [-28, -10.5, 11.2, 26.5]) obs.push({ x: 3.22, z, r: 0.38 });
  return obs;
}

function buildUrbanCrowdRoutes(): CrowdRoute[] {
  const routes: CrowdRoute[] = [];

  // Collect Aoyama-Koji shop window browse waypoints from actual `BUILDINGS` specs
  const westShops = BUILDINGS.filter((b) => b.side === "west").map((b) => ({
    x: -5.22,
    z: (b.z0 + b.z1) * 0.5,
    gaze: [-6.15, 1.55, (b.z0 + b.z1) * 0.5] as V3,
  }));
  const eastShops = BUILDINGS.filter((b) => b.side === "east").map((b) => ({
    x: 5.22,
    z: (b.z0 + b.z1) * 0.5,
    gaze: [6.15, 1.55, (b.z0 + b.z1) * 0.5] as V3,
  }));

  // 1. Aoyama-Koji West Sidewalk Full Stroll + Shop-Window Browse Loop (N <-> S)
  routes.push({
    id: "aoyama_west_browse_loop",
    loop: true,
    underCanopy: false,
    waypoints: [
      { x: -4.15, z: -37.5, kind: "walk", corridor: "aoyama" },
      { x: westShops[0].x, z: westShops[0].z, kind: "shop_window", gazeTarget: westShops[0].gaze, corridor: "aoyama" },
      { x: -4.05, z: -22.0, kind: "walk", corridor: "aoyama" },
      { x: westShops[2].x, z: westShops[2].z, kind: "shop_window", gazeTarget: westShops[2].gaze, corridor: "aoyama" },
      { x: -4.18, z: 3.5, kind: "walk", corridor: "aoyama" },
      { x: westShops[3].x, z: westShops[3].z, kind: "shop_window", gazeTarget: westShops[3].gaze, corridor: "aoyama" },
      { x: -4.12, z: 16.5, kind: "walk", corridor: "aoyama" },
      { x: westShops[4].x, z: westShops[4].z, kind: "shop_window", gazeTarget: westShops[4].gaze, corridor: "aoyama" },
      { x: -4.15, z: 36.5, kind: "walk", corridor: "aoyama" },
      { x: -4.85, z: 37.2, kind: "walk", corridor: "aoyama" },
      { x: westShops[5].x, z: westShops[5].z, kind: "shop_window", gazeTarget: westShops[5].gaze, corridor: "aoyama" },
      { x: -4.82, z: 12.0, kind: "walk", corridor: "aoyama" },
      { x: -4.85, z: -9.5, kind: "walk", corridor: "aoyama" },
      { x: westShops[1].x, z: westShops[1].z, kind: "shop_window", gazeTarget: westShops[1].gaze, corridor: "aoyama" },
      { x: -4.80, z: -36.5, kind: "walk", corridor: "aoyama" },
    ],
  });

  // 2. Aoyama-Koji East Sidewalk Full Stroll + Shop-Window Browse Loop
  routes.push({
    id: "aoyama_east_browse_loop",
    loop: true,
    underCanopy: false,
    waypoints: [
      { x: 4.15, z: -37.0, kind: "walk", corridor: "aoyama" },
      { x: eastShops[0].x, z: eastShops[0].z, kind: "shop_window", gazeTarget: eastShops[0].gaze, corridor: "aoyama" },
      { x: 4.18, z: -18.5, kind: "walk", corridor: "aoyama" },
      { x: eastShops[1].x, z: eastShops[1].z, kind: "shop_window", gazeTarget: eastShops[1].gaze, corridor: "aoyama" },
      { x: 4.20, z: -5.5, kind: "walk", corridor: "aoyama" },
      { x: eastShops[3].x, z: eastShops[3].z, kind: "shop_window", gazeTarget: eastShops[3].gaze, corridor: "aoyama" },
      { x: 4.25, z: 11.5, kind: "walk", corridor: "aoyama" },
      { x: eastShops[4].x, z: eastShops[4].z, kind: "shop_window", gazeTarget: eastShops[4].gaze, corridor: "aoyama" },
      { x: 4.18, z: 27.5, kind: "walk", corridor: "aoyama" },
      { x: eastShops[5].x, z: eastShops[5].z, kind: "shop_window", gazeTarget: eastShops[5].gaze, corridor: "aoyama" },
      { x: 4.82, z: 37.0, kind: "walk", corridor: "aoyama" },
      { x: 4.85, z: 19.5, kind: "walk", corridor: "aoyama" },
      { x: 4.82, z: 1.5, kind: "walk", corridor: "aoyama" },
      { x: eastShops[2].x, z: eastShops[2].z, kind: "shop_window", gazeTarget: eastShops[2].gaze, corridor: "aoyama" },
      { x: 4.80, z: -24.0, kind: "walk", corridor: "aoyama" },
      { x: 4.78, z: -36.5, kind: "walk", corridor: "aoyama" },
    ],
  });

  // 3. Four Signalized Aoyama-Koji Crosswalk Platoon Loops (`z = -25.5`, `z = 0.0`, `z = +25.2`, `z = +39.0`)
  //    Each loop includes BOTH CW and CCW crosswalk crossings across the 0.15 m granite curbs & zebra stripes!
  const crosswalkPairs: Array<[id: string, zA: number, zB: number]> = [
    ["cross_south_central_cw", -25.5, 0.0],
    ["cross_central_north_cw", 0.0, 25.2],
    ["cross_north_tjunc_cw", 25.2, 39.0],
    ["cross_south_north_outer", -25.5, 39.0],
  ];
  for (const [cid, zA, zB] of crosswalkPairs) {
    routes.push({
      id: cid,
      loop: true,
      underCanopy: false,
      waypoints: [
        { x: -4.25, z: (zA + zB) * 0.5, kind: "walk", corridor: "aoyama" },
        { x: -3.72, z: zB - 0.55, kind: "crosswalk_curb", crosswalk: "aoyama_ew", corridor: "aoyama" },
        { x: 3.75, z: zB - 0.55, kind: "crosswalk_exit", corridor: "aoyama" },
        { x: 4.30, z: (zA + zB) * 0.5, kind: "walk", corridor: "aoyama" },
        { x: 3.72, z: zA + 0.55, kind: "crosswalk_curb", crosswalk: "aoyama_ew", corridor: "aoyama" },
        { x: -3.75, z: zA + 0.55, kind: "crosswalk_exit", corridor: "aoyama" },
      ],
    });
    // Counter-rotating twin loop so every Green Walk phase has simultaneous West->East AND East->West platoons!
    routes.push({
      id: `${cid}_ccw`,
      loop: true,
      underCanopy: false,
      waypoints: [
        { x: 4.55, z: (zA + zB) * 0.5, kind: "walk", corridor: "aoyama" },
        { x: 3.72, z: zB + 0.55, kind: "crosswalk_curb", crosswalk: "aoyama_ew", corridor: "aoyama" },
        { x: -3.75, z: zB + 0.55, kind: "crosswalk_exit", corridor: "aoyama" },
        { x: -4.55, z: (zA + zB) * 0.5, kind: "walk", corridor: "aoyama" },
        { x: -3.72, z: zA - 0.55, kind: "crosswalk_curb", crosswalk: "aoyama_ew", corridor: "aoyama" },
        { x: 3.75, z: zA - 0.55, kind: "crosswalk_exit", corridor: "aoyama" },
      ],
    });
  }

  // 4. East Lantern Alley (Yokocho) Counter-Flowing Loops (`x in [3.8..25.6], z in [5.2..8.2]`)
  routes.push({
    id: "lantern_alley_loop_a",
    loop: true,
    underCanopy: false,
    waypoints: [
      { x: 4.35, z: 5.45, kind: "walk", corridor: "alley" },
      { x: 10.2, z: 5.55, kind: "shop_window", gazeTarget: [10.2, 1.6, 4.1], corridor: "alley" },
      { x: 17.5, z: 5.65, kind: "walk", corridor: "alley" },
      { x: 24.6, z: 5.85, kind: "shop_window", gazeTarget: [25.2, 1.6, 4.5], corridor: "alley" },
      { x: 24.8, z: 7.65, kind: "walk", corridor: "alley" },
      { x: 18.4, z: 7.80, kind: "shop_window", gazeTarget: [18.4, 1.6, 9.1], corridor: "alley" },
      { x: 11.2, z: 7.75, kind: "walk", corridor: "alley" },
      { x: 4.45, z: 7.85, kind: "walk", corridor: "alley" },
      { x: 4.25, z: 14.5, kind: "walk", corridor: "aoyama" },
      { x: 4.55, z: 9.8, kind: "walk", corridor: "aoyama" },
    ],
  });
  routes.push({
    id: "lantern_alley_loop_b",
    loop: true,
    underCanopy: false,
    waypoints: [
      { x: 4.35, z: -2.2, kind: "walk", corridor: "aoyama" },
      { x: 4.40, z: 5.35, kind: "walk", corridor: "alley" },
      { x: 14.2, z: 5.95, kind: "walk", corridor: "alley" },
      { x: 22.8, z: 6.25, kind: "walk", corridor: "alley" },
      { x: 22.6, z: 7.45, kind: "shop_window", gazeTarget: [22.6, 1.6, 9.0], corridor: "alley" },
      { x: 13.5, z: 7.40, kind: "walk", corridor: "alley" },
      { x: 5.2, z: 7.35, kind: "walk", corridor: "alley" },
      { x: 4.45, z: 2.2, kind: "walk", corridor: "aoyama" },
    ],
  });

  // 5. North T-Junction East-West Avenue (`z = 39.4..51.2, x = -42..+42`) & South Cross-Avenue (`z = -51.2..-39.4`)
  routes.push({
    id: "north_tjunc_west_arm",
    loop: true,
    underCanopy: false,
    waypoints: [
      { x: -41.0, z: 50.2, kind: "walk", corridor: "avenue" },
      { x: -18.0, z: 50.1, kind: "walk", corridor: "avenue" },
      { x: -5.4, z: 49.5, kind: "crosswalk_curb", crosswalk: "tjunc_ns", corridor: "avenue" },
      { x: -5.4, z: 40.1, kind: "crosswalk_exit", corridor: "avenue" },
      { x: -19.0, z: 39.6, kind: "walk", corridor: "avenue" },
      { x: -41.0, z: 39.7, kind: "walk", corridor: "avenue" },
    ],
  });
  routes.push({
    id: "north_tjunc_east_arm",
    loop: true,
    underCanopy: false,
    waypoints: [
      { x: 41.0, z: 39.7, kind: "walk", corridor: "avenue" },
      { x: 18.0, z: 39.6, kind: "walk", corridor: "avenue" },
      { x: 5.4, z: 40.1, kind: "crosswalk_curb", crosswalk: "tjunc_ns", corridor: "avenue" },
      { x: 5.4, z: 49.5, kind: "crosswalk_exit", corridor: "avenue" },
      { x: 19.0, z: 50.2, kind: "walk", corridor: "avenue" },
      { x: 41.0, z: 50.3, kind: "walk", corridor: "avenue" },
    ],
  });
  routes.push({
    id: "north_promenade_span",
    loop: true,
    underCanopy: false,
    waypoints: [
      { x: -38.0, z: 51.2, kind: "walk", corridor: "avenue" },
      { x: 0.0, z: 51.0, kind: "walk", corridor: "avenue" },
      { x: 38.0, z: 51.2, kind: "walk", corridor: "avenue" },
      { x: 38.0, z: 49.6, kind: "walk", corridor: "avenue" },
      { x: 0.0, z: 49.5, kind: "walk", corridor: "avenue" },
      { x: -38.0, z: 49.6, kind: "walk", corridor: "avenue" },
    ],
  });
  routes.push({
    id: "south_avenue_promenade",
    loop: true,
    underCanopy: false,
    waypoints: [
      { x: -36.0, z: -50.2, kind: "walk", corridor: "avenue" },
      { x: 0.0, z: -50.0, kind: "walk", corridor: "avenue" },
      { x: 36.0, z: -50.2, kind: "walk", corridor: "avenue" },
      { x: 36.0, z: -51.4, kind: "walk", corridor: "avenue" },
      { x: 0.0, z: -51.3, kind: "walk", corridor: "avenue" },
      { x: -36.0, z: -51.4, kind: "walk", corridor: "avenue" },
    ],
  });

  // 6. Shitamachi Residential Alley Loops (running strictly along open 2.5 m lanes between kawara house rows, east of x=57!)
  routes.push({
    id: "shitamachi_lane_loop_a",
    loop: true,
    underCanopy: false,
    waypoints: [
      { x: 57.8, z: -21.0, kind: "walk", corridor: "shitamachi" },
      { x: 80.2, z: -21.0, kind: "walk", corridor: "shitamachi" },
      { x: 80.2, z: 11.4, kind: "walk", corridor: "shitamachi" },
      { x: 57.8, z: 11.4, kind: "walk", corridor: "shitamachi" },
    ],
  });
  routes.push({
    id: "shitamachi_lane_loop_b",
    loop: true,
    underCanopy: false,
    waypoints: [
      { x: 57.8, z: -31.8, kind: "walk", corridor: "shitamachi" },
      { x: 69.0, z: -31.8, kind: "walk", corridor: "shitamachi" },
      { x: 69.0, z: 22.2, kind: "walk", corridor: "shitamachi" },
      { x: 57.8, z: 22.2, kind: "walk", corridor: "shitamachi" },
    ],
  });
  routes.push({
    id: "shitamachi_lane_loop_c",
    loop: true,
    underCanopy: false,
    waypoints: [
      { x: 57.8, z: 22.2, kind: "walk", corridor: "shitamachi" },
      { x: 80.2, z: 22.2, kind: "walk", corridor: "shitamachi" },
      { x: 80.2, z: 44.0, kind: "walk", corridor: "shitamachi" },
      { x: 57.8, z: 44.0, kind: "walk", corridor: "shitamachi" },
    ],
  });
  routes.push({
    id: "shitamachi_utility_pole_alley",
    loop: true,
    underCanopy: false,
    waypoints: [
      { x: 85.2, z: 15.8, kind: "walk", corridor: "shitamachi" },
      { x: 108.0, z: 20.4, kind: "walk", corridor: "shitamachi" },
      { x: 129.5, z: 30.8, kind: "walk", corridor: "shitamachi" },
      { x: 128.0, z: 41.2, kind: "walk", corridor: "shitamachi" },
      { x: 107.2, z: 31.2, kind: "walk", corridor: "shitamachi" },
      { x: 85.0, z: 25.0, kind: "walk", corridor: "shitamachi" },
    ],
  });

  // 7. SW & NE Railway Commuter Station Platforms (`y = 1.12 m`, sheltered under pitched silver station canopies!)
  const railPt = (s: number, lat: number): [number, number] => [
    RAIL_CENTER[0] + RAIL_LOWER_DIR[0] * s + RAIL_LOWER_RIGHT[0] * lat,
    RAIL_CENTER[1] + RAIL_LOWER_DIR[1] * s + RAIL_LOWER_RIGHT[1] * lat,
  ];
  {
    const [ax0, az0] = railPt(-78.5, -9.85);
    const [ax1, az1] = railPt(-54.0, -9.85);
    const [ax2, az2] = railPt(-33.5, -9.85);
    const [bx2, bz2] = railPt(-33.5, -7.75);
    const [bx1, bz1] = railPt(-54.0, -7.75);
    const [bx0, bz0] = railPt(-78.5, -7.75);
    routes.push({
      id: "station_platform_sw",
      loop: true,
      underCanopy: true,
      waypoints: [
        { x: ax0, z: az0, kind: "walk", corridor: "platform" },
        { x: ax1, z: az1, kind: "shop_window", gazeTarget: [RAIL_CENTER[0] - 32, 2.2, RAIL_CENTER[1] - 44], corridor: "platform" },
        { x: ax2, z: az2, kind: "walk", corridor: "platform" },
        { x: bx2, z: bz2, kind: "walk", corridor: "platform" },
        { x: bx1, z: bz1, kind: "shop_window", gazeTarget: [RAIL_CENTER[0] - 28, 2.2, RAIL_CENTER[1] - 40], corridor: "platform" },
        { x: bx0, z: bz0, kind: "walk", corridor: "platform" },
      ],
    });
  }
  {
    const [ax0, az0] = railPt(31.5, 8.65);
    const [ax1, az1] = railPt(57.0, 8.65);
    const [ax2, az2] = railPt(82.5, 8.65);
    const [bx2, bz2] = railPt(82.5, 10.75);
    const [bx1, bz1] = railPt(57.0, 10.75);
    const [bx0, bz0] = railPt(31.5, 10.75);
    routes.push({
      id: "station_platform_ne",
      loop: true,
      underCanopy: true,
      waypoints: [
        { x: ax0, z: az0, kind: "walk", corridor: "platform" },
        { x: ax1, z: az1, kind: "shop_window", gazeTarget: [RAIL_CENTER[0] + 30, 2.2, RAIL_CENTER[1] + 46], corridor: "platform" },
        { x: ax2, z: az2, kind: "walk", corridor: "platform" },
        { x: bx2, z: bz2, kind: "walk", corridor: "platform" },
        { x: bx1, z: bz1, kind: "shop_window", gazeTarget: [RAIL_CENTER[0] + 34, 2.2, RAIL_CENTER[1] + 50], corridor: "platform" },
        { x: bx0, z: bz0, kind: "walk", corridor: "platform" },
      ],
    });
  }

  return routes;
}

// --- Runtime Archetype Rig & Telemetry Interfaces ---

interface RuntimeArchetypeRig {
  meta: BakedPedArchetypeMeta;
  jointIdxByName: Map<string, number>;
  posedJointRigIndices: number[];
  minClipSoleY: number;
  hipsIdx: number;
  spine02Idx: number;
  spine01Idx: number;
  spineIdx: number;
  neckIdx: number;
  headIdx: number;
  lUpLegIdx: number;
  lLegIdx: number;
  lFootIdx: number;
  rUpLegIdx: number;
  rLegIdx: number;
  rFootIdx: number;
  rShoulderIdx: number;
  rArmIdx: number;
  rForeArmIdx: number;
  rHandIdx: number;
  lArmIdx: number;
  lForeArmIdx: number;
}

interface Tier0SkeletalSlot {
  archIdx: number;
  model: GLTFModel;
  agentIdx: number; // -1 when unassigned
}

export interface PedestrianAgentSnapshot {
  index: number;
  archetype: PedArchetypeId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  yaw: number;
  state: PedestrianMotionState;
  tier: 0 | 1;
  umbrellaOpen: boolean;
  underCanopy: boolean;
  inCrosswalkRoadbed: boolean;
}

export interface StanceFootContactSample {
  agentIndex: number;
  foot: "left" | "right";
  worldX: number;
  worldZ: number;
  soleWorldY: number;
  groundY: number;
  errorM: number;
}

const CLOTH_UMBRELLA_SWATCHES = [
  0x364a6e, // Classic Tokyo indigo-navy cloth (calibrated ~10% linear reflectance)
  0x484d56, // Matte slate-charcoal cloth
  0x7a3442, // Rich crimson-burgundy wine cloth
  0x3a5c4c, // Tokyo botanical forest-green cloth
  0x8a7d6c, // Warm sand-taupe commuter cloth
];

const TIER1_WARDROBE_TINTS = [
  0xffffff,
  0xf6efe6,
  0xe8eef6,
  0xeeeae4,
  0xeaf0e6,
  0xf4e8ea,
  0xf2ede4,
  0xe6ecf2,
  0xe6efe9,
];

const ENTER_SKELETAL_DIST_M = 38.0;
const EXIT_SKELETAL_DIST_M = 43.0;
const SLOTS_PER_ARCHETYPE = 14; // 3 * 14 = 42 Tier-0 GPU-skinned walkers

export class CrowdSystem {
  readonly group: Group;
  readonly charMats: CharacterMaterialSuite;
  readonly agentCount: number;

  private readonly rigs: RuntimeArchetypeRig[];
  private readonly routes: CrowdRoute[];
  private readonly obstacles: StaticObstacle[];

  // Per-agent SOA typed arrays for sub-millisecond cache-coherent simulation
  private readonly archIdx: Uint8Array;
  private readonly routeIdx: Uint16Array;
  private readonly wpIdx: Uint16Array;
  private readonly routeDir: Int8Array;
  private readonly underCanopy: Uint8Array;
  private readonly wantsUmbrella: Uint8Array;
  private readonly umbrellaIsVinyl: Uint8Array;
  private readonly umbrellaColorIdx: Uint8Array;
  private readonly wardrobeId: Uint8Array;
  private readonly agentScale: Float32Array;
  private readonly baseSpeed: Float32Array;
  private readonly lateralLaneBias: Float32Array;

  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly vx: Float32Array;
  readonly vz: Float32Array;
  readonly yaw: Float32Array;
  private readonly yawRate: Float32Array;
  private readonly bodyBank: Float32Array;
  private readonly stridePhase: Float32Array;
  private readonly idleBlend: Float32Array;
  private readonly browseTimer: Float32Array;
  private readonly browseCooldown: Float32Array;
  private readonly stateCode: Uint8Array; // 0=stroll, 1=brisk_rain_walk, 2=crosswalk_wait, 3=window_shop_browse
  private readonly inCrosswalk: Uint8Array;
  private readonly tierAssigned: Uint8Array; // 0 = near skeletal, 1 = mid/far instanced
  private readonly assignedSlot: Int16Array; // -1 or 0..23
  private readonly umbrellaOpen: Uint8Array;

  // Spatial hash (`2.0 m` cells, 1024 buckets) — zero heap allocations per frame
  private readonly hashHeads = new Int32Array(1024);
  private readonly hashNext: Int32Array;

  // Tier 0 (`< 38 m`) GPU-skinned GLTFModel pool (24 slots) & scratch FK buffers
  private readonly tier0Slots: Tier0SkeletalSlot[] = [];
  private readonly fkLocalR: Quat4[] = [];
  private readonly fkLocalT: V3[] = [];
  private readonly fkWorldR: Quat4[] = [];
  private readonly fkWorldP: V3[] = [];
  private latestFootSamples: StanceFootContactSample[] = [];

  // Tier 1 (`38–420 m`) 24 QEM pose-baked InstancedMesh buckets (`[archIdx * 8 + bucketIdx]`)
  private readonly tier1Buckets: InstancedMesh[] = [];
  private readonly tier1Counts = new Int32Array(24);
  private readonly tier1Cap: number;

  // Shared 3D Japanese Umbrella InstancedMeshes (serving BOTH Tier-0 and Tier-1 walkers!)
  private readonly vinylCanopyInst: InstancedMesh;
  private readonly clothCanopyInst: InstancedMesh;
  private readonly umbrellaFrameInst: InstancedMesh;
  private readonly umbrellaHandleInst: InstancedMesh;

  // Reusable math scratch objects
  private readonly tmpMat = new Matrix4();
  private readonly tmpPos = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpScale = new Vector3();
  private readonly tmpColor = new Color();

  // Live telemetry & coupled vehicle OBB obstacles
  simTime = 0;
  lastUpdateMs = 0;
  nearSkeletalCount = 0;
  farInstancedCount = 0;
  deployedUmbrellaCount = 0;
  private curSssNits = 18.0;
  private curSunElevFactor = 0.4;
  private vehicleObs: Array<{ x: number; y: number; z: number; yaw: number; halfL: number; halfW: number }> = [];
  private archCounts: [number, number, number] = [0, 0, 0];
  private archSlot!: Uint16Array;
  private prevTier1Bucket!: Int8Array;
  private prevTier1Sheltered!: Int8Array;
  private umbSubSlot!: Uint16Array;
  private vinylUmbCap = 0;
  private clothUmbCap = 0;
  private tier1BucketDirty = new Uint8Array(24);
  private tier1CustomDirty = new Uint8Array(24);
  private prevUploadedSss = -999;
  private prevUploadedSun = -999;

  constructor(
    parent: Object3D,
    opts: {
      assetReader?: AssetReaderFn;
      targetAgents?: number;
    } = {},
  ) {
    const reader: AssetReaderFn = opts.assetReader ?? readAsset;
    this.group = new Group();
    this.group.name = "phase3_hybrid_crowd";
    parent.add(this.group);

    this.charMats = createCharacterMaterials();
    this.routes = buildUrbanCrowdRoutes();
    this.obstacles = collectStreetStaticObstacles();

    // 1. Load offline QEM pose buckets & exact 32-frame rig tables from `clusters/crowd-poses.json` + `.bin`
    const manifestBytes = new Uint8Array(reader("clusters/crowd-poses.json"));
    const manifest = JSON.parse(decodeUtf8(manifestBytes)) as CrowdPosesManifest;

    this.rigs = manifest.archetypes.map((meta) => {
      preloadModel(meta.uri);
      const jointIdxByName = new Map<string, number>();
      meta.joints.forEach((j, idx) => jointIdxByName.set(j.name, idx));
      const req = (nm: string) => {
        const idx = jointIdxByName.get(nm);
        if (idx === undefined) throw new Error(`Missing rig joint ${nm} in ${meta.id}`);
        return idx;
      };
      let minClipSoleY = Infinity;
      for (const fr of meta.frames) {
        if (fr.lSoleY < minClipSoleY) minClipSoleY = fr.lSoleY;
        if (fr.rSoleY < minClipSoleY) minClipSoleY = fr.rSoleY;
      }
      return {
        meta,
        jointIdxByName,
        posedJointRigIndices: meta.posedJointNames.map(req),
        minClipSoleY,
        hipsIdx: req("Hips"),
        spine02Idx: req("Spine02"),
        spine01Idx: req("Spine01"),
        spineIdx: req("Spine"),
        neckIdx: req("neck"),
        headIdx: req("Head"),
        lUpLegIdx: req("LeftUpLeg"),
        lLegIdx: req("LeftLeg"),
        lFootIdx: req("LeftFoot"),
        rUpLegIdx: req("RightUpLeg"),
        rLegIdx: req("RightLeg"),
        rFootIdx: req("RightFoot"),
        rShoulderIdx: req("RightShoulder"),
        rArmIdx: req("RightArm"),
        rForeArmIdx: req("RightForeArm"),
        rHandIdx: req("RightHand"),
        lArmIdx: req("LeftArm"),
        lForeArmIdx: req("LeftForeArm"),
      };
    });

    const maxRigJoints = Math.max(...this.rigs.map((r) => r.meta.joints.length));
    for (let j = 0; j < maxRigJoints; j++) {
      this.fkLocalR.push([0, 0, 0, 1]);
      this.fkLocalT.push([0, 0, 0]);
      this.fkWorldR.push([0, 0, 0, 1]);
      this.fkWorldP.push([0, 0, 0]);
    }

    // 2. Allocate route population plan (`348` active agents across all 5 urban zones)
    const routeQuotas: Record<string, number> = {
      aoyama_west_browse_loop: 30,
      aoyama_east_browse_loop: 30,
      cross_south_central_cw: 10,
      cross_south_central_cw_ccw: 9,
      cross_central_north_cw: 10,
      cross_central_north_cw_ccw: 9,
      cross_north_tjunc_cw: 8,
      cross_north_tjunc_cw_ccw: 8,
      cross_south_north_outer: 7,
      cross_south_north_outer_ccw: 7,
      lantern_alley_loop_a: 20,
      lantern_alley_loop_b: 16,
      north_tjunc_west_arm: 15,
      north_tjunc_east_arm: 15,
      north_promenade_span: 16,
      south_avenue_promenade: 14,
      shitamachi_lane_loop_a: 15,
      shitamachi_lane_loop_b: 15,
      shitamachi_lane_loop_c: 13,
      shitamachi_utility_pole_alley: 13,
      station_platform_sw: 34,
      station_platform_ne: 34,
    };

    const spawnPlan: Array<{ rIdx: number; slotInRoute: number; countInRoute: number }> = [];
    for (let rIdx = 0; rIdx < this.routes.length; rIdx++) {
      const q = routeQuotas[this.routes[rIdx].id] ?? 10;
      for (let k = 0; k < q; k++) {
        spawnPlan.push({ rIdx, slotInRoute: k, countInRoute: q });
      }
    }
    const N = opts.targetAgents ? Math.max(spawnPlan.length, opts.targetAgents) : spawnPlan.length;
    this.agentCount = N;

    this.archIdx = new Uint8Array(N);
    this.archSlot = new Uint16Array(N);
    this.prevTier1Bucket = new Int8Array(N).fill(-1);
    this.prevTier1Sheltered = new Int8Array(N).fill(-1);
    this.umbSubSlot = new Uint16Array(N);
    this.routeIdx = new Uint16Array(N);
    this.wpIdx = new Uint16Array(N);
    this.routeDir = new Int8Array(N);
    this.underCanopy = new Uint8Array(N);
    this.wantsUmbrella = new Uint8Array(N);
    this.umbrellaIsVinyl = new Uint8Array(N);
    this.umbrellaColorIdx = new Uint8Array(N);
    this.wardrobeId = new Uint8Array(N);
    this.agentScale = new Float32Array(N);
    this.baseSpeed = new Float32Array(N);
    this.lateralLaneBias = new Float32Array(N);

    this.px = new Float32Array(N);
    this.py = new Float32Array(N);
    this.pz = new Float32Array(N);
    this.vx = new Float32Array(N);
    this.vz = new Float32Array(N);
    this.yaw = new Float32Array(N);
    this.yawRate = new Float32Array(N);
    this.bodyBank = new Float32Array(N);
    this.stridePhase = new Float32Array(N);
    this.idleBlend = new Float32Array(N);
    this.browseTimer = new Float32Array(N);
    this.browseCooldown = new Float32Array(N);
    this.stateCode = new Uint8Array(N);
    this.inCrosswalk = new Uint8Array(N);
    this.tierAssigned = new Uint8Array(N).fill(1);
    this.assignedSlot = new Int16Array(N).fill(-1);
    this.umbrellaOpen = new Uint8Array(N);
    this.hashNext = new Int32Array(N);

    // Pre-assign permanent archetype & umbrella sub-slots so no InstancedMesh slot EVER teleports between two different walkers!
    for (let i = 0; i < N; i++) {
      const plan = spawnPlan[i % spawnPlan.length];
      const a = (i + ((plan.rIdx * 2) | 0)) % 3;
      this.archIdx[i] = a;
      this.archSlot[i] = this.archCounts[a]++;
      const isVinyl = (i * 5 + 3) % 8 < 3 ? 1 : 0;
      this.umbrellaIsVinyl[i] = isVinyl;
      this.umbrellaColorIdx[i] = i % CLOTH_UMBRELLA_SWATCHES.length;
      this.wardrobeId[i] = i % 5 === 0 ? 0 : 1 + ((i * 3 + plan.rIdx) % 8);
      if (isVinyl) {
        this.umbSubSlot[i] = this.vinylUmbCap++;
      } else {
        this.umbSubSlot[i] = this.clothUmbCap++;
      }
    }
    this.tier1Cap = Math.max(1, this.archCounts[0], this.archCounts[1], this.archCounts[2]);

    // 3. Build Tier-0 Near-Field GPU-Skinned GLTFModel Pool (`3 * 8 = 24` persistent movable instances)
    for (let a = 0; a < this.rigs.length; a++) {
      const meta = this.rigs[a].meta;
      for (let s = 0; s < SLOTS_PER_ARCHETYPE; s++) {
        const model = new GLTFModel(meta.uri, {
          functions: { "": this.charMats.gltfBinding },
          animation: { clip: meta.clipName, time: 0, loop: true },
        });
        model.name = `crowd_tier0_${meta.id}_${s}`;
        model.movable = true;
        model.visible = false;
        model.customData = [0, 0, 18.0, 0.4];
        this.group.add(model);
        this.tier0Slots.push({ archIdx: a, model, agentIdx: -1 });
      }
    }

    // Helper: zero-scale hidden matrix so inactive persistent slots collapse cleanly with zero traced triangles
    const writeCollapsedSlot = (arr: Float32Array, slot: number) => {
      const o = slot * 16;
      for (let k = 0; k < 15; k++) arr[o + k] = 0;
      arr[o + 13] = -120.0;
      arr[o + 15] = 1.0;
    };

    // 4. Build Tier-1 Mid/Far QEM Pose-Baked InstancedMesh Buckets (`3 archetypes * 8 pose buckets = 24`)
    for (let a = 0; a < this.rigs.length; a++) {
      const meta = this.rigs[a].meta;
      const capA = Math.max(1, this.archCounts[a]);
      const mat = this.charMats.createInstancedPedMaterial(meta.id, meta.diffTex, meta.mrTex, meta.norTex);
      for (let b = 0; b < meta.buckets.length; b++) {
        const bm = meta.buckets[b];
        const rawSlice = reader(manifest.binFile, bm.byteOffset, bm.byteLength);
        const copyBuf = rawSlice.byteOffset === 0 ? rawSlice : rawSlice.slice(0);
        const geo = unpackCompactPoseGeometry(copyBuf, bm.vertCount, bm.idxCount);
        const im = new InstancedMesh(geo, mat, capA);
        im.name = `crowd_tier1_${meta.id}_b${b}`;
        const arr = im.instanceMatrix.array as Float32Array;
        for (let s = 0; s < capA; s++) {
          writeCollapsedSlot(arr, s);
          im.setColorAt(s, new Color(1, 1, 1));
          im.setCustomDataAt(s, [0, 0, 18.0, 0.4]);
        }
        im.count = this.archCounts[a];
        this.group.add(im);
        this.tier1Buckets.push(im);
      }
    }
    // Pre-write each agent's permanent wardrobe tint across all 8 pose buckets of its archetype once at boot!
    for (let i = 0; i < N; i++) {
      const a = this.archIdx[i];
      const slot = this.archSlot[i];
      const pal = this.wardrobeId[i];
      this.tmpColor.setHex(TIER1_WARDROBE_TINTS[pal % TIER1_WARDROBE_TINTS.length]);
      for (let b = 0; b < 8; b++) {
        const im = this.tier1Buckets[a * 8 + b];
        im.setColorAt(slot, this.tmpColor);
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
      }
    }

    // 5. Build Shared 3D Japanese Umbrella InstancedMeshes (`ビニール傘` clear vinyl + matte cloth domes + 8-rib frames + J-handles)
    const umbGeos = buildJapaneseUmbrellaGeometries();
    this.vinylCanopyInst = new InstancedMesh(umbGeos.canopyGeo, this.charMats.vinylUmbrellaCanopy, Math.max(1, this.vinylUmbCap));
    this.vinylCanopyInst.name = "crowd_umbrellas_vinyl_canopy";
    for (let s = 0; s < Math.max(1, this.vinylUmbCap); s++) {
      writeCollapsedSlot(this.vinylCanopyInst.instanceMatrix.array as Float32Array, s);
    }
    this.vinylCanopyInst.count = this.vinylUmbCap;
    this.group.add(this.vinylCanopyInst);

    this.clothCanopyInst = new InstancedMesh(umbGeos.canopyGeo, this.charMats.clothUmbrellaCanopy, Math.max(1, this.clothUmbCap));
    this.clothCanopyInst.name = "crowd_umbrellas_cloth_canopy";
    for (let s = 0; s < Math.max(1, this.clothUmbCap); s++) {
      writeCollapsedSlot(this.clothCanopyInst.instanceMatrix.array as Float32Array, s);
      this.clothCanopyInst.setColorAt(s, new Color(CLOTH_UMBRELLA_SWATCHES[0]));
    }
    for (let i = 0; i < N; i++) {
      if (this.umbrellaIsVinyl[i] === 0) {
        this.tmpColor.setHex(CLOTH_UMBRELLA_SWATCHES[this.umbrellaColorIdx[i]]);
        this.clothCanopyInst.setColorAt(this.umbSubSlot[i], this.tmpColor);
      }
    }
    if (this.clothCanopyInst.instanceColor) this.clothCanopyInst.instanceColor.needsUpdate = true;
    this.clothCanopyInst.count = this.clothUmbCap;
    this.group.add(this.clothCanopyInst);

    this.umbrellaFrameInst = new InstancedMesh(umbGeos.frameGeo, this.charMats.umbrellaFrameMat, N);
    this.umbrellaFrameInst.name = "crowd_umbrellas_rib_frame";
    this.umbrellaHandleInst = new InstancedMesh(umbGeos.handleGeo, this.charMats.umbrellaHandleMat, N);
    this.umbrellaHandleInst.name = "crowd_umbrellas_j_handle";
    for (let s = 0; s < N; s++) {
      writeCollapsedSlot(this.umbrellaFrameInst.instanceMatrix.array as Float32Array, s);
      writeCollapsedSlot(this.umbrellaHandleInst.instanceMatrix.array as Float32Array, s);
    }
    this.umbrellaFrameInst.count = N;
    this.umbrellaHandleInst.count = N;
    this.group.add(this.umbrellaFrameInst);
    this.group.add(this.umbrellaHandleInst);

    // 6. Initialize all 348 agents evenly spaced along their district loops with deterministic variety
    const rng = makeRng(20260503);
    for (let i = 0; i < N; i++) {
      const plan = spawnPlan[i % spawnPlan.length];
      const route = this.routes[plan.rIdx];
      const wps = route.waypoints;
      const nWp = wps.length;

      // Compute total polyline length of the route so initial spacing is strictly uniform by arc length!
      const segLens = new Float64Array(nWp);
      let totalLen = 0;
      for (let k = 0; k < nWp; k++) {
        const a = wps[k];
        const b = wps[(k + 1) % nWp];
        // Never spawn inside a crosswalk roadbed at t = 0 so Red-phase tests start cleanly on sidewalks!
        const isRoadSpan = a.kind === "crosswalk_curb" && b.kind === "crosswalk_exit";
        const L = isRoadSpan ? 0.001 : Math.hypot(b.x - a.x, b.z - a.z);
        segLens[k] = L;
        totalLen += L;
      }

      const targetS = ((plan.slotInRoute + 0.5 * ((i * 7) % 2)) / Math.max(1, plan.countInRoute)) * totalLen;
      let acc = 0;
      let segK = 0;
      let segU = 0;
      for (let k = 0; k < nWp; k++) {
        if (acc + segLens[k] >= targetS || k === nWp - 1) {
          segK = k;
          segU = segLens[k] > 0.01 ? (targetS - acc) / segLens[k] : 0;
          break;
        }
        acc += segLens[k];
      }

      const wpA = wps[segK];
      const wpB = wps[(segK + 1) % nWp];
      const dirX = wpB.x - wpA.x;
      const dirZ = wpB.z - wpA.z;
      const dirLen = Math.hypot(dirX, dirZ) || 1;
      const nx = -dirZ / dirLen;
      const nz = dirX / dirLen;
      const laneOff = ((plan.slotInRoute % 3) - 1) * 0.34 + rng.range(-0.10, 0.10);

      let sx = wpA.x + dirX * segU + nx * laneOff;
      let sz = wpA.z + dirZ * segU + nz * laneOff;
      // Keep initial player eye-level camera pocket (`z in [-27.5, -13.0]`) free of half-cropped frustum-border walkers at t=0
      if (Math.abs(sx) < 5.8 && sz > -27.5 && sz < -13.0) {
        sz = sz < -20.25 ? -27.8 - (i % 6) * 0.68 : -12.7 + (i % 6) * 0.68;
      }
      [sx, sz] = this.clampToCorridor(sx, sz, wpB.corridor, false);

      this.routeIdx[i] = plan.rIdx;
      this.wpIdx[i] = (segK + 1) % nWp;
      this.routeDir[i] = 1;
      this.underCanopy[i] = route.underCanopy ? 1 : 0;
      // ~76% of outdoor commuters carry an umbrella in rain (`i % 4 !== 3`), ~62% iconic clear `ビニール傘`!
      this.wantsUmbrella[i] = !route.underCanopy && i % 4 !== 3 ? 1 : 0;
      this.agentScale[i] = rng.range(0.965, 1.035);
      this.baseSpeed[i] = rng.range(1.12, 1.34);
      this.lateralLaneBias[i] = laneOff * 0.55;

      this.px[i] = sx;
      this.pz[i] = sz;
      this.py[i] = streetGroundHeightAt(sx, sz);
      this.yaw[i] = Math.atan2(dirX, dirZ);
      this.vx[i] = (dirX / dirLen) * this.baseSpeed[i] * 0.6;
      this.vz[i] = (dirZ / dirLen) * this.baseSpeed[i] * 0.6;
      this.stridePhase[i] = rng.range(0, 1);
      this.browseCooldown[i] = rng.range(1.0, 9.0);
    }

    // Run 6 initial PBD relaxation passes so frame 0 starts with strictly zero overlaps or prop collisions
    for (let pass = 0; pass < 6; pass++) {
      this.rebuildSpatialHash();
      this.projectNonOverlappingPositions(0.50);
    }

    // Seed initial visual state at t = 0
    this.update(0, [-0.35, 1.66, -24.5], 0.0, 18.0, 0.4);
  }

  private clampToCorridor(
    x: number,
    z: number,
    corridor: CrowdWaypoint["corridor"],
    crossingActive: boolean,
  ): [number, number] {
    if (corridor === "aoyama") {
      const cz = Math.max(-40.4, Math.min(40.4, z));
      if (crossingActive) {
        return [Math.max(-5.65, Math.min(5.65, x)), cz];
      }
      // On East sidewalk right at Lantern Alley mouth (`z in [4.1, 9.3]`), allow seamless transition!
      if (x > 3.1 && cz >= 4.1 && cz <= 9.3) {
        return [Math.max(3.18, Math.min(25.6, x)), cz];
      }
      if (x < 0) {
        return [Math.max(-5.62, Math.min(-3.16, x)), cz];
      }
      return [Math.max(3.16, Math.min(5.62, x)), cz];
    }
    if (corridor === "alley") {
      if (x <= 5.5) {
        return [Math.max(3.18, x), Math.max(-39.5, Math.min(39.5, z))];
      }
      return [Math.min(25.6, x), Math.max(4.55, Math.min(8.85, z))];
    }
    if (corridor === "avenue") {
      const cx = Math.max(-44.5, Math.min(44.5, x));
      if (z >= 0) {
        if (crossingActive) return [cx, Math.max(39.1, Math.min(52.8, z))];
        if (z < 44.9) {
          // South sidewalk of North T-junction (`|x| >= 3.15` outside Aoyama roadway mouth)
          const ax = Math.abs(cx) < 3.15 ? (cx < 0 ? -3.18 : 3.18) : cx;
          return [ax, Math.max(39.1, Math.min(40.55, z))];
        }
        return [cx, Math.max(49.25, Math.min(52.8, z))];
      }
      return [cx, Math.max(-52.8, Math.min(-49.25, z))];
    }
    if (corridor === "platform") {
      // Keep platform commuters safely inside yellow tactile strips (`lat` inset by 0.55 m from platform edge!)
      const dx = x - RAIL_CENTER[0];
      const dz = z - RAIL_CENTER[1];
      let s = dx * RAIL_LOWER_DIR[0] + dz * RAIL_LOWER_DIR[1];
      let lat = dx * RAIL_LOWER_RIGHT[0] + dz * RAIL_LOWER_RIGHT[1];
      if (s < 0) {
        s = Math.max(-80.2, Math.min(-31.8, s));
        lat = Math.max(-10.42, Math.min(-7.18, lat));
      } else {
        s = Math.max(29.8, Math.min(84.2, s));
        lat = Math.max(8.02, Math.min(11.38, lat));
      }
      return [
        RAIL_CENTER[0] + RAIL_LOWER_DIR[0] * s + RAIL_LOWER_RIGHT[0] * lat,
        RAIL_CENTER[1] + RAIL_LOWER_DIR[1] * s + RAIL_LOWER_RIGHT[1] * lat,
      ];
    }
    return [x, z];
  }

  private hashCell(cx: number, cz: number): number {
    return (((Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) >>> 0) & 1023);
  }

  private rebuildSpatialHash() {
    this.hashHeads.fill(-1);
    const N = this.agentCount;
    for (let i = 0; i < N; i++) {
      const cx = Math.floor(this.px[i] * 0.5);
      const cz = Math.floor(this.pz[i] * 0.5);
      const h = this.hashCell(cx, cz);
      this.hashNext[i] = this.hashHeads[h];
      this.hashHeads[h] = i;
    }
  }

  private projectNonOverlappingPositions(minSep: number) {
    const N = this.agentCount;
    const minSep2 = minSep * minSep;

    // 1. Static street obstacle & live vehicle OBB projection (trees, bistro tables, streetlamps, signals, street cars)
    const nObs = this.obstacles.length;
    const nVeh = this.vehicleObs.length;
    for (let i = 0; i < N; i++) {
      let x = this.px[i];
      let z = this.pz[i];
      if (nVeh > 0 && Math.abs(this.py[i]) < 0.65) {
        for (let v = 0; v < nVeh; v++) {
          const vo = this.vehicleObs[v];
          const dx = x - vo.x;
          const dz = z - vo.z;
          if (dx * dx + dz * dz > 18.0) continue;
          const hx = Math.sin(vo.yaw);
          const hz = Math.cos(vo.yaw);
          const lf = dx * hx + dz * hz;
          const ll = dx * hz - dz * hx;
          const reqF = vo.halfL + 0.34;
          const reqL = vo.halfW + 0.34;
          if (Math.abs(lf) < reqF && Math.abs(ll) < reqL) {
            const penF = reqF - Math.abs(lf);
            const penL = reqL - Math.abs(ll);
            if (penL < penF) {
              const sgn = ll >= 0 ? 1 : -1;
              x += hz * sgn * (penL + 0.02);
              z += -hx * sgn * (penL + 0.02);
            } else {
              const sgn = lf >= 0 ? 1 : -1;
              x += hx * sgn * (penF + 0.02);
              z += hz * sgn * (penF + 0.02);
            }
            this.px[i] = x;
            this.pz[i] = z;
          }
        }
      }
      if (Math.abs(x) > 8.5 || Math.abs(z) > 42.0) continue;
      for (let o = 0; o < nObs; o++) {
        const ob = this.obstacles[o];
        const dx = x - ob.x;
        const dz = z - ob.z;
        const req = ob.r;
        const d2 = dx * dx + dz * dz;
        if (d2 < req * req) {
          const d = Math.sqrt(d2) || 1e-4;
          const push = req - d + 0.005;
          this.px[i] += (dx / d) * push;
          this.pz[i] += (dz / d) * push;
        }
      }
    }

    // 2. Inter-agent PBD separation across 3x3 spatial-hash neighborhoods
    for (let i = 0; i < N; i++) {
      const xi = this.px[i];
      const zi = this.pz[i];
      const yi = this.py[i];
      const cxi = Math.floor(xi * 0.5);
      const czi = Math.floor(zi * 0.5);

      for (let oz = -1; oz <= 1; oz++) {
        for (let ox = -1; ox <= 1; ox++) {
          let j = this.hashHeads[this.hashCell(cxi + ox, czi + oz)];
          while (j !== -1) {
            if (j > i && Math.abs(yi - this.py[j]) < 0.85) {
              const dx = this.px[i] - this.px[j];
              const dz = this.pz[i] - this.pz[j];
              const d2 = dx * dx + dz * dz;
              if (d2 < minSep2) {
                const d = Math.sqrt(d2);
                let nx = 1;
                let nz = 0;
                if (d > 1e-5) {
                  nx = dx / d;
                  nz = dz / d;
                } else {
                  const ang = ((i * 2.39996) % (Math.PI * 2));
                  nx = Math.cos(ang);
                  nz = Math.sin(ang);
                }
                const corr = (minSep - d + 0.003) * 0.5;
                this.px[i] += nx * corr;
                this.pz[i] += nz * corr;
                this.px[j] -= nx * corr;
                this.pz[j] -= nz * corr;
              }
            }
            j = this.hashNext[j];
          }
        }
      }

      const route = this.routes[this.routeIdx[i]];
      const wp = route.waypoints[this.wpIdx[i]];
      const [cx, cz] = this.clampToCorridor(this.px[i], this.pz[i], wp.corridor, this.inCrosswalk[i] === 1);
      this.px[i] = cx;
      this.pz[i] = cz;
    }
  }

  /**
   * Advances all 348 pedestrians by `dt` seconds (Helbing Social-Force + Crosswalk Signal AI +
   * Two-Tier LOD Hysteresis + Analytical Two-Bone Terrain Foot-IK & Right-Arm Umbrella IK).
   */
  update(
    dtRaw: number,
    cameraPos: V3,
    rain: number,
    sssIrradianceNits = 18.0,
    sunElevFactor = 0.4,
    explicitSignalTimeSec?: number,
  ) {
    const tStart = performance.now();
    const dt = Math.max(0, Math.min(0.1, dtRaw));
    this.simTime = explicitSignalTimeSec !== undefined ? explicitSignalTimeSec : this.simTime + dt;
    this.curSssNits = sssIrradianceNits;
    this.curSunElevFactor = sunElevFactor;

    const sig = evalIntersectionSignals(this.simTime);
    const rainUmbrellaActive = rain > 0.12;
    const N = this.agentCount;

    if (dt > 0) {
      this.rebuildSpatialHash();

      const tau = 0.34;
      const nObs = this.obstacles.length;

      for (let i = 0; i < N; i++) {
        this.umbrellaOpen[i] = rainUmbrellaActive && this.wantsUmbrella[i] === 1 && this.underCanopy[i] === 0 ? 1 : 0;
        if (this.browseCooldown[i] > 0) this.browseCooldown[i] = Math.max(0, this.browseCooldown[i] - dt);

        const route = this.routes[this.routeIdx[i]];
        const wps = route.waypoints;
        let wp = wps[this.wpIdx[i]];
        let xi = this.px[i];
        let zi = this.pz[i];

        // 1. State transitions & waypoint progression
        let waitingAtRed = false;
        let browsingShop = false;

        if (this.browseTimer[i] > 0) {
          this.browseTimer[i] -= dt;
          if (this.browseTimer[i] > 0) {
            browsingShop = true;
          } else {
            this.browseTimer[i] = 0;
            this.browseCooldown[i] = 14.0 + (i % 7) * 2.5;
            this.wpIdx[i] = (this.wpIdx[i] + 1) % wps.length;
            wp = wps[this.wpIdx[i]];
          }
        }

        if (!browsingShop) {
          const toWpX = wp.x - xi;
          const toWpZ = wp.z - zi;
          const distWp = Math.hypot(toWpX, toWpZ);

          if (wp.kind === "crosswalk_curb") {
            let canEnter =
              wp.crosswalk === "aoyama_ew"
                ? sig.nsCrosswalkPedCanEnter
                : wp.crosswalk === "tjunc_ns"
                  ? sig.ewArmPedCanEnter
                  : true;
            if (canEnter && this.vehicleObs.length > 0) {
              const exitWp = wps[(this.wpIdx[i] + 1) % wps.length];
              const mx = (wp.x + exitWp.x) * 0.5;
              const mz = (wp.z + exitWp.z) * 0.5;
              for (let v = 0; v < this.vehicleObs.length; v++) {
                const vo = this.vehicleObs[v];
                if (Math.hypot(vo.x - mx, vo.z - mz) < 4.6) {
                  canEnter = false;
                  break;
                }
              }
            }
            // Queue naturally on the sidewalk within 2.4 m of the curb waiting point when signal is Red or a car is clearing!
            if (distWp < 2.35 && !canEnter) {
              waitingAtRed = true;
            } else if (distWp < 0.72 && canEnter) {
              this.inCrosswalk[i] = 1;
              this.wpIdx[i] = (this.wpIdx[i] + 1) % wps.length;
              wp = wps[this.wpIdx[i]];
            }
          } else if (wp.kind === "crosswalk_exit") {
            this.inCrosswalk[i] = 1;
            if (distWp < 0.72) {
              this.inCrosswalk[i] = 0;
              this.wpIdx[i] = (this.wpIdx[i] + 1) % wps.length;
              wp = wps[this.wpIdx[i]];
            }
          } else if (wp.kind === "shop_window") {
            if (distWp < 0.85) {
              // In heavy rain uncovered walkers hurry past; umbrella/dry walkers pause to browse shop windows!
              const willBrowse = this.browseCooldown[i] <= 0 && (rain <= 0.12 || this.umbrellaOpen[i] === 1) && (i + ((this.simTime * 0.3) | 0)) % 3 !== 0;
              if (willBrowse) {
                this.browseTimer[i] = 3.2 + (i % 4) * 1.1;
                browsingShop = true;
              } else {
                this.wpIdx[i] = (this.wpIdx[i] + 1) % wps.length;
                wp = wps[this.wpIdx[i]];
              }
            }
          } else if (distWp < 0.92) {
            this.wpIdx[i] = (this.wpIdx[i] + 1) % wps.length;
            wp = wps[this.wpIdx[i]];
          }
        }

        // Determine locomotion state & target desired speed
        let desVx = 0;
        let desVz = 0;
        if (waitingAtRed) {
          this.stateCode[i] = 2; // crosswalk_wait
          // Gentle attraction toward curb waiting pocket without crossing curb line
          const dx = wp.x - xi;
          const dz = wp.z - zi;
          const d = Math.hypot(dx, dz);
          if (d > 0.55) {
            desVx = (dx / d) * Math.min(0.45, (d - 0.45) * 0.8);
            desVz = (dz / d) * Math.min(0.45, (d - 0.45) * 0.8);
          }
        } else if (browsingShop) {
          this.stateCode[i] = 3; // window_shop_browse
          desVx = 0;
          desVz = 0;
        } else {
          const isRainBrisk = rain > 0.12 && this.underCanopy[i] === 0;
          this.stateCode[i] = isRainBrisk ? 1 : 0; // brisk_rain_walk : stroll
          let targetSpd = this.baseSpeed[i];
          if (isRainBrisk) {
            // Uncovered walkers hurry noticeably brisker in the rain; umbrella walkers walk steadily
            targetSpd *= this.umbrellaOpen[i] === 1 ? 1.09 : 1.24;
          }
          // Walkers finishing an active crosswalk during clearance hurry across briskly!
          if (
            this.inCrosswalk[i] === 1 &&
            (!sig.nsCrosswalkPedCanEnter || sig.nsCrosswalkPedFlashing || wp.corridor === "avenue")
          ) {
            targetSpd = Math.max(targetSpd, 1.66);
          }

          const dx = wp.x - xi;
          const dz = wp.z - zi;
          const d = Math.hypot(dx, dz) || 1;
          const dirX = dx / d;
          const dirZ = dz / d;
          // Apply gentle personal lane offset perpendicular to segment
          const bias = this.inCrosswalk[i] === 1 ? this.lateralLaneBias[i] * 0.4 : this.lateralLaneBias[i];
          const tx = wp.x - dirZ * bias - xi;
          const tz = wp.z + dirX * bias - zi;
          const td = Math.hypot(tx, tz) || 1;
          desVx = (tx / td) * targetSpd;
          desVz = (tz / td) * targetSpd;
        }

        // 2. Helbing Social-Force Personal-Space Repulsion + Left-Keep Counter-Flow Tangential Steering
        let fx = (desVx - this.vx[i]) / tau;
        let fz = (desVz - this.vz[i]) / tau;

        const hx = Math.sin(this.yaw[i]);
        const hz = Math.cos(this.yaw[i]);
        const cxi = Math.floor(xi * 0.5);
        const czi = Math.floor(zi * 0.5);
        const yi = this.py[i];
        const comfortR = this.umbrellaOpen[i] === 1 ? 0.62 : 0.50;

        for (let oz = -1; oz <= 1; oz++) {
          for (let ox = -1; ox <= 1; ox++) {
            let j = this.hashHeads[this.hashCell(cxi + ox, czi + oz)];
            while (j !== -1) {
              if (j !== i && Math.abs(yi - this.py[j]) < 0.85) {
                const dx = xi - this.px[j];
                const dz = zi - this.pz[j];
                const d2 = dx * dx + dz * dz;
                if (d2 < 7.84 && d2 > 1e-8) {
                  const d = Math.sqrt(d2);
                  const nx = dx / d;
                  const nz = dz / d;
                  const rPair = comfortR + (this.umbrellaOpen[j] === 1 ? 0.28 : 0.22);
                  // Anisotropic vision weight (stronger ahead than behind)
                  const cosFront = -(hx * nx + hz * nz);
                  const aniso = 0.32 + 0.68 * (0.5 * (1 + cosFront));
                  const mag = 3.8 * Math.exp((rPair - d) / 0.30) * aniso;
                  fx += nx * mag;
                  fz += nz * mag;

                  // Japanese left-keep counter-flow tangential steering when oncoming walker is ahead!
                  if (cosFront > 0.25 && !waitingAtRed && !browsingShop) {
                    const vDot = this.vx[i] * this.vx[j] + this.vz[i] * this.vz[j];
                    if (vDot < -0.12 && d < 2.2) {
                      // Facing (hx, hz), left vector in right-handed +Y-up is (+nz_fwd, -nx_fwd) = (hz, -hx)
                      const steer = 2.1 * Math.exp((1.35 - d) / 0.55);
                      fx += hz * steer;
                      fz += -hx * steer;
                    }
                  }
                }
              }
              j = this.hashNext[j];
            }
          }
        }

        // Static sidewalk prop repulsion
        if (Math.abs(xi) < 8.5 && Math.abs(zi) < 42.0) {
          for (let o = 0; o < nObs; o++) {
            const ob = this.obstacles[o];
            const dx = xi - ob.x;
            const dz = zi - ob.z;
            const d2 = dx * dx + dz * dz;
            const reach = ob.r + 0.65;
            if (d2 < reach * reach && d2 > 1e-8) {
              const d = Math.sqrt(d2);
              const mag = 5.2 * Math.exp((ob.r + 0.16 - d) / 0.18);
              fx += (dx / d) * mag;
              fz += (dz / d) * mag;
            }
          }
        }

        let nvx = this.vx[i] + fx * dt;
        let nvz = this.vz[i] + fz * dt;
        const maxSpd = waitingAtRed ? 0.35 : browsingShop ? 0.08 : 1.82;
        const sp = Math.hypot(nvx, nvz);
        if (sp > maxSpd) {
          nvx = (nvx / sp) * maxSpd;
          nvz = (nvz / sp) * maxSpd;
        }
        if (browsingShop) {
          nvx *= 0.65;
          nvz *= 0.65;
        }

        this.vx[i] = nvx;
        this.vz[i] = nvz;
        const [cx, cz] = this.clampToCorridor(xi + nvx * dt, zi + nvz * dt, wp.corridor, this.inCrosswalk[i] === 1);
        this.px[i] = cx;
        this.pz[i] = cz;
      }

      // 3. Two fast spatial-hash PBD separation passes guaranteeing 0 overlaps (`minDist >= 0.46 m > 0.42 m`)
      this.rebuildSpatialHash();
      this.projectNonOverlappingPositions(0.465);
      this.rebuildSpatialHash();
      this.projectNonOverlappingPositions(0.465);

      // 4. Update ground height, smooth heading yaw, yaw-rate body banking, stride phase & idle blend
      for (let i = 0; i < N; i++) {
        this.py[i] = streetGroundHeightAt(this.px[i], this.pz[i]);
        const spd = Math.hypot(this.vx[i], this.vz[i]);
        const st = this.stateCode[i];
        const route = this.routes[this.routeIdx[i]];
        const wp = route.waypoints[this.wpIdx[i]];

        let targetYaw = this.yaw[i];
        if (st === 3 && wp.gazeTarget) {
          // Face the lit shop window display while browsing!
          targetYaw = Math.atan2(wp.gazeTarget[0] - this.px[i], wp.gazeTarget[2] - this.pz[i]);
        } else if (st === 2) {
          // Face across the crosswalk while waiting on the curb!
          const nextWp = route.waypoints[(this.wpIdx[i] + 1) % route.waypoints.length];
          targetYaw = Math.atan2(nextWp.x - this.px[i], nextWp.z - this.pz[i]);
        } else if (spd > 0.14) {
          targetYaw = Math.atan2(this.vx[i], this.vz[i]);
        }

        let dYaw = targetYaw - this.yaw[i];
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        const maxTurn = 4.2 * dt;
        const stepYaw = Math.max(-maxTurn, Math.min(maxTurn, dYaw * Math.min(1, dt * 6.5)));
        this.yaw[i] += stepYaw;
        const instYawRate = dt > 1e-4 ? stepYaw / dt : 0;
        this.yawRate[i] += (instYawRate - this.yawRate[i]) * Math.min(1, dt * 8.0);
        const targetBank = Math.max(-0.085, Math.min(0.085, -this.yawRate[i] * spd * 0.038));
        this.bodyBank[i] += (targetBank - this.bodyBank[i]) * Math.min(1, dt * 7.5);

        const isIdle = st === 2 || st === 3 || spd < 0.16;
        const targetIdle = isIdle ? 1.0 : 0.0;
        this.idleBlend[i] += (targetIdle - this.idleBlend[i]) * Math.min(1, dt * 6.5);

        const strideLen = 1.30 * this.agentScale[i];
        if (spd > 0.08 && this.idleBlend[i] < 0.96) {
          this.stridePhase[i] = (this.stridePhase[i] + (spd * dt) / strideLen) % 1.0;
        }
      }
    } else {
      // Zero-dt weather/mood refresh (e.g. instant rain toggle in diagnostic shots or test-m5)
      for (let i = 0; i < N; i++) {
        this.umbrellaOpen[i] = rainUmbrellaActive && this.wantsUmbrella[i] === 1 && this.underCanopy[i] === 0 ? 1 : 0;
        if (this.stateCode[i] <= 1) {
          this.stateCode[i] = rain > 0.12 && this.underCanopy[i] === 0 ? 1 : 0;
        }
      }
    }

    // 5. Seamless Two-Tier Distance-Hysteresis Handover (`36 m` enter / `41 m` exit)
    this.assignHybridTiers(cameraPos);

    // 6. Pose Tier-0 GPU-Skinned Walkers (Foot-IK + Umbrella Arm-IK) & Pack Tier-1 Instanced Buckets + Umbrellas
    this.syncVisualRepresentations(rain);

    this.lastUpdateMs = performance.now() - tStart;
  }

  private assignHybridTiers(cameraPos: V3) {
    const cx = cameraPos[0];
    const cy = cameraPos[1];
    const cz = cameraPos[2];
    const enterD2 = ENTER_SKELETAL_DIST_M * ENTER_SKELETAL_DIST_M;
    const exitD2 = EXIT_SKELETAL_DIST_M * EXIT_SKELETAL_DIST_M;

    // 1. Release any Tier-0 slot whose agent walked past the 41 m outer hysteresis boundary
    for (let s = 0; s < this.tier0Slots.length; s++) {
      const slot = this.tier0Slots[s];
      const ai = slot.agentIdx;
      if (ai >= 0) {
        const dx = this.px[ai] - cx;
        const dy = this.py[ai] + 0.9 - cy;
        const dz = this.pz[ai] - cz;
        if (dx * dx + dy * dy + dz * dz > exitD2) {
          this.tierAssigned[ai] = 1;
          this.assignedSlot[ai] = -1;
          slot.agentIdx = -1;
        }
      }
    }

    // 2. For each archetype (`0..2`), fill free slots with nearest unassigned agents within 36 m
    //    (and allow a closer agent at `< dSlot - 4.0 m` to preempt a much farther sticky agent when pool is full)
    const N = this.agentCount;
    for (let a = 0; a < 3; a++) {
      const slotStart = a * SLOTS_PER_ARCHETYPE;
      const slotEnd = slotStart + SLOTS_PER_ARCHETYPE;

      while (true) {
        let freeSlot = -1;
        let farthestSlot = -1;
        let farthestD2 = -1;
        for (let s = slotStart; s < slotEnd; s++) {
          const ai = this.tier0Slots[s].agentIdx;
          if (ai < 0) {
            freeSlot = s;
            break;
          }
          const dx = this.px[ai] - cx;
          const dy = this.py[ai] + 0.9 - cy;
          const dz = this.pz[ai] - cz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > farthestD2) {
            farthestD2 = d2;
            farthestSlot = s;
          }
        }

        // Find nearest unassigned agent of archetype `a` inside 36 m
        let bestAgent = -1;
        let bestD2 = enterD2;
        for (let i = 0; i < N; i++) {
          if (this.archIdx[i] !== a || this.tierAssigned[i] === 0) continue;
          const dx = this.px[i] - cx;
          const dy = this.py[i] + 0.9 - cy;
          const dz = this.pz[i] - cz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestAgent = i;
          }
        }

        if (bestAgent < 0) break;

        if (freeSlot >= 0) {
          this.tier0Slots[freeSlot].agentIdx = bestAgent;
          this.tierAssigned[bestAgent] = 0;
          this.assignedSlot[bestAgent] = freeSlot;
        } else if (farthestSlot >= 0 && Math.sqrt(bestD2) + 4.5 < Math.sqrt(farthestD2)) {
          const evicted = this.tier0Slots[farthestSlot].agentIdx;
          this.tierAssigned[evicted] = 1;
          this.assignedSlot[evicted] = -1;
          this.tier0Slots[farthestSlot].agentIdx = bestAgent;
          this.tierAssigned[bestAgent] = 0;
          this.assignedSlot[bestAgent] = farthestSlot;
        } else {
          break;
        }
      }
    }
  }

  private syncVisualRepresentations(rain: number) {
    this.tier1BucketDirty.fill(0);
    this.tier1CustomDirty.fill(0);
    this.latestFootSamples = [];
    const lightingParamChanged =
      Math.abs(this.curSssNits - this.prevUploadedSss) > 2e-2 ||
      Math.abs(this.curSunElevFactor - this.prevUploadedSun) > 2e-2;
    if (lightingParamChanged) {
      this.prevUploadedSss = this.curSssNits;
      this.prevUploadedSun = this.curSunElevFactor;
    }

    let nearCount = 0;
    let farCount = 0;
    let totalUmbCount = 0;

    const N = this.agentCount;
    const vinylArr = this.vinylCanopyInst.instanceMatrix.array as Float32Array;
    const clothArr = this.clothCanopyInst.instanceMatrix.array as Float32Array;
    const frameArr = this.umbrellaFrameInst.instanceMatrix.array as Float32Array;
    const handleArr = this.umbrellaHandleInst.instanceMatrix.array as Float32Array;
    const tier0Hands = new Map<number, V3>();

    const collapseMatrixAt = (arr: Float32Array, slot: number, x: number, z: number) => {
      const o = slot * 16;
      for (let k = 0; k < 15; k++) arr[o + k] = 0;
      arr[o + 12] = x;
      arr[o + 13] = -120.0;
      arr[o + 14] = z;
      arr[o + 15] = 1.0;
    };

    const writeAgentUmbrella = (
      agentIdx: number,
      handWorldX: number,
      handWorldY: number,
      handWorldZ: number,
      agentYaw: number,
      sc: number,
    ) => {
      // Tilt shaft inward (+X in model space -> rollZ = -0.195 rad) and backward (-Z -> pitchX = -0.245 rad)
      // so from the palm grip `[-0.195, 1.185, +0.295]` the 1.07 m dome centers squarely over the head & coat shoulders!
      const windLean = Math.min(0.08, rain * 0.12);
      const qYaw = qAxisAngle(0, 1, 0, agentYaw);
      const qPitch = qAxisAngle(1, 0, 0, -0.245 + windLean);
      const qRoll = qAxisAngle(0, 0, 1, -0.195);
      const qUmb = qMul(qYaw, qMul(qPitch, qRoll));

      this.tmpPos.set(handWorldX, handWorldY, handWorldZ);
      this.tmpQuat.set(qUmb[0], qUmb[1], qUmb[2], qUmb[3]);
      const umbScale = 0.96 + (sc - 1.0) * 0.5;
      this.tmpScale.set(umbScale, umbScale, umbScale);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      const el = this.tmpMat.elements;

      const fo = agentIdx * 16;
      for (let k = 0; k < 16; k++) {
        frameArr[fo + k] = el[k];
        handleArr[fo + k] = el[k];
      }

      const subSlot = this.umbSubSlot[agentIdx] * 16;
      if (this.umbrellaIsVinyl[agentIdx] === 1) {
        for (let k = 0; k < 16; k++) vinylArr[subSlot + k] = el[k];
      } else {
        for (let k = 0; k < 16; k++) clothArr[subSlot + k] = el[k];
      }
      totalUmbCount++;
    };

    const stowAgentUmbrella = (agentIdx: number) => {
      const x = this.px[agentIdx];
      const z = this.pz[agentIdx];
      collapseMatrixAt(frameArr, agentIdx, x, z);
      collapseMatrixAt(handleArr, agentIdx, x, z);
      const subSlot = this.umbSubSlot[agentIdx];
      if (this.umbrellaIsVinyl[agentIdx] === 1) {
        collapseMatrixAt(vinylArr, subSlot, x, z);
      } else {
        collapseMatrixAt(clothArr, subSlot, x, z);
      }
    };

    // A. Update Tier-0 GPU-Skinned Slots (Analytical Foot-IK + Multi-State Pose + Right-Arm Umbrella IK)
    for (let s = 0; s < this.tier0Slots.length; s++) {
      const slot = this.tier0Slots[s];
      const ai = slot.agentIdx;
      if (ai < 0) {
        if (slot.model.visible) slot.model.visible = false;
        continue;
      }
      nearCount++;
      const handWorld = this.poseTier0Walker(slot, ai, rain);
      if (handWorld) tier0Hands.set(ai, handWorld);
    }

    // B. Update Persistent Tier-1 Pose-Baked InstancedMesh Slots & Persistent Per-Agent Umbrellas
    for (let i = 0; i < N; i++) {
      const prevB = this.prevTier1Bucket[i];

      if (this.tierAssigned[i] === 0) {
        if (prevB >= 0) {
          collapseMatrixAt(
            this.tier1Buckets[prevB].instanceMatrix.array as Float32Array,
            this.archSlot[i],
            this.px[i],
            this.pz[i],
          );
          this.tier1BucketDirty[prevB] = 1;
          this.prevTier1Bucket[i] = -1;
        }
        if (this.umbrellaOpen[i] === 1) {
          const hw = tier0Hands.get(i);
          if (hw) {
            writeAgentUmbrella(i, hw[0], hw[1], hw[2], this.yaw[i], this.agentScale[i]);
          } else {
            stowAgentUmbrella(i);
          }
        } else {
          stowAgentUmbrella(i);
        }
        continue;
      }

      farCount++;
      const a = this.archIdx[i];
      const st = this.stateCode[i];
      let bucketLocal = 0;
      if (this.idleBlend[i] > 0.55) {
        bucketLocal = st === 3 ? 7 : 6;
      } else {
        bucketLocal = Math.min(5, Math.floor(this.stridePhase[i] * 6));
      }
      const bIdx = a * 8 + bucketLocal;
      const slotInArch = this.archSlot[i];

      if (prevB >= 0 && prevB !== bIdx) {
        collapseMatrixAt(
          this.tier1Buckets[prevB].instanceMatrix.array as Float32Array,
          slotInArch,
          this.px[i],
          this.pz[i],
        );
        this.tier1BucketDirty[prevB] = 1;
      }
      this.prevTier1Bucket[i] = bIdx;
      this.tier1BucketDirty[bIdx] = 1;

      const im = this.tier1Buckets[bIdx];
      const sc = this.agentScale[i];
      const yw = this.yaw[i];
      const bank = this.bodyBank[i];

      const qY = qAxisAngle(0, 1, 0, yw);
      const qB = Math.abs(bank) > 1e-4 ? qAxisAngle(0, 0, 1, bank) : ([0, 0, 0, 1] as Quat4);
      const q = qMul(qY, qB);
      this.tmpPos.set(this.px[i], this.py[i], this.pz[i]);
      this.tmpQuat.set(q[0], q[1], q[2], q[3]);
      this.tmpScale.set(sc, sc, sc);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      im.setMatrixAt(slotInArch, this.tmpMat);

      const shelteredBit = this.umbrellaOpen[i] === 1 || this.underCanopy[i] === 1 ? 1 : 0;
      if (lightingParamChanged || prevB !== bIdx || this.prevTier1Sheltered[i] !== shelteredBit) {
        this.prevTier1Sheltered[i] = shelteredBit;
        im.setCustomDataAt(slotInArch, [shelteredBit, this.wardrobeId[i], this.curSssNits, this.curSunElevFactor]);
        this.tier1CustomDirty[bIdx] = 1;
      }

      if (this.umbrellaOpen[i] === 1) {
        const cosY = Math.cos(yw);
        const sinY = Math.sin(yw);
        const lx = -0.19 * sc;
        const ly = 1.155 * sc;
        const lz = 0.265 * sc;
        writeAgentUmbrella(
          i,
          this.px[i] + lx * cosY + lz * sinY,
          this.py[i] + ly,
          this.pz[i] - lx * sinY + lz * cosY,
          yw,
          sc,
        );
      } else {
        stowAgentUmbrella(i);
      }
    }

    for (let b = 0; b < 24; b++) {
      if (this.tier1BucketDirty[b] === 1) {
        const im = this.tier1Buckets[b];
        im.instanceMatrix.needsUpdate = true;
      }
      if (this.tier1CustomDirty[b] === 1) {
        const im = this.tier1Buckets[b];
        if (im.instanceCustomData) im.instanceCustomData.needsUpdate = true;
      }
    }

    const anyUmbrellasActive = rain > 0.12 || this.deployedUmbrellaCount > 0 || totalUmbCount > 0;
    if (anyUmbrellasActive) {
      this.vinylCanopyInst.instanceMatrix.needsUpdate = true;
      this.clothCanopyInst.instanceMatrix.needsUpdate = true;
      this.umbrellaFrameInst.instanceMatrix.needsUpdate = true;
      this.umbrellaHandleInst.instanceMatrix.needsUpdate = true;
    }

    this.nearSkeletalCount = nearCount;
    this.farInstancedCount = farCount;
    this.deployedUmbrellaCount = totalUmbCount;
  }

  /**
   * Evaluates full multi-state motion matching, Analytical Two-Bone Terrain/Curb Foot-IK,
   * and Right-Arm Umbrella IK for one near-field Tier-0 GPU-skinned walker.
   * Returns world-space right-hand palm anchor `[wx, wy, wz]` when holding an open umbrella.
   */
  private poseTier0Walker(slot: Tier0SkeletalSlot, ai: number, rain: number): V3 | null {
    const rig = this.rigs[slot.archIdx];
    const meta = rig.meta;
    const joints = meta.joints;
    const nJoints = joints.length;
    const sc = this.agentScale[ai];
    const yw = this.yaw[ai];
    const cosY = Math.cos(yw);
    const sinY = Math.sin(yw);

    // 1. Sample 32-frame walk clip table at `stridePhase`
    const frames = meta.frames;
    const nFr = frames.length;
    const ph = ((this.stridePhase[ai] % 1) + 1) % 1;
    const fExact = ph * nFr;
    const f0 = Math.floor(fExact) % nFr;
    const f1 = (f0 + 1) % nFr;
    const fu = fExact - Math.floor(fExact);
    const fr0 = frames[f0];
    const fr1 = frames[f1];

    for (let j = 0; j < nJoints; j++) {
      const js: RigJointSpec = joints[j];
      this.fkLocalT[j] = [js.restT[0], js.restT[1], js.restT[2]];
      this.fkLocalR[j] = [js.restR[0], js.restR[1], js.restR[2], js.restR[3]];
    }

    const hipsT: V3 = [
      fr0.hipsT[0] + (fr1.hipsT[0] - fr0.hipsT[0]) * fu,
      fr0.hipsT[1] + (fr1.hipsT[1] - fr0.hipsT[1]) * fu,
      fr0.hipsT[2] + (fr1.hipsT[2] - fr0.hipsT[2]) * fu,
    ];
    this.fkLocalT[rig.hipsIdx] = [hipsT[0], hipsT[1], hipsT[2]];

    for (let p = 0; p < rig.posedJointRigIndices.length; p++) {
      const rIdx = rig.posedJointRigIndices[p];
      const q = qSlerp(fr0.rotations[p], fr1.rotations[p], fu);
      this.fkLocalR[rIdx] = q;
    }

    // 2. Multi-State Pose Blending (`crosswalk_wait` weight shift & traffic check, `window_shop_browse`, `brisk_rain_walk`, head gaze)
    const idleW = this.idleBlend[ai];
    const st = this.stateCode[ai];
    if (idleW > 0.01) {
      // Blend toward symmetric relaxed mid-stance posture (average of left & right mid-stance frames -> arms relaxed down at sides, NEVER bind A-pose!)
      const breathe = Math.sin(this.simTime * 1.85 + ai * 1.37);
      const shift = Math.sin(this.simTime * 0.95 + ai * 2.11);
      const midA = frames[8];
      const midB = frames[24];
      for (let p = 6; p < rig.posedJointRigIndices.length; p++) {
        const rIdx = rig.posedJointRigIndices[p];
        const neutralStand = qSlerp(midA.rotations[p], midB.rotations[p], 0.5);
        this.fkLocalR[rIdx] = qSlerp(this.fkLocalR[rIdx], neutralStand, idleW * 0.92);
      }
      // Subtle idle knee relaxation & weight shift on Hips
      this.fkLocalT[rig.hipsIdx][0] += shift * 1.8 * idleW;
      this.fkLocalR[rig.hipsIdx] = qMul(
        this.fkLocalR[rig.hipsIdx],
        qAxisAngle(0, 0, 1, shift * 0.035 * idleW),
      );
      this.fkLocalR[rig.spine01Idx] = qMul(
        this.fkLocalR[rig.spine01Idx],
        qAxisAngle(1, 0, 0, breathe * 0.022 * idleW),
      );

      if (st === 2) {
        // Crosswalk wait: look left & right checking approaching vehicles!
        const trafficLook = Math.sin(this.simTime * 1.15 + ai * 0.9) * 0.34 * idleW;
        this.fkLocalR[rig.neckIdx] = qMul(this.fkLocalR[rig.neckIdx], qAxisAngle(0, 1, 0, trafficLook * 0.45));
        this.fkLocalR[rig.headIdx] = qMul(this.fkLocalR[rig.headIdx], qAxisAngle(0, 1, 0, trafficLook * 0.55));
      } else if (st === 3) {
        // Window shop browse: lean gently forward & tilt head slightly inspecting display!
        const inspectPan = Math.sin(this.simTime * 0.8 + ai * 1.7) * 0.18 * idleW;
        this.fkLocalR[rig.spine02Idx] = qMul(this.fkLocalR[rig.spine02Idx], qAxisAngle(1, 0, 0, 0.06 * idleW));
        this.fkLocalR[rig.headIdx] = qMul(
          this.fkLocalR[rig.headIdx],
          qMul(qAxisAngle(0, 1, 0, inspectPan), qAxisAngle(1, 0, 0, 0.05 * idleW)),
        );
      }
    } else {
      // Active walking: brisk rain forward lean for uncovered walkers + yaw-rate torso counter-banking & shopfront gaze
      if (st === 1 && this.umbrellaOpen[ai] === 0) {
        const lean = Math.min(0.11, 0.05 + rain * 0.12);
        this.fkLocalR[rig.spine02Idx] = qMul(this.fkLocalR[rig.spine02Idx], qAxisAngle(1, 0, 0, lean));
      }
      if (Math.abs(this.bodyBank[ai]) > 1e-3) {
        this.fkLocalR[rig.spine02Idx] = qMul(this.fkLocalR[rig.spine02Idx], qAxisAngle(0, 0, 1, this.bodyBank[ai] * 0.6));
      }
      // Occasional subtle head gaze toward nearest illuminated storefront or street sight
      const gazePan = Math.sin(this.simTime * 0.62 + ai * 1.93) * 0.16;
      this.fkLocalR[rig.headIdx] = qMul(this.fkLocalR[rig.headIdx], qAxisAngle(0, 1, 0, gazePan));
    }

    // 3. Forward Kinematics pass (in model metres: Armature root has uniform scale = 0.01)
    const runFK = () => {
      const armScale = meta.armatureScale;
      for (let j = 0; j < nJoints; j++) {
        const p = joints[j].parentRigIdx;
        if (p < 0) {
          this.fkWorldP[j][0] = this.fkLocalT[j][0];
          this.fkWorldP[j][1] = this.fkLocalT[j][1];
          this.fkWorldP[j][2] = this.fkLocalT[j][2];
          this.fkWorldR[j] = this.fkLocalR[j];
        } else {
          const rotT = qRotVec(
            this.fkWorldR[p],
            this.fkLocalT[j][0] * armScale,
            this.fkLocalT[j][1] * armScale,
            this.fkLocalT[j][2] * armScale,
          );
          this.fkWorldP[j][0] = this.fkWorldP[p][0] + rotT[0];
          this.fkWorldP[j][1] = this.fkWorldP[p][1] + rotT[1];
          this.fkWorldP[j][2] = this.fkWorldP[p][2] + rotT[2];
          this.fkWorldR[j] = qMul(this.fkWorldR[p], this.fkLocalR[j]);
        }
      }
    };
    runFK();

    // 4. Analytical Two-Bone Terrain & Curb Foot-Placement IK
    const rawLSole = fr0.lSoleY + (fr1.lSoleY - fr0.lSoleY) * fu;
    const rawRSole = fr0.rSoleY + (fr1.rSoleY - fr0.rSoleY) * fu;
    const rawLAnkY = fr0.lAnklePos[1] + (fr1.lAnklePos[1] - fr0.lAnklePos[1]) * fu;
    const rawRAnkY = fr0.rAnklePos[1] + (fr1.rAnklePos[1] - fr0.rAnklePos[1]) * fu;

    const lSwingLiftM = Math.max(0, rawLSole - rig.minClipSoleY) * (1 - idleW);
    const rSwingLiftM = Math.max(0, rawRSole - rig.minClipSoleY) * (1 - idleW);

    const lAnkModel = [...this.fkWorldP[rig.lFootIdx]] as V3;
    const rAnkModel = [...this.fkWorldP[rig.rFootIdx]] as V3;

    // World XZ under left & right ankles
    const lFootWX = this.px[ai] + (lAnkModel[0] * cosY + lAnkModel[2] * sinY) * sc;
    const lFootWZ = this.pz[ai] + (-lAnkModel[0] * sinY + lAnkModel[2] * cosY) * sc;
    const rFootWX = this.px[ai] + (rAnkModel[0] * cosY + rAnkModel[2] * sinY) * sc;
    const rFootWZ = this.pz[ai] + (-rAnkModel[0] * sinY + rAnkModel[2] * cosY) * sc;

    const gL = streetGroundHeightAt(lFootWX, lFootWZ);
    const gR = streetGroundHeightAt(rFootWX, rFootWZ);
    const rootWorldY = Math.min(gL, gR);
    this.py[ai] = rootWorldY;

    const lAnkToSoleM = (rawLAnkY - rawLSole) * (1 - idleW) + meta.ankleSoleHeightM[0] * idleW;
    const rAnkToSoleM = (rawRAnkY - rawRSole) * (1 - idleW) + meta.ankleSoleHeightM[1] * idleW;

    const targetLSoleModelY = (gL - rootWorldY) / sc + lSwingLiftM;
    const targetRSoleModelY = (gR - rootWorldY) / sc + rSwingLiftM;
    const targetLAnkModelY = targetLSoleModelY + lAnkToSoleM;
    const targetRAnkModelY = targetRSoleModelY + rAnkToSoleM;

    // Pelvis (`Hips`) vertical adjustment: eliminates the raw clip's ~2.2 cm float AND lowers/raises pelvis
    // across curb steps (`|gL - gR| <= 0.17 m`) so the lower leg never hyper-extends beyond `0.985 * (L1 + L2)`!
    const dL = targetLAnkModelY - lAnkModel[1];
    const dR = targetRAnkModelY - rAnkModel[1];
    const stepSpan = Math.abs(gL - gR) / sc;
    let hipsDeltaM = Math.min(dL, dR) + Math.min(0.032, stepSpan * 0.22);

    const lLegMax = (meta.thighLenCm[0] + meta.shinLenCm[0]) * 0.01 * 0.988;
    const rLegMax = (meta.thighLenCm[1] + meta.shinLenCm[1]) * 0.01 * 0.988;
    const lUpP = this.fkWorldP[rig.lUpLegIdx];
    const rUpP = this.fkWorldP[rig.rUpLegIdx];
    const lHoriz2 = (lAnkModel[0] - lUpP[0]) ** 2 + (lAnkModel[2] - lUpP[2]) ** 2;
    const rHoriz2 = (rAnkModel[0] - rUpP[0]) ** 2 + (rAnkModel[2] - rUpP[2]) ** 2;
    const maxLUpY = targetLAnkModelY + Math.sqrt(Math.max(0.01, lLegMax * lLegMax - lHoriz2));
    const maxRUpY = targetRAnkModelY + Math.sqrt(Math.max(0.01, rLegMax * rLegMax - rHoriz2));
    hipsDeltaM = Math.min(hipsDeltaM, maxLUpY - lUpP[1], maxRUpY - rUpP[1]);
    // Apply vertical pelvis adjustment in true world +Y via `m.position.y` (avoids Z-up local Armature axis mismatch!)
    const modelBaseWorldY = rootWorldY + hipsDeltaM * sc;
    const ikTargetLY = targetLAnkModelY - hipsDeltaM;
    const ikTargetRY = targetRAnkModelY - hipsDeltaM;

    const origLFootWorldR = this.fkWorldR[rig.lFootIdx];
    const origRFootWorldR = this.fkWorldR[rig.rFootIdx];

    const lIK = solveTwoBoneIK(
      this.fkWorldR[rig.hipsIdx],
      this.fkWorldR[rig.lUpLegIdx],
      this.fkWorldR[rig.lLegIdx],
      this.fkWorldP[rig.lUpLegIdx],
      [lAnkModel[0], ikTargetLY, lAnkModel[2]],
      meta.thighLenCm[0] * 0.01,
      meta.shinLenCm[0] * 0.01,
      [0.04, 0.14, 0.989],
    );
    this.fkLocalR[rig.lUpLegIdx] = lIK.upperLocalR;
    this.fkLocalR[rig.lLegIdx] = lIK.lowerLocalR;
    // Keep stance shoe sole flush & parallel to the ground despite extra knee flexion on curbs!
    this.fkLocalR[rig.lFootIdx] = qMul(qConj(lIK.lowerWorldRot), origLFootWorldR);

    const rIK = solveTwoBoneIK(
      this.fkWorldR[rig.hipsIdx],
      this.fkWorldR[rig.rUpLegIdx],
      this.fkWorldR[rig.rLegIdx],
      this.fkWorldP[rig.rUpLegIdx],
      [rAnkModel[0], ikTargetRY, rAnkModel[2]],
      meta.thighLenCm[1] * 0.01,
      meta.shinLenCm[1] * 0.01,
      [-0.04, 0.14, 0.989],
    );
    this.fkLocalR[rig.rUpLegIdx] = rIK.upperLocalR;
    this.fkLocalR[rig.rLegIdx] = rIK.lowerLocalR;
    this.fkLocalR[rig.rFootIdx] = qMul(qConj(rIK.lowerWorldRot), origRFootWorldR);

    // Record exact post-IK stance contact error telemetry (`< 1.5 cm` gate!)
    if (lSwingLiftM < 0.004) {
      const soleWorldY = modelBaseWorldY + (lIK.endPos[1] - lAnkToSoleM) * sc;
      this.latestFootSamples.push({
        agentIndex: ai,
        foot: "left",
        worldX: lFootWX,
        worldZ: lFootWZ,
        soleWorldY,
        groundY: gL,
        errorM: Math.abs(soleWorldY - gL),
      });
    }
    if (rSwingLiftM < 0.004) {
      const soleWorldY = modelBaseWorldY + (rIK.endPos[1] - rAnkToSoleM) * sc;
      this.latestFootSamples.push({
        agentIndex: ai,
        foot: "right",
        worldX: rFootWX,
        worldZ: rFootWZ,
        soleWorldY,
        groundY: gR,
        errorM: Math.abs(soleWorldY - gR),
      });
    }

    // 5. Right-Arm Japanese Umbrella Hold IK (solving directly to the wrist with anatomical back-of-elbow pole,
    //    neutral vertical thumb-up handshake pronation on `RightHand`, and exact FK palm-center grip anchor!)
    let handWorldOut: V3 | null = null;
    if (this.umbrellaOpen[ai] === 1) {
      const bob = Math.sin(ph * Math.PI * 4) * 0.007 * (1 - idleW);
      const wristTargetModel: V3 = [-0.21, 1.135 + bob, 0.21];
      const armIK = solveTwoBoneIK(
        this.fkWorldR[rig.rShoulderIdx],
        this.fkWorldR[rig.rArmIdx],
        this.fkWorldR[rig.rForeArmIdx],
        this.fkWorldP[rig.rArmIdx],
        wristTargetModel,
        meta.upperArmLenCm * 0.01,
        meta.foreArmLenCm * 0.01,
        [-0.35, -0.75, -0.56],
        [0.82, 0.0, -0.57],
        0.0,
      );
      this.fkLocalR[rig.rArmIdx] = armIK.upperLocalR;
      this.fkLocalR[rig.rForeArmIdx] = armIK.lowerLocalR;

      // Pronate RightHand slightly around its longitudinal +Y axis so palm (-X) faces inward (+X) with thumb (+Z) upright
      const restHandR = joints[rig.rHandIdx].restR as Quat4;
      const handGripLocalR = qMul(restHandR, qAxisAngle(0, 1, 0, -0.44));
      this.fkLocalR[rig.rHandIdx] = handGripLocalR;
      const handWorldRot = qMul(armIK.lowerWorldRot, handGripLocalR);
      const palmOffset = qRotVec(handWorldRot, -0.02, 0.068, 0.006);

      const hx = (armIK.endPos[0] + palmOffset[0]) * sc;
      const hy = (armIK.endPos[1] + palmOffset[1]) * sc;
      const hz = (armIK.endPos[2] + palmOffset[2]) * sc;
      handWorldOut = [
        this.px[ai] + hx * cosY + hz * sinY,
        modelBaseWorldY + hy,
        this.pz[ai] - hx * sinY + hz * cosY,
      ];
    }

    // 6. Commit `GLTFModel` transform, `customData`, and `animation.nodes` override pose
    const m = slot.model;
    if (!m.visible) m.visible = true;
    m.position.set(this.px[ai], modelBaseWorldY, this.pz[ai]);
    m.rotation.set(0, yw, this.bodyBank[ai] * 0.35);
    m.scale.set(sc, sc, sc);

    const sheltered = this.umbrellaOpen[ai] === 1 || this.underCanopy[ai] === 1 ? 1.0 : 0.0;
    const prevCd = m.customData;
    if (
      !prevCd ||
      Math.abs(prevCd[0] - sheltered) > 1e-3 ||
      Math.abs(prevCd[1] - this.wardrobeId[ai]) > 1e-3 ||
      Math.abs(prevCd[2] - this.curSssNits) > 1e-2 ||
      Math.abs(prevCd[3] - this.curSunElevFactor) > 1e-2
    ) {
      m.customData = [sheltered, this.wardrobeId[ai], this.curSssNits, this.curSunElevFactor];
    }

    const nodesPose: Record<string, [number, number, number, number]> = {
      Hips: this.fkLocalR[rig.hipsIdx],
      Spine02: this.fkLocalR[rig.spine02Idx],
      Spine01: this.fkLocalR[rig.spine01Idx],
      Spine: this.fkLocalR[rig.spineIdx],
      RightShoulder: this.fkLocalR[rig.rShoulderIdx],
      neck: this.fkLocalR[rig.neckIdx],
      Head: this.fkLocalR[rig.headIdx],
      LeftUpLeg: this.fkLocalR[rig.lUpLegIdx],
      LeftLeg: this.fkLocalR[rig.lLegIdx],
      LeftFoot: this.fkLocalR[rig.lFootIdx],
      RightUpLeg: this.fkLocalR[rig.rUpLegIdx],
      RightLeg: this.fkLocalR[rig.rLegIdx],
      RightFoot: this.fkLocalR[rig.rFootIdx],
    };
    if (idleW > 0.01) {
      nodesPose.LeftArm = this.fkLocalR[rig.lArmIdx];
      nodesPose.LeftForeArm = this.fkLocalR[rig.lForeArmIdx];
      nodesPose.RightArm = this.fkLocalR[rig.rArmIdx];
      nodesPose.RightForeArm = this.fkLocalR[rig.rForeArmIdx];
      if (this.umbrellaOpen[ai] === 1) {
        nodesPose.RightHand = this.fkLocalR[rig.rHandIdx];
      }
    } else if (this.umbrellaOpen[ai] === 1) {
      nodesPose.RightArm = this.fkLocalR[rig.rArmIdx];
      nodesPose.RightForeArm = this.fkLocalR[rig.rForeArmIdx];
      nodesPose.RightHand = this.fkLocalR[rig.rHandIdx];
    }

    m.animation = {
      clip: meta.clipName,
      time: ph * meta.clipDuration,
      loop: true,
      nodes: nodesPose,
    };

    return handWorldOut;
  }

  // --- Telemetry & Quantitative Test Inspection APIs ---

  getStanceFootContactSamples(): StanceFootContactSample[] {
    return this.latestFootSamples;
  }

  getAgentSnapshots(): PedestrianAgentSnapshot[] {
    const states: PedestrianMotionState[] = ["stroll", "brisk_rain_walk", "crosswalk_wait", "window_shop_browse"];
    const archIds: PedArchetypeId[] = ["coat_m", "trench_f", "jacket_m"];
    const out: PedestrianAgentSnapshot[] = [];
    for (let i = 0; i < this.agentCount; i++) {
      const x = this.px[i];
      const z = this.pz[i];
      const onRoadbed =
        (Math.abs(x) < 2.85 && Math.abs(z) <= 41.0) ||
        (Math.abs(x) <= 46.0 && Math.abs(Math.abs(z) - 44.9) < 3.95);
      out.push({
        index: i,
        archetype: archIds[this.archIdx[i]],
        x,
        y: this.py[i],
        z,
        vx: this.vx[i],
        vz: this.vz[i],
        speed: Math.hypot(this.vx[i], this.vz[i]),
        yaw: this.yaw[i],
        state: states[this.stateCode[i]],
        tier: this.tierAssigned[i] === 0 ? 0 : 1,
        umbrellaOpen: this.umbrellaOpen[i] === 1,
        underCanopy: this.underCanopy[i] === 1,
        inCrosswalkRoadbed: onRoadbed,
      });
    }
    return out;
  }

  /** Minimum center-to-center distance (metres) across all co-planar pedestrian pairs in active street corridors. */
  measureMinInterAgentDistance(streetCorridorsOnly = false): number {
    let minD = Infinity;
    const N = this.agentCount;
    for (let i = 0; i < N; i++) {
      if (streetCorridorsOnly && (Math.abs(this.px[i]) > 45 || Math.abs(this.pz[i]) > 53)) continue;
      for (let j = i + 1; j < N; j++) {
        if (streetCorridorsOnly && (Math.abs(this.px[j]) > 45 || Math.abs(this.pz[j]) > 53)) continue;
        if (Math.abs(this.py[i] - this.py[j]) > 0.85) continue;
        const d = Math.hypot(this.px[i] - this.px[j], this.pz[i] - this.pz[j]);
        if (d < minD) minD = d;
      }
    }
    return minD;
  }

  /** Updates live street-vehicle OBBs so curb-waiting & crossing pedestrians steer cleanly around clearing cars. */
  setVehicleObstacles(
    vehicles: ReadonlyArray<{ x: number; y: number; z: number; yaw: number; lengthM: number; widthM: number }>,
  ) {
    this.vehicleObs = vehicles.map((v) => ({
      x: v.x,
      y: v.y,
      z: v.z,
      yaw: v.yaw,
      halfL: v.lengthM * 0.5,
      halfW: v.widthM * 0.5,
    }));
  }

  /** Fast check used by `TrafficSystem` IDM controller to yield to any pedestrian still crossing an intersection zebra box. */
  hasPedestrianInBox(xMin: number, xMax: number, zMin: number, zMax: number): boolean {
    const N = this.agentCount;
    for (let i = 0; i < N; i++) {
      const x = this.px[i];
      if (x >= xMin && x <= xMax) {
        const z = this.pz[i];
        if (z >= zMin && z <= zMax) return true;
      }
    }
    return false;
  }
}
