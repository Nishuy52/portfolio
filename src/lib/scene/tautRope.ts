/**
 * A rope pulled tight over what stands in its way: straight, and bent only
 * where rock holds it up. Stage metres. Pure.
 */

import { crestX, fromRidge, toRidge } from "./massif";
import { type Vec3, lerp, lerp3, smoothstep } from "./math";
import { ridgeHeight } from "./ridge";

/** Its middle, off the rock: by more than its own thickness, so that its
 *  outline shows. */
export const CLEAR = 0.012;

/** Heights of a string from a to b pulled tight over `under`: the upper hull
 *  of the two ends and everything that stands above the line between them. */
export function taut(a: number, b: number, under: readonly number[]): number[] {
  const n = under.length - 1;
  const at = under.map((h, i) => (i === 0 ? a : i === n ? b : h));
  const hull: number[] = [];
  for (let i = 0; i <= n; i++) {
    while (hull.length > 1) {
      const [p, q] = hull.slice(-2);
      if ((at[q] - at[p]) * (i - p) > (at[i] - at[p]) * (q - p)) break;
      hull.pop();
    }
    hull.push(i);
  }
  let k = 0;
  return at.map((_, i) => {
    while (hull[k + 1] < i) k++;
    const [p, q] = [hull[k], hull[k + 1]];
    return lerp(at[p], at[q], (i - p) / (q - p));
  });
}

/** What the rope has to clear at each end of `n` equal parts of a span of
 *  `long` metres: the highest there is on the parts either side, looked at
 *  every few centimetres (`at`: 0..1 along). */
export function standing(n: number, long: number, at: (t: number) => number): number[] {
  const fine = Math.max(1, Math.ceil(long / n / 0.05));
  const top = Array.from({ length: n }, (_, i) => {
    let most = -Infinity;
    for (let k = 0; k <= fine; k++) most = Math.max(most, at((i + k / fine) / n));
    return most;
  });
  return Array.from({ length: n + 1 }, (_, i) => Math.max(top[Math.max(0, i - 1)], top[Math.min(n - 1, i)]) + CLEAR);
}

/** Along the ridge from a to b, in `n` parts: over to the way within a metre,
 *  where there is room, and along it. Between supports it hangs `sag` deep. */
export function ropeOverCrest(a: Vec3, b: Vec3, n: number, sag = 0): Vec3[] {
  const [p, q] = [toRidge(a), toRidge(b)];
  const long = Math.abs(q[2] - p[2]);
  const share = Math.min(0.5, 1 / Math.max(long, 0.01));
  const at = (t: number): Vec3 => {
    const [x, y, z] = lerp3(p, q, t);
    const onWay = smoothstep(1.2, 2.2, long) * smoothstep(0, share, t) * smoothstep(0, share, 1 - t);
    return [lerp(x, crestX(-z), onWay), y, z];
  };
  const line = Array.from({ length: n + 1 }, (_, i) => at(i / n));
  const under = standing(n, long, (t) => {
    const [x, , z] = at(t);
    return ridgeHeight(x, -z);
  });
  return taut(p[1], q[1], under).map((y, i) => {
    const t = i / n;
    return fromRidge([line[i][0], i % n ? Math.max(y - sag * 4 * t * (1 - t), under[i]) : y, line[i][2]]);
  });
}
