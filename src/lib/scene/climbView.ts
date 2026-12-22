/**
 * What the 3D scene is showing right now, for the layers that go into it
 * later (hands, gear, rope): the face the climber is on, and where along the
 * journey the damped camera is this frame. Read `getJourney()` inside
 * useFrame; for "which pitch is on screen" use climbSegment.ts instead.
 */

import { type Face, createFace } from "./face";
import { type Journey, journeyAt } from "./journey";
import { DEFAULT_LAYOUT } from "./route";

let face: Face | undefined;
/** The generated wall, shared by everything that touches it. */
export function getFace(): Face {
  return (face ??= createFace());
}

let journey: Journey = journeyAt(0, DEFAULT_LAYOUT);
/** The journey as drawn this frame (already damped). */
export function getJourney(): Readonly<Journey> {
  return journey;
}
export function setJourney(next: Journey): void {
  journey = next;
}
