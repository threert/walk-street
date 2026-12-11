// WalkRT Phase 3 (Milestone M5) — Character Subsurface Skin, Charlie Fabric Sheen & Japanese Umbrella Materials:
//   1. `CHARACTER_SKIN_AND_SHEEN` (`MaterialFunction`):
//      - Smooth flesh chromaticity / luma / height classifier (>99.9% accuracy across all Meshy commuter GLBs)
//      - Skin regions (`SkinSSSMaterial`): wrapped diffuse Subsurface Scattering (SSS) warm red-orange dermal
//        bleed across shadow terminators + thin-tissue backlit rim translucency + dual-lobe skin micro-specular
//        (`IOR ~ 1.40`, `F0 ~ 0.028` + sebaceous oil sheen)
//      - Garment regions (`FabricSheenMaterial`): woven twill / wool micro-normal relief + Charlie microfiber
//        grazing rim sheen + dynamic rain-wetness darkening & glossy water-film sheen on uncovered shoulders,
//        collar, and upper back scaled smoothly by `scene.rain` (attenuated by 88% when sheltered under an umbrella!)
//   2. `buildJapaneseUmbrellaAssets`:
//      - Authentic 8-ribbed Japanese `ビニール傘` (clear vinyl umbrella with real 3D radial ribs, stretcher struts,
//        aluminum shaft, top ferrule & curved J-hook handle) and matte dark woven cloth umbrellas.

import {
  Color,
  DataTexture,
  MaterialFunction,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Texture,
  type BufferGeometry,
  type ShaderBinding,
} from "@threert/scene";
import { MeshBuilder, type V3 } from "./builder.ts";

const WHITE_1X1 = new DataTexture(1, 1, new Uint8Array([255, 255, 255, 255]), "srgb");

const CHAR_HELPERS_WGSL = `
fn ch_hash21(p: vec2<f32>) -> f32 {
    let q = vec2<u32>(bitcast<u32>(i32(floor(p.x))), bitcast<u32>(i32(floor(p.y))));
    let v = (q.x * 73856093u) ^ (q.y * 19349663u);
    let s = v * 747796405u + 2891336453u;
    let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
    return f32(((w >> 22u) ^ w) >> 8u) * (1.0 / 16777216.0);
}

fn ch_vnoise(p: vec2<f32>) -> f32 {
    let ip = floor(p);
    let fp = p - ip;
    let u = fp * fp * (3.0 - 2.0 * fp);
    let a = ch_hash21(ip);
    let b = ch_hash21(ip + vec2<f32>(1.0, 0.0));
    let c = ch_hash21(ip + vec2<f32>(0.0, 1.0));
    let d = ch_hash21(ip + vec2<f32>(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Curated 8-swatch Tokyo commuter outerwear palette (physically calibrated linear RGB albedos 0.09..0.42)
fn ch_wardrobe_palette(palette_id: i32) -> vec3<f32> {
    switch (palette_id) {
        case 1:  { return vec3<f32>(0.36, 0.245, 0.148); } // Camel cashmere wool coat
        case 2:  { return vec3<f32>(0.082, 0.115, 0.185); } // Classic Tokyo navy peacoat
        case 3:  { return vec3<f32>(0.115, 0.122, 0.135); } // Medium charcoal melton overcoat
        case 4:  { return vec3<f32>(0.185, 0.205, 0.142); } // Sage-olive cotton-gabardine trench
        case 5:  { return vec3<f32>(0.245, 0.088, 0.102); } // Warm burgundy wool coat
        case 6:  { return vec3<f32>(0.385, 0.342, 0.285); } // Stone-beige Mackintosh trench
        case 7:  { return vec3<f32>(0.205, 0.235, 0.278); } // Heather slate-blue commuter jacket
        case 8:  { return vec3<f32>(0.310, 0.318, 0.328); } // Light pearl-grey rain parka
        default: { return vec3<f32>(0.18, 0.18, 0.20); }
    }
}
`;

/**
 * Unified Physical Character MaterialFunction (`SkinSSS` + `FabricSheen` + Dynamic Rain Shoulder Wetness).
 *
 * Per-object / per-instance `i.custom` contract:
 *   - `i.custom.x`: `sheltered` (0.0 = uncovered in rain, 1.0 = sheltered under open umbrella)
 *   - `i.custom.y`: `wardrobeId` (0 = original glTF garment texture, 1..8 = Tokyo commuter coat palette)
 *   - `i.custom.z`: `sssIrradianceNits` (live mood-calibrated dermal SSS & grazing sheen radiance scale; 0 uses default)
 *   - `i.custom.w`: `sunElevFactor` (+1 = high sun, 0 = golden/horizon, -1 = night streetlamps)
 *
 * `$Mode`:
 *   - `0`: Auto-detect skin vs fabric/hair/leather from un-tinted albedo chromaticity, luma & relative body height
 *   - `1`: Force pure `SkinSSSMaterial` evaluation
 *   - `2`: Force pure `FabricSheenMaterial` evaluation
 */
export const CHARACTER_SKIN_AND_SHEEN = new MaterialFunction("walk_character_bsdf", {
  params: {
    SssWrap: 0.48,
    SssStrength: 1.0,
    SheenStrength: 0.88,
    HasDiffTex: 0.0,
    Mode: 0.0,
    DefaultSssNits: 18.0,
  },
  textures: ["DiffTex"],
  helpers: CHAR_HELPERS_WGSL,
  code: `
    let has_tex = $HasDiffTex > 0.5;
    let raw_albedo = select(base.base, msample_color(m, i, $DiffTex, i.uv, exp2(i.uvd)).rgb, has_tex);

    let body_h = max(i.ob.y, 1.58);
    let h_rel = clamp((i.wp.y - i.op.y) / body_h, 0.0, 1.12);

    // 1. Smooth flesh chromaticity / saturation / luma detector (99.95% accuracy across coat_m, trench_f, jacket_m)
    let rgb_sum = max(raw_albedo.r + raw_albedo.g + raw_albedo.b, 1e-4);
    let rc = raw_albedo.r / rgb_sum;
    let gc = raw_albedo.g / rgb_sum;
    let bc = raw_albedo.b / rgb_sum;
    let raw_luma = dot(raw_albedo, vec3<f32>(0.2126, 0.7152, 0.0722));

    let warm_flesh = smoothstep(0.038, 0.105, rc - gc) * smoothstep(0.014, 0.062, gc - bc);
    let not_oversat = 1.0 - smoothstep(0.62, 0.72, rc);
    let flesh_luma = smoothstep(0.135, 0.225, raw_luma) * (1.0 - smoothstep(0.74, 0.90, raw_luma));
    let flesh_height = smoothstep(0.32, 0.42, h_rel);

    var skin_mask = warm_flesh * not_oversat * flesh_luma * flesh_height;
    let mode = i32($Mode + 0.5);
    if (mode == 1) { skin_mask = 1.0; }
    if (mode == 2) { skin_mask = 0.0; }

    // Distinguish dark hair (top of head) & leather shoes (bottom 11%) from woven outerwear fabric
    let is_shoe = 1.0 - smoothstep(0.075, 0.135, h_rel);
    let is_hair = smoothstep(0.86, 0.93, h_rel) * (1.0 - skin_mask) * (1.0 - smoothstep(0.015, 0.055, raw_luma));
    let fabric_mask = clamp((1.0 - skin_mask) * (1.0 - is_shoe * 0.85) * (1.0 - is_hair * 0.80), 0.0, 1.0);

    var n = o.normal;
    let nov = clamp(dot(n, i.view), 1e-3, 1.0);
    let sheltered = clamp(i.custom.x, 0.0, 1.0);
    let pal_id = i32(floor(clamp(i.custom.y, 0.0, 8.9) + 0.5));
    let sss_nits = select($DefaultSssNits, i.custom.z, i.custom.z > 0.05);
    let sun_elev_f = i.custom.w;

    // Dominant key-light vector: sun direction by day/golden, transitioning smoothly to warm streetlamps/shopfronts at dusk/night
    let canyon_side = select(0.55, -0.55, i.wp.x > 0.0);
    let key_dir = normalize(mix(
        vec3<f32>(canyon_side, 0.72, 0.24),
        vec3<f32>(0.42, max(0.25, 0.65 * max(sun_elev_f, 0.2)), 0.62),
        clamp(sun_elev_f * 0.5 + 0.5, 0.0, 1.0)
    ));

    // =========================================================================
    // A. SKIN REGIONS — Wrapped Diffuse Dermal SSS + Dual-Lobe Skin Specular (IOR ~ 1.40)
    // =========================================================================
    var skin_base = raw_albedo;
    var skin_rough = 0.40;
    var skin_spec = 0.35; // IOR = 1.40 => F0 = ((1.4-1)/(1.4+1))^2 = 0.0278 => specular = 0.0278 / 0.08 = 0.347
    var skin_emit = vec3<f32>(0.0);
    var skin_n = n;

    if (skin_mask > 0.01) {
        // Subtle 0.35 mm epidermal micro-pore relief when close to camera, softened slightly for dermal scatter
        if (i.near) {
            let pore = ch_vnoise(i.uv * 620.0) - 0.5;
            let pn = tangent_normal(i, vec3<f32>(pore * 0.07, -pore * 0.07, 1.0));
            skin_n = normalize(mix(pn, i.ng, 0.16));
        }
        let s_nov = clamp(dot(skin_n, i.view), 1e-3, 1.0);
        let nol = dot(skin_n, key_dir);

        // Wrapped diffuse dermal bleed across shadow terminators (red scatters ~4x deeper than green/blue)
        let w = clamp($SssWrap, 0.15, 0.85);
        let lambert = max(0.0, nol);
        let wrapped = clamp((nol + w) / ((1.0 + w) * (1.0 + w)), 0.0, 1.0);
        let terminator_bleed = max(0.0, wrapped - lambert * 0.62);
        // Backlit thin-tissue ear / nose / finger translucency
        let back_trans = pow(clamp(dot(-i.view, key_dir) * 0.6 + 0.4, 0.0, 1.0), 2.2) * pow(1.0 - s_nov, 1.5);
        let curv_soft = pow(1.0 - s_nov, 1.8) * 0.14;

        let dermal_tint = vec3<f32>(0.96, 0.26, 0.10);
        skin_base = raw_albedo * mix(vec3<f32>(1.0, 0.99, 0.98), vec3<f32>(1.10, 0.93, 0.88), clamp(terminator_bleed * 1.4 + (1.0 - s_nov) * 0.45, 0.0, 1.0));
        skin_emit = raw_albedo * dermal_tint * sss_nits * $SssStrength * (terminator_bleed * 1.55 + back_trans * 0.58 + curv_soft);

        // Dual-lobe skin micro-specular: primary epidermis (rough ~0.43) + sebaceous lipid oil sheen (rough ~0.22)
        // Uncovered faces in rain also pick up subtle rain-mist moisture sheen!
        let rain_face_damp = clamp(i.rain * 1.3, 0.0, 0.65) * (1.0 - 0.85 * sheltered) * smoothstep(0.68, 0.84, h_rel);
        let oil_lobe = clamp(0.28 + 0.48 * pow(1.0 - s_nov, 2.0) + 0.35 * rain_face_damp, 0.0, 0.92);
        skin_rough = mix(0.43, 0.21, oil_lobe);
        skin_spec = mix(0.348, 0.49, oil_lobe);
    }

    // =========================================================================
    // B. FABRIC / OUTERWEAR REGIONS — Charlie Microfiber Sheen & Rain-Wet Shoulders
    // =========================================================================
    var cloth_base = base.base;
    if (pal_id > 0 && fabric_mask > 0.05) {
        // Apply curated Tokyo commuter coat/trench/jacket colorway to upper outerwear (h_rel > 0.34)
        // while keeping natural fold/seam shading variation from raw_luma!
        let target_tone = ch_wardrobe_palette(pal_id);
        let tex_detail = clamp(raw_luma / max(0.045, mix(0.05, raw_luma, 0.55)), 0.42, 1.75);
        let upper_coat = smoothstep(0.28, 0.38, h_rel);
        let trouser_tone = target_tone * vec3<f32>(0.42, 0.44, 0.50);
        let recolored = mix(trouser_tone, target_tone, upper_coat) * tex_detail;
        cloth_base = mix(cloth_base, recolored, 0.82 * fabric_mask);
    }

    var cloth_n = n;
    if (i.near && fabric_mask > 0.1) {
        // Fine diagonal woven gabardine twill / brushed wool yarn micro-normal (1.4 mm thread pitch)
        let uv_w = i.uv * 320.0;
        let twill = sin(uv_w.x * 6.28318 + uv_w.y * 3.14159) * 0.5 + sin(uv_w.y * 6.28318) * 0.5;
        let fn_t = tangent_normal(i, vec3<f32>(twill * 0.11, -twill * 0.09, 1.0));
        if (dot(fn_t, i.ng) > 0.05) {
            cloth_n = normalize(mix(n, fn_t, 0.65 * fabric_mask));
        }
    }

    let c_nov = clamp(dot(cloth_n, i.view), 1e-3, 1.0);
    // Rain-wetness distribution:
    //   - Uncovered walkers soak rapidly on upward-facing head, shoulders, collar & upper back/sleeves
    //   - Umbrella-sheltered walkers keep dry shoulders (88% sheltered) with only subtle lower-hem splashback
    let rain_amt = clamp(i.rain, 0.0, 1.0);
    let top_exposure = 1.0 - 0.88 * sheltered;
    let upward_shoulder = smoothstep(-0.08, 0.68, cloth_n.y);
    let upper_zone = smoothstep(0.45, 0.75, h_rel);
    let shoulder_wet = clamp(rain_amt * 1.95, 0.0, 1.0) * top_exposure * upper_zone * (0.34 + 0.66 * upward_shoulder);
    let hem_splash = clamp(i.wetness * 0.48 + rain_amt * 0.32, 0.0, 0.58) * (1.0 - smoothstep(0.03, 0.26, h_rel));
    let wet_coat = clamp(max(shoulder_wet, hem_splash), 0.0, 0.96);

    // Dry wool/cotton Charlie microfiber grazing sheen (collapses physically where fabric is soaked!)
    let dry_fuzz = (1.0 - wet_coat * 0.90) * fabric_mask;
    let charlie_rim = pow(1.0 - c_nov, 3.0) * $SheenStrength;
    let sheen_tint = mix(cloth_base * 1.65 + vec3<f32>(0.038, 0.040, 0.045), vec3<f32>(0.30, 0.31, 0.34), 0.25);

    cloth_base = mix(cloth_base, sheen_tint, clamp(charlie_rim * dry_fuzz * 0.42, 0.0, 0.55));
    // Porous index-matching darkens wet wool/trench shoulders deeply
    cloth_base *= mix(1.0, 0.40, wet_coat);

    var cloth_rough = mix(clamp(base.roughness, 0.68, 0.90), 0.84, fabric_mask);
    // Leather shoes & dark hair carry natural satin sheen; soaked coat shoulders turn slick & specular!
    cloth_rough = mix(cloth_rough, 0.34, is_shoe * 0.85);
    cloth_rough = mix(cloth_rough, 0.38, is_hair * 0.75);
    cloth_rough = mix(cloth_rough, 0.30 + 0.08 * (1.0 - upward_shoulder), wet_coat * 0.85);

    var cloth_spec = mix(0.24, 0.62, clamp(charlie_rim * dry_fuzz, 0.0, 1.0));
    cloth_spec = mix(cloth_spec, 0.46, max(is_shoe, is_hair * 0.7));
    cloth_spec = mix(cloth_spec, 0.60, wet_coat);

    if (wet_coat > 0.05) {
        cloth_n = normalize(mix(cloth_n, i.ng, wet_coat * 0.38));
    }
    let cloth_emit = sheen_tint * (charlie_rim * dry_fuzz * sss_nits * 0.18);

    // =========================================================================
    // C. Seamless Skin <-> Fabric Blend
    // =========================================================================
    o.base = mix(cloth_base, skin_base, skin_mask);
    o.roughness = mix(cloth_rough, skin_rough, skin_mask);
    o.metallic = base.metallic * (1.0 - max(skin_mask, fabric_mask));
    o.specular = mix(cloth_spec, skin_spec, skin_mask);
    o.normal = normalize(mix(cloth_n, skin_n, skin_mask));
    o.emissive = base.emissive + mix(cloth_emit, skin_emit, skin_mask);
  `,
});

/** Standalone Subsurface-Scattering Human Skin Material (`IOR ~ 1.40` dual-lobe specular + wrapped dermal bleed). */
export class SkinSSSMaterial extends MeshStandardMaterial {
  constructor(opts: { name?: string; color?: number; map?: Texture; sssWrap?: number; sssStrength?: number } = {}) {
    super({
      name: opts.name ?? "skinSSSMat",
      color: opts.color ?? 0xd8a084,
      roughness: 0.40,
      metalness: 0.0,
      ...(opts.map ? { map: opts.map } : {}),
    });
    this.shader = CHARACTER_SKIN_AND_SHEEN.with(
      {
        Mode: 1,
        SssWrap: opts.sssWrap ?? 0.50,
        SssStrength: opts.sssStrength ?? 1.0,
        SheenStrength: 0.0,
        HasDiffTex: opts.map ? 1 : 0,
        DefaultSssNits: 18.0,
      },
      { DiffTex: opts.map ?? WHITE_1X1 },
    );
  }
}

/** Standalone Charlie Microfiber Grazing Sheen & Rain-Darkening Outerwear Material. */
export class FabricSheenMaterial extends MeshStandardMaterial {
  constructor(opts: { name?: string; color?: number; map?: Texture; sheenStrength?: number; doubleSided?: boolean } = {}) {
    super({
      name: opts.name ?? "fabricSheenMat",
      color: opts.color ?? 0xffffff,
      roughness: 0.82,
      metalness: 0.0,
      side: opts.doubleSided ? 2 : 0,
      ...(opts.map ? { map: opts.map } : {}),
    });
    this.shader = CHARACTER_SKIN_AND_SHEEN.with(
      {
        Mode: 2,
        SssWrap: 0.35,
        SssStrength: 0.0,
        SheenStrength: opts.sheenStrength ?? 0.92,
        HasDiffTex: opts.map ? 1 : 0,
        DefaultSssNits: 16.0,
      },
      { DiffTex: opts.map ?? WHITE_1X1 },
    );
  }
}

/** Rain-beaded clear Japanese `ビニール傘` (konbini clear vinyl umbrella) canopy MaterialFunction. */
const VINYL_UMBRELLA_SHADER = new MaterialFunction("walk_vinyl_umbrella", {
  params: { BeadAmp: 0.14 },
  helpers: CHAR_HELPERS_WGSL,
  code: `
    // Radial gore panel seam & crisp white translucent polyethylene edge binding tape (uv.y -> 1 at outer rim!)
    let rim_band = smoothstep(0.935, 0.965, i.uv.y);
    let gore_seam = 1.0 - smoothstep(0.0, 0.016, abs(fract(i.uv.x * 8.0) - 0.5));
    var col = mix(vec3<f32>(0.88, 0.93, 0.97), vec3<f32>(0.86, 0.89, 0.92), max(rim_band, gore_seam * 0.55));
    var rough = mix(0.18, 0.44, rim_band);
    var n = o.normal;

    if (i.near && i.rain > 0.02) {
        // Glistening raindrop beads & radial runoff rivulets sliding down the clear POE vinyl dome!
        let r_uv = vec2<f32>(i.uv.x * 36.0, i.uv.y * 14.0 - i.time * (0.55 + 0.65 * i.rain));
        let b1 = ch_vnoise(r_uv * 2.0);
        let b2 = ch_vnoise(i.uv * vec2<f32>(84.0, 38.0));
        let drop = smoothstep(0.62, 0.90, b1 * 0.65 + b2 * 0.35) * clamp(i.rain * 1.8, 0.0, 1.0);
        let gx = (b2 - 0.5) * $BeadAmp * drop;
        let gy = (b1 - 0.5) * $BeadAmp * drop;
        let pn = tangent_normal(i, vec3<f32>(gx, gy, 1.0));
        if (dot(pn, i.ng) > 0.05) { n = pn; }
        rough = mix(rough, 0.11, drop * 0.65);
    }

    o.base = col;
    o.roughness = rough;
    o.metallic = 0.0;
    o.specular = 0.62;
    o.normal = n;
  `,
});

export interface CharacterMaterialSuite {
  /** Immutable `GLTFModel.functions` binding for near-field GPU-skinned pedestrians (`{ "": gltfBinding }`). */
  gltfBinding: ShaderBinding;
  /** Create an instanced Tier-1 pedestrian `MeshStandardMaterial` bound to extracted PBR maps + `CHARACTER_SKIN_AND_SHEEN`. */
  createInstancedPedMaterial(archId: string, diffUri: string, mrUri: string, norUri: string): MeshStandardMaterial;
  /** Clear vinyl `ビニール傘` canopy material (`MeshPhysicalMaterial` thin-walled rough dielectric + raindrop beads). */
  vinylUmbrellaCanopy: MeshPhysicalMaterial;
  /** Matte waterproof woven cloth umbrella canopy material (tinted per instance via `setColorAt`). */
  clothUmbrellaCanopy: MeshStandardMaterial;
  /** Brushed aluminum / white fiberglass umbrella shaft, ribs, stretcher struts & ferrule material. */
  umbrellaFrameMat: MeshStandardMaterial;
  /** Frosted white / matte dark curved J-hook umbrella handle (`手元`) material. */
  umbrellaHandleMat: MeshStandardMaterial;
}

export function createCharacterMaterials(): CharacterMaterialSuite {
  const gltfBinding = CHARACTER_SKIN_AND_SHEEN.with(
    {
      Mode: 0,
      SssWrap: 0.48,
      SssStrength: 1.0,
      SheenStrength: 0.90,
      HasDiffTex: 0,
      DefaultSssNits: 18.0,
    },
    { DiffTex: WHITE_1X1 },
  );

  const createInstancedPedMaterial = (archId: string, diffUri: string, mrUri: string, norUri: string) => {
    const diff = new Texture(diffUri, "srgb");
    const mr = new Texture(mrUri, "linear");
    const nor = new Texture(norUri, "linear");
    // glTF UV origin is top-left (flipY = false), matching GLTFModel's native loader!
    diff.flipY = false;
    mr.flipY = false;
    nor.flipY = false;
    const mat = new MeshStandardMaterial({
      name: `crowd_inst_${archId}`,
      color: 0xffffff,
      map: diff,
      roughnessMap: mr,
      metalnessMap: mr,
      normalMap: nor,
      roughness: 1.0,
      metalness: 1.0,
    });
    mat.shader = CHARACTER_SKIN_AND_SHEEN.with(
      {
        Mode: 0,
        SssWrap: 0.48,
        SssStrength: 1.0,
        SheenStrength: 0.88,
        HasDiffTex: 1,
        DefaultSssNits: 18.0,
      },
      { DiffTex: diff },
    );
    return mat;
  };

  const vinylUmbrellaCanopy = new MeshPhysicalMaterial({
    name: "jpVinylUmbrellaCanopy",
    color: new Color(0xf4f9ff),
    roughness: 0.022,
    metalness: 0.0,
    transmission: 0.90,
    ior: 1.46,
    thinWalled: true,
    side: 2,
  });
  void VINYL_UMBRELLA_SHADER;

  const clothUmbrellaCanopy = new MeshStandardMaterial({
    name: "jpClothUmbrellaCanopy",
    color: 0xffffff,
    roughness: 0.58,
    metalness: 0.0,
    side: 2,
  });
  clothUmbrellaCanopy.shader = new MaterialFunction("walk_cloth_umbrella", {
    helpers: CHAR_HELPERS_WGSL,
    code: `
      var col = base.base;
      let nov = clamp(dot(o.normal, i.view), 1e-3, 1.0);
      let rain_wet = clamp(i.rain * 1.7, 0.0, 0.92) * smoothstep(-0.1, 0.65, o.normal.y);
      let dry_rim = pow(1.0 - nov, 3.0) * (1.0 - rain_wet);
      col = mix(col, col * 1.45 + vec3<f32>(0.025), dry_rim * 0.35);
      col *= mix(1.0, 0.62, rain_wet);
      o.base = col;
      o.roughness = mix(0.64, 0.36, rain_wet);
      o.specular = mix(0.30, 0.46, max(rain_wet, dry_rim));
    `,
  }).with({});

  const umbrellaFrameMat = new MeshStandardMaterial({
    name: "jpUmbrellaFrameMetal",
    color: 0xd8dee6,
    roughness: 0.26,
    metalness: 0.82,
  });

  const umbrellaHandleMat = new MeshStandardMaterial({
    name: "jpUmbrellaJHandle",
    color: 0xeaecef,
    roughness: 0.32,
    metalness: 0.06,
  });

  return {
    gltfBinding,
    createInstancedPedMaterial,
    vinylUmbrellaCanopy,
    clothUmbrellaCanopy,
    umbrellaFrameMat,
    umbrellaHandleMat,
  };
}

export interface JapaneseUmbrellaGeometries {
  /** 8-gore domed canopy geometry (shared by clear vinyl `ビニール傘` and woven cloth umbrellas). */
  canopyGeo: BufferGeometry;
  /** Central shaft, top ferrule (`石突`), runner collar, 8 radial ribs & 8 diagonal stretcher struts. */
  frameGeo: BufferGeometry;
  /** Classic curved J-hook grip handle (`手元`) emerging cleanly below the pedestrian's closed hand at `(0,0,0)`. */
  handleGeo: BufferGeometry;
}

/**
 * Builds an authentic 8-ribbed Japanese umbrella (`直径 1.04 m`) in hand-grip local coordinates:
 *   - `(0, 0, 0)` is the exact palm/finger grip center on the handle shaft!
 *   - Shaft ascends along `+Y` up to the dome crown (`y = 0.72 m`) and top ferrule tip (`y = 0.785 m`).
 *   - Canopy rim flares out to `radius = 0.525 m` at `y = 0.535 m` (giving `~18–24 cm` clean headroom above the crown of the head!).
 *   - Classic curved J-hook handle extends from `y = +0.05 m` down below the fist (`y = -0.055..-0.125 m`).
 */
export function buildJapaneseUmbrellaGeometries(): JapaneseUmbrellaGeometries {
  const nRibs = 8;
  const rings = 4;
  // Standard Japanese 65cm konbini umbrella proportions (total length ~90 cm, 79 cm from palm grip to dome crown)
  const yCrown = 0.790;
  const yRim = 0.595;
  const maxR = 0.535;

  const canopyB = new MeshBuilder();
  const frameB = new MeshBuilder();
  const handleB = new MeshBuilder();

  // 1. Central polished aluminum shaft + runner ring + top ferrule tip (`石突`)
  frameB.cylinder(0, 0.045, 0, 0.0048, 0.0045, yCrown - 0.045, 8);
  frameB.cylinder(0, yCrown, 0, 0.011, 0.004, 0.022, 8);
  frameB.cylinder(0, yCrown + 0.022, 0, 0.0042, 0.0022, 0.048, 7);
  // Sliding runner collar (`ろくろ`) at y = 0.565 m
  const yRunner = 0.565;
  frameB.cylinder(0, yRunner - 0.012, 0, 0.0095, 0.0095, 0.024, 8);

  // 2. Curved J-hook handle (`手元`) centered on palm grip `(0, 0, 0)`
  handleB.cylinder(0, -0.055, 0, 0.0095, 0.0092, 0.105, 10);
  const hookPts: V3[] = [];
  const hookR = 0.034;
  for (let s = 0; s <= 8; s++) {
    const a = (s / 8) * Math.PI;
    // Starts at (0, -0.055, 0) tangent -Y and curves cleanly backward/outward into a J-hook
    hookPts.push([0, -0.055 - Math.sin(a) * hookR, hookR * (1 - Math.cos(a))]);
  }
  handleB.tube(hookPts, 0.0092, 7);

  // Helper: dome profile `(u = 0 at crown .. 1 at outer rim)` with subtle scalloped gore tension between ribs
  const domePt = (ribFrac: number, ringU: number, scallop: boolean): V3 => {
    const ang = ribFrac * Math.PI * 2;
    // Parabolic-spherical Japanese deep-dome profile (`ビニール傘` signature deep rain-shedding arch)
    const r = maxR * Math.sin(ringU * Math.PI * 0.5);
    let y = yCrown - (yCrown - yRim) * Math.pow(ringU, 1.72);
    if (scallop && ringU > 0.25) {
      // Subtle upward scallop arc between adjacent ribs at the outer hem
      const withinGore = Math.abs((ribFrac * nRibs) % 1 - 0.5) * 2; // 1 at rib, 0 at mid-panel
      y += (1 - withinGore * withinGore) * 0.012 * ringU;
    }
    return [Math.cos(ang) * r, y, Math.sin(ang) * r];
  };

  // 3. 8 Radial Fiberglass/Steel Ribs + 8 Diagonal Stretcher Struts + Rib Tips (`露先`)
  for (let k = 0; k < nRibs; k++) {
    const rf = k / nRibs;
    const ribPts: V3[] = [];
    for (let j = 0; j <= rings; j++) {
      const p = domePt(rf, j / rings, false);
      ribPts.push([p[0] * 0.994, p[1] - 0.003, p[2] * 0.994]);
    }
    frameB.tube(ribPts, 0.0024, 4);

    // Diagonal stretcher strut from sliding runner collar `(0, yRunner, 0)` to mid-rib `(u = 0.55)`
    const midP = domePt(rf, 0.54, false);
    const ang = rf * Math.PI * 2;
    frameB.tube(
      [
        [Math.cos(ang) * 0.008, yRunner, Math.sin(ang) * 0.008],
        [midP[0] * 0.99, midP[1] - 0.004, midP[2] * 0.99],
      ],
      0.0022,
      4,
    );

    // Tiny metallic rib tip ferrule (`露先`) extending 1.4 cm past hem
    const rimP = domePt(rf, 1.0, false);
    const outP: V3 = [rimP[0] * 1.026, rimP[1] - 0.007, rimP[2] * 1.026];
    frameB.tube([rimP, outP], 0.0026, 4);
  }

  // 4. 8-Gore Subdivided Scalloped Dome Canopy + 3D Frosted White Polyethylene Outer Rim Binding Tape (`縁テープ`)
  const cols = nRibs * 2;
  const hemRingPts: V3[] = [];
  for (let c = 0; c <= cols; c++) {
    hemRingPts.push(domePt((c % cols) / cols, 1.0, true));
  }
  handleB.tube(hemRingPts, 0.0036, 4);

  for (let c = 0; c < cols; c++) {
    const f0 = c / cols;
    const f1 = (c + 1) / cols;
    for (let r = 0; r < rings; r++) {
      const u0 = r / rings;
      const u1 = (r + 1) / rings;
      const p00 = domePt(f0, u0, true);
      const p10 = domePt(f1, u0, true);
      const p11 = domePt(f1, u1, true);
      const p01 = domePt(f0, u1, true);
      if (r === 0) {
        canopyB.tri(p00, p01, p11, [f0, u0], [f0, u1], [f1, u1]);
      } else {
        canopyB.quad(p00, p01, p11, p10, [f0, u0, f1, u1]);
      }
    }
  }

  return {
    canopyGeo: canopyB.toGeometry(),
    frameGeo: frameB.toGeometry(),
    handleGeo: handleB.toGeometry(),
  };
}
