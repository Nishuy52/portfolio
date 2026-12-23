/**
 * What other parts of the site put into the scene: the rigs at the stops
 * (lib/rigs/contract) and the climber's hands. Stand-ins until those land;
 * then this file only re-exports theirs.
 */

import type { RigFrame, SampleRig, StopId, StopRigProps } from "@/lib/rigs/contract";
import { getFace } from "@/lib/scene/climbView";
import { onStage } from "@/lib/scene/face";
import type { Journey } from "@/lib/scene/journey";
import { type Vec3 } from "@/lib/scene/math";
import { getRidge, siteFeatures } from "@/lib/scene/placements";

/** Cards of the "On lead" section: which features the ridge stops are on. */
const LEADS = 4;

/** No gear: the rope runs just off the feature once the piece would be in. */
export const sampleRig: SampleRig = (id, progress): RigFrame => {
  if (progress < 0.7) return { grips: {}, ropeOut: null, ropeIn: null };
  if (id === "last-belay") {
    const at = getRidge().stance.masterPoint;
    return { grips: {}, ropeOut: at, ropeIn: [at[0], at[1] - 0.12, at[2]] };
  }
  const [f] = siteFeatures(id, getFace(), LEADS);
  const at = f.position.map((v, i) => v + 0.12 * f.normal[i]) as Vec3;
  const [x, y, z] = id.startsWith("p") || id === "simul-glacier" ? onStage(at) : at;
  return { grips: {}, ropeOut: [x, y, z], ropeIn: [x, y - 0.03, z] };
};

export const loadRig: (id: StopId) => Promise<void> = async () => {};

export const StopRig: (props: StopRigProps) => null = () => null;

export interface JourneyHandsProps {
  frame: () => { journey: Readonly<Journey>; stop: StopId | null; stopProgress: number; clearLeftOf?: number };
  quality: "full" | "lite";
}
export const JourneyHands: (props: JourneyHandsProps) => null = () => null;
