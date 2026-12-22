/**
 * Where the climber stops to place protection or build a belay (SPEC §16b):
 * the rock or ice feature each one goes on, and where the eye is meanwhile.
 * The stretch of scroll kept clear of cards for each is
 * `scheduleOf(layout).placements` (journey.ts); the ids are the same.
 */

import { BOLT_AT, type Face, type FaceFeature } from "./face";
import { type Ridge, type RidgeFeature, NOTCH_AT, createRidge, crestX, RIDGE_START } from "./ridge";

export type PlacementKind = "protection" | "simul-bolt" | "belay";
export type Piece = "nut" | "cam" | "hex" | "tricam" | "ice-screw" | "sling" | "bolt";

/** A stop on one of the walls. */
export interface WallSite {
  id: string;
  kind: PlacementKind;
  /** What the feature takes. A belay takes these, in this order. */
  suits: readonly Piece[];
  /** Middle of the feature. */
  u: number;
  v: number;
  /** Height of the eye while the hands are at work. */
  eyeV: number;
}

export const WALL_SITES = {
  "p1-protection": { kind: "protection", suits: ["nut"], u: 0, v: 2.0, eyeV: 2.05 },
  "p1-belay": { kind: "belay", suits: ["cam", "cam", "nut"], u: 0, v: 6.2, eyeV: 6.1 },
  "p2-protection": { kind: "protection", suits: ["cam"], u: 0, v: 7.2, eyeV: 7.2 },
  "p2-belay": { kind: "belay", suits: ["cam", "nut", "nut"], u: 0, v: 11.4, eyeV: 11.3 },
  "p3-protection": { kind: "protection", suits: ["hex"], u: 0, v: 12.15, eyeV: 12.2 },
  "simul-glacier": { kind: "simul-bolt", suits: ["bolt"], ...BOLT_AT["simul-glacier"], eyeV: 16.95 },
  "p4-protection": { kind: "protection", suits: ["tricam"], u: 0, v: 21.35, eyeV: 21.4 },
  "p4-belay": { kind: "belay", suits: ["ice-screw", "ice-screw"], u: 0.15, v: 25.5, eyeV: 25.4 },
  "p5-protection": { kind: "protection", suits: ["ice-screw"], u: 0.15, v: 26.5, eyeV: 26.5 },
  "simul-ridge": { kind: "simul-bolt", suits: ["bolt"], ...BOLT_AT["simul-ridge"], eyeV: 31.9 },
} as const satisfies Record<string, Omit<WallSite, "id">>;
export type WallSiteId = keyof typeof WALL_SITES;

/** The feature a wall site is on: for a belay, the best few near it. */
export function wallFeatures(face: Face, id: WallSiteId): FaceFeature[] {
  const { u, v, suits, kind } = WALL_SITES[id];
  const near = (radius: number, k: FaceFeature["kind"]) => face.featuresNear(u, v, radius, [k]);
  if (suits[0] === "bolt") return near(0.1, "bolt");
  const count = kind === "belay" ? suits.length : 1;
  const candidates = suits[0] === "ice-screw" ? near(0.8, "ice").sort((a, b) => ("quiet" in a && "quiet" in b ? b.quiet - a.quiet : 0)) : near(1.3, "crack");
  const chosen: FaceFeature[] = [];
  for (const f of candidates) {
    // Hexes and tricams need the crack that was shaped for them.
    if (suits[0] === "hex" && !("constriction" in f)) continue;
    if (suits[0] === "tricam" && !("pocket" in f)) continue;
    if (chosen.every((c) => Math.hypot(c.position[0] - f.position[0], c.position[1] - f.position[1]) > 0.28)) chosen.push(f);
    if (chosen.length === count) break;
  }
  return chosen;
}

/* ---------- along the ridge ---------- */

/** After which of `n` cards the climber stops to protect: every other one,
 *  and never after the last, where the belay is. */
export function protectsAfter(i: number, n: number): boolean {
  return i % 2 === 0 && i < n - 1;
}

export interface RidgeSite {
  id: `ridge-placement-${number}`;
  suits: readonly Piece[];
  feature: RidgeFeature;
  /** Distance along the ridge of the eye. */
  eyeAt: number;
}
export interface RidgePlan {
  /** Distance from the eye to a card being read. */
  reading: number;
  /** For each card, where the climber reads it from; along the ridge. */
  stands: readonly number[];
  sites: readonly RidgeSite[];
}

/** Along the ridge, the crest starts here and the belay is there. */
export const CREST_START = 1.4;
export const BELAY_STAND = NOTCH_AT - 1.75;
/** The eye is this far short of what it works on, and this high over the
 *  crest, leaning out to within `side` of it: crouching, within arm's
 *  reach. */
const WORK = { back: 0.5, eye: 0.92, side: 0.5 } as const;
/** Room along the ridge, in reading distances. */
const ROOM = { first: 0.55, plain: 0.8, protect: 1.3, last: 0.8 } as const;

let ridge: Ridge | undefined;
/** The generated ridge, shared by everything that touches it. */
export function getRidge(): Ridge {
  return (ridge ??= createRidge());
}

const plans = new Map<number, RidgePlan>();
/** Where on the ridge each of `n` cards is read, and what is protected
 *  between them: horns and cracks in turn. */
export function ridgePlan(n: number): RidgePlan {
  const known = plans.get(n);
  if (known) return known;
  let room: number = ROOM.first + ROOM.last;
  for (let i = 0; i < n - 1; i++) room += protectsAfter(i, n) ? ROOM.protect : ROOM.plain;
  const reading = Math.min(3.1, (BELAY_STAND - CREST_START) / room);
  const { horns, cracks } = getRidge();
  const stands: number[] = [];
  const sites: RidgeSite[] = [];
  let at = CREST_START + ROOM.first * reading;
  for (let i = 0; i < n; i++) {
    stands.push(at);
    if (!protectsAfter(i, n)) {
      at += ROOM.plain * reading;
      continue;
    }
    // Clear of the card behind, and well short of the next.
    const eye = at + ROOM.protect * reading * 0.52;
    const miss = (f: RidgeFeature) => {
      const off = RIDGE_START.z - f.position[2] - WORK.back - eye;
      const small = f.kind === "horn" ? Math.max(0, 0.3 - f.width) * 4 : 0;
      return Math.abs(off) + small;
    };
    const wanted: RidgeFeature[] = sites.length % 2 ? cracks.filter((c) => c.id.startsWith("ridge") && c.id.endsWith("@0.4")) : [...horns];
    const feature = wanted.reduce((a, b) => (miss(b) < miss(a) ? b : a));
    const eyeAt = Math.min(Math.max(RIDGE_START.z - feature.position[2] - WORK.back, eye - 0.18 * reading), eye + 0.18 * reading);
    sites.push({ id: `ridge-placement-${sites.length + 1}`, suits: feature.kind === "horn" ? ["sling"] : ["width" in feature && feature.width > 0.04 ? "cam" : "nut"], feature, eyeAt });
    at += ROOM.protect * reading;
  }
  const made = { reading, stands, sites };
  plans.set(n, made);
  return made;
}

/** How the eye looks at a feature on the ridge: turn (left +), tilt, height
 *  over the crest and lean to the side. */
export function gazeAt(site: RidgeSite): { aside: number; pitch: number; eye: number; lean: number } {
  const [x, y, z] = site.feature.position;
  const off = x - crestX(site.eyeAt);
  const lean = Math.sign(off) * Math.max(0, Math.abs(off) - WORK.side);
  const dx = off - lean;
  const dz = Math.max(0.35, RIDGE_START.z - site.eyeAt - z);
  const ground = getRidge().heightAt(crestX(site.eyeAt), RIDGE_START.z - site.eyeAt);
  return { aside: -Math.atan2(dx, dz), pitch: Math.atan2(y - ground - WORK.eye, Math.hypot(dx, dz)), eye: WORK.eye, lean };
}

