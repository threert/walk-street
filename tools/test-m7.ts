// Quantitative 58.98 km² 2D World Partition, Auto-HLOD, Virtual Material Pool & Tokyo Bay GPU Suite (Milestone M7):
//   1. Verifies out-of-core `clusters/world-partition.{json,bin}` disk footprint `< 30 MB`, world area `>= 50 km²`
//      (`7.68 km × 7.68 km = 58.9824 km²`), `900` `256m × 256m` Near cells, `225` `512m × 512m` Auto-HLOD supercells,
//      and all 5 connected Tokyo districts (`aoyama_core`, `shitamachi`, `rail_viaduct`, `midtown_fin`, `tokyo_bay`).
//   2. Simulates a continuous 120-step, `8.8 km` cross-city & cross-bay flight from Odaiba Island & Rainbow Bridge
//      across Container Port STS Gantry Cranes, Rail Viaduct, Shitamachi, Aoyama-Koji, and Midtown West (`-2650, +2350`)
//      with BOTH `NaniteClusterDAG` and `WorldPartitionStreamer` active simultaneously.
//   3. Asserts strict `<= 256 MB` combined resident GPU geometry + virtual texture budget at every step,
//      atomic `2×2` Near <-> Auto-HLOD swaps (0 tier overlaps), active cold cell eviction (`geometry.dispose()`),
//      and active `VirtualMaterialPagePool` `DataTexture` allocation & LRU recycling (`tex.dispose()`).
//   4. Runs live 1080p hardware ray-traced GPU / WGSL validation across Tokyo Bay ocean waves, cranes & Rainbow Bridge.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { V3 } from "../scene/builder.ts";
import { inspectRenderedPng } from "./png-inspect.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, "..");

if (!process.env.WALKRT_TEST_M7_BUNDLED) {
  const req = createRequire(import.meta.url);
  const esbuild = req("../engine/node_modules/esbuild");
  mkdirSync(join(ROOT, "out"), { recursive: true });
  const outFile = join(ROOT, "out/test-m7.mjs");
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
    env: { ...process.env, WALKRT_TEST_M7_BUNDLED: "1" },
    stdio: "inherit",
  });
  process.exit(0);
}

const BIN = join(ROOT, "engine/renderer/target/release/threert-render");
const BUNDLE = join(ROOT, "out/walk-street.js");
const TMP_DIR = join(ROOT, "out/.tmp-m7");

const nodeAssetReader = (relPath: string, offset?: number, length?: number): ArrayBuffer => {
  const full = join(ROOT, relPath);
  if (offset !== undefined && length !== undefined) {
    const fd = openSync(full, "r");
    try {
      const buf = Buffer.allocUnsafe(length);
      readSync(fd, buf, 0, length, offset);
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    } finally {
      closeSync(fd);
    }
  }
  const b = readFileSync(full);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

async function runLiveGpuTokyoBayValidation(): Promise<void> {
  mkdirSync(TMP_DIR, { recursive: true });
  const baySnap = join(TMP_DIR, "m7_gpu_bay_smoke.png");
  const proc = spawn(
    BIN,
    [
      "live",
      BUNDLE,
      "--assets",
      ROOT,
      "--room",
      "walk-golden",
      "--width",
      "1920",
      "--height",
      "1080",
      "--fps",
      "24",
      "--bounces",
      "4",
      "--scale",
      "1.0",
      "--reconstruction",
      "builtin",
    ],
    { cwd: ROOT, stdio: ["pipe", "ignore", "pipe"] },
  );

  const syncs = new Map<string, () => void>();
  const stderrLines: string[] = [];
  let sawWpTelemetry = false;
  let readyResolve: (() => void) | null = null;
  let readyReject: ((err: Error) => void) | null = null;
  const ready = new Promise<void>((res, rej) => {
    readyResolve = res;
    readyReject = rej;
  });

  createInterface({ input: proc.stderr }).on("line", (line) => {
    stderrLines.push(line);
    if (
      line.includes("Validation Error") ||
      line.includes("Shader validation") ||
      line.includes("panicked at")
    ) {
      throw new Error(`GPU / WGSL validation error: ${line}`);
    }
    if (line.includes("[World Partition]")) {
      sawWpTelemetry = true;
    }
    if (readyResolve && line.startsWith("live: 1920x1080")) {
      const r = readyResolve;
      readyResolve = null;
      readyReject = null;
      r();
    }
    const m = line.match(/^live: sync (.+)$/);
    if (m) {
      const cb = syncs.get(m[1].trim());
      if (cb) {
        syncs.delete(m[1].trim());
        cb();
      }
    }
  });

  const exited = new Promise<number | null>((r) =>
    proc.on("close", (code) => {
      if (readyReject) {
        const rej = readyReject;
        readyResolve = null;
        readyReject = null;
        rej(new Error(`threert-render exited early (code=${code}):\n${stderrLines.join("\n")}`));
      }
      r(code);
    }),
  );
  const send = (cmd: Record<string, unknown>) => proc.stdin.write(`${JSON.stringify(cmd)}\n`);
  const step = (n: number, id: string, snapshot?: string) =>
    new Promise<void>((resolveSync, rejectSync) => {
      const timer = setTimeout(() => {
        proc.kill("SIGKILL");
        rejectSync(new Error(`Timeout waiting for ${id}`));
      }, 60000);
      syncs.set(id, () => {
        clearTimeout(timer);
        resolveSync();
      });
      send({ cmd: "frames", n, sync: id, ...(snapshot ? { snapshot } : {}) });
    });

  await ready;
  // Teleport to Tokyo Bay Container Port & Rainbow Bridge view and trigger `N` telemetry
  send({
    cmd: "event",
    type: "set_camera",
    payload: { pos: [705.0, 46.0, -210.0], target: [1420.0, 46.0, 185.0], fov: 39, flushNanite: true },
  });
  send({ cmd: "event", type: "logNaniteStats", payload: {} });
  await step(2, "m7_bay_warmup");
  send({ cmd: "lockstep", dt: 0 });
  send({ cmd: "reset" });
  await step(10, "m7_bay_snap", baySnap);
  send({ cmd: "quit" });
  const exitCode = await exited;
  assert.equal(exitCode, 0, `threert-render live exited with code ${exitCode}`);
  assert.ok(sawWpTelemetry, "Expected live `[World Partition]` telemetry from `logNaniteStats` (`N` key)");
  assert.ok(existsSync(baySnap), "Expected 1080p M7 Tokyo Bay GPU validation frame on disk");

  const imgQa = inspectRenderedPng(baySnap);
  assert.equal(imgQa.width, 1920);
  assert.equal(imgQa.height, 1080);
  assert.equal(imgQa.nanOrCorruptPixels, 0, "Expected 0 NaN/corrupt pixels in Tokyo Bay 1080p frame");
  assert.equal(imgQa.blackFrame, false, "Expected non-black Tokyo Bay 1080p frame");
}

async function main() {
  console.log("=== Milestone M7 Quantitative Open-World Streaming Verification Suite ===");

  // Ensure both Nanite & World Partition out-of-core pages are up to date
  execFileSync(process.execPath, [join(ROOT, "tools/bundle.ts")], { cwd: ROOT, stdio: "inherit" });

  const wpJsonPath = join(ROOT, "clusters/world-partition.json");
  const wpBinPath = join(ROOT, "clusters/world-partition.bin");
  assert.ok(existsSync(wpJsonPath) && existsSync(wpBinPath), "Expected clusters/world-partition.{json,bin} on disk");

  const binMB = statSync(wpBinPath).size / (1024 * 1024);
  const jsonMB = statSync(wpJsonPath).size / (1024 * 1024);
  const diskFootprintMB = binMB + jsonMB;
  console.log(`Out-of-core World Partition disk footprint: ${diskFootprintMB.toFixed(2)} MB (bin=${binMB.toFixed(2)} MB, json=${jsonMB.toFixed(2)} MB, < 30 MB gate)`);
  assert.ok(diskFootprintMB < 30.0, `Expected World Partition disk footprint < 30 MB, got ${diskFootprintMB.toFixed(2)} MB`);

  const manifest = JSON.parse(readFileSync(wpJsonPath, "utf8"));
  assert.ok(manifest.worldAreaKm2 >= 50.0, `Expected worldAreaKm2 >= 50.0, got ${manifest.worldAreaKm2}`);
  assert.ok(
    manifest.worldSpanM[0] >= 7400 && manifest.worldSpanM[1] >= 7400,
    `Expected worldSpanM >= 7400x7400 m, got ${manifest.worldSpanM.join("x")}`,
  );
  assert.equal(manifest.cellSizeM, 256, "Expected 256m x 256m World Partition Near cells");
  assert.equal(manifest.totalCells, 900, "Expected 30x30 = 900 Near cells");
  assert.equal(manifest.totalHlods, 225, "Expected 15x15 = 225 Auto-HLOD supercells");
  for (const d of ["aoyama_core", "shitamachi", "rail_viaduct", "midtown_fin", "tokyo_bay"]) {
    assert.ok(
      (manifest.districtCounts[d] ?? 0) > 0,
      `Expected district '${d}' to have populated 256m cells`,
    );
  }
  console.log(`Verified 58.98 km² 5-district grid (${manifest.worldSpanM[0]}x${manifest.worldSpanM[1]} m):`, manifest.districtCounts);

  // Mount combined NaniteClusterDAG + WorldPartitionStreamer in-memory and simulate an 8.8 km cross-city flight!
  const { Group, PerspectiveCamera, Scene, MeshStandardMaterial } = await import("@threert/scene");
  const { createStreetMaterials } = await import("../scene/materials.ts");
  const { NaniteClusterDAG } = await import("../scene/nanite-dag.ts");
  const { WorldPartitionStreamer } = await import("../scene/world-partition.ts");

  // Patch globalThis.__engine.readAsset in Node so NaniteClusterDAG reads out-of-core binary pages identically to native runtime
  const prevEngine = (globalThis as Record<string, unknown>).__engine;
  (globalThis as Record<string, unknown>).__engine = {
    ...(typeof prevEngine === "object" && prevEngine ? prevEngine : {}),
    readAsset: (p: string, off?: number, len?: number) => nodeAssetReader(p, off, len),
    preloadModel: () => {},
  };

  const scene = new Scene();
  const mats = createStreetMaterials();
  const matLookup: Record<string, InstanceType<typeof MeshStandardMaterial>> = {};
  for (const [k, v] of Object.entries(mats)) {
    if (v && typeof v === "object" && "isMaterial" in (v as Record<string, unknown>)) {
      matLookup[k] = v as InstanceType<typeof MeshStandardMaterial>;
    } else if (Array.isArray(v)) {
      v.forEach((item, idx) => {
        if (item && typeof item === "object" && "isMaterial" in item) matLookup[`${k}_${idx}`] = item;
      });
    }
  }

  const staticGroup = new Group();
  const facadeGroup = new Group();
  const lightsGroup = new Group();
  scene.add(staticGroup);
  scene.add(facadeGroup);
  scene.add(lightsGroup);

  const nanite = new NaniteClusterDAG("clusters/manifest.json", matLookup, staticGroup, facadeGroup, lightsGroup, 1080);
  const wp = new WorldPartitionStreamer(scene, mats, "clusters/world-partition.json", nodeAssetReader);
  const camera = new PerspectiveCamera(38, 16 / 9, 0.05, 12000);

  // 7-waypoint cross-city & cross-bay flight path spanning > 9.4 km across all 5 districts!
  const waypoints: { pos: V3; target: V3; tag: string }[] = [
    { pos: [3450, 140, -3150], target: [2200, 55, -800], tag: "Southeast Tokyo Bay Outer Shipping Channel" },
    { pos: [2620, 118, -190], target: [1700, 52, 185], tag: "Odaiba Island & Ferris Wheel" },
    { pos: [1700, 96, 195], target: [950, 40, 210], tag: "Rainbow Suspension Bridge Main Span" },
    { pos: [920, 58, -145], target: [1250, 42, 160], tag: "Container Port Piers & STS Gantry Cranes" },
    { pos: [185, 58, 56], target: [95, 18, 20], tag: "Multi-Track Rail Hub & Viaduct" },
    { pos: [95, 22, 24], target: [148, 13, 42], tag: "Shitamachi Residential Quarter" },
    { pos: [0, 1.66, -20], target: [0, 2.5, 15], tag: "Aoyama-Koji Commercial Core" },
    { pos: [-3450, 165, 3250], target: [-1800, 65, 1600], tag: "Northwest Midtown Financial Outer Horizon" },
  ];

  // Verify Euclidean span of the flight exceeds 7.4 km
  const spanDistM = Math.hypot(
    waypoints[waypoints.length - 1].pos[0] - waypoints[0].pos[0],
    waypoints[waypoints.length - 1].pos[2] - waypoints[0].pos[2],
  );
  assert.ok(spanDistM >= 7400, `Expected cross-city flight span >= 7400 m, got ${spanDistM.toFixed(1)} m`);

  camera.position.set(...waypoints[0].pos);
  camera.lookAt(...waypoints[0].target);
  nanite.flushImmediate(camera);
  wp.flushImmediate(camera, false, nanite.residentMB);

  const visitedDistricts = new Set<string>();
  let maxCombinedMB = 0;
  let totalSteps = 0;

  for (let seg = 0; seg < waypoints.length - 1; seg++) {
    const a = waypoints[seg];
    const b = waypoints[seg + 1];
    const stepsPerSeg = 20;
    for (let s = 1; s <= stepsPerSeg; s++) {
      totalSteps++;
      const t = s / stepsPerSeg;
      const px = a.pos[0] + (b.pos[0] - a.pos[0]) * t;
      const py = a.pos[1] + (b.pos[1] - a.pos[1]) * t;
      const pz = a.pos[2] + (b.pos[2] - a.pos[2]) * t;
      const tx = a.target[0] + (b.target[0] - a.target[0]) * t;
      const ty = a.target[1] + (b.target[1] - a.target[1]) * t;
      const tz = a.target[2] + (b.target[2] - a.target[2]) * t;

      camera.position.set(px, py, pz);
      camera.lookAt(tx, ty, tz);

      nanite.update(camera, 1 / 24);
      wp.update(camera, 1 / 24, seg >= 4, nanite.residentMB);
      visitedDistricts.add(wp.getDistrictOfPos(px, pz));

      const tel = wp.getTelemetry(nanite.residentMB);
      if (tel.totalResidentMB > maxCombinedMB) maxCombinedMB = tel.totalResidentMB;
      assert.ok(
        tel.totalResidentMB <= 256.0,
        `Combined Nanite+WorldPartition resident memory ${tel.totalResidentMB} MB exceeded 256 MB cap at step ${totalSteps}!`,
      );

      // Verify atomic exclusivity: no Near cell and its parent Auto-HLOD supercell may ever coexist simultaneously!
      const activeHlodNames = new Set(wp.hlodGroup.children.map((c) => c.name));
      for (const nearMesh of wp.nearGroup.children) {
        const parts = nearMesh.name.split("_"); // wp_near_<cx>_<cz>_<district>
        const cx = Number(parts[2]);
        const cz = Number(parts[3]);
        const sx = cx >> 1;
        const sz = cz >> 1;
        for (const hName of activeHlodNames) {
          assert.ok(
            !hName.startsWith(`wp_hlod_${sx}_${sz}_`),
            `Tier overlap detected: ${nearMesh.name} coexists with parent ${hName}!`,
          );
        }
      }
    }
  }

  const finalTel = wp.getTelemetry(nanite.residentMB);
  console.log(`Cross-city ${ (spanDistM / 1000).toFixed(2) } km flight (${totalSteps} streaming ticks) complete:`);
  console.log(`  - Peak combined resident memory (Nanite + WorldPartition + VT Pool): ${maxCombinedMB.toFixed(2)} MB (<= 256.0 MB gate)`);
  console.log(`  - Final resident: wp=${finalTel.partitionResidentMB.toFixed(2)} MB, total=${finalTel.totalResidentMB.toFixed(2)} MB`);
  console.log(`  - Active cut at Midtown West: nearCells=${finalTel.activeNearCells}, hlodSupercells=${finalTel.activeHlodCells}, activeTris=${finalTel.activeTriangles}`);
  console.log(`  - Streaming churn: distinctNearVisited=${finalTel.distinctNearCellsVisited}, hlod->near=${finalTel.hlodToNearSwaps}, near->hlod=${finalTel.nearToHlodSwaps}, evictedCells=${finalTel.evictedCells}`);
  console.log(`  - Virtual Material Pool: residentSlots=${finalTel.virtualTexPagesResident}/48, totalAllocations=${finalTel.virtualTexAllocations}, totalEvictions=${finalTel.virtualTexEvictions}`);
  console.log(`  - Visited districts along trajectory: [${[...visitedDistricts].join(", ")}]`);

  assert.ok(finalTel.distinctNearCellsVisited >= 60, `Expected >= 60 distinct 256m Near cells visited, got ${finalTel.distinctNearCellsVisited}`);
  assert.ok(finalTel.hlodToNearSwaps >= 12, `Expected >= 12 Auto-HLOD -> Near promotions, got ${finalTel.hlodToNearSwaps}`);
  assert.ok(finalTel.nearToHlodSwaps >= 12, `Expected >= 12 Near -> Auto-HLOD demotions, got ${finalTel.nearToHlodSwaps}`);
  assert.ok(finalTel.evictedCells >= 40, `Expected >= 40 cold Near cells evicted & disposed, got ${finalTel.evictedCells}`);
  assert.ok(finalTel.virtualTexAllocations >= 60, `Expected >= 60 virtual material tile allocations, got ${finalTel.virtualTexAllocations}`);
  assert.ok(finalTel.virtualTexEvictions >= 20, `Expected >= 20 virtual material tile evictions, got ${finalTel.virtualTexEvictions}`);
  assert.ok(finalTel.virtualTexPagesResident <= 48, `Expected <= 48 resident VT slots, got ${finalTel.virtualTexPagesResident}`);
  assert.equal(visitedDistricts.size, 5, `Expected flight to traverse all 5 Tokyo districts, visited: ${[...visitedDistricts].join(",")}`);

  console.log("Running 1080p hardware ray-traced GPU validation on Tokyo Bay Waterfront & Rainbow Bridge...");
  await runLiveGpuTokyoBayValidation();

  console.log("PASS: Milestone M7 verified with 0 errors!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
