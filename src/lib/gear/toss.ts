/**
 * A loop flicked over a rock that stands higher than the hands go. They hold
 * the two strands in front, low down; the far side of the loop is swung up and
 * over the top, drops down behind, and is drawn in. The hands stay where they
 * can reach, and the loop does the travelling.
 *
 * Same frame as the horn: origin at the sling line, +Y up, +Z out.
 */

import { clamp, lerp, secant, smoothstep, vAdd, vLerp } from "./math";
import { hangRope } from "@/lib/rope/hang";
import { pointsAt } from "./taut";
import { catmullRom, polylineLength } from "./tube";
import type { Horn } from "./horn";
import type { Vec3 } from "./types";

export interface Toss {
  /** Between the hands as they throw. */
  hands: Vec3;
}

export interface Loop {
  points: Vec3[];
  bar: Vec3;
}
export interface Tossed extends Loop {
  left: Vec3;
  right: Vec3;
}

/** Between the loop and the rock it passes. */
const ROOM = 0.045;
/** Half the hands' distance apart. */
const APART = 0.13;
/** The hand is this share of the way up from the bottom of the loop, once it is over. */
const HOLDS = 0.55;
/** Share of the throw that goes on getting it over the top. */
const UP = 0.6;
/** The swing starts with the loop hanging from the hands, gathered. */
const HANGING = 1.5 * Math.PI, GATHERED = 0.28;
/** While it hangs there, the cord goes over each fist in a bend as round as this. */
const FIST = 0.024;

/** Which of a held loop's points are in the hands. */
export function handsOn({ points, bar }: Loop): [number, number] {
  const top = Math.max(...points.map((p) => p[1])), y = lerp(bar[1], top, HOLDS);
  let j = points.length - 1;
  while (points[j][1] < y) j--;
  return [points.findIndex((p) => p[1] >= y), j];
}

/**
 * The loop `t` of the way through the throw, 0 hanging in the hands to 1 as
 * `end`: open round the rock, near the sling line. `length` is what it has.
 */
export function tossed(t: number, horn: Horn, { hands }: Toss, end: Loop, length: number, fractions: readonly number[], ends: readonly [Vec3, Vec3]): Tossed {
  const [l, r] = handsOn(end);
  if (t >= 1) return { ...end, left: end.points[l], right: end.points[r] };
  const up = clamp(t / UP), down = clamp((t - UP) / (1 - UP));
  const fall = smoothstep(0, 1, down), close = smoothstep(0.55, 1, down);
  const levels = (horn.sections ?? [{ y: 0, outline: horn.outline }]).filter((q) => q.y >= -0.01).map((q) => ({ y: q.y, x: [Math.min(...q.outline.map((p) => p[0])) - ROOM, Math.max(...q.outline.map((p) => p[0])) + ROOM] }));
  /** How far to the left and right the loop has to stand open at a height, to pass the rock. */
  const sides = (y: number) => {
    const i = Math.max(1, levels.findIndex((q) => q.y >= y));
    if (i >= levels.length || levels.length < 2) return levels[0].x;
    const k = clamp((y - levels[i - 1].y) / (levels[i].y - levels[i - 1].y));
    return y >= levels[levels.length - 1].y ? levels[levels.length - 1].x : [0, 1].map((c) => lerp(levels[i - 1].x[c], levels[i].x[c], k));
  };
  const back = Math.min(...horn.outline.map((p) => p[1]));
  const behind = Math.min(...end.points.map((p) => p[2]));

  const [a, b] = [-1, 1].map((s, i) => vLerp(vAdd(hands, [s * APART, 0, 0]), end.points[i ? r : l], fall));
  const mid = vLerp(a, b, 0.5);
  // Its far side: over the top and beyond the back, then down behind.
  const over: Vec3 = [0, horn.height + 0.05, back - 0.04], y = lerp(over[1], end.points[Math.round((l + r) / 2)][1], fall);
  const z = lerp(over[2], behind, fall);
  const far = Math.hypot(y - mid[1], mid[2] - z), aim = Math.atan2(y - mid[1], mid[2] - z);
  const out = smoothstep(0.1, 0.9, up);
  const reach = lerp(GATHERED, far, out);
  // It follows the hands like a whip: what is further out comes round later.
  const angle = (s: number) => lerp(HANGING, aim, smoothstep(0, 1, lerp(1.4 * up - (0.4 * s) / reach, 1, smoothstep(0.7, 1, up))));
  const open = (f: number, c: 0 | 1) => lerp(mid[0] + (c ? 1.1 : -1.1) * APART, sides(lerp(mid[1], y, f))[c], out);
  const middle = lerp(mid[0], 0.5 * (sides(y)[0] + sides(y)[1]), out);
  const line = (c: 0 | 1): Vec3[] => [[(c ? b : a)[0], 0, 0], [lerp((c ? b : a)[0], open(0.35, c), 0.75), 0.35, 0], [open(0.7, c), 0.7, 0], [lerp(middle, open(0.96, c), 0.96), 0.96, 0], [lerp(middle, open(1, c), 0.6), 1.02, 0]];
  // Gathered it hangs from fist to fist by its own weight, and is swung open from there.
  const fist = FIST * (1 - out), opened = catmullRom([...line(0), [middle, 1.03, 0], ...line(1).reverse()], 121);
  const gap = b[0] - a[0] - 4 * fist;
  const slung = out < 1 ? hangRope([a[0] + 2 * fist, 0, 0], [b[0] - 2 * fist, 0, 0], secant((l) => -Math.min(...hangRope([0, 0, 0], [gap, 0, 0], l, { points: 41, bend: 0.02 }).map((p) => p[1])) - 1.03 * GATHERED, 1.4 * gap, 2.2 * gap, 8), { points: opened.length, bend: 0.02 }) : null;
  const plan = opened.map(([x, s], i): Vec3 => (slung ? [lerp(slung[i][0], x, out), lerp(-slung[i][1] / GATHERED, s, out), 0] : [x, s, 0]));
  // Laid out along the bend, which takes nothing from its length.
  const N = 60, bend: [number, number][] = [[0, 0]];
  for (let i = 0; i < N; i++) {
    const s = ((i + 0.5) / N) * 1.06 * reach, d = (1.06 * reach) / N;
    bend.push([bend[i][0] + d * Math.sin(angle(s)), bend[i][1] + d * Math.cos(angle(s))]);
  }
  const swung = plan.map(([x, s]): Vec3 => {
    const k = clamp((s / 1.06) * N, 0, N - 1e-6), i = Math.floor(k), f = k - i;
    return [x, mid[1] + lerp(bend[i][0], bend[i + 1][0], f), mid[2] - lerp(bend[i][1], bend[i + 1][1], f)];
  });
  // The rest hangs below the hands.
  const build = (drop: number) => {
    const c: Vec3 = [lerp(mid[0], end.bar[0], fall), mid[1] - drop, lerp(mid[2], end.bar[2], fall)];
    const side = (p: Vec3, foot: Vec3) => {
      const via: Vec3 = [p[0], lerp(p[1], foot[1], 0.5), lerp(p[2], foot[2], 0.25)];
      return Array.from({ length: 24 }, (_, i): Vec3 => vLerp(vLerp(p, via, (i + 1) / 24), vLerp(via, foot, (i + 1) / 24), (i + 1) / 24));
    };
    /** Over the fist, from the strand below it to the loop, inwards by `s`. */
    const over = (p: Vec3, s: 1 | -1) => (fist > 1e-4 ? Array.from({ length: 9 }, (_, i): Vec3 => [p[0] + s * fist * (1 - Math.cos((Math.PI * (i + 1)) / 10)), p[1] + fist * Math.sin((Math.PI * (i + 1)) / 10), p[2]]) : []);
    return { bar: c, points: [...side(a, vAdd(c, ends[0])).reverse(), ...over(a, 1), ...swung, ...over(b, -1).reverse(), ...side(b, vAdd(c, ends[1]))] };
  };
  const { points, bar } = build(Math.max(0.05, secant((d) => polylineLength(build(d).points) - length, 0.3 * length, 0.35 * length, 6)));
  const loose = pointsAt(points, fractions);
  if (!close) return { points: loose, bar, left: a, right: b };
  return { points: loose.map((p, i) => vLerp(p, end.points[i], close)), bar: vLerp(bar, end.bar, close), left: vLerp(a, end.points[l], close), right: vLerp(b, end.points[r], close) };
}
