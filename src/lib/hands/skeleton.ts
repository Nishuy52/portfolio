/**
 * The gloved hand's skeleton: bone layout, anatomical joint limits and
 * forward kinematics, as pure data and three math (no scene objects), so it
 * runs in tests and on the server.
 *
 * Hand frame (the palm bone's frame, which a GripTarget's quaternion
 * orients), in metres:
 *   +Y  from the wrist towards the fingertips
 *   -Z  out of the palm (palmar); +Z is the back of the hand (dorsal)
 *   thumb side (radial) is -X for the right hand and +X for the left.
 * The wrist joint sits at the origin. Everything is authored for the right
 * hand; the left hand is its mirror image across the YZ plane (x -> -x).
 */

import { Matrix4, Quaternion, Vector3 } from "three";

export type Side = "left" | "right";
export const FINGERS = ["index", "middle", "ring", "little"] as const;
export type FingerName = (typeof FINGERS)[number];
export type DigitName = FingerName | "thumb";

export const JOINTS = [
  "wrist",
  "thumbCmc",
  "thumbMcp",
  "thumbIp",
  "indexMcp",
  "indexPip",
  "indexDip",
  "middleMcp",
  "middlePip",
  "middleDip",
  "ringMcp",
  "ringPip",
  "ringDip",
  "littleMcp",
  "littlePip",
  "littleDip",
] as const;
export type JointName = (typeof JOINTS)[number];

/** Bones are named after the joint at their base; "forearm" is the root. */
export type BoneName = "forearm" | JointName;

/** Anatomical angles in degrees. flex: curl towards the palm (negative is
 *  extension / hyperextension). abd: towards the thumb side (fingers) or
 *  away from the palm plane (thumb CMC). twist: roll about the bone, which
 *  is what turns the thumb pad to face the fingers (opposition). */
export interface JointAngles {
  flex?: number;
  abd?: number;
  twist?: number;
}

type Range = readonly [number, number];
export interface JointLimit {
  flex: Range;
  abd: Range;
  twist: Range;
}

const NONE: Range = [0, 0];
const finger = (mcpAbd: Range): Record<"Mcp" | "Pip" | "Dip", JointLimit> => ({
  Mcp: { flex: [-25, 95], abd: mcpAbd, twist: [-8, 8] },
  Pip: { flex: [-5, 115], abd: NONE, twist: NONE },
  // Negative DIP flex is the hyperextension a full crimp forces.
  Dip: { flex: [-30, 85], abd: NONE, twist: NONE },
});
const fi = finger([-20, 22]);
const fm = finger([-16, 16]);
const fr = finger([-18, 14]);
const fl = finger([-30, 14]);

export const JOINT_LIMITS: Record<JointName, JointLimit> = {
  wrist: { flex: [-70, 80], abd: [-30, 20], twist: NONE },
  thumbCmc: { flex: [-20, 55], abd: [0, 70], twist: [-15, 50] },
  thumbMcp: { flex: [-10, 65], abd: [-8, 8], twist: [-10, 15] },
  thumbIp: { flex: [-20, 85], abd: NONE, twist: NONE },
  indexMcp: fi.Mcp,
  indexPip: fi.Pip,
  indexDip: fi.Dip,
  middleMcp: fm.Mcp,
  middlePip: fm.Pip,
  middleDip: fm.Dip,
  ringMcp: fr.Mcp,
  ringPip: fr.Pip,
  ringDip: fr.Dip,
  littleMcp: fl.Mcp,
  littlePip: fl.Pip,
  littleDip: fl.Dip,
};

export interface BoneDef {
  name: BoneName;
  parent: BoneName | null;
  /** Base of the bone in the parent's frame (right hand, bind pose). */
  position: readonly [number, number, number];
  /** Rest orientation relative to the parent; joint rotations apply after. */
  rest: Quaternion;
  /** Length along local +Y to the next joint (or the tip). */
  length: number;
  /** Glove tube radius at the base and the end of the bone. */
  radius: readonly [number, number];
}

const DEG = Math.PI / 180;
const radialSplay = (deg: number) => new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), deg * DEG);

/** Thumb rest frame: the metacarpal points radially, distally and a little
 *  palmar; the nail faces the thumb side and slightly back. */
function thumbFrame(): Quaternion {
  const y = new Vector3(-0.56, 0.74, -0.36).normalize();
  const z = new Vector3(-0.78, 0.0, 0.62);
  z.addScaledVector(y, -z.dot(y)).normalize();
  const x = new Vector3().crossVectors(y, z);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
}

interface FingerSpec {
  knuckle: [number, number, number];
  splay: number;
  lengths: [number, number, number];
  radius: number;
}

// Glove proportions: a medium hand, padded about 2 mm all round.
const FINGER_SPECS: Record<FingerName, FingerSpec> = {
  index: { knuckle: [-0.031, 0.094, 0.0], splay: 5, lengths: [0.043, 0.026, 0.023], radius: 0.0108 },
  middle: { knuckle: [-0.0105, 0.098, 0.0005], splay: 0, lengths: [0.047, 0.029, 0.024], radius: 0.0112 },
  ring: { knuckle: [0.0105, 0.094, 0.0], splay: -5, lengths: [0.044, 0.027, 0.023], radius: 0.0106 },
  little: { knuckle: [0.0295, 0.085, -0.001], splay: -11, lengths: [0.035, 0.021, 0.02], radius: 0.0094 },
};

function buildBones(): BoneDef[] {
  const id = () => new Quaternion();
  const bones: BoneDef[] = [
    { name: "forearm", parent: null, position: [0, 0, 0], rest: id(), length: 0.27, radius: [0.04, 0.05] },
    { name: "wrist", parent: "forearm", position: [0, 0, 0], rest: id(), length: 0.095, radius: [0.04, 0.046] },
    { name: "thumbCmc", parent: "wrist", position: [-0.021, 0.024, -0.007], rest: thumbFrame(), length: 0.046, radius: [0.0155, 0.0135] },
    { name: "thumbMcp", parent: "thumbCmc", position: [0, 0.046, 0], rest: id(), length: 0.032, radius: [0.0128, 0.0118] },
    { name: "thumbIp", parent: "thumbMcp", position: [0, 0.032, 0], rest: id(), length: 0.027, radius: [0.0116, 0.0104] },
  ];
  for (const f of FINGERS) {
    const s = FINGER_SPECS[f];
    const [l1, l2, l3] = s.lengths;
    const r = s.radius;
    bones.push(
      { name: `${f}Mcp`, parent: "wrist", position: s.knuckle, rest: radialSplay(s.splay), length: l1, radius: [r, r * 0.95] },
      { name: `${f}Pip`, parent: `${f}Mcp`, position: [0, l1, 0], rest: id(), length: l2, radius: [r * 0.95, r * 0.9] },
      { name: `${f}Dip`, parent: `${f}Pip`, position: [0, l2, 0], rest: id(), length: l3, radius: [r * 0.9, r * 0.86] },
    );
  }
  return bones;
}

/** Bones in parent-before-child order (index 0 is the forearm root). */
export const BONES: readonly BoneDef[] = buildBones();
export const BONE_INDEX: Record<BoneName, number> = Object.fromEntries(
  BONES.map((b, i) => [b.name, i]),
) as Record<BoneName, number>;

export function digitBones(d: DigitName): [JointName, JointName, JointName] {
  return d === "thumb" ? ["thumbCmc", "thumbMcp", "thumbIp"] : [`${d}Mcp`, `${d}Pip`, `${d}Dip`];
}

const clamp = (v: number, [lo, hi]: Range) => Math.min(hi, Math.max(lo, v));

/** Clamp a joint's angles to its anatomical range. */
export function clampAngles(joint: JointName, a: JointAngles): Required<JointAngles> {
  const l = JOINT_LIMITS[joint];
  return { flex: clamp(a.flex ?? 0, l.flex), abd: clamp(a.abd ?? 0, l.abd), twist: clamp(a.twist ?? 0, l.twist) };
}

const AX = new Vector3(1, 0, 0);
const AY = new Vector3(0, 1, 0);
const AZ = new Vector3(0, 0, 1);
const _qa = new Quaternion();
const _qb = new Quaternion();

/** The thumb CMC's axes, expressed in its rest frame. Flexion swings the
 *  thumb across the palm in the palm plane (about the palm normal);
 *  palmar abduction lifts it out of that plane, away from the palm. */
const THUMB_REST = thumbFrame();
const THUMB_AXIS = new Vector3(0, 1, 0).applyQuaternion(THUMB_REST);
const toThumbLocal = (v: Vector3) => v.applyQuaternion(THUMB_REST.clone().invert()).normalize();
const THUMB_FLEX_AXIS = toThumbLocal(new Vector3(0, 0, -1));
const THUMB_ABD_AXIS = toThumbLocal(new Vector3().crossVectors(THUMB_AXIS, new Vector3(0, 0, -1)));

/** Right-hand joint rotation in the bone's rest frame, after clamping.
 *  Fingers: abduction (about Z), then flexion (about -X), then twist (Y).
 *  Thumb CMC: flexion across the palm, then palmar abduction, then twist
 *  about the thumb's own axis (pronation, which turns the pad to face the
 *  fingers: opposition). */
export function jointQuaternion(joint: JointName, angles: JointAngles, out = new Quaternion()): Quaternion {
  const a = clampAngles(joint, angles);
  if (joint === "thumbCmc") {
    out.setFromAxisAngle(THUMB_FLEX_AXIS, a.flex * DEG);
    out.multiply(_qa.setFromAxisAngle(THUMB_ABD_AXIS, a.abd * DEG));
  } else {
    out.setFromAxisAngle(AZ, a.abd * DEG);
    out.multiply(_qa.setFromAxisAngle(AX, -a.flex * DEG));
  }
  return out.multiply(_qb.setFromAxisAngle(AY, a.twist * DEG));
}

/** Mirror a right-hand rotation into the left hand (reflection x -> -x). */
export function mirrorQuaternion(q: Quaternion, out = new Quaternion()): Quaternion {
  return out.set(q.x, -q.y, -q.z, q.w);
}
export function mirrorVector(v: Vector3, out = new Vector3()): Vector3 {
  return out.set(-v.x, v.y, v.z);
}

export type JointRotations = Record<JointName, Quaternion>;

export function identityRotations(): JointRotations {
  return Object.fromEntries(JOINTS.map((j) => [j, new Quaternion()])) as JointRotations;
}

export interface BoneTransform {
  position: Vector3;
  quaternion: Quaternion;
}

/** Forward kinematics in the right-hand palm frame (the palm bone at the
 *  origin with identity orientation; the wrist rotation is not applied). */
export function forwardKinematics(rot: JointRotations): Record<BoneName, BoneTransform> {
  const out = {} as Record<BoneName, BoneTransform>;
  for (const b of BONES) {
    if (b.name === "forearm") continue;
    if (b.name === "wrist") {
      out.wrist = { position: new Vector3(), quaternion: new Quaternion() };
      continue;
    }
    const p = out[b.parent!];
    const position = new Vector3(...b.position).applyQuaternion(p.quaternion).add(p.position);
    const quaternion = p.quaternion.clone().multiply(b.rest).multiply(rot[b.name as JointName]);
    out[b.name] = { position, quaternion };
  }
  return out;
}

/** Rest (bind) pose transforms, used to build the geometry. */
export function bindPose(): Record<BoneName, BoneTransform> {
  const fk = forwardKinematics(identityRotations());
  fk.forearm = { position: new Vector3(), quaternion: new Quaternion() };
  return fk;
}

export type ContactName = "palm" | `${DigitName}Pad` | `${FingerName}Mid`;

/** A contact point on the glove surface in the right-hand palm frame:
 *  digit pads (just short of the tip, on the palmar side), the palmar side
 *  of each middle phalanx (where a jug or rope sits), or the palm centre. */
export function contactPoint(fk: Record<BoneName, BoneTransform>, c: ContactName, out = new Vector3()): Vector3 {
  if (c === "palm") return out.set(0, 0.05, -0.02);
  const digit = c.endsWith("Pad") ? (c.slice(0, -3) as DigitName) : (c.slice(0, -3) as FingerName);
  const [, mid, dist] = digitBones(digit);
  const pad = c.endsWith("Pad");
  const bone = pad ? dist : mid;
  const def = BONES[BONE_INDEX[bone]];
  const t = fk[bone];
  const r = def.radius[1];
  const local = new Vector3(0, def.length * (pad ? 0.7 : 0.5), -r);
  return out.copy(local.applyQuaternion(t.quaternion).add(t.position));
}
