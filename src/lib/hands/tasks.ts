/**
 * What two hands do at the belays, on the glacier and with each piece of
 * gear: pure functions of progress 0..1, in rig space (metres, the eye at the
 * origin looking down -Z, +Y up). Each frame also says where the rope and the
 * things in the hands are, so whoever draws them stays in step.
 *
 * Single pieces are placed by the gear library's own timelines through
 * fromGripPoint; the versions here are for the dev preview and as a fallback.
 */

import { Quaternion, Vector3 } from "three";
import { handFacing } from "./grips";
import type { HandInput } from "./ik";
import { type PoseName, blendPoses, easeInOut, getPose } from "./poses";
import type { Side } from "./skeleton";
import type { RigidPose } from "./tool";

/** A thing in the scene the hands act on. */
export type Thing =
  | ({ kind: "model"; model: ModelName; open?: number; /** Gate of a locker, 0 shut to 1 open (`open` is its sleeve). */ gate?: number } & RigidPose)
  | { kind: "rope"; points: Vector3[]; radius: number; cord?: boolean };
export type ModelName = "nut" | "cam" | "tricam" | "hex" | "screw" | "carabiner" | "locker" | "pulley" | "block" | "axe" | "pole";

export interface TaskFrame {
  left: HandInput | null;
  right: HandInput | null;
  things: Thing[];
}
export interface HandTask {
  label: string;
  /** Seconds for one pass at a natural pace. */
  duration: number;
  sample(t: number): TaskFrame;
}

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const DEG = Math.PI / 180;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const ease = (t: number, a: number, b: number) => easeInOut(span(t, a, b));
const turn = (x: number, y: number, z: number, deg: number) => new Quaternion().setFromAxisAngle(V(x, y, z).normalize(), deg * DEG);
const plain = new Quaternion();
const model = (name: ModelName, position: Vector3, quaternion = plain, open = 0): Thing => ({ kind: "model", model: name, position, quaternion: quaternion.clone(), open });

/** Where close work happens: chest height, at arm's length, a little right. */
export const WORK_SPOT = V(0.03, -0.09, -0.47);

/** Round something upright: thumb side up, fingers reaching for the rock. */
const upright = (side: Side, up = 25, inward = 0) => {
  const s = side === "right" ? -1 : 1;
  return handFacing(V(s * Math.cos(inward * DEG), 0, -Math.sin(inward * DEG)), V(0, Math.sin(up * DEG), -Math.cos(up * DEG)));
};
/** Pads together, fingertips pointing across the body and a little in. */
const across = (side: Side, up = 62, turnIn = 35) => {
  const s = side === "right" ? -1 : 1;
  return handFacing(V(s * Math.cos(turnIn * DEG), 0, -Math.sin(turnIn * DEG)), V(-s * 0.18, Math.sin(up * DEG), -Math.cos(up * DEG)));
};

interface Key {
  at: number;
  p: Vector3;
  q: Quaternion;
  pose: PoseName;
}
/** Keyed hand, eased between keys. */
function hand(keys: readonly Key[], t: number): HandInput {
  let i = 1;
  while (i < keys.length - 1 && t > keys[i].at) i++;
  const [a, b] = [keys[Math.min(i - 1, keys.length - 1)], keys[Math.min(i, keys.length - 1)]];
  const u = a === b ? 1 : ease(t, a.at, b.at);
  return {
    target: { position: a.p.clone().lerp(b.p, u), quaternion: a.q.clone().slerp(b.q, u), pose: u < 0.5 ? a.pose : b.pose },
    pose: blendPoses(getPose(a.pose), getPose(b.pose), u),
  };
}
const key = (at: number, p: Vector3, q: Quaternion, pose: PoseName): Key => ({ at, p, q, pose });
const add = (p: Vector3, x: number, y: number, z: number) => p.clone().add(V(x, y, z));

/** Rope hanging in a shallow curve between points. */
function hang(points: readonly Vector3[], per = 10): Vector3[] {
  const out: Vector3[] = [];
  const at = (i: number) => points[Math.max(0, Math.min(points.length - 1, i))];
  for (let i = 0; i < points.length - 1; i++)
    for (let k = 0; k < per; k++) {
      const t = k / per;
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      const f = (x: "x" | "y" | "z") =>
        0.5 * (2 * b[x] + (c[x] - a[x]) * t + (2 * a[x] - 5 * b[x] + 4 * c[x] - d[x]) * t * t + (3 * b[x] - a[x] - 3 * c[x] + d[x]) * t ** 3);
      out.push(V(f("x"), f("y"), f("z")));
    }
  out.push(points[points.length - 1].clone());
  return out;
}
const ROPE = 0.0048;
const S = WORK_SPOT;

/* ---------- pieces ---------- */

function nut(t: number): TaskFrame {
  const q = turn(1, 0, 0, -26);
  // The hand's grip is on the wire, a little under the head.
  const at = S.clone().add(V(0, 0.05 * (1 - ease(t, 0.35, 0.65)) - 0.004 * ease(t, 0.76, 0.82), 0.06 * (1 - ease(t, 0.1, 0.35))));
  const wire = (d: number) => V(0, -d, 0).applyQuaternion(q).add(at);
  const u = upright("right", 32, 10);
  return {
    left: null,
    right: hand([key(0, wire(0.05), u, "nutPinch"), key(0.66, wire(0.05), u, "nutPinch"), key(0.76, wire(0.115), upright("right", 22, 0), "slingTug"), key(1, wire(0.115), upright("right", 22, 0), "slingTug")], t),
    things: [model("nut", at, q)],
  };
}

/** Fingers up a stem that leans in to the rock, palm behind it. */
const syringe = (stem: Quaternion) => stem.clone().multiply(turn(1, 0, 0, 18));

function cam(t: number): TaskFrame {
  const q = turn(1, 0, 0, -32);
  const squeeze = ease(t, 0.12, 0.3) * (1 - ease(t, 0.6, 0.78));
  const at = add(S, 0, 0.03, 0.09 * (1 - ease(t, 0.3, 0.6)));
  const trigger = V(0, -0.058 - 0.011 * squeeze, 0).applyQuaternion(q).add(at);
  const right = hand([key(0, trigger, syringe(q), "camLoose"), key(0.12, trigger, syringe(q), "camLoose"), key(0.3, trigger, syringe(q), "camTrigger"), key(0.6, trigger, syringe(q), "camTrigger"), key(0.78, trigger, syringe(q), "camLoose"), key(1, trigger, syringe(q), "camLoose")], t);
  right.target!.position.copy(trigger);
  return { left: null, right, things: [model("cam", at, q, squeeze)] };
}

const passive = (name: "tricam" | "hex") => (t: number): TaskFrame => {
  const at = S.clone().add(V(0, 0.02 * (1 - ease(t, 0.35, 0.55)) - 0.006 * ease(t, 0.78, 0.84), 0.07 * (1 - ease(t, 0.1, 0.35))));
  const lean = turn(1, 0, 0, -30 + 14 * ease(t, 0.6, 0.75));
  const sling = (d: number) => V(0, -d, 0).applyQuaternion(lean).add(at);
  return {
    left: null,
    right: hand([key(0, sling(0.045), upright("right", 34, 12), "slingPinch"), key(0.58, sling(0.045), upright("right", 34, 12), "slingPinch"), key(0.74, sling(0.13), upright("right", 16, 0), "slingTug"), key(1, sling(0.135), upright("right", 16, 0), "slingTug")], t),
    things: [model(name, at, lean)],
  };
};

const SCREW_LENGTH = 0.13;
const CRANK = 0.036;
function screw(t: number): TaskFrame {
  const start = span(t, 0.08, 0.32);
  const drive = span(t, 0.44, 0.94);
  const depth = 0.012 * start + 0.108 * drive;
  // By palm: three pushes of a third of a turn, the hand coming back between.
  const push = start * 3;
  const stroke = push % 1;
  const wind = start >= 1 || start <= 0 ? 0 : stroke < 0.7 ? stroke / 0.7 : 1 - (stroke - 0.7) / 0.3;
  const open = ease(t, 0.34, 0.42);
  const spin = -(Math.floor(push) * 110 + 110 * Math.min(1, stroke / 0.7)) * DEG * (start < 1 ? 1 : 0) - (start >= 1 ? 330 * DEG : 0) - drive * Math.PI * 2 * 5;
  const head = add(S, 0, 0, SCREW_LENGTH - depth - 0.02);
  const q = new Quaternion().setFromAxisAngle(V(0, 0, 1), spin);
  const palm = handFacing(V(0, 0.25, -1), V(-0.5, 0.85, 0.1));
  const palmTurn = turn(0, 0, 1, 40 - 80 * wind).multiply(palm);
  const knob = V(CRANK, 0, 0.034).applyQuaternion(q).add(head);
  // From the right and below, so the screw stays in sight past the hand.
  const crank = handFacing(V(-0.55, 0.35, -0.75), V(-0.6, 0.62, -0.25));
  const right = t < 0.32 ? hand([key(0, add(head, 0, 0, 0.012), palmTurn, "screwPalm")], t) : hand([key(0.32, add(head, 0, 0, 0.012), palmTurn, "screwPalm"), key(0.42, knob, crank, "screwCrank"), key(0.43, knob, crank, "screwCrank")], t);
  if (t > 0.42) right.target!.position.copy(knob);
  return { left: null, right, things: [model("screw", head, q, open)] };
}

/* ---------- carabiners ---------- */

function clip(t: number): TaskFrame {
  const at = add(S, -0.02, 0.09, 0);
  // Up from the harness, across to the gate, through it, and let go.
  const path = [V(0.13, -0.24, 0.12), V(0.06, -0.03, 0.03), V(0.03, -0.022, 0.012), V(0.0, -0.026, 0.008), V(0.002, -0.034, 0.004)];
  const stops = [0, 0.45, 0.58, 0.72, 0.8];
  const i = Math.max(1, stops.findIndex((s) => t <= s) < 0 ? 4 : stops.findIndex((s) => t <= s));
  const p = path[i - 1].clone().lerp(path[i], ease(t, stops[i - 1], stops[i])).add(at);
  const q = handFacing(V(-1, 0, -0.35), V(0.05, 1, -0.35));
  const open = ease(t, 0.52, 0.62) * (1 - ease(t, 0.7, 0.76));
  const off = add(at, 0.1, -0.1, 0.08);
  const right = hand([key(0.8, add(p, 0.006, -0.002, 0.012), q, "ropeClip"), key(1, off, q, "reach")], t);
  if (t <= 0.8) right.target!.position.copy(add(p, 0.006, -0.002, 0.012));
  return {
    left: null,
    right,
    things: [model("carabiner", at, plain, open), { kind: "rope", radius: ROPE, points: hang([V(p.x - 0.03, -0.75, p.z - 0.1), V(p.x - 0.008, p.y - 0.12, p.z - 0.035), p, V(p.x + 0.02, p.y - 0.1, p.z + 0.06), V(0.05, -0.75, -0.16)]) }],
  };
}

function gate(t: number): TaskFrame {
  const at = add(S, 0, 0.02, 0.04);
  const open = ease(t, 0.25, 0.45) * (1 - ease(t, 0.65, 0.85));
  const q = turn(0, 1, 0, -18);
  const hold = handFacing(V(-0.75, 0.1, -0.65), V(-0.35, 0.9, -0.35));
  return { left: null, right: hand([key(0, add(at, 0.004, -0.004, 0.004), hold, "gatePress")], t), things: [model("carabiner", at, q, open)] };
}

function locker(t: number): TaskFrame {
  const at = add(S, -0.01, 0.02, 0.05);
  const turns = 3;
  const k = (t * turns) % 1;
  // Finger and thumb roll the sleeve, then slip back for another go.
  const roll = k < 0.62 ? easeInOut(k / 0.62) : 1 - easeInOut((k - 0.62) / 0.38);
  const sleeve = add(at, 0.0205, 0.004, 0);
  const q = turn(0, 1, 0, 26 - 52 * roll).multiply(handFacing(V(-0.55, 0.1, -0.85), V(-0.25, 1, -0.3)));
  const right: HandInput = { target: { position: add(sleeve, 0.001, 0, 0.002), quaternion: q, pose: "sleeveTwist" }, pose: blendPoses(getPose("sleeveTwist"), getPose("sleeveTwistEnd"), roll) };
  const left = hand([key(0, add(at, -0.021, 0.004, 0), across("left", 50, 40), "slingPinch")], t);
  return { left, right, things: [model("locker", at, plain, t)] };
}

/* ---------- slings, knots, hitches ---------- */

function thread(t: number): TaskFrame {
  const b = add(S, 0, 0.06, -0.05);
  const r = 0.075;
  // One end goes in behind on the right and is drawn out on the left.
  const feed = ease(t, 0.05, 0.45);
  const draw = ease(t, 0.55, 0.9);
  const push = add(b, r + 0.075 - 0.05 * feed, -0.005, 0.03 - 0.045 * feed);
  const catchAt = add(b, -r - 0.03 - 0.06 * draw, -0.012 - 0.05 * draw, 0.015 + 0.07 * draw);
  const inQ = handFacing(V(-0.35, 0.1, -0.95), V(-0.85, 0.35, -0.45));
  const outQ = handFacing(V(0.45, 0, -0.9), V(0.62, 0.55, -0.3));
  const right = hand([key(0, add(b, r + 0.1, -0.03, 0.06), inQ, "slingThread"), key(0.05, push, inQ, "slingThread"), key(0.45, push, inQ, "slingThread"), key(0.62, push, inQ, "slingThread"), key(0.9, add(b, r + 0.05, -0.09, 0.09), upright("right", 30, 20), "slingPinch")], t);
  if (t > 0.05 && t < 0.62) right.target!.position.copy(push);
  const left = hand([key(0, add(b, -r - 0.07, -0.06, 0.06), outQ, "reach"), key(0.5, catchAt, outQ, "slingPinch"), key(1, catchAt, outQ, "slingPinch")], t);
  if (t > 0.5) left.target!.position.copy(catchAt);
  const tail = right.target!.position;
  const lead = t < 0.5 ? add(b, r * (1 - 2 * feed), -0.004, -0.055) : catchAt;
  const back = [add(b, r * 0.9, -0.004, -0.045), add(b, 0, -0.004, -0.07), add(b, -r * 0.9, -0.004, -0.045)];
  const pts = feed < 1 ? [add(tail, 0.03, -0.18, 0.06), add(tail, 0.008, -0.03, 0.01), tail.clone(), add(b, r * 0.9, -0.004, -0.04), lead] : [add(tail, 0.02, -0.18, 0.05), add(tail, 0.004, -0.03, 0.006), tail.clone(), ...back, lead.clone(), add(lead, -0.01, -0.09, 0.03)];
  return { left, right, things: [model("block", b), { kind: "rope", radius: 0.0036, cord: true, points: hang(pts) }] };
}

function knot(t: number): TaskFrame {
  const at = add(S, -0.02, 0.0, 0.06);
  const pull = ease(t, 0.15, 0.5) - 0.5 * ease(t, 0.5, 0.65) + 0.5 * ease(t, 0.65, 0.95);
  const w = 0.05 + 0.028 * pull;
  const tight = 1 - 0.34 * pull;
  const l = add(at, -w, -0.012, 0.004);
  const r = add(at, w, 0.014, 0.004);
  // A figure of eight lying in the plane facing the eye.
  const eight: Vector3[] = [];
  for (let i = 0; i <= 40; i++) {
    const a = Math.PI * (0.5 + (i / 40) * 3);
    eight.push(add(at, 0.027 * tight * Math.sin(a) * 1.05, 0.02 * tight * Math.sin(2 * a) * 0.9, 0.006 * Math.cos(1.5 * a)));
  }
  return {
    left: hand([key(0, l, across("left", 55, 38), "knotPinch")], t),
    right: hand([key(0, r, across("right", 55, 38), "knotPinch")], t),
    things: [{ kind: "rope", radius: ROPE, points: hang([add(l, -0.05, -0.2, 0.06), add(l, -0.012, -0.03, 0.008), l, ...eight, r, add(r, 0.014, -0.04, 0.01), add(r, 0.05, -0.22, 0.06)], 4) }],
  };
}

/* Munter hitch, tied one-handed on a hanging HMS (narrow end up, spine left,
 * gate right). Rope points are relative to the carabiner, +Z towards the eye.
 * Same lay as the gear library: brake strand on the spine side, two turns over
 * the bar in opposite directions, and a ring round the strand that takes the pull. */
const BAR_Y = -0.053;
const BAR_HALF = 0.0056;
const TAIL = { brake: V(-0.17, -0.5, 0.12), load: V(0.17, -0.55, -0.02) };
/** Where a turn sits on the bar, for each strand. */
const SEAT = { brake: V(-0.0115, BAR_Y, 0), load: V(0.0075, BAR_Y, 0) };
type Strand = keyof typeof SEAT;

/** A point on a hanging strand, `d` metres below the bar. */
const onStrand = (s: Strand, d: number) => {
  const from = add(SEAT[s], 0, 0, BAR_HALF + ROPE);
  return from.lerp(TAIL[s], d / from.distanceTo(TAIL[s]));
};

/** Control points of the hitch from the brake tail to the load tail. */
function munterLay(ringed: Strand, load = SEAT.load, slack = 0): Vector3[] {
  const b = BAR_HALF + ROPE + 0.0004 + slack;
  const w = 2 * ROPE + 0.0006 + slack;
  const seat = { brake: SEAT.brake, load };
  const other: Strand = ringed === "brake" ? "load" : "brake";
  const out = ringed === "brake" ? -1 : 1;
  const r = seat[ringed], o = seat[other];
  const pts = [
    TAIL[ringed].clone(),
    onStrand(ringed, 0.2).add(add(r, 0, 0, 0).sub(SEAT[ringed]).multiplyScalar(0.3)),
    add(r, 0, -b - 1.6 * w, b),
    add(r, 0, 0, b),
    add(r, 0, b, 0),
    add(r, out * 0.1 * w, 0, -b),
    // Out round the side and across the front of the strand it came up,
    add(r, out * 0.75 * w, -b * 0.95, -b * 0.55),
    add(r, out * w, -b - 0.45 * w, b * 0.5),
    add(r, 0, -b - 0.5 * w, b + w),
    // then in between the two strands and up behind the bar again.
    V((r.x + o.x) / 2, r.y - b - 0.45 * w, r.z + b * 0.6),
    V(r.x * 0.25 + o.x * 0.75, o.y - b * 0.95, o.z - b * 0.55),
    add(o, 0, 0, -b),
    add(o, 0, b, 0),
    add(o, 0, 0, b),
    add(o, 0, -b - 1.6 * w, b),
    onStrand(other, 0.2).add(add(o, 0, 0, 0).sub(SEAT[other]).multiplyScalar(0.3)),
    TAIL[other].clone(),
  ];
  return ringed === "brake" ? pts : pts.reverse();
}

/** How far down the back strand the hand takes it. */
const GRAB = 0.085;
/** One strand clipped: up the front, over the bar, down behind. */
function munterClipped(offset: Vector3): Vector3[] {
  const b = BAR_HALF + ROPE + 0.0004;
  const near = [onStrand("brake", 0.02), add(SEAT.brake, 0, 0, b), add(SEAT.brake, 0, b, 0), add(SEAT.brake, 0.002, 0, -b)].map((p) => p.add(offset));
  const back: Vector3[] = [];
  for (let i = 1; i <= 9; i++) back.push(add(SEAT.brake, 0.002 + 0.0022 * i, (-GRAB * i) / 7, -b).addScaledVector(offset, 1 - i / 14));
  return [TAIL.brake.clone(), onStrand("brake", 0.2).addScaledVector(offset, 0.3), ...near, ...back, add(SEAT.brake, 0.035, -0.24, -0.03), TAIL.load.clone()];
}
const HELD = 12; // The control point in the hand while the loop is made.
const mix = (a: readonly Vector3[], b: readonly Vector3[], u: number) => a.map((p, i) => p.clone().lerp(b[i], u));

/** When each part happens, as fractions of the whole: the gear library's own
 *  phases and pace (munterBelay), so the two can run off one progress. */
export const MUNTER_BEATS = {
  clip: [0, 0.103],
  reach: [0.103, 0.134],
  loop: [0.134, 0.258],
  turn: [0.258, 0.309],
  clipLoop: [0.309, 0.392],
  dress: [0.392, 0.443],
  lock: [0.443, 0.495],
  flip: [0.495, 0.577],
  flipBack: [0.577, 0.66],
  ready: [0.66, 0.742],
  takeIn: [0.742, 1],
} as const;
/** How far a hand travels rolling the hitch through, or taking in. */
const STROKE = 0.1;

/**
 * Clip a strand; take it again behind, palm up; flick up a loop and turn it;
 * clip the loop, dress it, lock. As tied it rings the load strand. To check
 * it, pull the brake strand and it rolls through, pull the load strand and it
 * rolls back, pull the brake strand again; then take in. The left hand is on
 * the brake strand throughout.
 */
function munter(t: number): TaskFrame {
  const B = MUNTER_BEATS;
  const beat = (n: keyof typeof B) => ease(t, B[n][0], B[n][1]);
  const at = add(S, -0.015, 0.09, 0.04);
  const world = (p: Vector3) => p.clone().add(at);

  // In through the gate, then down on to the bar.
  const outside = V(0.062, BAR_Y + 0.02, 0.012), inside = V(0.012, BAR_Y + 0.024, 0.002);
  const through = (seat: Vector3, u: number) => (u < 0.6 ? outside.clone().lerp(inside, u / 0.6) : inside.clone().lerp(seat, (u - 0.6) / 0.4));
  const clip = beat("clip"), into = beat("clipLoop"), dress = beat("dress"), lock = ease(t, 0.457, B.lock[1]);
  const wrap = ease(t, B.loop[0], B.turn[1]);
  const [over, back, again] = [beat("flip"), beat("flipBack"), beat("ready")];
  /** 0 the load strand is ringed, 1 the brake strand. */
  const flip = over * (1 - back) + again;

  /** The first strand on its way in, relative to its seat. */
  const incoming = through(SEAT.brake, clip).sub(SEAT.brake);
  const clipped = munterClipped(incoming);
  let line: Vector3[];
  if (t < B.clipLoop[0]) {
    line = mix(clipped, munterLay("load", outside, 0.006), wrap);
    // The hand carries its strand out from behind and up to the gate.
    const carry = Math.sin(Math.PI * wrap);
    for (let i = 9; i <= 14; i++) line[i].add(V(0.02, -0.02, 0.03).multiplyScalar(carry * (1 - Math.abs(i - HELD) / 5)));
  } else line = mix(munterLay("load", through(SEAT.load, into), 0.006 - 0.0055 * dress), munterLay("brake"), flip);

  const ajar = (u: number) => ease(u, 0.12, 0.35) * (1 - ease(u, 0.62, 0.85));
  const gate = Math.max(ajar(clip), ajar(into));

  // Taking in: the right hand pinches the brake strand below while the left
  // slides back up it; then the left hauls and the right feeds.
  const taking = span(t, B.takeIn[0], B.takeIn[1]) * 2;
  const k = taking >= 2 ? 1 : taking % 1;
  const mind = ease(k, 0, 0.15) * (1 - ease(k, 0.42, 0.57));
  const slide = ease(k, 0.17, 0.4), haul = ease(k, 0.6, 0.98);
  const running = (n: "flip" | "flipBack" | "ready") => Math.sin(Math.PI * span(t, B[n][0], B[n][1]));
  const HIGH = 0.11;
  const pulled = t < B.takeIn[0] ? flip : 1 - slide + haul;
  const left: HandInput = {
    target: { position: world(onStrand("brake", HIGH + STROKE * pulled).addScaledVector(incoming, 0.65)), quaternion: upright("left", 34, 12), pose: "ropeFist" },
    // Rope runs through it when the other strand is pulled; never let go.
    pose: blendPoses(getPose("ropeFist"), getPose("ropeLoose"), Math.max(Math.sin(Math.PI * slide), 0.6 * running("flipBack"))),
  };

  // Palm up under the strand behind; the palm comes round to face the climber
  // as the loop is made, and the fingers swing across to turn it.
  const under = handFacing(V(-0.1, 0.95, 0.15), V(-0.85, 0.15, -0.5));
  const looped = handFacing(V(-0.45, 0.1, 0.85), V(-0.6, 0.65, -0.35));
  const turned = handFacing(V(-0.45, 0.05, 0.85), V(-0.88, 0.25, -0.4));
  const feed = handFacing(V(-1, 0, -0.35), V(-0.1, 0.8, -0.5));
  const onLoad = upright("right", 34, 12);
  const sleeveQ = handFacing(V(-0.55, 0.1, -0.85), V(-0.25, 1, -0.3));
  const first = world(line[4]);
  const held = world(line[HELD]);
  const behind = world(clipped[HELD]);
  const seated = world(munterLay("load", SEAT.load, 0.006)[HELD]);
  const sleeve = add(at, 0.0205, 0.004 - 0.012 * lock, 0.002);
  const load = world(onStrand("load", HIGH));
  const right = hand(
    [
      key(B.clip[1], first, feed, "ropeClip"),
      key(B.reach[1], behind, under, "ropeClip"),
      key(B.loop[1], held, looped, "ropeClip"),
      key(B.turn[1], held, turned, "ropeClip"),
      key(B.clipLoop[1], seated, turned, "ropeClip"),
      key(0.412, load, onLoad, "ropeFist"),
      key(0.436, world(onStrand("load", HIGH + 0.02)), onLoad, "ropeFist"),
      key(0.457, sleeve, sleeveQ, "sleeveTwist"),
      key(B.lock[1], sleeve, sleeveQ, "sleeveTwist"),
      key(0.52, load, onLoad, "ropeFist"),
    ],
    t,
  );
  if (t <= B.clip[1]) right.target!.position.copy(first);
  else if (t < B.reach[1]) right.target!.position.add(V(0.05, 0, 0.03).multiplyScalar(Math.sin(Math.PI * beat("reach"))));
  else if (t < B.clipLoop[1]) right.target!.position.copy(held);
  if (t > 0.457 && t < B.lock[1]) {
    const u = span(t, 0.457, B.lock[1]);
    right.target!.position.copy(sleeve);
    right.target!.quaternion.premultiply(turn(0, 1, 0, -26 * Math.sin(Math.PI * u)));
    right.pose = blendPoses(getPose("sleeveTwist"), getPose("sleeveTwistEnd"), Math.sin(Math.PI * u));
  }
  if (t >= 0.52) {
    const drawn = t < B.takeIn[0] ? back * (1 - again) : slide * (1 - haul);
    right.target!.position
      .copy(world(onStrand("load", HIGH + STROKE * drawn)))
      .lerp(world(onStrand("brake", HIGH + STROKE + 0.1)), mind)
      .add(V(0.05, 0, 0.05).multiplyScalar(Math.sin(Math.PI * mind)));
    right.pose = blendPoses(getPose("ropeFist"), getPose("ropeLoose"), Math.max(Math.sin(Math.PI * mind), 0.6 * running("ready")));
  }
  return {
    left,
    right,
    things: [{ kind: "model", model: "locker", position: at, quaternion: turn(1, 0, 0, 180), open: lock, gate }, { kind: "rope", radius: ROPE, points: hang(line.map(world), 5) }],
  };
}

function pulley(t: number): TaskFrame {
  const at = add(S, -0.01, 0.03, 0.04);
  const open = ease(t, 0.08, 0.26) * (1 - ease(t, 0.72, 0.9));
  const lay = ease(t, 0.34, 0.6);
  const swing = turn(0, 0, 1, -95 * open);
  const edge = V(0.012, -0.03, 0.013).applyQuaternion(swing).add(at);
  const pushQ = handFacing(V(-0.6, -0.15, -0.8), V(-0.45, 0.75, -0.5));
  const ropeAt = add(at, 0.05 * (1 - lay), -0.013 - 0.1 * (1 - lay), 0.03 * (1 - lay) + 0.004);
  const ropeQ = across("right", 58, 40);
  const grab = (p: Vector3) => add(p, 0.03, -0.035, 0.012);
  const right = hand([key(0, add(at, 0.02, -0.035, 0.03), pushQ, "platePush"), key(0.08, edge, pushQ, "platePush"), key(0.24, edge, pushQ, "platePush"), key(0.34, grab(ropeAt), ropeQ, "ropeClip"), key(0.62, grab(ropeAt), ropeQ, "ropeClip"), key(0.72, edge, pushQ, "platePush"), key(1, edge, pushQ, "platePush")], t);
  if (t > 0.08 && t < 0.24) right.target!.position.copy(edge);
  if (t > 0.34 && t < 0.62) right.target!.position.copy(grab(ropeAt));
  return {
    left: hand([key(0, add(at, -0.012, -0.004, 0), across("left", 48, 46), "pulleyHold")], t),
    right,
    things: [model("pulley", at, plain, open), { kind: "rope", radius: 0.0044, points: hang([V(-0.09, -0.7, -0.3), add(ropeAt, -0.017, -0.05, 0), add(ropeAt, -0.012, 0, 0), add(ropeAt, 0, 0.0125, 0), add(ropeAt, 0.012, 0, 0), add(ropeAt, 0.026, -0.05, 0.006), V(0.12, -0.7, -0.26)]) }],
  };
}

/* ---------- rope ---------- */

/** Rope up from the harness for a clip: one long pull. */
function pullUp(t: number): TaskFrame {
  const up = ease(t, 0.15, 0.8);
  const p = V(0.12 - 0.05 * up, -0.34 + 0.34 * up, -0.34 - 0.1 * up);
  const pose = blendPoses(getPose("ropeLoose"), getPose("ropeFist"), ease(t, 0, 0.12));
  return {
    left: null,
    right: { target: { position: p, quaternion: upright("right", 38 + 14 * up, 18), pose: "ropeFist" }, pose },
    things: [{ kind: "rope", radius: ROPE, points: hang([V(0.03, -0.75, -0.14), V(0.06, -0.45 + 0.1 * up, -0.2), add(p, 0.004, -0.05, 0.02), p, add(p, -0.004, 0.045, 0), add(p, -0.05, 0.02 - 0.05 * (1 - up), -0.02), V(-0.02, -0.75, -0.3)]) }],
  };
}

/** Taking in hand over hand: one hand hauls while the other slides up. */
function takeIn(t: number): TaskFrame {
  const cycles = 2;
  const top = V(0.02, 0.02, -0.5);
  const bottom = V(0.02, -0.25, -0.36);
  const at = (phase: number) => {
    const k = ((t * cycles + phase) % 1 + 1) % 1;
    const down = k < 0.55 ? easeInOut(k / 0.55) : 1 - easeInOut((k - 0.55) / 0.45);
    const grip = k < 0.55 ? 1 : 1 - Math.sin(Math.PI * span(k, 0.55, 1));
    return { down, grip };
  };
  const place = (side: Side, phase: number): HandInput => {
    const { down, grip } = at(phase);
    const p = top.clone().lerp(bottom, down);
    p.x += side === "right" ? 0.004 : -0.004;
    p.z += 0.045 * (1 - grip); // clear of the other hand on the way back up
    p.x += (side === "right" ? 0.1 : -0.1) * (1 - grip);
    return { target: { position: p, quaternion: upright(side, 34, 14), pose: "ropeFist" }, pose: blendPoses(getPose("ropeLoose"), getPose("ropeFist"), grip) };
  };
  return { left: place("left", 0.5), right: place("right", 0), things: [{ kind: "rope", radius: ROPE, points: [V(0.02, 0.6, -0.76), top, bottom, V(0.02, -0.7, -0.14)].flatMap((p, i, a) => (i < a.length - 1 ? [0, 0.25, 0.5, 0.75].map((k) => p.clone().lerp(a[i + 1], k)) : [p])) }] };
}

/* ---------- walking ---------- */

/** One stride with an axe in the right hand and a pole in the left. */
function walk(t: number): TaskFrame {
  // Plant, let the body pass it, lift and swing it forward again.
  const swing = (phase: number) => {
    const k = ((t + phase) % 1 + 1) % 1;
    const planted = k < 0.6;
    const u = planted ? k / 0.6 : 1 - easeInOut((k - 0.6) / 0.4);
    const lift = planted ? 0 : Math.sin(Math.PI * ((k - 0.6) / 0.4));
    return { z: -0.6 + 0.17 * u, lift: 0.05 * lift, tip: -16 + 24 * u };
  };
  const a = swing(0);
  const b = swing(0.5);
  const axeAt = V(0.25, -0.2 + a.lift, a.z);
  const axeQ = turn(1, 0, 0, a.tip);
  const poleAt = V(-0.29, -0.2 + b.lift, b.z);
  const poleQ = turn(1, 0, 0, b.tip);
  // Over the head of the axe: palm down on the adze, fingers round the pick side.
  const over = axeQ.clone().multiply(handFacing(V(-0.25, -0.95, -0.1), V(-0.45, -0.15, -0.88)));
  return {
    left: { target: { position: poleAt, quaternion: poleQ.clone().multiply(upright("left", 20, 6)), pose: "poleGrip" } },
    right: { target: { position: axeAt, quaternion: over, pose: "axeHead" } },
    things: [model("axe", axeAt, axeQ), model("pole", poleAt, poleQ)],
  };
}

export const TASKS = {
  nut: { label: "Place a nut", duration: 5, sample: nut },
  cam: { label: "Place a cam", duration: 5, sample: cam },
  tricam: { label: "Place a tricam", duration: 5, sample: passive("tricam") },
  hex: { label: "Place a hex", duration: 5, sample: passive("hex") },
  screw: { label: "Place an ice screw", duration: 9, sample: screw },
  gate: { label: "Press a gate", duration: 3, sample: gate },
  clip: { label: "Clip the rope", duration: 4, sample: clip },
  locker: { label: "Screw a locker closed", duration: 4, sample: locker },
  thread: { label: "Thread a sling behind a block", duration: 5, sample: thread },
  knot: { label: "Dress a figure-eight", duration: 4, sample: knot },
  munter: { label: "Munter hitch, one-handed, checked and taking in", duration: 19.4, sample: munter },
  pulley: { label: "Open a small pulley, lay the rope in", duration: 6, sample: pulley },
  pullUp: { label: "Pull rope up to clip", duration: 3, sample: pullUp },
  takeIn: { label: "Take in hand over hand", duration: 4, sample: takeIn },
  walk: { label: "Walk with axe and pole", duration: 2.4, sample: walk },
} as const satisfies Record<string, HandTask>;
export type TaskName = keyof typeof TASKS;
export const TASK_NAMES = Object.keys(TASKS) as TaskName[];
