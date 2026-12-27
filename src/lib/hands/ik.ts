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
  /** Solved as a person's arm: the elbow and the shoulder go where hand and
   *  wrist are easiest, and the hand turns about its grip rather than pass a
   *  limit. How far the shoulder may come up for that, metres. */
  natural?: { lift: number; /** How firmly the elbow keeps to its pole: 1 usual. */ firm?: number; /** 0..1: how freely the hand turns about what it holds, to be near straight on the forearm. */ free?: number; /** 0..1: only the fingertips hold, and the hand goes on from the forearm, turned by `roll`, degrees; as it would at `at`, if that is not where it is. */ tips?: { by: number; roll: number; at?: Vector3 }; /** To keep clear of what is beside the arm: the elbow swung about the line from shoulder to wrist, radians, and the wrist bent more, degrees. */ round?: { swing: number; flex: number } };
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
/** What an arm can do, degrees: towards the palm or back, towards the thumb
 *  or the little finger, and the forearm turned either way. */
export const ARM_LIMITS = { flex: 60, thumb: 20, little: 30, roll: 80 } as const;
/** Hardest bend at the wrist, a little inside its joint limits. */
export const MAX_WRIST_BEND = Math.max(-JOINT_LIMITS.wrist.flex[0], JOINT_LIMITS.wrist.flex[1]) * DEG * 0.9;
/** Beyond this the hand itself starts to give, turning about its grip. */
const EASY_WRIST_BEND = 48 * DEG;
const MAX_HAND_GIVE = 24 * DEG;

/** How an arm stands, in degrees, whichever side it is. */
export interface ArmAngles {
  /** At the wrist: towards the palm, or back of it. */
  flex: number;
  /** At the wrist: towards the thumb, or towards the little finger. */
  aside: number;
  /** Turn of the forearm from the thumb being up with the elbow bent:
   *  palm down (or out), or palm up. */
  roll: number;
  /** Of the elbow: 0 straight, 150 folded. */
  elbow: number;
}

/** How a hand stands on a forearm that runs along `along` to the wrist, the
 *  upper arm going from the elbow along `upper`. */
export function anglesOf(hand: Quaternion, along: Vector3, upper: Vector3, side: Side): ArmAngles {
  const s = sideSign(side);
  const y = along.clone().normalize(), u = upper.clone().normalize();
  const d = y.clone().applyQuaternion(hand.clone().invert());
  // Carried back straight, which way the thumb side is.
  const thumb = new Vector3(-s, 0, 0).applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0).applyQuaternion(hand), y).multiply(hand));
  const up = u.clone().addScaledVector(y, -u.dot(y));
  const roll = up.lengthSq() < 1e-9 ? 0 : (s * Math.atan2(new Vector3().crossVectors(thumb, up).dot(y), thumb.dot(up))) / DEG;
  return { flex: Math.atan2(d.z, Math.hypot(d.x, d.y)) / DEG, aside: Math.atan2(s * d.x, d.y) / DEG, roll, elbow: u.angleTo(y.clone().negate()) / DEG };
}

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

/** The hand with these angles on a forearm along `y`, the upper arm along `u` (unit, from the elbow). */
function handAt({ flex, aside, roll }: ArmAngles, y: Vector3, u: Vector3, side: Side): Quaternion {
  const s = sideSign(side);
  const thumb = u.clone().addScaledVector(y, -u.dot(y)).normalize().applyAxisAngle(y, -s * roll * DEG);
  const x = thumb.multiplyScalar(-s);
  const f = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, new Vector3().crossVectors(x, y)));
  const d = new Vector3(s * Math.sin(aside * DEG) * Math.cos(flex * DEG), Math.cos(aside * DEG) * Math.cos(flex * DEG), Math.sin(flex * DEG));
  return f.multiply(new Quaternion().setFromUnitVectors(d, new Vector3(0, 1, 0)));
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** Past what is easy, in shares of what is left to the limit, squared. */
const strain = (v: number, easy: number, limit: number) => {
  const k = Math.max(0, Math.abs(v) - easy) / (limit - easy);
  return k * k;
};
/** Nearer than this to the wrist the shoulder gives way, metres. */
const FOLDED = 0.4;
const SWIVELS = Array.from({ length: 23 }, (_, i) => (i - 11) * 10 * DEG);
/** The shoulder comes up to be this far over the wrist, metres. */
const OVER_WRIST = 0.3;
/** ... but stays down for a hand this high, or the arm would fill the picture. */
const HIGH = [0.2, 0.6] as const;
/** ... and out of the way of a hand close to it. */
const CLOSEST = 0.21;
const AWAY = new Vector3(0, 0.8, 0.6);

/** As `placeHand`, the arm a person's: see `ArmSpec.natural`. */
function placeNaturally(target: Pick<GripTarget, "position" | "quaternion">, pose: PoseSample, side: Side, arm: ArmSpec, { lift, firm = 1, free = 0, tips, round = { swing: 0, flex: 0 } }: NonNullable<ArmSpec["natural"]>): HandPlacement {
  const s = sideSign(side);
  const home = mirrorX(arm.shoulder, side), pole = mirrorX(arm.pole, side);
  const reach = arm.upperArm + arm.forearm;
  const hand = target.quaternion.clone();
  const y = new Vector3(), u = new Vector3();
  const solve = (want: Vector3, turn: number) => {
    const from = home.clone();
    from.y += clamp(want.y + OVER_WRIST - home.y, 0, lift) * (1 - clamp((want.y - HIGH[0]) / (HIGH[1] - HIGH[0]), 0, 1));
    from.addScaledVector(AWAY, 1.2 * Math.max(0, FOLDED - want.distanceTo(from)));
    // An elbow folds so far and no further.
    if (want.distanceTo(from) < CLOSEST) from.sub(want).setLength(CLOSEST).add(want);
    const gap = want.distanceTo(from);
    const shoulder = from.lerp(want, gap > 1e-6 ? Math.min(arm.lean, Math.max(0, gap - reach * 0.93)) / gap : 0);
    const axis = want.clone().sub(shoulder).normalize();
    const sol = solveTwoBone(shoulder, want, arm.upperArm, arm.forearm, pole.clone().applyAxisAngle(axis, turn).add(shoulder));
    y.copy(sol.wrist).sub(sol.elbow).normalize();
    u.copy(sol.shoulder).sub(sol.elbow).normalize();
    return sol;
  };
  if (tips?.by) {
    const own = hand.clone();
    for (let i = 0; i < 3; i++) {
      solve(wristForGrip({ position: tips.at ?? target.position, quaternion: own }, pose, side), round.swing);
      own.copy(handAt({ flex: 6 + round.flex, aside: -4, roll: tips.roll, elbow: 0 }, y, u, side));
    }
    hand.slerp(own, tips.by);
  }
  const wrist = wristForGrip({ position: target.position, quaternion: hand }, pose, side);
  // Every way the arm can be, by how easy it is: the mean of the easy ones, so
  // that it moves evenly as the hand does.
  const costs = SWIVELS.map((turn) => {
    const { elbow } = solve(wrist, turn);
    const a = anglesOf(hand, y, u, side);
    return (
      3 * strain(a.flex, 20, ARM_LIMITS.flex) +
      4 * strain(a.aside > 0 ? a.aside : (a.aside * ARM_LIMITS.thumb) / ARM_LIMITS.little, 8, ARM_LIMITS.thumb) +
      4 * strain(a.roll, 45, ARM_LIMITS.roll) +
      6 * firm * (turn / (35 * DEG)) ** 2 +
      // Under the hand or beside it, and outside the body.
      6 * (Math.max(0, elbow.y - wrist.y + 0.1) / 0.1) ** 2 * (firm > 1 ? 0 : 1) +
      6 * (Math.max(0, 0.12 - s * elbow.x) / 0.1) ** 2 +
      // Hanging, not held out like a wing, and behind the hand.
      (firm > 1 ? 0 : 3) * ((Math.max(0, s * elbow.x - 0.32) / 0.08) ** 2 + (Math.max(0, 0.18 - elbow.z + wrist.z) / 0.08) ** 2)
    );
  });
  // With no easy one the choice between bad ones is a soft one, or it would leap.
  const least = Math.min(...costs), choosy = 1.2 / (1 + least / 0.35);
  let [sin, cos] = [0, 0];
  SWIVELS.forEach((turn, i) => {
    const w = Math.exp(choosy * (least - costs[i]));
    sin += w * Math.sin(turn);
    cos += w * Math.cos(turn);
  });
  // A hand that goes on from the forearm fits it as the arm hangs.
  const turn = Math.atan2(sin, cos) * (1 - (tips?.by ?? 0)) + round.swing;
  const bends = 0.45 + 0.4 * Math.min(1, Math.abs(round.flex) / 40);
  let sol = solve(wrist, turn);
  const within = (v: number, low: number, high: number, k: number) => clamp(v, (1 - low) * (1 + (k - 1) * free), (high - 1) * (1 + (k - 1) * free));
  const eased = () => {
    const a = anglesOf(hand, y, u, side);
    return handAt({ ...a, flex: within(a.flex, ARM_LIMITS.flex, ARM_LIMITS.flex, bends), aside: within(a.aside, ARM_LIMITS.little, ARM_LIMITS.thumb, 0.6), roll: within(a.roll, ARM_LIMITS.roll, ARM_LIMITS.roll, 0.85) }, y, u, side);
  };
  for (let i = 0; i < 2; i++) {
    hand.copy(eased());
    sol = solve(wristForGrip({ position: target.position, quaternion: hand }, pose, side), turn);
  }
  // The rest of the way the arm comes along as it is.
  hand.copy(eased());
  if (sol.reached) {
    const by = wristForGrip({ position: target.position, quaternion: hand }, pose, side).sub(sol.wrist);
    for (const q of [sol.shoulder, sol.elbow, sol.wrist]) q.add(by);
  }
  return { arm: sol, wrist: sol.wrist.clone(), hand, forearm: forearmOrientation(sol.elbow, sol.wrist, hand), body: home };
}

/** Solve a hand onto a target: wrist from the pose's grip point, arm IK,
 *  forearm orientation. Positions in rig space. */
export function placeHand(
  target: Pick<GripTarget, "position" | "quaternion"> & Partial<GripTarget>,
  pose: PoseSample = getPose(target.pose ?? "rest"),
  side: Side = "right",
  arm: ArmSpec = DEFAULT_ARM,
): HandPlacement {
  if (arm.natural) return placeNaturally(target, pose, side, arm, arm.natural);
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
