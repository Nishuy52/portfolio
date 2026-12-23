/**
 * What the 3D scene is showing right now, for the layers that go into it
 * later (hands, gear, rope): the face the climber is on, and where along the
 * journey the damped camera is this frame. Read `getJourney()` inside
 * useFrame; for "which pitch is on screen" use climbSegment.ts instead.
 */

import { type Face, createFace } from "./face";
import { type Journey, journeyAt } from "./journey";
import { DEFAULT_LAYOUT } from "./route";
import { NO_STOPS, type StopsNow } from "./stops";

let face: Face | undefined;
/** The generated wall, shared by everything that touches it. */
export function getFace(): Face {
  return (face ??= createFace());
}

/** One frame of the scene, as drawn (already damped). */
export interface SceneNow {
  journey: Readonly<Journey>;
  stops: StopsNow;
  /** The camera is the climber's eye. */
  inside: boolean;
  /** Gear and rope can be seen: always from inside, and at the end until the
   *  climber is small. */
  gear: boolean;
  /** A card is being read on the left: hands keep right of this, -1..1
   *  across the frame. */
  clearLeftOf?: number;
}
let now: SceneNow = { journey: journeyAt(0, DEFAULT_LAYOUT), stops: NO_STOPS, inside: false, gear: false };
export function getScene(): Readonly<SceneNow> {
  return now;
}
export function getJourney(): Readonly<Journey> {
  return now.journey;
}
export function setScene(next: SceneNow): void {
  now = next;
}
