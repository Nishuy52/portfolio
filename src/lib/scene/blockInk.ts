/** Ink for broken rock too far off, or too plain, to have its blocks modelled:
 *  a crooked network of joints, and hatching that keeps to one slope within
 *  each block. Works in any two coordinates on a surface. */

import { type Vec3, clamp01, lerp } from "./math";
import { hash01 } from "./noise";
import type { StrokeBuilder } from "./strokes";

type Point = readonly [number, number];

export interface BlockInk {
  /** Size of a block across and up. */
  cell: number;
  tall: number;
  /** Leans the upright joints, as a share of the height. */
  shear: number;
  /** Covers |x| <= wide, 0 <= y <= high, and nothing past that. */
  wide: number;
  high: number;
  /** Width of the joints, metres. */
  width: number;
  seed: number;
  /** Point on the surface to draw at. */
  at: (x: number, y: number) => Vec3;
  normal: (x: number, y: number) => Vec3;
  /** Whether there is bare rock to draw on. */
  keep: (x: number, y: number) => boolean;
}

export function addBlockInk(b: StrokeBuilder, o: BlockInk): void {
  const { cell, tall, seed } = o;
  const corner = (i: number, j: number): Point => {
    const r = (k: number) => hash01(i + 400, j + 40 * k, seed) - 0.5;
    const y = (j + 0.75 * r(1) + 0.4 * (i & 1)) * tall;
    return [(i + 0.8 * r(2)) * cell - o.shear * y, y];
  };
  // Long ones bend with the rock.
  const steps = cell > 2 ? 14 : 6;
  const line = (from: Point, to: Point, width: number, rank: number | undefined, wobble: number, id: number) => {
    let run: Vec3[] = [];
    const normal = o.normal((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
    const lift = () => {
      if (run.length > 1) b.add(run, normal, { width, rank, alpha: 0.9 });
      run = [];
    };
    for (let k = 0; k <= steps; k++) {
      const [x, y] = [lerp(from[0], to[0], k / steps), lerp(from[1], to[1], k / steps)];
      const sway = k % steps ? wobble * (hash01(id, k, seed) - 0.5) : 0;
      if (Math.abs(x) <= o.wide && y >= 0 && y <= o.high && o.keep(x, y)) run.push(o.at(x + sway, y + sway));
      else lift();
    }
    lift();
  };
  const ni = Math.ceil((o.wide + Math.abs(o.shear) * o.high) / cell);
  const nj = Math.ceil(o.high / tall);
  for (let j = 0; j <= nj; j++) {
    for (let i = -ni; i <= ni; i++) {
      const id = (i + 200) * 97 + j * 1013;
      const [p, right, up, across] = [corner(i, j), corner(i + 1, j), corner(i, j + 1), corner(i + 1, j + 1)];
      if (Math.abs(p[0]) > o.wide) continue;
      if (hash01(id, 1, seed) < 0.72) line(p, right, o.width * (0.7 + 0.7 * hash01(id, 2, seed)), undefined, cell * 0.07, id);
      if (hash01(id, 3, seed) < 0.86) line(up, p, o.width * (0.8 + 0.8 * hash01(id, 4, seed)), undefined, cell * 0.07, id + 1);
      // Some blocks are left plain.
      const shade = hash01(id, 5, seed);
      if (shade < 0.38) continue;
      const slant = 0.3 * (0.25 + 0.5 * hash01(id, 6, seed));
      const n = Math.round(9 + 7 * shade);
      for (let k = 0; k < n; k++) {
        const t = (k + 0.3 + 0.4 * hash01(id, k + 10, seed)) / n;
        const top: Point = [lerp(up[0], across[0], t), lerp(up[1], across[1], t)];
        const foot: Point = [lerp(p[0], right[0], clamp01(t - slant)), lerp(p[1], right[1], t)];
        const on = (q: number): Point => [lerp(top[0], foot[0], q), lerp(top[1], foot[1], q)];
        const from = 0.06 + 0.2 * hash01(id, k + 70, seed);
        const long = 0.35 + 0.55 * hash01(id, k + 40, seed);
        line(on(from), on(Math.min(0.94, from + long)), o.width * 0.42, 1.1 * hash01(id, k + 90, seed) - 0.25, 0, id + k);
      }
    }
  }
}
