/**
 * How the soft parts behave: they hang from what holds them, swing after it
 * when it moves, bow while nothing pulls on them, and draw straight once
 * something does. Worked out ahead over a stop, so that any moment of it can
 * be asked for, in any order.
 */

import { bisect, clamp, lerp, quatAxisAngle, quatMul, quatRotate, vAdd, vCross, vDist, vSub } from "@/lib/gear/math";
import type { Quat, Vec3 } from "@/lib/gear/types";

/** A stop is taken to last this long, for what swings. */
const SECONDS = 14;
const STEPS = 2800;
const G = 9.81;

/** What moves a hanging thing, at one moment. */
export interface Drive {
  /** Where it hangs from. */
  from: Vec3;
  /** Way it is pushed off plumb, radians: along the rock, and out from it. */
  push?: readonly [number, number];
  /** 0 pulled tight, 1 with nothing on it. */
  slack: number;
}
/** How it hangs then. */
export interface Hang {
  /** Off plumb, radians: along the rock, and out from it. */
  swing: readonly [number, number];
  /** How much further its lower end is turned. */
  tip: readonly [number, number];
  slack: number;
}

/** What hangs `length` metres below what drives it, over a whole stop. `side` and `out`: along the rock, and out from it. */
export function hangs(drive: (progress: number) => Drive, { length, side, out }: { length: number; side: Vec3; out: Vec3 }): (progress: number) => Hang {
  const dt = SECONDS / STEPS;
  const at = Array.from({ length: STEPS + 1 }, (_, i) => drive(i / STEPS));
  const across = [side, out].map((w) => at.map(({ from }) => from[0] * w[0] + from[1] * w[1] + from[2] * w[2]));
  const rows = new Float64Array((STEPS + 1) * 5);
  // A damped spring to where it would rest: the whole of it, then its lower end after it.
  const w1 = Math.sqrt(G / length), w2 = 1.9 * w1, DAMPING = 0.3, STIFF = 14;
  const x = [0, 0], v = [0, 0], y = [0, 0], u = [0, 0];
  let s = at[0].slack, sv = 0;
  for (let i = 0; i <= STEPS; i++) {
    const { push = [0, 0], slack } = at[i];
    for (const k of [0, 1]) {
      const p = across[k], a = i > 0 && i < STEPS ? (p[i + 1] - 2 * p[i] + p[i - 1]) / (dt * dt) : 0;
      // What the hand does at the start and end of a move is soft.
      const pull = -Math.tanh(a / 6) * 6 / length;
      const f = w1 * w1 * (push[k] - x[k]) - 2 * DAMPING * w1 * v[k] + 0.7 * pull;
      v[k] += f * dt;
      x[k] += v[k] * dt;
      // The rock is behind it.
      if (k === 1 && x[k] < 0) [x[k], v[k]] = [0, Math.max(0, v[k])];
      const f2 = -w2 * w2 * y[k] - 2 * 1.3 * DAMPING * w2 * u[k] - 0.8 * f;
      u[k] += f2 * dt;
      y[k] += u[k] * dt;
    }
    sv += (STIFF * STIFF * (slack - s) - 2 * STIFF * sv) * dt;
    s = Math.max(0, s + sv * dt);
    rows.set([x[0], x[1], y[0], y[1], s], i * 5);
  }
  return (progress) => {
    const i = clamp(progress) * STEPS, a = Math.min(STEPS - 1, Math.floor(i)), t = i - a;
    const [p, q, r, z, sl] = [0, 1, 2, 3, 4].map((k) => lerp(rows[a * 5 + k], rows[(a + 1) * 5 + k], t));
    // At the end it has come to rest.
    const still = clamp((1 - progress) / 0.04);
    return { swing: [p * still, q * still], tip: [r * still, z * still], slack: sl };
  };
}

/** Turns what hangs plumb so that its lower end goes towards `side` and `out`. */
export const swung = ([along, away]: readonly [number, number], side: Vec3, out: Vec3): Quat => quatMul(quatAxisAngle(vCross(DOWN, out), away), quatAxisAngle(vCross(DOWN, side), along));
const DOWN: Vec3 = [0, -1, 0];

export interface Webbing {
  /** How far its lower end comes up with nothing on it. */
  give: number;
  /** For each run from end to end in turn: how far it bows, against the others, and which way: x, z. */
  bow: readonly (readonly [number, number, number])[];
  /** How far round the middle turns, radians. */
  twist: number;
}

/**
 * A sewn sling between two bars, `top` and `low` in height, with `slack` in
 * it. Its length stays: what its lower end comes up goes into its bows.
 */
export function limp(points: readonly Vec3[], top: number, low: number, { give, bow, twist }: Webbing, slack: number): { points: Vec3[]; turned: number[] } {
  if (slack <= 1e-6) return { points: [...points], turned: points.map(() => 0) };
  const n = points.length, edge = 0.003;
  const share = points.map((p) => clamp((p[1] - low - edge) / (top - low - 2 * edge)));
  // Runs, counted from the first bar it goes round.
  const first = share.findIndex((w) => w <= 0 || w >= 1);
  const run = new Int16Array(n);
  let k = -1, inside = false;
  for (let i = 0; i < n; i++) {
    const j = (first + i) % n, now = share[j] > 0 && share[j] < 1;
    if (now && !inside) k++;
    inside = now;
    run[j] = Math.max(0, k) % bow.length;
  }
  const up = give * slack;
  const turned = share.map((w) => twist * Math.min(1, slack) * Math.sin(Math.PI * w) ** 2);
  const at = (size: number) =>
    points.map((p, i): Vec3 => {
      const w = share[i], [much, bx, bz] = bow[run[i]];
      // Lowest where it is heaviest: a little under the middle.
      const b = Math.sin(Math.PI * Math.pow(w, 0.85)) ** 2 * size * much;
      const [x, y, z] = [p[0] + bx * b, p[1] + up * (1 - w), p[2] + bz * b];
      const [c, s] = [Math.cos(turned[i]), Math.sin(turned[i])];
      return [x * c + z * s, y, z * c - x * s];
    });
  const long = (q: readonly Vec3[]) => q.reduce((l, p, i) => l + vDist(p, q[(i + 1) % n]), 0);
  const whole = long(points);
  return { points: at(bisect((size) => long(at(size)) - whole, 0, 0.12, 26)), turned };
}

/** Turned by `q` about `centre`. */
export const about = (p: Vec3, centre: Vec3, q: Quat): Vec3 => vAdd(centre, quatRotate(q, vSub(p, centre)));
