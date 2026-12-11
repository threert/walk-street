// Shared placement helper for normalized Meshy PBR Tokyo building archetypes (`meshy/jp_*.glb`).
// Every GLB in `BUILDING_ARCHETYPES` is normalized offline by `tools/gen-buildings.ts` so:
//   - `minY = 0` (sits flush on ground), `centerX = 0`, `centerZ = 0`
//   - ThreeRT shares ONE single GPU BLAS and ONE 1K PBR texture set per URI across all placements city-wide.

import { GLTFModel, type Object3D } from "@threert/scene";

export type MeshyBuildingId =
  | "jp_apt_cream_5f"
  | "jp_apt_brick_6f"
  | "jp_apt_grey_7f"
  | "jp_office_midrise_8f"
  | "jp_commercial_back_4f"
  | "jp_machiya_alley_3f"
  | "jp_house_kawara_2f_a"
  | "jp_house_kawara_2f_b";

export const BUILDING_BASE_DIMS: Record<MeshyBuildingId, [sx: number, sy: number, sz: number]> = {
  jp_apt_cream_5f: [12.12, 16.2, 12.05],
  jp_apt_brick_6f: [12.10, 19.5, 9.51],
  jp_apt_grey_7f: [11.77, 22.8, 11.81],
  jp_office_midrise_8f: [16.49, 26.5, 15.18],
  jp_commercial_back_4f: [9.09, 14.8, 9.07],
  jp_machiya_alley_3f: [6.90, 10.8, 6.72],
  jp_house_kawara_2f_a: [7.88, 9.2, 8.33],
  jp_house_kawara_2f_b: [9.63, 9.6, 8.48],
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function placeMeshyBuilding(
  parent: Object3D,
  id: MeshyBuildingId,
  cx: number,
  cz: number,
  opts: {
    w?: number;
    d?: number;
    h: number;
    yaw?: number;
    y?: number;
  },
): GLTFModel {
  const [bx, by, bz] = BUILDING_BASE_DIMS[id];
  const sy = opts.h / by;
  const rawSx = opts.w !== undefined ? opts.w / bx : sy;
  const rawSz = opts.d !== undefined ? opts.d / bz : sy;
  // Preserve natural architectural proportions (never squash/stretch windows or roof pitch > ±26%)
  const sx = clamp(rawSx, sy * 0.76, sy * 1.26);
  const sz = clamp(rawSz, sy * 0.76, sy * 1.26);

  const m = new GLTFModel(`meshy/${id}.glb`);
  m.position.set(cx, opts.y ?? -0.05, cz);
  // Keep jp_office_midrise_8f's window-rich colonnade & curtain-wall faces oriented toward SW/S/W cameras (hiding its rear party wall)
  const rawYaw = opts.yaw ?? 0;
  m.rotation.y = id === "jp_office_midrise_8f" ? (Math.sin(rawYaw) >= 0 ? Math.PI * 0.5 : 0) : rawYaw;
  m.scale.set(sx, sy, sz);
  parent.add(m);
  return m;
}
