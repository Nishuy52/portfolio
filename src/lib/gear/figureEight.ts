/**
 * Figure-eight on a bight in gathered cord: the master point.
 *
 * FRAME (metres). Knot centred on the origin, strands coming in from above
 * (+Y), master loops below. Two bights (four strands) are tied together, so
 * the strands lie two wide and two deep and stay parallel all the way through,
 * as in a dressed knot.
 *
 * SHAPE. The gathered strands enter at the top, pass OVER the top arc and
 * under themselves, go round the bottom loop, back up across the middle, round
 * the top loop behind the strands that came in, down across the middle and out
 * UNDER the bottom arc. Over and under alternate at all four crossings, which
 * is what makes it a figure-eight and not an overhand or a tangle.
 */

import { lerp, smoothstep, vAdd, vNorm, vScale, vSub } from "./math";
import { lengths, pointsAt } from "./taut";
import { catmullRom } from "./tube";
import type { Vec3 } from "./types";

/** (x, y, layer), mm for a cord of radius 3.5 mm. */
const ROUTE: readonly Vec3[] = [
  [0, 78, 0],
  [0, 60, 0.6],
  [0.5, 43, 1],
  [0, 30, 0.2],
  [-3.5, 17, -0.8],
  [-10.5, 8, -1],
  [-20.5, -6, -0.1],
  [-21.5, -20, 0.6],
  [-14.5, -34, 1],
  [0, -41, 1],
  [14.5, -34, 0.6],
  [21, -22, -0.3],
  [18.5, -10, -1],
  [10.5, -5.5, -1],
  [0, 0, 0],
  [-10.5, 5.5, 1],
  [-18.5, 10, 1],
  [-21, 22, 0.3],
  [-14.5, 34, -0.6],
  [0, 41, -1],
  [14.5, 34, -1],
  [21.5, 20, -0.6],
  [20.5, 6, 0.1],
  [10.5, -8, 1],
  [3.5, -17, 0.8],
  [0, -30, -0.2],
  [-0.5, -43, -1],
  [0, -60, -0.6],
  [0, -72, 0],
];

export interface FigureEight {
  /** Four strands, each from the top of the knot to the bottom of its master loop: [front left, front right, back left, back right]. Front pair is one bight, back pair the other. */
  strands: [Vec3[], Vec3[], Vec3[], Vec3[]];
  /** Middle of the bar a carabiner rests with in the loops; the bar runs along X. */
  seat: Vec3;
  /** Where the strands come in. */
  top: Vec3;
  /** Middle line of the four, for checking crossings and for the hand that ties it. */
  middle: Vec3[];
}

/** `bar` is the radius of the carabiner that hangs in it; `loop` the length of the master loops below the knot. */
export function figureEight(radius: number, bar: number, loop = 0.075): FigureEight {
  const k = radius / 0.0035;
  const layer = 4 * radius * 0.68;
  const middle = catmullRom(ROUTE.map(([x, y, z]): Vec3 => [(x * k) / 1000, (y * k) / 1000, z * layer]), 150);
  const half = radius * 1.03;
  const n = middle.length;
  const exit = middle[n - 1];
  const widest = bar + radius + 0.0004;
  const seat: Vec3 = [0, exit[1] - loop, 0];
  const strand = (wide: 1 | -1, deep: 1 | -1): Vec3[] => {
    const through = middle.map((p, i) => {
      const d = vNorm(vSub(middle[Math.min(n - 1, i + 1)], middle[Math.max(0, i - 1)]));
      const across = vNorm([-d[1], d[0], 0]);
      return vAdd(p, vAdd(vScale(across, -wide * half), [0, 0, deep * half]));
    });
    // The loop turns a quarter on its way down, to lie square to the carabiner's bar, and opens round it.
    const drop = Array.from({ length: 24 }, (_, i): Vec3 => {
      const t = (i + 1) / 24;
      const a = (Math.PI / 2) * smoothstep(0, 0.75, t);
      const w = lerp(half, widest, smoothstep(0.25, 1, t)) * wide;
      return [w * Math.cos(a) * -1 * -1 - deep * half * Math.sin(a) * -1, exit[1] - loop * t, w * Math.sin(a) * -1 + deep * half * Math.cos(a)];
    });
    const under = Array.from({ length: 8 }, (_, i): Vec3 => {
      const a = ((i + 1) / 8) * (Math.PI / 2);
      return [deep * half, seat[1] - widest * Math.sin(a), -wide * widest * Math.cos(a)];
    });
    return [...through, ...drop, ...under];
  };
  return { strands: [strand(-1, 1), strand(1, 1), strand(-1, -1), strand(1, -1)], seat, top: middle[0], middle };
}

/** Part of a strand from its top, `f` of its length: a knot being tied. */
export function partOf(path: readonly Vec3[], f: number, points = path.length): Vec3[] {
  return pointsAt(path, Array.from({ length: points }, (_, i) => (i / (points - 1)) * f));
}

/** Over (+1) or under (-1) at each crossing of the middle line seen from the front, in the order the cord meets them. */
export function crossings(path: readonly Vec3[]): number[] {
  const found: { at: number; over: number }[] = [];
  for (let i = 1; i < path.length; i++)
    for (let j = i + 2; j < path.length; j++) {
      const a = path[i - 1], b = path[i], c = path[j - 1], d = path[j];
      const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1];
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-15) continue;
      const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
      if (t < 0 || t >= 1 || u < 0 || u >= 1) continue;
      const over = lerp(a[2], b[2], t) > lerp(c[2], d[2], u) ? 1 : -1;
      found.push({ at: i + t, over }, { at: j + u, over: -over });
    }
  return found.sort((p, q) => p.at - q.at).map((f) => f.over);
}

export const pathLength = (path: readonly Vec3[]) => lengths(path).at(-1)!;
