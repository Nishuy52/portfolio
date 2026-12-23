/**
 * What other parts of the site put into the scene: the rigs at the stops
 * (lib/rigs/contract) and the climber's hands. Stand-ins until those land;
 * then this file only re-exports theirs.
 */

import type { SampleRig, StopId, StopRigProps } from "@/lib/rigs/contract";
import type { Journey } from "@/lib/scene/journey";

/** No gear, so no rope through it. */
export const sampleRig: SampleRig = () => ({ grips: {}, ropeOut: null, ropeIn: null });

/** Metres of rope taken in through its hitch so far. */
export const ropeTaken: (id: StopId, progress: number) => number = () => 0;

export const loadRig: (id: StopId) => Promise<void> = async () => {};

export const StopRig: (props: StopRigProps) => null = () => null;

export interface JourneyHandsProps {
  frame: () => { journey: Readonly<Journey>; stop: StopId | null; stopProgress: number; clearLeftOf?: number };
  quality: "full" | "lite";
}
export const JourneyHands: (props: JourneyHandsProps) => null = () => null;
