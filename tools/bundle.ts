// Compiles the out-of-core Nanite Cluster-DAG (`clusters/manifest.json` + `clusters/pages.bin`)
// and bundles walk-street into a self-contained script for ThreeRT's native renderer.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { bundleGame } from "../engine/tools/bundle-game.ts";

const require = createRequire(import.meta.url);
const esbuild = require("../engine/node_modules/esbuild");

const root = resolve(import.meta.dirname, "..");
const forceBake = process.argv.includes("--bake") || !existsSync(join(root, "clusters/manifest.json")) || !existsSync(join(root, "clusters/pages.bin"));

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
