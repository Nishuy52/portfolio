/** Where the icon on the wide mountain stands this frame, and its pose. Pure. */

import { type Limb, climbPose, mixPose, standPose, walkPose } from "./figure";
import { dot } from "./figureKit";
import type { Journey } from "./journey";
import { type Vec3, smoothstep } from "./math";
import { type Trail, keyOf } from "./trail";

/** World units per walking / climbing cycle: slower than life, so the steps
 *  read while scrolling. */
const STRIDE = 5.5;
const REACH = 3.4;

export interface IconPose {
  /** Between its feet, world. */
  feet: Vec3;
  /** +x of its limbs, world, level. */
  right: Vec3;
  limbs: readonly Limb[];
}

/** `right` is the camera's, level and of length 1. */
export function iconAt(j: Readonly<Journey>, trail: Trail, right: Vec3): IconPose {
  const feet = trail.at(j.trail);
  const next = trail.at(j.trail + 0.02);
  // The figure faces the way it is going.
  const back = j.gait === "walk" && dot(next.map((v, i) => v - feet[i]) as Vec3, right) < 0;
  const covered = trail.distanceAt(j.trail);
  const moving = j.gait === "walk" ? walkPose(covered / STRIDE, j.trail < keyOf("ridge")) : climbPose(covered / REACH);
  return {
    feet,
    right: back ? [-right[0], -right[1], -right[2]] : right,
    // Standing still with their back to the camera while it comes.
    limbs: mixPose(moving, standPose(j.frame === "end"), j.frame === "end" ? 1 : smoothstep(0, 0.12, j.firstPerson)),
  };
}
