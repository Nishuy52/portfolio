import { describe, expect, it } from "vitest";
import { type HangOptions, type Point, hangRope } from "./hang";

const A: Point = [0, 1, 0];
const long = (p: readonly Point[]) => p.slice(1).reduce((l, q, i) => l + Math.hypot(q[0] - p[i][0], q[1] - p[i][1], q[2] - p[i][2]), 0);
const furthest = (p: readonly Point[], q: readonly Point[]) => Math.max(...p.map((a, i) => Math.hypot(a[0] - q[i][0], a[1] - q[i][1], a[2] - q[i][2])));
const flat: HangOptions = { ground: () => 0 };
const rough: HangOptions = { ground: (x, z) => 0.12 * Math.sin(3 * x) + 0.08 * Math.cos(4 * z) };

const CASES: [string, Point, number, HangOptions][] = [
  ["a little slack", [2, 1, 0], 2.05, {}],
  ["a deep bight", [0.6, 1.2, 0.3], 2.4, {}],
  ["ends together", [0.02, 1, 0], 1.2, {}],
  ["one end over the other", [0, 0.2, 0], 1.3, {}],
  ["on flat ground", [2.5, 0.9, 0.4], 3.4, flat],
  ["much too long, on flat ground", [1.2, 0.8, 0], 5, flat],
  ["on rough ground", [2.5, 1.1, -0.6], 3.2, rough],
  ["short of the ground", [1.5, 1, 0], 1.6, flat],
];

describe("hangRope", () => {
  it.each(CASES)("%s: its length, its ends, over the ground", (_, b, length, o) => {
    const p = hangRope(A, b, length, o);
    expect(p).toHaveLength(40);
    expect(p[0]).toEqual(A);
    expect(p[39]).toEqual(b);
    expect(Math.abs(long(p) / length - 1)).toBeLessThan(0.005);
    if (o.ground) for (const [x, y, z] of p.slice(1, -1)) expect(y).toBeGreaterThanOrEqual(o.ground(x, z) + 0.0047);
    expect(hangRope(A, b, length, o)).toEqual(p);
  });

  it("is a catenary", () => {
    const p = hangRope(A, [2, 1, 0], 2.6, { bend: 0 });
    // 2 a sinh(1 / a) = 2.6
    let a = 1;
    for (let i = 0; i < 60; i++) a = a * (1 + 0.3 * ((2 * a * Math.sinh(1 / a)) / 2.6 - 1));
    for (const [x, y] of p) expect(Math.abs(y - (1 + a * (Math.cosh((x - 1) / a) - Math.cosh(1 / a))))).toBeLessThan(0.006);
  });

  it("goes straight as it is drawn out", () => {
    const sag = [1.2, 1.02, 1.002, 1.0002, 1, 0.9].map((k) => 1 - Math.min(...hangRope(A, [2, 1, 0], 2 * k).map((q) => q[1])));
    for (let i = 1; i < sag.length; i++) expect(sag[i]).toBeLessThanOrEqual(sag[i - 1]);
    expect(sag[3]).toBeLessThan(0.02);
    expect(sag[4]).toBeLessThan(1e-4);
  });

  // Ends one right over the other say nothing of the way it falls open.
  it.each(CASES.filter(([name]) => name !== "one end over the other"))("%s: nothing jumps as anything changes", (_, b, length, o) => {
    const at = (k: number) => hangRope([0.3 * k, 1 + 0.2 * k, 0.1 * k], [b[0] + 0.4 * k, b[1] - 0.15 * k, b[2]], length * (1 + 0.15 * k), o);
    for (let i = 0; i < 400; i++) expect(furthest(at(i / 400), at((i + 1) / 400)), `at ${i / 400}`).toBeLessThan(0.004);
  });

  it("keeps its length wherever its ends are", () => {
    let seed = 7;
    const r = (lo: number, hi: number) => lo + (hi - lo) * ((seed = (seed * 48271) % 2147483647) / 2147483647);
    let worst = 0;
    for (let i = 0; i < 600; i++) {
      const o = [{}, flat, rough][i % 3], b: Point = [r(-3, 3), r(0.25, 2), r(-2, 2)], a: Point = [0, r(0.25, 1.5), 0];
      const length = Math.hypot(b[0], b[1] - a[1], b[2]) * r(1, 1.8) + r(0, 0.2);
      const l = long(hangRope(a, b, length, o));
      if (!(Math.abs(l / length - 1) < worst)) worst = Math.abs(l / length - 1);
    }
    expect(worst).toBeLessThan(0.005);
  });

  it("bends no tighter than it is stiff", () => {
    for (const [, b, length] of CASES.slice(0, 4)) {
      const p = hangRope(A, b, length, { points: 80 });
      for (let i = 1; i < p.length - 1; i++) {
        const [u, v] = [[0, 1, 2].map((k) => p[i][k] - p[i - 1][k]), [0, 1, 2].map((k) => p[i + 1][k] - p[i][k])];
        const turn = Math.acos(Math.min(1, u.reduce((s, x, k) => s + x * v[k], 0) / (Math.hypot(...u) * Math.hypot(...v))));
        expect(turn / (length / 79)).toBeLessThan(1 / 0.015);
      }
    }
  });

  it("is cheap", () => {
    const run = () => {
      const t = performance.now();
      for (let i = 0; i < 400; i++) hangRope(A, [2.5, 0.9 + i * 1e-4, 0.4], 3.4, flat);
      return (performance.now() - t) / 400;
    };
    run();
    // Under 0.2 ms by itself; the other tests that run beside it slow it down.
    expect(Math.min(run(), run(), run())).toBeLessThan(0.5);
  });
});
