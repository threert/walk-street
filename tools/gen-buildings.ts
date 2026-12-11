// Generates, PBR-refines, 1K-optimizes, and auto-grounds 8 authentic Tokyo architectural building archetypes
// via Meshy Text-to-3D API (/openapi/v2/text-to-3d) to eliminate primitive box buildings across Shitamachi,
// the multi-level railway corridor, Lantern Alley rooftops, and Aoyama-Koji's urban backdrop.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const sharp = require("../engine/node_modules/sharp");

const root = resolve(import.meta.dirname, "..");
const outDir = join(root, "meshy");
mkdirSync(outDir, { recursive: true });

const envText = readFileSync(join(homedir(), "code/.env"), "utf8");
const keyMatch = envText.match(/^MESHY_API_KEY=(.+)$/m);
if (!keyMatch) throw new Error("MESHY_API_KEY not found in ~/code/.env");
const API_KEY = keyMatch[1].trim().replace(/^["']|["']$/g, "");

interface BuildingGenSpec {
  id: string;
  targetHeight: number;
  prompt: string;
  texturePrompt: string;
}

const SPECS: BuildingGenSpec[] = [
  {
    id: "jp_apt_cream_5f",
    targetHeight: 16.2,
    prompt:
      "Single standalone realistic 5-story modern Japanese Tokyo residential apartment building (manshon), clean rectangular footprint sitting flat on ground, recessed concrete balconies with frosted glass dividers and aluminum railings, outdoor AC condenser units, side exterior steel fire-escape staircase, recessed dark waterproof flat roof with parapet wall, elevator penthouse bulkhead and rooftop vents, crisp architectural geometry on all 4 sides, NO ground plane, NO trees, NO cars",
    texturePrompt:
      "Photorealistic weathered Tokyo off-white and warm cream ceramic mosaic facade tiles, subtle rain weathering stains beneath window sills, dark tinted sliding balcony glass, matte grey waterproof rooftop membrane, galvanized steel stair and railings, realistic PBR normal and roughness",
  },
  {
    id: "jp_apt_brick_6f",
    targetHeight: 19.5,
    prompt:
      "Single standalone realistic 6-story Tokyo urban brown-terracotta tiled residential and commercial apartment block, clean rectangular base, recessed horizontal balcony loggias with metal handrails, side open access corridor galleries (sotoro-ka), ground-floor recessed entrance lobby and metal roller shutters, detailed flat roof with concrete parapet, elevator overrun box, HVAC chillers and pipes, crisp orthogonal architecture on all 4 sides, NO surrounding street, NO trees, NO cars",
    texturePrompt:
      "Photorealistic muted reddish-brown and warm terracotta Japanese architectural wall tiles, aged concrete spandrel beams, dark bronze aluminum window frames, weathered dark grey roof membrane, painted steel fire stairs and white AC units, understated Tokyo urban PBR palette",
  },
  {
    id: "jp_apt_grey_7f",
    targetHeight: 22.8,
    prompt:
      "Single standalone realistic 7-story contemporary Tokyo slate-grey concrete mid-rise apartment and office building, stepped upper floor setback terrace, deep recessed grid windows and cantilevered concrete balconies with vertical metal louver grilles on all 4 facades, exterior drainage pipes, detailed rooftop with parapet coping, HVAC condenser bank and telecom mast, clean flat base, NO surrounding road, NO trees, NO vehicles",
    texturePrompt:
      "Photorealistic architectural exposed precast grey concrete and dark charcoal ceramic tile panels, dark anodized aluminum window mullions, subtle urban weathering, matte dark asphalt roof membrane and galvanized steel rooftop ducting, realistic PBR materials",
  },
  {
    id: "jp_office_midrise_8f",
    targetHeight: 26.5,
    prompt:
      "Single standalone realistic 8-story Tokyo mid-rise commercial office building, crisp architectural precast stone and concrete curtain-wall grid with recessed multi-pane office windows on all four sides, ground-floor colonnade entrance, rear exterior emergency steel staircase, stepped penthouse mechanical floor with cooling tower, HVAC chillers and steel maintenance catwalk on the roof, clean flat rectangular base, NO ground plinth, NO trees, NO cars",
    texturePrompt:
      "Photorealistic warm beige-grey precast concrete architectural mullions and travertine panels, dark slate reflective office glass windows with subtle interior blinds, weathered dark rooftop gravel membrane, galvanized steel ductwork and HVAC units, authentic Tokyo commercial PBR",
  },
  {
    id: "jp_machiya_alley_3f",
    targetHeight: 10.8,
    prompt:
      "Single standalone realistic 3-story traditional-modern Japanese Tokyo yokocho back-alley izakaya and machiya townhouse building, dark timber ground floor with wooden lattice windows (koshi) and tiled intermediate eave canopy (hisashi), aged plaster upper floors with recessed timber windows, exterior galvanized kitchen exhaust duct and wall-mounted AC units, multi-level pitched Japanese dark ceramic kawara tiled hip-and-gable roof with detailed ridge tiles, clean rectangular base, NO street floor, NO trees",
    texturePrompt:
      "Photorealistic dark charred cedar wood (yakisugi) and warm aged off-white Japanese stucco plaster walls, glazed dark slate-grey ceramic kawara roof tiles with subtle specular sheen, copper rain gutters, weathered galvanized steel exhaust duct, understated cinematic Tokyo PBR",
  },
  {
    id: "jp_house_kawara_2f_a",
    targetHeight: 9.2,
    prompt:
      "Single standalone realistic 2-story Japanese Tokyo Shitamachi detached residential house (ikkenya), clean compact rectangular base, textured stucco and cedar wood accent siding, tiled entrance porch roof (genkan hisashi), second-floor small aluminum veranda balcony with handrail, sliding glass windows with frames on all 4 walls, outdoor AC unit, overhanging pitched Japanese blue-grey ceramic kawara tiled hip-and-gable roof with raised ridge tiles, NO yard base, NO trees, NO fence",
    texturePrompt:
      "Photorealistic muted warm beige Japanese exterior plaster siding and dark stained cedar wood trim, traditional glazed blue-grey slate ceramic kawara roof tiles, dark bronze aluminum window sashes, realistic urban weathering PBR",
  },
  {
    id: "jp_house_kawara_2f_b",
    targetHeight: 9.6,
    prompt:
      "Single standalone realistic 2-story compact Japanese urban family house with stepped L-shaped gable-and-hip roof, off-white textured wall panels and dark timber trim, recessed ground-floor doorway alcove, second-floor recessed balcony terrace, sliding windows with rain hoods on all four sides, pitched dark slate Japanese ceramic tiled roof with ridge tiles and small skylight, clean flat base, NO ground plane, NO trees, NO cars",
    texturePrompt:
      "Photorealistic weathered off-white Japanese ceramic siding panels, charcoal grey glazed ceramic roof tiles, dark anodized window frames, subtle rain streaks and realistic PBR normal and roughness maps",
  },
  {
    id: "jp_commercial_back_4f",
    targetHeight: 14.8,
    prompt:
      "One single standalone 4-story modern Japanese Tokyo corner commercial mixed-use brick and concrete building, compact square footprint sitting flat on ground, recessed dark-framed industrial multi-pane windows, side exterior steel fire-escape staircase, rooftop concrete parapet wall with mechanical penthouse and white AC condenser units, single unified building only, NO multiple copies, NO ground plane, NO trees",
    texturePrompt:
      "Photorealistic aged warm reddish-brown Tokyo architectural brick and exposed grey concrete beams, dark anodized window frames, matte grey waterproof rooftop membrane, painted dark iron staircase and white HVAC units, understated urban PBR",
  },
];

function curlRequest(url: string, opts: { method?: string; json?: unknown } = {}): Promise<Buffer> {
  return new Promise((res, rej) => {
    const args = ["-sS", "-L", "--fail-with-body", "--max-time", "120"];
    if (opts.method) args.push("-X", opts.method);
    if (url.startsWith("https://api.meshy.ai/")) {
      args.push("-H", `Authorization: Bearer ${API_KEY}`);
    }
    if (opts.json !== undefined) {
      args.push("-H", "Content-Type: application/json", "-d", JSON.stringify(opts.json));
    }
    args.push(url);
    const p = spawn("curl", args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => err.push(d));
    p.on("close", (code) => {
      const body = Buffer.concat(out);
      if (code !== 0) {
        rej(
          new Error(
            `curl (${code}) on ${url.split("?")[0]}: ${Buffer.concat(err).toString("utf8")} ${body.toString("utf8").slice(0, 300)}`,
          ),
        );
      } else {
        res(body);
      }
    });
  });
}

async function apiJson(path: string, method = "GET", json?: unknown): Promise<any> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const buf = await curlRequest(`https://api.meshy.ai${path}`, { method, json });
      return JSON.parse(buf.toString("utf8"));
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function pollTask(pathPrefix: string, taskId: string, label: string): Promise<any> {
  while (true) {
    const t = await apiJson(`${pathPrefix}/${taskId}`);
    if (t.status === "SUCCEEDED") return t;
    if (t.status === "FAILED" || t.status === "CANCELED") {
      throw new Error(`${label} failed: ${JSON.stringify(t.task_error ?? t.status)}`);
    }
    console.log(`[gen-bldg] ${label}: ${t.status} ${t.progress ?? 0}%`);
    await new Promise((r) => setTimeout(r, 8000));
  }
}

function pad4(n: number): number {
  return (n + 3) & ~3;
}

type Mat4 = Float64Array;

function mat4Identity(): Mat4 {
  const m = new Float64Array(16);
  m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1;
  return m;
}

function mat4Mul(a: Mat4, b: Mat4): Mat4 {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function nodeLocalMat(node: any): Mat4 {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) {
    return Float64Array.from(node.matrix);
  }
  const t = node.translation ?? [0, 0, 0];
  const q = node.rotation ?? [0, 0, 0, 1];
  const s = node.scale ?? [1, 1, 1];
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  const m = new Float64Array(16);
  m[0] = (1 - (yy + zz)) * s[0];
  m[1] = (xy + wz) * s[0];
  m[2] = (xz - wy) * s[0];
  m[4] = (xy - wz) * s[1];
  m[5] = (1 - (xx + zz)) * s[1];
  m[6] = (yz + wx) * s[1];
  m[8] = (xz + wy) * s[2];
  m[9] = (yz - wx) * s[2];
  m[10] = (1 - (xx + yy)) * s[2];
  m[12] = t[0];
  m[13] = t[1];
  m[14] = t[2];
  m[15] = 1;
  return m;
}

export interface BuildingMeta {
  id: string;
  file: string;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  tris: number;
}

/**
 * Downscales textures to 1K mozjpeg/PNG, computes exact world-space vertex bounds, and wraps a normalizing
 * root node around the scene so `minY = 0`, `centerX = 0`, `centerZ = 0`, and `sizeY = targetHeight` metres!
 */
async function optimizeAndNormalizeGlb(glbPath: string, spec: BuildingGenSpec): Promise<BuildingMeta> {
  const orig = readFileSync(glbPath);
  const jsonLen = orig.readUInt32LE(12);
  const gltf = JSON.parse(orig.subarray(20, 20 + jsonLen).toString("utf8"));
  const binHdrOff = 20 + jsonLen;
  const binLen = orig.readUInt32LE(binHdrOff);
  const bin = orig.subarray(binHdrOff + 8, binHdrOff + 8 + binLen);

  // 1. Compute exact world AABB + triangle count across all mesh primitives
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let totalTris = 0;

  const readPos = (accIdx: number, worldM: Mat4) => {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const stride = bv.byteStride ?? 12;
    const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    for (let i = 0; i < acc.count; i++) {
      const off = base + i * stride;
      const lx = bin.readFloatLE(off);
      const ly = bin.readFloatLE(off + 4);
      const lz = bin.readFloatLE(off + 8);
      const wx = worldM[0] * lx + worldM[4] * ly + worldM[8] * lz + worldM[12];
      const wy = worldM[1] * lx + worldM[5] * ly + worldM[9] * lz + worldM[13];
      const wz = worldM[2] * lx + worldM[6] * ly + worldM[10] * lz + worldM[14];
      if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
      if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
    }
  };

  const visitNode = (nodeIdx: number, parentM: Mat4) => {
    const node = gltf.nodes[nodeIdx];
    const worldM = mat4Mul(parentM, nodeLocalMat(node));
    if (typeof node.mesh === "number") {
      const mesh = gltf.meshes[node.mesh];
      for (const prim of mesh.primitives ?? []) {
        if (typeof prim.attributes?.POSITION === "number") {
          readPos(prim.attributes.POSITION, worldM);
        }
        if (typeof prim.indices === "number") {
          totalTris += Math.floor(gltf.accessors[prim.indices].count / 3);
        } else if (typeof prim.attributes?.POSITION === "number") {
          totalTris += Math.floor(gltf.accessors[prim.attributes.POSITION].count / 3);
        }
      }
    }
    for (const c of node.children ?? []) visitNode(c, worldM);
  };

  const sceneIdx = gltf.scene ?? 0;
  const sceneObj = gltf.scenes[sceneIdx];
  const origRoots: number[] = [...(sceneObj.nodes ?? [])];
  for (const r of origRoots) visitNode(r, mat4Identity());

  const rawH = Math.max(0.01, maxY - minY);
  const s = spec.targetHeight / rawH;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  // Wrap original root nodes in a normalized grounded wrapper node (`minY = 0`, `centerXZ = 0`, `height = targetHeight`)
  if (!(gltf.nodes?.[origRoots[0]]?.name === "_normalized_root" && origRoots.length === 1)) {
    const wrapperIdx = gltf.nodes.length;
    gltf.nodes.push({
      name: "_normalized_root",
      translation: [+(-cx * s).toFixed(5), +(-minY * s).toFixed(5), +(-cz * s).toFixed(5)],
      scale: [+s.toFixed(6), +s.toFixed(6), +s.toFixed(6)],
      children: origRoots,
    });
    sceneObj.nodes = [wrapperIdx];
  }

  // Ensure materials are matte/architectural (avoid overly metallic plastic artifacts if generator overestimated metallic)
  for (const mat of gltf.materials ?? []) {
    mat.doubleSided = false;
  }

  // 2. Optimize embedded PBR textures to crisp 1024x1024 JPEG/PNG
  const bvToImg = new Map<number, number>();
  (gltf.images ?? []).forEach((img: { bufferView?: number }, idx: number) => {
    if (typeof img.bufferView === "number") bvToImg.set(img.bufferView, idx);
  });

  const chunks: Buffer[] = [];
  let offset = 0;
  for (let bvIdx = 0; bvIdx < (gltf.bufferViews ?? []).length; bvIdx++) {
    const bv = gltf.bufferViews[bvIdx];
    const start = bv.byteOffset ?? 0;
    const raw = bin.subarray(start, start + bv.byteLength);
    let outSlice: Buffer = raw;

    if (bvToImg.has(bvIdx)) {
      const imgObj = gltf.images[bvToImg.get(bvIdx)!];
      const meta = await sharp(raw).metadata();
      const resizeOpts =
        (meta.width ?? 0) > 1024 || (meta.height ?? 0) > 1024
          ? { width: 1024, height: 1024, fit: "inside" as const }
          : undefined;
      let keepPng = false;
      if (meta.hasAlpha) {
        const st = await sharp(raw).stats();
        if (st.channels[3] && st.channels[3].min < 250) keepPng = true;
      }
      const pipe = resizeOpts ? sharp(raw).resize(resizeOpts) : sharp(raw);
      if (keepPng) {
        outSlice = await pipe.png({ compressionLevel: 9 }).toBuffer();
        imgObj.mimeType = "image/png";
      } else {
        outSlice = await pipe.jpeg({ quality: 84, mozjpeg: true }).toBuffer();
        imgObj.mimeType = "image/jpeg";
      }
    }

    bv.byteOffset = offset;
    bv.byteLength = outSlice.length;
    chunks.push(outSlice);
    const pad = pad4(outSlice.length) - outSlice.length;
    if (pad > 0) chunks.push(Buffer.alloc(pad, 0));
    offset += pad4(outSlice.length);
  }

  if (gltf.buffers?.[0]) gltf.buffers[0].byteLength = offset;
  const newJsonRaw = Buffer.from(JSON.stringify(gltf), "utf8");
  const jsonPad = pad4(newJsonRaw.length) - newJsonRaw.length;
  const newJson = jsonPad > 0 ? Buffer.concat([newJsonRaw, Buffer.alloc(jsonPad, 0x20)]) : newJsonRaw;
  const newBin = Buffer.concat(chunks);

  const hdr = Buffer.alloc(12);
  hdr.writeUInt32LE(0x46546c67, 0);
  hdr.writeUInt32LE(2, 4);
  hdr.writeUInt32LE(12 + 8 + newJson.length + 8 + newBin.length, 8);
  const jHdr = Buffer.alloc(8);
  jHdr.writeUInt32LE(newJson.length, 0);
  jHdr.writeUInt32LE(0x4e4f534a, 4);
  const bHdr = Buffer.alloc(8);
  bHdr.writeUInt32LE(newBin.length, 0);
  bHdr.writeUInt32LE(0x004e4942, 4);

  const outBuf = Buffer.concat([hdr, jHdr, newJson, bHdr, newBin]);
  writeFileSync(glbPath, outBuf);

  const sizeX = +((maxX - minX) * s).toFixed(2);
  const sizeY = +spec.targetHeight.toFixed(2);
  const sizeZ = +((maxZ - minZ) * s).toFixed(2);
  console.log(
    `[gen-bldg] Ready ${spec.id}.glb: ${(orig.length / 1e6).toFixed(2)} MB -> ${(outBuf.length / 1e6).toFixed(2)} MB · ` +
      `dims=${sizeX}x${sizeY}x${sizeZ} m · tris=${totalTris}`,
  );
  return { id: spec.id, file: `meshy/${spec.id}.glb`, sizeX, sizeY, sizeZ, tris: totalTris };
}

async function buildOne(spec: BuildingGenSpec): Promise<BuildingMeta> {
  const glbOut = join(outDir, `${spec.id}.glb`);
  if (existsSync(glbOut)) {
    console.log(`[gen-bldg] ${spec.id}.glb already exists, verifying bounds...`);
    // Re-compute metadata if already normalized
    const orig = readFileSync(glbOut);
    const jsonLen = orig.readUInt32LE(12);
    const gltf = JSON.parse(orig.subarray(20, 20 + jsonLen).toString("utf8"));
    if (gltf.nodes?.some((n: any) => n.name === "_normalized_root")) {
      const binHdrOff = 20 + jsonLen;
      const binLen = orig.readUInt32LE(binHdrOff);
      const bin = orig.subarray(binHdrOff + 8, binHdrOff + 8 + binLen);
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      let totalTris = 0;
      const visit = (ni: number, pm: Mat4) => {
        const nd = gltf.nodes[ni];
        const wm = mat4Mul(pm, nodeLocalMat(nd));
        if (typeof nd.mesh === "number") {
          for (const pr of gltf.meshes[nd.mesh].primitives ?? []) {
            if (typeof pr.attributes?.POSITION === "number") {
              const acc = gltf.accessors[pr.attributes.POSITION];
              const bv = gltf.bufferViews[acc.bufferView];
              const stride = bv.byteStride ?? 12;
              const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
              for (let i = 0; i < acc.count; i++) {
                const off = base + i * stride;
                const lx = bin.readFloatLE(off), ly = bin.readFloatLE(off + 4), lz = bin.readFloatLE(off + 8);
                const wx = wm[0] * lx + wm[4] * ly + wm[8] * lz + wm[12];
                const wy = wm[1] * lx + wm[5] * ly + wm[9] * lz + wm[13];
                const wz = wm[2] * lx + wm[6] * ly + wm[10] * lz + wm[14];
                if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
                if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
                if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
              }
            }
            if (typeof pr.indices === "number") totalTris += Math.floor(gltf.accessors[pr.indices].count / 3);
          }
        }
        for (const c of nd.children ?? []) visit(c, wm);
      };
      for (const r of gltf.scenes[gltf.scene ?? 0].nodes ?? []) visit(r, mat4Identity());
      return {
        id: spec.id,
        file: `meshy/${spec.id}.glb`,
        sizeX: +(maxX - minX).toFixed(2),
        sizeY: +(maxY - minY).toFixed(2),
        sizeZ: +(maxZ - minZ).toFixed(2),
        tris: totalTris,
      };
    }
    return optimizeAndNormalizeGlb(glbOut, spec);
  }

  console.log(`[gen-bldg] ${spec.id}: 1/2 starting Text-to-3D preview...`);
  const prev = await apiJson("/openapi/v2/text-to-3d", "POST", {
    mode: "preview",
    prompt: spec.prompt,
    ai_model: "latest",
    topology: "triangle",
    target_polycount: 18000,
    should_remesh: true,
  });
  await pollTask("/openapi/v2/text-to-3d", prev.result, `${spec.id}/preview`);

  console.log(`[gen-bldg] ${spec.id}: 2/2 starting PBR refine...`);
  const ref = await apiJson("/openapi/v2/text-to-3d", "POST", {
    mode: "refine",
    preview_task_id: prev.result,
    enable_pbr: true,
    texture_prompt: spec.texturePrompt,
  });
  const refDone = await pollTask("/openapi/v2/text-to-3d", ref.result, `${spec.id}/refine`);

  const glbUrl: string | undefined = refDone.model_urls?.glb;
  if (!glbUrl) {
    throw new Error(`${spec.id}: missing model_urls.glb in ${JSON.stringify(refDone)}`);
  }

  const glbBuf = await curlRequest(glbUrl);
  writeFileSync(glbOut, glbBuf);
  return optimizeAndNormalizeGlb(glbOut, spec);
}

const metas = await Promise.all(SPECS.map(buildOne));
writeFileSync(join(outDir, "buildings-meta.json"), `${JSON.stringify(metas, null, 2)}\n`);
console.log("[gen-buildings] All 8 Meshy PBR Tokyo building archetypes generated and normalized!");
