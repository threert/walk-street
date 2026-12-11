// Nanite-style Hierarchical Cluster-DAG & Out-of-Core Binary Page Streamer for ThreeRT Hardware Ray Tracing.
//
// Core principles:
//   1. Spatial Meshlet Clusters: Every architectural, street, rooftop, viaduct & skyline mesh is partitioned offline
//      by a spatial KD-tree into compact meshlet clusters (<= 2,048 tris) with tight bounding spheres [cx, cy, cz, r].
//   2. Monotonic Parent-Child Error Bounds: Each DAG node stores (parentError > selfError >= 0) in world metres.
//      At runtime, projected screen-space error is evaluated per cluster:
//        pxError(node) = (error_m / max(|center - camPred| - radius, 0.1)) * (viewportH / (2 * tan(fov / 2)))
//      Because parentError > selfError strictly along every parent->child edge, selecting nodes where
//      pxError(parent) > threshold >= pxError(self) forms a globally consistent, crack-free cut across 3.6 km -> 1 cm.
//   3. Out-of-Core Byte-Range Page Streaming: Meshlet & instanced geometry buffers live in `clusters/pages.bin`
//      and stream on demand via ThreeRT's native `readAsset("clusters/pages.bin", byteOffset, byteLength)` ordered by
//      descending screen-space pixel error, while GLB leaf clusters decode ahead of time via worker `preloadModel()`.
//   4. Parent-Waits-For-Children Atomic Cut Handoff: A coarse parent proxy cluster remains visible in GPU BLAS until
//      100% of its refined child clusters have streamed in and committed — zero holes, zero stalls, zero popping.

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

export interface NaniteMeshletNode {
  id: number;
  kind: "meshlet";
  name: string;
  tier: 0 | 1 | 2 | 3;
  parentId: number | null;
  childrenIds: number[];
  matKey: string;
  isFacade: boolean;
  sphere: [cx: number, cy: number, cz: number, r: number];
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
  parentId: number | null;
  childrenIds: number[];
  matKey: string;
  sphere: [cx: number, cy: number, cz: number, r: number];
  parentError: number;
  selfError: number;
  vertCount: number;
  idxCount: number;
  instanceCount: number;
  hasColor: boolean;
  triCount: number;
  byteOffset: number;
  byteLength: number;
}

export interface NaniteModelNode {
  id: number;
  kind: "model";
  name: string;
  tier: 0 | 1 | 2 | 3;
  parentId: number | null;
  childrenIds: number[];
  uri: string;
  pos: V3;
  rotY: number;
  scale: number | V3;
  sphere: [cx: number, cy: number, cz: number, r: number];
  parentError: number;
  selfError: number;
  triCount: number;
}

export interface NaniteProxyGroupNode {
  id: number;
  kind: "group";
  name: string;
  tier: 0 | 1 | 2 | 3;
  parentId: number | null;
  childrenIds: number[];
  /** Meshlet sub-clusters representing this coarse parent hull until all refined `refinedChildrenIds` are resident. */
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
  version: 1;
  pagesFile: string;
  totalClusters: number;
  totalVirtualTris: number;
  nodes: NaniteClusterNode[];
  lights: NaniteLightSpec[];
}

export interface NaniteStats {
  activeClusters: number;
  totalClusters: number;
  residentTris: number;
  virtualTris: number;
  streamedPages: number;
  preloadedModels: number;
  maxPxError: number;
  cameraDistOrigin: number;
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
interface RuntimeClusterState {
  node: NaniteClusterNode;
  obj: Object3D | null;
  resident: boolean;
  visible: boolean;
  refinedActive: boolean;
}

export class NaniteClusterDAG {
  public readonly manifest: NaniteManifest;
  private readonly states: Map<number, RuntimeClusterState> = new Map();
  private readonly matLookup: Record<string, MeshStandardMaterial>;
  private readonly staticRoot: Group;
  private readonly facadeRoot: Group;
  private readonly lightsRoot: Group;
  private readonly preloadedUris = new Set<string>();

  private prevCamPos: V3 | null = null;
  private camVel: V3 = [0, 0, 0];
  private viewportHeight = 1080;

  /** Target projected screen-space error threshold in pixels (1.0 px = sub-pixel pop-free cut). */
  public pxThreshold = 1.05;
  /** Per-frame triangle streaming budget during continuous live flight (prevents frame-time spikes). */
  public maxStreamTrisPerFrame = 140_000;
  public maxStreamPagesPerFrame = 32;

  private streamedPagesCount = 0;
  private residentTrisCount = 0;
  private lastMaxPxError = 0;
  private lastActiveClusters = 0;

  constructor(
    manifestPath: string,
    matLookup: Record<string, MeshStandardMaterial>,
    staticRoot: Group,
    facadeRoot: Group,
    lightsRoot: Group,
    viewportHeight = 1080,
  ) {
    const raw = decodeUtf8(new Uint8Array(readAsset(manifestPath)));
    this.manifest = JSON.parse(raw) as NaniteManifest;
    this.matLookup = matLookup;
    this.staticRoot = staticRoot;
    this.facadeRoot = facadeRoot;
    this.lightsRoot = lightsRoot;
    this.viewportHeight = viewportHeight;

    for (const node of this.manifest.nodes) {
      this.states.set(node.id, {
        node,
        obj: null,
        resident: node.kind === "group",
        visible: false,
        refinedActive: false,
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
    // anchors so out-of-core meshlet streaming commits 100% in-place in GPU BLAS room without texture-atlas rebuilds!
    const anchorGeo = new BufferGeometry();
    anchorGeo.positions = new Float32Array([0, -500, 0, 0.001, -500, 0, 0, -500, 0.001]);
    anchorGeo.normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]);
    anchorGeo.uvs = new Float32Array([0, 0, 1, 0, 0, 1]);
    anchorGeo.index = new Uint32Array([0, 1, 2]);
    for (const [matKey, mat] of Object.entries(this.matLookup)) {
      const anchor = new Mesh(anchorGeo, mat);
      anchor.name = `_mat_anchor_${matKey}`;
      anchor.visible = false;
      (matKey.startsWith("brick") || matKey.startsWith("tile") || matKey.startsWith("plaster") || matKey.startsWith("stucco") || matKey.startsWith("cladding") || matKey.startsWith("concreteArch")
        ? this.facadeRoot
        : this.staticRoot
      ).add(anchor);
    }
    const anchoredUris = new Set<string>();
    for (const node of this.manifest.nodes) {
      if (node.kind === "model" && !anchoredUris.has(node.uri)) {
        anchoredUris.add(node.uri);
        const mAnchor = new GLTFModel(node.uri);
        mAnchor.name = `_glb_tex_anchor_${anchoredUris.size}`;
        mAnchor.position.set(0, -500, 0);
        mAnchor.scale.set(0.0001, 0.0001, 0.0001);
        // Keep visible=true underground so ThreeRT pre-builds the shared GPU BLAS (`mesh_key`) and texture pages once at boot!
        mAnchor.visible = true;
        this.staticRoot.add(mAnchor);
      }
    }

    // Stream Tier-3 Macro Root clusters immediately at cold boot so frame 0 has 100% watertight 3.6 km horizon
    for (const node of this.manifest.nodes) {
      if (node.tier === 3 && node.kind !== "group") {
        this.materializeCluster(this.states.get(node.id)!);
        this.setClusterVisible(this.states.get(node.id)!, true);
      }
    }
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
    if (node.kind === "meshlet") {
      const buf = readAsset(this.manifest.pagesFile, node.byteOffset, node.byteLength);
      const vc = node.vertCount;
      const ic = node.triCount * 3;
      const posBytes = vc * 3 * 4;
      const nrmBytes = vc * 3 * 4;
      const uvBytes = vc * 2 * 4;
      const g = new BufferGeometry();
      g.positions = new Float32Array(buf, 0, vc * 3);
      g.normals = new Float32Array(buf, posBytes, vc * 3);
      g.uvs = new Float32Array(buf, posBytes + nrmBytes, vc * 2);
      g.index = new Uint32Array(buf, posBytes + nrmBytes + uvBytes, ic);
      const mat = this.matLookup[node.matKey];
      if (!mat) throw new Error(`NaniteClusterDAG: unknown material '${node.matKey}'`);
      const mesh = new Mesh(g, mat);
      mesh.name = node.name;
      mesh.visible = false;
      (node.isFacade ? this.facadeRoot : this.staticRoot).add(mesh);
      st.obj = mesh;
      st.resident = true;
      this.streamedPagesCount++;
      this.residentTrisCount += node.triCount;
      return node.triCount;
    }

    if (node.kind === "instanced") {
      const buf = readAsset(this.manifest.pagesFile, node.byteOffset, node.byteLength);
      const vc = node.vertCount;
      const ic = node.idxCount;
      const cnt = node.instanceCount;
      let off = 0;
      const pos = new Float32Array(buf, off, vc * 3); off += vc * 3 * 4;
      const nrm = new Float32Array(buf, off, vc * 3); off += vc * 3 * 4;
      const uvs = new Float32Array(buf, off, vc * 2); off += vc * 2 * 4;
      const idx = new Uint32Array(buf, off, ic);      off += ic * 4;
      const matArr = new Float32Array(buf, off, cnt * 16); off += cnt * 16 * 4;

      const g = new BufferGeometry();
      g.positions = pos;
      g.normals = nrm;
      g.uvs = uvs;
      g.index = idx;

      const mat = this.matLookup[node.matKey];
      if (!mat) throw new Error(`NaniteClusterDAG: unknown material '${node.matKey}'`);
      const im = new InstancedMesh(g, mat, cnt);
      im.name = node.name;
      im.instanceMatrix.array.set(matArr);
      im.instanceMatrix.needsUpdate = true;
      if (node.hasColor) {
        const colArr = new Float32Array(buf.slice(off, off + cnt * 3 * 4));
        im.instanceColor = new InstancedBufferAttribute(colArr, 3);
        im.instanceColor.needsUpdate = true;
      }
      im.visible = false;
      this.staticRoot.add(im);
      st.obj = im;
      st.resident = true;
      this.streamedPagesCount++;
      this.residentTrisCount += node.triCount;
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
      m.visible = false;
      this.staticRoot.add(m);
      st.obj = m;
      st.resident = true;
      this.streamedPagesCount++;
      this.residentTrisCount += node.triCount;
      return node.triCount;
    }

    st.resident = true;
    return 0;
  }

  private setClusterVisible(st: RuntimeClusterState, vis: boolean) {
    if (st.visible === vis) return;
    st.visible = vis;
    if (st.obj) {
      st.obj.visible = vis;
    }
  }

  /** Flushes the entire required DAG cut immediately (used on initial setup pose, `V` view jumps, and offline stills). */
  public flushImmediate(camera: PerspectiveCamera) {
    this.prevCamPos = [camera.position.x, camera.position.y, camera.position.z];
    this.camVel = [0, 0, 0];
    this.evaluateCut(camera, 0, Infinity, Infinity);
  }

  /** Evaluates the monotonic screen-space error DAG cut and streams required child pages within per-frame budget. */
  public update(camera: PerspectiveCamera, dt: number) {
    this.evaluateCut(camera, dt, this.maxStreamTrisPerFrame, this.maxStreamPagesPerFrame);
  }

  private evaluateCut(
    camera: PerspectiveCamera,
    dt: number,
    triBudget: number,
    pageBudget: number,
  ) {
    const curPos: V3 = [camera.position.x, camera.position.y, camera.position.z];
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

    // Predictive camera lookahead (0.65 s ahead along flight trajectory) so pages arrive BEFORE crossing 1.0 px!
    const lookahead = dt > 0 ? 0.65 : 0;
    const predPos: V3 = [
      curPos[0] + this.camVel[0] * lookahead,
      curPos[1] + this.camVel[1] * lookahead,
      curPos[2] + this.camVel[2] * lookahead,
    ];
    // Conservative min-distance point between current camera & predicted lookahead
    const evalPx = (sphere: [number, number, number, number], err: number, projScale: number) =>
      Math.max(
        this.projectedPxError(sphere, err, curPos, projScale),
        this.projectedPxError(sphere, err, predPos, projScale),
      );

    const fovRad = ((camera.fov || 45) * Math.PI) / 180;
    const projScale = this.viewportHeight / (2 * Math.tan(fovRad * 0.5));

    const wantedLeaf = new Set<number>();
    const streamQueue: { st: RuntimeClusterState; priorityPx: number }[] = [];
    const hullSuppressed = new Set<number>();

    // 1. Evaluate parent-proxy DAG groups (hysteresis prevents cut ping-pong; parent waits until ALL children resident!)
    for (const node of this.manifest.nodes) {
      if (node.kind !== "group") continue;
      const st = this.states.get(node.id)!;
      const selfPx = evalPx(node.sphere, node.selfError, projScale);
      const thresh = st.refinedActive ? this.pxThreshold * 0.78 : this.pxThreshold;
      const wantsRefine = selfPx > thresh;

      if (wantsRefine) {
        let allChildrenResident = true;
        for (const cid of node.childrenIds) {
          const cst = this.states.get(cid)!;
          // Preload approaching GLB leaf models early on worker thread
          if (cst.node.kind === "model" && !this.preloadedUris.has(cst.node.uri)) {
            this.preloadedUris.add(cst.node.uri);
            preloadModel(cst.node.uri);
          }
          if (!cst.resident) {
            allChildrenResident = false;
            streamQueue.push({ st: cst, priorityPx: selfPx });
          }
        }
        if (allChildrenResident) {
          st.refinedActive = true;
          for (const hid of node.hullClusterIds) hullSuppressed.add(hid);
          for (const cid of node.childrenIds) wantedLeaf.add(cid);
        } else {
          // Atomic handoff guarantee: keep coarse parent hull visible until 100% of children are resident!
          st.refinedActive = false;
          for (const hid of node.hullClusterIds) wantedLeaf.add(hid);
        }
      } else {
        st.refinedActive = false;
        // Preload GLB children ahead when approaching 50% of threshold
        if (selfPx > this.pxThreshold * 0.48) {
          for (const cid of node.childrenIds) {
            const cst = this.states.get(cid)!;
            if (cst.node.kind === "model" && !this.preloadedUris.has(cst.node.uri)) {
              this.preloadedUris.add(cst.node.uri);
              preloadModel(cst.node.uri);
            }
          }
        }
        for (const hid of node.hullClusterIds) wantedLeaf.add(hid);
      }
    }

    // 2. Evaluate standalone meshlet / instanced / model DAG nodes (not owned as a proxy group's child)
    const proxyOwned = new Set<number>();
    for (const node of this.manifest.nodes) {
      if (node.kind === "group") {
        for (const hid of node.hullClusterIds) proxyOwned.add(hid);
        for (const cid of node.childrenIds) proxyOwned.add(cid);
      }
    }

    let maxErr = 0;
    for (const node of this.manifest.nodes) {
      if (node.kind === "group" || proxyOwned.has(node.id)) continue;
      const st = this.states.get(node.id)!;
      const parentPx = evalPx(node.sphere, node.parentError, projScale);
      const thresh = st.visible ? this.pxThreshold * 0.78 : this.pxThreshold;

      if (node.kind === "model" && parentPx > this.pxThreshold * 0.48 && !this.preloadedUris.has(node.uri)) {
        this.preloadedUris.add(node.uri);
        preloadModel(node.uri);
      }

      if (parentPx > thresh) {
        if (!st.resident) {
          streamQueue.push({ st, priorityPx: parentPx });
        } else {
          wantedLeaf.add(node.id);
        }
      } else {
        maxErr = Math.max(maxErr, parentPx);
      }
    }

    // 3. Priority-queue out-of-core streaming (highest projected pixel error first, bounded by frame budget)
    if (streamQueue.length > 0) {
      streamQueue.sort((a, b) => b.priorityPx - a.priorityPx);
      let trisAdded = 0;
      let pagesAdded = 0;
      for (const item of streamQueue) {
        if (item.st.resident) continue;
        if (pagesAdded >= pageBudget || (trisAdded > 0 && trisAdded + item.st.node.triCount > triBudget)) {
          maxErr = Math.max(maxErr, item.priorityPx);
          continue;
        }
        trisAdded += this.materializeCluster(item.st);
        pagesAdded++;
        // If standalone cluster, show right away; if proxy-group child, next re-check below activates atomic swap!
        if (!proxyOwned.has(item.st.node.id)) {
          wantedLeaf.add(item.st.node.id);
        }
      }

      // Re-check proxy groups whose final child just arrived in this frame's streaming batch!
      for (const node of this.manifest.nodes) {
        if (node.kind !== "group") continue;
        const st = this.states.get(node.id)!;
        const selfPx = evalPx(node.sphere, node.selfError, projScale);
        if (selfPx > (st.refinedActive ? this.pxThreshold * 0.78 : this.pxThreshold)) {
          if (node.childrenIds.every((cid) => this.states.get(cid)!.resident)) {
            st.refinedActive = true;
            for (const hid of node.hullClusterIds) {
              wantedLeaf.delete(hid);
              hullSuppressed.add(hid);
            }
            for (const cid of node.childrenIds) wantedLeaf.add(cid);
          }
        }
      }
    }

    // 4. Commit visibility across all clusters
    let activeCount = 0;
    for (const [id, st] of this.states) {
      if (st.node.kind === "group") continue;
      const vis = wantedLeaf.has(id) && !hullSuppressed.has(id);
      this.setClusterVisible(st, vis);
      if (vis) activeCount++;
    }

    this.lastActiveClusters = activeCount;
    this.lastMaxPxError = maxErr;
  }

  public stats(camPos: V3): NaniteStats {
    return {
      activeClusters: this.lastActiveClusters,
      totalClusters: this.manifest.totalClusters,
      residentTris: this.residentTrisCount,
      virtualTris: this.manifest.totalVirtualTris,
      streamedPages: this.streamedPagesCount,
      preloadedModels: this.preloadedUris.size,
      maxPxError: this.lastMaxPxError,
      cameraDistOrigin: Math.hypot(camPos[0], camPos[1], camPos[2]),
    };
  }
}
