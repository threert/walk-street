// Quantitative Rapier 3D Physics, Sliding Storefront Doors, Vehicle Ride-Along Camera,
// 3D Ray-Traced Spatial Acoustics & Closed-Loop AI World Compiler Verification Suite (Milestone M8):
//   1. Storefront Sliding Doors & Seamless Interior Walkability (`PhysicsGameplaySystem`):
//        - Closed sliding door blocks 1.66 m walking capsule outside shop facade (`insideShopId === null`).
//        - Approaching within `< 2.2 m` auto-slides the wooden-lattice door open (`openAmount > 0.95`),
//          allowing seamless walking from the wet street right inside the warm furnished shop interior
//          (`w_cafe`, `w_books`, `w_gallery`, `e_ramen`) and back out!
//        - `E` key (`interactNearestDoor`) toggles door state, and player capsule pushes dynamic street props.
//   2. `B` Key Vehicle Ride-Along Camera:
//        - Boards active Tokyo taxis/sedans on Aoyama-Koji and couples live vehicle `(x, y, z, yaw)` plus
//          2-DOF spring-damper braking `pitchRad` & cornering `rollRad` to camera pose & `camera.up`.
//   3. 3D Ray-Traced Spatial Audio (`SpatialAudioSystem`):
//        - Clear LOS lowpass cutoff `> 14,500 Hz` vs occluded behind buildings `< 800 Hz` (`~580 Hz`).
//        - Dynamic Sliding Door Acoustic Portal: inside `w_cafe` with door CLOSED -> outdoor street sources
//          muffled `< 800 Hz`; sliding door OPEN -> portal diffraction opens filter `> 11,500 Hz`!
//        - 6-Direction Enclosure Reverb: narrow `Lantern Alley` (`wetReverbRatio = 0.58`) > `Aoyama-Koji` (`0.28`)
//          > `Open Air / Bay` (`0.07`, `> 5x` reverb ratio!), *Piyo-Piyo* chime synced to pedestrian green signal,
//          and Shinkansen radial Doppler shift (`> 1.04` approaching vs `< 0.96` receding).
//   4. Flagship Closed-Loop AI World Compiler (`node tools/world-compiler.ts --verify`):
//        - Verifies Attempt 1 rejects injected flat primitive box + 0.80 m floating prop, auto-repairs,
//          re-renders 1080p `out/verify/m8_compiler_verified.png`, and passes 100% of hard gates on Attempt 2.
//   5. Live 1080p `threert-render` GPU + Native Rapier (`rapier=native`) runtime validation.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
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

if (!process.env.WALKRT_TEST_M8_BUNDLED) {
  const req = createRequire(import.meta.url);
  const esbuild = req("../engine/node_modules/esbuild");
  mkdirSync(join(ROOT, "out"), { recursive: true });
  const outFile = join(ROOT, "out/test-m8.mjs");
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
    env: { ...process.env, WALKRT_TEST_M8_BUNDLED: "1" },
    stdio: "inherit",
  });
  process.exit(0);
}

const BIN = join(ROOT, "engine/renderer/target/release/threert-render");
const BUNDLE = join(ROOT, "out/walk-street.js");
const TMP_DIR = join(ROOT, "out/.tmp-m8");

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

async function runLiveGpuRapierAndAudioValidation(): Promise<void> {
  mkdirSync(TMP_DIR, { recursive: true });
  const snapPng = join(TMP_DIR, "m8_gpu_rapier_door_smoke.png");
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
  const stderrLines: string[] = [];
  let sawNativeRapier = false;
  let sawSpatialAudio = false;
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
      throw new Error(`GPU / WGSL / Rapier runtime error: ${line}`);
    }
    if (line.includes("[Physics Gameplay] rapier=native")) sawNativeRapier = true;
    if (line.includes("[Spatial Audio]")) sawSpatialAudio = true;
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
  send({ cmd: "lockstep", dt: 1 / 30 });
  // Slide open Kissa Kagero Café door, test vehicle ride-along mode, then step inside open cafe doorway!
  send({ cmd: "event", type: "set_door_state", payload: { shopId: "w_cafe", mode: "open", snap: true } });
  send({ cmd: "event", type: "set_ride_vehicle", payload: { index: 0 } });
  await step(4, "m8_ride_tick");
  send({
    cmd: "event",
    type: "set_camera",
    payload: { pos: [-7.15, 1.72, -16.75], target: [2.5, 1.82, -14.2], fov: 50, flushNanite: true, walkMode: true },
  });
  send({ cmd: "event", type: "logNaniteStats", payload: {} });
  await step(2, "m8_door_inside");
  send({ cmd: "lockstep", dt: 0 });
  send({ cmd: "reset" });
  await step(10, "m8_door_snap", snapPng);
  send({ cmd: "quit" });
  const exitCode = await exited;
  assert.equal(exitCode, 0, `threert-render live exited with code ${exitCode}`);
  assert.ok(sawNativeRapier, "Expected native Rapier 3D bridge (`[Physics Gameplay] rapier=native`) in live engine");
  assert.ok(sawSpatialAudio, "Expected `[Spatial Audio]` telemetry in live engine");
  assert.ok(existsSync(snapPng), "Expected 1080p M8 open-door interior GPU validation frame on disk");

  const imgQa = inspectRenderedPng(snapPng);
  assert.equal(imgQa.nanOrCorruptPixels, 0, "Expected 0 NaN pixels in M8 open-door interior 1080p frame");
  assert.equal(imgQa.blackFrame, false, "Expected non-black M8 open-door interior 1080p frame");
}

async function main() {
  console.log("=== Milestone M8 Quantitative Physics, Spatial Audio & AI World Compiler Suite ===");

  execFileSync(process.execPath, [join(ROOT, "tools/bundle.ts")], { cwd: ROOT, stdio: "inherit" });

  const { PerspectiveCamera, Scene } = await import("@threert/scene");
  const { CrowdSystem } = await import("../scene/crowd.ts");
  const { createStreetMaterials } = await import("../scene/materials.ts");
  const { PhysicsGameplaySystem } = await import("../scene/physics-gameplay.ts");
  const { RailwayTrainSystem } = await import("../scene/railway.ts");
  const { SpatialAudioSystem } = await import("../scene/spatial-audio.ts");
  const { TrafficSystem } = await import("../scene/traffic.ts");

  const scene = new Scene();
  const mats = createStreetMaterials();
  const crowd = new CrowdSystem(scene, { assetReader: nodeAssetReader });
  const traffic = new TrafficSystem(scene, mats, { assetReader: nodeAssetReader });
  const trains = new RailwayTrainSystem(scene, mats);
  const physics = new PhysicsGameplaySystem(scene, mats);
  const audio = new SpatialAudioSystem();

  assert.equal(physics.doors.length, 4, "Expected 4 enterable ground-floor sliding storefront doors");

  // ---------------------------------------------------------------------------
  // 1. Sliding Storefront Doors & Seamless Street <-> Interior Walking Verification
  // ---------------------------------------------------------------------------
  for (const door of physics.doors) {
    const doorCenterZ = 0.5 * (door.doorZ0 + door.doorZ1);
    const streetX = door.xFront + door.dir * 1.15; // Sidewalk in front of doorway
    const deepInsideX = door.xShopFace - door.dir * 1.85; // 1.85 m inside the furnished shop room!

    // (a) Force door CLOSED -> walking toward interior MUST be blocked outside xShopFace
    physics.setDoorState(door.shopId, "closed", true);
    assert.equal(door.openAmount, 0, `Expected ${door.shopId} door closed`);
    let wx = streetX;
    let wz = doorCenterZ;
    for (let step = 0; step < 25; step++) {
      const targetX = wx - door.dir * 0.14;
      [wx, wz] = physics.resolvePlayerWalk(wx, wz, targetX, wz);
    }
    const blockedInside = physics.getContainingShop([wx, 1.66, wz]);
    assert.equal(blockedInside, null, `Closed sliding door on ${door.shopId} must block player capsule from entering!`);

    // (b) Switch to AUTO proximity mode and stand `< 2.2 m` (`1.25 m`) in front of doorway for 0.6 s -> auto-slides OPEN!
    physics.setDoorState(door.shopId, "auto", false);
    const approachPos: V3 = [door.xShopFace + door.dir * 1.25, 1.66, doorCenterZ];
    for (let tick = 0; tick < 20; tick++) {
      physics.update(1 / 30, approachPos, true);
    }
    assert.ok(
      door.openAmount > 0.95,
      `Expected ${door.shopId} door to auto-open within < 2.2 m, got openAmount=${door.openAmount}`,
    );

    // (c) Walk seamlessly through the open sliding doorway right inside the furnished shop interior!
    wx = approachPos[0];
    wz = doorCenterZ;
    for (let step = 0; step < 30; step++) {
      const nextX = wx + (deepInsideX - wx) * 0.22;
      [wx, wz] = physics.resolvePlayerWalk(wx, wz, nextX, wz);
      physics.update(1 / 30, [wx, 1.66, wz], true);
    }
    const entered = physics.getContainingShop([wx, 1.66, wz]);
    assert.equal(
      entered?.shopId,
      door.shopId,
      `Expected player to walk seamlessly inside ${door.shopId} (${door.label}), ended at x=${wx.toFixed(2)}, z=${wz.toFixed(2)}`,
    );

    // (d) Verify adjacent glass display window STILL blocks walking directly through glass!
    const windowTestZ = door.doorZ1 + 1.45;
    const [gx] = physics.resolvePlayerWalk(streetX, windowTestZ, deepInsideX, windowTestZ);
    assert.equal(
      physics.getContainingShop([gx, 1.66, windowTestZ]),
      null,
      `Display window glass next to doorway on ${door.shopId} must remain solid`,
    );

    // (e) Walk back out onto sidewalk and move > 3.5 m away -> door auto-closes cleanly!
    for (let step = 0; step < 30; step++) {
      const nextX = wx + (streetX - wx) * 0.25;
      [wx, wz] = physics.resolvePlayerWalk(wx, wz, nextX, wz);
    }
    assert.equal(physics.getContainingShop([wx, 1.66, wz]), null, `Expected player to exit ${door.shopId} cleanly back to street`);
    for (let tick = 0; tick < 22; tick++) {
      physics.update(1 / 30, [0, 1.66, doorCenterZ + 8.0], true);
    }
    assert.ok(door.openAmount < 0.05, `Expected ${door.shopId} door to auto-close once player walks away`);
  }

  // Test `E` key (`interactNearestDoor`) toggle + dynamic street prop impulse
  const cafeDoor = physics.doors.find((d) => d.shopId === "w_cafe")!;
  const cafeDoorZ = 0.5 * (cafeDoor.doorZ0 + cafeDoor.doorZ1);
  const toggled = physics.interactNearestDoor([cafeDoor.xFront + 0.8, 1.66, cafeDoorZ]);
  assert.equal(toggled?.shopId, "w_cafe");
  assert.equal(toggled?.targetOpen, 1);

  const prop0 = physics.props[0];
  const initPropX = prop0.pos[0];
  const initPropZ = prop0.pos[2];
  physics.update(1 / 30, [initPropX - 0.18, 1.66, initPropZ], true);
  for (let t = 0; t < 15; t++) physics.update(1 / 30, [0, 1.66, 0], true);
  const propDisp = Math.hypot(prop0.pos[0] - initPropX, prop0.pos[2] - initPropZ);
  assert.ok(propDisp > 0.05, `Expected dynamic street prop to respond to player capsule contact impulse, disp=${propDisp}`);

  console.log(`✓ Verified all 4 sliding storefront doors (proximity < 2.2 m + E key), seamless street-to-interior walkability & dynamic street props`);

  // ---------------------------------------------------------------------------
  // 2. `B` Key Vehicle Ride-Along Camera & 2-DOF Suspension Pitch/Roll Coupling
  // ---------------------------------------------------------------------------
  const rideCam = new PerspectiveCamera(52, 16 / 9, 0.05, 12000);
  const boarded = physics.cycleRideVehicle(traffic, [0, 1.66, -15]);
  assert.ok(boarded !== null && physics.isRidingVehicle, "Expected `B` key cycleRideVehicle to board an active street vehicle");

  let maxObservedRidePitch = 0;
  let maxObservedRideUpTilt = 0;
  for (let tick = 1; tick <= 480; tick++) {
    const tSec = tick / 30;
    crowd.update(1 / 30, [0, 1.66, 0], 0.45, 2.0, -0.5, tSec);
    traffic.update(1 / 30, crowd, 0.45, true, tSec);
    // Cycle across vehicles periodically to sample both red-light braking & T-junction cornering vehicles
    if (tick % 60 === 0) {
      physics.setRideVehicle((tick / 60) % traffic.vehicles.length);
    }
    const pose = physics.applyRideCamera(traffic, rideCam, 0, 0);
    assert.ok(pose !== null && Number.isFinite(pose.pos[0]) && Number.isFinite(pose.pos[1]) && Number.isFinite(pose.pos[2]));
    if (Math.abs(pose.pitchRad) > maxObservedRidePitch) maxObservedRidePitch = Math.abs(pose.pitchRad);
    const upHoriz = Math.hypot(rideCam.up.x, rideCam.up.z);
    if (upHoriz > maxObservedRideUpTilt) maxObservedRideUpTilt = upHoriz;
  }
  assert.ok(maxObservedRidePitch > 0.01, `Expected ride-along camera to inherit 2-DOF braking/accel pitch > 0.01 rad, got ${maxObservedRidePitch}`);
  assert.ok(maxObservedRideUpTilt > 0.015, `Expected ride-along camera.up to inherit 2-DOF cornering roll > 0.015, got ${maxObservedRideUpTilt}`);
  physics.setRideVehicle(null);
  console.log(
    `✓ Verified B-key Vehicle Ride-Along Camera (2-DOF pitch=${((maxObservedRidePitch * 180) / Math.PI).toFixed(2)} deg, roll tilt=${maxObservedRideUpTilt.toFixed(3)})`,
  );

  // ---------------------------------------------------------------------------
  // 3. 3D Ray-Traced Spatial Audio Occlusion, Canyon Reverb & Shinkansen Doppler
  // ---------------------------------------------------------------------------
  // (a) Clear LOS on Aoyama-Koji street at t = 4.0 s (Ped Don't Walk) vs t = 19.0 s (Ped Green Walk -> Piyo-Piyo ON)
  audio.update(0.1, 4.0, [0.0, 1.66, -6.5], Math.PI / 2, 0.45, physics, traffic, trains, true);
  const streetWaitTel = audio.getAcousticTelemetry();
  assert.equal(streetWaitTel.environment, "aoyama_canyon");
  assert.equal(streetWaitTel.piyoChimeActive, false, "Expected Piyo-Piyo crosswalk chime OFF during red pedestrian signal (t=4.0s)");
  assert.ok(
    streetWaitTel.sources.piyo_crosswalk.lowpassCutoffHz > 14500,
    `Expected clear LOS crosswalk cutoff > 14500 Hz, got ${streetWaitTel.sources.piyo_crosswalk.lowpassCutoffHz}`,
  );

  audio.update(0.1, 19.0, [0.0, 1.66, -6.5], Math.PI / 2, 0.45, physics, traffic, trains, true);
  const streetWalkTel = audio.getAcousticTelemetry();
  assert.equal(streetWalkTel.piyoChimeActive, true, "Expected Piyo-Piyo crosswalk chime ON during green pedestrian signal (t=19.0s)");
  assert.ok(streetWalkTel.sources.piyo_crosswalk.dryGain > 0.08, "Expected active Piyo-Piyo audible gain during green walk phase");

  // (b) Occluded behind building mass (standing behind West storefronts at [-9.0, 1.66, -22.0] vs East Lantern Alley izakaya `[14.5, 1.85, 6.7]`)
  physics.setDoorState("w_cafe", "closed", true);
  audio.update(0.1, 19.0, [-7.4, 1.66, cafeDoorZ], 0, 0.45, physics, traffic, trains, true);
  const insideClosedTel = audio.getAcousticTelemetry();
  assert.equal(insideClosedTel.environment, "shop_interior");
  assert.equal(insideClosedTel.insideShopId, "w_cafe");
  const closedCrosswalkCutoff = insideClosedTel.sources.piyo_crosswalk.lowpassCutoffHz;
  const closedIzakayaCutoff = insideClosedTel.sources.lantern_alley_izakaya.lowpassCutoffHz;
  assert.ok(
    closedCrosswalkCutoff < 800 && closedIzakayaCutoff < 800,
    `Expected occluded outdoor sources < 800 Hz inside closed shop, got crosswalk=${closedCrosswalkCutoff} Hz, izakaya=${closedIzakayaCutoff} Hz`,
  );

  // (c) Slide Kissa Kagero Café door OPEN -> outdoor street sound diffracts cleanly through open doorway (`> 11,500 Hz`)!
  physics.setDoorState("w_cafe", "open", true);
  audio.update(0.1, 19.0, [-7.4, 1.66, cafeDoorZ], 0, 0.45, physics, traffic, trains, true);
  const insideOpenTel = audio.getAcousticTelemetry();
  const openCrosswalkCutoff = insideOpenTel.sources.piyo_crosswalk.lowpassCutoffHz;
  assert.ok(
    openCrosswalkCutoff > 11500,
    `Expected open sliding shop door to lift outdoor crosswalk LPF cutoff > 11500 Hz, got ${openCrosswalkCutoff} Hz`,
  );
  assert.ok(
    insideOpenTel.outdoorRainGain > insideClosedTel.outdoorRainGain * 3.5,
    `Expected outdoor rain gain inside shop to increase > 3.5x when sliding door opens (${insideClosedTel.outdoorRainGain} -> ${insideOpenTel.outdoorRainGain})`,
  );

  // (d) 6-Direction Canyon Enclosure Early-Reflection Reverb: Lantern Alley vs Aoyama-Koji vs Open Tokyo Bay
  audio.update(0.1, 19.0, [14.0, 1.66, 6.7], 0, 0.45, physics, traffic, trains, true);
  const alleyTel = audio.getAcousticTelemetry();
  assert.equal(alleyTel.environment, "lantern_alley");
  assert.ok(alleyTel.sources.lantern_alley_izakaya.lowpassCutoffHz > 15000, "Expected clear LOS to izakaya inside Lantern Alley");

  audio.update(0.1, 19.0, [900.0, 80.0, -120.0], 0, 0.45, physics, traffic, trains, true);
  const bayOpenTel = audio.getAcousticTelemetry();
  assert.equal(bayOpenTel.environment, "open_air");
  assert.ok(
    alleyTel.wetReverbRatio > streetWalkTel.wetReverbRatio &&
      streetWalkTel.wetReverbRatio > bayOpenTel.wetReverbRatio &&
      alleyTel.wetReverbRatio / bayOpenTel.wetReverbRatio > 5.0,
    `Expected monotonic wet reverb ratio Lantern Alley (${alleyTel.wetReverbRatio}) > Aoyama (${streetWalkTel.wetReverbRatio}) > Open Bay (${bayOpenTel.wetReverbRatio}) with > 5x span`,
  );

  // (e) Viaduct Shinkansen Radial Doppler Shift
  trains.update(0);
  const tr0 = trains.trains[0];
  const tp = tr0.group.position;
  const fvx = tr0.dir[0] * tr0.forwardSign;
  const fvz = tr0.dir[1] * tr0.forwardSign;
  // Place listener 45 m ahead of moving bullet train -> approaching (`dopplerRate > 1.04`)
  audio.update(0.1, 19.0, [tp.x + fvx * 45, tp.y + 1.8, tp.z + fvz * 45], 0, 0.0, physics, traffic, trains, true);
  const dopplerApproach = audio.getAcousticTelemetry().sources.viaduct_shinkansen.dopplerRate;
  // Place listener 45 m behind moving bullet train -> receding (`dopplerRate < 0.96`)
  audio.update(0.1, 19.0, [tp.x - fvx * 45, tp.y + 1.8, tp.z - fvz * 45], 0, 0.0, physics, traffic, trains, true);
  const dopplerRecede = audio.getAcousticTelemetry().sources.viaduct_shinkansen.dopplerRate;
  assert.ok(
    dopplerApproach > 1.04 && dopplerRecede < 0.96,
    `Expected Shinkansen Doppler shift > 1.04 approaching (${dopplerApproach}) and < 0.96 receding (${dopplerRecede})`,
  );

  console.log(
    `✓ Verified 3D Ray-Traced Spatial Audio (closedDoorLPF=${closedCrosswalkCutoff.toFixed(0)}Hz -> openDoorLPF=${openCrosswalkCutoff.toFixed(0)}Hz, ` +
      `reverb Alley=${alleyTel.wetReverbRatio}/Street=${streetWalkTel.wetReverbRatio}/Bay=${bayOpenTel.wetReverbRatio}, ` +
      `Doppler=${dopplerApproach.toFixed(3)}/${dopplerRecede.toFixed(3)})`,
  );

  // ---------------------------------------------------------------------------
  // 4. Flagship Closed-Loop AI World Compiler (`--verify` Self-Repair Loop)
  // ---------------------------------------------------------------------------
  console.log("Running Closed-Loop AI World Compiler (`node tools/world-compiler.ts --verify`)...");
  execFileSync(process.execPath, [join(ROOT, "tools/world-compiler.ts"), "--verify"], {
    cwd: ROOT,
    stdio: "inherit",
  });

  const reportPath = join(ROOT, "out/verify/m8_compiler_report.json");
  const beforePng = join(ROOT, "out/verify/m8_compiler_before.png");
  const verifiedPng = join(ROOT, "out/verify/m8_compiler_verified.png");
  assert.ok(existsSync(reportPath) && existsSync(beforePng) && existsSync(verifiedPng), "Expected compiler report & 1080p before/verified PNGs");

  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  assert.equal(report.verifyClosedLoop, true);
  assert.equal(report.totalAttempts, 2, "Expected 2-attempt closed-loop fail -> auto-repair -> pass execution");
  assert.equal(report.attempts[0].status, "FAIL", "Expected Attempt 1 to catch injected defects");
  const defectCodes = new Set(report.attempts[0].defects.map((d: { code: string }) => d.code));
  assert.ok(defectCodes.has("BOXY_SILHOUETTE"), "Expected Attempt 1 Anti-Boxiness Gate to reject flat primitive box");
  assert.ok(defectCodes.has("FLOATING_PROP"), "Expected Attempt 1 Ground-Contact Gate to reject +0.80 m floating prop");
  assert.equal(report.attempts[1].status, "PASS", "Expected auto-repaired Attempt 2 to PASS 100% of QA gates");
  assert.equal(report.finalMetrics.groundContactMaxGapM, 0, "Expected 0.000 m max ground contact gap after repair");
  assert.equal(report.finalMetrics.footprintOverlaps, 0, "Expected 0 footprint overlaps");
  assert.ok(report.finalMetrics.minParcelRoofSteps >= 2, "Expected >= 2 roof steps on all compiled buildings");
  assert.ok(report.finalMetrics.minParcelNormalEntropyBits >= 2.45, "Expected >= 2.45 bits normal diversity on all compiled buildings");

  // ---------------------------------------------------------------------------
  // 5. Live 1080p Hardware Ray-Traced GPU + Native Rapier 3D Runtime Check
  // ---------------------------------------------------------------------------
  console.log("Running live 1080p GPU + Native Rapier (`rapier=native`) open-door interior validation...");
  await runLiveGpuRapierAndAudioValidation();

  console.log("PASS: Milestone M8 verified with 0 errors!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
