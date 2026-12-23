/** Meshes the sculpted glove for gloveShape.ts. Too slow for a page load: only the bake test runs it. */

import { type TriangleMesh, decimate } from "./decimate";
import { type Field, type HandQuality, gloveField, gradientOf } from "./geometry";

/** Edge of a meshing cell, metres; how many triangles of the glove are kept,
 *  and the longest edge among them. */
const MESHING = {
  full: { cell: 0.0042, triangles: 5400, longest: 0.0085 },
  lite: { cell: 0.0048, triangles: 3600, longest: 0.0105 },
} as const satisfies Record<HandQuality, object>;

/** The glove as few triangles, every vertex on the sculpted surface. */
export function bakeGlove(quality: HandQuality): TriangleMesh {
  const field = gloveField();
  const { cell, triangles, longest } = MESHING[quality];
  const outward = (x: number, y: number, z: number) => gradientOf(field, x, y, z, cell * 0.4);
  const seat = (p: [number, number, number]) => {
    const n = outward(...p);
    const d = field(...p);
    for (let k = 0; k < 3; k++) p[k] -= n[k] * d;
  };
  return decimate(surfaceNets(field, cell), triangles, longest, seat, outward);
}

/** Naive surface nets over the hand's bounding box, skipping empty space. */
function surfaceNets(field: Field, h: number): TriangleMesh {
  const lo = [-0.108, -0.094, -0.066];
  const hi = [0.082, 0.206, 0.04];
  const n = lo.map((l, i) => Math.ceil((hi[i] - l) / h) + 2);
  const [nx, ny, nz] = n;
  const D = new Float32Array(nx * ny * nz).fill(1);
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  // Coarse pass: blocks further from the surface than they are wide stay empty.
  const B = 5;
  const reach = B * h * Math.sqrt(3) * 0.5 * 1.5 + h * 2;
  for (let k0 = 0; k0 < nz; k0 += B)
    for (let j0 = 0; j0 < ny; j0 += B)
      for (let i0 = 0; i0 < nx; i0 += B) {
        const c = field(lo[0] + (i0 + B / 2) * h, lo[1] + (j0 + B / 2) * h, lo[2] + (k0 + B / 2) * h);
        const empty = Math.abs(c) > reach;
        for (let k = k0; k < Math.min(nz, k0 + B); k++)
          for (let j = j0; j < Math.min(ny, j0 + B); j++)
            for (let i = i0; i < Math.min(nx, i0 + B); i++)
              D[at(i, j, k)] = empty ? c : field(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h);
      }

  const cell = new Int32Array(nx * ny * nz).fill(-1);
  const positions: number[] = [];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) if (D[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))] < 0) mask |= 1 << c;
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, m = 0;
        for (let a = 0; a < 8; a++)
          for (const bit of [1, 2, 4]) {
            const b = a | bit;
            if (b === a || ((mask >> a) & 1) === ((mask >> b) & 1)) continue;
            const da = D[at(i + (a & 1), j + ((a >> 1) & 1), k + (a >> 2))];
            const db = D[at(i + (b & 1), j + ((b >> 1) & 1), k + (b >> 2))];
            const t = da / (da - db);
            sx += (a & 1) + (bit === 1 ? t : 0);
            sy += ((a >> 1) & 1) + (bit === 2 ? t : 0);
            sz += (a >> 2) + (bit === 4 ? t : 0);
            m++;
          }
        let x = lo[0] + (i + sx / m) * h, y = lo[1] + (j + sy / m) * h, z = lo[2] + (k + sz / m) * h;
        // One step onto the true surface smooths out the grid.
        const g = gradientOf(field, x, y, z, h * 0.4);
        const d = Math.max(-h, Math.min(h, field(x, y, z)));
        x -= g[0] * d;
        y -= g[1] * d;
        z -= g[2] * d;
        cell[at(i, j, k)] = positions.length / 3;
        positions.push(x, y, z);
      }

  const index: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const s = D[at(i, j, k)] < 0;
        if (s !== D[at(i + 1, j, k)] < 0) quad(cell[at(i, j - 1, k - 1)], cell[at(i, j, k - 1)], cell[at(i, j, k)], cell[at(i, j - 1, k)], !s);
        if (s !== D[at(i, j + 1, k)] < 0) quad(cell[at(i - 1, j, k - 1)], cell[at(i - 1, j, k)], cell[at(i, j, k)], cell[at(i, j, k - 1)], !s);
        if (s !== D[at(i, j, k + 1)] < 0) quad(cell[at(i - 1, j - 1, k)], cell[at(i, j - 1, k)], cell[at(i, j, k)], cell[at(i - 1, j, k)], !s);
      }
  return { positions, index };
}
