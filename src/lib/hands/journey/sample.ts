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

import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import type { GripPoint } from "@/lib/gear";
import type { SampleRig, StopId } from "@/lib/rigs/contract";
import { type Journey, WORK_SHIFT, standOf } from "@/lib/scene/journey";
import { SWING, type ToolHold, arriveOnHold, leaveHold, mixPose, toolOnHold } from "../climb";
import { ELBOW_AT } from "../geometry";
import { fromGripPoint, handFacing } from "../grips";
import { type ArmSpec, DEFAULT_ARM, type GripTarget, type HandPlacement, placeHand } from "../ik";
import { type PoseName, type PoseSample, blendPoses, easeInOut, getPose } from "../poses";
import type { Side } from "../skeleton";
import { type RigidPose, handOnTool } from "../tool";
import type { CarriedThing } from "../walking";
import type { HandsPlan, Stay } from "./plan";
import { routeAt } from "./route";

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

/** How far the shoulder comes up from there to ease a wrist. */
const LIFTED = 0.5;

/** What a swing goes over, for `arriveOnHold`: the hand is drawn back to beside
 *  the head and a little before it, at the upper edge of the picture, and the
 *  shaft passes the eye well to its side. */
const SWUNG_OVER = new Vector3(0.22, -0.22, -0.56);
/** Where the elbow points in a swing: up, forward and out. */
const ELBOW_UP = new Vector3(0.5, -0.45, -0.6);
/** ... and in towards the body, the shoulder down and this far back, where hanging as
 *  it does would put it in the rock. */
const ELBOW_IN = new Vector3(-0.6, -0.8, 0), SHOULDER_BACK = 0.16;

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const clamp = (t: number, a: number, b: number) => Math.min(b, Math.max(a, t));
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

/** `at`: where the hand would be, from the eye, if it did not go round with a crank. */
type Tips = { by: number; roll: number; at?: Vector3 };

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
  /** 0..1: it may turn about it freely, to be near straight on the forearm. */
  free?: number;
  /** How far only the fingertips hold, so that it goes on from the forearm, and its roll there. */
  tips?: Tips;
  /** Clear of the rock beside it: the elbow swung, radians, and the wrist bent more, degrees. */
  round?: { swing: number; flex: number };
  /** 0..1: the elbow up in front of the shoulder, to swing a tool. */
  raise?: number;
  /** 0..1: the elbow drawn back, clear of the rock. */
  tucked?: number;
}

/* ---------- one place ---------- */

/** With nothing to hold a hand is out of the picture, low at its side. */
const FREE = { wrist: V(0.27, -0.63, -0.4), hand: new Quaternion().setFromEuler(new Euler(-0.75, 0.25, 0.32)) };
/** A tool at the backpack, over the shoulder and head down behind it. */
const PACK = V(0.25, -0.04, 0.22);
const PACK_TURN = about(X, 2.6);
/** The way there goes up past the shoulder. */
const PAST = V(0.05, 0.2, -0.12);

function freeHand(side: Side, j: Moment["journey"], view: Quaternion, back: number): Held {
  const s = signOf(side);
  const pose = getPose("rest");
  const hand = mirrored(FREE.hand, side);
  const wrist = V(s * FREE.wrist.x, FREE.wrist.y, FREE.wrist.z + back);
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
/** Metres walked: on the glacier from the lip on, where `along` only counts from the first step. */
const walked = (j: Moment["journey"]) => (j.ground === "glacier" ? j.leaning[2] - j.eye[2] : j.along);
const underHeading = (j: Moment["journey"]) => (j.ground === "glacier" ? ease(walked(j), 2, 2.9) * ease((FIRST_CARD.along - walked(j)) / FIRST_CARD.reading, 0.2, 0.5) : 0);
const UNDER_HEADING = 0.24;

function walking(side: Side, j: Moment["journey"], view: Quaternion): Held {
  const s = signOf(side);
  const k = ((walked(j) / STRIDE % 1) + 1) % 1;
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

/** From hold to hold at one speed, picked up and lost over this share of the way: an eased hand flits through the middle. */
const PICKS_UP = 0.3;
function evenly(t: number): number {
  const x = Math.min(t, 1 - t), y = (x < PICKS_UP ? (x * x) / (2 * PICKS_UP) : x - PICKS_UP / 2) / (1 - PICKS_UP);
  return t < 0.5 ? y : 1 - y;
}

/** Over from one grip to another, swinging out by `out`. */
function between(a: Held, b: Held, t: number, out: Vector3, open: number): Held {
  const u = evenly(t);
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
    const shoulder = V(signOf(side) * SWUNG_OVER.x, SWUNG_OVER.y, SWUNG_OVER.z + Math.max(0, b.arc - 0.07)).applyQuaternion(body);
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
const TO_GEAR: Record<Side, readonly [number, number]> = { right: [0.12, 0.004], left: [0.24, 0.124] };
/** ... and on the rock, where one hand goes alone, it takes all of it. On the ice the other tool is swung next. */
const ALONE = [0.24, 0.004] as const;
export const ONE_HAND: ReadonlySet<StopId> = new Set(["p1-protection", "p1-protection-2", "p2-protection", "p3-protection", "p3-protection-2", "simul-glacier"]);
/** The plan keeps both hands still this far either side of a stop. */
export const STOP_REACH = 0.24;
/** Where the hands go to from the belay while a card is read there: down
 *  the rope, on the side away from it. */
const DOWN_THE_ROPE = new Vector3(0.12, -0.6, 0.1);
/** Share of the stop over which a hand goes over to gear, or comes back. */
const HAND_OVER: Record<Side, number> = { left: 0.17, right: 0.16 };
/** ... and less of the long stops: the belays are three times as long. */
const QUICKER: Partial<Record<StopId, number>> = { "p2-belay": 0.45, "last-belay": 0.45, "simul-ridge": 0.7 };
/** Where a hand that lets go in the middle of the picture falls straight out of
 *  it, its fist no more than loosened. */
const DROPS: ReadonlySet<StopId> = new Set(["last-belay"]);
const DROPS_OPEN = 0.3;
/** ... in this share of the time others take. */
const FALLS = 0.6;
/** With less than this between two things a hand goes from one to the other. */
const STRAIGHT_ON = 0.12;
/** On its way to gear and back a hand comes this much nearer the body, at
 *  most, metres: any nearer the eye it is a blur across the picture. */
const BY_THE_BODY = 0.14;
/** ... and on the rock, where one hand goes alone, less: it is near already, and the sleeve would swing past the eye. */
const CLOSE_BY = 0.07;
/** The fingers change over three times this, either side. */
const FINGERS = 0.007;
/** ... and the wrist turns over ten times this. */
const WRIST = 0.003;
/** ... and where the rig turns it right over in a short stop. */
const SLOW_WRIST: Partial<Record<StopId, number>> = { "simul-ridge": 0.0046, "ridge-placement-1": 0.006 };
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

/** Rope, cord and sling are held in a fist, whatever the rig calls it: a pinch
 *  is for a gate, a sleeve, a trigger, a wire, and the end of a sling. */
const IN_FIST: ReadonlySet<string> = new Set([
  "raise", "tie", "tension", "reach", "loop", "turn", "dress", "flip", "flipBack", "ready", "takeIn",
  "hold the cord", "hold the brake strand", "take in", "pull to test", "hold the sling", "cinch", "load",
]);
/** On the Munter the left hand has the brake strand all the while. */
const ON_THE_BRAKE = ["clip", "clipLoop", "lock"];
/** The left hand has the leg of the cord that leans away from it: from above, thumb inwards. */
const KNOTTING = ["tie", "tension"];
/** Where rope runs through the hand, or the hand along it. */
const TAKING_IN = ["takeIn", "take in"];
/** What cannot be held any other way than the rig has it. */
const FIXED: ReadonlySet<PoseName> = new Set(["camTrigger", "camLoose", "screwPalm", "screwCrank"]);
/** Where the limp sling runs away from the left fist along the forearm, which
 *  gives the fist no side to turn to: it stays as it is, and the sling bends. */
const ALONG_THE_ARM: ReadonlySet<string> = new Set(["cinch", "hold the sling"]);
/** What lies across the palm, and can be held from any side of it. */
const ROUND: ReadonlySet<PoseName> = new Set(["ropeFist", "slingTug", "nutPinch"]);

/** The pose for what the rig does there. */
function poseOf(id: StopId, { phase, pose }: GripTarget, side: Side): PoseName {
  // As one hand pulls the sling tight, the other has its eye by the fingertips.
  if (phase === "cinch" && pose === "slingPinch") return pose;
  if (IN_FIST.has(phase!) || (id === "last-belay" && side === "left" && ON_THE_BRAKE.includes(phase!))) return "ropeFist";
  if (/^(lock|screw)$/.test(phase!)) return "sleeveTwist";
  if (phase === "tie the master point") return "knotPinch";
  return pose;
}

/** About where a forearm comes from, in the frame of the shoulders, right arm. */
const ELBOW_BY = V(0.3, -0.6, 0.3);
/** A fist round a strand: thumb end up, or inwards where the strand lies level,
 *  and the hand in line with the forearm. */
function fistOn(strand: Vector3, from: Vector3, side: Side, body: Quaternion, inwards: number): Quaternion {
  const s = signOf(side);
  const towards = V(-inwards * s, 1, 0).applyQuaternion(body);
  const x = strand.clone().normalize().multiplyScalar(-s * (strand.dot(towards) < 0 ? -1 : 1));
  const y = forearmTo(from, side, body);
  y.addScaledVector(x, -y.dot(x)).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)));
}

/** How far the thumb is inwards rather than up, on a strand that lies level:
 *  a sling lifted over a block is stretched level between the two fists. */
const thumbIn = (id: StopId, side: Side, phase: string): number =>
  phase === "pass" ? 1.5 : id !== "last-belay" ? 0.45 : side === "right" ? 1.1 : KNOTTING.includes(phase) ? 1.3 : 0.45;

/** The way a forearm comes to a place. */
const forearmTo = (from: Vector3, side: Side, body: Quaternion) => from.clone().sub(ELBOW_BY.clone().setX(signOf(side) * ELBOW_BY.x).applyQuaternion(body)).normalize();
/** Where only the fingertips hold: the fingers along `y`, the thumb up and a
 *  little inwards. */
function fingersAt(y: Vector3, side: Side, body: Quaternion, under = 0): Quaternion {
  const s = signOf(side);
  const thumb = V(-0.75 * s, 0.6, 0.25).applyQuaternion(body);
  const x = thumb.addScaledVector(y, -y.dot(thumb)).normalize().multiplyScalar(-s).applyAxisAngle(y, s * under);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)));
}

/** How far the hand is turned under the stem of a cam, radians: where the eye
 *  looks along it, only the palm up leaves the lobes to be seen. */
const UNDER: Partial<Record<StopId, number>> = { "p2-belay": 2.7 };

/** As it lets go of the eye it leaves wide of the other hand. */
const AWAY = V(0.08, -0.05, 0.04);

/** Where a hand takes hold a little off the rig's grip, in the frame of the
 *  shoulders, over a part of the stop. */
interface Hold {
  off: Vector3;
  /** Shares of the stop: from, all of it, still all, until. */
  over: readonly [number, number, number, number];
}
const HOLDS: Partial<Record<StopId, Partial<Record<Side, readonly Hold[]>>>> = {
  // The nut slides down the crack: the palm a little off the rock beside it.
  "p2-belay": { right: [{ off: V(0, 0, 0.014), over: [0.18, 0.21, 0.255, 0.28] }] },
  // The eye by the doubled sling a hand's breadth behind it, so that there is
  // room beside this fist for the one that pushes the end through.
  "ridge-placement-1": { right: [{ off: V(0.075, -0.028, 0.045), over: [0.4, 0.46, 0.59, 0.625] }, { off: AWAY, over: [0.553, 0.572, 0.6, 0.63] }] },
  "simul-ridge": { right: [{ off: V(0.066, -0.04, 0.05), over: [0.4, 0.46, 0.53, 0.56] }, { off: AWAY, over: [0.496, 0.513, 0.535, 0.565] }] },
};
/** How far it is held so at `p`, 0..1. */
const holdBy = ({ over: [a, b, c, d] }: Hold, p: number) => (p <= b ? ease(p, a, b) : 1 - ease(p, c, d));
const holdsAt = (id: StopId, side: Side, p: number) => HOLDS[id]?.[side]?.filter((h) => holdBy(h, p) > 0) ?? [];

function heldAt(id: StopId, grip: GripPoint, side: Side, p: number, { body, eye }: Now): GripTarget {
  const target = fromGripPoint(grip, { side });
  target.pose = poseOf(id, target, side);
  const from = target.position.clone().sub(eye), strand = Y.clone().applyQuaternion(target.quaternion.set(...grip.orientation));
  if (ROUND.has(target.pose) && !(id === "simul-ridge" && side === "left" && ALONG_THE_ARM.has(target.phase!))) target.quaternion = fistOn(strand, from, side, body, thumbIn(id, side, target.phase!));
  else if (target.pose === "screwPalm") target.quaternion = fromGripPoint(grip, { side }).quaternion;
  // Up a cam's stem, from whichever side of it is easy; the rest goes on from the forearm: see `tips`.
  else target.quaternion = FIXED.has(target.pose) ? fingersAt(Y.clone().applyQuaternion(fromGripPoint(grip, { side }).quaternion), side, body, UNDER[id]) : fingersAt(forearmTo(from, side, body), side, body);
  for (const hold of holdsAt(id, side, p)) target.position.addScaledVector(hold.off.clone().applyQuaternion(body), holdBy(hold, p));
  return target;
}

/** 0..1: how far a hand has loosened that has nothing in it: open at once, and
 *  closed again by the time it has. */
function looseness(plan: HandsPlan, id: StopId, side: Side, p: number, over: number, early = 0): number {
  const e = plan.empty.find((q) => q.id === id && q.side === side && p > q.from - early && p < q.to);
  return e ? ease(p, e.from - early, e.from - early + over) * (1 - ease(p, e.to - over, e.to)) : 0;
}
/** Over this much of a stop: the fingers, and the wrist after them. */
const LOOSENS = { fingers: 0.012, wrist: 0.05 };
/** The fingers begin as they let go, this much before they are clear. */
const LETS_GO = 0.012;
/** ... but not where they would open in front of the piece he is looking at. */
const EYES_ON: Partial<Record<StopId, boolean>> = { "p2-belay": true };

/** How the hand goes round the rock at `p`. */
function roundAt(plan: HandsPlan, id: StopId, side: Side, p: number): { swing: number; flex: number; off: number } {
  const r = plan.round.find((q) => q.id === id && q.side === side);
  if (!r) return { swing: 0, flex: 0, off: 0 };
  const at = p * r.places - r.first, k = Math.floor(at), u = at - k;
  const [a, b] = [r.ways[k] ?? STRAIGHT, r.ways[k + 1] ?? STRAIGHT];
  const [swing, flex, off] = [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * u);
  return { swing, flex, off };
}
const STRAIGHT = [0, 0, 0] as const;

type Gripped = Pick<Held, "position" | "quaternion" | "pose"> & { free: number; tips: Tips; tucked: number; round: { swing: number; flex: number } };

function gripAt(rig: SampleRig, plan: HandsPlan, id: StopId, side: Side, p: number, now: Now): Gripped | null {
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
  if (TAKING_IN.includes(grip.phase)) pose = blendPoses(pose, getPose("ropeLoose"), slipping(rig, id, side, p));
  let [free, by, roll, cranks, tucked] = [0, 0, 0, 0, 0];
  for (let k = -SOON; k <= SOON; k++) {
    const near = rig(id, clamp01(p + (k * 3 * FINGERS) / SOON)).grips[side] ?? grip;
    const held = poseOf(id, fromGripPoint(near, { side }), side), share = 1 / (2 * SOON + 1);
    if (!FIXED.has(held)) free += share;
    if (held === "screwCrank") cranks += share;
    if (id === "last-belay" && KNOTTING.includes(near.phase)) tucked += share;
    if (!FIXED.has(held) && !ROUND.has(held) || held === "screwCrank") by += share;
    roll += share * (held === "sleeveTwist" ? THUMB_IN + screwing(near, now.body) : near.phase === "start" ? STARTS : THUMB_IN);
  }
  if (grip.phase === "start") pose = blendPoses(pose, getPose("rest"), LETS_ROLL * rollingBack(rig, id, side, p, now.body));
  // The twists that start a screw are too short to be looked at so widely.
  for (let k = -SOON; k <= SOON; k++) {
    const near = rig(id, clamp01(p + (k * FINGERS) / SOON)).grips[side] ?? grip;
    if (near.phase === "start") roll += rolled(near, now.body) / (2 * SOON + 1);
  }
  pose = blendPoses(pose, getPose("rest"), looseness(plan, id, side, p, LOOSENS.fingers, EYES_ON[id] ? 0 : LETS_GO));
  const loose = looseness(plan, id, side, p, LOOSENS.wrist);
  [free, by] = [free + (1 - free) * loose, by + (1 - by) * loose];
  // At fixed places, those at the ends coming in and going out by weight.
  const around: Quaternion[] = [], weights: number[] = [];
  const wrist = SLOW_WRIST[id] ?? WRIST, here = p / wrist;
  for (let k = Math.ceil(here - SPREAD); k <= here + SPREAD; k++) {
    const q = clamp01(k * wrist), near = rig(id, q).grips[side];
    if (!near) continue;
    around.push(heldAt(id, near, side, q, now).quaternion);
    weights.push(Math.min(1, SPREAD - Math.abs(k - here)));
  }
  const round = roundAt(plan, id, side, p);
  target.position.addScaledVector(Z.clone().applyQuaternion(now.body), round.off);
  // What lies across the palm can be held from further round it.
  const turned = (around.length ? meanTurn(around, weights) : target.quaternion.clone()).multiply(about(X, (-round.flex * (1 - by) * Math.PI) / 180));
  return { round, position: target.position.sub(now.eye), quaternion: turned, pose, free, tucked, tips: { by, roll, at: cranks > 0 ? target.position.clone().lerp(middle(rig, id, side, p).sub(now.eye), cranks) : undefined } };
}

/** The middle of what a hand goes round. */
function middle(rig: SampleRig, id: StopId, side: Side, p: number): Vector3 {
  const sum = V(0, 0, 0);
  let n = 0;
  for (let k = -ROUND_LOOKS; k <= ROUND_LOOKS; k++) {
    const g = rig(id, clamp01(p + (k * TURN) / ROUND_LOOKS)).grips[side];
    if (g && poseOf(id, fromGripPoint(g, { side }), side) === "screwCrank") {
      sum.add(V(...g.position));
      n++;
    }
  }
  return sum.divideScalar(Math.max(1, n));
}
const ROUND_LOOKS = 14;
/** About what a few turns of a screw take of a stop. */
const TURN = 0.032;

/** How far a hand with only its fingertips on something is rolled in from the thumb being up, degrees. */
const THUMB_IN = 40;
/** Looks either way for what the hand is about to do. */
const SOON = 14;
/** The turn of a sleeve in the fingers, degrees. */
function screwing(grip: GripPoint, body: Quaternion): number {
  const { x, y } = Y.clone().applyQuaternion(new Quaternion(...grip.orientation)).applyQuaternion(body.clone().invert());
  return clamp((Math.atan2(-x, Math.abs(y) + 0.2) * 180) / Math.PI, -35, 35);
}

/** The forearm's roll halfway through a twist of an ice screw by its hanger, and how far off that the rig has it, degrees. */
const STARTS = 25;
function rolled(grip: GripPoint, body: Quaternion): number {
  const { x, y } = Y.clone().applyQuaternion(new Quaternion(...grip.orientation)).applyQuaternion(body.clone().invert());
  return (Math.atan2(-x, y) * 180) / Math.PI;
}

/** How far the fingers open to roll back round the hanger, and 0..1: how much of that here. */
const LETS_ROLL = 0.45;
function rollingBack(rig: SampleRig, id: StopId, side: Side, p: number, body: Quaternion): number {
  const [a, b] = [p - 0.003, p + 0.003].map((q) => rig(id, clamp01(q)).grips[side]);
  return a?.phase === "start" && b?.phase === "start" ? ease(rolled(b, body) - rolled(a, body), 2, 14) : 0;
}

/** 0..1: how far the fist opens for rope to run through it: as the hand goes back up for more. */
function slipping(rig: SampleRig, id: StopId, side: Side, p: number): number {
  const y = [p - 0.004, p + 0.004].map((q) => rig(id, clamp01(q)).grips[side]?.position[1]);
  return y[0] === undefined || y[1] === undefined ? 0 : 0.8 * ease(y[1] - y[0], 0.002, 0.02);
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

/** How far every stop is, from the one the climber is at. `reached`: what the
 *  scene knows of the others; the way alone does not tell, as the eye sinks a
 *  little again after some of them, and does not move at one on the ridge. */
export function progressAt(j: Moment["journey"], stop: StopId | null, stopProgress: number, reached: Partial<Record<StopId, number>> = {}): Moment["progress"] {
  const s = routeAt(j);
  return (id, at) => (id === stop ? stopProgress : (reached[id] ?? (s > at - 3e-7 ? 1 : 0)));
}

/** The hand at the gear, with how much of the way there it is. */
function atGear(m: Moment, plan: HandsPlan, s: number, now: Now): { grip: Gripped; share: number; leaves: boolean; drops: boolean; alone: boolean } | null {
  const { side } = now;
  const stop = stopNear(plan, s);
  if (!stop) return null;
  const spans = spansOf(m.rig, stop.id)?.[side];
  if (!spans?.length) return null;
  const p = clamp01(m.progress(stop.id, stop.at));
  const [far, near] = ONE_HAND.has(stop.id) ? ALONE : TO_GEAR[side];
  // Before, during and after, by the way and by the stop.
  const before = p <= 0 ? ease(stop.at - s, far, near) : 1;
  const after = p >= 1 ? ease(s - stop.free, far, near) : 1;
  const [first, last] = [spans[0][0], spans[spans.length - 1][1]];
  // At a belay they stay on the rope until the card has been read.
  const [early, late] = [first < EDGE, last > 1 - EDGE || stop.free > stop.at];
  const held = spans.find(([a, b]) => p >= a && p <= b);
  const next = spans.find(([a]) => a > p), done = spans.findLast(([, b]) => b < p);
  let from = p, share = 0, leaves = p >= 1;
  if (held) share = 1;
  else if (!done && early) [from, share] = [first, 1];
  else if (!next && late) [from, share] = [last, 1];
  else if (done && next && next[0] - done[1] < STRAIGHT_ON) {
    // Straight on to the next thing it holds.
    const [g, h] = [gripAt(m.rig, plan, stop.id, side, done[1], now), gripAt(m.rig, plan, stop.id, side, next[0], now)];
    if (!g || !h) return null;
    const u = ease(p, done[1], next[0]);
    return { grip: { position: g.position.lerp(h.position, u), quaternion: g.quaternion.slerp(h.quaternion, u), pose: blendPoses(g.pose, h.pose, u), free: g.free + (h.free - g.free) * u, tucked: g.tucked + (h.tucked - g.tucked) * u, round: { swing: g.round.swing + (h.round.swing - g.round.swing) * u, flex: g.round.flex + (h.round.flex - g.round.flex) * u }, tips: { by: g.tips.by + (h.tips.by - g.tips.by) * u, roll: g.tips.roll + (h.tips.roll - g.tips.roll) * u } }, share: 1, leaves: false, drops: false, alone: false };
  } else {
    // Out of the picture in between, and there for a while.
    const over = Math.min(HAND_OVER[side] * (QUICKER[stop.id] ?? 1), done && next ? 0.42 * (next[0] - done[1]) : 1);
    const falls = over * (DROPS.has(stop.id) ? FALLS : 1);
    if (next && p > next[0] - over) [from, share] = [next[0], ease(p, next[0] - over, next[0])];
    else if (done && p < done[1] + falls) [from, share, leaves] = [done[1], ease(p, done[1] + falls, done[1]), true];
  }
  const grip = gripAt(m.rig, plan, stop.id, side, from, now);
  // Reading a card at a belay, the hands go down the rope, out of its way.
  if (grip && p >= 1) grip.position.add(DOWN_THE_ROPE.clone().setX(Math.sign(now.j.turn) * DOWN_THE_ROPE.x).applyQuaternion(now.body).multiplyScalar(ease(Math.abs(now.j.turn), 0, 0.12)));
  return grip && share > 0 ? { grip, share: share * before * after * easeInOut(m.ready?.(stop.id) ?? 1), leaves, drops: DROPS.has(stop.id) && p < 1 && leaves, alone: ONE_HAND.has(stop.id) } : null;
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
      const back = gear.drops ? 0 : Math.min(gear.alone ? CLOSE_BY : BY_THE_BODY, 0.06 + 0.45 * h.position.distanceTo(gear.grip.position), Math.max(0.04, ahead - 0.1));
      const out = towards.multiplyScalar(back * Math.sin(Math.PI * u));
      h = {
        ...h,
        position: h.position.clone().lerp(gear.grip.position, u).add(out),
        quaternion: h.quaternion.clone().slerp(gear.grip.quaternion, u),
        // Shaped to it on the way there; on the way back it lets go first, and hangs loose.
        pose: gear.drops ? blendPoses(h.pose, gear.grip.pose, ease(u, 0, 0.7) * (1 - DROPS_OPEN * ease(1 - u, 0, 0.15))) : gear.leaves ? blendPoses(h.pose, gear.grip.pose, ease(u, 0.85, 1)) : blendPoses(blendPoses(h.pose, getPose("reach"), 0.7 * ease(u, 0, 0.4)), gear.grip.pose, ease(u, 0.8, 1)),
        loose: h.loose * (1 - u),
        yields: u,
        free: u * gear.grip.free,
        tucked: u * gear.grip.tucked,
        tips: { ...gear.grip.tips, by: u * gear.grip.tips.by },
        round: { swing: u * gear.grip.round.swing, flex: u * gear.grip.round.flex },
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
export function armFor(h: Pick<Held, "position" | "quaternion" | "pose" | "loose"> & Partial<Pick<Held, "yields" | "free" | "tips" | "round" | "raise" | "tucked">>, side: Side, view: Quaternion, body: Quaternion): HandPlacement {
  const frame = body.clone().slerp(view, h.loose);
  const back = frame.clone().invert();
  const position = h.position.clone().applyQuaternion(back);
  const tips = h.tips && { ...h.tips, at: h.tips.at?.clone().applyQuaternion(back) };
  const pole = JOURNEY_ARM.pole.clone().lerp(ELBOW_UP, h.raise ?? 0).lerp(ELBOW_IN, h.tucked ?? 0);
  const p = placeHand({ position, quaternion: back.clone().multiply(h.quaternion) }, h.pose, side, { ...JOURNEY_ARM, pole, shoulder: JOURNEY_ARM.shoulder.clone().setZ(JOURNEY_ARM.shoulder.z + SHOULDER_BACK * (h.tucked ?? 0)), lean: JOURNEY_ARM.lean + 0.15 * (h.yields ?? 0), yields: h.yields ?? 0, natural: { lift: LIFTED * (0.2 + 0.8 * (h.yields ?? 0)) * (1 - (side === "left" ? 0.3 : 0) * (h.tucked ?? 0)), firm: 1 + 6 * (h.raise ?? 0), free: h.free ?? 0, tips, round: h.round } });
  for (const q of [p.wrist, p.arm.wrist, p.arm.elbow, p.arm.shoulder, p.body]) q.applyQuaternion(frame);
  for (const q of [p.hand, p.forearm]) q.premultiply(frame);
  return p;
}
