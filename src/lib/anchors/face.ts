// What a belay offers (the face) and what the climber carries (the rack).

import type { CamSpec, NutSpec } from "./pieces";
import { seededRandom } from "./random";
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
  position: Vec3;
  quality: Rating;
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

export interface Face {
  cracks: Crack[];
  horns: Horn[];
  bolts: FaceBolt[];
  ice: IcePatch[];
  /** Height of the ledge the belayer stands on; omit for a hanging belay. */
  ledgeY?: number;
}

/** Every entry is one physical item; list an item twice for doubles. */
export interface Rack {
  cams: CamSpec[];
  nuts: NutSpec[];
  screwsCm: number[];
  /** Sewn slings, by nominal (laid flat) length. */
  slingsM: number[];
  /** Untied cord lengths. */
  cordelettesM: number[];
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

/** Generic double-axle cam sizes. Ranges are rounded and approximate, not any maker's figures. */
const CAMS: CamSpec[] = [
  { id: "cam-14", label: "14-23 mm cam", minMm: 14, maxMm: 23 },
  { id: "cam-16", label: "16-27 mm cam", minMm: 16, maxMm: 27 },
  { id: "cam-20", label: "20-34 mm cam", minMm: 20, maxMm: 34 },
  { id: "cam-24", label: "24-41 mm cam", minMm: 24, maxMm: 41 },
  { id: "cam-30", label: "30-52 mm cam", minMm: 30, maxMm: 52 },
  { id: "cam-37", label: "37-65 mm cam", minMm: 37, maxMm: 65 },
  { id: "cam-51", label: "51-88 mm cam", minMm: 51, maxMm: 88 },
];

const NUTS: NutSpec[] = [
  { id: "nut-6", label: "6-8 mm nut", minMm: 6, maxMm: 8 },
  { id: "nut-8", label: "8-11 mm nut", minMm: 8, maxMm: 11 },
  { id: "nut-11", label: "11-14 mm nut", minMm: 11, maxMm: 14 },
  { id: "nut-14", label: "14-18 mm nut", minMm: 14, maxMm: 18 },
  { id: "nut-18", label: "18-23 mm nut", minMm: 18, maxMm: 23 },
  { id: "nut-23", label: "23-30 mm nut", minMm: 23, maxMm: 30 },
];

export const DEFAULT_RACK: Rack = {
  cams: [...CAMS, ...CAMS],
  nuts: [...NUTS, ...NUTS],
  screwsCm: [22, 17, 17, 13],
  slingsM: [0.6, 0.6, 1.2, 1.2, 2.4],
  cordelettesM: [7],
  lockers: 2,
  nonLockers: 12,
  vThreadKit: true,
};

export type Terrain = "rock" | "mixed" | "ice";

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
  return {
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
    horns: many(rock ? int(0, terrain === "mixed" ? 2 : 1) : 0, (i) => ({ id: `horn-${i}`, position: vec(between(-0.8, 0.8), between(1.3, 2.1), 0), quality: quality() })),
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
