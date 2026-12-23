/**
 * Carabiners: asymmetric (offset) D with a straight, bent or wire gate, and
 * a pear-shaped (HMS) screwgate locker.
 *
 * FRAME (metres). The body lies in the XY plane with its long axis on Y,
 * spine on −X and gate on +X, centred on the origin. As on a real biner the
 * gate hinges at the NARROW end and closes on the nose at the WIDE end. Here
 * the narrow end is up (+Y, sling side) and the wide end down (−Y, the rope
 * basket), so a rope-end carabiner on a draw hangs with no rotation. The
 * bolt-end carabiner is this turned half a turn about X: wide end up, gate
 * still on the same side.
 *
 * DIMENSIONS are typical, not a maker's: D 100 × 59 mm with a 24 mm gate
 * opening; HMS 114 × 77 mm, 22 mm. The gate swings inwards about its hinge.
 */

import { DEG, clamp } from "./math";
import { catmullRom } from "./tube";
import type { Vec3 } from "./types";

export type CarabinerKind = "offset-d" | "hms";
export type GateKind = "straight" | "bent" | "wire" | "screwgate";

interface Profile {
  /** Frame centreline (mm) from the hinge, over the narrow end, down the spine and round the basket to the nose. */
  frame: readonly (readonly [number, number])[];
  /** Rod half-sizes (mm). */
  inPlane: number;
  outOfPlane: number;
  gateRadius: number;
  /** Clear gap at the nose with the gate fully open (mm). */
  gateOpening: number;
}

const PROFILES: Record<CarabinerKind, Profile> = {
  "offset-d": {
    // The narrow end is nearly straight across, so webbing sits flat on it.
    frame: [
      [16.5, 23],
      [15, 31.5],
      [12.3, 38.5],
      [6.5, 43.6],
      [-3.5, 45],
      [-13.5, 43.6],
      [-20, 38],
      [-22.8, 28],
      [-23, 10],
      [-23, -8],
      [-22.5, -23],
      [-19.5, -35.5],
      [-11.5, -43.5],
      [0, -45.5],
      [11.5, -43],
      [20.5, -37.5],
      [25.2, -31],
      [25, -25],
    ],
    inPlane: 5,
    outOfPlane: 4.2,
    gateRadius: 4.1,
    gateOpening: 24,
  },
  hms: {
    frame: [
      [15.5, 30],
      [12.6, 39.5],
      [6.5, 48.5],
      [-3, 51.5],
      [-13.5, 48],
      [-20.5, 38],
      [-25, 20],
      [-29.5, -2],
      [-32.5, -20],
      [-30.5, -35],
      [-20, -46.5],
      [-4, -51.5],
      [13, -49],
      [26.5, -42],
      [33.6, -33],
      [33, -26],
    ],
    inPlane: 5.6,
    outOfPlane: 5,
    gateRadius: 4.8,
    gateOpening: 22,
  },
};

const mm = (p: readonly [number, number]): Vec3 => [p[0] / 1000, p[1] / 1000, 0];

export function carabinerFramePath(kind: CarabinerKind, samples = 90): Vec3[] {
  return catmullRom(PROFILES[kind].frame.map(mm), samples);
}

/** Rod section for the tube sweep (frame normal is Z, so `a` is out of plane). */
export function carabinerSection(kind: CarabinerKind) {
  const p = PROFILES[kind];
  return { a: p.outOfPlane / 1000, b: p.inPlane / 1000, power: 2.5 };
}

export function carabinerPoints(kind: CarabinerKind) {
  const p = PROFILES[kind];
  return {
    hinge: mm(p.frame[0]),
    nose: mm(p.frame[p.frame.length - 1]),
    gateRadius: p.gateRadius / 1000,
    rodRadius: p.inPlane / 1000,
    rodDepth: p.outOfPlane / 1000,
  };
}

/**
 * Centre of a strand of radius `radius` bearing on the inside of the frame:
 * in the wide basket (rope, hanger) or at the narrow end (sling).
 */
export function carabinerSeat(kind: CarabinerKind, end: "wide" | "narrow", radius: number): Vec3 {
  const sign = end === "wide" ? -1 : 1;
  const path = carabinerFramePath(kind);
  const tip = path.reduce((m, q) => (q[1] * sign > m[1] * sign ? q : m));
  return [tip[0], tip[1] - sign * (PROFILES[kind].inPlane / 1000 + radius), 0];
}

/** The bar at one end, as webbing or rope lying over it sees it. */
export interface Bar {
  /** Middle of the bar (centre of the rod at the tip of that end), carabiner frame. */
  centre: Vec3;
  /** Half-size of the rod towards the inside of the carabiner, and across it (Z). */
  half: number;
  depth: number;
  /**
   * How much a flat strip of half-width `a`, centred `x` along the bar from its
   * middle, stands off beyond `half` because the bar curves up round it.
   */
  rise: (x: number, a: number) => number;
}

const bars = new Map<string, Bar>();

export function carabinerBar(kind: CarabinerKind, end: "wide" | "narrow"): Bar {
  const key = `${kind}|${end}`;
  const hit = bars.get(key);
  if (hit) return hit;
  const sign = end === "wide" ? -1 : 1;
  const p = PROFILES[kind];
  const path = carabinerFramePath(kind, 400);
  const at = path.reduce((m, q, i) => (q[1] * sign > path[m][1] * sign ? i : m), 0);
  const centre = path[at];
  const half = p.inPlane / 1000;
  // The inside face, as (along the bar, height towards the inside).
  const inside = path
    .map((q, i): [number, number] => {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      // Left of the direction of travel is the inside (the path runs anticlockwise).
      const nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
      return [q[0] + nx * half - centre[0], (centre[1] - (q[1] + ny * half)) * sign - half];
    })
    .filter(([, h]) => h < 0.012);
  const bar: Bar = {
    centre,
    half,
    depth: p.outOfPlane / 1000,
    rise: (x, a) => inside.reduce((m, [u, h]) => (Math.abs(u - x) <= a ? Math.max(m, h) : m), 0),
  };
  bars.set(key, bar);
  return bar;
}

/** Hinge to nose. */
export function gateLength(kind: CarabinerKind): number {
  const { hinge, nose } = carabinerPoints(kind);
  return Math.hypot(nose[0] - hinge[0], nose[1] - hinge[1]);
}

/** Gate rotation at full open: the clear gap plus both half-widths, as a chord. */
export function gateOpenAngle(kind: CarabinerKind): number {
  const p = PROFILES[kind];
  const chord = (p.gateOpening + p.gateRadius + p.inPlane) / 1000;
  return 2 * Math.asin(chord / 2 / gateLength(kind));
}

/** Direction of the closed gate: angle about Z that takes −Y to hinge→nose. */
export function gateChordAngle(kind: CarabinerKind): number {
  const { hinge, nose } = carabinerPoints(kind);
  return Math.atan2(nose[0] - hinge[0], -(nose[1] - hinge[1]));
}

/** Rotation about Z of the gate group (gate runs down local −Y) for open 0..1. */
export function gateRotation(kind: CarabinerKind, open: number): number {
  return gateChordAngle(kind) - clamp(open) * gateOpenAngle(kind);
}

/** Gate centreline in gate-local space: hinge at the origin, nose down −Y. Bent gates bow in (−X). */
export function gatePath(kind: CarabinerKind, gate: GateKind, samples = 22): Vec3[] {
  const L = gateLength(kind);
  const bow = gate === "bent" ? 0.0062 : 0;
  // A bent gate is straight from the hinge, kinked near the middle, straight to the nose.
  return Array.from({ length: samples }, (_, i) => {
    const t = i / (samples - 1);
    const kink = 0.52;
    const tri = t < kink ? t / kink : (1 - t) / (1 - kink);
    const soft = 1 - Math.sqrt((1 - tri) ** 2 + 0.03);
    return [-bow * Math.max(0, soft) * 1.2, -t * (L - 0.0008), 0];
  });
}

/** Wire gate: one bent wire whose legs sit either side of the body's plane at the hinge and close to a loop at the nose. */
export function wireGatePath(kind: CarabinerKind): Vec3[] {
  const L = gateLength(kind);
  const half = (s: 1 | -1): Vec3[] => [
    [0, 0.002, s * 0.0036],
    [0, -L * 0.3, s * 0.0036],
    [0, -L * 0.7, s * 0.003],
    [0, -L + 0.004, s * 0.0024],
  ];
  return catmullRom([...half(-1), [0, -L - 0.0005, 0], ...half(1).reverse()], 40);
}

/** Screwgate sleeve along the gate (distances from the hinge). locked 1 = screwed down over the nose. */
export function sleeveSpan(kind: CarabinerKind, locked: number) {
  const L = gateLength(kind);
  const length = 0.024;
  const travel = 0.0085;
  const to = L + 0.0045 - (1 - clamp(locked)) * travel;
  /** Turns of the sleeve over its travel (about a 2.8 mm pitch). */
  return { from: to - length, to, radius: 0.0072, rotation: clamp(locked) * 3 * 2 * Math.PI };
}

/** A gate-local point in the carabiner frame. */
export function gateToFrame(kind: CarabinerKind, open: number, p: Vec3): Vec3 {
  const { hinge } = carabinerPoints(kind);
  const a = gateRotation(kind, open);
  const c = Math.cos(a), s = Math.sin(a);
  return [hinge[0] + p[0] * c - p[1] * s, hinge[1] + p[0] * s + p[1] * c, p[2]];
}

/**
 * How far (0..1) a strand of radius `radius` centred at `p` pushes the gate
 * open, resting on the gate's outer face or slipping round its tip.
 */
export function gateOpenForStrand(kind: CarabinerKind, p: Vec3, radius: number): number {
  const { hinge, gateRadius } = carabinerPoints(kind);
  const L = gateLength(kind);
  const vx = p[0] - hinge[0], vy = p[1] - hinge[1];
  const dist = Math.hypot(vx, vy);
  const reach = gateRadius + radius;
  if (dist <= reach || dist >= L + reach) return 0;
  // Angle of the strand inwards from the closed gate.
  const inward = gateChordAngle(kind) - Math.atan2(vx, -vy);
  const flank = Math.sqrt(L * L + reach * reach);
  const clear =
    dist <= flank ? Math.asin(reach / dist) : Math.acos(clamp((dist * dist + L * L - reach * reach) / (2 * dist * L), -1, 1));
  if (inward < -90 * DEG) return 0;
  return clamp((inward + clear) / gateOpenAngle(kind));
}
