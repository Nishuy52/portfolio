/** Where the climber's eye is at each stop, and which way it looks. From the journey's own path. */

import { quatRotate, vSub } from "@/lib/gear/math";
import type { Climber } from "@/lib/gear/slingOver";
import type { Vec3 } from "@/lib/gear/types";
import { journeyAt, scheduleOf } from "@/lib/scene/journey";
import { walkPage } from "@/lib/scene/testPage";
import type { StopId } from "../contract";
import type { Frame } from "../model";

/** The page the rigs are worked out for. Where the eye stands at a stop does not hang on it. */
export const LAYOUT = walkPage(900).layout;
export const RANGES = scheduleOf(LAYOUT).placements;

/** Standing upright: they lean in over the work from there, their feet and the harness staying put. */
export function eyeAt(id: StopId, share = 0.5): { eye: Vec3; yaw: number; pitch: number } {
  const { from, to } = RANGES.find((r) => r.id === id)!;
  const j = journeyAt(from + (to - from) * share, LAYOUT);
  return { eye: vSub(j.eye, j.leaning), yaw: j.heading + j.aside, pitch: j.pitch };
}

/** The climber at a slung block while the sling goes round it, seen from its frame. */
export function slinger(id: StopId, rock: Frame): Climber {
  const { from, to } = RANGES.find((r) => r.id === id)!, { eye, heading, aside } = journeyAt(from + (to - from) * SLUNG_AT, LAYOUT);
  const [x, y, z, w] = rock.pose.orientation, back = (p: Vec3) => quatRotate([-x, -y, -z, w], p);
  return { eye: back(vSub(eye, rock.pose.position)), forward: back([-Math.sin(heading + aside), 0, -Math.cos(heading + aside)]) };
}
/** By this share of the stop the climber leans in over the block. */
const SLUNG_AT = 0.3;

/** How long a stop lasts, in screens of scroll. */
export function screensOf(id: StopId): number {
  const { from, to } = RANGES.find((r) => r.id === id)!;
  return (to - from) / LAYOUT.screen;
}
