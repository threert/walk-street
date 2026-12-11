// Compiles the out-of-core Nanite Cluster-DAG (`clusters/manifest.json` + `clusters/pages.bin`),
// the 58.98 km² 2D World Partition & Auto-HLOD pages (`clusters/world-partition.json` + `clusters/world-partition.bin`),
// and bundles walk-street into a self-contained script for ThreeRT's native renderer.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { bundleGame } from "../engine/tools/bundle-game.ts";
import { bakeCrowdAndVehiclesToDisk } from "./bake-crowd-poses.ts";
import { bakeWorldPartitionToDisk } from "./bake-world-partition.ts";
import { bakeModularMicroTextures } from "./gen-modular-kit.ts";

const require = createRequire(import.meta.url);
const esbuild = require("../engine/node_modules/esbuild");

const root = resolve(import.meta.dirname, "..");
if (!existsSync(join(root, "tex/modular-micro-nor.png")) || !existsSync(join(root, "tex/modular-micro-rma.png"))) {
  bakeModularMicroTextures(root);
}
if (
  process.argv.includes("--bake") ||
  process.argv.includes("--bake-crowd") ||
  !existsSync(join(root, "clusters/crowd-poses.json")) ||
  !existsSync(join(root, "clusters/crowd-poses.bin")) ||
  !existsSync(join(root, "clusters/vehicle-parts.json")) ||
  !existsSync(join(root, "clusters/vehicle-parts.bin"))
) {
  bakeCrowdAndVehiclesToDisk(root);
}
if (
  process.argv.includes("--bake") ||
  process.argv.includes("--bake-wp") ||
  !existsSync(join(root, "clusters/world-partition.json")) ||
  !existsSync(join(root, "clusters/world-partition.bin"))
) {
  bakeWorldPartitionToDisk(root);
}
const forceBake =
  process.argv.includes("--bake") ||
  !existsSync(join(root, "clusters/manifest.json")) ||
  !existsSync(join(root, "clusters/pages.bin")) ||
  !existsSync(join(root, "clusters/tex/jp_apt_cream_5f_diff.jpg"));

if (forceBake) {
  const bakerOut = join(root, "out/bake-nanite.mjs");
  mkdirSync(join(root, "out"), { recursive: true });
  const built = await esbuild.build({
    entryPoints: [join(root, "tools/bake-nanite.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    nodePaths: [join(root, "engine/node_modules")],
    write: false,
    logLevel: "warning",
  });
  writeFileSync(bakerOut, built.outputFiles[0].text);
  execFileSync(process.execPath, [bakerOut], { cwd: root, stdio: "inherit" });
}

const src = join(root, "scene/walk-street.game.ts");
const out = join(root, "out/walk-street.js");
const r = await bundleGame(src, out);
console.log(`Bundled ${out}: ${(r.bytes / 1024).toFixed(0)} KiB in ${r.ms.toFixed(0)} ms`);
