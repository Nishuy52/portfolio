/**
 * One number for how far along the route the climber is, whatever the size
 * of the page: metres climbed and walked by the eye. It only ever grows with
 * the scroll, and stands still where the climber does. Everything the hands
 * do between the stops hangs on it.
 */

import { CLIMBER_EYE } from "@/lib/scene/climberModel";
import { WALL_BREAK } from "@/lib/scene/face";
import type { Journey } from "@/lib/scene/journey";
import { clamp } from "@/lib/scene/math";
import { CREST_Y } from "@/lib/scene/massif";

/** In to the foot of the upper wall; nearer than this the eye only sways. */
const ACROSS = WALL_BREAK.setback - 0.85;
/** The eye standing where the ridge is gained. */
const GAINED = CREST_Y + CLIMBER_EYE;

/** Route metres at a height of the eye on the lower wall, at a distance from
 *  the lip on the glacier, at a height on the upper wall, along the ridge. */
export const ON_RIDGE = GAINED + ACROSS;

export function routeAt({ eye, leaning, along, ground }: Pick<Journey, "eye" | "leaning" | "along" | "ground">): number {
  if (ground === "ridge" && along > 0) return ON_RIDGE + along;
  // Leaning in to the work is no way gained.
  return Math.min(eye[1] - leaning[1], GAINED) + clamp(leaning[2] - eye[2], 0, ACROSS);
}
export const upperRoute = (y: number) => y + ACROSS;
