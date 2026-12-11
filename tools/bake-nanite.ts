// Offline Nanite-style Hierarchical Cluster-DAG Partitioner & Binary Page Compiler for WalkRT.
//
// Compiles the unified 4-zone Tokyo world into:
//   - `clusters/manifest.json`: 4-tier monotonic Cluster DAG (bounding spheres, parent->child error bounds,
//     material keys, byte ranges, GLTFModel leaf nodes, instanced clusters, and physical light fixtures)
//   - `clusters/pages.bin`: 4-byte-aligned raw Float32/Uint32 meshlet & instanced geometry buffers streamed
//     out-of-core at runtime via ThreeRT's `readAsset("clusters/pages.bin", byteOffset, byteLength)`

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  GLTFModel,
  Group,
  InstancedMesh,
  Mesh,
  PointLight,
  SpotLight,
  type BufferGeometry,
  type MeshStandardMaterial,
  type Object3D,
} from "@threert/scene";
import { BUILDINGS } from "../scene/aoyama-specs.ts";
import { MaterialBatcher, makeRng, type V3 } from "../scene/builder.ts";
import {
  buildAlleyWalls,
  buildHeroBuilding,
  buildStreetscape,
  buildUrbanBackdrop,
  roadCrownY,
} from "../scene/buildings.ts";
import { buildSplineExpressway } from "../scene/living.ts";
import { createStreetMaterials, type StreetMaterials } from "../scene/materials.ts";
import type {
  NaniteClusterNode,
  NaniteLightSpec,
  NaniteManifest,
} from "../scene/nanite-dag.ts";
import {
  add3DHeroBrickPavers,
  addAnchoredPad,
  addBicycle,
  addBollards,
  addCafeTableSet,
  addCrossingSignal,
  addCurbWeeds,
  addFallenLeaves,
  addLanternGarland,
  addMenuEasel,
  addPedestrianLamp,
  addProcHydrant,
  addProcPlanter,
  addProcPostbox,
  addProcScooter,
  addStreetTree,
  addVendingMachine,
} from "../scene/props.ts";
import { buildRailwayJunction } from "../scene/railway.ts";
import { buildShitamachiQuarter } from "../scene/shitamachi.ts";
import { buildShinjukuSkyline } from "../scene/skyline.ts";

const MAX_MESHLET_TRIS = 2048;

interface RawMeshlet {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  index: Uint32Array;
  sphere: [number, number, number, number];
  triCount: number;
  vertCount: number;
}

function computeSphereFromPositions(pos: Float32Array): [number, number, number, number] {
  const n = pos.length / 3;
  if (n === 0) return [0, 0, 0, 0.1];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  let maxR2 = 0.01;
  for (let i = 0; i < pos.length; i += 3) {
    const dx = pos[i] - cx, dy = pos[i + 1] - cy, dz = pos[i + 2] - cz;
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 > maxR2) maxR2 = r2;
  }
  return [
    +cx.toFixed(3),
    +cy.toFixed(3),
    +cz.toFixed(3),
    +Math.sqrt(maxR2).toFixed(3),
  ];
}

/** Recursively splits an arbitrary triangle BufferGeometry along longest AABB axis into compact spatial meshlets. */
function splitGeometryIntoMeshlets(geo: BufferGeometry, maxTris = MAX_MESHLET_TRIS): RawMeshlet[] {
  const pos = geo.positions;
  const nrm = geo.normals;
  const uvs = geo.uvs;
  const rawIdx = geo.index;
  if (!pos || pos.length === 0) return [];

  const triCount = rawIdx ? (rawIdx.length / 3) | 0 : (pos.length / 9) | 0;
  if (triCount === 0) return [];

  const idx = rawIdx
    ? rawIdx instanceof Uint32Array ? rawIdx : new Uint32Array(rawIdx)
    : Uint32Array.from({ length: triCount * 3 }, (_, k) => k);

  const centroids = new Float32Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = idx[t * 3] * 3, i1 = idx[t * 3 + 1] * 3, i2 = idx[t * 3 + 2] * 3;
    centroids[t * 3 + 0] = (pos[i0] + pos[i1] + pos[i2]) / 3;
    centroids[t * 3 + 1] = (pos[i0 + 1] + pos[i1 + 1] + pos[i2 + 1]) / 3;
    centroids[t * 3 + 2] = (pos[i0 + 2] + pos[i1 + 2] + pos[i2 + 2]) / 3;
  }

  const triIds = Array.from({ length: triCount }, (_, t) => t);
  const out: RawMeshlet[] = [];

  const emitSubset = (subset: number[]) => {
    const remap = new Map<number, number>();
    const pOut: number[] = [];
    const nOut: number[] = [];
    const uOut: number[] = [];
    const iOut = new Uint32Array(subset.length * 3);
    let nextV = 0;

    for (let s = 0; s < subset.length; s++) {
      const t = subset[s];
      for (let k = 0; k < 3; k++) {
        const oldV = idx[t * 3 + k];
        let nv = remap.get(oldV);
        if (nv === undefined) {
          nv = nextV++;
          remap.set(oldV, nv);
          pOut.push(pos[oldV * 3], pos[oldV * 3 + 1], pos[oldV * 3 + 2]);
          if (nrm && nrm.length > oldV * 3 + 2) {
            nOut.push(nrm[oldV * 3], nrm[oldV * 3 + 1], nrm[oldV * 3 + 2]);
          } else {
            nOut.push(0, 1, 0);
          }
          if (uvs && uvs.length > oldV * 2 + 1) {
            uOut.push(uvs[oldV * 2], uvs[oldV * 2 + 1]);
          } else {
            uOut.push(0, 0);
          }
        }
        iOut[s * 3 + k] = nv;
      }
    }

    const posArr = new Float32Array(pOut);
    out.push({
      positions: posArr,
      normals: new Float32Array(nOut),
      uvs: new Float32Array(uOut),
      index: iOut,
      sphere: computeSphereFromPositions(posArr),
      triCount: subset.length,
      vertCount: nextV,
    });
  };

  const recurse = (subset: number[]) => {
    if (subset.length <= maxTris) {
      emitSubset(subset);
      return;
    }
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const t of subset) {
      const cx = centroids[t * 3], cy = centroids[t * 3 + 1], cz = centroids[t * 3 + 2];
      if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
      if (cz < minZ) minZ = cz; if (cz > maxZ) maxZ = cz;
    }
    const dx = maxX - minX, dy = maxY - minY, dz = maxZ - minZ;
    const axis = dx >= dy && dx >= dz ? 0 : dz >= dy ? 2 : 1;
    subset.sort((a, b) => centroids[a * 3 + axis] - centroids[b * 3 + axis]);
    const mid = subset.length >> 1;
    recurse(subset.slice(0, mid));
    recurse(subset.slice(mid));
  };

  recurse(triIds);
  return out;
}

/** Builds a lightweight watertight coarse envelope for Aoyama-Koji (Tier-3 macro parent of Tier-2 hero buildings). */
function buildCoarseAoyamaProxy(M: StreetMaterials): Group {
  const root = new Group();
  const batch = new MaterialBatcher();
  batch.get(M.asphalt).box(-45.8, -0.15, -51.8, 45.8, 0.01, 51.8, 3);
  batch.get(M.sidewalk).box(-6.15, 0.0, -42.0, -2.85, 0.15, 42.0, 2);
  batch.get(M.sidewalk).box(2.85, 0.0, -42.0, 6.15, 0.15, 42.0, 2);
  const roof = batch.get(M.shitamachiRoofMembrane);
  for (const b of BUILDINGS) {
    const h = b.floors * b.floorH + 0.55;
    const x0 = b.side === "west" ? -6.1 - b.depth : 6.1;
    const x1 = b.side === "west" ? -6.1 : 6.1 + b.depth;
    const wall = batch.get(M[b.facade] as MeshStandardMaterial);
    wall.box(x0, 0.15, b.z0, x1, h, b.z1, 3);
    roof.box(x0 + 0.2, h, b.z0 + 0.2, x1 - 0.2, h + 0.12, b.z1 - 0.2, 3);
  }
  batch.flushInto(root, "aoyama_coarse_hull");
  return root;
}

export function bakeNaniteToDisk(rootDir: string) {
  const t0 = performance.now();
  const M = createStreetMaterials();

  // Map MeshStandardMaterial instance -> property key on StreetMaterials
  const matToKey = new Map<MeshStandardMaterial, string>();
  for (const [k, v] of Object.entries(M)) {
    if (v && typeof v === "object" && "isMaterial" in (v as Record<string, unknown>)) {
      matToKey.set(v as MeshStandardMaterial, k);
    } else if (Array.isArray(v)) {
      v.forEach((item, idx) => {
        if (item && typeof item === "object" && "isMaterial" in item) {
          matToKey.set(item as MeshStandardMaterial, `${k}_${idx}`);
        }
      });
    }
  }
  const facadeSet = new Set<MeshStandardMaterial>(M.facadeMats);

  const nodes: NaniteClusterNode[] = [];
  const lights: NaniteLightSpec[] = [];
  const pageChunks: Buffer[] = [];
  let pageByteOffset = 0;
  let nextNodeId = 1;
  let totalVirtualTris = 0;

  const appendAligned = (buf: Buffer): { offset: number; length: number } => {
    const offset = pageByteOffset;
    const length = buf.byteLength;
    pageChunks.push(buf);
    const pad = ((length + 3) & ~3) - length;
    if (pad > 0) pageChunks.push(Buffer.alloc(pad, 0));
    pageByteOffset += length + pad;
    return { offset, length };
  };

  const f32Buf = (a: Float32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  const u32Buf = (a: Uint32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

  /** Traverses an Object3D subtree, splits meshes into spatial meshlets, and appends nodes to the DAG. */
  const ingestSubtree = (
    container: Object3D,
    opts: {
      tier: 0 | 1 | 2 | 3;
      parentId: number | null;
      parentError: number;
      selfError: number;
      prefix: string;
      maxTris?: number;
    },
  ): number[] => {
    const addedIds: number[] = [];
    const visit = (obj: Object3D) => {
      if (obj.movable) return; // Skip dynamic animated trains / vehicles / walkers
      if (obj instanceof InstancedMesh) {
        const geo = obj.geometry as BufferGeometry;
        const pos = geo.positions!;
        const nrm = geo.normals ?? new Float32Array(pos.length);
        const uvs = geo.uvs ?? new Float32Array((pos.length / 3) * 2);
        const rawIdx = geo.index;
        const idx = rawIdx
          ? rawIdx instanceof Uint32Array ? rawIdx : new Uint32Array(rawIdx)
          : Uint32Array.from({ length: pos.length / 3 }, (_, k) => k);
        const cnt = obj.count;
        const matArr = obj.instanceMatrix.array as Float32Array;
        const hasColor = Boolean(obj.instanceColor);
        const bufs = [
          f32Buf(pos),
          f32Buf(nrm),
          f32Buf(uvs),
          u32Buf(idx),
          f32Buf(matArr.subarray(0, cnt * 16)),
        ];
        if (hasColor && obj.instanceColor) {
          bufs.push(f32Buf((obj.instanceColor.array as Float32Array).subarray(0, cnt * 3)));
        }
        const packed = Buffer.concat(bufs);
        const { offset, length } = appendAligned(packed);

        // Compute instance bounding sphere from instance translations + base mesh radius
        const baseSphere = computeSphereFromPositions(pos);
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        for (let i = 0; i < cnt; i++) {
          const tx = matArr[i * 16 + 12], ty = matArr[i * 16 + 13], tz = matArr[i * 16 + 14];
          if (tx < minX) minX = tx; if (tx > maxX) maxX = tx;
          if (ty < minY) minY = ty; if (ty > maxY) maxY = ty;
          if (tz < minZ) minZ = tz; if (tz > maxZ) maxZ = tz;
        }
        const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
        let maxR = baseSphere[3];
        for (let i = 0; i < cnt; i++) {
          const d = Math.hypot(matArr[i * 16 + 12] - cx, matArr[i * 16 + 13] - cy, matArr[i * 16 + 14] - cz) + baseSphere[3] * 2;
          if (d > maxR) maxR = d;
        }
        const triCount = ((idx.length / 3) | 0) * cnt;
        const matKey = matToKey.get(obj.material);
        if (!matKey) throw new Error(`Unmapped InstancedMesh material: ${obj.material?.name}`);
        const id = nextNodeId++;
        nodes.push({
          id,
          kind: "instanced",
          name: `${opts.prefix}_inst_${id}`,
          tier: opts.tier,
          parentId: opts.parentId,
          childrenIds: [],
          matKey,
          sphere: [+cx.toFixed(2), +cy.toFixed(2), +cz.toFixed(2), +maxR.toFixed(2)],
          parentError: opts.parentError,
          selfError: opts.selfError,
          vertCount: pos.length / 3,
          idxCount: idx.length,
          instanceCount: cnt,
          hasColor,
          triCount,
          byteOffset: offset,
          byteLength: length,
        });
        totalVirtualTris += triCount;
        addedIds.push(id);
        return;
      }

      if (obj instanceof Mesh) {
        const matKey = matToKey.get(obj.material);
        if (!matKey) throw new Error(`Unmapped Mesh material: ${obj.material?.name}`);
        const isFacade = facadeSet.has(obj.material);
        const meshlets = splitGeometryIntoMeshlets(obj.geometry as BufferGeometry, opts.maxTris ?? MAX_MESHLET_TRIS);
        for (let mi = 0; mi < meshlets.length; mi++) {
          const ml = meshlets[mi];
          const packed = Buffer.concat([
            f32Buf(ml.positions),
            f32Buf(ml.normals),
            f32Buf(ml.uvs),
            u32Buf(ml.index),
          ]);
          const { offset, length } = appendAligned(packed);
          const id = nextNodeId++;
          nodes.push({
            id,
            kind: "meshlet",
            name: `${opts.prefix}_ml_${id}`,
            tier: opts.tier,
            parentId: opts.parentId,
            childrenIds: [],
            matKey,
            isFacade,
            sphere: ml.sphere,
            parentError: opts.parentError,
            selfError: opts.selfError,
            vertCount: ml.vertCount,
            triCount: ml.triCount,
            byteOffset: offset,
            byteLength: length,
          });
          totalVirtualTris += ml.triCount;
          addedIds.push(id);
        }
        return;
      }

      if (obj instanceof GLTFModel) {
        const id = nextNodeId++;
        const px = +obj.position.x.toFixed(3);
        const py = +obj.position.y.toFixed(3);
        const pz = +obj.position.z.toFixed(3);
        const sx = +obj.scale.x.toFixed(4);
        const sy = +obj.scale.y.toFixed(4);
        const sz = +obj.scale.z.toFixed(4);
        const scaleVal: number | V3 = sx === sy && sy === sz ? sx : [sx, sy, sz];
        const maxS = Math.max(sx, sy, sz);
        const isBldg =
          obj.uri.includes("jp_apt_") ||
          obj.uri.includes("jp_office_") ||
          obj.uri.includes("jp_machiya_") ||
          obj.uri.includes("jp_house_") ||
          obj.uri.includes("jp_commercial_");
        const rad = isBldg ? 13.5 * maxS : obj.uri.includes("sedan") ? 2.4 : 1.1;
        const estTris = isBldg ? 16000 : obj.uri.startsWith("meshy/") ? 11000 : 1600;
        nodes.push({
          id,
          kind: "model",
          name: `${opts.prefix}_glb_${id}`,
          tier: opts.tier,
          parentId: opts.parentId,
          childrenIds: [],
          uri: obj.uri,
          pos: [px, py, pz],
          rotY: +obj.rotation.y.toFixed(4),
          scale: scaleVal,
          sphere: [px, py + rad * 0.45, pz, +rad.toFixed(2)],
          parentError: opts.parentError,
          selfError: opts.selfError,
          triCount: estTris,
        });
        totalVirtualTris += estTris;
        addedIds.push(id);
        return;
      }

      for (const c of obj.children) visit(c);
    };
    visit(container);
    return addedIds;
  };

  const lightsCollector = new Group();

  // =========================================================================
  // TIER 3 — Macro Horizon & Metropolis Root Cut (resident at frame 0)
  // =========================================================================
  const tier3Group = new Group();
  const tier3Batch = new MaterialBatcher();
  buildShinjukuSkyline(tier3Batch, tier3Group, M);
  buildSplineExpressway(tier3Group, M);
  buildUrbanBackdrop(tier3Batch, tier3Group, M);
  tier3Batch.flushInto(tier3Group, "macro_root");
  ingestSubtree(tier3Group, {
    tier: 3,
    parentId: null,
    parentError: 1e9,
    selfError: 1.65,
    prefix: "t3_macro",
    maxTris: 4096,
  });

  // =========================================================================
  // TIER 2 — District Architectural Cut & Atomic Coarse->Refined Proxy Groups
  // =========================================================================
  // 2A. Aoyama-Koji Canyon Atomic Proxy Group:
  //     Coarse hull stays resident at 300 m, atomically replaced when all refined street/building meshlets stream in!
  const aoyamaProxyId = nextNodeId++;
  const coarseHullGroup = buildCoarseAoyamaProxy(M);
  const hullIds = ingestSubtree(coarseHullGroup, {
    tier: 3,
    parentId: aoyamaProxyId,
    parentError: 1e9,
    selfError: 0.145,
    prefix: "t3_aoyama_hull",
  });

  const aoyamaRefinedGroup = new Group();
  const aoyamaBatch = new MaterialBatcher();
  buildStreetscape(aoyamaBatch, M);
  const bRng = makeRng(4207);
  for (let i = 0; i < BUILDINGS.length; i++) {
    buildHeroBuilding(aoyamaBatch, aoyamaRefinedGroup, lightsCollector, M, BUILDINGS[i], Math.floor(bRng.next() * 100000));
  }
  buildAlleyWalls(aoyamaBatch, aoyamaRefinedGroup, lightsCollector, M);
  const SH = 0.15;
  addStreetTree(aoyamaBatch, M, -3.55, SH, -31.5, 8.2, 101);
  addStreetTree(aoyamaBatch, M, -3.55, SH, -15.2, 8.6, 155);
  addStreetTree(aoyamaBatch, M, -3.55, SH, -5.8, 8.4, 202);
  addStreetTree(aoyamaBatch, M, -3.55, SH, 19.8, 8.0, 303);
  addStreetTree(aoyamaBatch, M, 3.55, SH, -20.5, 8.4, 404);
  addStreetTree(aoyamaBatch, M, 3.55, SH, 16.5, 7.8, 505);
  addStreetTree(aoyamaBatch, M, 3.55, SH, 32.5, 8.2, 606);
  aoyamaBatch.flushInto(aoyamaRefinedGroup, "aoyama_arch");
  const aoyamaChildIds = ingestSubtree(aoyamaRefinedGroup, {
    tier: 2,
    parentId: aoyamaProxyId,
    parentError: 0.145,
    selfError: 0.035,
    prefix: "t2_aoyama",
    maxTris: 2048,
  });
  nodes.push({
    id: aoyamaProxyId,
    kind: "group",
    name: "dag_aoyama_canyon_group",
    tier: 2,
    parentId: null,
    childrenIds: aoyamaChildIds,
    hullClusterIds: hullIds,
    sphere: [2.0, 8.0, 0.0, 56.0],
    parentError: 1e9,
    selfError: 0.145,
    triCount: 0,
  });

  // 2B. Shitamachi Residential Quarter & Railway Viaduct Junction (spatial KD-tree meshlet clusters)
  const districtGroup = new Group();
  buildShitamachiQuarter(districtGroup, M);
  buildRailwayJunction(districtGroup, M, true);
  ingestSubtree(districtGroup, {
    tier: 2,
    parentId: null,
    parentError: 1.85,
    selfError: 0.12,
    prefix: "t2_district",
    maxTris: 2048,
  });

  // =========================================================================
  // TIER 1 — Fine Street Fixtures, Lamps, Signals, Cables, Lanterns & AC Units
  // =========================================================================
  const tier1Group = new Group();
  const tier1Batch = new MaterialBatcher();
  for (const z of [-34, -18, -3.6, 12.5, 29]) addPedestrianLamp(tier1Batch, M, lightsCollector, -3.22, SH, z, 1);
  for (const z of [-28, -10.5, 11.2, 26.5]) addPedestrianLamp(tier1Batch, M, lightsCollector, 3.22, SH, z, -1);
  addCrossingSignal(tier1Batch, M, -3.15, SH, 2.8, -1, true);
  addCrossingSignal(tier1Batch, M, 3.15, SH, -2.8, 1, false);
  addVendingMachine(tier1Batch, M, lightsCollector, -5.68, SH, 27.6, 1);
  addVendingMachine(tier1Batch, M, lightsCollector, 13.0, SH, 8.92, -1);
  const wireB = tier1Batch.get(M.darkIron);
  wireB.cable([-6.0, 9.6, -26.8], [6.0, 9.2, -25.8], 0.65, 0.012);
  wireB.cable([-6.0, 9.9, -26.8], [6.0, 9.5, -25.8], 0.55, 0.01);
  wireB.cable([-6.0, 10.2, 12.2], [6.0, 9.6, 10.2], 0.72, 0.012);
  wireB.cable([-6.0, 9.4, 25.8], [6.0, 9.8, 24.4], 0.6, 0.011);

  const yH1 = addAnchoredPad(tier1Batch, M, -3.22, SH, -13.2, 0.28, 0.20, true);
  const yH2 = addAnchoredPad(tier1Batch, M, 3.22, SH, 18.2, 0.28, 0.20, true);
  const yPostPad = addAnchoredPad(tier1Batch, M, 3.28, SH, -14.8, 0.34, 0.25, true);
  const yU1 = addAnchoredPad(tier1Batch, M, -3.35, SH, 12.2, 0.42, 0.34, false);
  const yU2 = addAnchoredPad(tier1Batch, M, 3.35, SH, -26.2, 0.42, 0.34, false);

  const putPH = (target: Group, file: string, x: number, y: number, z: number, rotY = 0, scale = 1) => {
    const m = new GLTFModel(`assets/polyhaven/models/${file}`);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    if (scale !== 1) m.scale.set(scale, scale, scale);
    target.add(m);
  };
  putPH(tier1Group, "utility_box_01_1k.glb", -3.35, yU1 - 0.025, 12.2, Math.PI * 0.5, 0.95);
  putPH(tier1Group, "utility_box_02_1k.glb", 3.35, yU2 - 0.025, -26.2, -Math.PI * 0.5, 0.95);

  const ironB = tier1Batch.get(M.castIronWeathered);
  const pipeB = tier1Batch.get(M.plasterTrim);
  const mountAC = (x: number, y: number, z: number, rotY: number, scale: number, wallDirX: number, wallDirZ: number) => {
    for (const off of [-0.26, 0.26]) {
      const bx = x + wallDirZ * off;
      const bz = z + wallDirX * off;
      ironB.box(bx - 0.025, y - 0.05, bz - 0.025, bx + 0.025, y + 0.01, bz + 0.025, 1);
      ironB.tube([[bx - wallDirX * 0.18, y - 0.32, bz - wallDirZ * 0.18], [bx + wallDirX * 0.16, y - 0.01, bz + wallDirZ * 0.16]], 0.016, 5);
    }
    const px = x - wallDirX * 0.14 + wallDirZ * 0.42;
    const pz = z - wallDirZ * 0.14 + wallDirX * 0.42;
    pipeB.tube([[x + wallDirZ * 0.32, y + 0.15, z + wallDirX * 0.32], [px, y + 0.12, pz], [px, y - 1.15, pz]], 0.022, 6);
    putPH(tier1Group, "exterior_aircon_unit_1k.glb", x, y, z, rotY, scale);
  };
  mountAC(15.2, 3.85, 4.15, 0, 0.95, 0, 1);
  mountAC(21.0, 3.85, 4.15, 0, 0.95, 0, 1);
  mountAC(18.2, 3.85, 9.25, Math.PI, 0.95, 0, -1);
  mountAC(-5.9, 4.25, -26.5, Math.PI * 0.5, 0.9, 1, 0);
  mountAC(5.9, 4.25, -12.6, -Math.PI * 0.5, 0.9, -1, 0);
  mountAC(-5.9, 7.6, 13.2, Math.PI * 0.5, 0.9, 1, 0);
  putPH(tier1Group, "security_camera_01_1k.glb", -5.9, 3.55, -1.2, Math.PI * 0.35, 0.85);
  putPH(tier1Group, "security_camera_01_1k.glb", 5.9, 3.55, 3.5, -Math.PI * 0.65, 0.85);

  tier1Batch.flushInto(tier1Group, "tier1_fixtures");
  addLanternGarland(tier1Group, lightsCollector, M, [6.2, 4.5, 3.9], [6.2, 4.5, 9.5], 0.48, 7);
  addLanternGarland(tier1Group, lightsCollector, M, [11.5, 4.35, 3.9], [11.5, 4.35, 9.5], 0.52, 7);
  addLanternGarland(tier1Group, lightsCollector, M, [17.0, 4.35, 3.9], [17.0, 4.35, 9.5], 0.5, 7);
  addLanternGarland(tier1Group, lightsCollector, M, [22.5, 4.35, 3.9], [22.5, 4.35, 9.5], 0.48, 7);

  ingestSubtree(tier1Group, {
    tier: 1,
    parentId: null,
    parentError: 0.095,
    selfError: 0.025,
    prefix: "t1_fixture",
    maxTris: 1536,
  });

  // =========================================================================
  // TIER 0 — Micro Street Leaf Details & Atomic Proxy->Meshy-GLB Hero Props
  // =========================================================================
  // 0A. Hero Street Furniture Atomic Proxy->GLB DAG Groups (zero pop from 300m -> 1.65m!)
  const addPropProxyPair = (
    name: string,
    center: V3,
    radius: number,
    buildProxy: (b: MaterialBatcher) => void,
    buildGlbs: (g: Group) => void,
  ) => {
    const gid = nextNodeId++;
    const pGroup = new Group();
    const pBatch = new MaterialBatcher();
    buildProxy(pBatch);
    pBatch.flushInto(pGroup, `${name}_proxy`);
    const pHullIds = ingestSubtree(pGroup, {
      tier: 2,
      parentId: gid,
      parentError: 0.145,
      selfError: 0.055,
      prefix: `t2_${name}_hull`,
    });

    const cGroup = new Group();
    buildGlbs(cGroup);
    const cIds = ingestSubtree(cGroup, {
      tier: 0,
      parentId: gid,
      parentError: 0.055,
      selfError: 0.0,
      prefix: `t0_${name}_glb`,
    });

    nodes.push({
      id: gid,
      kind: "group",
      name: `dag_prop_${name}`,
      tier: 0,
      parentId: null,
      childrenIds: cIds,
      hullClusterIds: pHullIds,
      sphere: [center[0], center[1], center[2], radius],
      parentError: 0.145,
      selfError: 0.055,
      triCount: 0,
    });
  };

  const putMeshy = (g: Group, file: string, x: number, y: number, z: number, rotY: number, scale: number) => {
    const m = new GLTFModel(`meshy/${file}`);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    m.scale.set(scale, scale, scale);
    g.add(m);
  };

  addPropProxyPair(
    "postbox_scooter_south",
    [2.7, 0.8, -12.0],
    6.5,
    (b) => {
      addProcPostbox(b, M, 3.28, yPostPad, -14.8);
      addProcHydrant(b, M, -3.22, yH1, -13.2);
      const scX = 2.08, scZ = -8.8;
      addProcScooter(b, M, scX, roadCrownY(scX), scZ, Math.PI * 0.5 + 0.14);
    },
    (g) => {
      putMeshy(g, "postbox_jp.glb", 3.28, yPostPad + 0.952 * 0.746 - 0.014, -14.8, -Math.PI * 0.5, 0.746);
      putMeshy(g, "hydrant_jp.glb", -3.22, yH1 + 0.952 * 0.43 - 0.008, -13.2, Math.PI * 0.5, 0.43);
      const scX = 2.08, scZ = -8.8;
      putMeshy(g, "scooter_cub.glb", scX, roadCrownY(scX) + 0.627 * 0.92 - 0.012, scZ, Math.PI * 0.5 + 0.14, 0.92);
    },
  );

  addPropProxyPair(
    "cafe_bistro_west",
    [-4.7, 0.7, -21.4],
    4.5,
    (b) => {
      addCafeTableSet(b, M, -4.62, SH, -19.4, Math.PI * 0.5);
      addCafeTableSet(b, M, -4.75, SH, -23.4, Math.PI * 0.5);
    },
    (g) => {
      const bisScale = 0.76;
      const bisY = SH + 0.724 * bisScale - 0.008;
      putMeshy(g, "cafe_bistro_set.glb", -4.62, bisY, -19.4, Math.PI * 0.5, bisScale);
      putMeshy(g, "cafe_bistro_set.glb", -4.75, bisY, -23.4, Math.PI * 0.5, bisScale);
    },
  );

  addPropProxyPair(
    "bicycles_planters",
    [0.0, 0.8, -4.0],
    24.0,
    (b) => {
      addProcHydrant(b, M, 3.22, yH2, 18.2);
      addBicycle(b, M, -4.92, SH, -10.8, Math.PI * 0.48, 0);
      addBicycle(b, M, 4.92, SH, -4.6, Math.PI * 0.53, 1);
      addBicycle(b, M, 16.5, SH, 4.48, 0.08, 2);
      addProcPlanter(b, M, 4.35, SH, -19.6, 0.95, true);
      addProcPlanter(b, M, -5.22, SH, -14.2, 0.82, true);
      const olives: [number, number, number, number][] = [
        [5.10, -16.8, 0.6, 0.70], [5.15, -11.4, 1.9, 0.64], [5.10, -5.8, 3.1, 0.68],
        [-5.18, -15.8, 1.1, 0.66], [-5.18, -7.8, 2.5, 0.64],
      ];
      for (const [ox, oz] of olives) addProcPlanter(b, M, ox, SH, oz, 1.25, false);
    },
    (g) => {
      putMeshy(g, "hydrant_jp.glb", 3.22, yH2 + 0.952 * 0.43 - 0.008, 18.2, -Math.PI * 0.5, 0.43);
      const bikeY = SH + 0.633 * 0.86 - 0.01;
      putMeshy(g, "bicycle_jp.glb", -4.92, bikeY, -10.8, Math.PI * 0.48, 0.86);
      putMeshy(g, "bicycle_jp.glb", 4.92, bikeY, -4.6, Math.PI * 0.53, 0.86);
      putMeshy(g, "bicycle_jp.glb", 16.5, bikeY, 4.48, 0.08, 0.86);
      const hydScale = 0.54;
      const hydY = SH + 0.952 * hydScale - 0.008;
      putMeshy(g, "hydrangea_pot.glb", 4.35, hydY, -19.6, 0.4, hydScale);
      putMeshy(g, "hydrangea_pot.glb", -5.22, hydY, -14.2, 2.2, 0.44);
      const oliY = SH + 0.949 * 0.70 - 0.008;
      const olives: [number, number, number, number][] = [
        [5.10, -16.8, 0.6, 0.70], [5.15, -11.4, 1.9, 0.64], [5.10, -5.8, 3.1, 0.68],
        [-5.18, -15.8, 1.1, 0.66], [-5.18, -7.8, 2.5, 0.64],
      ];
      for (const [ox, oz, ory, osc] of olives) putMeshy(g, "planter_olive.glb", ox, oliY, oz, ory, osc);
    },
  );

  // 0B. Pure Micro-Detail Leaf Clusters (3D chamfered sidewalk bricks, fallen leaves, curb weeds, easels, potted flora)
  const tier0Group = new Group();
  const tier0Batch = new MaterialBatcher();
  add3DHeroBrickPavers(tier0Group, M);
  addFallenLeaves(tier0Batch, M, 7741);
  addCurbWeeds(tier0Batch, M, [
    [-3.18, SH, -17.68], [-3.28, SH, -18.32], [-3.12, SH, -13.45], [-3.32, SH, -12.95],
    [-2.96, SH - 0.01, -16.8], [-2.96, SH - 0.01, -14.4], [-3.15, SH, -15.95],
    [3.12, SH, -15.1], [3.15, SH, -10.8],
  ]);
  addBollards(tier0Batch, M, [
    [-3.12, SH, -5.2], [-3.12, SH, -3.6], [-3.12, SH, 4.2], [-3.12, SH, 6.0],
    [3.12, SH, -5.2], [3.12, SH, -3.6], [3.12, SH, 3.65], [3.12, SH, 9.75],
  ]);
  addMenuEasel(tier0Batch, M, -4.48, SH, -17.3, 0.45, "m_cafe");
  addMenuEasel(tier0Batch, M, -4.75, SH, -30.2, 0.25, "m_bakery");
  addMenuEasel(tier0Batch, M, 4.75, SH, -12.6, -0.45, "m_ramen");
  addMenuEasel(tier0Batch, M, -4.85, SH, 14.5, 0.4, "m_vinyl");
  addBicycle(tier0Batch, M, 4.9, SH, 21.8, Math.PI * 0.46, 0);
  tier0Batch.flushInto(tier0Group, "tier0_micro");

  putPH(tier0Group, "potted_plant_02_1k.glb", 5.25, SH, -22.2, 0.4, 1.15);
  putPH(tier0Group, "potted_plant_04_1k.glb", 5.42, SH, -20.8, 1.8, 1.1);
  putPH(tier0Group, "fern_02_1k.glb", 5.15, SH, -19.2, 0.7, 1.2);
  putPH(tier0Group, "potted_plant_02_1k.glb", 5.38, SH, -17.1, 2.3, 1.05);
  putPH(tier0Group, "fern_02_1k.glb", 5.2, SH, -15.4, 1.1, 1.15);
  putPH(tier0Group, "potted_plant_04_1k.glb", 5.4, SH, -14.3, 0.2, 1.1);
  putPH(tier0Group, "potted_plant_02_1k.glb", -5.35, SH, -26.2, 0.9, 1.1);
  putPH(tier0Group, "potted_plant_04_1k.glb", -5.35, SH, -14.1, 2.1, 1.05);
  putPH(tier0Group, "fern_02_1k.glb", -5.35, SH, -11.9, 0.3, 1.0);
  putPH(tier0Group, "potted_plant_02_1k.glb", 5.35, SH, 3.0, 1.4, 1.15);
  putPH(tier0Group, "potted_plant_04_1k.glb", 5.35, SH, 10.5, 0.6, 1.15);
  putPH(tier0Group, "fern_02_1k.glb", 14.2, SH, 4.35, 0.5, 1.0);
  putPH(tier0Group, "potted_plant_02_1k.glb", 17.8, SH, 9.05, 2.4, 1.0);
  putPH(tier0Group, "metal_trash_can_1k.glb", -5.45, SH, -27.4, 0.2, 0.95);
  putPH(tier0Group, "metal_trash_can_1k.glb", 5.45, SH, 23.6, -0.3, 0.95);
  putPH(tier0Group, "plastic_crate_01_1k.glb", 13.8, SH, 9.05, 0.15, 1.0);
  putPH(tier0Group, "plastic_crate_02_1k.glb", 14.5, SH, 9.1, -0.25, 1.0);
  putPH(tier0Group, "propane_tank_1k.glb", 16.4, SH, 9.15, 0.4, 1.0);
  putPH(tier0Group, "cardboard_box_01_1k.glb", -5.5, SH, 25.5, 0.3, 0.9);

  ingestSubtree(tier0Group, {
    tier: 0,
    parentId: null,
    parentError: 0.032,
    selfError: 0.0,
    prefix: "t0_micro",
    maxTris: 1536,
  });

  // Serialize collected PointLights & SpotLights
  for (const child of lightsCollector.children) {
    if (child instanceof SpotLight) {
      lights.push({
        kind: "spot",
        group: (child.userData.group as string) ?? "lamp",
        color: child.color.getHex(),
        baseIntensity: (child.userData.baseIntensity as number) ?? child.intensity,
        distance: child.distance,
        radius: child.radius,
        pos: [+child.position.x.toFixed(3), +child.position.y.toFixed(3), +child.position.z.toFixed(3)],
        targetPos: [
          +child.target.position.x.toFixed(3),
          +child.target.position.y.toFixed(3),
          +child.target.position.z.toFixed(3),
        ],
        angle: +child.angle.toFixed(4),
        penumbra: +child.penumbra.toFixed(4),
      });
    } else if (child instanceof PointLight) {
      lights.push({
        kind: "point",
        group: (child.userData.group as string) ?? "shop",
        color: child.color.getHex(),
        baseIntensity: (child.userData.baseIntensity as number) ?? child.intensity,
        distance: child.distance,
        radius: child.radius,
        pos: [+child.position.x.toFixed(3), +child.position.y.toFixed(3), +child.position.z.toFixed(3)],
      });
    }
  }

  const outDir = join(rootDir, "clusters");
  mkdirSync(outDir, { recursive: true });
  const pagesBin = Buffer.concat(pageChunks);
  writeFileSync(join(outDir, "pages.bin"), pagesBin);

  const manifest: NaniteManifest = {
    version: 1,
    pagesFile: "clusters/pages.bin",
    totalClusters: nodes.filter((n) => n.kind !== "group").length,
    totalVirtualTris,
    nodes,
    lights,
  };
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest));

  const ms = performance.now() - t0;
  console.log(
    `[Nanite Baker] Compiled ${manifest.totalClusters} spatial clusters (${(totalVirtualTris / 1e6).toFixed(2)}M virtual tris, ` +
      `${lights.length} lights) -> ${(pagesBin.byteLength / 1e6).toFixed(2)} MB pages.bin in ${ms.toFixed(0)} ms`,
  );
}

if (import.meta.main) {
  bakeNaniteToDisk(resolve(import.meta.dirname, ".."));
}
