/**
 * The camera plan (SPEC §16) as a pure function of scroll progress, so it is
 * reversible by construction.
 *
 * First person:
 *   approach        the wide mountain; the climber walks in
 *   base            the one move in: the rock face fills the frame, then
 *                   the close wall takes over from it
 *   P1–P3           climbing; the view turns out over the valley for each
 *                   card, and back to the wall
 *   glacier         over the lip and across on foot, past the cards
 *   P4, P5          the upper wall, up to the ridge
 *   on lead         along the crest, past a card per role, to the last belay
 *   still climbing  the one move back out, to the climber on the ridge
 *
 * Progression: the wide mountain throughout, the climber moving up it.
 *
 * The scene damps progress itself, not the pose, so everything moves
 * together and with weight.
 */

import { ARETE_U, FACE_V, WALL_BREAK } from "./face";
import { EYE_HEIGHT, READING_DISTANCE, cardStand, snowHeightAt } from "./glacier";
import { type Vec3, clamp, clamp01, lerp, lerp3, normalize3, progressIn, smoothstep } from "./math";
import { BELAY_STAND, CREST_START, WALL_SITES, type WallSiteId, gazeAt, ridgePlan } from "./placements";
import { NOTCH_AT, RIDGE_START, crestRise, crestX } from "./ridge";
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
   *  On the walls y is also the face's v. */
  eye: Vec3;
  /** Looking up (+) or down, radians. */
  pitch: number;
  /** 0 = facing the way of the climb, 1 = turned out to the left, -1 = to
   *  the right. */
  turn: number;
  /** Turned to the work at hand beside the crest, radians, left +. */
  aside: number;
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
   *  order: the scroll kept for it. The view is still, on its feature, and no
   *  card is on screen. */
  placements: readonly PlacementRange[];
  /** Over the lip onto the glacier, and onto the ridge. */
  topOuts: readonly (readonly [number, number])[];
  /** Each glacier card is read over these. */
  items: readonly (readonly [number, number])[];
  /** And each "On lead" card on the ridge. */
  leads: readonly (readonly [number, number])[];
  /** At the snow ramp under the upper wall, at the brink of the gap, and
   *  with the wall filling the frame. */
  atRamp: number;
  atGap: number;
  atUpperWall: number;
  /** On the glacier's edge, a look out at the sun coming up. */
  sunrise: CardWindow;
}

export interface PlacementRange {
  id: WallSiteId | `ridge-placement-${number}` | "last-belay";
  from: number;
  to: number;
}

export function scheduleOf(layout: RouteLayout): Schedule {
  const sc = layout.screen;
  const cards = {} as Record<CardSegment, CardWindow>;
  let last = 0;
  for (const id of CARD_SEGMENTS) {
    const { top, bottom } = layout.cards[id];
    const w = { out: top + CARD.out * sc, read: top + CARD.read * sc, leave: bottom + CARD.leave * sc, back: bottom + CARD.back * sc };
    // Cards closer together than the turns need: share what there is.
    w.out = Math.max(w.out, last + 0.02 * sc);
    w.read = Math.max(w.read, w.out + 0.05 * sc);
    w.leave = Math.max(w.leave, w.read);
    cards[id] = w;
    last = w.back;
  }
  const split = (a: number, b: number, ...at: number[]) => at.map((t) => lerp(a, b, t));
  const placements: PlacementRange[] = [];
  const place = (id: PlacementRange["id"], from: number, to: number) => placements.push({ id, from, to });

  const inStart = Math.max(layout.cards.base.bottom, 0.02 * sc);
  const flyIn = [inStart, Math.max(inStart + 0.05 * sc, lerp(inStart, cards.p1.out, 0.77))] as const;
  place("p1-protection", ...(split(flyIn[1], cards.p1.out, 0.14, 0.9) as [number, number]));

  // Between two cards of the climb: the belay at the top of one pitch, then
  // the first piece on the next.
  const upTo = (belay: WallSiteId, a: number, piece: WallSiteId, b: number) => {
    const [b0, b1, p0, p1] = split(a, b, 0.17, 0.44, 0.57, 0.91);
    place(belay, b0, b1);
    place(piece, p0, p1);
  };
  upTo("p1-belay", cards.p1.back, "p2-protection", cards.p2.out);
  upTo("p2-belay", cards.p2.back, "p3-protection", cards.p3.out);

  const holds = (centres: readonly number[]) => {
    const spacing = Math.min(...centres.map((c, i) => (i ? c - centres[i - 1] : Infinity)), sc);
    const hold = Math.min(0.17 * sc, 0.3 * spacing);
    return centres.map((c) => [c - hold, c + hold] as const);
  };
  const items = holds(layout.items);
  const [b0, b1, t0, t1, l0, l1, l2, l3] = split(cards.p3.back, items[0][0], 0.1, 0.26, 0.3, 0.47, 0.46, 0.6, 0.72, 0.86);
  place("simul-glacier", b0, b1);

  const [atRamp, atGap, atUpperWall, q0, q1] = split(items[items.length - 1][1], cards.p4.out, 0.28, 0.46, 0.62, 0.7, 0.93);
  place("p4-protection", q0, q1);
  upTo("p4-belay", cards.p4.back, "p5-protection", cards.p5.out);

  const leads = holds(layout.leads);
  const [c0, c1, s0, s1] = split(cards.p5.back, leads[0][0], 0.08, 0.28, 0.33, 0.62);
  place("simul-ridge", c0, c1);
  ridgePlan(leads.length).sites.forEach((site, k) => {
    // The site is after every other card.
    const [a, b] = split(leads[2 * k][1], leads[2 * k + 1][0], 0.33, 0.7);
    place(site.id, a, b);
  });

  const lastRead = leads[leads.length - 1][1];
  const ending = layout.cards["still-climbing"].top;
  const [e0, e1, outStart] = split(lastRead, Math.max(ending, lastRead + 0.2 * sc), 0.19, 0.44, 0.47);
  place("last-belay", e0, e1);
  const pullOut = [outStart, Math.max(outStart + 0.02 * sc, Math.min(ending + 0.05 * sc, lerp(outStart, 1, 0.97)))] as const;
  return { flyIn, pullOut, cards, placements, topOuts: [[t0, t1], [s0, s1]], items, leads, atRamp, atGap, atUpperWall, sunrise: { out: l0, read: l1, leave: l2, back: l3 } };
}

/* ---------- where ---------- */

/** Eye to the wall while climbing, metres. */
export const EYE_DISTANCE = 2.2;
/** And while placing a piece: within reach. */
const WORK_DISTANCE = 1.3;
/** The eye's place across the wall. */
const LINE_U = 0.25;
/** Looking out, the climber leans in and right: more of the valley shows
 *  past the edge of the wall. (Mirrored for a look to the right.) */
const LEAN = { u: 0.9, z: -0.5 } as const;
const DEG = Math.PI / 180;
/** Looking up the wall; out over the valley; over the glacier; along the
 *  crest; at the last belay. */
const PITCH = { wall: 5 * DEG, out: -12 * DEG, sunrise: -5 * DEG, lip: -20 * DEG, snow: -7 * DEG, ramp: -13 * DEG, gap: -20 * DEG, foot: 12 * DEG, crest: -11 * DEG, belay: -10 * DEG } as const;
const RIDGE_EYE = 1.55;

const ridgeEyeY = (s: number) => RIDGE_START.y + crestRise(s) + RIDGE_EYE;

/** Everything about the first-person eye as tracks over progress. */
function plan(layout: RouteLayout) {
  const s = scheduleOf(layout);
  const c = s.cards;
  const near = EYE_DISTANCE;
  const far = -WALL_BREAK.setback;
  const top = WALL_BREAK.v;
  const [lip1, lip2] = s.topOuts;
  const mid = ([a, b]: readonly [number, number]) => lerp(a, b, 0.45);
  // Up a pitch: slowly while its card is read, on afterwards.
  const pitch = (w: CardWindow, v: number): Knot[] => [[w.out, v - 0.75], [w.read, v - 0.15], [w.leave, v + 0.15], [w.back, v + 0.75]];

  const stand = s.items.map((_, i) => cardStand(i, s.items.length).z + READING_DISTANCE);
  const start = -1.4;
  const crest = ridgePlan(s.leads.length);
  const spot = (id: PlacementRange["id"]) => s.placements.find((q) => q.id === id)!;
  /** At a stop on a wall: still, bar a little life. */
  const at = (id: WallSiteId, value: (site: (typeof WALL_SITES)[WallSiteId]) => number, drift = 0): Knot[] => {
    const { from, to } = spot(id);
    const v = value(WALL_SITES[id]);
    return [[from, v - drift], [to, v + drift]];
  };
  const rise = (id: WallSiteId) => at(id, (w) => w.eyeV, 0.03);
  /** In to arm's length, and out again. */
  const reach = (id: WallSiteId, base = near): Knot[] => {
    const { from, to } = spot(id);
    const w = base - near + WORK_DISTANCE;
    return [[from - 0.07 * layout.screen, base], [from, w], [to, w], [to + 0.07 * layout.screen, base]];
  };
  const gaze = (id: WallSiteId) => at(id, (w) => Math.atan2(w.v - w.eyeV, WORK_DISTANCE));

  const y = createTrack([
    [s.flyIn[1], 1.6],
    ...rise("p1-protection"),
    ...pitch(c.p1, 3.4),
    ...rise("p1-belay"),
    ...rise("p2-protection"),
    ...pitch(c.p2, 8.4),
    ...rise("p2-belay"),
    ...rise("p3-protection"),
    ...pitch(c.p3, 13.4),
    ...rise("simul-glacier"),
    [mid(lip1), top + 0.95],
    [lip1[1], snowHeightAt(0, start) + EYE_HEIGHT],
    [s.atUpperWall, snowHeightAt(0, far + near) + EYE_HEIGHT],
    ...rise("p4-protection"),
    ...pitch(c.p4, 22.6),
    ...rise("p4-belay"),
    ...rise("p5-protection"),
    ...pitch(c.p5, 28),
    ...rise("simul-ridge"),
    [mid(lip2), FACE_V.to + 0.95],
    [lip2[1], ridgeEyeY(CREST_START)],
  ]);
  const z = createTrack([
    [s.flyIn[1], near],
    ...reach("p1-protection"),
    ...reach("p1-belay"),
    ...reach("p2-protection"),
    ...reach("p2-belay"),
    ...reach("p3-protection"),
    ...reach("simul-glacier").slice(0, 3),
    [mid(lip1), 1.5],
    [lip1[1], start],
    [s.sunrise.leave, start - 0.15],
    ...s.items.flatMap(([a, b], i): Knot[] => [[a, stand[i]], [b, stand[i]]]),
    [s.atRamp, far + 7.6],
    [s.atGap, far + 3.3],
    [s.atUpperWall, far + near],
    ...reach("p4-protection", far + near),
    ...reach("p4-belay", far + near),
    ...reach("p5-protection", far + near),
    ...reach("simul-ridge", far + near).slice(0, 3),
    [mid(lip2), far + 1.5],
    [lip2[1], far - CREST_START],
    ...s.leads.flatMap(([a, b], i): Knot[] => {
      const site = s.placements.find((q) => q.from > b && q.id.startsWith("ridge") && q.to < (s.leads[i + 1]?.[0] ?? 0));
      const here: Knot[] = [[a, far - crest.stands[i] + 0.12], [b, far - crest.stands[i] - 0.12]];
      if (!site) return here;
      const eye = far - crest.sites.find((q) => q.id === site.id)!.eyeAt;
      return [...here, [site.from, eye], [site.to, eye]];
    }),
    [spot("last-belay").from, far - BELAY_STAND],
  ]);
  const out = (w: CardWindow, facing: number): Knot[] => [[w.out, facing], [w.read, PITCH.out], [w.leave, PITCH.out], [w.back, facing]];
  // Beside the crest the climber crouches and turns to the rock.
  const turning = 0.12 * layout.screen;
  const sites = crest.sites.map((q) => ({ ...spot(q.id), ...gazeAt(q) }));
  const swing = (value: (q: (typeof sites)[number]) => number, base: number) =>
    createTrack(sites.length ? sites.flatMap((q): Knot[] => [[q.from - turning, base], [q.from, value(q)], [q.to, value(q)], [q.to + turning, base]]) : [[0, base]]);
  const aside = swing((q) => q.aside, 0);
  const crouch = swing((q) => RIDGE_EYE - q.eye, 0);
  const tilt = createTrack([
    [s.flyIn[1], PITCH.wall],
    ...gaze("p1-protection"),
    ...out(c.p1, PITCH.wall),
    ...gaze("p1-belay"),
    ...gaze("p2-protection"),
    ...out(c.p2, PITCH.wall),
    ...gaze("p2-belay"),
    ...gaze("p3-protection"),
    ...out(c.p3, PITCH.wall),
    ...gaze("simul-glacier"),
    [mid(lip1), PITCH.lip],
    [s.sunrise.read, PITCH.sunrise],
    [s.sunrise.leave, PITCH.sunrise],
    [s.sunrise.back, PITCH.snow],
    [s.items[s.items.length - 1][1], PITCH.snow],
    [s.atRamp, PITCH.ramp],
    [s.atGap, PITCH.gap],
    [s.atUpperWall, PITCH.foot],
    ...gaze("p4-protection"),
    ...out(c.p4, PITCH.wall),
    ...gaze("p4-belay"),
    ...gaze("p5-protection"),
    ...out(c.p5, PITCH.wall),
    ...gaze("simul-ridge"),
    [mid(lip2), PITCH.lip],
    [lip2[1], PITCH.crest],
    ...sites.flatMap(({ from, to, pitch }): Knot[] => [[from - turning, PITCH.crest], [from, pitch], [to, pitch], [to + turning, PITCH.crest]]),
    [spot("last-belay").from, PITCH.belay],
  ]);
  const facing = (id: CardSegment) => (CARD_SIDE[id] === "left" ? 1 : -1);
  const looks: [CardWindow, number][] = [
    [c.p1, facing("p1")], [c.p2, facing("p2")], [c.p3, facing("p3")], [s.sunrise, 1],
    [c.p4, facing("p4")], [c.p5, facing("p5")],
  ];
  const turn = createTrack(looks.flatMap(([w, to]): Knot[] => [[w.out, 0], [w.read, to], [w.leave, to], [w.back, 0]]));
  return { schedule: s, y, z, tilt, turn, aside, crouch };
}

const plans = new WeakMap<RouteLayout, ReturnType<typeof plan>>();
function planOf(layout: RouteLayout) {
  let made = plans.get(layout);
  if (!made) plans.set(layout, (made = plan(layout)));
  return made;
}

/** The climber is already on the way when the page opens. */
const START = 0.5;

function gaitAt(trail: number): Journey["gait"] {
  const onFoot = trail < keyOf("foot") || (trail >= keyOf("glacier-in") && trail < keyOf("glacier-out")) || trail > keyOf("ridge");
  return onFoot ? "walk" : "climb";
}

/** The journey in first person. */
export function journeyAt(progress: number, layout: RouteLayout): Journey {
  const p = clamp01(progress);
  const { schedule: s, y, z, tilt, turn, aside, crouch } = planOf(layout);
  const [lip1, lip2] = s.topOuts;
  const ground: Ground = p < lerp(...lip1, 0.6) ? "lower-wall" : p < s.atUpperWall ? "glacier" : p < lerp(...lip2, 0.6) ? "upper-wall" : "ridge";

  const eyeZ = z(p);
  const along2 = RIDGE_START.z - eyeZ;
  const onRidge = p >= lip2[1];
  const onSnow = p > lip1[1] && p < s.atUpperWall;
  const x = ground === "ridge" ? lerp(LINE_U, crestX(along2), smoothstep(-0.5, 3, along2)) : LINE_U * (1 - glacierWalk(eyeZ));
  const trail = along(
    [
      [0, START],
      [lerp(...s.flyIn, 0.55), keyOf("foot")],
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
  return {
    firstPerson: clamp01(smoothstep(...s.flyIn, p) - smoothstep(...s.pullOut, p)),
    trail,
    gait: gaitAt(trail),
    frame: leaving ? "end" : "approach",
    drift: leaving ? progressIn(s.pullOut[0], 1, p) : progressIn(0, s.flyIn[1], p),
    eye: [lerp(x, Math.sign(facing) * LEAN.u, lean), onRidge ? ridgeEyeY(along2) - crouch(p) : onSnow ? snowHeightAt(0, eyeZ) + EYE_HEIGHT : y(p), eyeZ + LEAN.z * lean],
    pitch: tilt(p),
    turn: facing,
    aside: onRidge ? aside(p) : 0,
    ground,
  };
}

/** 0 on the walls, 1 out on the glacier, where the track is the middle. */
function glacierWalk(eyeZ: number): number {
  return smoothstep(0, -4, eyeZ) * smoothstep(-WALL_BREAK.setback + 3, -WALL_BREAK.setback + 8, eyeZ);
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
    const height = id === "approach" ? 1 : id === "glacier" ? 6 * 0.85 : id === "on-lead" ? 4 * 1.4 : 0.75;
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
  /** Opacity of the first-person drawing over the wide mountain. */
  stageAlpha: number;
  /** Turn from -z to the left, radians. */
  yaw: number;
}

/** World units per metre in first person. Large enough that the close wall
 *  takes over from the wide mountain at the same distance from the eye. */
export const STAGE_SCALE = 4;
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
const FRAMES: Record<Journey["frame"], [WideFrame, WideFrame]> = {
  approach: [
    { target: [2, 36, 50], distance: 262, azimuth: -4, elevation: 5 },
    { target: [2, 36, 66], distance: 225, azimuth: -2, elevation: 5 },
  ],
  end: [
    { target: [16, 58, 40], distance: 190, azimuth: 8, elevation: 2 },
    { target: [14, 55, 40], distance: 215, azimuth: 6, elevation: 1 },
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
function cardRightOf({ width, cardRight }: Viewport): number {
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

/** Where the stage stands: its wall on the rock buttress the camera flies
 *  at, and for the way out its last belay on the ridge. */
function stageOrigin(j: Journey, trail: Trail): Vec3 {
  if (j.frame === "end") {
    const [x, y, z] = trail.at(keyOf("last-belay"));
    const s = NOTCH_AT;
    return [x - STAGE_SCALE * crestX(s), y + 1 - STAGE_SCALE * (RIDGE_START.y + crestRise(s)), z + 1 - STAGE_SCALE * (RIDGE_START.z - s)];
  }
  const [x, y, z] = trail.at(keyOf("foot") + 0.5);
  return [x, y - STAGE_SCALE * 1.4, z + 0.5];
}

/** The stage takes over between these distances to what the camera is
 *  looking at (world units), going in and coming out. */
const TAKE_OVER = { approach: [11.4, 9], end: [30, 11] } as const;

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

  const stage = stageOrigin(j, trail);
  const turned = turnFor(view, j.ground);
  const yaw = turned.yaw * j.turn + j.aside;
  const forward: Vec3 = [-Math.sin(yaw) * Math.cos(j.pitch), Math.sin(j.pitch), -Math.cos(yaw) * Math.cos(j.pitch)];
  const eye = j.eye.map((v, i) => stage[i] + v * STAGE_SCALE) as Vec3;
  const reach = STAGE_SCALE * EYE_DISTANCE;
  const near = { target: eye.map((v, i) => v + forward[i] * reach) as Vec3, distance: reach, direction: forward.map((v) => -v) as Vec3 };

  const t = j.firstPerson;
  // One continuous move: first find the climber, then close in. Distance
  // shrinks evenly in log space, so it never seems to rush.
  const target = lerp3(wide.target, near.target, smoothstep(0, 0.6, t));
  const distance = wide.distance * Math.pow(near.distance / wide.distance, t);
  const lift = 0.1 * Math.sin(Math.PI * t);
  const dir = normalize3([
    lerp(wide.direction[0], near.direction[0], t) + 1.5 * lift,
    lerp(wide.direction[1], near.direction[1], t) + lift,
    lerp(wide.direction[2], near.direction[2], t),
  ]);
  const takeOver = j.frame === "progression" ? 0 : smoothstep(TAKE_OVER[j.frame][0], TAKE_OVER[j.frame][1], distance);
  return {
    position: [target[0] + dir[0] * distance, target[1] + dir[1] * distance, target[2] + dir[2] * distance],
    target,
    fov: lerp(WIDE_FOV, (2 * Math.atan(lensOf(view).up)) / DEG, smoothstep(0.35, 1, t)),
    near: clamp(distance * 0.03, 0.25, 4),
    shift: t >= 1 ? turned.shift * j.turn : 0.86 * lensShift(view.width) * smoothstep(0.75, 0.2, t),
    distance,
    stage,
    stageAlpha: takeOver,
    yaw,
  };
}

/** The figure is only on the wide mountain, and gone before it is close
 *  enough to look out of place. */
export function figureAlpha(pose: CameraPose): number {
  return smoothstep(17, 30, pose.distance) * (1 - pose.stageAlpha);
}

/* ---------- the cards along the way ---------- */

/** The cards that are walked past: "Also built" on the glacier, "On lead" on
 *  the ridge. */
export type CardGroup = "glacier" | "ridge";

/** Where a card stands and how it is read: z in stage metres, the side of
 *  the way it is on, and the eye's distance from it while it is read. */
export interface CardStand {
  z: number;
  side: 1 | -1;
  reading: number;
}
export function standOf(group: CardGroup, i: number, n: number): CardStand {
  if (group === "glacier") return { ...cardStand(i, n), reading: READING_DISTANCE };
  const { stands, reading } = ridgePlan(n);
  return { z: RIDGE_START.z - stands[i] - reading, side: i % 2 ? 1 : -1, reading };
}

export interface ItemPlacement {
  /** Centre of the card, px from the middle of the viewport. */
  x: number;
  y: number;
  /** 1 while it is read. */
  scale: number;
  opacity: number;
}

/** How a card comes and goes, in reading distances: it comes into sight over
 *  `from`, and is gone over `past`, when it is beside the reader. */
const SIGHT = { glacier: { from: [5.6, 4.2] }, ridge: { from: [2.4, 1.75] }, past: [0.57, 0.77] } as const;
/** Turned this far from the way ahead, no card is in sight. */
const LOOKING_AWAY = 0.25;

/** A card as the walker sees it: standing beside the way, `width` px wide
 *  when read. Uses the same projection as the camera, which looks straight
 *  ahead then. */
export function itemPlacementAt(j: Journey, group: CardGroup, { z, side, reading }: CardStand, view: Viewport, width: number): ItemPlacement {
  const ahead = (j.eye[2] - z) / reading;
  const near = Math.abs(ahead - 1) * reading < 0.125 ? 1 : ahead;
  const scale = near > 0.13 ? 1 / near : 0;
  const { x, y, horizon } = readingSpot(group, side, view, width);
  const seen = j.ground === group ? smoothstep(LOOKING_AWAY, 0, Math.abs(j.turn)) * smoothstep(LOOKING_AWAY, 0, Math.abs(j.aside)) : 0;
  const { from } = SIGHT[group];
  return { x: x * scale, y: horizon + (y - horizon) * scale, scale, opacity: seen * smoothstep(from[0], from[1], ahead) * smoothstep(SIGHT.past[0], SIGHT.past[1], ahead) };
}

function readingSpot(group: CardGroup, side: number, view: Viewport, width: number): { x: number; y: number; horizon: number } {
  const x = side * Math.max(0, Math.min((group === "ridge" ? 0.23 : 0.2) * view.width, (view.width - width) / 2 - 32));
  const pitch = group === "ridge" ? PITCH.crest : PITCH.snow;
  return { x, y: 0.02 * view.height, horizon: (Math.tan(pitch) / lensOf(view).up) * (view.height / 2) };
}

/** Where the marker wand of a glacier card stands: at its outer edge. */
export function wandAt(stand: CardStand, view: Viewport, width: number): { x: number; z: number } {
  const { z, side } = stand;
  const px = readingSpot("glacier", side, view, width).x + side * (width / 2 + 16);
  return { x: (px / (view.width / 2)) * lensOf(view).across * READING_DISTANCE, z };
}
