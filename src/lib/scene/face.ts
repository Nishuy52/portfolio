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

import { HORNS, type HornForm, type HornShape, createHornForm } from "./horn";
import { type Ice, createIce } from "./ice";
import { type Vec3, clamp, clamp01, lerp, normalize3, smoothstep } from "./math";
import { CRACK_PLACEMENTS, EDGES, ICE_PATCHES, PLACEMENT_REACH } from "./mixedLine";
import { fbm, hash01, makeNoise2D, ridged } from "./noise";

export const FACE_SEED = 7331;
/** The wall spans u in [-FACE_HALF_WIDTH, FACE_HALF_WIDTH]. */
export const FACE_HALF_WIDTH = 10;
/** v range of the generated wall; the ground at the foot is v = 0. */
export const FACE_V = { from: -2, to: 27.9 } as const;
/** The wall is climbed in two parts (SPEC §16). Below `v` it stands at
 *  z = 0; there it tops out onto the glacier. The upper part stands `setback`
 *  metres further on and `rise` metres higher, at the head of the slope that
 *  leads to it. Face coordinates (u, v, w) run on regardless; `onStage` gives
 *  the place in the scene. */
export const WALL_BREAK = { v: 18, setback: 35, rise: 11.6 } as const;
/** The lower wall ends here; from there the ground above rounds back
 *  (glacier.ts). */
export const TOP_OUT = 17.5;
export function wallSetback(v: number): number {
  return v >= WALL_BREAK.v ? WALL_BREAK.setback : 0;
}
export function wallRise(v: number): number {
  return v >= WALL_BREAK.v ? WALL_BREAK.rise : 0;
}
/** Stage metres of a point on the wall. */
export function onStage([u, v, w]: Vec3): Vec3 {
  return [u, v + wallRise(v), w - wallSetback(v)];
}
/** Top of the upper wall, stage metres. */
export const WALL_TOP = FACE_V.to + WALL_BREAK.rise;
/** The steep part of the wall ends at u = -ARETE_U and ARETE_U: past them the
 *  rock turns away, in ribs and gullies, until it runs into the mountain. */
export const ARETE_U = 3.3;

export type FaceTerrain = "rock" | "mixed" | "ice";

/** Where each pitch runs on the wall (v of its two stances). */
export const FACE_PITCHES = [
  { pitch: 1, terrain: "rock", from: 0, to: 5.6 },
  { pitch: 2, terrain: "rock", from: 5.6, to: 11.2 },
  { pitch: 3, terrain: "mixed", from: 11.2, to: 17.2 },
  { pitch: 4, terrain: "mixed", from: 19, to: 25.2 },
  { pitch: 5, terrain: "ice", from: 25.2, to: 27.3 },
] as const satisfies readonly { pitch: number; terrain: FaceTerrain; from: number; to: number }[];

export function faceTerrainAt(v: number): FaceTerrain {
  return FACE_PITCHES.find((p) => v < p.to)?.terrain ?? "ice";
}

/* ---------- features ---------- */

export type FeatureKind = "crack" | "horn" | "ledge" | "bolt" | "ice" | "ice-patch" | "hook" | "hold";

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
  /** How much narrower it is at the back than at the mouth, metres:
   *  0 = parallel walls. A nut or cam wants little, a tricam copes. */
  flare: number;
  /** Set where the crack pinches: a hex or nut slotted in above `position`
   *  is held there. */
  constriction?: {
    position: Vec3;
    /** Width at the pinch and just above it, metres. */
    width: number;
    above: number;
  };
  /** Set where one wall has a shallow dimple for the point of a tricam. */
  pocket?: {
    /** On the wall of the crack, not on the face. */
    position: Vec3;
    /** Out of that wall, across the crack. */
    normal: Vec3;
    radius: number;
    depth: number;
    wall: "left" | "right";
  };
}
export interface HornFeature extends FeatureBase {
  kind: "horn";
  shape: HornShape;
  /** Size at the sling line, and overall height, metres. */
  width: number;
  depth: number;
  height: number;
  /** Top of the horn: a sling drops over it. */
  tip: Vec3;
  sling: {
    /** Height of the sling line: the bottom of the notch. */
    v: number;
    /** Centre of the outline. */
    centre: Vec3;
    /** Clear space behind the horn at that height, metres. */
    gap: number;
    /** The rock's cross-section there: a closed convex polygon of points in
     *  face metres, all at height `v`, anticlockwise seen from above. */
    outline: readonly Vec3[];
  };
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
  /** Set for the progress capture where the climbing gives way to walking. */
  name?: "simul-glacier";
  /** Radius of blank rock around the site, metres. */
  clearance: number;
}
export interface IceFeature extends FeatureBase {
  kind: "ice";
  /** Ice depth over the rock, metres. */
  thickness: number;
  /** 0 = columns, edges or bubbly ice; 1 = plain solid ice, best for a screw. */
  quiet: number;
}
/** Ice over rock that takes the pick of a tool, on P4. Mostly too thin for a
 *  screw: those are the "ice" features. */
export interface IcePatchFeature extends FeatureBase {
  kind: "ice-patch";
  /** At `position`, the thickest part, metres. */
  thickness: number;
  halfWidth: number;
  halfHeight: number;
}
/** A small positive edge: "hook" for the pick of a tool (P4), "hold" for a
 *  gloved hand (P3). `position` is on the lip, at its middle. */
export interface EdgeFeature extends FeatureBase {
  kind: "hook" | "hold";
  /** Unit tangent of the edge, pointing right (in the u, v plane). */
  direction: [number, number];
  /** Metres. */
  length: number;
  depth: number;
}
export type FaceFeature = CrackFeature | HornFeature | LedgeFeature | BoltFeature | IceFeature | IcePatchFeature | EdgeFeature;

/* ---------- layout ---------- */

interface CrackTrack {
  id: string;
  u: number;
  /** [v, width in metres] knots; 0 = closed. */
  widths: readonly (readonly [number, number])[];
  depth: number;
}

/** The bolt where the climbing gives way to walking. */
export const BOLT_AT = { "simul-glacier": { u: 0.5, v: 17.25 } } as const;

/** Crack lines, left to right. The main one is the line of the route. */
const TRACKS: readonly CrackTrack[] = [
  {
    id: "left",
    u: -1.05,
    depth: 0.14,
    widths: [[-2, 0.02], [0.8, 0.045], [2.4, 0.012], [3.2, 0], [5.4, 0], [6.2, 0.03], [8.6, 0.06], [9.6, 0.02], [10.6, 0], [13, 0], [13.8, 0.03], [16, 0.05], [17.3, 0], [19.4, 0], [20.4, 0.035], [22.6, 0.05], [23.8, 0], [38, 0]],
  },
  {
    id: "main",
    u: 0,
    depth: 0.24,
    widths: [
      [-2, 0.02], [0.4, 0.022], [1.6, 0.03], [2.3, 0.05], [2.75, 0.02], [3.6, 0.026], [4.4, 0.04], [5.2, 0.028],
      [6.4, 0.055], [7.6, 0.075], [8.6, 0.095], [9.6, 0.06], [10.6, 0.035], [11.4, 0.03],
      [12.4, 0.045], [13.6, 0.025], [14.6, 0.035], [16, 0.05], [16.9, 0.03], [17.35, 0], [18, 0],
      [19, 0.03], [20.6, 0.045], [21.8, 0.02], [22.6, 0], [24, 0], [24.8, 0.02], [25.6, 0.015], [26.6, 0], [38, 0],
    ],
  },
  {
    id: "right",
    u: 0.95,
    depth: 0.12,
    widths: [[-2, 0], [1, 0], [1.6, 0.015], [3.4, 0.035], [4.6, 0.012], [5.2, 0], [7.4, 0], [8, 0.02], [9.8, 0.04], [11.4, 0.05], [12.4, 0.015], [13.2, 0], [15, 0], [15.6, 0.03], [16.8, 0.02], [17.3, 0], [20.6, 0], [21.2, 0.02], [22.2, 0], [38, 0]],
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

/** Blank rock good enough for a bolt, clear of cracks and joints. */
const BLANKS: readonly { u: number; v: number; clearance: number }[] = [
  // Before the climber's face as the first nut goes in.
  { u: 0.05, v: 4.82, clearance: 0.4 },
];
const BOLT_SITES: readonly { name?: BoltFeature["name"]; u: number; v: number; clearance: number }[] = [
  // Just below the top-out, right of the line: the rope runs up to the bolt
  // and on over the lip.
  { name: "simul-glacier", ...BOLT_AT["simul-glacier"], clearance: 0.18 },
  { u: 0.48, v: 22.7, clearance: 0.15 },
  { u: 0.34, v: 25.0, clearance: 0.12 },
  { u: 0.72, v: 25.02, clearance: 0.12 },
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

export interface Crack {
  u: number;
  /** Width at the mouth; `flare` is how much narrower the back is. */
  width: number;
  depth: number;
  flare: number;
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
  /** Centre line and shape of crack `track` at height v. */
  crackAt(track: number, v: number): Crack;
  /** The block whose face covers (u, v). */
  blockAt(u: number, v: number): Block;
  block(i: number, j: number): Block;
  /** Shape of the ice, where there is any (ice.ts). */
  readonly ice: Ice;
  /** Horns as solids, in the same order as `horns` (for the mesh). */
  readonly hornForms: readonly HornForm[];
  /** 1 where the rock is blank (bolt sites), fading to 0 outside. */
  blankAt(u: number, v: number): number;
  /** Everything within `radius` metres of (u, v), nearest first. */
  featuresNear(u: number, v: number, radius: number, kinds?: readonly FeatureKind[]): FaceFeature[];
  readonly horns: readonly HornFeature[];
  readonly ledges: readonly LedgeFeature[];
  readonly bolts: readonly BoltFeature[];
  /** Hooks for picks and holds for hands, upwards. */
  readonly edges: readonly EdgeFeature[];
  readonly icePatches: readonly IcePatchFeature[];
  /** The cracks shaped for a hex or a tricam. */
  readonly placements: readonly CrackFeature[];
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

/** Radius and depth of the dimple for the point of a tricam, metres. */
const POCKET = { radius: 0.013, depth: 0.007 } as const;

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
    for (const s of [...BOLT_SITES, ...BLANKS]) {
      if (Math.abs(v - s.v) >= s.clearance * 1.5) continue;
      m = Math.max(m, smoothstep(s.clearance * 1.5, s.clearance * 0.8, Math.hypot(u - s.u, v - s.v)));
    }
    return m;
  };

  /** 1 at the cracks and edges that must stay clear of ice and snow. */
  const clearAt = (u: number, v: number): number => {
    let m = 0;
    for (const p of CRACK_PLACEMENTS) {
      if (Math.abs(v - p.v) < 0.4) m = Math.max(m, smoothstep(0.36, 0.2, Math.hypot(u - TRACKS[p.track].u, v - p.v)));
    }
    for (const e of EDGES) {
      if (Math.abs(v - e.v) < 0.24) m = Math.max(m, smoothstep(0.22, 0.1, Math.hypot((u - e.u) * 0.8, v - e.v)));
    }
    return m;
  };

  /** Small edges standing out of the wall: sharp above, fading below. */
  const edgeHeight = (u: number, v: number): number => {
    let w = 0;
    for (const e of EDGES) {
      const below = e.v + e.slope * (u - e.u) - v;
      if (below < -0.01 || below > 0.3) continue;
      const along = smoothstep(e.length / 2 + 0.03, e.length / 2 - 0.01, Math.abs(u - e.u));
      w = Math.max(w, e.depth * along * smoothstep(-0.004, 0.006, below) * Math.exp(-Math.max(0, below - 0.015) / 0.06));
    }
    return w;
  };

  /** The wall's large shape: bays and noses, and a corner to the right of
   *  the route. */
  const relief = (u: number, v: number): number =>
    0.3 * fbm(nRelief, u * 0.32, v * 0.2, 2) + 0.16 * smoothstep(1.15, 2.6, u) - 0.12 * smoothstep(-1.4, -3, u) - arete(u, v) - brow(v);

  /** Both walls ease back at the top, into broken ground. */
  const brow = (v: number): number => {
    const past = v < WALL_BREAK.v ? v - 17.3 : v - (FACE_V.to - 0.55);
    return past > 0 ? 1.25 * past ** 1.5 : 0;
  };

  /** How far the rock has turned away past an edge. */
  const arete = (u: number, v: number): number => {
    const x = Math.abs(u);
    if (x < ARETE_U - 0.4) return 0;
    const side = u < 0 ? 0 : 50;
    const past = x - ARETE_U + 0.22 * nRelief(v * 0.45, 31.7 + side) + 0.09 * nRelief(v * 1.9, 5.3 + side);
    if (past <= 0) return 0;
    // Nothing out there stands in the way of the view past the edge.
    const ribs = 1 - ridged(nRelief, u * 0.36 + 0.5 * nRelief(v * 0.13, side), v * 0.045 + side, 2);
    return 0.52 * past + 0.5 * Math.min(1, past) ** 1.5 + 0.035 * past ** 2.6 + 1.7 * ribs * smoothstep(0.2, 2.4, past);
  };

  /** Rock that breaks through where the ice ends, at the top of P5. */
  const outcropAt = (u: number, v: number): number => {
    if (v < FACE_V.to - 1.4) return 0;
    const ragged = 0.18 * nIce(u * 2.6, v * 2.2);
    return Math.max(smoothstep(1.15, 0.8, Math.hypot((u - 0.75) / 0.8, (v - FACE_V.to + 0.45) / 0.7) + ragged), smoothstep(FACE_V.to - 0.5, FACE_V.to - 0.15, v + ragged));
  };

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
    // Off to the side, where the mesh is coarser, the steps are softer.
    const bevel = BEVEL + 0.11 * smoothstep(0.5, 0.95, Math.abs(u));
    const t = clamp01(0.5 + ((d2 - d1) * CELL_U) / (2 * bevel));
    const blocks = lerp(plane(b2, u, v), plane(b1, u, v), t);
    // Joints are shallow grooves.
    const groove = 0.012 * (1 - smoothstep(0, 0.05, d2 - d1));
    const rough = 0.012 * fbm(nRough, u * 5, v * 5, 2);
    const blank = blankAt(u, v);
    return relief(u, v) + lerp(blocks - groove, 0.02, blank) + rough * (1 - 0.7 * blank) + ledgeHeight(u, v) + edgeHeight(u, v);
  };

  /** Ice that a pick can stick in: 1 in the middle of a patch. */
  const patchAt = (u: number, v: number): number => {
    let m = 0;
    for (const p of ICE_PATCHES) {
      if (Math.abs(v - p.v) > p.halfHeight * 1.5) continue;
      const d = Math.hypot((u - p.u) / p.halfWidth, (v - p.v) / p.halfHeight) + 0.45 * nIce(u * 5.5, v * 3.1) - 0.25 * Math.max(0, (p.v - v) / p.halfHeight) * smoothstep(0.1, 0.5, nIce(u * 9, 2.5));
      m = Math.max(m, smoothstep(1.1, 0.5, d));
    }
    return m;
  };

  /** How far into the ice headwall (0 rock, 1 all ice). */
  const iceAmount = (u: number, v: number): number => {
    if (v <= 12.5) return 0;
    const bare = 1 - outcropAt(u, v);
    const edge = 25.5 + 0.9 * nIce(u * 0.7, 4.2) + 0.35 * nIce(u * 2.3, 9.1);
    // Smears run down below the edge in streaks.
    const headwall = smoothstep(edge - 0.5, edge + 0.9, v);
    if (headwall >= 1) return bare;
    const smear = smoothstep(0.32, 0.62, nIce(u * 1.5 + 0.3 * nIce(u, v * 0.4), v * 0.22)) * smoothstep(12.5, 15, v) * 0.42;
    return Math.max(headwall, Math.max(smear, 0.46 * patchAt(u, v)) * (1 - Math.max(blankAt(u, v), clearAt(u, v)))) * bare;
  };

  const ice = createIce(seed + 300);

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
    // The stance over the first ice pitch has been kicked clear.
    const stance = smoothstep(0.75, 0.4, Math.hypot((u - 0.55) / 1.3, v - 24.95));
    const blank = Math.max(blankAt(u, v), 1.6 * clearAt(u, v), 1.2 * patchAt(u, v), stance);
    const ragged = 0.22 * nSnow(u * 3.4 + v, v * 4.1);
    return clamp(-0.68 + 0.36 * amount + 1.5 * onLedge * amount + (1.05 * patch + ragged) * amount - blank, -1, 1);
  };

  const hullHeightAt = (u: number, v: number): number => {
    const rock = rockHeight(u, v);
    const amount = iceAmount(u, v);
    let w = rock;
    if (amount > 0) {
      const thick = iceThicknessAt(u, v);
      const smooth = relief(u, v) + 0.06 + thick + ice.reliefAt(u, v) * amount;
      w = Math.max(rock * (1 - amount) + (relief(u, v) + 0.02) * amount + thick * 0.4, lerp(rock, smooth, amount));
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
    let width = Math.max(0, open * (1 + 0.22 * nCrack(track * 5 + 30, v * 3.1)) * (1 - sealed));
    // Frost has opened the cracks of the mixed pitches unevenly.
    let flare = width * smoothstep(11, 12, v) * (0.18 + 0.16 * nCrack(track * 7 + 60, v * 1.7));
    for (const p of CRACK_PLACEMENTS) {
      const up = v - p.v;
      if (p.track !== track || Math.abs(up) > PLACEMENT_REACH) continue;
      const near = smoothstep(PLACEMENT_REACH, PLACEMENT_REACH * 0.6, Math.abs(up));
      const shaped = p.suits !== "tricam" ? p.width * (1 + 0.6 * smoothstep(0.01, 0.13, up) + 0.25 * smoothstep(-0.05, -0.2, up)) : p.width * (1 + 0.15 * smoothstep(0.05, 0.25, Math.abs(up)));
      width = lerp(width, shaped, near);
      flare = lerp(flare, { nut: 0, hex: 0.1, tricam: 0.5 }[p.suits] * shaped, near);
    }
    return { u, width, depth: t.depth * smoothstep(0, 0.015, width), flare };
  };
  // A crack's line depends on the height only, and the mesh asks for the same
  // height a whole row at a time.
  const lastCrack = TRACKS.map(() => ({ v: NaN, crack: { u: 0, width: 0, depth: 0, flare: 0 } }));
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
      if (d >= half) continue;
      // Sloping walls where it flares, then the back.
      const deep = half - c.flare / 2;
      w -= c.depth * (d > deep ? 0.75 * clamp01((half - d) / Math.max(1e-4, c.flare / 2)) : 1 - 0.25 * (d / deep));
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

  const hornForms = HORNS.map((h, i) => createHornForm(h, hullHeightAt, seed + 700 + i));
  const horns = HORNS.map((h, i): HornFeature => {
    const form = hornForms[i];
    const outline = form.ring(form.slingAt);
    const size = (axis: 0 | 2) => Math.max(...outline.map((p) => p[axis])) - Math.min(...outline.map((p) => p[axis]));
    const middle = (axis: 0 | 2) => (Math.max(...outline.map((p) => p[axis])) + Math.min(...outline.map((p) => p[axis]))) / 2;
    return {
      kind: "horn",
      id: `horn-${i}`,
      shape: h.shape,
      position: pointAt(h.u, h.v),
      normal: normalAt(h.u, h.v),
      width: size(0),
      depth: size(2),
      height: form.tip[1] - form.ring(0)[0][1],
      tip: form.tip,
      sling: { v: h.v, centre: [middle(0), h.v, middle(2)], gap: form.gap, outline },
    };
  });
  const ledges = LEDGES.map((l, i): LedgeFeature => {
    const mid = clamp((l.from + l.to) / 2, -1, 1);
    return { kind: "ledge", id: `ledge-${i}${l.belay ? "-belay" : ""}`, position: pointAt(mid, l.v - 0.05), normal: normalAt(mid, l.v - 0.05), from: l.from, to: l.to, depth: l.depth };
  });
  const bolts = BOLT_SITES.map(
    (b, i): BoltFeature => ({ kind: "bolt", id: b.name ?? `bolt-${i}`, ...(b.name && { name: b.name }), position: pointAt(b.u, b.v), normal: normalAt(b.u, b.v), clearance: b.clearance }),
  );

  /** A point part-way in on one wall of a crack, and the way that wall faces. */
  const onCrackWall = (c: Crack, v: number, side: -1 | 1, share: number): { position: Vec3; normal: Vec3 } => {
    const u = c.u + side * (c.width / 2 - (c.flare / 2) * share);
    return {
      position: [u, v, hullHeightAt(c.u + side * (c.width / 2), v) - 0.75 * c.depth * share],
      normal: normalize3([-side * 0.75 * c.depth, 0, c.flare / 2]),
    };
  };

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
      flare: c.flare,
    };
  };

  const placements = CRACK_PLACEMENTS.map((p): CrackFeature => {
    const crack = crackFeature(p.track, p.v)!;
    const c = crackAt(p.track, p.v);
    if (p.suits === "nut") return crack;
    if (p.suits === "hex") {
      return { ...crack, constriction: { position: crack.position, width: c.width, above: crackAt(p.track, p.v + 0.14).width } };
    }
    const side = p.pocket ?? 1;
    return { ...crack, pocket: { ...onCrackWall(c, p.v, side, 0.3), ...POCKET, wall: side < 0 ? "left" : "right" } };
  });
  const edges = EDGES.map((e, i): EdgeFeature => {
    const l = Math.hypot(1, e.slope);
    const v = e.v - 0.008;
    return { kind: e.use, id: `${e.use}-${i}`, position: pointAt(e.u, v), normal: normalAt(e.u, v), direction: [1 / l, e.slope / l], length: e.length, depth: e.depth };
  });
  const icePatches = ICE_PATCHES.map((p, i): IcePatchFeature => {
    // Where the pick should go: the thickest ice in the patch.
    let best = { u: p.u, v: p.v, thickness: -1 };
    for (let a = -4; a <= 4; a++) {
      for (let b = -4; b <= 4; b++) {
        const [u, v] = [p.u + (a / 8) * p.halfWidth, p.v + (b / 8) * p.halfHeight];
        const thickness = iceThicknessAt(u, v);
        if (thickness > best.thickness + 1e-4) best = { u, v, thickness };
      }
    }
    return { kind: "ice-patch", id: `ice-patch-${i}`, position: pointAt(best.u, best.v), normal: normalAt(best.u, best.v), thickness: best.thickness, halfWidth: p.halfWidth, halfHeight: p.halfHeight };
  });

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
      for (const p of placements) push(p, Math.hypot(p.position[0] - u, p.position[1] - v));
    }
    if (want("horn")) for (const h of horns) push(h, Math.hypot(h.position[0] - u, h.position[1] - v));
    if (want("bolt")) for (const b of bolts) push(b, Math.hypot(b.position[0] - u, b.position[1] - v));
    for (const f of [...edges, ...icePatches]) if (want(f.kind)) push(f, Math.hypot(f.position[0] - u, f.position[1] - v));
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
            { kind: "ice", id: `ice@${iu.toFixed(1)},${iv.toFixed(1)}`, position: pointAt(iu, iv), normal: normalAt(iu, iv), thickness, quiet: ice.quietAt(iu, iv) },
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
    ice,
    hornForms,
    featuresNear,
    horns,
    ledges,
    bolts,
    edges,
    icePatches,
    placements,
  };
}
