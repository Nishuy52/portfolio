/**
 * Pose library and blending. A pose is pure data (anatomical angles per
 * joint, in degrees, clamped to JOINT_LIMITS) plus the contact points that
 * define where it grips. Sampling a pose gives quaternions per joint and the
 * grip point in the palm frame; blending slerps per joint.
 */

import { Quaternion, Vector3 } from "three";
import {
  type ContactName,
  JOINTS,
  type JointAngles,
  type JointName,
  type JointRotations,
  contactPoint,
  forwardKinematics,
  identityRotations,
  jointQuaternion,
} from "./skeleton";

/** Finger and thumb angles were solved numerically against the size of the thing held
 *  (fingers wrapped until they touch it, pads meeting across its thickness),
 *  then rounded; poses.test.ts holds them to it. */
type Curl = readonly [mcp: number, pip: number, dip: number, abd?: number];
type Thumb = readonly [flex: number, abd: number, twist: number, mcp: number, ip: number];

export interface PoseDef {
  label: string;
  joints: Partial<Record<JointName, JointAngles>>;
  /** What a GripTarget's position refers to: the average of these contact
   *  points, or a fixed point in the right palm frame (the middle of what
   *  the hand is wrapped round). */
  grip: readonly ContactName[] | readonly [number, number, number];
}

const pose = (
  label: string,
  [index, middle, ring, little]: readonly [Curl, Curl, Curl, Curl],
  thumb: Thumb,
  grip: PoseDef["grip"],
  wrist: JointAngles = {},
): PoseDef => {
  const joints: PoseDef["joints"] = {
    wrist,
    thumbCmc: { flex: thumb[0], abd: thumb[1], twist: thumb[2] },
    thumbMcp: { flex: thumb[3] },
    thumbIp: { flex: thumb[4] },
  };
  for (const [f, c] of [["index", index], ["middle", middle], ["ring", ring], ["little", little]] as const) {
    joints[`${f}Mcp`] = { flex: c[0], abd: c[3] ?? 0 };
    joints[`${f}Pip`] = { flex: c[1] };
    joints[`${f}Dip`] = { flex: c[2] };
  }
  return { label, joints, grip };
};

/** Handles sit across the palm at a slant, from the heel of the hand to the
 *  index finger. Degrees from square. */
export const HANDLE_SLANT = 10;

export const POSES = {
  // ---- Free hand and holds
  rest: pose("Rest", [[14, 24, 10], [20, 28, 12], [26, 32, 14], [30, 34, 16]], [8, 22, 10, 10, 12], ["palm"]),
  reach: pose("Reach", [[2, 12, 6, 5], [6, 14, 6], [9, 16, 8, -4], [12, 18, 8, -9]], [-4, 32, 6, 6, 8], ["middlePad"], { flex: -14 }),
  slap: pose("Slap a sloper", [[10, 10, 4, 9], [12, 10, 4, 1], [12, 10, 4, -6], [12, 12, 6, -15]], [-8, 34, 6, 4, 6], ["palm", "middleMid"], { flex: -38 }),
  // Flat on a slab or a block, the thumb out to the side.
  press: pose("Press on a flat hand", [[2, 8, 3, 7], [3, 9, 3, 1], [4, 9, 3, -5], [5, 10, 4, -11]], [-20, 0, 0, -10, -18], ["palm", "middleMid"], { flex: -44 }),
  // Half crimp: middle joints at a right angle, last joints pressed straight
  // back, thumb locked over the index finger.
  crimp: pose("Crimp", [[30, 98, -20, 1], [32, 102, -22], [34, 100, -20, -1], [40, 96, -14, -3]], [27, 4, 12, 4, -10], ["indexPad", "middlePad", "ringPad"], { flex: -12 }),
  jug: pose("Jug", [[34, 66, 53], [39, 81, 43], [34, 71, 50], [36, 50, 55]], [4, 34, 14, 12, 14], [0, 0.104, -0.035]),
  pinch: pose("Pinch a rib", [[40, 37, 15, -8], [54, 37, 17, -6], [48, 40, 20], [52, 42, 22]], [10, 28, 0, -3, -8], ["thumbPad", "middlePad"]),
  // Straight fingers, thumb tucked across the palm to swell the hand.
  handJam: pose("Hand jam", [[24, 8, 4], [26, 8, 4], [26, 8, 4], [26, 10, 6]], [38, 10, 30, 42, 20], ["palm"], { flex: 6 }),

  // ---- Gear
  nutPinch: pose("Pinch a nut wire", [[60, 34, 18], [58, 66, 34], [66, 74, 40], [72, 78, 42]], [27, 12, 35, 10, -10], ["thumbPad", "indexPad"], { flex: -6 }),
  // Like a syringe: two fingers hook the trigger bar, thumb pushes the loop.
  camTrigger: pose("Squeeze a cam trigger", [[62, 46, 34, 3], [62, 50, 34, -3], [74, 80, 46], [78, 84, 46]], [-6, 14, -14, 48, 62], ["indexMid", "middleMid"]),
  camLoose: pose("Cam trigger let out", [[48, 40, 28, 4], [48, 44, 28, -4], [70, 78, 44], [76, 82, 46]], [-10, 18, -14, 40, 54], ["indexMid", "middleMid"]),
  slingPinch: pose("Hold a tricam or hex by its sling", [[62, 42, 8, 2], [68, 42, 18, -4], [66, 66, 34], [72, 74, 40]], [12, 26, -6, 2, 20], ["thumbPad", "indexPad"], { flex: -4 }),
  slingTug: pose("Tug down on a sling", [[50, 110, 44], [64, 110, 50], [60, 110, 46], [48, 106, 24]], [30, 6, 24, 6, 2], [0, 0.09, -0.022], { flex: 4, abd: -10 }),
  screwPalm: pose("Start an ice screw by palm", [[38, 44, 24, 8], [38, 44, 24], [40, 46, 26, -5], [44, 48, 28, -12]], [4, 52, 26, 12, 14], [0, 0.058, -0.022], { flex: -24 }),
  screwCrank: pose("Turn the screw's crank", [[57, 35, 16, -3], [54, 51, 29, -4], [64, 70, 36], [70, 76, 40]], [26, 12, 18, 2, 1], ["thumbPad", "indexPad", "middlePad"]),
  // Spine across the fingers, thumb on the gate.
  gatePress: pose("Press a carabiner gate", [[44, 58, 30, 3], [46, 62, 32], [52, 68, 36], [60, 72, 38]], [16, 24, 10, 8, 14], ["thumbPad", "indexMid"], { flex: -6 }),
  ropeClip: pose("Push rope through a gate", [[56, 40, 22, 0], [46, 38, 20, -2], [66, 72, 38], [74, 78, 42]], [26, 13, 24, 6, 0], ["thumbPad", "indexPad"], { flex: -4 }),
  sleeveTwist: pose("Screw a locker closed", [[44, 42, 8, -8], [48, 54, 30], [62, 70, 36], [70, 76, 40]], [26, 11, 2, 3, -7], ["thumbPad", "indexPad"]),
  sleeveTwistEnd: pose("Screw a locker closed (end of a turn)", [[56, 52, 18, -2], [58, 62, 34], [66, 74, 38], [72, 78, 42]], [14, 15, 2, -4, -10], ["thumbPad", "indexPad"]),
  slingThread: pose("Thread a sling behind a block", [[46, 48, 32, 3], [34, 20, 10], [38, 26, 12], [44, 32, 14, -2]], [26, 8, 37, -4, -6], ["thumbPad", "indexPad"], { flex: -10 }),
  knotPinch: pose("Dress a knot", [[54, 42, 16, 2], [58, 48, 22, -2], [64, 66, 34], [70, 74, 38]], [22, 17, 14, 6, 4], ["thumbPad", "indexPad", "middlePad"], { flex: -4 }),
  pulleyHold: pose("Hold a small pulley", [[58, 24, 4, -12], [62, 40, 14, -8], [60, 62, 32], [68, 70, 38]], [10, 28, -12, 2, -2], ["thumbPad", "indexPad", "middlePad"]),
  platePush: pose("Swing a side plate", [[22, 26, 12, 3], [62, 78, 44], [70, 84, 48], [76, 86, 50]], [28, 14, 24, 22, 20], ["indexPad"], { flex: -8 }),

  // ---- Rope
  ropeFist: pose("Pull rope", [[44, 112, 42], [62, 112, 51], [58, 112, 47], [42, 109, 20]], [30, 5, 22, 6, -4], [0, 0.09, -0.022], { flex: 6, abd: -8 }),
  ropeLoose: pose("Let rope slide", [[38, 84, 30], [48, 86, 36], [46, 86, 34], [40, 80, 24]], [16, 26, 16, 10, 8], [0, 0.092, -0.026], { flex: 4, abd: -4 }),

  // ---- Tools
  toolGrip: pose("Grip an ice tool", [[47, 92, 15], [65, 92, 22], [66, 86, 27], [54, 80, 27]], [36, 14, 10, 4, 2], [0, 0.083, -0.03], { abd: -14 }),
  // Hand over the head of a walking axe, thumb under the adze.
  axeHead: pose("Walk with an axe", [[50, 84, 21], [62, 86, 29], [58, 84, 27], [48, 70, 34]], [-6, 14, -10, 9, 46], [0, 0.086, -0.0305], { flex: -20 }),
  poleGrip: pose("Walk with a pole", [[47, 84, 17], [63, 84, 24], [61, 80, 24], [52, 74, 26]], [34, 14, 26, 0, 0], [0, 0.083, -0.0325], { flex: -4, abd: -14 }),
} as const satisfies Record<string, PoseDef>;

export type PoseName = keyof typeof POSES;
export const POSE_NAMES = Object.keys(POSES) as PoseName[];

/** A sampled pose: rotations per joint (right hand) and the grip point in
 *  the palm frame. Blends of samples are samples. */
export interface PoseSample {
  rotations: JointRotations;
  grip: Vector3;
}

/** Joint rotations of an angle set, without the grip point. */
export function poseRotations(joints: Partial<Record<JointName, JointAngles>>): JointRotations {
  const rot = identityRotations();
  for (const j of JOINTS) jointQuaternion(j, joints[j] ?? {}, rot[j]);
  return rot;
}

const isPoint = (g: PoseDef["grip"]): g is readonly [number, number, number] => typeof g[0] === "number";

export function gripPoint(rot: JointRotations, grip: PoseDef["grip"], out = new Vector3()): Vector3 {
  if (isPoint(grip)) return out.set(...grip);
  const fk = forwardKinematics(rot);
  out.set(0, 0, 0);
  const p = new Vector3();
  for (const c of grip) out.add(contactPoint(fk, c, p));
  return out.divideScalar(Math.max(1, grip.length));
}

export function samplePoseDef(def: PoseDef): PoseSample {
  const rotations = poseRotations(def.joints);
  return { rotations, grip: gripPoint(rotations, def.grip) };
}

const cache = new Map<PoseName, PoseSample>();
/** The library pose (cached; treat the result as read-only). */
export function getPose(name: PoseName): PoseSample {
  let s = cache.get(name);
  if (!s) {
    s = samplePoseDef(POSES[name]);
    cache.set(name, s);
  }
  return s;
}

export function clonePose(s: PoseSample): PoseSample {
  const rotations = identityRotations();
  for (const j of JOINTS) rotations[j].copy(s.rotations[j]);
  return { rotations, grip: s.grip.clone() };
}

/** Per-joint slerp (and grip lerp) from a to b, t in [0, 1], into `out`. */
export function blendPoses(a: PoseSample, b: PoseSample, t: number, out: PoseSample = clonePose(a)): PoseSample {
  const k = Math.min(1, Math.max(0, t));
  for (const j of JOINTS) out.rotations[j].slerpQuaternions(a.rotations[j], b.rotations[j], k);
  out.grip.lerpVectors(a.grip, b.grip, k);
  return out;
}

export type PoseInput = PoseName | PoseSample;
export const resolvePose = (p: PoseInput): PoseSample => (typeof p === "string" ? getPose(p) : p);

/** Weighty ease: slow out, slow in (SPEC §3 motion). */
export const easeInOut = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * k * (k * (6 * k - 15) + 10);
};

export interface PoseKey {
  /** Seconds (or any monotonic unit, e.g. scroll progress). */
  at: number;
  pose: PoseInput;
}

/** A sequence of poses over time. Between keys it eases with blendPoses;
 *  before the first and after the last it holds. */
export interface PoseTimeline {
  duration: number;
  sample(t: number, out?: PoseSample): PoseSample;
}

export function createPoseTimeline(keys: readonly PoseKey[], ease: (t: number) => number = easeInOut): PoseTimeline {
  if (keys.length === 0) throw new Error("createPoseTimeline: no keys");
  const sorted = [...keys].sort((a, b) => a.at - b.at);
  const samples = sorted.map((k) => resolvePose(k.pose));
  return {
    duration: sorted[sorted.length - 1].at - sorted[0].at,
    sample(t, out = clonePose(samples[0])) {
      if (t <= sorted[0].at) return blendPoses(samples[0], samples[0], 0, out);
      for (let i = 1; i < sorted.length; i++) {
        if (t <= sorted[i].at) {
          const span = sorted[i].at - sorted[i - 1].at;
          const k = span > 0 ? (t - sorted[i - 1].at) / span : 1;
          return blendPoses(samples[i - 1], samples[i], ease(k), out);
        }
      }
      const last = samples[samples.length - 1];
      return blendPoses(last, last, 0, out);
    },
  };
}

/** Angle in degrees between two rotations (for tests and settling). */
export function rotationDistance(a: Quaternion, b: Quaternion): number {
  return (a.angleTo(b) * 180) / Math.PI;
}
