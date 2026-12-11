// Nanite-style Multi-Level QEM Meshlet Group DAG & Fixed-Budget LRU GPU Eviction Pool for ThreeRT HW Ray Tracing.
//
// Core principles:
//   1. Locked-Boundary Multi-Level QEM Meshlet DAG (`L0` leaves -> `L1` -> `L2` -> `L3` -> `L4` root):
//      Every large architectural, street, rooftop, viaduct & skyline mesh (plus repeated architectural GLBs) is
//      simplified offline via Garland–Heckbert QEM (`tools/qem-simplify.ts`) in groups of 4–8 adjacent 128–512 tri
//      meshlets with locked group-boundary vertices/edges (zero cracks across mixed-LOD cuts!) and strictly
//      monotonic enclosing error spheres (`parentError > selfError >= 0`, `parentSphere >= selfSphere`).
//   2. Out-of-Core Byte-Range Page Streaming: Meshlet & instanced geometry buffers live in `clusters/pages.bin`
//      and stream on demand via ThreeRT's `readAsset("clusters/pages.bin", byteOffset, byteLength)` ordered by
//      descending projected screen-space pixel error.
//   3. Parent-Waits-For-Children Atomic Group Handoff: Top-down group cut evaluation keeps coarse parent meshlets
//      visible in GPU BLAS until 100% of a group's refined child meshlets are resident — zero holes, zero cracks.
//   4. Fixed-Budget Resident Geometry & BLAS LRU Eviction Pool: Tracks per-page byte footprint, triangle count,
//      and `lastUsedFrame`. When resident streamed pages exceed `maxResidentMB` / `maxResidentPages`, evicts cold
//      non-cut pages in strict LRU order (`parent.remove(obj)` + `geometry.dispose()`), reclaiming ThreeRT GPU
//      BLAS, vertex/index buffers, JS geometry bindings, and native `World::geometries` memory in place.

import {
  BufferGeometry,
  GLTFModel,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  PointLight,
  SpotLight,
  preloadModel,
  readAsset,
  type MeshStandardMaterial,
  type Object3D,
  type PerspectiveCamera,
} from "@threert/scene";
import type { V3 } from "./builder.ts";
import type { ModularKitStats } from "./modular-facades.ts";

export interface NaniteMeshletNode {
  id: number;
  kind: "meshlet";
  name: string;
  tier: 0 | 1 | 2 | 3;
  qemLevel?: number;
  isRoot?: boolean;
  parentId: number | null;
  childrenIds: number[];
  parentGroupId?: number | null;
  childGroupId?: number | null;
  matKey: string;
  isFacade: boolean;
  sphere: [cx: number, cy: number, cz: number, r: number];
  parentSphere?: [cx: number, cy: number, cz: number, r: number];
  selfSphere?: [cx: number, cy: number, cz: number, r: number];
  parentError: number;
  selfError: number;
  vertCount: number;
  triCount: number;
  byteOffset: number;
  byteLength: number;
}

export interface NaniteInstancedNode {
  id: number;
  kind: "instanced";
  name: string;
  tier: 0 | 1 | 2 | 3;
  qemLevel?: number;
  isRoot?: boolean;
  parentId: number | null;
  childrenIds: number[];
  parentGroupId?: number | null;
  childGroupId?: number | null;
  matKey: string;
  sphere: [cx: number, cy: number, cz: number, r: number];
  parentSphere?: [cx: number, cy: number, cz: number, r: number];
  selfSphere?: [cx: number, cy: number, cz: number, r: number];
  parentError: number;
  selfError: number;
  vertCount: number;
  idxCount: number;
  instanceCount: number;
  hasColor: boolean;
  triCount: number;
  geomByteOffset?: number;
  geomByteLength?: number;
  byteOffset: number;
  byteLength: number;
}

export interface NaniteModelNode {
  id: number;
  kind: "model";
  name: string;
  tier: 0 | 1 | 2 | 3;
  qemLevel?: number;
  isRoot?: boolean;
  parentId: number | null;
  childrenIds: number[];
  parentGroupId?: number | null;
  childGroupId?: number | null;
  uri: string;
  pos: V3;
  rotY: number;
  scale: number | V3;
  sphere: [cx: number, cy: number, cz: number, r: number];
  parentError: number;
  selfError: number;
  triCount: number;
  byteLength?: number;
}

export interface NaniteProxyGroupNode {
  id: number;
  kind: "group";
  name: string;
  tier: 0 | 1 | 2 | 3;
  parentId: number | null;
  childrenIds: number[];
  /** Coarse parent hull cluster IDs kept visible until all `childrenIds` are resident. */
  hullClusterIds: number[];
  sphere: [cx: number, cy: number, cz: number, r: number];
  parentError: number;
  selfError: number;
  triCount: number;
}

export type NaniteClusterNode =
  | NaniteMeshletNode
  | NaniteInstancedNode
  | NaniteModelNode
  | NaniteProxyGroupNode;

export interface NaniteQemGroupSpec {
  id: number;
  level: number;
  parentNodeIds: number[];
  childNodeIds: number[];
  sphere: [cx: number, cy: number, cz: number, r: number];
  errorMetres: number;
  lockedBoundaryEdges: number;
}

export interface NaniteLightSpec {
  kind: "point" | "spot";
  group: string;
  color: number;
  baseIntensity: number;
  distance: number;
  radius: number;
  pos: V3;
  targetPos?: V3;
  angle?: number;
  penumbra?: number;
}

export interface NaniteManifest {
  version: 2 | 1;
  pagesFile: string;
  compactPages?: boolean;
  qemLevels?: number;
  lockedBoundaryEdges?: number;
  totalClusters: number;
  totalVirtualTris: number;
  dagHierarchyTris?: number;
  modularKit?: ModularKitStats;
  nodes: NaniteClusterNode[];
  qemGroups?: NaniteQemGroupSpec[];
  lights: NaniteLightSpec[];
}

export interface NaniteStats {
  activeClusters: number;
  totalClusters: number;
  activeTris: number;
  residentPages: number;
  residentTris: number;
  virtualTris: number;
  qemLevels: number;
  residentMB: number;
  budgetMB: number;
  streamedPages: number;
  evictedPages: number;
  reloadedPages: number;
  lockedBoundaryEdges: number;
  preloadedModels: number;
  maxPxError: number;
  cameraDistOrigin: number;
}

export interface NaniteDAGOptions {
  viewportHeight?: number;
  /** Maximum resident streamed geometry pool budget in MiB (default: 48 MiB). */
  maxResidentMB?: number;
  /** Optional cap on maximum resident evictable pages (default: Infinity). */
  maxResidentPages?: number;
  pxThreshold?: number;
}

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

function nodeByteFootprint(node: NaniteClusterNode): number {
  if (node.kind === "meshlet") {
    // Unpacked GPU vertex + index + own-BLAS footprint (~1.35x compact page bytes)
    return Math.ceil(node.byteLength * 1.35);
  }
  if (node.kind === "instanced") {
    return Math.ceil(node.byteLength * 1.35);
  }
  if (node.kind === "model") {
    // ThreeRT shares ONE single GPU BLAS per unique `.glb` URI across all GLTFModel placements (`scene.rs:1836`);
    // each active GLTFModel node is a lightweight TLAS transform instance referencing that shared BLAS.
    return node.byteLength ?? 512;
  }
  return 0;
}

function decodeGeometryBuffer(
  buf: ArrayBuffer,
  vc: number,
  ic: number,
  compact: boolean,
): { pos: Float32Array; nrm: Float32Array; uvs: Float32Array; idx: Uint32Array; byteEnd: number } {
  if (!compact) {
    let off = 0;
    const pos = new Float32Array(buf, off, vc * 3); off += vc * 3 * 4;
    const nrm = new Float32Array(buf, off, vc * 3); off += vc * 3 * 4;
    const uvs = new Float32Array(buf, off, vc * 2); off += vc * 2 * 4;
    const idx = new Uint32Array(buf, off, ic);      off += ic * 4;
    return { pos, nrm, uvs, idx, byteEnd: off };
  }
  let off = 0;
  const pos = new Float32Array(buf, off, vc * 3); off += vc * 3 * 4;
  const uvs = new Float32Array(buf, off, vc * 2); off += vc * 2 * 4;
  const nrmI16Len = (vc * 3 + 1) & ~1;
  const nrmI16 = new Int16Array(buf, off, vc * 3); off += nrmI16Len * 2;
  const nrm = new Float32Array(vc * 3);
  const invSnorm = 1.0 / 32767.0;
  for (let i = 0; i < vc * 3; i++) nrm[i] = nrmI16[i] * invSnorm;
  let idx: Uint32Array;
  if (vc <= 65535) {
    const idxU16Len = (ic + 1) & ~1;
    const u16 = new Uint16Array(buf, off, ic); off += idxU16Len * 2;
    idx = Uint32Array.from(u16);
  } else {
    idx = new Uint32Array(buf, off, ic); off += ic * 4;
  }
  return { pos, nrm, uvs, idx, byteEnd: off };
}

interface RuntimeClusterState {
  node: NaniteClusterNode;
  obj: Object3D | null;
  attached: boolean;
  resident: boolean;
  visible: boolean;
  refinedActive: boolean;
  pinnedRoot: boolean;
  byteFootprint: number;
  lastUsedFrame: number;
  evictCount: number;
}

interface RuntimeQemGroupState {
  spec: NaniteQemGroupSpec;
  refinedActive: boolean;
}

export class NaniteClusterDAG {
  public readonly manifest: NaniteManifest;
  private readonly states: Map<number, RuntimeClusterState> = new Map();
  private readonly qemGroupsTopDown: RuntimeQemGroupState[] = [];
  private readonly qemGroupById: Map<number, RuntimeQemGroupState> = new Map();
  private readonly qemOwnedNodes = new Set<number>();
  private readonly qemRootNodeIds: number[] = [];

  private readonly matLookup: Record<string, MeshStandardMaterial>;
  private readonly staticRoot: Group;
  private readonly facadeRoot: Group;
  private readonly lightsRoot: Group;
  private readonly preloadedUris = new Set<string>();
  private readonly sharedGeos: Map<number, { geo: BufferGeometry; refs: number; byteFootprint: number }> = new Map();

  private prevCamPos: V3 | null = null;
  private camVel: V3 = [0, 0, 0];
  private lastCamPos: V3 = [0, 0, 0];
  private viewportHeight = 1080;
  private frameCounter = 0;

  /** Target projected screen-space error threshold in pixels (1.05 px = sub-pixel pop-free cut). */
  public pxThreshold = 1.05;
  /** Per-frame triangle streaming budget during continuous live flight (prevents frame-time spikes). */
  public maxStreamTrisPerFrame = 180_000;
  public maxStreamPagesPerFrame = 48;
  /** Configurable Fixed-Budget Resident Geometry & BLAS LRU Cache Pool limits. */
  public maxResidentMB = 128;
  public maxResidentPages = Infinity;

  private streamedPagesCount = 0;
  private evictedPagesCount = 0;
  private reloadedPagesCount = 0;
  private residentPagesCount = 0;
  private residentTrisCount = 0;
  private residentBytesCount = 0;
  private lastMaxPxError = 0;
  private lastActiveClusters = 0;
  private lastActiveTris = 0;

  constructor(
    manifestPath: string,
    matLookup: Record<string, MeshStandardMaterial>,
    staticRoot: Group,
    facadeRoot: Group,
    lightsRoot: Group,
    viewportOrOpts: number | NaniteDAGOptions = 1080,
  ) {
    const raw = decodeUtf8(new Uint8Array(readAsset(manifestPath)));
    this.manifest = JSON.parse(raw) as NaniteManifest;
    this.matLookup = matLookup;
    this.staticRoot = staticRoot;
    this.facadeRoot = facadeRoot;
    this.lightsRoot = lightsRoot;

    if (typeof viewportOrOpts === "number") {
      this.viewportHeight = viewportOrOpts;
    } else {
      this.viewportHeight = viewportOrOpts.viewportHeight ?? 1080;
      if (viewportOrOpts.maxResidentMB !== undefined) this.maxResidentMB = viewportOrOpts.maxResidentMB;
      if (viewportOrOpts.maxResidentPages !== undefined) this.maxResidentPages = viewportOrOpts.maxResidentPages;
      if (viewportOrOpts.pxThreshold !== undefined) this.pxThreshold = viewportOrOpts.pxThreshold;
    }

    const qemSpecs = this.manifest.qemGroups ?? [];
    for (const gs of qemSpecs) {
      const gst: RuntimeQemGroupState = { spec: gs, refinedActive: false };
      this.qemGroupsTopDown.push(gst);
      this.qemGroupById.set(gs.id, gst);
      for (const pid of gs.parentNodeIds) this.qemOwnedNodes.add(pid);
      for (const cid of gs.childNodeIds) this.qemOwnedNodes.add(cid);
    }
    // Sort QEM groups strictly top-down (coarsest level -> finest level 0) for inductive atomic cut evaluation
    this.qemGroupsTopDown.sort((a, b) => b.spec.level - a.spec.level);

    // Identify coarse hull clusters of legacy/atomic proxy groups so safety roots stay pinned
    const hullPinned = new Set<number>();
    for (const node of this.manifest.nodes) {
      if (node.kind === "group") {
        for (const hid of node.hullClusterIds) hullPinned.add(hid);
      }
    }

    for (const node of this.manifest.nodes) {
      const isQemRoot = this.qemOwnedNodes.has(node.id) && (node.parentGroupId === null || node.parentGroupId === undefined);
      if (isQemRoot) this.qemRootNodeIds.push(node.id);
      const pinnedRoot =
        node.kind !== "group" &&
        (Boolean(node.isRoot) || isQemRoot || hullPinned.has(node.id) || (node.tier === 3 && !this.qemOwnedNodes.has(node.id)));

      this.states.set(node.id, {
        node,
        obj: null,
        attached: false,
        resident: node.kind === "group",
        visible: false,
        refinedActive: false,
        pinnedRoot,
        byteFootprint: nodeByteFootprint(node),
        lastUsedFrame: 0,
        evictCount: 0,
      });
    }

    // Reconstruct physical street & storefront lights from manifest
    for (const l of this.manifest.lights) {
      if (l.kind === "spot") {
        const sp = new SpotLight(l.color, l.baseIntensity, l.distance, l.angle ?? Math.PI * 0.48, l.penumbra ?? 0.6);
        sp.radius = l.radius;
        sp.position.set(l.pos[0], l.pos[1], l.pos[2]);
        const tp = l.targetPos ?? [l.pos[0], 0, l.pos[2]];
        sp.target.position.set(tp[0], tp[1], tp[2]);
        sp.userData = { group: l.group, baseIntensity: l.baseIntensity };
        this.lightsRoot.add(sp);
        this.lightsRoot.add(sp.target);
      } else {
        const pl = new PointLight(l.color, l.baseIntensity, l.distance);
        pl.radius = l.radius;
        pl.position.set(l.pos[0], l.pos[1], l.pos[2]);
        pl.userData = { group: l.group, baseIntensity: l.baseIntensity };
        this.lightsRoot.add(pl);
      }
    }

    // Pre-register all procedural materials in ThreeRT's GPU material/texture page table at cold boot via hidden 1-tri
    // anchors so out-of-core meshlet streaming & LRU BLAS eviction commit 100% in-place with zero atlas rebuilds!
    const anchorGeo = new BufferGeometry();
    anchorGeo.positions = new Float32Array([0, -500, 0, 0.001, -500, 0, 0, -500, 0.001]);
    anchorGeo.normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]);
    anchorGeo.uvs = new Float32Array([0, 0, 1, 0, 0, 1]);
    anchorGeo.index = new Uint32Array([0, 1, 2]);
    for (const [matKey, mat] of Object.entries(this.matLookup)) {
      const anchor = new Mesh(anchorGeo, mat);
      anchor.name = `_mat_anchor_${matKey}`;
      anchor.visible = false;
      (this.isFacadeMatKey(matKey) ? this.facadeRoot : this.staticRoot).add(anchor);
    }

    const anchoredUris = new Set<string>();
    for (const node of this.manifest.nodes) {
      if (node.kind === "model" && !anchoredUris.has(node.uri)) {
        anchoredUris.add(node.uri);
        const mAnchor = new GLTFModel(node.uri);
        mAnchor.name = `_glb_tex_anchor_${anchoredUris.size}`;
        mAnchor.position.set(0, -500, 0);
        mAnchor.scale.set(0.0001, 0.0001, 0.0001);
        mAnchor.visible = true;
        this.staticRoot.add(mAnchor);
      }
    }

    // Materialize pinned coarse safety roots immediately at cold boot so frame 0 has 100% watertight 3.6 km horizon
    for (const st of this.states.values()) {
      if (st.pinnedRoot) {
        this.materializeCluster(st);
        this.setClusterVisible(st, true);
      }
    }
  }

  private isFacadeMatKey(matKey: string): boolean {
    return (
      matKey.startsWith("brick") ||
      matKey.startsWith("tile") ||
      matKey.startsWith("plaster") ||
      matKey.startsWith("stucco") ||
      matKey.startsWith("cladding") ||
      matKey.startsWith("concreteArch") ||
      matKey.startsWith("interiorParallax")
    );
  }

  /** Computes projected screen-space error (in pixels) of `errorMetres` on bounding sphere `[cx, cy, cz, r]`. */
  private projectedPxError(sphere: [number, number, number, number], errorMetres: number, camPos: V3, projScale: number): number {
    if (errorMetres <= 0) return 0;
    if (!Number.isFinite(errorMetres) || errorMetres > 1e7) return 1e9;
    const dx = sphere[0] - camPos[0];
    const dy = sphere[1] - camPos[1];
    const dz = sphere[2] - camPos[2];
    const surfaceDist = Math.max(0.15, Math.hypot(dx, dy, dz) - sphere[3]);
    return (errorMetres / surfaceDist) * projScale;
  }

  /** Streams and decodes a single binary meshlet, instanced cluster, or GLTFModel leaf into ThreeRT's GPU BLAS. */
  private materializeCluster(st: RuntimeClusterState): number {
    if (st.resident) return 0;
    const node = st.node;
    const compact = Boolean(this.manifest.compactPages);
    if (node.kind === "meshlet") {
      const buf = readAsset(this.manifest.pagesFile, node.byteOffset, node.byteLength);
      const vc = node.vertCount;
      const ic = node.triCount * 3;
      const dec = decodeGeometryBuffer(buf, vc, ic, compact);
      const g = new BufferGeometry();
      g.positions = dec.pos;
      g.normals = dec.nrm;
      g.uvs = dec.uvs;
      g.index = dec.idx;
      const mat = this.matLookup[node.matKey];
      if (!mat) throw new Error(`NaniteClusterDAG: unknown material '${node.matKey}'`);
      const mesh = new Mesh(g, mat);
      mesh.name = node.name;
      // Give evictable streamed meshlets their own compact GPU BLAS (`own_blas`) so LRU `remove()` + `geometry.dispose()`
      // frees GPU BLAS, SceneBinding geometry entry & native `World::drop_geometry` 100% in place!
      if (!st.pinnedRoot) {
        mesh.dynamicGeometry = true;
      }
      mesh.visible = false;
      (node.isFacade ? this.facadeRoot : this.staticRoot).add(mesh);
      st.obj = mesh;
      st.attached = true;
      st.resident = true;
      st.lastUsedFrame = this.frameCounter;
      this.streamedPagesCount++;
      if (st.evictCount > 0) this.reloadedPagesCount++;
      this.residentPagesCount++;
      this.residentTrisCount += node.triCount;
      this.residentBytesCount += st.byteFootprint;
      return node.triCount;
    }

    if (node.kind === "instanced") {
      const vc = node.vertCount;
      const ic = node.idxCount;
      const cnt = node.instanceCount;
      let g: BufferGeometry;
      let matArr: Float32Array;
      let colArr: Float32Array | null = null;

      if (node.geomByteOffset !== undefined && node.geomByteLength !== undefined) {
        let sg = this.sharedGeos.get(node.geomByteOffset);
        if (!sg) {
          const gBuf = readAsset(this.manifest.pagesFile, node.geomByteOffset, node.geomByteLength);
          const dec = decodeGeometryBuffer(gBuf, vc, ic, compact);
          const sharedGeo = new BufferGeometry();
          sharedGeo.positions = dec.pos;
          sharedGeo.normals = dec.nrm;
          sharedGeo.uvs = dec.uvs;
          sharedGeo.index = dec.idx;
          const fp = Math.ceil(node.geomByteLength * 1.35);
          sg = { geo: sharedGeo, refs: 0, byteFootprint: fp };
          this.sharedGeos.set(node.geomByteOffset, sg);
          this.residentBytesCount += fp;
        }
        sg.refs++;
        g = sg.geo;

        const iBuf = readAsset(this.manifest.pagesFile, node.byteOffset, node.byteLength);
        matArr = new Float32Array(iBuf, 0, cnt * 16);
        if (node.hasColor) {
          colArr = new Float32Array(iBuf.slice(cnt * 16 * 4, cnt * 16 * 4 + cnt * 3 * 4));
        }
      } else {
        const buf = readAsset(this.manifest.pagesFile, node.byteOffset, node.byteLength);
        const dec = decodeGeometryBuffer(buf, vc, ic, compact);
        let off = dec.byteEnd;
        matArr = new Float32Array(buf, off, cnt * 16); off += cnt * 16 * 4;
        if (node.hasColor) {
          colArr = new Float32Array(buf.slice(off, off + cnt * 3 * 4));
        }
        g = new BufferGeometry();
        g.positions = dec.pos;
        g.normals = dec.nrm;
        g.uvs = dec.uvs;
        g.index = dec.idx;
      }

      const mat = this.matLookup[node.matKey];
      if (!mat) throw new Error(`NaniteClusterDAG: unknown material '${node.matKey}'`);
      const im = new InstancedMesh(g, mat, cnt);
      im.name = node.name;
      im.instanceMatrix.array.set(matArr);
      im.instanceMatrix.needsUpdate = true;
      if (colArr) {
        im.instanceColor = new InstancedBufferAttribute(colArr, 3);
        im.instanceColor.needsUpdate = true;
      }
      // Attach InstancedMesh when first made visible (ThreeRT in-place edits expect newly-added InstancedMesh to be shown)
      im.visible = true;
      st.obj = im;
      st.attached = false;
      st.resident = true;
      st.lastUsedFrame = this.frameCounter;
      this.streamedPagesCount++;
      if (st.evictCount > 0) this.reloadedPagesCount++;
      this.residentPagesCount++;
      this.residentTrisCount += node.triCount;
      this.residentBytesCount += st.byteFootprint;
      return node.triCount;
    }

    if (node.kind === "model") {
      const m = new GLTFModel(node.uri);
      m.name = node.name;
      m.position.set(node.pos[0], node.pos[1], node.pos[2]);
      m.rotation.y = node.rotY;
      if (Array.isArray(node.scale)) {
        m.scale.set(node.scale[0], node.scale[1], node.scale[2]);
      } else if (node.scale !== 1) {
        m.scale.set(node.scale, node.scale, node.scale);
      }
      m.visible = true;
      st.obj = m;
      st.attached = false;
      st.resident = true;
      st.lastUsedFrame = this.frameCounter;
      this.streamedPagesCount++;
      if (st.evictCount > 0) this.reloadedPagesCount++;
      this.residentPagesCount++;
      this.residentTrisCount += node.triCount;
      this.residentBytesCount += st.byteFootprint;
      return node.triCount;
    }

    st.resident = true;
    return 0;
  }

  /** Evicts a cold non-cut cluster from scene graph and disposes its BufferGeometry (`World::drop_geometry`). */
  private evictCluster(st: RuntimeClusterState) {
    if (!st.resident || st.pinnedRoot || st.node.kind === "group") return;
    if (st.obj) {
      if (st.attached && st.obj.parent) {
        st.obj.parent.remove(st.obj);
      }
      if (st.node.kind === "instanced" && st.node.geomByteOffset !== undefined) {
        const sg = this.sharedGeos.get(st.node.geomByteOffset);
        if (sg) {
          sg.refs--;
          if (sg.refs <= 0) {
            sg.geo.dispose();
            this.sharedGeos.delete(st.node.geomByteOffset);
            this.residentBytesCount = Math.max(0, this.residentBytesCount - sg.byteFootprint);
          }
        }
      } else if (st.obj instanceof Mesh || st.obj instanceof InstancedMesh) {
        const g = st.obj.geometry;
        if (g instanceof BufferGeometry) {
          g.dispose();
        }
      }
    }
    st.obj = null;
    st.attached = false;
    st.resident = false;
    st.visible = false;
    st.evictCount++;
    this.evictedPagesCount++;
    this.residentPagesCount = Math.max(0, this.residentPagesCount - 1);
    this.residentTrisCount = Math.max(0, this.residentTrisCount - st.node.triCount);
    this.residentBytesCount = Math.max(0, this.residentBytesCount - st.byteFootprint);
  }

  private setClusterVisible(st: RuntimeClusterState, vis: boolean) {
    if (st.visible === vis && (!vis || st.attached)) return;
    st.visible = vis;
    if (!st.obj) return;
    if (st.node.kind === "instanced" || st.node.kind === "model") {
      if (vis && !st.attached) {
        st.obj.visible = true;
        const targetGroup = st.node.kind === "instanced" && this.isFacadeMatKey(st.node.matKey) ? this.facadeRoot : this.staticRoot;
        targetGroup.add(st.obj);
        st.attached = true;
      } else if (st.attached) {
        st.obj.visible = vis;
      }
    } else {
      st.obj.visible = vis;
    }
  }

  /** Flushes the entire required DAG cut immediately (used on initial setup pose, `V` view jumps, and offline stills). */
  public flushImmediate(camera: PerspectiveCamera) {
    this.prevCamPos = [camera.position.x, camera.position.y, camera.position.z];
    this.camVel = [0, 0, 0];
    this.evaluateCut(camera, 0, Infinity, Infinity);
  }

  /** Evaluates the monotonic screen-space error DAG cut, streams needed child pages, and enforces LRU memory budget. */
  public update(camera: PerspectiveCamera, dt: number) {
    this.evaluateCut(camera, dt, this.maxStreamTrisPerFrame, this.maxStreamPagesPerFrame);
  }

  private evaluateCut(
    camera: PerspectiveCamera,
    dt: number,
    triBudget: number,
    pageBudget: number,
  ) {
    this.frameCounter++;
    const curPos: V3 = [camera.position.x, camera.position.y, camera.position.z];
    this.lastCamPos = curPos;

    if (this.prevCamPos && dt > 1e-4) {
      const invDt = 1 / Math.max(dt, 1 / 120);
      const vx = (curPos[0] - this.prevCamPos[0]) * invDt;
      const vy = (curPos[1] - this.prevCamPos[1]) * invDt;
      const vz = (curPos[2] - this.prevCamPos[2]) * invDt;
      const k = Math.min(1, dt * 8);
      this.camVel = [
        this.camVel[0] + (vx - this.camVel[0]) * k,
        this.camVel[1] + (vy - this.camVel[1]) * k,
        this.camVel[2] + (vz - this.camVel[2]) * k,
      ];
    }
    this.prevCamPos = curPos;

    // Predictive camera lookahead (0.65 s ahead along flight trajectory) so pages arrive BEFORE crossing threshold!
    const lookahead = dt > 0 ? 0.65 : 0;
    const predPos: V3 = [
      curPos[0] + this.camVel[0] * lookahead,
      curPos[1] + this.camVel[1] * lookahead,
      curPos[2] + this.camVel[2] * lookahead,
    ];
    const evalPx = (sphere: [number, number, number, number], err: number, projScale: number) =>
      Math.max(
        this.projectedPxError(sphere, err, curPos, projScale),
        this.projectedPxError(sphere, err, predPos, projScale),
      );

    const fovRad = ((camera.fov || 45) * Math.PI) / 180;
    const projScale = this.viewportHeight / (2 * Math.tan(fovRad * 0.5));

    const budgetBytes = this.maxResidentMB * 1024 * 1024;
    const wantedLeaf = new Set<number>();
    const protectedIds = new Set<number>();
    const protectedSharedGeoRefs = new Map<number, number>();
    let protectedBytes = 0;
    let protectedPages = 0;
    const hullSuppressed = new Set<number>();
    const queuedSet = new Set<number>();
    const streamQueue: { st: RuntimeClusterState; priorityPx: number }[] = [];

    const nodeSharedGeoBytes = (st: RuntimeClusterState): { key: number | null; bytes: number } => {
      if (st.node.kind === "instanced" && st.node.geomByteOffset !== undefined && st.node.geomByteLength !== undefined) {
        return { key: st.node.geomByteOffset, bytes: Math.ceil(st.node.geomByteLength * 1.35) };
      }
      return { key: null, bytes: 0 };
    };

    let pinnedPagesCount = 0;
    for (const st of this.states.values()) {
      if (st.pinnedRoot) pinnedPagesCount++;
    }

    const protectNode = (st: RuntimeClusterState) => {
      if (protectedIds.has(st.node.id) || st.node.kind === "group") return;
      protectedIds.add(st.node.id);
      if (!st.pinnedRoot) protectedPages++;
      protectedBytes += st.byteFootprint;
      const sg = nodeSharedGeoBytes(st);
      if (sg.key !== null) {
        const prev = protectedSharedGeoRefs.get(sg.key) ?? 0;
        if (prev === 0) protectedBytes += sg.bytes;
        protectedSharedGeoRefs.set(sg.key, prev + 1);
      }
    };

    const unprotectNode = (st: RuntimeClusterState) => {
      if (st.pinnedRoot || !protectedIds.delete(st.node.id) || st.node.kind === "group") return;
      protectedPages = Math.max(0, protectedPages - 1);
      protectedBytes = Math.max(0, protectedBytes - st.byteFootprint);
      const sg = nodeSharedGeoBytes(st);
      if (sg.key !== null) {
        const prev = protectedSharedGeoRefs.get(sg.key) ?? 0;
        if (prev <= 1) {
          protectedSharedGeoRefs.delete(sg.key);
          protectedBytes = Math.max(0, protectedBytes - sg.bytes);
        } else {
          protectedSharedGeoRefs.set(sg.key, prev - 1);
        }
      }
    };

    const canSwapNodes = (addIds: number[], releaseIds: number[]): boolean => {
      let dPages = 0;
      let dBytes = 0;
      let sgDelta: Map<number, { delta: number; bytes: number }> | null = null;

      for (const rid of releaseIds) {
        if (!protectedIds.has(rid)) continue;
        const st = this.states.get(rid);
        if (!st || st.pinnedRoot || st.node.kind === "group") continue;
        dPages--;
        dBytes -= st.byteFootprint;
        const sg = nodeSharedGeoBytes(st);
        if (sg.key !== null) {
          if (!sgDelta) sgDelta = new Map();
          const cur = sgDelta.get(sg.key) ?? { delta: 0, bytes: sg.bytes };
          cur.delta--;
          sgDelta.set(sg.key, cur);
        }
      }

      for (const aid of addIds) {
        if (protectedIds.has(aid)) continue;
        const st = this.states.get(aid);
        if (!st || st.node.kind === "group") continue;
        if (!st.pinnedRoot) dPages++;
        dBytes += st.byteFootprint;
        const sg = nodeSharedGeoBytes(st);
        if (sg.key !== null) {
          if (!sgDelta) sgDelta = new Map();
          const cur = sgDelta.get(sg.key) ?? { delta: 0, bytes: sg.bytes };
          cur.delta++;
          sgDelta.set(sg.key, cur);
        }
      }

      if (sgDelta) {
        for (const [key, info] of sgDelta) {
          const oldRefs = protectedSharedGeoRefs.get(key) ?? 0;
          const newRefs = oldRefs + info.delta;
          if (oldRefs === 0 && newRefs > 0) dBytes += info.bytes;
          else if (oldRefs > 0 && newRefs <= 0) dBytes -= info.bytes;
        }
      }

      if (dPages <= 0 && dBytes <= 0) return true;
      return protectedBytes + dBytes <= budgetBytes && protectedPages + dPages <= this.maxResidentPages;
    };

    const enqueueStream = (st: RuntimeClusterState, priorityPx: number) => {
      protectNode(st);
      if (!st.resident && !queuedSet.has(st.node.id)) {
        queuedSet.add(st.node.id);
        streamQueue.push({ st, priorityPx });
      }
    };

    const proxyOwned = new Set<number>();
    for (const node of this.manifest.nodes) {
      if (node.kind === "group") {
        for (const hid of node.hullClusterIds) proxyOwned.add(hid);
        for (const cid of node.childrenIds) proxyOwned.add(cid);
      }
    }

    const prevQemRefined = new Set<number>();
    for (const gst of this.qemGroupsTopDown) {
      if (gst.refinedActive) prevQemRefined.add(gst.spec.id);
    }
    const prevProxyRefined = new Set<number>();
    for (const node of this.manifest.nodes) {
      if (node.kind === "group" && this.states.get(node.id)?.refinedActive) prevProxyRefined.add(node.id);
    }

    interface CutItem {
      kind: "qem" | "proxy" | "standalone";
      id: number;
      px: number;
    }
    const heapPush = (heap: CutItem[], item: CutItem) => {
      let i = heap.length;
      heap.push(item);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p].px >= item.px) break;
        heap[i] = heap[p];
        heap[p] = item;
        i = p;
      }
    };
    const heapPop = (heap: CutItem[]): CutItem | undefined => {
      const n = heap.length;
      if (n === 0) return undefined;
      const top = heap[0];
      const last = heap.pop()!;
      if (n > 1) {
        heap[0] = last;
        let i = 0;
        const len = n - 1;
        while (true) {
          let best = i;
          const l = i * 2 + 1;
          const r = l + 1;
          if (l < len && heap[l].px > heap[best].px) best = l;
          if (r < len && heap[r].px > heap[best].px) best = r;
          if (best === i) break;
          const tmp = heap[i];
          heap[i] = heap[best];
          heap[best] = tmp;
          i = best;
        }
      }
      return top;
    };

    let maxErr = 0;

    // -------------------------------------------------------------------------
    // 1–3. Unified Best-First Global Screen-Error Cut (QEM DAG + Proxy + Standalone)
    //      Refines highest pixel-error items across the entire world first and releases
    //      non-pinned intermediate QEM levels as soon as finer children are resident.
    // -------------------------------------------------------------------------
    const resolveUnifiedCut = (collectRequests: boolean) => {
      wantedLeaf.clear();
      hullSuppressed.clear();
      protectedIds.clear();
      protectedSharedGeoRefs.clear();
      protectedBytes = 0;
      protectedPages = 0;
      maxErr = 0;

      for (const gst of this.qemGroupsTopDown) gst.refinedActive = false;
      for (const st of this.states.values()) {
        if (st.pinnedRoot) protectNode(st);
      }

      const heap: CutItem[] = [];
      const pushedQem = new Set<number>();

      const tryPushQemGroup = (gst: RuntimeQemGroupState) => {
        if (pushedQem.has(gst.spec.id)) return;
        for (const pid of gst.spec.parentNodeIds) {
          const pst = this.states.get(pid)!;
          const pGrpId = (pst.node as NaniteMeshletNode).parentGroupId;
          if (pGrpId !== null && pGrpId !== undefined) {
            const pGrp = this.qemGroupById.get(pGrpId);
            if (pGrp && !pGrp.refinedActive) return;
          }
        }
        pushedQem.add(gst.spec.id);
        heapPush(heap, {
          kind: "qem",
          id: gst.spec.id,
          px: evalPx(gst.spec.sphere, gst.spec.errorMetres, projScale),
        });
      };

      for (const gst of this.qemGroupsTopDown) {
        tryPushQemGroup(gst);
      }
      for (const node of this.manifest.nodes) {
        if (node.kind === "group") {
          heapPush(heap, {
            kind: "proxy",
            id: node.id,
            px: evalPx(node.sphere, node.selfError, projScale),
          });
        } else if (!proxyOwned.has(node.id) && !this.qemOwnedNodes.has(node.id)) {
          heapPush(heap, {
            kind: "standalone",
            id: node.id,
            px: evalPx(node.sphere, node.parentError, projScale),
          });
        }
      }

      while (heap.length > 0) {
        const item = heapPop(heap)!;

        if (item.kind === "standalone") {
          const st = this.states.get(item.id)!;
          const node = st.node;
          const thresh = st.visible ? this.pxThreshold * 0.80 : this.pxThreshold;
          if (node.kind === "model" && item.px > this.pxThreshold * 0.48 && !this.preloadedUris.has(node.uri)) {
            this.preloadedUris.add(node.uri);
            preloadModel(node.uri);
          }
          if (item.px > thresh && (st.pinnedRoot || canSwapNodes([node.id], []))) {
            protectNode(st);
            if (!st.resident) {
              if (collectRequests) enqueueStream(st, item.px);
              maxErr = Math.max(maxErr, item.px);
            } else {
              wantedLeaf.add(node.id);
            }
          } else {
            maxErr = Math.max(maxErr, item.px);
          }
          continue;
        }

        if (item.kind === "proxy") {
          const st = this.states.get(item.id)!;
          const node = st.node as NaniteProxyGroupNode;
          const thresh = prevProxyRefined.has(node.id) ? this.pxThreshold * 0.80 : this.pxThreshold;
          if (item.px > thresh && canSwapNodes(node.childrenIds, [])) {
            let allChildrenResident = true;
            for (const cid of node.childrenIds) {
              const cst = this.states.get(cid)!;
              protectNode(cst);
              if (cst.node.kind === "model" && !this.preloadedUris.has(cst.node.uri)) {
                this.preloadedUris.add(cst.node.uri);
                preloadModel(cst.node.uri);
              }
              if (!cst.resident) {
                allChildrenResident = false;
                if (collectRequests) enqueueStream(cst, item.px);
              }
            }
            if (allChildrenResident) {
              st.refinedActive = true;
              for (const hid of node.hullClusterIds) hullSuppressed.add(hid);
              for (const cid of node.childrenIds) wantedLeaf.add(cid);
            } else {
              st.refinedActive = false;
              for (const hid of node.hullClusterIds) {
                wantedLeaf.add(hid);
                protectNode(this.states.get(hid)!);
              }
              maxErr = Math.max(maxErr, item.px);
            }
          } else {
            st.refinedActive = false;
            if (item.px > this.pxThreshold * 0.48) {
              for (const cid of node.childrenIds) {
                const cst = this.states.get(cid)!;
                if (cst.node.kind === "model" && !this.preloadedUris.has(cst.node.uri)) {
                  this.preloadedUris.add(cst.node.uri);
                  preloadModel(cst.node.uri);
                }
              }
            }
            for (const hid of node.hullClusterIds) {
              wantedLeaf.add(hid);
              protectNode(this.states.get(hid)!);
            }
            maxErr = Math.max(maxErr, item.px);
          }
          continue;
        }

        // QEM Meshlet / Architectural Cohort Group
        const gst = this.qemGroupById.get(item.id)!;
        const gs = gst.spec;
        const thresh = prevQemRefined.has(gs.id) ? this.pxThreshold * 0.82 : this.pxThreshold;
        if (item.px <= thresh) {
          gst.refinedActive = false;
          for (const pid of gs.parentNodeIds) protectNode(this.states.get(pid)!);
          maxErr = Math.max(maxErr, item.px);
          continue;
        }

        let allChildrenResident = true;
        for (const cid of gs.childNodeIds) {
          const cst = this.states.get(cid)!;
          if (cst.node.kind === "model" && !this.preloadedUris.has(cst.node.uri)) {
            this.preloadedUris.add(cst.node.uri);
            preloadModel(cst.node.uri);
          }
          if (!cst.resident) allChildrenResident = false;
        }

        if (allChildrenResident) {
          const releaseIds = gs.parentNodeIds.filter((pid) => !this.states.get(pid)!.pinnedRoot);
          if (canSwapNodes(gs.childNodeIds, releaseIds)) {
            for (const rid of releaseIds) unprotectNode(this.states.get(rid)!);
            for (const cid of gs.childNodeIds) protectNode(this.states.get(cid)!);
            gst.refinedActive = true;
            for (const cid of gs.childNodeIds) {
              const cNode = this.states.get(cid)!.node as NaniteMeshletNode;
              if (cNode.childGroupId !== null && cNode.childGroupId !== undefined) {
                const childGrp = this.qemGroupById.get(cNode.childGroupId);
                if (childGrp) tryPushQemGroup(childGrp);
              }
            }
          } else {
            gst.refinedActive = false;
            for (const pid of gs.parentNodeIds) protectNode(this.states.get(pid)!);
            maxErr = Math.max(maxErr, item.px);
          }
        } else {
          const needed = [...gs.parentNodeIds, ...gs.childNodeIds];
          if (canSwapNodes(needed, [])) {
            for (const pid of gs.parentNodeIds) protectNode(this.states.get(pid)!);
            for (const cid of gs.childNodeIds) {
              const cst = this.states.get(cid)!;
              protectNode(cst);
              if (!cst.resident && collectRequests) {
                enqueueStream(cst, item.px * (1 + gs.level * 0.25));
              }
            }
            gst.refinedActive = false;
            maxErr = Math.max(maxErr, item.px);
          } else {
            gst.refinedActive = false;
            for (const pid of gs.parentNodeIds) protectNode(this.states.get(pid)!);
            maxErr = Math.max(maxErr, item.px);
          }
        }
      }

      for (const nid of this.qemOwnedNodes) {
        const st = this.states.get(nid)!;
        const nd = st.node as NaniteMeshletNode;
        const pGrpOk =
          nd.parentGroupId === null ||
          nd.parentGroupId === undefined ||
          Boolean(this.qemGroupById.get(nd.parentGroupId)?.refinedActive);
        const cGrpOk =
          nd.childGroupId === null ||
          nd.childGroupId === undefined ||
          !this.qemGroupById.get(nd.childGroupId)?.refinedActive;
        if (pGrpOk && cGrpOk) {
          wantedLeaf.add(nid);
          protectNode(st);
        }
      }
    };

    resolveUnifiedCut(true);

    // -------------------------------------------------------------------------
    // 4. Priority-Queue Out-of-Core Streaming (supports multi-level cascades in flushImmediate!)
    // -------------------------------------------------------------------------
    if (streamQueue.length > 0) {
      let trisAdded = 0;
      let pagesAdded = 0;
      for (let pass = 0; pass < 6 && streamQueue.length > 0; pass++) {
        streamQueue.sort((a, b) => b.priorityPx - a.priorityPx);
        const batch = streamQueue.splice(0);
        let materializedInPass = 0;

        for (const item of batch) {
          if (item.st.resident) continue;
          if (pagesAdded >= pageBudget || (trisAdded > 0 && trisAdded + item.st.node.triCount > triBudget)) {
            maxErr = Math.max(maxErr, item.priorityPx);
            continue;
          }
          trisAdded += this.materializeCluster(item.st);
          pagesAdded++;
          materializedInPass++;
        }

        if (materializedInPass === 0) break;
        resolveUnifiedCut(pagesAdded < pageBudget);
      }
    }

    // -------------------------------------------------------------------------
    // 5. Commit Visibility & Stamp LRU `lastUsedFrame` on Active/Protected Pages
    // -------------------------------------------------------------------------
    let activeCount = 0;
    let activeTris = 0;
    for (const [id, st] of this.states) {
      if (st.node.kind === "group") continue;
      const vis = wantedLeaf.has(id) && !hullSuppressed.has(id);
      this.setClusterVisible(st, vis);
      if (vis) {
        activeCount++;
        activeTris += st.node.triCount;
        protectedIds.add(id);
      }
      if (protectedIds.has(id) && st.resident) {
        st.lastUsedFrame = this.frameCounter;
      }
    }

    // -------------------------------------------------------------------------
    // 6. Fixed-Budget Resident Geometry & BLAS LRU Eviction Pool
    // -------------------------------------------------------------------------
    if (this.residentBytesCount > budgetBytes || this.residentPagesCount - pinnedPagesCount > this.maxResidentPages) {
      const evictCandidates: RuntimeClusterState[] = [];
      for (const [id, st] of this.states) {
        if (!st.resident || st.pinnedRoot || st.node.kind === "group" || protectedIds.has(id)) continue;
        evictCandidates.push(st);
      }
      // Strict LRU order: oldest `lastUsedFrame` evicted first; tie-break finer QEM levels / lower tiers first
      evictCandidates.sort((a, b) => {
        if (a.lastUsedFrame !== b.lastUsedFrame) return a.lastUsedFrame - b.lastUsedFrame;
        const la = (a.node as NaniteMeshletNode).qemLevel ?? a.node.tier;
        const lb = (b.node as NaniteMeshletNode).qemLevel ?? b.node.tier;
        return la - lb;
      });

      for (const cand of evictCandidates) {
        if (this.residentBytesCount <= budgetBytes && this.residentPagesCount - pinnedPagesCount <= this.maxResidentPages) break;
        this.evictCluster(cand);
      }
    }

    this.lastActiveClusters = activeCount;
    this.lastActiveTris = activeTris;
    this.lastMaxPxError = maxErr;
  }

  public getStats(camPos: V3 = this.lastCamPos): NaniteStats {
    return {
      activeClusters: this.lastActiveClusters,
      totalClusters: this.manifest.totalClusters,
      activeTris: this.lastActiveTris,
      residentPages: this.residentPagesCount,
      residentTris: this.residentTrisCount,
      virtualTris: this.manifest.totalVirtualTris,
      qemLevels: this.manifest.qemLevels ?? 4,
      residentMB: +(this.residentBytesCount / (1024 * 1024)).toFixed(2),
      budgetMB: this.maxResidentMB,
      streamedPages: this.streamedPagesCount,
      evictedPages: this.evictedPagesCount,
      reloadedPages: this.reloadedPagesCount,
      lockedBoundaryEdges: this.manifest.lockedBoundaryEdges ?? 0,
      preloadedModels: this.preloadedUris.size,
      maxPxError: +this.lastMaxPxError.toFixed(3),
      cameraDistOrigin: +Math.hypot(camPos[0], camPos[1], camPos[2]).toFixed(2),
    };
  }

  /** Backward-compatible alias for `getStats(camPos)`. */
  public stats(camPos: V3 = this.lastCamPos): NaniteStats {
    return this.getStats(camPos);
  }

  public formatSummary(camPos: V3 = this.lastCamPos): string {
    const s = this.getStats(camPos);
    const pct = ((s.activeTris / Math.max(1, s.virtualTris)) * 100).toFixed(1);
    return (
      `[Nanite DAG] alt=${camPos[1].toFixed(1)}m · qemLevels=${s.qemLevels} · ` +
      `cut=${s.activeClusters}/${s.totalClusters} clusters · ` +
      `tris=${(s.activeTris / 1e6).toFixed(2)}M/${(s.virtualTris / 1e6).toFixed(2)}M (${pct}%) · ` +
      `mem=${s.residentMB.toFixed(2)}/${s.budgetMB}MB · ` +
      `pages=${s.residentPages} (streamed=${s.streamedPages}, evicted=${s.evictedPages}, reloaded=${s.reloadedPages}) · ` +
      `lockedEdges=${s.lockedBoundaryEdges} · maxErr=${s.maxPxError.toFixed(2)}px`
    );
  }
}
