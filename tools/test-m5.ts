// Quantitative Physics, Crowd AI, Foot-IK, LOD Handover & WGSL Verification Suite for Milestone M5:
//   1. >= 320 active pedestrians (348) distributed across all 5 Tokyo urban zones.
//   2. Sub-2.5 ms/frame CPU simulation + pose/matrix packing across 600 frames.
//   3. Zero NaN transforms across all Tier-0 GLTFModel slots, Tier-1 InstancedMesh buckets, and 3D umbrellas.
//   4. Zero inter-agent overlaps (`minDist >= 0.42 m` on active street corridors).
//   5. Analytical Two-Bone Terrain & Curb Foot-IK contact error `< 1.5 cm` (`0.015 m`) across road crowns,
//      concrete gutters, 0.15 m granite curbs, sidewalks, and 1.12 m station platforms.
//   6. Automatic 3D Japanese umbrella deployment at `rain = 0.45` (~75% outdoor walkers; 0 under station roofs)
//      vs 100% stowed (`0` deployed) at `rain = 0.0`.
//   7. Multi-state motion matching (`stroll`, `brisk_rain_walk`, `crosswalk_wait`, `window_shop_browse`),
//      Red/Green crosswalk signal obedience, and seamless Tier-0 <-> Tier-1 hysteresis handover (`0` gaps).
//   8. Live 1080p GPU WGSL / Metal AGX hardware ray-tracing validation.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { AssetReaderFn } from "../scene/crowd.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, "..");

if (!process.env.WALKRT_TEST_BUNDLED) {
  const req = createRequire(import.meta.url);
  const esbuild = req("../engine/node_modules/esbuild");
  mkdirSync(join(ROOT, "out"), { recursive: true });
  const outFile = join(ROOT, "out/test-m5.mjs");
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

const BIN = join(ROOT, "engine/renderer/target/release/threert-render");
const BUNDLE = join(ROOT, "out/walk-street.js");
const TMP_DIR = join(ROOT, "out/.tmp-m5");

const nodeAssetReader: AssetReaderFn = (relPath, offset, length) => {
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

async function runLiveGpuValidation(): Promise<void> {
  mkdirSync(TMP_DIR, { recursive: true });
  const snapPng = join(TMP_DIR, "m5_gpu_smoke.png");
  const proc = spawn(
    BIN,
    [
      "live",
      BUNDLE,
      "--assets",
      ROOT,
      "--room",
      "walk-night",
      "--width",
      "1920",
      "--height",
      "1080",
      "--fps",
      "30",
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
  let readyResolve: (() => void) | null = null;
  const ready = new Promise<void>((r) => {
    readyResolve = r;
  });

  createInterface({ input: proc.stderr }).on("line", (line) => {
    if (
      line.includes("Validation Error") ||
      line.includes("Shader validation") ||
      line.includes("panicked at")
    ) {
      throw new Error(`GPU / WGSL validation error: ${line}`);
    }
    if (readyResolve && line.startsWith("live: 1920x1080")) {
      const r = readyResolve;
      readyResolve = null;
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

  const exited = new Promise<number | null>((r) => proc.on("close", r));
  const send = (cmd: Record<string, unknown>) => proc.stdin.write(`${JSON.stringify(cmd)}\n`);
  const step = (n: number, id: string, snapshot?: string) =>
    new Promise<void>((resolveSync, rejectSync) => {
      const timer = setTimeout(() => {
        proc.kill("SIGKILL");
        rejectSync(new Error(`Timeout waiting for ${id}`));
      }, 45000);
      syncs.set(id, () => {
        clearTimeout(timer);
        resolveSync();
      });
      send({ cmd: "frames", n, sync: id, ...(snapshot ? { snapshot } : {}) });
    });

  await ready;
  send({ cmd: "lockstep", dt: 1 / 30 });
  send({
    cmd: "event",
    type: "set_weather",
    payload: { wetness: 0.94, rain: 0.45 },
  });
  send({
    cmd: "event",
    type: "set_camera",
    payload: { pos: [-3.85, 1.58, -16.5], target: [-4.25, 1.48, -11.5], fov: 42, flushNanite: true },
  });
  await step(6, "m5_advance");
  send({ cmd: "lockstep", dt: 0 });
  send({ cmd: "reset" });
  await step(8, "m5_gpu_smoke", snapPng);
  send({ cmd: "quit" });
  const exitCode = await exited;
  assert.equal(exitCode, 0, `threert-render live exited with code ${exitCode}`);
  assert.ok(existsSync(snapPng), "Expected 1080p live GPU validation frame on disk");
}

async function main() {
  console.log("=== Milestone M5 Quantitative Verification Suite ===");

  const { Group, InstancedMesh, GLTFModel } = await import("@threert/scene");
  const { CHARACTER_SKIN_AND_SHEEN, FabricSheenMaterial, SkinSSSMaterial } = await import(
    "../scene/character-materials.ts"
  );
  const { CrowdSystem, evalIntersectionSignals, streetGroundHeightAt } = await import(
    "../scene/crowd.ts"
  );

  // Ensure bundle & baked crowd pose assets are up to date
  execFileSync(process.execPath, [join(ROOT, "tools/bundle.ts")], { cwd: ROOT, stdio: "inherit" });

  // 1. Verify standalone character BSDF MaterialFunctions
  const skinMat = new SkinSSSMaterial();
  const fabricMat = new FabricSheenMaterial();
  assert.equal(skinMat.shader?.fn, CHARACTER_SKIN_AND_SHEEN, "SkinSSSMaterial must bind CHARACTER_SKIN_AND_SHEEN");
  assert.equal(fabricMat.shader?.fn, CHARACTER_SKIN_AND_SHEEN, "FabricSheenMaterial must bind CHARACTER_SKIN_AND_SHEEN");

  // 2. Verify streetGroundHeightAt exact curb / gutter / crown / platform profile
  assert.ok(Math.abs(streetGroundHeightAt(0.0, 0.0) - 0.042) < 1e-3, "Road crown center should be 0.042 m");
  assert.ok(Math.abs(streetGroundHeightAt(-2.74, -10.0) - -0.0215) < 2e-3, "Gutter toe should sit at ~-0.022 m");
  assert.ok(Math.abs(streetGroundHeightAt(-2.90, -10.0) - 0.15) < 1e-3, "Granite curb top should sit at 0.15 m");
  assert.ok(Math.abs(streetGroundHeightAt(-4.20, -10.0) - 0.15) < 1e-3, "Brick sidewalk should sit at 0.15 m");
  assert.ok(Math.abs(streetGroundHeightAt(12.0, 6.5) - 0.15) < 1e-3, "Lantern Alley paving should sit at 0.15 m");

  // 3. Instantiate 348-agent Hybrid CrowdSystem
  const root = new Group();
  const crowd = new CrowdSystem(root, { assetReader: nodeAssetReader });
  console.log(`Active crowd population: ${crowd.agentCount} agents`);
  assert.ok(crowd.agentCount >= 320, `Expected >= 320 active crowd agents, got ${crowd.agentCount}`);

  // 4. Verify Umbrella Stowed (rain = 0.0) vs Automatic Deployment (rain = 0.45)
  crowd.update(0, [-0.35, 1.66, -24.5], 0.0, 18.0, 0.4, 0.0);
  assert.equal(crowd.deployedUmbrellaCount, 0, "Expected 0 umbrellas deployed when rain = 0.0");

  crowd.update(0, [-0.35, 1.66, -24.5], 0.45, 18.0, -0.6, 0.0);
  const snapsRain = crowd.getAgentSnapshots();
  const outdoorSnaps = snapsRain.filter((a) => !a.underCanopy);
  const canopySnaps = snapsRain.filter((a) => a.underCanopy);
  const umbOutdoorRatio = outdoorSnaps.filter((a) => a.umbrellaOpen).length / outdoorSnaps.length;
  console.log(
    `Rain=0.45 umbrella deployment: ${crowd.deployedUmbrellaCount} open (${(umbOutdoorRatio * 100).toFixed(1)}% of ${outdoorSnaps.length} outdoor walkers; ${canopySnaps.filter((a) => a.umbrellaOpen).length}/${canopySnaps.length} under station canopies)`,
  );
  assert.ok(umbOutdoorRatio >= 0.68 && umbOutdoorRatio <= 0.82, `Expected ~75% outdoor umbrella ratio, got ${umbOutdoorRatio}`);
  assert.equal(canopySnaps.filter((a) => a.umbrellaOpen).length, 0, "Station canopy commuters must stow umbrellas");

  // 5. Simulate 720 frames (24.0 s at 30 Hz, spanning Vehicle Green / Ped Red -> Vehicle Red / Ped Green Walk!)
  //    while sweeping camera across street -> junction -> aerial to exercise Tier-0 <-> Tier-1 LOD hysteresis!
  const frameTimesMs: number[] = [];
  let minStreetDistM = Infinity;
  let maxFootErrorM = 0;
  let curbStepFootSamples = 0;
  let totalFootSamples = 0;
  const observedStates = new Set<string>();
  let maxRedCrosswalkWaiters = 0;
  let maxGreenCrosswalkCrossers = 0;

  // Warm-up 1 frame before timing steady-state per-frame CPU budget
  crowd.update(1 / 30, [-0.35, 1.66, -24.5], 0.45, 2.2, -0.7, 0.5);

  const TOTAL_FRAMES = 780; // 26.0 s -> reaches u = 26.0 s (peak Green Walk crossing!)
  for (let f = 1; f <= TOTAL_FRAMES; f++) {
    const tSec = f / 30;
    // Sweep camera smoothly along Aoyama-Koji (-32 m -> +44 m) and up to 95 m overview in final 120 frames
    const sweepU = f / TOTAL_FRAMES;
    const camPos: [number, number, number] =
      f < 660
        ? [-1.8, 1.66, -32.0 + (f / 660) * 76.0]
        : [-18.0, 2.0 + ((f - 660) / 120) * 65.0, 44.0 - ((f - 660) / 120) * 60.0];
    void sweepU;

    const rain = f >= 360 && f < 420 ? 0.0 : 0.45; // includes dry <-> rain transition mid-run!
    crowd.update(1 / 30, camPos, rain, 4.5, -0.4, tSec);
    frameTimesMs.push(crowd.lastUpdateMs);

    // Zero-gap LOD handover invariant: Tier 0 + Tier 1 === N on every single frame!
    assert.equal(
      crowd.nearSkeletalCount + crowd.farInstancedCount,
      crowd.agentCount,
      `LOD handover gap at frame ${f}: near=${crowd.nearSkeletalCount} + far=${crowd.farInstancedCount} != ${crowd.agentCount}`,
    );

    if (rain === 0.0) {
      assert.equal(crowd.deployedUmbrellaCount, 0, `Expected umbrellas stowed during dry window at frame ${f}`);
    } else {
      assert.ok(crowd.deployedUmbrellaCount >= 180, `Expected umbrellas deployed during rain at frame ${f}`);
    }

    // Measure Foot-IK contact error on every frame
    for (const sample of crowd.getStanceFootContactSamples()) {
      totalFootSamples++;
      if (sample.errorM > maxFootErrorM) maxFootErrorM = sample.errorM;
      if (sample.groundY > -0.025 && sample.groundY < 0.148) {
        curbStepFootSamples++;
      }
      assert.ok(
        sample.errorM < 0.015,
        `Foot-IK contact error ${(sample.errorM * 100).toFixed(2)} cm >= 1.5 cm on agent ${sample.agentIndex} (${sample.foot})`,
      );
    }

    // Check inter-agent separation & state telemetry every 10 frames
    if (f % 10 === 0) {
      const minD = crowd.measureMinInterAgentDistance(true);
      if (minD < minStreetDistM) minStreetDistM = minD;
      assert.ok(
        minD >= 0.42,
        `Inter-agent overlap detected at t=${tSec.toFixed(2)}s: minDist=${minD.toFixed(3)} m < 0.42 m`,
      );

      const sig = evalIntersectionSignals(tSec);
      const snaps = crowd.getAgentSnapshots();
      let waiters = 0;
      let roadCrossers = 0;
      for (const sn of snaps) {
        observedStates.add(sn.state);
        if (sn.state === "crosswalk_wait") waiters++;
        if (sn.inCrosswalkRoadbed) roadCrossers++;
        assert.ok(
          Number.isFinite(sn.x) && Number.isFinite(sn.y) && Number.isFinite(sn.z) && Number.isFinite(sn.yaw),
          `NaN agent state on agent ${sn.index}`,
        );
      }
      if (!sig.nsCrosswalkPedGreen && waiters > maxRedCrosswalkWaiters) maxRedCrosswalkWaiters = waiters;
      if (sig.nsCrosswalkPedGreen && roadCrossers > maxGreenCrosswalkCrossers) maxGreenCrosswalkCrossers = roadCrossers;
    }
  }

  // 6. Inspect scene graph objects for 0 NaN matrices/poses across all GLTFModels and InstancedMeshes
  let checkedFloats = 0;
  for (const child of crowd.group.children) {
    if (child instanceof GLTFModel) {
      const vals = [
        child.position.x,
        child.position.y,
        child.position.z,
        child.rotation.x,
        child.rotation.y,
        child.rotation.z,
        child.scale.x,
        child.scale.y,
        child.scale.z,
        ...child.customData,
      ];
      for (const v of vals) {
        assert.ok(Number.isFinite(v), `Non-finite float on GLTFModel ${child.name}`);
        checkedFloats++;
      }
      if (child.animation?.nodes) {
        for (const [jn, arr] of Object.entries(child.animation.nodes)) {
          for (const v of arr) {
            assert.ok(Number.isFinite(v), `Non-finite bone override on ${child.name}.${jn}`);
            checkedFloats++;
          }
        }
      }
    } else if (child instanceof InstancedMesh) {
      const mArr = child.instanceMatrix.array;
      const limit = child.count * 16;
      for (let k = 0; k < limit; k++) {
        assert.ok(Number.isFinite(mArr[k]), `Non-finite instanceMatrix float on ${child.name}`);
        checkedFloats++;
      }
    }
  }

  frameTimesMs.sort((a, b) => a - b);
  const meanMs = frameTimesMs.reduce((a, b) => a + b, 0) / frameTimesMs.length;
  const p95Ms = frameTimesMs[Math.floor(frameTimesMs.length * 0.95)];
  const p99Ms = frameTimesMs[Math.floor(frameTimesMs.length * 0.99)];

  console.log(`Crowd CPU update time: mean=${meanMs.toFixed(3)} ms, p95=${p95Ms.toFixed(3)} ms, p99=${p99Ms.toFixed(3)} ms (< 2.500 ms gate)`);
  console.log(`Min street inter-agent distance: ${minStreetDistM.toFixed(3)} m (>= 0.420 m gate, 0 overlaps)`);
  console.log(
    `Max Foot-IK stance error: ${(maxFootErrorM * 100).toFixed(3)} cm (< 1.500 cm gate across ${totalFootSamples} stance checks, including ${curbStepFootSamples} road/gutter/curb-transition samples)`,
  );
  console.log(
    `Observed motion states: [${[...observedStates].join(", ")}] | Max curb waiters on Red: ${maxRedCrosswalkWaiters} | Max active crosswalk crossers on Green: ${maxGreenCrosswalkCrossers}`,
  );
  console.log(`Verified ${checkedFloats} scene-graph transform/bone/instance floats with 0 NaNs`);

  assert.ok(meanMs < 2.5, `Expected mean crowd update < 2.5 ms, got ${meanMs.toFixed(3)} ms`);
  assert.ok(p95Ms < 2.5, `Expected p95 crowd update < 2.5 ms, got ${p95Ms.toFixed(3)} ms`);
  assert.ok(observedStates.has("stroll"), "Expected stroll state");
  assert.ok(observedStates.has("brisk_rain_walk"), "Expected brisk_rain_walk state");
  assert.ok(observedStates.has("crosswalk_wait"), "Expected crosswalk_wait state");
  assert.ok(observedStates.has("window_shop_browse"), "Expected window_shop_browse state");
  assert.ok(maxRedCrosswalkWaiters >= 4, `Expected pedestrians queuing at Red signal, got ${maxRedCrosswalkWaiters}`);
  assert.ok(maxGreenCrosswalkCrossers >= 6, `Expected platoon crossing on Green Walk, got ${maxGreenCrosswalkCrossers}`);
  assert.ok(curbStepFootSamples >= 20, `Expected curb/roadbed Foot-IK samples, got ${curbStepFootSamples}`);

  // 7. Live 1080p GPU WGSL / Metal AGX validation
  console.log("Running 1080p GPU WGSL & hardware skinning validation...");
  await runLiveGpuValidation();
  console.log("PASS: Milestone M5 verified with 0 errors!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
