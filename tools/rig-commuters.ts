// Generates and auto-rigs 3 photoreal clothed Tokyo pedestrians in symmetric A-pose via Meshy API
// (/openapi/v2/text-to-3d + /openapi/v1/rigging) so ThreeRT's native skinning engine plays
// real motion-captured skeletal walking cycles instead of sliding static statues.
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

interface PedSpec {
  id: string;
  height: number;
  prompt: string;
  texturePrompt: string;
}

const PEDS: PedSpec[] = [
  {
    id: "jp_ped_coat_m",
    height: 1.74,
    prompt:
      "Full-body photorealistic modern Japanese Tokyo adult male commuter in clean symmetric A-pose, wearing a knee-length dark charcoal wool coat over a grey knit sweater and dark tailored trousers, dark leather shoes, short natural black hair, arms slightly angled away from torso, legs straight and slightly apart, no handheld bags or props, realistic human anatomy",
    texturePrompt:
      "Photorealistic muted PBR clothing: matte dark charcoal wool overcoat, heather grey knit collar, dark slate trousers, matte black leather shoes, natural skin and dark hair, understated Tokyo evening palette",
  },
  {
    id: "jp_ped_trench_f",
    height: 1.63,
    prompt:
      "Full-body photorealistic modern Japanese Tokyo adult woman in clean symmetric A-pose, wearing a fitted muted taupe-olive autumn trench coat buttoned at waist over dark trousers and low ankle boots, neat shoulder-length dark brown hair, arms slightly angled away from body, legs straight and clearly separated, no handheld bags or props, realistic human proportions",
    texturePrompt:
      "Photorealistic muted PBR clothing: woven muted taupe-olive cotton trench coat, dark charcoal trousers, matte dark brown leather ankle boots, natural skin and dark hair, understated cinematic color palette",
  },
  {
    id: "jp_ped_jacket_m",
    height: 1.72,
    prompt:
      "Full-body photorealistic young Japanese Tokyo local man in clean symmetric A-pose, wearing a muted slate-navy weatherproof hooded jacket over a dark shirt, straight dark indigo jeans and clean dark sneakers, short black hair, arms angled slightly away from torso, legs straight and separated, no bags or props, realistic human proportions",
    texturePrompt:
      "Photorealistic muted PBR clothing: matte slate-navy nylon rain jacket, dark washed indigo denim jeans, understated dark grey sneakers, natural skin and black hair",
  },
];

function curlRequest(url: string, opts: { method?: string; json?: unknown; binary?: boolean } = {}): Promise<Buffer> {
  return new Promise((res, rej) => {
    const args = ["-sS", "-L", "--fail-with-body", "--max-time", "90"];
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
        rej(new Error(`curl (${code}) on ${url.split("?")[0]}: ${Buffer.concat(err).toString("utf8")} ${body.toString("utf8").slice(0, 300)}`));
      } else {
        res(body);
      }
    });
  });
}

async function apiJson(path: string, method = "GET", json?: unknown): Promise<any> {
  const buf = await curlRequest(`https://api.meshy.ai${path}`, { method, json });
  return JSON.parse(buf.toString("utf8"));
}

async function pollTask(pathPrefix: string, taskId: string, label: string): Promise<any> {
  while (true) {
    const t = await apiJson(`${pathPrefix}/${taskId}`);
    if (t.status === "SUCCEEDED") return t;
    if (t.status === "FAILED" || t.status === "CANCELED") {
      throw new Error(`${label} failed: ${JSON.stringify(t.task_error ?? t.status)}`);
    }
    console.log(`[rig] ${label}: ${t.status} ${t.progress ?? 0}%`);
    await new Promise((r) => setTimeout(r, 8000));
  }
}

function pad4(n: number): number {
  return (n + 3) & ~3;
}

async function optimizeRiggedGlb(glbPath: string) {
  const orig = readFileSync(glbPath);
  const jsonLen = orig.readUInt32LE(12);
  const gltf = JSON.parse(orig.subarray(20, 20 + jsonLen).toString("utf8"));
  const binHdrOff = 20 + jsonLen;
  const binLen = orig.readUInt32LE(binHdrOff);
  const bin = orig.subarray(binHdrOff + 8, binHdrOff + 8 + binLen);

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
        outSlice = await pipe.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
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
  const clips = (gltf.animations ?? []).map((a: { name?: string }) => a.name ?? "");
  console.log(`[rig] Optimized ${glbPath}: ${(orig.length / 1e6).toFixed(2)} MB -> ${(outBuf.length / 1e6).toFixed(2)} MB · skins=${(gltf.skins ?? []).length} · clips=${JSON.stringify(clips)}`);
}

async function buildOne(spec: PedSpec) {
  const walkOut = join(outDir, `${spec.id}_walk.glb`);
  if (existsSync(walkOut)) {
    console.log(`[rig] ${spec.id}_walk.glb already exists, skipping.`);
    return;
  }

  console.log(`[rig] ${spec.id}: 1/3 starting A-pose preview...`);
  const prev = await apiJson("/openapi/v2/text-to-3d", "POST", {
    mode: "preview",
    prompt: spec.prompt,
    ai_model: "latest",
    pose_mode: "a-pose",
    topology: "triangle",
    target_polycount: 14000,
    should_remesh: true,
  });
  await pollTask("/openapi/v2/text-to-3d", prev.result, `${spec.id}/preview`);

  console.log(`[rig] ${spec.id}: 2/3 starting PBR refine...`);
  const ref = await apiJson("/openapi/v2/text-to-3d", "POST", {
    mode: "refine",
    preview_task_id: prev.result,
    enable_pbr: true,
    texture_prompt: spec.texturePrompt,
  });
  await pollTask("/openapi/v2/text-to-3d", ref.result, `${spec.id}/refine`);

  console.log(`[rig] ${spec.id}: 3/3 starting neural auto-rigging & motion-captured walk cycle...`);
  const rig = await apiJson("/openapi/v1/rigging", "POST", {
    input_task_id: ref.result,
    height_meters: spec.height,
  });
  const rigDone = await pollTask("/openapi/v1/rigging", rig.result, `${spec.id}/rigging`);

  const walkUrl: string | undefined =
    rigDone.result?.basic_animations?.walking_glb_url ??
    rigDone.output?.basic_animations?.walking_glb_url ??
    rigDone.result?.rigged_character_glb_url;
  if (!walkUrl) {
    throw new Error(`${spec.id}: missing walking_glb_url in ${JSON.stringify(rigDone.result ?? rigDone)}`);
  }

  const glbBuf = await curlRequest(walkUrl);
  writeFileSync(walkOut, glbBuf);
  await optimizeRiggedGlb(walkOut);
}

await Promise.all(PEDS.map(buildOne));
console.log("[rig-commuters] All 3 rigged animated Tokyo pedestrians ready!");
