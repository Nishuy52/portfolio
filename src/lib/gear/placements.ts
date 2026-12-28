/**
 * Placement timelines: pure functions of progress 0..1, so scrubbing back
 * gives exactly the frames that scrubbing forward did. No clocks, no GSAP.
 *
 * All poses are in the PLACEMENT FRAME of types.ts: origin at the placement
 * on the face, +Z out of the rock towards the climber, +Y up, gravity −Y.
 * The two that act on a draw say so and use the draw's or carabiner's frame.
 *
 * Every timeline exports its phase spans (share of progress), and returns
 * where each hand grips. A missing hand is free.
 */

import { camDims, camLobeAngleForWidth, camLobeAngleToEnter, camPose, type CamFit, type CamSize } from "./cam";
import { carabinerPoints, carabinerSeat, gateOpenForStrand } from "./carabiner";
import { ALPINE_SPANS, ROPE_RADIUS, alpineDraw, type DrawLayout } from "./draw";
import { ICE_SCREW, iceScrewDrive, iceScrewPoints, type IceScrewDrive, type IceScrewSize } from "./iceScrew";
import {
  DEG,
  easeInOut,
  easeOut,
  lerp,
  quatAxisAngle,
  quatMul,
  quatRotate,
  smoothstep,
  spans,
  vAdd,
  vLerp,
  vScale,
} from "./math";
import { grip, timelineFrame } from "./timeline";
import { nutPoints, nutSeatOffset, type NutSize } from "./nut";
import type { PlacementFrame, Pose, Quat, Vec3 } from "./types";

const place = (pose: Pose, p: Vec3): Vec3 => vAdd(pose.position, quatRotate(pose.orientation, p));
const X: Vec3 = [1, 0, 0];
const Z: Vec3 = [0, 0, 1];

// ---- Nut ---------------------------------------------------------------------

export type NutPhase = "approach" | "insert" | "slide" | "set" | "release";
export const NUT_PHASES = spans<NutPhase>([["approach", 2], ["insert", 2], ["slide", 3], ["set", 2], ["release", 1]]);

export interface NutPlacementOptions {
  /** Crack width at the placement origin, where the nut is to seat (default mid-range). */
  crackWidth?: number;
  /** How far above the seat it goes into the wider part of the crack. */
  slide?: number;
  /** Head centre behind the face. */
  depth?: number;
  standoff?: number;
}

export interface NutPlacementState extends Pose {
  /** 0 slack wire, 1 loaded by the set. */
  tension: number;
  seated: boolean;
}

/** How far the set tug beds the nut in. */
export const NUT_BITE = 0.0015;

export function nutPlacement(size: NutSize, progress: number, opts: NutPlacementOptions = {}): PlacementFrame<NutPhase, NutPlacementState> {
  const { crackWidth = (size.minWidth + size.maxWidth) / 2, slide = 0.045, depth = size.breadth / 2 + 0.003, standoff = 0.11 } = opts;
  return timelineFrame(NUT_PHASES, progress, (at) => {
    const seat = nutSeatOffset(size, crackWidth);
    const insert = easeInOut(at("insert"));
    const down = easeInOut(at("slide"));
    const set = at("set");
    // A sharp pull that beds it, then the load comes off.
    const bite = smoothstep(0.1, 0.45, set);
    const tension = Math.sin(Math.PI * smoothstep(0.05, 1, set));
    const y = seat + NUT_BITE * (1 - bite) + slide * (1 - down) + 0.03 * (1 - easeInOut(at("approach")));
    const z = lerp(lerp(standoff * 1.6, standoff, easeInOut(at("approach"))), -depth, insert);
    // Held with the wire angled out to the hand, straightening as it slides down.
    const lean = (lerp(38, 22, down) - 6 * bite) * DEG;
    const pose: Pose = { position: [0, y, z], orientation: quatAxisAngle(X, -lean) };
    const pts = nutPoints(size);
    const from = place(pose, pts.swageTop), to = place(pose, pts.clipPoint);
    const g = vLerp(from, to, smoothstep(0, 0.1, at("set")));
    return {
      state: { ...pose, tension, seated: bite >= 1 },
      right: at("release") >= 1 ? null : grip(g, [-1, 0, -0.3], [0, 1, 0], at("set") > 0 ? "grip" : "place-nut"),
    };
  });
}

// ---- Cam ---------------------------------------------------------------------

export type CamPhase = "approach" | "retract" | "insert" | "release" | "test" | "let-go";
export const CAM_PHASES = spans<CamPhase>([["approach", 2], ["retract", 1.5], ["insert", 2.5], ["release", 2], ["test", 1], ["let-go", 1]]);

export interface CamPlacementOptions {
  crackWidth: number;
  /** Axles behind the face. */
  depth?: number;
  /** Angle of the stem out from straight down, towards the climber. */
  stemTilt?: number;
  standoff?: number;
  /** Gap left each side of the head while it goes in. */
  clearance?: number;
}

export interface CamPlacementState extends Pose {
  /** The one parameter that drives the cam (see camPose). */
  lobeAngle: number;
  stemTilt: number;
  tension: number;
  fit: CamFit;
  contact: boolean;
}

export function camPlacement(size: CamSize, progress: number, opts: CamPlacementOptions): PlacementFrame<CamPhase, CamPlacementState> {
  const d = camDims(size);
  const { crackWidth, stemTilt = 35 * DEG, standoff = 0.16, clearance = 0.0008 } = opts;
  const { depth = (d.headWidth / 2) * Math.cos(stemTilt) + 0.3 * d.rMax * Math.sin(stemTilt) + 0.004 } = opts;
  return timelineFrame(CAM_PHASES, progress, (at) => {
    const fit = camLobeAngleForWidth(size, crackWidth);
    // Retract past the contact angle, just enough for the head to clear the walls.
    const enter = Math.max(fit.lobeAngle, camLobeAngleToEnter(size, crackWidth - 2 * clearance));
    const release = easeInOut(at("release"));
    const lobeAngle = lerp(enter * easeInOut(at("retract")), fit.lobeAngle, release);
    const z = lerp(lerp(standoff * 1.5, standoff, easeInOut(at("approach"))), -depth, easeInOut(at("insert")));
    const pose: Pose = { position: [0, 0.02 * (1 - easeInOut(at("approach"))), z], orientation: quatAxisAngle(X, -stemTilt) };
    const { triggerY } = camPose(size, lobeAngle);
    const letGo = at("let-go");
    const up: Vec3 = quatRotate(pose.orientation, [0, 1, 0]);
    // Fingers on the trigger while it is pulled, on the thumb loop for the test tug.
    const y = lerp(triggerY - 0.004, d.thumbY, smoothstep(0, 0.4, at("test")));
    const testing = at("test") > 0.2;
    return {
      state: {
        ...pose,
        lobeAngle,
        stemTilt,
        tension: Math.sin(Math.PI * smoothstep(0.35, 1, at("test"))),
        fit,
        contact: fit.contact && release >= 1,
      },
      right: letGo >= 1 ? null : grip(place(pose, [0, y, 0]), up, [-1, 0, 0], testing ? "grip" : "squeeze-trigger"),
    };
  });
}

// ---- Ice screw -----------------------------------------------------------------

export type IceScrewPhase = "approach" | "start" | "crank-open" | "drive" | "crank-fold" | "release";
export const ICE_SCREW_PHASES = spans<IceScrewPhase>([["approach", 1.5], ["start", 2], ["crank-open", 0.7], ["drive", 6], ["crank-fold", 0.8], ["release", 0.6]]);

/** Twists of the forearm, by the hanger, that get the teeth and the first threads biting before the crank is opened. */
const TWISTS = 3;
/** Where the hanger points as the hand lets go of it: degrees round from level, on the right. */
const LEAVES = -60;
/** How it stands as the teeth touch the ice, by the screw's length: it is straight down once the screw is in. */
const hangerAt = (s: IceScrewSize) => ((s.length / ICE_SCREW.pitch) * 360 - 90) % 360;
/** Turns made that way, half a turn a twist: the first goes on from how the screw came. */
export const iceScrewStartTurns = (s: IceScrewSize): number => (hangerAt(s) - LEAVES + 180 * (TWISTS - 1)) / 360;

export interface IceScrewPlacementOptions {
  /**
   * How far the hanger end sits below square to the ice (radians). 0 is
   * perpendicular; positive loads the threads. Left at 0 until reviewed.
   */
  tilt?: number;
  standoff?: number;
  /** Started in even twists, a turn each, and cranked at one speed but for the first and last few turns, where there is little time for it. */
  steady?: boolean;
}

/** From 0 to 1 at one speed, picked up and lost over this share of the way. */
const RAMP = 0.08;
function steadily(t: number): number {
  const x = Math.min(t, 1 - t), y = x < RAMP ? (x * x) / (2 * RAMP * (1 - RAMP)) : (x - RAMP / 2) / (1 - RAMP);
  return t < 0.5 ? y : 1 - y;
}

/** Thumb on one side of the hanger and fingers on the other, by the folded crank's knob: from the axis, and up from the ice, metres. */
const ON_HANGER = [0.022, 0.03] as const;
/** The share of each twist by hand in which the screw turns: then the hand lets go and rolls back for the next. */
const TWIST = 0.55;
/** The first twist is from the middle, half as far as the others and as quick: this share of one is left of it. */
const FIRST = 1 - TWIST / 2;
/** How far the forearm rolls to either side in a twist: the rest of the half turn is in the fingers. */
const ROLL = 50 * DEG;

export interface IceScrewPlacementState extends Pose {
  drive: IceScrewDrive;
  crankOpen: number;
  /** Rate of cutting, 0..1, for the ice chips. */
  chips: number;
}

export function iceScrewPlacement(size: IceScrewSize, progress: number, opts: IceScrewPlacementOptions = {}): PlacementFrame<IceScrewPhase, IceScrewPlacementState> {
  const { tilt = 0, steady = false, standoff = 0.08 } = opts;
  return timelineFrame(ICE_SCREW_PHASES, progress, (at) => {
    const startTurns = iceScrewStartTurns(size), startShare = (startTurns * ICE_SCREW.pitch) / size.length;
    // From twist to twist: into the first, and out of the last as soon as it is made.
    const along = 1 - FIRST + at("start") * (TWISTS - 1 + TWIST - (1 - FIRST));
    const twist = Math.min(TWISTS - 1, Math.floor(along)), of = along - twist, begins = twist ? 0 : 1 - FIRST;
    const by = smoothstep(begins, TWIST, of), first = startTurns - 0.5 * (TWISTS - 1);
    const begun = steady ? (twist ? first + 0.5 * (twist - 1 + by) : first * by) / startTurns : easeInOut(at("start")), turned = at("drive");
    const roll = !steady ? 0 : of < TWIST ? lerp(twist ? 1 : 0, -1, by) : lerp(-1, 1, smoothstep(TWIST, 1, of));
    const drive = iceScrewDrive(size, startShare * begun + (1 - startShare) * (steady ? steadily(turned) : smoothstep(0, 1, turned)));
    const crankOpen = easeInOut(at("crank-open")) * (1 - easeInOut(at("crank-fold")));
    const axis: Quat = quatAxisAngle(X, tilt);
    const out: Vec3 = quatRotate(axis, Z);
    const pose: Pose = {
      position: vScale(out, size.length - drive.depth + standoff * (1 - easeInOut(at("approach")))),
      orientation: quatMul(axis, quatAxisAngle(Z, drive.rotation)),
    };
    const { knobGrip } = iceScrewPoints(crankOpen);
    const reach = smoothstep(0, 0.8, at("crank-open"));
    const g = vLerp(place(pose, [0, -ON_HANGER[0], ON_HANGER[1]]), place(pose, knobGrip), reach);
    const cutting = (n: "start" | "drive") => 4 * at(n) * (1 - at(n));
    return {
      state: { ...pose, drive, crankOpen, chips: Math.max(cutting("start") * 0.4, cutting("drive")) },
      // The hand keeps facing the ice and circles with the knob; it does not turn with it.
      right: at("release") >= 1 ? null : grip(g, vScale(out, -1), quatRotate(quatAxisAngle(out, ROLL * roll), [0, 1, 0]), "grip"),
    };
  });
}

// ---- Alpine draw extension ---------------------------------------------------------

export type ExtendPhase = "gather" | "unclip" | "drop" | "extend" | "settle";
export const EXTEND_PHASES = spans<ExtendPhase>([["gather", 1.5], ["unclip", 2], ["drop", 1], ["extend", 4], ["settle", 1]]);

export interface ExtendState {
  /** Whole draw in the draw frame (origin where the top carabiner bears). */
  draw: DrawLayout;
  /** Bottom carabiner's gate. */
  gateOpen: number;
  extend: number;
}

const EXTEND_LIFT = 0.0465;
const EXTEND_LIFT_OVER = 0.034;
const EXTEND_ASIDE = 0.056;

/**
 * Extending an alpine draw: lift the bottom carabiner to make slack, slip two
 * of its three strands out of the gate, let them go, and pull it down to the
 * sling's full length. Draw frame.
 */
export function alpineExtension(progress: number): PlacementFrame<ExtendPhase, ExtendState> {
  return timelineFrame(EXTEND_PHASES, progress, (at) => {
    const gather = easeInOut(at("gather"));
    const out = easeInOut(at("unclip"));
    const drop = easeInOut(at("drop"));
    const extend = easeInOut(at("extend"));
    const { tripled, extended } = ALPINE_SPANS;
    // Lifting makes the slack that lets the spare bights drop below the gate's
    // tip as it opens. They pass under the tip, then up over the nose.
    const over = smoothstep(0.08, 0.3, out);
    const lift = lerp(EXTEND_LIFT, EXTEND_LIFT_OVER, over) * gather;
    const span = lerp(tripled - lift, extended, extend);
    // Out through the gate, then held aside until they have been drawn up past the carabiner.
    const aside = EXTEND_ASIDE * out * (1 - smoothstep(tripled + 0.014, tripled + 0.07, span));
    const draw = alpineDraw(0, { span, hooked: 1 - drop, sideways: aside });
    const gateOpen = smoothstep(0.05, 0.35, at("unclip")) * (1 - smoothstep(0, 0.6, at("drop")));
    const holding = at("settle") < 1;
    return {
      state: { draw, gateOpen, extend },
      right: holding ? grip(draw.bottom.position, [0, 0, -1], [0, 1, 0], "clip") : null,
      left: at("drop") < 1 && at("gather") >= 1 ? grip([draw.lowerRod[0] + aside, draw.lowerRod[1] - 0.07, 0], [-1, 0, 0], [0, 1, 0], "grip") : null,
    };
  });
}

// ---- Rope clip -----------------------------------------------------------------------

export type ClipPhase = "reach" | "lift" | "push" | "snap" | "release" | "take-in";
export const CLIP_PHASES = spans<ClipPhase>([["reach", 1], ["lift", 4], ["push", 2], ["snap", 0.6], ["release", 0.8], ["take-in", 2]]);

export interface ClipState {
  /** Centre of the rope strand where it crosses the carabiner's plane, carabiner frame. Pin the rope here until `clipped`. */
  strand: Vec3;
  gateOpen: number;
  clipped: boolean;
  /**
   * How much of the pulled-up slack is still out, 1 to 0. Rope length should
   * run from ropeLengthFor(route, CLIP_SLACK) at 1 to LEAD_SLACK at 0: the
   * belayer takes it back in once the rope is clipped.
   */
  slackOut: number;
}

/**
 * Clipping the rope into a hanging carabiner (rope-end carabiner frame: XY is
 * the carabiner's plane, +Z towards the climber). The strand runs along Z:
 * the belayer's side comes up behind the carabiner (−Z) and the climber's side
 * leaves in front (+Z), so the draw is not back-clipped.
 *
 * The gate angle is not animated: it is solved from where the strand is, so
 * the rope pushes the gate open and it snaps shut once the rope is past it.
 */
export function ropeClip(progress: number, opts: { from?: Vec3; radius?: number } = {}): PlacementFrame<ClipPhase, ClipState> {
  const { from = [0.09, -0.55, 0.1], radius = ROPE_RADIUS } = opts;
  const kind = "offset-d" as const;
  const { nose, rodRadius } = carabinerPoints(kind);
  const outside: Vec3 = [nose[0] + 0.028, nose[1] + 0.006, 0];
  // Through the gap between the opened gate and the nose.
  const gap: Vec3 = [nose[0] - (rodRadius + radius + 0.001), nose[1] + 0.0015, 0];
  const inside: Vec3 = [nose[0] - 0.0175, nose[1] - 0.0055, 0];
  const seat = carabinerSeat(kind, "wide", radius);
  return timelineFrame(CLIP_PHASES, progress, (at) => {
    const push = smoothstep(0, 1, at("push"));
    const snap = at("snap");
    let strand = vLerp(from, outside, easeInOut(at("lift")));
    if (at("push") > 0) strand = push < 0.6 ? vLerp(outside, gap, push / 0.6) : vLerp(gap, inside, (push - 0.6) / 0.4);
    let gateOpen = gateOpenForStrand(kind, strand, radius);
    if (snap > 0) {
      gateOpen = gateOpenForStrand(kind, inside, radius) * (1 - easeOut(snap));
      strand = vLerp(inside, seat, easeInOut(snap));
    }
    const holding = at("release") < 1;
    return {
      state: { strand, gateOpen, clipped: snap >= 1, slackOut: 1 - easeInOut(at("take-in")) },
      right: holding ? grip(vAdd(strand, [0.012, 0, 0.02]), [-1, 0, 0], [0, 1, -0.3], at("lift") < 1 ? "pull-rope" : "clip") : null,
    };
  });
}
