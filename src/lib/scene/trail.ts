/**
 * The climber's trail on the wide mountain (SPEC §13): from the valley to
 * the foot of the south face, up the lower face to the glacier shelf, across
 * it, up the ice face onto the east ridge, along the ridge to the last belay
 * most of the way up, where the page ends, and on (dashed, not yet climbed) to the summit.
 *
 * Positions along the trail are given in "key space": the integer k is the
 * k-th KEY_WAYPOINT, and the fraction between two keys is arc length along
 * the leg between them (including any switchbacks on it). Pure and
 * deterministic: the waypoints are solved against the terrain heightfield.
 */

import { PEAK_HEIGHT, type Terrain } from "./terrain";
import { type Vec3, lerp3 } from "./math";

/** The keyed points of the trail, in order (key space index = position). */
export const KEY_WAYPOINTS = [
  "valley",
  "foot",
  "mixed",
  "glacier-in",
  "glacier-out",
  "ice",
  "ridge",
  "last-belay",
  "summit",
] as const;
export type KeyWaypoint = (typeof KEY_WAYPOINTS)[number];

/** Key-space position of a keyed waypoint. */
export function keyOf(id: KeyWaypoint): number {
  return KEY_WAYPOINTS.indexOf(id);
}

/** Where the page ends: on the ridge, under four-fifths of the way up
 *  (fraction of PEAK_HEIGHT). The trail goes on to the summit; the climber
 *  does not. */
export const BELAY_ALTITUDE = 0.79;

/**
 * Off the mountain a waypoint is a fixed (x, z). On the face it is (x,
 * altitude) as seen from the south: the trail is drawn on whatever ground is
 * in front there, so no rib or ridge ever hides it from the wide camera.
 */
type Waypoint = { key?: KeyWaypoint; x: number } & ({ z: number } | { altitude: number });

/** Legs between keys; unkeyed points are switchbacks within a leg. */
const WAYPOINTS: readonly Waypoint[] = [
  { key: "valley", x: 0, z: 236 },
  { x: 34, z: 216 },
  { x: 38, z: 198 },
  { x: 14, z: 184 },
  { x: 3, z: 170 },
  { x: 6, altitude: 0.17 },
  { x: 12, altitude: 0.24 },
  { key: "foot", x: 6, altitude: 0.31 },
  { key: "mixed", x: 7, altitude: 0.405 },
  { key: "glacier-in", x: 6, altitude: 0.45 },
  // Winding round the crevasses, as in first person (glacier.ts).
  { x: 11, z: 45.4 },
  { x: 16, z: 41.8 },
  { x: 21, z: 45.6 },
  { x: 26.5, z: 41.6 },
  { x: 32, z: 45 },
  { key: "glacier-out", x: 37, z: 42 },
  { key: "ice", x: 37, altitude: 0.55 },
  { x: 37, altitude: 0.61 },
  // Higher than the ground gets there: along the very crest.
  { key: "ridge", x: 38, altitude: 0.725 },
  { key: "last-belay", x: 24, altitude: BELAY_ALTITUDE + 0.02 },
  { x: 17, altitude: 0.87 },
  { x: 11, altitude: 0.9 },
  { x: 5, altitude: 0.96 },
  { key: "summit", x: 0, altitude: 1 },
];

/** Height of the drawn trail above the ground (world units). */
export const TRAIL_LIFT = 0.35;

export interface Trail {
  /** Densely sampled, draped points from valley to summit (for drawing). */
  readonly points: readonly Vec3[];
  /** Ground point (without lift) at key-space position `k` (clamped). */
  at(k: number): Vec3;
  /** Drawn length (world units) from the valley to key-space position `k`. */
  distanceAt(k: number): number;
  /** Altitude (fraction of PEAK_HEIGHT) at key-space position `k`. */
  altitudeAt(k: number): number;
}

/** z of the ground seen from the south at (x, altitude): the first place,
 *  coming in from the valley, that is at least that high. Where the ground
 *  never gets that high, the crest: the trail then follows the skyline. */
function frontZ(terrain: Terrain, x: number, altitude: number): number {
  const target = altitude * PEAK_HEIGHT;
  let outer = 230;
  let inner = outer;
  let crest = outer;
  let highest = -Infinity;
  while (inner > 0) {
    const h = terrain.heightAt(x, inner);
    if (h >= target) break;
    if (h > highest) [highest, crest] = [h, inner];
    outer = inner;
    inner -= 0.5;
  }
  if (inner <= 0 && terrain.heightAt(x, 0) < target) return terrain.heightAt(x, 0) > highest ? 0 : crest;
  for (let i = 0; i < 16; i++) {
    const mid = (outer + inner) / 2;
    if (terrain.heightAt(x, mid) >= target) inner = mid;
    else outer = mid;
  }
  return Math.max(0, inner);
}

/** Catmull-Rom through p1..p2: the walked line has no sharp corners. */
function curve(p0: number, p1: number, p2: number, p3: number, t: number): number {
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
}

/** Spacing of the dense samples along the trail (world units). */
const STEP = 0.8;

/** The trail as plain data, so it can be traced in the drawing worker. */
export interface TrailTrace {
  /** Dense samples on the ground, valley to summit. */
  ground: Vec3[];
  /** Index in `ground` of every KEY_WAYPOINT. */
  keyIndex: number[];
}

export function createTrail(terrain: Terrain): Trail {
  return trailFrom(traceTrail(terrain));
}

export function traceTrail(terrain: Terrain): TrailTrace {
  // Both coordinates a leg could need, so any two waypoints can be joined.
  const corners = WAYPOINTS.map((w) => {
    const z = "z" in w ? w.z : frontZ(terrain, w.x, w.altitude);
    return { key: w.key, onFace: "altitude" in w, x: w.x, z, altitude: "altitude" in w ? w.altitude : terrain.heightAt(w.x, z) / PEAK_HEIGHT };
  });

  // Dense polyline on the ground; remember the index of every keyed corner.
  const ground: Vec3[] = [];
  const keyIndex: number[] = [];
  corners.forEach((c, i) => {
    if (i === 0) ground.push([c.x, terrain.heightAt(c.x, c.z), c.z]);
    else {
      const p = corners[i - 1];
      const before = corners[Math.max(0, i - 2)];
      const after = corners[Math.min(corners.length - 1, i + 1)];
      const face = p.onFace && c.onFace;
      const length = Math.hypot(c.x - p.x, face ? (c.altitude - p.altitude) * PEAK_HEIGHT : c.z - p.z);
      const n = Math.max(1, Math.ceil(length / STEP));
      for (let s = 1; s <= n; s++) {
        const x = curve(before.x, p.x, c.x, after.x, s / n);
        const z = face
          ? frontZ(terrain, x, curve(before.altitude, p.altitude, c.altitude, after.altitude, s / n))
          : curve(before.z, p.z, c.z, after.z, s / n);
        ground.push([x, terrain.heightAt(x, z), z]);
      }
    }
    if (c.key) keyIndex.push(ground.length - 1);
  });
  return { ground, keyIndex };
}

export function trailFrom({ ground, keyIndex }: TrailTrace): Trail {
  // Length as drawn: stepping back from one rib to the next behind it does
  // not count, or the climber would dawdle there.
  const cumulative = [0];
  for (let i = 1; i < ground.length; i++) {
    const [a, b] = [ground[i - 1], ground[i]];
    const dz = Math.min(Math.abs(b[2] - a[2]), STEP);
    cumulative.push(cumulative[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], dz));
  }

  /** Dense (fractional) index at key-space position k. */
  const denseIndex = (k: number): number => {
    const kk = Math.min(KEY_WAYPOINTS.length - 1, Math.max(0, k));
    const i = Math.min(KEY_WAYPOINTS.length - 2, Math.floor(kk));
    const f = kk - i;
    const [from, to] = [keyIndex[i], keyIndex[i + 1]];
    const target = cumulative[from] + (cumulative[to] - cumulative[from]) * f;
    let j = from;
    while (j < to - 1 && cumulative[j + 1] < target) j++;
    const span = cumulative[j + 1] - cumulative[j];
    return j + (span > 0 ? (target - cumulative[j]) / span : 0);
  };

  const at = (k: number): Vec3 => {
    const d = denseIndex(k);
    const j = Math.min(ground.length - 2, Math.floor(d));
    return lerp3(ground[j], ground[j + 1], d - j);
  };

  return {
    points: ground.map(([x, y, z]) => [x, y + TRAIL_LIFT, z] as Vec3),
    at,
    distanceAt: (k) => {
      const d = denseIndex(k);
      const j = Math.min(ground.length - 2, Math.floor(d));
      return cumulative[j] + (cumulative[j + 1] - cumulative[j]) * (d - j);
    },
    altitudeAt: (k) => at(k)[1] / PEAK_HEIGHT,
  };
}
