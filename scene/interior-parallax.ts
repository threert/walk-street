// Physically Grounded WGSL Ray-Box 3D Interior Mapping Material (`InteriorParallaxMaterial`)
// Built on ThreeRT's `LibraryMaterial` & `MaterialFunction` contract (`engine/docs/MATERIAL_FUNCTIONS.md`).
//
// Features:
//   - Analytically subdivides facade / window world coordinates into true 3D room boxes
//     (`roomWidth ~ 3.2m`, `roomHeight ~ 3.1m`, `roomDepth ~ 2.8..4.2m`) behind exterior dielectric glass.
//   - Transforms incoming camera view ray (`-i.view`) into local room axes `(tRight, tUp, tDeep)` and
//     analytically intersects:
//       1) Exterior Venetian blinds / parted curtains layer (`z = 0.08m`)
//       2) Mid-room 3D parallax furnishings plane (`z = 0.50 * roomDepth`: office monitors, desks, pendant lamps)
//       3) All 5 interior room planes (ceiling, floor, back wall, left wall, right wall) with 3D edge/corner AO!
//   - Deterministic per-room hash (`std_h21`) generates 4 distinct Tokyo interior archetypes:
//       0: Modern Tokyo Office (twin recessed LED troffers, cool-neutral concrete walls, glowing desk monitors)
//       1: Warm Residential Apartment (warm pendant ceiling pool, wallpaper, bookshelves, parted curtains)
//       2: Design Atelier / Bookstore Upper Studio (track lighting, full-height multi-shelf bookcases, framed art)
//       3: Warm Izakaya / Lounge Upper Floor (warm amber shoji & cedar timber ribs, lantern glow pool)
//   - Smooth Day -> Golden -> Dusk -> Night schedule (`litFraction`, `nightNits`, `dayInteriorNits`)
//     paired with physical dielectric glass Fresnel reflection (`roughness ~ 0.028`, per-pane micro-tilt).

import {
  Color,
  LibraryMaterial,
  MaterialFunction,
  type ColorLike,
  type DerivedFields,
  type ShaderBinding,
} from "@threert/scene";

const INTERIOR_HASH_HELPERS = `
fn std_h21(p: vec2<f32>) -> f32 {
    return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453123);
}
fn ip_hash31(p: vec3<f32>) -> f32 {
    return fract(sin(dot(p, vec3<f32>(127.1, 311.7, 74.7))) * 43758.5453123);
}
`;

export const INTERIOR_PARALLAX_FN = new MaterialFunction("walk_interior_parallax", {
  params: {
    // RoomDims: x = roomWidth (m), y = roomHeight (m), z = roomDepth (m), w = groundFloorOffset (m)
    RoomDims: [3.2, 3.1, 3.4, 0.15],
    // Schedule: x = litFraction (0..1), y = nightNits, z = dayAmbientNits, w = seed
    Schedule: [0.68, 95.0, 14.0, 0.0],
    // Glass: rgb = exterior dielectric glass base tint, w = glassRoughness
    Glass: [0.024, 0.034, 0.046, 0.028],
    // Mullion: x = subMullionCross (0=none, 1=hero casement cross), y = blindChance, z = warmBias (0..1), w = specular
    Mullion: [0.0, 0.46, 0.58, 0.78],
  },
  helpers: INTERIOR_HASH_HELPERS,
  code: `
    let wp = i.wp;
    let ng = normalize(i.ng);

    // Construct orthonormal room basis: tRight (+X along facade), tUp (+Y), tDeep (-ng into room)
    let upRef = vec3<f32>(0.0, 1.0, 0.0);
    let rawRight = cross(upRef, ng);
    let rightLen = length(rawRight);
    // Horizontal roof/sill fallback
    if (rightLen < 0.15) {
        o.base = $Glass.rgb;
        o.roughness = 0.35;
        o.metallic = 0.2;
        o.specular = 0.5;
        return o;
    }
    let tRight = rawRight / rightLen;
    let tUp = normalize(cross(ng, tRight));
    let tDeep = -ng;

    let roomW = max($RoomDims.x, 1.2);
    let roomH = max($RoomDims.y, 1.6);
    let baseDepth = max($RoomDims.z, 1.6);
    let yBase = $RoomDims.w;

    // Continuous world-aligned facade coordinates so adjacent window panes opening into the same room align seamlessly,
    // while each room cell gets an invariant 3D room coordinate!
    let uWorld = dot(wp, tRight);
    let vWorld = wp.y - yBase;

    let cellX = floor(uWorld / roomW);
    let cellY = floor(vWorld / roomH);
    // Distinguish buildings on opposite sides of street / block via quantized room center along normal
    let planeBucket = floor(dot(wp, ng) * 0.25 + 0.5);
    let roomId = vec2<f32>(cellX + planeBucket * 17.0, cellY + $Schedule.w * 13.0);

    let h1 = std_h21(roomId);
    let h2 = std_h21(roomId * 1.73 + vec2<f32>(11.3, 5.7));
    let h3 = std_h21(roomId * 2.41 + vec2<f32>(3.9, 19.1));
    let h4 = std_h21(roomId * 3.17 + vec2<f32>(23.4, 7.2));
    let floorHash = std_h21(vec2<f32>(cellY, planeBucket * 7.1 + $Schedule.w));

    // Local entry point on the glass pane in metres: x in [0, roomW], y in [0, roomH], z = 0
    let entryX = fract(uWorld / roomW) * roomW;
    let entryY = fract(vWorld / roomH) * roomH;
    let roomD = baseDepth * (0.82 + 0.42 * h2);

    // Optional crisp dark-anodized micro sub-mullion & EPDM rubber glazing gasket around window UV perimeter
    if ($Mullion.x > 0.5) {
        let ux = i.uv.x;
        let uy = i.uv.y;
        let edgeD = min(min(ux, 1.0 - ux), min(uy, 1.0 - uy));
        // 8mm EPDM rubber perimeter glazing gasket around the casement glass!
        if (edgeD < 0.016) {
            o.base = vec3<f32>(0.018, 0.019, 0.022);
            o.roughness = 0.68;
            o.metallic = 0.05;
            o.specular = 0.28;
            return o;
        }
    }

    // Per-pane subtle architectural float-glass wave / micro-tilt (0.35 deg) for natural sky reflection variety
    let lodFade = 1.0 - smoothstep(0.02, 0.12, exp2(i.lod)) * 0.6;
    let glassN = normalize(
        ng +
        tRight * ((h1 - 0.5) * 0.018 * lodFade) +
        tUp * ((h2 - 0.5) * 0.014 * lodFade)
    );

    // Physical Schlick Fresnel of exterior float glass (IOR ~ 1.52 => F0 = 0.043)
    let cosTheta = clamp(dot(glassN, i.view), 0.0, 1.0);
    let fresnel = 0.043 + (1.0 - 0.043) * pow(1.0 - cosTheta, 5.0);
    let transmission = 1.0 - fresnel;

    // Transform incoming ray (-i.view) into room coordinates
    let vIn = -i.view;
    let rx = dot(vIn, tRight);
    let ry = dot(vIn, tUp);
    let rz = max(dot(vIn, tDeep), 0.06);

    // Analytic Ray-Box intersection against all 5 interior planes:
    //   faceId: 0 = back wall, 1 = ceiling, 2 = floor, 3 = left wall, 4 = right wall
    let tBack = roomD / rz;
    let tCeil = select(1e6, (roomH - entryY) / max(ry, 1e-4), ry > 1e-4);
    let tFloor = select(1e6, -entryY / min(ry, -1e-4), ry < -1e-4);
    let tRightWall = select(1e6, (roomW - entryX) / max(rx, 1e-4), rx > 1e-4);
    let tLeftWall = select(1e6, -entryX / min(rx, -1e-4), rx < -1e-4);

    var tHit = tBack;
    var faceId = 0;
    if (tCeil < tHit) { tHit = tCeil; faceId = 1; }
    if (tFloor < tHit) { tHit = tFloor; faceId = 2; }
    if (tLeftWall < tHit) { tHit = tLeftWall; faceId = 3; }
    if (tRightWall < tHit) { tHit = tRightWall; faceId = 4; }

    let hitX = clamp(entryX + rx * tHit, 0.0, roomW);
    let hitY = clamp(entryY + ry * tHit, 0.0, roomH);
    let hitZ = clamp(rz * tHit, 0.0, roomD);

    // Normalized room coordinates u in [0,1] (left->right), v in [0,1] (floor->ceiling), d in [0,1] (glass->back)
    let uN = hitX / roomW;
    let vN = hitY / roomH;
    let dN = hitZ / roomD;

    // True 3D room corner & edge ambient occlusion (creases where walls, ceiling, and floor meet!)
    let edgeX = smoothstep(0.0, 0.11, min(uN, 1.0 - uN));
    let edgeY = smoothstep(0.0, 0.11, min(vN, 1.0 - vN));
    let edgeZ = smoothstep(0.0, 0.12, 1.0 - dN * 0.88);
    let cornerAO = (0.46 + 0.54 * edgeX * edgeY) * (0.52 + 0.48 * edgeZ);

    // Choose interior archetype & color temperature
    let warmSelect = fract(h3 * 0.65 + floorHash * 0.35) < $Mullion.z;
    // 0: Cool/Neutral Office, 1: Warm Apartment, 2: Bookshelf Studio, 3: Warm Timber Lounge
    var arch = 0;
    if (warmSelect) {
        if (h4 < 0.42) { arch = 1; }
        else if (h4 < 0.76) { arch = 2; }
        else { arch = 3; }
    } else if (h4 > 0.65) {
        arch = 2;
    }

    var lightTint = mix(vec3<f32>(0.84, 0.91, 1.0), vec3<f32>(0.97, 0.94, 0.86), h2); // 4200K-5500K office LED
    if (arch == 1) {
        lightTint = mix(vec3<f32>(1.0, 0.82, 0.56), vec3<f32>(1.0, 0.88, 0.68), h2);   // 2800K warm home
    } else if (arch == 2) {
        lightTint = mix(vec3<f32>(1.0, 0.86, 0.64), vec3<f32>(0.98, 0.91, 0.78), h1);  // 3200K gallery halogen
    } else if (arch == 3) {
        lightTint = vec3<f32>(1.0, 0.74, 0.44);                                         // 2400K warm izakaya/lounge
    }

    var surfAlbedo = vec3<f32>(0.24, 0.25, 0.27);
    var emitShape = 0.0;

    if (faceId == 1) {
        // ==================== CEILING PLANE (y = roomH) ====================
        // Acoustic tile / timber beam grid + glowing recessed LED panels or warm pendant ceiling wash!
        let gridX = abs(fract(uN * 4.0) - 0.5);
        let gridZ = abs(fract(dN * 4.0) - 0.5);
        let tileSeam = 1.0 - smoothstep(0.0, 0.035, min(gridX, gridZ));

        if (arch == 0) {
            // Twin linear recessed office LED troffer panels running into room depth
            let barX = abs(abs(uN - 0.5) - 0.24);
            let barZ = abs(fract(dN * 2.0 + 0.15) - 0.5);
            let panel = (1.0 - smoothstep(0.055, 0.095, barX)) * (1.0 - smoothstep(0.28, 0.36, barZ));
            surfAlbedo = vec3<f32>(0.34, 0.35, 0.37) * (1.0 - 0.28 * tileSeam);
            emitShape = 0.24 + 1.85 * panel;
        } else if (arch == 3) {
            // Exposed dark cedar ceiling rafters + warm lantern pool in room center
            let rafter = 1.0 - smoothstep(0.0, 0.08, abs(fract(dN * 5.0) - 0.5));
            let pool = 1.0 - smoothstep(0.08, 0.46, length(vec2<f32>(uN - 0.5, dN - 0.48)));
            surfAlbedo = mix(vec3<f32>(0.26, 0.19, 0.13), vec3<f32>(0.11, 0.075, 0.05), rafter);
            emitShape = 0.22 + 1.55 * pool * (1.0 - 0.45 * rafter);
        } else {
            // Apartment / Studio: central flush-mount circular luminaire + warm ceiling bounce
            let distC = length(vec2<f32>(uN - 0.5, dN - 0.46));
            let fixture = 1.0 - smoothstep(0.08, 0.14, distC);
            let halo = 1.0 - smoothstep(0.10, 0.52, distC);
            surfAlbedo = vec3<f32>(0.38, 0.36, 0.33) * (1.0 - 0.16 * tileSeam);
            emitShape = 0.26 + 0.65 * halo + 1.75 * fixture;
        }
    } else if (faceId == 2) {
        // ==================== FLOOR PLANE (y = 0) ====================
        let plank = 0.88 + 0.22 * fract(sin(floor(uN * 14.0) * 91.7) * 43758.5);
        if (arch == 0) {
            // Commercial carpet tiles + workstation shadow footprints
            let deskShadow = smoothstep(0.15, 0.22, uN) * smoothstep(0.85, 0.78, uN) * smoothstep(0.25, 0.35, dN) * smoothstep(0.75, 0.65, dN);
            surfAlbedo = vec3<f32>(0.13, 0.14, 0.16) * plank * (1.0 - 0.38 * deskShadow);
        } else {
            // Warm oak / cedar hardwood planks + area rug
            let rug = smoothstep(0.18, 0.22, uN) * smoothstep(0.82, 0.78, uN) * smoothstep(0.24, 0.28, dN) * smoothstep(0.78, 0.74, dN);
            let wood = vec3<f32>(0.28, 0.19, 0.12) * plank;
            surfAlbedo = mix(wood, vec3<f32>(0.34, 0.29, 0.24), rug * 0.65);
        }
        let floorPool = 1.0 - smoothstep(0.08, 0.62, length(vec2<f32>(uN - 0.5, dN - 0.48)));
        emitShape = 0.16 + 0.38 * floorPool;
    } else if (faceId == 0) {
        // ==================== BACK WALL (z = roomD) ====================
        let ceilWash = smoothstep(0.25, 0.96, vN);
        var wallCol = mix(vec3<f32>(0.28, 0.29, 0.31), vec3<f32>(0.38, 0.35, 0.31), h1);
        if (arch == 3) { wallCol = vec3<f32>(0.32, 0.24, 0.17); }

        // Architectural hallway door portal on one side of back wall
        let doorCenter = select(0.24, 0.76, h2 > 0.5);
        let inDoor = abs(uN - doorCenter) < 0.13 && vN < 0.74;
        if (inDoor) {
            let frame = abs(abs(uN - doorCenter) - 0.122) < 0.012 || vN > 0.72;
            wallCol = select(wallCol * 0.55, vec3<f32>(0.12, 0.09, 0.07), frame);
        } else if (arch == 2 || (arch == 1 && h3 > 0.45)) {
            // Multi-tier built-in bookcase with colorful book spines on the back wall!
            let inCase = abs(uN - (1.0 - doorCenter)) < 0.26 && vN > 0.08 && vN < 0.84;
            if (inCase) {
                let shelfRow = floor(vN * 5.5);
                let shelfFv = fract(vN * 5.5);
                let bookColIdx = floor(uN * 28.0 + shelfRow * 7.0);
                let bh = std_h21(vec2<f32>(bookColIdx, shelfRow + h1 * 11.0));
                let bookTop = 0.58 + 0.30 * bh;
                if (shelfFv < 0.11) {
                    wallCol = vec3<f32>(0.18, 0.12, 0.08); // timber shelf plank
                } else if (shelfFv < bookTop && bh > 0.14) {
                    wallCol = mix(vec3<f32>(0.42, 0.16, 0.14), vec3<f32>(0.16, 0.28, 0.36), fract(bh * 3.7));
                    wallCol = mix(wallCol, vec3<f32>(0.52, 0.46, 0.34), step(0.66, fract(bh * 5.3)));
                } else {
                    wallCol *= 0.42; // recessed shelf shadow cavity
                }
            }
        } else {
            // Framed wall artwork / acoustic office board on back wall
            let artU = abs(uN - (1.0 - doorCenter));
            let artV = abs(vN - 0.56);
            if (artU < 0.18 && artV < 0.16) {
                let border = artU > 0.162 || artV > 0.142;
                wallCol = select(mix(vec3<f32>(0.42, 0.36, 0.28), vec3<f32>(0.22, 0.30, 0.38), h4), vec3<f32>(0.08, 0.08, 0.09), border);
            }
        }
        surfAlbedo = wallCol;
        emitShape = 0.28 + 0.72 * ceilWash + select(0.0, 0.32, inDoor && h4 > 0.4);
    } else {
        // ==================== LEFT & RIGHT SIDE WALLS (x = 0 or roomW) ====================
        let ceilWash = smoothstep(0.20, 0.95, vN);
        var sideCol = mix(vec3<f32>(0.25, 0.26, 0.28), vec3<f32>(0.36, 0.33, 0.29), h1);
        if (arch == 3) {
            // Shoji lattice / vertical cedar ribs along side walls!
            let rib = 1.0 - smoothstep(0.0, 0.08, abs(fract(dN * 6.0) - 0.5));
            sideCol = mix(vec3<f32>(0.36, 0.28, 0.20), vec3<f32>(0.14, 0.09, 0.06), rib);
        } else if (dN > 0.28 && dN < 0.82 && vN > 0.10 && vN < 0.82) {
            // Side-wall shelving / cabinet or whiteboard modulation
            if (arch == 2 || (arch == 0 && faceId == 3)) {
                let shelfFv = fract(vN * 5.0);
                let bh = std_h21(vec2<f32>(floor(dN * 22.0), floor(vN * 5.0) + h2 * 9.0));
                if (shelfFv < 0.12) {
                    sideCol = vec3<f32>(0.17, 0.12, 0.08);
                } else if (shelfFv < 0.62 + 0.25 * bh && bh > 0.18) {
                    sideCol = mix(vec3<f32>(0.38, 0.20, 0.15), vec3<f32>(0.18, 0.26, 0.34), fract(bh * 4.1));
                } else {
                    sideCol *= 0.48;
                }
            } else if (abs(dN - 0.54) < 0.16 && abs(vN - 0.56) < 0.15) {
                // Framed side-wall print catching grazing parallax!
                let frm = abs(dN - 0.54) > 0.142 || abs(vN - 0.56) > 0.132;
                sideCol = select(vec3<f32>(0.46, 0.42, 0.35), vec3<f32>(0.09, 0.09, 0.10), frm);
            }
        }
        surfAlbedo = sideCol;
        // Side-wall grazing scallop light from ceiling luminaire
        let scallop = 1.0 - smoothstep(0.10, 0.68, length(vec2<f32>(dN - 0.46, (1.0 - vN) * 1.15)));
        emitShape = 0.24 + 0.62 * ceilWash + 0.48 * scallop;
    }

    var roomLitRadiance = surfAlbedo * lightTint * emitShape * cornerAO;
    var roomBaseColor = surfAlbedo * cornerAO;

    // ==================== MID-ROOM 3D PARALLAX FURNISHINGS PLANE (z = 0.48 * roomD) ====================
    // Intersects a virtual furniture/pendant plane halfway inside the room so monitors, desks, and pendant lamps
    // exhibit unmistakable multi-layer 3D parallax motion against the back & side walls!
    let midZ = roomD * 0.48;
    let tMid = midZ / rz;
    if (tMid < tHit) {
        let mU = (entryX + rx * tMid) / roomW;
        let mV = (entryY + ry * tMid) / roomH;
        if (mU > 0.0 && mU < 1.0 && mV > 0.0 && mV < 1.0) {
            if (arch == 0 && mV < 0.44) {
                // Office desk slab + glowing dual widescreen monitors at desk height (v in 0.26..0.42)
                let onDesk = abs(mU - 0.5) < 0.34 && mV > 0.22 && mV < 0.26;
                let mon1 = abs(mU - 0.38) < 0.10 && mV >= 0.26 && mV < 0.41;
                let mon2 = abs(mU - 0.61) < 0.09 && mV >= 0.26 && mV < 0.40 && h3 > 0.35;
                if (onDesk) {
                    roomBaseColor = vec3<f32>(0.12, 0.11, 0.10);
                    roomLitRadiance = roomBaseColor * lightTint * 0.35;
                } else if (mon1 || mon2) {
                    roomBaseColor = vec3<f32>(0.05, 0.07, 0.10);
                    // Back-of-monitor silhouette or glowing screen depending on orientation
                    let scrGlow = select(0.15, 1.35, h1 > 0.42);
                    roomLitRadiance = vec3<f32>(0.68, 0.84, 1.0) * scrGlow;
                }
            } else if ((arch == 1 || arch == 3) && mV > 0.64) {
                // Suspended pendant cord & warm lampshade hanging at center of room!
                let onCord = abs(mU - 0.5) < 0.008 && mV > 0.74;
                let shadeW = 0.045 + (0.75 - mV) * 0.42;
                let onShade = mV >= 0.66 && mV <= 0.75 && abs(mU - 0.5) < shadeW;
                if (onCord) {
                    roomBaseColor = vec3<f32>(0.04, 0.04, 0.045);
                    roomLitRadiance *= 0.15;
                } else if (onShade) {
                    roomBaseColor = vec3<f32>(0.42, 0.34, 0.24);
                    roomLitRadiance = lightTint * 2.15;
                }
            }
        }
    }

    // ==================== NEAR-GLASS VENETIAN BLINDS & DRAPED CURTAINS (z = 0.09 m) ====================
    let tBlind = 0.09 / rz;
    if (tBlind < tHit) {
        let bU = clamp((entryX + rx * tBlind) / roomW, 0.0, 1.0);
        let bV = clamp((entryY + ry * tBlind) / roomH, 0.0, 1.0);
        let hasBlinds = h2 < $Mullion.y;
        if (hasBlinds) {
            // Partially lowered horizontal Venetian blinds (drawn from top down to blindFloor = 0.22..0.72)
            let blindFloor = 0.24 + 0.52 * h3;
            if (bV > blindFloor) {
                let slat = fract(bV * 36.0);
                let slatOpen = smoothstep(0.18, 0.48, slat) * (1.0 - smoothstep(0.72, 0.92, slat));
                let slatTint = mix(vec3<f32>(0.52, 0.51, 0.48), vec3<f32>(0.38, 0.31, 0.24), step(0.5, h1));
                roomBaseColor = mix(slatTint * 0.48, roomBaseColor, slatOpen * 0.52);
                roomLitRadiance = mix(slatTint * lightTint * 0.34, roomLitRadiance, 0.22 + 0.68 * slatOpen);
            }
        } else if (arch == 1 && h3 > 0.48) {
            // Soft sheer/woven side curtains framing left & right edges of apartment window
            let curtainEdge = 0.15 + 0.12 * h4;
            let distSide = min(bU, 1.0 - bU);
            if (distSide < curtainEdge) {
                let pleat = 0.78 + 0.22 * sin(bU * 95.0);
                let cCol = vec3<f32>(0.55, 0.52, 0.47) * pleat;
                roomBaseColor = mix(roomBaseColor, cCol * 0.55, 0.82);
                roomLitRadiance = mix(roomLitRadiance, cCol * lightTint * 0.46, 0.68);
            }
        }
    }

    // ==================== DAY / GOLDEN / DUSK / NIGHT OCCUPANCY & GLASS COUPLING ====================
    // Deterministic occupancy score so rooms switch on coherently as litFraction rises from day -> dusk -> night
    let occScore = fract(h1 * 0.68 + floorHash * 0.32);
    let isLit = occScore < $Schedule.x;
    let levelVar = 0.58 + 0.78 * h4;

    // Exterior wetness makes window panes slightly darker/glossier with fine rain streaks at night
    let wet = clamp(i.wetness, 0.0, 1.0);
    let glassRough = mix($Glass.w, max(0.014, $Glass.w * 0.65), wet * 0.5);

    // Base albedo carries dielectric glass tint + daytime interior depth (so sunlit rooms show subtle 3D blinds/walls!)
    let dayDepthFactor = clamp($Schedule.z / 48.0, 0.08, 1.0);
    o.base = $Glass.rgb + roomBaseColor * transmission * (0.28 * dayDepthFactor);
    o.roughness = glassRough;
    o.metallic = 0.0;
    o.specular = $Mullion.w;
    o.normal = glassN;

    let dayBounce = roomBaseColor * ($Schedule.z * 0.34) * transmission;
    var nightLit = vec3<f32>(0.0);
    if (isLit) {
        nightLit = roomLitRadiance * ($Schedule.y * levelVar) * transmission;
    } else if ($Schedule.y > 4.0) {
        // Unlit dusk/night rooms still retain subtle street/corridor ambient bounce so they have 3D depth instead of flat black!
        nightLit = roomBaseColor * vec3<f32>(0.42, 0.52, 0.68) * ($Schedule.y * 0.065) * transmission;
    }
    o.emissive = dayBounce + nightLit * i.power;
  `,
});

export interface InteriorParallaxParameters {
  name?: string;
  /** Individual virtual room width in metres (default: 3.2 m). */
  roomWidth?: number;
  /** Individual virtual room floor-to-ceiling height in metres (default: 3.1 m). */
  roomHeight?: number;
  /** Virtual room depth behind glass in metres (default: 3.4 m). */
  roomDepth?: number;
  /** World Y offset of floor grid origin in metres (default: 0.15 m). */
  groundOffset?: number;
  /** Fraction of rooms actively illuminated (`0..1`, default: `0.68`). */
  litFraction?: number;
  /** Peak interior emission radiance in nits for lit rooms (default: `95`). */
  nightNits?: number;
  /** Subtle daytime sky-bounce interior visibility in nits (default: `14`). */
  dayAmbientNits?: number;
  /** Per-material random seed offset (default: `0`). */
  seed?: number;
  /** Exterior dielectric glass tint (default: `[0.024, 0.034, 0.046]`). */
  glassTint?: ColorLike;
  /** Exterior dielectric glass roughness (default: `0.028`). */
  roughness?: number;
  /** Draw dark EPDM perimeter glazing gasket on UV quad borders (default: `true` for 3D hero windows). */
  perimeterGasket?: boolean;
  /** Probability of partially drawn Venetian blinds (`0..1`, default: `0.46`). */
  blindChance?: number;
  /** Fraction of warm residential/lounge rooms vs cool/neutral offices (`0..1`, default: `0.58`). */
  warmBias?: number;
  /** Dielectric specular F0 control (`0.5` = 4%, `0.78` = architectural coated glass). */
  specular?: number;
  /** Register window triangles in NEE light emitter table (true for hero/street windows, false for far 1.5km carpet). */
  emitterSampling?: boolean;
}

export class InteriorParallaxMaterial extends LibraryMaterial<InteriorParallaxParameters> {
  constructor(p: InteriorParallaxParameters = {}) {
    super(p);
  }

  protected override derived(): DerivedFields {
    if (this.p.emitterSampling === false) {
      return { glow: [0, 0, 0], intensity: 0 };
    }
    const lit = this.p.litFraction ?? 0.68;
    const nits = this.p.nightNits ?? 95;
    // Register average window emission for ThreeRT NEE light sampling when lit at dusk/night
    const avgEmit = Math.max(0, lit * nits * 0.22);
    return {
      glow: [1.0, 0.88, 0.72],
      intensity: avgEmit,
    };
  }

  protected binding(): ShaderBinding {
    const p = this.p;
    const gc = new Color(p.glassTint ?? [0.024, 0.034, 0.046]);
    return INTERIOR_PARALLAX_FN.with({
      RoomDims: [
        p.roomWidth ?? 3.2,
        p.roomHeight ?? 3.1,
        p.roomDepth ?? 3.4,
        p.groundOffset ?? 0.15,
      ],
      Schedule: [
        p.litFraction ?? 0.68,
        p.nightNits ?? 95.0,
        p.dayAmbientNits ?? 14.0,
        p.seed ?? 0.0,
      ],
      Glass: [gc.r, gc.g, gc.b, p.roughness ?? 0.028],
      Mullion: [
        (p.perimeterGasket ?? true) ? 1.0 : 0.0,
        p.blindChance ?? 0.46,
        p.warmBias ?? 0.58,
        p.specular ?? 0.78,
      ],
    });
  }
}
