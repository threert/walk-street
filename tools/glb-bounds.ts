// Prints exact vertex bounding box (min/max XYZ and height) for every GLB in walk-street/meshy/.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const dir = resolve(import.meta.dirname, "../meshy");
for (const file of readdirSync(dir).filter((f) => f.endsWith(".glb")).sort()) {
  const buf = readFileSync(join(dir, file));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const acc = gltf.accessors?.[prim.attributes?.POSITION];
      if (acc?.min && acc?.max) {
        for (let i = 0; i < 3; i++) {
          min[i] = Math.min(min[i], acc.min[i]);
          max[i] = Math.max(max[i], acc.max[i]);
        }
      }
    }
  }
  const sz = max.map((v, i) => +(v - min[i]).toFixed(3));
  console.log(`${file}: size=${JSON.stringify(sz)} min=${JSON.stringify(min.map((v) => +v.toFixed(3)))} max=${JSON.stringify(max.map((v) => +v.toFixed(3)))}`);
}
