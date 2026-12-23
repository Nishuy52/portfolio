/**
 * The stops to place gear, for what is mounted at them (lib/rigs/contract):
 * how far each one is, and which are near enough to be drawn. Pure.
 */

import type { RigFrame, StopId } from "@/lib/rigs/contract";
import { onStage } from "./face";
import type { Ground, Journey, PlacementRange, Schedule } from "./journey";
import { type Vec3, clamp01 } from "./math";
import { WALL_SITES, getRidge, ridgePlan } from "./placements";

export interface StopsNow {
  /** 0..1 through each stop: 0 before it, 1 after it. */
  progress: Readonly<Partial<Record<StopId, number>>>;
  /** The one the leader is at. */
  current: StopId | null;
  /** Near enough to be seen, or soon to be. */
  near: readonly StopId[];
  /** Reached on this ground, the newest first: what the rope runs through. */
  passed: readonly StopId[];
}
export const NO_STOPS: StopsNow = { progress: {}, current: null, near: [], passed: [] };

/** Gear is made ready this many screens ahead. */
export const READY_SCREENS = 1.5;
/** And gone from view this far behind, metres. */
const BEHIND = 5;

function groundsOf(id: StopId): readonly Ground[] {
  if (id === "simul-glacier") return ["lower-wall", "glacier"];
  if (id in WALL_SITES) return [id < "p4" ? "lower-wall" : "upper-wall"];
  return ["ridge"];
}

function siteOf(id: StopId, cards: number): Vec3 {
  if (id === "last-belay") return getRidge().flake.position;
  if (id in WALL_SITES) {
    const { u, v } = WALL_SITES[id as keyof typeof WALL_SITES];
    return onStage([u, v, 0]);
  }
  const { capture, sites } = ridgePlan(cards);
  return [capture, ...sites].find((s) => s.id === id)!.feature.position;
}

export function stopsAt(p: number, { placements, leads }: Pick<Schedule, "placements" | "leads">, screen: number, journey: Pick<Journey, "ground" | "eye">): StopsNow {
  const through = ({ from, to }: PlacementRange) => (to > from ? clamp01((p - from) / (to - from)) : p >= from ? 1 : 0);
  const away = (id: StopId) => Math.hypot(...siteOf(id, leads.length).map((v, i) => v - journey.eye[i]));
  return {
    progress: Object.fromEntries(placements.map((r) => [r.id, through(r)])),
    current: placements.find(({ from, to }) => p >= from && p <= to)?.id ?? null,
    near: placements.filter(({ id, from, to }) => p > from - READY_SCREENS * screen && (p <= to || away(id) < BEHIND)).map((r) => r.id),
    passed: placements.filter(({ id, from }) => p > from && groundsOf(id).includes(journey.ground)).map((r) => r.id).reverse(),
  };
}

/** Nothing held, and no rope through it: a rig that is not there yet. */
export const EMPTY_RIG: RigFrame = { grips: {}, ropeOut: null, ropeIn: null };
