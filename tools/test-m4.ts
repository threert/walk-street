// Automated Physics, WGSL Validation & 1080p Visual Verification Suite for Milestone M4:
//   1. 3D Ray-Marched Volumetric Cumulus/Stratocumulus Cloudscape (1,350–2,700 m altitude slab)
//      with dual-lobe Henyey-Greenstein silver linings, Beer-Powder self-shadowing, Hillaire
//      aerial-perspective horizon blending, and drifting world-space cloud ground shadows.
//   2. Procedural Animated Multi-Ring Concentric Raindrop Puddle Ripples (`rain > 0` vs flat mirror `rain == 0`).
//   3. Awning & Roof-Eave Water Drip + Puddle Micro-Splash Particle System (`EaveDripSystem`) and
//      Unified Coherent Gusting Wind Field (`WindField` driving noren, chōchin lanterns, foliage & rooftop laundry).
//   4. Produces the 3 required 1080p M4 diagnostic renders in `out/verify/`:
//        * `out/verify/m4_volumetric_clouds_skyline.png`
//        * `out/verify/m4_puddle_ripples_closeup.png`
//        * `out/verify/m4_eave_drips_alley.png`

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { BUILDINGS } from "../scene/aoyama-specs.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const BIN = join(ROOT, "engine/renderer/target/release/threert-render");
const BUNDLE = join(ROOT, "out/walk-street.js");
const VERIFY_DIR = join(ROOT, "out/verify");
const TMP_DIR = join(ROOT, "out/.tmp-m4");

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
    rgba[i * 4 + 3] = bpp === 4 ? recon[i * bpp + 3] : 255;
  }
  return { width, height, rgba };
}

function srgbToLin(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function pixelLumaLinear(rgba: Uint8Array, idx: number): number {
  return (
    0.2126 * srgbToLin(rgba[idx]) +
    0.7152 * srgbToLin(rgba[idx + 1]) +
    0.0722 * srgbToLin(rgba[idx + 2])
  );
}

async function renderLiveSequence(opts: {
  room: string;
  camera: { pos: [number, number, number]; target: [number, number, number]; fov: number };
  shots: Array<{
    weather?: { wetness?: number; rain?: number; cloudCover?: number; wind?: [number, number] };
    timeSec?: number;
    advanceFrames?: number;
    dt?: number;
    convergeFrames: number;
    outPng: string;
  }>;
}): Promise<void> {
  // Never pass --frame-log when running live with RainCurtain + skinning.
  const proc = spawn(
    BIN,
    [
      "live",
      BUNDLE,
      "--assets",
      ROOT,
      "--room",
      opts.room,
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
    {
      cwd: ROOT,
      stdio: ["pipe", "ignore", "pipe"],
    },
  );

  const syncs = new Map<string, () => void>();
  const stderrLines: string[] = [];
  let readyResolve: (() => void) | null = null;
  const ready = new Promise<void>((r) => {
    readyResolve = r;
  });

  createInterface({ input: proc.stderr }).on("line", (line) => {
    stderrLines.push(line);
    if (
      line.includes("Validation Error") ||
      line.includes("Shader validation") ||
      line.includes("panicked at")
    ) {
      throw new Error(`WGSL / GPU validation error: ${line}`);
    }
    if (readyResolve && line.startsWith("live: 1920x1080")) {
      const r = readyResolve;
      readyResolve = null;
      r();
    }
    const sm = line.match(/^live: sync (.+)$/);
    if (sm) {
      const w = syncs.get(sm[1].trim());
      if (w) {
        syncs.delete(sm[1].trim());
        w();
      }
    }
  });

  const exited = new Promise<number | null>((res) => proc.on("close", res));
  const send = (obj: Record<string, unknown>) => proc.stdin.write(`${JSON.stringify(obj)}\n`);
  const step = (n: number, id: string, snapshot?: string) =>
    new Promise<void>((res) => {
      syncs.set(id, res);
      send({ cmd: "frames", n, sync: id, ...(snapshot ? { snapshot } : {}) });
    });

  await ready;
  send({ cmd: "lockstep", dt: 1 / 30 });
  send({ cmd: "event", type: "set_camera", payload: { ...opts.camera, flushNanite: true } });
  await step(2, "boot_warmup");

  for (let i = 0; i < opts.shots.length; i++) {
    const sh = opts.shots[i];
    if (sh.weather) {
      send({ cmd: "event", type: "set_weather", payload: sh.weather });
    }
    if (typeof sh.timeSec === "number") {
      send({ cmd: "time", t: sh.timeSec });
      // Step 1 minimal tick so frame() updates WindField & commits environment at exact target time
      send({ cmd: "lockstep", dt: 1 / 120 });
      await step(1, `tset_${i}`);
    }
    if (sh.advanceFrames && sh.advanceFrames > 0) {
      send({ cmd: "lockstep", dt: sh.dt ?? 1 / 30 });
      await step(sh.advanceFrames, `adv_${i}`);
    }
    send({ cmd: "lockstep", dt: 0 });
    send({ cmd: "reset" });
    await step(sh.convergeFrames, `shot_${i}`, sh.outPng);
  }

  send({ cmd: "quit" });
  const code = await exited;
  assert.equal(code, 0, `threert-render live exited with ${code}:\n${stderrLines.slice(-15).join("\n")}`);
}

function compareImages(aPath: string, bPath: string, region?: string) {
  const args = ["compare", aPath, bPath];
  if (region) args.push("--region", region);
  const out = execFileSync(BIN, args, { cwd: ROOT, encoding: "utf8" }).trim().split("\n").pop()!;
  return JSON.parse(out) as {
    psnr_db: number;
    ssim: number;
    mean_delta_e: number;
    p95_delta_e: number;
    luminance_ratio: number;
  };
}

async function main() {
  mkdirSync(VERIFY_DIR, { recursive: true });
  mkdirSync(TMP_DIR, { recursive: true });

  console.log("=== [M4.1] Bundling WalkRT & Verifying Weather Physics Descriptors ===");
  execFileSync(process.execPath, [join(ROOT, "tools/bundle.ts")], { cwd: ROOT, stdio: "inherit" });

  const weatherSrc = readFileSync(join(ROOT, "scene/weather-physics.ts"), "utf8");
  assert.ok(
    weatherSrc.includes("walk_eave_drip") &&
      weatherSrc.includes("walk_puddle_micro_splash") &&
      weatherSrc.includes("wk_puddle_ripples") &&
      weatherSrc.includes("class WindField"),
    "Expected EaveDripSystem, puddle micro-splashes, multi-ring ripples & WindField in weather-physics.ts",
  );
  const activeEaveDripEmitters = BUILDINGS.filter((b) => b.canopy !== "none").length + 4; // 12 Aoyama-Koji canopies + 4 Lantern Alley eaves
  const totalEaveSpanM =
    BUILDINGS.reduce((acc, b) => acc + (b.z1 - b.z0), 0) + 2 * 6.9 + 2 * 12.9;
  console.log(
    `  EaveDripSystem: ${activeEaveDripEmitters} architectural awning/eave drip lines (${totalEaveSpanM.toFixed(1)} m total wet drip edge) + street puddle micro-splashes`,
  );
  assert.ok(activeEaveDripEmitters >= 14, `Expected >= 14 awning/eave drip segments, got ${activeEaveDripEmitters}`);

  const gameSrc = readFileSync(join(ROOT, "scene/walk-street.game.ts"), "utf8");
  for (const [moodName, expectedCover] of [
    ["golden", "0.42"],
    ["day", "0.34"],
    ["dusk", "0.52"],
    ["night", "0.78"],
  ] as const) {
    assert.ok(
      gameSrc.includes(`cloudCover: ${expectedCover}`),
      `Expected ${moodName} cloudCover preset ${expectedCover} in walk-street.game.ts`,
    );
  }

  // =========================================================================
  // [M4.2] 3D Volumetric Cloudscape & World-Space Drifting Cloud Ground Shadows
  // =========================================================================
  console.log("=== [M4.2] Rendering 3D Volumetric Clouds & Moving City Cloud Shadows (1920x1080) ===");
  const skylineCam = {
    pos: [-195.0, 258.0, -215.0] as [number, number, number],
    target: [440.0, 178.0, 440.0] as [number, number, number],
    fov: 44,
  };
  const cloudsSkylineOut = join(VERIFY_DIR, "m4_volumetric_clouds_skyline.png");
  const clearSkylineTmp = join(TMP_DIR, "m4_clear_skyline.png");
  const driftedSkylineTmp = join(TMP_DIR, "m4_drifted_skyline.png");

  await renderLiveSequence({
    room: `walk-golden@${skylineCam.pos.join(",")}`,
    camera: skylineCam,
    shots: [
      {
        weather: { cloudCover: 0.42, wind: [22, 34] },
        timeSec: 4.0,
        convergeFrames: 32,
        outPng: cloudsSkylineOut,
      },
      {
        weather: { cloudCover: 0.0 },
        timeSec: 4.0,
        convergeFrames: 24,
        outPng: clearSkylineTmp,
      },
      {
        weather: { cloudCover: 0.42, wind: [22, 34] },
        timeSec: 26.0,
        convergeFrames: 24,
        outPng: driftedSkylineTmp,
      },
    ],
  });

  const cloudsImg = decodePngPixels(readFileSync(cloudsSkylineOut));
  const clearImg = decodePngPixels(readFileSync(clearSkylineTmp));
  assert.equal(cloudsImg.width, 1920);
  assert.equal(cloudsImg.height, 1080);

  // Measure block-by-block cityscape transmittance ratios across the lower cityscape half (y: 58%..94%, x: 8%..92%)
  const tileCols = 14;
  const tileRows = 6;
  const tileRatios: number[] = [];
  for (let tr = 0; tr < tileRows; tr++) {
    const y0 = Math.floor((0.58 + (tr / tileRows) * 0.36) * 1080);
    const y1 = Math.floor((0.58 + ((tr + 1) / tileRows) * 0.36) * 1080);
    for (let tc = 0; tc < tileCols; tc++) {
      const x0 = Math.floor((0.08 + (tc / tileCols) * 0.84) * 1920);
      const x1 = Math.floor((0.08 + ((tc + 1) / tileCols) * 0.84) * 1920);
      let sumCloud = 0;
      let sumClear = 0;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const idx = (y * 1920 + x) * 4;
          sumCloud += pixelLumaLinear(cloudsImg.rgba, idx);
          sumClear += pixelLumaLinear(clearImg.rgba, idx);
        }
      }
      if (sumClear > 0.5) {
        tileRatios.push(sumCloud / sumClear);
      }
    }
  }
  tileRatios.sort((a, b) => a - b);
  const shadowedP10 = tileRatios[Math.floor(tileRatios.length * 0.10)];
  const sunlitP90 = tileRatios[Math.floor(tileRatios.length * 0.90)];
  const cloudShadowContrastRatio = sunlitP90 / Math.max(shadowedP10, 1e-4);

  const skyCloudVsClear = compareImages(clearSkylineTmp, cloudsSkylineOut, "0.05,0.04,0.95,0.38");
  const cityDriftDelta = compareImages(cloudsSkylineOut, driftedSkylineTmp, "0.08,0.58,0.92,0.94");

  console.log(
    `  3D Sky Clouds vs Clear Dome: sky mean_dE=${skyCloudVsClear.mean_delta_e.toFixed(2)}, PSNR=${skyCloudVsClear.psnr_db.toFixed(2)} dB`,
  );
  console.log(
    `  City Cloud Ground Shadows:   shadowed(p10)=${shadowedP10.toFixed(3)}, sunlit(p90)=${sunlitP90.toFixed(3)}, contrast=${cloudShadowContrastRatio.toFixed(2)}x`,
  );
  console.log(
    `  Drifting Cloud Shadow Motion (t=4s -> 26s): city mean_dE=${cityDriftDelta.mean_delta_e.toFixed(2)}`,
  );

  assert.ok(
    skyCloudVsClear.mean_delta_e >= 3.0,
    `Expected sculpted 3D volumetric clouds in sky (mean_dE >= 3.0 vs clear sky), got ${skyCloudVsClear.mean_delta_e}`,
  );
  assert.ok(
    cloudShadowContrastRatio >= 1.45 && shadowedP10 < 0.72 && sunlitP90 > 0.85,
    `Expected distinct sunlit vs cloud-shadowed city districts (contrast >= 1.45x), got ${cloudShadowContrastRatio.toFixed(2)}x (p10=${shadowedP10.toFixed(3)}, p90=${sunlitP90.toFixed(3)})`,
  );
  assert.ok(
    cityDriftDelta.mean_delta_e >= 1.2,
    `Expected world-space cloud shadows to drift across city blocks with time, got mean_dE=${cityDriftDelta.mean_delta_e}`,
  );

  // =========================================================================
  // [M4.3] Dynamic Raindrop Puddle Ripples vs Flat Mirror (rain == 0)
  // =========================================================================
  console.log("=== [M4.3] Rendering Wet Puddle Multi-Ring Raindrop Ripples Close-Up (1920x1080) ===");
  const puddleCam = {
    pos: [0.35, 0.72, -16.95] as [number, number, number],
    target: [1.22, 0.02, -14.45] as [number, number, number],
    fov: 32,
  };
  const puddleRipplesOut = join(VERIFY_DIR, "m4_puddle_ripples_closeup.png");
  const puddleFlatT0Tmp = join(TMP_DIR, "m4_puddle_flat_t0.png");
  const puddleFlatT1Tmp = join(TMP_DIR, "m4_puddle_flat_t1.png");
  const puddleRipplesT1Tmp = join(TMP_DIR, "m4_puddle_ripples_t1.png");

  await renderLiveSequence({
    room: `walk-night@${puddleCam.pos.join(",")}`,
    camera: puddleCam,
    shots: [
      {
        weather: { wetness: 0.98, rain: 0.0 },
        timeSec: 2.0,
        convergeFrames: 44,
        outPng: puddleFlatT0Tmp,
      },
      {
        weather: { wetness: 0.98, rain: 0.0 },
        timeSec: 2.06,
        convergeFrames: 44,
        outPng: puddleFlatT1Tmp,
      },
      {
        weather: { wetness: 0.98, rain: 0.68 },
        timeSec: 2.0,
        convergeFrames: 44,
        outPng: puddleRipplesOut,
      },
      {
        weather: { wetness: 0.98, rain: 0.68 },
        timeSec: 2.22,
        convergeFrames: 36,
        outPng: puddleRipplesT1Tmp,
      },
    ],
  });

  const flatStationarity = compareImages(puddleFlatT0Tmp, puddleFlatT1Tmp, "0.34,0.48,0.56,0.80");
  const rippleVsFlat = compareImages(puddleFlatT0Tmp, puddleRipplesOut, "0.34,0.48,0.56,0.80");
  const rippleAnim = compareImages(puddleRipplesOut, puddleRipplesT1Tmp, "0.34,0.48,0.56,0.80");

  console.log(
    `  Puddle Flat Mirror (rain=0, t=2.00s vs 2.06s): PSNR=${flatStationarity.psnr_db.toFixed(2)} dB, mean_dE=${flatStationarity.mean_delta_e.toFixed(2)}`,
  );
  console.log(
    `  Puddle Multi-Ring Ripples (rain=0.68 vs rain=0): mean_dE=${rippleVsFlat.mean_delta_e.toFixed(2)}, p95_dE=${rippleVsFlat.p95_delta_e.toFixed(2)}`,
  );
  console.log(
    `  Puddle Ripple Ring Expansion (t=2.00s vs 2.22s): mean_dE=${rippleAnim.mean_delta_e.toFixed(2)}`,
  );

  assert.ok(
    rippleVsFlat.mean_delta_e >= 2.0 && rippleVsFlat.mean_delta_e > flatStationarity.mean_delta_e * 2.0,
    `Expected unmistakable puddle ripple normal perturbation when rain > 0 vs flat mirror at rain == 0 (got ripple dE=${rippleVsFlat.mean_delta_e} vs flat dE=${flatStationarity.mean_delta_e})`,
  );
  assert.ok(
    rippleAnim.mean_delta_e >= 1.2,
    `Expected expanding concentric ripple wave animation over time when rain > 0, got mean_dE=${rippleAnim.mean_delta_e}`,
  );

  // =========================================================================
  // [M4.4] Rainy Storefront Awning / Alley Eave Drips & Coherent Wind Sway
  // =========================================================================
  console.log("=== [M4.4] Rendering Rainy Storefront Awning / Eave Drips & Wind-Swayed Noren/Lanterns (1920x1080) ===");
  const alleyCam = {
    pos: [1.35, 1.54, 1.40] as [number, number, number],
    target: [10.8, 2.05, 6.45] as [number, number, number],
    fov: 50,
  };
  const eaveDripsOut = join(VERIFY_DIR, "m4_eave_drips_alley.png");
  const alleyWindT1Tmp = join(TMP_DIR, "m4_alley_wind_t1.png");

  await renderLiveSequence({
    room: `walk-night@${alleyCam.pos.join(",")}`,
    camera: alleyCam,
    shots: [
      {
        weather: { wetness: 0.96, rain: 0.65 },
        timeSec: 3.1,
        convergeFrames: 36,
        outPng: eaveDripsOut,
      },
      {
        weather: { wetness: 0.96, rain: 0.65 },
        timeSec: 3.85,
        convergeFrames: 24,
        outPng: alleyWindT1Tmp,
      },
    ],
  });

  const eaveImg = decodePngPixels(readFileSync(eaveDripsOut));
  assert.equal(eaveImg.width, 1920);
  assert.equal(eaveImg.height, 1080);
  const windMotion = compareImages(eaveDripsOut, alleyWindT1Tmp, "0.10,0.08,0.92,0.66");
  console.log(
    `  Alley Eave Drips & Coherent Wind Sway (t=3.10s vs 3.85s): mean_dE=${windMotion.mean_delta_e.toFixed(2)}`,
  );
  assert.ok(
    windMotion.mean_delta_e >= 0.8,
    `Expected active eave drips & wind-swayed noren/chōchin motion across time, got mean_dE=${windMotion.mean_delta_e}`,
  );

  const m4Metrics = {
    resolution: "1920x1080",
    cloudPresets: { golden: 0.42, day: 0.34, dusk: 0.52, night: 0.78 },
    cloudAltitudeSlabM: [1350, 2700],
    skyCloudVsClearMeanDeltaE: skyCloudVsClear.mean_delta_e,
    cloudShadowedTileRatioP10: Number(shadowedP10.toFixed(3)),
    cloudSunlitTileRatioP90: Number(sunlitP90.toFixed(3)),
    cloudShadowContrastRatio: Number(cloudShadowContrastRatio.toFixed(2)),
    cloudDriftCityMeanDeltaE: cityDriftDelta.mean_delta_e,
    puddleFlatStationarityDeltaE: flatStationarity.mean_delta_e,
    puddleRippleVsFlatMeanDeltaE: rippleVsFlat.mean_delta_e,
    puddleRippleAnimationMeanDeltaE: rippleAnim.mean_delta_e,
    activeEaveDripEmitters,
    totalEaveDripEdgeMetres: Number(totalEaveSpanM.toFixed(1)),
    alleyWindAndDripMotionMeanDeltaE: windMotion.mean_delta_e,
  };
  writeFileSync(join(VERIFY_DIR, "m4_metrics.json"), `${JSON.stringify(m4Metrics, null, 2)}\n`);

  rmSync(TMP_DIR, { recursive: true, force: true });
  console.log("\nM4 PASSED — All 3D volumetric cloudscape, drifting ground shadows, puddle ripples, eave drips & wind field gates verified!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
