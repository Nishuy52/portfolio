// What a belay offers (the face) and what the climber carries (the rack).

import { hornFromSize, type FlakeShape, type HornShape, type StoneShape } from "./features";
import type { CamSpec, HexSpec, NutSpec, TricamSpec } from "./pieces";
import { seededRandom } from "./random";
import { NOMINAL_KN, type CordId } from "./strengths";
import type { BoltKind, CrackOrientation, Rating } from "./types";
import { add, normalize, scale, vec, type Vec3 } from "./vec";

export interface Crack {
  id: string;
  /** Lower (or left) end; the crack runs from here along crackDirection(). */
  start: Vec3;
  lengthM: number;
  widthMm: number;
  orientation: CrackOrientation;
  depthMm: number;
  /** Rock quality along the crack. */
  quality: Rating;
  /** Which pulls its constrictions would hold a nut against. */
  constriction: "none" | "down" | "up" | "both";
}

export interface Horn {
  id: string;
  /** Where the sling sits. */
  position: Vec3;
  shape: HornShape;
  quality: Rating;
}

/** A boulder wedged between two walls. */
export interface FaceStone {
  id: string;
  /** Middle of the stone. */
  position: Vec3;
  shape: StoneShape;
  wedging: Rating;
  rockQuality: Rating;
}

/** A large flake standing off the wall. */
export interface FaceFlake {
  id: string;
  /** Middle of the flake at the sling line. */
  position: Vec3;
  shape: FlakeShape;
  attachment: Rating;
  rockQuality: Rating;
}

export interface FaceBolt {
  id: string;
  position: Vec3;
  boltKind: BoltKind;
  condition: Rating;
}

export interface IcePatch {
  id: string;
  center: Vec3;
  widthM: number;
  heightM: number;
  thicknessCm: number;
  quality: Rating;
}

export type Terrain = "rock" | "mixed" | "ice";

export interface Face {
  /** On mixed ground the generator reaches for tricams and hexes before cams and nuts. */
  terrain?: Terrain;
  cracks: Crack[];
  horns: Horn[];
  bolts: FaceBolt[];
  ice: IcePatch[];
  chockstones: FaceStone[];
  flakes: FaceFlake[];
  /** Height of the ledge the belayer stands on; omit for a hanging belay. */
  ledgeY?: number;
}

/** Every entry is one physical item; list an item twice for doubles. */
export interface Rack {
  cams: CamSpec[];
  nuts: NutSpec[];
  hexes: HexSpec[];
  tricams: TricamSpec[];
  screwsCm: number[];
  /** Sewn slings, by nominal (laid flat) length. */
  slingsM: number[];
  /** Untied cords. */
  cordelettes: { lengthM: number; cord: CordId }[];
  lockers: number;
  nonLockers: number;
  /** Carries cord and a threading hook for V-threads. */
  vThreadKit: boolean;
}

/** Unit vector along a crack. "Diagonal" is taken as 45°, rising to the right. */
export function crackDirection(o: CrackOrientation): Vec3 {
  return o === "vertical" ? vec(0, 1, 0) : o === "horizontal" ? vec(1, 0, 0) : normalize(vec(1, 1, 0));
}

export const pointOnCrack = (c: Crack, s: number): Vec3 => add(c.start, scale(crackDirection(c.orientation), s));

// Sizes and ids follow the gear builder's models (src/lib/gear). Strengths:
// see STRENGTH_SOURCES.

/** Double-axle cams. Ranges are rounded, not any maker's exact figures. */
const CAMS: CamSpec[] = (
  [
    ["cam-14", 14, 23, 8],
    ["cam-16", 16, 27, 9],
    ["cam-20", 20, 34, 12],
    ["cam-24", 24, 41, 12],
    ["cam-30", 31, 52, 12],
    ["cam-37", 38, 65, 12],
    ["cam-51", 52, 88, 12],
    ["cam-67", 67, 114, 12],
  ] as const
).map(([id, minMm, maxMm, strengthKn]) => ({ id, label: `${minMm}-${maxMm} mm cam`, minMm, maxMm, strengthKn }));

const NUTS: NutSpec[] = (
  [
    [6, 8, 6],
    [8, 11, 6],
    [11, 14, 10],
    [14, 18, 10],
    [18, 23, 10],
    [23, 30, 10],
  ] as const
).map(([minMm, maxMm, strengthKn]) => ({ id: `nut-${minMm}`, label: `${minMm}-${maxMm} mm nut`, minMm, maxMm, strengthKn }));

const HEXES: HexSpec[] = (
  [
    // size, narrow min and max, wide max
    [3, 24, 25, 31],
    [4, 28, 30, 36],
    [5, 33, 35, 41],
    [6, 38, 41, 48],
    [7, 45, 48, 55],
    [8, 52, 55, 64],
    [9, 61, 64, 73],
  ] as const
).map(([size, min, max, wide]) => ({ id: `hex-${size}`, label: `size ${size} hex`, narrowMm: [min, max], wideMm: [wide - 0.6 * (max - min) - 1, wide], strengthKn: NOMINAL_KN.hex }));

const TRICAMS: TricamSpec[] = (
  [
    ["0.5", 16, 28, 8],
    ["1", 20, 30, 10],
    ["1.5", 26, 38, 14],
    ["2", 29, 41, 12],
    ["2.5", 32, 48, 14],
    ["3", 38, 54, 14],
  ] as const
).map(([size, minMm, maxMm, strengthKn]) => ({ id: `tricam-${size}`, label: `size ${size} tricam`, minMm, maxMm, strengthKn }));

export const DEFAULT_RACK: Rack = {
  cams: [...CAMS, ...CAMS],
  nuts: [...NUTS, ...NUTS],
  hexes: HEXES,
  tricams: TRICAMS,
  screwsCm: [22, 19, 16, 16, 13],
  slingsM: [0.6, 0.6, 1.2, 1.2, 2.4],
  // One for joining pieces, and a longer, stronger one that can go round a
  // stone or flake by itself.
  cordelettes: [
    { lengthM: 7, cord: "7mm" },
    { lengthM: 8, cord: "8mm" },
  ],
  lockers: 2,
  nonLockers: 12,
  vThreadKit: true,
};

/**
 * A random belay stance about 2.5 m wide above a ledge at y = 0. Deliberately
 * includes bad rock, old bolts and thin ice, so some faces have no good anchor.
 */
export function randomFace(seed: number, terrain: Terrain): Face {
  const random = seededRandom(seed);
  const between = (lo: number, hi: number) => lo + (hi - lo) * random();
  const int = (lo: number, hi: number) => Math.floor(between(lo, hi + 1));
  const pick = <T,>(xs: T[]): T => xs[int(0, xs.length - 1)];
  const quality = (): Rating => pick(["good", "good", "good", "good", "good", "good", "marginal", "poor"]);
  const many = <T,>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i + 1));
  const rock = terrain !== "ice";
  // Fist-sized spikes up to metre-wide blocks, more of them small than big.
  const randomHorn = (): HornShape => {
    const width = 0.08 + 0.92 * random() ** 2;
    return hornFromSize(width, width * between(0.35, 1), Math.max(0.04, width * between(0.4, 1.2)), between(0.005, 0.06), between(2, 5));
  };
  return {
    terrain,
    ledgeY: 0,
    cracks: many(rock ? int(2, terrain === "rock" ? 4 : 3) : 0, (i) => {
      const orientation = pick<CrackOrientation>(["vertical", "vertical", "horizontal", "diagonal"]);
      return {
        id: `crack-${i}`,
        orientation,
        start: vec(between(-0.9, 0.7), orientation === "vertical" ? between(0.2, 1) : between(0.8, 1.8), 0),
        lengthM: between(0.4, orientation === "vertical" ? 2 : 1),
        widthMm: between(8, 70),
        depthMm: between(40, 200),
        quality: quality(),
        constriction: pick(["none", "down", "up", "both"]),
      };
    }),
    horns: many(rock ? int(0, terrain === "mixed" ? 2 : 1) : 0, (i) => ({ id: `horn-${i}`, position: vec(between(-0.8, 0.8), between(1.3, 2.1), 0), quality: quality(), shape: randomHorn() })),
    // The same for big flakes, some of them thin, loose or slung high.
    flakes: many(rock && random() < 0.15 ? 1 : 0, (i) => ({
      id: `flake-${i}`,
      position: vec(between(-0.5, 0.5), between(1.4, 2), 0),
      shape: { width: between(0.3, 0.9), depth: between(0.08, 0.3), height: between(0.2, 1), gap: between(0, 0.1), root: between(0.2, 0.9) },
      attachment: quality(),
      rockQuality: quality(),
    })),
    // Now and then a stone wedged in a wide crack, from football-sized to a metre.
    chockstones: many(rock && random() < 0.2 ? 1 : 0, (i) => ({
      id: `stone-${i}`,
      position: vec(between(-0.5, 0.5), between(1.4, 2), 0),
      shape: { width: between(0.15, 1), depth: between(0.15, 0.6), height: between(0.15, 0.6), gap: between(0, 0.1) },
      wedging: quality(),
      rockQuality: quality(),
    })),
    bolts: many(rock ? pick([0, 0, 1, 2]) : 0, (i) => ({
      id: `bolt-${i}`,
      position: vec(between(-0.6, 0.6), between(1.4, 2.1), 0),
      boltKind: pick<BoltKind>(["expansion", "glue-in"]),
      condition: quality(),
    })),
    ice: many(terrain === "rock" ? 0 : terrain === "mixed" ? int(0, 1) : int(1, 2), (i) => ({
      id: `ice-${i}`,
      center: vec(between(-0.6, 0.6), between(1.4, 1.8), 0),
      widthM: between(0.4, 1.5),
      heightM: between(0.4, 1.5),
      thicknessCm: Math.round(between(12, 45)),
      quality: quality(),
    })),
  };
}
