/**
 * Rock horns: spikes, flakes and blocks that stand off the wall with a gap
 * behind them, so a sling can be dropped over and seat in the notch. One
 * function gives the cross-section at any height; the mesh (faceMesh.ts) and
 * the outline handed to the gear both come from it, so they cannot disagree.
 */

import { type Vec3, clamp, lerp, smoothstep } from "./math";
import { hash01 } from "./noise";

export type HornShape = "spike" | "flake" | "block";

export interface HornSpec {
  shape: HornShape;
  /** Centre of the sling line, face coordinates. */
  u: number;
  v: number;
  /** Size at the sling line, and overall height, metres. */
  width: number;
  depth: number;
  height: number;
  /** Sideways metres per metre up. */
  lean: number;
}

/** Fraction of the height where the sling sits: the bottom of the notch. */
const SLING_AT = 0.42;
/** The horn has left the wall completely by this fraction. */
const FREE_AT = 0.38;

const FORM = {
  // Roundness: exponent of the superellipse. 2 = oval, more = boxier.
  spike: { sides: 7, square: 2, taper: 0.93, bend: 1.3, slant: 0 },
  flake: { sides: 8, square: 2.6, taper: 0.55, bend: 2.4, slant: 0.42 },
  block: { sides: 8, square: 5, taper: 0.2, bend: 1.6, slant: 0.16 },
} as const;

export interface HornForm {
  /** Convex cross-section at height fraction t, anticlockwise from above. */
  ring(t: number): Vec3[];
  tip: Vec3;
  /** Height fraction of the sling line. */
  slingAt: number;
  /** Clear space between the wall and the back of the horn there, metres. */
  gap: number;
}

export function createHornForm(h: HornSpec, wallAt: (u: number, v: number) => number, seed: number): HornForm {
  const form = FORM[h.shape];
  const base = h.v - SLING_AT * h.height;
  // The wall behind the free part, at its proudest, and at the root, at its
  // deepest: the horn clears the first and is buried in the second.
  let proud = -Infinity;
  let deep = Infinity;
  for (let i = 0; i <= 12; i++) {
    const u = h.u + (i / 6 - 1) * h.width * 0.62;
    for (let j = 0; j <= 12; j++) proud = Math.max(proud, wallAt(u, lerp(h.v - 0.03, base + h.height * 1.05, j / 12)));
    deep = Math.min(deep, wallAt(u, base));
  }
  const gap = clamp(0.022 + 0.09 * h.depth, 0.025, 0.06);
  const slant = form.slant * (hash01(1, 0, seed) > 0.5 ? 1 : -1) * (0.5 + 0.5 * hash01(2, 0, seed));

  // Corners at uneven angles: every section stays convex, no two horns match.
  const corners = Array.from({ length: form.sides }, (_, i) => {
    const a = ((i + 0.5 + 0.55 * (hash01(i, 3, seed) - 0.5)) / form.sides) * Math.PI * 2;
    const round = (x: number) => Math.sign(x) * Math.abs(x) ** (2 / form.square);
    return [round(Math.cos(a)), -round(Math.sin(a))] as const;
  });
  const span = (k: 0 | 1) => Math.max(...corners.map((c) => c[k])) - Math.min(...corners.map((c) => c[k]));
  const [spanU, spanW] = [span(0), span(1)];
  const middle = (k: 0 | 1) => (Math.max(...corners.map((c) => c[k])) + Math.min(...corners.map((c) => c[k]))) / 2;
  const [midU, midW] = [middle(0), middle(1)];

  const thin = (t: number) => 1 - form.taper * Math.max(0, (t - SLING_AT) / (1 - SLING_AT)) ** form.bend + 0.25 * Math.max(0, SLING_AT - t);
  const centre = (t: number): Vec3 => [
    h.u + h.lean * h.height * (t - SLING_AT),
    base + h.height * t,
    lerp(deep - h.depth * 0.7, proud + gap + h.depth / 2, smoothstep(-0.06, FREE_AT, t)),
  ];

  const ring = (t: number): Vec3[] => {
    const c = centre(t);
    const s = thin(t);
    // Above the notch the top slants, so it is not a chopped-off cylinder.
    const lift = slant * Math.max(0, (t - SLING_AT) / (1 - SLING_AT)) ** 2;
    return corners.map(([x, w]) => {
      const du = ((x - midU) / spanU) * h.width * s;
      return [c[0] + du, c[1] + du * lift, c[2] + ((w - midW) / spanW) * h.depth * s];
    });
  };
  const top = centre(1);
  return { ring, tip: [top[0], top[1] + 0.03 * h.height, top[2]], slingAt: SLING_AT, gap };
}

/** Horns up the wall: mostly fist- to head-sized, a few big blocks. */
export const HORNS: readonly HornSpec[] = [
  { shape: "spike", u: 0.4, v: 2.62, width: 0.1, depth: 0.09, height: 0.2, lean: 0.15 },
  { shape: "block", u: -0.66, v: 3.72, width: 0.96, depth: 0.42, height: 0.62, lean: 0.04 },
  { shape: "flake", u: 0.42, v: 6.05, width: 0.3, depth: 0.1, height: 0.36, lean: 0.12 },
  { shape: "spike", u: -0.52, v: 7.95, width: 0.085, depth: 0.08, height: 0.17, lean: -0.1 },
  { shape: "block", u: 0.42, v: 9.55, width: 0.3, depth: 0.2, height: 0.27, lean: 0.08 },
  { shape: "flake", u: -0.55, v: 12.35, width: 0.4, depth: 0.12, height: 0.5, lean: -0.12 },
  { shape: "spike", u: 0.36, v: 13.5, width: 0.16, depth: 0.13, height: 0.31, lean: 0.2 },
  { shape: "block", u: 0.44, v: 14.95, width: 0.6, depth: 0.3, height: 0.46, lean: -0.05 },
  { shape: "spike", u: -0.42, v: 15.75, width: 0.11, depth: 0.1, height: 0.22, lean: -0.15 },
  { shape: "flake", u: -0.5, v: 19.55, width: 0.24, depth: 0.09, height: 0.3, lean: 0.1 },
  { shape: "spike", u: 0.66, v: 23.7, width: 0.13, depth: 0.11, height: 0.25, lean: 0.25 },
  { shape: "block", u: -0.5, v: 22.95, width: 0.42, depth: 0.24, height: 0.34, lean: 0.06 },
];
