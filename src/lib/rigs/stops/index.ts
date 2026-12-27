/** Every stop, worked out in full. For the bake and the tests only: the page plays back what they wrote. */

import type { StopId } from "../contract";
import type { Stop } from "../model";
import { glacierBolt } from "./glacier";
import { lastBelay } from "./lastBelay";
import { belayRig } from "./belay";
import { protection } from "./protection";
import { ridgeCam, slungHorn } from "./ridge";
import { ridgeCapture } from "./ridgeCapture";

export const STOPS: Partial<Record<StopId, () => Stop>> = {
  "simul-ridge": ridgeCapture,
  "last-belay": lastBelay,
  "simul-glacier": glacierBolt,
  "ridge-placement-1": slungHorn,
  "ridge-placement-2": ridgeCam,
  "p2-belay": () => belayRig("p2-belay").stop,
  "p1-protection": () => protection("p1-protection"),
  "p1-protection-2": () => protection("p1-protection-2"),
  "p2-protection": () => protection("p2-protection"),
  "p3-protection": () => protection("p3-protection"),
  "p3-protection-2": () => protection("p3-protection-2"),
  "p4-protection": () => protection("p4-protection"),
  "p4-protection-2": () => protection("p4-protection-2"),
  "p5-protection": () => protection("p5-protection"),
  "p5-protection-2": () => protection("p5-protection-2"),
  "p5-protection-3": () => protection("p5-protection-3"),
};
