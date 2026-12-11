// Records an unbroken single-take hardware path-traced 300m -> 1.66m fly-in video of WalkRT
// with live per-frame Nanite Cluster-DAG out-of-core streaming, synchronized Golden -> Sunset ->
// Blue-Hour Dusk -> Filmic Rainy Night transition, crossing bullet trains, and rigged pedestrians.
//
// Usage:
//   node tools/record-reel.ts           # Default: 1920x1080 @ 24 fps, native 1.0x converged path tracing (384 frames, 16.0 s)
//   node tools/record-reel.ts --fast    # Fast 1-spp live preview: 1280x720 @ 30 fps (480 frames, 16.0 s, MetalFX/DLSS-RR)
//   node tools/record-reel.ts --smoke   # 12-waypoint 1080p verification along the exact 384-tick progressive streaming flight

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const root = resolve(import.meta.dirname, "..");
const argv = process.argv.slice(2);
const flags = new Set(argv);
const smokeMode = flags.has("--smoke");
const fastMode = flags.has("--fast");
const convergedMode = !fastMode && !smokeMode;

function flagValue(name: string): string | undefined {
  const idx = argv.indexOf(name);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function findRendererBin(): string {
  const ext = process.platform === "win32" ? ".exe" : "";
  const candidates = [
    process.env.THREERT_RENDER_BIN,
    process.env.THREERT_RENDER,
    resolve(root, `../wt/ThreeRT-three-path/renderer/target/release/threert-render${ext}`),
    resolve(root, `../ThreeRT/renderer/target/release/threert-render${ext}`),
    resolve(root, `engine/renderer/target/release/threert-render${ext}`),
  ].filter((p): p is string => Boolean(p));
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error(`Could not find threert-render binary. Checked:\n${candidates.join("\n")}`);
}

// Ensure Nanite Cluster-DAG (`clusters/`) and `out/walk-street.js` are freshly bundled
execFileSync(process.execPath, [join(root, "tools/bundle.ts")], { cwd: root, stdio: "inherit" });

const DURATION_SEC = 16.0;
const FPS = fastMode ? 30 : 24;
const DT = 1 / FPS;
const TOTAL_SIM_FRAMES = Math.round(DURATION_SEC * FPS); // 384 @ 24fps, 480 @ 30fps
const WIDTH = fastMode ? 1280 : 1920;
const HEIGHT = fastMode ? 720 : 1080;
const SCALE = fastMode ? 0.75 : 1.0;
const RECON =
  flagValue("--reconstruction") ??
  (fastMode ? (process.platform === "win32" ? "dlss-rr" : "metalfx-denoised") : "builtin");

// Exact 12 spline waypoints (u in 0..1) inspected in --smoke mode
const SMOKE_WAYPOINTS: { u: number; tag: string }[] = [
  { u: 0.00, tag: "00_aerial_274m_golden" },
  { u: 0.14, tag: "01_descent_168m" },
  { u: 0.24, tag: "02_approach_94m" },
  { u: 0.34, tag: "03_railway_57m_trains" },
  { u: 0.43, tag: "04_bank_34m" },
  { u: 0.52, tag: "05_shitamachi_20m_tank" },
  { u: 0.61, tag: "06_rooftop_glide_25m" },
  { u: 0.69, tag: "07_south_mouth_18m_dusk" },
  { u: 0.76, tag: "08_street_descent_5m" },
  { u: 0.82, tag: "09_under_wire_1m7_night" },
  { u: 0.91, tag: "10_walk_cafe_1m66" },
  { u: 1.00, tag: "11_walk_end_1m66" },
];

const totalOutputFrames = smokeMode ? SMOKE_WAYPOINTS.length : TOTAL_SIM_FRAMES;
const outDir = join(root, "out", smokeMode ? "reel-smoke" : fastMode ? "reel-fast" : "reel");
const framesDir = join(outDir, "frames");

rmSync(outDir, { recursive: true, force: true });
mkdirSync(framesDir, { recursive: true });

const bin = findRendererBin();
const bundle = join(root, "out/walk-street.js");

console.log(
  `WalkRT Unbroken 300m→1.66m Fly-In Recorder (${
    smokeMode
      ? `SMOKE 1080p · ${totalOutputFrames} waypoints`
      : fastMode
        ? `FAST 720p @ ${FPS}fps (${totalOutputFrames}f)`
        : `1080p @ ${FPS}fps (${totalOutputFrames}f, ${DURATION_SEC}s single-take, native 1.0x)`
  })`,
);
console.log(`  Renderer:       ${bin}`);
console.log(`  Reconstruction: ${RECON} · ${WIDTH}x${HEIGHT} · scale=${SCALE}`);
console.log(`  Output:         ${outDir}`);

const proc = spawn(
  bin,
  [
    "live",
    bundle,
    "--assets",
    root,
    "--room",
    "walk-golden-flyin",
    "--width",
    String(WIDTH),
    "--height",
    String(HEIGHT),
    "--fps",
    String(FPS),
    "--bounces",
    "4",
    "--scale",
    String(SCALE),
    "--reconstruction",
    RECON,
  ],
  { cwd: root, stdio: ["pipe", "pipe", "pipe"] },
);

const syncWaiters = new Map<string, { resolve: () => void; reject: (err: Error) => void }>();
const snapshotGpuMs: number[] = [];
let resolveReady: (() => void) | null = null;
const readyPromise = new Promise<void>((res) => {
  resolveReady = res;
});
const stderrRl = createInterface({ input: proc.stderr });
stderrRl.on("line", (line) => {
  if (resolveReady && line.startsWith(`live: ${WIDTH}x${HEIGHT}`)) {
    const r = resolveReady;
    resolveReady = null;
    r();
  }
  const m = line.match(/^live: sync (.+)$/);
  if (m) {
    const id = m[1].trim();
    const waiter = syncWaiters.get(id);
    if (waiter) {
      syncWaiters.delete(id);
      waiter.resolve();
    }
    return;
  }
  const sm = line.match(/GPU ([0-9.]+) ms/);
  if (sm) snapshotGpuMs.push(Number(sm[1]));
  if (!line.startsWith("live: snapshot ") && !line.includes("✓ set_") && !line.includes("✓ advance_")) {
    console.log(`  [renderer] ${line}`);
  }
});

let exited = false;
const exitPromise = new Promise<number | null>((resolveExit) => {
  proc.on("close", (code) => {
    exited = true;
    for (const [id, waiter] of syncWaiters) {
      syncWaiters.delete(id);
      waiter.reject(new Error(`Renderer exited (code=${code}) while waiting for sync '${id}'`));
    }
    resolveExit(code);
  });
});

function send(obj: Record<string, unknown>) {
  if (exited) throw new Error("Renderer exited unexpectedly");
  proc.stdin.write(`${JSON.stringify(obj)}\n`);
}

function waitSync(id: string): Promise<void> {
  if (exited) return Promise.reject(new Error(`Renderer already exited before sync '${id}'`));
  return new Promise((resolveWait, rejectWait) => {
    const timer = setTimeout(() => {
      syncWaiters.delete(id);
      rejectWait(new Error(`Timed out waiting for sync '${id}'`));
    }, 300_000);
    syncWaiters.set(id, {
      resolve: () => {
        clearTimeout(timer);
        resolveWait();
      },
      reject: (err) => {
        clearTimeout(timer);
        rejectWait(err);
      },
    });
  });
}

async function runStep(opts: { n: number; sync: string; snapshot?: string }) {
  const p = waitSync(opts.sync);
  send({
    cmd: "frames",
    n: opts.n,
    sync: opts.sync,
    ...(opts.snapshot ? { snapshot: opts.snapshot } : {}),
  });
  await p;
}

/** Converged path-traced sample count per frame (higher in low-light dusk/rainy-night street descent). */
function samplesForU(u: number): number {
  if (u < 0.56) return 16; // Golden / Sunset aerial, railway & rooftops
  if (u < 0.68) return 18; // Blue-hour twilight rooftop glide
  return 20;               // Dusk canyon entry & filmic rainy-night street walk
}

await readyPromise;
const t0 = performance.now();
let frameIdx = 0;

if (smokeMode) {
  let simTick = 0;
  for (let i = 0; i < SMOKE_WAYPOINTS.length; i++) {
    const wp = SMOKE_WAYPOINTS[i];
    const targetTick = Math.round(wp.u * TOTAL_SIM_FRAMES);
    const deltaTicks = Math.max(0, targetTick - simTick);
    if (deltaTicks > 0) {
      send({ cmd: "event", type: "advance_flyin_sim", payload: { steps: deltaTicks, dt: DT } });
      simTick = targetTick;
    }
    frameIdx++;
    const snapPath = join(framesDir, `smoke_${wp.tag}.png`);
    send({ cmd: "lockstep", dt: 0 });
    send({ cmd: "reset" });
    await runStep({ n: samplesForU(wp.u), sync: `smoke_${frameIdx}`, snapshot: snapPath });
    console.log(`  [${frameIdx}/${totalOutputFrames}] smoke_${wp.tag}.png (tick=${simTick}/${TOTAL_SIM_FRAMES}, u=${wp.u.toFixed(2)})`);
  }
} else if (convergedMode) {
  for (let i = 0; i < TOTAL_SIM_FRAMES; i++) {
    const u = i / Math.max(1, TOTAL_SIM_FRAMES - 1);
    frameIdx++;
    const snapPath = join(framesDir, `frame_${String(frameIdx).padStart(4, "0")}.png`);

    if (i > 0) {
      // 1) Advance exact 1/24s interactive game tick: moves spline camera, blends mood, streams out-of-core Nanite DAG pages,
      //    and advances crossing Shinkansen trains, Shuto Expressway vehicles & stride-locked skeletal pedestrians!
      send({ cmd: "lockstep", dt: DT });
      await runStep({ n: 1, sync: `tick_${frameIdx}` });
    }

    // 2) Freeze exact instant (dt=0), clear motion history (zero ghosting), and converge N native 1080p path-traced samples
    send({ cmd: "lockstep", dt: 0 });
    send({ cmd: "reset" });
    await runStep({ n: samplesForU(u), sync: `f_${frameIdx}`, snapshot: snapPath });

    if (frameIdx % 8 === 0 || i === TOTAL_SIM_FRAMES - 1) {
      const elapsed = (performance.now() - t0) / 1000;
      const eta = (elapsed / frameIdx) * (TOTAL_SIM_FRAMES - frameIdx);
      console.log(
        `  [${frameIdx}/${TOTAL_SIM_FRAMES}] u=${u.toFixed(3)} (t=${(i * DT).toFixed(2)}s, ${samplesForU(u)} spp) · ` +
          `${elapsed.toFixed(0)}s elapsed · ETA ${eta.toFixed(0)}s`,
      );
    }
  }
} else {
  // --fast 1-spp live preview
  send({ cmd: "lockstep", dt: DT });
  await runStep({ n: 12, sync: "fast_warmup" });
  // Restart fly-in cleanly after denoiser temporal warmup
  send({ cmd: "event", type: "toggleFlyIn", payload: {} });
  send({ cmd: "event", type: "toggleFlyIn", payload: {} });
  for (let i = 0; i < TOTAL_SIM_FRAMES; i++) {
    frameIdx++;
    const snapPath = join(framesDir, `frame_${String(frameIdx).padStart(4, "0")}.png`);
    await runStep({ n: 1, sync: `f_${frameIdx}`, snapshot: snapPath });
    if (frameIdx % 30 === 0 || i === TOTAL_SIM_FRAMES - 1) {
      const elapsed = (performance.now() - t0) / 1000;
      console.log(`  [${frameIdx}/${TOTAL_SIM_FRAMES}] u=${(i / TOTAL_SIM_FRAMES).toFixed(2)} · ${elapsed.toFixed(1)}s elapsed`);
    }
  }
}

send({ cmd: "quit" });
const exitCode = await exitPromise;
if (exitCode !== 0) {
  throw new Error(`Renderer exited with code ${exitCode}`);
}

const wallSec = (performance.now() - t0) / 1000;
snapshotGpuMs.sort((a, b) => a - b);
const pct = (arr: number[], p: number) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] ?? 0;
console.log(`\n✓ Recorded ${frameIdx} output frames in ${wallSec.toFixed(1)}s`);
console.log(
  `  Reconstruction: ${RECON} · ${WIDTH}x${HEIGHT} · scale=${SCALE.toFixed(2)} · ` +
    `Per-pass GPU ms: p50=${pct(snapshotGpuMs, 0.5).toFixed(2)} ms, p95=${pct(snapshotGpuMs, 0.95).toFixed(2)} ms`,
);
