// Pure-Node 1080p PNG Scanline Pixel Decoder & Visual QA Inspector (`node:fs` + `node:zlib`)
// Verifies resolution, 0 NaN/corrupt pixels, non-black frame, mean luminance, contrast std-dev & highlight clipping.

import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

export interface VisualImageMetrics {
  path: string;
  width: number;
  height: number;
  nanOrCorruptPixels: number;
  meanLuminance: number;
  contrastStdDev: number;
  p99Luminance: number;
  clippedHighlightRatio: number;
  blackFrame: boolean;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function inspectRenderedPng(pngPath: string): VisualImageMetrics {
  const buf = readFileSync(pngPath);
  if (buf.length < 33 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    throw new Error(`Invalid PNG header at ${pngPath}`);
  }

  let width = 0;
  let height = 0;
  let colorType = 2;
  const idatChunks: Buffer[] = [];

  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    if (type === "IHDR") {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      const bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
        throw new Error(`Unsupported PNG format bitDepth=${bitDepth} colorType=${colorType}`);
      }
    } else if (type === "IDAT") {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    off = dataEnd + 4;
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idatChunks));
  if (raw.length < height * (1 + stride)) {
    throw new Error(`Truncated PNG scanlines in ${pngPath}`);
  }

  const prevRow = new Uint8Array(stride);
  const curRow = new Uint8Array(stride);
  const hist = new Uint32Array(256);

  let sumL = 0;
  let sumL2 = 0;
  let clippedCount = 0;
  let nanOrCorrupt = 0;
  const totalPixels = width * height;

  let rOff = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[rOff++];
    if (filter > 4) nanOrCorrupt++;
    for (let x = 0; x < stride; x++) {
      const byte = raw[rOff++];
      const left = x >= bpp ? curRow[x - bpp] : 0;
      const up = prevRow[x];
      const upLeft = x >= bpp ? prevRow[x - bpp] : 0;
      let recon = byte;
      if (filter === 1) recon = (byte + left) & 0xff;
      else if (filter === 2) recon = (byte + up) & 0xff;
      else if (filter === 3) recon = (byte + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) recon = (byte + paethPredictor(left, up, upLeft)) & 0xff;
      curRow[x] = recon;
    }

    for (let px = 0; px < width; px++) {
      const i = px * bpp;
      const r = curRow[i] / 255;
      const g = curRow[i + 1] / 255;
      const b = curRow[i + 2] / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (!Number.isFinite(lum)) {
        nanOrCorrupt++;
        continue;
      }
      sumL += lum;
      sumL2 += lum * lum;
      if (r >= 0.992 && g >= 0.992 && b >= 0.992) clippedCount++;
      hist[Math.min(255, Math.max(0, Math.round(lum * 255)))]++;
    }
    prevRow.set(curRow);
  }

  const meanL = sumL / Math.max(1, totalPixels);
  const variance = Math.max(0, sumL2 / Math.max(1, totalPixels) - meanL * meanL);
  const stdL = Math.sqrt(variance);

  const p99Target = totalPixels * 0.99;
  let acc = 0;
  let p99Bin = 255;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (acc >= p99Target) {
      p99Bin = b;
      break;
    }
  }

  return {
    path: pngPath,
    width,
    height,
    nanOrCorruptPixels: nanOrCorrupt,
    meanLuminance: +meanL.toFixed(4),
    contrastStdDev: +stdL.toFixed(4),
    p99Luminance: +(p99Bin / 255).toFixed(4),
    clippedHighlightRatio: +(clippedCount / Math.max(1, totalPixels)).toFixed(5),
    blackFrame: meanL < 0.015 || stdL < 0.008,
  };
}
