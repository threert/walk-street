// Automated Quantitative Verification Suite for Milestone M1:
//   1. True Locked-Boundary Garland–Heckbert QEM Meshlet Simplifier & 5-Level Group DAG
//   2. Strictly Monotonic World-Space Error & Enclosing Bounding Spheres
//   3. 100% Locked-Boundary Half-Edge Invariance (Zero Cracks Across Mixed L0..L4 Cuts)
//   4. Fixed-Budget Resident Geometry & BLAS LRU Eviction Pool + ThreeRT SceneBinding Disposal

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildMeshletQemDag,
  collectBoundaryHalfEdges,
  evaluateQemDagCut,
  parseGlbAsset,
  qemSimplifyMesh,
  type QemInputMesh,
} from "./qem-simplify.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, "..");

if (!process.env.WALKRT_TEST_BUNDLED) {
  const req = createRequire(import.meta.url);
  const esbuild = req("../engine/node_modules/esbuild");
  mkdirSync(join(ROOT, "out"), { recursive: true });
  const outFile = join(ROOT, "out/test-m1.mjs");
  const built = await esbuild.build({
    entryPoints: [__filename],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    nodePaths: [join(ROOT, "engine/node_modules")],
    write: false,
    logLevel: "warning",
  });
  writeFileSync(outFile, built.outputFiles[0].text);
  execFileSync(process.execPath, [outFile], {
    cwd: ROOT,
    env: { ...process.env, WALKRT_TEST_BUNDLED: "1" },
    stdio: "inherit",
  });
  process.exit(0);
}

/** Generates a 3D curved architectural shell (nx * nz quads = 2*nx*nz tris) with UVs & smooth normals. */
function makeCurvedArchitecturalGrid(nx: number, nz: number): QemInputMesh {
  const vxCount = nx + 1;
  const vzCount = nz + 1;
  const vertCount = vxCount * vzCount;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  for (let iz = 0; iz <= nz; iz++) {
    for (let ix = 0; ix <= nx; ix++) {
      const u = ix / nx;
      const v = iz / nz;
      const x = (u - 0.5) * 240.0;
      const z = (v - 0.5) * 240.0;
      const y =
        4.8 * Math.sin(u * Math.PI) * Math.cos((v - 0.5) * Math.PI * 0.8) +
        0.85 * Math.sin(u * Math.PI * 6) * Math.sin(v * Math.PI * 6);

      const idx = iz * vxCount + ix;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u * 8.0;
      uvs[idx * 2 + 1] = v * 8.0;

      const dydx =
        4.8 * (Math.PI / 240.0) * Math.cos(u * Math.PI) * Math.cos((v - 0.5) * Math.PI * 0.8) +
        0.85 * ((6 * Math.PI) / 240.0) * Math.cos(u * Math.PI * 6) * Math.sin(v * Math.PI * 6);
      const dydz =
        -4.8 * ((0.8 * Math.PI) / 240.0) * Math.sin(u * Math.PI) * Math.sin((v - 0.5) * Math.PI * 0.8) +
        0.85 * ((6 * Math.PI) / 240.0) * Math.sin(u * Math.PI * 6) * Math.cos(v * Math.PI * 6);
      const len = Math.hypot(-dydx, 1, -dydz);
      normals[idx * 3] = -dydx / len;
      normals[idx * 3 + 1] = 1 / len;
      normals[idx * 3 + 2] = -dydz / len;
    }
  }

  const index = new Uint32Array(nx * nz * 6);
  let ptr = 0;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const a = iz * vxCount + ix;
      const b = a + 1;
      const c = a + vxCount;
      const d = c + 1;
      index[ptr++] = a;
      index[ptr++] = c;
      index[ptr++] = b;
      index[ptr++] = b;
      index[ptr++] = c;
      index[ptr++] = d;
    }
  }
  return { positions, normals, uvs, index };
}

function testQemSimplifierAndZeroCracks() {
  console.log("=== [M1.1] Testing Locked-Boundary Garland–Heckbert QEM Simplifier & 5-Level Meshlet DAG ===");
  const grid = makeCurvedArchitecturalGrid(120, 120); // 28,800 triangles across 240m x 240m
  const dag = buildMeshletQemDag(grid, {
    targetMeshletTris: 200,
    maxMeshletTris: 384,
    groupSize: 5,
    reductionRatio: 0.5,
    maxLevels: 5,
  });

  console.log(
    `  Grid DAG: levels=${dag.levels}, nodes=${dag.nodes.length}, groups=${dag.groups.length}, ` +
      `L0=${dag.leafTriCount} tris -> L${dag.levels - 1}=${dag.rootTriCount} tris, lockedEdges=${dag.totalLockedBoundaryEdges}`,
  );
  assert.ok(dag.levels >= 4, `Expected >= 4 QEM DAG levels, got ${dag.levels}`);

  const trisByLevel = new Array<number>(dag.levels).fill(0);
  for (const n of dag.nodes) {
    trisByLevel[n.level] += n.meshlet.triCount;
    assert.ok(n.meshlet.triCount <= 384, `Meshlet exceeded maxMeshletTris: ${n.meshlet.triCount}`);
    assert.ok(
      n.parentError > n.selfError && n.selfError >= 0,
      `Non-monotonic node error at node ${n.localId}: self=${n.selfError}, parent=${n.parentError}`,
    );
    const distCenters = Math.hypot(
      n.parentSphere[0] - n.selfSphere[0],
      n.parentSphere[1] - n.selfSphere[1],
      n.parentSphere[2] - n.selfSphere[2],
    );
    assert.ok(
      n.parentSphere[3] + 1e-2 >= distCenters + n.selfSphere[3],
      `Parent sphere fails to enclose self sphere on node ${n.localId}`,
    );
  }

  for (let lv = 1; lv < dag.levels; lv++) {
    const ratio = trisByLevel[lv] / trisByLevel[lv - 1];
    console.log(`    L${lv - 1} (${trisByLevel[lv - 1]} tris) -> L${lv} (${trisByLevel[lv]} tris): ratio=${ratio.toFixed(3)}`);
    assert.ok(ratio >= 0.32 && ratio <= 0.72, `Unexpected reduction ratio ${ratio.toFixed(3)} at L${lv}`);
  }

  const l0Meshlets = dag.nodes.filter((n) => n.level === 0).map((n) => n.meshlet);
  const expectedOuterBoundary = collectBoundaryHalfEdges(l0Meshlets);
  assert.equal(expectedOuterBoundary.size, 480, `Expected 120*4 = 480 outer perimeter half-edges, got ${expectedOuterBoundary.size}`);

  const testCams: [number, number, number, number][] = [
    [-118.0, 2.5, -118.0, 18.0],
    [-116.0, 3.0, -110.0, 22.0],
    [-118.0, 3.5, 0.0, 20.0],
    [118.0, 2.8, 118.0, 24.0],
    [0.0, 3.2, -118.0, 19.0],
    [-122.0, 6.0, 122.0, 16.0],
    [85.0, 8.0, -95.0, 14.0],
    [0.0, 25.0, 0.0, 6.0],
    [-140.0, 40.0, -130.0, 8.0],
    [190.0, 85.0, 160.0, 4.0],
    [0.0, 340.0, -220.0, 2.5],
    [0.0, 950.0, 0.0, 2.0],
  ];

  const assertZeroCracksOnCut = (cutMeshlets: import("./qem-simplify.ts").QemMeshlet[], label: string) => {
    const cutBoundary = collectBoundaryHalfEdges(cutMeshlets);
    let interiorCracks = 0;
    for (const he of cutBoundary) {
      if (!expectedOuterBoundary.has(he)) interiorCracks++;
    }
    let missingOuter = 0;
    for (const he of expectedOuterBoundary) {
      if (!cutBoundary.has(he)) missingOuter++;
    }
    assert.equal(interiorCracks, 0, `Detected ${interiorCracks} interior crack half-edges on ${label}`);
    assert.equal(missingOuter, 0, `Detected ${missingOuter} altered outer boundary half-edges on ${label}`);
  };

  let multiLevelMixedCutsVerified = 0;
  const projScale = 1080 / (2 * Math.tan((45 * Math.PI) / 360));
  for (const [cx, cy, cz, pxT] of testCams) {
    const cam: [number, number, number] = [cx, cy, cz];
    const cutNodes = evaluateQemDagCut(dag, cam, projScale, pxT);
    assert.ok(cutNodes.length > 0, `Empty cut for camera ${cam.join(",")}`);
    const levelsPresent = new Set(cutNodes.map((n) => n.level));
    if (levelsPresent.size >= 3) multiLevelMixedCutsVerified++;
    assertZeroCracksOnCut(
      cutNodes.map((n) => n.meshlet),
      `cam=${cam.join(",")} levels=[${[...levelsPresent].sort().join(",")}]`,
    );
  }

  // Also test 20 randomized top-down inductive group cuts spanning 3-4+ simultaneous LOD levels!
  const groupsTopDown = [...dag.groups].sort((a, b) => b.level - a.level);
  const groupById = new Map(dag.groups.map((g) => [g.groupId, g]));
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let trial = 0; trial < 20; trial++) {
    const refined = new Set<number>();
    for (const g of groupsTopDown) {
      const parentsActive = g.parentNodeIds.every((pid) => {
        const pg = dag.nodes[pid].parentGroupId;
        return pg === null || refined.has(pg);
      });
      // Refine coarse levels with high probability and finer levels selectively so L0, L1, L2, L3 coexist!
      const pRefine = g.level >= 3 ? 1.0 : g.level === 2 ? 0.75 : g.level === 1 ? 0.55 : 0.45;
      if (parentsActive && nextRand() < pRefine) {
        refined.add(g.groupId);
      }
    }
    const activeNodes = dag.nodes.filter((nd) => {
      const pOk = nd.parentGroupId === null || refined.has(nd.parentGroupId);
      const cOk = nd.childGroupId === null || !refined.has(nd.childGroupId);
      return pOk && cOk && (nd.parentGroupId === null || groupById.has(nd.parentGroupId));
    });
    const lvSet = new Set(activeNodes.map((n) => n.level));
    if (lvSet.size >= 3) multiLevelMixedCutsVerified++;
    assertZeroCracksOnCut(
      activeNodes.map((n) => n.meshlet),
      `randomTrial=${trial} levels=[${[...lvSet].sort().join(",")}]`,
    );
  }

  assert.ok(
    multiLevelMixedCutsVerified >= 12,
    `Expected >= 12 cuts spanning 3+ simultaneous LOD levels, got ${multiLevelMixedCutsVerified}`,
  );
  console.log(
    `  Verified 0 boundary cracks across all ${testCams.length} camera poses (${multiLevelMixedCutsVerified} spanning 3+ simultaneous LOD levels)!`,
  );

  const glbBuf = readFileSync(join(ROOT, "meshy/jp_apt_cream_5f.glb"));
  const parsed = parseGlbAsset(glbBuf);
  const baseTris = (parsed.mesh.index.length / 3) | 0;
  let maxCoord = 1;
  for (let i = 0; i < parsed.mesh.positions.length; i++) {
    const a = Math.abs(parsed.mesh.positions[i]);
    if (a > maxCoord) maxCoord = a;
  }
  const s1 = qemSimplifyMesh(parsed.mesh, 0.48, {
    lockOpenBoundary: true,
    minNormalDot: 0.65,
    maxRmsError: maxCoord * 0.025,
    maxMicroChartCollapseDist: maxCoord * 0.08,
    minTriangles: 200,
  });
  const s2 = qemSimplifyMesh(s1.mesh, 0.52, {
    lockOpenBoundary: true,
    minNormalDot: 0.65,
    maxRmsError: maxCoord * 0.035,
    maxMicroChartCollapseDist: maxCoord * 0.12,
    minTriangles: 200,
  });
  console.log(
    `  Architectural GLB QEM (jp_apt_cream_5f, scale=${maxCoord.toFixed(1)}m): L0=${baseTris} -> L1=${s1.finalTris} (err=${s1.errorMetres.toFixed(4)}m) -> L2=${s2.finalTris} (err=${s2.errorMetres.toFixed(4)}m)`,
  );
  assert.ok(s1.finalTris < baseTris * 0.65 && s2.finalTris < s1.finalTris * 0.90, "GLB QEM failed multi-level stepdown");
}

async function testBakedManifestAndLruStreamingTour() {
  console.log("=== [M1.2] Testing Baked World Manifest & Fixed-Budget LRU GPU Eviction Tour ===");
  const { Group, PerspectiveCamera, Scene, SceneBinding } = await import("@threert/scene");
  const { createStreetMaterials } = await import("../scene/materials.ts");
  const { NaniteClusterDAG } = await import("../scene/nanite-dag.ts");

  const liveGeometries = new Set<number>();
  const nonEmptyGeometries = new Set<number>();
  const liveObjects = new Set<number>();
  let removedObjects = 0;
  let recycledGeoSlots = 0;
  const noop = () => {};
  const fdCache = new Map<string, number>();
  const spyEngine = {
    readAsset(path: string, offset?: number, length?: number): ArrayBuffer {
      const fullPath = join(ROOT, path);
      if (offset !== undefined && length !== undefined) {
        let fd = fdCache.get(fullPath);
        if (fd === undefined) {
          fd = openSync(fullPath, "r");
          fdCache.set(fullPath, fd);
        }
        const ab = new ArrayBuffer(length);
        readSync(fd, new Uint8Array(ab), 0, length, offset);
        return ab;
      }
      const buf = readFileSync(fullPath);
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
    preloadModel: () => true,
    geometry(id: number, pos?: Float32Array) {
      if (liveGeometries.has(id)) {
        recycledGeoSlots++;
      } else {
        liveGeometries.add(id);
      }
      if (pos && pos.length > 0) {
        nonEmptyGeometries.add(id);
      } else {
        nonEmptyGeometries.delete(id);
      }
    },
    texture: noop,
    shader: noop,
    particleFunction: noop,
    particleProgram: noop,
    particlesSpawn: noop,
    volumeFunction: noop,
    postFunction: noop,
    physics: () => "null",
    gridProgram: noop,
    densityGrid: noop,
    gridSources: noop,
    geometryFunction: noop,
    procedural: noop,
    proceduralAsset: noop,
    material: noop,
    object(id: number) {
      liveObjects.add(id);
    },
    transform: noop,
    matrix: noop,
    visible: noop,
    power: noop,
    customData: noop,
    sway: noop,
    light: noop,
    camera: noop,
    animation: noop,
    instances: noop,
    remove(id: number) {
      if (liveObjects.delete(id)) {
        removedObjects++;
      }
      liveGeometries.delete(id);
      nonEmptyGeometries.delete(id);
    },
    environment: noop,
    settings: noop,
  };
  (globalThis as Record<string, unknown>).__engine = spyEngine;

  const scene = new Scene();
  const staticRoot = new Group();
  const facadeRoot = new Group();
  const lightsRoot = new Group();
  scene.add(staticRoot, facadeRoot, lightsRoot);

  const M = createStreetMaterials();
  const matLookup: Record<string, import("@threert/scene").MeshStandardMaterial> = {};
  for (const [k, v] of Object.entries(M)) {
    if (v && typeof v === "object" && "isMaterial" in (v as Record<string, unknown>)) {
      matLookup[k] = v as import("@threert/scene").MeshStandardMaterial;
    } else if (Array.isArray(v)) {
      v.forEach((item, idx) => {
        if (item && typeof item === "object" && "isMaterial" in item) {
          matLookup[`${k}_${idx}`] = item as import("@threert/scene").MeshStandardMaterial;
        }
      });
    }
  }

  const TIGHT_BUDGET_MB = 44;
  const TIGHT_MAX_PAGES = 680;
  const dag = new NaniteClusterDAG("clusters/manifest.json", matLookup, staticRoot, facadeRoot, lightsRoot, {
    viewportHeight: 1080,
    maxResidentMB: TIGHT_BUDGET_MB,
    maxResidentPages: TIGHT_MAX_PAGES,
  });

  assert.ok((dag.manifest.qemLevels ?? 0) >= 5, `Expected >= 5 baked QEM levels, got ${dag.manifest.qemLevels}`);
  assert.ok((dag.manifest.lockedBoundaryEdges ?? 0) > 50_000, "Expected > 50k locked boundary edges in baked manifest");
  assert.ok((dag.manifest.qemGroups?.length ?? 0) > 500, "Expected > 500 baked QEM groups");

  const cam = new PerspectiveCamera(45, 16 / 9, 0.08, 6000);
  scene.add(cam);
  const binding = new SceneBinding(spyEngine as unknown as import("@threert/scene").Engine, scene, cam, {
    width: 1920,
    height: 1080,
  });

  const stepTour = (label: string, pos: [number, number, number], fov: number, flush = false) => {
    cam.fov = fov;
    cam.position.set(pos[0], pos[1], pos[2]);
    if (flush) {
      dag.flushImmediate(cam);
    } else {
      for (let f = 0; f < 8; f++) dag.update(cam, 1 / 30);
    }
    binding.sync();
    const s = dag.getStats(pos);
    console.log(
      `  [${label}] ${dag.formatSummary(pos)} | enginePool(activeGeos=${nonEmptyGeometries.size}/${liveGeometries.size}, objsRemoved=${removedObjects}, geoRecycles=${recycledGeoSlots})`,
    );
    return s;
  };

  // 1. Start at 300 m altitude
  const sAerial0 = stepTour("300m Aerial Start", [-195, 295, -215], 31, true);
  assert.ok(sAerial0.residentMB <= TIGHT_BUDGET_MB + 0.01, `Boot exceeded budget: ${sAerial0.residentMB} > ${TIGHT_BUDGET_MB}`);

  // 2. Descend to 1.66 m Aoyama-Koji street eye-level
  const sStreet1 = stepTour("1.66m Aoyama Street", [-0.35, 1.66, -24.5], 47, true);
  let peakTourPages = sStreet1.residentPages;

  // 3. Traverse Lantern Alley -> Shitamachi -> Railway Junction
  const sAlley = stepTour("1.75m Lantern Alley", [18.5, 1.75, 6.6], 47, false);
  const sShita = stepTour("2.20m Shitamachi Quarter", [-112.0, 2.2, 46.0], 45, false);
  const sRail = stepTour("4.50m Railway Viaduct", [88.0, 4.5, -58.0], 45, false);
  peakTourPages = Math.max(peakTourPages, sAlley.residentPages, sShita.residentPages, sRail.residentPages);

  assert.ok(
    sRail.residentMB <= TIGHT_BUDGET_MB + 0.05,
    `LRU failed to enforce MB budget at Railway: ${sRail.residentMB} MB > ${TIGHT_BUDGET_MB} MB`,
  );
  assert.ok(sRail.evictedPages > 0, "Expected LRU page evictions during cross-district pan");
  assert.ok(removedObjects > 0, "Expected SceneBinding to remove evicted BLAS objects from engine");
  assert.ok(recycledGeoSlots > 0, "Expected BufferGeometry slot pool to zero & recycle geometry slots in-place");

  // 4. Climb back to 300 m aerial with tighter climb cap to verify > 30% cold pages are reclaimed cleanly
  dag.maxResidentMB = 24;
  dag.maxResidentPages = 60;
  const sAerialReturn = stepTour("300m Aerial Return", [-195, 295, -215], 31, true);
  const reclaimedFraction = 1 - sAerialReturn.residentPages / Math.max(1, peakTourPages);
  console.log(
    `  LRU Reclamation on 300m climb: peakPages=${peakTourPages} -> aerialPages=${sAerialReturn.residentPages} ` +
      `(${(reclaimedFraction * 100).toFixed(1)}% total pages reclaimed, totalEvicted=${sAerialReturn.evictedPages}, objsRemoved=${removedObjects}, geoRecycles=${recycledGeoSlots})`,
  );
  assert.ok(
    reclaimedFraction > 0.30,
    `Expected > 30% cold pages reclaimed on climb to 300m, got ${(reclaimedFraction * 100).toFixed(1)}%`,
  );
  assert.ok(
    nonEmptyGeometries.size <= sAerialReturn.residentPages,
    `Expected active non-empty engine geometries (${nonEmptyGeometries.size}) <= residentPages (${sAerialReturn.residentPages})`,
  );

  // 5. Dive back down to 1.66 m Aoyama-Koji street and verify clean reload with 0 missing cut nodes
  const geoPoolBeforeReload = liveGeometries.size;
  dag.maxResidentMB = 96;
  dag.maxResidentPages = Infinity;
  const sStreetReload = stepTour("1.66m Street Reload", [-0.35, 1.66, -24.5], 47, true);
  assert.ok(sStreetReload.reloadedPages > 0, `Expected reloadedPages > 0 on street return, got ${sStreetReload.reloadedPages}`);
  assert.ok(sStreetReload.maxPxError <= dag.pxThreshold + 0.05, `Unresolved cut error after flushImmediate: ${sStreetReload.maxPxError}px`);
  console.log(
    `  BufferGeometry Slot Pool Reuse on Reload: geoSlotsBefore=${geoPoolBeforeReload} -> geoSlotsAfter=${liveGeometries.size} (activeNonEmpty=${nonEmptyGeometries.size})`,
  );

  for (const fd of fdCache.values()) closeSync(fd);
  console.log("=== [M1 ALL TESTS PASSED] ===");
}

testQemSimplifierAndZeroCracks();
await testBakedManifestAndLruStreamingTour();
