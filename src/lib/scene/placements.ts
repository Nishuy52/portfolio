/**
 * Where the climber stops to place protection or build a belay (SPEC §16b):
 * the rock or ice feature each one goes on, and where the eye is meanwhile.
 * The stretch of scroll kept clear of cards for each is
 * `scheduleOf(layout).placements` (journey.ts); the ids are the same.
 */

import { BOLT_AT, type Face, type FaceFeature } from "./face";
import { type Vec3, normalize3, turnBy } from "./math";
import { BELAY_AT, CREST_Y, RIDGE_HEADING, crestRise, crestX, fromRidge, toRidge, turnFromRidge } from "./massif";
import { ropeOverCrest } from "./tautRope";
import { type FlakeFeature, type HornShapeData, type Ridge, type RidgeFeature, type RidgeHornFeature, createRidge, ridgeHeight } from "./ridge";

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
  /** Leaning out this much further than an arm's length, metres. */
  back?: number;
  /** The eye is this far right of the feature: 0.14 m if not given. */
  beside?: number;
}

/** Where the climber looks during a stop: share of the stop, tilt in radians,
 *  and on a wall the turn of the head to the left. Down at the hands as they
 *  work, and back up. */
export type Glance = readonly (readonly [share: number, pitch: number, yaw?: number])[];
/** Leaning in to the work, crouching to it where it is low: share of the stop,
 *  and how far the eye moves, metres, in the axes of the look: right, up and
 *  (-) forward. It starts from upright, keeps the last to the end of the stop,
 *  and straightens up on the way on. */
export type Lean = readonly (readonly [share: number, right: number, up: number, z: number])[];
const downTo = (pitch: number): Glance => [[0, -0.06], [0.14, -0.08], [0.55, pitch], [1, pitch]];
/** The first part of a stop: what comes after it has the rest. */
const upTo = <T extends readonly [number, ...number[]]>(share: number, steps: readonly T[]) => steps.map(([s, ...rest]) => [s * share, ...rest]) as unknown as T[];
/** At the belay plate: tilt, and turn to the left. (Where the card is on the
 *  right the head starts back a little before the end.) */
const PLATE_LOOK = [-0.38, 0.54] as const;
const SCREW: Glance = [[0, -0.06], [0.1, -0.03], [0.26, 0.06], [0.62, 0.06], [0.92, -0.4], [1, -0.4]];
const LOOKS: Readonly<Record<string, { glance?: Glance; lean?: Lean; feet?: Vec3 }>> = {
  "p1-protection": { glance: downTo(-0.6), lean: [[0.1, 0, 0, 0], [0.45, -0.02, -0.08, -0.17], [0.68, -0.02, -0.1, -0.17], [0.86, 0, -0.26, -0.16]] },
  // The sling goes over a ledge, and is clipped below it.
  "p1-protection-2": { glance: [...downTo(-0.5).slice(0, 3), [0.6, -0.5], [0.85, -0.95], [1, -0.95]], lean: [[0.6, 0, 0, 0], [0.85, 0, -0.05, 0]] },
  // The long sling hangs low.
  "p2-protection": { glance: [...downTo(-0.5).slice(0, 3), [0.72, -0.5], [0.86, -0.72], [1, -0.72]] },
  // Up at the first piece, and down with the hands from one to the next.
  "p2-belay": {
    glance: [[0, 0.3], [0.08, 0.42], [0.13, 0.41], [0.21, 0.21], [0.29, 0.15], [0.48, 0.08], [0.6, -0.26], [0.7, -0.26], [0.86, ...PLATE_LOOK], [0.92, ...PLATE_LOOK], [1, -0.36, 0.2]],
    lean: [...upTo(0.7, [[-0.06, 0, 0, 0], [0.08, -0.03, 0.02, -0.26], [0.17, -0.03, 0.02, -0.26], [0.5, -0.03, 0, -0.19], [1, -0.03, 0, -0.19]]), [0.86, 0.137, -0.194, -0.17]],
  },
  "p3-protection": { glance: downTo(-0.45), lean: [[0.1, 0, 0, 0], [0.55, -0.02, -0.06, -0.11]] },
  "p3-protection-2": { glance: downTo(-0.5), lean: [[0, 0, 0, 0], [0.2, -0.04, 0, -0.2], [0.45, -0.04, -0.03, -0.28], [0.68, -0.04, -0.04, -0.28], [0.86, -0.04, -0.15, -0.26]] },
  "simul-glacier": { lean: [[0.05, 0, 0, 0], [0.5, -0.02, 0.05, -0.1]] },
  "p4-protection": { glance: downTo(-0.55), lean: [[0.1, 0, 0, 0], [0.55, -0.02, -0.06, -0.11]] },
  // Level while the crank goes round, high over the screw; then the draw.
  "p4-protection-2": { glance: SCREW },
  "p5-protection": { glance: SCREW },
  "p5-protection-2": { glance: SCREW },
  "p5-protection-3": { glance: SCREW },
  // Up to the block and upright as the sling goes over the top, then near
  // enough for both arms round it; back a little to
  // clip, down with the pulley as it is let down and tried; and back.
  "simul-ridge": { glance: [[0, -0.362], [0.05, -0.25], [0.17, -0.25], [0.3, -0.62], [0.584, -0.62], [0.667, -0.55], [0.755, -0.7], [0.838, -0.7], [0.983, -0.362], [1, -0.362]], feet: [0.12, 0, -0.5], lean: [[-0.4, 0, 0, 0], [0.05, 0.534, 0.1, -0.706], [0.17, 0.534, 0.1, -0.706], [0.3, 0.318, 0.03, -0.725], [0.609, 0.318, 0.03, -0.725], [0.642, 0.19, -0.1, -0.745], [0.675, 0.06, -0.26, -0.84], [0.755, 0.06, -0.26, -0.84], [1, 0.04, -0.08, -0.3]] },
  "ridge-placement-1": { glance: [[0, -0.5], [0.11, -0.1], [0.2, -0.1], [0.36, -0.7], [0.565, -0.7], [0.636, -0.5], [1, -0.5]], lean: [[-0.14, 0, 0, 0], [0.05, 0.018, -0.12, -0.481], [0.565, 0.018, -0.12, -0.481], [0.636, 0, -0.12, -0.33]] },
  "ridge-placement-2": { lean: [[0.02, 0, 0, 0], [0.3, 0, -0.15, -0.22], [0.56, 0, -0.17, -0.22], [0.8, 0, -0.4, -0.25]] },
  // Up as the cord goes over the flake; the flake and the summit together;
  // then in to the hands, up at the knot and down to the hitch. Nearer for
  // the throw as well.
  "last-belay": { glance: [[0, 0.48], [0.1, 0.46], [0.2, 0.052], [0.3, 0.052], [0.41, -0.22], [0.485, -0.22], [0.62, -0.65], [1, -0.65]], lean: [[-0.12, 0, 0, 0], [0.04, 0.18, 0, -0.31], [0.13, 0.18, 0, -0.31], [0.21, 0, 0, 0], [0.3, 0, 0, 0], [0.5, 0.05, -0.37, -0.75]] },
};
/** None: the look is straight at the feature all through. */
export const glanceOf = (id: string): Glance | undefined => LOOKS[id]?.glance;
export const leanOf = (id: string): Lean | undefined => LOOKS[id]?.lean;
/** How much of the lean is steps: the feet go this far, in the same axes. */
export const stepsOf = (id: string): Vec3 => LOOKS[id]?.feet ?? [0, 0, 0];

export const WALL_SITES = {
  "p1-protection": { kind: "protection", suits: ["nut"], u: 0, v: 2.0, eyeV: 2.05 },
  "p1-protection-2": { kind: "protection", suits: ["cam"], u: 0, v: 5.2, eyeV: 5.2 },
  // The card of P1 is read here, that of P2 at the belay, of P3 at the hex,
  // of P4 at the short screw and of P5 at the second long one.
  "p2-protection": { kind: "protection", suits: ["cam"], u: 0, v: 8.3, eyeV: 8.3, beside: -0.1 },
  "p2-belay": { kind: "belay", suits: ["cam", "nut", "nut"], u: 0, v: 11.4, eyeV: 11.3 },
  "p3-protection": { kind: "protection", suits: ["tricam"], u: 0, v: 13.35, eyeV: 13.4 },
  "p3-protection-2": { kind: "protection", suits: ["hex"], u: 0, v: 15.55, eyeV: 15.6, back: 0.13 },
  "simul-glacier": { kind: "progress-capture", suits: ["bolt", "progress-capture"], ...BOLT_AT["simul-glacier"], eyeV: 16.95 },
  "p4-protection": { kind: "protection", suits: ["tricam"], u: 0, v: 21.35, eyeV: 21.4 },
  "p4-protection-2": { kind: "protection", suits: ["ice-screw"], u: 0.08, v: 23.45, eyeV: 23.45, beside: 0.02 },
  "p5-protection": { kind: "protection", suits: ["ice-screw"], u: 0.15, v: 26.6, eyeV: 26.57 },
  "p5-protection-2": { kind: "protection", suits: ["ice-screw"], u: 0.15, v: 29.1, eyeV: 29.1, beside: 0.06 },
  "p5-protection-3": { kind: "protection", suits: ["ice-screw"], u: 0, v: 31.4, eyeV: 31.33, beside: -0.06 },
} as const satisfies Record<string, Omit<WallSite, "id">>;
export type WallSiteId = keyof typeof WALL_SITES;
export const wallSite = (id: WallSiteId): Omit<WallSite, "id"> => WALL_SITES[id];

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
/** How long each stop on the ridge is, in screens: slinging a block takes
 *  the longest, both hands go round it. */
export const RIDGE_STOPS = { capture: 1.2, sling: 1.02, piece: 0.68 } as const;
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
    // The nearest good one: a free-standing block of a size to sling, or a
    // crack a hand's width up.
    const miss = (f: RidgeFeature) => Math.abs(reach(f) - at);
    const wanted: RidgeFeature[] = sites.length % 2 ? cracks.filter((c) => c.id.endsWith("@0.8")) : horns.filter((h) => h !== boulder && h.shape === "block" && h.width < 0.7);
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
 *  (left +), tilt as the stop begins, height over the crest and lean to the side. */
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
  const pitch = glanceOf(site.id)?.[0][1] ?? Math.atan2(y - ground - eye, Math.hypot(dx, dz));
  return { aside: -Math.atan2(dx, dz) + (standing ? 0.3 : 0), pitch, eye, lean };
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

/** The way of the second, as the people drawing takes it (its ScramblePath):
 *  the line the leader took, `s` metres from where they start. */
export interface ScramblePath {
  length: number;
  /** A point on the crest, the way they face (radians left of -z), and how
   *  steeply it climbs (radians). */
  at(s: number): { position: Vec3; heading: number; slope: number };
  /** Top of the rock, blocks and all. */
  heightAt(x: number, z: number): number;
  /** The rope from their knot to the leader's hitch, in `n` parts, `sag`
   *  deep. */
  rope(from: Vec3, to: Vec3, n: number, sag: number): Vec3[];
}
export const SECOND_PATH: ScramblePath = {
  length: SECOND_WAY.to - SECOND_WAY.from,
  at(q) {
    const s = SECOND_WAY.from + q;
    const x = crestX(s);
    const ahead = 0.4;
    return {
      position: fromRidge([x, ridgeHeight(x, s), -s]),
      heading: RIDGE_HEADING - Math.atan2(crestX(s + ahead) - x, ahead),
      slope: Math.atan2(crestHeightAt(s + ahead) - crestHeightAt(s), ahead),
    };
  },
  heightAt: (x, z) => getRidge().topAt(x, z),
  rope: ropeOverCrest,
};

/** The rope from the Munter to the second at `s`: straight where it can be,
 *  and otherwise laid over the crest. Stage metres. */
export function ropeToSecond(s: number): Vec3[] {
  return ropeOverCrest(getRidge().stance.masterPoint, fromRidge([crestX(s), crestHeightAt(s) + 1, -s]), 40);
}

/* ---------- ropes ---------- */

/** The rope through the pulley where the ridge is gained, stage metres. It
 *  comes from the second along the crest and leaves along it. */
export interface CaptureRope {
  /** Unit direction of the crest at the boulder, level, the way on. */
  along: Vec3;
  /** Three metres before the pulley, at it, and three metres on. */
  from: Vec3;
  through: Vec3;
  to: Vec3;
}
export function captureRope(): CaptureRope {
  const f = getRidge().horns.find((h) => h.id === "ridge-horn-0")!;
  const s = -toRidge(f.sling.centre)[2];
  const on = 0.6;
  const over = (at: number): Vec3 => fromRidge([crestX(at), crestHeightAt(at) + 0.85, -at]);
  return {
    along: turnFromRidge(normalize3([crestX(s + on) - crestX(s - on), 0, -2 * on])),
    from: over(s - 3),
    // It hangs from the hitch, off the front of the rock.
    through: [f.position[0] + 0.07 * f.normal[0], f.position[1] - 0.2, f.position[2] + 0.07 * f.normal[2]],
    to: over(s + 3),
  };
}

/** Where a slung rock stands: gear is fitted in its own frame, with the
 *  origin in the middle of it at the sling line and +y straight up, and then
 *  placed at `position`, turned by `turn` about the vertical. */
export interface RockPlace {
  shape: HornShapeData;
  position: Vec3;
  /** Radians about +y. */
  turn: number;
}
function placeOf(f: RidgeHornFeature | FlakeFeature): RockPlace {
  return { shape: getRidge().hornShapeOf(f.id), position: f.sling.centre, turn: Math.atan2(f.normal[0], f.normal[2]) };
}
/** A point of the stage in a rock's own frame. */
function intoRock({ position, turn }: RockPlace, p: Vec3): Vec3 {
  return turnBy(-turn, p.map((v, i) => v - position[i]) as Vec3);
}

/** The slung boulder where the ridge is gained, for the cinched sling and the
 *  progress capture: its sections, its place, and in its frame the rope about
 *  three metres either side, towards the second (`from`) and towards the
 *  leader (`to`), on the way both of them take. */
export function captureBoulder(): RockPlace & { line: { from: Vec3; to: Vec3 } } {
  const rock = placeOf(getRidge().horns.find((h) => h.id === "ridge-horn-0")!);
  const { from, to } = captureRope();
  return { ...rock, line: { from: intoRock(rock, from), to: intoRock(rock, to) } };
}

/** The flake of the last belay, in the same form. */
export const belayFlake = (): RockPlace => placeOf(getRidge().flake);

/** The leader's rope past a slung horn, in the horn's own frame
 *  (`Ridge.hornShapeOf`: x right, y up from the sling line, z out along its
 *  normal): from the runner before it, to the harness as they climb on. */
export function ropePast(id: RidgeSite["id"], cards: number): { from: Vec3; to: Vec3[] } | null {
  const { capture, sites } = ridgePlan(cards);
  const all = [capture, ...sites];
  const i = all.findIndex((s) => s.id === id);
  const f = all[i]?.feature;
  if (f?.kind !== "horn") return null;
  const rock = placeOf(f);
  const local = (p: Vec3) => intoRock(rock, p);
  const harness = (s: number) => fromRidge([crestX(s), crestHeightAt(s) + 0.95, -s]);
  const s = -toRidge(f.position)[2];
  return { from: local(i > 0 ? all[i - 1].feature.position : harness(s - 6)), to: [0.5, 1, 2, 3, 4.5, 6].map((d) => local(harness(s + d))) };
}
