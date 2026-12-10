// Clean procedural geometry builder for high-precision walkable urban architecture and props.
// Coordinates: metres, Y-up, counter-clockwise winding when viewed from the front.
// Includes bevelled/chamfered structural primitives (curbs, plinths, flanges, hex bolts, recessed gutters)
// so objects never terminate in razor-sharp isolated boxes.
import { BufferGeometry, Mesh, MeshStandardMaterial, type Object3D } from "@threert/scene";

export type V3 = [number, number, number];
export type UVRect = [u0: number, v0: number, u1: number, v1: number];

export function makeRng(seed: number) {
  let s = seed >>> 0 || 1;
  return {
    next(): number {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    },
    range(a: number, b: number): number {
      return a + (b - a) * this.next();
    },
    pick<T>(arr: readonly T[]): T {
      return arr[Math.floor(this.next() * arr.length)];
    },
  };
}

export function atlasUV(rect: readonly [number, number, number, number], size: number): UVRect {
  const [x, y, w, h] = rect;
  return [(x + 1.5) / size, 1 - (y + h - 1.5) / size, (x + w - 1.5) / size, 1 - (y + 1.5) / size];
}

export class MeshBuilder {
  p: number[] = [];
  n: number[] = [];
  t: number[] = [];
  i: number[] = [];

  /** Add a counter-clockwise quad (a->b is +U, a->d is +V). */
  quad(a: V3, b: V3, c: V3, d: V3, uv: UVRect = [0, 0, 1, 1], flipU = false) {
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = d[0] - a[0], e2y = d[1] - a[1], e2z = d[2] - a[2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz) || 1;
    const base = this.p.length / 3;
    const [u0, v0, u1, v1] = uv;
    const us = flipU ? [u1, u0, u0, u1] : [u0, u1, u1, u0];
    const vs = [v0, v0, v1, v1];
    const verts = [a, b, c, d];
    for (let k = 0; k < 4; k++) {
      this.p.push(verts[k][0], verts[k][1], verts[k][2]);
      this.n.push(nx / l, ny / l, nz / l);
      this.t.push(us[k], vs[k]);
    }
    this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Add a counter-clockwise triangle with computed face normal. */
  tri(a: V3, b: V3, c: V3, uvA: [number, number] = [0, 0], uvB: [number, number] = [1, 0], uvC: [number, number] = [0.5, 1]) {
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz) || 1;
    const base = this.p.length / 3;
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.n.push(nx / l, ny / l, nz / l, nx / l, ny / l, nz / l, nx / l, ny / l, nz / l);
    this.t.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]);
    this.i.push(base, base + 1, base + 2);
  }

  /** Axis-aligned box from [x0..x1], [y0..y1], [z0..z1] with metre-scaled UVs (v up from y0 for foot weathering). */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, uvScale = 1, uvOverride?: UVRect) {
    const dx = (x1 - x0) / uvScale, dy = (y1 - y0) / uvScale, dz = (z1 - z0) / uvScale;
    const f = (u: number, v: number): UVRect => uvOverride ?? [0, 0, u, v];
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], f(dx, dy));
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], f(dx, dy));
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], f(dz, dy));
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], f(dz, dy));
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], f(dx, dz));
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], f(dx, dz));
  }

  /**
   * Top-chamfered masonry/concrete block: catches crisp grazing specular highlights along all 4 top edges!
   * Ideal for curbstones, concrete lamp pads, building water-table plinths, door thresholds, and planter curbs.
   */
  chamferBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, bev = 0.018, uvScale = 1) {
    const b = Math.min(bev, (x1 - x0) * 0.35, (z1 - z0) * 0.35, (y1 - y0) * 0.45);
    const yb = y1 - b;
    const ix0 = x0 + b, ix1 = x1 - b, iz0 = z0 + b, iz1 = z1 - b;
    const dx = (x1 - x0) / uvScale, dz = (z1 - z0) / uvScale, dy = (yb - y0) / uvScale;
    // Lower vertical walls
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, yb, z1], [x0, yb, z1], [0, 0, dx, dy]);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, yb, z0], [x1, yb, z0], [0, 0, dx, dy]);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, yb, z0], [x1, yb, z1], [0, 0, dz, dy]);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, yb, z1], [x0, yb, z0], [0, 0, dz, dy]);
    // 45-degree chamfer bevels around all 4 top shoulders
    const bd = (b * 1.414) / uvScale;
    this.quad([x0, yb, z1], [x1, yb, z1], [ix1, y1, iz1], [ix0, y1, iz1], [0, dy, dx, dy + bd]);
    this.quad([x1, yb, z0], [x0, yb, z0], [ix0, y1, iz0], [ix1, y1, iz0], [0, dy, dx, dy + bd]);
    this.quad([x1, yb, z1], [x1, yb, z0], [ix1, y1, iz0], [ix1, y1, iz1], [0, dy, dz, dy + bd]);
    this.quad([x0, yb, z0], [x0, yb, z1], [ix0, y1, iz1], [ix0, y1, iz0], [0, dy, dz, dy + bd]);
    // Top flat cap
    this.quad([ix0, y1, iz1], [ix1, y1, iz1], [ix1, y1, iz0], [ix0, y1, iz0], [0, 0, dx, dz]);
    // Bottom cap
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, 0, dx, dz]);
  }

  /**
   * True 12-edge architectural beveled block (M11): chamfers ALL 4 vertical corners + 4 top edges + 4 bottom edges
   * + 8 triangular corner facets! Completely eliminates razor-sharp 90° CG box edges at 1–20 m closeups!
   */
  bevelBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, bev = 0.022, uvScale = 1) {
    const sx = x1 - x0, sy = y1 - y0, sz = z1 - z0;
    const b = Math.min(bev, sx * 0.30, sy * 0.30, sz * 0.30);
    if (b < 1e-4) {
      this.box(x0, y0, z0, x1, y1, z1, uvScale);
      return;
    }
    const ix0 = x0 + b, ix1 = x1 - b;
    const iy0 = y0 + b, iy1 = y1 - b;
    const iz0 = z0 + b, iz1 = z1 - b;
    const u = (d: number) => d / uvScale;
    const fx = u(ix1 - ix0), fy = u(iy1 - iy0), fz = u(iz1 - iz0), fb = u(b * 1.414);

    // 6 main flat faces (inset by b on all sides)
    this.quad([ix0, iy0, z1], [ix1, iy0, z1], [ix1, iy1, z1], [ix0, iy1, z1], [0, 0, fx, fy]); // +Z
    this.quad([ix1, iy0, z0], [ix0, iy0, z0], [ix0, iy1, z0], [ix1, iy1, z0], [0, 0, fx, fy]); // -Z
    this.quad([x1, iy0, iz1], [x1, iy0, iz0], [x1, iy1, iz0], [x1, iy1, iz1], [0, 0, fz, fy]); // +X
    this.quad([x0, iy0, iz0], [x0, iy0, iz1], [x0, iy1, iz1], [x0, iy1, iz0], [0, 0, fz, fy]); // -X
    this.quad([ix0, y1, iz1], [ix1, y1, iz1], [ix1, y1, iz0], [ix0, y1, iz0], [0, 0, fx, fz]); // +Y
    this.quad([ix0, y0, iz0], [ix1, y0, iz0], [ix1, y0, iz1], [ix0, y0, iz1], [0, 0, fx, fz]); // -Y

    // 4 vertical corner chamfers (catch razor-crisp sunlight rim highlights along vertical stone/concrete corners!)
    this.quad([ix1, iy0, z1], [x1, iy0, iz1], [x1, iy1, iz1], [ix1, iy1, z1], [0, 0, fb, fy]); // +X +Z
    this.quad([x1, iy0, iz0], [ix1, iy0, z0], [ix1, iy1, z0], [x1, iy1, iz0], [0, 0, fb, fy]); // +X -Z
    this.quad([ix0, iy0, z0], [x0, iy0, iz0], [x0, iy1, iz0], [ix0, iy1, z0], [0, 0, fb, fy]); // -X -Z
    this.quad([x0, iy0, iz1], [ix0, iy0, z1], [ix0, iy1, z1], [x0, iy1, iz1], [0, 0, fb, fy]); // -X +Z

    // 4 top horizontal edge chamfers
    this.quad([ix0, iy1, z1], [ix1, iy1, z1], [ix1, y1, iz1], [ix0, y1, iz1], [0, 0, fx, fb]); // +Y +Z
    this.quad([ix1, iy1, z0], [ix0, iy1, z0], [ix0, y1, iz0], [ix1, y1, iz0], [0, 0, fx, fb]); // +Y -Z
    this.quad([x1, iy1, iz1], [x1, iy1, iz0], [ix1, y1, iz0], [ix1, y1, iz1], [0, 0, fz, fb]); // +Y +X
    this.quad([x0, iy1, iz0], [x0, iy1, iz1], [ix0, y1, iz1], [ix0, y1, iz0], [0, 0, fz, fb]); // +Y -X

    // 4 bottom horizontal edge chamfers
    this.quad([ix0, y0, iz1], [ix1, y0, iz1], [ix1, iy0, z1], [ix0, iy0, z1], [0, 0, fx, fb]); // -Y +Z
    this.quad([ix1, y0, iz0], [ix0, y0, iz0], [ix0, iy0, z0], [ix1, iy0, z0], [0, 0, fx, fb]); // -Y -Z
    this.quad([ix1, y0, iz1], [ix1, y0, iz0], [x1, iy0, iz0], [x1, iy0, iz1], [0, 0, fz, fb]); // -Y +X
    this.quad([ix0, y0, iz0], [ix0, y0, iz1], [x0, iy0, iz1], [x0, iy0, iz0], [0, 0, fz, fb]); // -Y -X

    // 8 triangular corner facets sealing all 3-way bevel vertices watertight
    this.tri([ix1, iy1, z1], [x1, iy1, iz1], [ix1, y1, iz1]); // +X +Y +Z
    this.tri([x1, iy1, iz0], [ix1, iy1, z0], [ix1, y1, iz0]); // +X +Y -Z
    this.tri([ix0, iy1, z0], [x0, iy1, iz0], [ix0, y1, iz0]); // -X +Y -Z
    this.tri([x0, iy1, iz1], [ix0, iy1, z1], [ix0, y1, iz1]); // -X +Y +Z
    this.tri([x1, iy0, iz1], [ix1, iy0, z1], [ix1, y0, iz1]); // +X -Y +Z
    this.tri([ix1, iy0, z0], [x1, iy0, iz0], [ix1, y0, iz0]); // +X -Y -Z
    this.tri([x0, iy0, iz0], [ix0, iy0, z0], [ix0, y0, iz0]); // -X -Y -Z
    this.tri([ix0, iy0, z1], [x0, iy0, iz1], [ix0, y0, iz1]); // -X -Y +Z
  }

  /**
   * Segmented curbstone block along Z with a 45° chamfer on the road-facing top shoulder (+X if faceDir=1, -X if -1)
   * and small 4mm micro-chamfers at the joint ends so individual granite blocks read unmistakably at walking distance!
   */
  curbBlock(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, roadDir: 1 | -1, bev = 0.028) {
    const jb = 0.005;
    const iz0 = z0 + jb, iz1 = z1 - jb;
    const yb = y1 - bev;
    const bx = roadDir === 1 ? x1 - bev : x0 + bev;
    if (roadDir === 1) {
      // Road is on +X side: chamfer (+X, +Y) edge
      this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]); // back (-X)
      this.quad([x1, y0, z1], [x1, y0, z0], [x1, yb, z0], [x1, yb, z1]); // front (+X lower)
      this.quad([x1, yb, z1], [x1, yb, z0], [bx, y1, z0], [bx, y1, z1]); // 45° chamfer!
      this.quad([x0, y1, iz1], [bx, y1, iz1], [bx, y1, iz0], [x0, y1, iz0]); // top
      // End caps (recessed joints)
      this.quad([x0, y0, z1], [x1, y0, z1], [x1, yb, z1], [x0, y1, z1]);
      this.tri([x0, y1, z1], [x1, yb, z1], [bx, y1, z1]);
      this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, yb, z0]);
      this.tri([x0, y1, z0], [bx, y1, z0], [x1, yb, z0]);
    } else {
      // Road is on -X side: chamfer (-X, +Y) edge
      this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]); // back (+X)
      this.quad([x0, y0, z0], [x0, y0, z1], [x0, yb, z1], [x0, yb, z0]); // front (-X lower)
      this.quad([x0, yb, z0], [x0, yb, z1], [bx, y1, z1], [bx, y1, z0]); // 45° chamfer!
      this.quad([bx, y1, iz1], [x1, y1, iz1], [x1, y1, iz0], [bx, y1, iz0]); // top
      // End caps
      this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, yb, z1]);
      this.tri([x0, yb, z1], [x1, y1, z1], [bx, y1, z1]);
      this.quad([x1, y0, z0], [x0, y0, z0], [x0, yb, z0], [x1, y1, z0]);
      this.tri([x0, yb, z0], [bx, y1, z0], [x1, y1, z0]);
    }
  }

  /**
   * High-detail chipped & micro-displaced granite curbstone block (for close-up hero street segments!):
   * Subdivided along Z with organic weathered stone fracture chips, subtle block settling tilt, and irregular broken bevels
   * so close-up grazing silhouettes read as real weathered hand-cut granite rather than CAD prisms!
   */
  chippedCurbBlock(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, roadDir: 1 | -1, seed: number, bev = 0.032) {
    const r = makeRng(seed);
    const segs = 10;
    const settleY = r.range(-0.004, 0.005);
    const tiltZ = r.range(-0.004, 0.004);
    const tiltX = r.range(-0.003, 0.003);
    const rings: V3[][] = [];
    for (let k = 0; k <= segs; k++) {
      const f = k / segs;
      const z = z0 + f * (z1 - z0);
      const endWear = k === 0 || k === segs ? 0.006 : 0;
      const chipH = (r.next() < 0.35 ? -r.range(0.003, 0.011) : r.range(-0.002, 0.003)) - endWear * 0.6;
      const chipX = (r.next() < 0.35 ? -r.range(0.003, 0.009) : r.range(-0.002, 0.002)) - endWear;
      const yt = y1 + settleY + (f - 0.5) * tiltZ;
      const yb = yt - bev;
      if (roadDir === 1) {
        // Road is +X: profile goes back-bot, back-top, bev-top, bev-mid (chipped!), front-lower, front-bot
        const bx = x1 - bev + chipX * 0.7;
        rings.push([
          [x0, y0, z],
          [x0, yt - tiltX, z],
          [bx, yt + chipH * 0.6, z],
          [x1 + chipX * 0.5, yb + bev * 0.45 + chipH, z],
          [x1 + chipX * 0.2, yb + chipH * 0.4, z],
          [x1, y0, z],
        ]);
      } else {
        const bx = x0 + bev - chipX * 0.7;
        rings.push([
          [x1, y0, z],
          [x1, yt - tiltX, z],
          [bx, yt + chipH * 0.6, z],
          [x0 - chipX * 0.5, yb + bev * 0.45 + chipH, z],
          [x0 - chipX * 0.2, yb + chipH * 0.4, z],
          [x0, y0, z],
        ]);
      }
    }
    for (let k = 0; k < segs; k++) {
      const a = rings[k], b = rings[k + 1];
      for (let j = 0; j < a.length - 1; j++) {
        if (roadDir === 1) this.quad(a[j], b[j], b[j + 1], a[j + 1]);
        else this.quad(b[j], a[j], a[j + 1], b[j + 1]);
      }
    }
    // End caps closing the weathered stone block
    const cap = (ring: V3[], flip: boolean) => {
      const c: V3 = [
        (ring[0][0] + ring[5][0]) * 0.5,
        (ring[0][1] + ring[1][1]) * 0.5,
        ring[0][2],
      ];
      for (let j = 0; j < ring.length - 1; j++) {
        if (flip) this.tri(c, ring[j + 1], ring[j]);
        else this.tri(c, ring[j], ring[j + 1]);
      }
      if (flip) this.tri(c, ring[0], ring[ring.length - 1]);
      else this.tri(c, ring[ring.length - 1], ring[0]);
    };
    cap(rings[0], roadDir === 1);
    cap(rings[segs], roadDir !== 1);
  }

  /** Structural annular ring (flat top/bottom + inner & outer cylindrical walls) for flush manhole frames & bolt washers. */
  annulus(cx: number, y0: number, cz: number, rInner: number, rOuter: number, h: number, seg = 24) {
    const y1 = y0 + h;
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2;
      const a1 = ((k + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const o0b: V3 = [cx + c0 * rOuter, y0, cz + s0 * rOuter];
      const o1b: V3 = [cx + c1 * rOuter, y0, cz + s1 * rOuter];
      const o0t: V3 = [cx + c0 * rOuter, y1, cz + s0 * rOuter];
      const o1t: V3 = [cx + c1 * rOuter, y1, cz + s1 * rOuter];
      const i0b: V3 = [cx + c0 * rInner, y0, cz + s0 * rInner];
      const i1b: V3 = [cx + c1 * rInner, y0, cz + s1 * rInner];
      const i0t: V3 = [cx + c0 * rInner, y1, cz + s0 * rInner];
      const i1t: V3 = [cx + c1 * rInner, y1, cz + s1 * rInner];
      // Outer wall
      this.quad(o1b, o0b, o0t, o1t);
      // Inner wall (facing inward)
      this.quad(i0b, i1b, i1t, i0t);
      // Top ring surface (+Y)
      this.quad(o1t, o0t, i0t, i1t);
    }
  }

  /** Hex anchor bolt head + flat steel washer seated at (cx, y0, cz). */
  hexBolt(cx: number, y0: number, cz: number, rBolt = 0.015, hBolt = 0.014) {
    // Circular washer
    this.cylinder(cx, y0, cz, rBolt * 1.55, rBolt * 1.55, 0.004, 10, true);
    // Hex nut
    this.cylinder(cx, y0 + 0.004, cz, rBolt, rBolt, hBolt, 6, true);
    // Threaded stud tip protruding 4 mm
    this.cylinder(cx, y0 + 0.004 + hBolt, cz, rBolt * 0.55, rBolt * 0.55, 0.005, 8, true);
  }

  /** Triangular steel stiffening gusset fin connecting a flange plate to a vertical pole. */
  gusset(cx: number, y0: number, cz: number, ang: number, rIn: number, rOut: number, h: number, thick = 0.014) {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const tx = -sa * (thick * 0.5), tz = ca * (thick * 0.5);
    const P = (r: number, y: number, side: number): V3 => [cx + ca * r + tx * side, y0 + y, cz + sa * r + tz * side];
    // Left & right triangular faces
    this.tri(P(rIn, 0, 1), P(rOut, 0, 1), P(rIn, h, 1));
    this.tri(P(rOut, 0, -1), P(rIn, 0, -1), P(rIn, h, -1));
    // Sloped outer edge
    this.quad(P(rOut, 0, -1), P(rOut, 0, 1), P(rIn, h, 1), P(rIn, h, -1));
  }

  /** Box centred at (cx, cy, cz) with dimensions (w, h, d). */
  cbox(cx: number, cy: number, cz: number, w: number, h: number, d: number, uvScale = 1, uvOverride?: UVRect) {
    this.box(cx - w / 2, cy - h / 2, cz - d / 2, cx + w / 2, cy + h / 2, cz + d / 2, uvScale, uvOverride);
  }

  /** Vertical cylinder (tapered if rTop != rBot) standing on (cx, y0, cz) with height h. */
  cylinder(cx: number, y0: number, cz: number, rBot: number, rTop: number, h: number, seg = 12, caps = true, uv: UVRect = [0, 0, 1, 1]) {
    const [u0, v0, u1, v1] = uv;
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2;
      const a1 = ((k + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const p0: V3 = [cx + c1 * rBot, y0, cz + s1 * rBot];
      const p1: V3 = [cx + c0 * rBot, y0, cz + s0 * rBot];
      const p2: V3 = [cx + c0 * rTop, y0 + h, cz + s0 * rTop];
      const p3: V3 = [cx + c1 * rTop, y0 + h, cz + s1 * rTop];
      const ku0 = u0 + (u1 - u0) * (k / seg);
      const ku1 = u0 + (u1 - u0) * ((k + 1) / seg);
      this.quad(p0, p1, p2, p3, [ku0, v0, ku1, v1]);
      if (caps) {
        const bTop = this.p.length / 3;
        this.p.push(cx, y0 + h, cz, p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]);
        this.n.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
        this.t.push(u0, v1, u0, v1, u1, v1);
        this.i.push(bTop, bTop + 2, bTop + 1);
        const bBot = this.p.length / 3;
        this.p.push(cx, y0, cz, p1[0], p1[1], p1[2], p0[0], p0[1], p0[2]);
        this.n.push(0, -1, 0, 0, -1, 0, 0, -1, 0);
        this.t.push(u0, v0, u0, v0, u1, v0);
        this.i.push(bBot, bBot + 1, bBot + 2);
      }
    }
  }

  /** Smooth tube along a 3D polyline (for poles, bicycle frames, catenary wires, tree branches). */
  tube(pts: V3[], radius: number | number[], sides = 6) {
    if (pts.length < 2) return;
    const rings: V3[][] = [];
    for (let k = 0; k < pts.length; k++) {
      const prev = pts[Math.max(0, k - 1)];
      const next = pts[Math.min(pts.length - 1, k + 1)];
      let tx = next[0] - prev[0], ty = next[1] - prev[1], tz = next[2] - prev[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      const ux = Math.abs(ty) < 0.9 ? 0 : 1, uy = Math.abs(ty) < 0.9 ? 1 : 0, uz = 0;
      let bx = ty * uz - tz * uy, by = tz * ux - tx * uz, bz = tx * uy - ty * ux;
      const bl = Math.hypot(bx, by, bz) || 1;
      bx /= bl; by /= bl; bz /= bl;
      const cx = by * tz - bz * ty, cy = bz * tx - bx * tz, cz = bx * ty - by * tx;
      const r = Array.isArray(radius) ? radius[k] : radius;
      const ring: V3[] = [];
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const ca = Math.cos(a) * r, sa = Math.sin(a) * r;
        ring.push([pts[k][0] + bx * ca + cx * sa, pts[k][1] + by * ca + cy * sa, pts[k][2] + bz * ca + cz * sa]);
      }
      rings.push(ring);
    }
    for (let k = 0; k < rings.length - 1; k++) {
      const r0 = rings[k], r1 = rings[k + 1];
      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        this.quad(r0[s], r0[sn], r1[sn], r1[s]);
      }
    }
  }

  /** Catenary cable between two 3D points with downward sag (metres). */
  cable(a: V3, b: V3, sag: number, radius = 0.014, steps = 10) {
    const pts: V3[] = [];
    for (let k = 0; k <= steps; k++) {
      const f = k / steps;
      const dip = 4 * f * (1 - f) * sag;
      pts.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f - dip, a[2] + (b[2] - a[2]) * f]);
    }
    this.tube(pts, radius, 5);
  }

  /** UV sphere (for lamp globes, finials). */
  sphere(cx: number, cy: number, cz: number, r: number, seg = 12, rings = 8, uv: UVRect = [0, 0, 1, 1], squashY = 1) {
    const [u0, v0, u1, v1] = uv;
    const base = this.p.length / 3;
    for (let j = 0; j <= rings; j++) {
      const th = (j / rings) * Math.PI;
      for (let k = 0; k <= seg; k++) {
        const ph = (k / seg) * Math.PI * 2;
        const nx = Math.sin(th) * Math.cos(ph);
        const ny = Math.cos(th);
        const nz = Math.sin(th) * Math.sin(ph);
        this.p.push(cx + r * nx, cy + r * ny * squashY, cz + r * nz);
        const nl = Math.hypot(nx, ny / squashY, nz) || 1;
        this.n.push(nx / nl, (ny / squashY) / nl, nz / nl);
        this.t.push(u0 + (u1 - u0) * (k / seg), v1 - (v1 - v0) * (j / rings));
      }
    }
    for (let j = 0; j < rings; j++) {
      for (let k = 0; k < seg; k++) {
        const a = base + j * (seg + 1) + k;
        const b = a + seg + 1;
        this.i.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }

  toGeometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.positions = new Float32Array(this.p);
    g.normals = new Float32Array(this.n);
    g.uvs = new Float32Array(this.t);
    g.index = new Uint32Array(this.i);
    return g;
  }

  toMesh(mat: MeshStandardMaterial, name?: string): Mesh {
    const m = new Mesh(this.toGeometry(), mat);
    if (name) m.name = name;
    return m;
  }
}

/** Collects geometry grouped by material so static architecture merges into minimal draw calls. */
export class MaterialBatcher {
  private map = new Map<MeshStandardMaterial, MeshBuilder>();

  get(mat: MeshStandardMaterial): MeshBuilder {
    let b = this.map.get(mat);
    if (!b) {
      b = new MeshBuilder();
      this.map.set(mat, b);
    }
    return b;
  }

  flushInto(parent: Object3D, prefix = "batch") {
    let idx = 0;
    for (const [mat, b] of this.map) {
      if (b.i.length === 0) continue;
      parent.add(b.toMesh(mat, `${prefix}_${mat.name || idx++}`));
    }
  }
}

/**
 * Compiles a multi-material architectural module into ONE single contiguous multi-group `BufferGeometry` +
 * `MeshStandardMaterial[]` array so `InstancedMesh` shares ONE single GPU Metal BLAS across thousands of instances!
 */
export class MultiMatBuilder {
  private entries: { mat: MeshStandardMaterial; b: MeshBuilder }[] = [];
  private byMat = new Map<MeshStandardMaterial, MeshBuilder>();

  get(mat: MeshStandardMaterial): MeshBuilder {
    let b = this.byMat.get(mat);
    if (!b) {
      b = new MeshBuilder();
      this.byMat.set(mat, b);
      this.entries.push({ mat, b });
    }
    return b;
  }

  build(): { geometry: BufferGeometry; materials: MeshStandardMaterial[]; triCount: number } {
    let totalVerts = 0;
    let totalIdx = 0;
    for (const { b } of this.entries) {
      totalVerts += b.p.length / 3;
      totalIdx += b.i.length;
    }
    const pos = new Float32Array(totalVerts * 3);
    const nrm = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);
    const idx = new Uint32Array(totalIdx);
    const g = new BufferGeometry();
    const materials: MeshStandardMaterial[] = [];

    let vOff = 0;
    let iOff = 0;
    for (const { mat, b } of this.entries) {
      if (b.i.length === 0) continue;
      const matIdx = materials.length;
      materials.push(mat);
      const vc = b.p.length / 3;
      pos.set(b.p, vOff * 3);
      nrm.set(b.n, vOff * 3);
      uvs.set(b.t, vOff * 2);
      const start = iOff;
      for (let k = 0; k < b.i.length; k++) {
        idx[iOff++] = b.i[k] + vOff;
      }
      g.addGroup(start, b.i.length, matIdx);
      vOff += vc;
    }
    g.positions = pos;
    g.normals = nrm;
    g.uvs = uvs;
    g.index = idx;
    return { geometry: g, materials, triCount: totalIdx / 3 };
  }

  /**
   * Builds per-material sub-geometries so `InstancedMesh` (which binds one material per draw in `scene.rs`)
   * preserves 100% exact PBR materials (glass, EPDM gaskets, anodized aluminum, steel, stone, brick, brass)
   * while still sharing ONE compact hardware GPU Metal BLAS per sub-part across thousands of instances!
   */
  buildParts(): { parts: { geometry: BufferGeometry; material: MeshStandardMaterial; triCount: number }[]; triCount: number } {
    const parts: { geometry: BufferGeometry; material: MeshStandardMaterial; triCount: number }[] = [];
    let total = 0;
    for (const { mat, b } of this.entries) {
      if (b.i.length === 0) continue;
      const triCount = b.i.length / 3;
      parts.push({ geometry: b.toGeometry(), material: mat, triCount });
      total += triCount;
    }
    return { parts, triCount: total };
  }
}
