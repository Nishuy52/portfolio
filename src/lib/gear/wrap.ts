/**
 * A strand pulled tight round a convex outline from a point outside it: the
 * far side of the outline, between the two tangents from that point. Used for
 * slings on horns (outline in plan) and round chockstones (outline in section).
 */

import type { Vec2 } from "./types";

const cross = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Convex hull, anticlockwise. A strand under tension bridges any hollow, so this is what it touches. */
export function convexHull(points: readonly Vec2[]): Vec2[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: readonly Vec2[]) => {
    const h: Vec2[] = [];
    for (const q of list) {
      while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], q) <= 1e-12) h.pop();
      h.push(q);
    }
    return h.slice(0, -1);
  };
  return [...half(p), ...half([...p].reverse())];
}

/** A convex outline grown outwards by `by`, with rounded corners. */
export function growOutline(hull: readonly Vec2[], by: number, step = 0.2): Vec2[] {
  const n = hull.length;
  const normal = (i: number) => {
    const a = hull[i], b = hull[(i + 1) % n];
    return Math.atan2(-(b[0] - a[0]), b[1] - a[1]);
  };
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const from = normal((i + n - 1) % n);
    let turn = normal(i) - from;
    turn -= Math.PI * 2 * Math.floor(turn / (Math.PI * 2));
    const k = Math.max(1, Math.ceil(turn / step));
    for (let j = 0; j <= k; j++) {
      const a = from + (turn * j) / k;
      out.push([hull[i][0] + by * Math.cos(a), hull[i][1] + by * Math.sin(a)]);
    }
  }
  return out;
}

export interface Contact {
  /** Contact line from one tangent point round the far side to the other. */
  points: Vec2[];
  /** Outward normal at each. */
  normals: Vec2[];
  length: number;
}

/**
 * Where a taut strand touches a convex outline (anticlockwise) when its two
 * ends run to `a` and `b`, points outside it: from the tangent seen from `a`
 * with the outline on its left, anticlockwise to the one from `b` with the
 * outline on its right.
 */
export function wrapOutline(outline: readonly Vec2[], a: Vec2, b: Vec2 = a, spacing = 0.012): Contact {
  const n = outline.length;
  const pick = (from: Vec2, sign: 1 | -1) => outline.reduce((m, q, i) => (sign * cross(from, outline[m], q) < 0 ? i : m), 0);
  const i0 = pick(a, 1), i1 = pick(b, -1);
  const points: Vec2[] = [];
  let length = 0;
  for (let i = i0; ; i = (i + 1) % n) {
    const p = outline[i];
    if (i === i1 && (i !== i0 || points.length > 0)) {
      points.push(p);
      break;
    }
    const q = outline[(i + 1) % n];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const k = Math.max(1, Math.ceil(l / spacing));
    for (let j = 0; j < k; j++) points.push([p[0] + ((q[0] - p[0]) * j) / k, p[1] + ((q[1] - p[1]) * j) / k]);
    length += l;
    if (points.length > 20000) throw new Error("wrapOutline: end points must be outside the outline");
  }
  const normals = points.map((_, i): Vec2 => {
    const p = points[Math.max(0, i - 1)], q = points[Math.min(points.length - 1, i + 1)];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
  });
  return { points, normals, length };
}

/** Is a point inside a convex outline (anticlockwise)? Returns the distance inside, or 0. */
export function depthInside(outline: readonly Vec2[], p: Vec2): number {
  let depth = Infinity;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-9) continue;
    const d = cross(a, b, p) / l;
    if (d <= 0) return 0;
    depth = Math.min(depth, d);
  }
  return depth;
}

/**
 * Signed distance from a point to a convex outline, negative inside, and the
 * outward direction to leave it by. Either winding.
 */
export function nearestEdge(outline: readonly Vec2[], p: Vec2): { distance: number; normal: Vec2 } {
  let inside = true, best = Infinity, near: Vec2 = [0, 1], deep = -Infinity, out: Vec2 = [0, 1];
  let area = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    area += a[0] * b[1] - a[1] * b[0];
  }
  const sign = area < 0 ? -1 : 1;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const l = Math.hypot(ex, ey);
    if (l < 1e-9) continue;
    const nx = (sign * ey) / l, ny = (-sign * ex) / l;
    const d = (p[0] - a[0]) * nx + (p[1] - a[1]) * ny;
    if (d > deep) {
      deep = d;
      out = [nx, ny];
    }
    if (d > 0) inside = false;
    const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / (l * l)));
    const qx = p[0] - a[0] - ex * t, qy = p[1] - a[1] - ey * t;
    const q = Math.hypot(qx, qy);
    if (q < best) {
      best = q;
      if (q > 1e-9) near = [qx / q, qy / q];
    }
  }
  return inside ? { distance: deep, normal: out } : { distance: best, normal: near };
}
