/** Where the climber's eye is at each stop, and which way it looks. From the journey's own path. */

import type { Vec3 } from "@/lib/gear/types";
import { journeyAt, scheduleOf } from "@/lib/scene/journey";
import { walkPage } from "@/lib/scene/testPage";
import type { StopId } from "../contract";

/** The page the rigs are worked out for. Where the eye stands at a stop does not hang on it. */
export const LAYOUT = walkPage(900).layout;
export const RANGES = scheduleOf(LAYOUT).placements;

export function eyeAt(id: StopId, share = 0.5): { eye: Vec3; yaw: number; pitch: number } {
  const { from, to } = RANGES.find((r) => r.id === id)!;
  const j = journeyAt(from + (to - from) * share, LAYOUT);
  return { eye: j.eye, yaw: j.heading + j.aside, pitch: j.pitch };
}
