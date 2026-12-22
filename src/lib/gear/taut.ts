/**
 * The shape of a loaded loop: pulled tight round rock and through a carabiner
 * it is the shortest closed path past both. It lies on the rock where it
 * touches, runs dead straight where it does not, and bends nowhere else.
 *
 * METHOD. A loaded loop lies in one plane, from where it is seated behind the
 * rock to the carabiner. The rock is cut with that plane, and the loop is the
 * convex wrap of the cut and the carabiner's bar.
 */

import { bisect, clamp, lerp, vAdd, vDist, vDot, vLerp, vNorm, vScale, vSub } from "./math";
import type { Vec2, Vec3 } from "./types";
import { convexHull, growOutline, nearestEdge, wrapOutline } from "./wrap";

/** A slice through rock at `y`, as (x, z). */
export interface RockSection {
  y: number;
  outline: readonly Vec2[];
}

/** Solid rock, as met by a strand's centreline. */
export interface Rock {
  /** Move a point out of the rock, to `lift` clear of it. Returns the same point if it is clear already. */
  push(p: Vec3, lift: number): Vec3;
  /** Outward surface normal nearest a point. */
  normal(p: Vec3): Vec3;
  /** Where the rock's edges cross a plane. */
  cut(origin: Vec3, normal: Vec3): Vec3[];
}

/** Rock given by convex slices, rising in y, all with the same number of points in the same order. */
export function rockFromSections(sections: readonly RockSection[]): Rock {
  const last = sections.length - 1;
  const corners = sections.map(({ y, outline }) => outline.map(([x, z]): Vec3 => [x, y, z]));
  const outlineAt = (y: number): Vec2[] => {
    let i = 1;
    while (i < last && sections[i].y < y) i++;
    const a = sections[i - 1], b = sections[i];
    const t = clamp((y - a.y) / (b.y - a.y));
    return a.outline.map((p, k): Vec2 => [lerp(p[0], b.outline[k][0], t), lerp(p[1], b.outline[k][1], t)]);
  };
  const nearest = (x: number, y: number, z: number) => nearestEdge(outlineAt(y), [x, z]);
  const slope = (x: number, y: number, z: number, distance: number) => (nearest(x, y + 1e-4, z).distance - distance) / 1e-4;
  return {
    push(p, lift) {
      let [x, y, z] = p;
      let moved = false;
      for (let i = 0; i < 4; i++) {
        if (y < sections[0].y || y > sections[last].y) break;
        const e = nearest(x, y, z);
        if (e.distance > lift - 1e-6) break;
        // Straight out of the surface, which may face up or down as well as out.
        const up = slope(x, y, z, e.distance);
        const far = (lift - e.distance) / (1 + up * up);
        x += e.normal[0] * far;
        y += up * far;
        z += e.normal[1] * far;
        moved = true;
      }
      return moved ? [x, y, z] : p;
    },
    normal(p) {
      const y = clamp(p[1], sections[0].y, sections[last].y - 1e-3);
      const e = nearest(p[0], y, p[2]);
      return vNorm([e.normal[0], slope(p[0], y, p[2], e.distance), e.normal[1]]);
    },
    cut(origin, normal) {
      const side = (p: Vec3) => vDot(vSub(p, origin), normal);
      const out: Vec3[] = [];
      const edge = (a: Vec3, b: Vec3) => {
        const s = side(a), t = side(b);
        if (s * t <= 0 && s !== t) out.push(vLerp(a, b, s / (s - t)));
      };
      corners.forEach((ring, i) =>
        ring.forEach((p, k) => {
          edge(p, ring[(k + 1) % ring.length]);
          if (i < last) edge(p, corners[i + 1][k]);
        }),
      );
      return out;
    },
  };
}

export interface TautLoop {
  /** The strand, from one side of the bar round the rock to the other. */
  points: Vec3[];
  /** Outward normal of the rock at each contact; along the free strands, that of the nearer contact. */
  normals: Vec3[];
  /** Indices of the first and last points on the rock. */
  contact: [number, number];
  /** Angle between the strands at the bar. */
  angle: number;
  length: number;
}

const FREE = 48;

/**
 * Wrap a strand from `bar` round the rock and back. `along` lies across the
 * plane's fall line: the plane holds `along` and the line from `seat` to
 * `bar`. `ends` offset the strand's two ends from the bar. Null if the bar is
 * inside the rock's outline, where no strand is taut.
 */
export function tautLoop(rock: Rock, seat: Vec3, along: Vec3, bar: Vec3, ends: readonly [Vec3, Vec3], lift: number): TautLoop | null {
  const v = vNorm(vSub(bar, seat));
  const u = vNorm(vSub(along, vScale(v, vDot(along, v))));
  const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const flat = (p: Vec3): Vec2 => [vDot(vSub(p, seat), u), vDot(vSub(p, seat), v)];
  const solid = (p: Vec2): Vec3 => vAdd(seat, vAdd(vScale(u, p[0]), vScale(v, p[1])));
  const cut = rock.cut(seat, n).map(flat);
  if (cut.length < 3) return null;
  const outline = growOutline(convexHull(cut), lift);
  const at = flat(bar);
  if (nearestEdge(outline, at).distance < 0.01) return null;
  const c = wrapOutline(outline, at);
  const on = c.points.map(solid);
  const free = (from: Vec3, to: Vec3) => Array.from({ length: FREE - 1 }, (_, i) => vLerp(from, to, (i + 1) / FREE));
  const [a, b] = [vAdd(bar, ends[0]), vAdd(bar, ends[1])];
  const points = [a, ...free(a, on[0]), ...on, ...free(on[on.length - 1], b), b];
  const contact: [number, number] = [FREE, FREE + on.length - 1];
  const real = on.map((p) => rock.normal(p));
  const normals = points.map((_, i) => real[clamp(i - FREE, 0, on.length - 1)]);
  const d0 = vNorm(vSub(on[0], a)), d1 = vNorm(vSub(on[on.length - 1], b));
  return { points, normals, contact, angle: Math.acos(clamp(vDot(d0, d1), -1, 1)), length: lengths(points).at(-1)! };
}

/** Let the bar out along `barAt` until the strand is `length` long. Null if even the nearest bar is too far. */
export function tautLoopOfLength(wrap: (bar: Vec3) => TautLoop | null, barAt: (d: number) => Vec3, length: number): { loop: TautLoop; bar: Vec3 } | null {
  // Too close in, the bar is under the rock and there is no loop: that counts as short.
  const long = (d: number) => wrap(barAt(d))?.length ?? 0;
  if (long(length) < length) return null;
  const d = bisect((x) => long(x) - length, 0, length);
  const loop = wrap(barAt(d));
  return loop && Math.abs(loop.length - length) < 1e-4 ? { loop, bar: barAt(d) } : null;
}

/** Points at these fractions (rising, 0 to 1) of a path's length. */
export function pointsAt(path: readonly Vec3[], fractions: readonly number[]): Vec3[] {
  const s = lengths(path);
  let k = 1;
  return fractions.map((f) => {
    const at = f * s[s.length - 1];
    while (k < path.length - 1 && s[k] < at) k++;
    return vLerp(path[k - 1], path[k], Math.min(1, (at - s[k - 1]) / (s[k] - s[k - 1] || 1)));
  });
}

/** Distance along a path at each of its points. */
export function lengths(path: readonly Vec3[]): number[] {
  const s = [0];
  for (let i = 1; i < path.length; i++) s.push(s[i - 1] + vDist(path[i - 1], path[i]));
  return s;
}
