/**
 * The close-up face the climber is on in first person (SPEC §13): rock for
 * P1–P2, mixed for P3–P4, a steep ice headwall for P5. Generated,
 * deterministic, and in metres.
 *
 * Face coordinates: u to the right, v up, w out of the wall towards the
 * climber. The surface is a heightfield w(u, v), so anything that needs to
 * touch it (hands, protection, the rope) can sample it directly; the few
 * things a heightfield cannot be (horns) are features with their own shape.
 *
 * Rock is jointed blocks: a jittered lattice of convex cells, each a tilted
 * plane, stepped at the joints. Three crack lines run up it with varying
 * width; ledges sit at the stances; bolt sites are blank, smooth rock. Ice
 * is thickness laid over the same rock.
 */

import { type Vec3, clamp, clamp01, lerp, normalize3, smoothstep } from "./math";
import { fbm, hash01, makeNoise2D } from "./noise";

export const FACE_SEED = 7331;
/** The wall spans u in [-FACE_HALF_WIDTH, FACE_HALF_WIDTH]. */
export const FACE_HALF_WIDTH = 4.5;
/** v range of the generated wall; the ground at the foot is v = 0. */
export const FACE_V = { from: -2, to: 38 } as const;

export type FaceTerrain = "rock" | "mixed" | "ice";

/** Where each pitch runs on the wall (v of its two stances). */
export const FACE_PITCHES = [
  { pitch: 1, terrain: "rock", from: 0, to: 5.6 },
  { pitch: 2, terrain: "rock", from: 5.6, to: 11.2 },
  { pitch: 3, terrain: "mixed", from: 11.2, to: 17.2 },
  { pitch: 4, terrain: "mixed", from: 19, to: 25.2 },
  { pitch: 5, terrain: "ice", from: 25.2, to: 32.4 },
] as const satisfies readonly { pitch: number; terrain: FaceTerrain; from: number; to: number }[];

export function faceTerrainAt(v: number): FaceTerrain {
  return FACE_PITCHES.find((p) => v < p.to)?.terrain ?? "ice";
}

/* ---------- features ---------- */

export type FeatureKind = "crack" | "horn" | "ledge" | "bolt" | "ice";

interface FeatureBase {
  kind: FeatureKind;
  /** Stable id, e.g. "crack-main@4.50". */
  id: string;
  /** Point on the surface (u, v, w), metres. */
  position: Vec3;
  /** Outward surface normal there. */
  normal: Vec3;
}
export interface CrackFeature extends FeatureBase {
  kind: "crack";
  /** Gap between the walls, metres. */
  width: number;
  /** How far it goes in from the surface, metres. */
  depth: number;
  /** Unit tangent of the crack, pointing up it (in the u, v plane). */
  orientation: [number, number];
  /** Change of width per metre going down: negative = narrows downward, a
   *  constriction that holds a nut. */
  taper: number;
}
export interface HornFeature extends FeatureBase {
  kind: "horn";
  /** Tip of the horn; a sling drops over it and seats at `position`. */
  tip: Vec3;
  /** Radius at the base, metres. */
  radius: number;
}
export interface LedgeFeature extends FeatureBase {
  kind: "ledge";
  from: number;
  to: number;
  /** How far the ledge stands out from the wall above it, metres. */
  depth: number;
}
export interface BoltFeature extends FeatureBase {
  kind: "bolt";
  /** Radius of blank rock around the site, metres. */
  clearance: number;
}
export interface IceFeature extends FeatureBase {
  kind: "ice";
  /** Ice depth over the rock, metres. */
  thickness: number;
}
export type FaceFeature = CrackFeature | HornFeature | LedgeFeature | BoltFeature | IceFeature;

/* ---------- layout ---------- */

interface CrackTrack {
  id: string;
  u: number;
  /** [v, width in metres] knots; 0 = closed. */
  widths: readonly (readonly [number, number])[];
  depth: number;
}

/** Crack lines, left to right. The main one is the line of the route. */
const TRACKS: readonly CrackTrack[] = [
  {
    id: "left",
    u: -1.05,
    depth: 0.14,
    widths: [[-2, 0.02], [0.8, 0.045], [2.4, 0.012], [3.2, 0], [5.4, 0], [6.2, 0.03], [8.6, 0.06], [9.6, 0.02], [10.6, 0], [13, 0], [13.8, 0.03], [16, 0.05], [17.4, 0], [19.4, 0], [20.4, 0.035], [22.6, 0.05], [23.8, 0], [38, 0]],
  },
  {
    id: "main",
    u: 0,
    depth: 0.24,
    widths: [
      [-2, 0.02], [0.4, 0.022], [1.6, 0.03], [2.3, 0.05], [2.75, 0.02], [3.6, 0.026], [4.4, 0.04], [5.2, 0.028],
      [6.4, 0.055], [7.6, 0.075], [8.6, 0.095], [9.6, 0.06], [10.6, 0.035], [11.4, 0.03],
      [12.4, 0.045], [13.6, 0.025], [14.6, 0.035], [16, 0.05], [17.2, 0.03],
      [19, 0.03], [20.6, 0.045], [21.8, 0.02], [22.6, 0], [24, 0], [24.8, 0.02], [25.6, 0.015], [26.6, 0], [38, 0],
    ],
  },
  {
    id: "right",
    u: 0.95,
    depth: 0.12,
    widths: [[-2, 0], [1, 0], [1.6, 0.015], [3.4, 0.035], [4.6, 0.012], [5.2, 0], [7.4, 0], [8, 0.02], [9.8, 0.04], [11.4, 0.05], [12.4, 0.015], [13.2, 0], [15, 0], [15.6, 0.03], [17, 0.02], [18, 0], [20.6, 0], [21.2, 0.02], [22.2, 0], [38, 0]],
  },
];
export const CRACK_COUNT = TRACKS.length;

/** Ledges: a belay stance at the top of each pitch, footholds between. */
const LEDGES: readonly { v: number; from: number; to: number; depth: number; belay?: boolean }[] = [
  { v: 0, from: -4.5, to: 4.5, depth: 0.1 },
  { v: 1.9, from: 0.3, to: 1.25, depth: 0.09 },
  { v: 3.05, from: -1.6, to: -0.2, depth: 0.13 },
  { v: 5.0, from: -0.9, to: 1.5, depth: 0.24, belay: true },
  { v: 7.1, from: 0.2, to: 1.7, depth: 0.12 },
  { v: 8.9, from: -1.9, to: -0.35, depth: 0.14 },
  { v: 10.6, from: -0.7, to: 1.7, depth: 0.25, belay: true },
  { v: 12.8, from: 0.15, to: 1.5, depth: 0.16 },
  { v: 14.1, from: -1.5, to: 0.1, depth: 0.18 },
  { v: 16.6, from: -0.9, to: 1.6, depth: 0.28, belay: true },
  { v: 20.2, from: 0.2, to: 1.7, depth: 0.16 },
  { v: 21.7, from: -1.4, to: 0.2, depth: 0.17 },
  { v: 24.5, from: -0.8, to: 1.5, depth: 0.26, belay: true },
];

const HORNS: readonly { u: number; v: number; radius: number; height: number; lean: number }[] = [
  { u: 0.42, v: 13.45, radius: 0.085, height: 0.24, lean: 0.25 },
  { u: -0.6, v: 14.75, radius: 0.1, height: 0.26, lean: -0.15 },
  { u: 0.62, v: 6.05, radius: 0.07, height: 0.17, lean: 0.1 },
  { u: 0.55, v: 20.95, radius: 0.08, height: 0.2, lean: 0.3 },
];

/** Blank rock good enough for a bolt, clear of cracks and joints. */
const BOLT_SITES: readonly { u: number; v: number; clearance: number }[] = [
  { u: 0.48, v: 22.7, clearance: 0.34 },
  { u: 0.34, v: 25.0, clearance: 0.22 },
  { u: 0.72, v: 25.02, clearance: 0.22 },
  { u: -0.55, v: 10.95, clearance: 0.24 },
];

/** Block lattice: cell size, shear (joints are not plumb), jitter. */
const CELL_U = 0.5;
const CELL_V = 0.66;
const SHEAR = 0.28;
const JITTER = 0.74;
/** Joints open over this distance, metres. */
const BEVEL = 0.022;

export interface Block {
  /** Lattice id. */
  i: number;
  j: number;
  /** Site in lattice space. */
  a: number;
  b: number;
  /** Plane: w = offset + tiltU * (u - u0) + tiltV * (v - v0). */
  u0: number;
  v0: number;
  offset: number;
  tiltU: number;
  tiltV: number;
}

/** Ice curtain lattice, and one curtain: it hangs from the ice above, widest
 *  and proudest just above its rounded lower lip. */
const LOBE_U = 0.36;
const LOBE_V = 0.62;
export interface IceLobe {
  i: number;
  j: number;
  /** Middle of the lower lip. */
  u: number;
  v: number;
  half: number;
  height: number;
  /** How far the lip stands out, metres. */
  proud: number;
  /** 0 = a rounded curtain, 1 = an icicle coming to a point. */
  point: number;
}
/** v of a curtain's lower lip at x = -1..1 across it. */
export function lobeLip(l: IceLobe, x: number): number {
  const round = 0.62 * x * x + 0.55 * x ** 6;
  const sharp = 2.4 * Math.abs(x) + 0.5 * x * x;
  return l.v + l.half * lerp(round, sharp, l.point);
}

function toLattice(u: number, v: number): [number, number] {
  return [(u + SHEAR * v) / CELL_U, (v - 0.12 * u) / CELL_V];
}
export function fromLattice(a: number, b: number): [number, number] {
  // Inverse of the 2x2 above.
  const det = 1 + SHEAR * 0.12;
  const x = a * CELL_U;
  const y = b * CELL_V;
  return [(x - SHEAR * y) / det, (y + 0.12 * x) / det];
}

export interface Face {
  /** Surface height out of the wall at (u, v), metres. */
  heightAt(u: number, v: number): number;
  /** Surface height ignoring cracks (what a palm or a foot feels). */
  hullHeightAt(u: number, v: number): number;
  /** Outward unit normal of the surface without cracks. */
  normalAt(u: number, v: number): Vec3;
  /** Point on the surface, optionally lifted off it along w. */
  pointAt(u: number, v: number, lift?: number): Vec3;
  /** Ice thickness over the rock, metres (0 = bare). */
  iceThicknessAt(u: number, v: number): number;
  /** Snow cover field: snow where > 0. */
  snowAt(u: number, v: number): number;
  /** Centre line and width of crack `track` at height v. */
  crackAt(track: number, v: number): { u: number; width: number; depth: number };
  /** The block whose face covers (u, v). */
  blockAt(u: number, v: number): Block;
  block(i: number, j: number): Block;
  /** Ice curtains whose lip is between two heights. */
  lobesBetween(from: number, to: number): IceLobe[];
  /** The curtain in front at (u, v), if any. */
  lobeAt(u: number, v: number): IceLobe | null;
  /** 1 where the rock is blank (bolt sites), fading to 0 outside. */
  blankAt(u: number, v: number): number;
  /** Everything within `radius` metres of (u, v), nearest first. */
  featuresNear(u: number, v: number, radius: number, kinds?: readonly FeatureKind[]): FaceFeature[];
  readonly horns: readonly HornFeature[];
  readonly ledges: readonly LedgeFeature[];
  readonly bolts: readonly BoltFeature[];
}

function piecewise(knots: readonly (readonly [number, number])[], v: number): number {
  if (v <= knots[0][0]) return knots[0][1];
  for (let i = 1; i < knots.length; i++) {
    const [b, wb] = knots[i];
    if (v <= b) {
      const [a, wa] = knots[i - 1];
      const t = (v - a) / (b - a);
      return lerp(wa, wb, t * t * (3 - 2 * t));
    }
  }
  return knots[knots.length - 1][1];
}

/** Crack features are listed every this many metres along a crack. */
const CRACK_STEP = 0.25;
/** A crack narrower than this takes no gear and is not listed. */
const MIN_CRACK = 0.008;
/** Ice thinner than this takes no screw and is not listed. */
const MIN_ICE = 0.1;

export function createFace(seed: number = FACE_SEED): Face {
  const nRelief = makeNoise2D(seed);
  const nCrack = makeNoise2D(seed + 1);
  const nSnow = makeNoise2D(seed + 2);
  const nIce = makeNoise2D(seed + 3);
  const nRough = makeNoise2D(seed + 4);

  const cache = new Map<number, Block>();
  const block = (i: number, j: number): Block => {
    const key = (i + 512) * 4096 + (j + 512);
    const hit = cache.get(key);
    if (hit) return hit;
    const r = (k: number) => hash01(i, j, seed + 100 + k) - 0.5;
    const a = i + 0.5 + r(0) * JITTER;
    const b = j + 0.5 + r(1) * JITTER;
    const [u0, v0] = fromLattice(a, b);
    // Most blocks lie near the plane of the wall; some stand proud.
    const proud = hash01(i, j, seed + 110) > 0.72 ? 0.09 : 0;
    const made: Block = { i, j, a, b, u0, v0, offset: r(2) * 0.12 + proud, tiltU: r(3) * 0.75, tiltV: r(4) * 0.42 - 0.05 };
    cache.set(key, made);
    return made;
  };

  const nearest = (u: number, v: number): [Block, Block, number, number] => {
    const [a, b] = toLattice(u, v);
    const ci = Math.floor(a);
    const cj = Math.floor(b);
    let d1 = Infinity;
    let d2 = Infinity;
    let b1!: Block;
    let b2!: Block;
    for (let j = cj - 1; j <= cj + 1; j++) {
      for (let i = ci - 1; i <= ci + 1; i++) {
        const q = block(i, j);
        const d = (q.a - a) * (q.a - a) + (q.b - b) * (q.b - b);
        if (d < d1) {
          d2 = d1;
          b2 = b1;
          d1 = d;
          b1 = q;
        } else if (d < d2) {
          d2 = d;
          b2 = q;
        }
      }
    }
    return [b1, b2, Math.hypot(b1.a - a, b1.b - b), Math.hypot(b2.a - a, b2.b - b)];
  };

  const plane = (q: Block, u: number, v: number) => q.offset + q.tiltU * (u - q.u0) + q.tiltV * (v - q.v0);

  const blankAt = (u: number, v: number): number => {
    let m = 0;
    for (const s of BOLT_SITES) {
      if (Math.abs(v - s.v) >= s.clearance * 1.5) continue;
      m = Math.max(m, smoothstep(s.clearance * 1.5, s.clearance * 0.8, Math.hypot(u - s.u, v - s.v)));
    }
    return m;
  };

  /** The wall's large shape: bays and noses, and a corner to the right of
   *  the route. */
  const relief = (u: number, v: number): number =>
    0.3 * fbm(nRelief, u * 0.32, v * 0.2, 2) + 0.16 * smoothstep(1.15, 2.6, u) - 0.12 * smoothstep(-1.4, -3, u);

  const ledgeHeight = (u: number, v: number): number => {
    let w = 0;
    for (const l of LEDGES) {
      const below = l.v - v;
      if (below < -0.05 || below > 1.4 || u < l.from - 0.12 || u > l.to + 0.12) continue;
      const wander = 0.05 * nRough(u * 2.1, l.v);
      const b = below + wander;
      const along = smoothstep(l.from - 0.12, l.from + 0.12, u) * smoothstep(l.to + 0.12, l.to - 0.12, u);
      w = Math.max(w, l.depth * along * smoothstep(0, 0.03, b) * Math.exp(-Math.max(0, b - 0.12) / 0.42));
    }
    return w;
  };

  const rockHeight = (u: number, v: number): number => {
    const [b1, b2, d1, d2] = nearest(u, v);
    const t = clamp01(0.5 + ((d2 - d1) * CELL_U) / (2 * BEVEL));
    const blocks = lerp(plane(b2, u, v), plane(b1, u, v), t);
    // Joints are shallow grooves.
    const groove = 0.012 * (1 - smoothstep(0, 0.05, d2 - d1));
    const rough = 0.012 * fbm(nRough, u * 5, v * 5, 2);
    const blank = blankAt(u, v);
    return relief(u, v) + lerp(blocks - groove, 0.02, blank) + rough * (1 - 0.7 * blank) + ledgeHeight(u, v);
  };

  /** How far into the ice headwall (0 rock, 1 all ice). */
  const iceAmount = (u: number, v: number): number => {
    if (v <= 12.5) return 0;
    const edge = 26.1 + 0.9 * nIce(u * 0.7, 4.2) + 0.35 * nIce(u * 2.3, 9.1);
    // Smears run down below the edge in streaks.
    const headwall = smoothstep(edge - 0.5, edge + 0.9, v);
    if (headwall >= 1) return 1;
    const smear = smoothstep(0.32, 0.62, nIce(u * 1.5 + 0.3 * nIce(u, v * 0.4), v * 0.22)) * smoothstep(12.5, 15, v) * 0.42 * (1 - blankAt(u, v));
    return Math.max(headwall, smear);
  };

  const lobes = new Map<number, IceLobe>();
  const lobe = (i: number, j: number): IceLobe => {
    const key = (i + 512) * 4096 + (j + 512);
    const hit = lobes.get(key);
    if (hit) return hit;
    const r = (k: number) => hash01(i, j, seed + 300 + k);
    const point = r(6) > 0.58 ? 0.45 + 0.55 * r(7) : 0.12 * r(7);
    const half = LOBE_U * lerp(0.36 + 0.6 * r(0) * r(0), 0.14 + 0.16 * r(0), point > 0.4 ? 1 : 0);
    const made: IceLobe = {
      i,
      j,
      // Odd rows are offset, like overlapping tiles.
      u: (i + (j & 1) * 0.5 + 0.5 * (r(1) - 0.5)) * LOBE_U,
      v: (j + 0.9 * (r(2) - 0.5)) * LOBE_V,
      half,
      height: LOBE_V * (1.3 + 1.6 * r(3)),
      proud: 0.045 + 0.1 * r(4) * r(4) + 0.03 * r(5) + (point > 0.4 ? 0.03 : 0),
      point,
    };
    lobes.set(key, made);
    return made;
  };
  /** Height of one curtain at (u, v); 0 outside it. */
  const lobeHeight = (l: IceLobe, u: number, v: number): number => {
    const x = (u - l.u) / l.half;
    if (x <= -1 || x >= 1) return 0;
    const above = v - lobeLip(l, x);
    if (above <= 0) return 0;
    const t = above / l.height;
    if (t >= 1) return 0;
    const lip = Math.sqrt(clamp01(above / 0.05));
    return l.proud * Math.sqrt(1 - x * x) * lip * (1 - t) ** 1.4;
  };
  const eachLobe = (u: number, v: number, f: (l: IceLobe) => void) => {
    const cj = Math.round(v / LOBE_V);
    const ci = Math.round(u / LOBE_U);
    for (let j = cj - 3; j <= cj + 1; j++) for (let i = ci - 2; i <= ci + 1; i++) f(lobe(i, j));
  };
  const lobeAt = (u: number, v: number): IceLobe | null => {
    let best: IceLobe | null = null;
    let top = 0.004;
    eachLobe(u, v, (l) => {
      const h = lobeHeight(l, u, v);
      if (h > top) {
        top = h;
        best = l;
      }
    });
    return best;
  };
  const lobesBetween = (from: number, to: number): IceLobe[] => {
    const out: IceLobe[] = [];
    for (let j = Math.floor(from / LOBE_V) - 1; j <= Math.ceil(to / LOBE_V) + 1; j++) {
      for (let i = -Math.ceil(FACE_HALF_WIDTH / LOBE_U); i <= Math.ceil(FACE_HALF_WIDTH / LOBE_U); i++) {
        const l = lobe(i, j);
        if (l.v >= from && l.v < to) out.push(l);
      }
    }
    return out;
  };

  /** Water ice: curtains hanging over one another on a gently bulging face. */
  const iceRelief = (u: number, v: number): number => {
    let drape = 0;
    eachLobe(u, v, (l) => {
      drape = Math.max(drape, lobeHeight(l, u, v));
    });
    return drape + 0.12 * nIce(u * 0.9 + 7, v * 0.45) + 0.006 * nIce(u * 7, v * 5);
  };

  const iceThicknessAt = (u: number, v: number): number => {
    const amount = iceAmount(u, v);
    if (amount <= 0.02) return 0;
    const deep = 0.24 + 0.1 * nIce(u * 0.6, v * 0.4 - 8);
    return Math.max(0, amount * deep);
  };

  const snowAt = (u: number, v: number): number => {
    const amount = smoothstep(10.8, 14.5, v) - 0.55 * smoothstep(26.5, 29, v);
    if (amount <= 0) return -1;
    // Snow sits on top of ledges and in scoops, more of it higher up.
    let onLedge = 0;
    for (const l of LEDGES) {
      const above = v - l.v;
      if (above < -0.09 || above > 0.5) continue;
      const along = smoothstep(l.from - 0.15, l.from + 0.2, u) * smoothstep(l.to + 0.15, l.to - 0.2, u);
      const drift = 0.13 + 0.11 * nSnow(u * 2.2, l.v * 3);
      onLedge = Math.max(onLedge, along * smoothstep(drift + 0.1, drift - 0.1, above) * smoothstep(-0.09, -0.01, above));
    }
    const patch = fbm(nSnow, u * 0.75 + v * 0.35, v * 1.25, 3);
    const blank = blankAt(u, v);
    const ragged = 0.22 * nSnow(u * 3.4 + v, v * 4.1);
    return clamp(-0.68 + 0.36 * amount + 1.5 * onLedge * amount + (1.05 * patch + ragged) * amount - blank, -1, 1);
  };

  const hullHeightAt = (u: number, v: number): number => {
    const rock = rockHeight(u, v);
    const ice = iceAmount(u, v);
    let w = rock;
    if (ice > 0) {
      const thick = iceThicknessAt(u, v);
      const smooth = relief(u, v) + 0.06 + thick + iceRelief(u, v) * ice;
      w = Math.max(rock * (1 - ice) + (relief(u, v) + 0.02) * ice + thick * 0.4, lerp(rock, smooth, ice));
    }
    const s = snowAt(u, v);
    // Snow is a soft layer that rounds off what it covers.
    if (s > 0) w += 0.055 * smoothstep(0, 0.35, s);
    return w;
  };

  const crackOf = (track: number, v: number) => {
    const t = TRACKS[track];
    const u = t.u + 0.2 * fbm(nCrack, track * 17.3, v * 0.42, 2) + 0.035 * nCrack(track * 9.1 + 4, v * 2.3);
    const open = piecewise(t.widths, v);
    // Ice and snow close the crack over.
    const sealed = Math.max(smoothstep(0.35, 0.7, iceAmount(u, v)), smoothstep(0.02, 0.2, snowAt(u, v)));
    const width = Math.max(0, open * (1 + 0.22 * nCrack(track * 5 + 30, v * 3.1)) * (1 - sealed));
    return { u, width, depth: t.depth * smoothstep(0, 0.015, width) };
  };
  // A crack's line depends on the height only, and the mesh asks for the same
  // height a whole row at a time.
  const lastCrack = TRACKS.map(() => ({ v: NaN, crack: { u: 0, width: 0, depth: 0 } }));
  const crackAt = (track: number, v: number) => {
    const last = lastCrack[track];
    if (last.v !== v) lastCrack[track] = { v, crack: crackOf(track, v) };
    return lastCrack[track].crack;
  };

  const heightAt = (u: number, v: number): number => {
    let w = hullHeightAt(u, v);
    for (let k = 0; k < TRACKS.length; k++) {
      if (Math.abs(u - TRACKS[k].u) > 0.5) continue;
      const c = crackAt(k, v);
      const half = c.width / 2;
      const d = Math.abs(u - c.u);
      if (d < half) w -= c.depth * (1 - 0.25 * (d / half));
    }
    return w;
  };

  const normalAt = (u: number, v: number): Vec3 => {
    const e = 0.012;
    const du = (hullHeightAt(u + e, v) - hullHeightAt(u - e, v)) / (2 * e);
    const dv = (hullHeightAt(u, v + e) - hullHeightAt(u, v - e)) / (2 * e);
    return normalize3([-du, -dv, 1]);
  };

  const pointAt = (u: number, v: number, lift = 0): Vec3 => [u, v, hullHeightAt(u, v) + lift];

  const horns = HORNS.map((h, i): HornFeature => {
    const position = pointAt(h.u, h.v, 0.02);
    return {
      kind: "horn",
      id: `horn-${i}`,
      position,
      normal: normalAt(h.u, h.v),
      tip: [h.u + h.lean * h.height, h.v + h.height, position[2] + h.height * 0.62],
      radius: h.radius,
    };
  });
  const ledges = LEDGES.map((l, i): LedgeFeature => {
    const mid = clamp((l.from + l.to) / 2, -1, 1);
    return { kind: "ledge", id: `ledge-${i}${l.belay ? "-belay" : ""}`, position: pointAt(mid, l.v - 0.05), normal: normalAt(mid, l.v - 0.05), from: l.from, to: l.to, depth: l.depth };
  });
  const bolts = BOLT_SITES.map(
    (b, i): BoltFeature => ({ kind: "bolt", id: `bolt-${i}`, position: pointAt(b.u, b.v), normal: normalAt(b.u, b.v), clearance: b.clearance }),
  );

  const crackFeature = (track: number, v: number): CrackFeature | null => {
    const c = crackAt(track, v);
    if (c.width < MIN_CRACK) return null;
    const e = 0.04;
    const [lo, hi] = [crackAt(track, v - e), crackAt(track, v + e)];
    const l = Math.hypot(hi.u - lo.u, 2 * e);
    return {
      kind: "crack",
      id: `crack-${TRACKS[track].id}@${v.toFixed(2)}`,
      position: pointAt(c.u, v),
      normal: normalAt(c.u, v),
      width: c.width,
      depth: c.depth,
      orientation: [(hi.u - lo.u) / l, (2 * e) / l],
      taper: (lo.width - hi.width) / (2 * e),
    };
  };

  const featuresNear: Face["featuresNear"] = (u, v, radius, kinds) => {
    const want = (k: FeatureKind) => !kinds || kinds.includes(k);
    const found: { f: FaceFeature; d: number }[] = [];
    const push = (f: FaceFeature | null, d: number) => {
      if (f && d <= radius) found.push({ f, d });
    };
    if (want("crack")) {
      for (let k = 0; k < TRACKS.length; k++) {
        for (let s = Math.ceil((v - radius) / CRACK_STEP); s * CRACK_STEP <= v + radius; s++) {
          const cv = s * CRACK_STEP;
          push(crackFeature(k, cv), Math.hypot(crackAt(k, cv).u - u, cv - v));
        }
      }
    }
    if (want("horn")) for (const h of horns) push(h, Math.hypot(h.position[0] - u, h.position[1] - v));
    if (want("bolt")) for (const b of bolts) push(b, Math.hypot(b.position[0] - u, b.position[1] - v));
    if (want("ledge")) {
      for (const l of ledges) {
        const cu = clamp(u, l.from, l.to);
        push(l, Math.hypot(cu - u, l.position[1] - v));
      }
    }
    if (want("ice")) {
      // Sampled on a coarse lattice: each point is somewhere a screw could go.
      const g = 0.3;
      for (let j = Math.ceil((v - radius) / g); j * g <= v + radius; j++) {
        for (let i = Math.ceil((u - radius) / g); i * g <= u + radius; i++) {
          const [iu, iv] = [i * g, j * g];
          const thickness = iceThicknessAt(iu, iv);
          if (thickness < MIN_ICE) continue;
          push(
            { kind: "ice", id: `ice@${iu.toFixed(1)},${iv.toFixed(1)}`, position: pointAt(iu, iv), normal: normalAt(iu, iv), thickness },
            Math.hypot(iu - u, iv - v),
          );
        }
      }
    }
    return found.sort((a, b) => a.d - b.d).map((x) => x.f);
  };

  return {
    heightAt,
    hullHeightAt,
    normalAt,
    pointAt,
    iceThicknessAt,
    snowAt,
    crackAt,
    blockAt: (u, v) => nearest(u, v)[0],
    block,
    blankAt,
    lobesBetween,
    lobeAt,
    featuresNear,
    horns,
    ledges,
    bolts,
  };
}
