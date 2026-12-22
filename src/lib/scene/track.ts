/**
 * Values that follow scroll through a list of [progress, value] knots.
 */

import { lerp, progressIn } from "./math";

export type Knot = readonly [at: number, value: number];

/**
 * Smooth curve through the knots (monotone cubic, Fritsch-Carlson): it never
 * overshoots, so equal neighbours give a true standstill and rising values
 * never turn back. Constant outside the knots. Knots given out of order are
 * pushed forward to keep progress increasing.
 */
export function createTrack(input: readonly Knot[]): (p: number) => number {
  const x: number[] = [];
  const y: number[] = [];
  for (const [at, value] of input) {
    x.push(x.length ? Math.max(at, x[x.length - 1] + 1e-7) : at);
    y.push(value);
  }
  const n = x.length;
  const slope = Array.from({ length: n - 1 }, (_, i) => (y[i + 1] - y[i]) / (x[i + 1] - x[i]));
  const m = y.map((_, i) => {
    if (i === 0 || i === n - 1) return 0;
    const [a, b] = [slope[i - 1], slope[i]];
    if (a * b <= 0) return 0;
    const [h0, h1] = [x[i] - x[i - 1], x[i + 1] - x[i]];
    const [w0, w1] = [2 * h1 + h0, h1 + 2 * h0];
    return (w0 + w1) / (w0 / a + w1 / b);
  });
  return (p) => {
    if (p <= x[0]) return y[0];
    if (p >= x[n - 1]) return y[n - 1];
    let i = 1;
    while (p > x[i]) i++;
    const h = x[i] - x[i - 1];
    const t = (p - x[i - 1]) / h;
    const [t2, t3] = [t * t, t * t * t];
    return (2 * t3 - 3 * t2 + 1) * y[i - 1] + (t3 - 2 * t2 + t) * h * m[i - 1] + (3 * t2 - 2 * t3) * y[i] + (t3 - t2) * h * m[i];
  };
}

/** Straight lines between the knots: an even pace. */
export function along(knots: readonly Knot[], p: number): number {
  for (let i = 1; i < knots.length; i++) {
    if (p <= knots[i][0]) return lerp(knots[i - 1][1], knots[i][1], progressIn(knots[i - 1][0], knots[i][0], p));
  }
  return knots[knots.length - 1][1];
}
