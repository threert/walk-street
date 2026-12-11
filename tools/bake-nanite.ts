// Offline Nanite-style Locked-Boundary QEM Meshlet-DAG & Binary Page Compiler for WalkRT.
//
// Compiles the unified 4-zone Tokyo world into:
//   - `clusters/manifest.json`: Multi-level (L0..L4, 5-level) Locked-Boundary Garland–Heckbert QEM Meshlet DAG
//     (enclosing bounding spheres, monotonic parent->child error bounds, QEM atomic cut groups, material keys,
//     byte ranges, instanced QEM architectural cohorts, GLTFModel hero prop leaves, and physical light fixtures)
//   - `clusters/pages.bin`: 4-byte-aligned raw Float32/Uint32 meshlet & instanced geometry buffers streamed
//     out-of-core at runtime via ThreeRT's `readAsset("clusters/pages.bin", byteOffset, byteLength)` and
//     dynamically reclaimed by the Fixed-Budget LRU GPU BLAS Cache Pool
//   - `clusters/tex/jp_*_{diff,mr,nor}.jpg`: Shared 1K PBR texture maps extracted once per Meshy building archetype

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
import { createStreetMaterials } from "../scene/materials.ts";
import type { MeshyBuildingId } from "../scene/meshy-buildings.ts";
import { getModularKitStats, recordInteriorWindows, resetModularKitStats } from "../scene/modular-facades.ts";
import type {
  NaniteClusterNode,
  NaniteLightSpec,
  NaniteManifest,
  NaniteQemGroupSpec,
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
import {
  buildMeshletQemDag,
  computeBoundingSphere,
  mergeEnclosingSpheres,
  parseGlbAsset,
  partitionIntoMeshlets,
  qemSimplifyMesh,
  type QemInputMesh,
} from "./qem-simplify.ts";

const TARGET_MESHLET_TRIS = 280;
const MAX_MESHLET_TRIS = 512;

const MESHY_BUILDING_IDS = new Set<string>([
  "jp_apt_cream_5f",
  "jp_apt_brick_6f",
  "jp_apt_grey_7f",
  "jp_office_midrise_8f",
  "jp_commercial_back_4f",
  "jp_machiya_alley_3f",
  "jp_house_kawara_2f_a",
  "jp_house_kawara_2f_b",
]);

interface CollectedMeshyPlacement {
  archId: MeshyBuildingId;
  tier: 0 | 1 | 2 | 3;
  matrix: Float32Array;
  pos: V3;
  rotY: number;
  scale: number | V3;
  maxScale: number;
}

export function bakeNaniteToDisk(rootDir: string) {
  const t0 = performance.now();
  resetModularKitStats();
  const M = createStreetMaterials();

  // Map MeshStandardMaterial instance -> property key on StreetMaterials
  const matToKey = new Map<MeshStandardMaterial, string>();
  for (const [k, v] of Object.entries(M)) {
    if (v && typeof v === "object" && "isMaterial" in (v as Record<string, unknown>)) {
      matToKey.set(v as MeshStandardMaterial, k);
    } else if (Array.isArray(v)) {
      v.forEach((item, idx) => {
        if (item && typeof item === "object" && "isMaterial" in item && !matToKey.has(item as MeshStandardMaterial)) {
          matToKey.set(item as MeshStandardMaterial, `${k}_${idx}`);
        }
      });
    }
  }
  const facadeSet = new Set<MeshStandardMaterial>(M.facadeMats);

  const nodes: NaniteClusterNode[] = [];
  const qemGroups: NaniteQemGroupSpec[] = [];
  const lights: NaniteLightSpec[] = [];
  const meshyPlacements: CollectedMeshyPlacement[] = [];
  const pageChunks: Buffer[] = [];

  let pageByteOffset = 0;
  let nextNodeId = 1;
  let nextQemGroupId = 1;
  let leafVirtualTris = 0;
  let dagHierarchyTris = 0;
  let maxQemLevels = 1;
  let totalLockedBoundaryEdges = 0;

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

  /** Packs welded geometry into 4-byte-aligned `[Float32 pos, Float32 uv, Int16 snorm nrm, Uint16/Uint32 index]`. */
  const packCompactGeo = (pos: Float32Array, nrm: Float32Array, uvs: Float32Array, idx: Uint32Array): Buffer => {
    const vc = (pos.length / 3) | 0;
    const ic = idx.length;
    const nrmI16Len = (vc * 3 + 1) & ~1;
    const nrmI16 = new Int16Array(nrmI16Len);
    for (let i = 0; i < vc * 3; i++) {
      const v = Math.max(-1, Math.min(1, nrm[i] || 0));
      nrmI16[i] = Math.round(v * 32767);
    }
    const nrmBuf = Buffer.from(nrmI16.buffer, nrmI16.byteOffset, nrmI16.byteLength);
    let idxBuf: Buffer;
    if (vc <= 65535) {
      const idxU16Len = (ic + 1) & ~1;
      const u16 = new Uint16Array(idxU16Len);
      for (let i = 0; i < ic; i++) u16[i] = idx[i];
      idxBuf = Buffer.from(u16.buffer, u16.byteOffset, u16.byteLength);
    } else {
      idxBuf = Buffer.from(idx.buffer, idx.byteOffset, idx.byteLength);
    }
    return Buffer.concat([f32Buf(pos), f32Buf(uvs), nrmBuf, idxBuf]);
  };

  /** Traverses an Object3D subtree, builds Locked-Boundary QEM Meshlet DAGs on meshes, and appends nodes. */
  const ingestSubtree = (
    container: Object3D,
    opts: {
      tier: 0 | 1 | 2 | 3;
      parentId: number | null;
      parentError: number;
      selfError: number;
      prefix: string;
      enableQemDag?: boolean;
      pinRoots?: boolean;
    },
  ): number[] => {
    container.updateWorldMatrix(true, true);
    const addedIds: number[] = [];
    const enableQem = opts.enableQemDag ?? true;

    const visit = (obj: Object3D) => {
      if (obj.movable) return; // Skip dynamic animated trains / vehicles / walkers

      if (obj instanceof InstancedMesh) {
        const geo = obj.geometry as BufferGeometry;
        const pos = geo.positions!;
        const nrm = geo.normals.length === pos.length ? geo.normals : new Float32Array(pos.length);
        const uvs = geo.uvs.length === (pos.length / 3) * 2 ? geo.uvs : new Float32Array((pos.length / 3) * 2);
        const rawIdx = geo.index;
        const idx = rawIdx && rawIdx.length > 0
          ? rawIdx instanceof Uint32Array ? rawIdx : new Uint32Array(rawIdx)
          : Uint32Array.from({ length: (pos.length / 3) | 0 }, (_, k) => k);
        const cnt = obj.count;
        const matArr = obj.instanceMatrix.array as Float32Array;
        const hasColor = Boolean(obj.instanceColor);

        const matKey = matToKey.get(obj.material);
        if (!matKey) throw new Error(`Unmapped InstancedMesh material: ${obj.material?.name}`);
        if (matKey.startsWith("interiorParallax") && cnt > 1) {
          const instBaseTris = (idx.length / 3) | 0;
          const winsPerArchetype = Math.max(1, Math.round(instBaseTris / 12));
          recordInteriorWindows(winsPerArchetype * (cnt - 1));
        }

        const baseSphere = computeBoundingSphere(pos);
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
        const instSphere: [number, number, number, number] = [+cx.toFixed(2), +cy.toFixed(2), +cz.toFixed(2), +maxR.toFixed(2)];
        const baseTris = (idx.length / 3) | 0;

        // If repeated instanced base geometry has >= 96 triangles, bake a multi-level QEM simplified instanced chain!
        if (enableQem && baseTris >= 96 && cnt >= 8) {
          const l0: QemInputMesh = { positions: pos, normals: nrm, uvs, index: idx };
          const s1 = qemSimplifyMesh(l0, 0.50, { lockOpenBoundary: true, minTriangles: 16 });
          const s2 = qemSimplifyMesh(s1.mesh, 0.50, { lockOpenBoundary: true, minTriangles: 12 });
          totalLockedBoundaryEdges += s1.lockedBoundaryEdges + s2.lockedBoundaryEdges;
          const chain: { mesh: QemInputMesh; err: number }[] = [
            { mesh: l0, err: 0 },
          ];
          if (s1.finalTris < baseTris * 0.85) {
            const e1 = Math.max(0.035, s1.errorMetres);
            chain.push({ mesh: s1.mesh, err: +e1.toFixed(4) });
            if (s2.finalTris < s1.finalTris * 0.85) {
              const e2 = Math.max(e1 * 2.2, e1 + s2.errorMetres, 0.12);
              chain.push({ mesh: s2.mesh, err: +e2.toFixed(4) });
            }
          }
          if (chain.length >= 2) {
            maxQemLevels = Math.max(maxQemLevels, chain.length);
            const instBufs = [f32Buf(matArr.subarray(0, cnt * 16))];
            if (hasColor && obj.instanceColor) {
              instBufs.push(f32Buf((obj.instanceColor.array as Float32Array).subarray(0, cnt * 3)));
            }
            // Store shared instance matrix (+ color) array ONCE across all QEM LOD levels of this InstancedMesh!
            const instRange = appendAligned(Buffer.concat(instBufs));
            const levelNodeIds: number[] = [];
            for (let lv = 0; lv < chain.length; lv++) {
              const cm = chain[lv].mesh;
              const weldedCm =
                lv === 0
                  ? (partitionIntoMeshlets(cm, Math.max(baseTris, 64), Math.max(baseTris, 64))[0] ?? cm)
                  : cm;
              const gRange = appendAligned(
                packCompactGeo(weldedCm.positions, weldedCm.normals, weldedCm.uvs, weldedCm.index),
              );
              const id = nextNodeId++;
              const isTop = lv === chain.length - 1;
              const triCount = ((weldedCm.index.length / 3) | 0) * cnt;
              nodes.push({
                id,
                kind: "instanced",
                name: `${opts.prefix}_inst_l${lv}_${id}`,
                tier: opts.tier,
                qemLevel: lv,
                isRoot: isTop,
                parentId: opts.parentId,
                childrenIds: [],
                parentGroupId: null,
                childGroupId: null,
                matKey,
                sphere: instSphere,
                parentSphere: instSphere,
                selfSphere: instSphere,
                parentError: isTop ? 1e9 : chain[lv + 1].err,
                selfError: chain[lv].err,
                vertCount: (weldedCm.positions.length / 3) | 0,
                idxCount: weldedCm.index.length,
                instanceCount: cnt,
                hasColor,
                triCount,
                geomByteOffset: gRange.offset,
                geomByteLength: gRange.length,
                byteOffset: instRange.offset,
                byteLength: instRange.length,
              });
              dagHierarchyTris += triCount;
              if (lv === 0) leafVirtualTris += triCount;
              levelNodeIds.push(id);
              addedIds.push(id);
            }
            for (let lv = 0; lv < chain.length - 1; lv++) {
              const gid = nextQemGroupId++;
              const childId = levelNodeIds[lv];
              const parentId = levelNodeIds[lv + 1];
              const cNode = nodes.find((n) => n.id === childId) as NaniteClusterNode & { parentGroupId?: number | null };
              const pNode = nodes.find((n) => n.id === parentId) as NaniteClusterNode & { childGroupId?: number | null };
              cNode.parentGroupId = gid;
              pNode.childGroupId = gid;
              qemGroups.push({
                id: gid,
                level: lv,
                parentNodeIds: [parentId],
                childNodeIds: [childId],
                sphere: instSphere,
                errorMetres: chain[lv + 1].err,
                lockedBoundaryEdges: s1.lockedBoundaryEdges,
              });
            }
            return;
          }
        }

        // Weld unwelded procedural instanced base geometry before packing
        const weldedBase = partitionIntoMeshlets({ positions: pos, normals: nrm, uvs, index: idx }, Math.max(baseTris, 64), Math.max(baseTris, 64))[0];
        const wP = weldedBase ? weldedBase.positions : pos;
        const wN = weldedBase ? weldedBase.normals : nrm;
        const wU = weldedBase ? weldedBase.uvs : uvs;
        const wI = weldedBase ? weldedBase.index : idx;
        const bufs = [
          packCompactGeo(wP, wN, wU, wI),
          f32Buf(matArr.subarray(0, cnt * 16)),
        ];
        if (hasColor && obj.instanceColor) {
          bufs.push(f32Buf((obj.instanceColor.array as Float32Array).subarray(0, cnt * 3)));
        }
        const { offset, length } = appendAligned(Buffer.concat(bufs));
        const triCount = baseTris * cnt;
        const id = nextNodeId++;
        const soloInstErr =
          opts.parentId !== null ? opts.parentError : opts.tier === 3 ? 1e9 : opts.tier === 2 ? 0.55 : opts.parentError;
        nodes.push({
          id,
          kind: "instanced",
          name: `${opts.prefix}_inst_${id}`,
          tier: opts.tier,
          isRoot: opts.tier === 3 || opts.parentId !== null,
          parentId: opts.parentId,
          childrenIds: [],
          matKey,
          sphere: instSphere,
          parentError: soloInstErr,
          selfError: opts.selfError,
          vertCount: (wP.length / 3) | 0,
          idxCount: wI.length,
          instanceCount: cnt,
          hasColor,
          triCount,
          byteOffset: offset,
          byteLength: length,
        });
        dagHierarchyTris += triCount;
        leafVirtualTris += triCount;
        addedIds.push(id);
        return;
      }

      if (obj instanceof Mesh) {
        const matKey = matToKey.get(obj.material);
        if (!matKey) throw new Error(`Unmapped Mesh material: ${obj.material?.name}`);
        const isFacade = facadeSet.has(obj.material);
        const geo = obj.geometry as BufferGeometry;
        const pos = geo.positions;
        if (!pos || pos.length === 0) return;

        // Transform vertices into world space if Mesh has non-identity parent/local transform
        const mEl = obj.matrixWorld.elements;
        const isIdent =
          Math.abs(mEl[0] - 1) < 1e-6 && Math.abs(mEl[5] - 1) < 1e-6 && Math.abs(mEl[10] - 1) < 1e-6 &&
          Math.abs(mEl[12]) < 1e-6 && Math.abs(mEl[13]) < 1e-6 && Math.abs(mEl[14]) < 1e-6 &&
          Math.abs(mEl[1]) < 1e-6 && Math.abs(mEl[2]) < 1e-6 && Math.abs(mEl[4]) < 1e-6;

        const vc = (pos.length / 3) | 0;
        const wPos = isIdent ? pos : new Float32Array(pos.length);
        const rawNrm = geo.normals.length === pos.length ? geo.normals : new Float32Array(pos.length);
        const wNrm = isIdent ? rawNrm : new Float32Array(pos.length);
        if (!isIdent) {
          for (let v = 0; v < vc; v++) {
            const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
            wPos[v * 3] = mEl[0] * x + mEl[4] * y + mEl[8] * z + mEl[12];
            wPos[v * 3 + 1] = mEl[1] * x + mEl[5] * y + mEl[9] * z + mEl[13];
            wPos[v * 3 + 2] = mEl[2] * x + mEl[6] * y + mEl[10] * z + mEl[14];
            const nx = rawNrm[v * 3], ny = rawNrm[v * 3 + 1], nz = rawNrm[v * 3 + 2];
            const rx = mEl[0] * nx + mEl[4] * ny + mEl[8] * nz;
            const ry = mEl[1] * nx + mEl[5] * ny + mEl[9] * nz;
            const rz = mEl[2] * nx + mEl[6] * ny + mEl[10] * nz;
            const rl = Math.hypot(rx, ry, rz) || 1;
            wNrm[v * 3] = rx / rl;
            wNrm[v * 3 + 1] = ry / rl;
            wNrm[v * 3 + 2] = rz / rl;
          }
        }
        const uvs = geo.uvs.length === vc * 2 ? geo.uvs : new Float32Array(vc * 2);
        const rawIdx = geo.index;
        const idx = rawIdx && rawIdx.length > 0
          ? rawIdx instanceof Uint32Array ? rawIdx : new Uint32Array(rawIdx)
          : Uint32Array.from({ length: vc }, (_, k) => k);
        const triCount = (idx.length / 3) | 0;
        if (triCount === 0) return;

        // Multi-Level Locked-Boundary QEM Meshlet Group DAG for any substantial mesh (> MAX_MESHLET_TRIS)
        if (enableQem && triCount > MAX_MESHLET_TRIS && opts.parentId === null) {
          const dag = buildMeshletQemDag(
            { positions: wPos, normals: wNrm, uvs, index: idx },
            {
              targetMeshletTris: TARGET_MESHLET_TRIS,
              maxMeshletTris: MAX_MESHLET_TRIS,
              groupSize: 5,
              reductionRatio: 0.5,
              maxLevels: 5,
            },
          );
          maxQemLevels = Math.max(maxQemLevels, dag.levels);
          totalLockedBoundaryEdges += dag.totalLockedBoundaryEdges;

          if (dag.groups.length > 0) {
            const rootSet = new Set<number>(dag.rootNodeIds);
            const localGroupToGlobal = new Map<number, number>();
            for (const g of dag.groups) {
              localGroupToGlobal.set(g.groupId, nextQemGroupId++);
            }
            const localNodeToGlobal = new Map<number, number>();
            for (const dn of dag.nodes) {
              const ml = dn.meshlet;
              const packed = packCompactGeo(ml.positions, ml.normals, ml.uvs, ml.index);
              const { offset, length } = appendAligned(packed);
              const id = nextNodeId++;
              localNodeToGlobal.set(dn.localId, id);
              const isRoot = rootSet.has(dn.localId);
              nodes.push({
                id,
                kind: "meshlet",
                name: `${opts.prefix}_qem_l${dn.level}_${id}`,
                tier: isRoot && (opts.pinRoots ?? opts.tier >= 2) ? 3 : opts.tier,
                qemLevel: dn.level,
                isRoot: isRoot && (opts.pinRoots ?? opts.tier >= 2),
                parentId: null,
                childrenIds: [],
                parentGroupId: dn.parentGroupId !== null ? localGroupToGlobal.get(dn.parentGroupId)! : null,
                childGroupId: dn.childGroupId !== null ? localGroupToGlobal.get(dn.childGroupId)! : null,
                matKey,
                isFacade,
                sphere: ml.sphere,
                parentSphere: dn.parentSphere,
                selfSphere: dn.selfSphere,
                parentError: isRoot ? opts.parentError : dn.parentError,
                selfError: dn.selfError,
                vertCount: ml.vertCount,
                triCount: ml.triCount,
                byteOffset: offset,
                byteLength: length,
              });
              dagHierarchyTris += ml.triCount;
              if (dn.level === 0) leafVirtualTris += ml.triCount;
              addedIds.push(id);
            }

            for (const g of dag.groups) {
              qemGroups.push({
                id: localGroupToGlobal.get(g.groupId)!,
                level: g.level,
                parentNodeIds: g.parentNodeIds.map((lid) => localNodeToGlobal.get(lid)!),
                childNodeIds: g.childNodeIds.map((lid) => localNodeToGlobal.get(lid)!),
                sphere: g.sphere,
                errorMetres: g.errorMetres,
                lockedBoundaryEdges: g.lockedBoundaryEdges,
              });
            }
            return;
          }
        }

        // Compact single-level meshlets (128–512 tris) for small fixtures / atomic proxy hulls
        const meshlets = partitionIntoMeshlets(
          { positions: wPos, normals: wNrm, uvs, index: idx },
          TARGET_MESHLET_TRIS,
          MAX_MESHLET_TRIS,
        );
        for (const ml of meshlets) {
          const packed = packCompactGeo(ml.positions, ml.normals, ml.uvs, ml.index);
          const { offset, length } = appendAligned(packed);
          const id = nextNodeId++;
          const soloParentErr =
            opts.parentId !== null ? opts.parentError : opts.tier === 3 ? 1e9 : opts.tier === 2 ? 0.42 : opts.parentError;
          nodes.push({
            id,
            kind: "meshlet",
            name: `${opts.prefix}_ml_${id}`,
            tier: opts.tier,
            qemLevel: 0,
            isRoot: opts.tier === 3 || opts.parentId !== null,
            parentId: opts.parentId,
            childrenIds: [],
            matKey,
            isFacade,
            sphere: ml.sphere,
            parentError: soloParentErr,
            selfError: opts.selfError,
            vertCount: ml.vertCount,
            triCount: ml.triCount,
            byteOffset: offset,
            byteLength: length,
          });
          dagHierarchyTris += ml.triCount;
          leafVirtualTris += ml.triCount;
          addedIds.push(id);
        }
        return;
      }

      if (obj instanceof GLTFModel) {
        // Intercept repeated high-poly Meshy Tokyo architectural GLBs (`meshy/jp_*.glb`):
        // L0 renders crisp shared-BLAS `GLTFModel` leaves (< 260 m, 0 UV distortion, 0 bytes in pages.bin),
        // stepping down beyond 260 m (< 0.85 px UV+geom error) into UV-aware QEM hull proxies (L1..L3).
        const bldgMatch = /^meshy\/(jp_[a-z0-9_]+)\.glb$/.exec(obj.uri);
        if (bldgMatch && MESHY_BUILDING_IDS.has(bldgMatch[1]) && opts.parentId === null) {
          const mEl = obj.matrixWorld.elements;
          const sx = +obj.scale.x.toFixed(4);
          const sy = +obj.scale.y.toFixed(4);
          const sz = +obj.scale.z.toFixed(4);
          meshyPlacements.push({
            archId: bldgMatch[1] as MeshyBuildingId,
            tier: opts.tier,
            matrix: Float32Array.from(mEl),
            pos: [+mEl[12].toFixed(3), +mEl[13].toFixed(3), +mEl[14].toFixed(3)],
            rotY: +obj.rotation.y.toFixed(4),
            scale: sx === sy && sy === sz ? sx : [sx, sy, sz],
            maxScale: Math.max(Math.abs(sx), Math.abs(sy), Math.abs(sz)),
          });
          return;
        }

        const id = nextNodeId++;
        const px = +obj.position.x.toFixed(3);
        const py = +obj.position.y.toFixed(3);
        const pz = +obj.position.z.toFixed(3);
        const sx = +obj.scale.x.toFixed(4);
        const sy = +obj.scale.y.toFixed(4);
        const sz = +obj.scale.z.toFixed(4);
        const scaleVal: number | V3 = sx === sy && sy === sz ? sx : [sx, sy, sz];
        const rad = obj.uri.includes("sedan") ? 2.4 : 1.15;
        const estTris = obj.uri.startsWith("meshy/") ? 11000 : 1600;
        const soloModelErr =
          opts.parentId !== null ? opts.parentError : opts.tier === 3 ? 1e9 : opts.tier === 2 ? 0.55 : opts.parentError;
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
          parentError: soloModelErr,
          selfError: opts.selfError,
          triCount: estTris,
          byteLength: 512,
        });
        dagHierarchyTris += estTris;
        leafVirtualTris += estTris;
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
  // TIER 3 — Macro Horizon, Skyline, Expressway & Urban Backdrop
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
    selfError: 0.0,
    prefix: "t3_macro",
    enableQemDag: true,
    pinRoots: true,
  });

  // =========================================================================
  // TIER 2 — Aoyama-Koji Hero Canyon, Shitamachi Quarter & Railway Viaduct
  //          Compiled via 5-Level Locked-Boundary QEM Meshlet Group DAGs!
  // =========================================================================
  const aoyamaRefinedGroup = new Group();
  const aoyamaBatch = new MaterialBatcher();
  buildStreetscape(aoyamaBatch, M);
  const bRng = makeRng(4207);
  for (let i = 0; i < BUILDINGS.length; i++) {
    buildHeroBuilding(aoyamaBatch, aoyamaRefinedGroup, lightsCollector, M, BUILDINGS[i], Math.floor(bRng.next() * 100000));
  }
  buildAlleyWalls(aoyamaBatch, aoyamaRefinedGroup, lightsCollector, M);
  const SH = 0.15;
  aoyamaBatch.flushInto(aoyamaRefinedGroup, "aoyama_arch");
  ingestSubtree(aoyamaRefinedGroup, {
    tier: 2,
    parentId: null,
    parentError: 1e9,
    selfError: 0.0,
    prefix: "t2_aoyama",
    enableQemDag: true,
    pinRoots: true,
  });

  const districtGroup = new Group();
  buildShitamachiQuarter(districtGroup, M);
  buildRailwayJunction(districtGroup, M, true);
  ingestSubtree(districtGroup, {
    tier: 2,
    parentId: null,
    parentError: 1e9,
    selfError: 0.0,
    prefix: "t2_district",
    enableQemDag: true,
    pinRoots: true,
  });

  // =========================================================================
  // Shared-BLAS GLTFModel L0 (< 260 m) + Far-Field 5D UV-QEM Proxy Baker
  // for all 8 Meshy Tokyo Architectural Archetypes
  // =========================================================================
  {
    const texDir = join(rootDir, "clusters/tex");
    mkdirSync(texDir, { recursive: true });

    const byArch = new Map<MeshyBuildingId, CollectedMeshyPlacement[]>();
    for (const pl of meshyPlacements) {
      let list = byArch.get(pl.archId);
      if (!list) {
        list = [];
        byArch.set(pl.archId, list);
      }
      list.push(pl);
    }

    // L0 = crisp shared-BLAS `GLTFModel` leaf (0 UV warp, 0 bytes in pages.bin, active for all foreground/midground < 530m @ 45deg / < 815m @ 31deg telephoto);
    // L1 -> L2 -> L3 = far-horizon 5D UV-Attribute QEM simplified hull proxies with strict 0 cross-chart tearing!
    const farProxyRatios = [0.55, 0.38, 0.26];

    for (const archId of MESHY_BUILDING_IDS as Set<MeshyBuildingId>) {
      const glbPath = join(rootDir, "meshy", `${archId}.glb`);
      const parsed = parseGlbAsset(readFileSync(glbPath));

      // Extract shared 1K PBR JPEG maps once per archetype into `clusters/tex/`
      if (parsed.baseColorImageIdx >= 0) {
        writeFileSync(join(texDir, `${archId}_diff.jpg`), parsed.images[parsed.baseColorImageIdx].bytes);
      }
      if (parsed.metallicRoughnessImageIdx >= 0) {
        writeFileSync(join(texDir, `${archId}_mr.jpg`), parsed.images[parsed.metallicRoughnessImageIdx].bytes);
      }
      if (parsed.normalImageIdx >= 0) {
        writeFileSync(join(texDir, `${archId}_nor.jpg`), parsed.images[parsed.normalImageIdx].bytes);
      }

      const placements = byArch.get(archId);
      if (!placements || placements.length === 0) continue;

      const baseSphere = computeBoundingSphere(parsed.mesh.positions);
      const baseR = Math.max(0.25, baseSphere[3]);
      const baseTris = (parsed.mesh.index.length / 3) | 0;

      // Precompute 3 far-horizon UV-displacement-aware QEM proxy levels (L1..L3) with strict 0 cross-chart UV tearing
      const proxyChain: { mesh: QemInputMesh; err: number; tris: number }[] = [];
      let curMesh = parsed.mesh;
      let prevRatio = 1.0;
      // Minimum L1 world-space error floor (0.44 m => > 1.05 px for all surface distances < 530 m @ 46 deg FOV and < 815 m @ 31 deg telephoto aerial FOV!)
      const l1MinUnscaledErr = 0.44;
      let prevErr = 0;

      for (let i = 0; i < farProxyRatios.length; i++) {
        const targetRatio = farProxyRatios[i];
        const stepRatio = targetRatio / prevRatio;
        prevRatio = targetRatio;
        const simp = qemSimplifyMesh(curMesh, stepRatio, {
          lockOpenBoundary: true,
          minNormalDot: 0.72,
          uvWeight: 1.6,
          chartWorldScale: baseR * 2.0,
          maxRmsError: baseR * (0.014 * Math.pow(1.35, i)),
          maxUvShiftMetres: baseR * (0.016 * Math.pow(1.4, i)),
          maxMicroChartCollapseDist: 0,
          minTriangles: 650,
        });
        totalLockedBoundaryEdges += simp.lockedBoundaryEdges;
        // Scale true (geom + UV-displacement) error by (1.05 / 0.85) so L0 stays active whenever true error > 0.85 px AND within < 260 m!
        const scaledTrueErr = simp.errorMetres * (1.05 / 0.85);
        const floorErr = l1MinUnscaledErr * Math.pow(2.15, i);
        const monotonicErr = +(Math.max(prevErr + scaledTrueErr, prevErr * 1.9 + floorErr)).toFixed(5);
        proxyChain.push({ mesh: simp.mesh, err: monotonicErr, tris: simp.finalTris });
        curMesh = simp.mesh;
        prevErr = monotonicErr;
      }

      const matKey = `meshy_${archId}`;

      // Store ONLY compact far-field QEM proxy geometries (L1..L3) once per archetype in `pages.bin`!
      const geomRanges = proxyChain.map((pc) =>
        appendAligned(packCompactGeo(pc.mesh.positions, pc.mesh.normals, pc.mesh.uvs, pc.mesh.index)),
      );

      // Partition placements into compact 42m x 42m spatial cohorts so per-cohort distance transitions are tight
      const cohorts = new Map<string, CollectedMeshyPlacement[]>();
      for (const pl of placements) {
        const cellSz = 42;
        const ck = `${Math.floor(pl.pos[0] / cellSz)}_${Math.floor(pl.pos[2] / cellSz)}`;
        let c = cohorts.get(ck);
        if (!c) {
          c = [];
          cohorts.set(ck, c);
        }
        c.push(pl);
      }

      for (const cohort of cohorts.values()) {
        const cnt = cohort.length;
        const matArr = new Float32Array(cnt * 16);
        const instSpheres: [number, number, number, number][] = [];
        let maxScale = 1;
        for (let i = 0; i < cnt; i++) {
          matArr.set(cohort[i].matrix, i * 16);
          const sc = cohort[i].maxScale;
          if (sc > maxScale) maxScale = sc;
          const r = baseSphere[3] * sc;
          instSpheres.push([
            +(cohort[i].pos[0] + baseSphere[0] * sc).toFixed(3),
            +(cohort[i].pos[1] + baseSphere[1] * sc).toFixed(3),
            +(cohort[i].pos[2] + baseSphere[2] * sc).toFixed(3),
            +r.toFixed(3),
          ]);
        }
        const cohortSphere = mergeEnclosingSpheres(instSpheres);
        const instRange = appendAligned(f32Buf(matArr));

        // L0 Leaves: Crisp shared-BLAS GLTFModel placements (0 bytes in pages.bin, 100% original unwarped UVs!)
        const l1WorldErr = +Math.max(0.44, proxyChain[0].err * maxScale).toFixed(4);
        const l0NodeIds: number[] = [];
        for (let i = 0; i < cnt; i++) {
          const pl = cohort[i];
          const id = nextNodeId++;
          nodes.push({
            id,
            kind: "model",
            name: `qem_${archId}_l0_glb_${id}`,
            tier: 1,
            qemLevel: 0,
            isRoot: false,
            parentId: null,
            childrenIds: [],
            parentGroupId: null,
            childGroupId: null,
            uri: `meshy/${archId}.glb`,
            pos: pl.pos,
            rotY: pl.rotY,
            scale: pl.scale,
            sphere: instSpheres[i],
            parentError: l1WorldErr,
            selfError: 0,
            triCount: baseTris,
            byteLength: 512,
          });
          dagHierarchyTris += baseTris;
          leafVirtualTris += baseTris;
          l0NodeIds.push(id);
        }

        // L1..L3 Far-Field (> 260 m) UV-QEM Proxy Instanced Nodes
        const proxyNodeIds: number[] = [];
        for (let i = 0; i < proxyChain.length; i++) {
          const lv = i + 1;
          const pm = proxyChain[i].mesh;
          const gRange = geomRanges[i];
          const id = nextNodeId++;
          const isTop = i === proxyChain.length - 1;
          const selfErr = i === 0 ? l1WorldErr : +(proxyChain[i].err * maxScale).toFixed(4);
          const parentErr = isTop ? 1e9 : +(proxyChain[i + 1].err * maxScale).toFixed(4);
          const triCount = proxyChain[i].tris * cnt;

          nodes.push({
            id,
            kind: "instanced",
            name: `qem_${archId}_l${lv}_${id}`,
            tier: isTop ? 3 : 2,
            qemLevel: lv,
            isRoot: isTop,
            parentId: null,
            childrenIds: [],
            parentGroupId: null,
            childGroupId: null,
            matKey,
            sphere: cohortSphere,
            parentSphere: cohortSphere,
            selfSphere: cohortSphere,
            parentError: parentErr,
            selfError: selfErr,
            vertCount: (pm.positions.length / 3) | 0,
            idxCount: pm.index.length,
            instanceCount: cnt,
            hasColor: false,
            triCount,
            geomByteOffset: gRange.offset,
            geomByteLength: gRange.length,
            byteOffset: instRange.offset,
            byteLength: instRange.length,
          });
          dagHierarchyTris += triCount;
          proxyNodeIds.push(id);
        }

        // Link L3 (root) -> L2 -> L1 -> L0 (shared-BLAS GLTFModel leaves) into inductive atomic QEM DAG groups
        const g0Id = nextQemGroupId++;
        for (const cid of l0NodeIds) {
          const cNode = nodes.find((n) => n.id === cid) as NaniteClusterNode & { parentGroupId?: number | null };
          cNode.parentGroupId = g0Id;
        }
        const l1Node = nodes.find((n) => n.id === proxyNodeIds[0]) as NaniteClusterNode & { childGroupId?: number | null };
        l1Node.childGroupId = g0Id;
        qemGroups.push({
          id: g0Id,
          level: 0,
          parentNodeIds: [proxyNodeIds[0]],
          childNodeIds: l0NodeIds,
          sphere: cohortSphere,
          errorMetres: l1WorldErr,
          lockedBoundaryEdges: 0,
        });

        for (let i = 0; i < proxyNodeIds.length - 1; i++) {
          const gid = nextQemGroupId++;
          const childId = proxyNodeIds[i];
          const parentId = proxyNodeIds[i + 1];
          const cNode = nodes.find((n) => n.id === childId) as NaniteClusterNode & { parentGroupId?: number | null };
          const pNode = nodes.find((n) => n.id === parentId) as NaniteClusterNode & { childGroupId?: number | null };
          cNode.parentGroupId = gid;
          pNode.childGroupId = gid;
          qemGroups.push({
            id: gid,
            level: i + 1,
            parentNodeIds: [parentId],
            childNodeIds: [childId],
            sphere: cohortSphere,
            errorMetres: +(proxyChain[i + 1].err * maxScale).toFixed(4),
            lockedBoundaryEdges: 0,
          });
        }
      }
    }
  }

  // =========================================================================
  // TIER 1 — Fine Street Fixtures, Lamps, Signals, Cables, Lanterns & AC Units
  // =========================================================================
  const tier1Group = new Group();
  const tier1Batch = new MaterialBatcher();
  addStreetTree(tier1Batch, M, -3.55, SH, -31.5, 8.2, 101);
  addStreetTree(tier1Batch, M, -3.55, SH, -15.2, 8.6, 155);
  addStreetTree(tier1Batch, M, -3.55, SH, -5.8, 8.4, 202);
  addStreetTree(tier1Batch, M, -3.55, SH, 19.8, 8.0, 303);
  addStreetTree(tier1Batch, M, 3.55, SH, -20.5, 8.4, 404);
  addStreetTree(tier1Batch, M, 3.55, SH, 16.5, 7.8, 505);
  addStreetTree(tier1Batch, M, 3.55, SH, 32.5, 8.2, 606);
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
    selfError: 0.0,
    prefix: "t1_fixture",
    enableQemDag: false,
    pinRoots: false,
  });

  // =========================================================================
  // TIER 0 — Micro Street Leaf Details & Atomic Proxy->Meshy-GLB Hero Props
  // =========================================================================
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
      enableQemDag: false,
      pinRoots: true,
    });

    const cGroup = new Group();
    buildGlbs(cGroup);
    const cIds = ingestSubtree(cGroup, {
      tier: 0,
      parentId: gid,
      parentError: 0.055,
      selfError: 0.0,
      prefix: `t0_${name}_glb`,
      enableQemDag: false,
      pinRoots: false,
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

  // 0B. Pure Micro-Detail Leaf Clusters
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
    enableQemDag: false,
    pinRoots: false,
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

  const modStats = getModularKitStats();
  const manifest: NaniteManifest = {
    version: 2,
    pagesFile: "clusters/pages.bin",
    compactPages: true,
    qemLevels: maxQemLevels,
    lockedBoundaryEdges: totalLockedBoundaryEdges,
    totalClusters: nodes.filter((n) => n.kind !== "group").length,
    totalVirtualTris: leafVirtualTris,
    dagHierarchyTris,
    modularKit: modStats,
    nodes,
    qemGroups,
    lights,
  };
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest));

  const ms = performance.now() - t0;
  console.log(
    `[Nanite QEM Baker] Compiled ${manifest.totalClusters} spatial clusters across ${maxQemLevels} QEM levels ` +
      `(${qemGroups.length} atomic QEM groups, ${totalLockedBoundaryEdges} locked boundary edges, ` +
      `${(leafVirtualTris / 1e6).toFixed(2)}M leaf virtual tris / ${(dagHierarchyTris / 1e6).toFixed(2)}M DAG tris, ` +
      `${modStats.interiorWindowCount} 3D parallax windows, ${lights.length} lights) -> ${(pagesBin.byteLength / (1024 * 1024)).toFixed(2)} MiB pages.bin in ${ms.toFixed(0)} ms`,
  );
  return manifest;
}

if (import.meta.main) {
  bakeNaniteToDisk(resolve(import.meta.dirname, ".."));
}
