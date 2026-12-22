/** Shared plumbing for placement timelines. */

import { clamp, handQuat, phaseAt, phaseProgress } from "./math";
import type { GripPoint, HandPose, PhaseSpan, PlacementFrame, Vec3 } from "./types";

type Grip = Omit<GripPoint, "phase">;

/** Build one frame: `at(phase)` is that phase's own progress, 0 before it and 1 after. */
export function timelineFrame<P extends string, S>(
  table: readonly PhaseSpan<P>[],
  progress: number,
  build: (at: (name: P) => number) => { state: S; left?: Grip | null; right?: Grip | null },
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

/** A hand on the gear: where, which way the palm faces, which way the fingers point. */
export const grip = (position: Vec3, palm: Vec3, fingers: Vec3, pose: HandPose): Grip => ({ position, orientation: handQuat(palm, fingers), pose });
