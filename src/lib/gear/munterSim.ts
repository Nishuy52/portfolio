/**
 * Works out the one-handed Munter and its flip by moving a simulated rope the
 * way the hand moves it, and returns key frames. Offline only: the result is
 * kept in munterFrames.ts.
 *
 * METHOD: Climbing magazine, "Learn This: One Handed Munter and Clove
 * Hitches", step photos: clip the rope with the held side coming up the front;
 * take the strand BEHIND the carabiner palm up and flick a loop, carabiner
 * side in front of the tail; turn the loop so the knuckles face the
 * carabiner, and clip it.
 */

import { carabinerBar, carabinerFramePath, carabinerPoints } from "./carabiner";
import { DEG, clamp, easeInOut, lerp, quatAxisAngle, quatMul, quatRotate, quatSlerp, smoothstep, vAdd, vDist, vLerp, vSub } from "./math";
import { BELAY_ROPE_RADIUS, FRAME_POINTS, MUNTER_ROPE, type PackedFrame, type SimPhase } from "./munterFormat";
import { RopeSolver, type Hold } from "./ropeSolver";
import type { Quat, Vec3 } from "./types";

const R = BELAY_ROPE_RADIUS;
const SPACING = MUNTER_ROPE.spacing;
const BAR = carabinerBar("hms", "wide");
const FRAME = carabinerFramePath("hms", 44);
/** Contact is kept this far off, to allow for playback between key frames. */
const MARGIN = 0.00025;
const ROD = { path: FRAME, radius: carabinerPoints("hms").rodRadius + MARGIN };

/** Rope on the brake side of the bar when first clipped, and on the other. */
const BRAKE_SIDE = MUNTER_ROPE.top, LOAD_SIDE = 0.46;
const COUNT = Math.round((BRAKE_SIDE + LOAD_SIDE) / SPACING) + 1;
const TOP = Math.round(BRAKE_SIDE / SPACING);

/** A hand's grip: rope held over a short arc. Tangent of the rope is the frame's X, the arc bends towards its Y. */
interface Grip {
  at: Vec3;
  q: Quat;
  /** Radius of the arc. */
  bend: number;
}

function arc(g: Grip, from: number, count: number): Hold[] {
  return Array.from({ length: count }, (_, k) => {
    const a = (k * SPACING) / g.bend;
    const local: Vec3 = [g.bend * Math.sin(a), g.bend * (1 - Math.cos(a)), 0];
    return { i: from + k, at: vAdd(g.at, quatRotate(g.q, local)) };
  });
}

/** Turn that takes X to `t` and Y to `n`. */
function frame(t: Vec3, n: Vec3): Quat {
  const b: Vec3 = [t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]];
  // Columns t, n, b.
  const w = Math.sqrt(Math.max(0, 1 + t[0] + n[1] + b[2])) / 2;
  if (w > 1e-3) return [(n[2] - b[1]) / (4 * w), (b[0] - t[2]) / (4 * w), (t[1] - n[0]) / (4 * w), w];
  const x = Math.sqrt(Math.max(0, 1 + t[0] - n[1] - b[2])) / 2, y = Math.sqrt(Math.max(0, 1 - t[0] + n[1] - b[2])) / 2, z = Math.sqrt(Math.max(0, 1 - t[0] - n[1] + b[2])) / 2;
  const sy = t[1] + n[0] < 0 && x > 1e-6 ? -1 : 1, sz = t[2] + b[0] < 0 && x > 1e-6 ? -1 : 1;
  return [x, y * sy, z * sz, 0];
}

export interface SimFrame {
  phase: SimPhase;
  rope: Vec3[];
}

/** Below this only the ends hang. */
const LOW = -0.13;

const LOOP = 0.018;
/** Rope drawn through to roll the hitch over. */
const FLIP = MUNTER_ROPE.flip;
/** Where along the rope the hand takes hold for the loop. */
const GRAB = Math.round(MUNTER_ROPE.grab / SPACING);
const GRAB_COUNT = 9;

export function simulateMunter(opt: { stopAfter?: SimPhase; friction?: number } = {}): SimFrame[] {
  const { stopAfter, friction = 0.35 } = opt;
  const out: SimFrame[] = [];
  const front = BAR.half + R;
  const c = BAR.centre;

  // Rope over the hand, outside the gate.
  const over = 0.0125;
  const topAt: Vec3 = [0.066, 0.004, 0];
  const start: Vec3[] = Array.from({ length: COUNT }, (_, i) => {
    const s = (i - TOP) * SPACING;
    const half = (Math.PI / 2) * over;
    if (Math.abs(s) < half) return [topAt[0], topAt[1] - over * (1 - Math.cos(s / over)), -over * Math.sin(s / over)];
    return [topAt[0], topAt[1] - over - (Math.abs(s) - half), s < 0 ? over : -over];
  });
  const rope = new RopeSolver(start, { radius: R + MARGIN, spacing: SPACING, rod: ROD, friction });
  const last = COUNT - 1;

  let keep = 0.0065;
  // Frames are kept by how far the rope has moved, so that none is a jump from the last.
  const run = (phase: SimPhase, steps: number, input: (t: number) => Parameters<RopeSolver["step"]>[0]) => {
    for (let k = 1; k <= steps; k++) {
      rope.step(input(k / steps), 70);
      const before = out[out.length - 1].rope;
      let moved = 0;
      for (let i = 0; i < COUNT; i++) if (rope.p[i * 3 + 1] > LOW) moved = Math.max(moved, Math.hypot(rope.p[i * 3] - before[i][0], rope.p[i * 3 + 1] - before[i][1], rope.p[i * 3 + 2] - before[i][2]));
      if (moved > keep || (k === steps && (moved > keep / 4 || out[out.length - 1].phase !== phase))) out.push({ phase, rope: rope.points() });
    }
    return phase === stopAfter;
  };
  out.push({ phase: "clip", rope: rope.points() });
  const along = (keys: readonly Vec3[], t: number): Vec3 => {
    const u = clamp(t, 0, 1) * (keys.length - 1), i = Math.min(keys.length - 2, Math.floor(u));
    return vLerp(keys[i], keys[i + 1], u - i);
  };

  const G = 7e-6;
  const ends = (x0: number, z0: number, x1: number, z1: number, firm = 0.03): Hold[] => [
    { i: 0, at: [x0, rope.p[1], z0], firm },
    { i: last, at: [x1, rope.p[last * 3 + 1], z1], firm },
  ];

  // 1. In through the gate and down on to the bar.
  const down = frame([0, 0, -1], [0, -1, 0]);
  const seat: Vec3 = [c[0] + 0.002, c[1] + front + 0.0004, 0];
  const way: Vec3[] = [topAt, [0.046, 0.006, 0], [0.028, -0.004, 0], [0.014, -0.014, 0], [0.006, -0.028, 0], seat];
  const K = 3;
  const overHand = (t: number) => {
    const at = along(way, t);
    return Array.from({ length: K }, (_, k): Hold => {
      const u = ((k - (K - 1) / 2) * SPACING) / over;
      return { i: TOP + k - (K - 1) / 2, at: vAdd(at, quatRotate(down, [over * Math.sin(u), over * (1 - Math.cos(u)), 0])) };
    });
  };
  if (
    run("clip", 2600, (t) => {
      const u = easeInOut(t), x = along(way, u)[0];
      return { holds: [...overHand(u), ...ends(x, over, x, -over, 0.05)], gravity: G, bend: 0.0125, bendOnRod: 0.0098 };
    })
  )
    return out;

  // 2. Let it hang; take the strand behind. The other hand holds the front one still from here on.
  if (run("grab", 260, () => ({ holds: ends(c[0] - 0.006, front, c[0] + 0.006, -front, 0.1), gravity: G, bend: 0.0135, bendOnRod: 0.0098 }))) return out;
  const f0 = rope.points()[0];
  const still: Hold = { i: 0, at: f0 };
  const taken = rope.points().slice(GRAB, GRAB + GRAB_COUNT), g0 = taken[0];

  // 3. Palm up, flick it round into a loop.
    const hang = frame([0, -1, 0], [0, 0, -1]), flicked = frame([0, 1, 0], [-1, 0, -0.0]);
  const c1: Vec3 = [0.064, -0.04, -0.004];
  const path1: Vec3[] = [g0, [0.03, g0[1] + 0.012, g0[2] - 0.012], [0.062, -0.085, -0.016], vAdd(c1, [LOOP, 0, 0])];
  const lean = quatAxisAngle([0, 1, 0], 14 * DEG);
  if (
    run("loop", 3600, (t) => {
      const u = lerp(t, easeInOut(t), 0.6);
      const turn = easeInOut(clamp((u - 0.05) / 0.9, 0, 1));
      const ideal = arc({ at: along(path1, u), q: quatSlerp(hang, quatMul(lean, flicked), turn), bend: lerp(0.09, LOOP, turn) }, GRAB, GRAB_COUNT);
      // Closes on the rope as it hangs, and shapes it from there. The fingertips come on to the top of the loop later.
      const close = easeInOut(clamp(u / 0.3, 0, 1));
      const shaped = ideal.map((h, k): Hold => ({ i: h.i, at: vLerp(vAdd(along(path1, u), vSub(taken[k], g0)), h.at, close), firm: k < 4 ? 1 : 0.25 * easeInOut(clamp((u - 0.6) / 0.4, 0, 1)) }));
      return { holds: [still, ...shaped], gravity: G, bend: 0.0135, bendOnRod: 0.0098 };
    })
  )
    return out;

  // 4 and 5. Turn the loop so the carabiner can go through it, and clip it.
  const pose = (centre: Vec3, yaw: number, roll: number): Grip => {
    const turn = quatMul(quatAxisAngle([0, 0, 1], roll * DEG), quatAxisAngle([0, 1, 0], yaw * DEG));
    return { at: vAdd(centre, quatRotate(turn, [LOOP, 0, 0])), q: quatMul(turn, flicked), bend: LOOP };
  };
  const keys = (list: [Vec3, number, number][], t: number): Grip => {
    const u = clamp(t, 0, 1) * (list.length - 1), i = Math.min(list.length - 2, Math.floor(u)), k = u - i;
    const [a, b] = [list[i], list[i + 1]];
    return pose(vLerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k));
  };
  const turned: [Vec3, number, number] = [[0.062, -0.028, 0.002], 90, 15];
  const hand = (g: Grip) => arc(g, GRAB, GRAB_COUNT).map((h, k) => ({ ...h, firm: k < 4 || k > 6 ? 1 : 0.3 }));
  if (run("turn", 700, (t) => ({ holds: [still, ...hand(keys([[c1, 14, 0], turned], easeInOut(t)))], gravity: G, bend: 0.0135, bendOnRod: 0.0098 }))) return out;
  const inside: [Vec3, number, number][] = [turned, [[0.04, -0.0236, 0], 90, 50], [[0.029, -0.036, 0], 90, 38], [[0.012, -0.052, 0], 90, 8]];
  if (run("clipLoop", 1000, (t) => ({ holds: [still, ...hand(keys(inside, easeInOut(t)))], gravity: G, bend: 0.0125, bendOnRod: 0.0098 }))) return out;

  // 6. Let go, and draw both strands down.
  if (
    run("dress", 900, (t) => {
      const pull = lerp(0.2e-3, 1.2e-3, easeInOut(t));
      return { holds: ends(c[0] - 0.01, front, c[0] + 0.012, front), ends: [[0, -pull, 0], [0, -pull, 0]], bend: lerp(0.0135, 0.0098, t), bendOnRod: 0.0098, damping: 0.85 };
    })
  )
    return out;

  // 7. Pull the brake strand down at a steady rate, against a little weight on the other: the hitch rolls through. Then the other strand, and it rolls back.
  rope.o.friction = 0.1;
  keep = 0.009;
  const pull = (phase: SimPhase, end: 0 | 1, by: number, steps: number) => {
    const i = end ? last : 0;
    const y0 = rope.p[i * 3 + 1];
    // The strand that was slack comes tight first.
    return run(
      phase,
      steps,
      (t) => {
        const holds: Hold[] = ends(c[0] - 0.008, 0.004, c[0] + 0.01, -0.004);
        holds[end] = { i, at: [holds[end].at[0], y0 - by * lerp(t, easeInOut(t), 0.3), holds[end].at[2]], firm: 1 };
        const w: Vec3 = [0, -0.15e-3, 0], none: Vec3 = [0, 0, 0];
        return { holds, ends: end ? [w, none] : [none, w], gravity: 5e-6, bend: 0.0098, bendOnRod: 0.0098, damping: 0.85 };
      },
    );
  };
  if (pull("flip", 0, FLIP, 3000)) return out;
  if (pull("flipBack", 1, FLIP, 3000)) return out;
  // 8. The brake strand once more: over to the way it lies for taking in.
  pull("ready", 0, FLIP, 3000);
  return out;
}

/** Rope kept in a frame: down to this height at both ends. */
const TRIM = -0.25;

/**
 * The part of the rope in view. The solver's rope gives a
 * little under load; lengths are measured along its shape, and the end of the
 * load strand makes up the difference, so the length is exact.
 */
export function packFrame({ phase, rope }: SimFrame): PackedFrame {
  const s = [0];
  for (let i = 1; i < rope.length; i++) s.push(s[i - 1] + vDist(rope[i - 1], rope[i]));
  let a = 0, b = rope.length - 1;
  while (a < TOP && rope[a + 1][1] < TRIM) a++;
  while (b > TOP && rope[b - 1][1] < TRIM) b--;
  const cut = (lo: number, hi: number): number => {
    const [y0, y1] = [rope[lo][1], rope[hi][1]];
    return y0 < TRIM && y1 > TRIM ? s[lo] + ((TRIM - y0) / (y1 - y0)) * (s[hi] - s[lo]) : s[lo];
  };
  const from = cut(a, a + 1), to = cut(b, b - 1);
  // Points sit on the shape, and playback runs a smooth curve through them; the straight ends need few.
  const n = 600;
  const at = Array.from({ length: n + 1 }, (_, k) => lerp(from, to, k / n));
  let i = 1;
  const fine = at.map((d) => {
    while (i < rope.length - 1 && s[i] < d) i++;
    return vLerp(rope[i - 1], rope[i], (d - s[i - 1]) / (s[i] - s[i - 1]));
  });
  const weight = [0];
  for (let k = 1; k <= n; k++) weight.push(weight[k - 1] + lerp(0.22, 1, smoothstep(-0.13, -0.09, fine[k][1])));
  const out: Vec3[] = [];
  for (let k = 0, j = 1; k < FRAME_POINTS; k++) {
    const w = (weight[n] * k) / (FRAME_POINTS - 1);
    while (j < n && weight[j] < w) j++;
    out.push(vLerp(fine[j - 1], fine[j], (w - weight[j - 1]) / (weight[j] - weight[j - 1])));
  }
  return { phase, from, to, rope: out };
}
