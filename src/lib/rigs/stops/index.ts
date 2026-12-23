/** Every stop, worked out in full. For the bake and the tests only: the page plays back what they wrote. */

import type { StopId } from "../contract";
import type { Stop } from "../model";
import { lastBelay } from "./lastBelay";
import { protection } from "./protection";
import { ridgeCapture } from "./ridgeCapture";

export const STOPS: Partial<Record<StopId, () => Stop>> = {
  "simul-ridge": ridgeCapture,
  "last-belay": lastBelay,
  "p1-protection": () => protection("p1-protection"),
  "p2-protection": () => protection("p2-protection"),
  "p3-protection": () => protection("p3-protection"),
  "p4-protection": () => protection("p4-protection"),
  "p5-protection": () => protection("p5-protection"),
};
