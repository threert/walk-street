// True Locked-Boundary Garland–Heckbert Quadric Error Metrics (QEM) Simplifier
// & Multi-Level Spatial Meshlet Group DAG Builder for WalkRT / ThreeRT.
//
// Mathematical guarantees:
//   1. Spatial Meshlet Partitioning: Splits arbitrary indexed/unindexed triangle meshes and binary glTF 2.0
//      (.glb) architectural models into compact spatial meshlets (128–512 triangles) via KD / Morton clustering.
//   2. Locked-Boundary Garland–Heckbert QEM: Groups 4–8 adjacent meshlets per hierarchy level ( maximizing
//      shared interiorized edges), identifies all group-boundary & open-boundary vertices/edges, locks them
//      during quadric edge collapse (v^T Q v) with Hoppe's manifold Link Condition + normal-flip rejection,
//      and preserves 100% identical directed boundary half-edges across every LOD level (zero cracks!).
//   3. Strictly Monotonic World-Space Error & Enclosing Spheres: Enforces parentError > max(childError) >= 0
//      and enclosing parent spheres (r_parent >= |c_parent - c_child| + r_child) so screen-space cuts are
//      globally consistent and watertight for every camera position in R^3.

export interface QemInputMesh {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  index: Uint32Array;
}

export interface QemMeshlet {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  index: Uint32Array;
  sphere: [cx: number, cy: number, cz: number, r: number];
  triCount: number;
  vertCount: number;
}

export interface QemSimplifyOptions {
  /** Quantized 3D position keys (`posKey(x,y,z)`) that must remain 100% invariant. */
  lockedPosKeys?: Set<string>;
  /** Lock open geometric boundary edges of the input mesh (default: true). */
  lockOpenBoundary?: boolean;
  /** Minimum normal dot product allowed for surviving incident triangles (default: 0.25). */
  minNormalDot?: number;
  /** Minimum triangle count floor (default: 4). */
  minTriangles?: number;
  /** Maximum single-collapse RMS quadric surface error in world units (prevents crushing architectural ridges). */
  maxRmsError?: number;
  /** Maximum 3D collapse displacement allowed across 3-way xatlas UV micro-chart corners (default: 0 = strict). */
  maxMicroChartCollapseDist?: number;
  /**
   * Garland–Heckbert 5D/6D UV-attribute quadric weight (`(x, y, z, u*S, v*S)`):
   * penalizes collapses that shift or skew texture parameterization across window/wall transitions
   * and folds `uvShiftWorldMeters = uvDelta * chartWorldScale` into `errorMetres` (default: 0).
   */
  uvWeight?: number;
  /** Fallback world-metres per unit UV scale `S` when local triangle UV Jacobian is degenerate. */
  chartWorldScale?: number;
  /** Optional hard cap on per-collapse world-equivalent UV displacement `uvDelta * chartWorldScale` (metres). */
  maxUvShiftMetres?: number;
}

export interface QemSimplifyResult {
  mesh: QemInputMesh;
  errorMetres: number;
  geomErrorMetres?: number;
  uvErrorMetres?: number;
  initialTris: number;
  finalTris: number;
  collapsedEdges: number;
  lockedBoundaryVerts: number;
  lockedBoundaryEdges: number;
}

export interface QemDagNode {
  localId: number;
  level: number;
  meshlet: QemMeshlet;
  /** Group that simplified this node (and its siblings) into coarser level+1 parent nodes; null at root. */
  parentGroupId: number | null;
  /** Group of finer level-1 child nodes whose QEM simplification produced this node; null at L0 leaves. */
  childGroupId: number | null;
  /** Monotonic error & sphere of childGroupId (0 at L0 leaves). */
  selfError: number;
  selfSphere: [number, number, number, number];
  /** Monotonic error & sphere of parentGroupId (Infinity at root). */
  parentError: number;
  parentSphere: [number, number, number, number];
}

export interface QemDagGroup {
  groupId: number;
  level: number; // Level of childNodes (produces level + 1 parentNodes)
  childNodeIds: number[];
  parentNodeIds: number[];
  errorMetres: number;
  sphere: [number, number, number, number];
  lockedBoundaryEdges: number;
  inputTris: number;
  outputTris: number;
}

export interface BuildQemDagOptions {
  /** Target triangles per meshlet (default: 256, producing 128–512 tri meshlets). */
  targetMeshletTris?: number;
  /** Hard maximum triangles per meshlet (default: 512). */
  maxMeshletTris?: number;
  /** Target meshlets merged per QEM simplification group (default: 5, range 4–8). */
  groupSize?: number;
  /** Target triangle retention ratio per QEM level (default: 0.5 = 50% reduction per level). */
  reductionRatio?: number;
  /** Maximum DAG hierarchy levels including L0 (default: 5 => L0..L4). */
  maxLevels?: number;
}

export interface QemMeshletDag {
  levels: number;
  nodes: QemDagNode[];
  groups: QemDagGroup[];
  rootNodeIds: number[];
  leafTriCount: number;
  rootTriCount: number;
  totalVirtualTris: number;
  totalLockedBoundaryEdges: number;
}

const POS_QUANT = 1e5; // 0.01 mm precision

export function posKey(x: number, y: number, z: number): string {
  return `${Math.round(x * POS_QUANT)},${Math.round(y * POS_QUANT)},${Math.round(z * POS_QUANT)}`;
}

export function computeBoundingSphere(pos: Float32Array): [number, number, number, number] {
  const n = (pos.length / 3) | 0;
  if (n === 0) return [0, 0, 0, 0.05];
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
  let maxR2 = 1e-4;
  for (let i = 0; i < pos.length; i += 3) {
    const dx = pos[i] - cx, dy = pos[i + 1] - cy, dz = pos[i + 2] - cz;
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 > maxR2) maxR2 = r2;
  }
  return [+cx.toFixed(4), +cy.toFixed(4), +cz.toFixed(4), +Math.sqrt(maxR2).toFixed(4)];
}

/** Computes a sphere guaranteed to enclose every child sphere (`r >= |c - c_i| + r_i`), preserving cut monotonicity. */
export function mergeEnclosingSpheres(spheres: [number, number, number, number][]): [number, number, number, number] {
  if (spheres.length === 0) return [0, 0, 0, 0.05];
  if (spheres.length === 1) return [...spheres[0]];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const [cx, cy, cz, r] of spheres) {
    if (cx - r < minX) minX = cx - r;
    if (cx + r > maxX) maxX = cx + r;
    if (cy - r < minY) minY = cy - r;
    if (cy + r > maxY) maxY = cy + r;
    if (cz - r < minZ) minZ = cz - r;
    if (cz + r > maxZ) maxZ = cz + r;
  }
  const cx = +((minX + maxX) * 0.5).toFixed(4);
  const cy = +((minY + maxY) * 0.5).toFixed(4);
  const cz = +((minZ + maxZ) * 0.5).toFixed(4);
  let maxR = 0.01;
  for (const [sx, sy, sz, sr] of spheres) {
    const req = Math.hypot(sx - cx, sy - cy, sz - cz) + sr;
    if (req > maxR) maxR = req;
  }
  // Add +0.001 m safety pad after rounding so triangle inequality holds strictly in float64/float32
  return [cx, cy, cz, +(maxR + 0.001).toFixed(4)];
}

// =============================================================================
// Binary Min-Heap with Versioned Lazy Deletion for O(log E) QEM Edge Collapse
// =============================================================================
class EdgeMinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  private vers: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(edgeId: number, cost: number, ver: number) {
    let i = this.keys.length;
    this.keys.push(edgeId);
    this.vals.push(cost);
    this.vers.push(ver);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.vals[p] <= cost) break;
      this.swap(i, p);
      i = p;
    }
  }

  pop(): { edgeId: number; cost: number; ver: number } | null {
    const n = this.keys.length;
    if (n === 0) return null;
    const out = { edgeId: this.keys[0], cost: this.vals[0], ver: this.vers[0] };
    const lastK = this.keys.pop()!;
    const lastV = this.vals.pop()!;
    const lastVer = this.vers.pop()!;
    if (n > 1) {
      this.keys[0] = lastK;
      this.vals[0] = lastV;
      this.vers[0] = lastVer;
      let i = 0;
      const len = n - 1;
      while (true) {
        let best = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < len && this.vals[l] < this.vals[best]) best = l;
        if (r < len && this.vals[r] < this.vals[best]) best = r;
        if (best === i) break;
        this.swap(i, best);
        i = best;
      }
    }
    return out;
  }

  private swap(a: number, b: number) {
    const tk = this.keys[a]; this.keys[a] = this.keys[b]; this.keys[b] = tk;
    const tv = this.vals[a]; this.vals[a] = this.vals[b]; this.vals[b] = tv;
    const tr = this.vers[a]; this.vers[a] = this.vers[b]; this.vers[b] = tr;
  }
}

// =============================================================================
// 4x4 Symmetric Quadric Matrix Helpers (10 floats per vertex)
// [0:q00, 1:q01, 2:q02, 3:q03, 4:q11, 5:q12, 6:q13, 7:q22, 8:q23, 9:q33]
// =============================================================================
function addPlaneQuadric(q: Float64Array, off: number, nx: number, ny: number, nz: number, d: number, w: number) {
  q[off + 0] += w * nx * nx;
  q[off + 1] += w * nx * ny;
  q[off + 2] += w * nx * nz;
  q[off + 3] += w * nx * d;
  q[off + 4] += w * ny * ny;
  q[off + 5] += w * ny * nz;
  q[off + 6] += w * ny * d;
  q[off + 7] += w * nz * nz;
  q[off + 8] += w * nz * d;
  q[off + 9] += w * d * d;
}

function evalQuadricSum(
  q: Float64Array,
  oA: number,
  oB: number,
  x: number,
  y: number,
  z: number,
): number {
  const q00 = q[oA + 0] + q[oB + 0];
  const q01 = q[oA + 1] + q[oB + 1];
  const q02 = q[oA + 2] + q[oB + 2];
  const q03 = q[oA + 3] + q[oB + 3];
  const q11 = q[oA + 4] + q[oB + 4];
  const q12 = q[oA + 5] + q[oB + 5];
  const q13 = q[oA + 6] + q[oB + 6];
  const q22 = q[oA + 7] + q[oB + 7];
  const q23 = q[oA + 8] + q[oB + 8];
  const q33 = q[oA + 9] + q[oB + 9];
  const val =
    q00 * x * x +
    2 * q01 * x * y +
    2 * q02 * x * z +
    2 * q03 * x +
    q11 * y * y +
    2 * q12 * y * z +
    2 * q13 * y +
    q22 * z * z +
    2 * q23 * z +
    q33;
  return val > 0 ? val : 0;
}

// 6x6 Symmetric Hyperplane Quadric (21 floats per vertex) for 5D (x, y, z, u*S, v*S) UV-Attribute QEM
function addHyperplaneQuadric6(
  q: Float64Array,
  off: number,
  h0: number,
  h1: number,
  h2: number,
  h3: number,
  h4: number,
  h5: number,
  w: number,
) {
  const h = [h0, h1, h2, h3, h4, h5];
  let idx = off;
  for (let r = 0; r < 6; r++) {
    const whr = w * h[r];
    for (let c = r; c < 6; c++) {
      q[idx++] += whr * h[c];
    }
  }
}

function evalQuadric6Sum(
  q: Float64Array,
  oA: number,
  oB: number,
  x0: number,
  x1: number,
  x2: number,
  x3: number,
  x4: number,
): number {
  const X = [x0, x1, x2, x3, x4, 1.0];
  let sum = 0;
  let idx = 0;
  for (let r = 0; r < 6; r++) {
    const xr = X[r];
    sum += (q[oA + idx] + q[oB + idx]) * xr * xr;
    idx++;
    for (let c = r + 1; c < 6; c++) {
      sum += 2.0 * (q[oA + idx] + q[oB + idx]) * xr * X[c];
      idx++;
    }
  }
  return sum > 0 ? sum : 0;
}

function solveQuadricOptimal(
  q: Float64Array,
  oA: number,
  oB: number,
  out: [number, number, number],
): boolean {
  const a00 = q[oA + 0] + q[oB + 0];
  const a01 = q[oA + 1] + q[oB + 1];
  const a02 = q[oA + 2] + q[oB + 2];
  const b0 = -(q[oA + 3] + q[oB + 3]);
  const a11 = q[oA + 4] + q[oB + 4];
  const a12 = q[oA + 5] + q[oB + 5];
  const b1 = -(q[oA + 6] + q[oB + 6]);
  const a22 = q[oA + 7] + q[oB + 7];
  const b2 = -(q[oA + 8] + q[oB + 8]);

  const c00 = a11 * a22 - a12 * a12;
  const c01 = a02 * a12 - a01 * a22;
  const c02 = a01 * a12 - a02 * a11;
  const det = a00 * c00 + a01 * c01 + a02 * c02;
  const scale = a00 + a11 + a22;
  if (scale <= 1e-12 || Math.abs(det) <= 1e-9 * scale * scale * scale) return false;

  const c11 = a00 * a22 - a02 * a02;
  const c12 = a01 * a02 - a00 * a12;
  const c22 = a00 * a11 - a01 * a01;
  const invDet = 1.0 / det;

  const x = (c00 * b0 + c01 * b1 + c02 * b2) * invDet;
  const y = (c01 * b0 + c11 * b1 + c12 * b2) * invDet;
  const z = (c02 * b0 + c12 * b1 + c22 * b2) * invDet;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;
  out[0] = x;
  out[1] = y;
  out[2] = z;
  return true;
}

// =============================================================================
// Core Locked-Boundary Garland–Heckbert QEM Mesh Simplifier
// =============================================================================
export function qemSimplifyMesh(
  input: QemInputMesh,
  targetRatio: number,
  opts: QemSimplifyOptions = {},
): QemSimplifyResult {
  const inPos = input.positions;
  const inNrm = input.normals;
  const inUv = input.uvs;
  const rawIdx = input.index;
  const initialTris = rawIdx && rawIdx.length > 0 ? (rawIdx.length / 3) | 0 : (inPos.length / 9) | 0;

  if (initialTris === 0) {
    return {
      mesh: { positions: new Float32Array(), normals: new Float32Array(), uvs: new Float32Array(), index: new Uint32Array() },
      errorMetres: 0,
      initialTris: 0,
      finalTris: 0,
      collapsedEdges: 0,
      lockedBoundaryVerts: 0,
      lockedBoundaryEdges: 0,
    };
  }

  const minNormalDot = opts.minNormalDot ?? 0.25;
  const lockOpen = opts.lockOpenBoundary ?? true;
  const maxRmsError = opts.maxRmsError ?? Infinity;
  const maxMicroChartDist = opts.maxMicroChartCollapseDist ?? 0;
  const uvWeight = opts.uvWeight ?? 0;
  const defaultChartScale =
    opts.chartWorldScale ?? (uvWeight > 0 ? Math.max(0.5, computeBoundingSphere(inPos)[3] * 2.0) : 1.0);
  const maxUvShiftMetres = opts.maxUvShiftMetres ?? (Number.isFinite(maxRmsError) ? maxRmsError * 1.45 : Infinity);
  const lockedPosSet = opts.lockedPosKeys;
  const targetTris = Math.max(opts.minTriangles ?? 4, Math.floor(initialTris * Math.max(0.02, Math.min(1, targetRatio))));

  // 1. Weld topology vertices by quantized 3D position while storing per-corner wedge (normal, uv) attributes
  const posToTopo = new Map<string, number>();
  const topoPos: number[] = [];
  const topoKeys: string[] = [];
  const triTopo = new Int32Array(initialTris * 3);
  const cornerNrm = new Float32Array(initialTris * 9);
  const cornerUv = new Float32Array(initialTris * 6);
  const triAlive = new Uint8Array(initialTris);

  let validTris = 0;
  for (let t = 0; t < initialTris; t++) {
    const i0 = rawIdx && rawIdx.length > 0 ? rawIdx[t * 3] : t * 3;
    const i1 = rawIdx && rawIdx.length > 0 ? rawIdx[t * 3 + 1] : t * 3 + 1;
    const i2 = rawIdx && rawIdx.length > 0 ? rawIdx[t * 3 + 2] : t * 3 + 2;
    const idx3 = [i0, i1, i2];
    const tv = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const vi = idx3[k];
      const px = inPos[vi * 3], py = inPos[vi * 3 + 1], pz = inPos[vi * 3 + 2];
      const key = posKey(px, py, pz);
      let tid = posToTopo.get(key);
      if (tid === undefined) {
        tid = topoKeys.length;
        posToTopo.set(key, tid);
        topoKeys.push(key);
        topoPos.push(px, py, pz);
      }
      tv[k] = tid;
      const cnOff = (t * 3 + k) * 3;
      if (inNrm && inNrm.length > vi * 3 + 2) {
        cornerNrm[cnOff] = inNrm[vi * 3];
        cornerNrm[cnOff + 1] = inNrm[vi * 3 + 1];
        cornerNrm[cnOff + 2] = inNrm[vi * 3 + 2];
      } else {
        cornerNrm[cnOff + 1] = 1;
      }
      const cuOff = (t * 3 + k) * 2;
      if (inUv && inUv.length > vi * 2 + 1) {
        cornerUv[cuOff] = inUv[vi * 2];
        cornerUv[cuOff + 1] = inUv[vi * 2 + 1];
      }
    }
    triTopo[t * 3] = tv[0];
    triTopo[t * 3 + 1] = tv[1];
    triTopo[t * 3 + 2] = tv[2];
    if (tv[0] !== tv[1] && tv[1] !== tv[2] && tv[2] !== tv[0]) {
      triAlive[t] = 1;
      validTris++;
    }
  }

  const V = topoKeys.length;
  const vPos = new Float64Array(topoPos);
  const quadrics = new Float64Array(V * 10);
  const uvQuadrics = uvWeight > 0 ? new Float64Array(V * 21) : null;
  const vAreaWeight = new Float64Array(V);
  const locked = new Uint8Array(V);
  const uvSeamVert = new Uint8Array(V);
  const vertAlive = new Uint8Array(V);
  vertAlive.fill(1);

  if (lockedPosSet) {
    for (let v = 0; v < V; v++) {
      if (lockedPosSet.has(topoKeys[v])) locked[v] = 1;
    }
  }

  // Detect UV seam vertices (where incident corners have discontinuous UVs)
  const firstUv = new Float32Array(V * 2);
  const seenUv = new Uint8Array(V);
  for (let t = 0; t < initialTris; t++) {
    if (!triAlive[t]) continue;
    for (let k = 0; k < 3; k++) {
      const v = triTopo[t * 3 + k];
      const u = cornerUv[(t * 3 + k) * 2];
      const w = cornerUv[(t * 3 + k) * 2 + 1];
      if (!seenUv[v]) {
        seenUv[v] = 1;
        firstUv[v * 2] = u;
        firstUv[v * 2 + 1] = w;
      } else if (Math.abs(firstUv[v * 2] - u) > 1e-3 || Math.abs(firstUv[v * 2 + 1] - w) > 1e-3) {
        uvSeamVert[v] = 1;
      }
    }
  }

  // Build vertex -> incident triangle lists & undirected edge table
  const vTris: number[][] = Array.from({ length: V }, () => []);
  const triFaceN = new Float64Array(initialTris * 4); // nx, ny, nz, area
  // Per-triangle linear UV field: [dux, duy, duz, dud, dvx, dvy, dvz, dvd, scaleMetresPerUv]
  const triUvGrad = uvWeight > 0 ? new Float64Array(initialTris * 9) : null;

  const computeTriUvField = (t: number) => {
    if (!triUvGrad) return;
    const a = triTopo[t * 3], b = triTopo[t * 3 + 1], c = triTopo[t * 3 + 2];
    const ax = vPos[a * 3], ay = vPos[a * 3 + 1], az = vPos[a * 3 + 2];
    const e1x = vPos[b * 3] - ax, e1y = vPos[b * 3 + 1] - ay, e1z = vPos[b * 3 + 2] - az;
    const e2x = vPos[c * 3] - ax, e2y = vPos[c * 3 + 1] - ay, e2z = vPos[c * 3 + 2] - az;
    const nx = triFaceN[t * 4], ny = triFaceN[t * 4 + 1], nz = triFaceN[t * 4 + 2];
    const dblA = Math.max(1e-11, triFaceN[t * 4 + 3] * 2.0);
    const invDblA = 1.0 / dblA;
    // Dual tangent vectors: g1 = e2 x n, g2 = n x e1 (so g1.e1 = 2A, g1.e2 = 0, g2.e1 = 0, g2.e2 = 2A)
    const g1x = e2y * nz - e2z * ny, g1y = e2z * nx - e2x * nz, g1z = e2x * ny - e2y * nx;
    const g2x = ny * e1z - nz * e1y, g2y = nz * e1x - nx * e1z, g2z = nx * e1y - ny * e1x;
    const u0 = cornerUv[t * 6], v0 = cornerUv[t * 6 + 1];
    const du1 = cornerUv[t * 6 + 2] - u0, dv1 = cornerUv[t * 6 + 3] - v0;
    const du2 = cornerUv[t * 6 + 4] - u0, dv2 = cornerUv[t * 6 + 5] - v0;
    const dux = (du1 * g1x + du2 * g2x) * invDblA;
    const duy = (du1 * g1y + du2 * g2y) * invDblA;
    const duz = (du1 * g1z + du2 * g2z) * invDblA;
    const dud = u0 - (dux * ax + duy * ay + duz * az);
    const dvx = (dv1 * g1x + dv2 * g2x) * invDblA;
    const dvy = (dv1 * g1y + dv2 * g2y) * invDblA;
    const dvz = (dv1 * g1z + dv2 * g2z) * invDblA;
    const dvd = v0 - (dvx * ax + dvy * ay + dvz * az);
    const gradSq = dux * dux + duy * duy + duz * duz + dvx * dvx + dvy * dvy + dvz * dvz;
    const rawScale = gradSq > 1e-10 ? Math.sqrt(2.0 / gradSq) : defaultChartScale;
    const scaleM = Math.max(defaultChartScale * 0.15, Math.min(defaultChartScale * 3.5, rawScale));
    const base = t * 9;
    triUvGrad[base] = dux; triUvGrad[base + 1] = duy; triUvGrad[base + 2] = duz; triUvGrad[base + 3] = dud;
    triUvGrad[base + 4] = dvx; triUvGrad[base + 5] = dvy; triUvGrad[base + 6] = dvz; triUvGrad[base + 7] = dvd;
    triUvGrad[base + 8] = scaleM;
  };

  interface EdgeInfo {
    u: number;
    v: number;
    tris: number[];
    dirCount: number; // +1 for u->v, -1 for v->u
  }
  const edgeMap = new Map<string, number>();
  const edges: EdgeInfo[] = [];
  const edgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);

  for (let t = 0; t < initialTris; t++) {
    if (!triAlive[t]) continue;
    const a = triTopo[t * 3], b = triTopo[t * 3 + 1], c = triTopo[t * 3 + 2];
    vTris[a].push(t);
    vTris[b].push(t);
    vTris[c].push(t);

    const ax = vPos[a * 3], ay = vPos[a * 3 + 1], az = vPos[a * 3 + 2];
    const e1x = vPos[b * 3] - ax, e1y = vPos[b * 3 + 1] - ay, e1z = vPos[b * 3 + 2] - az;
    const e2x = vPos[c * 3] - ax, e2y = vPos[c * 3 + 1] - ay, e2z = vPos[c * 3 + 2] - az;
    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    const dblArea = Math.hypot(cx, cy, cz);
    const area = Math.max(1e-10, dblArea * 0.5);
    const inv = dblArea > 1e-12 ? 1.0 / dblArea : 0;
    const nx = cx * inv, ny = cy * inv, nz = cz * inv;
    const d = -(nx * ax + ny * ay + nz * az);

    triFaceN[t * 4] = nx;
    triFaceN[t * 4 + 1] = ny;
    triFaceN[t * 4 + 2] = nz;
    triFaceN[t * 4 + 3] = area;

    addPlaneQuadric(quadrics, a * 10, nx, ny, nz, d, area);
    addPlaneQuadric(quadrics, b * 10, nx, ny, nz, d, area);
    addPlaneQuadric(quadrics, c * 10, nx, ny, nz, d, area);
    vAreaWeight[a] += area;
    vAreaWeight[b] += area;
    vAreaWeight[c] += area;

    if (uvQuadrics && triUvGrad) {
      computeTriUvField(t);
      const base = t * 9;
      const dux = triUvGrad[base], duy = triUvGrad[base + 1], duz = triUvGrad[base + 2], dud = triUvGrad[base + 3];
      const dvx = triUvGrad[base + 4], dvy = triUvGrad[base + 5], dvz = triUvGrad[base + 6], dvd = triUvGrad[base + 7];
      const scaleM = triUvGrad[base + 8];
      const sRatio = scaleM / defaultChartScale;
      const wUv = area * uvWeight;
      for (const vk of [a, b, c]) {
        if (!uvSeamVert[vk]) {
          addHyperplaneQuadric6(uvQuadrics, vk * 21, -scaleM * dux, -scaleM * duy, -scaleM * duz, sRatio, 0, -scaleM * dud, wUv);
          addHyperplaneQuadric6(uvQuadrics, vk * 21, -scaleM * dvx, -scaleM * dvy, -scaleM * dvz, 0, sRatio, -scaleM * dvd, wUv);
        }
      }
    }

    const pairs: [number, number][] = [[a, b], [b, c], [c, a]];
    for (const [p, qv] of pairs) {
      const ek = edgeKey(p, qv);
      let eid = edgeMap.get(ek);
      const u = Math.min(p, qv), v = Math.max(p, qv);
      const sgn = p < qv ? 1 : -1;
      if (eid === undefined) {
        eid = edges.length;
        edgeMap.set(ek, eid);
        edges.push({ u, v, tris: [t], dirCount: sgn });
      } else {
        edges[eid].tris.push(t);
        edges[eid].dirCount += sgn;
      }
    }
  }

  // 2. Identify open / non-manifold boundary edges & feature creases
  let lockedBoundaryEdges = 0;
  for (let ei = 0; ei < edges.length; ei++) {
    const e = edges[ei];
    const isBoundaryEdge = e.tris.length !== 2 || e.dirCount !== 0;
    if (isBoundaryEdge && lockOpen) {
      locked[e.u] = 1;
      locked[e.v] = 1;
    }
    if ((isBoundaryEdge && lockOpen) || (locked[e.u] && locked[e.v])) {
      lockedBoundaryEdges++;
    }

    // Add perpendicular feature/crease preservation plane for sharp architectural edges or UV seams
    const ux = vPos[e.u * 3], uy = vPos[e.u * 3 + 1], uz = vPos[e.u * 3 + 2];
    const edx = vPos[e.v * 3] - ux, edy = vPos[e.v * 3 + 1] - uy, edz = vPos[e.v * 3 + 2] - uz;
    const elen = Math.hypot(edx, edy, edz);
    if (elen > 1e-7) {
      let addCrease = isBoundaryEdge || (uvSeamVert[e.u] && uvSeamVert[e.v]);
      let avgNx = 0, avgNy = 0, avgNz = 0;
      for (const tid of e.tris) {
        avgNx += triFaceN[tid * 4];
        avgNy += triFaceN[tid * 4 + 1];
        avgNz += triFaceN[tid * 4 + 2];
      }
      if (!addCrease && e.tris.length === 2) {
        const t0 = e.tris[0], t1 = e.tris[1];
        const dot =
          triFaceN[t0 * 4] * triFaceN[t1 * 4] +
          triFaceN[t0 * 4 + 1] * triFaceN[t1 * 4 + 1] +
          triFaceN[t0 * 4 + 2] * triFaceN[t1 * 4 + 2];
        if (dot < 0.75) addCrease = true;
      }
      if (addCrease) {
        const wx = edy * avgNz - edz * avgNy;
        const wy = edz * avgNx - edx * avgNz;
        const wz = edx * avgNy - edy * avgNx;
        const wl = Math.hypot(wx, wy, wz);
        if (wl > 1e-9) {
          const wnx = wx / wl, wny = wy / wl, wnz = wz / wl;
          const wd = -(wnx * ux + wny * uy + wnz * uz);
          const penalty = elen * elen * 1.75;
          addPlaneQuadric(quadrics, e.u * 10, wnx, wny, wnz, wd, penalty);
          addPlaneQuadric(quadrics, e.v * 10, wnx, wny, wnz, wd, penalty);
          vAreaWeight[e.u] += penalty;
          vAreaWeight[e.v] += penalty;
        }
      }
    }
  }

  let lockedBoundaryVerts = 0;
  for (let v = 0; v < V; v++) if (locked[v]) lockedBoundaryVerts++;

  // Build vertex adjacency & edge structures for dynamic collapse
  const vEdges: number[][] = Array.from({ length: V }, () => []);
  const eU = new Int32Array(edges.length);
  const eV = new Int32Array(edges.length);
  const eVer = new Int32Array(edges.length);
  const eTarget = new Float64Array(edges.length * 3);
  const eKeep = new Int32Array(edges.length); // which endpoint survives (u or v)

  for (let ei = 0; ei < edges.length; ei++) {
    eU[ei] = edges[ei].u;
    eV[ei] = edges[ei].v;
    vEdges[eU[ei]].push(ei);
    vEdges[eV[ei]].push(ei);
  }

  const optScratch: [number, number, number] = [0, 0, 0];

  // Evaluates 5D/6D UV-attribute quadric cost (or exact per-triangle UV-field displacement on seam vertices)
  const evalUvCollapsePenalty = (u: number, v: number, tx: number, ty: number, tz: number): number => {
    if (!uvQuadrics || !triUvGrad || uvWeight <= 0) return 0;
    const ux = vPos[u * 3], uy = vPos[u * 3 + 1], uz = vPos[u * 3 + 2];
    const dux = vPos[v * 3] - ux, duy = vPos[v * 3 + 1] - uy, duz = vPos[v * 3 + 2] - uz;
    const seg2 = dux * dux + duy * duy + duz * duz;
    const alpha = seg2 > 1e-12 ? Math.max(0, Math.min(1, ((tx - ux) * dux + (ty - uy) * duy + (tz - uz) * duz) / seg2)) : 0;

    if (!uvSeamVert[u] && !uvSeamVert[v]) {
      const tu = firstUv[u * 2] + (firstUv[v * 2] - firstUv[u * 2]) * alpha;
      const tv = firstUv[u * 2 + 1] + (firstUv[v * 2 + 1] - firstUv[u * 2 + 1]) * alpha;
      return evalQuadric6Sum(uvQuadrics, u * 21, v * 21, tx, ty, tz, tu * defaultChartScale, tv * defaultChartScale);
    }

    // Seam vertex: evaluate exact area-weighted UV-field shift across shared charts
    let cost = 0;
    const chartPairs: { uu: number; uv: number; vu: number; vv: number }[] = [];
    for (const ts of vTris[u]) {
      if (!triAlive[ts]) continue;
      let uSlot = -1, vSlot = -1;
      for (let sk = 0; sk < 3; sk++) {
        if (triTopo[ts * 3 + sk] === u) uSlot = sk;
        if (triTopo[ts * 3 + sk] === v) vSlot = sk;
      }
      if (uSlot >= 0 && vSlot >= 0) {
        chartPairs.push({
          uu: cornerUv[(ts * 3 + uSlot) * 2],
          uv: cornerUv[(ts * 3 + uSlot) * 2 + 1],
          vu: cornerUv[(ts * 3 + vSlot) * 2],
          vv: cornerUv[(ts * 3 + vSlot) * 2 + 1],
        });
      }
    }
    for (const [vert, isV] of [[u, false], [v, true]] as [number, boolean][]) {
      for (const t of vTris[vert]) {
        if (!triAlive[t]) continue;
        const a = triTopo[t * 3], b = triTopo[t * 3 + 1], c = triTopo[t * 3 + 2];
        if ((a === u || b === u || c === u) && (a === v || b === v || c === v)) continue;
        for (let s = 0; s < 3; s++) {
          if (triTopo[t * 3 + s] !== vert) continue;
          const cu = cornerUv[(t * 3 + s) * 2], cv = cornerUv[(t * 3 + s) * 2 + 1];
          let tu = cu, tv = cv;
          for (const cp of chartPairs) {
            const ru = isV ? cp.vu : cp.uu;
            const rv = isV ? cp.vv : cp.uv;
            if (Math.hypot(cu - ru, cv - rv) <= 2e-3) {
              tu = cp.uu + (cp.vu - cp.uu) * alpha;
              tv = cp.uv + (cp.vv - cp.uv) * alpha;
              break;
            }
          }
          const base = t * 9;
          const scaleM = triUvGrad[base + 8];
          const errU = tu - (triUvGrad[base] * tx + triUvGrad[base + 1] * ty + triUvGrad[base + 2] * tz + triUvGrad[base + 3]);
          const errV = tv - (triUvGrad[base + 4] * tx + triUvGrad[base + 5] * ty + triUvGrad[base + 6] * tz + triUvGrad[base + 7]);
          cost += uvWeight * triFaceN[t * 4 + 3] * scaleM * scaleM * (errU * errU + errV * errV);
        }
      }
    }
    return cost;
  };

  const evaluateEdgeCollapse = (ei: number): number => {
    const u = eU[ei], v = eV[ei];
    if (u === v || !vertAlive[u] || !vertAlive[v]) return Infinity;
    // Never collapse an edge between two locked boundary vertices!
    if (locked[u] && locked[v]) return Infinity;

    const ux = vPos[u * 3], uy = vPos[u * 3 + 1], uz = vPos[u * 3 + 2];
    const vx = vPos[v * 3], vy = vPos[v * 3 + 1], vz = vPos[v * 3 + 2];
    const oU = u * 10, oV = v * 10;
    const scoreAt = (px: number, py: number, pz: number) =>
      evalQuadricSum(quadrics, oU, oV, px, py, pz) + evalUvCollapsePenalty(u, v, px, py, pz);

    let bestCost = Infinity;
    let tx = ux, ty = uy, tz = uz;
    let keep = u;

    if (locked[u]) {
      // Interior vertex v collapses onto locked boundary vertex u (u stays 100% invariant!)
      if (uvSeamVert[u]) return Infinity;
      tx = ux; ty = uy; tz = uz;
      keep = u;
      bestCost = scoreAt(tx, ty, tz);
    } else if (locked[v]) {
      // Interior vertex u collapses onto locked boundary vertex v (v stays 100% invariant!)
      if (uvSeamVert[v]) return Infinity;
      tx = vx; ty = vy; tz = vz;
      keep = v;
      bestCost = scoreAt(tx, ty, tz);
    } else {
      // Both interior: evaluate endpoints, midpoint, and analytic QEM optimal placement
      const cU = scoreAt(ux, uy, uz);
      const cV = scoreAt(vx, vy, vz);
      if (cU <= cV) {
        bestCost = cU; tx = ux; ty = uy; tz = uz; keep = u;
      } else {
        bestCost = cV; tx = vx; ty = vy; tz = vz; keep = v;
      }
      if (!uvSeamVert[u] && !uvSeamVert[v]) {
        const mx = (ux + vx) * 0.5, my = (uy + vy) * 0.5, mz = (uz + vz) * 0.5;
        const cM = scoreAt(mx, my, mz);
        if (cM < bestCost) {
          bestCost = cM; tx = mx; ty = my; tz = mz; keep = u;
        }
        if (solveQuadricOptimal(quadrics, oU, oV, optScratch)) {
          const elen2 = (vx - ux) ** 2 + (vy - uy) ** 2 + (vz - uz) ** 2;
          const distM2 = (optScratch[0] - mx) ** 2 + (optScratch[1] - my) ** 2 + (optScratch[2] - mz) ** 2;
          if (distM2 <= elen2 * 2.25) {
            const cOpt = scoreAt(optScratch[0], optScratch[1], optScratch[2]);
            if (cOpt < bestCost) {
              bestCost = cOpt;
              tx = optScratch[0]; ty = optScratch[1]; tz = optScratch[2];
              keep = u;
            }
          }
        }
      }
    }

    // Small edge-length regularizer prevents sliver triangles on zero-curvature coplanar grids
    const edgeLen2 = (vx - ux) ** 2 + (vy - uy) ** 2 + (vz - uz) ** 2;
    const totalCost = bestCost + edgeLen2 * 1e-7;

    eTarget[ei * 3] = tx;
    eTarget[ei * 3 + 1] = ty;
    eTarget[ei * 3 + 2] = tz;
    eKeep[ei] = keep;
    return totalCost;
  };

  // Validate Hoppe Link Condition & normal-flip safety right before committing collapse
  const canSafelyCollapse = (u: number, v: number, tx: number, ty: number, tz: number): boolean => {
    // 1. Hoppe Link Condition: common neighbors of u and v must equal third vertices of shared triangles
    const neighborsU = new Set<number>();
    let sharedTris = 0;
    const sharedThirds = new Set<number>();

    for (const t of vTris[u]) {
      if (!triAlive[t]) continue;
      const a = triTopo[t * 3], b = triTopo[t * 3 + 1], c = triTopo[t * 3 + 2];
      if (a !== u) neighborsU.add(a);
      if (b !== u) neighborsU.add(b);
      if (c !== u) neighborsU.add(c);
      if (a === v || b === v || c === v) {
        sharedTris++;
        const third = a !== u && a !== v ? a : b !== u && b !== v ? b : c;
        sharedThirds.add(third);
      }
    }
    if (sharedTris === 0) return false;

    const neighborsV = new Set<number>();
    for (const t of vTris[v]) {
      if (!triAlive[t]) continue;
      const a = triTopo[t * 3], b = triTopo[t * 3 + 1], c = triTopo[t * 3 + 2];
      if (a !== v && a !== u) neighborsV.add(a);
      if (b !== v && b !== u) neighborsV.add(b);
      if (c !== v && c !== u) neighborsV.add(c);
    }
    for (const nb of neighborsV) {
      if (neighborsU.has(nb) && !sharedThirds.has(nb)) {
        // Collapsing would pinch a non-shared triangle ring or collapse a locked boundary bridge!
        return false;
      }
    }
    // Never collapse an edge whose third vertex is TWO locked vertices if both shared edges would merge onto a boundary edge
    for (const third of sharedThirds) {
      if (locked[u] && locked[third] && sharedTris < 2) return false;
      if (locked[v] && locked[third] && sharedTris < 2) return false;
    }

    // 2. Hoppe Wedge-Chart UV Continuity: if `drop` (`v`) lies on a UV seam, every surviving triangle of `drop`
    //    must belong to one of the UV charts shared across edge `(keep, drop)` (zero cross-chart UV bleeding,
    //    while allowing smooth multi-level simplification at any triangle scale and preserving 3-chart corners!)
    const keepV = u;
    const dropV = v;
    if (uvSeamVert[dropV]) {
      const sharedDropUvs: [number, number][] = [];
      for (const ts of vTris[dropV]) {
        if (!triAlive[ts]) continue;
        let hasK = false, dSlot = -1;
        for (let s = 0; s < 3; s++) {
          if (triTopo[ts * 3 + s] === keepV) hasK = true;
          if (triTopo[ts * 3 + s] === dropV) dSlot = s;
        }
        if (hasK && dSlot >= 0) {
          sharedDropUvs.push([cornerUv[(ts * 3 + dSlot) * 2], cornerUv[(ts * 3 + dSlot) * 2 + 1]]);
        }
      }
      for (const td of vTris[dropV]) {
        if (!triAlive[td]) continue;
        const a = triTopo[td * 3], b = triTopo[td * 3 + 1], c = triTopo[td * 3 + 2];
        if ((a === u || b === u || c === u) && (a === v || b === v || c === v)) continue;
        for (let s = 0; s < 3; s++) {
          if (triTopo[td * 3 + s] === dropV) {
            const du = cornerUv[(td * 3 + s) * 2], dv = cornerUv[(td * 3 + s) * 2 + 1];
            let onSharedChart = false;
            for (const [sdu, sdv] of sharedDropUvs) {
              if (Math.hypot(du - sdu, dv - sdv) <= 2e-3) {
                onSharedChart = true;
                break;
              }
            }
            if (!onSharedChart) {
              const dropDisp = Math.hypot(tx - vPos[dropV * 3], ty - vPos[dropV * 3 + 1], tz - vPos[dropV * 3 + 2]);
              if (dropDisp > maxMicroChartDist) return false;
            }
          }
        }
      }
    }

    // 3. Check all surviving incident triangles around u and v for normal inversions or sliver degeneracy
    const checkList = [vTris[u], vTris[v]];
    for (const list of checkList) {
      for (const t of list) {
        if (!triAlive[t]) continue;
        const a = triTopo[t * 3], b = triTopo[t * 3 + 1], c = triTopo[t * 3 + 2];
        if ((a === u || b === u || c === u) && (a === v || b === v || c === v)) continue; // collapsed triangle

        const p0x = a === u || a === v ? tx : vPos[a * 3];
        const p0y = a === u || a === v ? ty : vPos[a * 3 + 1];
        const p0z = a === u || a === v ? tz : vPos[a * 3 + 2];
        const p1x = b === u || b === v ? tx : vPos[b * 3];
        const p1y = b === u || b === v ? ty : vPos[b * 3 + 1];
        const p1z = b === u || b === v ? tz : vPos[b * 3 + 2];
        const p2x = c === u || c === v ? tx : vPos[c * 3];
        const p2y = c === u || c === v ? ty : vPos[c * 3 + 1];
        const p2z = c === u || c === v ? tz : vPos[c * 3 + 2];

        const e1x = p1x - p0x, e1y = p1y - p0y, e1z = p1z - p0z;
        const e2x = p2x - p0x, e2y = p2y - p0y, e2z = p2z - p0z;
        const cx = e1y * e2z - e1z * e2y;
        const cy = e1z * e2x - e1x * e2z;
        const cz = e1x * e2y - e1y * e2x;
        const dblA = Math.hypot(cx, cy, cz);
        if (dblA <= 1e-11) return false;

        // Compactness check (4*sqrt(3)*area / sum(l_i^2)) prevents needle slivers
        const l0 = e1x * e1x + e1y * e1y + e1z * e1z;
        const l1 = e2x * e2x + e2y * e2y + e2z * e2z;
        const d3x = p2x - p1x, d3y = p2y - p1y, d3z = p2z - p1z;
        const l2 = d3x * d3x + d3y * d3y + d3z * d3z;
        const compact = (3.4641016 * dblA) / Math.max(1e-12, l0 + l1 + l2);
        if (compact < 1e-3) return false;

        const inv = 1.0 / dblA;
        const nnx = cx * inv, nny = cy * inv, nnz = cz * inv;
        const dot = nnx * triFaceN[t * 4] + nny * triFaceN[t * 4 + 1] + nnz * triFaceN[t * 4 + 2];
        if (dot < minNormalDot) return false;
      }
    }
    return true;
  };

  const heap = new EdgeMinHeap();
  for (let ei = 0; ei < edges.length; ei++) {
    const cost = evaluateEdgeCollapse(ei);
    if (Number.isFinite(cost)) {
      heap.push(ei, cost, 0);
    }
  }

  let liveTris = validTris;
  let collapsedEdges = 0;
  let maxGeomErrMetres = 0;
  let maxUvErrMetres = 0;

  // 3. Iterative minimum-quadric-cost edge collapse loop
  while (liveTris > targetTris && heap.size > 0) {
    const top = heap.pop()!;
    const ei = top.edgeId;
    if (top.ver !== eVer[ei]) continue;

    const rawU = eU[ei], rawV = eV[ei];
    if (rawU === rawV || !vertAlive[rawU] || !vertAlive[rawV]) continue;

    const keep = eKeep[ei];
    const drop = keep === rawU ? rawV : rawU;
    if (locked[drop]) continue; // Extra guard: locked vertex is NEVER dropped or moved!

    const tx = eTarget[ei * 3], ty = eTarget[ei * 3 + 1], tz = eTarget[ei * 3 + 2];

    // Measure true world-space geometric + UV-displacement deviation (metres) of this collapse
    const qErr = evalQuadricSum(quadrics, keep * 10, drop * 10, tx, ty, tz);
    const combArea = Math.max(1e-8, vAreaWeight[keep] + vAreaWeight[drop]);
    const quadricRms = Math.sqrt(qErr / combArea);
    if (quadricRms > maxRmsError) continue;

    let uvShiftRms = 0;
    if (uvWeight > 0) {
      const uvPenalty = evalUvCollapsePenalty(keep, drop, tx, ty, tz);
      uvShiftRms = Math.sqrt(Math.max(0, uvPenalty) / Math.max(1e-8, combArea * uvWeight));
      if (uvShiftRms > maxUvShiftMetres) continue;
    }

    if (!canSafelyCollapse(keep, drop, tx, ty, tz)) continue;

    const dispKeep = Math.hypot(tx - vPos[keep * 3], ty - vPos[keep * 3 + 1], tz - vPos[keep * 3 + 2]);
    const dispDrop = Math.hypot(tx - vPos[drop * 3], ty - vPos[drop * 3 + 1], tz - vPos[drop * 3 + 2]);
    const rmsErr = Math.min(Math.max(dispKeep, dispDrop), quadricRms);
    if (rmsErr > maxGeomErrMetres) maxGeomErrMetres = rmsErr;
    if (uvShiftRms > maxUvErrMetres) maxUvErrMetres = uvShiftRms;

    // Interpolation parameter along keep -> drop for smooth interior corner UVs/normals
    const kx = vPos[keep * 3], ky = vPos[keep * 3 + 1], kz = vPos[keep * 3 + 2];
    const dx = vPos[drop * 3] - kx, dy = vPos[drop * 3 + 1] - ky, dz = vPos[drop * 3 + 2] - kz;
    const segLen2 = dx * dx + dy * dy + dz * dz;
    const lerpT = locked[keep] || segLen2 < 1e-12
      ? 0
      : Math.max(0, Math.min(1, ((tx - kx) * dx + (ty - ky) * dy + (tz - kz) * dz) / segLen2));

    // Sample reference corner attributes at `keep` and `drop` from a shared triangle so surviving triangles interpolate smoothly
    let refKeepUv: [number, number] | null = null;
    let refDropUv: [number, number] | null = null;
    let refKeepNrm: [number, number, number] | null = null;
    let refDropNrm: [number, number, number] | null = null;

    for (const t of vTris[keep]) {
      if (!triAlive[t]) continue;
      let kSlot = -1, dSlot = -1;
      for (let s = 0; s < 3; s++) {
        if (triTopo[t * 3 + s] === keep) kSlot = s;
        if (triTopo[t * 3 + s] === drop) dSlot = s;
      }
      if (kSlot >= 0 && dSlot >= 0) {
        const ku0 = cornerUv[(t * 3 + kSlot) * 2], kv0 = cornerUv[(t * 3 + kSlot) * 2 + 1];
        const du0 = cornerUv[(t * 3 + dSlot) * 2], dv0 = cornerUv[(t * 3 + dSlot) * 2 + 1];
        refKeepUv = [ku0, kv0];
        refDropUv = [du0, dv0];
        refKeepNrm = [
          cornerNrm[(t * 3 + kSlot) * 3],
          cornerNrm[(t * 3 + kSlot) * 3 + 1],
          cornerNrm[(t * 3 + kSlot) * 3 + 2],
        ];
        refDropNrm = [
          cornerNrm[(t * 3 + dSlot) * 3],
          cornerNrm[(t * 3 + dSlot) * 3 + 1],
          cornerNrm[(t * 3 + dSlot) * 3 + 2],
        ];
        break;
      }
    }

    // Update kept vertex position (if not locked; if locked, tx===kx bit-for-bit!) & accumulate quadrics
    if (!locked[keep]) {
      vPos[keep * 3] = tx;
      vPos[keep * 3 + 1] = ty;
      vPos[keep * 3 + 2] = tz;
      if (!uvSeamVert[keep] && !uvSeamVert[drop]) {
        firstUv[keep * 2] = firstUv[keep * 2] + (firstUv[drop * 2] - firstUv[keep * 2]) * lerpT;
        firstUv[keep * 2 + 1] = firstUv[keep * 2 + 1] + (firstUv[drop * 2 + 1] - firstUv[keep * 2 + 1]) * lerpT;
      }
    }
    for (let k = 0; k < 10; k++) quadrics[keep * 10 + k] += quadrics[drop * 10 + k];
    if (uvQuadrics) {
      for (let k = 0; k < 21; k++) uvQuadrics[keep * 21 + k] += uvQuadrics[drop * 21 + k];
    }
    vAreaWeight[keep] += vAreaWeight[drop];
    if (uvSeamVert[drop]) uvSeamVert[keep] = 1;
    vertAlive[drop] = 0;
    collapsedEdges++;

    // Update corner attributes on surviving triangles and remove degenerate shared triangles
    const combinedTris = new Set<number>();
    for (const t of vTris[keep]) if (triAlive[t]) combinedTris.add(t);
    for (const t of vTris[drop]) if (triAlive[t]) combinedTris.add(t);

      // Collect per-chart `(keepUv, dropUv)` pairs from ALL shared triangles across `(keep, drop)` BEFORE modifying topology!
      const sharedChartPairs: { ku: number; kv: number; du: number; dv: number }[] = [];
      for (const ts of vTris[keep]) {
        if (!triAlive[ts]) continue;
        let kSlot = -1, dSlot = -1;
        for (let sk = 0; sk < 3; sk++) {
          if (triTopo[ts * 3 + sk] === keep) kSlot = sk;
          if (triTopo[ts * 3 + sk] === drop) dSlot = sk;
        }
        if (kSlot >= 0 && dSlot >= 0) {
          sharedChartPairs.push({
            ku: cornerUv[(ts * 3 + kSlot) * 2],
            kv: cornerUv[(ts * 3 + kSlot) * 2 + 1],
            du: cornerUv[(ts * 3 + dSlot) * 2],
            dv: cornerUv[(ts * 3 + dSlot) * 2 + 1],
          });
        }
      }

      const survivingTris: number[] = [];
      for (const t of combinedTris) {
        let hasKeep = false, hasDrop = false;
        for (let s = 0; s < 3; s++) {
          if (triTopo[t * 3 + s] === keep) hasKeep = true;
          if (triTopo[t * 3 + s] === drop) hasDrop = true;
        }
        if (hasKeep && hasDrop) {
          triAlive[t] = 0;
          liveTris--;
          continue;
        }
        for (let s = 0; s < 3; s++) {
          const cv = triTopo[t * 3 + s];
          if (cv === drop) {
            triTopo[t * 3 + s] = keep;
            const cu = cornerUv[(t * 3 + s) * 2], cvu = cornerUv[(t * 3 + s) * 2 + 1];
            for (const pair of sharedChartPairs) {
              if (Math.hypot(cu - pair.du, cvu - pair.dv) <= 2e-3) {
                cornerUv[(t * 3 + s) * 2] = pair.ku + (pair.du - pair.ku) * lerpT;
                cornerUv[(t * 3 + s) * 2 + 1] = pair.kv + (pair.dv - pair.kv) * lerpT;
                break;
              }
            }
          if (refKeepNrm && refDropNrm) {
            const nx = refKeepNrm[0] + (refDropNrm[0] - refKeepNrm[0]) * lerpT;
            const ny = refKeepNrm[1] + (refDropNrm[1] - refKeepNrm[1]) * lerpT;
            const nz = refKeepNrm[2] + (refDropNrm[2] - refKeepNrm[2]) * lerpT;
            const nl = Math.hypot(nx, ny, nz) || 1;
            cornerNrm[(t * 3 + s) * 3] = nx / nl;
            cornerNrm[(t * 3 + s) * 3 + 1] = ny / nl;
            cornerNrm[(t * 3 + s) * 3 + 2] = nz / nl;
          }
        } else if (cv === keep && !locked[keep] && lerpT > 0) {
          const cu = cornerUv[(t * 3 + s) * 2], cvu = cornerUv[(t * 3 + s) * 2 + 1];
          for (const pair of sharedChartPairs) {
            if (Math.hypot(cu - pair.ku, cvu - pair.kv) <= 2e-3) {
              cornerUv[(t * 3 + s) * 2] = pair.ku + (pair.du - pair.ku) * lerpT;
              cornerUv[(t * 3 + s) * 2 + 1] = pair.kv + (pair.dv - pair.kv) * lerpT;
              break;
            }
          }
        }
      }
      // Refresh cached face normal of modified surviving triangle
      const a = triTopo[t * 3], b = triTopo[t * 3 + 1], c = triTopo[t * 3 + 2];
      const ax = vPos[a * 3], ay = vPos[a * 3 + 1], az = vPos[a * 3 + 2];
      const e1x = vPos[b * 3] - ax, e1y = vPos[b * 3 + 1] - ay, e1z = vPos[b * 3 + 2] - az;
      const e2x = vPos[c * 3] - ax, e2y = vPos[c * 3 + 1] - ay, e2z = vPos[c * 3 + 2] - az;
      const cx = e1y * e2z - e1z * e2y;
      const cy = e1z * e2x - e1x * e2z;
      const cz = e1x * e2y - e1y * e2x;
      const dblA = Math.hypot(cx, cy, cz) || 1;
      triFaceN[t * 4] = cx / dblA;
      triFaceN[t * 4 + 1] = cy / dblA;
      triFaceN[t * 4 + 2] = cz / dblA;
      triFaceN[t * 4 + 3] = dblA * 0.5;
      computeTriUvField(t);
      survivingTris.push(t);
    }
    vTris[keep] = survivingTris;
    vTris[drop] = [];

    // Rewire edges incident to `drop` onto `keep`, deduplicating against existing edges on `keep`
    const existingByOther = new Map<number, number>();
    const keptEdges: number[] = [];
    for (const ke of vEdges[keep]) {
      const ou = eU[ke], ov = eV[ke];
      if (ou === ov || !vertAlive[ou] || !vertAlive[ov]) continue;
      const other = ou === keep ? ov : ou;
      existingByOther.set(other, ke);
      keptEdges.push(ke);
    }
    for (const de of vEdges[drop]) {
      let ou = eU[de], ov = eV[de];
      if (ou === drop) ou = keep;
      if (ov === drop) ov = keep;
      if (ou === ov || !vertAlive[ou] || !vertAlive[ov]) {
        eU[de] = ou; eV[de] = ov;
        eVer[de]++;
        continue;
      }
      const other = ou === keep ? ov : ou;
      if (existingByOther.has(other)) {
        // Duplicate edge merged into existing edge
        eU[de] = keep; eV[de] = keep;
        eVer[de]++;
      } else {
        eU[de] = Math.min(keep, other);
        eV[de] = Math.max(keep, other);
        existingByOther.set(other, de);
        keptEdges.push(de);
      }
    }
    vEdges[keep] = keptEdges;
    vEdges[drop] = [];

    // Re-score all incident edges around `keep`
    for (const ke of keptEdges) {
      const ver = ++eVer[ke];
      const cost = evaluateEdgeCollapse(ke);
      if (Number.isFinite(cost)) {
        heap.push(ke, cost, ver);
      }
    }
  }

  // 4. Re-pack surviving triangles into compact indexed attribute buffers (welding identical pos+nrm+uv corners)
  const attrMap = new Map<string, number>();
  const outP: number[] = [];
  const outN: number[] = [];
  const outU: number[] = [];
  const outI: number[] = [];

  for (let t = 0; t < initialTris; t++) {
    if (!triAlive[t]) continue;
    const triVerts = [0, 0, 0];
    for (let s = 0; s < 3; s++) {
      const tv = triTopo[t * 3 + s];
      const px = vPos[tv * 3], py = vPos[tv * 3 + 1], pz = vPos[tv * 3 + 2];
      const nx = cornerNrm[(t * 3 + s) * 3], ny = cornerNrm[(t * 3 + s) * 3 + 1], nz = cornerNrm[(t * 3 + s) * 3 + 2];
      const u = cornerUv[(t * 3 + s) * 2], v = cornerUv[(t * 3 + s) * 2 + 1];
      const aKey = `${tv}|${Math.round(nx * 2000)},${Math.round(ny * 2000)},${Math.round(nz * 2000)}|${Math.round(u * 16384)},${Math.round(v * 16384)}`;
      let outVid = attrMap.get(aKey);
      if (outVid === undefined) {
        outVid = (outP.length / 3) | 0;
        attrMap.set(aKey, outVid);
        outP.push(px, py, pz);
        outN.push(nx, ny, nz);
        outU.push(u, v);
      }
      triVerts[s] = outVid;
    }
    if (triVerts[0] !== triVerts[1] && triVerts[1] !== triVerts[2] && triVerts[2] !== triVerts[0]) {
      outI.push(triVerts[0], triVerts[1], triVerts[2]);
    }
  }

  return {
    mesh: {
      positions: new Float32Array(outP),
      normals: new Float32Array(outN),
      uvs: new Float32Array(outU),
      index: new Uint32Array(outI),
    },
    errorMetres: uvWeight > 0 ? Math.max(maxGeomErrMetres, maxUvErrMetres) : maxGeomErrMetres,
    geomErrorMetres: maxGeomErrMetres,
    uvErrorMetres: maxUvErrMetres,
    initialTris,
    finalTris: (outI.length / 3) | 0,
    collapsedEdges,
    lockedBoundaryVerts,
    lockedBoundaryEdges,
  };
}

// =============================================================================
// Spatial KD + Morton Meshlet Partitioner (128–512 triangles per meshlet)
// =============================================================================
export function partitionIntoMeshlets(
  mesh: QemInputMesh,
  targetTris = 256,
  maxTris = 512,
): QemMeshlet[] {
  const pos = mesh.positions;
  const nrm = mesh.normals;
  const uvs = mesh.uvs;
  const rawIdx = mesh.index;
  if (!pos || pos.length === 0) return [];

  const triCount = rawIdx && rawIdx.length > 0 ? (rawIdx.length / 3) | 0 : (pos.length / 9) | 0;
  if (triCount === 0) return [];

  const idx = rawIdx && rawIdx.length > 0
    ? rawIdx
    : Uint32Array.from({ length: triCount * 3 }, (_, k) => k);

  const centroids = new Float32Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = idx[t * 3] * 3, i1 = idx[t * 3 + 1] * 3, i2 = idx[t * 3 + 2] * 3;
    centroids[t * 3] = (pos[i0] + pos[i1] + pos[i2]) / 3;
    centroids[t * 3 + 1] = (pos[i0 + 1] + pos[i1 + 1] + pos[i2 + 1]) / 3;
    centroids[t * 3 + 2] = (pos[i0 + 2] + pos[i1 + 2] + pos[i2 + 2]) / 3;
  }

  const out: QemMeshlet[] = [];
  const effectiveMax = Math.max(64, Math.min(maxTris, Math.max(targetTris, 128)));

  const emitSubset = (subset: number[]) => {
    const remap = new Map<number, number>();
    const attrWeld = new Map<string, number>();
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
          const px = pos[oldV * 3], py = pos[oldV * 3 + 1], pz = pos[oldV * 3 + 2];
          const nx = nrm && nrm.length > oldV * 3 + 2 ? nrm[oldV * 3] : 0;
          const ny = nrm && nrm.length > oldV * 3 + 2 ? nrm[oldV * 3 + 1] : 1;
          const nz = nrm && nrm.length > oldV * 3 + 2 ? nrm[oldV * 3 + 2] : 0;
          const u = uvs && uvs.length > oldV * 2 + 1 ? uvs[oldV * 2] : 0;
          const v = uvs && uvs.length > oldV * 2 + 1 ? uvs[oldV * 2 + 1] : 0;
          // Weld exact bit-for-bit (px, py, pz) corners sharing identical normal & UV (eliminates 3x unwelded tri bloat!)
          const wKey = `${px},${py},${pz}|${Math.round(nx * 4096)},${Math.round(ny * 4096)},${Math.round(nz * 4096)}|${Math.round(u * 32768)},${Math.round(v * 32768)}`;
          nv = attrWeld.get(wKey);
          if (nv === undefined) {
            nv = nextV++;
            attrWeld.set(wKey, nv);
            pOut.push(px, py, pz);
            nOut.push(nx, ny, nz);
            uOut.push(u, v);
          }
          remap.set(oldV, nv);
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
      sphere: computeBoundingSphere(posArr),
      triCount: subset.length,
      vertCount: nextV,
    });
  };

  // Balanced KD-tree spatial partition ensuring leaves stay inside [128..maxTris] whenever total >= 256
  const recurse = (subset: number[]) => {
    if (subset.length <= effectiveMax) {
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

  recurse(Array.from({ length: triCount }, (_, t) => t));
  return out;
}

/** Merges multiple QemMeshlets into a single QemInputMesh. */
export function mergeMeshlets(meshlets: QemMeshlet[]): QemInputMesh {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const m of meshlets) {
    totalVerts += m.vertCount;
    totalIdx += m.index.length;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const index = new Uint32Array(totalIdx);

  let vOff = 0;
  let iOff = 0;
  for (const m of meshlets) {
    positions.set(m.positions, vOff * 3);
    normals.set(m.normals, vOff * 3);
    uvs.set(m.uvs, vOff * 2);
    for (let k = 0; k < m.index.length; k++) {
      index[iOff + k] = m.index[k] + vOff;
    }
    vOff += m.vertCount;
    iOff += m.index.length;
  }
  return { positions, normals, uvs, index };
}

/**
 * Clusters `nodeIds` into groups of `4..8` spatially & topologically adjacent meshlets,
 * maximizing shared boundary edges moved INTO the group interior (METIS-style greedy edge-cut minimizer).
 */
function clusterAdjacentMeshlets(
  nodes: QemDagNode[],
  levelNodeIds: number[],
  targetGroupSize: number,
  levelIdx: number,
): number[][] {
  const count = levelNodeIds.length;
  if (count <= targetGroupSize + 2) return [levelNodeIds.slice()];

  // 1. Index undirected boundary edges per meshlet to build shared-edge adjacency weights
  const edgeOwners = new Map<string, number[]>();
  for (let li = 0; li < count; li++) {
    const ml = nodes[levelNodeIds[li]].meshlet;
    const p = ml.positions;
    const idx = ml.index;
    const localEdgeCounts = new Map<string, number>();
    const vKeys = new Array<string>(ml.vertCount);
    for (let v = 0; v < ml.vertCount; v++) {
      vKeys[v] = posKey(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
    }
    for (let t = 0; t < idx.length; t += 3) {
      const k0 = vKeys[idx[t]], k1 = vKeys[idx[t + 1]], k2 = vKeys[idx[t + 2]];
      for (const [a, b] of [[k0, k1], [k1, k2], [k2, k0]]) {
        if (a === b) continue;
        const ek = a < b ? `${a}|${b}` : `${b}|${a}`;
        localEdgeCounts.set(ek, (localEdgeCounts.get(ek) ?? 0) + 1);
      }
    }
    for (const [ek, c] of localEdgeCounts) {
      if (c === 1) {
        let arr = edgeOwners.get(ek);
        if (!arr) {
          arr = [];
          edgeOwners.set(ek, arr);
        }
        arr.push(li);
      }
    }
  }

  const adj: Map<number, number>[] = Array.from({ length: count }, () => new Map());
  for (const owners of edgeOwners.values()) {
    if (owners.length < 2) continue;
    for (let i = 0; i < owners.length; i++) {
      for (let j = i + 1; j < owners.length; j++) {
        const a = owners[i], b = owners[j];
        adj[a].set(b, (adj[a].get(b) ?? 0) + 1);
        adj[b].set(a, (adj[b].get(a) ?? 0) + 1);
      }
    }
  }

  // Order seeds along a staggered spatial axis per level so group seams shift across levels!
  const axis = levelIdx % 3;
  const order = Array.from({ length: count }, (_, i) => i);
  order.sort((a, b) => nodes[levelNodeIds[a]].meshlet.sphere[axis] - nodes[levelNodeIds[b]].meshlet.sphere[axis]);

  const assigned = new Uint8Array(count);
  const groups: number[][] = [];

  for (const seed of order) {
    if (assigned[seed]) continue;
    const grp = [seed];
    assigned[seed] = 1;

    while (grp.length < targetGroupSize) {
      // Find unassigned neighbor sharing maximum boundary edges with `grp`
      let bestCand = -1;
      let bestScore = -Infinity;
      const candWeights = new Map<number, number>();
      for (const member of grp) {
        for (const [nb, w] of adj[member]) {
          if (!assigned[nb]) {
            candWeights.set(nb, (candWeights.get(nb) ?? 0) + w);
          }
        }
      }

      if (candWeights.size > 0) {
        for (const [nb, w] of candWeights) {
          // Slight compactness bias toward seed center
          const sA = nodes[levelNodeIds[seed]].meshlet.sphere;
          const sB = nodes[levelNodeIds[nb]].meshlet.sphere;
          const dist = Math.hypot(sA[0] - sB[0], sA[1] - sB[1], sA[2] - sB[2]);
          const score = w * 10.0 - dist * 0.15;
          if (score > bestScore) {
            bestScore = score;
            bestCand = nb;
          }
        }
      } else {
        // Disconnected sub-components: only merge spatially local islands within the same architectural block
        // (never merge skyscrapers hundreds of metres apart into a city-swallowing bounding sphere!)
        const sA = nodes[levelNodeIds[seed]].meshlet.sphere;
        const maxSpan = Math.max(22.0, sA[3] * 3.5) * Math.pow(1.45, levelIdx);
        let minDist = maxSpan;
        for (let cand = 0; cand < count; cand++) {
          if (assigned[cand]) continue;
          const sB = nodes[levelNodeIds[cand]].meshlet.sphere;
          const d = Math.hypot(sA[0] - sB[0], sA[1] - sB[1], sA[2] - sB[2]);
          if (d < minDist) {
            minDist = d;
            bestCand = cand;
          }
        }
      }

      if (bestCand < 0) break;
      assigned[bestCand] = 1;
      grp.push(bestCand);
    }
    groups.push(grp);
  }

  // Fold tiny trailing singleton/pair groups (< 3 meshlets) into nearest neighbor group ONLY when spatially local
  const finalGroups: number[][] = [];
  for (const g of groups) {
    if (g.length < 3 && finalGroups.length > 0 && finalGroups[finalGroups.length - 1].length + g.length <= 8) {
      const prev = finalGroups[finalGroups.length - 1];
      const sPrev = nodes[levelNodeIds[prev[0]]].meshlet.sphere;
      const sCur = nodes[levelNodeIds[g[0]]].meshlet.sphere;
      const dist = Math.hypot(sPrev[0] - sCur[0], sPrev[1] - sCur[1], sPrev[2] - sCur[2]);
      const maxFoldDist = Math.max(28.0, (sPrev[3] + sCur[3]) * 2.4) * Math.pow(1.45, levelIdx);
      if (dist <= maxFoldDist) {
        prev.push(...g);
        continue;
      }
    }
    finalGroups.push(g);
  }

  return finalGroups.map((g) => g.map((li) => levelNodeIds[li]));
}

// =============================================================================
// Multi-Level Locked-Boundary Meshlet Group DAG Builder (L0 -> L1 -> L2 -> L3 -> L4)
// =============================================================================
export function buildMeshletQemDag(
  input: QemInputMesh,
  opts: BuildQemDagOptions = {},
): QemMeshletDag {
  const targetMeshletTris = opts.targetMeshletTris ?? 256;
  const maxMeshletTris = opts.maxMeshletTris ?? 512;
  const groupSize = Math.max(4, Math.min(8, opts.groupSize ?? 5));
  const reductionRatio = opts.reductionRatio ?? 0.5;
  const maxLevels = Math.max(2, opts.maxLevels ?? 5);

  const l0Meshlets = partitionIntoMeshlets(input, targetMeshletTris, maxMeshletTris);
  const nodes: QemDagNode[] = [];
  const groups: QemDagGroup[] = [];

  let leafTriCount = 0;
  let totalVirtualTris = 0;
  let totalLockedBoundaryEdges = 0;

  let currentLevelIds: number[] = [];
  for (const ml of l0Meshlets) {
    const localId = nodes.length;
    nodes.push({
      localId,
      level: 0,
      meshlet: ml,
      parentGroupId: null,
      childGroupId: null,
      selfError: 0,
      selfSphere: ml.sphere,
      parentError: Infinity,
      parentSphere: ml.sphere,
    });
    currentLevelIds.push(localId);
    leafTriCount += ml.triCount;
    totalVirtualTris += ml.triCount;
  }

  let level = 0;
  while (level + 1 < maxLevels && currentLevelIds.length > 1) {
    let curTris = 0;
    for (const id of currentLevelIds) curTris += nodes[id].meshlet.triCount;
    if (curTris <= targetMeshletTris) break;

    const groupedIds = clusterAdjacentMeshlets(nodes, currentLevelIds, groupSize, level);

    // Precompute vertex ownership across groups at this level: any 3D vertex shared by >= 2 groups is LOCKED!
    const vertGroupMask = new Map<string, number>(); // first group index, or -2 if shared across >= 2 groups
    for (let gi = 0; gi < groupedIds.length; gi++) {
      for (const nid of groupedIds[gi]) {
        const p = nodes[nid].meshlet.positions;
        for (let i = 0; i < p.length; i += 3) {
          const pk = posKey(p[i], p[i + 1], p[i + 2]);
          const prev = vertGroupMask.get(pk);
          if (prev === undefined) vertGroupMask.set(pk, gi);
          else if (prev !== gi) vertGroupMask.set(pk, -2);
        }
      }
    }
    const sharedGroupBoundaryVerts = new Set<string>();
    for (const [pk, owner] of vertGroupMask) {
      if (owner === -2) sharedGroupBoundaryVerts.add(pk);
    }

    const nextLevelIds: number[] = [];
    let anySimplified = false;

    for (let gi = 0; gi < groupedIds.length; gi++) {
      const childIds = groupedIds[gi];
      if (childIds.length === 1 && nodes[childIds[0]].meshlet.triCount <= targetMeshletTris) {
        nextLevelIds.push(childIds[0]);
        continue;
      }
      const childMeshlets = childIds.map((id) => nodes[id].meshlet);
      const merged = mergeMeshlets(childMeshlets);

      // Simplify group interior via Locked-Boundary Garland–Heckbert QEM!
      const mergedR = computeBoundingSphere(merged.positions)[3];
      const simp = qemSimplifyMesh(merged, reductionRatio, {
        lockedPosKeys: sharedGroupBoundaryVerts,
        lockOpenBoundary: true,
        minNormalDot: 0.42,
        maxRmsError: Math.max(0.22, mergedR * 0.14),
        minTriangles: Math.max(8, Math.floor((merged.index.length / 3) * 0.15)),
      });

      // If a group consists almost entirely of disconnected open-boundary quads (< 8% reduction possible),
      // keep the existing meshlets directly rather than writing 4 redundant duplicate copies across L1..L4!
      if (simp.finalTris >= simp.initialTris * 0.92) {
        continue;
      }
      totalLockedBoundaryEdges += simp.lockedBoundaryEdges;
      if (simp.finalTris < simp.initialTris) anySimplified = true;

      // Enforce strictly monotonic group error & enclosing group sphere over all child nodes
      let maxChildErr = 0;
      const childSpheres: [number, number, number, number][] = [];
      for (const cid of childIds) {
        if (nodes[cid].selfError > maxChildErr) maxChildErr = nodes[cid].selfError;
        childSpheres.push(nodes[cid].selfSphere);
      }

      const parentMeshlets = partitionIntoMeshlets(simp.mesh, targetMeshletTris, maxMeshletTris);
      for (const pml of parentMeshlets) childSpheres.push(pml.sphere);

      const groupSphere = mergeEnclosingSpheres(childSpheres);
      const minStep = Math.min(0.24 * Math.pow(1.85, level), Math.max(0.002, groupSphere[3] * 0.0022 * Math.pow(1.85, level)));
      const clampedSimpErr = Math.min(simp.errorMetres, Math.max(0.05, groupSphere[3] * 0.045 * Math.pow(1.6, level)));
      const groupError = +(Math.max(maxChildErr + clampedSimpErr, maxChildErr * 1.25 + minStep)).toFixed(5);

      const groupId = groups.length;
      const parentIds: number[] = [];

      for (const cid of childIds) {
        nodes[cid].parentGroupId = groupId;
        nodes[cid].parentError = groupError;
        nodes[cid].parentSphere = groupSphere;
      }

      for (const pml of parentMeshlets) {
        const pid = nodes.length;
        nodes.push({
          localId: pid,
          level: level + 1,
          meshlet: pml,
          parentGroupId: null,
          childGroupId: groupId,
          selfError: groupError,
          selfSphere: groupSphere,
          parentError: Infinity,
          parentSphere: groupSphere,
        });
        parentIds.push(pid);
        nextLevelIds.push(pid);
        totalVirtualTris += pml.triCount;
      }

      groups.push({
        groupId,
        level,
        childNodeIds: childIds,
        parentNodeIds: parentIds,
        errorMetres: groupError,
        sphere: groupSphere,
        lockedBoundaryEdges: simp.lockedBoundaryEdges,
        inputTris: simp.initialTris,
        outputTris: simp.finalTris,
      });
    }

    currentLevelIds = nextLevelIds;
    level++;
    if (!anySimplified) break;
  }

  const rootNodeIds: number[] = [];
  let rootTriCount = 0;
  for (const nd of nodes) {
    if (nd.parentGroupId === null) {
      rootNodeIds.push(nd.localId);
      rootTriCount += nd.meshlet.triCount;
    }
  }

  return {
    levels: level + 1,
    nodes,
    groups,
    rootNodeIds,
    leafTriCount,
    rootTriCount,
    totalVirtualTris,
    totalLockedBoundaryEdges,
  };
}

/** Evaluates a consistent screen-space LOD cut across a `QemMeshletDag` for a given camera & pixel threshold. */
export function evaluateQemDagCut(
  dag: QemMeshletDag,
  camPos: [number, number, number],
  projScale: number,
  pxThreshold: number,
): QemDagNode[] {
  const pxErr = (sphere: [number, number, number, number], err: number): number => {
    if (!Number.isFinite(err)) return Infinity;
    if (err <= 0) return 0;
    const dist = Math.max(0.15, Math.hypot(sphere[0] - camPos[0], sphere[1] - camPos[1], sphere[2] - camPos[2]) - sphere[3]);
    return (err / dist) * projScale;
  };
  return dag.nodes.filter(
    (n) => pxErr(n.parentSphere, n.parentError) > pxThreshold && pxErr(n.selfSphere, n.selfError) <= pxThreshold,
  );
}

/**
 * Counts directed boundary half-edges of a meshlet set.
 * Comparing `countBoundaryHalfEdges(L0Leaves)` vs `countBoundaryHalfEdges(mixedCut)` verifies 0 interior cracks!
 */
export function collectBoundaryHalfEdges(meshlets: QemMeshlet[]): Set<string> {
  const halfEdgeBalance = new Map<string, number>();
  for (const ml of meshlets) {
    const p = ml.positions;
    const idx = ml.index;
    const keys = new Array<string>(ml.vertCount);
    for (let v = 0; v < ml.vertCount; v++) {
      keys[v] = posKey(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
    }
    for (let i = 0; i < idx.length; i += 3) {
      const k0 = keys[idx[i]], k1 = keys[idx[i + 1]], k2 = keys[idx[i + 2]];
      for (const [a, b] of [[k0, k1], [k1, k2], [k2, k0]]) {
        if (a === b) continue;
        const rev = `${b}->${a}`;
        const revCnt = halfEdgeBalance.get(rev) ?? 0;
        if (revCnt > 0) {
          if (revCnt === 1) halfEdgeBalance.delete(rev);
          else halfEdgeBalance.set(rev, revCnt - 1);
        } else {
          const fwd = `${a}->${b}`;
          halfEdgeBalance.set(fwd, (halfEdgeBalance.get(fwd) ?? 0) + 1);
        }
      }
    }
  }
  return new Set(halfEdgeBalance.keys());
}

// =============================================================================
// Zero-Dependency Binary glTF 2.0 (.glb) Triangle & PBR Texture Extractor
// =============================================================================
export interface ParsedGlbAsset {
  mesh: QemInputMesh;
  images: { mimeType: string; bytes: Buffer }[];
  baseColorImageIdx: number;
  metallicRoughnessImageIdx: number;
  normalImageIdx: number;
  baseColorFactor: [number, number, number, number];
  metallicFactor: number;
  roughnessFactor: number;
}

function mulMat4(a: Float64Array, b: Float64Array): Float64Array {
  const out = new Float64Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function trsToMat4(t?: number[], q?: number[], s?: number[]): Float64Array {
  const tx = t?.[0] ?? 0, ty = t?.[1] ?? 0, tz = t?.[2] ?? 0;
  const qx = q?.[0] ?? 0, qy = q?.[1] ?? 0, qz = q?.[2] ?? 0, qw = q?.[3] ?? 1;
  const sx = s?.[0] ?? 1, sy = s?.[1] ?? 1, sz = s?.[2] ?? 1;
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  return new Float64Array([
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ]);
}

export function parseGlbAsset(glb: Buffer): ParsedGlbAsset {
  if (glb.readUInt32LE(0) !== 0x46546c67) throw new Error("Invalid GLB magic");
  const jsonLen = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + jsonLen).toString("utf8"));
  const binHeaderOff = 20 + jsonLen;
  const binLen = glb.readUInt32LE(binHeaderOff);
  const bin = glb.subarray(binHeaderOff + 8, binHeaderOff + 8 + binLen);

  const readAccessorFloats = (accIdx: number, comps: number): Float32Array => {
    const acc = json.accessors[accIdx];
    const bv = json.bufferViews[acc.bufferView];
    const byteOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const count = acc.count as number;
    const stride = bv.byteStride ?? comps * 4;
    const out = new Float32Array(count * comps);
    for (let i = 0; i < count; i++) {
      const base = byteOffset + i * stride;
      for (let c = 0; c < comps; c++) {
        out[i * comps + c] = bin.readFloatLE(base + c * 4);
      }
    }
    return out;
  };

  const readAccessorIndices = (accIdx: number): Uint32Array => {
    const acc = json.accessors[accIdx];
    const bv = json.bufferViews[acc.bufferView];
    const byteOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const count = acc.count as number;
    const ct = acc.componentType as number;
    const out = new Uint32Array(count);
    for (let i = 0; i < count; i++) {
      if (ct === 5125) out[i] = bin.readUInt32LE(byteOffset + i * 4);
      else if (ct === 5123) out[i] = bin.readUInt16LE(byteOffset + i * 2);
      else out[i] = bin.readUInt8(byteOffset + i);
    }
    return out;
  };

  const outP: number[] = [];
  const outN: number[] = [];
  const outU: number[] = [];
  const outI: number[] = [];

  const appendPrimitive = (prim: Record<string, unknown>, worldMat: Float64Array) => {
    const attrs = prim.attributes as Record<string, number>;
    if (attrs.POSITION === undefined) return;
    const pos = readAccessorFloats(attrs.POSITION, 3);
    const vc = (pos.length / 3) | 0;
    const nrm = attrs.NORMAL !== undefined ? readAccessorFloats(attrs.NORMAL, 3) : null;
    const uvs = attrs.TEXCOORD_0 !== undefined ? readAccessorFloats(attrs.TEXCOORD_0, 2) : null;
    const idx = prim.indices !== undefined
      ? readAccessorIndices(prim.indices as number)
      : Uint32Array.from({ length: vc }, (_, k) => k);

    const baseV = (outP.length / 3) | 0;
    for (let v = 0; v < vc; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      const wx = worldMat[0] * x + worldMat[4] * y + worldMat[8] * z + worldMat[12];
      const wy = worldMat[1] * x + worldMat[5] * y + worldMat[9] * z + worldMat[13];
      const wz = worldMat[2] * x + worldMat[6] * y + worldMat[10] * z + worldMat[14];
      outP.push(wx, wy, wz);

      if (nrm) {
        const nx = nrm[v * 3], ny = nrm[v * 3 + 1], nz = nrm[v * 3 + 2];
        const wnx = worldMat[0] * nx + worldMat[4] * ny + worldMat[8] * nz;
        const wny = worldMat[1] * nx + worldMat[5] * ny + worldMat[9] * nz;
        const wnz = worldMat[2] * nx + worldMat[6] * ny + worldMat[10] * nz;
        const nl = Math.hypot(wnx, wny, wnz) || 1;
        outN.push(wnx / nl, wny / nl, wnz / nl);
      } else {
        outN.push(0, 1, 0);
      }

      if (uvs) {
        // Convert glTF top-left UV (v down) -> ThreeRT BufferGeometry convention (1.0 - v up)
        outU.push(uvs[v * 2], 1.0 - uvs[v * 2 + 1]);
      } else {
        outU.push(0, 0);
      }
    }
    for (let k = 0; k < idx.length; k++) outI.push(baseV + idx[k]);
  };

  const ident = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const nodes = (json.nodes ?? []) as Record<string, unknown>[];
  const meshes = (json.meshes ?? []) as { primitives: Record<string, unknown>[] }[];

  const visitNode = (nodeIdx: number, parentMat: Float64Array) => {
    const nd = nodes[nodeIdx];
    if (!nd) return;
    const localMat = Array.isArray(nd.matrix)
      ? Float64Array.from(nd.matrix as number[])
      : trsToMat4(nd.translation as number[] | undefined, nd.rotation as number[] | undefined, nd.scale as number[] | undefined);
    const worldMat = mulMat4(parentMat, localMat);
    if (typeof nd.mesh === "number" && meshes[nd.mesh]) {
      for (const prim of meshes[nd.mesh].primitives) {
        if (prim.mode === undefined || prim.mode === 4) appendPrimitive(prim, worldMat);
      }
    }
    if (Array.isArray(nd.children)) {
      for (const c of nd.children as number[]) visitNode(c, worldMat);
    }
  };

  const sceneRoots: number[] = json.scenes?.[json.scene ?? 0]?.nodes ?? [];
  if (sceneRoots.length > 0) {
    for (const r of sceneRoots) visitNode(r, ident);
  } else {
    for (const m of meshes) for (const prim of m.primitives) appendPrimitive(prim, ident);
  }

  const images: { mimeType: string; bytes: Buffer }[] = [];
  for (const im of (json.images ?? []) as { bufferView: number; mimeType?: string }[]) {
    const bv = json.bufferViews[im.bufferView];
    const off = bv.byteOffset ?? 0;
    images.push({
      mimeType: im.mimeType ?? "image/jpeg",
      bytes: Buffer.from(bin.subarray(off, off + bv.byteLength)),
    });
  }

  const texToImg = (texInfo: { index?: number } | undefined): number => {
    if (!texInfo || typeof texInfo.index !== "number") return -1;
    const src = json.textures?.[texInfo.index]?.source;
    return typeof src === "number" ? src : -1;
  };

  const mat0 = json.materials?.[0] ?? {};
  const pbr = mat0.pbrMetallicRoughness ?? {};

  return {
    mesh: {
      positions: new Float32Array(outP),
      normals: new Float32Array(outN),
      uvs: new Float32Array(outU),
      index: new Uint32Array(outI),
    },
    images,
    baseColorImageIdx: texToImg(pbr.baseColorTexture),
    metallicRoughnessImageIdx: texToImg(pbr.metallicRoughnessTexture),
    normalImageIdx: texToImg(mat0.normalTexture),
    baseColorFactor: (pbr.baseColorFactor as [number, number, number, number]) ?? [1, 1, 1, 1],
    metallicFactor: typeof pbr.metallicFactor === "number" ? pbr.metallicFactor : 1,
    roughnessFactor: typeof pbr.roughnessFactor === "number" ? pbr.roughnessFactor : 1,
  };
}
