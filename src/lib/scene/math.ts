/** Small shared numeric helpers for the scene's pure modules. */

export type Vec3 = [number, number, number];

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/** GLSL smoothstep; `a > b` gives the falling edge. */
export function smoothstep(a: number, b: number, x: number): number {
  if (a === b) return x < a ? 0 : 1;
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Position of `x` within [a, b] as 0..1, clamped. */
export function progressIn(a: number, b: number, x: number): number {
  return b > a ? clamp01((x - a) / (b - a)) : x >= b ? 1 : 0;
}

export function normalize3([x, y, z]: Vec3): Vec3 {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

/** Turned about the vertical, left +. */
export function turnBy(angle: number, [x, y, z]: Vec3): Vec3 {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return [x * c + z * s, y, z * c - x * s];
}
