/**
 * Where the climber stops to place protection or build a belay (SPEC §16b):
 * the rock or ice feature each one goes on, and where the eye is meanwhile.
 * The stretch of scroll kept clear of cards for each is
 * `scheduleOf(layout).placements` (journey.ts); the ids are the same.
 */

import { BOLT_AT, type Face, type FaceFeature } from "./face";
import { type Vec3, lerp, smoothstep } from "./math";
import { BELAY_AT, CREST_Y, RIDGE_HEADING, crestRise, crestX, fromRidge, toRidge } from "./massif";
import { type Ridge, type RidgeFeature, createRidge, ridgeHeight } from "./ridge";

export type PlacementKind = "protection" | "progress-capture" | "belay";
export type Piece = "nut" | "cam" | "hex" | "tricam" | "ice-screw" | "sling" | "bolt" | "progress-capture";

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
  "simul-glacier": { kind: "progress-capture", suits: ["bolt", "progress-capture"], ...BOLT_AT["simul-glacier"], eyeV: 16.95 },
  "p4-protection": { kind: "protection", suits: ["tricam"], u: 0, v: 21.35, eyeV: 21.4 },
  "p4-belay": { kind: "belay", suits: ["ice-screw", "ice-screw"], u: 0.15, v: 25.5, eyeV: 25.4 },
  "p5-protection": { kind: "protection", suits: ["ice-screw"], u: 0.15, v: 26.5, eyeV: 26.5 },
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

/** Which of the "On lead" cards are read at a stop, while the climber places
 *  a piece beside them; the others are walked past. Every other one: change
 *  it here for more or fewer. */
export function isStop(i: number): boolean {
  return i % 2 === 0;
}
/** The side of the view each card is on, -1 left. At a stop the work is on
 *  the other, and those take turns. */
export function leadSide(i: number): 1 | -1 {
  return ([1, -1, -1, 1] as const)[i % 4];
}

export interface RidgeSite {
  /** The first is the slung boulder where the ridge is gained. */
  id: "simul-ridge" | `ridge-placement-${number}`;
  suits: readonly Piece[];
  feature: RidgeFeature;
  /** Which "On lead" card is read here, and its side of the view; the work is
   *  on the other side. */
  card?: { index: number; side: 1 | -1 };
  /** Distance along the ridge of the eye. */
  eyeAt: number;
}
export interface RidgePlan {
  /** Distance from the eye to a card being read. */
  reading: number;
  /** For each card, where the climber reads it from; along the ridge. At a
   *  stop that is where the piece is placed from. */
  stands: readonly number[];
  /** The progress capture, before the first card. */
  capture: RidgeSite;
  sites: readonly RidgeSite[];
}

/** Along the ridge, the first and last card are read about here, and the
 *  belay is there. */
const CARDS = { from: 5.7, to: 19 } as const;
export const BELAY_STAND = BELAY_AT;
/** The eye is this far short of what it works on, and this high over the
 *  crest, leaning out to within `side` of it: crouching, within arm's
 *  reach. */
const WORK = { back: 0.62, eye: 1.12, side: 0.6 } as const;

let ridge: Ridge | undefined;
/** The generated ridge, shared by everything that touches it. */
export function getRidge(): Ridge {
  return (ridge ??= createRidge());
}

const plans = new Map<number, RidgePlan>();
/** Where on the ridge each of `n` cards is read, and what is protected
 *  at the stops: horns and cracks in turn. */
export function ridgePlan(n: number): RidgePlan {
  const known = plans.get(n);
  if (known) return known;
  const { horns, cracks } = getRidge();
  const reach = (f: RidgeFeature) => -toRidge(f.position)[2] - WORK.back;
  const boulder = horns.find((h) => h.id === "ridge-horn-0")!;
  const capture: RidgeSite = { id: "simul-ridge", suits: ["sling", "progress-capture"], feature: boulder, eyeAt: reach(boulder) - 0.45 };
  const spacing = n > 1 ? (CARDS.to - CARDS.from) / (n - 1) : 5;
  const reading = Math.min(2.8, 0.62 * spacing);
  const stands: number[] = [];
  const sites: RidgeSite[] = [];
  for (let i = 0; i < n; i++) {
    const at = CARDS.from + i * spacing;
    if (!isStop(i)) {
      stands.push(at);
      continue;
    }
    // The nearest good one: horns that are big enough, and cracks a hand's
    // width up.
    const miss = (f: RidgeFeature) => Math.abs(reach(f) - at);
    const wanted: RidgeFeature[] = sites.length % 2 ? cracks.filter((c) => c.id.endsWith("@0.8")) : horns.filter((h) => h !== boulder && h.width > 0.4);
    const feature = wanted.reduce((a, b) => (miss(b) < miss(a) ? b : a));
    const eyeAt = reach(feature);
    stands.push(eyeAt);
    sites.push({ id: `ridge-placement-${sites.length + 1}`, suits: feature.kind === "horn" ? ["sling"] : ["width" in feature && feature.width > 0.034 ? "cam" : "nut"], feature, card: { index: i, side: leadSide(i) }, eyeAt });
  }
  const made = { reading, stands, capture, sites };
  plans.set(n, made);
  return made;
}

/** How the eye looks at a feature on the ridge: turn from the ridge's axis
 *  (left +), tilt, height over the crest and lean to the side. */
export function gazeAt(site: RidgeSite): { aside: number; pitch: number; eye: number; lean: number } {
  const [x, y, z] = toRidge(site.feature.position);
  // The capture is seen standing, beside the heading of the section.
  const standing = site.id === "simul-ridge";
  const eye = standing ? 1.35 : WORK.eye;
  const off = x - crestX(site.eyeAt);
  const lean = Math.sign(off) * Math.max(0, Math.abs(off) - (standing ? 1 : WORK.side));
  const dx = off - lean;
  const dz = Math.max(0.35, -site.eyeAt - z);
  const ground = crestHeightAt(site.eyeAt);
  return { aside: -Math.atan2(dx, dz) + (standing ? 0.3 : 0), pitch: Math.atan2(y - ground - eye, Math.hypot(dx, dz)), eye, lean };
}


/** Height of the crest underfoot. */
export function crestHeightAt(s: number): number {
  return CREST_Y + crestRise(s);
}

/** What the stop `id` is on: for a belay, the best few pieces. */
export function siteFeatures(id: WallSiteId | RidgeSite["id"] | "last-belay", face: Face, cards: number): (FaceFeature | RidgeFeature)[] {
  if (id === "last-belay") return [getRidge().flake];
  if (id in WALL_SITES) return wallFeatures(face, id as WallSiteId);
  const { capture, sites } = ridgePlan(cards);
  return [capture, ...sites].filter((s) => s.id === id).map((s) => s.feature);
}

/* ---------- the second ---------- */

/** The second climbs the last of the ridge while the view pulls back from
 *  the leader: from and to, along the ridge. */
export const SECOND_WAY = { from: BELAY_AT - 6.5, to: BELAY_AT - 2.6 } as const;

export interface SecondPose {
  /** On the crest, stage metres. */
  feet: Vec3;
  /** The way they face, radians left of -z; and the slope under them, up +. */
  heading: number;
  slope: number;
  /** Ground an arm's length to either side, stage height. */
  left: number;
  right: number;
}

/** The second at `s` along the ridge: on the line the leader took. */
export function secondPoseAt(s: number): SecondPose {
  const x = crestX(s);
  const ahead = 0.4;
  const side = (off: number) => ridgeHeight(x + off, s);
  return {
    feet: fromRidge([x, ridgeHeight(x, s), -s]),
    heading: RIDGE_HEADING - Math.atan2(crestX(s + ahead) - x, ahead),
    slope: Math.atan2(crestHeightAt(s + ahead) - crestHeightAt(s), ahead),
    left: side(-0.45),
    right: side(0.45),
  };
}

/** The rope from the Munter to the second at `s`: straight where it can be,
 *  and otherwise laid over the crest. Stage metres. */
export function ropeToSecond(s: number): Vec3[] {
  const from = toRidge(getRidge().stance.masterPoint);
  const n = 40;
  return Array.from({ length: n + 1 }, (_, i) => {
    const at = lerp(-from[2], s, i / n);
    // Over to the crest first, then along it.
    const x = lerp(crestX(at), from[0], smoothstep(-from[2] - 1.6, -from[2], at));
    return fromRidge([x, Math.max(lerp(from[1], crestHeightAt(s) + 1, i / n), ridgeHeight(x, at) + 0.04), -at]);
  });
}
