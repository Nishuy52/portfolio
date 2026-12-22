/**
 * Adapter from the gear builder's grip points to hand targets.
 *
 * The gear timelines say where a hand acts, which way the palm faces and the
 * fingers point, a coarse pose name and the phase. The fine pose follows
 * from the phase: "grip" on an ice screw is a palm on its head while it
 * starts and a pinch on the crank while it drives.
 */

import { Matrix4, Quaternion, Vector3 } from "three";
import type { GripTarget } from "./ik";
import { POSES, type PoseName } from "./poses";
import type { Side } from "./skeleton";

/** Structurally the gear library's GripPoint (src/lib/gear/types.ts). */
export interface GearGripPoint {
  position: readonly [number, number, number];
  orientation: readonly [number, number, number, number];
  phase: string;
  pose?: string;
}

/** What is being placed, when the caller knows: settles shared phase names. */
export type GearKind = "nut" | "cam" | "tricam" | "hex" | "ice-screw" | "draw" | "rope-clip" | "horn-sling" | "pulley" | "locker";

/** The gear library's coarse poses. */
const COARSE: Record<string, PoseName> = {
  reach: "reach",
  open: "rest",
  grip: "slingPinch",
  "place-nut": "nutPinch",
  "squeeze-trigger": "camTrigger",
  clip: "ropeClip",
  "pull-rope": "ropeFist",
};

/** Phases whose pose is finer than the coarse name, by piece. */
const PHASES: Partial<Record<GearKind, Record<string, PoseName>>> = {
  nut: { set: "slingTug" },
  cam: { approach: "camLoose", "let-go": "slingPinch", test: "slingTug" },
  tricam: { approach: "slingPinch", insert: "slingPinch", set: "slingTug", test: "slingTug" },
  hex: { approach: "slingPinch", insert: "slingPinch", set: "slingTug", test: "slingTug" },
  "ice-screw": { approach: "screwPalm", start: "screwPalm", "crank-open": "screwCrank", drive: "screwCrank", "crank-fold": "screwCrank", release: "screwCrank" },
  draw: { unclip: "gatePress", drop: "gatePress", extend: "slingTug" },
  "horn-sling": { thread: "slingThread", tug: "slingTug", set: "slingTug" },
  locker: { screw: "sleeveTwist", lock: "sleeveTwist" },
  pulley: { open: "platePush", close: "platePush" },
};

/** Phase names only one piece uses: enough to recognise it without a kind. */
const TELLTALE: Record<string, GearKind> = {
  start: "ice-screw",
  "crank-open": "ice-screw",
  drive: "ice-screw",
  "crank-fold": "ice-screw",
  retract: "cam",
  test: "cam",
  "let-go": "cam",
  unclip: "draw",
  drop: "draw",
  extend: "draw",
};

const isPose = (name: string): name is PoseName => name in POSES;

/** The hand pose for a gear grip point. */
export function poseForGrip(g: Pick<GearGripPoint, "phase" | "pose">, kind?: GearKind): PoseName {
  if (g.pose && isPose(g.pose) && g.pose !== "reach") return g.pose;
  const piece = kind ?? TELLTALE[g.phase];
  return (piece && PHASES[piece]?.[g.phase]) ?? (g.pose ? COARSE[g.pose] : undefined) ?? "slingPinch";
}

const basis = (x: Vector3, y: Vector3, z: Vector3) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const minus = (v: Vector3) => v.clone().negate();

/**
 * The contract's palm and fingers say how a hand lies along the gear; where
 * nobody would hold it that way, this turns it, in the grip's own frame, to
 * the way a hand really comes at it.
 */
function turnFor(pose: PoseName, side: Side): Quaternion | null {
  switch (pose) {
    // Contract: palm up the stem, fingers across the trigger bar. Hand:
    // fingers up the stem, palm to the rock, tipped back a little so that
    // the bent fingers pull straight down the stem.
    case "camTrigger":
    case "camLoose":
      return basis(minus(Y), minus(Z), X).multiply(new Quaternion().setFromAxisAngle(X, 0.31));
    // Contract: fingers along the wire or sling. Hand: across it, fingers to
    // the rock, thumb side towards the piece, so it hangs through the fist.
    case "nutPinch":
    case "slingPinch":
    case "slingTug":
    case "ropeFist":
      return side === "right" ? basis(minus(Y), X, Z) : basis(Y, X, minus(Z));
    default:
      return null;
  }
}

/** Hand target for a gear grip point, in the frame the grip point is in.
 *  `frame` (the placement's pose in the wall or world) carries it out. */
export function fromGripPoint(g: GearGripPoint, opts: { side?: Side; kind?: GearKind; frame?: { position: Vector3; quaternion: Quaternion } } = {}): GripTarget {
  const position = new Vector3(...g.position);
  const quaternion = new Quaternion(...g.orientation).normalize();
  const pose = poseForGrip(g, opts.kind);
  const turn = turnFor(pose, opts.side ?? "right");
  if (turn) quaternion.multiply(turn);
  if (opts.frame) {
    position.applyQuaternion(opts.frame.quaternion).add(opts.frame.position);
    quaternion.premultiply(opts.frame.quaternion);
  }
  return { position, quaternion, pose, phase: g.phase };
}

/** Hand orientation from the way the palm faces and the fingers point. */
export function handFacing(palm: Vector3, fingers: Vector3, out = new Quaternion()): Quaternion {
  const z = palm.clone().negate().normalize();
  const y = fingers.clone().addScaledVector(z, -fingers.dot(z)).normalize();
  return out.setFromRotationMatrix(new Matrix4().makeBasis(new Vector3().crossVectors(y, z), y, z));
}
