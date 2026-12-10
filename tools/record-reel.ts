// Records a real-time hardware path-traced video of the unified WalkRT Tokyo scene
// with smooth, continuous real-time lighting transitions across all 4 unified city zones.
//
// Usage:
//   node tools/record-reel.ts --smoke   # Fast 12-frame lighting & framing check across all 4 acts
//   node tools/record-reel.ts           # Full 540-frame (18 s @ 30 fps) 1280x720 real-time reel

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

type Mood = "day" | "golden" | "dusk" | "night";
type V3 = [number, number, number];

interface ActSpec {
  id: string;
  label: string;
  frames: number;
  warmup: number;
  fov: number;
  pos0: V3;
  pos1: V3;
  target0: V3;
  target1: V3;
  /** Desired train clock (seconds) at frame 0 of this act (0 = both Shinkansen centered in crossing). */
  trainStartSec?: number;
  moodAt: (u: number) => { from: Mood; to: Mood; t: number };
}

const root = resolve(import.meta.dirname, "..");
const args = new Set(process.argv.slice(2));
const smokeMode = args.has("--smoke");

function findRendererBin(): string {
  const candidates = [
    process.env.THREERT_RENDER_BIN,
    resolve(root, "../wt/ThreeRT-three-path/renderer/target/release/threert-render"),
    resolve(root, "../ThreeRT/renderer/target/release/threert-render"),
    resolve(root, "engine/renderer/target/release/threert-render"),
  ].filter((p): p is string => Boolean(p));
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error(`Could not find threert-render binary. Checked:\n${candidates.join("\n")}`);
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const easeInOut = (u: number) => u * u * (3 - 2 * u);

// 4-Act Continuous Real-Time Lighting Showcase (18.0 s @ 30 fps = 540 frames)
const ACTS: ActSpec[] = [
  {
    id: "act1_aerial",
    label: "300m Aerial Skyline · Day → Golden Afternoon",
    frames: 120,
    warmup: 16,
    fov: 31,
    pos0: [-206, 282, -225],
    pos1: [-186, 268, -206],
    target0: [440, 74, 440],
    target1: [444, 78, 434],
    moodAt: (u) => ({ from: "day", to: "golden", t: u }),
  },
  {
    id: "act2_rooftops",
    label: "18m Shitamachi Rooftops · Golden Afternoon → Late Sunset",
    frames: 120,
    warmup: 16,
    fov: 34,
    pos0: [71.5, 19.3, 10.4],
    pos1: [76.2, 20.1, 5.8],
    target0: [148, 13.5, 42],
    target1: [146, 13.2, 43],
    trainStartSec: -1.6,
    moodAt: (u) => ({ from: "golden", to: "dusk", t: lerp(0.0, 0.56, u) }),
  },
  {
    id: "act3_railway",
    label: "45m Railway Viaduct · Late Sunset → Blue-Hour Dusk",
    frames: 135,
    warmup: 16,
    fov: 34,
    pos0: [92.0, 58.0, 6.0],
    pos1: [100.5, 53.5, 14.5],
    target0: [182, 8.5, 56],
    target1: [182, 8.2, 56],
    trainStartSec: -2.0,
    moodAt: (u) =>
      u < 0.72
        ? { from: "golden", to: "dusk", t: lerp(0.45, 1.0, u / 0.72) }
        : { from: "dusk", to: "night", t: lerp(0.0, 0.22, (u - 0.72) / 0.28) },
  },
  {
    id: "act4_street",
    label: "1m Aoyama-Koji Street · Blue-Hour Dusk → Rainy Neon Night",
    frames: 165,
    warmup: 18,
    fov: 48,
    pos0: [0.15, 1.65, -24.8],
    pos1: [0.35, 1.65, -15.8],
    target0: [0.1, 2.85, 12.0],
    target1: [0.2, 2.65, 16.0],
    moodAt: (u) => ({ from: "dusk", to: "night", t: Math.min(1, u / 0.78) }),
  },
];

const FPS = 30;
const DT = 1 / FPS;
const WIDTH = 1280;
const HEIGHT = 720;
const SCALE = 0.75;

const outDir = join(root, "out", smokeMode ? "reel-smoke" : "reel");
const framesDir = join(outDir, "frames");
const frameLogPath = join(outDir, "frames.jsonl");

rmSync(outDir, { recursive: true, force: true });
mkdirSync(framesDir, { recursive: true });

const bin = findRendererBin();
const bundle = join(root, "out/walk-street.js");
if (!existsSync(bundle)) {
  throw new Error(`Missing bundle ${bundle}. Run 'node tools/bundle.ts' first.`);
}

console.log(`WalkRT Reel Recorder (${smokeMode ? "SMOKE" : "FULL 540f @ 30fps"})`);
console.log(`  Renderer: ${bin}`);
console.log(`  Output:   ${outDir}`);

const proc = spawn(
  bin,
  [
    "live",
    bundle,
    "--assets",
    root,
    "--room",
    "walk-day",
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
    "metalfx-denoised",
    "--frame-log",
    frameLogPath,
  ],
  { cwd: root, stdio: ["pipe", "pipe", "pipe"] },
);

const syncWaiters = new Map<string, () => void>();
const stderrRl = createInterface({ input: proc.stderr });
stderrRl.on("line", (line) => {
  const m = line.match(/^live: sync (.+)$/);
  if (m) {
    const id = m[1].trim();
    const resolveSync = syncWaiters.get(id);
    if (resolveSync) {
      syncWaiters.delete(id);
      resolveSync();
    }
    return;
  }
  if (!line.startsWith("live: snapshot ")) {
    console.log(`  [renderer] ${line}`);
  }
});

let exited = false;
const exitPromise = new Promise<number | null>((resolveExit) => {
  proc.on("close", (code) => {
    exited = true;
    resolveExit(code);
  });
});

function send(obj: Record<string, unknown>) {
  if (exited) throw new Error("Renderer exited unexpectedly");
  proc.stdin.write(`${JSON.stringify(obj)}\n`);
}

function waitSync(id: string): Promise<void> {
  return new Promise((resolveWait, rejectWait) => {
    const timer = setTimeout(() => {
      syncWaiters.delete(id);
      rejectWait(new Error(`Timed out waiting for sync '${id}'`));
    }, 120_000);
    syncWaiters.set(id, () => {
      clearTimeout(timer);
      resolveWait();
    });
  });
}

async function runStep(opts: {
  n: number;
  sync: string;
  snapshot?: string;
}) {
  const p = waitSync(opts.sync);
  send({
    cmd: "frames",
    n: opts.n,
    sync: opts.sync,
    ...(opts.snapshot ? { snapshot: opts.snapshot } : {}),
  });
  await p;
}

const t0 = performance.now();
let simTime = 0;
let frameIdx = 0;

// Enter deterministic lockstep mode at 30 fps
send({ cmd: "lockstep", dt: DT });

for (const act of ACTS) {
  console.log(`\n▶ ${act.label}`);
  const sampleUs = smokeMode
    ? [0.0, 0.5, 1.0]
    : Array.from({ length: act.frames }, (_, i) => (act.frames > 1 ? i / (act.frames - 1) : 0));

  // Align train clock if requested
  if (act.trainStartSec !== undefined) {
    const offset = act.trainStartSec - (simTime + act.warmup * DT);
    send({ cmd: "event", type: "set_train_offset", payload: { offset } });
  }

  // Warm-up frames at the act's starting pose & mood so MetalFX temporal history settles cleanly
  const startMood = act.moodAt(0);
  send({
    cmd: "event",
    type: "set_camera",
    payload: { pos: act.pos0, target: act.target0, fov: act.fov },
  });
  send({ cmd: "event", type: "set_mood_blend", payload: startMood });
  send({ cmd: "reset" });
  await runStep({ n: act.warmup, sync: `${act.id}_warmup` });
  simTime += act.warmup * DT;

  for (let i = 0; i < sampleUs.length; i++) {
    const u = sampleUs[i];
    const camU = easeInOut(u);
    const pos = lerp3(act.pos0, act.pos1, camU);
    const target = lerp3(act.target0, act.target1, camU);
    const m = act.moodAt(u);

    send({ cmd: "event", type: "set_camera", payload: { pos, target, fov: act.fov } });
    send({ cmd: "event", type: "set_mood_blend", payload: m });

    if (smokeMode && i > 0) {
      // In smoke mode, jump mood by 50% so give 8 settle frames to see true converged look
      await runStep({ n: 8, sync: `${act.id}_settle_${i}` });
      simTime += 8 * DT;
    }

    frameIdx++;
    const fname = smokeMode
      ? `${act.id}_${String(i).padStart(2, "0")}_${m.from}-${m.to}_${Math.round(m.t * 100)}.png`
      : `frame_${String(frameIdx).padStart(4, "0")}.png`;
    const snapPath = join(framesDir, fname);
    await runStep({ n: 1, sync: `f_${frameIdx}`, snapshot: snapPath });
    simTime += DT;

    if (!smokeMode && (frameIdx % 30 === 0 || i === sampleUs.length - 1)) {
      const elapsed = (performance.now() - t0) / 1000;
      console.log(`  [${frameIdx}/540] ${act.id} u=${u.toFixed(2)} (${m.from}→${m.to} ${Math.round(m.t * 100)}%) · ${elapsed.toFixed(1)}s`);
    }
  }
}

send({ cmd: "quit" });
const exitCode = await exitPromise;
if (exitCode !== 0) {
  throw new Error(`Renderer exited with code ${exitCode}`);
}

// Parse frame-log stats (excluding warm-up & initial shader warm frames)
if (existsSync(frameLogPath)) {
  const lines = readFileSync(frameLogPath, "utf8").trim().split("\n").filter(Boolean);
  const gpus: number[] = [];
  const traces: number[] = [];
  let rebuilds = 0;
  let recon = "";
  let scale = 0;
  for (const line of lines) {
    try {
      const row = JSON.parse(line) as { gpu?: number; trace?: number; rebuild?: number; reconstruction?: string; scale?: number };
      if (typeof row.gpu === "number" && row.gpu > 0) gpus.push(row.gpu);
      if (typeof row.trace === "number" && row.trace > 0) traces.push(row.trace);
      if (typeof row.rebuild === "number" && row.rebuild > 0) rebuilds++;
      if (row.reconstruction) recon = row.reconstruction;
      if (typeof row.scale === "number") scale = row.scale;
    } catch {
      // ignore
    }
  }
  gpus.sort((a, b) => a - b);
  traces.sort((a, b) => a - b);
  const pct = (arr: number[], p: number) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] ?? 0;
  const wallSec = (performance.now() - t0) / 1000;
  console.log(`\n✓ Recorded ${frameIdx} frames in ${wallSec.toFixed(1)}s (${lines.length} total GPU frames)`);
  console.log(`  Reconstruction: ${recon} · scale=${scale.toFixed(2)} · rebuilds=${rebuilds}`);
  console.log(
    `  GPU ms: p50=${pct(gpus, 0.5).toFixed(2)} ms (${(1000 / Math.max(0.1, pct(gpus, 0.5))).toFixed(1)} FPS), ` +
    `p95=${pct(gpus, 0.95).toFixed(2)} ms · trace p50=${pct(traces, 0.5).toFixed(2)} ms`,
  );
}
