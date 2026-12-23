/** A curved sheet of triangles, and the points on it: strokes that are drawn
 *  through `at` lie on the surface that is shown, however coarse it is. */

import { type Vec3, clamp } from "./math";
import { type MeshLists, addGrid } from "./solids";

export interface Sheet {
  /** Point on the sheet between its columns `i` and rows `j`. */
  at(i: number, j: number): Vec3;
}

/** Adds a grid like addGrid, and keeps it to draw on. */
export function addSheet(nx: number, nz: number, point: (i: number, j: number) => { p: Vec3; cover: Vec3 }, out: MeshLists): Sheet {
  const pts: Vec3[] = [];
  addGrid(nx, nz, (i, j) => {
    const made = point(i, j);
    pts.push(made.p);
    return made;
  }, out);
  return {
    at(i, j) {
      const [c, r] = [clamp(i, 0, nx - 1), clamp(j, 0, nz - 1)];
      const [c0, r0] = [Math.min(nx - 2, Math.floor(c)), Math.min(nz - 2, Math.floor(r))];
      const [s, t] = [c - c0, r - r0];
      const v = r0 * nx + c0;
      // The same diagonal as addGrid.
      const [a, b, k, ks, kt] = s + t <= 1 ? [pts[v], pts[v + 1], pts[v + nx], s, t] : [pts[v + nx + 1], pts[v + nx], pts[v + 1], 1 - s, 1 - t];
      return [0, 1, 2].map((q) => a[q] + (b[q] - a[q]) * ks + (k[q] - a[q]) * kt) as Vec3;
    },
  };
}

/** Where `v` falls in an ascending list, as a fractional index. */
export function indexIn(list: readonly number[], v: number): number {
  let lo = 0;
  let hi = list.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (list[mid] <= v) lo = mid;
    else hi = mid;
  }
  return lo + clamp((v - list[lo]) / (list[hi] - list[lo]), 0, 1);
}
