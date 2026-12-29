/**
 * Works out what the hands hold on the way, from the real rock and ice: run
 * by the bake (plan.test.ts), never by the page.
 *
 * It walks the journey and keeps two hands on holds that stay within reach.
 * The one that will have to let go first moves next, to the hold that will
 * serve longest; the other stays put. Nothing moves near a stop, where the
 * hands go to the gear, and the hand on the card's side is off the rock
 * while the view is turned to it.
 */

import { Quaternion, Vector3 } from "three";
import { FACE_V, WALL_BREAK, WALL_TOP, onStage } from "@/lib/scene/face";
import { type Journey, itemPlacementAt, journeyAt, lensOf, scheduleOf, standOf, turnFor } from "@/lib/scene/journey";
import { clamp } from "@/lib/scene/math";
import { rockAt } from "@/lib/scene/massif";
import { WALL_SITES, wallFeatures } from "@/lib/scene/placements";
import { walkPage } from "@/lib/scene/testPage";
import type { StopId } from "@/lib/rigs/contract";
import { SWING, toolOnHold } from "../climb";
import { handFacing } from "../grips";
import { wristForGrip } from "../ik";
import { type PoseName, getPose } from "../poses";
import type { Side } from "../skeleton";
import { handOnTool } from "../tool";
import type { HandsPlan, Stay } from "./plan";
import { ON_RIDGE, routeAt, upperRoute } from "./route";
import { JOURNEY_ARM, LIFT, ONE_HAND, STOP_REACH, armFor, armNearEye, facingOf, moving, paced, staying, shiftOf } from "./sample";
import { sleeveEndSeen } from "./sight";
import { crestAt, face, forearmDepth, gloveDepth, groundAt, shaftDepth, tipsOff } from "./surface";

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const signOf = (side: Side) => (side === "right" ? 1 : -1);
const other = (side: Side): Side => (side === "right" ? "left" : "right");

/** The page it is planned on. The way of the eye hardly hangs on it. */
const VIEW = { width: 1440, height: 900 };
/** Cards along the ridge. */
const LEADS = [0, 1, 2];
const LAYOUT = walkPage(VIEW.height).layout;
/** Step of the walk through the journey, route metres. */
const STEP = 0.02;

interface Hold {
  kind: "hand" | "hook" | "stick";
  position: Vector3;
  quaternion: Quaternion;
  normal: Vector3;
  lean: number;
  pose: PoseName;
  /** How good it is to have, in metres of reach. */
  worth: number;
}

/* ---------- the way of the eye ---------- */

/** The journey at even steps of the route, and the scrolling to it: pixels of
 *  the page at `s`, and back. */
function wayOf(): { at: (s: number) => Journey; pxAt: (s: number) => number; sAt: (px: number) => number } {
  const pixels = new Float64Array(60001);
  const list: { s: number; j: Journey }[] = [];
  const n = 60000;
  for (let i = 0; i <= n; i++) {
    const j = journeyAt(i / n, LAYOUT);
    const s = routeAt(j);
    pixels[i] = Math.max(s, i ? pixels[i - 1] : 0);
    if (!list.length || s >= list[list.length - 1].s + STEP / 2) list.push({ s, j });
  }
  const { scrollMax } = walkPage(VIEW.height);
  const pxAt = (s: number) => {
    let lo = 0, hi = n;
    while (hi > lo) {
      const mid = (lo + hi) >> 1;
      if (pixels[mid] < s) lo = mid + 1;
      else hi = mid;
    }
    return (lo / n) * scrollMax;
  };
  const sAt = (px: number) => pixels[Math.round(clamp(px / scrollMax, 0, 1) * n)];
  const at = (s: number) => {
    let lo = 0, hi = list.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (list[mid].s <= s) lo = mid;
      else hi = mid;
    }
    return (s - list[lo].s < list[hi].s - s ? list[lo] : list[hi]).j;
  };
  return { at, pxAt, sAt };
}

/* ---------- what there is to hold ---------- */

/** Rock deeper than this in a glove, or a glove in rock, is a bad hold. */
const TOUCH = { palm: 0.006, tips: 0.016 } as const;
/** A finger further off the rock than this holds nothing: the edge has to be there for all four. */
export const FINGER_OFF = 0.03;

/** A glove on a hold, eased out until it lies on the rock and not in it. */
function seat(side: Side, at: Vector3, quaternion: Quaternion, normal: Vector3, pose: PoseName, worth: number): Hold | null {
  const sample = getPose(pose);
  for (let out = 0; out <= 0.036; out += 0.004) {
    const position = at.clone().addScaledVector(normal, out);
    const wrist = wristForGrip({ position, quaternion }, sample, side), { palm, tips } = gloveDepth(wrist, quaternion, sample, side);
    if (palm <= TOUCH.palm && tips <= TOUCH.tips) return Math.max(...tipsOff(wrist, quaternion, sample, side)) > FINGER_OFF ? null : { kind: "hand", position, quaternion, normal, lean: 0, pose, worth: worth - out * 6 };
  }
  return null;
}

/** A flat hand, tipped back as far as the curl of its fingers asks. */
function flat(side: Side, at: Vector3, quaternion: Quaternion, normal: Vector3, worth: number): Hold | null {
  let best: Hold | null = null;
  for (const tip of [0, 10, 20, 30]) {
    const h = seat(side, at, quaternion.clone().multiply(new Quaternion().setFromAxisAngle(V(1, 0, 0), (tip * Math.PI) / 180)), normal, "press", worth);
    if (h && (!best || h.worth > best.worth)) best = h;
  }
  return best;
}

/** Holds do not hang on who asks: each place is looked at once. */
const memo = new Map<string, readonly Hold[]>();
function once(key: string, make: () => (Hold | null)[]): readonly Hold[] {
  let hit = memo.get(key);
  if (!hit) memo.set(key, (hit = make().filter((h) => h !== null)));
  return hit;
}
/** Even places from `a` to `b`, the same ones whoever asks. */
function* grid(a: number, b: number, step: number): Generator<number> {
  for (let i = Math.ceil(a / step); i * step <= b; i++) yield i * step;
}

const NEAR = { across: 0.62, down: 0.55, up: 0.62 } as const;

/** Edges, cracks and plain rock on a wall, for a gloved hand. */
function wallHolds(side: Side, eye: Vector3): Hold[] {
  const lower = eye.z > -8;
  const [rise, back] = lower ? [0, 0] : [WALL_BREAK.rise, WALL_BREAK.setback];
  const v0 = eye.y - rise;
  const s = signOf(side);
  const stage = (u: number, v: number, w: number) => V(u, v + rise, w - back);
  const upright = handFacing(V(0, 0, -1), V(s * 0.12, 1, 0));
  const lip = (u: number, v: number, w: number, worth: number) =>
    (["crimp", "jug"] as const).map((pose) => seat(side, stage(u, v + 0.004, w - (pose === "crimp" ? 0.006 : -0.012)), upright, V(0, 0.25, 1).normalize(), pose, worth));
  const holds: Hold[] = [];
  for (const e of face.edges) {
    if (e.kind !== "hold" || Math.abs(e.position[0] - eye.x) > NEAR.across || Math.abs(e.position[1] - v0) > 0.7) continue;
    holds.push(...once(`${side} ${e.id}`, () => lip(...e.position, 0.5)));
  }
  const [u0, u1] = side === "right" ? [eye.x - 0.1, eye.x + NEAR.across] : [eye.x - NEAR.across, eye.x + 0.1];
  for (const v of grid(v0 - NEAR.down, Math.min(v0 + NEAR.up, lower ? 17.35 : FACE_V.to - 0.1), 0.05))
    for (const u of grid(u0, u1, 0.06))
      holds.push(
        ...once(`${side} ${lower} ${u.toFixed(2)} ${v.toFixed(2)}`, () => {
          if (face.iceThicknessAt(u, v) > 0.01 || face.snowAt(u, v) > 0) return [];
          // Steps between the blocks of the wall are edges too.
          const [below, above] = [face.hullHeightAt(u, v - 0.025), face.hullHeightAt(u, v + 0.02)];
          if (below - above > 0.022) return lip(u, v, below, 0.25);
          if (Math.round(v / 0.05) % 2 || Math.abs(below - above) > 0.012) return [];
          const n = V(...face.normalAt(u, v));
          return [flat(side, stage(u, v, face.hullHeightAt(u, v)).addScaledVector(n, 0.004), handFacing(n.clone().negate(), V(s * 0.12, 1, 0)), n, -0.3)];
        }),
      );
  // The crack: a hand goes in thumb up where it is wide enough.
  for (const v of grid(v0 - NEAR.down, v0 + NEAR.up, 0.1))
    holds.push(
      ...once(`${side} jam ${v.toFixed(1)}`, () => {
        const c = face.crackAt(1, v);
        if (c.width < 0.046 || c.width > 0.09) return [];
        const quaternion = handFacing(V(-s, 0, 0), V(0, 0.4, -1));
        const position = stage(c.u, v, face.hullHeightAt(c.u, v) - 0.012);
        const sample = getPose("handJam");
        const { palm, tips } = gloveDepth(wristForGrip({ position, quaternion }, sample, side), quaternion, sample, side, false);
        // The rock presses on both sides of it: that is how it holds.
        return palm < 0.03 && tips < 0.03 ? [{ kind: "hand", position, quaternion, normal: V(0, 0, 1), lean: 0, pose: "handJam", worth: 0.4 }] : [];
      }),
    );
  return holds;
}

/** Rock to put a palm on: on the scramble, over an edge, along the crest. */
function topHolds(side: Side, eye: Vector3, heading: number, zone: "ground" | "crest"): Hold[] {
  const s = signOf(side);
  const height = zone === "ground" ? groundAt : crestAt;
  const turned = Math.round(heading / 0.2) * 0.2;
  const ahead = V(-Math.sin(turned), 0, -Math.cos(turned)), right = V(Math.cos(turned), 0, -Math.sin(turned));
  const holds: Hold[] = [];
  for (const x of grid(eye.x - 1, eye.x + 1, 0.07))
    for (const z of grid(eye.z - 1, eye.z + 1, 0.07)) {
      const off = V(x - eye.x, 0, z - eye.z);
      const [f, k] = [off.dot(ahead), s * off.dot(right)];
      if (f < 0.05 || f > 1 || k < 0 || k > 0.56) continue;
      const y = height(x, z);
      if (y < eye.y - 1.05 || y > eye.y + 0.25) continue;
      holds.push(
        ...once(`${side} ${zone} ${turned.toFixed(1)} ${x.toFixed(2)} ${z.toFixed(2)}`, () => {
          if (zone === "ground" && z < -10 && rockAt(x, z) < 0.5) return [];
          const d = 0.05;
          const n = V(-(height(x + d, z) - height(x - d, z)) / (2 * d), 1, -(height(x, z + d) - height(x, z - d)) / (2 * d)).normalize();
          if (n.y < 0.4) return [];
          const fingers = ahead.clone().addScaledVector(right, -s * 0.25);
          return [flat(side, V(x, y, z).addScaledVector(n, 0.004), handFacing(n.clone().negate(), fingers), n, n.y * 0.2)];
        }),
      );
    }
  return holds;
}

/** Edges for a pick, and ice. */
function toolHolds(side: Side, eye: Vector3): Hold[] {
  const s = signOf(side);
  const v0 = eye.y - WALL_BREAK.rise;
  const place = (kind: "hook" | "stick", u: number, v: number, w: number, n: Vector3, worth: number): (Hold | null)[] => {
    const position = V(...onStage([u, v, w]));
    for (const lean of kind === "stick" ? [0, 0.06, -0.06, 0.1, -0.1] : [s * -0.06, 0.12, -0.12, 0.2, -0.2]) {
      const h = { kind, position, normal: n, lean };
      const tool = toolOnHold(h);
      const hand = handOnTool(tool, side), pose = getPose("toolGrip");
      const depth = gloveDepth(wristForGrip(hand, pose, side), hand.quaternion, pose, side);
      if (shaftDepth(tool) > 0 || Math.max(depth.palm, depth.tips) > 0) continue;
      return [{ ...h, quaternion: new Quaternion(), pose: "toolGrip", worth }];
    }
    return [];
  };
  const level = (n: Vector3) => V(clamp(n.x, -0.4, 0.4), 0, Math.max(n.z, 0.5)).normalize();
  const holds: Hold[] = [];
  for (const e of face.edges)
    if (e.kind === "hook" && Math.abs(e.position[0] - eye.x) < 0.7 && Math.abs(e.position[1] - v0) < 0.9)
      holds.push(...once(`${side} ${e.id}`, () => place("hook", e.position[0], e.position[1] + 0.006, e.position[2], V(0, 0, 1), 0.45)));
  const [u0, u1] = side === "right" ? [eye.x - 0.08, eye.x + 0.62] : [eye.x - 0.62, eye.x + 0.08];
  for (const v of grid(v0 - 0.8, Math.min(v0 + 0.8, FACE_V.to - 0.25), 0.05))
    for (const u of grid(u0, u1, 0.06))
      holds.push(
        ...once(`${side} tool ${u.toFixed(2)} ${v.toFixed(2)}`, () => {
          const w = face.hullHeightAt(u, v);
          if (face.iceThicknessAt(u, v) > 0.045) return place("stick", u, v, w, level(V(...face.normalAt(u, v))), 0.3);
          const below = face.hullHeightAt(u, v - 0.02);
          return below - face.hullHeightAt(u, v + 0.02) > 0.016 ? place("hook", u, v + 0.006, below, V(0, 0, 1), 0.1) : [];
        }),
      );
  return holds;
}

/* ---------- which, and when ---------- */

const MOVE = { long: 0.6, short: 0.06 } as const;
/** A hand from hold to hold, pixels of the page: no fewer than it needs to go at an arm's pace. */
const MOVE_PX = 64;
/** ... and one that comes up from the side no more, where the climb is slow: it would hover over the rock. */
const COMES_PX = 100;
/** A tool from hold to hold, pixels of the page: long enough to be seen. */
const SWING_PX = { long: 148 } as const;
/** ... at the least, and the way up between one swing and the next, metres. */
const SHORTEST_PX = 125, RISE = 0.55;
/** A hold kept for less than this, metres of route, is not worth taking. */
const BRIEF = 0.3;
/** Standing at the foot of the wall. */
const FOOT = 1.6;
/** An arm nearer the eye than this hides the climb. */
const IN_THE_WAY = 0.3;
/** How far the arm may turn a hand from the way it lies on a hold, radians. */
const OFF_HOLD = 0.14;
/** A plan keeps each hand still this far either side of a stop: as long as
 *  it is on its way to the gear or back, and a little more. */
const CLEAR: Record<Side, number> = { left: STOP_REACH + 0.02, right: 0.14 };
/** No hold is kept for longer than this, metres of route. */
const LONGEST = 2;
/** Two tools stand this far either side of the climber. */
const APART = 0.23;
/** ... and no nearer the middle than this, or hand and sleeve swing past the face. */
const NOT_BEFORE_FACE = 0.15;
/** ... nor further out, or they are out of the picture this close to the ice. */
const STILL_SEEN = 0.16;
/** ... and a hand on the rock is at least this far out, clear of what the other one does. */
const OUTWARD = 0.3;
/** The other hand's hold is this far to its side of the crack at a stop, or its arm hides the gear. */
const BESIDE_CRACK = 0.14;
/** A palm on the rock beside a bolt is this far from it and from what hangs in
 *  it to the side, thumb and all, or this far over it. */
const BESIDE_BOLT = { across: 0.24, over: 0.2, hangs: 0.7 } as const;
/** No tool is in beside the place for an ice screw, nor in the way of the crank, nor over it, where its shaft would hang before it: metres. */
const BY_SCREW = { across: 0.17, under: 0.23, over: 0.7 } as const;
const SCREWS = Object.values(WALL_SITES).filter((q) => (q.suits as readonly string[]).includes("ice-screw")).map(({ u, v }) => V(...onStage([u, v, 0])));
const byScrew = ({ position: { x, y } }: Hold) => SCREWS.some((q) => Math.abs(x - q.x) < BY_SCREW.across && y > q.y - BY_SCREW.under && y < q.y + BY_SCREW.over);
/** The hands that go to the gear at a stop on the ice pitches. */
const LEAVES: Partial<Record<StopId, readonly Side[]>> = { "p4-protection": ["right"], "p4-protection-2": ["right"], "p5-protection": ["right"] };
/** The quickest a hand goes from hold to hold, beside the climber: metres for a pixel of the page. */
const HASTE = 0.03;
/** The share of a hold that may go for that, each time it is gone over. */
const GIVEN = 0.4;
/** Turned out this far, the hand on the card's side is off the rock. */
const TURNED = 0.12;

export function planHands(): Omit<HandsPlan, "empty" | "round"> {
  const { at, pxAt, sAt } = wayOf();
  /** The way done in so many pixels from `s`, or before it. */
  const further = (s: number, px: number) => sAt(pxAt(s) + px);
  const schedule = scheduleOf(LAYOUT);
  const stops = schedule.placements.map(({ id, from, to }) => ({ id, at: routeAt(journeyAt((from + to) / 2, LAYOUT)), free: 0 }));
  const turnYaw = (j: Journey) => turnFor(VIEW, j.ground).yaw;

  /** Why this hand cannot hold on there from here, or null if it can. */
  const against = (side: Side, h: Hold, s: number): string | null => {
    const j = at(s);
    // A tool stays in the ice: it is not swung about beside a card.
    if (h.kind === "hand" && j.turn * signOf(side) < -TURNED) return "card";
    // The sign "Projects" goes up the left of the page between the first two pieces.
    if (h.kind === "hand" && side === "left" && s > stops[0].at + STOP_REACH && s < stops[1].at) return "card";
    // Nor beside a card that hangs on its side of the way.
    if (j.ground === "ridge" && LEADS.some((i) => { const at = itemPlacementAt(j, "ridge", standOf("ridge", i, LEADS.length), VIEW, 432); return at.opacity > 0.3 && at.x * signOf(side) > 0; })) return "card";
    const eye = V(...j.eye);
    const { view, body } = facingOf(j, turnYaw(j));
    const grip = h.kind === "hand" ? { position: h.position.clone(), quaternion: h.quaternion } : handOnTool(toolOnHold(h as Hold & { kind: "hook" }), side);
    const position = grip.position.sub(eye);
    const pose = getPose(h.pose);
    const p = armFor({ position, quaternion: grip.quaternion, pose, loose: 0 }, side, view, body);
    if (!p.arm.reached) return "far";
    // Near its longest the arm is no use for climbing; nor folded up.
    const home = JOURNEY_ARM.shoulder.clone().setX(signOf(side) * JOURNEY_ARM.shoulder.x).applyQuaternion(body);
    const far = home.distanceTo(p.wrist);
    if (far > JOURNEY_ARM.upperArm + JOURNEY_ARM.forearm + JOURNEY_ARM.lean - 0.09) return "far";
    if (far < 0.24) return "folded";
    // Arms do not cross, nor hang on to what is behind.
    const inBody = position.clone().applyQuaternion(body.clone().invert());
    if (inBody.x * signOf(side) < -0.06) return "crossed";
    if (inBody.z > 0.05) return "behind";
    // Nor where the arm has to turn the hand off its hold to reach it, or bends it far.
    if (h.kind === "hand" && p.hand.angleTo(h.quaternion) > OFF_HOLD) return "wrist";
    if (armNearEye(p, view) < IN_THE_WAY) return "in the way";
    if (forearmDepth(p, j.eye) > 0.012) return "forearm in rock";
    // Once in a while, how it lies as the arm turns it: the costly part.
    if (Math.round(s / STEP) % 9 > 2) return null;
    const deep = gloveDepth(p.wrist.clone().add(eye), p.hand, pose, side);
    if (h.pose !== "handJam" && Math.max(deep.palm - TOUCH.palm, deep.tips - TOUCH.tips) >= 0.008) return "hand in rock";
    return null;
  };
  const holds = (side: Side, h: Hold, s: number) => against(side, h, s) === null;

  const { across: ACROSS, up: UP } = lensOf(VIEW);
  /** From the eye to the picture, as far to the side as it is seen with the lens moved over. */
  const pictured = (v: Vector3, j: Journey): Vector3 => {
    const p = v.applyQuaternion(facingOf(j, turnYaw(j)).view.invert());
    return p.setX(p.x - p.z * ACROSS * shiftOf(j, turnFor(VIEW, j.ground)));
  };

  /** Metres of the way from `s` to `end` over which the hand is in the picture. */
  const seen = (side: Side, h: Hold, s: number, end: number): number => {
    const hand = h.kind === "hand" ? h.position : handOnTool(toolOnHold(h as Hold & { kind: "hook" }), side).position;
    let metres = 0;
    for (let q = s; q < end; q += 0.1) {
      const j = at(q);
      const p = pictured(hand.clone().sub(V(...j.eye)), j);
      if (p.z < 0 && Math.abs(p.x) < -p.z * 0.75 && Math.abs(p.y) < -p.z * 0.48) metres += 0.1;
    }
    return metres;
  };

  /** Metres of the way over which the elbow is in the picture: the arm then fills much of it. */
  const armSeen = (side: Side, h: Hold, s: number, end: number): number => {
    let metres = 0;
    for (let q = s; q < end; q += 0.15) {
      const j = at(q);
      const { view, body } = facingOf(j, turnYaw(j));
      const e = armFor({ position: h.position.clone().sub(V(...j.eye)), quaternion: h.quaternion, pose: getPose(h.pose), loose: 0 }, side, view, body).arm.elbow.clone();
      pictured(e, j);
      if (e.z < 0 && Math.abs(e.x) < -e.z * 0.92 && Math.abs(e.y) < -e.z * 0.58) metres += 0.15;
    }
    return metres;
  };

  /** How far a left hand that holds on through a stop is over the crack the gear goes in, metres. */
  const overCrack = (side: Side, h: Hold, s: number, end: number): number => {
    if (side === "right" || h.kind !== "hand") return 0;
    const v = h.position.y;
    return Math.max(0, ...stops.filter((q) => ["p1-protection", "p2-protection", "p3-protection", "p3-protection-2"].includes(q.id) && q.at > s && q.at < end).map(() => h.position.x + BESIDE_CRACK - face.crackAt(1, v - 0.2).u));
  };

  /** How far a hand on the rock is over the bolt at the lip and what hangs in it, metres. */
  const [bolt] = wallFeatures(face, "simul-glacier");
  const overBolt = (h: Hold): number => {
    const [x, y] = [Math.abs(h.position.x - bolt.position[0]), h.position.y - bolt.position[1]];
    return h.kind === "hand" && h.position.z > -8 && y < BESIDE_BOLT.over && y > -BESIDE_BOLT.hangs ? Math.max(0, BESIDE_BOLT.across - x) : 0;
  };

  /** Up to where it serves, from `s`. */
  const lasts = (side: Side, h: Hold, s: number, end: number): number => {
    // Hooked on an edge a tool is not left alone.
    const left = h.kind === "hook" ? leaves.find((x) => x.side === side && x.to > s) : undefined;
    if (left) end = Math.min(end, Math.max(s, left.from));
    // While the hand is on the gear the tool just stands there.
    const away = h.kind === "stick" ? leaves.filter((x) => x.side === side && x.from > s - 0.01) : [];
    const serving = (q: number) => away.some((x) => q > x.from + 0.02 && q < x.to + 0.01) || holds(side, h, q);
    // From the block the right hand does not come back to the rock: the way there is through it.
    const block = side === "right" && h.kind === "hand" ? stops.find((x) => x.id === "simul-ridge")! : null;
    if (block && s < block.at) end = Math.min(end, Math.max(s, block.at - CLEAR.right));
    let q = s;
    while (q < end && q < s + LONGEST && serving(q)) q += 0.12;
    if (q >= end || q >= s + LONGEST) return Math.min(q, end);
    for (q -= 0.12; serving(q + 0.03); ) q += 0.03;
    return q;
  };

  // A belay is on until its card has been read and the view turns back.
  for (const q of stops) {
    q.free = q.at;
    if (!q.id.endsWith("-belay") || q.id === "last-belay") continue;
    let most = 0;
    for (let s = q.at; s < q.at + 1; s += 0.01) {
      const t = Math.abs(at(s).turn);
      if (t < most - 0.05) break;
      if (t > most) [most, q.free] = [t, s];
      else if (most > 0.5) q.free = s;
    }
  }
  /** From a belay both hands come back, one after the other. */
  const before = (q: { id: StopId }, side: Side) => (ONE_HAND.has(q.id) ? CLEAR.left : CLEAR[side]);
  const after = (q: { id: StopId }, side: Side) => (q.id.endsWith("-belay") ? CLEAR.left : before(q, side));
  /** Where a hand leaves its tool for the gear: that has to be in ice. */
  const leaves = stops.flatMap((q) => (LEAVES[q.id] ?? []).map((side) => ({ side, from: q.at - CLEAR[side], to: q.free + after(q, side) })));
  const atStops = (side: Side) => stops.map((q) => [q.at - before(q, side), q.free + after(q, side)] as const);
  const stay = (kind: Stay["kind"], from: number): Stay => ({ kind, from, to: from, position: V(0, 0, 0), quaternion: new Quaternion(), normal: V(0, 0, 1), lean: 0, pose: "rest", arc: 0 });

  /** Where the view is turned out to a card. */
  const turned: [number, number][] = [];
  for (let s = 0; s < ON_RIDGE; s += 0.02) {
    const last = turned[turned.length - 1];
    if (Math.abs(at(s).turn) < 0.3) continue;
    if (last && s - last[1] < 0.05) last[1] = s;
    else turned.push([s, s]);
  }

  /** How far to the right of the climber a hold is, metres. */
  const across = (h: Hold, j: Journey) => h.position.clone().sub(V(...j.eye)).applyQuaternion(facingOf(j, turnYaw(j)).body.invert()).x;

  /** Tools that are in while a card is read stand a little away from it. */
  const beside = (s: number, end: number) => {
    const card = turned.find(([a, b]) => a < end && b > s);
    return card ? 0.14 * Math.sign(at((card[0] + card[1]) / 2).turn) : 0;
  };
  /** Whether pick and hand are both seen as it goes in there: a half each. */
  const inPicture = (h: Hold, j: Journey): number => {
    const share = [h.position, toolOnHold(h as Hold & { kind: "hook" }).position].filter((v) => {
      const p = pictured(v.clone().sub(V(...j.eye)), j);
      return p.z < 0 && Math.abs(p.x) < -p.z * 0.7 && Math.abs(p.y) < -p.z * 0.45;
    });
    return share.length / 2;
  };

  /** Share of a swing, from drawn back until it is in, with the hand in the picture. */
  function swingSeen(side: Side, from: Stay, to: Stay): number {
    // A tool set on an edge is brought up in view.
    if (to.kind !== "stick") return 1;
    const [LOOKS, off] = [12, from.kind === "ready" ? 0 : LIFT];
    let count = 0;
    for (let i = 0; i <= LOOKS; i++) {
      const t = off + (1 - off) * (SWING[0] + ((SWING[1] - SWING[0]) * i) / LOOKS);
      const j = at(from.to + (to.from - from.to) * t), eye = V(...j.eye), { view, body } = facingOf(j, turnYaw(j));
      const h = moving(from, to, paced(to, t), { side, j, eye, view, body }), p = armFor(h, side, view, body);
      const q = pictured(V(0, 0.08, 0).applyQuaternion(p.hand).add(p.wrist), j);
      if (q.z < 0 && Math.abs(q.x) < -q.z * ACROSS && Math.abs(q.y) < -q.z * UP) count++;
    }
    return count / (LOOKS + 1);
  }

  /** Share of a way over which the arm shows where its sleeve ends: it is then right before the eye. */
  function sleeveSeen(side: Side, from: Stay, to: Stay): number {
    const LOOKS = 24;
    let count = 0;
    for (let i = 0; i <= LOOKS; i++) {
      const t = i / LOOKS, j = at(from.to + (to.from - from.to) * t), eye = V(...j.eye), { view, body } = facingOf(j, turnYaw(j));
      const p = armFor(moving(from, to, paced(to, t), { side, j, eye, view, body }), side, view, body);
      if (sleeveEndSeen(p, view.clone().invert(), shiftOf(j, turnFor(VIEW, j.ground)), { across: ACROSS, up: UP })) count++;
    }
    return count / (LOOKS + 1);
  }

  function letGo(idle: "free" | "ready", side: Side, start: number, end: number) {
    const list = plan[side], last = list[list.length - 1], next = stay(idle, end);
    last.to = start;
    next.arc = arcFor(side, last, next, at).arc;
    list.push(next);
  }

  /** Tool after tool from `from` to `to`, which is where the last one is in:
   *  evenly by the page and one at a time, the other holding. Every swing goes
   *  to a hold that serves until that hand's next, or as long as may be. */
  function ice(from: number, to: number, first: Side, count: number) {
    const [a, b] = [pxAt(from), pxAt(to)];
    const pitch = (b - a) / count, long = Math.min(SWING_PX.long, pitch);
    for (let i = 0; i < count; i++) {
      // The gaze comes back up from what was done before each.
      const end = a + (i + 1) * pitch;
      strike(i % 2 ? other(first) : first, sAt(end - long), sAt(end), i + 2 < count ? sAt(end + 2 * pitch - long) : null, i + 1 < count ? sAt(end + pitch) : null);
    }
  }

  function strike(side: Side, start: number, end: number, next: number | null, others: number | null) {
    const list = plan[side], last = list[list.length - 1], away = plan[other(side)][plan[other(side)].length - 1], j = at(end);
    if (last.kind !== "ready" && last.to < start) {
      // Before the other one sets off.
      const off = plan[other(side)].map((q) => q.to).find((to) => to > last.to + 0.05) ?? Infinity;
      letGo("ready", side, last.to, Math.min(last.to + 0.5, last.to + (start - last.to) / 2, off));
    }
    // Due before the tool is ready in the hand: it swings straight from the pack.
    if (list[list.length - 1].kind === "ready" && start < list[list.length - 1].from && list[list.length - 2]?.kind === "pack") {
      list.pop();
      start = Math.max(start, list[list.length - 1].to);
    }
    const before = list[list.length - 1];
    before.to = start;
    // A tool the hand leaves for the gear has to see that through, and one that
    // holds the climber the other one's swing.
    const need = next ?? leaves.find((x) => x.side === side && x.from > end - 0.01 && x.from < end + 1.2)?.to ?? null;
    // ... which is on the gear for a while at the next piece.
    const relief = (next === null ? leaves.find((x) => x.side !== side && x.from > end - 0.01 && x.from < end + 1.2)?.to : undefined) ?? others;
    const taken = away.kind === "ready" ? null : away.position;
    const able = toolHolds(side, V(...j.eye))
      .filter((h) => (!taken || h.position.distanceTo(taken) > 0.2) && !byScrew(h))
      .map((h) => ({ h, end: lasts(side, h, end, next ?? end + LONGEST) }))
      .filter((x) => x.end - end > 0.2 || (next !== null && x.end >= next - 0.01))
      .map((x) => {
        const { h } = x, serves = x.end - end, short = need === null ? 0 : need - x.end;
        const alone = need === null && relief !== null ? Math.max(0, relief - x.end) : 0;
        const out = signOf(side) * (h.position.x - j.eye[0]);
        const aside = Math.abs(out - clamp(APART + signOf(side) * beside(end, x.end), NOT_BEFORE_FACE, STILL_SEEN)) + 2 * Math.max(0, NOT_BEFORE_FACE - out) + 40 * Math.max(0, -out);
        return { ...x, score: ((next === null ? 3 * serves : 0) - 8 * Math.max(0, short) - 14 * alone - (alone > 0 ? 20 : 0)) + 0.9 * Math.min(1, seen(side, h, end, x.end)) + h.worth - 5 * aside + 12 * inPicture(h, j) };
      })
      .sort((p, q) => q.score - p.score);
    // Evenly by the page, not by the way.
    const [p, q] = [pxAt(start), pxAt(end)];
    const quarter = (k: number) => clamp((sAt(p + ((q - p) * k) / 4) - start) / (end - start), 0, 1);
    const pace = [quarter(1), quarter(2), quarter(3)] as const;
    let best: { stay: Stay; worth: number } | null = null;
    for (const { h, end: e, score } of able.slice(0, 10)) {
      const to: Stay = { ...stay(h.kind, end), to: next === null ? e : Math.min(e, next), position: h.position, quaternion: h.quaternion, normal: h.normal, lean: h.lean, pose: h.pose };
      // A tool in the hand will hang back from ice this close: see below.
      to.pace = pace;
      const from = before.kind === "ready" ? { ...before, lean: 0.32 } : before;
      const { arc, deep } = arcFor(side, from, to, at);
      to.arc = arc;
      const worth = score + 8 * swingSeen(side, from, to) - 200 * Math.max(0, deep - 0.012);
      if (!best || worth > best.worth) best = { stay: to, worth };
    }
    if (!best) throw new Error(`no hold for the ${side} tool at ${end.toFixed(2)}`);
    list.push(best.stay);
  }

  /** Hands on holds from `from` to `to`. What they do before must end by
   *  `from`; both are left on their last. */
  function climb(from: number, to: number, plan: Record<Side, Stay[]>, find: (side: Side, j: Journey) => Hold[]) {
    const idle = "free";
    const blocksOf = { left: merged(atStops("left"), 0.05), right: merged(atStops("right"), 0.05) };
    /** Up to where each hand's last stay serves. */
    const until: Record<Side, number> = { left: Math.max(from, plan.left[plan.left.length - 1].to), right: Math.max(from, plan.right[plan.right.length - 1].to) };
    let clock = from;
    const latest = (side: Side, e: number) => {
      const b = blocksOf[side].find(([a, z]) => e > a - 0.13 && e < z - 0.021);
      return b ? b[0] - 0.13 : e;
    };
    for (let guard = 0; guard < 400; guard++) {
      const dueOf = (q: Side) => (plan[q][plan[q].length - 1].kind === idle ? until[q] : latest(q, until[q]));
      const due = { left: dueOf("left"), right: dueOf("right") };
      const side: Side = due.left <= due.right ? "left" : "right";
      const off = other(side);
      const list = plan[side], last = list[list.length - 1], away = plan[off][plan[off].length - 1];
      // A hand on a hold sets off early if the other will soon want its turn.
      let start = Math.max(clock, last.from, last.kind === idle ? due[side] : Math.min(due[side], due[off] - 0.4));
      let end = Math.max(further(start, MOVE_PX), Math.min(start + MOVE.long, Math.max(start + 0.16, due[off] - 0.1)));
      const block = blocksOf[side].find(([a, z]) => end > a && start < z);
      if (block) {
        if (block[0] - start >= MOVE.short && pxAt(block[0]) - pxAt(start) >= 0.7 * MOVE_PX) end = block[0];
        else if (last.kind !== idle && until[side] < block[1]) {
          // No time for another hold before the stop, and this one is running out.
          // Not while the other hand is on its way, but before that; and a hold it would only touch is left out.
          const theirs = plan[off], sets = away.from > block[0] - MOVE.short && theirs.length > 1 ? theirs[theirs.length - 2].to : block[0];
          if (sets < block[0] && sets - last.from < BRIEF && list.length > 1) {
            list.pop();
            letGo(idle, side, list[list.length - 1].to, last.from);
          } else letGo(idle, side, Math.max(last.from, Math.min(start, sets - MOVE.short)), sets);
          until[side] = block[1];
          clock = Math.max(clock, block[0]);
          continue;
        } else [start, end] = [Math.max(start, block[1]), Math.max(start, block[1]) + 0.18].map((v, i) => (i ? Math.max(v, further(Math.max(start, block[1]), MOVE_PX)) : v));
      }
      if (last.kind === idle) start = Math.max(start, further(end, -COMES_PX));
      if (end >= to) break;
      const j = at(end);
      const theirs = away.kind === idle || away.kind === "pack" ? null : away.position;
      const able: { h: Hold; end: number; score: number }[] = [];
      const ranked = find(side, j)
        .filter((h) => !theirs || Math.hypot(h.position.x - theirs.x, h.position.y - theirs.y, h.position.z - theirs.z) > 0.2)
        .map((h) => ({ h, end: lasts(side, h, end, to) }));
      for (const { h, end: e } of ranked) {
        const serves = latest(side, e) - end;
        if (serves < 0.1) continue;
        const score = Math.min(serves, 1) + 0.9 * Math.min(1, seen(side, h, end, e)) + h.worth - 2.5 * Math.max(0, OUTWARD - signOf(side) * across(h, j)) - 2 * armSeen(side, h, end, e) - 8 * overCrack(side, h, end, e) - 12 * overBolt(h) - (last.kind !== idle && last.position.distanceTo(h.position) < 0.12 ? 1 : 0);
        able.push({ h, end: e, score });
      }
      // The best there is a clear way to.
      const before = last.to;
      last.to = start;
      let best: { next: Stay; end: number; deep: number; bad: number } | null = null;
      for (const { h, end: e } of able.sort((a, b) => b.score - a.score).slice(0, 14)) {
        const next: Stay = { ...stay(h.kind, end), position: h.position, quaternion: h.quaternion, normal: h.normal, lean: h.lean, pose: h.pose };
        const { arc, deep } = arcFor(side, last, next, at);
        next.arc = arc;
        const sleeve = sleeveSeen(side, last, next), bad = deep + 0.1 * sleeve;
        if (!best || bad < best.bad) best = { next, end: e, deep, bad };
        if (deep < 0.012 && !sleeve) break;
      }
      if (best && best.deep > 0.022) best = null;
      if (!best) last.to = before;
      if (best) {
        list.push(best.next);
        until[side] = best.end;
        clock = end;
        continue;
      }
      // Nothing in reach: off the rock until there is.
      let again = end;
      while (again < to) {
        again += 0.1;
        const later = at(again + 0.2);
        if (blocksOf[side].some(([a, z]) => again + 0.2 > a && again < z)) continue;
        if (find(side, later).some((h) => holds(side, h, again + 0.3) && latest(side, lasts(side, h, again + 0.2, to)) > again + 0.45)) break;
      }
      if (last.kind !== idle) {
        letGo(idle, side, start, end);
        clock = end;
      }
      until[side] = Math.min(again, to);
      if (again >= to && until[off] >= to - 0.01) break;
    }
    for (const side of ["left", "right"] as const) plan[side][plan[side].length - 1].to = Math.max(plan[side][plan[side].length - 1].from, Math.min(until[side], to));
  }

  /** From what it has to something else by way of the backpack, done by `to`. */
  function swap(list: Stay[], from: number, to: number, next: Stay["kind"]) {
    const last = list[list.length - 1];
    // A hold that is out of reach by then is let go of sooner.
    const holding = last.kind !== "free" && last.kind !== "ready" && last.kind !== "axe";
    last.to = holding ? Math.max(last.from, Math.min(from, last.to)) : from;
    const pack = stay("pack", from + (to - from) * 0.5);
    pack.to = pack.from + 0.02;
    list.push(pack, stay(next, to));
  }

  /** Off what it holds, to hang free by `to`. */
  function drop(list: Stay[], side: Side, from: number, to: number) {
    const last = list[list.length - 1], next = stay("free", to);
    last.to = Math.max(last.from, Math.min(from, last.to));
    next.arc = arcFor(side, last, next, at).arc;
    list.push(next);
  }

  const plan: Record<Side, Stay[]> = { left: [stay("free", 0)], right: [stay("free", 0)] };
  const gloves = (side: Side, j: Journey) => {
    const eye = V(...j.eye);
    const zone = eye.y > 17.2 && eye.z > -3 ? topHolds(side, eye, 0, "ground") : [];
    return [...wallHolds(side, eye), ...zone];
  };
  // From the ground: both hands are on already.
  for (const side of ["left", "right"] as const) {
    const [best] = gloves(side, at(FOOT))
      .map((h) => ({ h, end: lasts(side, h, FOOT, 9) }))
      .map(({ h, end }) => ({ h, end, score: end + 0.3 * h.worth - 8 * overCrack(side, h, FOOT, end) }))
      .sort((a, b) => b.score - a.score);
    plan[side] = [{ ...stay("hand", 0), ...best.h, to: best.end }];
  }
  // The first two pitches and the third, to the lip.
  climb(FOOT, 18.6, plan, gloves);
  /* the glacier: the axe in one hand; put away again at the scramble */
  swap(plan.right, 19.2, 21.8, "axe");
  drop(plan.left, "left", 19.2, 20);
  const upper = upperRoute(WALL_BREAK.rise);
  swap(plan.right, upper + 8.95, upper + 10.95, "free");
  climb(upper + 11.35, upper + 17.7, plan, (side, j) => topHolds(side, V(...j.eye), j.heading, "ground"));
  swap(plan.right, upper + 17.75, upper + 19.25, "ready");
  swap(plan.left, upper + 17.8, upper + 19.35, "ready");
  // Still standing on the snow one tool may follow the other before it is in.
  const pieces = stops.filter((q) => LEAVES[q.id]).map(({ at }) => [at - CLEAR.right, at + CLEAR.right] as const);
  const [first] = pieces;
  ice(further(upper + 20.85, -SWING_PX.long), upper + 20.85, "right", 1);
  ice(further(first[0] - 0.02, -SWING_PX.long), first[0] - 0.02, "left", 1);
  // From piece to piece, but beside a card what is in stays in, or comes along
  // out of the picture. The right goes in last, as its tool has to hold at the next
  // piece; over the top it is the first to be put away.
  const cards = turned.filter(([a]) => a > first[1]);
  pieces.forEach(([, from], i) => {
    // The last one is in while the right still holds.
    const to = pieces[i + 1]?.[0] ?? Math.min(upperRoute(WALL_TOP + 0.2), plan.right[plan.right.length - 1].to), last: Side = pieces[i + 1] ? "right" : "left";
    const card = cards.find(([a]) => a > from - 0.1 && a < to);
    for (const [a, b] of card ? [[from, card[0]], [card[1], to]] : [[from, to]]) {
      const count = Math.min(4, Math.floor((pxAt(b) - pxAt(a)) / SHORTEST_PX), Math.ceil((b - a) / RISE));
      if (count > 0) ice(a, b, count % 2 ? last : other(last), count);
    }
  });
  // Over the top one tool is put away and then the other, as they run out.
  const ends = (side: Side) => plan[side][plan[side].length - 1].to;
  const order = (["left", "right"] as const).toSorted((p, q) => ends(p) - ends(q));
  const [from, then] = order.map(ends);
  swap(plan[order[0]], from, Math.min(from + 0.75, Math.max(from + 0.7, then)), "free");
  swap(plan[order[1]], then, then + 0.75, "free");
  climb(ON_RIDGE + 0.7, ON_RIDGE + 23, plan, (side, j) => topHolds(side, V(...j.eye), j.heading + j.aside, "crest"));
  for (const side of ["left", "right"] as const) plan[side][plan[side].length - 1].to = 999;
  // An idle hand hangs back from rock that is close, and swings accordingly.
  for (const side of ["left", "right"] as const) {
    const list = plan[side];
    list.forEach((s, i) => {
      if ((s.kind !== "free" && s.kind !== "ready") || !i) return;
      const depth = () => {
        let deep = 0;
        for (let q = s.from; q <= Math.min(s.to, stops[stops.length - 1].at); q += 0.04) {
          const j = at(q), eye = V(...j.eye), { view, body } = facingOf(j, turnYaw(j));
          const h = staying(s, { side, j, eye, view, body }), p = armFor(h, side, view, body);
          const { palm, tips } = gloveDepth(p.wrist.clone().add(eye), p.hand, h.pose, side);
          deep = Math.max(deep, palm, tips, forearmDepth(p, j.eye), h.tool ? shaftDepth(h.tool, j.eye) : 0);
        }
        return deep;
      };
      let best = { lean: 0, deep: Infinity };
      for (const lean of [0, 0.08, 0.16, 0.24, 0.32]) {
        s.lean = lean;
        const deep = depth();
        if (deep < best.deep - 0.002) best = { lean, deep };
        if (deep < 0.005) break;
      }
      s.lean = best.lean;
      if (!best.lean) return;
      s.arc = arcFor(side, list[i - 1], s, at).arc;
      if (list[i + 1]) list[i + 1].arc = arcFor(side, s, list[i + 1], at).arc;
    });
  }
  // A hold only touched before the hand is let hang is no hold.
  for (const side of ["left", "right"] as const) plan[side] = plan[side].filter((h, i) => !(h.kind === "hand" && h.to - h.from < 0.01 && plan[side][i + 1]?.kind === "free"));
  slowed();
  return { ...plan, stops };

  /** No hand flits from hold to hold: where the page goes by quickly it sets
   *  off sooner and gets there later, as far as the other hand and the stops
   *  leave it time. */
  function slowed() {
    const still = { left: atStops("left"), right: atStops("right") };
    const bare = (s: Stay) => s.kind === "hand" || s.kind === "free";
    /** Evenly by the page. */
    const evenly = (a: number, b: number) => {
      const [p, q] = [pxAt(a), pxAt(b)], by = (k: number) => clamp((sAt(p + ((q - p) * k) / 4) - a) / (b - a), 0, 1);
      return [by(1), by(2), by(3)] as const;
    };
    const quickest = (side: Side, from: Stay, to: Stay) => {
      const [p, q] = [pxAt(from.to), pxAt(to.from)], was: Vector3[] = [], on: Vector3[] = [];
      let most = 0;
      for (let px = p; px <= q; px++) {
        const s = clamp(sAt(px), from.to, to.from), j = at(s), eye = V(...j.eye), { view, body } = facingOf(j, turnYaw(j));
        const { wrist } = armFor(moving(from, to, paced(to, clamp((s - from.to) / (to.from - from.to), 0, 1)), { side, j, eye, view, body }), side, view, body);
        // Past the climber, or past the rock, which goes by quicker than that in places.
        was.push(wrist);
        on.push(wrist.clone().add(eye));
        if (was.length > 3) most = Math.max(most, Math.min(wrist.distanceTo(was[was.length - 4]), on[on.length - 1].distanceTo(on[on.length - 4])) / 3);
      }
      return most;
    };
    for (let round = 0; round < 4; round++)
      for (const side of ["left", "right"] as const) {
        const list = plan[side], others = plan[other(side)];
        list.forEach((to, i) => {
          const from = list[i - 1];
          if (!from || !bare(from) || !bare(to) || (from.kind === "free" && to.kind === "free")) return;
          to.pace = evenly(from.to, to.from);
          const by = quickest(side, from, to) / HASTE;
          if (by <= 1) return;
          const [a, b] = [pxAt(from.to), pxAt(to.from)], more = ((b - a) * (by - 1)) / 2;
          // Up to where the other hand is under way, a stop, or most of what is held.
          let [low, high] = [from.kind === "free" ? from.from : from.to - GIVEN * (from.to - from.from), to.kind === "free" ? to.to : to.from + GIVEN * (to.to - to.from)];
          others.forEach((q, k) => {
            const p = others[k - 1];
            if (!p) return;
            if (q.from <= from.to + 1e-3) low = Math.max(low, q.from);
            if (p.to >= to.from - 1e-3) high = Math.min(high, p.to);
          });
          for (const [x, y] of still[side]) {
            if (y <= from.to + 1e-3) low = Math.max(low, y);
            if (x >= to.from - 1e-3) high = Math.min(high, x);
          }
          from.to = Math.min(from.to, Math.max(low, sAt(a - more)));
          to.from = Math.max(to.from, Math.min(high, sAt(b + more)));
          to.pace = evenly(from.to, to.from);
          to.arc = arcFor(side, from, to, at).arc;
        });
      }
  }
}

/** Spans in order, those that meet or nearly do as one. */
function merged(spans: readonly (readonly [number, number])[], gap = 0.25): (readonly [number, number])[] {
  const out: [number, number][] = [];
  for (const [a, b] of [...spans].sort((p, q) => p[0] - q[0])) {
    const last = out[out.length - 1];
    if (last && a < last[1] + gap) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** How far out a hand has to swing to clear what lies on its way. */
function arcFor(side: Side, from: Stay, to: Stay, at: (s: number) => Journey): { arc: number; deep: number } {
  let [best, least] = [0.07, Infinity];
  for (const arc of to.kind === "stick" ? [0.07, 0.09, 0.11, 0.13] : [0.07, 0.11, 0.15, 0.2, 0.26, 0.34]) {
    let deep = 0;
    for (let t = 0.025; t < 1; t += 0.025) {
      const j = at(from.to + (to.from - from.to) * t);
      const eye = V(...j.eye);
      const { view, body } = facingOf(j, turnFor(VIEW, j.ground).yaw);
      const h = moving(from, { ...to, arc }, paced(to, t), { side, j, eye, view, body });
      const p = armFor(h, side, view, body);
      const { palm, tips } = gloveDepth(p.wrist.clone().add(eye), p.hand, h.pose, side);
      deep = Math.max(deep, palm, tips - 0.008, forearmDepth(p, j.eye), h.tool && h.thing === "tool" ? shaftDepth(h.tool, j.eye) : 0);
    }
    if (deep < least - 0.002) [best, least] = [arc, deep];
    if (deep < (to.kind === "stick" ? 0.012 : 0.004)) break;
    // A tool has its own way to an edge.
    if (to.kind === "hook") break;
  }
  return { arc: best, deep: least };
}
