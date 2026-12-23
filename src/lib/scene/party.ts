/**
 * Who is on the stage while the camera comes and goes: at the foot of P1 the
 * leader with their belayer, at the last belay the leader alone (the second
 * is still below). Each is one drawing, so one draw call apiece for wash,
 * outline and ink.
 */

import { drawBelayer } from "./belayer";
import { type ClimberPose, LEADER_AT_FOOT, drawClimber, drawClimberFace } from "./climberModel";
import { placed, together } from "./figureKit";
import type { Drawing } from "./scenery";

export interface Party extends Drawing {
  /** How much of each index list to draw once the camera is inside the
   *  leader's head: everything but their face, which comes last. */
  inside: { surface: number; strokes: number };
}

/** "reach" is in stage metres; "belay" has the leader's eye at its origin. */
export function drawParty(pose: ClimberPose): Party {
  const [body, face] = [drawClimber(pose), drawClimberFace()];
  const all = pose === "belay" ? [body, face] : [placed(body, LEADER_AT_FOOT), drawBelayer(), placed(face, LEADER_AT_FOOT)];
  const drawing = together(all);
  return { ...drawing, inside: { surface: drawing.surface.index.length - face.surface.index.length, strokes: drawing.strokes.index.length - face.strokes.index.length } };
}
