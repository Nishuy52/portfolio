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
 *   on lead         along the crest to the last belay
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
  ground: Ground;
}

/* ---------- when ---------- */

/** One card on a wall or the ridge: the view turns out over [out, read],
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
export const CARD_SIDE = { p1: "left", p2: "right", p3: "left", p4: "right", p5: "left", "on-lead": "right" } as const satisfies Record<CardSegment, "left" | "right">;
const CARD_SEGMENTS = ["p1", "p2", "p3", "p4", "p5", "on-lead"] as const;
type CardSegment = (typeof CARD_SEGMENTS)[number];

export interface Schedule {
  /** The move in, and the move out. */
  flyIn: readonly [number, number];
  pullOut: readonly [number, number];
  cards: Readonly<Record<CardSegment, CardWindow>>;
  /** The two bolts are held in view over these. */
  bolts: readonly (readonly [number, number])[];
  /** Over the lip onto the glacier, and onto the ridge. */
  topOuts: readonly (readonly [number, number])[];
  /** Each glacier card is read over these. */
  items: readonly (readonly [number, number])[];
  /** At the snow ramp under the upper wall, at the brink of the gap, and
   *  with the wall filling the frame. */
  atRamp: number;
  atGap: number;
  atUpperWall: number;
  /** On the glacier's edge, a look out at the sun coming up. */
  sunrise: CardWindow;
  /** On the crest, the other side: just mountains. */
  overlook: CardWindow;
  atBelay: number;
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
  const inEnd = Math.max(cards.p1.out - 0.22 * sc, 0.05 * sc);
  const flyIn = [clamp(layout.cards.base.bottom - 0.6 * sc, 0.02 * sc, inEnd - 0.03 * sc), inEnd] as const;

  const { items: centres } = layout;
  const spacing = centres.length > 1 ? (centres[centres.length - 1] - centres[0]) / (centres.length - 1) : sc;
  const hold = Math.min(0.17 * sc, 0.3 * spacing);
  const items = centres.map((c) => [c - hold, c + hold] as const);

  const split = (a: number, b: number, ...at: number[]) => at.map((t) => lerp(a, b, t));
  const [b0, b1, t0, t1] = split(cards.p3.back, items[0][0], 0.24, 0.3, 0.32, 0.48);
  const [l0, l1, l2, l3] = split(cards.p3.back, items[0][0], 0.46, 0.6, 0.72, 0.86);
  const [c0, c1, s0, s1] = split(cards.p5.back, cards["on-lead"].out, 0.34, 0.43, 0.46, 0.76);
  const [atRamp, atGap, atUpperWall] = split(items[items.length - 1][1], cards.p4.out, 0.34, 0.58, 0.8);
  const ending = layout.cards["still-climbing"].top;
  const outStart = Math.max(ending - 0.46 * sc, cards["on-lead"].back + 0.02 * sc);
  const pullOut = [outStart, Math.min(outStart + 0.95 * sc, lerp(outStart, 1, 0.9))] as const;
  const [o0, o1, o2, o3, atBelay] = split(cards["on-lead"].back, outStart, 0.12, 0.3, 0.38, 0.56, 0.8);
  return { flyIn, pullOut, cards, bolts: [[b0, b1], [c0, c1]], topOuts: [[t0, t1], [s0, s1]], items, atRamp, atGap, atUpperWall, atBelay, sunrise: { out: l0, read: l1, leave: l2, back: l3 }, overlook: { out: o0, read: o1, leave: o2, back: o3 } };
}

/* ---------- where ---------- */

/** Eye to the wall while climbing, metres. */
export const EYE_DISTANCE = 2.2;
/** The eye's place across the wall. */
const LINE_U = 0.25;
/** Looking out, the climber leans in and right: more of the valley shows
 *  past the edge of the wall. (Mirrored for a look to the right.) */
const LEAN = { u: 0.9, z: -0.5 } as const;
const DEG = Math.PI / 180;
/** Looking up the wall; out over the valley; over the glacier; along the
 *  crest; at the last belay. */
const PITCH = { wall: 5 * DEG, bolt: 9 * DEG, out: -12 * DEG, sunrise: -5 * DEG, lip: -20 * DEG, snow: -7 * DEG, ramp: -13 * DEG, gap: -20 * DEG, foot: 12 * DEG, crest: -11 * DEG, belay: -10 * DEG } as const;
/** The climber stands here at the last belay, along the ridge. */
export const BELAY_STAND = NOTCH_AT - 1.75;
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
  const crestStart = 1.4;

  const y = createTrack([
    [s.flyIn[1], 1.6],
    ...pitch(c.p1, 3.4),
    ...pitch(c.p2, 8.4),
    ...pitch(c.p3, 13.4),
    [s.bolts[0][0], top - 1.4],
    [s.bolts[0][1], top - 1.32],
    [mid(lip1), top + 0.95],
    [lip1[1], snowHeightAt(0, start) + EYE_HEIGHT],
    [s.atUpperWall, snowHeightAt(0, far + near) + EYE_HEIGHT],
    ...pitch(c.p4, 22.6),
    ...pitch(c.p5, 28),
    [s.bolts[1][0], FACE_V.to - 1.45],
    [s.bolts[1][1], FACE_V.to - 1.37],
    [mid(lip2), FACE_V.to + 0.95],
    [lip2[1], ridgeEyeY(crestStart)],
  ]);
  const z = createTrack([
    [s.bolts[0][1], near],
    [mid(lip1), 1.5],
    [lip1[1], start],
    [s.sunrise.leave, start - 0.15],
    ...s.items.flatMap(([a, b], i): Knot[] => [[a, stand[i]], [b, stand[i]]]),
    [s.atRamp, far + 7.6],
    [s.atGap, far + 3.3],
    [s.atUpperWall, far + near],
    [s.bolts[1][1], far + near],
    [mid(lip2), far + 1.5],
    [lip2[1], far - crestStart],
    [c["on-lead"].out, far - 4.6],
    [c["on-lead"].read, far - 5.4],
    [c["on-lead"].leave, far - 5.8],
    [c["on-lead"].back, far - 6.8],
    [s.atBelay, far - BELAY_STAND],
  ]);
  const out = (w: CardWindow, facing: number): Knot[] => [[w.out, facing], [w.read, PITCH.out], [w.leave, PITCH.out], [w.back, facing]];
  const tilt = createTrack([
    [s.flyIn[1], PITCH.wall],
    ...out(c.p1, PITCH.wall),
    ...out(c.p2, PITCH.wall),
    ...out(c.p3, PITCH.wall),
    [s.bolts[0][0], PITCH.bolt],
    [s.bolts[0][1], PITCH.bolt],
    [mid(lip1), PITCH.lip],
    [s.sunrise.read, PITCH.sunrise],
    [s.sunrise.leave, PITCH.sunrise],
    [s.sunrise.back, PITCH.snow],
    [s.items[s.items.length - 1][1], PITCH.snow],
    [s.atRamp, PITCH.ramp],
    [s.atGap, PITCH.gap],
    [s.atUpperWall, PITCH.foot],
    ...out(c.p4, PITCH.wall),
    ...out(c.p5, PITCH.wall),
    [s.bolts[1][0], PITCH.bolt],
    [s.bolts[1][1], PITCH.bolt],
    [mid(lip2), PITCH.lip],
    [lip2[1], PITCH.crest],
    ...out(c["on-lead"], PITCH.crest),
    ...out(s.overlook, PITCH.crest),
    [s.atBelay, PITCH.belay],
  ]);
  const facing = (id: CardSegment) => (CARD_SIDE[id] === "left" ? 1 : -1);
  const looks: [CardWindow, number][] = [
    [c.p1, facing("p1")], [c.p2, facing("p2")], [c.p3, facing("p3")], [s.sunrise, 1],
    [c.p4, facing("p4")], [c.p5, facing("p5")], [c["on-lead"], facing("on-lead")], [s.overlook, 1],
  ];
  const turn = createTrack(looks.flatMap(([w, to]): Knot[] => [[w.out, 0], [w.read, to], [w.leave, to], [w.back, 0]]));
  return { schedule: s, y, z, tilt, turn };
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
  const { schedule: s, y, z, tilt, turn } = planOf(layout);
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
  const leaving = p > s.atBelay;
  const facing = turn(p);
  const lean = ground === "lower-wall" || ground === "upper-wall" ? Math.abs(facing) : 0;
  return {
    firstPerson: clamp01(smoothstep(...s.flyIn, p) - smoothstep(...s.pullOut, p)),
    trail,
    gait: gaitAt(trail),
    frame: leaving ? "end" : "approach",
    drift: leaving ? progressIn(s.pullOut[0], 1, p) : progressIn(0, s.flyIn[1], p),
    eye: [lerp(x, Math.sign(facing) * LEAN.u, lean), onRidge ? ridgeEyeY(along2) : onSnow ? snowHeightAt(0, eyeZ) + EYE_HEIGHT : y(p), eyeZ + LEAN.z * lean],
    pitch: tilt(p),
    turn: facing,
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
    if (id !== "approach" && id !== "base") y += 1.15;
    const height = id === "approach" ? 1 : id === "glacier" ? 6 * 0.85 : 0.75;
    const b = { id, top: y, height };
    y += height;
    return b;
  });
  const glacier = boxes.find((b) => b.id === "glacier")!;
  const items = Array.from({ length: 6 }, (_, i) => ({ top: glacier.top + i * 0.85, height: 0.85 }));
  return layoutFromBoxes(boxes, 1, y - 1, items);
})();

/** Where in STEPS_LAYOUT each section stands still. */
export function stepOf(id: SegmentId): number {
  if (id === "base") return scheduleOf(STEPS_LAYOUT).flyIn[0];
  if (id === "glacier") return STEPS_LAYOUT.items[2];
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
  // On the crest there is no wall to keep; half-left shows the drop.
  if (ground === "ridge") return { yaw: 46 * DEG, shift };
  if (ground === "glacier") return { yaw: 82 * DEG, shift: 0.12 };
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
  const yaw = turned.yaw * j.turn;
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

/* ---------- the glacier cards ---------- */

export interface ItemPlacement {
  /** Centre of the card, px from the middle of the viewport. */
  x: number;
  y: number;
  /** 1 while it is read. */
  scale: number;
  opacity: number;
}

/** Card `i` of `n` as the walker sees it: a sign standing by the track,
 *  `width` px wide when read. Uses the same projection as the camera, which
 *  looks straight ahead on the glacier. */
export function itemPlacementAt(j: Journey, i: number, n: number, view: Viewport, width: number): ItemPlacement {
  const { z, side } = cardStand(i, n);
  const ahead = j.eye[2] - z;
  const scale = ahead > 0.4 ? READING_DISTANCE / ahead : 0;
  const { x, y, horizon } = readingSpot(side, view, width);
  const seen = j.ground === "glacier" ? smoothstep(0.25, 0, Math.abs(j.turn)) : 0;
  return { x: x * scale, y: horizon + (y - horizon) * scale, scale, opacity: seen * smoothstep(17, 12.5, ahead) * smoothstep(1.7, 2.3, ahead) };
}

function readingSpot(side: number, view: Viewport, width: number): { x: number; y: number; horizon: number } {
  const x = side * Math.max(0, Math.min(0.2 * view.width, (view.width - width) / 2 - 32));
  return { x, y: 0.02 * view.height, horizon: (Math.tan(PITCH.snow) / lensOf(view).up) * (view.height / 2) };
}

/** Where the marker wand of card `i` stands: at the card's outer edge. */
export function wandAt(i: number, n: number, view: Viewport, width: number): { x: number; z: number } {
  const { z, side } = cardStand(i, n);
  const px = readingSpot(side, view, width).x + side * (width / 2 + 16);
  return { x: (px / (view.width / 2)) * lensOf(view).across * READING_DISTANCE, z };
}
