// WalkRT v4 Photoreal Daylight & Environmental-Coupling Material Library:
// - Backlit alpha-cutout botanical foliage shader (tex/leaf-cluster.png + sunlit subsurface scatter)
// - Fresnel sky-reflecting + curtain/blind-backed 3D upper window glass (zero translucent pass cost!)
// - Woven draped canvas awning shader with warm sunlit translucency
// - Coarse weathered asphalt with organic branching tar cracks, wheel tracks, utility patches & worn embedded paint
// - Fine rectangular Japanese brick sidewalk pavers with gutter moss/leaf litter & fixture contact AO
// - Muted realistic Japanese ochre tactile paving (30cm modular tiles, 4 raised guide bars & Braille domes)
import {
  Color,
  DataTexture,
  MaterialFunction,
  MeshStandardMaterial,
  SurfaceMaterial,
  Texture,
  facadeWindows,
  type FacadeWindows,
} from "@threert/scene";
import { InteriorParallaxMaterial } from "./interior-parallax.ts";
import { createModularFacadeMaterials, type ModularFacadeMaterials } from "./modular-facades.ts";
import { WK_PUDDLE_RIPPLES_WGSL } from "./weather-physics.ts";

const texCache = new Map<string, Texture>();
const px = (r: number, g: number, b: number) => new Uint8Array([r, g, b, 255]);
const WHITE = new DataTexture(1, 1, px(255, 255, 255), "linear");
const FLAT = new DataTexture(1, 1, px(128, 128, 255), "linear");

function phTex(id: string, kind: "diff" | "nor_gl" | "rough", res: "1k" | "2k" = "1k"): Texture {
  const uri = `assets/polyhaven/tex/${id}/${id}_${kind}_${res}.jpg`;
  let t = texCache.get(uri);
  if (!t) {
    t = new Texture(uri, kind === "diff" ? "srgb" : "linear");
    texCache.set(uri, t);
  }
  return t;
}

function phSet(id: string, res: "1k" | "2k" = "1k") {
  return {
    map: phTex(id, "diff", res),
    normalMap: phTex(id, "nor_gl", res),
    roughnessMap: phTex(id, "rough", res),
  };
}

// ---------------------------------------------------------------- shared WGSL noise & weathering helpers
const WALK_NOISE = `
fn wk_hash(x: i32, y: i32, z: i32) -> f32 {
    let v = (bitcast<u32>(x) * 73856093u) ^ (bitcast<u32>(y) * 19349663u) ^ (bitcast<u32>(z) * 83492791u);
    let s = v * 747796405u + 2891336453u;
    let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
    return f32(((w >> 22u) ^ w) >> 8u) * (1.0 / 16777216.0);
}
fn wk_vnoise(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = p - i;
    let u = f * f * (3.0 - 2.0 * f);
    let x = i32(i.x);
    let y = i32(i.y);
    return mix(
        mix(wk_hash(x, y, 0), wk_hash(x + 1, y, 0), u.x),
        mix(wk_hash(x, y + 1, 0), wk_hash(x + 1, y + 1, 0), u.x),
        u.y
    );
}
fn wk_fbm(p: vec2<f32>) -> f32 {
    var a = 0.5;
    var q = p;
    var s = 0.0;
    for (var o = 0; o < 4; o++) {
        s += a * wk_vnoise(q);
        q = mat2x2<f32>(1.6, 1.2, -1.2, 1.6) * q + vec2<f32>(17.1, 9.3);
        a *= 0.5;
    }
    return s / 0.9375;
}
fn wk_fbm2(p: vec2<f32>) -> f32 {
    let q = mat2x2<f32>(1.6, 1.2, -1.2, 1.6) * p + vec2<f32>(17.1, 9.3);
    return (0.6667 * wk_vnoise(p) + 0.3333 * wk_vnoise(q));
}
fn wk_stain(p: vec2<f32>, c: vec2<f32>, rad: f32, n: f32) -> f32 {
    let d = length(p - c) / rad;
    return 1.0 - smoothstep(0.45, 1.0 + (n - 0.5) * 0.35, d);
}
` + WK_PUDDLE_RIPPLES_WGSL;

// ---------------------------------------------------------------- 1. Coupled Asphalt (organic cracks, coarse grain, worn paint, trench seams, manhole collar)
const WALK_ASPHALT = new MaterialFunction("walk_asphalt", {
  params: { Scale: 3.0, PuddleAmount: 0.58, PuddleScale: 3.6, Tint: [0.38, 0.39, 0.42, 1] },
  textures: ["Map", "RoughMap", "NormMap"],
  helpers: WALK_NOISE,
  code: `
    let p = i.wp;
    let ng = i.ng;
    let k = 1.0 / $Scale;
    let uv = p.xz * k;
    var col = msample_color(m, i, $Map, uv, k).rgb * $Tint.rgb;
    var rough = msample(m, i, $RoughMap, uv, k).g * 0.96;
    if (!i.near) {
        let wet = clamp(i.wetness, 0.0, 1.0);
        col *= mix(1.0, 0.56, wet);
        rough = mix(rough, min(rough, 0.34), wet);
        o.base = col;
        o.roughness = rough;
        o.metallic = 0.0;
        o.specular = 0.5;
        return o;
    }
    var n = o.normal;
    if (i.near) {
        let tn = msample(m, i, $NormMap, uv, k).xyz * 2.0 - 1.0;
        let pn = vec3<f32>(tn.x, tn.z, -tn.y);
        if (dot(pn, pn) > 1e-8 && dot(pn, ng) > 0.0) { n = normalize(pn); }
    }

    let fLow = wk_vnoise(p.xz * 0.42);
    let fMid = wk_vnoise(p.xz * 2.2 + vec2<f32>(7.1, 3.4));
    let fHi  = wk_vnoise(p.xz * 10.5);
    // Fine Japanese coarse aggregate mineral grain
    let fGrit = wk_vnoise(p.xz * 34.0);
    col *= 0.88 + 0.24 * fGrit;

    // 0. Organic meandering tarred asphalt hairline cracks (fast single-warp ridge noise)
    let cWarp = vec2<f32>(fLow - 0.5, fMid - 0.5) * 0.85;
    let cr1 = abs(wk_vnoise(p.xz * 0.65 + cWarp) - 0.5);
    let crack = (1.0 - smoothstep(0.0, 0.011, cr1)) * smoothstep(0.32, 0.65, fLow);
    col = mix(col, vec3<f32>(0.025, 0.026, 0.029), crack * 0.72);
    rough = mix(rough, 0.24, crack * 0.55);

    // 1. Utility trench asphalt repair patches with poured bitumen tar seams
    let patch1 = max(abs(p.x + 0.75) - 0.95, abs(p.z + 13.4) - 2.9);
    let patch2 = max(abs(p.x - 0.85) - 0.88, abs(p.z - 14.2) - 3.1);
    let patchD = min(patch1, patch2);
    if (patchD < 0.04) {
        let seam = 1.0 - smoothstep(0.0, 0.028, abs(patchD));
        let inside = 1.0 - smoothstep(-0.02, 0.01, patchD);
        col = mix(col, col * vec3<f32>(0.84, 0.85, 0.87), inside * 0.58);
        rough = mix(rough, rough * 0.92, inside * 0.45);
        col = mix(col, vec3<f32>(0.022, 0.023, 0.026), seam * 0.82);
        rough = mix(rough, 0.16, seam * 0.8);
    }

    // 2. Embedded manhole repair collar (around (0.82, -18.5) and (-0.88, 16.0))
    let dm1 = length(p.xz - vec2<f32>(0.82, -18.5));
    let dm2 = length(p.xz - vec2<f32>(-0.88, 16.0));
    let dm = min(dm1, dm2);
    if (dm < 0.95) {
        let collar = smoothstep(0.39, 0.43, dm) * (1.0 - smoothstep(0.54, 0.60, dm));
        let tarRing = 1.0 - smoothstep(0.0, 0.024, abs(dm - 0.57 + (fHi - 0.5) * 0.015));
        let innerAO = 1.0 - smoothstep(0.40, 0.49, dm);
        let grimeHalo = (1.0 - smoothstep(0.45, 0.92, dm)) * (0.55 + 0.45 * fMid);
        col = mix(col, vec3<f32>(0.21, 0.21, 0.20) * (0.86 + 0.28 * fHi), collar * 0.72);
        rough = mix(rough, 0.88, collar * 0.6);
        col = mix(col, vec3<f32>(0.02, 0.02, 0.022), tarRing * 0.85);
        rough = mix(rough, 0.16, tarRing * 0.8);
        col *= 1.0 - 0.36 * innerAO - 0.16 * grimeHalo;
    }

    // 3. Wheel-track wear & gutter runoff silt + scooter curb oil patch
    let track = exp(-pow((abs(p.x) - 1.15) / 0.46, 2.0));
    col *= 1.0 - 0.09 * track;
    rough *= 1.0 - 0.14 * track;

    let edgeSilt = smoothstep(1.75, 2.38, abs(p.x));
    col = mix(col, col * vec3<f32>(0.74, 0.72, 0.68), edgeSilt * (0.55 + 0.45 * fMid));
    rough = mix(rough, 0.96, edgeSilt * 0.35);

    let oil = wk_stain(p.xz, vec2<f32>(2.08, -8.8), 0.72, fMid);
    col *= 1.0 - 0.30 * oil;
    rough = mix(rough, 0.20, oil * 0.55);

    // 4. EMBEDDED WORN ROAD PAINT (soft sun-faded off-white with coarse aggregate chipping through!)
    var paint = 0.0;
    // Three Aoyama-Koji zebra crosswalks (South z=-25.5, Central z=0.0, North z=+25.2) + North T-Junction leg (z=+39.0)
    let dz0 = abs(p.z);
    let dzN = abs(p.z - 25.2);
    let dzS = abs(p.z + 25.5);
    let dzT = abs(p.z - 39.0);
    let dzCross = min(min(dz0, dzN), min(dzS, dzT));
    if (dzCross < 1.85 && abs(p.x) < 2.15) {
        let gx = abs(p.x - round(p.x / 0.92) * 0.92);
        let bar = (1.0 - smoothstep(0.20, 0.24, gx)) * (1.0 - smoothstep(1.76, 1.84, dzCross));
        paint = max(paint, bar);
    }
    // White stop lines for northbound lane (x in [-2.18, -0.14]) & southbound lane (x in [0.14, 2.18])
    let nbLane = p.x > -2.18 && p.x < -0.14;
    let sbLane = p.x > 0.14 && p.x < 2.18;
    if (nbLane && ((p.z > -4.05 && p.z < -3.72) || (p.z > 21.30 && p.z < 21.65) || (p.z > -29.40 && p.z < -29.05) || (p.z > 35.40 && p.z < 35.75))) { paint = 1.0; }
    if (sbLane && ((p.z > 3.72 && p.z < 4.05) || (p.z > 28.75 && p.z < 29.10) || (p.z > -21.95 && p.z < -21.60))) { paint = 1.0; }

    // North T-Junction East-West Avenue (z in [41.0, 48.8], center z = 44.9) & South Cross-Avenue (center z = -44.9)
    for (var av = -1; av <= 1; av += 2) {
        let zc = f32(av) * 44.9;
        let dzA = p.z - zc;
        if (abs(dzA) < 3.7) {
            let dxCross = min(abs(p.x + 5.0), abs(p.x - 5.0));
            if (dxCross < 1.65 && abs(dzA) < 3.25) {
                let gz = abs(dzA - round(dzA / 0.92) * 0.92);
                let barA = (1.0 - smoothstep(0.20, 0.24, gz)) * (1.0 - smoothstep(1.55, 1.65, dxCross));
                paint = max(paint, barA);
            }
            if (dzA > 0.15 && dzA < 3.25 && p.x > -8.15 && p.x < -7.80) { paint = 1.0; }
            if (dzA < -0.15 && dzA > -3.25 && p.x > 7.80 && p.x < 8.15) { paint = 1.0; }
            if (abs(dzA) < 0.065 && abs(p.x) > 8.6 && fract((p.x + 48.0) / 5.0) < 0.45) { paint = max(paint, 0.90); }
        }
    }

    if (dzCross > 2.25 && abs(p.z) < 40.6) {
        let onLeftEdge = abs(p.x + 2.16) < 0.062;
        let onRightEdge = abs(p.x - 2.16) < 0.062 && !(p.z > 3.4 && p.z < 10.2);
        if (onLeftEdge || onRightEdge) { paint = max(paint, 0.92); }
    }
    if (abs(p.x) < 0.060 && dz0 > 4.5 && dzN > 4.3 && dzS > 4.3 && abs(p.z) < 35.0) {
        let dash = fract((p.z + 44.0) / 5.0);
        if (dash < 0.45) { paint = max(paint, 0.90); }
    }
    if (paint > 0.01 && dm > 0.60) {
        let wear = clamp(0.24 + 0.36 * track + 0.28 * (1.0 - fHi) + 0.22 * (1.0 - fMid), 0.0, 0.86);
        let pMask = paint * (1.0 - smoothstep(0.38, 0.82, wear));
        let paintCol = vec3<f32>(0.68, 0.67, 0.63) * (0.86 + 0.16 * fGrit);
        col = mix(col, paintCol, pMask * 0.86);
        rough = mix(rough, 0.60, pMask * 0.65);
    }

    col *= 1.0 - 0.18 * fLow;

    // 5. Physical wetness + rut/gutter-biased feathered puddles + rain micro-ripples
    let wet = clamp(i.wetness, 0.0, 1.0);
    if (wet > 0.0) {
        var pud = 0.0;
        if (ng.y > 0.6 && i.near) {
            let hgt = wk_fbm(p.xz / $PuddleScale) + 0.24 * (dot(col, vec3<f32>(0.2126, 0.7152, 0.0722)) - 0.1) - 0.22 * track - 0.18 * edgeSilt;
            let level = 0.24 + 0.20 * $PuddleAmount * wet;
            pud = (1.0 - smoothstep(level - 0.11, level + 0.09, hgt)) * wet;
        }
        let damp = max(wet * 0.85, pud);
        col *= mix(1.0, 0.56, damp);
        // Porous damp Japanese asphalt keeps natural satin micro-roughness (0.32..0.44), never plastic wrap
        rough = mix(rough, clamp(rough * 0.44, 0.30, 0.46), wet);
        n = normalize(mix(n, ng, 0.32 * wet));
        // Standing water films settle to a crisp flat mirror at rain == 0 and carry multi-ring concentric splash ripples in rain
        let waterRough = 0.018 + 0.022 * clamp(i.rain, 0.0, 1.0);
        rough = mix(rough, waterRough, pud * 0.95);
        col = mix(col, col * 0.78, pud);
        n = normalize(mix(n, ng, pud * 0.94));
        if (i.rain > 0.002 && pud > 0.06 && ng.y > 0.6 && i.near) {
            let g = wk_puddle_ripples(p.xz, i.time, i.rain, pud);
            n = normalize(n - vec3<f32>(g.x, 0.0, g.y));
            if (i.rain > 0.01 && pud > 0.12) {
                o.animated = true;
            }
        }
    }

    o.base = col;
    o.roughness = rough;
    o.metallic = 0.0;
    o.specular = 0.5;
    o.normal = n;
  `,
});


// ---------------------------------------------------------------- 2. Coupled Sidewalk Fine Brick Pavers (wall-foot moss/AO, curb grit, fixture stains)
const WALK_SIDEWALK = new MaterialFunction("walk_sidewalk", {
  params: { Scale: 1.15, PuddleAmount: 0.28, PuddleScale: 2.8, Tint: [0.84, 0.78, 0.73, 1] },
  textures: ["Map", "RoughMap", "NormMap"],
  helpers: WALK_NOISE,
  code: `
    let p = i.wp;
    let ng = i.ng;
    let k = 1.0 / $Scale;
    let uv = p.xz * k;
    var col = msample_color(m, i, $Map, uv, k).rgb * $Tint.rgb;
    var rough = msample(m, i, $RoughMap, uv, k).g * 0.94;
    if (!i.near) {
        let wet = clamp(0.85 * i.wetness, 0.0, 1.0);
        col *= mix(1.0, 0.60, wet);
        rough = mix(rough, min(rough, 0.38), wet);
        o.base = col;
        o.roughness = rough;
        o.metallic = 0.0;
        o.specular = 0.5;
        return o;
    }
    var n = o.normal;
    if (i.near) {
        let tn = msample(m, i, $NormMap, uv, k).xyz * 2.0 - 1.0;
        let pn = vec3<f32>(tn.x, tn.z, -tn.y);
        if (dot(pn, pn) > 1e-8 && dot(pn, ng) > 0.0) { n = normalize(pn); }
    }

    let fLow = wk_vnoise(p.xz * 0.55);
    let fMid = wk_vnoise(p.xz * 2.8 + vec2<f32>(4.2, 9.1));
    let luma = dot(col, vec3<f32>(0.2126, 0.7152, 0.0722));
    let joint = 1.0 - smoothstep(0.10, 0.28, luma);

    // Subtle tile-by-tile natural clay/stone hue variation
    let tileRand = wk_vnoise(p.xz * 4.5);
    col *= vec3<f32>(0.93 + 0.14 * tileRand, 0.94 + 0.11 * tileRand, 0.95 + 0.09 * tileRand);

    // 1. Building wall-foot contact AO, dampness & subtle moss in brick joints
    let wallDistMain = max(0.0, 6.12 - abs(p.x));
    let inAlley = p.x > 5.8 && p.z > 3.6 && p.z < 9.8;
    let wallDistAlley = min(abs(p.z - 3.76), abs(p.z - 9.64));
    let wallD = select(wallDistMain, wallDistAlley, inAlley);
    let wallContact = (1.0 - smoothstep(0.0, 0.78 + (fMid - 0.5) * 0.25, wallD));
    let wallTightAO = 1.0 - smoothstep(0.0, 0.18, wallD);
    col = mix(col, col * vec3<f32>(0.68, 0.72, 0.62), wallContact * (0.35 + 0.45 * joint));
    col *= 1.0 - 0.34 * wallTightAO;
    rough = mix(rough, 0.96, wallContact * 0.4);

    // 2. Curb-edge splash grime & expansion seam darkening
    let curbD = abs(abs(p.x) - 2.97);
    let curbGrime = (1.0 - smoothstep(0.0, 0.42 + (fMid - 0.5) * 0.14, curbD)) * select(1.0, 0.0, inAlley);
    col *= 1.0 - 0.24 * curbGrime;

    // 3. Localized contact AO & mineral/rust runoff around streetlamps, tree wells, hydrants, postbox & café sets
    var fixAO = 0.0;
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>(-3.22, -18.0), 0.72, fMid));
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>(-3.22, -3.6),  0.72, fMid));
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>(-3.22, 12.5),  0.72, fMid));
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>( 3.22, -28.0), 0.72, fMid));
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>( 3.22, -10.5), 0.72, fMid));
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>( 3.22, 11.2),  0.72, fMid));
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>(-3.55, -6.2),  1.18, fMid) * 0.85);
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>(-3.55, -31.5), 1.18, fMid) * 0.85);
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>( 3.55, -20.5), 1.18, fMid) * 0.85);
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>( 3.55, 16.5),  1.18, fMid) * 0.85);
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>(-3.22, -13.2), 0.65, fMid));
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>( 3.28, -14.8), 0.74, fMid));
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>(-4.75, -22.2), 0.98, fMid) * 0.55);
    fixAO = max(fixAO, wk_stain(p.xz, vec2<f32>(-4.75, -18.5), 0.98, fMid) * 0.55);
    col = mix(col, col * vec3<f32>(0.58, 0.55, 0.50), fixAO * 0.60);
    rough = mix(rough, 0.92, fixAO * 0.35);

    let footPath = exp(-pow((abs(p.x) - 4.45) / 0.68, 2.0)) * select(1.0, 0.0, inAlley);
    rough *= 1.0 - 0.14 * footPath;
    col *= 1.0 - 0.16 * fLow;

    let wet = clamp(0.85 * i.wetness, 0.0, 1.0);
    if (wet > 0.0) {
        var pud = 0.0;
        if (ng.y > 0.6 && i.near) {
            let hgt = wk_fbm(p.xz / $PuddleScale) + 0.28 * (luma - 0.12) - 0.14 * fixAO;
            let level = 0.22 + 0.16 * $PuddleAmount * i.wetness;
            pud = (1.0 - smoothstep(level - 0.10, level + 0.09, hgt)) * wet * 0.65;
        }
        let damp = max(wet * 0.85, pud);
        col *= mix(1.0, 0.60, damp);
        rough = mix(rough, clamp(rough * 0.50, 0.36, 0.54), wet);
        n = normalize(mix(n, ng, 0.26 * wet));
        rough = mix(rough, 0.024 + 0.024 * clamp(i.rain, 0.0, 1.0), pud);
        col = mix(col, col * 0.80, pud);
        n = normalize(mix(n, ng, pud * 0.92));
        if (i.rain > 0.002 && pud > 0.06 && ng.y > 0.6 && i.near) {
            let g = wk_puddle_ripples(p.xz, i.time, i.rain, pud);
            n = normalize(n - vec3<f32>(g.x, 0.0, g.y));
            if (i.rain > 0.01 && pud > 0.12) {
                o.animated = true;
            }
        }
    }

    o.base = col;
    o.roughness = rough;
    o.metallic = 0.0;
    o.specular = 0.5;
    o.normal = n;
  `,
});


// ---------------------------------------------------------------- 3. Coupled Curb & L-Gutter Concrete Shader (silt, moss in trough, worn bevel)
const WALK_CURB = new MaterialFunction("walk_curb", {
  params: { Scale: 1.6, Tint: [0.72, 0.71, 0.68, 1] },
  textures: ["Map", "RoughMap", "NormMap"],
  helpers: WALK_NOISE,
  code: `
    let p = i.wp;
    let ng = i.ng;
    let k = 1.0 / $Scale;
    let an = abs(ng);
    var uv: vec2<f32>;
    if (an.y >= an.x && an.y >= an.z) { uv = p.xz * k; }
    else if (an.x >= an.z) { uv = vec2<f32>(p.z, p.y) * k; }
    else { uv = vec2<f32>(p.x, p.y) * k; }

    var col = msample_color(m, i, $Map, uv, k).rgb * $Tint.rgb;
    var rough = msample(m, i, $RoughMap, uv, k).g * 0.92;
    if (!i.near) {
        let wet = clamp(0.88 * i.wetness, 0.0, 1.0);
        col *= mix(1.0, 0.52, wet);
        rough = mix(rough, min(rough, 0.14), wet);
        o.base = col;
        o.roughness = rough;
        o.metallic = 0.0;
        o.specular = 0.5;
        return o;
    }
    var n = o.normal;
    if (i.near) {
        let tn = msample(m, i, $NormMap, uv, k).xyz * 2.0 - 1.0;
        n = tangent_normal(i, tn);
    }

    let f = wk_vnoise(p.xz * 3.8 + vec2<f32>(p.y * 4.5, 1.3));
    let graniteGrain = wk_vnoise(p.xz * 48.0 + vec2<f32>(p.y * 52.0, 2.1));
    let fleckDark = smoothstep(0.66, 0.88, wk_vnoise(p.xz * 92.0 + vec2<f32>(p.y * 88.0, 13.7)));
    // Crisp high-frequency dressed Japanese granite: quartz crystals + dark biotite mica flecks!
    col *= 0.82 + 0.28 * graniteGrain - 0.22 * fleckDark;
    col *= 0.86 + 0.22 * f;

    // Brighten freshly-chipped raw granite along SDF-displaced bevel corners (i.uv.x from DISPLACED_CURB_BLOCK!)
    let chipReveal = clamp(i.uv.x, 0.0, 1.0);
    col = mix(col, col * 1.24 + vec3<f32>(0.032, 0.031, 0.028), chipReveal * (0.35 + 0.50 * graniteGrain));

    let trough = 1.0 - smoothstep(-0.02, 0.075, p.y);
    // Gritty damp silt & moss tucked tightly in the curb-to-gutter trough
    col = mix(col, col * vec3<f32>(0.46, 0.48, 0.40), trough * (0.55 + 0.35 * f));
    rough = mix(rough, 0.96, trough * 0.4);

    let isBevel = step(0.35, ng.y) * step(ng.y, 0.92);
    col = mix(col, col * 1.12 + vec3<f32>(0.02), isBevel * (0.32 + 0.35 * graniteGrain));
    rough = mix(rough, rough * 0.82, isBevel * 0.35);

    let seam = 1.0 - smoothstep(0.0, 0.022, abs(fract(p.z / 1.2) - 0.5) * 1.2);
    col *= 1.0 - 0.32 * seam;

    let wet = clamp(0.88 * i.wetness + 0.22 * trough * i.wetness, 0.0, 1.0);
    if (wet > 0.0) {
        let pud = select(0.0, smoothstep(0.35, 0.7, f) * trough * i.wetness, ng.y > 0.7 && i.near);
        col *= mix(1.0, 0.52, max(wet, pud));
        rough = mix(rough, min(rough, 0.14), wet);
        rough = mix(rough, 0.02, pud);
        n = normalize(mix(n, ng, 0.5 * max(wet, pud)));
    }

    o.base = col;
    o.roughness = rough;
    o.metallic = 0.0;
    o.specular = 0.5;
    o.normal = n;
  `,
});


// ---------------------------------------------------------------- 4. Coupled Wall / Masonry Weathering (rising damp, sidewalk contact AO, drip streaks)
const WALK_WALL_COUPLED = new MaterialFunction("walk_wall_coupled", {
  params: { Scale: 2.0, Tint: [0.8, 0.78, 0.75, 1], Wet: 0.4, FootH: 0.72 },
  textures: ["Map", "RoughMap", "NormMap"],
  helpers: WALK_NOISE,
  code: `
    let p = i.wp;
    let ng = i.ng;
    let k = 1.0 / $Scale;
    let an = abs(ng);
    var uv: vec2<f32>;
    var tg = i.t;
    var bt = vec3<f32>(0.0, 1.0, 0.0);
    if (an.y >= an.x && an.y >= an.z) {
        uv = p.xz * k;
        tg = vec3<f32>(1.0, 0.0, 0.0);
        bt = vec3<f32>(0.0, 0.0, -1.0);
    } else if (an.x >= an.z) {
        let sg = select(-1.0, 1.0, ng.x >= 0.0);
        uv = vec2<f32>(-p.z * sg, -p.y) * k;
        tg = vec3<f32>(0.0, 0.0, -sg);
    } else {
        let sg = select(-1.0, 1.0, ng.z >= 0.0);
        uv = vec2<f32>(p.x * sg, -p.y) * k;
        tg = vec3<f32>(sg, 0.0, 0.0);
    }

    var col = msample_color(m, i, $Map, uv, k).rgb * $Tint.rgb;
    var rough = msample(m, i, $RoughMap, uv, k).g * 0.9;
    if (!i.near) {
        let wet = clamp($Wet * i.wetness, 0.0, 1.0);
        col *= mix(1.0, 0.56, wet);
        rough = mix(rough, min(rough, 0.18), wet);
        o.base = col;
        o.roughness = rough;
        o.metallic = 0.0;
        o.specular = 0.5;
        return o;
    }
    var n = o.normal;
    if (i.near) {
        let tn = msample(m, i, $NormMap, uv, k).xyz * 2.0 - 1.0;
        let tp = tg - n * dot(n, tg);
        if (dot(tp, tp) > 1e-10) {
            let t = normalize(tp);
            let b = normalize(bt - n * dot(n, bt) - t * dot(t, bt));
            let pn = t * tn.x + b * tn.y + n * tn.z;
            if (dot(pn, pn) > 1e-10 && dot(pn, ng) > 0.0) { n = normalize(pn); }
        }
    }

    let hGround = max(0.0, p.y - 0.15);
    let horz = p.x + p.z;
    let fSplash = wk_vnoise(vec2<f32>(horz * 1.4, 2.7));
    let fStreak = wk_vnoise(vec2<f32>(horz * 4.8, p.y * 0.32));

    if (abs(ng.y) < 0.5 && $FootH > 0.0) {
        let top = $FootH * (0.65 + 0.65 * fSplash);
        let damp = 1.0 - smoothstep(0.12 * top, top, hGround);
        let tightAO = 1.0 - smoothstep(0.0, 0.14, hGround);
        let tide = smoothstep(0.84 * top, top, hGround) * (1.0 - smoothstep(top, 1.12 * top, hGround));
        col = col * mix(vec3<f32>(1.0), vec3<f32>(0.58, 0.55, 0.50), damp * 0.72) + vec3<f32>(0.02) * tide;
        col *= 1.0 - 0.36 * tightAO;
        rough = mix(rough, 0.96, damp * 0.4);

        let d1 = clamp((3.68 - p.y) / 1.15, 0.0, 1.0) * step(p.y, 3.68);
        let streak = (1.0 - d1) * smoothstep(0.42, 0.76, fStreak) * step(2.5, p.y) * step(p.y, 3.68);
        col *= 1.0 - 0.28 * streak;
    }

    let wet = clamp($Wet * i.wetness, 0.0, 1.0);
    if (wet > 0.0) {
        col *= mix(1.0, 0.56, wet);
        rough = mix(rough, min(rough, 0.18), wet);
        n = normalize(mix(n, ng, 0.35 * wet));
    }

    o.base = col;
    o.roughness = rough;
    o.metallic = 0.0;
    o.specular = 0.5;
    o.normal = n;
  `,
});


// ---------------------------------------------------------------- 5. Japanese Tactile Paving (点字ブロック — muted authentic dusty ochre!)
const WALK_TACTILE = new MaterialFunction("walk_tactile", {
  params: { Tint: [0.56, 0.45, 0.17, 1] },
  helpers: WALK_NOISE,
  code: `
    let p = i.wp;
    let ng = i.ng;
    let tile = fract(p.xz / 0.30);
    let edge = min(min(tile.x, 1.0 - tile.x), min(tile.y, 1.0 - tile.y));
    let joint = 1.0 - smoothstep(0.012, 0.032, edge);

    let fGrime = wk_fbm(p.xz * 2.4);
    let fMicro = wk_fbm(p.xz * 28.0);
    var col = $Tint.rgb * (0.90 + 0.16 * fMicro);
    var rough = 0.72;
    var n = ng;

    let isWarning = abs(p.x) < 3.33 && abs(p.z) < 1.55;
    if (ng.y > 0.7 && i.near) {
        var gx = 0.0;
        var gz = 0.0;
        var raised = 0.0;
        if (isWarning) {
            let cell = fract(tile * 5.0) - vec2<f32>(0.5);
            let r = length(cell);
            raised = 1.0 - smoothstep(0.26, 0.34, r);
            let slope = smoothstep(0.18, 0.27, r) * (1.0 - smoothstep(0.28, 0.36, r));
            if (r > 1e-3) {
                gx = (cell.x / r) * slope * 0.65;
                gz = (cell.y / r) * slope * 0.65;
            }
        } else {
            let inSpan = smoothstep(0.05, 0.09, tile.y) * (1.0 - smoothstep(0.91, 0.95, tile.y));
            let bx = fract(tile.x * 4.0) - 0.5;
            let abx = abs(bx);
            raised = (1.0 - smoothstep(0.18, 0.26, abx)) * inSpan;
            let slope = smoothstep(0.14, 0.22, abx) * (1.0 - smoothstep(0.23, 0.31, abx)) * inSpan;
            gx = sign(bx) * slope * 0.68;
        }
        col *= mix(0.76, 1.08, raised);
        rough = mix(0.80, 0.50, raised);
        n = normalize(vec3<f32>(-gx, 1.0, -gz));
    }

    col = mix(col, vec3<f32>(0.10, 0.09, 0.07), joint * 0.80);
    col *= 1.0 - 0.24 * fGrime;
    rough = mix(rough, 0.94, joint * 0.5);

    let wet = clamp(0.78 * i.wetness, 0.0, 1.0);
    if (wet > 0.0) {
        col *= mix(1.0, 0.54, wet);
        rough = mix(rough, min(rough, 0.16), wet);
        n = normalize(mix(n, ng, 0.4 * wet));
    }

    o.base = col;
    o.roughness = rough;
    o.metallic = 0.0;
    o.specular = 0.5;
    o.normal = n;
  `,
});

// ---------------------------------------------------------------- 11. Unified Photorealistic Tokyo Waterfront & Architectural Weathering Shader
// Consolidates ALL macro/skyline & mid-rise weathering modes into ONE lean MaterialFunction (zero extra pipeline cost!).
// $Extra.w selects mode:
//   0 = Dark reflective skyscraper curtain wall / weathered granite precast high-rise
//   1 = Recessed mirror-reflective window glass core inside 3D mid-rise buildings
//   2 = Coastal cable-stayed harbour bridge / pale architectural concrete accent
//   3 = Distant cross-bay coastal skyline & mountains
//   4 = 4-lane Tokyo arterial avenue asphalt & markings
//   5 = Distant metropolitan sprawl (desaturated coastal haze)
//   6 = Photorealistic weathered architectural concrete, brick, stucco & mottled waterproof roof membrane (ZERO plastic boxes!)
//   7 = Sunlit Tokyo Bay coastal water with wind-rippled specular reflections
const TOKYO_CITY_SURFACE = new MaterialFunction("tokyo_city_surface", {
  params: {
    ColA: [0.16, 0.21, 0.27, 1],    // primary wall/mullion/water albedo
    ColB: [0.008, 0.018, 0.030, 1], // glass/trim/mortar secondary albedo
    Grid: [3.8, 1.75, 0.16, 0.055], // floorH, bayW, spandrelFrac, mullionFrac (or tiling/weathering scale)
    Extra: [14.0, 0.65, 0.0, 0.0],  // mechPeriod/grimeAmt, wallMetal/brickFlag, nightNits, MODE (0..7)
  },
  helpers: WALK_NOISE,
  code: `
    let p = i.wp;
    let ng = i.ng;
    let mode = i32($Extra.w + 0.5);

    // Mode 7: Sunlit & Night-Reflective Tokyo Bay Ocean Waves (animated multi-swell gravity + capillary normal waves!)
    if (mode == 7) {
        let t = i.time * 0.72;
        let swellA = sin(dot(p.xz, vec2<f32>(0.095, 0.052)) - t * 1.35);
        let swellB = sin(dot(p.xz, vec2<f32>(-0.064, 0.118)) - t * 1.08 + 1.7);
        let chopA  = wk_vnoise(p.xz * 0.28 + vec2<f32>(t * 0.55, -t * 0.38));
        let chopB  = wk_vnoise(p.xz * 0.92 + vec2<f32>(-t * 0.82, t * 0.64));
        let micro  = wk_vnoise(p.xz * 2.85 + vec2<f32>(t * 1.15, t * 0.90));
        let waveH  = 0.5 + 0.22 * swellA + 0.16 * swellB + 0.12 * (chopA - 0.5);
        let lodAA  = clamp(exp2(i.lod) * 0.42, 0.0, 0.11);
        let waveAtten = 1.0 - clamp(exp2(i.lod) * 1.8, 0.0, 0.68);
        let gx = (0.048 * cos(dot(p.xz, vec2<f32>(0.095, 0.052)) - t * 1.35)
                - 0.036 * cos(dot(p.xz, vec2<f32>(-0.064, 0.118)) - t * 1.08 + 1.7)
                + (chopA - 0.5) * 0.13 + (chopB - 0.5) * 0.075 + (micro - 0.5) * 0.04) * waveAtten;
        let gz = (0.032 * cos(dot(p.xz, vec2<f32>(0.095, 0.052)) - t * 1.35)
                + 0.054 * cos(dot(p.xz, vec2<f32>(-0.064, 0.118)) - t * 1.08 + 1.7)
                + (chopB - 0.5) * 0.12 - (micro - 0.5) * 0.045) * waveAtten;
        let deepCol = vec3<f32>(0.008, 0.028, 0.058);
        let crestCol = vec3<f32>(0.020, 0.064, 0.106);
        let whitecap = smoothstep(0.84, 0.97, waveH * 0.72 + chopB * 0.34) * waveAtten;
        o.base = mix(mix(deepCol, crestCol, clamp(waveH, 0.0, 1.0)), vec3<f32>(0.42, 0.48, 0.54), whitecap * 0.35);
        o.roughness = clamp(0.042 + 0.048 * chopA + lodAA + whitecap * 0.28, 0.038, 0.36);
        o.metallic = 0.02;
        o.specular = 0.86;
        o.normal = normalize(vec3<f32>(gx, 1.0, gz));
        return o;
    }

    // Mode 6: Photorealistic Weathered Architectural Concrete, Brick, Plaster & Mottled Roof Membrane!
    // Uses fast 2-octave value noise (cuts GPU trace cost 2x vs 4-octave FBM while keeping rich tactile concrete/brick/roof patina!)
    if (mode == 6) {
        let macroW = wk_vnoise(p.xz * 0.065 + vec2<f32>(p.y * 0.04, 3.1)) * 0.65 + wk_vnoise(p.xz * 0.16 + vec2<f32>(p.y * 0.12, 8.3)) * 0.35;
        let midW   = wk_vnoise(p.xz * 0.34 + vec2<f32>(p.y * 0.26, 7.4));
        let grit   = wk_vnoise(p.xz * 3.8 + vec2<f32>(p.y * 4.2, 1.7));
        let bHash  = wk_hash(i32(floor(p.x * 0.075)), i32(floor(p.z * 0.075)), 3);
        let bTone  = 0.86 + 0.26 * bHash;

        if (ng.y > 0.65) {
            // Weathered Tokyo waterproof roof membrane: concrete expansion joints, dark ponding/soot stains, pale sun-bleached coating patches!
            let seamX = abs(fract(p.x * 0.36) - 0.5);
            let seamZ = abs(fract(p.z * 0.36) - 0.5);
            let seam = 1.0 - smoothstep(0.0, 0.018, min(seamX, seamZ));
            let roofPatch = wk_vnoise(p.xz * 0.22 + vec2<f32>(4.2, 9.8)) * 0.65 + wk_vnoise(p.xz * 0.55 + vec2<f32>(13.1, 2.4)) * 0.35;
            let grime = smoothstep(0.32, 0.72, midW * 0.6 + (1.0 - roofPatch) * 0.4);
            var rCol = $ColB.rgb * bTone * (0.76 + 0.38 * roofPatch) * (0.88 + 0.22 * grit);
            rCol = mix(rCol, rCol * vec3<f32>(0.58, 0.59, 0.61), grime * 0.55);
            rCol *= 1.0 - 0.24 * seam;
            o.base = rCol;
            o.roughness = clamp(0.84 + 0.12 * grime - 0.14 * (1.0 - roofPatch), 0.62, 0.98);
            o.metallic = 0.0;
            o.specular = 0.32;
            let rn = (midW - 0.5) * 0.08 + (grit - 0.5) * 0.05;
            o.normal = normalize(vec3<f32>(rn, 1.0, (roofPatch - 0.5) * 0.07));
            return o;
        }

        // Vertical architectural wall: brick coursing ($Extra.y > 0.5) vs precast concrete / ceramic tile panels
        let uCoord = select(p.x, p.z, abs(ng.x) > 0.5);
        let tDir = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(ng.x) > 0.5);
        var col = $ColA.rgb * bTone;
        var rough = clamp($Grid.z + 0.14 * (macroW - 0.5), 0.45, 0.96);
        var bump = (grit - 0.5) * 0.06;

        if ($Extra.y > 0.5) {
            let row = floor(p.y * 8.5);
            let off = select(0.0, 0.5, fract(row * 0.5) > 0.25);
            let bx = fract(uCoord * 2.8 + off);
            let by = fract(p.y * 8.5);
            let bId = wk_hash(i32(floor(uCoord * 2.8 + off)), i32(row), 9);
            let mortar = max(1.0 - smoothstep(0.0, 0.07, min(bx, 1.0 - bx)), 1.0 - smoothstep(0.0, 0.13, min(by, 1.0 - by)));
            col *= (0.78 + 0.36 * bId) * (0.88 + 0.22 * grit);
            col = mix(col, vec3<f32>(0.16, 0.155, 0.148), mortar * 0.55);
            rough = mix(rough, 0.96, mortar);
            bump += (bId - 0.5) * 0.07 - mortar * 0.09;
        } else {
            let pH = max($Grid.x, 0.6);
            let pW = max($Grid.y, 0.6);
            let fy = fract(p.y / pH);
            let fx = fract(uCoord / pW);
            let panelId = wk_hash(i32(floor(uCoord / pW)), i32(floor(p.y / pH)), 5);
            let seamH = 1.0 - smoothstep(0.0, 0.022, min(fy, 1.0 - fy));
            let seamV = 1.0 - smoothstep(0.0, 0.018, min(fx, 1.0 - fx));
            let joint = max(seamH, seamV * 0.75);
            col *= (0.90 + 0.18 * panelId) * (0.86 + 0.24 * macroW) * (0.92 + 0.14 * grit);
            col *= 1.0 - 0.26 * joint;
            let dripEdge = (1.0 - smoothstep(0.0, 0.26, 1.0 - fy)) * (0.45 + 0.55 * midW);
            col *= 1.0 - 0.16 * dripEdge;
            bump += (panelId - 0.5) * 0.035 - joint * 0.08;
        }

        // Fast 2-octave vertical rainwater grime streaks & urban-canyon AO gradient
        let streak = smoothstep(0.42, 0.80, wk_vnoise(vec2<f32>(uCoord * 0.95, p.y * 0.085)) * 0.65 + wk_vnoise(vec2<f32>(uCoord * 2.1, p.y * 0.22)) * 0.35);
        let canyonAO = 0.68 + 0.32 * smoothstep(2.0, 26.0, p.y);
        col *= (1.0 - $Extra.x * 0.28 * streak) * canyonAO;

        o.base = col;
        o.roughness = rough;
        o.metallic = $Grid.w;
        o.specular = mix(0.38, 0.55, $Grid.w);
        o.normal = normalize(ng + tDir * bump + vec3<f32>(0.0, 1.0, 0.0) * ((midW - 0.5) * 0.05));
        return o;
    }

    // Mode 4: 4-Lane Tokyo Arterial Avenue with crisp weathered asphalt & muted lane markings
    if (mode == 4) {
        let dx = abs(p.x - $Grid.z);
        let hw = $Extra.x;
        let grain = wk_vnoise(p.xz * 0.65);
        var col = vec3<f32>(0.085, 0.090, 0.098) * (0.86 + 0.24 * grain);
        let isEdge = abs(dx - (hw - 0.9)) < 0.22;
        let isCenter = dx < 0.22;
        let isDash = (abs(dx - 3.8) < 0.15 || abs(dx - 7.4) < 0.15) && fract(p.z * 0.085) < 0.46;
        let zMod = abs(fract((p.z + 18.0) / 56.0) - 0.5) * 56.0;
        let isCrosswalk = zMod < 2.6 && dx < (hw - 1.2) && fract(p.x * 0.9) < 0.52;
        let isStopLine = abs(zMod - 3.8) < 0.25 && dx < (hw - 1.2);
        if (isEdge || isCenter || isDash || isCrosswalk || isStopLine) {
            col = vec3<f32>(0.48, 0.49, 0.50);
        }
        o.base = col;
        o.roughness = 0.78;
        o.metallic = 0.0;
        o.specular = 0.35;
        return o;
    }

    // Mode 3: Distant Cross-Bay Coastal Skyline (real textured micro-windows + misty slate-blue coastal tone!)
    if (mode == 3) {
        let b = wk_hash(i32(floor(p.x * 0.022)), i32(floor(p.z * 0.022)), 7);
        if (ng.y > 0.65) {
            o.base = vec3<f32>(0.16, 0.19, 0.23) * (0.82 + 0.32 * b);
            o.roughness = 0.90;
            return o;
        }
        let u = select(p.x, p.z, abs(ng.x) > 0.5);
        let win = step(0.42, fract(p.y * 0.25)) * step(0.24, fract(u * 0.30));
        let wall = mix(vec3<f32>(0.16, 0.20, 0.26), vec3<f32>(0.26, 0.30, 0.35), b);
        o.base = mix(wall, vec3<f32>(0.06, 0.09, 0.13), win * 0.65);
        o.roughness = mix(0.84, 0.24, win);
        o.specular = mix(0.26, 0.65, win);
        return o;
    }

    // Mode 5: Distant Metropolitan Tokyo Sprawl (desaturated coastal grey-concrete, deep shadows!)
    if (mode == 5) {
        let b = wk_hash(i32(floor(p.x * 0.028)), i32(floor(p.z * 0.028)), 1);
        if (ng.y > 0.65) {
            o.base = vec3<f32>(0.18, 0.19, 0.205) * (0.78 + 0.38 * b);
            o.roughness = 0.90;
            return o;
        }
        let u = select(p.x, p.z, abs(ng.x) > 0.5);
        let win = step(0.44, fract(p.y * 0.30)) * step(0.22, fract(u * 0.38));
        let wall = mix(vec3<f32>(0.20, 0.21, 0.225), vec3<f32>(0.34, 0.345, 0.35), b);
        o.base = mix(wall, vec3<f32>(0.04, 0.06, 0.085), win * 0.74);
        o.roughness = mix(0.80, 0.12, win);
        o.specular = mix(0.32, 0.85, win);
        return o;
    }

    // Mode 2: Harbour Bridge Steel Pylons & Deck
    if (mode == 2) {
        o.base = $ColA.rgb * (0.90 + 0.16 * wk_vnoise(p.xz * 0.2));
        o.roughness = 0.56;
        o.metallic = 0.28;
        o.specular = 0.48;
        return o;
    }

    // Horizontal roof deck on skyscraper/mid-rise cores: weathered dark membrane with concrete expansion seams & tar stains
    if (ng.y > 0.65) {
        let g = min(abs(fract(p.x * 0.32) - 0.5), abs(fract(p.z * 0.32) - 0.5));
        let seam = 1.0 - smoothstep(0.0, 0.022, g);
        let stain = wk_fbm(p.xz * 0.16);
        o.base = vec3<f32>(0.15, 0.155, 0.16) * (0.74 + 0.44 * stain) * (1.0 - 0.26 * seam);
        o.roughness = 0.92;
        o.specular = 0.26;
        return o;
    }

    // Modes 0 (Photorealistic Dark Reflective Curtain-Wall / Precast Skyscrapers) & 1 (Recessed Mid-Rise Glass Core)
    let floorH = $Grid.x;
    let bayW = $Grid.y;
    let spandrel = $Grid.z;
    let mullion = $Grid.w;
    let uCoord = select(p.x, p.z, abs(ng.x) > 0.5);
    let fl = floor(p.y / floorH);
    let bay = floor(uCoord / bayW);
    let fy = fract(p.y / floorH);
    let fx = fract(uCoord / bayW);
    let cellH = wk_hash(i32(bay), i32(fl), i32(floor((p.x + p.z) * 0.03)));
    let cellH2 = wk_hash(i32(bay) + 37, i32(fl) + 19, 11);
    let streak = wk_fbm(vec2<f32>(uCoord * 0.35, p.y * 0.04));

    if (mode == 0) {
        let mechPeriod = max($Extra.x, 9.0);
        let flMod = fl - floor(fl / mechPeriod) * mechPeriod;
        if (fl > 4.5 && flMod < 0.5) {
            // Recessed dark mechanical louver floor band
            let louv = 0.5 + 0.5 * sin(fy * 72.0);
            o.base = $ColA.rgb * (0.14 + 0.12 * louv);
            o.roughness = 0.58;
            o.metallic = 0.55;
            return o;
        }
        if (fy < spandrel || fy > 0.965 || fx < mullion || fx > (1.0 - mullion * 0.7)) {
            let panelTone = (0.86 + 0.22 * wk_hash(i32(floor(uCoord / (bayW * 2.0))), i32(fl), 5)) * (0.88 + 0.20 * streak);
            let topShadow = smoothstep(0.0, 0.12, fy) * 0.20 + 0.80;
            o.base = $ColA.rgb * panelTone * topShadow;
            o.roughness = mix(0.76, 0.30, $Extra.y);
            o.metallic = $Extra.y;
            o.specular = 0.52;
            return o;
        }
    } else {
        // Mode 1: Recessed glass bay inside REAL 3D extruded floor slabs & mullions — crisp double-sash aluminum sub-mullions!
        if (abs(fx - 0.5) < 0.032 || fy < 0.045 || fy > 0.955 || abs(fy - 0.68) < 0.022) {
            o.base = $ColA.rgb * 0.48;
            o.roughness = 0.34;
            o.metallic = 0.58;
            return o;
        }
    }

    // M9.1 + Dual-Layer Architectural Curtain Glass: True 3D Ray-Box Parallax Interior Mapping behind Mirror-Sharp Glass!
    // Intersects the view ray against a per-window 3D office room box (linear ceiling LED troffer tubes, dark office
    // desk/chair silhouettes, depth shading, back/side walls, and blinds) blended cleanly via physical Schlick Fresnel!
    let tDir = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(ng.x) > 0.5);
    let is6kmGlass = $Extra.z < -0.5;
    let skyTilt = select(select(0.018, 0.065, mode == 1), 0.0, is6kmGlass);
    // Authentic architectural curtain-wall per-pane normal micro-tilt (0.35°–0.80°), gently AA-damped past 120 m
    let farTiltAA = 1.0 - smoothstep(0.012, 0.042, exp2(i.lod)) * 0.45;
    let tiltAmpU = select(0.024, 0.026 * farTiltAA, is6kmGlass);
    let tiltAmpV = select(0.018, 0.020 * farTiltAA, is6kmGlass);
    let nGlass = normalize(ng + tDir * ((cellH - 0.5) * tiltAmpU) + vec3<f32>(0.0, 1.0, 0.0) * (skyTilt + (cellH2 - 0.5) * tiltAmpV));
    let inBlind = fy > (0.62 + 0.34 * cellH);
    let blindTone = mix(vec3<f32>(0.07, 0.08, 0.095), vec3<f32>(0.22, 0.225, 0.23), cellH2);

    // Local room ray-box intersection in normalized window coordinates (u in 0..1, v in 0..1, z inward 0..roomD)
    let vIn = -i.view;
    let rv_u = dot(vIn, tDir);
    let rv_v = vIn.y;
    let rv_z = max(dot(vIn, -ng), 0.08);
    let roomD = 1.5 + 1.3 * cellH2;
    let tSide = select(-fx / min(rv_u, -1e-4), (1.0 - fx) / max(rv_u, 1e-4), rv_u >= 0.0);
    let tVert = select(-fy / min(rv_v, -1e-4), (1.0 - fy) / max(rv_v, 1e-4), rv_v >= 0.0);
    let tBack = roomD / rv_z;
    let tHit = min(min(tSide, tVert), tBack);
    let hp_u = clamp(fx + rv_u * tHit, 0.0, 1.0);
    let hp_v = clamp(fy + rv_v * tHit, 0.0, 1.0);
    let hp_z = clamp(rv_z * tHit / roomD, 0.0, 1.0);
    let depthAO = mix(1.0, 0.36, hp_z);

    // M16 Photorealistic Multi-Archetype 3D Parallax Interiors + Shallow-Depth Ground-Floor Shopfronts!
    // ZERO isolated pure-white pixel dots: soft diffuse ceiling wash, perspective corridor depth portals,
    // varied slatted Venetian blinds, natural warm/cool office gradients, and per-building glass tint spectrum!
    let bldCellX = i32(floor(p.x / 32.0));
    let bldCellZ = i32(floor(p.z / 32.0));
    let bldId = bldCellX * 73 + bldCellZ * 19;
    let bldTintH = wk_hash(bldCellX, bldCellZ, 41);
    let flHash = wk_hash(i32(fl), bldId, 19);
    let isShopfront = p.y < 4.25;
    let archId = i32(floor(fract(cellH * 7.31 + flHash * 2.17) * 4.0));
    let warmOffice = select(
        select(
            mix(vec3<f32>(0.84, 0.92, 1.0), vec3<f32>(0.96, 0.95, 0.90), cellH2),
            mix(vec3<f32>(1.0, 0.86, 0.64), vec3<f32>(0.98, 0.90, 0.74), cellH),
            archId == 1 || archId == 2 || fract(flHash * 3.7 + cellH2 * 0.45) < 0.46
        ),
        vec3<f32>(1.0, 0.86, 0.62),
        isShopfront
    );

    // Shade hit room surface with soft architectural bounce & perspective hallway depth (no harsh white pixel squares!)
    var roomCol = vec3<f32>(0.11, 0.12, 0.13);
    var roomEmit = vec3<f32>(0.0);
    if (isShopfront) {
        // Shallow-depth 3D ground-floor retail/café shopfront showcase with warm ambient display wash
        let shelfBand = step(0.18, hp_v) * step(hp_v, 0.72) * smoothstep(0.45, 0.70, fract(hp_v * 4.5));
        let displayWarm = vec3<f32>(0.42, 0.34, 0.26) * (1.0 - 0.28 * shelfBand) * (0.62 + 0.38 * hp_v) * depthAO;
        roomCol = displayWarm;
        let ceilWash = smoothstep(0.55, 0.96, hp_v);
        if (tHit == tVert && rv_v > 0.0) {
            let softStrip = smoothstep(0.32, 0.06, abs(fract(hp_u * 2.0) - 0.5));
            roomEmit = warmOffice * (0.45 + 1.35 * softStrip) * depthAO;
        } else if (tHit == tBack) {
            roomEmit = warmOffice * (0.35 + 1.15 * ceilWash) * depthAO;
        }
    } else if (tHit == tVert && rv_v > 0.0) {
        // Soft diffuse acoustic-tile ceiling w/ smooth recessed linear troffer wash (never harsh sharp dots!)
        let cx = abs(fract(hp_u * 2.0) - 0.5);
        let cz = abs(fract(hp_z * 2.2 + 0.22) - 0.5);
        let softTroffer = smoothstep(0.36, 0.12, cx) * smoothstep(0.22, 0.05, cz);
        let softWash = 0.26 + 0.52 * (1.0 - hp_z * 0.65);
        roomCol = vec3<f32>(0.24, 0.25, 0.26) * (0.72 + 0.28 * softWash) * depthAO;
        let emMask = select(softWash * 0.42 + softTroffer * 0.85, softWash * 0.65 + (1.0 - smoothstep(0.12, 0.42, length(vec2<f32>(hp_u - 0.5, hp_z - 0.48)))) * 0.72, archId == 1);
        roomEmit = warmOffice * emMask * select(0.95, 1.35, is6kmGlass);
    } else if (tHit == tVert && rv_v <= 0.0) {
        // Floor plane: carpet / warm hardwood + soft workstation desks & office chair silhouettes
        let desk = smoothstep(0.10, 0.16, hp_u) * smoothstep(0.90, 0.84, hp_u) * smoothstep(0.14, 0.22, hp_z) * smoothstep(0.68, 0.60, hp_z);
        let chair = step(0.28, fract(hp_u * 2.8)) * step(fract(hp_u * 2.8), 0.70) * step(0.40, hp_z) * step(hp_z, 0.58);
        let floorBase = select(mix(vec3<f32>(0.10, 0.105, 0.115), vec3<f32>(0.17, 0.145, 0.115), cellH), vec3<f32>(0.21, 0.16, 0.11), archId == 1 || archId == 2);
        roomCol = mix(floorBase, vec3<f32>(0.20, 0.195, 0.19), desk * 0.42) * (1.0 - 0.42 * chair) * depthAO;
    } else if (tHit == tBack) {
        // Back wall: perspective hallway/corridor depth portal + soft acoustic partition + smooth upper ceiling bounce!
        let wallTone = select(
            mix(vec3<f32>(0.17, 0.18, 0.195), vec3<f32>(0.25, 0.225, 0.195), cellH),
            vec3<f32>(0.23, 0.175, 0.13),
            archId == 2
        );
        // Perspective deeper corridor/doorway alcove on ~45% of rooms for real spatial depth
        let hasCorridor = cellH > 0.52;
        let inCorridor = hasCorridor && hp_u > 0.34 && hp_u < 0.66 && hp_v < 0.78;
        let deskLine = smoothstep(0.36, 0.28, hp_v) * smoothstep(0.08, 0.14, fract(hp_u * 2.6 + cellH)) * smoothstep(0.90, 0.84, fract(hp_u * 2.6 + cellH));
        let bookshelf = step(0.16, hp_u) * step(hp_u, 0.84) * step(0.22, hp_v) * step(hp_v, 0.76) * smoothstep(0.38, 0.62, fract(hp_v * 6.0));
        var backBase = mix(wallTone, wallTone * 0.54, bookshelf * select(0.28, 0.68, archId == 1 || archId == 2));
        backBase = select(backBase, backBase * 0.42, inCorridor);
        roomCol = backBase * (1.0 - 0.55 * deskLine) * (0.68 + 0.32 * hp_v) * depthAO;
        // Soft continuous architectural wall-wash gradient (ZERO hard white pixel rectangles!)
        let upperWash = smoothstep(0.35, 0.92, hp_v);
        if (archId == 0) {
            // Modern office: broad soft daylight/fluorescent ceiling-to-wall wash + subtle corridor glow
            let corrGlow = select(0.0, 0.32 * smoothstep(0.20, 0.72, hp_v), inCorridor);
            roomEmit = warmOffice * (upperWash * 0.58 + corrGlow) * select(0.85, 1.15, is6kmGlass);
        } else if (archId == 1) {
            // Warm residential apartment: broad soft lamp glow halo washing across wall!
            let dLamp = vec2<f32>(hp_u - (0.30 + 0.40 * cellH2), hp_v - 0.50) * 2.3;
            let lamp = exp(-dot(dLamp, dLamp));
            roomEmit = vec3<f32>(1.0, 0.80, 0.52) * (lamp * 0.92 + upperWash * 0.26);
        } else if (archId == 2 && is6kmGlass) {
            // Executive boardroom/gallery: soft architectural cove light wash down wood wall
            let cove = smoothstep(0.52, 0.92, hp_v);
            roomEmit = warmOffice * cove * 0.78;
        }
    } else {
        // Side partition wall with soft upper-ceiling light bounce gradient
        roomCol = vec3<f32>(0.15, 0.16, 0.175) * (0.65 + 0.35 * hp_v) * depthAO;
    }
    // Foreground window-sill desk silhouette + varied slatted Venetian blinds (soft architectural drop rhythm!)
    let fgDeskSil = select(
        smoothstep(0.30, 0.22, fy) * step(0.14, fract(fx * 2.6 + cellH * 0.7)) * step(fract(fx * 2.6 + cellH * 0.7), 0.84) * step(0.26, cellH2),
        0.0,
        isShopfront
    );
    let topRecess = 0.62 + 0.38 * smoothstep(0.96, 0.50, fy);
    let blindDrop = 0.36 + 0.52 * cellH;
    let venetianMask = select(0.0, smoothstep(blindDrop - 0.04, blindDrop + 0.04, fy) * (0.64 + 0.36 * (0.5 + 0.5 * sin(fy * 62.0))), !isShopfront && (archId == 1 || archId == 2 || (archId == 3 && cellH2 > 0.35)));
    if (is6kmGlass) {
        roomCol *= 1.0 - 0.62 * fgDeskSil;
        let blindCol = mix(vec3<f32>(0.22, 0.225, 0.235), vec3<f32>(0.30, 0.285, 0.265), cellH2);
        roomCol = mix(roomCol, blindCol * topRecess, venetianMask * 0.64);
        roomEmit *= 1.0 - venetianMask * 0.58;
    }

    let blindMix = select(0.0, 0.65, inBlind && !is6kmGlass);
    let interiorVis = mix(roomCol, blindTone, blindMix) * topRecess;

    if (is6kmGlass) {
        // M16 Expanded Architectural Glass Material Spectrum: sophisticated deep blue-grey, subtle smoked slate-teal,
        // dark corporate bronze-charcoal, and crisp steel-silver curtain glass + building-scale vertical weathering!
        var glassTint = vec3<f32>(0.004, 0.009, 0.015); // deep Tokyo blue-grey
        if (bldTintH < 0.24) {
            glassTint = vec3<f32>(0.004, 0.010, 0.012); // subtle smoked slate-teal glass
        } else if (bldTintH < 0.46) {
            glassTint = vec3<f32>(0.011, 0.009, 0.007); // dark corporate bronze-charcoal glass
        } else if (bldTintH > 0.78) {
            glassTint = vec3<f32>(0.009, 0.011, 0.015); // crisp steel-silver architectural glass
        }
        // Subtle building-scale base urban grime (y < 14 m) & faint rainwater streaks
        let baseGrime = 1.0 - 0.22 * (1.0 - smoothstep(1.0, 14.0, p.y));
        o.base = glassTint * baseGrime;
        let glassDetailW = clamp(1.0 - smoothstep(0.0025, 0.024, exp2(i.lod)), 0.0, 1.0);
        let dustBand = (1.0 - smoothstep(0.0, 0.22, fy)) * 0.65 + (1.0 - smoothstep(0.0, 0.14, min(fx, 1.0 - fx))) * 0.35;
        let streakDust = wk_vnoise(vec2<f32>(uCoord * 9.5, p.y * 1.4)) * 0.6 + wk_vnoise(vec2<f32>(uCoord * 26.0, p.y * 4.2)) * 0.4;
        let microDustR = glassDetailW * (0.024 * dustBand * streakDust + 0.007 * streakDust);
        let distSpecAA = clamp(exp2(i.lod) * 0.85, 0.0, 0.034);
        o.roughness = 0.018 + 0.020 * cellH + microDustR + distSpecAA;
        o.metallic = select(0.05, 0.11, bldTintH > 0.78);
        o.specular = 0.98;
        o.normal = nGlass;

        let ndv = clamp(dot(nGlass, i.view), 0.0, 1.0);
        let fresnel = 0.08 + 0.92 * pow(1.0 - ndv, 5.0);
        let transmit = (1.0 - fresnel) * (1.0 - 0.45 * fgDeskSil);
        let officeOn = select(smoothstep(0.32, 0.62, flHash * 0.58 + cellH * 0.42) * select(1.0, 0.18, archId == 3), 1.0, isShopfront);
        let floorDim = mix(0.24, 1.0, officeOn);
        // Smooth, balanced daylight radiance (ZERO blown-out white pixel dots; natural interior depth!)
        let duskBoost = select(1.0, 3.2, $Extra.z < -1.5);
        let litInterior = (roomCol * warmOffice * 195.0 * floorDim + roomEmit * 175.0 * officeOn) * topRecess * duskBoost;
        let unlitDepth = roomCol * vec3<f32>(0.76, 0.87, 1.04) * 38.0 * topRecess;
        o.emissive = (litInterior + unlitDepth) * transmit;
    } else {
        var glassBase = mix($ColB.rgb, interiorVis, 0.42);
        o.base = glassBase;
        o.roughness = 0.018 + 0.016 * cellH;
        o.metallic = 0.14;
        o.specular = 0.98;
        o.normal = nGlass;

        let ndv = clamp(dot(ng, i.view), 0.0, 1.0);
        let transmit = 1.0 - pow(1.0 - ndv, 3.8) * 0.90;
        if ($Extra.z > 0.5) {
            let lit = step(0.38, cellH);
            let roomGlow = (roomCol * 0.85 + roomEmit * 1.15) * (1.0 - blindMix * 0.65);
            o.emissive = (roomGlow * warmOffice + warmOffice * 0.28) * $Extra.z * lit * transmit;
        } else {
            // Daytime: subtle 3D parallax interior depth & ceiling troffers visible through dark glass (~32% rooms lit)
            let officeOn = step(0.66, cellH);
            let dayRoom = (roomCol * 0.65 + roomEmit * (0.45 + 0.55 * officeOn)) * (1.0 - blindMix * 0.70);
            o.emissive = dayRoom * 1.65 * transmit;
        }
    }
  `,
});

// ---------------------------------------------------------------- 5b. M8 Virtual-Textured 6 km Streaming City Architectural Shader
// Actively samples high-res BC3-packed architectural textures via `msample_color`/`msample` (driving M8 GPU Shader VT Feedback +
// 128x128 physical tile streaming!) for crisp precast concrete panels, weathered TPO roof membranes, louvered mechanical vents,
// green boulevard tree foliage, and aligned 6 km central canyon avenues with white zebra crosswalks & dashed lane markings!
const TOKYO_VT_ARCH = new MaterialFunction("tokyo_vt_arch", {
  params: {
    Tint: [0.36, 0.36, 0.365, 1],
    Aux: [0.16, 0.165, 0.172, 1],
    Grid: [3.6, 2.2, 0.76, 0.02], // panelH, panelW, roughScale, metallic
    Extra: [0.22, 0.0, 0.0, 0.0], // uvScale, winProb, seamDark, MODE (0=precast/facade, 1=roof, 2=louver, 3=avenue, 4=foliage)
  },
  textures: ["Map", "RoughMap", "NormMap"],
  helpers: WALK_NOISE,
  code: `
    let p = i.wp;
    let ng = i.ng;
    let mode = i32($Extra.w + 0.5);
    let k = max($Extra.x, 0.05);
    // M12 Distance-blended high-frequency Detail Map weight (full strength at 0.5–6 m, smoothly fades out by 30 m!)
    let detailW = clamp(1.0 - smoothstep(0.0028, 0.032, exp2(i.lod)), 0.0, 1.0);

    // Mode 5: M12 Brushed & Oxidized Anodized Aluminum / Galvanized Steel (fine directional grain + oxidation mottling!)
    if (mode == 5) {
        let uCoord = select(p.x, p.z, abs(ng.x) > 0.5);
        let tDir = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(ng.x) > 0.5);
        let brush = wk_vnoise(vec2<f32>(uCoord * 12.0, p.y * 92.0));
        let ox = wk_vnoise(vec2<f32>(uCoord * 2.4 + p.z * 1.1, p.y * 2.8)) * 0.65 + wk_vnoise(vec2<f32>(uCoord * 8.5, p.y * 9.5)) * 0.35;
        let oxPatina = smoothstep(0.42, 0.85, ox);
        var mCol = $Tint.rgb * mix(1.0, 0.84 + 0.28 * brush, detailW * 0.65);
        mCol = mix(mCol, $Aux.rgb, oxPatina * 0.38);
        o.base = mCol;
        o.roughness = clamp($Grid.z + (oxPatina - 0.35) * 0.16 + (brush - 0.5) * 0.07 * detailW, 0.16, 0.72);
        o.metallic = clamp($Grid.w * (1.0 - 0.25 * oxPatina), 0.15, 0.92);
        o.specular = 0.58;
        o.normal = normalize(ng + tDir * ((brush - 0.5) * 0.05 * detailW));
        return o;
    }

    // Mode 4: Lush Urban Boulevard Zelkova Street Trees (organic dappled leaf clusters, zero plastic look)
    if (mode == 4) {
        let n1 = wk_vnoise(p.xz * 2.4 + vec2<f32>(p.y * 1.9, 1.3));
        let n2 = wk_vnoise(p.xz * 7.5 + vec2<f32>(p.y * 6.2, 5.7));
        let crown = smoothstep(2.2, 6.2, p.y);
        o.base = mix($Tint.rgb, $Aux.rgb, n1 * 0.6 + crown * 0.4) * (0.76 + 0.44 * n2);
        o.roughness = 0.62 + 0.18 * (1.0 - n2);
        o.metallic = 0.0;
        o.specular = 0.30;
        o.normal = normalize(ng + vec3<f32>(n2 - 0.5, (n1 - 0.5) * 0.5, (n2 - 0.5)) * 0.55);
        return o;
    }

    // Mode 3: 6 km Central Boulevard & 128 m Avenue Grid (VT asphalt + crisp white zebra crosswalks & dashed lane lines!)
    if (mode == 3) {
        let uv = p.xz * k;
        let texC = msample_color(m, i, $Map, uv, k).rgb;
        let texR = msample(m, i, $RoughMap, uv, k).g;
        var col = texC * $Tint.rgb;
        // Repeat cleanly on every 128 m cell avenue (x ≡ 0 mod 128, z ≡ 0 mod 128), centered on the main canyon x = 0!
        let rx = abs(fract((p.x + 64.0) / 128.0) - 0.5) * 128.0;
        let rz = abs(fract((p.z + 64.0) / 128.0) - 0.5) * 128.0;
        let onMainX = rx < 6.4;
        let onMainZ = rz < 6.4;
        // Dashed white lane dividers, subtle center divider & curb edge lines along N-S boulevards
        let dashX = (abs(rx - 2.8) < 0.13 || abs(rx - 0.0) < 0.11) && fract(p.z * 0.11) < 0.48 && onMainX && rz > 6.8;
        let edgeX = abs(rx - 5.35) < 0.14 && onMainX && rz > 6.8;
        // Crisp white zebra crosswalks every 32 m along the canyon (highly readable from mid-air canyon view!)
        let zBlock = abs(fract((p.z + 16.0) / 32.0) - 0.5) * 32.0;
        let xWalkN = zBlock < 2.15 && rx < 5.2 && fract(p.x * 1.15) < 0.54;
        let stopN  = abs(zBlock - 2.95) < 0.22 && rx < 5.2;
        // Cross-avenue lane dashes & zebra crosswalks
        let dashZ = (abs(rz - 2.8) < 0.13 || abs(rz - 0.0) < 0.11) && fract(p.x * 0.11) < 0.48 && onMainZ && rx > 6.8;
        let xBlock = abs(fract((p.x + 16.0) / 32.0) - 0.5) * 32.0;
        let xWalkE = xBlock < 2.15 && rz < 5.2 && fract(p.z * 1.15) < 0.54;
        if (dashX || edgeX || xWalkN || stopN || dashZ || xWalkE) {
            let wear = 0.86 + 0.14 * wk_vnoise(p.xz * 1.8);
            col = vec3<f32>(0.74, 0.76, 0.78) * wear;
        }
        o.base = col;
        o.roughness = clamp(texR * $Grid.z, 0.74, 0.94);
        o.metallic = 0.0;
        o.specular = 0.34;
        return o;
    }

    // Mode 2: Louvered Dark Mechanical Floor & Rooftop Penthouse Grille (VT shutter texture + crisp horizontal slats)
    if (mode == 2) {
        let uCoord = select(p.x, p.z, abs(ng.x) > 0.5);
        let uv = select(vec2<f32>(uCoord, p.y), p.xz, abs(ng.y) > 0.5) * k;
        let texC = msample_color(m, i, $Map, uv, k).rgb;
        let slat = smoothstep(0.15, 0.85, 0.5 + 0.5 * sin(select(p.y, p.x + p.z, abs(ng.y) > 0.5) * 34.0));
        o.base = mix(vec3<f32>(0.025, 0.028, 0.034), texC * $Tint.rgb * 1.15, slat);
        o.roughness = 0.38 + 0.22 * (1.0 - slat);
        o.metallic = 0.68;
        o.specular = 0.58;
        return o;
    }

    // Mode 1 or horizontal roof surface: Weathered Waterproof TPO / Concrete Roof Membrane (VT concrete_floor_worn)
    if (mode == 1 || ng.y > 0.65) {
        let uv = p.xz * k;
        let texC = msample_color(m, i, $Map, uv, k).rgb;
        let texR = msample(m, i, $RoughMap, uv, k).g;
        let seamX = abs(fract(p.x * 0.25) - 0.5);
        let seamZ = abs(fract(p.z * 0.25) - 0.5);
        let seam = 1.0 - smoothstep(0.0, 0.015, min(seamX, seamZ));
        let bHash = wk_hash(i32(floor(p.x * 0.06)), i32(floor(p.z * 0.06)), 4);
        var rCol = texC * $Aux.rgb * (0.86 + 0.26 * bHash) * (1.0 - 0.22 * seam);
        o.base = rCol;
        o.roughness = clamp(texR * 0.92, 0.64, 0.95);
        o.metallic = 0.0;
        o.specular = 0.34;
        return o;
    }

    // Mode 0: High-Precision Precast Architectural Stone/Concrete Panels (VT precast_concrete_wall + razor-sharp recessed dark joints!)
    // Clean, smooth architectural panel face (NO harsh grit noise!), subtle per-panel tonal variation, and optional crisp
    // dark reflective recessed window rhythm on mid/far blocks so 500 m HLOD towers stay richly articulated!
    let uCoord = select(p.x, p.z, abs(ng.x) > 0.5);
    let tDir = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(ng.x) > 0.5);
    let uv = vec2<f32>(uCoord, p.y) * k;
    let texC = msample_color(m, i, $Map, uv, k).rgb;
    let texR = msample(m, i, $RoughMap, uv, k).g;

    let pH = max($Grid.x, 1.2);
    let pW = max($Grid.y, 1.2);
    let fy = fract(p.y / pH);
    let fx = fract(uCoord / pW);
    let bldH = wk_hash(i32(floor(p.x * 0.065)), i32(floor(p.z * 0.065)), 7);
    let panelId = wk_hash(i32(floor(uCoord / pW)), i32(floor(p.y / pH)), 5);

    // Crisp dark architectural panel expansion joints (razor-sharp dark seams matching reference precast left tower!)
    let seamH = 1.0 - smoothstep(0.0, 0.016, min(fy, 1.0 - fy));
    let seamV = 1.0 - smoothstep(0.0, 0.014, min(fx, 1.0 - fx));
    let joint = max(seamH, seamV);

    // Recessed dark reflective architectural windows on precast office blocks (with thin dark frame + lit/unlit depth!)
    let hasWin = $Extra.y > 0.05 && bldH > (1.0 - $Extra.y);
    let inWin = hasWin && fy > 0.22 && fy < 0.84 && fx > 0.12 && fx < 0.88;
    if (inWin) {
        // Slim anodized dark sub-mullion inside precast window bay
        if (abs(fx - 0.5) < 0.028 || fy < 0.25 || fy > 0.81) {
            o.base = vec3<f32>(0.04, 0.044, 0.05);
            o.roughness = 0.36;
            o.metallic = 0.65;
            return o;
        }
        let cellH = wk_hash(i32(floor(uCoord / pW)), i32(floor(p.y / pH)), 17);
        let cellH2 = wk_hash(i32(floor(uCoord / pW)) + 13, i32(floor(p.y / pH)) + 7, 23);
        let ndvG = clamp(dot(ng, i.view), 0.0, 1.0);
        let nPane = normalize(ng + tDir * ((cellH - 0.5) * 0.020 * ndvG) + vec3<f32>(0.0, 1.0, 0.0) * ((cellH2 - 0.5) * 0.016 * ndvG));
        o.base = vec3<f32>(0.004, 0.008, 0.014);
        let distSpecAA = clamp(exp2(i.lod) * 0.55, 0.0, 0.024);
        o.roughness = mix(0.022 + 0.020 * cellH + distSpecAA, 0.068, pow(1.0 - ndvG, 3.0));
        o.metallic = 0.04;
        o.specular = 0.94;
        o.normal = nPane;
        let ndv = clamp(dot(nPane, i.view), 0.0, 1.0);
        let transmit = 1.0 - (0.08 + 0.92 * pow(1.0 - ndv, 5.0));
        // M16: Soft architectural interior depth gradient + slatted Venetian blind shadow (zero harsh white stripes!)
        let lit = smoothstep(0.45, 0.78, cellH);
        let blindY = 0.52 + 0.28 * cellH2;
        let blindShade = select(1.0, 0.42 + 0.24 * sin(fy * 58.0), fy > blindY && cellH < 0.72);
        let roomGrad = (0.35 + 0.65 * smoothstep(0.24, 0.82, fy)) * blindShade;
        let wCol = select(vec3<f32>(0.84, 0.92, 1.0), vec3<f32>(1.0, 0.86, 0.64), cellH2 < 0.48);
        o.emissive = wCol * (20.0 + 95.0 * lit) * roomGrad * transmit;
        return o;
    }

    // M16: Expanded Architectural Stone/Concrete/Brick Material Spectrum + Macro Building-Scale Vertical Weathering!
    // Per-building tint spectrum (cool grey granite, warm buff limestone, architectural concrete, aged dark brick)
    // + base street grime (y < 14 m), mid-facade rainwater drip streaks & cornice-lip AO!
    let bldSpecH = wk_hash(i32(floor(p.x / 32.0)), i32(floor(p.z / 32.0)), 31);
    let specTint = mix(
        mix(vec3<f32>(0.90, 0.94, 0.99), vec3<f32>(1.06, 1.01, 0.93), smoothstep(0.15, 0.55, bldSpecH)),
        vec3<f32>(0.96, 0.88, 0.82),
        smoothstep(0.65, 0.95, bldSpecH)
    );
    let smoothTex = mix(vec3<f32>(0.80, 0.80, 0.80), texC, 0.58);
    var col = $Tint.rgb * specTint * smoothTex * (0.88 + 0.22 * bldH) * (0.94 + 0.12 * panelId);
    // Macro building-scale weathering: subtle base splashback grime, fast single-tap vertical rain streaks & cornice AO
    let baseWeather = mix(0.84, 1.0, smoothstep(0.5, 14.0, p.y));
    let rainStreak = select(0.25, smoothstep(0.45, 0.85, wk_vnoise(vec2<f32>(uCoord * 0.72, p.y * 0.06))), i.near);
    let corniceAO = 0.85 + 0.15 * smoothstep(0.98, 0.72, fy);
    col *= baseWeather * (1.0 - 0.15 * rainStreak) * corniceAO;
    col = mix(col, vec3<f32>(0.022, 0.025, 0.030), joint * (0.76 + 0.20 * $Extra.z));

    var roughVal = clamp(mix($Grid.z, texR * $Grid.z, 0.58), 0.44, 0.95);
    var nOut = ng - tDir * (seamV * 0.14) - vec3<f32>(0.0, 1.0, 0.0) * (seamH * 0.14);
    if (detailW > 0.02 && i.near) {
        // High-frequency BC3 VT detail normal & roughness lookup (4.2x detail scale!)
        let dUv = uv * 4.2;
        let dNorm = msample(m, i, $NormMap, dUv, k * 4.2).xyz * 2.0 - 1.0;
        let dRough = msample(m, i, $RoughMap, dUv, k * 4.2).g;
        // Concrete air-bubble pores & architectural formwork tie-rod cone holes (24 mm pockets on precast panels)
        let pore = wk_vnoise(vec2<f32>(uCoord * 46.0, p.y * 46.0));
        let porePit = smoothstep(0.76, 0.94, pore);
        let tu = abs(fract(fx * 2.0) - 0.5) * (pW * 0.5);
        let tv = abs(fract(fy * 2.0) - 0.5) * (pH * 0.5);
        let tieHole = select(0.0, 1.0 - smoothstep(0.008, 0.017, length(vec2<f32>(tu, tv))), $Extra.z > 0.5);
        col *= 1.0 - detailW * (0.14 * porePit + 0.48 * tieHole);
        roughVal = clamp(roughVal + detailW * ((dRough - 0.5) * 0.16 + 0.12 * porePit + 0.22 * joint), 0.38, 0.97);
        nOut += (tDir * dNorm.x + vec3<f32>(0.0, 1.0, 0.0) * dNorm.y) * (0.14 * detailW);
    }

    o.base = col;
    o.roughness = roughVal;
    o.metallic = $Grid.w;
    o.specular = 0.40;
    o.normal = normalize(nOut);
  `,
});

// ---------------------------------------------------------------- 6. Backlit Alpha-Cutout Botanical Foliage Shader (true serrated leaves + sunlit translucency!)
// Base leaf silhouette & colour come from `foliageCard.map` (`leafTex`), enabling ThreeRT 2-bit `Stream::Cutouts`
// hardware ray micromaps while preserving full world-space autumn bough variation & sunlit translucency!
const WALK_FOLIAGE = new MaterialFunction("walk_foliage", {
  params: { SunDir: [0.45, 0.58, 0.68, 0], BacklitNits: 140 },
  helpers: WALK_NOISE,
  code: `
    // Per-bough organic autumn-sunlit color variation based on world position
    let wv = wk_fbm(i.wp.xz * 0.55 + vec2<f32>(i.wp.y * 0.4, 2.3));
    let sunCrown = smoothstep(3.8, 9.2, i.wp.y);
    var col = base.base * mix(vec3<f32>(0.88, 0.94, 0.85), vec3<f32>(1.18, 1.04, 0.72), wv * (0.45 + 0.55 * sunCrown));
    o.base = col;
    o.roughness = 0.48;
    o.metallic = 0.0;
    o.specular = 0.35;
    // Physical backlit leaf translucency: sunlit yellow-green scatter when looking toward/across the sun!
    if ($BacklitNits > 0.1 && i.near) {
        let sdir = normalize($SunDir.xyz);
        let back = pow(clamp(dot(-i.view, sdir) * 0.55 + 0.45, 0.0, 1.0), 2.0);
        let skyUp = 0.35 + 0.65 * sunCrown;
        o.emissive = col * vec3<f32>(1.25, 1.18, 0.62) * (back * skyUp) * $BacklitNits * i.power;
    }
  `,
});

// ---------------------------------------------------------------- 7. Woven Draped Canvas Awning Shader (subtle cloth weave + warm sunlit backlit glow)
const WALK_CANVAS = new MaterialFunction("walk_canvas", {
  params: { Tint: [0.88, 0.82, 0.70, 1], BacklitNits: 55 },
  helpers: WALK_NOISE,
  code: `
    let p = i.wp;
    let f = wk_fbm(p.xz * 1.4 + vec2<f32>(p.y * 2.0, 0.7));
    // Fine woven canvas warp & weft texture
    let weave = 0.95 + 0.05 * sin(p.z * 210.0) * sin((p.x + p.y) * 210.0);
    // Subtle grime near top roller seam & outer drip hem
    var col = $Tint.rgb * weave * (0.86 + 0.20 * f);
    var rough = 0.86;
    let wet = clamp(0.65 * i.wetness, 0.0, 1.0);
    if (wet > 0.0) {
        col *= mix(1.0, 0.55, wet);
        rough = mix(rough, 0.35, wet);
    }
    o.base = col;
    o.roughness = rough;
    o.metallic = 0.0;
    o.specular = 0.25;
    // Warm sunlit canvas translucency seen from underneath during daytime!
    if ($BacklitNits > 0.1 && i.ng.y < 0.1) {
        o.emissive = col * vec3<f32>(1.15, 1.05, 0.86) * $BacklitNits;
    }
  `,
});

// ---------------------------------------------------------------- 8. Real 3D Recessed Upper Window Glass (crisp sky/environment reflection + interior curtains/blinds!)
const WALK_WINDOW_GLASS = new MaterialFunction("walk_window_glass", {
  params: { InteriorNits: 50, NightNits: 0 },
  textures: ["IntTex"],
  helpers: WALK_NOISE,
  code: `
    let t = msample_color(m, i, $IntTex, i.uv, exp2(i.uvd)).rgb;
    // Physically-inspired dielectric glass: smooth dark mirror surface (roughness 0.03) reflects the blue sky &
    // opposite facades via real ray-traced specular, while emitting the sunlit curtain/blind interior visible through it!
    let ndv = clamp(dot(i.ng, i.view), 0.0, 1.0);
    let transmit = 1.0 - pow(1.0 - ndv, 4.0) * 0.82;
    o.base = vec3<f32>(0.015, 0.02, 0.028);
    o.roughness = 0.032;
    o.metallic = 0.0;
    o.specular = 0.72;
    // Day interior visibility vs Night warm lit rooms (hashed per window world cell!)
    let wid = wk_hash(i32(floor(i.wp.z * 0.55)), i32(floor(i.wp.y * 0.35)), i32(floor(i.wp.x)));
    if ($NightNits > 0.5) {
        let on = select(0.08, 1.0, wid < 0.58);
        let warm = select(vec3<f32>(0.85, 0.92, 1.0), vec3<f32>(1.0, 0.82, 0.56), wid < 0.42);
        o.emissive = t * warm * $NightNits * on * transmit * i.power;
    } else {
        o.emissive = t * $InteriorNits * transmit;
    }
  `,
});

// ---------------------------------------------------------------- 9. Micro-Weathered Chipped Black Enamel Cast Iron (streetlamp pedestal & base: chipped paint revealing bare steel & rust!)
const WALK_CHIPPED_IRON = new MaterialFunction("walk_chipped_iron", {
  params: { Tint: [0.028, 0.032, 0.036, 1] },
  textures: ["RoughMap", "NormMap"],
  helpers: WALK_NOISE,
  code: `
    let p = i.wp;
    let ng = i.ng;
    let uv = vec2<f32>(p.x + p.z, p.y) * 2.4;
    let pit = msample(m, i, $RoughMap, uv, 2.4).g;
    var n = o.normal;
    if (i.near) {
        let tn = msample(m, i, $NormMap, uv, 2.4).xyz * 2.0 - 1.0;
        n = tangent_normal(i, vec3<f32>(tn.x * 0.45, tn.y * 0.45, tn.z));
    }

    let fSpeck = wk_vnoise(vec2<f32>((p.x + p.z) * 85.0, p.y * 78.0));
    let fScratch = wk_fbm(vec2<f32>((p.x + p.z) * 32.0, p.y * 22.0));
    let fGrime = wk_fbm(vec2<f32>((p.x + p.z) * 5.0, p.y * 4.0));
    // Crisp sparse micro enamel flecks & fine lower-pedestal scuffing (deep glossy-satin black cast iron!)
    let lowWear = 1.0 - smoothstep(0.16, 0.72, p.y);
    let edgeHint = 1.0 - abs(ng.y);
    let chipNoise = fSpeck * 0.62 + fScratch * 0.38;
    let chipMask = smoothstep(0.79 - 0.08 * lowWear, 0.87 - 0.06 * lowWear, chipNoise) * (0.35 + 0.65 * edgeHint);
    let rustMask = smoothstep(0.46, 0.74, fGrime) * (1.0 - smoothstep(0.15, 0.42, p.y)) * 0.72;

    var col = $Tint.rgb * (0.78 + 0.36 * pit);
    var rough = mix(0.20, 0.36, pit);
    var metal = 0.76;

    // Crisp bright metallic micro-chips & scuffed enamel edges (matching real weathered Japanese cast-iron lamp!)
    col = mix(col, vec3<f32>(0.44, 0.42, 0.39), chipMask * 0.85);
    rough = mix(rough, 0.30, chipMask);
    metal = mix(metal, 0.94, chipMask);

    // Warm oxidized rust & dusty mortar patina tightly around base flange & anchor bolts
    col = mix(col, vec3<f32>(0.22, 0.11, 0.055), rustMask);
    rough = mix(rough, 0.84, rustMask);
    metal = mix(metal, 0.22, rustMask);

    let wet = clamp(0.7 * i.wetness, 0.0, 1.0);
    if (wet > 0.0) {
        col *= mix(1.0, 0.6, wet);
        rough = mix(rough, min(rough, 0.14), wet);
    }

    o.base = col;
    o.roughness = rough;
    o.metallic = metal;
    o.specular = 0.5;
    o.normal = n;
  `,
});

// ---------------------------------------------------------------- 10. Adaptive Ray-Traced Micro-Displaced Clay Brick Paver Shader
// Paired with ThreeRT's DISPLACED_BRICK_SLAB: reads `i.uv.x` (per-brick kiln hash) and `i.uv.y` (3D recessed sandy mortar mask)!
const WALK_HERO_BRICK = new MaterialFunction("walk_hero_brick", {
  params: { Scale: 1.0 },
  textures: ["RoughMap", "NormMap"],
  helpers: WALK_NOISE,
  code: `
    let p = i.wp;
    let ng = i.ng;
    let uv = p.xz * 2.4;
    let roughTex = msample(m, i, $RoughMap, uv, 2.4).g;
    var n = o.normal;
    if (i.near) {
        let tn = msample(m, i, $NormMap, uv, 2.4).xyz * 2.0 - 1.0;
        let pn = tangent_normal(i, vec3<f32>(tn.x * 0.45, tn.y * 0.45, tn.z));
        if (dot(pn, ng) > 0.05) { n = pn; }
    }

    // Per-brick deterministic hash & exact 3D recessed mortar trench factor directly from DISPLACED_BRICK_SLAB (GOut.attr)!
    let h1 = i.uv.x;
    let mortar = clamp(i.uv.y, 0.0, 1.0);
    let h2 = wk_vnoise(floor(p.xz * vec2<f32>(4.72, 9.61)) * 1.37);

    // Rich kiln-fired Japanese sidewalk clay bricks: warm terracotta, weathered red-brown, granite-buff, dark clinker brick
    var brickCol = vec3<f32>(0.24, 0.132, 0.102);
    if (h1 < 0.24) { brickCol = vec3<f32>(0.175, 0.108, 0.088); }
    else if (h1 < 0.50) { brickCol = vec3<f32>(0.215, 0.158, 0.128); }
    else if (h1 < 0.72) { brickCol = vec3<f32>(0.138, 0.122, 0.110); }
    else { brickCol = vec3<f32>(0.275, 0.148, 0.108); }
    brickCol *= 0.76 + 0.44 * h2;

    // Fine mineral grit, kiln speckles & lighter scuffed clay bevel edges
    let grit = wk_vnoise(p.xz * 82.0);
    let micro = wk_fbm(p.xz * 14.0);
    brickCol *= 0.84 + 0.30 * grit;
    let edgeWear = (1.0 - clamp(ng.y, 0.0, 1.0)) * (1.0 - mortar);
    brickCol = mix(brickCol, brickCol * 1.18 + vec3<f32>(0.022, 0.018, 0.014), edgeWear * 0.45);

    // Sand-filled mortar joints with gritty buff-grey mineral sand & organic moss flecks (realistic filled masonry!)
    let sandNoise = wk_vnoise(p.xz * 145.0);
    let mossHint = smoothstep(0.54, 0.82, wk_fbm(p.xz * 4.5));
    var mortarCol = vec3<f32>(0.155, 0.142, 0.122) * (0.76 + 0.46 * sandNoise);
    mortarCol = mix(mortarCol, vec3<f32>(0.065, 0.095, 0.042), mossHint * 0.52);

    var col = mix(brickCol, mortarCol, smoothstep(0.20, 0.80, mortar));
    col *= 0.88 + 0.20 * micro;

    var rough = mix(mix(0.64, 0.90, roughTex), 0.97, mortar);
    let wet = clamp(0.85 * i.wetness, 0.0, 1.0);
    if (wet > 0.0) {
        col *= mix(1.0, 0.48, wet);
        rough = mix(rough, min(rough, 0.14), wet);
        n = normalize(mix(n, ng, 0.42 * wet));
    }

    o.base = col;
    o.roughness = rough;
    o.metallic = 0.0;
    o.specular = 0.46;
    o.normal = n;
  `,
});

export interface StreetMaterials extends ModularFacadeMaterials {
  // Ground
  asphalt: MeshStandardMaterial;
  sidewalk: MeshStandardMaterial;
  heroBrick: MeshStandardMaterial;
  curb: MeshStandardMaterial;
  gutterConcrete: MeshStandardMaterial;
  alleyStone: MeshStandardMaterial;
  tactileYellow: MeshStandardMaterial;
  mortarSeam: MeshStandardMaterial;
  // Upper Facades (hero foreground uses real 3D recessed windows; backdrop uses procedural windows)
  brickWarm: SurfaceMaterial;
  brickDark: SurfaceMaterial;
  brickWhite: SurfaceMaterial;
  tileCream: SurfaceMaterial;
  tileSlate: SurfaceMaterial;
  concreteArch: SurfaceMaterial;
  plasterBeige: SurfaceMaterial;
  stuccoWhite: SurfaceMaterial;
  claddingDark: SurfaceMaterial;
  // Hero foreground facades WITHOUT flat shader windows (because they get real 3D recessed window bays!)
  heroBrickWarm: MeshStandardMaterial;
  heroBrickDark: MeshStandardMaterial;
  heroStuccoRough: MeshStandardMaterial;
  heroTileCream: MeshStandardMaterial;
  heroConcreteArch: MeshStandardMaterial;
  // Architectural trims & roofs
  cedarWood: MeshStandardMaterial;
  darkWood: MeshStandardMaterial;
  roofTile: SurfaceMaterial;
  shutterMetal: SurfaceMaterial;
  plasterTrim: MeshStandardMaterial;
  concreteTrim: MeshStandardMaterial;
  // Draped woven canvas awnings
  canvasCream: MeshStandardMaterial;
  canvasTeal: MeshStandardMaterial;
  canvasBurgundy: MeshStandardMaterial;
  // 3D Recessed Upper Window Glass & WGSL Ray-Box 3D Interior Parallax Windows
  upperWindowGlass: MeshStandardMaterial;
  interiorParallaxHero: InteriorParallaxMaterial;
  interiorParallaxOffice: InteriorParallaxMaterial;
  interiorParallaxMidrise: InteriorParallaxMaterial;
  // Botanical Foliage & Bark
  foliageCard: MeshStandardMaterial;
  bark: SurfaceMaterial;
  soil: MeshStandardMaterial;
  fallenLeafMats: MeshStandardMaterial[];
  leafMats: MeshStandardMaterial[];
  // Metals, glass, interiors
  darkIron: MeshStandardMaterial;
  castIronWeathered: MeshStandardMaterial;
  rustBoltSteel: MeshStandardMaterial;
  anodizedBronze: MeshStandardMaterial;
  brushedSteel: MeshStandardMaterial;
  warmBrass: MeshStandardMaterial;
  shopGlass: MeshStandardMaterial;
  darkFrame: MeshStandardMaterial;
  interiorWood: MeshStandardMaterial;
  interiorPlaster: MeshStandardMaterial;
  // Atlas materials
  atlasMatte: MeshStandardMaterial;
  atlasFabric: MeshStandardMaterial;
  atlasSignLit: MeshStandardMaterial;
  atlasInteriorLit: MeshStandardMaterial;
  atlasVendingLit: MeshStandardMaterial;
  atlasLanternWarm: MeshStandardMaterial;
  atlasLanternRed: MeshStandardMaterial;
  // Pure emitters
  streetLampGlobe: MeshStandardMaterial;
  cafePendant: MeshStandardMaterial;
  warmBulb: MeshStandardMaterial;
  signalWalk: MeshStandardMaterial;
  signalStop: MeshStandardMaterial;
  aviationRed: MeshStandardMaterial;
  // Shinjuku Skyline & 3D Mid-Rise PBR materials
  skyGlassBlue: MeshStandardMaterial;
  skyGlassSilver: MeshStandardMaterial;
  skyGlassEmerald: MeshStandardMaterial;
  skyPrecastMetro: MeshStandardMaterial;
  skyPrecastIvory: MeshStandardMaterial;
  skyCocoonDiagrid: MeshStandardMaterial;
  tokyoGlassCore: MeshStandardMaterial;
  tokyoGlassDark: MeshStandardMaterial;
  tokyoMidWhite: MeshStandardMaterial;
  tokyoMidCream: MeshStandardMaterial;
  tokyoMidBrown: MeshStandardMaterial;
  tokyoMidGrey: MeshStandardMaterial;
  tokyoMidCornerGlass: MeshStandardMaterial;
  tokyoMidTerracotta: MeshStandardMaterial;
  tokyoMidTaupe: MeshStandardMaterial;
  tokyoMidSlate: MeshStandardMaterial;
  tokyoDarkTrim: MeshStandardMaterial;
  tokyoRoofDeck: MeshStandardMaterial;
  tokyoParapet: MeshStandardMaterial;
  tokyoHvacWhite: MeshStandardMaterial;
  tokyoHvacSteel: MeshStandardMaterial;
  tokyoPipeSilver: MeshStandardMaterial;
  tokyoFoliageCard: MeshStandardMaterial;
  tokyoAwningRed: MeshStandardMaterial;
  tokyoAwningBlue: MeshStandardMaterial;
  tokyoBusGreen: MeshStandardMaterial;
  tokyoBayWater: MeshStandardMaterial;
  skylineSignMat: MeshStandardMaterial;
  mtFujiMat: MeshStandardMaterial;
  tokyoAvenueMat: MeshStandardMaterial;
  farSprawlMat: MeshStandardMaterial;
  // Meshy PBR Tokyo Architectural Archetype Materials (shared across L0..L4 QEM LOD levels)
  meshy_jp_apt_cream_5f: SurfaceMaterial;
  meshy_jp_apt_brick_6f: SurfaceMaterial;
  meshy_jp_apt_grey_7f: SurfaceMaterial;
  meshy_jp_office_midrise_8f: SurfaceMaterial;
  meshy_jp_commercial_back_4f: SurfaceMaterial;
  meshy_jp_machiya_alley_3f: SurfaceMaterial;
  meshy_jp_house_kawara_2f_a: SurfaceMaterial;
  meshy_jp_house_kawara_2f_b: SurfaceMaterial;
  // Tracked groups + dynamic shader updaters
  facadeMats: MeshStandardMaterial[];
  nightSignMats: MeshStandardMaterial[];
  interiorEmitMats: MeshStandardMaterial[];
  lampEmitMats: MeshStandardMaterial[];
  updateDaylightShaders: (sunDir: [number, number, number], leafBacklit: number, canvasBacklit: number, winDayNits: number, winNightNits: number) => void;
}

export function createStreetMaterials(): StreetMaterials {
  const atlasTex = new Texture("tex/street-atlas.png", "srgb");
  atlasTex.wrap = "clamp";
  const skySignTex = new Texture("tex/skyline-signs.png", "srgb");
  skySignTex.wrap = "clamp";
  const leafTex = new Texture("tex/leaf-cluster.png", "srgb");
  leafTex.wrap = "clamp";
  const winIntTex = new Texture("tex/window-interiors.png", "srgb");
  winIntTex.wrap = "clamp";

  // 1. Coupled Coarse Asphalt (rich textured charcoal Japanese roadway — makes dappled tree shadows pop!)
  const asphalt = new MeshStandardMaterial({ name: "asphalt" });
  asphalt.shader = WALK_ASPHALT.with(
    { Scale: 3.0, PuddleAmount: 0.58, PuddleScale: 3.6, Tint: [0.18, 0.19, 0.21, 1] },
    { Map: phTex("asphalt_02", "diff", "2k"), RoughMap: phTex("asphalt_02", "rough", "2k"), NormMap: phTex("asphalt_02", "nor_gl", "2k") },
  );

  // 2. Coupled Running-Bond Clay Brick Sidewalk Pavers (authentic warm dusty Tokyo sidewalk bricks!)
  const sidewalk = new MeshStandardMaterial({ name: "sidewalk" });
  sidewalk.shader = WALK_SIDEWALK.with(
    { Scale: 1.55, PuddleAmount: 0.28, PuddleScale: 2.8, Tint: [0.88, 0.80, 0.75, 1] },
    {
      Map: phTex("brick_wall_10", "diff", "2k"),
      RoughMap: phTex("brick_wall_10", "rough", "2k"),
      NormMap: phTex("brick_wall_10", "nor_gl", "2k"),
    },
  );

  const heroBrick = new MeshStandardMaterial({ name: "heroBrick" });
  heroBrick.shader = WALK_HERO_BRICK.with(
    { Scale: 1.0 },
    { RoughMap: phTex("brushed_concrete", "rough", "2k"), NormMap: phTex("brushed_concrete", "nor_gl", "2k") },
  );

  // 3. Alley Cobblestone Paving
  const alleyStone = new MeshStandardMaterial({ name: "alleyStone" });
  alleyStone.shader = WALK_SIDEWALK.with(
    { Scale: 1.5, PuddleAmount: 0.45, PuddleScale: 2.2, Tint: [0.56, 0.55, 0.54, 1] },
    { Map: phTex("square_tiles", "diff", "2k"), RoughMap: phTex("square_tiles", "rough", "2k"), NormMap: phTex("square_tiles", "nor_gl", "2k") },
  );

  // 4. Segmented Granite Curbstone & L-Gutter Concrete (pure fine-grain stone, zero form-tie dots!)
  const curb = new MeshStandardMaterial({ name: "curb" });
  curb.shader = WALK_CURB.with(
    { Scale: 1.4, Tint: [0.68, 0.67, 0.64, 1] },
    { Map: phTex("brushed_concrete", "diff", "2k"), RoughMap: phTex("brushed_concrete", "rough", "2k"), NormMap: phTex("brushed_concrete", "nor_gl", "2k") },
  );

  const gutterConcrete = new MeshStandardMaterial({ name: "gutterConcrete" });
  gutterConcrete.shader = WALK_CURB.with(
    { Scale: 1.6, Tint: [0.58, 0.57, 0.55, 1] },
    { Map: phTex("brushed_concrete", "diff", "2k"), RoughMap: phTex("brushed_concrete", "rough", "2k"), NormMap: phTex("brushed_concrete", "nor_gl", "2k") },
  );

  // 5. Muted Sun-Faded Japanese Tactile Paving (点字ブロック)
  const tactileYellow = new MeshStandardMaterial({ name: "tactileYellow" });
  tactileYellow.shader = WALK_TACTILE.with({ Tint: [0.56, 0.45, 0.17, 1] });

  const mortarSeam = new MeshStandardMaterial({ name: "mortarSeam", color: 0x171819, roughness: 0.92, metalness: 0.0 });

  // Backdrop Facades (procedural interior-mapped windows for distant towers/mid-rises)
  const makeFacade = (
    name: string,
    texId: string,
    res: "1k" | "2k",
    color: [number, number, number],
    worldScale: number,
    win: Partial<FacadeWindows>,
  ) =>
    new SurfaceMaterial({
      name,
      ...phSet(texId, res),
      color,
      roughness: 0.95,
      worldScale,
      wet: 0.35,
      grime: { amount: 0.3, scale: 3.2 },
      windows: facadeWindows({
        floorHeight: 3.2,
        bayWidth: 2.3,
        windowWidth: 1.4,
        windowHeight: 1.65,
        groundHeight: 3.85,
        sill: 0.85,
        litChance: 0.56,
        brightness: 55,
        top: 24,
        ...win,
      }),
    });

  const brickWarm = makeFacade("brickWarm", "brick_wall_10", "2k", [0.88, 0.78, 0.72], 2.2, { floorHeight: 3.3, bayWidth: 2.4, windowWidth: 1.35, windowHeight: 1.75, groundHeight: 4.0, seed: 1.1 });
  const brickDark = makeFacade("brickDark", "brown_brick_02", "2k", [0.76, 0.7, 0.66], 2.1, { floorHeight: 3.2, bayWidth: 2.2, windowWidth: 1.25, windowHeight: 1.6, groundHeight: 3.9, seed: 2.7 });
  const brickWhite = makeFacade("brickWhite", "painted_brick", "2k", [0.86, 0.84, 0.8], 2.2, { floorHeight: 3.1, bayWidth: 2.1, windowWidth: 1.25, windowHeight: 1.55, groundHeight: 3.8, seed: 3.9 });
  const tileCream = makeFacade("tileCream", "rectangular_facade_tiles", "1k", [0.9, 0.86, 0.8], 1.8, { floorHeight: 3.15, bayWidth: 2.35, windowWidth: 1.45, windowHeight: 1.6, groundHeight: 3.9, seed: 4.5 });
  const tileSlate = makeFacade("tileSlate", "concrete_tile_facade", "1k", [0.68, 0.7, 0.74], 2.2, { floorHeight: 3.4, bayWidth: 2.6, windowWidth: 1.7, windowHeight: 1.8, groundHeight: 4.2, seed: 5.3 });
  const concreteArch = makeFacade("concreteArch", "precast_concrete_wall", "1k", [0.84, 0.85, 0.86], 2.8, { floorHeight: 3.5, bayWidth: 2.8, windowWidth: 1.9, windowHeight: 1.9, groundHeight: 4.1, seed: 6.2 });
  const plasterBeige = makeFacade("plasterBeige", "beige_wall_001", "1k", [0.92, 0.88, 0.81], 2.6, { floorHeight: 3.1, bayWidth: 2.15, windowWidth: 1.25, windowHeight: 1.55, groundHeight: 3.7, seed: 7.4 });
  const stuccoWhite = makeFacade("stuccoWhite", "white_stucco", "2k", [0.92, 0.9, 0.86], 2.5, { floorHeight: 3.0, bayWidth: 2.0, windowWidth: 1.15, windowHeight: 1.45, groundHeight: 3.6, seed: 8.8 });
  const claddingDark = makeFacade("claddingDark", "exterior_wall_cladding", "1k", [0.55, 0.58, 0.62], 2.0, { floorHeight: 3.3, bayWidth: 2.5, windowWidth: 1.65, windowHeight: 1.75, groundHeight: 4.0, seed: 9.6 });

  // Coupled Ground-Level Trims & Hero Upper Facades (NO flat shader windows — paired with real 3D recessed window bays!)
  const makeCoupledWall = (name: string, texId: string, res: "1k" | "2k", tint: [number, number, number], scale: number, wet = 0.42, footH = 0.72) => {
    const m = new MeshStandardMaterial({ name });
    m.shader = WALK_WALL_COUPLED.with(
      { Scale: scale, Tint: [tint[0], tint[1], tint[2], 1], Wet: wet, FootH: footH },
      { Map: phTex(texId, "diff", res), RoughMap: phTex(texId, "rough", res), NormMap: phTex(texId, "nor_gl", res) },
    );
    return m;
  };

  const heroBrickWarm = makeCoupledWall("heroBrickWarm", "brick_wall_10", "2k", [0.85, 0.76, 0.68], 2.2, 0.35, 0.0);
  const heroBrickDark = makeCoupledWall("heroBrickDark", "brown_brick_02", "2k", [0.78, 0.72, 0.66], 2.1, 0.35, 0.0);
  const heroStuccoRough = makeCoupledWall("heroStuccoRough", "worn_cracked_plaster", "2k", [0.86, 0.83, 0.78], 2.6, 0.35, 0.0);
  const heroTileCream = makeCoupledWall("heroTileCream", "rectangular_facade_tiles", "1k", [0.88, 0.84, 0.78], 1.8, 0.35, 0.0);
  const heroConcreteArch = makeCoupledWall("heroConcreteArch", "precast_concrete_wall", "1k", [0.82, 0.81, 0.79], 2.8, 0.35, 0.0);

  const cedarWood = makeCoupledWall("cedarWood", "japanese_cedar_planks", "2k", [0.88, 0.76, 0.62], 1.8, 0.36, 0.62);
  const darkWood = makeCoupledWall("darkWood", "dark_wooden_planks", "2k", [0.54, 0.44, 0.36], 1.8, 0.40, 0.68);
  const plasterTrim = makeCoupledWall("plasterTrim", "grey_plaster_02", "2k", [0.76, 0.74, 0.70], 2.4, 0.44, 0.78);
  const concreteTrim = makeCoupledWall("concreteTrim", "brushed_concrete", "2k", [0.66, 0.65, 0.62], 2.0, 0.52, 0.65);

  const roofTile = new SurfaceMaterial({
    name: "roofTile",
    ...phSet("grey_roof_tiles", "2k"),
    color: [0.46, 0.48, 0.52],
    roughness: 0.65,
    worldScale: 1.5,
    wet: 0.75,
    grime: { amount: 0.28, scale: 2.0 },
  });

  const shutterMetal = new SurfaceMaterial({
    name: "shutterMetal",
    ...phSet("painted_metal_shutter", "1k"),
    color: [0.68, 0.7, 0.72],
    roughness: 0.52,
    metalness: 0.4,
    worldScale: 1.8,
    wet: 0.4,
  });

  // Draped Woven Canvas Awnings (cream cafe canvas, muted teal florist canvas, deep burgundy ramen canvas!)
  const makeCanvas = (name: string, tint: [number, number, number]) => {
    const m = new MeshStandardMaterial({ name, side: "double" });
    m.shader = WALK_CANVAS.with({ Tint: [tint[0], tint[1], tint[2], 1], BacklitNits: 45 });
    return m;
  };
  const canvasCream = makeCanvas("canvasCream", [0.90, 0.83, 0.71]);
  const canvasTeal = makeCanvas("canvasTeal", [0.24, 0.38, 0.34]);
  const canvasBurgundy = makeCanvas("canvasBurgundy", [0.46, 0.17, 0.18]);

  // 3D Recessed Upper Window Glass (sky reflection + interior curtains/blinds!)
  const upperWindowGlass = new MeshStandardMaterial({ name: "upperWindowGlass" });
  upperWindowGlass.shader = WALK_WINDOW_GLASS.with({ InteriorNits: 48, NightNits: 0 }, { IntTex: winIntTex });

  // M2: True WGSL Ray-Box 3D Interior Parallax Window Materials (Hero 3D Casements, T-Junction Office Tower, Corridor Mid-Rises)
  const interiorParallaxHero = new InteriorParallaxMaterial({
    name: "interiorParallaxHero",
    roomWidth: 2.35,
    roomHeight: 3.15,
    roomDepth: 3.4,
    groundOffset: 3.90,
    litFraction: 0.30,
    nightNits: 95,
    dayAmbientNits: 75,
    seed: 1.7,
    perimeterGasket: true,
    blindChance: 0.44,
    warmBias: 0.68,
    roughness: 0.026,
    specular: 0.80,
  });
  const interiorParallaxOffice = new InteriorParallaxMaterial({
    name: "interiorParallaxOffice",
    roomWidth: 3.0,
    roomHeight: 3.45,
    roomDepth: 3.85,
    groundOffset: 5.20,
    litFraction: 0.34,
    nightNits: 105,
    dayAmbientNits: 80,
    seed: 4.3,
    perimeterGasket: true,
    blindChance: 0.50,
    warmBias: 0.34,
    roughness: 0.024,
    specular: 0.84,
  });
  const interiorParallaxMidrise = new InteriorParallaxMaterial({
    name: "interiorParallaxMidrise",
    roomWidth: 3.1,
    roomHeight: 3.35,
    roomDepth: 3.55,
    groundOffset: 0.0,
    litFraction: 0.28,
    nightNits: 90,
    dayAmbientNits: 65,
    seed: 8.9,
    perimeterGasket: false,
    blindChance: 0.48,
    warmBias: 0.54,
    roughness: 0.028,
    specular: 0.80,
    emitterSampling: false,
  });

  // M2: Sub-Millimeter (0.430 mm/px) Modular Tokyo Facade Kit Materials
  const modKit = createModularFacadeMaterials(phTex);

  // Alpha-Cutout Backlit Botanical Foliage Card (zelkova leaf boughs)
  const foliageCard = new MeshStandardMaterial({ name: "foliageCard", map: leafTex, alphaTest: 0.42, side: "double" });
  foliageCard.shader = WALK_FOLIAGE.with({ SunDir: [0.45, 0.58, 0.68, 0], BacklitNits: 140 });

  // Gnarled PBR Tree Bark (scanned weathered wood relief + lichen/grime!)
  const bark = new SurfaceMaterial({
    name: "bark",
    ...phSet("wood_peeling_paint_weathered", "2k"),
    color: [0.36, 0.31, 0.25],
    roughness: 0.94,
    worldScale: 0.9,
    wet: 0.45,
    grime: { amount: 0.55, scale: 0.7 },
  });
  const soil = new MeshStandardMaterial({ name: "soil", color: 0x2a2119, roughness: 0.96 });
  const fallenLeafMats = [0x8b6b2e, 0xa8762c, 0x6e592d, 0x5c692e].map((hex, i) => {
    const m = new MeshStandardMaterial({ name: `fallenLeaf_${i}`, color: hex, roughness: 0.72, side: "double" });
    return m;
  });
  const leafMats = [0x3d5c2e, 0x4f7337, 0x63823d, 0x878d36, 0xb88b2e].map((hex, idx) => {
    const m = new MeshStandardMaterial({ name: `leaf_${idx}`, color: hex, roughness: 0.62, side: "double" });
    return m;
  });

  // Metals, weathered chipped black enamel cast iron (streetlamps!), oxidized bolt steel
  const darkIron = new MeshStandardMaterial({ name: "darkIron" });
  darkIron.shader = WALK_CHIPPED_IRON.with(
    { Tint: [0.032, 0.035, 0.040, 1] },
    { RoughMap: phTex("brushed_concrete", "rough", "2k"), NormMap: phTex("brushed_concrete", "nor_gl", "2k") },
  );
  const castIronWeathered = new SurfaceMaterial({
    name: "castIronWeathered",
    ...phSet("brushed_concrete", "2k"),
    color: [0.17, 0.16, 0.155],
    roughness: 0.58,
    metalness: 0.76,
    worldScale: 0.6,
    wet: 0.65,
    grime: { amount: 0.5, scale: 0.5 },
  });
  const rustBoltSteel = new MeshStandardMaterial({ name: "rustBoltSteel", color: 0x5c4636, roughness: 0.58, metalness: 0.68 });
  const anodizedBronze = new MeshStandardMaterial({ name: "anodizedBronze", color: 0x3b2f26, roughness: 0.36, metalness: 0.72 });
  const brushedSteel = new MeshStandardMaterial({ name: "brushedSteel", color: 0xa6adb2, roughness: 0.34, metalness: 0.86 });
  const warmBrass = new MeshStandardMaterial({ name: "warmBrass", color: 0xc29c59, roughness: 0.3, metalness: 0.85 });
  const darkFrame = new MeshStandardMaterial({ name: "darkFrame", color: 0x1e2022, roughness: 0.48, metalness: 0.45 });
  const shopGlass = new MeshStandardMaterial({ name: "shopGlass", color: 0x05080c, roughness: 0.04, metalness: 0.08 });
  const interiorWood = new MeshStandardMaterial({ name: "interiorWood", color: 0x6b4b32, roughness: 0.68 });
  const interiorPlaster = new MeshStandardMaterial({ name: "interiorPlaster", color: 0xd8cdb8, roughness: 0.86 });

  // Atlas materials
  const atlasMatte = new MeshStandardMaterial({ name: "atlasMatte", map: atlasTex, roughness: 0.72, metalness: 0.04 });
  const atlasFabric = new MeshStandardMaterial({ name: "atlasFabric", map: atlasTex, roughness: 0.88, side: "double" });
  const atlasSignLit = new MeshStandardMaterial({
    name: "atlasSignLit",
    map: atlasTex,
    emissiveMap: atlasTex,
    emissive: new Color(0xffffff),
    emissiveIntensity: 35,
    roughness: 0.28,
  });
  const atlasInteriorLit = new MeshStandardMaterial({
    name: "atlasInteriorLit",
    map: atlasTex,
    emissiveMap: atlasTex,
    emissive: new Color(0xffe9c8),
    emissiveIntensity: 55,
    roughness: 0.82,
  });
  const atlasVendingLit = new MeshStandardMaterial({
    name: "atlasVendingLit",
    map: atlasTex,
    emissiveMap: atlasTex,
    emissive: new Color(0xeef6ff),
    emissiveIntensity: 30,
    roughness: 0.22,
  });
  const atlasLanternWarm = new MeshStandardMaterial({
    name: "atlasLanternWarm",
    map: atlasTex,
    emissiveMap: atlasTex,
    emissive: new Color(0xffc978),
    emissiveIntensity: 180,
    roughness: 0.65,
  });
  const atlasLanternRed = new MeshStandardMaterial({
    name: "atlasLanternRed",
    map: atlasTex,
    emissiveMap: atlasTex,
    emissive: new Color(0xff6b42),
    emissiveIntensity: 170,
    roughness: 0.65,
  });

  // Pure emitters (balanced neutral-ivory municipal LED globes & restrained warm tungsten bulbs)
  const streetLampGlobe = new MeshStandardMaterial({ name: "streetLampGlobe", color: 0xf4f6f8, emissive: new Color(0xe8edf4), emissiveIntensity: 240, roughness: 0.28 });
  const cafePendant = new MeshStandardMaterial({ name: "cafePendant", color: 0xfff4e4, emissive: new Color(0xffd6a6), emissiveIntensity: 180, roughness: 0.35 });
  const warmBulb = new MeshStandardMaterial({ name: "warmBulb", color: 0xfff6ea, emissive: new Color(0xffddb4), emissiveIntensity: 220, roughness: 0.2 });
  const signalWalk = new MeshStandardMaterial({ name: "signalWalk", color: 0x12382b, emissive: new Color(0x28e8a8), emissiveIntensity: 220, roughness: 0.25 });
  const signalStop = new MeshStandardMaterial({ name: "signalStop", color: 0x381212, emissive: new Color(0xff3838), emissiveIntensity: 220, roughness: 0.25 });
  const aviationRed = new MeshStandardMaterial({ name: "aviationRed", color: 0xff2820, emissive: new Color(0xff2a1e), emissiveIntensity: 380, roughness: 0.2 });

  // Calibrated to target photo 67bd80ec at physical EV=11.62 & sunAzim=82° (warm-neutral concrete + crisp sky-reflecting dark glass!):
  const skyGlassBlue = new MeshStandardMaterial({ name: "skyGlassBlue" });
  skyGlassBlue.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.058, 0.072, 0.090, 1], ColB: [0.005, 0.013, 0.022, 1], Grid: [3.7, 1.65, 0.14, 0.048], Extra: [14, 0.80, 0, 0] });
  const skyGlassSilver = new MeshStandardMaterial({ name: "skyGlassSilver" });
  skyGlassSilver.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.165, 0.175, 0.188, 1], ColB: [0.008, 0.017, 0.028, 1], Grid: [3.6, 1.55, 0.18, 0.065], Extra: [15, 0.72, 0, 0] });
  const skyGlassEmerald = new MeshStandardMaterial({ name: "skyGlassEmerald" });
  skyGlassEmerald.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.040, 0.046, 0.048, 1], ColB: [0.004, 0.009, 0.011, 1], Grid: [3.6, 1.70, 0.14, 0.045], Extra: [12, 0.78, 0, 0] });
  const skyPrecastMetro = new MeshStandardMaterial({ name: "skyPrecastMetro" });
  skyPrecastMetro.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.165, 0.162, 0.160, 1], ColB: [0.006, 0.009, 0.013, 1], Grid: [3.8, 2.05, 0.38, 0.20], Extra: [16, 0.16, 0, 0] });
  const skyPrecastIvory = new MeshStandardMaterial({ name: "skyPrecastIvory" });
  skyPrecastIvory.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.255, 0.252, 0.248, 1], ColB: [0.007, 0.011, 0.016, 1], Grid: [3.6, 1.85, 0.40, 0.22], Extra: [14, 0.14, 0, 0] });
  const skyCocoonDiagrid = new MeshStandardMaterial({ name: "skyCocoonDiagrid" });
  skyCocoonDiagrid.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.36, 0.37, 0.39, 1], ColB: [0.008, 0.018, 0.028, 1], Grid: [0, 0, 0, 0], Extra: [0, 0, 0, 2] });

  // Recessed mirror-reflective glass core sitting INSIDE real 3D extruded floor slabs & mullions!
  const tokyoGlassCore = new MeshStandardMaterial({ name: "tokyoGlassCore" });
  tokyoGlassCore.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.11, 0.118, 0.125, 1], ColB: [0.009, 0.017, 0.025, 1], Grid: [3.35, 1.85, 0.0, 0.0], Extra: [0, 0.65, 0, 1] });
  const tokyoGlassDark = new MeshStandardMaterial({ name: "tokyoGlassDark" });
  tokyoGlassDark.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.072, 0.080, 0.088, 1], ColB: [0.006, 0.011, 0.016, 1], Grid: [3.5, 1.75, 0.0, 0.0], Extra: [0, 0.70, 0, 1] });

  // Photorealistic Weathered Tokyo Concrete / Precast / Dusty Brick / Mottled Roof Membrane Materials (Mode 6: ZERO plastic boxes!)
  const makeWeatheredArch = (
    name: string,
    wallRgb: [number, number, number],
    roofRgb: [number, number, number],
    panelH: number,
    panelW: number,
    rough: number,
    metal: number,
    grime: number,
    isBrick = 0,
  ) => {
    const m = new MeshStandardMaterial({ name });
    m.shader = TOKYO_CITY_SURFACE.with({
      ColA: [wallRgb[0], wallRgb[1], wallRgb[2], 1],
      ColB: [roofRgb[0], roofRgb[1], roofRgb[2], 1],
      Grid: [panelH, panelW, rough, metal],
      Extra: [grime, isBrick, 0, 6],
    });
    return m;
  };
  // Warm-neutral real concrete & dusty Tokyo brick (neutralizes excessive shadow blue cast -> hits exact 67bd80ec Lab a/b!)
  const tokyoMidWhite = makeWeatheredArch("tokyoMidWhite", [0.34, 0.332, 0.320], [0.175, 0.172, 0.168], 3.3, 2.2, 0.85, 0.02, 0.90, 0);
  const tokyoMidCream = makeWeatheredArch("tokyoMidCream", [0.28, 0.270, 0.254], [0.160, 0.158, 0.154], 2.8, 1.8, 0.86, 0.02, 0.95, 0);
  const tokyoMidBrown = makeWeatheredArch("tokyoMidBrown", [0.165, 0.115, 0.098], [0.150, 0.148, 0.144], 3.0, 2.0, 0.88, 0.02, 0.95, 1);
  const tokyoMidGrey = makeWeatheredArch("tokyoMidGrey", [0.215, 0.212, 0.210], [0.150, 0.148, 0.146], 3.4, 2.4, 0.82, 0.08, 0.92, 0);
  const tokyoMidCornerGlass = makeWeatheredArch("tokyoMidCornerGlass", [0.140, 0.144, 0.148], [0.138, 0.138, 0.140], 3.2, 1.6, 0.64, 0.24, 0.80, 0);
  const tokyoMidTerracotta = makeWeatheredArch("tokyoMidTerracotta", [0.205, 0.148, 0.124], [0.158, 0.154, 0.148], 3.0, 2.0, 0.88, 0.02, 0.92, 1);
  const tokyoMidTaupe = makeWeatheredArch("tokyoMidTaupe", [0.248, 0.238, 0.226], [0.162, 0.160, 0.156], 2.6, 1.6, 0.88, 0.02, 1.0, 0);
  const tokyoMidSlate = makeWeatheredArch("tokyoMidSlate", [0.122, 0.124, 0.128], [0.135, 0.134, 0.134], 3.4, 2.2, 0.80, 0.10, 0.88, 0);
  const tokyoRoofDeck = makeWeatheredArch("tokyoRoofDeck", [0.152, 0.150, 0.148], [0.152, 0.150, 0.148], 2.8, 2.8, 0.92, 0.0, 1.0, 0);
  const tokyoParapet = makeWeatheredArch("tokyoParapet", [0.285, 0.280, 0.272], [0.192, 0.190, 0.186], 2.4, 2.0, 0.86, 0.02, 0.95, 0);

  const tokyoDarkTrim = new MeshStandardMaterial({ name: "tokyoDarkTrim", color: 0x202226, roughness: 0.46, metalness: 0.56 });
  const tokyoHvacWhite = new MeshStandardMaterial({ name: "tokyoHvacWhite", ...phSet("painted_metal_shutter", "1k"), color: 0xd2d2ce, roughness: 0.52, metalness: 0.20 });
  const tokyoHvacSteel = new MeshStandardMaterial({ name: "tokyoHvacSteel", color: 0x60646a, roughness: 0.42, metalness: 0.72 });
  const tokyoPipeSilver = new MeshStandardMaterial({ name: "tokyoPipeSilver", color: 0x9ea2a6, roughness: 0.34, metalness: 0.82 });
  const tokyoFoliageCard = new MeshStandardMaterial({ name: "tokyoFoliageCard", map: leafTex, color: 0x485e36, alphaTest: 0.42, roughness: 0.66, metalness: 0.0, side: "double" });
  const tokyoAwningRed = new MeshStandardMaterial({ name: "tokyoAwningRed", color: 0x622622, roughness: 0.80, metalness: 0.02 });
  const tokyoAwningBlue = new MeshStandardMaterial({ name: "tokyoAwningBlue", color: 0x1e354e, roughness: 0.76, metalness: 0.04 });
  const tokyoBusGreen = new MeshStandardMaterial({ name: "tokyoBusGreen", color: 0x26523a, roughness: 0.38, metalness: 0.18 });
  const tokyoBayWater = new MeshStandardMaterial({ name: "tokyoBayWater" });
  tokyoBayWater.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.014, 0.036, 0.072, 1], ColB: [0.024, 0.056, 0.102, 1], Grid: [0, 0, 0, 0], Extra: [0, 0, 0, 7] });
  const skylineSignMat = new MeshStandardMaterial({ name: "skylineSignMat", map: skySignTex, roughness: 0.54, metalness: 0.04 });
  const mtFujiMat = new MeshStandardMaterial({ name: "mtFujiMat" });
  mtFujiMat.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.16, 0.20, 0.26, 1], ColB: [0.26, 0.30, 0.35, 1], Grid: [140.0, 0.0, 0, 0], Extra: [0, 0, 0, 3] });
  const tokyoAvenueMat = new MeshStandardMaterial({ name: "tokyoAvenueMat" });
  tokyoAvenueMat.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.085, 0.090, 0.098, 1], ColB: [0.48, 0.49, 0.50, 1], Grid: [0, 0, 62.0, 0], Extra: [12.0, 0, 0, 4] });
  const farSprawlMat = new MeshStandardMaterial({ name: "farSprawlMat" });
  farSprawlMat.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.16, 0.162, 0.166, 1], ColB: [0.24, 0.242, 0.245, 1], Grid: [0, 0, 0, 0], Extra: [0, 0, 0, 5] });

  // --- Shitamachi Rooftops, Railway Viaduct & Bullet Train PBR Materials ---
  const KAWARA_TILE = new MaterialFunction("kawara_tile", {
    params: { Tint: [0.11, 0.15, 0.21, 1], Rough: 0.28 },
    helpers: WALK_NOISE,
    code: `
      let p = i.wp;
      let u = i.uv * vec2<f32>(3.4, 3.8);
      let tileCol = floor(u.x);
      let tileRow = floor(u.y);
      let fu = fract(u.x);
      let fv = fract(u.y);
      let wave = sin(fu * 6.2831853);
      let stepEdge = smoothstep(0.0, 0.14, fv) * (1.0 - smoothstep(0.90, 1.0, fv));
      let tileHash = wk_hash(i32(tileCol) + i32(floor(p.x * 0.25)) * 13, i32(tileRow) + i32(floor(p.z * 0.25)) * 29, 7);
      let grime = wk_fbm2(p.xz * 0.35);
      var col = $Tint.rgb * (0.78 + 0.36 * tileHash) * (0.82 + 0.22 * stepEdge) * (0.84 + 0.26 * grime);
      col *= (0.90 + 0.12 * wave);
      o.base = col;
      o.roughness = clamp($Rough + (tileHash - 0.5) * 0.12 + (1.0 - stepEdge) * 0.25, 0.18, 0.65);
      o.metallic = 0.08;
      let nn = normalize(i.ng);
      let refA = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(nn.x) > 0.8);
      let tt = normalize(cross(refA, nn));
      let bb = normalize(cross(nn, tt));
      let dWave = cos(fu * 6.2831853) * 0.26;
      let dStep = select(0.0, -0.32, fv < 0.10);
      o.normal = normalize(nn + tt * dWave + bb * dStep);
    `,
  });
  const kawaraBlueTile = new MeshStandardMaterial({ name: "kawaraBlueTile", color: 0x2b3644, roughness: 0.28, metalness: 0.08 });
  kawaraBlueTile.shader = KAWARA_TILE.with({ Tint: [0.068, 0.095, 0.142, 1], Rough: 0.28 });
  const kawaraSlateTile = new MeshStandardMaterial({ name: "kawaraSlateTile", color: 0x252d36, roughness: 0.34, metalness: 0.06 });
  kawaraSlateTile.shader = KAWARA_TILE.with({ Tint: [0.052, 0.064, 0.082, 1], Rough: 0.34 });
  const kawaraRidgeTile = new MeshStandardMaterial({ name: "kawaraRidgeTile", color: 0x1e2632, roughness: 0.30, metalness: 0.10 });

  const shitamachiRoofMembrane = makeWeatheredArch("shitamachiRoofMembrane", [0.145, 0.148, 0.154], [0.135, 0.138, 0.144], 2.2, 2.2, 0.82, 0.02, 1.0, 0);
  const urbanDryAsphalt = makeWeatheredArch("urbanDryAsphalt", [0.036, 0.038, 0.042], [0.036, 0.038, 0.042], 4.0, 4.0, 0.90, 0.02, 0.85, 0);
  const stainlessTankSteel = new MeshStandardMaterial({ name: "stainlessTankSteel", color: 0xdce2e8, roughness: 0.22, metalness: 0.90 });
  const penthouseCorrugated = new MeshStandardMaterial({ name: "penthouseCorrugated", ...phSet("painted_metal_shutter", "1k"), color: 0xd0d6dc, roughness: 0.44, metalness: 0.34 });
  const laundryRed = new MeshStandardMaterial({ name: "laundryRed", color: 0xc24954, roughness: 0.90, metalness: 0.0, side: "double" });
  const laundryWhite = new MeshStandardMaterial({ name: "laundryWhite", color: 0xeae8e2, roughness: 0.88, metalness: 0.0, side: "double" });
  const laundryBlue = new MeshStandardMaterial({ name: "laundryBlue", color: 0x769ec4, roughness: 0.88, metalness: 0.0, side: "double" });
  const laundryDenim = new MeshStandardMaterial({ name: "laundryDenim", color: 0x384a62, roughness: 0.92, metalness: 0.0, side: "double" });
  const laundryGrey = new MeshStandardMaterial({ name: "laundryGrey", color: 0x72767c, roughness: 0.90, metalness: 0.0, side: "double" });

  // Authentic Japanese residential/commercial apartment facades for Shitamachi & Railway corridor
  const aptCream = makeWeatheredArch("aptCream", [0.46, 0.43, 0.38], [0.15, 0.15, 0.15], 3.0, 2.0, 0.84, 0.02, 0.72, 0);
  const aptWarmBeige = makeWeatheredArch("aptWarmBeige", [0.38, 0.35, 0.30], [0.15, 0.15, 0.15], 2.9, 1.8, 0.86, 0.02, 0.78, 0);
  const aptOchre = makeWeatheredArch("aptOchre", [0.38, 0.30, 0.19], [0.15, 0.15, 0.15], 2.8, 1.8, 0.84, 0.02, 0.75, 0);
  const aptTerracotta = makeWeatheredArch("aptTerracotta", [0.27, 0.14, 0.115], [0.14, 0.14, 0.14], 2.8, 1.8, 0.86, 0.02, 0.82, 1);
  const aptCharcoal = makeWeatheredArch("aptCharcoal", [0.13, 0.14, 0.155], [0.135, 0.138, 0.142], 3.0, 2.0, 0.78, 0.08, 0.80, 0);

  // Railway Viaduct, Tracks, Station Canopy & Streamlined Bullet Train materials
  const viaductBlueSteel = new MeshStandardMaterial({ name: "viaductBlueSteel", color: 0x46729c, roughness: 0.36, metalness: 0.32 });
  const viaductPierConcrete = makeWeatheredArch("viaductPierConcrete", [0.48, 0.48, 0.47], [0.34, 0.34, 0.33], 2.6, 2.6, 0.82, 0.02, 0.72, 0);
  const RAILWAY_BALLAST = new MaterialFunction("railway_ballast", {
    helpers: WALK_NOISE,
    code: `
      let p = i.wp.xz;
      let g1 = wk_vnoise(p * 14.0);
      let g2 = wk_vnoise(p * 36.0 + vec2<f32>(7.3, 19.1));
      let patchN = wk_fbm2(p * 0.45);
      let speck = g1 * 0.55 + g2 * 0.45;
      let col = vec3<f32>(0.034, 0.032, 0.031) * (0.55 + 0.90 * speck) * (0.75 + 0.45 * patchN);
      o.base = col;
      o.roughness = clamp(0.90 + (1.0 - speck) * 0.08, 0.84, 0.99);
      o.metallic = 0.02;
    `,
  });
  const railwayBallast = new MeshStandardMaterial({ name: "railwayBallast", color: 0x262422, roughness: 0.95, metalness: 0.02 });
  railwayBallast.shader = RAILWAY_BALLAST.with({});
  const railwaySleeper = new MeshStandardMaterial({ name: "railwaySleeper", color: 0x383430, roughness: 0.90, metalness: 0.02 });
  const railwaySteelRail = new MeshStandardMaterial({ name: "railwaySteelRail", color: 0xd4d8de, roughness: 0.18, metalness: 0.94 });
  const railwayFenceGreen = new MeshStandardMaterial({ name: "railwayFenceGreen", color: 0x3b7646, roughness: 0.55, metalness: 0.25 });
  const stationCanopyMetal = new MeshStandardMaterial({ name: "stationCanopyMetal", color: 0xc2c6cc, roughness: 0.36, metalness: 0.56 });
  const trainSilver = new MeshStandardMaterial({ name: "trainSilver", color: 0xd6dbe0, roughness: 0.22, metalness: 0.68 });
  const trainBurgundy = new MeshStandardMaterial({ name: "trainBurgundy", color: 0x5c1d2a, roughness: 0.20, metalness: 0.36 });
  const trainBlue = new MeshStandardMaterial({ name: "trainBlue", color: 0x264c78, roughness: 0.22, metalness: 0.38 });
  const trainGlass = new MeshStandardMaterial({ name: "trainGlass", color: 0x090f16, roughness: 0.03, metalness: 0.16 });
  const trainHeadlight = new MeshStandardMaterial({ name: "trainHeadlight", color: 0xfff5dc, emissive: new Color(0xfff0c4), emissiveIntensity: 850, roughness: 0.15 });
  const trainTaillight = new MeshStandardMaterial({ name: "trainTaillight", color: 0xff2218, emissive: new Color(0xff1e16), emissiveIntensity: 520, roughness: 0.18 });
  const broadcastRed = new MeshStandardMaterial({ name: "broadcastRed", color: 0xc83a2b, roughness: 0.48, metalness: 0.42 });
  const broadcastWhite = new MeshStandardMaterial({ name: "broadcastWhite", color: 0xe6e4de, roughness: 0.48, metalness: 0.35 });

  // Meshy 1K PBR Tokyo Architectural Materials (shared across all QEM DAG LOD levels in clusters/pages.bin)
  const makeMeshyBldgMat = (id: string) => {
    const mrTex = new Texture(`clusters/tex/${id}_mr.jpg`, "linear");
    return new SurfaceMaterial({
      name: `meshy_${id}`,
      map: new Texture(`clusters/tex/${id}_diff.jpg`, "srgb"),
      roughnessMap: mrTex,
      metalnessMap: mrTex,
      normalMap: new Texture(`clusters/tex/${id}_nor.jpg`, "linear"),
      roughness: 1.0,
      metalness: 1.0,
      wet: 0.32,
    });
  };
  const meshy_jp_apt_cream_5f = makeMeshyBldgMat("jp_apt_cream_5f");
  const meshy_jp_apt_brick_6f = makeMeshyBldgMat("jp_apt_brick_6f");
  const meshy_jp_apt_grey_7f = makeMeshyBldgMat("jp_apt_grey_7f");
  const meshy_jp_office_midrise_8f = makeMeshyBldgMat("jp_office_midrise_8f");
  const meshy_jp_commercial_back_4f = makeMeshyBldgMat("jp_commercial_back_4f");
  const meshy_jp_machiya_alley_3f = makeMeshyBldgMat("jp_machiya_alley_3f");
  const meshy_jp_house_kawara_2f_a = makeMeshyBldgMat("jp_house_kawara_2f_a");
  const meshy_jp_house_kawara_2f_b = makeMeshyBldgMat("jp_house_kawara_2f_b");

  const updateDaylightShaders = (
    sunDir: [number, number, number],
    leafBacklit: number,
    canvasBacklit: number,
    winDayNits: number,
    winNightNits: number,
  ) => {
    foliageCard.shader = WALK_FOLIAGE.with({ SunDir: [sunDir[0], sunDir[1], sunDir[2], 0], BacklitNits: leafBacklit });
    canvasCream.shader = WALK_CANVAS.with({ Tint: [0.90, 0.83, 0.71, 1], BacklitNits: canvasBacklit });
    canvasTeal.shader = WALK_CANVAS.with({ Tint: [0.24, 0.38, 0.34, 1], BacklitNits: canvasBacklit * 0.45 });
    canvasBurgundy.shader = WALK_CANVAS.with({ Tint: [0.46, 0.17, 0.18, 1], BacklitNits: canvasBacklit * 0.45 });
    upperWindowGlass.shader = WALK_WINDOW_GLASS.with({ InteriorNits: winDayNits, NightNits: winNightNits }, { IntTex: winIntTex });
    const isNightOrDusk = winNightNits > 0.5;
    const isDusk = winNightNits > 21.5;
    const ipLitFrac = isNightOrDusk ? (isDusk ? 0.78 : 0.70) : winDayNits < 80 ? 0.32 : 0.16;
    const ipNightNits = isNightOrDusk ? winNightNits * 2.55 : winDayNits < 80 ? 92 : 65;
    const ipDayNits = isNightOrDusk ? 4.5 : winDayNits * 1.15;
    interiorParallaxHero.set({
      litFraction: ipLitFrac,
      nightNits: ipNightNits,
      dayAmbientNits: ipDayNits,
    });
    interiorParallaxOffice.set({
      litFraction: Math.min(0.86, ipLitFrac + 0.06),
      nightNits: ipNightNits * 1.08,
      dayAmbientNits: ipDayNits * 1.05,
    });
    interiorParallaxMidrise.set({
      litFraction: ipLitFrac,
      nightNits: ipNightNits * 0.96,
      dayAmbientNits: ipDayNits * 0.95,
    });
    skyGlassBlue.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.058, 0.072, 0.090, 1], ColB: [0.005, 0.013, 0.022, 1], Grid: [3.7, 1.65, 0.14, 0.048], Extra: [14, 0.80, winNightNits * 1.4, 0] });
    skyGlassSilver.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.165, 0.175, 0.188, 1], ColB: [0.008, 0.017, 0.028, 1], Grid: [3.6, 1.55, 0.18, 0.065], Extra: [15, 0.72, winNightNits * 1.4, 0] });
    skyGlassEmerald.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.040, 0.046, 0.048, 1], ColB: [0.004, 0.009, 0.011, 1], Grid: [3.6, 1.70, 0.14, 0.045], Extra: [12, 0.78, winNightNits * 1.4, 0] });
    skyPrecastMetro.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.165, 0.162, 0.160, 1], ColB: [0.006, 0.009, 0.013, 1], Grid: [3.8, 2.05, 0.38, 0.20], Extra: [16, 0.16, winNightNits * 1.2, 0] });
    skyPrecastIvory.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.255, 0.252, 0.248, 1], ColB: [0.007, 0.011, 0.016, 1], Grid: [3.6, 1.85, 0.40, 0.22], Extra: [14, 0.14, winNightNits * 1.2, 0] });
    tokyoGlassCore.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.11, 0.118, 0.125, 1], ColB: [0.009, 0.017, 0.025, 1], Grid: [3.35, 1.85, 0.0, 0.0], Extra: [0, 0.65, winNightNits, 1] });
    tokyoGlassDark.shader = TOKYO_CITY_SURFACE.with({ ColA: [0.072, 0.080, 0.088, 1], ColB: [0.006, 0.011, 0.016, 1], Grid: [3.5, 1.75, 0.0, 0.0], Extra: [0, 0.70, winNightNits, 1] });
  };

  return {
    asphalt, sidewalk, heroBrick, curb, gutterConcrete, alleyStone, tactileYellow, mortarSeam,
    brickWarm, brickDark, brickWhite, tileCream, tileSlate, concreteArch, plasterBeige, stuccoWhite, claddingDark,
    heroBrickWarm, heroBrickDark, heroStuccoRough, heroTileCream, heroConcreteArch,
    cedarWood, darkWood, roofTile, shutterMetal, plasterTrim, concreteTrim,
    canvasCream, canvasTeal, canvasBurgundy, upperWindowGlass,
    interiorParallaxHero, interiorParallaxOffice, interiorParallaxMidrise,
    ...modKit,
    foliageCard, bark, soil, fallenLeafMats, leafMats,
    darkIron, castIronWeathered, rustBoltSteel, anodizedBronze, brushedSteel, warmBrass, shopGlass, darkFrame, interiorWood, interiorPlaster,
    atlasMatte, atlasFabric, atlasSignLit, atlasInteriorLit, atlasVendingLit, atlasLanternWarm, atlasLanternRed,
    streetLampGlobe, cafePendant, warmBulb, signalWalk, signalStop, aviationRed,
    skyGlassBlue, skyGlassSilver, skyGlassEmerald, skyPrecastMetro, skyPrecastIvory, skyCocoonDiagrid,
    tokyoGlassCore, tokyoGlassDark,
    tokyoMidWhite, tokyoMidCream, tokyoMidBrown, tokyoMidGrey, tokyoMidCornerGlass,
    tokyoMidTerracotta, tokyoMidTaupe, tokyoMidSlate, tokyoDarkTrim,
    tokyoRoofDeck, tokyoParapet, tokyoHvacWhite, tokyoHvacSteel, tokyoPipeSilver,
    tokyoFoliageCard, tokyoAwningRed, tokyoAwningBlue, tokyoBusGreen, tokyoBayWater,
    skylineSignMat, mtFujiMat, tokyoAvenueMat, farSprawlMat,
    kawaraBlueTile, kawaraSlateTile, kawaraRidgeTile, shitamachiRoofMembrane, urbanDryAsphalt,
    stainlessTankSteel, penthouseCorrugated, laundryRed, laundryWhite, laundryBlue, laundryDenim, laundryGrey,
    aptCream, aptWarmBeige, aptOchre, aptTerracotta, aptCharcoal,
    viaductBlueSteel, viaductPierConcrete, railwayBallast, railwaySleeper, railwaySteelRail,
    railwayFenceGreen, stationCanopyMetal,
    trainSilver, trainBurgundy, trainBlue, trainGlass, trainHeadlight, trainTaillight,
    broadcastRed, broadcastWhite,
    meshy_jp_apt_cream_5f, meshy_jp_apt_brick_6f, meshy_jp_apt_grey_7f, meshy_jp_office_midrise_8f,
    meshy_jp_commercial_back_4f, meshy_jp_machiya_alley_3f, meshy_jp_house_kawara_2f_a, meshy_jp_house_kawara_2f_b,
    facadeMats: [
      brickWarm, brickDark, brickWhite, tileCream, tileSlate, concreteArch, plasterBeige, stuccoWhite, claddingDark,
      interiorParallaxHero, interiorParallaxOffice, interiorParallaxMidrise,
    ],
    nightSignMats: [atlasSignLit, atlasLanternWarm, atlasLanternRed, atlasVendingLit],
    interiorEmitMats: [atlasInteriorLit, cafePendant, warmBulb],
    lampEmitMats: [streetLampGlobe],
    updateDaylightShaders,
  };
}

/**
 * Ultra-lightweight zero-texture procedural material palette for out-of-core World Partition streaming boot (M5/M7).
 * Instantiates in < 1 ms with 0 PNG/JPG loads so cold boot to first interactive frame stays well under 500 ms.
 */
export function createPartitionMaterials(useVtTextures = true): Record<string, MeshStandardMaterial> {
  const texOrWhite = (id: string, kind: "diff" | "nor_gl" | "rough", res: "1k" | "2k" = "2k") =>
    useVtTextures ? phTex(id, kind, res) : kind === "nor_gl" ? FLAT : WHITE;

  const precastTex = {
    Map: texOrWhite("precast_concrete_wall", "diff", "2k"),
    RoughMap: texOrWhite("precast_concrete_wall", "rough", "2k"),
    NormMap: texOrWhite("precast_concrete_wall", "nor_gl", "2k"),
  };
  const roofTex = {
    Map: texOrWhite("concrete_floor_worn_001", "diff", "2k"),
    RoughMap: texOrWhite("concrete_floor_worn_001", "rough", "2k"),
    NormMap: texOrWhite("concrete_floor_worn_001", "nor_gl", "2k"),
  };
  const louverTex = {
    Map: texOrWhite("painted_metal_shutter", "diff", "2k"),
    RoughMap: texOrWhite("painted_metal_shutter", "rough", "2k"),
    NormMap: texOrWhite("painted_metal_shutter", "nor_gl", "2k"),
  };
  const roadTex = {
    Map: texOrWhite("clean_asphalt", "diff", "2k"),
    RoughMap: texOrWhite("clean_asphalt", "rough", "2k"),
    NormMap: texOrWhite("clean_asphalt", "nor_gl", "2k"),
  };
  const whiteTex = { Map: WHITE, RoughMap: WHITE, NormMap: FLAT };

  const makePrecast = (
    name: string,
    wallRgb: [number, number, number],
    roofRgb: [number, number, number],
    panelH: number,
    panelW: number,
    rough: number,
    winProb: number,
    seamDark: number,
  ) => {
    const m = new MeshStandardMaterial({ name });
    m.shader = TOKYO_VT_ARCH.with(
      {
        Tint: [wallRgb[0], wallRgb[1], wallRgb[2], 1],
        Aux: [roofRgb[0], roofRgb[1], roofRgb[2], 1],
        Grid: [panelH, panelW, rough, 0.02],
        Extra: [0.18, winProb, seamDark, 0],
      },
      precastTex,
    );
    return m;
  };

  // Dual-layer mirror-sharp architectural curtain glass (roughness 0.020–0.044, 0.35°–0.80° per-pane tilt,
  // Fresnel-blended Ray-Box 3D office interiors w/ linear ceiling LED tubes & desks, slim anodized mullions!)
  const glassTower = new MeshStandardMaterial({ name: "tokyo_glass_tower" });
  glassTower.shader = TOKYO_CITY_SURFACE.with({
    ColA: [0.072, 0.078, 0.086, 1],
    ColB: [0.005, 0.011, 0.017, 1],
    Grid: [3.7, 2.25, 0.14, 0.026],
    Extra: [12, 0.72, -1.0, 0],
  });

  const roofDeck = new MeshStandardMaterial({ name: "tokyo_roof_deck" });
  roofDeck.shader = TOKYO_VT_ARCH.with(
    {
      Tint: [0.22, 0.224, 0.23, 1],
      Aux: [0.24, 0.245, 0.252, 1],
      Grid: [3.0, 3.0, 0.88, 0.0],
      Extra: [0.20, 0, 0, 1],
    },
    roofTex,
  );

  const louverMetal = new MeshStandardMaterial({ name: "tokyo_louver_metal" });
  louverMetal.shader = TOKYO_VT_ARCH.with(
    {
      Tint: [0.095, 0.102, 0.112, 1],
      Aux: [0.08, 0.085, 0.092, 1],
      Grid: [2.0, 2.0, 0.46, 0.62],
      Extra: [0.35, 0, 0, 2],
    },
    louverTex,
  );

  const road = new MeshStandardMaterial({ name: "tokyo_road" });
  road.shader = TOKYO_VT_ARCH.with(
    {
      Tint: [0.16, 0.168, 0.182, 1],
      Aux: [0.54, 0.56, 0.58, 1],
      Grid: [0, 0, 0.80, 0],
      Extra: [0.22, 0, 0, 3],
    },
    roadTex,
  );

  const streetTree = new MeshStandardMaterial({ name: "tokyo_street_tree" });
  streetTree.shader = TOKYO_VT_ARCH.with(
    {
      Tint: [0.036, 0.068, 0.032, 1],
      Aux: [0.064, 0.108, 0.048, 1],
      Grid: [1, 1, 0.72, 0],
      Extra: [0.5, 0, 0, 4],
    },
    whiteTex,
  );

  const bayWater = new MeshStandardMaterial({ name: "tokyo_bay_water" });
  bayWater.shader = TOKYO_CITY_SURFACE.with({
    ColA: [0.012, 0.036, 0.074, 1],
    ColB: [0.024, 0.058, 0.108, 1],
    Grid: [0, 0, 0, 0],
    Extra: [0, 0, 0, 7],
  });

  return {
    tokyo_mid_white: makePrecast("tokyo_mid_white", [0.40, 0.402, 0.408], [0.23, 0.235, 0.24], 3.7, 2.3, 0.68, 0.62, 0.85),
    tokyo_mid_beige: makePrecast("tokyo_mid_beige", [0.33, 0.322, 0.312], [0.21, 0.212, 0.215], 3.25, 2.1, 0.72, 0.72, 0.75),
    tokyo_mid_brick: makePrecast("tokyo_mid_brick", [0.25, 0.205, 0.192], [0.19, 0.192, 0.196], 3.25, 2.0, 0.76, 0.78, 0.65),
    tokyo_glass_tower: glassTower,
    tokyo_roof_deck: roofDeck,
    tokyo_parapet: makePrecast("tokyo_parapet", [0.36, 0.364, 0.37], [0.24, 0.244, 0.25], 2.6, 2.2, 0.72, 0.0, 0.55),
    tokyo_hvac_white: new MeshStandardMaterial({ name: "tokyo_hvac_white", color: 0xd6d9de, roughness: 0.42, metalness: 0.28 }),
    tokyo_dark_trim: new MeshStandardMaterial({ name: "tokyo_dark_trim", color: 0x2a2f36, roughness: 0.34, metalness: 0.72 }),
    tokyo_road: road,
    tokyo_metal_coping: new MeshStandardMaterial({ name: "tokyo_metal_coping", color: 0xc2c8d0, roughness: 0.28, metalness: 0.78 }),
    tokyo_louver_metal: louverMetal,
    tokyo_duct_steel: new MeshStandardMaterial({ name: "tokyo_duct_steel", color: 0xa4acb6, roughness: 0.36, metalness: 0.74 }),
    tokyo_street_tree: streetTree,
    tokyo_bay_water: bayWater,
    // M11 Solid 3D Modular Kit Materials (winProb = 0.0 so real 3D beveled piers/parapets/penthouses NEVER draw painted fake windows!)
    m11_precast_solid: makePrecast("m11_precast_solid", [0.48, 0.476, 0.468], [0.26, 0.264, 0.27], 3.7, 2.25, 0.66, 0.0, 0.65),
    m11_precast_warm: makePrecast("m11_precast_warm", [0.42, 0.402, 0.376], [0.24, 0.242, 0.245], 3.25, 2.1, 0.70, 0.0, 0.60),
    m11_brick_solid: (() => {
      const m = new MeshStandardMaterial({ name: "m11_brick_solid" });
      m.shader = TOKYO_VT_ARCH.with(
        {
          Tint: [0.34, 0.22, 0.175, 1],
          Aux: [0.20, 0.202, 0.206, 1],
          Grid: [3.25, 2.1, 0.80, 0.0],
          Extra: [0.52, 0.0, 0.35, 0],
        },
        {
          Map: texOrWhite("brick_wall_10", "diff", "2k"),
          RoughMap: texOrWhite("brick_wall_10", "rough", "2k"),
          NormMap: texOrWhite("brick_wall_10", "nor_gl", "2k"),
        },
      );
      return m;
    })(),
    m11_window_glass: (() => {
      const m = new MeshStandardMaterial({ name: "m11_window_glass" });
      m.shader = TOKYO_CITY_SURFACE.with({
        ColA: [0.06, 0.065, 0.072, 1],
        ColB: [0.004, 0.010, 0.016, 1],
        Grid: [3.4, 2.15, 0.0, 0.0],
        Extra: [0, 0.72, -1.0, 1],
      });
      return m;
    })(),
    // M12 Brushed & Oxidized Anodized Aluminum + Galvanized Steel Detail Materials (Mode 5)
    m12_anodized_metal: (() => {
      const m = new MeshStandardMaterial({ name: "m12_anodized_metal" });
      m.shader = TOKYO_VT_ARCH.with(
        { Tint: [0.085, 0.095, 0.112, 1], Aux: [0.14, 0.15, 0.165, 1], Grid: [1, 1, 0.34, 0.76], Extra: [0.5, 0, 0, 5] },
        whiteTex,
      );
      return m;
    })(),
    m12_galv_steel: (() => {
      const m = new MeshStandardMaterial({ name: "m12_galv_steel" });
      m.shader = TOKYO_VT_ARCH.with(
        { Tint: [0.46, 0.49, 0.52, 1], Aux: [0.34, 0.35, 0.36, 1], Grid: [1, 1, 0.36, 0.78], Extra: [0.5, 0, 0, 5] },
        whiteTex,
      );
      return m;
    })(),
  };
}
