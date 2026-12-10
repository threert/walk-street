// Safely downscales & JPEG-compresses oversized embedded textures inside meshy/*.glb (max 1024px, q82)
// while keeping all geometry bufferViews byte-for-byte intact and 100% standard uncompressed glTF 2.0.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const sharp = require("../engine/node_modules/sharp");

const dir = resolve(import.meta.dirname, "../meshy");
const MAX_DIM = 1024;

function pad4(n: number): number {
  return (n + 3) & ~3;
}

async function optimizeGlb(path: string) {
  const orig = readFileSync(path);
  const magic = orig.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error(`Not a GLB: ${path}`);
  const jsonLen = orig.readUInt32LE(12);
  const jsonType = orig.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) throw new Error(`Missing JSON chunk: ${path}`);
  const gltf = JSON.parse(orig.subarray(20, 20 + jsonLen).toString("utf8"));

  const binHdrOff = 20 + jsonLen;
  const binLen = orig.readUInt32LE(binHdrOff);
  const binType = orig.readUInt32LE(binHdrOff + 4);
  if (binType !== 0x004e4942) throw new Error(`Missing BIN chunk: ${path}`);
  const bin = orig.subarray(binHdrOff + 8, binHdrOff + 8 + binLen);

  // Map bufferView index -> image index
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
      const imgIdx = bvToImg.get(bvIdx)!;
      const imgObj = gltf.images[imgIdx];
      const s = sharp(raw);
      const meta = await s.metadata();
      const resizeOpts =
        (meta.width ?? 0) > MAX_DIM || (meta.height ?? 0) > MAX_DIM
          ? { width: MAX_DIM, height: MAX_DIM, fit: "inside" as const }
          : undefined;
      // Check if image actually has non-opaque alpha
      let keepPng = false;
      if (meta.hasAlpha) {
        const stats = await sharp(raw).stats();
        const alphaCh = stats.channels[3];
        if (alphaCh && alphaCh.min < 250) keepPng = true;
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

  const totalLen = 12 + 8 + newJson.length + 8 + newBin.length;
  const hdr = Buffer.alloc(12);
  hdr.writeUInt32LE(0x46546c67, 0);
  hdr.writeUInt32LE(2, 4);
  hdr.writeUInt32LE(totalLen, 8);

  const jHdr = Buffer.alloc(8);
  jHdr.writeUInt32LE(newJson.length, 0);
  jHdr.writeUInt32LE(0x4e4f534a, 4);

  const bHdr = Buffer.alloc(8);
  bHdr.writeUInt32LE(newBin.length, 0);
  bHdr.writeUInt32LE(0x004e4942, 4);

  const outBuf = Buffer.concat([hdr, jHdr, newJson, bHdr, newBin]);
  writeFileSync(path, outBuf);
  return { before: orig.length, after: outBuf.length };
}

let totBefore = 0, totAfter = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith(".glb")).sort()) {
  const r = await optimizeGlb(join(dir, f));
  totBefore += r.before;
  totAfter += r.after;
  console.log(`${f}: ${(r.before / 1e6).toFixed(2)} MB -> ${(r.after / 1e6).toFixed(2)} MB`);
}
console.log(`TOTAL: ${(totBefore / 1e6).toFixed(2)} MB -> ${(totAfter / 1e6).toFixed(2)} MB`);
