/** Which parts of the first-person ground can be seen from where the climber
 *  is. The mesh of a part and its pen work always come and go together. */

import { FACE_V, WALL_BREAK, WALL_TOP } from "./face";
import type { Journey } from "./journey";
import type { LandmarkId } from "./landmarks";

export type GroundSet = "scenery" | "foot" | "glacier" | "massif" | "ridge" | "ridge-far" | LandmarkId;

/** The lip of a wall can be in view from this far below it. */
const LIP_IN_VIEW = 3.2;
/** And the foot of the upper one from this far above it. */
const FOOT_IN_VIEW = 7;
const GROUND_IN_VIEW = 7.5;

export function groundInView({ ground, eye, turn }: Readonly<Journey>) {
  const onWall = ground === "lower-wall" || ground === "upper-wall";
  const lip = ground === "lower-wall" ? WALL_BREAK.v : WALL_TOP;
  // Climbing off the scramble, it is still in view below.
  const footShows = ground === "upper-wall" && eye[1] < WALL_BREAK.v + WALL_BREAK.rise + FOOT_IN_VIEW;
  const lipShows = onWall && eye[1] > lip - LIP_IN_VIEW;
  return {
    // Squarely at the wall there is nothing else in the frame.
    scenery: !onWall || turn !== 0 || lipShows,
    // The ground at the foot, until the climber is well above it.
    foot: ground === "lower-wall" && eye[1] < GROUND_IN_VIEW,
    // Behind the climber on the upper wall, and below the ridge.
    glacier: ground === "glacier" || (ground === "lower-wall" && lipShows) || (ground === "upper-wall" && turn !== 0) || footShows || ground === "ridge",
    massif: ground === "glacier" || lipShows || footShows || (ground === "upper-wall" && turn !== 0) || ground === "ridge",
    ridge: ground === "ridge" || (ground === "upper-wall" && lipShows),
    // From the glacier it is the skyline, drawn with fewer strokes.
    "ridge-far": ground === "glacier" || (ground === "lower-wall" && lipShows),
    // Each landmark only while its own look can show it.
    aiguille: ground === "lower-wall" && turn < 0,
    "ice-dagger": ground === "upper-wall" && turn < 0,
    serac: ground === "upper-wall" && turn > 0 && eye[1] > 25.5 + WALL_BREAK.rise,
    /** From across the glacier all of the upper wall is in view. */
    upperWall: ground === "glacier" || (ground === "lower-wall" && lipShows),
    /** v of the wall the climber is on. */
    wallFrom: ground === "lower-wall" ? FACE_V.from : onWall ? WALL_BREAK.v : Infinity,
    wallTo: ground === "lower-wall" ? WALL_BREAK.v : FACE_V.to,
  };
}
