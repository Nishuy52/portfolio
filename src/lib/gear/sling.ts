/**
 * Soft goods as closed centreline curves of fixed length, for the tube sweep.
 *
 * LENGTHS follow the way slings are sold and the way the anchor engine counts
 * them: a "60 cm sling" is a sewn loop 60 cm long laid flat, so its
 * circumference is 1.2 m. A cordelette's length is the untied cord.
 *
 * Every builder holds the circumference constant by solving for the free
 * dimension (how far the low point drops, how long a loose loop hangs), so
 * slings never stretch as they move.
 */

import { bisect, clamp, lerp, vAdd, vCross, vDist, vNorm, vScale, vSub } from "./math";
import { polylineLength, type TubeSection } from "./tube";
import type { Vec3 } from "./types";

/** Flat webbing: `a` is the half-width, `b` the half-thickness. */
export const WEBBING = {
  /** Dyneema sling, 10 × 2.4 mm. */
  dyneema: { a: 0.005, b: 0.0012, power: 5 },
  /** Quickdraw dogbone, 18 × 3.2 mm. */
  dogbone: { a: 0.009, b: 0.0016, power: 6 },
  /** Cam sling, 12 × 2.2 mm. */
  camSling: { a: 0.006, b: 0.0011, power: 5 },
} as const satisfies Record<string, TubeSection>;

/** 7 mm accessory cord. */
export const CORDELETTE_RADIUS = 0.0035;

export const SLING_LENGTHS = [0.6, 1.2] as const;

const arc = (cx: number, cy: number, r: number, from: number, to: number, n: number): [number, number][] =>
  Array.from({ length: n }, (_, i) => {
    const a = from + ((to - from) * i) / (n - 1);
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });

const segment = (a: readonly [number, number], b: readonly [number, number], n: number): [number, number][] =>
  Array.from({ length: n }, (_, i) => {
    const t = (i + 1) / (n + 1);
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
  });

/** Length of a belt round two circles `d` apart. */
function beltLength(r1: number, r2: number, d: number): number {
  const s = clamp((r1 - r2) / d, -1, 1);
  return 2 * Math.sqrt(Math.max(0, d * d - (r1 - r2) ** 2)) + r1 * (Math.PI + 2 * Math.asin(s)) + r2 * (Math.PI - 2 * Math.asin(s));
}

/**
 * A taut loop of circumference `length` round an upper circle (radius r1,
 * centred on the origin) and a lower one (r2) at (0, −drop). Points lie in a
 * plane, x across and y up. The drop follows from the length.
 */
export function beltLoop(length: number, r1: number, r2: number): { points: [number, number][]; drop: number } {
  const drop = bisect((d) => beltLength(r1, r2, d) - length, Math.abs(r1 - r2) + 1e-5, length / 2);
  const s = Math.asin(clamp((r1 - r2) / drop, -1, 1));
  // The belt leaves each circle at angle ∓s from the waist: below it on the bigger one.
  const top = arc(0, 0, r1, -s, Math.PI + s, 28);
  const bottom = arc(0, -drop, r2, Math.PI + s, 2 * Math.PI - s, 14);
  return {
    points: [...top, ...segment(top[27], bottom[0], 14), ...bottom, ...segment(bottom[13], top[0], 14)],
    drop,
  };
}

/**
 * A sewn draw-style sling: a loop round an upper and a lower rod (both along
 * X) with its two sides stitched together in between. In the YZ plane, upper
 * rod at the origin, lower rod at (0, −drop, 0).
 */
export function stitchedLoop(drop: number, r1: number, r2: number, halfThickness: number, taper = 0.016): Vec3[] {
  const g = halfThickness * 1.02;
  const side = (s: 1 | -1): [number, number][] => [
    [s * r1, 0],
    [s * lerp(r1, g, 0.35), -taper * 0.45],
    [s * g, -taper],
    ...segment([s * g, -taper], [s * g, -drop + taper], 10),
    [s * g, -drop + taper],
    [s * lerp(r2, g, 0.35), -drop + taper * 0.45],
    [s * r2, -drop],
  ];
  const right = side(1).slice(1, -1).reverse();
  const left = side(-1).slice(1, -1);
  return [...arc(0, 0, r1, 0, Math.PI, 14), ...left, ...arc(0, -drop, r2, Math.PI, 2 * Math.PI, 14), ...right].map(([z, y]): Vec3 => [0, y, z]);
}

/** Alpine draw: a 60 cm sling between two carabiners, tripled or extended. */
export const ALPINE_SLING = 0.6;

export interface AlpineSlingPose {
  /** Distance between the two rods the sling runs round. */
  span: number;
  /** 1 while the two spare loops are still clipped round the lower rod, 0 once they hang free. */
  hooked: number;
  /** Sideways offset of the spare loops' bottoms while they are slipped out of the gate. */
  sideways: number;
  /** Wrap radius (rod plus half the webbing). */
  radius: number;
}

/** Rod-to-rod span of the sling tripled, and fully extended. */
export function alpineSpans(radius: number): { tripled: number; extended: number } {
  const C = ALPINE_SLING * 2;
  const wrap = 2 * Math.PI * radius;
  return { tripled: (C - 3 * wrap) / 6, extended: (C - wrap) / 2 };
}

/**
 * The sling of an alpine draw, YZ plane mostly, upper rod at the origin and
 * lower rod at (0, −span, 0), both along X.
 *
 * Tripled, the strand goes round the pair three times. The spare loops pass
 * over the upper rod in alternate directions (that is what passing one
 * carabiner through the other does), so when they are dropped from the lower
 * carabiner they hang as two plain loops and pull straight through the upper
 * one as the draw is extended, leaving one clean loop.
 *
 * As the span grows from tripled to extended the two loose loops shorten to
 * nothing: 2·span + 4·(loop length) stays constant.
 */
export function alpineSlingPath(pose: AlpineSlingPose): Vec3[] {
  const r = pose.radius;
  const target = ALPINE_SLING * 2;
  const build = (m: number) => alpinePoints(pose, m);
  // m: strand from the top of the upper rod down to the fold of a spare loop.
  const quarter = (Math.PI * r) / 2;
  const m = bisect((x) => polylineLength(build(x), true) - target, quarter * 0.02, target / 4 + quarter);
  return build(m);
}

function alpinePoints({ span, hooked, sideways, radius: r }: AlpineSlingPose, m: number): Vec3[] {
  const { tripled, extended } = alpineSpans(r);
  const quarter = (Math.PI * r) / 2;
  const h = clamp(hooked);
  // The three passes lie side by side while tripled and gather to one.
  const wide = 0.0062 * clamp(1 - (span - tripled) / (extended - tripled));
  /** Strand over the upper rod: arc length s from the top, front (+z) negative. */
  const over = (s: number): [number, number] => {
    if (Math.abs(s) <= quarter) {
      const a = s / r;
      return [-Math.sin(a) * r, Math.cos(a) * r];
    }
    return [-Math.sign(s) * r, -(Math.abs(s) - quarter)];
  };
  const out: Vec3[] = [];
  const N = 16;
  const run = (from: number, to: number, x0: number, x1: number, skew: (t: number) => { x: number; z: number }) => {
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const [z, y] = over(lerp(from, to, t));
      const k = skew(t);
      out.push([lerp(x0, x1, t) + k.x, y, z + k.z]);
    }
  };
  const flat = () => ({ x: 0, z: 0 });
  const bottom = quarter + span;
  /**
   * End of a spare loop on side `side` (-1 back, +1 front) at strand depth m:
   * a small free bend, or a full wrap round the lower rod while hooked.
   * Returns how far the returning strand is offset in z.
   */
  const fold = (side: 1 | -1, x0: number, x1: number) => {
    if (m <= quarter) return 0; // run out on to the upper rod: it simply doubles back
    const rf = Math.min(lerp(0.0034, r, h), m - quarter);
    for (let i = 1; i < 10; i++) {
      const a = (Math.PI * i) / 10;
      out.push([lerp(x0, x1, i / 10) + sideways, quarter - m - rf * Math.sin(a), side * (r - rf + rf * Math.cos(a))]);
    }
    return -side * 2 * rf;
  };
  /** A leg of a spare loop between the rod and the fold, bending towards the fold's offset. */
  const leg = (from: number, to: number, x: number, dz: number) => {
    const out01 = Math.abs(to) > Math.abs(from);
    run(from, to, x, x, (t) => {
      const k = out01 ? t : 1 - t;
      return { x: sideways * k * k, z: dz * k };
    });
  };
  const q = Math.min(quarter, m);
  run(-bottom, -quarter, -wide, -wide, flat);
  run(-quarter, q, -wide, -wide, flat);
  if (m > quarter) leg(q, m, -wide, 0);
  const back = fold(-1, -wide, 0);
  if (m > quarter) leg(m, q, 0, back);
  run(q, -q, 0, 0, flat);
  if (m > quarter) leg(-q, -m, 0, 0);
  const front = fold(1, 0, wide);
  if (m > quarter) leg(-m, -q, wide, front);
  run(-q, quarter, wide, wide, flat);
  run(quarter, bottom, wide, wide, flat);
  // Round under the lower rod and back to the start.
  for (let i = 1; i < 12; i++) {
    const a = Math.PI + (Math.PI * i) / 12;
    out.push([lerp(wide, -wide, i / 12), -span + r * Math.sin(a), r * Math.cos(a)]);
  }
  return out;
}

/** A loop of cord or sling hung over a rod along X at the origin, circumference `length`, open at the bottom. In the YZ plane turned to face +Z. */
export function hangingLoop(length: number, topRadius: number, belly = 0.05): Vec3[] {
  const shape = (drop: number): Vec3[] => {
    const pts: Vec3[] = [];
    const n = 72;
    for (let i = 0; i < n; i++) {
      const u = (i / n) * Math.PI * 2;
      // Teardrop: narrow over the rod, widest low down.
      const down = (1 - Math.cos(u)) / 2;
      const half = (topRadius * 1.6 + belly * Math.pow(down, 1.1)) * Math.sin(u);
      pts.push([half, topRadius - drop * down, 0]);
    }
    return pts;
  };
  const drop = bisect((d) => polylineLength(shape(d), true) - length, 0.01, length / 2);
  return shape(drop);
}

/**
 * Cordelette (or long sling) round several pieces and gathered to one low
 * point: pin → gather → pin …, closed. The gather point hangs from the pins'
 * centroid along `pull`; how far is solved from the loop length.
 */
export function gatheredLoop(length: number, pins: readonly Vec3[], pull: Vec3 = [0, -1, 0], pinRadius = 0.006): { points: Vec3[]; gather: Vec3 } {
  const dir = vNorm(pull);
  const centroid = vScale(pins.reduce(vAdd), 1 / pins.length);
  const build = (d: number) => {
    const g = vAdd(centroid, vScale(dir, d));
    const pts: Vec3[] = [];
    const spread = 0.004;
    pins.forEach((p, i) => {
      const arm = vSub(g, p);
      const axis = vNorm(arm);
      // Across the arm, in the plane facing the climber.
      const across = vNorm(vCross(axis, [0, 0, 1]));
      const off = (i - (pins.length - 1) / 2) * spread * 2;
      const at = (along: number, side: number): Vec3 => vAdd(vAdd(p, vScale(axis, along)), vScale(across, side));
      const reach = vDist(p, g);
      const gx = (s: number): Vec3 => vAdd(g, [off + s * spread * 0.5, 0, 0]);
      const leg = (s: 1 | -1) =>
        Array.from({ length: 12 }, (_, k): Vec3 => {
          const t = k / 11;
          const a = at(lerp(0.004, reach, t), s * pinRadius);
          const b = gx(s);
          const m = t * t;
          return [lerp(a[0], b[0], m), lerp(a[1], b[1], m), lerp(a[2], b[2], m)];
        });
      pts.push(...leg(-1).reverse());
      for (let k = 1; k < 8; k++) {
        const a = (Math.PI * k) / 8;
        pts.push(at(-Math.sin(a) * pinRadius + 0.004 * (1 - Math.sin(a)), -Math.cos(a) * pinRadius));
      }
      pts.push(...leg(1));
      // The bight that hangs below the knot: the master point.
      const next = off + spread * 2;
      const wrap = i === pins.length - 1 ? -((pins.length - 1) / 2) * spread * 2 : next;
      for (let k = 1; k < 10; k++) {
        const a = (Math.PI * k) / 10;
        const x = lerp(off + spread * 0.5, wrap - spread * 0.5, k / 10);
        pts.push(vAdd(vAdd(g, vScale(dir, 0.085 * Math.sin(a))), [x + 0.02 * Math.sin(2 * a), 0, 0.001 * i]));
      }
    });
    return { points: pts, gather: g };
  };
  const d = bisect((x) => polylineLength(build(x).points, true) - length, 0.02, length);
  return build(d);
}

/** A coil of `turns` round an axis from `from` to `to`: barrel knots and the wraps of an overhand on a bight. */
export function coilPath(from: Vec3, to: Vec3, radius: number, turns: number): Vec3[] {
  const axis = vNorm(vSub(to, from));
  const helper: Vec3 = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = vNorm(vCross(axis, helper));
  const v = vCross(axis, u);
  const n = Math.round(turns * 18);
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const a = t * turns * Math.PI * 2;
    const p = vAdd(from, vScale(vSub(to, from), t));
    return vAdd(p, vAdd(vScale(u, radius * Math.cos(a)), vScale(v, radius * Math.sin(a))));
  });
}
