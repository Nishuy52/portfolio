/** Small, dependency-free maths for gear builders and timelines. */

import type { PhaseSpan, Quat, Vec3 } from "./types";

export const DEG = Math.PI / 180;

export const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
/** Slow in, slow out (SPEC §3: weighty and deliberate). */
export const easeInOut = (t: number) => {
  const c = clamp(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
};
export const easeOut = (t: number) => 1 - Math.pow(1 - clamp(t), 3);
export const easeIn = (t: number) => Math.pow(clamp(t), 3);

export const v3 = (x: number, y: number, z: number): Vec3 => [x, y, z];
export const vAdd = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vSub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vScale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const vLerp = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const vLen = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const vDist = (a: Vec3, b: Vec3) => vLen(vSub(a, b));

export const vDot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vCross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const vNorm = (a: Vec3): Vec3 => vScale(a, 1 / (vLen(a) || 1));

/** Root of a monotonic function on [lo, hi] (clamps to the nearer end if there is none). */
export function bisect(f: (x: number) => number, lo: number, hi: number, steps = 40): number {
  const rising = f(hi) > f(lo);
  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0 === rising) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

/** Solve f = 0 where f is nearly straight, in a few steps. */
export function secant(f: (x: number) => number, a: number, b: number, steps = 5): number {
  let fa = f(a), fb = f(b);
  for (let i = 0; i < steps && Math.abs(fb) > 1e-6 && fa !== fb; i++) {
    const c = b - (fb * (b - a)) / (fb - fa);
    [a, fa, b, fb] = [b, fb, c, f(c)];
  }
  return b;
}

export const QUAT_IDENTITY: Quat = [0, 0, 0, 1];

export function quatAxisAngle(axis: Vec3, angle: number): Quat {
  const l = vLen(axis) || 1;
  const s = Math.sin(angle / 2) / l;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
}

/** a * b (apply b first, then a), three.js convention. */
export function quatMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    ax * bw + aw * bx + ay * bz - az * by,
    ay * bw + aw * by + az * bx - ax * bz,
    az * bw + aw * bz + ax * by - ay * bx,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  let [bx, by, bz, bw] = b;
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) {
    cos = -cos;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (cos > 0.9995) {
    const q: [number, number, number, number] = [lerp(a[0], bx, t), lerp(a[1], by, t), lerp(a[2], bz, t), lerp(a[3], bw, t)];
    const l = Math.hypot(...q);
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
  }
  const th = Math.acos(cos);
  const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s;
  const wb = Math.sin(t * th) / s;
  return [a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb];
}

/** Rotation taking +X, +Y, +Z to the given orthonormal axes. */
export function quatFromBasis(x: Vec3, y: Vec3, z: Vec3): Quat {
  const tr = x[0] + y[1] + z[2];
  let q: [number, number, number, number];
  if (tr > 0) {
    const s = 2 * Math.sqrt(tr + 1);
    q = [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4];
  } else if (x[0] > y[1] && x[0] > z[2]) {
    const s = 2 * Math.sqrt(1 + x[0] - y[1] - z[2]);
    q = [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  } else if (y[1] > z[2]) {
    const s = 2 * Math.sqrt(1 + y[1] - x[0] - z[2]);
    q = [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  } else {
    const s = 2 * Math.sqrt(1 + z[2] - x[0] - y[1]);
    q = [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s];
  }
  return q;
}

/**
 * Hand orientation from the way the palm faces and the way the fingers point
 * (made perpendicular to the palm). The hand's rest frame is palm -Z,
 * fingers +Y, as GripPoint documents.
 */
export function handQuat(palm: Vec3, fingers: Vec3): Quat {
  const z = vNorm(vScale(palm, -1));
  const y = vNorm(vSub(fingers, vScale(z, vDot(fingers, z))));
  return quatFromBasis(vCross(y, z), y, z);
}

export function quatRotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  // t = 2 * cross(q.xyz, v); v' = v + w t + cross(q.xyz, t)
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

/**
 * Find the phase that contains `progress` (clamped to 0..1) and the local
 * progress within it. Spans must be ordered and contiguous from 0 to 1.
 */
export function phaseAt<P extends string>(spans: readonly PhaseSpan<P>[], progress: number): { phase: P; t: number } {
  const p = clamp(progress);
  for (const s of spans) {
    if (p <= s.end || s === spans[spans.length - 1]) {
      return { phase: s.name, t: s.end > s.start ? clamp((p - s.start) / (s.end - s.start)) : 1 };
    }
  }
  return { phase: spans[0].name, t: 0 };
}

/** Local progress of a named phase at overall `progress`: 0 before, 1 after. */
export function phaseProgress<P extends string>(spans: readonly PhaseSpan<P>[], name: P, progress: number): number {
  const s = spans.find((x) => x.name === name);
  if (!s) return 0;
  return s.end > s.start ? clamp((progress - s.start) / (s.end - s.start)) : progress >= s.end ? 1 : 0;
}

/** Build contiguous spans from relative weights. */
export function spans<P extends string>(parts: readonly (readonly [P, number])[]): PhaseSpan<P>[] {
  const total = parts.reduce((a, [, w]) => a + w, 0);
  let at = 0;
  return parts.map(([name, w], i) => {
    const start = at;
    at = i === parts.length - 1 ? 1 : at + w / total;
    return { name, start, end: at };
  });
}
