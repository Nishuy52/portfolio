/**
 * A doubled sling put over a block by hand: it comes up limp in two fists,
 * they spread it, lift its middle over the top, go down either side with it
 * and bring its ends together where the hitch will be.
 *
 * Only the fists and its own weight move it. It is a chain that cannot
 * stretch, let settle a little at a time as the hands go, with the rock and
 * the ground in its way; worked out once from the start, and then looked up.
 *
 * Frame of the hitch, as in cinchPulley: origin at the sling line, +Y up.
 */

import { clamp, lerp, smoothstep, vAdd, vCross, vDist, vDot, vLen, vLerp, vNorm, vScale, vSub } from "./math";
import { lengths, pointsAt } from "./taut";
import type { Vec3 } from "./types";

/** The climber who slings it: their eye, and which way they face, level. */
export interface Climber {
  eye: Vec3;
  forward: Vec3;
}

export interface OverSite {
  climber: Climber;
  /** Length of the doubled sling. */
  length: number;
  /** How it lies at the end, evenly from its first end round to the other, `points` of them. */
  goal: readonly Vec3[];
  /** A point moved out of the rock. */
  clear: (p: Vec3) => Vec3;
  ground: (p: Vec3) => number;
  /** Half the block's size across and towards the climber where it is widest over the sling line, and the height of its top. */
  half: number;
  deep: number;
  top: number;
}

/** A fist on the sling: where, how far along it from the first end, and which way the sling goes through it, towards the thumb. */
export interface Fist {
  at: Vec3;
  held: number;
  way: Vec3;
  /** Which way the thumb points. */
  thumb: Vec3;
}
export interface Over {
  points: Vec3[];
  right: Fist;
  left: Fist;
  /** How far through the movement that is, however long it has taken. */
  way: number;
}

export const NODES = 91;
/** Moments worked out, and steps of the chain from one to the next. */
const KEYS = 260, STEPS = 8, TURNS = 40;
/** Half of what goes through a fist. */
const FIST = 0.03;
/** How far from its end each fist has it when it is all let out. */
export const HELD = 0.05;
const UP: Vec3 = [0, 1, 0];

/** Through a list of [time, value], smoothly and with no overshoot. */
export function through(knots: readonly (readonly [number, number])[]): (t: number) => number {
  const n = knots.length, slope = (i: number) => (knots[i + 1][1] - knots[i][1]) / (knots[i + 1][0] - knots[i][0]);
  const tangent = knots.map((_, i) => {
    if (i === 0 || i === n - 1) return 0;
    const [a, b] = [slope(i - 1), slope(i)];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (t) => {
    const x = clamp(t, knots[0][0], knots[n - 1][0]);
    let i = 0;
    while (i < n - 2 && knots[i + 1][0] < x) i++;
    const [[x0, a], [x1, b]] = [knots[i], knots[i + 1]], h = x1 - x0, s = (x - x0) / h;
    return (2 * s ** 3 - 3 * s * s + 1) * a + (s ** 3 - 2 * s * s + s) * h * tangent[i] + (3 * s * s - 2 * s ** 3) * b + (s ** 3 - s * s) * h * tangent[i + 1];
  };
}

/** The hands' way, in time 0 to 1. */
export function fistsOver({ climber: { eye, forward }, length, goal, half, deep, top, clear }: OverSite) {
  const across = vNorm(vCross(forward, UP));
  const near = vDot(eye, forward), side = vDot(eye, across);
  const total = lengths(goal).at(-1)!, end = (d: number) => pointsAt(goal, [d / total])[0];
  const middle = length / 2;
  const last = { right: end(HELD), left: end(total - HELD) };
  const hand = (s: 1 | -1) => {
    const goalAt = s > 0 ? last.right : last.left, f = vDot(goalAt, forward), r = vDot(goalAt, across);
    // The top is narrower than the rest: the arm that has further to go stays closer in there, and the other leads.
    const far = s * side < -0.1, over = far ? 0.1 * deep : Math.min(0.56 * deep, 0.14), beside = far ? 0.8 * half + 0.05 : 0.9 * half + 0.02;
    // From just under the picture straight up over the block's top, down past its sides, and in to the hitch.
    const ahead = through([[0, near + 0.28], [0.28, lerp(near + 0.28, over, 0.42)], [0.5, over], [0.6, over - (far ? 0.4 : 0.25) * deep], [0.72, -0.34 * deep], [0.86, lerp(-deep, f, 0.45)], [1, f]]);
    const aside = through([[0, lerp(side, 0, 0.5) + s * 0.19], [0.28, s * (0.6 * beside + 0.1)], [0.5, s * beside], [0.6, s * (half + (far ? 0.035 : 0.055))], [0.72, s * (half + (far ? 0.01 : 0.045))], [0.86, lerp(s * (half + 0.03), r, 0.5)], [1, r]]);
    const high = through([[0, eye[1] - 0.31], [0.28, top - 0.1], [0.5, top + 0.03], [0.6, 0.55 * top], [0.72, 0.06], [0.86, 0.02], [1, goalAt[1]]]);
    return (t: number): Vec3 => clear(vAdd(vAdd(vScale(forward, ahead(t)), vScale(across, aside(t))), vScale(UP, high(t))));
  };
  const [right, left] = [hand(1), hand(-1)];
  /** How far from the middle of the sling each fist has it: near it to begin with, drawn straight between them for the lift, and let out once it is over. */
  const off = (t: number) => lerp(lerp(0.34 * middle, vDist(right(t), left(t)) / 2 + 0.006, smoothstep(0, 0.24, t)), middle - HELD, smoothstep(0.5, 0.78, t));
  return (t: number): { right: Fist; left: Fist } => {
    const o = off(t), late = smoothstep(0.7, 0.95, t);
    // From one hand to the other through the fists, their ends hanging below; past the block, on round it; at the hitch as the ends lie there.
    const past = smoothstep(0.5, 0.68, t);
    const thumb = (h: "right" | "left") => {
      const inward = vScale(across, h === "right" ? -1 : 1);
      const up = vNorm(vAdd(vScale(UP, lerp(0.5, 1, past)), vScale(inward, lerp(1, 0.35, past))));
      return vNorm(vLerp(up, h === "right" ? vAdd(vScale(inward, 0.85), vScale(UP, 0.15)) : UP, late));
    };
    const way = (h: "right" | "left") => {
      const inward = vScale(across, h === "right" ? -1 : 1);
      const d = h === "right" ? HELD : total - HELD, on = vNorm(vSub(end(d + (h === "right" ? 0.02 : -0.02)), end(d)));
      const from = vNorm(vAdd(vScale(UP, 0.45), vLerp(inward, vAdd(forward, vScale(inward, 0.3)), past)));
      return vNorm(vLerp(from, on, late));
    };
    return { right: { at: right(t), held: middle - o, way: way("right"), thumb: thumb("right") }, left: { at: left(t), held: middle + o, way: way("left"), thumb: thumb("left") } };
  };
}

/** At what moment of the movement the hands are at a share of the time: evenly all the way, but for setting off and coming to rest; quicker once the sling is down, where they only reach across. */
export function paced(fists: (t: number) => { right: Pick<Fist, "at">; left: Pick<Fist, "at"> }): (t: number) => number {
  const n = 600, gone = [0];
  let steps: number[] = [];
  const end = fists(1), low = Math.min(end.right.at[1], end.left.at[1]);
  /** Whether the sling is down: past the block, and a hand no more than its own breadth above where it ends. */
  const down = (t: number, { right, left }: ReturnType<typeof fists>) => smoothstep(0.55, 0.65, t) * (1 - smoothstep(0.05, 0.1, Math.min(right.at[1], left.at[1]) - low));
  for (let i = 1, a = fists(0); i <= n; i++) {
    const b = fists(i / n);
    steps.push(Math.max(vDist(a.right.at, b.right.at), vDist(a.left.at, b.left.at), 1e-6) / lerp(1, REACH, down(i / n, b)));
    a = b;
  }
  // As slow for all of a stretch as the quickest of it needs, and no lurch from one to the next.
  const about = (i: number, r: number) => steps.slice(Math.max(0, i - r), i + r + 1);
  steps = steps.map((_, i) => Math.max(...about(i, 1)));
  for (let turn = 0; turn < 2; turn++) steps = steps.map((_, i) => about(i, 2).reduce((x, y) => x + y, 0) / about(i, 2).length);
  for (const s of steps) gone.push(gone[gone.length - 1] + s);
  // Speeding up evenly over the first of it, and slowing down so over the last.
  const eased = (t: number) => (t < REST ? t * t / (2 * REST) : t > 1 - REST ? 1 - REST - (1 - t) ** 2 / (2 * REST) : t - REST / 2) / (1 - REST);
  return (t) => {
    const x = eased(clamp(t)) * gone[n];
    let [lo, hi] = [0, n];
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (gone[m] <= x) lo = m;
      else hi = m;
    }
    return (lo + clamp((x - gone[lo]) / (gone[hi] - gone[lo]))) / n;
  };
}
/** The share of the way it speeds up over, and slows down over. */
export const REST = 0.045;
const REACH = 1.5;

/** Without the shiver of a chain settling: each moment as the ones about it have it. */
function steadied(keys: Vec3[][]): Vec3[][] {
  for (let turn = 0; turn < CALM; turn++) keys = keys.map((q, k) => (k && k < keys.length - 1 ? q.map((x, i) => vLerp(x, vLerp(keys[k - 1][i], keys[k + 1][i], 0.5), 0.5)) : q));
  return keys;
}
const CALM = 40;

/** The sling all the way through. */
export function slingOver(site: OverSite): (t: number) => Over {
  const { length, clear, ground, goal } = site, step = length / (NODES - 1);
  const fists = fistsOver(site);
  let p: Vec3[], was: Vec3[];
  const pin = (q: Vec3[], held: number, at: Vec3, firm: number) => {
    const x = clamp(held / step, 0, NODES - 1 - 1e-6), i = Math.floor(x), f = x - i;
    const miss = vSub(at, vLerp(q[i], q[i + 1], f)), w = (1 - f) ** 2 + f ** 2;
    q[i] = vAdd(q[i], vScale(miss, (firm * (1 - f)) / w));
    q[i + 1] = vAdd(q[i + 1], vScale(miss, (firm * f) / w));
  };
  const hold = (q: Vec3[], t: number) => {
    const { right, left } = fists(t);
    // Thumb side to the rock: towards the middle of the sling.
    for (const [f, s] of [[right, 1], [left, -1]] as const) for (const k of [-1, 1]) pin(q, f.held + s * k * FIST, vAdd(f.at, vScale(f.way, k * FIST)), 1);
  };
  const free = (q: Vec3): Vec3 => {
    const r = clear(q), g = ground(r) + 0.006;
    return r[1] < g ? [r[0], g, r[2]] : r;
  };
  /** Every bit of it as long as it is, from one end or from the other. */
  const links = (turn: number) => {
    const link = (i: number) => {
      const d = vSub(p[i + 1], p[i]), l = vLen(d) || 1e-9, e = vScale(d, (0.5 * (l - step)) / l);
      p[i] = vAdd(p[i], e);
      p[i + 1] = vSub(p[i + 1], e);
    };
    if (turn % 2) for (let i = NODES - 2; i >= 0; i--) link(i);
    else for (let i = 0; i < NODES - 1; i++) link(i);
  };
  const relax = (t: number) => {
    const before = p;
    // Heavily damped: it follows the hands and falls, and never swings on.
    p = p.map((q, i) => {
      const v = vScale(vSub(q, was[i]), 0.8), l = vLen(v);
      return vAdd(vAdd(q, l > 0.012 ? vScale(v, 0.012 / l) : v), [0, -0.0004, 0]);
    });
    was = before;
    for (let k = 0; k < TURNS; k++) {
      // It cannot stretch: reaching for more than there is, a hand is held back by it.
      if (k < TURNS - 8) hold(p, t);
      links(k);
      // Tape turns no tighter than this.
      for (let i = 0; i < NODES - 2; i++) {
        const d = vSub(p[i + 2], p[i]), l = vLen(d) || 1e-9, short = 1.75 * step - l;
        if (short <= 0) continue;
        const e = vScale(d, (0.25 * short) / l);
        p[i] = vSub(p[i], e);
        p[i + 2] = vAdd(p[i + 2], e);
      }
      if (k % 4 === 3) p = p.map(free);
    }
  };
  let keys: Vec3[][] | undefined;
  const work = () => {
    const { right, left } = fists(0), out: Vec3[][] = [];
    p = Array.from({ length: NODES }, (_, i): Vec3 => {
      const d = i * step, [a, b] = [right.held, left.held];
      return d < a ? vAdd(right.at, [0, d - a, 0]) : d > b ? vAdd(left.at, [0, b - d, 0]) : vAdd(vLerp(right.at, left.at, (d - a) / (b - a)), [0, -0.8 * Math.min(d - a, b - d), 0]);
    }).map(free);
    was = p;
    for (let i = 0; i < 300; i++) relax(0);
    for (let k = 0; k <= KEYS; k++) {
      for (let i = 1; k && i <= STEPS; i++) relax((k - 1 + i / STEPS) / KEYS);
      out.push(p);
    }
    // It comes to lie as it will be tied. Halfway from one shape to the other it would be shorter than it is: back to its length.
    return steadied(out).map((q, k) => {
      const t = k / KEYS, done = smoothstep(0.82, 1, t), full = smoothstep(0.82, 0.93, t) * (1 - smoothstep(0.97, 1, t));
      const blended = q.map((x, i) => free(vLerp(x, goal[i], done)));
      if (!full) return blended;
      p = [...blended];
      for (let i = 0; i < 80; i++) links(i);
      return p.map((x, i) => free(vLerp(blended[i], x, full)));
    });
  };
  /** The sling at a moment of the movement, and the fists where they have it: a hand goes no further than the sling lets it. */
  const moment = (t: number): Omit<Over, "way"> => {
    keys ??= work();
    const x = clamp(t) * KEYS, k = Math.min(KEYS - 1, Math.floor(x));
    const points = keys[k].map((q, i) => vLerp(q, keys![k + 1][i], x - k));
    const { right, left } = fists(t), [r, l] = pointsAt(points, [right.held / length, left.held / length]);
    return { points, right: { ...right, at: r }, left: { ...left, at: l } };
  };
  let pace: ReturnType<typeof paced> | undefined;
  return (share) => {
    pace ??= paced(moment);
    const t = pace(share);
    return { ...moment(t), way: t };
  };
}

/** Which way the sling's width goes at each point: up where it runs level, flat on what it lies on, and turning as little as may be between. `into`: towards the inside of its loop, from above. */
export function widthsOf(points: readonly Vec3[], into: Vec3, normal: (p: Vec3) => { out: Vec3; near: number }): Vec3[] {
  const n = points.length, m = n >> 1, out: Vec3[] = new Array(n);
  const along = (i: number) => vNorm(vSub(points[Math.min(n - 1, i + 1)], points[Math.max(0, i - 1)]));
  const square = (v: Vec3, d: Vec3) => vSub(v, vScale(d, vDot(v, d)));
  const set = (i: number, from: Vec3) => {
    const d = along(i), { out: off, near } = normal(points[i]);
    let want = square(vAdd(UP, vScale(into, 0.6)), d);
    const flat = vCross(d, off), s = vDot(flat, want) < 0 ? -1 : 1;
    want = vAdd(vScale(want, 0.25 * (1 - near)), vScale(flat, s * near));
    out[i] = vNorm(vAdd(vScale(vNorm(square(from, d)), 1), want));
  };
  set(m, vAdd(UP, into));
  for (let i = m + 1; i < n; i++) set(i, out[i - 1]);
  for (let i = m - 1; i >= 0; i--) set(i, out[i + 1]);
  return out;
}
