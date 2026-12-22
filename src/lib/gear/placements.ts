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
import { ALPINE_SPANS, ROPE_RADIUS, alpineDraw, narrowRod, type DrawLayout } from "./draw";
import { ICE_SCREW, iceScrewDrive, iceScrewPoints, type IceScrewDrive, type IceScrewSize } from "./iceScrew";
import {
  DEG,
  QUAT_IDENTITY,
  bisect,
  clamp,
  easeInOut,
  easeOut,
  handQuat,
  lerp,
  phaseAt,
  phaseProgress,
  quatAxisAngle,
  quatMul,
  quatRotate,
  smoothstep,
  spans,
  vAdd,
  vLerp,
  vScale,
} from "./math";
import { nutPoints, nutSeatOffset, type NutSize } from "./nut";
import { WEBBING, beltLoop } from "./sling";
import { polylineLength } from "./tube";
import type { GripPoint, HandPose, PhaseSpan, PlacementFrame, Pose, Quat, Vec3 } from "./types";

const place = (pose: Pose, p: Vec3): Vec3 => vAdd(pose.position, quatRotate(pose.orientation, p));
const X: Vec3 = [1, 0, 0];
const Z: Vec3 = [0, 0, 1];

function frame<P extends string, S>(
  table: readonly PhaseSpan<P>[],
  progress: number,
  build: (at: (name: P) => number) => { state: S; left?: Omit<GripPoint, "phase"> | null; right?: Omit<GripPoint, "phase"> | null },
): PlacementFrame<P, S> {
  const p = clamp(progress);
  const { phase, t } = phaseAt(table, p);
  const { state, left, right } = build((name) => phaseProgress(table, name, p));
  return {
    progress: p,
    phase,
    phaseProgress: t,
    state,
    grips: { ...(left && { left: { ...left, phase } }), ...(right && { right: { ...right, phase } }) },
  };
}

const grip = (position: Vec3, palm: Vec3, fingers: Vec3, pose: HandPose) => ({ position, orientation: handQuat(palm, fingers), pose });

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
  return frame(NUT_PHASES, progress, (at) => {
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
  return frame(CAM_PHASES, progress, (at) => {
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

/** Turns made with the palm on the head to get the teeth and first threads biting, before the crank is opened. */
export const ICE_SCREW_START_TURNS = 3;

export interface IceScrewPlacementOptions {
  /**
   * How far the hanger end sits below square to the ice (radians). 0 is
   * perpendicular; positive loads the threads. Left at 0 until reviewed.
   */
  tilt?: number;
  standoff?: number;
}

export interface IceScrewPlacementState extends Pose {
  drive: IceScrewDrive;
  crankOpen: number;
  /** Rate of cutting, 0..1, for the ice chips. */
  chips: number;
}

export function iceScrewPlacement(size: IceScrewSize, progress: number, opts: IceScrewPlacementOptions = {}): PlacementFrame<IceScrewPhase, IceScrewPlacementState> {
  const { tilt = 0, standoff = 0.08 } = opts;
  return frame(ICE_SCREW_PHASES, progress, (at) => {
    const startShare = (ICE_SCREW_START_TURNS * ICE_SCREW.pitch) / size.length;
    const drive = iceScrewDrive(size, startShare * easeInOut(at("start")) + (1 - startShare) * smoothstep(0, 1, at("drive")));
    const crankOpen = easeInOut(at("crank-open")) * (1 - easeInOut(at("crank-fold")));
    const axis: Quat = quatAxisAngle(X, tilt);
    const out: Vec3 = quatRotate(axis, Z);
    const pose: Pose = {
      position: vScale(out, size.length - drive.depth + standoff * (1 - easeInOut(at("approach")))),
      orientation: quatMul(axis, quatAxisAngle(Z, drive.rotation)),
    };
    const { knobGrip } = iceScrewPoints(crankOpen);
    const reach = smoothstep(0, 0.8, at("crank-open"));
    const g = vLerp(place(pose, [0, 0, ICE_SCREW.plate + 0.0075]), place(pose, knobGrip), reach);
    const cutting = (n: "start" | "drive") => 4 * at(n) * (1 - at(n));
    return {
      state: { ...pose, drive, crankOpen, chips: Math.max(cutting("start") * 0.4, cutting("drive")) },
      // The hand keeps facing the ice and circles with the knob; it does not turn with it.
      right: at("release") >= 1 ? null : grip(g, vScale(out, -1), [0, 1, 0], "grip"),
    };
  });
}

// ---- Horn sling ------------------------------------------------------------------

export type HornPhase = "raise" | "drop" | "settle" | "tension";
export const HORN_PHASES = spans<HornPhase>([["raise", 2], ["drop", 3], ["settle", 2.5], ["tension", 1.5]]);

/**
 * The horn, for this timeline: sections parallel to the face are circles,
 * `baseRadius` at the face narrowing to `tipRadius` at `height`, leaning up.
 */
export interface Horn {
  baseRadius: number;
  tipRadius: number;
  height: number;
  /** Rise of the horn's axis per metre out from the face. */
  rise: number;
}

export const DEFAULT_HORN: Horn = { baseRadius: 0.048, tipRadius: 0.022, height: 0.13, rise: 0.75 };

export function hornSection(h: Horn, z: number): { centre: Vec3; radius: number } {
  return { centre: [0, z * h.rise, z], radius: lerp(h.baseRadius, h.tipRadius, clamp(z / h.height)) };
}

export interface HornPlacementOptions {
  horn?: Horn;
  /** Nominal (laid flat) sling length. */
  sling?: number;
}

export interface HornPlacementState {
  /** Sling centreline, closed; circumference 2 × nominal length throughout. */
  sling: Vec3[];
  /** Direction the webbing's width lies along at each point. */
  slingAcross: Vec3[];
  /** Carabiner in the low point, narrow end up, lying flat to the rock. */
  carabiner: Pose;
  tension: number;
}

export function hornPlacement(progress: number, opts: HornPlacementOptions = {}): PlacementFrame<HornPhase, HornPlacementState> {
  const { horn = DEFAULT_HORN, sling = 0.6 } = opts;
  return frame(HORN_PHASES, progress, (at) => {
    const raise = easeInOut(at("raise"));
    const drop = easeInOut(at("drop"));
    const settle = easeInOut(at("settle"));
    const pull = easeInOut(at("tension"));
    const half = WEBBING.dyneema.a, thick = WEBBING.dyneema.b;
    // Held clear above the tip, then down the horn's axis to lie against the face.
    const z = lerp(horn.height + 0.05, half + 0.002, drop);
    const sec = hornSection(horn, z);
    const snug = hornSection(horn, half + 0.002).radius + thick;
    const top = lerp(snug * 1.75, snug, settle);
    const rod = carabinerPoints("offset-d").rodRadius + thick;
    // Round the horn the webbing lies flat to it; on the way down each side makes
    // a quarter turn, so that the carabiner hangs flat against the face.
    const circumference = sling * 2;
    const turned = (length: number) => {
      const belt = beltLoop(length, top, rod);
      const turns = belt.points.map(([, y]) => 90 * DEG * smoothstep(0.5, 0.97, -y / belt.drop));
      return {
        drop: belt.drop,
        turns,
        points: belt.points.map(([x, y], i): Vec3 => [x * Math.cos(turns[i]), y, clamp(x, -rod, rod) * Math.sin(turns[i])]),
      };
    };
    const loop = turned(bisect((l) => polylineLength(turned(l).points, true) - circumference, circumference * 0.97, circumference * 1.05));
    const low = rod + thick + 0.002; // rod centre off the rock at the bottom
    // Before it settles the loop hangs from its top edge; the last of the slack goes as it is weighted.
    const slack = 0.012 * (1 - pull) * (0.3 + 0.7 * (1 - settle));
    const cy = sec.centre[1] + (1 - raise) * -0.12 + (snug - top) * drop + slack * drop;
    const lowZ = Math.max(z, low);
    const points = loop.points.map((p, i): Vec3 => [p[0], p[1] + cy, p[2] + lerp(z, lowZ, loop.turns[i] / (90 * DEG))]);
    const across = loop.turns.map((a): Vec3 => [-Math.sin(a), 0, Math.cos(a)]);
    const carabiner: Pose = { position: vAdd([0, cy - loop.drop, lowZ], vScale(narrowRod(), -1)), orientation: QUAT_IDENTITY };
    const holding = at("settle") < 1;
    const side = (s: 1 | -1) => grip([s * top, cy, z], [-s, 0, 0], [0, 1, 0.2], "grip");
    return {
      state: { sling: points, slingAcross: across, carabiner, tension: pull },
      left: holding ? side(-1) : null,
      right: holding ? side(1) : grip(carabiner.position, [0, 0, -1], [0, -1, 0], "grip"),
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
  return frame(EXTEND_PHASES, progress, (at) => {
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

export type ClipPhase = "reach" | "lift" | "push" | "snap" | "release";
export const CLIP_PHASES = spans<ClipPhase>([["reach", 1], ["lift", 4], ["push", 2], ["snap", 0.6], ["release", 0.8]]);

export interface ClipState {
  /** Centre of the rope strand where it crosses the carabiner's plane, carabiner frame. Pin the rope here until `clipped`. */
  strand: Vec3;
  gateOpen: number;
  clipped: boolean;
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
  return frame(CLIP_PHASES, progress, (at) => {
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
      state: { strand, gateOpen, clipped: snap >= 1 },
      right: holding ? grip(vAdd(strand, [0.012, 0, 0.02]), [-1, 0, 0], [0, 1, -0.3], at("lift") < 1 ? "pull-rope" : "clip") : null,
    };
  });
}
