/**
 * Ropes over what stands in their way: pulled tight, straight and bent only
 * where rock holds them up; with slack, hanging, and lying on it. Stage
 * metres. Pure.
 */

import { hangRope } from "../rope/hang";
import { crestX, fromRidge, toRidge } from "./massif";
import { type Vec3, clamp01, lerp, lerp3, smoothstep } from "./math";
import { hash01 } from "./noise";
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

/** Length of a line. */
export const longOf = (line: readonly Vec3[]): number => line.reduce((l, p, i) => (i ? l + Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1], p[2] - line[i - 1][2]) : 0), 0);

/** Places at which the ground is looked at under a rope. */
const PLACES = 48;

/**
 * A rope from a to b that has `slack` metres more than the shortest way over
 * what stands between: it hangs under its own weight, lies on the ground where
 * it comes down to it, and is pulled straight as the slack goes. `way`: its
 * line seen from above, 0..1; it follows the bends of that.
 */
export function ropeOver(a: Vec3, b: Vec3, n: number, slack: number, way: (t: number) => readonly [x: number, z: number], heightAt: (x: number, z: number) => number): Vec3[] {
  const line = Array.from({ length: PLACES + 1 }, (_, i) => way(i / PLACES));
  const far = [0];
  for (let i = 1; i <= PLACES; i++) far.push(far[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const long = far[PLACES];
  // Its line laid out straight: along it, up, and off to the side. An end
  // that is lower than the rock beside it stays where it is.
  const under = standing(PLACES, long, (t) => heightAt(...way(t))).map((h, i) => (i === 0 ? Math.min(h, a[1]) : i === PLACES ? Math.min(h, b[1]) : h));
  const least = longOf(taut(a[1], b[1], under).map((y, i): Vec3 => [far[i], y, 0]));
  /** Which part of the way is `x` metres along, and how far into it. */
  const partAt = (x: number): [number, number] => {
    let k = Math.min(PLACES - 1, Math.floor(clamp01(x / long) * PLACES));
    while (k > 0 && far[k] > x) k--;
    while (k < PLACES - 1 && far[k + 1] < x) k++;
    return [k, clamp01((x - far[k]) / (far[k + 1] - far[k] || 1))];
  };
  const ground = (x: number) => {
    const [k, f] = partAt(x);
    return lerp(under[k], under[k + 1], f);
  };
  return hangRope([0, a[1], 0], [long, b[1], 0], least + slack, { points: n + 1, ground, radius: 0 }).map(([x, y, off], i): Vec3 => {
    if (i === 0) return a;
    if (i === n) return b;
    const [k, f] = partAt(x);
    const [p, q] = [line[k], line[k + 1]];
    const step = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [lerp(p[0], q[0], f) - ((q[1] - p[1]) / step) * off, y, lerp(p[1], q[1], f) + ((q[0] - p[0]) / step) * off];
  });
}

/** Along the ridge from a to b, in `n` parts: over to the way within a metre,
 *  where there is room, and along it, with `slack` metres to spare. */
export function ropeOverCrest(a: Vec3, b: Vec3, n: number, slack = 0): Vec3[] {
  const [p, q] = [toRidge(a), toRidge(b)];
  const long = Math.abs(q[2] - p[2]);
  const share = Math.min(0.5, 1 / Math.max(long, 0.01));
  const way = (t: number): [number, number] => {
    const z = lerp(p[2], q[2], t);
    const onWay = smoothstep(1.2, 2.2, long) * smoothstep(0, share, t) * smoothstep(0, share, 1 - t);
    return [lerp(lerp(p[0], q[0], t), crestX(-z), onWay), z];
  };
  return ropeOver(p, q, n, slack, way, (x, z) => ridgeHeight(x, -z)).map(fromRidge);
}

/** Straight across, over whatever `heightAt` has there. */
export const ropeAcross = (a: Vec3, b: Vec3, n: number, slack: number, heightAt: (x: number, z: number) => number): Vec3[] =>
  ropeOver(a, b, n, slack, (t) => [lerp(a[0], b[0], t), lerp(a[2], b[2], t)], heightAt);

/**
 * Rope let fall in a heap: loose loops, each its own size and a little aside,
 * one lying over the last. From the bottom up; `per` points a loop.
 */
export function heap([cx, , cz]: Readonly<Vec3>, loops: number, reach: number, seed: number, heightAt: (x: number, z: number) => number, per = 16): Vec3[] {
  const h = (i: number, k: number) => hash01(i, k, seed);
  // Sizes and places run into each other: it is one rope.
  const at = (k: number, i: number, lo: number, hi: number) => {
    const j = Math.floor(i);
    return lerp(lerp(lo, hi, h(j, k)), lerp(lo, hi, h(j + 1, k)), smoothstep(0, 1, i - j));
  };
  const laid = Array.from({ length: Math.round(loops * per) + 1 }, (_, q): Vec3 => {
    const i = q / per;
    const a = i * Math.PI * 2 * 0.93 + 0.35 * at(1, i, -1, 1);
    const [rx, rz] = [reach * at(2, i, 0.5, 1.1), reach * at(3, i, 0.45, 0.95)];
    const turn = 0.8 * at(4, i, -1, 1);
    const [x, z] = [rx * Math.cos(a), rz * Math.sin(a)];
    const [px, pz] = [cx + reach * at(5, i, -0.4, 0.4) + x * Math.cos(turn) - z * Math.sin(turn), cz + reach * at(6, i, -0.4, 0.4) + x * Math.sin(turn) + z * Math.cos(turn)];
    // Loops on top bridge the ones they cross.
    return [px, heightAt(px, pz) + 0.007 + 0.009 * i * (0.6 + 0.4 * Math.sin(a * 2 + 6 * at(7, i, 0, 1))), pz];
  });
  // Eased round the tight places: a rope does not kink.
  const eased = (line: readonly Vec3[]) => line.map((p, i): Vec3 => (i === 0 || i === line.length - 1 ? p : (p.map((v, k) => 0.5 * v + 0.25 * (line[i - 1][k] + line[i + 1][k])) as Vec3)));
  return Array.from({ length: 6 }).reduce((line: readonly Vec3[]) => eased(line), laid) as Vec3[];
}

/** `n` + 1 points at even shares of a line from its start to `long` along it. */
export function partOf(line: readonly Vec3[], long: number, n: number): Vec3[] {
  let k = 1;
  let from = 0;
  let step = longOf(line.slice(0, 2));
  return Array.from({ length: n + 1 }, (_, i) => {
    const want = (i / n) * long;
    while (from + step < want && k < line.length - 1) {
      from += step;
      k++;
      step = longOf([line[k - 1], line[k]]);
    }
    return lerp3(line[k - 1], line[k], clamp01((want - from) / (step || 1)));
  });
}
