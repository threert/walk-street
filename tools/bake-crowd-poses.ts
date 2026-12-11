// Offline Phase 3 Baker (`tools/bake-crowd-poses.ts`):
//   1. Extracts shared PBR textures (`diff`, `mr`, `nor`) from `meshy/jp_ped_{coat_m,trench_f,jacket_m}_walk.glb`
//      and `meshy/jp_sedan.glb` into `clusters/tex/`.
//   2. Skins 8 pose buckets per commuter archetype (6 walk-cycle stride phases + 2 natural standing/browsing idle poses)
//      using the exact glTF LBS equations of `engine/renderer/src/skin.rs`, aligns stance shoe soles flush to `y = 0.000 m`,
//      simplifies via 5D UV-Attribute QEM (`qemSimplifyMesh`) with zero UV seam tearing into `clusters/crowd-poses.bin`,
//      and exports exact per-archetype joint hierarchies, shoe-sole offsets, and 32-frame clip tables into
//      `clusters/crowd-poses.json` for millimeter-accurate runtime Analytical Two-Bone Terrain Foot-IK & Umbrella Arm-IK.
//   3. Topologically separates `meshy/jp_sedan.glb` into its exact 5 disjoint connected components (11.6k-tri PBR chassis
//      + 4 treaded alloy wheels centered at their axle hubs) into `clusters/vehicle-parts.bin` & `clusters/vehicle-parts.json`.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseGlbAsset, partitionIntoMeshlets, qemSimplifyMesh, type QemInputMesh } from "./qem-simplify.ts";

export type PedArchetypeId = "coat_m" | "trench_f" | "jacket_m";

export interface BakedPoseBucketMeta {
  bucket: number;
  kind: "walk" | "idle_wait" | "idle_browse";
  phase: number;
  vertCount: number;
  idxCount: number;
  triCount: number;
  byteOffset: number;
  byteLength: number;
  /** Model-space right-hand palm anchor `[x, y, z]` (metres) for Tier-1 instanced umbrellas. */
  rightHandPos: [number, number, number];
}

export interface RigJointSpec {
  name: string;
  nodeIdx: number;
  parentRigIdx: number; // -1 for root
  restT: [number, number, number];
  restR: [number, number, number, number];
  restS: [number, number, number];
}

export interface SampledRigFrame {
  hipsT: [number, number, number];
  /** Quaternion `[x, y, z, w]` for each joint in `posedJointNames` order. */
  rotations: [number, number, number, number][];
  /** Exact skinned lowest shoe-sole Y (metres) and ankle Y (metres) in un-adjusted clip pose. */
  lSoleY: number;
  rSoleY: number;
  lAnklePos: [number, number, number];
  rAnklePos: [number, number, number];
}

export interface BakedPedArchetypeMeta {
  id: PedArchetypeId;
  uri: string;
  diffTex: string;
  mrTex: string;
  norTex: string;
  heightM: number;
  clipName: string;
  clipDuration: number;
  armatureScale: number;
  joints: RigJointSpec[];
  posedJointNames: string[];
  thighLenCm: [left: number, right: number];
  shinLenCm: [left: number, right: number];
  upperArmLenCm: number;
  foreArmLenCm: number;
  /** Mean vertical distance `(ankleY - soleMinY)` in model metres during flat stance. */
  ankleSoleHeightM: [left: number, right: number];
  frames: SampledRigFrame[];
  buckets: BakedPoseBucketMeta[];
}

export interface CrowdPosesManifest {
  version: 1;
  binFile: "clusters/crowd-poses.bin";
  bucketsPerArchetype: number;
  archetypes: BakedPedArchetypeMeta[];
}

export interface VehiclePartSlice {
  vertCount: number;
  idxCount: number;
  triCount: number;
  byteOffset: number;
  byteLength: number;
}

export interface VehiclePartsManifest {
  version: 1;
  binFile: "clusters/vehicle-parts.bin";
  diffTex: string;
  mrTex: string;
  norTex: string;
  frontAxleX: number;
  rearAxleX: number;
  axleY: number;
  trackHalfZ: number;
  wheelRadius: number;
  chassisMinY: number;
  chassis: VehiclePartSlice;
  wheelLeft: VehiclePartSlice;
  wheelRight: VehiclePartSlice;
}

// --- Minimal glTF skinning math matching `engine/renderer/src/skin.rs` ---
type Quat4 = [number, number, number, number];
type Vec3 = [number, number, number];

function qNorm(q: Quat4): Quat4 {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

function qMul(a: Quat4, b: Quat4): Quat4 {
  return qNorm([
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ]);
}

function qSlerp(a: ArrayLike<number>, b: ArrayLike<number>, t: number): Quat4 {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  if (dot < 0) {
    dot = -dot;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  if (dot > 0.9995) {
    return qNorm([a[0] + (bx - a[0]) * t, a[1] + (by - a[1]) * t, a[2] + (bz - a[2]) * t, a[3] + (bw - a[3]) * t]);
  }
  const th0 = Math.acos(Math.min(1, dot));
  const th = th0 * t;
  const sin0 = Math.sin(th0);
  const s0 = Math.cos(th) - (dot * Math.sin(th)) / sin0;
  const s1 = Math.sin(th) / sin0;
  return qNorm([a[0] * s0 + bx * s1, a[1] * s0 + by * s1, a[2] * s0 + bz * s1, a[3] * s0 + bw * s1]);
}

function qAxisAngle(ax: number, ay: number, az: number, rad: number): Quat4 {
  const half = rad * 0.5;
  const s = Math.sin(half);
  return qNorm([ax * s, ay * s, az * s, Math.cos(half)]);
}

function mat4TRS(t: Vec3, r: Quat4, s: Vec3): Float64Array {
  const [x, y, z, w] = r;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const m = new Float64Array(16);
  m[0] = (1 - (yy + zz)) * s[0];
  m[1] = (xy + wz) * s[0];
  m[2] = (xz - wy) * s[0];
  m[4] = (xy - wz) * s[1];
  m[5] = (1 - (xx + zz)) * s[1];
  m[6] = (yz + wx) * s[1];
  m[8] = (xz + wy) * s[2];
  m[9] = (yz - wx) * s[2];
  m[10] = (1 - (xx + yy)) * s[2];
  m[12] = t[0];
  m[13] = t[1];
  m[14] = t[2];
  m[15] = 1;
  return m;
}

function mat4Mul(a: ArrayLike<number>, b: ArrayLike<number>): Float64Array {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function packCompactGeo(pos: Float32Array, nrm: Float32Array, uvs: Float32Array, idx: Uint32Array): Buffer {
  const vc = (pos.length / 3) | 0;
  const ic = idx.length;
  const nrmI16Len = (vc * 3 + 1) & ~1;
  const nrmI16 = new Int16Array(nrmI16Len);
  for (let i = 0; i < vc * 3; i++) {
    nrmI16[i] = Math.round(Math.max(-1, Math.min(1, nrm[i] || 0)) * 32767);
  }
  const idxU16Len = (ic + 1) & ~1;
  const u16 = new Uint16Array(idxU16Len);
  for (let i = 0; i < ic; i++) u16[i] = idx[i];
  return Buffer.concat([
    Buffer.from(pos.buffer, pos.byteOffset, pos.byteLength),
    Buffer.from(uvs.buffer, uvs.byteOffset, uvs.byteLength),
    Buffer.from(nrmI16.buffer, nrmI16.byteOffset, nrmI16.byteLength),
    Buffer.from(u16.buffer, u16.byteOffset, u16.byteLength),
  ]);
}

const POSED_JOINTS = [
  "Hips",
  "Spine02",
  "Spine01",
  "Spine",
  "neck",
  "Head",
  "LeftUpLeg",
  "LeftLeg",
  "LeftFoot",
  "RightUpLeg",
  "RightLeg",
  "RightFoot",
  "RightShoulder",
  "RightArm",
  "RightForeArm",
  "RightHand",
  "LeftShoulder",
  "LeftArm",
  "LeftForeArm",
  "LeftHand",
];

const PED_SPECS: Array<{ id: PedArchetypeId; file: string }> = [
  { id: "coat_m", file: "meshy/jp_ped_coat_m_walk.glb" },
  { id: "trench_f", file: "meshy/jp_ped_trench_f_walk.glb" },
  { id: "jacket_m", file: "meshy/jp_ped_jacket_m_walk.glb" },
];

export function bakeCrowdAndVehiclesToDisk(rootDir: string): {
  crowd: CrowdPosesManifest;
  vehicles: VehiclePartsManifest;
} {
  const t0 = performance.now();
  const outDir = join(rootDir, "clusters");
  const texDir = join(outDir, "tex");
  mkdirSync(texDir, { recursive: true });

  const crowdChunks: Buffer[] = [];
  let crowdOffset = 0;
  const appendCrowd = (buf: Buffer) => {
    const offset = crowdOffset;
    const length = buf.byteLength;
    crowdChunks.push(buf);
    const pad = ((length + 3) & ~3) - length;
    if (pad > 0) crowdChunks.push(Buffer.alloc(pad, 0));
    crowdOffset += length + pad;
    return { offset, length };
  };

  const archetypes: BakedPedArchetypeMeta[] = [];

  for (const spec of PED_SPECS) {
    const rawBuf = readFileSync(join(rootDir, spec.file));
    const parsed = parseGlbAsset(rawBuf);

    // 1. Write shared 1K PBR texture maps
    const diffRel = `clusters/tex/jp_ped_${spec.id}_diff.jpg`;
    const mrRel = `clusters/tex/jp_ped_${spec.id}_mr.jpg`;
    const norRel = `clusters/tex/jp_ped_${spec.id}_nor.jpg`;
    if (parsed.baseColorImageIdx >= 0) {
      writeFileSync(join(rootDir, diffRel), parsed.images[parsed.baseColorImageIdx].bytes);
    }
    if (parsed.metallicRoughnessImageIdx >= 0) {
      writeFileSync(join(rootDir, mrRel), parsed.images[parsed.metallicRoughnessImageIdx].bytes);
    }
    if (parsed.normalImageIdx >= 0) {
      writeFileSync(join(rootDir, norRel), parsed.images[parsed.normalImageIdx].bytes);
    }

    // 2. Parse full glTF skeleton, animation channels & skin attributes
    const jsonLen = rawBuf.readUInt32LE(12);
    const gltf = JSON.parse(rawBuf.subarray(20, 20 + jsonLen).toString("utf8"));
    const bin = rawBuf.subarray(20 + jsonLen + 8);
    const readAcc = (accIdx: number) => {
      const acc = gltf.accessors[accIdx];
      const bv = gltf.bufferViews[acc.bufferView];
      const off = (bv.byteOffset || 0) + (acc.byteOffset || 0);
      const comps = ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 } as Record<string, number>)[acc.type];
      if (acc.componentType === 5126) return new Float32Array(bin.buffer, bin.byteOffset + off, acc.count * comps);
      if (acc.componentType === 5123) return new Uint16Array(bin.buffer, bin.byteOffset + off, acc.count * comps);
      if (acc.componentType === 5125) return new Uint32Array(bin.buffer, bin.byteOffset + off, acc.count * comps);
      return new Uint8Array(bin.buffer, bin.byteOffset + off, acc.count * comps);
    };

    const nodes: Array<{
      name?: string;
      children?: number[];
      translation?: Vec3;
      rotation?: Quat4;
      scale?: Vec3;
    }> = gltf.nodes;

    const parents = new Array<number | null>(nodes.length).fill(null);
    nodes.forEach((n, idx) => (n.children || []).forEach((c) => (parents[c] = idx)));
    const byName = new Map<string, number>();
    nodes.forEach((n, idx) => {
      if (n.name) byName.set(n.name, idx);
    });

    const skin = gltf.skins[0];
    const skinJoints: number[] = skin.joints;
    const ibmRaw = readAcc(skin.inverseBindMatrices) as Float32Array;
    const ibms: Float64Array[] = [];
    for (let k = 0; k < skinJoints.length; k++) {
      const m = new Float64Array(16);
      for (let j = 0; j < 16; j++) m[j] = ibmRaw[k * 16 + j];
      ibms.push(m);
    }

    const prim = gltf.meshes[0].primitives[0];
    const restPos = readAcc(prim.attributes.POSITION) as Float32Array;
    const restNrm = readAcc(prim.attributes.NORMAL) as Float32Array;
    const restUv = readAcc(prim.attributes.TEXCOORD_0) as Float32Array;
    const rawIdx = readAcc(prim.indices);
    const triIdx = rawIdx instanceof Uint32Array ? rawIdx : Uint32Array.from(rawIdx);
    const jointsAttr = readAcc(prim.attributes.JOINTS_0);
    const weightsAttr = readAcc(prim.attributes.WEIGHTS_0) as Float32Array;

    let maxRestY = 0;
    for (let i = 1; i < restPos.length; i += 3) if (restPos[i] > maxRestY) maxRestY = restPos[i];

    const anim = gltf.animations[0];
    const clipName: string = anim.name || "#0";
    const channels = anim.channels.map((ch: { sampler: number; target: { node: number; path: string } }) => {
      const samp = anim.samplers[ch.sampler];
      return {
        node: ch.target.node,
        path: ch.target.path as "translation" | "rotation" | "scale",
        times: readAcc(samp.input) as Float32Array,
        vals: readAcc(samp.output) as Float32Array,
      };
    });
    let clipDuration = 0;
    for (const ch of channels) {
      const last = ch.times[ch.times.length - 1];
      if (last > clipDuration) clipDuration = last;
    }

    const evalPose = (
      clipTime: number | null,
      overrides?: Record<string, { t?: Vec3; r: Quat4 }>,
    ) => {
      const local = nodes.map((n) => ({
        t: (n.translation ? [...n.translation] : [0, 0, 0]) as Vec3,
        r: (n.rotation ? qNorm([...n.rotation] as Quat4) : [0, 0, 0, 1]) as Quat4,
        s: (n.scale ? [...n.scale] : [1, 1, 1]) as Vec3,
      }));
      if (clipTime !== null) {
        const t = ((clipTime % clipDuration) + clipDuration) % clipDuration;
        for (const ch of channels) {
          const ts = ch.times;
          let k = 0;
          while (k + 1 < ts.length && ts[k + 1] <= t) k++;
          const k1 = Math.min(ts.length - 1, k + 1);
          const dt = ts[k1] - ts[k];
          const u = dt > 0 ? Math.max(0, Math.min(1, (t - ts[k]) / dt)) : 0;
          if (ch.path === "rotation") {
            local[ch.node].r = qSlerp(ch.vals.subarray(k * 4, k * 4 + 4), ch.vals.subarray(k1 * 4, k1 * 4 + 4), u);
          } else {
            const a = ch.vals.subarray(k * 3, k * 3 + 3);
            const b = ch.vals.subarray(k1 * 3, k1 * 3 + 3);
            const v: Vec3 = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
            if (ch.path === "translation") local[ch.node].t = v;
            else if (ch.path === "scale") local[ch.node].s = v;
          }
        }
      }
      if (overrides) {
        for (const [nm, ov] of Object.entries(overrides)) {
          const ni = byName.get(nm);
          if (ni !== undefined) {
            local[ni].r = qNorm(ov.r);
            if (ov.t) local[ni].t = [...ov.t];
          }
        }
      }
      const globals = new Array<Float64Array | null>(local.length).fill(null);
      const resolveGlobal = (i: number): Float64Array => {
        if (globals[i]) return globals[i]!;
        const m = mat4TRS(local[i].t, local[i].r, local[i].s);
        const p = parents[i];
        globals[i] = p !== null ? mat4Mul(resolveGlobal(p), m) : m;
        return globals[i]!;
      };
      for (let i = 0; i < local.length; i++) resolveGlobal(i);
      return { local, globals: globals as Float64Array[] };
    };

    // Identify left & right shoe vertices for exact sole contact calibration
    const lFootSet = new Set([
      skinJoints.indexOf(byName.get("LeftFoot")!),
      skinJoints.indexOf(byName.get("LeftToeBase")!),
    ]);
    const rFootSet = new Set([
      skinJoints.indexOf(byName.get("RightFoot")!),
      skinJoints.indexOf(byName.get("RightToeBase")!),
    ]);
    const lFootVerts: number[] = [];
    const rFootVerts: number[] = [];
    const vertCount = (restPos.length / 3) | 0;
    for (let v = 0; v < vertCount; v++) {
      let lw = 0, rw = 0;
      for (let c = 0; c < 4; c++) {
        const j = jointsAttr[v * 4 + c];
        const w = weightsAttr[v * 4 + c];
        if (lFootSet.has(j)) lw += w;
        if (rFootSet.has(j)) rw += w;
      }
      if (lw > 0.5) lFootVerts.push(v);
      if (rw > 0.5) rFootVerts.push(v);
    }

    const skinMeshForGlobals = (globals: Float64Array[]) => {
      const palette = skinJoints.map((ji, k) => mat4Mul(globals[ji], ibms[k]));
      const outPos = new Float32Array(restPos.length);
      const outNrm = new Float32Array(restNrm.length);
      for (let v = 0; v < vertCount; v++) {
        const px = restPos[v * 3], py = restPos[v * 3 + 1], pz = restPos[v * 3 + 2];
        const nx = restNrm[v * 3], ny = restNrm[v * 3 + 1], nz = restNrm[v * 3 + 2];
        const w0 = weightsAttr[v * 4], w1 = weightsAttr[v * 4 + 1], w2 = weightsAttr[v * 4 + 2], w3 = weightsAttr[v * 4 + 3];
        const wSum = w0 + w1 + w2 + w3 || 1;
        let m0 = 0, m1 = 0, m2 = 0, m4 = 0, m5 = 0, m6 = 0, m8 = 0, m9 = 0, m10 = 0, m12 = 0, m13 = 0, m14 = 0;
        for (let c = 0; c < 4; c++) {
          const w = weightsAttr[v * 4 + c] / wSum;
          if (w <= 0) continue;
          const jm = palette[jointsAttr[v * 4 + c]];
          m0 += jm[0] * w; m1 += jm[1] * w; m2 += jm[2] * w;
          m4 += jm[4] * w; m5 += jm[5] * w; m6 += jm[6] * w;
          m8 += jm[8] * w; m9 += jm[9] * w; m10 += jm[10] * w;
          m12 += jm[12] * w; m13 += jm[13] * w; m14 += jm[14] * w;
        }
        outPos[v * 3] = m0 * px + m4 * py + m8 * pz + m12;
        outPos[v * 3 + 1] = m1 * px + m5 * py + m9 * pz + m13;
        outPos[v * 3 + 2] = m2 * px + m6 * py + m10 * pz + m14;

        // Skin normal by linear blend rotation
        const rnx = m0 * nx + m4 * ny + m8 * nz;
        const rny = m1 * nx + m5 * ny + m9 * nz;
        const rnz = m2 * nx + m6 * ny + m10 * nz;
        const nl = Math.hypot(rnx, rny, rnz) || 1;
        outNrm[v * 3] = rnx / nl;
        outNrm[v * 3 + 1] = rny / nl;
        outNrm[v * 3 + 2] = rnz / nl;
      }
      let lMinY = Infinity, rMinY = Infinity, allMinY = Infinity;
      for (const v of lFootVerts) if (outPos[v * 3 + 1] < lMinY) lMinY = outPos[v * 3 + 1];
      for (const v of rFootVerts) if (outPos[v * 3 + 1] < rMinY) rMinY = outPos[v * 3 + 1];
      for (let i = 1; i < outPos.length; i += 3) if (outPos[i] < allMinY) allMinY = outPos[i];
      return { outPos, outNrm, lMinY, rMinY, allMinY };
    };

    // 3. Build compact RigJointSpec hierarchy for runtime FK & Two-Bone IK
    const rigNodeOrder: number[] = [];
    const visitRig = (ni: number) => {
      const nm = nodes[ni].name;
      if (nm && nm !== "char1") {
        rigNodeOrder.push(ni);
      }
      for (const c of nodes[ni].children || []) visitRig(c);
    };
    visitRig(byName.get("Armature")!);
    const nodeToRigIdx = new Map<number, number>();
    rigNodeOrder.forEach((ni, ri) => nodeToRigIdx.set(ni, ri));

    const rigJoints: RigJointSpec[] = rigNodeOrder.map((ni) => {
      const n = nodes[ni];
      const p = parents[ni];
      return {
        name: n.name || `#${ni}`,
        nodeIdx: ni,
        parentRigIdx: p !== null && nodeToRigIdx.has(p) ? nodeToRigIdx.get(p)! : -1,
        restT: ((n.translation || [0, 0, 0]).map((v) => +v.toFixed(5)) as unknown) as Vec3,
        restR: ((n.rotation ? qNorm([...n.rotation] as Quat4) : [0, 0, 0, 1]).map((v) => +v.toFixed(6)) as unknown) as Quat4,
        restS: ((n.scale || [1, 1, 1]).map((v) => +v.toFixed(5)) as unknown) as Vec3,
      };
    });

    // Sample 32 frames across the walk cycle for fast O(1) runtime interpolation + exact ankle-to-sole measurement
    const N_FRAMES = 32;
    const frames: SampledRigFrame[] = [];
    const lSoleDiffs: number[] = [];
    const rSoleDiffs: number[] = [];
    const lFootIdx = byName.get("LeftFoot")!;
    const rFootIdx = byName.get("RightFoot")!;
    const hipsIdx = byName.get("Hips")!;

    for (let f = 0; f < N_FRAMES; f++) {
      const t = (f / N_FRAMES) * clipDuration;
      const { local, globals } = evalPose(t);
      const skinned = skinMeshForGlobals(globals);
      const lAnk: Vec3 = [+globals[lFootIdx][12].toFixed(5), +globals[lFootIdx][13].toFixed(5), +globals[lFootIdx][14].toFixed(5)];
      const rAnk: Vec3 = [+globals[rFootIdx][12].toFixed(5), +globals[rFootIdx][13].toFixed(5), +globals[rFootIdx][14].toFixed(5)];
      frames.push({
        hipsT: [+local[hipsIdx].t[0].toFixed(4), +local[hipsIdx].t[1].toFixed(4), +local[hipsIdx].t[2].toFixed(4)],
        rotations: POSED_JOINTS.map((jn) => {
          const r = local[byName.get(jn)!].r;
          return [+r[0].toFixed(6), +r[1].toFixed(6), +r[2].toFixed(6), +r[3].toFixed(6)];
        }),
        lSoleY: +skinned.lMinY.toFixed(5),
        rSoleY: +skinned.rMinY.toFixed(5),
        lAnklePos: lAnk,
        rAnklePos: rAnk,
      });
      lSoleDiffs.push(lAnk[1] - skinned.lMinY);
      rSoleDiffs.push(rAnk[1] - skinned.rMinY);
    }
    // Stance phases have the lowest sole Y; take median of lowest 10 frames for flat-foot ankle->sole height!
    const stanceAnkleHeight = (soleYs: number[], diffs: number[]) => {
      const pairs = soleYs.map((y, i) => ({ y, d: diffs[i] })).sort((a, b) => a.y - b.y).slice(0, 10);
      return +(pairs.reduce((acc, p) => acc + p.d, 0) / pairs.length).toFixed(5);
    };
    const ankleSoleHeightM: [number, number] = [
      stanceAnkleHeight(frames.map((fr) => fr.lSoleY), lSoleDiffs),
      stanceAnkleHeight(frames.map((fr) => fr.rSoleY), rSoleDiffs),
    ];

    // 4. Bake 8 Tier-1 Instanced Pose Buckets (6 walk stride phases + 1 crosswalk_wait idle + 1 window_shop_browse idle)
    const buckets: BakedPoseBucketMeta[] = [];
    const rHandIdx = byName.get("RightHand")!;

    const makeIdleOverrides = (variant: "wait" | "browse"): Record<string, { t?: Vec3; r: Quat4 }> => {
      const restLUp = nodes[byName.get("LeftUpLeg")!].rotation!;
      const restRUp = nodes[byName.get("RightUpLeg")!].rotation!;
      const restLFoot = nodes[byName.get("LeftFoot")!].rotation!;
      const restRFoot = nodes[byName.get("RightFoot")!].rotation!;
      const restLArm = nodes[byName.get("LeftArm")!].rotation!;
      const restRArm = nodes[byName.get("RightArm")!].rotation!;
      const restLFore = nodes[byName.get("LeftForeArm")!].rotation!;
      const restRFore = nodes[byName.get("RightForeArm")!].rotation!;
      // Relaxed natural contrapposto standing pose (arms lowered smoothly from rest A-pose toward hips!)
      const dropArmL = qMul(restLArm, qAxisAngle(0, 0, -1, 0.34));
      const dropArmR = qMul(restRArm, qAxisAngle(0, 0, 1, 0.34));
      if (variant === "wait") {
        return {
          LeftUpLeg: { r: qMul(restLUp, qAxisAngle(1, 0, 0, -0.04)) },
          LeftLeg: { r: qAxisAngle(1, 0, 0, 0.08) },
          LeftFoot: { r: restLFoot },
          RightUpLeg: { r: qMul(restRUp, qAxisAngle(1, 0, 0, 0.03)) },
          RightLeg: { r: qAxisAngle(1, 0, 0, 0.05) },
          RightFoot: { r: restRFoot },
          Spine01: { r: qAxisAngle(0, 1, 0, 0.03) },
          Head: { r: qAxisAngle(0, 1, 0, 0.08) },
          LeftArm: { r: dropArmL },
          RightArm: { r: dropArmR },
          LeftForeArm: { r: qMul(restLFore, qAxisAngle(1, 0, 0, 0.16)) },
          RightForeArm: { r: qMul(restRFore, qAxisAngle(1, 0, 0, 0.22)) },
        };
      }
      return {
        LeftUpLeg: { r: qMul(restLUp, qAxisAngle(1, 0, 0, 0.03)) },
        LeftLeg: { r: qAxisAngle(1, 0, 0, 0.06) },
        LeftFoot: { r: restLFoot },
        RightUpLeg: { r: qMul(restRUp, qAxisAngle(1, 0, 0, -0.05)) },
        RightLeg: { r: qAxisAngle(1, 0, 0, 0.12) },
        RightFoot: { r: restRFoot },
        Spine01: { r: qAxisAngle(1, 0, 0, 0.04) },
        Head: { r: qMul(qAxisAngle(0, 1, 0, -0.14), qAxisAngle(1, 0, 0, 0.05)) },
        LeftArm: { r: dropArmL },
        RightArm: { r: dropArmR },
        LeftForeArm: { r: qMul(restLFore, qAxisAngle(1, 0, 0, 0.28)) },
        RightForeArm: { r: qMul(restRFore, qAxisAngle(1, 0, 0, 0.18)) },
      };
    };

    for (let b = 0; b < 8; b++) {
      const kind: BakedPoseBucketMeta["kind"] = b < 6 ? "walk" : b === 6 ? "idle_wait" : "idle_browse";
      const phase = b < 6 ? b / 6 : 0;
      const evaluated =
        b < 6
          ? evalPose(phase * clipDuration)
          : evalPose(0, makeIdleOverrides(b === 6 ? "wait" : "browse"));

      const skinned = skinMeshForGlobals(evaluated.globals);
      const yShift = -Math.min(skinned.lMinY, skinned.rMinY);
      for (let i = 1; i < skinned.outPos.length; i += 3) {
        skinned.outPos[i] += yShift;
      }

      // Simplify each Tier-1 (> 38 m) pose mesh from 14,000 tris -> ~1,850 tris via 5D UV-Attribute QEM (zero UV seam tearing!)
      const rawPoseMesh: QemInputMesh = {
        positions: skinned.outPos,
        normals: skinned.outNrm,
        uvs: restUv,
        index: triIdx,
      };
      const simp = qemSimplifyMesh(rawPoseMesh, 0.135, {
        lockOpenBoundary: true,
        minNormalDot: 0.55,
        uvWeight: 1.4,
        chartWorldScale: 1.7,
        maxUvShiftMetres: 0.025,
        maxMicroChartCollapseDist: 0.006,
        minTriangles: 1400,
      });
      const welded =
        partitionIntoMeshlets(simp.mesh, Math.max(simp.finalTris, 64), Math.max(simp.finalTris, 64))[0] ?? simp.mesh;
      const packed = packCompactGeo(welded.positions, welded.normals, welded.uvs, welded.index);
      const range = appendCrowd(packed);

      const rhG = evaluated.globals[rHandIdx];
      const rightHandPos: [number, number, number] = [
        +rhG[12].toFixed(4),
        +(rhG[13] + yShift).toFixed(4),
        +rhG[14].toFixed(4),
      ];

      buckets.push({
        bucket: b,
        kind,
        phase: +phase.toFixed(4),
        vertCount: (welded.positions.length / 3) | 0,
        idxCount: welded.index.length,
        triCount: (welded.index.length / 3) | 0,
        byteOffset: range.offset,
        byteLength: range.length,
        rightHandPos,
      });
    }

    archetypes.push({
      id: spec.id,
      uri: spec.file,
      diffTex: diffRel,
      mrTex: mrRel,
      norTex: norRel,
      heightM: +maxRestY.toFixed(4),
      clipName,
      clipDuration: +clipDuration.toFixed(5),
      armatureScale: nodes[byName.get("Armature")!].scale?.[0] ?? 0.01,
      joints: rigJoints,
      posedJointNames: POSED_JOINTS,
      thighLenCm: [
        +(nodes[byName.get("LeftLeg")!].translation?.[1] ?? 37).toFixed(4),
        +(nodes[byName.get("RightLeg")!].translation?.[1] ?? 37).toFixed(4),
      ],
      shinLenCm: [
        +(nodes[byName.get("LeftFoot")!].translation?.[1] ?? 34).toFixed(4),
        +(nodes[byName.get("RightFoot")!].translation?.[1] ?? 34).toFixed(4),
      ],
      upperArmLenCm: +(nodes[byName.get("RightForeArm")!].translation?.[1] ?? 26).toFixed(4),
      foreArmLenCm: +(nodes[byName.get("RightHand")!].translation?.[1] ?? 23).toFixed(4),
      ankleSoleHeightM,
      frames,
      buckets,
    });
  }

  writeFileSync(join(outDir, "crowd-poses.bin"), Buffer.concat(crowdChunks));
  const crowdManifest: CrowdPosesManifest = {
    version: 1,
    binFile: "clusters/crowd-poses.bin",
    bucketsPerArchetype: 8,
    archetypes,
  };
  writeFileSync(join(outDir, "crowd-poses.json"), JSON.stringify(crowdManifest));

  // ===========================================================================
  // 5. Topological Connected-Component Split of `meshy/jp_sedan.glb`
  //    (11,600-tri PBR Chassis + 4 Disjoint Treaded Alloy Wheels!)
  // ===========================================================================
  const sedanRaw = readFileSync(join(rootDir, "meshy/jp_sedan.glb"));
  const sedanParsed = parseGlbAsset(sedanRaw);
  const sDiffRel = "clusters/tex/jp_sedan_diff.jpg";
  const sMrRel = "clusters/tex/jp_sedan_mr.jpg";
  const sNorRel = "clusters/tex/jp_sedan_nor.jpg";
  if (sedanParsed.baseColorImageIdx >= 0) {
    writeFileSync(join(rootDir, sDiffRel), sedanParsed.images[sedanParsed.baseColorImageIdx].bytes);
  }
  if (sedanParsed.metallicRoughnessImageIdx >= 0) {
    writeFileSync(join(rootDir, sMrRel), sedanParsed.images[sedanParsed.metallicRoughnessImageIdx].bytes);
  }
  if (sedanParsed.normalImageIdx >= 0) {
    writeFileSync(join(rootDir, sNorRel), sedanParsed.images[sedanParsed.normalImageIdx].bytes);
  }

  const sPos = sedanParsed.mesh.positions;
  const sNrm = sedanParsed.mesh.normals;
  const sUvs = sedanParsed.mesh.uvs;
  const sIdx = sedanParsed.mesh.index;
  const sVertCount = (sPos.length / 3) | 0;

  // Position-weld union-find (0.1 mm tolerance) to extract the 5 exact topological components
  const posToWeld = new Map<string, number>();
  const vertWeld = new Int32Array(sVertCount);
  let weldCount = 0;
  for (let v = 0; v < sVertCount; v++) {
    const k = `${Math.round(sPos[v * 3] * 10000)},${Math.round(sPos[v * 3 + 1] * 10000)},${Math.round(sPos[v * 3 + 2] * 10000)}`;
    let wid = posToWeld.get(k);
    if (wid === undefined) {
      wid = weldCount++;
      posToWeld.set(k, wid);
    }
    vertWeld[v] = wid;
  }
  const uf = new Int32Array(weldCount);
  for (let i = 0; i < weldCount; i++) uf[i] = i;
  const find = (x: number): number => {
    let cur = x;
    while (uf[cur] !== cur) {
      uf[cur] = uf[uf[cur]];
      cur = uf[cur];
    }
    return cur;
  };
  for (let t = 0; t < sIdx.length; t += 3) {
    const a = find(vertWeld[sIdx[t]]);
    const b = find(vertWeld[sIdx[t + 1]]);
    const c = find(vertWeld[sIdx[t + 2]]);
    uf[b] = a;
    uf[c] = a;
  }
  const compTris = new Map<number, number[]>();
  for (let t = 0; t < sIdx.length; t += 3) {
    const r = find(vertWeld[sIdx[t]]);
    let list = compTris.get(r);
    if (!list) {
      list = [];
      compTris.set(r, list);
    }
    list.push(t);
  }

  const sortedComps = [...compTris.values()].sort((a, b) => b.length - a.length);
  const compBounds = (tris: number[]) => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const vi = sIdx[t + k];
        const x = sPos[vi * 3], y = sPos[vi * 3 + 1], z = sPos[vi * 3 + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
    }
    return {
      minX, maxX, minY, maxY, minZ, maxZ,
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      cz: (minZ + maxZ) * 0.5,
      rx: (maxX - minX) * 0.5,
      ry: (maxY - minY) * 0.5,
    };
  };

  const chassisTris = sortedComps[0];
  const chassisB = compBounds(chassisTris);
  const wheelComps = sortedComps.slice(1, 5).map((tris) => ({ tris, b: compBounds(tris) }));
  const flWheel = wheelComps.find((w) => w.b.cx < 0 && w.b.cz > 0)!;
  const frWheel = wheelComps.find((w) => w.b.cx < 0 && w.b.cz < 0)!;
  const rlWheel = wheelComps.find((w) => w.b.cx > 0 && w.b.cz > 0)!;

  const frontAxleX = +((flWheel.b.cx + frWheel.b.cx) * 0.5).toFixed(5);
  const rearAxleX = +rlWheel.b.cx.toFixed(5);
  const axleY = +((flWheel.b.cy + frWheel.b.cy + rlWheel.b.cy) / 3).toFixed(5);
  const trackHalfZ = +((Math.abs(flWheel.b.cz) + Math.abs(frWheel.b.cz)) * 0.5).toFixed(5);
  const wheelRadius = +((flWheel.b.ry + frWheel.b.ry + flWheel.b.rx) / 3).toFixed(5);

  const vehChunks: Buffer[] = [];
  let vehOffset = 0;
  const extractSubmesh = (tris: number[], recenter: Vec3): VehiclePartSlice => {
    const remap = new Map<number, number>();
    const pArr: number[] = [];
    const nArr: number[] = [];
    const uArr: number[] = [];
    const iArr = new Uint32Array(tris.length * 3);
    let nextV = 0;
    for (let ti = 0; ti < tris.length; ti++) {
      const t = tris[ti];
      for (let k = 0; k < 3; k++) {
        const oldV = sIdx[t + k];
        let nv = remap.get(oldV);
        if (nv === undefined) {
          nv = nextV++;
          remap.set(oldV, nv);
          pArr.push(sPos[oldV * 3] - recenter[0], sPos[oldV * 3 + 1] - recenter[1], sPos[oldV * 3 + 2] - recenter[2]);
          nArr.push(sNrm[oldV * 3], sNrm[oldV * 3 + 1], sNrm[oldV * 3 + 2]);
          uArr.push(sUvs[oldV * 2], sUvs[oldV * 2 + 1]);
        }
        iArr[ti * 3 + k] = nv;
      }
    }
    const sub: QemInputMesh = {
      positions: new Float32Array(pArr),
      normals: new Float32Array(nArr),
      uvs: new Float32Array(uArr),
      index: iArr,
    };
    const welded = partitionIntoMeshlets(sub, Math.max(tris.length, 64), Math.max(tris.length, 64))[0] ?? sub;
    const buf = packCompactGeo(welded.positions, welded.normals, welded.uvs, welded.index);
    const offset = vehOffset;
    const length = buf.byteLength;
    vehChunks.push(buf);
    const pad = ((length + 3) & ~3) - length;
    if (pad > 0) vehChunks.push(Buffer.alloc(pad, 0));
    vehOffset += length + pad;
    return {
      vertCount: (welded.positions.length / 3) | 0,
      idxCount: welded.index.length,
      triCount: (welded.index.length / 3) | 0,
      byteOffset: offset,
      byteLength: length,
    };
  };

  const chassisSlice = extractSubmesh(chassisTris, [0, 0, 0]);
  const wheelLeftSlice = extractSubmesh(flWheel.tris, [flWheel.b.cx, flWheel.b.cy, flWheel.b.cz]);
  const wheelRightSlice = extractSubmesh(frWheel.tris, [frWheel.b.cx, frWheel.b.cy, frWheel.b.cz]);

  writeFileSync(join(outDir, "vehicle-parts.bin"), Buffer.concat(vehChunks));
  const vehManifest: VehiclePartsManifest = {
    version: 1,
    binFile: "clusters/vehicle-parts.bin",
    diffTex: sDiffRel,
    mrTex: sMrRel,
    norTex: sNorRel,
    frontAxleX,
    rearAxleX,
    axleY,
    trackHalfZ,
    wheelRadius,
    chassisMinY: +chassisB.minY.toFixed(5),
    chassis: chassisSlice,
    wheelLeft: wheelLeftSlice,
    wheelRight: wheelRightSlice,
  };
  writeFileSync(join(outDir, "vehicle-parts.json"), JSON.stringify(vehManifest));

  const totalPoseTris = archetypes.reduce((acc, a) => acc + a.buckets.reduce((s, b) => s + b.triCount, 0), 0);
  console.log(
    `[Phase 3 Crowd & Vehicle Baker] Baked ${archetypes.length}x8=${archetypes.length * 8} QEM commuter pose buckets ` +
      `(${totalPoseTris} shared BLAS tris, ${(crowdOffset / (1024 * 1024)).toFixed(2)} MiB crowd-poses.bin) + ` +
      `articulated sedan chassis (${chassisSlice.triCount} tris) & wheels (${wheelLeftSlice.triCount}/${wheelRightSlice.triCount} tris, ` +
      `r=${wheelRadius}m) in ${(performance.now() - t0).toFixed(0)} ms`,
  );

  return { crowd: crowdManifest, vehicles: vehManifest };
}

if (import.meta.main) {
  bakeCrowdAndVehiclesToDisk(resolve(import.meta.dirname, ".."));
}
