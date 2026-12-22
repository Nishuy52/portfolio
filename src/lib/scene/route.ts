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

/** A card's top and bottom edge, each as the progress at which it meets the
 *  middle of the viewport. */
export interface CardSpan {
  top: number;
  bottom: number;
}

export interface RouteLayout {
  stops: readonly SegmentStop[];
  /** One viewport height of scrolling, as progress. */
  screen: number;
  cards: Readonly<Record<SegmentId, CardSpan>>;
  /** Where each "Also built" item is read, as progress. */
  items: readonly number[];
  /** Where each "On lead" entry is read, as progress. */
  leads: readonly number[];
}

/** Items to assume while the list is one card. */
const DEFAULT_ITEMS = 6;
const DEFAULT_LEADS = 4;

function spread(from: number, to: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 0.5)) / n);
}

function cardsFrom(stops: readonly SegmentStop[], span: (s: SegmentStop) => CardSpan): RouteLayout["cards"] {
  return Object.fromEntries(stops.map((s) => [s.id, span(s)])) as Record<SegmentId, CardSpan>;
}

/** Evenly spaced stops, used until the page layout has been measured. */
export const DEFAULT_LAYOUT: RouteLayout = (() => {
  const n = SEGMENT_IDS.length - 1;
  const stops = SEGMENT_IDS.map((id, i) => ({ id, from: clamp01((i - 0.5) / n), at: i / n, to: clamp01((i + 0.5) / n) }));
  const glacier = stops.find((s) => s.id === "glacier")!;
  const lead = stops.find((s) => s.id === "on-lead")!;
  return { stops, screen: 0.6 / n, cards: cardsFrom(stops, (s) => ({ top: s.at - 0.15 / n, bottom: s.at + 0.15 / n })), items: spread(glacier.from, glacier.to, DEFAULT_ITEMS), leads: spread(lead.from, lead.to, DEFAULT_LEADS) };
})();

export interface SegmentBox {
  id: string;
  /** Document-relative top and height of the section, in px. */
  top: number;
  height: number;
  /** The same for its card, if it is not the whole section. */
  card?: { top: number; height: number };
}

function isSegmentId(id: string): id is SegmentId {
  return (SEGMENT_IDS as readonly string[]).includes(id);
}

/** Layout from the measured sections (and, when they are laid out one by
 *  one, the "Also built" items and "On lead" entries). Unknown ids are ignored; stops are in route
 *  order and monotonic. Falls back to DEFAULT_LAYOUT unless every segment was
 *  found and the page scrolls. */
export function layoutFromBoxes(
  boxes: readonly SegmentBox[],
  viewportHeight: number,
  scrollMax: number,
  itemBoxes: readonly { top: number; height: number }[] = [],
  leadBoxes: readonly { top: number; height: number }[] = [],
): RouteLayout {
  if (scrollMax <= 0) return DEFAULT_LAYOUT;
  // Not clamped: a card near an end of the page may never reach the middle.
  const raw = (y: number) => (y - viewportHeight / 2) / scrollMax;
  const at = (y: number) => clamp01(raw(y));
  const known = boxes
    .filter((b): b is SegmentBox & { id: SegmentId } => isSegmentId(b.id))
    .sort((a, b) => SEGMENT_IDS.indexOf(a.id) - SEGMENT_IDS.indexOf(b.id));
  const stops = known.map((b) => ({ id: b.id, from: at(b.top), at: at(b.top + b.height / 2), to: at(b.top + b.height) }));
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
  const glacier = stops.find((s) => s.id === "glacier")!;
  const lead = stops.find((s) => s.id === "on-lead")!;
  const middles = (list: readonly { top: number; height: number }[]) => list.map((b) => raw(b.top + b.height / 2));
  return {
    stops,
    screen: viewportHeight / scrollMax,
    cards: cardsFrom(stops, (s) => {
      const b = known.find((k) => k.id === s.id)!;
      const c = b.card ?? b;
      return { top: raw(c.top), bottom: raw(c.top + c.height) };
    }),
    items: itemBoxes.length ? middles(itemBoxes) : spread(glacier.from, glacier.to, DEFAULT_ITEMS),
    leads: leadBoxes.length ? middles(leadBoxes) : spread(lead.from, lead.to, DEFAULT_LEADS),
  };
}

/** Segment nearest to `progress` (the one most in view). */
export function segmentAt(progress: number, { stops }: RouteLayout): SegmentId {
  const p = clamp01(progress);
  let best = stops[0];
  for (const s of stops) if (Math.abs(s.at - p) < Math.abs(best.at - p)) best = s;
  return best.id;
}
