/**
 * Targeting. A GripTarget says where a hand grips and how the hand is
 * oriented; the arm is solved with two-bone IK from an implied shoulder
 * (camera-relative) through the elbow to the wrist.
 *
 * All positions here are in the hands rig's local space (metres, the camera
 * at the origin looking down -Z), for the right hand unless mirrored.
 */

import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import type { Side } from "./skeleton";
import { JOINT_LIMITS, mirrorQuaternion } from "./skeleton";
import { type PoseInput, type PoseName, type PoseSample, getPose } from "./poses";
import type { RigidPose } from "./tool";
import type { CarriedThing } from "./walking";

/** The attachment contract. `position` is the grip point (where the pose's
 *  contact points meet the hold or gear); `quaternion` orients the hand
 *  frame (+Y to the fingertips, -Z out of the palm). */
export interface GripTarget {
  position: Vector3;
  quaternion: Quaternion;
  pose: PoseName;
  phase?: string;
}

/** What one hand is doing: a target to reach for (or idle without one), the
 *  exact pose if it is not the target's own, and the tool it is using. */
export interface HandInput {
  target?: GripTarget | null;
  pose?: PoseInput;
  /** The tool's pose, in the target's space, or "held" to carry it in the
   *  hand wherever the hand is. */
  tool?: RigidPose | "held" | null;
  /** What `tool` is (default an ice tool). */
  thing?: CarriedThing;
  /** Where the hand is, worked out already: `target` is then not solved. */
  placed?: HandPlacement;
}

export interface ArmSpec {
  /** Shoulder in rig space for the right arm (mirrored for the left). */
  shoulder: Vector3;
  upperArm: number;
  forearm: number;
  /** Where the elbow prefers to point, relative to the shoulder (right arm):
   *  down and outward, as when climbing. */
  pole: Vector3;
  /** How far the body may lean to bring the shoulder within reach, metres.
   *  Bones never stretch: past this the hand stops short (`reached`). */
  lean: number;
  /** 0..1: how far the hand turns about its grip where the wrist would pass
   *  its limit. Else the forearm leaves the elbow. */
  yields?: number;
}

export const DEFAULT_ARM: ArmSpec = {
  shoulder: new Vector3(0.19, -0.24, 0.1),
  upperArm: 0.33,
  forearm: 0.3,
  pole: new Vector3(0.62, -0.5, 0.1),
  lean: 0.3,
};

export interface ArmSolution {
  shoulder: Vector3;
  elbow: Vector3;
  wrist: Vector3;
  /** False when the target was out of reach and the wrist stopped short. */
  reached: boolean;
}

const sideSign = (side: Side) => (side === "right" ? 1 : -1);
const mirrorX = (v: Vector3, side: Side) => v.clone().setX(v.x * sideSign(side));

/** Analytic two-bone IK (law of cosines), elbow in the plane of the pole. */
export function solveTwoBone(
  shoulder: Vector3,
  target: Vector3,
  upper: number,
  lower: number,
  pole: Vector3,
): ArmSolution {
  const toT = target.clone().sub(shoulder);
  const want = toT.length();
  const min = Math.abs(upper - lower) + 1e-4;
  const max = upper + lower - 1e-4;
  const d = Math.min(max, Math.max(min, want));
  const dir = want > 1e-9 ? toT.divideScalar(want) : new Vector3(0, 0, -1);
  const wrist = shoulder.clone().addScaledVector(dir, d);

  const along = (upper * upper + d * d - lower * lower) / (2 * d);
  const height = Math.sqrt(Math.max(0, upper * upper - along * along));
  const p = pole.clone().sub(shoulder);
  const bend = p.addScaledVector(dir, -p.dot(dir));
  if (bend.lengthSq() < 1e-10) {
    // Pole on the reach line: pick any perpendicular, preferring "down".
    bend.set(0, -1, 0).addScaledVector(dir, -dir.y);
    if (bend.lengthSq() < 1e-10) bend.set(1, 0, 0);
  }
  bend.normalize();
  const elbow = shoulder.clone().addScaledVector(dir, along).addScaledVector(bend, height);
  return { shoulder: shoulder.clone(), elbow, wrist, reached: want >= min - 1e-6 && want <= max + 1e-6 };
}

export interface HandPlacement {
  arm: ArmSolution;
  /** Wrist position and palm-frame orientation (rig space). */
  wrist: Vector3;
  hand: Quaternion;
  /** Forearm orientation: +Y from the elbow to the wrist, rolled to match
   *  the hand, and swung towards it when the wrist would exceed its limit. */
  forearm: Quaternion;
  /** The shoulder before any lean: the sleeve runs to it, out of the frame. */
  body: Vector3;
}

/** Mirror a right-hand palm-frame offset into the hand's own frame. */
const handOffset = (grip: Vector3, side: Side) => mirrorX(grip, side);

/** Where the wrist must be so the pose's grip point lands on the target. */
export function wristForGrip(target: Pick<GripTarget, "position" | "quaternion">, pose: PoseSample, side: Side, out = new Vector3()): Vector3 {
  return out.copy(handOffset(pose.grip, side)).applyQuaternion(target.quaternion).negate().add(target.position);
}

const DEG = Math.PI / 180;
/** Hardest bend at the wrist, a little inside its joint limits. */
export const MAX_WRIST_BEND = Math.max(-JOINT_LIMITS.wrist.flex[0], JOINT_LIMITS.wrist.flex[1]) * DEG * 0.9;
/** Beyond this the hand itself starts to give, turning about its grip. */
const EASY_WRIST_BEND = 48 * DEG;
const MAX_HAND_GIVE = 24 * DEG;

/** Forearm orientation for a wrist: +Y along elbow->wrist, roll matched to
 *  the hand's back (+Z), bend limited so the wrist stays anatomical. */
export function forearmOrientation(elbow: Vector3, wrist: Vector3, hand: Quaternion): Quaternion {
  const y = wrist.clone().sub(elbow).normalize();
  const handY = new Vector3(0, 1, 0).applyQuaternion(hand);
  const bend = y.angleTo(handY);
  if (bend > MAX_WRIST_BEND) {
    // Swing the forearm towards the hand until the bend is at the limit
    // (the implied elbow moves; it is off frame).
    const axis = new Vector3().crossVectors(y, handY);
    if (axis.lengthSq() > 1e-12) y.applyAxisAngle(axis.normalize(), bend - MAX_WRIST_BEND);
  }
  // Carry the hand's frame back over the shortest swing, so the forearm
  // rolls with the hand and never twists past it.
  const swing = new Quaternion().setFromUnitVectors(handY, y);
  return swing.multiply(hand);
}

/** Solve a hand onto a target: wrist from the pose's grip point, arm IK,
 *  forearm orientation. Positions in rig space. */
export function placeHand(
  target: Pick<GripTarget, "position" | "quaternion"> & Partial<GripTarget>,
  pose: PoseSample = getPose(target.pose ?? "rest"),
  side: Side = "right",
  arm: ArmSpec = DEFAULT_ARM,
): HandPlacement {
  const home = mirrorX(arm.shoulder, side);
  const poleOffset = mirrorX(arm.pole, side);
  const reach = arm.upperArm + arm.forearm;
  const hand = target.quaternion.clone();
  const solve = () => {
    const want = wristForGrip({ position: target.position, quaternion: hand }, pose, side);
    // Lean in once the arm is nearly straight.
    const gap = want.distanceTo(home);
    const lean = Math.min(arm.lean, Math.max(0, gap - reach * 0.93));
    const shoulder = gap > 1e-6 ? home.clone().lerp(want, lean / gap) : home.clone();
    return solveTwoBone(shoulder, want, arm.upperArm, arm.forearm, poleOffset.clone().add(shoulder));
  };
  let sol = solve();
  // An awkward angle: let the hand turn a little about what it holds.
  const y = sol.wrist.clone().sub(sol.elbow).normalize();
  const handY = new Vector3(0, 1, 0).applyQuaternion(hand);
  const over = y.angleTo(handY) - EASY_WRIST_BEND;
  if (over > 0) {
    const axis = new Vector3().crossVectors(handY, y);
    if (axis.lengthSq() > 1e-12) {
      hand.premultiply(new Quaternion().setFromAxisAngle(axis.normalize(), MAX_HAND_GIVE * (1 - Math.exp(-over / MAX_HAND_GIVE))));
      sol = solve();
    }
  }
  const asked = hand.clone();
  for (let i = 0; arm.yields && i < 8; i++) {
    y.copy(sol.wrist).sub(sol.elbow).normalize();
    handY.set(0, 1, 0).applyQuaternion(hand);
    const past = y.angleTo(handY) - MAX_WRIST_BEND;
    if (past < 1e-3) break;
    const axis = new Vector3().crossVectors(handY, y);
    if (axis.lengthSq() < 1e-12) axis.set(1, 0, 0).applyQuaternion(hand);
    hand.premultiply(new Quaternion().setFromAxisAngle(axis.normalize(), past));
    sol = solve();
  }
  if (arm.yields && arm.yields < 1) {
    hand.copy(asked.slerp(hand, arm.yields));
    sol = solve();
  }
  return { arm: sol, wrist: sol.wrist.clone(), hand, forearm: forearmOrientation(sol.elbow, sol.wrist, hand), body: home };
}

/** Wrists of an idle hand: low at the edge of the frame, clear of the middle. */
const IDLE_WRIST = new Vector3(0.24, -0.27, -0.46);
const IDLE_HAND = new Quaternion().setFromEuler(new Euler(-0.75, 0.25, 0.32));

/** Where a hand waits when it has nothing to hold. */
export function defaultPlacement(side: Side, arm: ArmSpec = DEFAULT_ARM): HandPlacement {
  const wrist = mirrorX(IDLE_WRIST, side);
  const hand = side === "right" ? IDLE_HAND.clone() : mirrorQuaternion(IDLE_HAND);
  const shoulder = mirrorX(arm.shoulder, side);
  const sol = solveTwoBone(shoulder, wrist, arm.upperArm, arm.forearm, mirrorX(arm.pole, side).add(shoulder));
  return { arm: sol, wrist: sol.wrist.clone(), hand, forearm: forearmOrientation(sol.elbow, sol.wrist, hand), body: shoulder };
}

/**
 * Keep a hand off the card. Slides a placement along the camera's right (in
 * view space) until everything in view (fingertips to cuff) is right of
 * `edge`, a horizontal position in the frame from -1 (left) to 1 (right).
 * Returns how far it slid, in metres.
 */
export function slideClear(p: HandPlacement, edge: number, tanHalfAcross: number, shift = 0, toView = new Matrix4()): number {
  const fromView = toView.clone().invert();
  const right = new Vector3(1, 0, 0).transformDirection(fromView);
  const y = new Vector3(0, 1, 0);
  const tip = y.clone().multiplyScalar(0.17).applyQuaternion(p.hand).add(p.wrist);
  const cuff = y.clone().multiplyScalar(-0.2).applyQuaternion(p.forearm).add(p.wrist);
  let slide = 0;
  for (const q of [tip, p.wrist, cuff]) {
    const v = q.clone().applyMatrix4(toView);
    if (v.z > -0.02) continue; // behind the eye
    // Room for a thumb held out to the side.
    slide = Math.max(slide, (edge - shift) * tanHalfAcross * -v.z + 0.095 - v.x);
  }
  slideBy(p, right, slide);
  return slide;
}

/** Move a whole placement, arm and all. */
export function slideBy(p: HandPlacement, direction: Vector3, distance: number): void {
  if (distance > 0) for (const q of [p.wrist, p.arm.wrist, p.arm.elbow, p.arm.shoulder, p.body]) q.addScaledVector(direction, distance);
}
