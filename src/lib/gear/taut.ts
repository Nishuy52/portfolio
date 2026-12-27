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

/** Edges of rock as it is drawn. */
export type Edges = readonly (readonly [Vec3, Vec3])[];

/** Of a solid built of rings one over the other, which need not be level, and a tip: each face from one to the next is two triangles. */
export function edgesOf(rings: readonly (readonly Vec3[])[], tip?: Vec3): Edges {
  const n = rings[0].length;
  return rings.flatMap((ring, r) =>
    ring.flatMap((p, k): [Vec3, Vec3][] => {
      const up = rings[r + 1], next = (k + 1) % n;
      return [[p, ring[next]], ...(up ? [[p, up[k]], [p, up[next]]] : tip ? [[p, tip]] : []) as [Vec3, Vec3][]];
    }),
  );
}

/** How far apart the slices of a drawn rock are taken. */
const SLICE = 0.002;
export interface Drawn {
  push: Rock["push"];
  /** How far inside the nearest face a point is; less than 0 outside. */
  depth(p: Vec3): number;
  top: number;
}
/** Convex rock with these edges. */
export function drawnRock(edges: Edges): Drawn {
  const ys = edges.flatMap((e) => [e[0][1], e[1][1]]), low = Math.min(...ys) + 1e-6, top = Math.max(...ys), high = top - 1e-6;
  const n = Math.ceil((high - low) / SLICE), step = (high - low) / n, slices: Vec2[][] = [];
  const slice = (k: number): Vec2[] =>
    (slices[k] ??= (() => {
      const y = low + k * step;
      return convexHull(edges.flatMap(([a, b]): Vec2[] => {
        if ((a[1] - y) * (b[1] - y) > 0 || a[1] === b[1]) return [];
        const t = (y - a[1]) / (b[1] - a[1]);
        return [[lerp(a[0], b[0], t), lerp(a[2], b[2], t)]];
      }));
    })());
  /** Level distance to the outside, which way that is, and how it changes with height. */
  const nearest = ([x, y, z]: Vec3) => {
    if (y < low || y > high) return null;
    const k = Math.min(n - 1, Math.floor((y - low) / step)), t = (y - low) / step - k;
    const a = nearestEdge(slice(k), [x, z]), b = nearestEdge(slice(k + 1), [x, z]);
    return { off: lerp(a.distance, b.distance, t), up: (b.distance - a.distance) / step, x: lerp(a.normal[0], b.normal[0], t), z: lerp(a.normal[1], b.normal[1], t) };
  };
  return {
    push(p, lift) {
      let q = p;
      for (let i = 0; i < 6; i++) {
        const e = nearest(q);
        if (!e || e.off > lift - 1e-6) break;
        const far = (lift - e.off) / (1 + e.up * e.up);
        q = [q[0] + e.x * far, q[1] + e.up * far, q[2] + e.z * far];
      }
      return q;
    },
    depth(p) {
      const e = nearest(p);
      return e ? -e.off / Math.hypot(1, e.up) : -Infinity;
    },
    top,
  };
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

/**
 * The same for rock that spreads below the sling line, as a blade does
 * towards its foot. There a loop in one plane would have to go round the wide
 * part. A real one stays seated level behind, in the bottom of the notch, and
 * from the back corners takes the shortest way over each edge to the bar.
 */
export function seatedLoop(rock: Rock, seat: Vec3, bar: Vec3, ends: readonly [Vec3, Vec3], lift: number): TautLoop | null {
  if (!(bar[1] < seat[1] - 0.05)) return null;
  const ring = (y: number): Vec2[] => rock.cut([0, y, 0], [0, 1, 0]).map((p) => [p[0], p[2]]);
  const n = ring(seat[1]).length;
  /** The rock's edge `k` at height `y`, `lift` clear of both its faces. */
  const edgeAt = (k: number, y: number): Vec3 => {
    const o = ring(y), [p, q, r] = [o[(k + n - 1) % n], o[k], o[(k + 1) % n]];
    const out = (u: Vec2, v: Vec2): Vec2 => {
      const l = Math.hypot(v[0] - u[0], v[1] - u[1]);
      return [(v[1] - u[1]) / l, -(v[0] - u[0]) / l];
    };
    const [m0, m1] = [out(p, q), out(q, r)];
    const turn = o.reduce((sum, v, i) => sum + v[0] * o[(i + 1) % n][1] - v[1] * o[(i + 1) % n][0], 0) > 0 ? 1 : -1;
    const s = (lift * turn) / (1 + m0[0] * m1[0] + m0[1] * m1[1]);
    return [q[0] + (m0[0] + m1[0]) * s, y, q[1] + (m0[1] + m1[1]) * s];
  };
  // Looked up from a table: the search below asks for the same edges over and over.
  const STEP = 0.01;
  const table = new Map<number, Vec3>();
  const known = (k: number, i: number) => {
    const key = i * n + k;
    let p = table.get(key);
    if (!p) table.set(key, (p = edgeAt(k, seat[1] - i * STEP)));
    return p;
  };
  const edge = (k: number, y: number): Vec3 => {
    const i = (seat[1] - y) / STEP, whole = Math.floor(i + 1e-9);
    return i - whole < 1e-6 ? known(k, whole) : vLerp(known(k, whole), known(k, whole + 1), i - whole);
  };
  const level = ring(seat[1]);
  const back = level.map((_, k) => k).filter((k) => level[k][1] < seat[2] + 2 * lift);
  const corner = (s: 1 | -1) => back.reduce((m, k) => (level[k][0] * s > level[m][0] * s ? k : m));
  // No lower than the bar, nor than the rock goes.
  let foot = bar[1];
  while (ring(foot - 2 * STEP).length !== n && foot < seat[1]) foot += STEP;
  /** From one back corner round to the bar, over the edges it bears on. */
  const side = (s: 1 | -1, end: Vec3): Vec3[] => {
    const from = corner(s), step = back.includes((from + 1) % n) ? -1 : 1;
    const start = edge(from, seat[1]);
    let best: Vec3[] = [];
    const over: number[] = [];
    // Another edge is met as long as the line would otherwise go through the rock beyond the last.
    for (let k = (from + step + n) % n; over.length < n - back.length; k = (k + step + n) % n) {
      over.push(k);
      const ys = over.map((_, i) => lerp(seat[1], foot, (i + 1) / (over.length + 1)));
      const line = () => [start, ...over.map((e, i) => edge(e, ys[i])), end];
      for (let pass = 0; pass < 40; pass++)
        over.forEach((e, i) => {
          const [p, , q] = line().slice(i, i + 3);
          let lo = foot, hi = seat[1];
          for (let t = 0; t < 26; t++) {
            const [a, b] = [lerp(lo, hi, 0.4), lerp(lo, hi, 0.6)];
            const [la, lb] = [a, b].map((y) => vDist(p, edge(e, y)) + vDist(edge(e, y), q));
            if (la < lb) hi = b;
            else lo = a;
          }
          ys[i] = (lo + hi) / 2;
        });
      best = line();
      const last = best[best.length - 2];
      if (Array.from({ length: 19 }, (_, i) => vLerp(last, end, (i + 1) / 20)).every((p) => vDist(rock.push(p, lift), p) < 5e-4)) return best.slice(0, -1);
    }
    return best.slice(0, -1);
  };
  const [a, b] = [vAdd(bar, ends[0]), vAdd(bar, ends[1])];
  // Left to right, as the plane one runs.
  const left = side(-1, a), right = side(1, b);
  const middle = back.filter((k) => k !== corner(1) && k !== corner(-1)).sort((p, q) => level[p][0] - level[q][0]).map((k) => edge(k, seat[1]));
  const corners = [...left.reverse(), ...middle, ...right];
  const on = pointsAt(corners, Array.from({ length: 121 }, (_, i) => i / 120)).map((p) => rock.push(p, lift));
  const free = (from: Vec3, to: Vec3) => Array.from({ length: FREE - 1 }, (_, i) => vLerp(from, to, (i + 1) / FREE));
  const points = [a, ...free(a, on[0]), ...on, ...free(on[on.length - 1], b), b];
  const real = on.map((p) => rock.normal(p));
  const d0 = vNorm(vSub(on[0], a)), d1 = vNorm(vSub(on[on.length - 1], b));
  return {
    points,
    normals: points.map((_, i) => real[clamp(i - FREE, 0, on.length - 1)]),
    contact: [FREE, FREE + on.length - 1],
    angle: Math.acos(clamp(vDot(d0, d1), -1, 1)),
    length: lengths(points).at(-1)!,
  };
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
