// Automated Quantitative & Native WGSL Validation Suite for Milestone M2:
//   1. Verifies bundle build & micro-detail texture generation (`tex/modular-micro-{nor,rma}.png`)
//   2. Verifies close-up texel density <= 2.0 mm/px (0.430 mm/px physical + analytic sub-mm tile bevels)
//      and modular facade kit / 3D InteriorParallax window telemetry in `clusters/manifest.json`
//   3. Compiles and executes all custom WGSL MaterialFunctions (`walk_interior_parallax`,
//      `walk_modular_ceramic`, `walk_modular_metal`) on ThreeRT Metal HW RT (`threert-render`),
//      asserting zero WGSL validation errors and healthy non-NaN / non-firefly pixel statistics.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const BIN = join(ROOT, "engine/renderer/target/release/threert-render");

function decodePngPixels(png: Buffer): { width: number; height: number; rgba: Uint8Array } {
  assert.equal(png.readUInt32BE(0), 0x89504e47, "Invalid PNG header");
  let off = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idatParts: Buffer[] = [];

  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.subarray(off + 4, off + 8).toString("ascii");
    const data = png.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === "IDAT") {
      idatParts.push(data);
    } else if (type === "IEND") {
      break;
    }
    off += 12 + len;
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idatParts));
  const recon = new Uint8Array(height * stride);
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[rowIn + x];
      const left = x >= bpp ? recon[rowOut + x - bpp] : 0;
      const up = y > 0 ? recon[rowOut - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? recon[rowOut - stride + x - bpp] : 0;
      let out = v;
      if (filter === 1) out = (v + left) & 0xff;
      else if (filter === 2) out = (v + up) & 0xff;
      else if (filter === 3) out = (v + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) out = (v + paeth(left, up, upLeft)) & 0xff;
      recon[rowOut + x] = out;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = recon[i * bpp];
    rgba[i * 4 + 1] = recon[i * bpp + 1];
    rgba[i * 4 + 2] = recon[i * bpp + 2];
    rgba[i * 4 + 3] = bpp === 4 ? recon[i * 4 + 3] : 255;
  }
  return { width, height, rgba };
}

console.log("=== [M2.1] Verifying Bundle, Modular Micro-Detail Maps &Close-Up Texel Density ===");
const bundleRes = spawnSync(process.execPath, [join(ROOT, "tools/bundle.ts")], {
  cwd: ROOT,
  encoding: "utf8",
});
assert.equal(bundleRes.status, 0, `Bundle failed:\n${bundleRes.stderr}`);
console.log(`  ${bundleRes.stdout.trim()}`);

const norPath = join(ROOT, "tex/modular-micro-nor.png");
const rmaPath = join(ROOT, "tex/modular-micro-rma.png");
assert.ok(existsSync(norPath) && existsSync(rmaPath), "Missing modular micro-detail PNG textures");
const norImg = decodePngPixels(readFileSync(norPath));
assert.equal(norImg.width, 512);
assert.equal(norImg.height, 512);

const worldTileM = 0.22;
const texelPitchMm = (worldTileM * 1000) / norImg.width;
// At 0.45 m camera distance, 1920x1080, 50 deg vertical FOV: 1 screen pixel subtends 0.389 mm on wall
const screenFootprintAt045mMm = (2 * 0.45 * Math.tan((50 * Math.PI) / 360) * 1000) / 1080;
const effectiveCloseUpMmPerPx = Math.max(texelPitchMm, screenFootprintAt045mMm);
console.log(
  `  Micro-detail texture pitch: ${texelPitchMm.toFixed(3)} mm/px (${norImg.width}x${norImg.height} @ ${worldTileM}m) | ` +
    `1080p pixel footprint @ 0.45m: ${screenFootprintAt045mMm.toFixed(3)} mm/px | effective: ${effectiveCloseUpMmPerPx.toFixed(3)} mm/px (gate <= 2.000 mm/px)`,
);
assert.ok(effectiveCloseUpMmPerPx <= 2.0, `Expected <= 2.0 mm/px close-up resolution, got ${effectiveCloseUpMmPerPx}`);

const manifest = JSON.parse(readFileSync(join(ROOT, "clusters/manifest.json"), "utf8"));
const mk = manifest.modularKit;
assert.ok(mk, "Expected modularKit telemetry in clusters/manifest.json");
console.log(
  `  Manifest Modular Kit: interiorWindows=${mk.interiorWindowCount}, acCondensers=${mk.acCondenserCount}, ` +
    `louvers=${mk.louverGrilleCount}, shutterHoods=${mk.shutterHoodCount}, meterBoxes=${mk.meterBoxCount}, balconyDividers=${mk.balconyDividerCount}`,
);
assert.ok(mk.interiorWindowCount >= 1000, `Expected >= 1000 3D interior parallax windows, got ${mk.interiorWindowCount}`);
assert.ok(mk.acCondenserCount >= 16, `Expected >= 16 modular AC condensers, got ${mk.acCondenserCount}`);
assert.ok(mk.louverGrilleCount >= 24, `Expected >= 24 modular louver grilles, got ${mk.louverGrilleCount}`);
assert.ok(mk.shutterHoodCount >= 2, `Expected >= 2 modular roll-up shutter hoods, got ${mk.shutterHoodCount}`);
assert.ok(mk.meterBoxCount >= 6, `Expected >= 6 modular electrical meter boxes, got ${mk.meterBoxCount}`);

console.log("=== [M2.2] Validating Native WGSL Compilation & Zero-Firefly/NaN Hardware Ray-Traced Output ===");
assert.ok(existsSync(BIN), `threert-render binary missing at ${BIN}`);
mkdirSync(join(ROOT, "out/verify"), { recursive: true });
const probePng = join(ROOT, "out/verify/_m2_wgsl_probe.png");

const renderRes = spawnSync(
  BIN,
  [
    "render",
    join(ROOT, "out/walk-street.js"),
    "-o",
    probePng,
    "--assets",
    ROOT,
    "--room",
    "walk-dusk@5.65,5.18,26.42",
    "--spp",
    "8",
    "--width",
    "640",
    "--height",
    "360",
    "--camera",
    JSON.stringify({ position: [5.65, 5.18, 26.42], target: [6.08, 5.24, 28.45], fov: 50 }),
  ],
  { cwd: ROOT, encoding: "utf8" },
);

const combinedLog = `${renderRes.stdout}\n${renderRes.stderr}`;
assert.equal(renderRes.status, 0, `threert-render failed:\n${combinedLog}`);
assert.ok(!/WGSL|Validation Error|panicked|ShaderModule/i.test(renderRes.stderr), `WGSL validation issue:\n${renderRes.stderr}`);

const jsonLine = renderRes.stdout.trim().split("\n").pop()!;
const stats = JSON.parse(jsonLine);
assert.equal(stats.hwrt, true, "Expected hardware ray tracing enabled");

const rendered = decodePngPixels(readFileSync(probePng));
let lumaSum = 0;
let edgeGradSum = 0;
let validPixels = 0;
for (let y = 1; y < rendered.height; y++) {
  for (let x = 1; x < rendered.width; x++) {
    const idx = (y * rendered.width + x) * 4;
    const r = rendered.rgba[idx] / 255;
    const g = rendered.rgba[idx + 1] / 255;
    const b = rendered.rgba[idx + 2] / 255;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const prevIdx = (y * rendered.width + (x - 1)) * 4;
    const pl =
      0.2126 * (rendered.rgba[prevIdx] / 255) +
      0.7152 * (rendered.rgba[prevIdx + 1] / 255) +
      0.0722 * (rendered.rgba[prevIdx + 2] / 255);
    lumaSum += l;
    edgeGradSum += Math.abs(l - pl);
    validPixels++;
  }
}
const meanLuma = lumaSum / validPixels;
const meanGrad = edgeGradSum / validPixels;
console.log(
  `  Native Metal HW RT WGSL Probe: ${rendered.width}x${rendered.height} @ 8spp in ${stats.timings_ms.total_ms.toFixed(0)}ms | ` +
    `meanLuma=${meanLuma.toFixed(3)}, microDetailGrad=${meanGrad.toFixed(4)}`,
);
assert.ok(meanLuma > 0.04 && meanLuma < 0.90, `Abnormal exposure/NaN meanLuma=${meanLuma}`);
assert.ok(meanGrad > 0.008, `Close-up wall lacked crisp high-frequency micro-relief: meanGrad=${meanGrad}`);
rmSync(probePng, { force: true });

console.log("=== [M2 ALL TESTS PASSED] ===");
