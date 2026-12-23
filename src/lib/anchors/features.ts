// Horns, chockstones and flakes: rock features with a size, and whether a given sling
// or cord goes round them.

import { MASTER_KNOT_8MM_M, MASTER_KNOT_M, RIGGING_GEOMETRY } from "./rules";
import { CORDS } from "./strengths";
import type { MasterKnot, SoftGood } from "./types";

export type Point2 = readonly [number, number];

/** A horn, flake or block, in metres. The same fields the gear builder's Horn uses. */
export interface HornShape {
  /** Cross-section where the sling sits: (x across the face, z out of it). Hollows are bridged. */
  outline: readonly Point2[];
  /** From the sling line up to the tip. */
  height: number;
  /** Clear space behind it for the sling. */
  gap: number;
}

/** A boulder wedged between two walls, in metres. The same fields the gear builder's Chockstone uses. */
export interface StoneShape {
  /** Wall to wall. */
  width: number;
  /** Front to back. */
  depth: number;
  height: number;
  /** Clear space behind the stone at its narrowest. */
  gap: number;
}

/** A large flake standing off the wall, in metres. The same fields the gear builder's FlakeSize uses. */
export interface FlakeShape {
  /** Side to side and front to back at the sling line. */
  width: number;
  depth: number;
  /** Sling line up to the crest: what stops the sling lifting off. */
  height: number;
  /** Clear space behind it at the sling line. */
  gap: number;
  /** Sideways metres per metre up. */
  lean?: number;
  /** Sling line down to where its foot runs into the wall; default 0.85 of the height. */
  root?: number;
}

export const flakeRoot = (f: FlakeShape) => f.root ?? 0.85 * f.height;

/** A horn from overall sizes: `square` 2 is an oval, 5 boxy. */
export function hornFromSize(width: number, depth: number, height: number, gap = 0.04, square = 2.4): HornShape {
  const round = (x: number) => Math.sign(x) * Math.abs(x) ** (2 / square);
  const outline = Array.from({ length: 24 }, (_, i): Point2 => {
    const a = (i / 24) * Math.PI * 2;
    return [(round(Math.cos(a)) * width) / 2, (round(Math.sin(a)) * depth) / 2];
  });
  return { outline, height, gap };
}

const extent = (outline: readonly Point2[], k: 0 | 1) => Math.max(...outline.map((p) => p[k])) - Math.min(...outline.map((p) => p[k]));
export const hornSize = (h: HornShape) => ({ width: extent(h.outline, 0), depth: extent(h.outline, 1), height: h.height, girth: perimeter(convexHull(h.outline)) });

/** Vertical section through a stone: a box with its corners knocked off, as (z, y). */
export const stoneSection = (s: StoneShape): Point2[] =>
  [[1, 0.5], [0.5, 1], [-0.5, 1], [-1, 0.5], [-1, -0.5], [-0.5, -1], [0.5, -1], [1, -0.5]].map(([z, y]): Point2 => [(z * s.depth) / 2, (y * s.height) / 2]);

function convexHull(points: readonly Point2[]): Point2[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (ps: Point2[]) => {
    const out: Point2[] = [];
    for (const p of ps) {
      while (out.length > 1) {
        const [a, b] = [out[out.length - 2], out[out.length - 1]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}
const perimeter = (hull: Point2[]) => hull.reduce((l, p, i) => l + Math.hypot(p[0] - hull[(i + 1) % hull.length][0], p[1] - hull[(i + 1) % hull.length][1]), 0);

export interface Wrap {
  /** From the middle of the feature to where the strands meet (m). */
  reachM: number;
  /** Between the two strands where they meet (degrees). */
  strandAngleDeg: number;
}

/**
 * A loop of `loopM` pulled tight round an outline from in front. Worked in the
 * plane of the outline, ignoring the drop to the carabiner. Null if it does not
 * go round.
 */
function wrap(outline: readonly Point2[], loopM: number, pull: Point2): Wrap | null {
  const around = (reach: number) => convexHull([...outline, [pull[0] * reach, pull[1] * reach]]);
  const start = Math.max(...outline.map((p) => p[0] * pull[0] + p[1] * pull[1])) + 1e-6;
  if (perimeter(around(start)) >= loopM) return null;
  let lo = start;
  let hi = start + loopM;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (perimeter(around(mid)) < loopM) lo = mid;
    else hi = mid;
  }
  const hull = around(lo);
  const at: Point2 = [pull[0] * lo, pull[1] * lo];
  const i = hull.findIndex((p) => p[0] === at[0] && p[1] === at[1]);
  if (i < 0) return null;
  const [a, b] = [hull[(i + hull.length - 1) % hull.length], hull[(i + 1) % hull.length]];
  const angle = Math.abs(Math.atan2(a[1] - at[1], a[0] - at[0]) - Math.atan2(b[1] - at[1], b[0] - at[0])) * (180 / Math.PI);
  return { reachM: lo, strandAngleDeg: Math.min(angle, 360 - angle) };
}

const usable = (w: Wrap | null) => (w && w.strandAngleDeg <= RIGGING_GEOMETRY.maxStrandAngleDeg ? w : null);

/** Round a horn with one sewn sling, or null if it is too short, too wide-angled, or cannot get behind. */
export function slingHorn(horn: HornShape, slingM: number): Wrap | null {
  if (horn.gap < RIGGING_GEOMETRY.minHornGapM) return null;
  return usable(wrap(horn.outline, 2 * slingM, [0, 1]));
}

const diameterMm = (m: SoftGood) => (m.kind === "sling" ? 0 : CORDS[m.cord ?? "7mm"].diameterMm);

/** Loop length (laid flat) each arm or strand loses to the master-point knot. */
export const masterKnotM = (m: SoftGood, knot: MasterKnot) => (diameterMm(m) === 8 ? MASTER_KNOT_8MM_M : MASTER_KNOT_M)[knot];

/** Length of the tied or sewn loop laid flat (m). */
export function flatLengthM(m: SoftGood): number {
  return m.kind === "sling" ? m.lengthM : (m.lengthM - (RIGGING_GEOMETRY.cordeletteBendM * diameterMm(m)) / 7) / 2;
}

/** Clear space needed behind a stone or flake for both strands. */
const threadGapM = (m: SoftGood) => (m.kind === "sling" ? RIGGING_GEOMETRY.minSlingThreadGapM : (2 * diameterMm(m)) / 1000);
/** Two strands go round, each half the loop less what the knot takes. */
const strandM = (m: SoftGood, knot: MasterKnot) => flatLengthM(m) - 2 * masterKnotM(m, knot);

/** Round a flake: the doubled loop drops over it like a sling and is tied in front. */
export function slingFlake(flake: FlakeShape, material: SoftGood, knot: MasterKnot): Wrap | null {
  if (flake.gap < threadGapM(material) - 1e-9) return null;
  return usable(wrap(hornFromSize(flake.width, flake.depth, flake.height).outline, strandM(material, knot), [0, 1]));
}

/**
 * Round a chockstone: a bight goes down behind, both ends come together in
 * front and are tied as one.
 */
export function slingChockstone(stone: StoneShape, material: SoftGood, knot: MasterKnot): Wrap | null {
  if (stone.gap < threadGapM(material) - 1e-9) return null;
  const down = Math.hypot(1, 0.45);
  return usable(wrap(stoneSection(stone), strandM(material, knot), [0.45 / down, -1 / down]));
}
