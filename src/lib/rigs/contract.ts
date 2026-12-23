/**
 * What the scene, the gear rigs and the hands agree on for the journey.
 *
 * Everything is in stage metres (x right, y up, -z into the mountain), in
 * plain tuples so that it can be baked to a file. A stop's `progress` runs
 * 0 to 1 over its range in `scheduleOf(layout).placements`, and is held at
 * 0 before it and at 1 after it: the gear stays where it was placed.
 *
 *   scene   works out progress from scroll, mounts both, draws the rope away
 *           from the stops, and joins it to `ropeIn` and `ropeOut`
 *   rigs    `StopRig`: the gear, slings and nearby rope of one stop
 *   hands   follow `grips` at a stop, and climb in between
 */

import type { Grips, Vec3 } from "@/lib/gear";
import type { PlacementRange } from "@/lib/scene/journey";

export type StopId = PlacementRange["id"];

/** One stop at one moment. */
export interface RigFrame {
  /** Where each hand holds the gear or rope. A missing hand is free, and
   *  stays on the rock. */
  grips: Grips;
  /** The climber's rope where it leaves this rig towards the climber's own
   *  tie-in, and towards the second. Null while it does not run through. */
  ropeOut: Vec3 | null;
  ropeIn: Vec3 | null;
}

export type SampleRig = (id: StopId, progress: number) => RigFrame;

/** Props of `<StopRig>` in src/components/rigs/StopRig.tsx. It is mounted in
 *  the stage group, and draws nothing at progress 0 unless the gear is
 *  already there (the bolt hanger). */
export interface StopRigProps {
  id: StopId;
  /** Read every frame, so that scrolling does not re-render React. */
  progress: () => number;
  quality: "full" | "lite";
}
