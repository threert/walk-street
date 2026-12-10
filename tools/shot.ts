// Renders offline path-traced stills of walk-street using ThreeRT's native release renderer.
// Usage: node tools/shot.ts <out.png> <mood> <x,y,z> <tx,ty,tz> [fov] [spp] [width] [height]
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { bundleGame } from "../engine/tools/bundle-game.ts";

const root = resolve(import.meta.dirname, "..");

function findRendererBinary(): string {
  const candidates = [
    process.env.THREERT_RENDER,
    join(root, "engine/renderer/target/release/threert-render"),
    resolve(root, "../wt/ThreeRT-three-path/renderer/target/release/threert-render"),
    resolve(root, "../ThreeRT/renderer/target/release/threert-render"),
  ].filter((p): p is string => Boolean(p));
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error(
    `threert-render binary not found. Build it with:\n  cd engine/renderer && cargo build --release\nChecked:\n  ${candidates.join("\n  ")}`,
  );
}

const bin = findRendererBinary();
const [
  out = "out/hero.png",
  mood = "golden",
  pos = "0,1.65,-30",
  target = "0,3.2,10",
  fov = "48",
  spp = "128",
  w = "1280",
  h = "720",
] = process.argv.slice(2);

const bundle = join(root, "out/walk-street.js");
await bundleGame(join(root, "scene/walk-street.game.ts"), bundle);

const p = pos.split(",").map(Number);
const t = target.split(",").map(Number);
const outPath = resolve(root, out);
const res = execFileSync(
  bin,
  [
    "render",
    bundle,
    "-o",
    outPath,
    "--assets",
    root,
    "--room",
    `walk-${mood}`,
    "--spp",
    spp,
    "--width",
    w,
    "--height",
    h,
    "--camera",
    JSON.stringify({ position: p, target: t, fov: Number(fov) }),
  ],
  { stdio: ["ignore", "pipe", "inherit"] },
)
  .toString()
  .trim()
  .split("\n")
  .pop()!;

console.log(`${out}: ${res}`);
