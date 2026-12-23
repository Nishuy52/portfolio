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

import { bisect, clamp, lerp, smoothstep, vAdd, vCross, vDist, vNorm, vScale, vSub } from "./math";
import { polylineLength, type TubeSection } from "./tube";
import type { Vec3 } from "./types";

/** Flat webbing: `a` is the half-width, `b` the half-thickness. */
export const WEBBING = {
  /** Dyneema sling, 10 × 2.4 mm. */
  dyneema: { a: 0.005, b: 0.0012, power: 5 },
  /** Alpine draw sling: narrow 8 mm tape, drawn at the 6.8 × 2.2 mm it rounds to under load. */
  alpine: { a: 0.0034, b: 0.0011, power: 4 },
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
  /** Distance between the two bars the sling runs round. */
  span: number;
  /** 1 while the two spare loops are still round the lower carabiner's bar, 0 once they hang free. */
  hooked: number;
  /** Sideways offset (towards the gates) of the spare loops' bottoms while they are slipped out. */
  sideways: number;
  /**
   * Bearing radius of the bar for webbing centred `x` along it: half the bar,
   * plus how far its curve lifts a flat strip, plus half the webbing.
   */
  wrap: (x: number) => number;
}

/** Room each pass takes: along the bar, and through the thickness. */
const LANE = WEBBING.alpine.a * 2 + 0.0002;
const PLY = WEBBING.alpine.b * 2 + 0.0008;

/**
 * The sling of an alpine draw: upper bar at the origin, lower bar at
 * (0, −span, 0), both along X, gates towards +X.
 *
 * TOPOLOGY. Passing one carabiner through the other makes the strand go over
 * the upper bar three times in alternate directions. So when the two spare
 * loops are let out of the lower carabiner they are plain bights that pull
 * straight through, and one clean loop is left. With the front towards +Z:
 *
 *   s1 up the front · over · s2 down the back · loop 1 · s3 to the back
 *   · over · s4 down the front · loop 2 · s5 to the front · over
 *   · s6 down the back · round the lower bar.
 *
 * Clipped, s3 and s5 start on the opposite side to where they finish and
 * cross the middle between the others. Each pass has its own lane along each
 * bar, in an order that lets every strand run without meeting another, and
 * the pass that stays in the lower carabiner is the one furthest from the gate.
 *
 * EXTENDING. 2·span + 4·(loop length) is constant. As the loops shorten to
 * nothing they fold over the bar as plies and the lanes close to the middle.
 */
export function alpineSlingPath(pose: AlpineSlingPose): Vec3[] {
  const target = ALPINE_SLING * 2;
  return alpinePoints(pose, bisect((m) => polylineLength(alpinePoints(pose, m), true) - target, 0, target / 3));
}

/** Bar-to-bar span of the sling tripled, and fully extended. */
export function alpineSpans(wrap: (x: number) => number): { tripled: number; extended: number } {
  const target = ALPINE_SLING * 2;
  const solve = (loops: boolean, hi: number) =>
    bisect((span) => polylineLength(alpinePoints({ span, hooked: loops ? 1 : 0, sideways: 0, wrap }, loops ? span + (Math.PI / 2) * wrap(0) : 0), true) - target, 0.1, hi);
  return { tripled: solve(true, 0.3), extended: solve(false, 0.62) };
}

/** `m` is the length of a spare loop, from the top of the upper bar to its fold. */
function alpinePoints({ span, hooked, sideways, wrap: bearing }: AlpineSlingPose, m: number): Vec3[] {
  // Asked for at every point, but only ever in three lanes.
  const known = new Map<number, number>();
  const wrap = (x: number) => {
    let r = known.get(x);
    if (r === undefined) known.set(x, (r = bearing(x)));
    return r;
  };
  const h = clamp(hooked);
  const apart = smoothstep(0.012, 0.026, m); // lanes open
  const short = 1 - smoothstep(0.03, 0.055, m); // loops stack as plies
  const gone = clamp(m / 0.003);
  const plies = PLY * short * gone;
  const quarter = (Math.PI / 2) * wrap(0);
  const down = Math.max(0, m - quarter);
  // Pulled aside, the strands slant, and need more room along the bar.
  const lane = LANE * apart * (down > 0.02 ? Math.hypot(1, sideways / down) : 1);
  const [mid, gate, far] = [0, lane, -lane];
  const out: Vec3[] = [];
  /** Side +1 front, −1 back; `u` strand length from the top of the bar; `rho` distance out from the bar's centre. */
  const put = (side: number, u: number, x: number, rho: number) => {
    if (u >= quarter) return out.push([x, quarter - u, side * rho]);
    const a = u / wrap(0);
    return out.push([x, Math.cos(a) * rho, side * Math.sin(a) * rho]);
  };
  /** Strand from u0 to u1 on one side; x and rho as functions of u. */
  const run = (side: number, u0: number, u1: number, x: (u: number) => number, rho: (u: number) => number) => {
    if (Math.abs(u1 - u0) < 1e-6) return;
    const n = Math.max(3, Math.ceil(Math.abs(u1 - u0) / 0.005));
    for (let i = 0; i < n; i++) {
      const u = lerp(u0, u1, i / n);
      put(side, u, x(u), rho(u));
    }
  };
  /** Sideways shift of a spare loop, straight from just below the bar to its bottom. The gate-side one leads. */
  const slip = (u: number) => sideways * clamp((u - quarter - 0.014) / Math.max(0.001, down - 0.014));
  const lead = (u: number) => slip(u) * (1 + 0.25 * (sideways > 0 ? Math.pow(slip(u) / sideways, 6) : 0));
  // Loop 1 comes off before loop 2.
  const h1 = clamp(2 * h - 1), h2 = clamp(2 * h);
  /** 0 at the bottom (the fold, or the lower bar while hooked), 1 at the upper bar. */
  const rise = (u: number, k: number) => {
    const foot = lerp(m, Math.min(m, quarter + span), k) - quarter;
    return foot > 0.001 ? clamp((foot - (u - quarter)) / foot) : 1;
  };
  const bend = lerp(0.0052, PLY, short) * gone;
  // Clipped, s5 crosses behind s3 before the two swap sides, and s3 moves over after.
  const shift1 = (u: number) => smoothstep(lerp(0.38 * h2, 0.5, h1), lerp(lerp(0.42, 0.55, h2), 0.8, h1), rise(u, h1));
  const shift2 = (u: number) => smoothstep(0.2 * h2, lerp(0.42, 0.38, h2), rise(u, h2));
  /** Fold at the bottom of a spare loop, from rho a to rho b on `side`. */
  const fold = (side: number, x: number, a: number, b: number) => {
    const r = Math.abs(a - b) / 2, c = (a + b) / 2;
    for (let i = 0; i < 12; i++) {
      const t = (Math.PI * i) / 12;
      const rho = c + ((a - b) / 2) * Math.cos(t);
      if (down > 0) out.push([x, quarter - m - r * Math.sin(t), side * rho]);
      else {
        // On the bar: the fold lies along it, bulging the way the strand was going.
        const q = m / wrap(0);
        const along = r * Math.sin(t);
        out.push([x, Math.cos(q) * rho - Math.sin(q) * along, side * (Math.sin(q) * rho + Math.cos(q) * along)]);
      }
    }
  };

  const bottom = quarter + span;
  const low = wrap(far);
  // s1 lies over the folded plies near the bar, then drops back to its own line.
  const s1x = (u: number) => lerp(mid, far, smoothstep(0.6, 0.95, (u - quarter) / span));
  const fall = (u: number) => clamp((u - quarter) / 0.02); // 0 on the bar, 1 clear of it
  // As plies, every layer clears the widest lane's lift.
  const base = (x: number) => lerp(wrap(x), Math.max(low, wrap(gate)), short);
  const over1 = base(mid) + 2 * plies;
  const s1rho = (u: number) => {
    const stacked = 1 - smoothstep(m + 0.006, m + 0.03, u);
    return lerp(lerp(wrap(mid), over1, stacked), low + 2 * plies * stacked, fall(u));
  };
  run(1, bottom, 0, s1x, s1rho);
  // Free, the outer strand of loop 1 stands off so that its return can pass inside it.
  const s2rho = (u: number) => over1 + Math.max(0, low - wrap(mid)) * (1 - short) * fall(u) * lerp(1, clamp((quarter + span - u) / 0.02), h1);
  run(-1, 0, m, (u) => mid + slip(u), s2rho);
  if (m > 1e-5) {
    const a = s2rho(m), a1 = lerp(a - bend, -wrap(mid), h1);
    fold(-1, mid + slip(m), a, a1);
    const b = base(gate) + plies;
    run(-1, m, 0, (u) => lerp(mid, gate, shift1(u)) + slip(u), (u) => lerp(a1, b, rise(u, h1)));
    run(1, 0, m, (u) => gate + lead(u), () => b);
    const b1 = lerp(b - bend, -wrap(gate), h2);
    fold(1, gate + lead(m), b, b1);
    // Free, s5 drops in close below the bar, inside s1, which it crosses when pulled aside.
    const s5rho = (u: number) => lerp(lerp(b1, wrap(far), rise(u, h2)), lerp(wrap(far), b1, fall(u)), (1 - h2) * (1 - short));
    run(1, m, 0, (u) => lerp(gate, far, shift2(u)) + lead(u), s5rho);
  }
  run(-1, 0, bottom, () => far, () => low);
  for (let i = 0; i < 12; i++) {
    const t = (Math.PI * i) / 12;
    out.push([far, -span - low * Math.sin(t), -low * Math.cos(t)]);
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

export interface SewnOverlap {
  /** The end sewn down on top of the sling: centreline and width. */
  ply: Vec3[];
  across: Vec3[];
  /** Short rows of stitching across it. */
  rows: [Vec3, Vec3][];
}

/** The overlap that closes a sewn sling, `at` metres along a closed centreline, on the side facing away from the loop's middle. */
export function sewnOverlap(points: readonly Vec3[], across: readonly Vec3[], at: number, length = 0.056): SewnOverlap {
  const s = [0];
  for (let i = 1; i < points.length; i++) s.push(s[i - 1] + vDist(points[i - 1], points[i]));
  const middle = vScale(points.reduce((m, p) => vAdd(m, p)), 1 / points.length);
  const { a, b } = WEBBING.dyneema;
  let k = 1;
  const spot = (d: number) => {
    while (k > 1 && s[k - 1] > d) k--;
    while (k < points.length - 1 && s[k] < d) k++;
    const t = clamp((d - s[k - 1]) / (s[k] - s[k - 1] || 1));
    const mid = (u: Vec3, v: Vec3): Vec3 => [lerp(u[0], v[0], t), lerp(u[1], v[1], t), lerp(u[2], v[2], t)];
    const p = mid(points[k - 1], points[k]), w = vNorm(mid(across[k - 1], across[k]));
    const n = vNorm(vCross(w, vSub(points[k], points[k - 1])));
    const away = vSub(p, middle);
    return { p, w, n: n[0] * away[0] + n[1] * away[1] + n[2] * away[2] < 0 ? vScale(n, -1) : n };
  };
  const along = Array.from({ length: 21 }, (_, i) => spot(at + length * (i / 20 - 0.5)));
  // Three rows near each end.
  const rows = [-1, 1].flatMap((end) =>
    [0.4, 0.29, 0.18].map((q) => {
      const { p, w, n } = spot(at + end * q * length);
      return [-0.72, 0.72].map((x) => vAdd(vAdd(p, vScale(n, 3 * b + 0.0002)), vScale(w, x * a))) as [Vec3, Vec3];
    }),
  );
  return { ply: along.map(({ p, n }) => vAdd(p, vScale(n, 2 * b))), across: along.map(({ w }) => w), rows };
}
