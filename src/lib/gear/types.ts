/**
 * Shared contracts for gear geometry and placement timelines.
 *
 * Units are metres and radians throughout. Vectors and quaternions are plain
 * tuples so the contract stays independent of three.js and serialisable.
 *
 * PLACEMENT FRAME. Every timeline works in the local frame of the feature it
 * places on, and consumers transform that frame into the world:
 *   origin  the placement point on the face (crack mouth, bolt hole, ice surface)
 *   +Z      out of the face, towards the climber
 *   +Y      up the face (against the direction of a fall)
 *   +X      across the face (right-handed: X = Y x Z)
 */

export type Vec3 = readonly [number, number, number];
/** Unit quaternion, three.js order (x, y, z, w). */
export type Quat = readonly [number, number, number, number];

/** Hand poses the hands builder knows (SPEC §13). */
export type HandPose =
  | "reach"
  | "grip"
  | "place-nut"
  | "squeeze-trigger"
  | "clip"
  | "pull-rope"
  | "open";

/**
 * Where a hand should be and how it should be turned, for the hands builder.
 * `position` is the point the palm/fingers act on (on the gear), in the
 * placement frame; `orientation` turns the hand's rest frame (palm facing
 * -Z into the face, fingers +Y) to the required grip; `phase` names the
 * timeline phase that produced it.
 */
export interface GripPoint {
  position: Vec3;
  orientation: Quat;
  phase: string;
  pose?: HandPose;
}

export interface Grips {
  left?: GripPoint;
  right?: GripPoint;
}

/** One phase of a placement: a named span of overall progress. */
export interface PhaseSpan<P extends string = string> {
  name: P;
  start: number;
  end: number;
}

/** A rigid piece pose in the placement frame. */
export interface Pose {
  position: Vec3;
  orientation: Quat;
}

/** What every timeline returns for a progress value 0..1. */
export interface PlacementFrame<P extends string, S> {
  progress: number;
  phase: P;
  /** 0..1 within the current phase. */
  phaseProgress: number;
  state: S;
  grips: Grips;
}

/** A point in a plane: the caller says which. */
export type Vec2 = readonly [number, number];
