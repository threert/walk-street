// Bundles walk-street into a self-contained script for ThreeRT's native renderer.
import { join, resolve } from "node:path";
import { bundleGame } from "../engine/tools/bundle-game.ts";

const root = resolve(import.meta.dirname, "..");
const src = join(root, "scene/walk-street.game.ts");
const out = join(root, "out/walk-street.js");
const r = await bundleGame(src, out);
console.log(`Bundled ${out}: ${(r.bytes / 1024).toFixed(0)} KiB in ${r.ms.toFixed(0)} ms`);
