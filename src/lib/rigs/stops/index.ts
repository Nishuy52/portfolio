/** Every stop, worked out in full. For the bake and the tests only: the page plays back what they wrote. */

import type { StopId } from "../contract";
import type { Stop } from "../model";
import { lastBelay } from "./lastBelay";
import { ridgeCapture } from "./ridgeCapture";

export const STOPS: Partial<Record<StopId, () => Stop>> = {
  "simul-ridge": ridgeCapture,
  "last-belay": lastBelay,
};
