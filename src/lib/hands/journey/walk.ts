/** For the tests and the preview: the hands anywhere on a page laid out as on a desktop. */

import type { SampleRig, StopId } from "@/lib/rigs/contract";
import { getFace } from "@/lib/scene/climbView";
import { onStage } from "@/lib/scene/face";
import { type Journey, journeyAt, scheduleOf, turnFor } from "@/lib/scene/journey";
import { type Vec3, lerp, smoothstep } from "@/lib/scene/math";
import { getRidge, siteFeatures } from "@/lib/scene/placements";
import { walkPage } from "@/lib/scene/testPage";
import type { Side } from "../skeleton";
import { type HandsPlan, unpackPlan } from "./plan";
import { PLAN } from "./planData";
import { type JourneyHand, handsAt, progressAt } from "./sample";

/** Gear held at every stop about as the real rigs have it: the right hand
 *  brings it from the hip to the rock and lets go; at the belays both hands
 *  end on the rope. */
export const pretendRig: SampleRig = (id, p) => {
  const none = { grips: {}, ropeOut: null, ropeIn: null };
  if (p <= 0) return none;
  const last = id === "last-belay", belay = id.endsWith("-belay");
  const f = last ? { position: getRidge().stance.masterPoint, normal: [0, 0, 1] as Vec3 } : siteFeatures(id, getFace(), 4)[0];
  const out = f.position.map((v, i) => v + 0.1 * f.normal[i]) as Vec3;
  const at = id.startsWith("p") || id === "simul-glacier" ? onStage(out) : out;
  const up = smoothstep(0, 0.3, p);
  const from = hipAt(id);
  const grip = (dx: number, dy: number, pose: string) => ({ position: [lerp(from[0], at[0], up) + dx, lerp(from[1], at[1], up) + dy, lerp(from[2], at[2], up)] as Vec3, orientation: [0, 0, 0, 1] as const, phase: "set", pose });
  const right = grip(0.03, -0.12 * Math.sin(3 * p), p < 0.5 ? "place-nut" : "clip");
  return { ...none, grips: belay ? { right, ...(p > (last ? 0.2 : 0.6) && { left: grip(-0.1, 0.02, "pull-rope") }) } : p < 0.976 ? { right } : {} };
};

/** Below and before the eye, half-way through the stop. */
const hips = new Map<StopId, Vec3>();
function hipAt(id: StopId): Vec3 {
  let hip = hips.get(id);
  if (!hip) {
    const { layout } = walkPage(900);
    const { from, to } = scheduleOf(layout).placements.find((q) => q.id === id)!;
    const { eye, heading, aside } = journeyAt((from + to) / 2, layout);
    hips.set(id, (hip = [eye[0] - 0.12 * Math.sin(heading + aside), eye[1] - 0.72, eye[2] - 0.12 * Math.cos(heading + aside)]));
  }
  return hip;
}

export interface Walk {
  /** Height of the page to scroll, pixels. */
  px: number;
  journeyAt(p: number): Journey;
  handsAt(p: number): { journey: Journey; stop: StopId | null; hands: Record<Side, JourneyHand> };
}

export function walkOf(view: { width: number; height: number }, rig: SampleRig = pretendRig, page: Pick<ReturnType<typeof walkPage>, "layout" | "scrollMax"> = walkPage(view.height), plan: HandsPlan = unpackPlan(PLAN)): Walk {
  const { layout, scrollMax } = page;
  const { placements } = scheduleOf(layout);
  return {
    px: scrollMax,
    journeyAt: (p) => journeyAt(p, layout),
    handsAt(p) {
      const journey = journeyAt(p, layout);
      const now = placements.find(({ from, to }) => p >= from && p <= to);
      const stop = now?.id ?? null;
      const progress = progressAt(journey, stop, now ? (p - now.from) / (now.to - now.from) : 0, Object.fromEntries(placements.map((q) => [q.id, p > q.to ? 1 : 0])));
      return { journey, stop, hands: handsAt({ journey, turnYaw: turnFor(view, journey.ground).yaw, progress, rig }, plan) };
    },
  };
}
