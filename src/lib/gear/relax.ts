/**
 * Pull a rope snug without letting it pass through itself or through metal.
 * Knots are laid out by hand in the right order of crossings and then drawn
 * up with this, so the crossings are certain and the shape is a rope's.
 */

import { vAdd, vDist, vDot, vScale, vSub } from "./math";
import { pointsAt } from "./taut";
import type { Vec3 } from "./types";

/** Closest point to `p` on a chain of points. */
export function nearestOnPath(path: readonly Vec3[], p: Vec3): Vec3 {
  let best = Infinity, at = path[0];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], d = vSub(path[i], a);
    const t = Math.min(1, Math.max(0, vDot(vSub(p, a), d) / (vDot(d, d) || 1)));
    const q = vAdd(a, vScale(d, t));
    const l = vDist(p, q);
    if (l < best) {
      best = l;
      at = q;
    }
  }
  return at;
}

export interface RelaxOptions {
  radius: number;
  /** Metal the rope bears on: a rod along a path. */
  rod?: { path: readonly Vec3[]; radius: number };
  rounds?: number;
  /** 0 only separates; 1 draws up hard. */
  pull?: number;
}

/** The ends stay put. Returns the same number of points, evenly spaced. */
export function relaxRope(start: readonly Vec3[], { radius, rod, rounds = 60, pull = 0.5 }: RelaxOptions): Vec3[] {
  const n = start.length;
  const fractions = Array.from({ length: n }, (_, i) => i / (n - 1));
  const p = new Float64Array(n * 3), q = new Float64Array(n * 3);
  const load = (pts: readonly Vec3[]) => pts.forEach((v, i) => p.set(v, i * 3));
  const read = () => Array.from({ length: n }, (_, i): Vec3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
  load(pointsAt(start, fractions));
  const gap = 2 * radius, gap2 = gap * gap;
  const bar = rod ? Float64Array.from(rod.path.flat()) : new Float64Array(0);
  const clear = rod ? rod.radius + radius : 0;
  for (let r = 0; r < rounds; r++) {
    const spacing = Math.hypot(p[3] - p[0], p[4] - p[1], p[5] - p[2]) || 1e-3;
    // Neighbours along the rope are allowed to be close; past a half turn they are not.
    const skip = Math.ceil((Math.PI * radius * 1.15) / spacing);
    q.set(p);
    for (let i = 3; i < (n - 1) * 3; i++) p[i] = q[i] + pull * ((q[i - 3] + q[i + 3]) / 2 - q[i]);
    for (let k = 0; k < 3; k++) {
      for (let i = 3; i < (n - 1) * 3; i += 3)
        for (let j = i + skip * 3; j < (n - 1) * 3; j += 3) {
          const dx = p[j] - p[i];
          if (dx > gap || dx < -gap) continue;
          const dy = p[j + 1] - p[i + 1], dz = p[j + 2] - p[i + 2];
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 >= gap2 || d2 < 1e-12) continue;
          const d = Math.sqrt(d2), s = (0.5 * (gap - d)) / d;
          p[i] -= dx * s;
          p[i + 1] -= dy * s;
          p[i + 2] -= dz * s;
          p[j] += dx * s;
          p[j + 1] += dy * s;
          p[j + 2] += dz * s;
        }
      if (rod) for (let i = 3; i < (n - 1) * 3; i += 3) pushOffRod(p, i, bar, clear);
    }
    if (r % 5 === 4 && r < rounds - 1) load(pointsAt(read(), fractions));
  }
  return read();
}

/** Move one point out to `clear` from a rod along `bar`, if it is nearer. */
function pushOffRod(p: Float64Array, i: number, bar: Float64Array, clear: number) {
  const x = p[i], y = p[i + 1], z = p[i + 2];
  let best = clear * clear, bx = 0, by = 0, bz = 0, hit = false;
  for (let j = 3; j < bar.length; j += 3) {
    const ax = bar[j - 3], ay = bar[j - 2], az = bar[j - 1];
    const ex = bar[j] - ax, ey = bar[j + 1] - ay, ez = bar[j + 2] - az;
    const t = Math.min(1, Math.max(0, ((x - ax) * ex + (y - ay) * ey + (z - az) * ez) / (ex * ex + ey * ey + ez * ez || 1)));
    const cx = ax + ex * t, cy = ay + ey * t, cz = az + ez * t;
    const d2 = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2;
    if (d2 < best) {
      best = d2;
      hit = true;
      bx = cx;
      by = cy;
      bz = cz;
    }
  }
  if (!hit || best < 1e-18) return;
  const s = clear / Math.sqrt(best);
  p[i] = bx + (x - bx) * s;
  p[i + 1] = by + (y - by) * s;
  p[i + 2] = bz + (z - bz) * s;
}

/** Smallest centre-to-centre distance of a rope to itself, ignoring stretches shorter than `skip` along it. */
export function selfDistance(path: readonly Vec3[], skip: number): number {
  let min = Infinity;
  const s = [0];
  for (let i = 1; i < path.length; i++) s.push(s[i - 1] + vDist(path[i - 1], path[i]));
  for (let i = 0; i < path.length; i++)
    for (let j = i + 1; j < path.length; j++) if (s[j] - s[i] > skip) min = Math.min(min, vDist(path[i], path[j]));
  return min;
}
