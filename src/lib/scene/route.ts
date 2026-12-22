/**
 * Maps scroll progress on the climb to a position on the route and a camera
 * pose. Pure: the scene measures the page layout and feeds it in, so the
 * same functions drive the camera, the "current segment" store (for the
 * phase 4–5 gear layer) and the tests.
 */

import { PEAK_HEIGHT, type ZoneId, faceRadiusAt } from "./terrain";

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
  "summit",
] as const;

export type SegmentId = (typeof SEGMENT_IDS)[number];

/**
 * Route altitude (fraction of PEAK_HEIGHT) the camera frames for each
 * segment. Chosen inside the terrain zone each pitch is on (SPEC §5):
 * P1–P2 rock, P3 mixed, glacier crossing, P4 mixed, P5 ice headwall.
 */
export const SEGMENT_ALTITUDE: Record<SegmentId, number> = {
  approach: 0,
  base: 0.06,
  p1: 0.14,
  p2: 0.24,
  p3: 0.36,
  glacier: 0.485,
  p4: 0.6,
  p5: 0.76,
  "on-lead": 0.86,
  summit: 0.96,
};

/** The terrain each segment is meant to be on (asserted against zoneAt). */
export const SEGMENT_TERRAIN: Partial<Record<SegmentId, ZoneId>> = {
  p1: "rock",
  p2: "rock",
  p3: "mixed",
  glacier: "glacier",
  p4: "mixed",
  p5: "ice",
  summit: "summit",
};

export interface SegmentStop {
  id: SegmentId;
  /** Scroll progress (0..1) at which the segment is centred in the viewport. */
  at: number;
}

/** Evenly spaced stops, used until the page layout has been measured. */
export const DEFAULT_STOPS: readonly SegmentStop[] = SEGMENT_IDS.map((id, i) => ({
  id,
  at: i / (SEGMENT_IDS.length - 1),
}));

export interface SegmentBox {
  id: string;
  /** Document-relative top and height of the section, in px. */
  top: number;
  height: number;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function isSegmentId(id: string): id is SegmentId {
  return (SEGMENT_IDS as readonly string[]).includes(id);
}

/** Stops from the measured layout: the progress at which each section's
 *  centre meets the viewport centre. Unknown ids are ignored; the result is
 *  sorted and monotonic. Falls back to DEFAULT_STOPS if nothing usable. */
export function stopsFromLayout(
  boxes: readonly SegmentBox[],
  viewportHeight: number,
  scrollMax: number,
): readonly SegmentStop[] {
  if (scrollMax <= 0) return DEFAULT_STOPS;
  const stops = boxes
    .filter((b): b is SegmentBox & { id: SegmentId } => isSegmentId(b.id))
    .map((b) => ({
      id: b.id,
      at: clamp01((b.top + b.height / 2 - viewportHeight / 2) / scrollMax),
    }))
    .sort((a, b) => SEGMENT_IDS.indexOf(a.id) - SEGMENT_IDS.indexOf(b.id));
  if (stops.length < 2) return DEFAULT_STOPS;
  // The first segment is framed at the top of the page and the last at the
  // bottom, whatever their size.
  stops[0].at = 0;
  stops[stops.length - 1].at = 1;
  for (let i = 1; i < stops.length; i++) stops[i].at = Math.max(stops[i].at, stops[i - 1].at);
  return stops;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Route altitude at `progress`. Eased between stops, so the camera settles
 *  on each segment while its panel is centred and climbs between them. */
export function routeAltitudeAt(progress: number, stops: readonly SegmentStop[]): number {
  const p = clamp01(progress);
  if (p <= stops[0].at) return SEGMENT_ALTITUDE[stops[0].id];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (p <= b.at) {
      const span = b.at - a.at;
      const t = span > 0 ? (p - a.at) / span : 1;
      const from = SEGMENT_ALTITUDE[a.id];
      return from + (SEGMENT_ALTITUDE[b.id] - from) * smoothstep(t);
    }
  }
  return SEGMENT_ALTITUDE[stops[stops.length - 1].id];
}

/** Segment nearest to `progress` (the one most in view). */
export function segmentAt(progress: number, stops: readonly SegmentStop[]): SegmentId {
  const p = clamp01(progress);
  let best = stops[0];
  for (const s of stops) if (Math.abs(s.at - p) < Math.abs(best.at - p)) best = s;
  return best.id;
}

/** Coarse version for the lite scene: the current segment's altitude only. */
export function steppedAltitudeAt(progress: number, stops: readonly SegmentStop[]): number {
  return SEGMENT_ALTITUDE[segmentAt(progress, stops)];
}

export type Vec3 = [number, number, number];

export interface CameraPose {
  position: Vec3;
  target: Vec3;
}

/** Vertical field of view of the scene camera, degrees. */
export const CAMERA_FOV = 36;

/**
 * Camera pose for a route altitude. The camera faces the south face from
 * the south (+z), rises with the route and closes in, so the band of
 * mountain in view is the current segment's terrain. On wide screens the
 * peak sits right of centre, away from the left-aligned text column and the
 * calm sky behind the hero; on narrow screens it is centred and low.
 */
export function cameraPoseAt(altitude: number, aspect: number): CameraPose {
  const a = clamp01(altitude);
  const targetY = PEAK_HEIGHT * (0.2 + 0.68 * a);
  const targetZ = faceRadiusAt(a) * 0.85;
  const distance = 215 - 140 * Math.pow(a, 0.85);
  const lift = 4 + 6 * a;

  // Where the summit axis lands horizontally, in NDC (-1..1).
  const ndcX = aspect >= 1.2 ? 0.46 : 0.06;
  const tanHalfH = Math.tan(((CAMERA_FOV / 2) * Math.PI) / 180) * aspect;
  const x = -ndcX * distance * tanHalfH;

  return {
    position: [x, targetY + lift - 14 * (1 - a), targetZ + distance],
    target: [x, targetY, targetZ],
  };
}
