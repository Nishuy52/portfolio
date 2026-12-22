/**
 * The page as a route: its segments, and where each one sits in scroll
 * progress. Pure: the scene measures the page layout and feeds it in, so the
 * same functions drive the camera plan (journey.ts), the "current segment"
 * store (climbSegment.ts) and the tests.
 */

import { clamp01 } from "./math";
import type { FaceTerrain } from "./face";
import type { KeyWaypoint } from "./trail";

/** Page segments in order, matching the `id`s of the `data-segment` sections. */
export const SEGMENT_IDS = [
  "approach",
  "base",
  "p1",
  "p2",
  "p3",
  "glacier",
  "p4",
  "p5",
  "on-lead",
  "still-climbing",
] as const;

export type SegmentId = (typeof SEGMENT_IDS)[number];

export type SegmentTerrain = FaceTerrain | "glacier" | "ridge";

/** The ground of each part of the climb (SPEC §16b), in page order. */
export const SEGMENT_TERRAIN: Partial<Record<SegmentId, SegmentTerrain>> = {
  p1: "rock",
  p2: "rock",
  p3: "mixed",
  glacier: "glacier",
  p4: "mixed",
  p5: "ice",
  "on-lead": "ridge",
};

/** Which leg of the trail each part of the climb is, on the wide mountain. */
export const SEGMENT_LEG = {
  p1: ["foot", "mixed"],
  p2: ["foot", "mixed"],
  p3: ["mixed", "glacier-in"],
  glacier: ["glacier-in", "glacier-out"],
  p4: ["glacier-out", "ice"],
  p5: ["ice", "ridge"],
  "on-lead": ["ridge", "last-belay"],
} as const satisfies Partial<Record<SegmentId, readonly [KeyWaypoint, KeyWaypoint]>>;

/** Where a segment is in scroll progress (0..1). */
export interface SegmentStop {
  id: SegmentId;
  /** Its top edge meets the middle of the viewport. */
  from: number;
  /** It is centred in the viewport. */
  at: number;
  /** Its bottom edge meets the middle of the viewport. */
  to: number;
}

export interface RouteLayout {
  stops: readonly SegmentStop[];
  /** One viewport height of scrolling, as progress. */
  screen: number;
}

/** Evenly spaced stops, used until the page layout has been measured. */
export const DEFAULT_LAYOUT: RouteLayout = {
  stops: SEGMENT_IDS.map((id, i) => {
    const n = SEGMENT_IDS.length - 1;
    return { id, from: clamp01((i - 0.5) / n), at: i / n, to: clamp01((i + 0.5) / n) };
  }),
  screen: 1 / (SEGMENT_IDS.length - 1),
};

export interface SegmentBox {
  id: string;
  /** Document-relative top and height of the section, in px. */
  top: number;
  height: number;
}

function isSegmentId(id: string): id is SegmentId {
  return (SEGMENT_IDS as readonly string[]).includes(id);
}

/** Layout from the measured sections. Unknown ids are ignored; stops are in
 *  route order and monotonic. Falls back to DEFAULT_LAYOUT unless every
 *  segment was found and the page scrolls. */
export function layoutFromBoxes(boxes: readonly SegmentBox[], viewportHeight: number, scrollMax: number): RouteLayout {
  if (scrollMax <= 0) return DEFAULT_LAYOUT;
  const at = (y: number) => clamp01((y - viewportHeight / 2) / scrollMax);
  const stops = boxes
    .filter((b): b is SegmentBox & { id: SegmentId } => isSegmentId(b.id))
    .map((b) => ({ id: b.id, from: at(b.top), at: at(b.top + b.height / 2), to: at(b.top + b.height) }))
    .sort((a, b) => SEGMENT_IDS.indexOf(a.id) - SEGMENT_IDS.indexOf(b.id));
  if (new Set(stops.map((s) => s.id)).size !== SEGMENT_IDS.length) return DEFAULT_LAYOUT;
  // The first segment is framed at the top of the page and the last at the
  // bottom, whatever their size.
  stops[0].from = stops[0].at = 0;
  stops[stops.length - 1].at = stops[stops.length - 1].to = 1;
  let last = 0;
  for (const s of stops) {
    s.from = last = Math.max(last, s.from);
    s.at = last = Math.max(last, s.at);
    s.to = last = Math.max(last, s.to);
  }
  return { stops, screen: viewportHeight / scrollMax };
}

/** Segment nearest to `progress` (the one most in view). */
export function segmentAt(progress: number, { stops }: RouteLayout): SegmentId {
  const p = clamp01(progress);
  let best = stops[0];
  for (const s of stops) if (Math.abs(s.at - p) < Math.abs(best.at - p)) best = s;
  return best.id;
}

/** Coarse progress for the lite scene: the current segment's own stop. */
export function steppedProgressAt(progress: number, layout: RouteLayout): number {
  const id = segmentAt(progress, layout);
  return layout.stops.find((s) => s.id === id)!.at;
}
