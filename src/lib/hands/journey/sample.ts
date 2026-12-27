/**
 * Both hands at any moment of the journey: a pure function of where the
 * climber is and how far the stop is, so that scrolling back retraces it.
 *
 * Between stops each hand goes from one place to the next as the plan has
 * them (planner.ts works it out, the page only plays it back). At a stop the
 * rig says where the gear is held, and the hands go over to it and back.
 *
 * Everything returned is relative to the climber's eye, in metres along the
 * axes of the stage: the group the hands are drawn in is not turned.
 */

import { Euler, Quaternion, Vector3 } from "three";
import type { GripPoint } from "@/lib/gear";
import type { SampleRig, StopId } from "@/lib/rigs/contract";
import { type Journey, WORK_SHIFT, standOf } from "@/lib/scene/journey";
import { SWING, type ToolHold, arriveOnHold, leaveHold, mixPose, toolOnHold } from "../climb";
import { ELBOW_AT } from "../geometry";
import { fromGripPoint, handFacing } from "../grips";
import { type ArmSpec, DEFAULT_ARM, type GripTarget, type HandPlacement, placeHand } from "../ik";
import { type PoseSample, blendPoses, easeInOut, getPose } from "../poses";
import type { Side } from "../skeleton";
import { type RigidPose, handOnTool } from "../tool";
import type { CarriedThing } from "../walking";
import type { HandsPlan, Stay } from "./plan";
import { ON_RIDGE, routeAt } from "./route";

export interface JourneyHand {
  placement: HandPlacement;
  pose: PoseSample;
  /** Its ice tool or axe, whether in the hand or left in the ice. */
  tool: RigidPose | null;
  thing: CarriedThing;
  /** What it is doing. */
  on: "rock" | "tool" | "gear" | "nothing" | "moving";
}

export interface Moment {
  journey: Pick<Journey, "eye" | "leaning" | "along" | "heading" | "pitch" | "turn" | "aside" | "work" | "ground">;
  /** How far the view turns for a card, radians (`turnFor`). */
  turnYaw: number;
  /** How far a stop is, 0 before it to 1 after it. */
  progress: (id: StopId, at: number) => number;
  rig: SampleRig;
  /** For each stop: 0 while its rig is not there yet, easing to 1 once it
   *  is. Left out, they are all there. */
  ready?: (id: StopId) => number;
}

/** A climber leans further into a move than someone sitting at a table. The
 *  shoulders stay below the picture and the elbows hang, so that what is seen
 *  of the arms is glove and forearm: coverage.test.ts. */
export const JOURNEY_ARM: ArmSpec = { ...DEFAULT_ARM, shoulder: new Vector3(0.26, -0.75, -0.05), pole: new Vector3(0.3, -1.1, 0.05), lean: 0.75 };

/** What a swing goes over, for `arriveOnHold`: the hand is drawn back to beside
 *  the head and a little before it, at the upper edge of the picture, and the
 *  shaft passes the eye well to its side. */
const SWUNG_OVER = new Vector3(0.31, -0.13, -0.44);
/** Where the elbow points in a swing: up, forward and out. */
const ELBOW_UP = new Vector3(0.5, -0.45, -0.6);
/** ... and at the gear, where hanging as it does would put it, or the hand it
 *  turns, in the rock: under the hand, drawn back from it, or in towards the body. */
const UNDER = new Vector3(-0.5, -0.87, -0.6), BACK = new Vector3(0, -1, 0.6), IN = new Vector3(-0.6, -0.8, 0);
const ELBOWS: Partial<Record<StopId, Partial<Record<Side, Vector3>>>> = {
  "p2-belay": { right: UNDER },
  "p4-protection": { right: BACK },
  "simul-ridge": { right: BACK },
  "ridge-placement-1": { right: IN },
  "last-belay": { left: IN },
};

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const ease = (t: number, a: number, b: number) => easeInOut(span(t, a, b));
const about = (axis: Vector3, angle: number) => new Quaternion().setFromAxisAngle(axis, angle);
const signOf = (side: Side) => (side === "right" ? 1 : -1);
const mirrored = (q: Quaternion, side: Side) => (side === "right" ? q : new Quaternion(q.x, -q.y, -q.z, q.w));

/** The way the climber looks, and the way their shoulders are: turned to a
 *  card the body only comes half-way, one hand being on the wall. */
export function facingOf(j: Moment["journey"], turnYaw: number): { view: Quaternion; body: Quaternion } {
  const ahead = j.heading + j.aside;
  return {
    view: about(Y, ahead + j.turn * turnYaw).multiply(about(X, j.pitch)),
    body: about(Y, ahead + 0.5 * j.turn * turnYaw),
  };
}

/** How far the lens is moved over, in half frames: for a card, and for what is
 *  worked at beside one. */
export const shiftOf = (j: Moment["journey"], turn: { shift: number }): number => turn.shift * j.turn + WORK_SHIFT * j.work;

/** A hand before its arm is worked out. */
interface Held {
  /** The grip point and the way the hand lies, from the eye, stage axes. */
  position: Vector3;
  quaternion: Quaternion;
  pose: PoseSample;
  /** 1 = the arm hangs from the view, 0 = from the body. */
  loose: number;
  tool: RigidPose | null;
  thing: CarriedThing;
  on: JourneyHand["on"];
  /** On gear the hand may turn a little about its grip: see `ArmSpec`. */
  yields?: number;
  /** 0..1: the elbow up in front of the shoulder, to swing a tool. */
  raise?: number;
  /** Where the elbow points at the gear, and how far it has come to that. */
  elbow?: { to: Vector3; by: number };
}

/* ---------- one place ---------- */

const FREE = { wrist: V(0.27, -0.33, -0.44), hand: new Quaternion().setFromEuler(new Euler(-0.75, 0.25, 0.32)) };
/** Out of the frame altogether, beside a card. */
const DROP = 0.3;
/** Lower while walking, under the cards that hang beside the way. */
const UNDER_CARDS = 0.12;
/** Lower still where the other hand has the axe: hardly in the picture. */
const HANGS = 0.06;
/** A tool at the backpack, over the shoulder and head down behind it. */
const PACK = V(0.25, -0.04, 0.22);
const PACK_TURN = about(X, 2.6);
/** The way there goes up past the shoulder. */
const PAST = V(0.05, 0.2, -0.12);

function freeHand(side: Side, j: Moment["journey"], view: Quaternion, back: number): Held {
  const s = signOf(side);
  const pose = getPose("rest");
  const hand = mirrored(FREE.hand, side);
  // The card is on the side the view turns to, or away from the work.
  const card = Math.max(Math.abs(j.turn), Math.max(0, s * -j.work));
  const way = routeAt(j);
  const low = ease(way, 19, 21) * (1 - ease(way, 82, 84)) + ease(way, ON_RIDGE, ON_RIDGE + 2);
  // Over the glacier it hangs, and swings a little against the axe.
  const hangs = ease(way, 20, 22) * (1 - ease(way, 76, 78));
  const swing = 0.03 * hangs * Math.sin((2 * Math.PI * j.along) / STRIDE);
  const wrist = V(s * FREE.wrist.x, FREE.wrist.y - UNDER_CARDS * low - HANGS * hangs - DROP * easeInOut(clamp01(card)), FREE.wrist.z + back + swing);
  const grip = V(s * pose.grip.x, pose.grip.y, pose.grip.z).applyQuaternion(hand).add(wrist);
  // Leaning in to the work, an idle hand stays back; looking down at it, the
  // hand is low already, and would end up behind the shoulder.
  const behind = V(...j.leaning).clampLength(0, 0.3).multiplyScalar(1 - ease(-j.pitch, 0.5, 0.68));
  return { position: grip.applyQuaternion(view).sub(behind), quaternion: view.clone().multiply(hand), pose, loose: 1, tool: null, thing: "tool", on: "nothing" };
}

const packTool = (side: Side, body: Quaternion): RigidPose => ({
  position: V(signOf(side) * PACK.x, PACK.y, PACK.z).applyQuaternion(body),
  quaternion: body.clone().multiply(mirrored(PACK_TURN, side)),
});
const pastShoulder = (side: Side, body: Quaternion, u: number) => V(signOf(side) * PAST.x, PAST.y, PAST.z).applyQuaternion(body).multiplyScalar(Math.sin(Math.PI * u));

/** A tool in the hand and not in use: pick ahead, head at the height of the
 *  chest. */
function readyTool(side: Side, j: Moment["journey"], view: Quaternion, back: number): RigidPose {
  const s = signOf(side);
  const card = Math.max(Math.abs(j.turn), Math.max(0, s * -j.work));
  return {
    position: V(s * 0.33, -0.47 - 0.35 * easeInOut(clamp01(card)), -0.38 + back).applyQuaternion(view),
    quaternion: view.clone().multiply(new Quaternion().setFromEuler(new Euler(-0.5, s * 0.12, s * -0.12))),
  };
}

/** Metres of way to one swing of the axe. */
export const STRIDE = 1.5;

/** The axe, held by its head, planted and passed in turn. */
/** The heading "Detours" is up over the hand with the axe from the edge of the
 *  glacier until its first card has gone by (itemCards.ts): 0..1. */
const FIRST_CARD = standOf("glacier", 0, 6);
const underHeading = (j: Moment["journey"]) => (j.ground === "glacier" ? ease(j.along, 2, 2.9) * ease((FIRST_CARD.along - j.along) / FIRST_CARD.reading, 0.2, 0.5) : 0);
const UNDER_HEADING = 0.24;

function walking(side: Side, j: Moment["journey"], view: Quaternion): Held {
  const s = signOf(side);
  const k = ((j.along / STRIDE % 1) + 1) % 1;
  const planted = k < 0.6;
  const u = planted ? k / 0.6 : 1 - easeInOut((k - 0.6) / 0.4);
  const lift = planted ? 0 : Math.sin(Math.PI * ((k - 0.6) / 0.4));
  // Level with the ground, not with the gaze.
  const yaw = about(Y, new Euler().setFromQuaternion(view, "YXZ").y);
  const tilt = about(X, ((-16 + 24 * u) * Math.PI) / 180);
  const at = V(s * 0.29, -0.335 + 0.045 * lift - UNDER_HEADING * underHeading(j), -0.58 + 0.15 * u);
  const inHand = mirrored(handFacing(V(-0.25, -0.95, -0.1), V(-0.45, -0.15, -0.88)), side);
  const tool = { position: at.applyQuaternion(yaw), quaternion: yaw.multiply(tilt) };
  return { position: tool.position.clone(), quaternion: tool.quaternion.clone().multiply(inHand), pose: getPose("axeHead"), loose: 1, tool, thing: "axe", on: "tool" };
}

const isTool = (s: Stay) => s.kind === "hook" || s.kind === "stick";

const holdOf = (s: Stay, eye: Vector3): ToolHold => ({ kind: s.kind as "hook" | "stick", position: s.position.clone().sub(eye), normal: s.normal, lean: s.lean });

function withTool(tool: RigidPose, side: Side, loose = 0, on: Held["on"] = "tool"): Held {
  return { ...handOnTool(tool, side), pose: getPose("toolGrip"), loose, tool, thing: "tool", on };
}

interface Now {
  side: Side;
  j: Moment["journey"];
  eye: Vector3;
  view: Quaternion;
  body: Quaternion;
}

export function staying(s: Stay, now: Now): Held {
  const { side, j, eye, view, body } = now;
  switch (s.kind) {
    case "free":
      return freeHand(side, j, view, s.lean);
    case "pack":
      return { ...withTool(packTool(side, body), side, 1), tool: null, on: "nothing" };
    case "ready":
      return withTool(readyTool(side, j, view, s.lean), side, 1);
    case "axe":
      return walking(side, j, view);
    case "hand":
      return { position: s.position.clone().sub(eye), quaternion: s.quaternion.clone(), pose: getPose(s.pose), loose: 0, tool: null, thing: "tool", on: "rock" };
    default:
      return withTool(toolOnHold(holdOf(s, eye)), side);
  }
}

/* ---------- from one to the next ---------- */

/** A thing that goes along rigidly with the hand from one grip to another. */
function carrying(a: Held, b: Held, t: number, at: Held): RigidPose | null {
  const known = a.tool ? a : b.tool ? b : null;
  if (!known?.tool) return null;
  const inverse = known.quaternion.clone().invert();
  const inHand = { position: known.tool.position.clone().sub(known.position).applyQuaternion(inverse), quaternion: inverse.multiply(known.tool.quaternion) };
  return { position: inHand.position.applyQuaternion(at.quaternion).add(at.position), quaternion: at.quaternion.clone().multiply(inHand.quaternion) };
}

/** Over from one grip to another, swinging out by `out`. */
function between(a: Held, b: Held, t: number, out: Vector3, open: number): Held {
  const u = easeInOut(t);
  const position = a.position.clone().lerp(b.position, u).addScaledVector(out, Math.sin(Math.PI * u));
  const quaternion = a.quaternion.clone().slerp(b.quaternion, u);
  const reach = blendPoses(a.pose, getPose("reach"), open * ease(t, 0, 0.35));
  // Off its hold first, open on the way, shaped to the next as it gets there.
  return { position, quaternion, pose: blendPoses(reach, b.pose, ease(t, open > 0 ? 0.55 : 0.1, 1)), loose: a.loose + (b.loose - a.loose) * u, tool: null, thing: "tool", on: "moving" };
}

/** Where a tool comes from and goes to when it is on no hold. */
const offHold = (s: Stay, { side, j, view, body }: Now): RigidPose => (s.kind === "ready" ? readyTool(side, j, view, s.lean) : packTool(side, body));

/** Share of a move from hold to hold in which the tool comes out of the first. */
export const LIFT = 0.14;

export function moving(a: Stay, b: Stay, t: number, now: Now): Held {
  const { side, eye, body } = now;
  const off = !isTool(a) ? 0 : isTool(b) ? LIFT : 0.3;
  if (t < off) return withTool(leaveHold(holdOf(a, eye), t / off), side, 0, "moving");
  if (isTool(b)) {
    // From the last hold, or from beside the body.
    const from = isTool(a) ? leaveHold(holdOf(a, eye), 1) : offHold(a, now);
    const u = span(t, off, 1);
    const shoulder = SWUNG_OVER.clone().setX(signOf(side) * SWUNG_OVER.x).applyQuaternion(body);
    // The elbow comes up to point at the ice, and is down again when the pick is in.
    const raise = b.kind === "stick" ? ease(u, 0.1, SWING[0]) * (1 - ease(u, SWING[0] + 0.05, SWING[1])) : 0;
    return { ...withTool(arriveOnHold(holdOf(b, eye), from, u, shoulder).tool, side, isTool(a) ? 0 : 1 - ease(t, 0, 0.5), "moving"), raise };
  }
  if (isTool(a)) {
    const u = ease(t, off, 1);
    const tool = mixPose(leaveHold(holdOf(a, eye), 1), offHold(b, now), u);
    tool.position.addScaledVector(a.normal, b.arc * Math.sin(Math.PI * u));
    if (b.kind === "pack") tool.position.add(pastShoulder(side, body, u));
    return withTool(tool, side, u, "moving");
  }
  if (a.kind === "ready" || b.kind === "ready") {
    const tool = mixPose(offHold(a, now), offHold(b, now), easeInOut(t));
    if (a.kind === "pack" || b.kind === "pack") tool.position.add(pastShoulder(side, body, easeInOut(t)));
    return withTool(tool, side, 1, "moving");
  }
  const [p, q] = [staying(a, now), staying(b, now)];
  const by = a.kind === "pack" || b.kind === "pack" ? pastShoulder(side, body, 0.5) : V(0, 0, 0);
  if (a.kind === "axe" || b.kind === "axe") {
    const at = between(p, q, t, by, 0);
    return { ...at, tool: carrying(p, q, t, at), thing: "axe" };
  }
  const out = (a.kind === "hand" ? a.normal : Z).clone().lerp(b.kind === "hand" ? b.normal : a.kind === "hand" ? a.normal : Z, t).normalize();
  return between(p, q, t, out.multiplyScalar(a.kind === "hand" || b.kind === "hand" ? b.arc : 0).add(by), a.kind === "pack" || b.kind === "pack" ? 0 : 0.8);
}

function planned(stays: readonly Stay[], s: number, now: Now): Held {
  let i = 0;
  while (i < stays.length - 1 && s > stays[i].to) i++;
  const here = stays[i];
  if (s >= here.from || i === 0) return staying(here, now);
  const before = stays[i - 1];
  return moving(before, here, paced(here, span(s, before.to, here.from)), now);
}
/** The share of the scrolling, from the share of the way. */
export function paced({ pace }: Pick<Stay, "pace">, t: number): number {
  if (!pace) return t;
  const knots = [0, ...pace, 1], i = Math.max(1, knots.findIndex((k) => k >= t));
  return (i - 1 + span(t, knots[i - 1], knots[i])) / 4;
}

/* ---------- at a stop ---------- */

/** Metres of way over which each hand goes to the gear before a stop, and
 *  back after it: one, then the other. */
const TO_GEAR: Record<Side, readonly [number, number]> = { right: [0.09, 0.035], left: [0.15, 0.09] };
/** The plan keeps both hands still this far either side of a stop. */
export const STOP_REACH = 0.15;
/** Where the hands go to from the belay while a card is read there: down
 *  the rope, on the side away from it. */
const DOWN_THE_ROPE = new Vector3(0.12, -0.6, 0.1);
/** Share of the stop over which a hand goes over to gear, or comes back. */
const HAND_OVER: Record<Side, number> = { left: 0.17, right: 0.16 };
/** The fingers change over three times this, either side. */
const FINGERS = 0.007;
/** ... and the wrist turns over ten times this. */
const WRIST = 0.003;
/** ... and where the rig turns it right over in a short stop. */
const SLOW_WRIST: Partial<Record<StopId, number>> = { "simul-ridge": 0.0046 };
/** How many of those either way. */
const SPREAD = 11;
/** A hand that is on the gear this near the start of the stop goes to it
 *  before; near the end, comes back after. */
const EDGE = 0.07;
const LOOKS = 250;

/** When a hand is on the gear, as shares of the stop. Worked out once a rig
 *  is there. */
type Spans = Record<Side, readonly (readonly [number, number])[]>;
const known = new WeakMap<SampleRig, Map<StopId, Spans>>();
export function spansOf(rig: SampleRig, id: StopId): Spans | null {
  let of = known.get(rig);
  if (!of) known.set(rig, (of = new Map()));
  const hit = of.get(id);
  if (hit) return hit;
  // Not there yet: ask again next time.
  if (![0.1, 0.3, 0.5, 0.7, 0.9].some((p) => Object.keys(rig(id, p).grips).length > 0)) return null;
  const spans: Record<Side, [number, number][]> = { left: [], right: [] };
  for (let i = 0; i <= LOOKS; i++) {
    const p = i / LOOKS;
    const { grips } = rig(id, p);
    for (const side of ["left", "right"] as const) {
      const list = spans[side], last = list[list.length - 1];
      if (!grips[side]) continue;
      if (last && p - last[1] < 1.5 / LOOKS) last[1] = p;
      else list.push([p, p]);
    }
  }
  of.set(id, spans);
  return spans;
}

/** On the Munter each hand comes from its own side, thumb up, with the
 *  fingertips on its strand and the palm outside: never between the eye and
 *  the hitch. In the frame of the shoulders, right hand. While it ties, the
 *  right hand turns as the rig has it. */
const ON_STRAND = handFacing(V(-0.95, 0, -0.3), V(0.2, 0.2, -0.95));
const ON_SLEEVE = handFacing(V(-0.75, 0.1, -0.65), V(-0.45, 0.85, -0.3));
const TYING = ["clip", "reach", "loop", "turn", "clipLoop"];
const MUNTER = [...TYING, "dress", "lock", "flip", "flipBack", "ready", "takeIn"];

/** A hand with its fingers `up` over level and `across` to the right of
 *  straight ahead, degrees, rolled about them from the palm towards `facing`. */
function lying(facing: Vector3, up: number, across: number, roll: number): Quaternion {
  const [u, a, r] = [up, across, roll].map((v) => (v * Math.PI) / 180);
  const fingers = V(Math.cos(u) * Math.sin(a), Math.sin(u), -Math.cos(u) * Math.cos(a));
  return about(fingers, r).multiply(handFacing(facing, fingers));
}

/** Where the rig's own way of holding would put the hand between the eye and
 *  the work: how it lies instead, in the frame of the shoulders, and how far
 *  off the grip it takes hold, over a part of the stop. */
interface Hold {
  lies?: Quaternion;
  /** ... or how it turns from the way the rig has it, in its own frame. */
  turns?: Quaternion;
  off: Vector3;
  elbow?: Vector3;
  /** Shares of the stop: from, all of it, still all, until. */
  over: readonly [number, number, number, number];
}
const HOLDS: Partial<Record<StopId, Partial<Record<Side, readonly Hold[]>>>> = {
  // The first cam is over the eye, its stem towards it: the hand under the stem, palm up.
  "p2-belay": { right: [
    { turns: about(Y, (210 * Math.PI) / 180), off: V(0, -0.015, 0), over: [-1, 0, 0.1, 0.145] },
    // The nut slides down the crack: the palm a little off the rock beside it.
    { off: V(0, 0, 0.014), over: [0.18, 0.21, 0.255, 0.28] },
  ] },
  // It lets the device down from beside it: both strands run out under the hand, not into it.
  "simul-ridge": { right: [{ turns: about(Z, Math.PI / 3).multiply(about(X, (-35 * Math.PI) / 180)).multiply(about(Y, -Math.PI / 4)), off: V(0, 0, 0), over: [0.635, 0.672, 0.735, 0.77] }] },
  // The knot forms between the two: the left has both strands above it, from
  // the left, and the right feeds it from below.
  "last-belay": {
    left: [{ lies: lying(X, 27, 35, -70), off: V(-0.025, 0.07, 0.03), elbow: V(0.9, -0.4, 0), over: [0.2, 0.3, 0.51, 0.55] }],
    right: [{ lies: lying(V(-1, 0, 0), 50, -35, 20), off: V(0.004, -0.035, 0.01), elbow: V(0.5, -0.9, 0.08), over: [0.2, 0.3, 0.47, 0.505] }],
  },
};
/** How far it is held so at `p`, 0..1. */
const holdBy = ({ over: [a, b, c, d] }: Hold, p: number) => (p <= b ? ease(p, a, b) : 1 - ease(p, c, d));
const holdAt = (id: StopId, side: Side, p: number) => HOLDS[id]?.[side]?.find((h) => holdBy(h, p) > 0);

function heldAt(id: StopId, grip: GripPoint, side: Side, p: number, { body }: Now): GripTarget {
  const target = fromGripPoint(grip, { side });
  const hold = holdAt(id, side, p);
  if (hold) {
    const by = holdBy(hold, p);
    return { ...target, position: target.position.addScaledVector(hold.off.clone().applyQuaternion(body), by), quaternion: target.quaternion.slerp(hold.lies ? body.clone().multiply(hold.lies) : hold.turns ? target.quaternion.clone().multiply(hold.turns) : target.quaternion.clone(), by) };
  }
  if (id !== "last-belay" || !MUNTER.includes(grip.phase) || (side === "right" && TYING.includes(grip.phase))) return target;
  const locks = side === "right" && grip.phase === "lock";
  return { ...target, quaternion: body.clone().multiply(mirrored(locks ? ON_SLEEVE : ON_STRAND, side)), pose: locks ? "sleeveTwist" : "slingPinch" };
}

function gripAt(rig: SampleRig, id: StopId, side: Side, p: number, now: Now): Pick<Held, "position" | "quaternion" | "pose"> | null {
  const grip = rig(id, p).grips[side];
  if (!grip) return null;
  const target = heldAt(id, grip, side, p, now);
  // The rig names a pose for each phase, and turns the hand quickly: the
  // fingers and the wrist go from one to the next over a little of the stop.
  let pose = getPose(target.pose);
  for (let k = 1; k <= 3; k++)
    for (const q of [p - k * FINGERS, p + k * FINGERS]) {
      const near = rig(id, clamp01(q)).grips[side];
      if (!near) continue;
      pose = blendPoses(pose, getPose(heldAt(id, near, side, q, now).pose), q < p ? 1 / (2 * k) : 1 / (2 * k + 1));
    }
  // At fixed places, those at the ends coming in and going out by weight.
  const around: Quaternion[] = [], weights: number[] = [];
  const wrist = SLOW_WRIST[id] ?? WRIST, middle = p / wrist;
  for (let k = Math.ceil(middle - SPREAD); k <= middle + SPREAD; k++) {
    const near = rig(id, clamp01(k * wrist)).grips[side];
    if (!near) continue;
    around.push(heldAt(id, near, side, clamp01(k * wrist), now).quaternion);
    weights.push(Math.min(1, SPREAD - Math.abs(k - middle)));
  }
  return { position: target.position.sub(now.eye), quaternion: around.length ? meanTurn(around, weights) : target.quaternion, pose };
}

/** The mean of orientations that follow one another, each step the short way round. */
function meanTurn(list: readonly Quaternion[], weights: readonly number[]): Quaternion {
  const mean = list[0].clone(), none = new Quaternion();
  const all = weights.reduce((a, b) => a + b, 0);
  let rest = all;
  for (let i = 1; i < list.length; i++) {
    rest -= weights[i - 1];
    const step = list[i - 1].clone().invert().multiply(list[i]);
    mean.multiply(none.clone().slerp(step, all > 0 ? rest / all : 0));
  }
  return mean;
}

/** The stop whose gear the hands may be on here. */
export const stopNear = (plan: HandsPlan, s: number) => plan.stops.find((q) => s > q.at - STOP_REACH && s < q.free + STOP_REACH);

/** How far every stop is, from the one the climber is at. The eye does not
 *  move at a stop on the ridge, but comes to it and leaves with it. */
export function progressAt(j: Moment["journey"], stop: StopId | null, stopProgress: number): Moment["progress"] {
  const s = routeAt(j);
  return (id, at) => (id === stop ? stopProgress : s > at - 3e-7 ? 1 : 0);
}

/** The hand at the gear, with how much of the way there it is. */
function atGear(m: Moment, plan: HandsPlan, s: number, now: Now): { grip: Pick<Held, "position" | "quaternion" | "pose">; share: number; elbow?: Vector3 } | null {
  const { side } = now;
  const stop = stopNear(plan, s);
  if (!stop) return null;
  const spans = spansOf(m.rig, stop.id)?.[side];
  if (!spans?.length) return null;
  const p = clamp01(m.progress(stop.id, stop.at));
  const hold = holdAt(stop.id, side, p);
  const elbow = hold?.elbow ? (ELBOWS[stop.id]?.[side] ?? JOURNEY_ARM.pole).clone().lerp(hold.elbow, holdBy(hold, p)) : ELBOWS[stop.id]?.[side];
  const [far, near] = TO_GEAR[side];
  // Before, during and after, by the way and by the stop.
  const before = p <= 0 ? ease(stop.at - s, far, near) : 1;
  const after = p >= 1 ? ease(s - stop.free, far, near) : 1;
  const [first, last] = [spans[0][0], spans[spans.length - 1][1]];
  // At a belay they stay on the rope until the card has been read.
  const [early, late] = [first < EDGE, last > 1 - EDGE || stop.free > stop.at];
  const held = spans.find(([a, b]) => p >= a && p <= b);
  const next = spans.find(([a]) => a > p), done = spans.findLast(([, b]) => b < p);
  let from = p, share = 0;
  if (held) share = 1;
  else if (!done && early) [from, share] = [first, 1];
  else if (!next && late) [from, share] = [last, 1];
  else if (done && next && next[0] - done[1] < 2 * HAND_OVER[side]) {
    // Straight on to the next thing it holds.
    const [g, h] = [gripAt(m.rig, stop.id, side, done[1], now), gripAt(m.rig, stop.id, side, next[0], now)];
    if (!g || !h) return null;
    const u = ease(p, done[1], next[0]);
    return { grip: { position: g.position.lerp(h.position, u), quaternion: g.quaternion.slerp(h.quaternion, u), pose: blendPoses(g.pose, h.pose, u) }, share: 1, elbow };
  } else if (next && p > next[0] - HAND_OVER[side]) [from, share] = [next[0], ease(p, next[0] - HAND_OVER[side], next[0])];
  else if (done && p < done[1] + HAND_OVER[side]) [from, share] = [done[1], ease(p, done[1] + HAND_OVER[side], done[1])];
  const grip = gripAt(m.rig, stop.id, side, from, now);
  // Reading a card at a belay, the hands go down the rope, out of its way.
  if (grip && p >= 1) grip.position.add(DOWN_THE_ROPE.clone().setX(Math.sign(now.j.turn) * DOWN_THE_ROPE.x).applyQuaternion(now.body).multiplyScalar(ease(Math.abs(now.j.turn), 0, 0.12)));
  return grip && share > 0 ? { grip, share: share * before * after * easeInOut(m.ready?.(stop.id) ?? 1), elbow } : null;
}

/* ---------- both hands ---------- */

export function handsAt(m: Moment, plan: HandsPlan): Record<Side, JourneyHand> {
  const j = m.journey;
  const s = routeAt(j);
  const eye = V(...j.eye);
  const { view, body } = facingOf(j, m.turnYaw);
  const one = (side: Side): JourneyHand => {
    const now: Now = { side, j, eye, view, body };
    let h = planned(plan[side], s, now);
    const gear = atGear(m, plan, s, now);
    if (gear && gear.share > 0) {
      const u = gear.share;
      // By way of the body, the more so the further it is: not straight through what stands between.
      // Nor past the shoulder, where the work is close.
      const towards = Z.clone().applyQuaternion(body), ahead = -0.5 * towards.dot(h.position.clone().add(gear.grip.position));
      const back = Math.min(0.32, 0.06 + 0.45 * h.position.distanceTo(gear.grip.position), Math.max(0.04, ahead - 0.1));
      const out = towards.multiplyScalar(back * Math.sin(Math.PI * u));
      h = {
        ...h,
        position: h.position.clone().lerp(gear.grip.position, u).add(out),
        quaternion: h.quaternion.clone().slerp(gear.grip.quaternion, u),
        pose: blendPoses(blendPoses(h.pose, getPose("reach"), 0.7 * ease(u, 0, 0.4)), gear.grip.pose, ease(u, 0.45, 1)),
        loose: h.loose * (1 - u),
        yields: u,
        elbow: gear.elbow && { to: gear.elbow, by: u },
        on: u >= 1 ? "gear" : "moving",
      };
    }
    return { placement: armFor(h, side, view, body), pose: h.pose, tool: h.tool, thing: h.thing, on: h.on };
  };
  return { left: one("left"), right: one("right") };
}

/** The nearest the arm comes to the eye within the picture, metres: an arm
 *  close to it hides everything else. */
export function armNearEye(p: HandPlacement, view: Quaternion): number {
  const back = view.clone().invert();
  const [wrist, home] = [p.wrist.clone().applyQuaternion(back), p.body.clone().applyQuaternion(back)];
  const elbow = V(0, -ELBOW_AT, 0).applyQuaternion(p.forearm).add(p.wrist).applyQuaternion(back);
  let near = Infinity;
  for (const [a, b] of [[wrist, elbow], [elbow, home]])
    for (let t = 0; t <= 1; t += 0.1) {
      const q = a.clone().lerp(b, t);
      const wide = 0.055; // its own half width
      if (q.z < -0.02 && Math.abs(q.x) - wide < -q.z * 0.85 && Math.abs(q.y) - wide < -q.z * 0.53) near = Math.min(near, q.length());
    }
  return near;
}

/** The arm is solved in the frame of the shoulders. */
export function armFor(h: Pick<Held, "position" | "quaternion" | "pose" | "loose"> & Partial<Pick<Held, "yields" | "raise" | "elbow">>, side: Side, view: Quaternion, body: Quaternion): HandPlacement {
  const frame = body.clone().slerp(view, h.loose);
  const back = frame.clone().invert();
  const position = h.position.clone().applyQuaternion(back);
  const pole = JOURNEY_ARM.pole.clone().lerp(ELBOW_UP, h.raise ?? 0);
  if (h.elbow) pole.lerp(h.elbow.to, h.elbow.by);
  const p = placeHand({ position, quaternion: back.multiply(h.quaternion) }, h.pose, side, { ...JOURNEY_ARM, pole, lean: JOURNEY_ARM.lean + 0.15 * (h.yields ?? 0), yields: h.yields ?? 0 });
  for (const q of [p.wrist, p.arm.wrist, p.arm.elbow, p.arm.shoulder, p.body]) q.applyQuaternion(frame);
  for (const q of [p.hand, p.forearm]) q.premultiply(frame);
  return p;
}
