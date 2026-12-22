/**
 * The segment of the climb currently in view ("p3", "glacier", ...), as
 * worked out by the 3D scene from the measured page layout. A tiny external
 * store, like the time-of-day one, so the gear and rope layers (phases 4–5)
 * can follow the route without their own scroll listener.
 */

import { useSyncExternalStore } from "react";
import type { SegmentId } from "./route";

type Listener = (segment: SegmentId) => void;

let current: SegmentId = "approach";
const listeners = new Set<Listener>();

export function getClimbSegment(): SegmentId {
  return current;
}

export function setClimbSegment(next: SegmentId): void {
  if (next === current) return;
  current = next;
  listeners.forEach((l) => l(next));
}

export function subscribeClimbSegment(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useClimbSegment(): SegmentId {
  return useSyncExternalStore(subscribeClimbSegment, getClimbSegment, () => "approach");
}
