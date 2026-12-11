// High-Texel-Density Modular Tokyo Facade Kit & Sub-Millimeter Micro-Detail Layering (`scene/modular-facades.ts`).
//
// Combines:
//   1. Sub-millimeter WGSL MaterialFunctions (`walk_modular_ceramic` & `walk_modular_metal`) layering macro PBR patina
//      with 0.430 mm/px seamless micro-detail normal/roughness maps (`tex/modular-micro-nor.png`, `tex/modular-micro-rma.png`)
//      and analytic Japanese porcelain border-tile joints (48mm x 195mm tiles, 6mm recessed sandy mortar, 2.8mm glazed
//      chamfer bevels, per-tile kiln micro-tilt) + board-formed architectural concrete tie-bolt cones.
//   2. 3D Modular Tokyo Architectural Relief Assemblies:
//      - Double-rebated brushed aluminum casement windows with `InteriorParallaxMaterial` 3D rooms & drip sills
//      - Wall-mounted split-system AC condensers on bolted galvanized L-brackets with twin copper refrigerant lines
//      - Extruded angled-slat ventilation louver grilles
//      - Commercial steel roll-up shutter (`shattaa`) hood housings & vertical guide tracks
//      - Japanese exterior electric meter enclosures with twin clamped steel conduit risers
//      - Multi-story balcony privacy partition fins

import {
  MaterialFunction,
  MeshStandardMaterial,
  Texture,
} from "@threert/scene";
import type { MaterialBatcher } from "./builder.ts";

const MODULAR_HELPERS = `
fn mf_hash21(p: vec2<f32>) -> f32 {
    return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453123);
}
fn mf_vnoise(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = p - i;
    let u = f * f * (3.0 - 2.0 * f);
    let a = mf_hash21(i);
    let b = mf_hash21(i + vec2<f32>(1.0, 0.0));
    let c = mf_hash21(i + vec2<f32>(0.0, 1.0));
    let d = mf_hash21(i + vec2<f32>(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
`;

/**
 * High-Texel Japanese Glazed Ceramic Tile & Board-Formed Fair-Faced Concrete Shader (`walk_modular_ceramic`).
 * Mode 0 = Japanese porcelain/terracotta border tiles (TileDims.xy in m, e.g. 0.195m x 0.048m, 6mm recessed mortar, 2.8mm bevel).
 * Mode 1 = Tokyo architectural board-formed concrete (1.8m x 0.9m panels, chamfered rustication joints & tie-bolt cones).
 */
export const MODULAR_CERAMIC_WALL_FN = new MaterialFunction("walk_modular_ceramic", {
  params: {
    // Tint: rgb = primary tile/concrete glaze tint, w = base glaze roughness (0.28 for glazed tile, 0.78 for concrete)
    Tint: [0.88, 0.84, 0.78, 0.30],
    // Mortar: rgb = recessed cement mortar color, w = mortar width in metres (0.006 = 6 mm)
    Mortar: [0.19, 0.185, 0.178, 0.006],
    // TileDims: x = tile width (m), y = tile height (m), z = bevel width (m), w = running-bond stagger (0.0 or 0.5)
    TileDims: [0.195, 0.048, 0.0028, 0.5],
    // Config: x = macro texture scale (m), y = micro texture scale (0.22 m => 0.43 mm/px), z = wetness, w = mode (0=tile, 1=concrete)
    Config: [2.0, 0.22, 0.38, 0.0],
  },
  textures: ["MacroDiff", "MacroRough", "MicroNor", "MicroRma"],
  helpers: MODULAR_HELPERS,
  code: `
    let p = i.wp;
    let ng = normalize(i.ng);
    let an = abs(ng);

    // Construct world-aligned tangent basis (tU horizontal along wall, tV +Y vertical)
    var uvWorld: vec2<f32>;
    var tU = vec3<f32>(1.0, 0.0, 0.0);
    var tV = vec3<f32>(0.0, 1.0, 0.0);
    if (an.y >= an.x && an.y >= an.z) {
        uvWorld = p.xz;
        tU = vec3<f32>(1.0, 0.0, 0.0);
        tV = vec3<f32>(0.0, 0.0, 1.0);
    } else if (an.x >= an.z) {
        let sg = select(-1.0, 1.0, ng.x >= 0.0);
        uvWorld = vec2<f32>(-p.z * sg, p.y);
        tU = vec3<f32>(0.0, 0.0, -sg);
    } else {
        let sg = select(-1.0, 1.0, ng.z >= 0.0);
        uvWorld = vec2<f32>(p.x * sg, p.y);
        tU = vec3<f32>(sg, 0.0, 0.0);
    }

    let macroK = 1.0 / max($Config.x, 0.2);
    let macroCol = msample_color(m, i, $MacroDiff, uvWorld * macroK, macroK).rgb;
    let macroR = msample(m, i, $MacroRough, uvWorld * macroK, macroK).g;

    // Far-bounce fast path
    if (!i.near) {
        let wet = clamp($Config.z * i.wetness, 0.0, 1.0);
        o.base = mix($Tint.rgb, macroCol * $Tint.rgb * 1.15, 0.35) * mix(1.0, 0.62, wet);
        o.roughness = mix($Tint.w, min($Tint.w, 0.22), wet);
        o.metallic = 0.0;
        o.specular = 0.55;
        return o;
    }

    // Sub-millimeter 0.430 mm/px micro-detail sample!
    let microK = 1.0 / max($Config.y, 0.05);
    let microN = msample(m, i, $MicroNor, uvWorld * microK, microK).xyz * 2.0 - 1.0;
    let microRma = msample(m, i, $MicroRma, uvWorld * microK, microK).rgb;
    let lodAtten = 1.0 - smoothstep(0.015, 0.09, exp2(i.lod));

    let mode = i32($Config.w + 0.5);
    var col = $Tint.rgb * mix(vec3<f32>(1.0), macroCol * 1.35, 0.28);
    var rough = clamp($Tint.w * (0.85 + 0.30 * macroR), 0.12, 0.96);
    var spec = 0.56;
    var nPerturbU = 0.0;
    var nPerturbV = 0.0;

    if (mode == 0) {
        // ==================== JAPANESE PORCELAIN / TERRACOTTA BORDER TILE COURSING ====================
        let tw = max($TileDims.x, 0.025);
        let th = max($TileDims.y, 0.020);
        let row = floor(uvWorld.y / th);
        let stagger = fract(row * 0.5) * 2.0 * $TileDims.w * tw;
        let uStag = uvWorld.x + stagger;
        let colIdx = floor(uStag / tw);

        // Local coordinates inside tile in metres: lx in [0, tw], ly in [0, th]
        let lx = fract(uStag / tw) * tw;
        let ly = fract(uvWorld.y / th) * th;

        let halfMortar = $Mortar.w * 0.5;
        let bevelW = max($TileDims.z, 0.001);

        // Signed distance to mortar center along X and Y in metres!
        let dxEdge = min(lx, tw - lx);
        let dyEdge = min(ly, th - ly);

        let tileSeed = vec2<f32>(colIdx, row);
        let th1 = mf_hash21(tileSeed);
        let th2 = mf_hash21(tileSeed * 1.91 + vec2<f32>(7.3, 13.7));

        let inMortarX = 1.0 - smoothstep(halfMortar - 0.0007, halfMortar + 0.0007, dxEdge);
        let inMortarY = 1.0 - smoothstep(halfMortar - 0.0007, halfMortar + 0.0007, dyEdge);
        let mortarMask = max(inMortarX, inMortarY);

        // 3D chamfered ceramic tile bevel normal (millimeter-sharp grazing highlight along every tile edge!)
        let bxSlope = smoothstep(halfMortar, halfMortar + bevelW, dxEdge) * (1.0 - smoothstep(halfMortar + bevelW * 0.5, halfMortar + bevelW * 1.2, dxEdge));
        let bySlope = smoothstep(halfMortar, halfMortar + bevelW, dyEdge) * (1.0 - smoothstep(halfMortar + bevelW * 0.5, halfMortar + bevelW * 1.2, dyEdge));
        let signX = select(1.0, -1.0, lx < tw * 0.5);
        let signY = select(1.0, -1.0, ly < th * 0.5);

        // Per-tile kiln micro-tilt (0.55 deg) + bevel normal + micro-normal (strong sandy grit in mortar, subtle glaze ripple on tile)
        let microAmp = mix(0.16, 0.55, mortarMask) * (0.35 + 0.65 * lodAtten);
        nPerturbU = (signX * bxSlope * 0.62 + (th1 - 0.5) * 0.022) * lodAtten + microN.x * microAmp;
        nPerturbV = (signY * bySlope * 0.68 + (th2 - 0.5) * 0.022) * lodAtten + microN.y * microAmp;

        // Per-tile subtle kiln firing hue & value variation + recessed mortar shadow AO
        let kilnTone = 0.91 + 0.17 * th1;
        let kilnWarm = vec3<f32>(1.0 + (th2 - 0.5) * 0.06, 1.0 + (th2 - 0.5) * 0.02, 1.0 - (th2 - 0.5) * 0.05);
        let edgeCavity = smoothstep(halfMortar - 0.0005, halfMortar + bevelW * 1.4, min(dxEdge, dyEdge));
        let tileColor = col * kilnTone * kilnWarm * (0.76 + 0.24 * edgeCavity) * (0.94 + 0.10 * microRma.b);
        let mortarColor = $Mortar.rgb * (0.72 + 0.45 * microRma.r) * (0.65 + 0.35 * microRma.b);

        col = mix(tileColor, mortarColor, mortarMask);
        rough = mix(clamp(rough + (microRma.r - 0.5) * 0.10, 0.16, 0.52), 0.94, mortarMask);
        spec = mix(0.68, 0.25, mortarMask);
    } else {
        // ==================== TOKYO ARCHITECTURAL FAIR-FACED FORMWORK CONCRETE ====================
        let pw = max($TileDims.x, 0.6);
        let ph = max($TileDims.y, 0.45);
        let lx = fract(uvWorld.x / pw) * pw;
        let ly = fract(uvWorld.y / ph) * ph;
        let panelSeed = vec2<f32>(floor(uvWorld.x / pw), floor(uvWorld.y / ph));
        let ph1 = mf_hash21(panelSeed);

        // Chamfered 14mm rustication reveal joints between formwork panels
        let dxE = min(lx, pw - lx);
        let dyE = min(ly, ph - ly);
        let minE = min(dxE, dyE);
        let seamMask = 1.0 - smoothstep(0.005, 0.009, minE);
        let bevelX = smoothstep(0.005, 0.016, dxE) * (1.0 - smoothstep(0.012, 0.022, dxE)) * select(1.0, -1.0, lx < pw * 0.5);
        let bevelY = smoothstep(0.005, 0.016, dyE) * (1.0 - smoothstep(0.012, 0.022, dyE)) * select(1.0, -1.0, ly < ph * 0.5);

        // Recessed conic formwork tie-bolt cups (2 cones per panel)
        let coneX = abs(lx - pw * 0.5) - pw * 0.28;
        let coneY = ly - ph * 0.5;
        let coneR = length(vec2<f32>(coneX, coneY));
        let inCone = 1.0 - smoothstep(0.016, 0.022, coneR);
        let coneRing = smoothstep(0.012, 0.018, coneR) * inCone;

        nPerturbU = (bevelX * 0.52 + (coneX / max(coneR, 1e-4)) * coneRing * 0.55) * lodAtten + microN.x * 0.36;
        nPerturbV = (bevelY * 0.52 + (coneY / max(coneR, 1e-4)) * coneRing * 0.55) * lodAtten + microN.y * 0.36;

        col *= (0.94 + 0.12 * ph1) * (0.86 + 0.22 * microRma.b);
        col = mix(col, col * 0.52, max(seamMask, inCone * 0.78));
        rough = clamp(0.72 + (microRma.r - 0.5) * 0.22 + seamMask * 0.18, 0.48, 0.96);
        spec = 0.44;
    }

    // Sidewalk splash & rainwater sill drip weathering
    let hGround = max(0.0, p.y - 0.15);
    if (an.y < 0.5) {
        let footAO = 1.0 - smoothstep(0.0, 0.28, hGround);
        let streak = mf_vnoise(vec2<f32>(uvWorld.x * 3.8, p.y * 0.45));
        col *= (1.0 - 0.26 * footAO) * (0.93 + 0.12 * streak);
    }

    let wet = clamp($Config.z * i.wetness, 0.0, 1.0);
    if (wet > 0.0) {
        col *= mix(1.0, 0.60, wet);
        rough = mix(rough, min(rough, 0.16), wet * 0.75);
        nPerturbU *= (1.0 - 0.35 * wet);
        nPerturbV *= (1.0 - 0.35 * wet);
    }

    o.base = col;
    o.roughness = rough;
    o.metallic = 0.0;
    o.specular = spec;
    o.normal = normalize(ng - tU * nPerturbU - tV * nPerturbV);
  `,
});

/**
 * Directional Brushed Anodized Aluminum / Bronze / Galvanized Steel Shader (`walk_modular_metal`).
 * Resolves 0.35 mm/px anisotropic brushed grain, extrusion seam grooves, and metallic grazing reflections at 0.4 m.
 */
export const MODULAR_BRUSHED_METAL_FN = new MaterialFunction("walk_modular_metal", {
  params: {
    // Base: rgb = metal albedo, w = base roughness
    Base: [0.22, 0.18, 0.15, 0.28],
    // Props: x = metallic, y = micro tile scale (0.18m), z = brush anisotropy strength, w = wetness
    Props: [0.84, 0.18, 0.32, 0.45],
  },
  textures: ["MicroNor", "MicroRma"],
  code: `
    let p = i.wp;
    let ng = normalize(i.ng);
    let an = abs(ng);
    var uvWorld: vec2<f32>;
    var tU = vec3<f32>(1.0, 0.0, 0.0);
    var tV = vec3<f32>(0.0, 1.0, 0.0);
    if (an.y >= an.x && an.y >= an.z) {
        uvWorld = p.xz;
        tV = vec3<f32>(0.0, 0.0, 1.0);
    } else if (an.x >= an.z) {
        let sg = select(-1.0, 1.0, ng.x >= 0.0);
        uvWorld = vec2<f32>(-p.z * sg, p.y);
        tU = vec3<f32>(0.0, 0.0, -sg);
    } else {
        let sg = select(-1.0, 1.0, ng.z >= 0.0);
        uvWorld = vec2<f32>(p.x * sg, p.y);
        tU = vec3<f32>(sg, 0.0, 0.0);
    }

    if (!i.near) {
        o.base = $Base.rgb;
        o.roughness = $Base.w;
        o.metallic = $Props.x;
        o.specular = 0.6;
        return o;
    }

    let k = 1.0 / max($Props.y, 0.05);
    let microN = msample(m, i, $MicroNor, uvWorld * k, k).xyz * 2.0 - 1.0;
    let rma = msample(m, i, $MicroRma, uvWorld * k, k).rgb;
    let brush = rma.g - 0.5;
    let lodAtten = 1.0 - smoothstep(0.012, 0.075, exp2(i.lod));

    var col = $Base.rgb * (0.90 + 0.20 * rma.g) * (0.88 + 0.16 * rma.b);
    var rough = clamp($Base.w + brush * 0.14, 0.12, 0.68);
    let nU = microN.x * 0.12 * lodAtten;
    let nV = (brush * $Props.z + microN.y * 0.14) * lodAtten;

    let wet = clamp($Props.w * i.wetness, 0.0, 1.0);
    if (wet > 0.0) {
        col *= mix(1.0, 0.78, wet);
        rough = mix(rough, min(rough, 0.14), wet * 0.6);
    }

    o.base = col;
    o.roughness = rough;
    o.metallic = $Props.x;
    o.specular = 0.65;
    o.normal = normalize(ng - tU * nU - tV * nV);
  `,
});

export interface ModularFacadeMaterials {
  modTileWarm: MeshStandardMaterial;
  modTileTerracotta: MeshStandardMaterial;
  modTileSlate: MeshStandardMaterial;
  modConcreteForm: MeshStandardMaterial;
  modAnodizedBronze: MeshStandardMaterial;
  modAnodizedSilver: MeshStandardMaterial;
  modGalvanizedSteel: MeshStandardMaterial;
  modCopperWrap: MeshStandardMaterial;
  modRubberGasket: MeshStandardMaterial;
}

export function createModularFacadeMaterials(
  phTex: (id: string, kind: "diff" | "nor_gl" | "rough", res?: "1k" | "2k") => Texture,
): ModularFacadeMaterials {
  const microNor = new Texture("tex/modular-micro-nor.png", "linear");
  const microRma = new Texture("tex/modular-micro-rma.png", "linear");

  const makeCeramic = (
    name: string,
    macroId: string,
    res: "1k" | "2k",
    tint: [number, number, number],
    glazeRough: number,
    mortar: [number, number, number],
    mortarW: number,
    tileW: number,
    tileH: number,
    bevelW: number,
    stagger: number,
    mode = 0,
  ) => {
    const m = new MeshStandardMaterial({ name });
    m.shader = MODULAR_CERAMIC_WALL_FN.with(
      {
        Tint: [tint[0], tint[1], tint[2], glazeRough],
        Mortar: [mortar[0], mortar[1], mortar[2], mortarW],
        TileDims: [tileW, tileH, bevelW, stagger],
        Config: [2.1, 0.22, 0.38, mode],
      },
      {
        MacroDiff: phTex(macroId, "diff", res),
        MacroRough: phTex(macroId, "rough", res),
        MicroNor: microNor,
        MicroRma: microRma,
      },
    );
    return m;
  };

  const makeBrushed = (
    name: string,
    rgb: [number, number, number],
    rough: number,
    metallic: number,
    brushAmp = 0.34,
  ) => {
    const m = new MeshStandardMaterial({ name });
    m.shader = MODULAR_BRUSHED_METAL_FN.with(
      {
        Base: [rgb[0], rgb[1], rgb[2], rough],
        Props: [metallic, 0.18, brushAmp, 0.45],
      },
      { MicroNor: microNor, MicroRma: microRma },
    );
    return m;
  };

  return {
    // 195mm x 48mm warm ivory-cream glazed Aoyama border tiles with 6mm recessed dark mortar & 2.8mm bevel
    modTileWarm: makeCeramic(
      "modTileWarm",
      "rectangular_facade_tiles",
      "1k",
      [0.74, 0.69, 0.62],
      0.27,
      [0.16, 0.155, 0.148],
      0.006,
      0.195,
      0.048,
      0.0028,
      0.5,
      0,
    ),
    // 215mm x 55mm warm Tokyo Nihonbashi terracotta-brick glazed tiles
    modTileTerracotta: makeCeramic(
      "modTileTerracotta",
      "brick_wall_10",
      "2k",
      [0.54, 0.31, 0.23],
      0.34,
      [0.18, 0.172, 0.162],
      0.007,
      0.215,
      0.055,
      0.003,
      0.5,
      0,
    ),
    // 210mm x 45mm charcoal-slate modern stack-bond ceramic tiles
    modTileSlate: makeCeramic(
      "modTileSlate",
      "concrete_tile_facade",
      "1k",
      [0.26, 0.28, 0.31],
      0.30,
      [0.11, 0.115, 0.12],
      0.0055,
      0.210,
      0.045,
      0.0026,
      0.0,
      0,
    ),
    // Tokyo fair-faced architectural concrete with 14mm rustication grooves & tie-bolt cones
    modConcreteForm: makeCeramic(
      "modConcreteForm",
      "precast_concrete_wall",
      "1k",
      [0.58, 0.57, 0.55],
      0.74,
      [0.22, 0.22, 0.21],
      0.014,
      1.80,
      0.90,
      0.008,
      0.0,
      1,
    ),
    modAnodizedBronze: makeBrushed("modAnodizedBronze", [0.16, 0.13, 0.105], 0.26, 0.86, 0.36),
    modAnodizedSilver: makeBrushed("modAnodizedSilver", [0.58, 0.60, 0.63], 0.24, 0.88, 0.34),
    modGalvanizedSteel: makeBrushed("modGalvanizedSteel", [0.44, 0.46, 0.49], 0.32, 0.82, 0.28),
    modCopperWrap: new MeshStandardMaterial({ name: "modCopperWrap", color: 0xd8d0c0, roughness: 0.56, metalness: 0.06 }),
    modRubberGasket: new MeshStandardMaterial({ name: "modRubberGasket", color: 0x16181b, roughness: 0.74, metalness: 0.04 }),
  };
}

// =============================================================================
// Telemetry Tracking for M2 Verification & `roadmap-state.json`
// =============================================================================
export interface ModularKitStats {
  interiorWindowCount: number;
  acCondenserCount: number;
  louverGrilleCount: number;
  shutterHoodCount: number;
  meterBoxCount: number;
  balconyDividerCount: number;
  closeupEffectiveMmPerPx: number;
}

const kitStats: ModularKitStats = {
  interiorWindowCount: 0,
  acCondenserCount: 0,
  louverGrilleCount: 0,
  shutterHoodCount: 0,
  meterBoxCount: 0,
  balconyDividerCount: 0,
  closeupEffectiveMmPerPx: +((0.22 * 1000) / 512).toFixed(3), // 0.430 mm/px
};

export function resetModularKitStats() {
  kitStats.interiorWindowCount = 0;
  kitStats.acCondenserCount = 0;
  kitStats.louverGrilleCount = 0;
  kitStats.shutterHoodCount = 0;
  kitStats.meterBoxCount = 0;
  kitStats.balconyDividerCount = 0;
}

export function recordInteriorWindows(count: number) {
  kitStats.interiorWindowCount += count;
}

export function getModularKitStats(): ModularKitStats {
  return { ...kitStats };
}

// =============================================================================
// 3D Modular Architectural Relief Builders
// =============================================================================

export interface ModularKitMatRefs {
  frameMat: MeshStandardMaterial;
  sillMat: MeshStandardMaterial;
  glassMat: MeshStandardMaterial;
  galvMat: MeshStandardMaterial;
  silverMat: MeshStandardMaterial;
  hvacBodyMat: MeshStandardMaterial;
  darkIronMat: MeshStandardMaterial;
  copperWrapMat: MeshStandardMaterial;
  brassMat: MeshStandardMaterial;
  gasketMat: MeshStandardMaterial;
}

/**
 * 1. Double-Rebated Brushed Anodized Aluminum Casement Window + Drip Sill + Safety Bar + `InteriorParallaxMaterial` Glass!
 * Supports X-facing (`axis === "x"`) and Z-facing (`axis === "z"`) walls.
 */
export function addModularCasementWindow(
  batch: MaterialBatcher,
  refs: Pick<ModularKitMatRefs, "frameMat" | "sillMat" | "glassMat" | "gasketMat" | "silverMat">,
  axis: "x" | "z",
  wallCoord: number,
  faceDir: 1 | -1,
  u0: number,
  u1: number,
  y0: number,
  y1: number,
  withSafetyBar = true,
) {
  const frame = batch.get(refs.frameMat);
  const sill = batch.get(refs.sillMat);
  const glass = batch.get(refs.glassMat);
  const gasket = batch.get(refs.gasketMat);
  const silver = batch.get(refs.silverMat);

  const uMid = (u0 + u1) * 0.5;
  const wOuter = wallCoord + faceDir * 0.092;
  const wSash = wallCoord + faceDir * 0.042;
  const wGlass = wallCoord + faceDir * 0.022;
  const transomY = y0 + (y1 - y0) * 0.68;

  const boxW = (a0: number, a1: number, by0: number, by1: number, bu0: number, bu1: number, ch = 0) => {
    const lo = Math.min(a0, a1), hi = Math.max(a0, a1);
    if (axis === "x") {
      if (ch > 0) sill.chamferBox(lo, by0, bu0, hi, by1, bu1, ch);
      else frame.box(lo, by0, bu0, hi, by1, bu1, 1);
    } else {
      if (ch > 0) sill.chamferBox(bu0, by0, lo, bu1, by1, hi, ch);
      else frame.box(bu0, by0, lo, bu1, by1, hi, 1);
    }
  };

  // Outer perimeter box-section aluminum casing (52mm jambs & head)
  boxW(wallCoord, wOuter, y0, y1 + 0.058, u0 - 0.054, u0 + 0.012);
  boxW(wallCoord, wOuter, y0, y1 + 0.058, u1 - 0.012, u1 + 0.054);
  boxW(wallCoord, wOuter + faceDir * 0.018, y1, y1 + 0.072, u0 - 0.058, u1 + 0.058);

  // Sloped rain-shedding stone/ceramic drip sill (`mizukiri`) with under-sill shadow groove
  boxW(wallCoord, wallCoord + faceDir * 0.145, y0 - 0.072, y0 + 0.008, u0 - 0.095, u1 + 0.095, 0.012);

  // Inner stepped sash casement perimeter + twin sliding/casement meeting stile + transom bar
  boxW(wGlass, wSash + faceDir * 0.016, y0 + 0.008, y0 + 0.042, u0 + 0.01, u1 - 0.01);
  boxW(wGlass, wSash + faceDir * 0.016, y1 - 0.036, y1, u0 + 0.01, u1 - 0.01);
  boxW(wGlass, wSash + faceDir * 0.022, y0 + 0.01, y1 - 0.01, uMid - 0.024, uMid + 0.024);
  boxW(wGlass, wSash + faceDir * 0.018, transomY - 0.020, transomY + 0.020, u0 + 0.01, u1 - 0.01);

  // Recessed black EPDM rubber perimeter seal bead right around the glass
  if (axis === "x") {
    gasket.box(Math.min(wGlass, wGlass + faceDir * 0.008), y0 + 0.038, u0 + 0.008, Math.max(wGlass, wGlass + faceDir * 0.008), y0 + 0.050, u1 - 0.008, 1);
  } else {
    gasket.box(u0 + 0.008, y0 + 0.038, Math.min(wGlass, wGlass + faceDir * 0.008), u1 - 0.008, y0 + 0.050, Math.max(wGlass, wGlass + faceDir * 0.008), 1);
  }

  // Stainless steel Japanese low-profile window fall-prevention bar (`tesuri`) at lower 22% height
  if (withSafetyBar && u1 - u0 > 0.75) {
    const barY = y0 + 0.26;
    const barW = wallCoord + faceDir * 0.082;
    if (axis === "x") {
      silver.tube([[barW, barY, u0 + 0.01], [barW, barY, u1 - 0.01]], 0.009, 6);
    } else {
      silver.tube([[u0 + 0.01, barY, barW], [u1 - 0.01, barY, barW]], 0.009, 6);
    }
  }

  // Ray-Box 3D Interior Parallax Glass Quad (outward normal = +faceDir along axis)
  if (axis === "x") {
    if (faceDir > 0) {
      glass.quad([wGlass, y0, u1], [wGlass, y0, u0], [wGlass, y1, u0], [wGlass, y1, u1], [0, 1, 1, 0]);
    } else {
      glass.quad([wGlass, y0, u0], [wGlass, y0, u1], [wGlass, y1, u1], [wGlass, y1, u0], [0, 1, 1, 0]);
    }
  } else {
    if (faceDir > 0) {
      glass.quad([u0, y0, wGlass], [u1, y0, wGlass], [u1, y1, wGlass], [u0, y1, wGlass], [0, 1, 1, 0]);
    } else {
      glass.quad([u1, y0, wGlass], [u0, y0, wGlass], [u0, y1, wGlass], [u1, y1, wGlass], [0, 1, 1, 0]);
    }
  }
  kitStats.interiorWindowCount++;
}

/**
 * 2. Wall-Mounted Split-System Japanese AC Condenser Assembly (`室外機`) with Bolted Galvanized L-Brackets,
 *    Rubber Anti-Vibration Pads, 12-Slat Fan Louver Shroud, Brass Valve Cover & Twin Insulated Copper Refrigerant Pipes!
 */
export function addModularAcCondenser(
  batch: MaterialBatcher,
  refs: Pick<ModularKitMatRefs, "galvMat" | "hvacBodyMat" | "darkIronMat" | "copperWrapMat" | "brassMat" | "gasketMat">,
  axis: "x" | "z",
  wallCoord: number,
  faceDir: 1 | -1,
  uCenter: number,
  yBase: number,
  scale = 1.0,
) {
  const galv = batch.get(refs.galvMat);
  const body = batch.get(refs.hvacBodyMat);
  const dark = batch.get(refs.darkIronMat);
  const pipe = batch.get(refs.copperWrapMat);
  const brass = batch.get(refs.brassMat);
  const pad = batch.get(refs.gasketMat);

  const halfW = 0.41 * scale; // 820 mm wide Japanese split condenser
  const height = 0.56 * scale; // 560 mm tall
  const depth = 0.31 * scale; // 310 mm deep
  const gap = 0.075 * scale; // 75 mm rear airflow clearance from tiled wall
  const wInner = wallCoord + faceDir * gap;
  const wOuter = wallCoord + faceDir * (gap + depth);

  const putBox = (mb: ReturnType<MaterialBatcher["get"]>, w0: number, w1: number, by0: number, by1: number, bu0: number, bu1: number, ch = 0) => {
    const lo = Math.min(w0, w1), hi = Math.max(w0, w1);
    if (axis === "x") {
      if (ch > 0) mb.chamferBox(lo, by0, bu0, hi, by1, bu1, ch);
      else mb.box(lo, by0, bu0, hi, by1, bu1, 1);
    } else {
      if (ch > 0) mb.chamferBox(bu0, by0, lo, bu1, by1, hi, ch);
      else mb.box(bu0, by0, lo, bu1, by1, hi, 1);
    }
  };

  const pt = (w: number, y: number, u: number): [number, number, number] =>
    axis === "x" ? [w, y, u] : [u, y, w];

  // Twin galvanized steel L-brackets bolted to masonry + diagonal gussets + black rubber vibration pads
  for (const sgn of [-1, 1]) {
    const bu = uCenter + sgn * (halfW * 0.68);
    // Vertical wall channel plate + top/bottom hex bolt heads
    putBox(galv, wallCoord, wallCoord + faceDir * 0.016, yBase - 0.34 * scale, yBase + 0.04 * scale, bu - 0.028, bu + 0.028);
    putBox(brass, wallCoord + faceDir * 0.016, wallCoord + faceDir * 0.028, yBase - 0.30 * scale, yBase - 0.275 * scale, bu - 0.011, bu + 0.011);
    putBox(brass, wallCoord + faceDir * 0.016, wallCoord + faceDir * 0.028, yBase - 0.03 * scale, yBase - 0.005 * scale, bu - 0.011, bu + 0.011);
    // Horizontal cantilever arm
    putBox(galv, wallCoord, wOuter + faceDir * 0.02, yBase - 0.028 * scale, yBase, bu - 0.026, bu + 0.026);
    // Diagonal shear strut
    galv.tube([pt(wallCoord + faceDir * 0.014, yBase - 0.31 * scale, bu), pt(wOuter - faceDir * 0.05, yBase - 0.02 * scale, bu)], 0.012 * scale, 5);
    // Black rubber anti-vibration foot pad
    putBox(pad, wInner + faceDir * 0.03, wInner + faceDir * 0.09, yBase, yBase + 0.022 * scale, bu - 0.032, bu + 0.032);
    putBox(pad, wOuter - faceDir * 0.09, wOuter - faceDir * 0.03, yBase, yBase + 0.022 * scale, bu - 0.032, bu + 0.032);
  }

  const yUnit0 = yBase + 0.022 * scale;
  const yUnit1 = yUnit0 + height;

  // Main painted sheet-metal condenser cabinet + overhanging stamped top rain lid
  putBox(body, wInner, wOuter, yUnit0, yUnit1, uCenter - halfW, uCenter + halfW, 0.012 * scale);
  putBox(body, wInner - faceDir * 0.01, wOuter + faceDir * 0.014, yUnit1, yUnit1 + 0.024 * scale, uCenter - halfW - 0.01, uCenter + halfW + 0.01, 0.006 * scale);

  // Dark recessed fan cavity on left 62% of front face + 11 crisp horizontal protective grille slats!
  const fanU = uCenter - halfW * 0.24;
  const fanR = 0.21 * scale;
  const fanY = (yUnit0 + yUnit1) * 0.5;
  putBox(dark, wOuter - faceDir * 0.018, wOuter + faceDir * 0.003, fanY - fanR, fanY + fanR, fanU - fanR, fanU + fanR);
  const nSlats = 11;
  for (let s = 0; s < nSlats; s++) {
    const sy = fanY - fanR + ((s + 0.5) / nSlats) * (fanR * 2);
    const chord = Math.sqrt(Math.max(0.01, 1 - Math.pow((sy - fanY) / fanR, 2))) * fanR;
    putBox(galv, wOuter, wOuter + faceDir * 0.012, sy - 0.0045 * scale, sy + 0.0045 * scale, fanU - chord, fanU + chord);
  }
  // Vertical grille guard ribs
  for (const du of [-0.09, 0.0, 0.09]) {
    putBox(galv, wOuter, wOuter + faceDir * 0.014, fanY - fanR, fanY + fanR, fanU + du * scale - 0.004, fanU + du * scale + 0.004);
  }

  // Right-side service valve cover housing + brass refrigerant flare union
  const valveU = uCenter + halfW + 0.032 * scale;
  putBox(body, wInner + faceDir * 0.06, wInner + faceDir * 0.19, yUnit0 + 0.08 * scale, yUnit0 + 0.28 * scale, uCenter + halfW, valveU, 0.006);
  putBox(brass, wInner + faceDir * 0.09, wInner + faceDir * 0.15, yUnit0 + 0.04 * scale, yUnit0 + 0.08 * scale, uCenter + halfW + 0.005, valveU - 0.006);

  // Twin ivory-wrapped copper refrigerant lines curving smoothly up into a weatherproof wall-penetration sleeve cap!
  const wallCapU = uCenter + halfW + 0.16 * scale;
  const wallCapY = yUnit1 + 0.22 * scale;
  // Weatherproof circular wall sleeve cap (`ウォールキャップ`)
  putBox(body, wallCoord, wallCoord + faceDir * 0.042, wallCapY - 0.055, wallCapY + 0.055, wallCapU - 0.055, wallCapU + 0.055, 0.012);
  pipe.tube(
    [
      pt(wInner + faceDir * 0.12, yUnit0 + 0.12 * scale, valveU),
      pt(wInner + faceDir * 0.09, yUnit0 + 0.18 * scale, wallCapU),
      pt(wallCoord + faceDir * 0.045, yUnit1 + 0.05 * scale, wallCapU),
      pt(wallCoord + faceDir * 0.02, wallCapY, wallCapU),
    ],
    0.022 * scale,
    7,
  );
  // Thinner high-pressure liquid copper line running alongside suction line + saddle wall clamp
  pipe.tube(
    [
      pt(wInner + faceDir * 0.14, yUnit0 + 0.10 * scale, valveU),
      pt(wInner + faceDir * 0.10, yUnit0 + 0.16 * scale, wallCapU + 0.032),
      pt(wallCoord + faceDir * 0.04, wallCapY - 0.02, wallCapU + 0.022),
    ],
    0.013 * scale,
    6,
  );
  putBox(galv, wallCoord, wallCoord + faceDir * 0.055, yUnit1 + 0.03 * scale, yUnit1 + 0.065 * scale, wallCapU - 0.035, wallCapU + 0.05);

  // Flexible condensate drain hose dropping 0.85 m down along wall pier
  pipe.tube(
    [
      pt(wInner + faceDir * 0.08, yUnit0, uCenter + halfW * 0.55),
      pt(wallCoord + faceDir * 0.022, yBase - 0.14 * scale, wallCapU + 0.05),
      pt(wallCoord + faceDir * 0.018, yBase - 0.82 * scale, wallCapU + 0.05),
    ],
    0.010 * scale,
    5,
  );

  kitStats.acCondenserCount++;
}

/**
 * 3. Extruded Aluminum Ventilation Louver Grille with Perimeter Flange & Angled 45° Rain-Shedding Slats!
 */
export function addModularLouverGrille(
  batch: MaterialBatcher,
  refs: Pick<ModularKitMatRefs, "silverMat" | "darkIronMat">,
  axis: "x" | "z",
  wallCoord: number,
  faceDir: 1 | -1,
  u0: number,
  u1: number,
  y0: number,
  y1: number,
) {
  const alum = batch.get(refs.silverMat);
  const dark = batch.get(refs.darkIronMat);
  const wBack = wallCoord + faceDir * 0.005;
  const wFront = wallCoord + faceDir * 0.036;

  const put = (mb: ReturnType<MaterialBatcher["get"]>, wA: number, wB: number, by0: number, by1: number, bu0: number, bu1: number) => {
    const lo = Math.min(wA, wB), hi = Math.max(wA, wB);
    if (axis === "x") mb.box(lo, by0, bu0, hi, by1, bu1, 1);
    else mb.box(bu0, by0, lo, bu1, by1, hi, 1);
  };

  // Dark acoustic/insect mesh backing cavity
  put(dark, wallCoord, wBack + faceDir * 0.006, y0 + 0.018, y1 - 0.018, u0 + 0.018, u1 - 0.018);
  // Extruded perimeter frame flange
  put(alum, wallCoord, wFront, y0, y0 + 0.022, u0, u1);
  put(alum, wallCoord, wFront, y1 - 0.022, y1, u0, u1);
  put(alum, wallCoord, wFront, y0, y1, u0, u0 + 0.022);
  put(alum, wallCoord, wFront, y0, y1, u1 - 0.022, u1);

  // Individual pitched rain-shedding louver blades every 34 mm!
  const innerH = y1 - y0 - 0.048;
  const nBlades = Math.max(4, Math.min(14, Math.floor(innerH / 0.034)));
  for (let b = 0; b < nBlades; b++) {
    const by = y0 + 0.026 + ((b + 0.5) / nBlades) * innerH;
    // Outer lower drip lip + inner upper root simulates 45-deg pitched blade
    put(alum, wBack + faceDir * 0.006, wFront - faceDir * 0.003, by - 0.008, by + 0.006, u0 + 0.022, u1 - 0.022);
  }

  kitStats.louverGrilleCount++;
}

/**
 * 4. Japanese Commercial Storefront Roll-Up Steel Shutter (`シャッター`) Top Hood Box & Side U-Channel Tracks!
 */
export function addModularRollupShutterHood(
  batch: MaterialBatcher,
  refs: Pick<ModularKitMatRefs, "galvMat" | "hvacBodyMat" | "darkIronMat" | "gasketMat">,
  xWall: number,
  faceDir: 1 | -1,
  z0: number,
  z1: number,
  yGround: number,
  yHoodBase: number,
) {
  const galv = batch.get(refs.galvMat);
  const hood = batch.get(refs.hvacBodyMat);
  const dark = batch.get(refs.darkIronMat);
  const rubber = batch.get(refs.gasketMat);

  const hoodH = 0.34;
  const hoodD = 0.26;
  const xOut = xWall + faceDir * hoodD;
  const lo = Math.min(xWall, xOut), hi = Math.max(xWall, xOut);

  // Chamfered sheet-steel roll-up coil housing + end mounting cheek plates
  hood.chamferBox(lo, yHoodBase, z0 - 0.04, hi, yHoodBase + hoodH, z1 + 0.04, 0.022);
  galv.box(lo - 0.006, yHoodBase - 0.01, z0 - 0.055, hi + 0.006, yHoodBase + hoodH + 0.01, z0 - 0.032, 1);
  galv.box(lo - 0.006, yHoodBase - 0.01, z1 + 0.032, hi + 0.006, yHoodBase + hoodH + 0.01, z1 + 0.055, 1);

  // Partially descended bottom 3 corrugated shutter slats + black rubber bottom astragal seal bar
  const xSlat = xWall + faceDir * 0.048;
  for (let s = 0; s < 3; s++) {
    const sy = yHoodBase - (s + 1) * 0.048;
    galv.box(Math.min(xSlat - 0.01, xSlat + 0.01), sy + 0.004, z0 + 0.015, Math.max(xSlat - 0.01, xSlat + 0.01), sy + 0.046, z1 - 0.015, 1);
  }
  rubber.box(Math.min(xSlat - 0.016, xSlat + 0.016), yHoodBase - 0.162, z0 + 0.015, Math.max(xSlat - 0.016, xSlat + 0.016), yHoodBase - 0.142, z1 - 0.015, 1);

  // Vertical galvanized U-channel guide tracks down both piers to sidewalk plinth
  for (const gz of [z0 + 0.018, z1 - 0.018]) {
    galv.box(Math.min(xWall, xWall + faceDir * 0.068), yGround + 0.02, gz - 0.024, Math.max(xWall, xWall + faceDir * 0.068), yHoodBase, gz + 0.024, 1);
    dark.box(Math.min(xWall + faceDir * 0.032, xWall + faceDir * 0.062), yGround + 0.02, gz - 0.010, Math.max(xWall + faceDir * 0.032, xWall + faceDir * 0.062), yHoodBase, gz + 0.010, 1);
  }

  kitStats.shutterHoodCount++;
}

/**
 * 5. Japanese Exterior Electric Watt-Hour Meter Box & Twin Clamped Steel Conduit Risers (`電力量計`)!
 */
export function addModularMeterAndConduitRiser(
  batch: MaterialBatcher,
  refs: Pick<ModularKitMatRefs, "galvMat" | "hvacBodyMat" | "darkIronMat" | "brassMat">,
  xWall: number,
  faceDir: 1 | -1,
  zCenter: number,
  yGround: number,
  yTop: number,
) {
  const galv = batch.get(refs.galvMat);
  const boxMat = batch.get(refs.hvacBodyMat);
  const dark = batch.get(refs.darkIronMat);
  const brass = batch.get(refs.brassMat);

  const yMeter = yGround + 1.52;
  const xOut = xWall + faceDir * 0.115;
  const lo = Math.min(xWall, xOut), hi = Math.max(xWall, xOut);

  // Cream/grey molded meter terminal body + upper dark-tinted digital readout window hood
  boxMat.chamferBox(lo, yMeter - 0.16, zCenter - 0.105, hi, yMeter + 0.16, zCenter + 0.105, 0.012);
  dark.box(Math.min(xOut - faceDir * 0.01, xOut + faceDir * 0.012), yMeter + 0.01, zCenter - 0.072, Math.max(xOut - faceDir * 0.01, xOut + faceDir * 0.012), yMeter + 0.12, zCenter + 0.072, 1);
  // Lead security seal & breaker latch tab
  brass.box(Math.min(xOut, xOut + faceDir * 0.018), yMeter - 0.11, zCenter - 0.018, Math.max(xOut, xOut + faceDir * 0.018), yMeter - 0.08, zCenter + 0.018, 1);

  // Cast-aluminum pull junction box at 3.1m height
  const yPull = Math.min(yTop - 0.4, yGround + 3.15);
  galv.chamferBox(Math.min(xWall, xWall + faceDir * 0.075), yPull - 0.08, zCenter - 0.08, Math.max(xWall, xWall + faceDir * 0.075), yPull + 0.08, zCenter + 0.08, 0.008);

  // Twin galvanized E25 steel conduit risers + saddle clamps every 0.72 m!
  const xPipe = xWall + faceDir * 0.026;
  for (const dz of [-0.042, 0.042]) {
    galv.cylinder(xPipe, yMeter + 0.16, zCenter + dz, 0.013, 0.013, Math.max(0.4, yTop - (yMeter + 0.16)), 7);
    galv.cylinder(xPipe, yGround + 0.18, zCenter + dz, 0.012, 0.012, yMeter - 0.16 - (yGround + 0.18), 7);
  }
  for (let cy = yGround + 0.55; cy < yTop - 0.25; cy += 0.72) {
    if (Math.abs(cy - yMeter) < 0.24 || Math.abs(cy - yPull) < 0.15) continue;
    galv.box(Math.min(xWall, xPipe + faceDir * 0.018), cy - 0.012, zCenter - 0.075, Math.max(xWall, xPipe + faceDir * 0.018), cy + 0.012, zCenter + 0.075, 1);
  }

  kitStats.meterBoxCount++;
}

/**
 * 6. Framed Balcony Fire-Escape Privacy Partition Fin (`隔て板`)!
 */
export function addModularBalconyDivider(
  batch: MaterialBatcher,
  refs: Pick<ModularKitMatRefs, "silverMat" | "hvacBodyMat">,
  xWall: number,
  xBalconyOut: number,
  zPos: number,
  ySlab: number,
) {
  const alum = batch.get(refs.silverMat);
  const panel = batch.get(refs.hvacBodyMat);
  const xLo = Math.min(xWall, xBalconyOut) + 0.04;
  const xHi = Math.max(xWall, xBalconyOut) - 0.04;
  if (xHi <= xLo + 0.15) return;

  const y0 = ySlab + 0.18;
  const y1 = ySlab + 1.68;
  // Translucent/matte ivory calcium-silicate fire-escape breakable board
  panel.box(xLo + 0.02, y0 + 0.02, zPos - 0.008, xHi - 0.02, y1 - 0.02, zPos + 0.008, 1);
  // Extruded aluminum perimeter channel frame + mounting struts to slab and wall
  alum.box(xLo, y0, zPos - 0.018, xHi, y0 + 0.025, zPos + 0.018, 1);
  alum.box(xLo, y1 - 0.025, zPos - 0.018, xHi, y1, zPos + 0.018, 1);
  alum.box(xLo, y0, zPos - 0.018, xLo + 0.025, y1, zPos + 0.018, 1);
  alum.box(xHi - 0.025, y0, zPos - 0.018, xHi, y1, zPos + 0.018, 1);
  alum.cylinder((xLo + xHi) * 0.5, ySlab, zPos, 0.014, 0.014, 0.18, 6);

  kitStats.balconyDividerCount++;
}
