/**
 * The camera plan (SPEC §16) as a pure function of scroll progress, so it is
 * reversible by construction.
 *
 * First person:
 *   approach        the wide mountain; the climber walks in
 *   base            the one move in: up behind the climber at the foot of
 *                   the wall, through the back of their head, and out
 *                   through their eyes
 *   P1–P3           climbing; the view turns out over the valley for each
 *                   card, and back to the wall
 *   glacier         over the lip and across on foot, past the cards
 *   P4, P5          the upper wall, up to the ridge
 *   on lead         onto the ridge from the side and along it, past a card
 *                   per role, to the last belay
 *   still climbing  a look up at the summit; then the same move backwards,
 *                   to the climber on the ridge
 *
 * Progression: the wide mountain throughout, the climber moving up it.
 *
 * The scene damps progress itself, not the pose, so everything moves
 * together and with weight.
 */

import { CLIMBER_EYE, LEADER_AT_FOOT } from "./climberModel";
import { ARETE_U, WALL_BREAK, WALL_TOP, onStage } from "./face";
import { EYE_HEIGHT, GLACIER_WAY, READING_DISTANCE, cardStand } from "./glacier";
import { BELAY_AT, RIDGE_HEADING, RIDGE_WAY, SCRAMBLE, SUMMIT, crestX, fromRidge, wayHeightAt } from "./massif";
import { STAGE_SCALE } from "./scale";
import { type Vec3, clamp, clamp01, lerp, lerp3, normalize3, progressIn, smoothstep, turnBy } from "./math";
import { BELAY_FLAKE } from "./ridge";
import { type RidgeSite, WALL_SITES, type WallSiteId, crestHeightAt, SECOND_WAY, gazeAt, glanceOf, isStop, leadSide, leanOf, ridgePlan, wallSite } from "./placements";
import { type RouteLayout, SEGMENT_IDS, type SegmentId, layoutFromBoxes } from "./route";
import { type Knot, along, createTrack } from "./track";
import { type Trail, keyOf } from "./trail";

/** Which ground the first-person climber is on. */
export type Ground = "lower-wall" | "glacier" | "upper-wall" | "ridge";

export interface Journey {
  /** 0 = the wide mountain, 1 = first person. Between: moving in or out. */
  firstPerson: number;
  /** Position along the trail in key space (trail.ts). */
  trail: number;
  /** What the figure on the wide mountain is doing. */
  gait: "walk" | "climb";
  /** Which wide frame the camera is in, or comes from and goes to. */
  frame: "approach" | "end" | "progression";
  /** 0..1 within that wide frame, for a slow drift. */
  drift: number;

  /** The climber's eye, stage metres (x right, y up, -z into the mountain).
   *  On the walls it is `onStage` of a point off the face (face.ts). */
  eye: Vec3;
  /** How much of that is leaning in to the work at a stop: without it, the
   *  eye is where it is standing. */
  leaning: Vec3;
  /** Distance along the way: from the lip on the glacier, from where it is
   *  gained on the ridge. 0 elsewhere. */
  along: number;
  /** The way that is straight ahead, radians left of -z. */
  heading: number;
  /** Looking up (+) or down, radians. */
  pitch: number;
  /** 0 = facing the way of the climb, 1 = turned out to the left, -1 = to
   *  the right. */
  turn: number;
  /** Turned to the work at hand beside the crest, radians, left +. */
  aside: number;
  /** At a stop with a card, the work is moved over to one side of the view:
   *  1 = right, -1 = left. */
  work: number;
  /** Where the second is along the ridge (`SECOND_WAY`, metres); null until the
   *  view pulls back. */
  second: number | null;
  ground: Ground;
}

/* ---------- when ---------- */

/** One card on a wall: the view turns out over [out, read],
 *  holds still to `leave`, and is back by `back`. */
interface CardWindow {
  out: number;
  read: number;
  leave: number;
  back: number;
}

/** Positions of a card's edge, as screens past the middle of the viewport:
 *  its top at 98% and 65% of the height, its bottom at 42% and 8%. */
const CARD = { out: -0.48, read: -0.15, leave: 0.08, back: 0.42 } as const;
/** At an anchor the view is out before the card comes. */
const BELAY_CARD = { ...CARD, out: -0.84, read: -0.5 } as const;
/** The cards read at the anchor at the top of their pitch, while the second
 *  is belayed; the others half-way up. */
const AT_BELAY: Partial<Record<CardSegment, { belay: WallSiteId; next: WallSiteId }>> = {
  p1: { belay: "p1-belay", next: "p2-protection" },
  p2: { belay: "p2-belay", next: "p3-protection" },
  p4: { belay: "p4-belay", next: "p5-protection" },
};
/** Which way each card is: the looks alternate (SPEC §16a). The page puts
 *  the card on the same side (page.tsx). */
export const CARD_SIDE = { p1: "left", p2: "right", p3: "left", p4: "right", p5: "left" } as const satisfies Record<CardSegment, "left" | "right">;
const CARD_SEGMENTS = ["p1", "p2", "p3", "p4", "p5"] as const;
type CardSegment = (typeof CARD_SEGMENTS)[number];

export interface Schedule {
  /** The move in, and the move out. */
  flyIn: readonly [number, number];
  pullOut: readonly [number, number];
  cards: Readonly<Record<CardSegment, CardWindow>>;
  /** For every stop to place protection or build a belay (placements.ts), in
   *  order: the scroll kept for it. The view is still, on its feature. No
   *  card is on screen, except at the stops on the ridge, where it is beside
   *  the work. */
  placements: readonly PlacementRange[];
  /** Over the lip onto the glacier, and onto the ridge. */
  topOuts: readonly (readonly [number, number])[];
  /** Each glacier card is read over these. */
  items: readonly (readonly [number, number])[];
  /** And each "On lead" card on the ridge. */
  leads: readonly (readonly [number, number])[];
  /** At the foot of the scramble, half-way up it, and at the foot of the
   *  upper wall. */
  atScramble: number;
  midScramble: number;
  atUpperWall: number;
  /** On the glacier's edge, a look out at the sun coming up. */
  sunrise: CardWindow;
  /** On the ridge and turned along it; and at the last belay, looking up at
   *  the summit. */
  turned: number;
  lookUp: readonly [number, number];
}

export interface PlacementRange {
  id: WallSiteId | RidgeSite["id"] | "last-belay";
  from: number;
  to: number;
}

export function scheduleOf(layout: RouteLayout): Schedule {
  const sc = layout.screen;
  const cards = {} as Record<CardSegment, CardWindow>;
  let last = 0;
  for (const id of CARD_SEGMENTS) {
    const { top, bottom } = layout.cards[id];
    const at = AT_BELAY[id] ? BELAY_CARD : CARD;
    const w = { out: top + at.out * sc, read: top + at.read * sc, leave: bottom + at.leave * sc, back: bottom + at.back * sc };
    // Cards closer together than the turns need: share what there is.
    w.out = Math.max(w.out, last + 0.02 * sc);
    w.read = Math.max(w.read, w.out + 0.05 * sc);
    w.leave = Math.max(w.leave, w.read);
    cards[id] = w;
    last = w.back;
  }
  const split = (a: number, b: number, ...at: number[]) => at.map((t) => lerp(a, b, t));
  /** The ends of a run of steps from `a` to `b`, their lengths in screens
   *  where the page leaves room for them. */
  const steps = (a: number, b: number, ...lengths: number[]) => {
    const all = lengths.reduce((x, y) => x + y);
    return split(a, b, ...lengths.map((_, i) => lengths.slice(0, i + 1).reduce((x, y) => x + y) / all));
  };
  const placements: PlacementRange[] = [];
  const place = (id: PlacementRange["id"], from: number, to: number) => placements.push({ id, from, to });
  /** The first piece of a pitch, the climb on, and the anchor at its top; the
   *  view turns out to the card when that is done. */
  const PITCH = [0.5, 0.3, 1.05];
  /** The first belay takes its time: every step of it can be followed. */
  const FIRST_PITCH = [0.5, 0.3, 1.5];
  /** On ice the swings of the tools have to be seen. */
  const ICE_PITCH = [0.5, 0.9, 1.05];
  const pitchTo = (piece: WallSiteId, belay: WallSiteId, from: number, [p1, b0, b1]: number[]) => {
    place(piece, from, p1);
    place(belay, b0, b1);
  };

  const inStart = Math.max(layout.cards.base.bottom, 0.02 * sc);
  const [inEnd, p1, ...firstPitch] = steps(inStart, cards.p1.out, 2.94, 0.08, ...FIRST_PITCH);
  const flyIn = [inStart, Math.max(inStart + 0.05 * sc, inEnd)] as const;
  pitchTo("p1-protection", "p1-belay", p1, firstPitch);
  const [p2, ...secondPitch] = steps(cards.p1.back, cards.p2.out, 0.06, ...PITCH);
  pitchTo("p2-protection", "p2-belay", p2, secondPitch);
  place("p3-protection", ...(steps(cards.p2.back, cards.p3.out, 0.06, 0.5, 0.06).slice(0, 2) as [number, number]));

  const holds = (centres: readonly number[], long: (i: number) => boolean = () => false) => {
    const spacing = Math.min(...centres.map((c, i) => (i ? c - centres[i - 1] : Infinity)), sc);
    return centres.map((c, i) => {
      const hold = long(i) ? Math.min(0.34 * sc, 0.34 * spacing) : Math.min(0.17 * sc, 0.3 * spacing);
      return [c - hold, c + hold] as const;
    });
  };
  const items = holds(layout.items);
  const [b0, b1, t0, t1, l0, l1, l2, l3] = split(cards.p3.back, items[0][0], 0.082, 0.278, 0.297, 0.516, 0.488, 0.635, 0.698, 0.9);
  place("simul-glacier", b0, b1);

  const [atScramble, midScramble, atUpperWall, p4, ...icePitch] = steps(items[items.length - 1][1], cards.p4.out, 0.3, 0.28, 0.3, 0.12, ...ICE_PITCH);
  pitchTo("p4-protection", "p4-belay", p4, icePitch);
  place("p5-protection", ...(steps(cards.p4.back, cards.p5.out, 0.06, 0.5, 0.06).slice(0, 2) as [number, number]));

  const leads = holds(layout.leads, isStop);
  // The capture goes on while the heading of the section is on screen.
  const heading = clamp(layout.cards["on-lead"].top + 0.02 * sc, lerp(cards.p5.back, leads[0][0], 0.45), lerp(cards.p5.back, leads[0][0], 0.8));
  const [s0, s1, turned, c0] = steps(cards.p5.back, heading, 0.7, 0.55, 0.3, 0.07, 0.27);
  place("simul-ridge", c0, Math.max(c0, Math.min(heading + 0.34 * sc, lerp(heading, leads[0][0], 0.6))));
  for (const { id, card } of ridgePlan(leads.length).sites) place(id, ...leads[card!.index]);

  // The last belay, then up at the summit; the card is read there; then the
  // long way out, and a last look before the page ends.
  const lastRead = leads[leads.length - 1][1];
  const arrives = Math.max(layout.cards["still-climbing"].top + 0.12 * sc, lastRead + 0.1 * sc);
  const [e0, e1, u0] = split(lastRead, arrives, 0.227, 0.621, 0.64);
  place("last-belay", e0, e1);
  const lookUp = [u0, arrives] as const;
  const left = Math.max(1 - arrives, 1e-4);
  const pullOut = [arrives + Math.min(1.05 * sc, 0.25 * left), 1 - Math.min(0.45 * sc, 0.12 * left)] as const;
  return { flyIn, pullOut, cards, placements, topOuts: [[t0, t1], [s0, s1]], items, leads, atScramble, midScramble, atUpperWall, sunrise: { out: l0, read: l1, leave: l2, back: l3 }, turned, lookUp };
}

/* ---------- where ---------- */

/** Eye to the wall while looking out from it, metres. */
export const EYE_DISTANCE = 1.4;
/** And while climbing and placing gear: the wall is within arm's reach. */
export const WORK_DISTANCE = 0.75;
/** At the head of the scramble. */
const UPPER_STANCE = 1.7;
/** Looking out, the climber leans in and right: more of the valley shows
 *  past the edge of the wall. (Mirrored for a look to the right.) */
const LEAN = { u: 0.9, z: -0.5 } as const;
const DEG = Math.PI / 180;
/** On foot the climber still steps on this far, either way, while a card is
 *  read. The card itself holds still. */
const READING_SWAY = 0.12;

/** Looking up the wall; out over the valley; over the glacier to the
 *  mountain; up the scramble; along the crest; at the last belay, and from
 *  there at the summit. */
const PITCH = { wall: 5 * DEG, out: -12 * DEG, sunrise: -5 * DEG, lip: -20 * DEG, snow: 1 * DEG, scramble: 17 * DEG, foot: 19 * DEG, crest: -9 * DEG, belay: 3 * DEG, summit: 21 * DEG } as const;
/** The summit stands clear in the middle then, over the card and left of
 *  the flake. */
const SUMMIT_TURN = 3 * DEG - Math.atan2(SUMMIT.x, SUMMIT.s - BELAY_AT);
const RIDGE_EYE = CLIMBER_EYE;

/** Height of the eye on the glacier and the scramble, and how much further
 *  up the climber looks as it steepens. By distance from the lip. */
const snowEye = (d: number) => wayHeightAt(-d) + EYE_HEIGHT;
const steepening = (d: number) => 13 * DEG * smoothstep(12, 44, d) * smoothstep(SCRAMBLE.to + 0.2, SCRAMBLE.to - 2.4, d);

/** The eye on the ridge, stage metres. */
const ridgeEye = (s: number, side = 0, down = 0): Vec3 => fromRidge([crestX(s) + side, crestHeightAt(s) + RIDGE_EYE - down, -s]);

/** Everything about the first-person eye as tracks over progress. */
function plan(layout: RouteLayout) {
  const s = scheduleOf(layout);
  const c = s.cards;
  const near = EYE_DISTANCE;
  const far = -WALL_BREAK.setback;
  const top = WALL_BREAK.v;
  const [lip1, lip2] = s.topOuts;
  const mid = ([a, b]: readonly [number, number]) => lerp(a, b, 0.45);
  /** At an anchor the climber stays while the card is read, and goes on as
   *  the view comes back. */
  const stance = (id: "p1" | "p2" | "p4"): Knot[] => {
    const { belay, next } = AT_BELAY[id]!;
    const [a, b] = [belay, next].map((q) => onStage([0, WALL_SITES[q].eyeV, 0])[1]);
    const w = c[id];
    return [[w.read, 0.16], [w.leave, 0.24], [w.back, 0.7]].map(([p, t]) => [p, lerp(a, b, t)]);
  };
  // Up a pitch: slowly while its card is read, on afterwards.
  const pitch = (w: CardWindow, v: number): Knot[] => [[w.out, v - 0.75], [w.read, v - 0.15], [w.leave, v + 0.15], [w.back, v + 0.75]];

  const stand = s.items.map((_, i) => READING_DISTANCE - cardStand(i, s.items.length).d);
  const start = -3.4;
  // The upper wall stands higher than its v.
  const up = WALL_BREAK.rise;
  const gained = ridgeEye(0);
  const crest = ridgePlan(s.leads.length);
  const spot = (id: PlacementRange["id"]) => s.placements.find((q) => q.id === id)!;
  /** At a stop on a wall: still, bar a little life. */
  const at = (id: WallSiteId, value: (site: (typeof WALL_SITES)[WallSiteId]) => number, drift = 0): Knot[] => {
    const { from, to } = spot(id);
    const v = value(WALL_SITES[id]);
    return [[from, v - drift], [to, v + drift]];
  };
  const rise = (id: WallSiteId) => at(id, (w) => onStage([0, w.eyeV, 0])[1], 0.03);
  /** At arm's length from the wall, except while looking out at a card. */
  const across = (id: WallSiteId) => at(id, (w) => w.u + 0.14);
  const work = (id: WallSiteId, wall = 0): Knot[] => at(id, () => wall + WORK_DISTANCE + (wallSite(id).back ?? 0));
  const card = (w: CardWindow, wall = 0): Knot[] => [
    [w.out, wall + lerp(WORK_DISTANCE, near, 0.12)],
    [w.read, wall + near],
    [w.leave, wall + near],
    [w.back, wall + lerp(WORK_DISTANCE, near, 0.12)],
  ];
  /** The tilt during a stop. */
  const glance = (id: PlacementRange["id"], steady: number): Knot[] => {
    const { from, to } = spot(id);
    return (glanceOf(id) ?? [[0, steady], [1, steady]]).map(([share, pitch]) => [lerp(from, to, share), pitch]);
  };
  const gaze = (id: WallSiteId) => glance(id, Math.atan2(WALL_SITES[id].v - WALL_SITES[id].eyeV, WORK_DISTANCE));

  const y = createTrack([
    [s.flyIn[1], CLIMBER_EYE],
    ...rise("p1-protection"),
    ...rise("p1-belay"),
    ...stance("p1"),
    ...rise("p2-protection"),
    ...rise("p2-belay"),
    ...stance("p2"),
    ...rise("p3-protection"),
    ...pitch(c.p3, 13.4),
    ...rise("simul-glacier"),
    [mid(lip1), top + 0.95],
    [lip1[1], snowEye(-start)],
    [s.atUpperWall, snowEye(-far - UPPER_STANCE)],
    ...rise("p4-protection"),
    ...rise("p4-belay"),
    ...stance("p4"),
    ...rise("p5-protection"),
    ...pitch(c.p5, up + 27.4),
    [lip2[0], WALL_TOP - 1.7],
    [mid(lip2), WALL_TOP + 1.05],
    [lip2[1], gained[1]],
  ]);
  const z = createTrack([
    [s.flyIn[1], LEADER_AT_FOOT[2]],
    ...work("p1-protection"),
    ...work("p1-belay"),
    ...card(c.p1).slice(1),
    ...work("p2-protection"),
    ...work("p2-belay"),
    ...card(c.p2).slice(1),
    ...work("p3-protection"),
    ...card(c.p3),
    ...work("simul-glacier"),
    [mid(lip1), 1],
    [lip1[1], start],
    [s.sunrise.leave, start - 0.15],
    ...s.items.flatMap(([a, b], i): Knot[] => [[a, stand[i] + READING_SWAY], [b, stand[i] - READING_SWAY]]),
    [s.atScramble, far + 5.6],
    [s.midScramble, far + 3.5],
    [s.atUpperWall, far + UPPER_STANCE],
    ...work("p4-protection", far),
    ...work("p4-belay", far),
    ...card(c.p4, far).slice(1),
    ...work("p5-protection", far),
    ...card(c.p5, far),
    [lip2[0], far + WORK_DISTANCE],
    [mid(lip2), far + 0.35],
    [lip2[1], gained[2]],
  ]);
  /** Distance along the ridge. */
  const onward = createTrack([
    [lip2[1], 0],
    [spot("simul-ridge").from, crest.capture.eyeAt],
    [spot("simul-ridge").to, crest.capture.eyeAt],
    ...s.leads.flatMap(([a, b], i): Knot[] => {
      const sway = isStop(i) ? 0 : READING_SWAY;
      return [[a, crest.stands[i] - sway], [b, crest.stands[i] + sway]];
    }),
    [spot("last-belay").from, BELAY_AT],
  ]);
  // Straight up from the work to the valley.
  const out = (w: CardWindow): Knot[] => [[w.read, PITCH.out], [w.leave, PITCH.out], [w.back, PITCH.wall]];
  // Beside the crest the climber crouches and turns to the rock.
  const sites = [crest.capture, ...crest.sites].map((q) => {
    const gaze = gazeAt(q);
    return { ...spot(q.id), ...gaze, card: q.card, aside: gaze.aside - RIDGE_WAY.turn(q.eyeAt) };
  });
  // As slow as the way between two of them leaves room for.
  const slow = 0.42 * layout.screen;
  const room = (from: number, to: number) => Math.min(slow, 0.48 * (to - from));
  const turns = sites.map((q, i) => ({
    ...q,
    before: i ? room(sites[i - 1].to, q.from) : slow,
    after: i < sites.length - 1 ? room(q.to, sites[i + 1].from) : slow,
  }));
  const swing = (value: (q: (typeof sites)[number]) => number, base: number) =>
    createTrack(turns.flatMap((q): Knot[] => [[q.from - q.before, base], [q.from, value(q)], [q.to, value(q)], [q.to + q.after, base]]));
  const swung = swing((q) => q.aside, 0);
  const belay = spot("last-belay");
  const toBelay = Math.min(slow, belay.from - s.leads[s.leads.length - 1][1]);
  const upwards = createTrack([[belay.from - toBelay, 0], [belay.from, BELAY_FLAKE.aside], [belay.to, BELAY_FLAKE.aside], [s.lookUp[1], SUMMIT_TURN]]);
  /** The head turned to the work at a stop on a wall; back in front as the
   *  view turns out. */
  const wallTurns = s.placements.flatMap(({ id, from, to }): Knot[] => {
    const looks = glanceOf(id) ?? [];
    if (!looks.some(([, , yaw]) => yaw)) return [];
    return [[from, 0], ...looks.filter(([share]) => share > 0).map(([share, , yaw = 0]): Knot => [lerp(from, to, share), yaw]), [to + 0.2 * layout.screen, 0]];
  });
  const turnedHead = wallTurns.length ? createTrack(wallTurns) : () => 0;
  const aside = (p: number) => swung(p) + upwards(p) + turnedHead(p);
  // The belay is on the right of the view, and the way on to the summit on
  // the left.
  const over = createTrack([[belay.from - toBelay, 0], [belay.from, 1], [belay.to, 1], [s.lookUp[1], 0]]);
  /** Round from the wall to the way along the ridge. */
  const round = createTrack([[mid(lip2), 0], [lip2[1], 0.4 * RIDGE_HEADING], [s.turned, RIDGE_HEADING]]);
  const shifted = swing((q) => (q.card ? -q.card.side : 0), 0);
  const sway = swing((q) => q.lean, 0);
  const crouch = swing((q) => RIDGE_EYE - q.eye, 0);
  const u = createTrack([
    [s.flyIn[1], LEADER_AT_FOOT[0]],
    ...(Object.keys(WALL_SITES) as WallSiteId[]).flatMap(across),
  ]);
  const tilt = createTrack([
    [s.flyIn[1], PITCH.wall],
    ...gaze("p1-protection"),
    ...gaze("p1-belay"),
    ...out(c.p1),
    ...gaze("p2-protection"),
    ...gaze("p2-belay"),
    ...out(c.p2),
    ...gaze("p3-protection"),
    ...out(c.p3),
    ...gaze("simul-glacier"),
    [mid(lip1), PITCH.lip],
    [s.sunrise.read, PITCH.sunrise],
    [s.sunrise.leave, PITCH.sunrise],
    [s.sunrise.back, PITCH.snow],
    [s.items[s.items.length - 1][1], PITCH.snow],
    [s.atScramble, PITCH.scramble],
    [s.atUpperWall, PITCH.foot],
    ...gaze("p4-protection"),
    ...gaze("p4-belay"),
    ...out(c.p4),
    ...gaze("p5-protection"),
    ...out(c.p5),
    [mid(lip2), 0.4 * PITCH.lip],
    [s.turned, PITCH.crest],
    ...turns.flatMap(({ id, from, to, pitch, before, after }): Knot[] => [[from - before, PITCH.crest], ...glance(id, pitch), [to + after, PITCH.crest]]),
    ...glance("last-belay", PITCH.belay),
    [s.lookUp[1], PITCH.summit],
  ]);
  const facing = (id: CardSegment) => (CARD_SIDE[id] === "left" ? 1 : -1);
  const looks: [CardWindow, number][] = [
    [c.p1, facing("p1")], [c.p2, facing("p2")], [c.p3, facing("p3")], [s.sunrise, 1],
    [c.p4, facing("p4")], [c.p5, facing("p5")],
  ];
  const turn = createTrack(looks.flatMap(([w, to]): Knot[] => [[w.out, 0], [w.read, to], [w.leave, to], [w.back, 0]]));
  /** Leaning in at the stops, and straight again on the way on. */
  const leans = s.placements.flatMap(({ id, from, to }, i) => {
    const lean = leanOf(id);
    if (!lean) return [];
    const last = lean[lean.length - 1];
    const held = lerp(from, to, last[0]);
    const next = s.placements[i + 1]?.from ?? s.lookUp[1];
    // The last one is a step up to the flake, and back for the summit.
    const [back, out] = id === "last-belay" ? [to, s.lookUp[1]] : [Math.max(held, to - 0.08 * layout.screen), Math.min(to + 0.14 * layout.screen, lerp(to, next, 0.95))];
    const axis = (k: 1 | 2 | 3) => createTrack([...lean.map((q): Knot => [lerp(from, to, q[0]), q[k]]), [back, last[k]], [out, 0]]);
    return [{ from: lerp(from, to, lean[0][0]), out, x: axis(1), y: axis(2), z: axis(3) }];
  });
  const leaning = (p: number, yaw: number): Vec3 => {
    const at = leans.find((q) => p > q.from && p < q.out);
    return at ? turnBy(yaw, [at.x(p), at.y(p), at.z(p)]) : [0, 0, 0];
  };
  return { schedule: s, leaning, u, y, z, onward, round, tilt, turn, aside, work: (p: number) => shifted(p) + over(p), crouch, sway };
}

const plans = new WeakMap<RouteLayout, ReturnType<typeof plan>>();
function planOf(layout: RouteLayout) {
  let made = plans.get(layout);
  if (!made) plans.set(layout, (made = plan(layout)));
  return made;
}

/** `scheduleOf`, worked out once for each layout. */
export const plannedOf = (layout: RouteLayout): Schedule => planOf(layout).schedule;

/** The move between the wide view and first person, 0..1. Distance shrinks by
 *  a steady share for every part of it (closingIn), so an even pace here
 *  looks even: gently off, slower while the drawing changes to the wall and
 *  the climbers come, and gently in. */
const PACE = createTrack([[0, 0], [0.12, 0.05], [0.38, 0.375], [0.51, 0.465], [0.88, 0.95], [1, 1]]);
/** On the way out, how much of it is behind: slow for about a screen where the
 *  leader and the second are both large in the picture, quicker beyond. */
const PACE_OUT = createTrack([[0, 0], [0.11, 0.05], [0.4, 0.465], [0.49, 0.59], [0.74, 0.7], [0.94, 0.955], [1, 1]]);

/** The climber is already on the way when the page opens. */
const START = 0.5;

function gaitAt(trail: number): Journey["gait"] {
  const onFoot = trail < keyOf("foot") || (trail >= keyOf("glacier-in") && trail < keyOf("glacier-out")) || trail > keyOf("ridge");
  return onFoot ? "walk" : "climb";
}

/** The journey in first person. */
export function journeyAt(progress: number, layout: RouteLayout): Journey {
  const p = clamp01(progress);
  const { schedule: s, leaning, u, y, z, onward, round, tilt, turn, aside, work, crouch, sway } = planOf(layout);
  const [lip1, lip2] = s.topOuts;
  const ground: Ground = p < lerp(...lip1, 0.6) ? "lower-wall" : p < s.atUpperWall ? "glacier" : p < lerp(...lip2, 0.7) ? "upper-wall" : "ridge";

  const eyeZ = z(p);
  const onRidge = p >= lip2[1];
  const s2 = onward(p);
  const onSnow = p > lip1[1] && p < s.atUpperWall;
  const x = u(p) * (1 - glacierWalk(eyeZ)) + (onSnow ? GLACIER_WAY.x(-eyeZ) : 0);
  const trail = along(
    [
      [0, START],
      // There by the time the camera sets off, and standing while it comes.
      [s.flyIn[0], keyOf("foot")],
      [s.flyIn[1], keyOf("foot")],
      [lip1[0], keyOf("glacier-in")],
      [s.atUpperWall, keyOf("glacier-out")],
      [lip2[0], keyOf("ridge")],
      [s.pullOut[0], keyOf("last-belay")],
    ],
    p,
  );
  const leaving = p > s.leads[s.leads.length - 1][1];
  const facing = turn(p);
  const lean = ground === "lower-wall" || ground === "upper-wall" ? Math.abs(facing) : 0;
  const upright: Vec3 = onRidge ? ridgeEye(s2, sway(p), crouch(p)) : [lerp(x, Math.sign(facing) * LEAN.u, lean), onSnow ? snowEye(-eyeZ) : y(p), eyeZ + LEAN.z * lean];
  const heading = round(p) + (onRidge ? RIDGE_WAY.turn(s2) : onSnow ? GLACIER_WAY.turn(-eyeZ) * smoothstep(3.45, 5.5, -eyeZ) : 0);
  const inwards = leaning(p, heading + (onRidge ? aside(p) : 0));
  return {
    firstPerson: Math.min(PACE(progressIn(...s.flyIn, p)), 1 - PACE_OUT(progressIn(...s.pullOut, p))),
    trail,
    gait: gaitAt(trail),
    frame: leaving ? "end" : "approach",
    drift: leaving ? progressIn(s.pullOut[0], 1, p) : progressIn(0, s.flyIn[1], p),
    eye: upright.map((v, i) => v + inwards[i]) as Vec3,
    leaning: inwards,
    along: onRidge ? s2 : onSnow ? -eyeZ : 0,
    heading,
    pitch: tilt(p) + (onSnow ? steepening(-eyeZ) : 0),
    turn: facing,
    aside: aside(p),
    work: onRidge ? work(p) : 0,
    second: p > s.lookUp[1] ? lerp(SECOND_WAY.from, SECOND_WAY.to, smoothstep(0, 0.78, progressIn(...s.pullOut, p))) : null,
    ground,
  };
}

/** 0 on the walls, 1 out on the glacier, where the track is the middle. */
function glacierWalk(eyeZ: number): number {
  return smoothstep(0, -4, eyeZ) * smoothstep(-WALL_BREAK.setback + UPPER_STANCE, -WALL_BREAK.setback + 6, eyeZ);
}

/** The journey in progression: only the climber moves. */
export function progressionAt(progress: number, layout: RouteLayout): Journey {
  const p = clamp01(progress);
  const at = (id: SegmentId) => layout.stops.find((q) => q.id === id)!.at;
  const [foot, glacier, ice, ridge] = [keyOf("foot"), keyOf("glacier-in"), keyOf("ice"), keyOf("ridge")];
  const trail = along(
    [
      [0, START],
      [at("base"), foot - 0.12],
      [at("p1"), foot + 0.45],
      [at("p2"), foot + 0.95],
      [at("p3"), glacier - 0.4],
      [at("glacier"), glacier + 0.5],
      [at("p4"), ice - 0.45],
      [at("p5"), ice + 0.55],
      [at("on-lead"), ridge + 0.4],
      [lerp(layout.stops[layout.stops.length - 1].from, 1, 0.6), keyOf("last-belay")],
    ],
    p,
  );
  return { ...journeyAt(0, layout), trail, gait: gaitAt(trail), frame: "progression", drift: p };
}

/* ---------- small and slow devices: one view per section ---------- */

/** A page laid out for the walk, in screens: what the stepped version of
 *  first person moves through, whatever the real page looks like. */
export const STEPS_LAYOUT: RouteLayout = (() => {
  let y = 0;
  const boxes = SEGMENT_IDS.map((id) => {
    if (id !== "approach" && id !== "base") y += 1.9;
    const height = id === "approach" ? 1 : id === "glacier" ? 6 * 0.85 : id === "on-lead" ? 4 * 1.4 : id === "still-climbing" ? 3 : 0.75;
    const b = { id, top: y, height };
    y += height;
    return b;
  });
  const glacier = boxes.find((b) => b.id === "glacier")!;
  const lead = boxes.find((b) => b.id === "on-lead")!;
  const items = Array.from({ length: 6 }, (_, i) => ({ top: glacier.top + i * 0.85, height: 0.85 }));
  const leads = Array.from({ length: 4 }, (_, i) => ({ top: lead.top + i * 1.4, height: 1.4 }));
  return layoutFromBoxes(boxes, 1, y - 1, items, leads);
})();

/** Where in STEPS_LAYOUT each section stands still. */
export function stepOf(id: SegmentId): number {
  if (id === "base") return scheduleOf(STEPS_LAYOUT).flyIn[0];
  if (id === "glacier") return STEPS_LAYOUT.items[2];
  if (id === "on-lead") return STEPS_LAYOUT.leads[1];
  if (id === "approach" || id === "still-climbing") return STEPS_LAYOUT.stops.find((s) => s.id === id)!.at;
  const { top, bottom } = STEPS_LAYOUT.cards[id];
  return (top + bottom) / 2;
}

/* ---------- camera ---------- */

export interface Viewport {
  width: number;
  height: number;
  /** Right edge of the cards on the left (the others mirror them), as a fraction of the width. */
  cardRight?: number;
}

export interface CameraPose {
  position: Vec3;
  target: Vec3;
  /** Vertical field of view, degrees. */
  fov: number;
  near: number;
  /** Lens shift: where `target` lands in the frame, NDC -1..1. Keeps the
   *  subject in the open part of the page, right of the text. */
  shift: number;
  /** Distance from the eye to the target (world units). */
  distance: number;
  /** World position of the stage's (0, 0, 0). */
  stage: Vec3;
  /** Is the wide mountain drawn. In first person only the stage is. */
  wide: boolean;
  /** Opacity of the first-person drawing. While the wide mountain shows it is
   *  only a patch around the climber. */
  stageAlpha: number;
  patch: { centre: Vec3; size: Vec3 } | null;
  /** The climber seen from behind: opacity, where their eye is (stage
   *  metres), and the way they face, radians left of -z. */
  climber: number;
  /** Of the icon that marks them from afar: opacity, before they come. */
  marker: number;
  climberAt: Vec3;
  climberFacing: number;
  /** Turn from -z to the left, radians. */
  yaw: number;
}

export { STAGE_SCALE };
export const FIRST_PERSON_FOV = 60;
export const WIDE_FOV = 36;

interface WideFrame {
  target: Vec3;
  distance: number;
  /** Degrees: + = camera further east; + = higher. */
  azimuth: number;
  elevation: number;
}

/** [start, end] of each wide frame's slow drift. */
/** The last wide view looks this far left of straight on, degrees. */
export const END_AZIMUTH = 6;
const FRAMES: Record<Journey["frame"], [WideFrame, WideFrame]> = {
  approach: [
    { target: [2, 36, 50], distance: 262, azimuth: -4, elevation: 5 },
    { target: [2, 36, 66], distance: 225, azimuth: -2, elevation: 5 },
  ],
  end: [
    { target: [16, 58, 40], distance: 190, azimuth: 8, elevation: 2 },
    { target: [14, 55, 40], distance: 215, azimuth: END_AZIMUTH, elevation: 1 },
  ],
  progression: [
    { target: [2, 36, 50], distance: 262, azimuth: -4, elevation: 5 },
    { target: [10, 46, 45], distance: 238, azimuth: 2, elevation: 3 },
  ],
};

function direction(azimuth: number, elevation: number): Vec3 {
  const [a, e] = [azimuth * DEG, elevation * DEG];
  return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
}

/** Lens shift of the wide views: the content column is left-aligned from
 *  about 1050px, and fills the width on small screens. */
export function lensShift(width: number): number {
  return 0.58 * smoothstep(768, 1050, width);
}

/** Right edge of the cards from the page's CSS (72rem column, 1.5rem
 *  gutter, 34rem cards), when it has not been measured. */
export function cardRightOf({ width, cardRight }: Viewport): number {
  return cardRight ?? (Math.max(0, (width - 1152) / 2) + 24 + Math.min(544, width - 48)) / width;
}

/** tan of half the first-person view, across and up. The width is held to
 *  90 degrees, so a wide window never looks past the wall. */
export function lensOf({ width, height }: Viewport): { across: number; up: number } {
  const aspect = width / Math.max(1, height);
  const across = Math.min(1, Math.tan((FIRST_PERSON_FOV / 2) * DEG) * aspect);
  return { across, up: across / aspect };
}

/** Width of the open strip between card and rock, where the landmarks
 *  stand (landmarks.ts), as a share of half the frame. */
const STRIP = 0.44;

/** How far the work moves over for a card beside it, in half frames. */
export const WORK_SHIFT = 0.46;

/** How far the view turns for a card, and how far the lens shifts with it,
 *  so that card and rock stand either side of an open strip. For a look to
 *  the left; the other is its mirror image. */
export function turnFor(view: Viewport, ground: Ground): { yaw: number; shift: number } {
  const edge = clamp(cardRightOf(view) * 2 - 1 + STRIP, 0.2, 0.84);
  const shift = 0.4;
  if (ground === "glacier" || ground === "ridge") return { yaw: 82 * DEG, shift: 0.12 };
  const { across } = lensOf(view);
  const arete = Math.atan2(LEAN.u + ARETE_U - 0.1, EYE_DISTANCE + LEAN.z);
  return { yaw: arete - Math.atan((shift - edge) * across), shift };
}

/** Where the climber stands while the camera comes and goes: their eye, at
 *  the foot of the wall and at the last belay. */
function standAt(end: boolean): Vec3 {
  return end ? ridgeEye(BELAY_AT) : LEADER_AT_FOOT;
}

/** Where the stage stands: so that the climber's feet are where the figure
 *  on the wide mountain has its own. */
function stageOrigin(end: boolean, trail: Trail): Vec3 {
  const ground = trail.at(keyOf(end ? "last-belay" : "foot"));
  const [x, y, z] = standAt(end);
  return [ground[0] - STAGE_SCALE * x, ground[1] - STAGE_SCALE * (y - CLIMBER_EYE), ground[2] - STAGE_SCALE * z];
}

/** The way through the climber's head, metres from their eye: the distance
 *  shrinks evenly in log space down to about `soft`, then the camera glides
 *  in. At `swap` the back of the helmet covers the frame. */
const THROUGH = { soft: 0.11, swap: 0.25, near: 0.022 } as const;
/** Where the full drawings come in and go, by distance in metres. On the way
 *  in the wall comes when it fills the picture from edge to edge (flanks.ts),
 *  and is all there before the people are; on the way out they stay until
 *  they are quite small, and the rock they stand on with them. */
const CLOSE_UP: Record<"in" | "out", { climber: readonly [number, number]; ground: readonly [number, number] }> = {
  in: { climber: [11, 8.5], ground: [16.5, 11.5] },
  out: { climber: [92, 78], ground: [104, 88] },
};
/** Beyond that the climber is an icon, and larger than life so that it can
 *  still be seen: always about 16 px in a window 855 px high, until from
 *  `real` metres on it is as large as they are. On the way in it goes before
 *  it gets big against the drawn cliff (`gone`). */
const ICON = { real: 140, gone: [84, 108] } as const;

/** Size of the icon for its true size, from this far away. */
export const iconScale = (metres: number): number => Math.max(1, metres / ICON.real);

/** Distance from the climber's eye, metres, at `t` of the move in. */
export function closingIn(t: number, from: number): number {
  const { soft } = THROUGH;
  return (from + soft) * Math.pow(soft / (from + soft), t) - soft;
}

export function cameraPoseAt(j: Journey, trail: Trail, view: Viewport): CameraPose {
  const aspect = view.width / Math.max(1, view.height);
  const [a, b] = FRAMES[j.frame];
  const d = j.drift;
  const back = aspect < 1.15 ? Math.pow(1.15 / aspect, 0.55) : 1;
  const wide = {
    target: lerp3(a.target, b.target, d),
    distance: lerp(a.distance, b.distance, d) * back,
    direction: direction(lerp(a.azimuth, b.azimuth, d), lerp(a.elevation, b.elevation, d)),
  };

  const end = j.frame === "end";
  const takeover = CLOSE_UP[end ? "out" : "in"];
  const stage = stageOrigin(end, trail);
  const turned = turnFor(view, j.ground);
  const yaw = turned.yaw * j.turn + j.aside + j.heading;
  const backward: Vec3 = [Math.sin(yaw) * Math.cos(j.pitch), -Math.sin(j.pitch), Math.cos(yaw) * Math.cos(j.pitch)];
  const eye = j.eye.map((v, i) => stage[i] + v * STAGE_SCALE) as Vec3;

  // One continuous move, all the way through the back of the head: find the
  // climber, come round behind them, close in. A frame full of helmet hides
  // the change from the wide mountain to the ground in first person.
  const t = j.firstPerson;
  const metres = closingIn(t, wide.distance / STAGE_SCALE);
  const inside = metres <= THROUGH.swap;
  const target = lerp3(wide.target, eye, smoothstep(0, 0.36, t));
  // On the ridge it swings out over the drop at once: there is no room
  // behind the climber.
  const dir = normalize3(lerp3(wide.direction, backward, end ? smoothstep(0.54, 0.93, t) : smoothstep(0, 0.48, t)));
  const distance = metres * STAGE_SCALE;
  const position = target.map((v, i) => v + dir[i] * distance) as Vec3;
  // The ridge ends in the air: of that only what is around the climber.
  const patch = end ? { centre: [eye[0], eye[1] - 1.2 * STAGE_SCALE, eye[2]] as Vec3, size: Array(3).fill(STAGE_SCALE * lerp(8, 45, smoothstep(7, 0.6, metres))) as Vec3 } : null;
  return {
    position,
    target: position.map((v, i) => v - dir[i] * 10) as Vec3,
    fov: lerp(WIDE_FOV, (2 * Math.atan(lensOf(view).up)) / DEG, smoothstep(0.62, 1, t)),
    near: t >= 1 ? 0.05 : clamp(distance * 0.03, THROUGH.near * STAGE_SCALE, 4),
    shift: t >= 1 ? turned.shift * j.turn + WORK_SHIFT * j.work : 0.86 * lensShift(view.width) * (end ? smoothstep(0.84, 0.66, t) : smoothstep(0.5, 0.06, t)),
    distance,
    stage,
    wide: !inside,
    stageAlpha: j.frame === "progression" ? 0 : inside ? 1 : smoothstep(...takeover.ground, metres),
    patch: inside ? null : patch,
    // Their arms are the last to go: the reader's own hands take over.
    climber: j.frame === "progression" || t <= 0 || t >= 1 ? 0 : smoothstep(...takeover.climber, metres) * smoothstep(0.004, 0.06, metres),
    marker: end ? 1 : smoothstep(...ICON.gone, metres),
    climberAt: standAt(end),
    climberFacing: end ? RIDGE_HEADING : 0,
    yaw,
  };
}

/** The small figure on the wide mountain, until the full one takes over. */
export function figureAlpha(pose: CameraPose): number {
  if (!pose.wide) return 0;
  return pose.marker * smoothstep(1, 0.5, pose.climber);
}

/* ---------- the cards along the way ---------- */

/** The cards that are walked past: "Detours" on the glacier, "On lead" on
 *  the ridge. */
export type CardGroup = "glacier" | "ridge";

/** Where a card stands and how it is read: how far along the way, the side
 *  it is on, and the eye's distance from it while it is read. */
export interface CardStand {
  along: number;
  side: 1 | -1;
  reading: number;
  /** Read while the climber is stopped at this site, beside the work. */
  stop?: RidgeSite;
}

/** The eye on the way, and the way it faces, radians left of -z. */
export function onWay(group: CardGroup, along: number): { eye: Vec3; heading: number; pitch: number } {
  return group === "glacier"
    ? { eye: [GLACIER_WAY.x(along), snowEye(along), -along], heading: GLACIER_WAY.turn(along), pitch: PITCH.snow + steepening(along) }
    : { eye: ridgeEye(along), heading: RIDGE_HEADING + RIDGE_WAY.turn(along), pitch: PITCH.crest };
}
export function standOf(group: CardGroup, i: number, n: number): CardStand {
  if (group === "glacier") {
    const { d, side } = cardStand(i, n);
    return { along: d, side, reading: READING_DISTANCE };
  }
  const { stands, reading, sites } = ridgePlan(n);
  const stop = sites.find((q) => q.card!.index === i);
  return stop ? { along: stop.eyeAt + STOP_READING, side: leadSide(i), reading: STOP_READING, stop } : { along: stands[i] + reading, side: leadSide(i), reading };
}

export interface ItemPlacement {
  /** Centre of the card, px from the middle of the viewport. */
  x: number;
  y: number;
  /** 1 while it is read. */
  scale: number;
  opacity: number;
}

/** The card beside the work hangs this far away. */
const STOP_READING = 1.1;

/** How a card comes and goes, in reading distances: it comes into sight over
 *  `from`, and is gone over `past`, when it is beside the reader. On the
 *  glacier the next one stays away until the one being read has gone. */
const SIGHT = { glacier: { from: [3, 2.4] }, ridge: { from: [2.4, 1.75] }, past: [0.57, 0.77] } as const;
/** Turned this far from the way ahead, no card is in sight. */
const LOOKING_AWAY = 0.25;

/** A card as the walker sees it: standing beside the way, `width` px wide
 *  when read. It keeps its place in the scene, and uses the same projection
 *  as the camera. */
export function itemPlacementAt(j: Journey, group: CardGroup, stand: CardStand, view: Viewport, width: number): ItemPlacement {
  if (stand.stop) return besideWork(j, stand, stand.stop, view, width);
  const { side, reading } = stand;
  const spot = readingSpot(group, side, view, width);
  const left = stand.along - j.along;
  // Still while it is read, though the reader sways a little.
  const near = Math.sign(left - reading) * Math.max(0, Math.abs(left - reading) - READING_SWAY - 0.005);
  const seen = j.ground === group ? smoothstep(LOOKING_AWAY, 0, Math.abs(j.turn)) * smoothstep(LOOKING_AWAY, 0, Math.abs(j.aside)) : 0;
  const { from } = SIGHT[group];
  const ahead = left / reading;
  const opacity = seen * smoothstep(from[0], from[1], ahead) * smoothstep(SIGHT.past[0], SIGHT.past[1], ahead);
  if (near === 0 || opacity === 0) return { x: spot.x, y: spot.y, scale: 1, opacity };
  // Where it hangs, from the reader's place and gaze; then where that is
  // from here.
  const lens = lensOf(view);
  const [px, py] = [(view.width / 2) / lens.across, (view.height / 2) / lens.up];
  const reader = onWay(group, stand.along - reading);
  const local = tilted(reader.pitch, [(spot.x / px) * reading, (-spot.y / py) * reading, -reading]);
  const place = turnBy(reader.heading, local).map((v, i) => reader.eye[i] + v);
  // Standing still counts as standing at the reading spot.
  const [real, held] = [onWay(group, j.along), onWay(group, stand.along - reading - near)];
  const away = place.map((v, i) => v - held.eye[i] - (j.eye[i] - real.eye[i])) as Vec3;
  const [x, y, z] = tilted(-(held.pitch + j.pitch - real.pitch), turnBy(-(held.heading + j.heading - real.heading + j.aside), away));
  if (z > -0.13 * reading) return { x: 0, y: 0, scale: 0, opacity: 0 };
  return { x: (x / -z) * px, y: (-y / -z) * py, scale: reading / -z, opacity };
}

/** Middle of a card at a stop, px from the middle of the view: beside the
 *  work, nearer the edge on a narrow screen. */
const besideSpot = (view: Viewport, width: number) => Math.max(width / 2 + 24, Math.min(0.25 * view.width, view.width / 2 - width / 2 - 32));

/** The card at a stop: it hangs in the air beside the rock, and comes into
 *  the frame as the climber steps up and turns to the work. */
function besideWork(j: Journey, { side, reading }: CardStand, site: RidgeSite, view: Viewport, width: number): ItemPlacement {
  const spot = { x: side * besideSpot(view, width), y: 0.02 * view.height };
  const from = j.along - site.eyeAt;
  const opacity = j.ground === "ridge" ? smoothstep(-1.7, -0.7, from) * smoothstep(1.1, 0.45, from) : 0;
  if (opacity === 0) return { ...spot, scale: 1, opacity };
  const lens = lensOf(view);
  const [px, py] = [view.width / 2 / lens.across, view.height / 2 / lens.up];
  const shift = (work: number) => WORK_SHIFT * work * (view.width / 2);
  const gaze = gazeAt(site);
  // It stays put in the view as the climber glances down from one hand to
  // the other and leans in, and is left behind where that ended.
  const tilts = (glanceOf(site.id) ?? [[0, gaze.pitch]]).map(([, pitch]) => pitch);
  const pitch = from < -1e-6 ? tilts[0] : from > 1e-6 ? tilts[tilts.length - 1] : clamp(j.pitch, Math.min(...tilts), Math.max(...tilts));
  const eye = ridgeEye(site.eyeAt, gaze.lean, RIDGE_EYE - gaze.eye);
  const local = tilted(pitch, [((spot.x - shift(-side)) / px) * reading, (-spot.y / py) * reading, -reading]);
  const place = turnBy(RIDGE_HEADING + gaze.aside, local).map((v, i) => eye[i] + v - (j.eye[i] - j.leaning[i])) as Vec3;
  const [x, y, z] = tilted(-j.pitch, turnBy(-(j.heading + j.aside), place));
  if (z > -0.25 * reading) return { x: 0, y: 0, scale: 0, opacity: 0 };
  const scale = reading / -z;
  return { x: (x / -z) * px + shift(j.work), y: (-y / -z) * py, scale: Math.abs(scale - 1) < 1e-4 ? 1 : scale, opacity };
}

/** The part of the frame a card at a stop leaves free for the hands, the
 *  piece and the rope: left and right edge, as shares of the width. */
export function clearForWork(site: RidgeSite, view: Viewport, width: number): readonly [number, number] {
  const inner = (besideSpot(view, width) - width / 2) / view.width;
  return site.card!.side > 0 ? [0, 0.5 + inner] : [0.5 - inner, 1];
}

/** Turned about the axis to the right, up +. */
function tilted(angle: number, [x, y, z]: Vec3): Vec3 {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return [x, y * c - z * s, z * c + y * s];
}

function readingSpot(group: CardGroup, side: number, view: Viewport, width: number): { x: number; y: number } {
  const x = side * Math.max(0, Math.min((group === "ridge" ? 0.23 : 0.2) * view.width, (view.width - width) / 2 - 32));
  return { x, y: 0.02 * view.height };
}

/** Where the marker wand of a glacier card stands: at its outer edge. */
export function wandAt(stand: CardStand, view: Viewport, width: number): { x: number; z: number } {
  const { along, side } = stand;
  const px = readingSpot("glacier", side, view, width).x + side * (width / 2 + 16);
  const { eye, heading } = onWay("glacier", along - READING_DISTANCE);
  const [x, , z] = turnBy(heading, [(px / (view.width / 2)) * lensOf(view).across * READING_DISTANCE, 0, -READING_DISTANCE]);
  return { x: eye[0] + x, z: eye[2] + z };
}
