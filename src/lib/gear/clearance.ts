/**
 * Clearance between soft goods and metal, for tests and for checking new
 * layouts: how close a swept strip comes to a carabiner, and to itself.
 */

import { carabinerFramePath, carabinerPoints, gateToFrame, type CarabinerKind } from "./carabiner";
import { quatRotate, vCross, vDist, vDot, vLerp, vNorm, vSub } from "./math";
import type { Pose, Quat, Vec3 } from "./types";

export interface Strip {
  /** Half-width along the strip's `across` direction, and half-thickness. */
  a: number;
  b: number;
}

/**
 * Smallest gap between a strip and a carabiner's frame and closed gate:
 * centreline distance less both half-sizes, negative when they overlap.
 * `across` is the direction of the strip's width.
 */
export function gapToCarabiner(points: readonly Vec3[], strip: Strip, across: Vec3 | readonly Vec3[], kind: CarabinerKind, pose: Pose, gateOpen = 0, report?: (q: Vec3, gap: number) => void): number {
  const { rodRadius, rodDepth, gateRadius } = carabinerPoints(kind);
  const frame = carabinerFramePath(kind, 240);
  const L = vDist(carabinerPoints(kind).hinge, carabinerPoints(kind).nose);
  const gate = Array.from({ length: 24 }, (_, i) => gateToFrame(kind, gateOpen, [0, (-L * i) / 23, 0]));
  const [ox, oy, oz, ow] = pose.orientation;
  const inv: Quat = [-ox, -oy, -oz, ow];
  let gap = Infinity;
  const near = (q: Vec3, path: readonly Vec3[], half: number, depth: number) => {
    for (const p of path) {
      const u = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (u > 0.02) continue;
      // Rod section: a rounded box, half × depth.
      const l = Math.hypot(u, q[2]);
      if (l < 1e-9) {
        gap = -half;
        return report?.(q, gap);
      }
      const k = Math.pow(Math.pow(u / half, 2.5) + Math.pow(Math.abs(q[2]) / depth, 2.5), -1 / 2.5);
      const g = l * (1 - k) - strip.b;
      if (g < gap) {
        gap = g;
        report?.(q, gap);
      }
    }
  };
  points.forEach((c, i) => {
    const w = (typeof across[0] === "number" ? across : across[i]) as Vec3;
    for (const t of [-0.9, -0.45, 0, 0.45, 0.9]) {
      const q = quatRotate(inv, vSub([c[0] + w[0] * strip.a * t, c[1] + w[1] * strip.a * t, c[2] + w[2] * strip.a * t], pose.position));
      if (Math.abs(q[2]) > depthLimit) continue;
      near(q, frame, rodRadius, rodDepth);
      near(q, gate, gateRadius, gateRadius);
    }
  });
  return gap;
}
const depthLimit = 0.012;

/**
 * Smallest gap between passes of a closed strip whose width lies along X as
 * nearly as its direction allows: two passes are clear if they are a width
 * apart one way or a thickness apart the other. Points closer than `skip`
 * along the strip belong to the same pass.
 */
export function gapToSelf(path: readonly Vec3[], strip: Strip, skip = 0.018, report?: (p: Vec3, q: Vec3, gap: number) => void): number {
  const { points, total } = resample(path, 0.0015);
  const n = points.length;
  const step = total / n;
  const frames = points.map((_, i) => {
    const t = vNorm(vSub(points[(i + 1) % n], points[(i + n - 1) % n]));
    const w = vNorm([1 - t[0] * t[0], -t[0] * t[1], -t[0] * t[2]]);
    return { t, w, n: vCross(t, w) };
  });
  const reach = Math.hypot(strip.a, strip.b) * 2 + step;
  let gap = Infinity;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      if (Math.min(j - i, n - j + i) * step < skip) continue;
      const d = vSub(points[j], points[i]);
      if (Math.hypot(...d) > reach) continue;
      // Clear if either strip's own axes separate them.
      const sep = Math.max(
        ...[frames[i], frames[j]].map((f) =>
          Math.abs(vDot(d, f.t)) > step ? Infinity : Math.max(Math.abs(vDot(d, f.w)) - 2 * strip.a, Math.abs(vDot(d, f.n)) - 2 * strip.b),
        ),
      );
      if (sep < gap) {
        gap = sep;
        report?.(points[i], points[j], gap);
      }
    }
  return gap;
}

/** A closed path at even spacing. */
function resample(path: readonly Vec3[], spacing: number): { points: Vec3[]; total: number } {
  const points: Vec3[] = [];
  let total = 0, carry = 0;
  path.forEach((p, i) => {
    const q = path[(i + 1) % path.length];
    const l = vDist(p, q);
    for (let s = carry; s < l; s += spacing) points.push(vLerp(p, q, s / l));
    carry = (((carry - l) % spacing) + spacing) % spacing;
    total += l;
  });
  return { points, total };
}
