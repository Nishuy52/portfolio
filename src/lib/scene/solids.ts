/**
 * Free-standing rock as stacks of convex horizontal rings: horns on the wall
 * (horn.ts), and the stones, spikes and chockstone of the ridge (ridge.ts).
 * The ring function that makes the mesh also gives the sling outlines, so
 * the two cannot disagree.
 */

import { type Vec3, lerp, normalize3 } from "./math";
import type { Surface } from "./mountain";

export interface MeshLists {
  position: number[];
  normal: number[];
  cover: number[];
  index: number[];
}

export const emptyMesh = (): MeshLists => ({ position: [], normal: [], cover: [], index: [] });

export function toSurface(m: MeshLists): Surface {
  return {
    position: Float32Array.from(m.position),
    normal: Float32Array.from(m.normal),
    cover: Float32Array.from(m.cover),
    index: Uint32Array.from(m.index),
  };
}

export function middleOf(ring: readonly Vec3[]): Vec3 {
  return [0, 1, 2].map((k) => ring.reduce((a, p) => a + p[k], 0) / ring.length) as Vec3;
}

/** Unit normal of a triangle, anticlockwise from its front. */
export function facetNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const [x1, y1, z1] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [x2, y2, z2] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return normalize3([y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2]);
}

/** Faceted sides through `rings` (bottom to top, each anticlockwise from
 *  above) and a fan up to `tip`. `snowTop`: the cap carries snow. `crisp`:
 *  shade changes only from face to face. `closed`: its underside shows. */
export function addSolid(rings: readonly (readonly Vec3[])[], tip: Vec3, out: MeshLists, snowTop = false, crisp = false, closed = false): void {
  const soft = crisp ? 0 : 0.35;
  const facet = (pts: Vec3[], centre: Vec3, snow: number) => {
    const flat = facetNormal(pts[0], pts[1], pts[2]);
    const i = out.position.length / 3;
    for (const p of pts) {
      // Mostly flat, a little rounded: planes read, edges do not crawl.
      const away = normalize3([p[0] - centre[0], 0, p[2] - centre[2]]);
      out.position.push(...p);
      out.normal.push(...normalize3([lerp(flat[0], away[0], soft), flat[1], lerp(flat[2], away[2], soft)]));
      out.cover.push(snow, 0, 0);
    }
    out.index.push(i, i + 1, i + 2);
    if (pts.length === 4) out.index.push(i, i + 2, i + 3);
  };
  const n = rings[0].length;
  for (let r = 0; r + 1 < rings.length; r++) {
    for (let s = 0; s < n; s++) {
      const q = (s + 1) % n;
      facet([rings[r][s], rings[r][q], rings[r + 1][q], rings[r + 1][s]], middleOf(rings[r]), -1);
    }
  }
  const top = rings[rings.length - 1];
  for (let s = 0; s < n; s++) facet([top[s], top[(s + 1) % n], tip], middleOf(top), snowTop ? 0.4 : -1);
  if (closed) for (let s = 0; s < n; s++) facet([rings[0][(s + 1) % n], rings[0][s], middleOf(rings[0])], middleOf(rings[0]), -1);
}

/** Mesh of a height grid: `at(i, j)` for i across (nx) and j (nz) away from
 *  the viewer, wound so its upper side faces up. */
export function addGrid(
  nx: number,
  nz: number,
  at: (i: number, j: number) => { p: Vec3; cover: Vec3 },
  out: MeshLists,
): void {
  const pts: { p: Vec3; cover: Vec3 }[] = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) pts.push(at(i, j));
  const base = out.position.length / 3;
  const P = (i: number, j: number) => pts[Math.min(nz - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i))].p;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const [l, r, d, u] = [P(i - 1, j), P(i + 1, j), P(i, j - 1), P(i, j + 1)];
      out.position.push(...pts[j * nx + i].p);
      out.normal.push(...facetNormal([0, 0, 0], [r[0] - l[0], r[1] - l[1], r[2] - l[2]], [u[0] - d[0], u[1] - d[1], u[2] - d[2]]));
      out.cover.push(...pts[j * nx + i].cover);
      if (i < nx - 1 && j < nz - 1) {
        const v = base + j * nx + i;
        out.index.push(v, v + 1, v + nx, v + nx, v + 1, v + nx + 1);
      }
    }
  }
}

/** Grid lines from the middle out: even up to `dense`, then growing. */
export function spreadAxis(step: number, dense: number, max: number, growth: number): number[] {
  const half: number[] = [];
  for (let p = 0, d = step; p < max; ) {
    p = Math.min(max, p + d);
    if (p > dense) d *= growth;
    half.push(p);
  }
  return [...half.map((v) => -v).reverse(), 0, ...half];
}
