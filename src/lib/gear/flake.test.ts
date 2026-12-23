import { describe, expect, it, vi } from "vitest";
import { DEFAULT_FLAKE, FLAKE_PHASES, LARGE_FLAKE, cordGap, fitFlake, flakeHorn, flakePlacement, masterKnot, partTied } from "./flake";
import { hornRock } from "./horn";
import { DEG, vDist, vLerp } from "./math";
import { CORDELETTE_RADIUS as R } from "./sling";
import { pointsAt } from "./taut";
import { polylineLength } from "./tube";
import type { Vec3 } from "./types";

// Whole timelines are swept, which is slow when everything runs at once.
vi.setConfig({ testTimeout: 30_000 });

const mm = 1000;
const flakes = {
  large: DEFAULT_FLAKE,
  narrow: flakeHorn({ width: 0.5, depth: 0.14, height: 0.7, gap: 0.05, lean: -0.1 }),
  thick: flakeHorn({ width: 0.55, depth: 0.32, height: 0.6, gap: 0.09 }),
  huge: flakeHorn({ width: 0.95, depth: 0.26, height: 1.1, gap: 0.09 }),
};
const each = Object.entries(flakes);
/** How deep a cord of radius R is in the rock. */
const depth = (flake: (typeof flakes)["large"], path: readonly Vec3[]) => Math.max(...path.map((p) => vDist(p, hornRock(flake).push(p, R))));

describe("flake belay, weighted", () => {
  it.each(each)("%s: fits, at a sensible angle, clear of the rock", (_, flake) => {
    const fit = fitFlake(flake);
    expect(fit.fits).toBe(true);
    if (fit.fits) expect(fit.angle).toBeLessThanOrEqual(60 * DEG);
    for (const s of flakePlacement(1, flake).state.strands) expect(depth(flake, s) * mm).toBeLessThan(1);
  });

  it.each(each)("%s: sits at the bottom of the notch and is pulled down into it", (_, flake) => {
    const { strands, masterPoint } = flakePlacement(1, flake).state;
    const back = Math.min(...flake.outline.map((p) => p[1]));
    for (const s of strands) {
      const behind = s.filter((p) => p[2] < back);
      expect(behind.length).toBeGreaterThan(2);
      for (const p of behind) expect(Math.abs(p[1])).toBeLessThan(0.15 * flake.height);
      // Never higher than where it sits behind: it only falls from there.
      expect(Math.max(...s.map((p) => p[1]))).toBeLessThan(0.03);
    }
    expect(masterPoint![1]).toBeLessThan(-0.3);
    // Hanging clear in front of the wall's side of the flake.
    expect(masterPoint![2]).toBeGreaterThan(0);
  });

  it.each(each)("%s: two cords side by side, never one in the other", (_, flake) => {
    const [a, b] = flakePlacement(1, flake).state.strands;
    expect(cordGap(a, b) / (2 * R)).toBeGreaterThan(0.93);
  });

  it("joins the knot's four strands", () => {
    const { strands, knot } = flakePlacement(1).state;
    const ends = strands.flatMap((s) => [s[0], s[s.length - 1]]);
    for (const k of knot) expect(Math.min(...ends.map((e) => vDist(e, k[0]))) * mm).toBeLessThan(1.5);
  });

  it("says why when it cannot", () => {
    expect(fitFlake(flakeHorn({ ...LARGE_FLAKE, gap: 0.005 }))).toEqual({ fits: false, reason: "no-gap" });
    expect(fitFlake(flakeHorn({ ...LARGE_FLAKE, height: 0.1 }))).toEqual({ fits: false, reason: "too-short" });
    expect(fitFlake(flakeHorn({ ...LARGE_FLAKE, width: 2.5 }))).toEqual({ fits: false, reason: "too-big" });
    expect(flakePlacement(0.5, flakeHorn({ ...LARGE_FLAKE, width: 2.5 })).state).toMatchObject({ strands: [], knot: [], masterPoint: null });
  });
});

describe("flake belay, being rigged", () => {
  it.each(each)("%s: cord neither stretches nor jumps, and stays out of the rock", (_, flake) => {
    const total = (p: number) => {
      const { strands, knot } = flakePlacement(p, flake).state;
      return [...strands, ...knot].reduce((l, s) => l + polylineLength(s), 0);
    };
    const full = total(1);
    let last: Vec3[] | null = null, deepest = 0;
    for (let i = 0; i <= 150; i++) {
      const { strands } = flakePlacement(i / 150, flake).state;
      expect(Math.abs(total(i / 150) / full - 1), `at ${i / 150}`).toBeLessThan(0.02);
      const all = strands.flat();
      // Most of it is the quick drop over the flake, 150 steps for all of it.
      if (last) expect(Math.max(...all.map((p, k) => vDist(p, last![k])))).toBeLessThan(0.11);
      last = all;
      if (i > 90) deepest = Math.max(deepest, ...strands.map((s) => depth(flake, s)));
    }
    expect(deepest * mm).toBeLessThan(6);
  });

  it("closes each hanging bight while it is tied", () => {
    for (const p of [0.1, 0.5, 0.6, 0.7]) {
      const { knot } = flakePlacement(p).state;
      for (const [a, b] of [[0, 1], [2, 3]]) expect(vDist(knot[a].at(-1)!, knot[b].at(-1)!) * mm).toBeLessThan(20);
    }
  });

  it("ties the last of the knot without a flick of its ends", () => {
    const { knot, inKnot } = masterKnot(), ends = (t: number) => {
      const reached = knot.strands.map((path) => pointsAt(path, [t])[0]);
      return knot.strands.map((path, k) => partTied(path, t, vLerp(reached[k], reached[k ^ 1], 0.5), (1 - t) * inKnot[k]).at(-1)!);
    };
    let last = ends(0.75), quickest = 0;
    for (let t = 0.755; t < 1.0001; t += 0.005) {
      const now = ends(Math.min(1, t));
      quickest = Math.max(quickest, ...now.map((p, k) => vDist(p, last[k])));
      last = now;
    }
    expect(quickest * mm).toBeLessThan(3);
  });

  it("plays the same both ways and survives being written out", () => {
    expect(FLAKE_PHASES.at(-1)!.end).toBeCloseTo(1, 12);
    for (const p of [0, 0.2, 0.45, 0.7, 0.95, 1]) {
      const f = flakePlacement(p);
      flakePlacement(1 - p);
      expect(flakePlacement(p)).toEqual(f);
      expect(JSON.stringify(JSON.parse(JSON.stringify(f)))).toBe(JSON.stringify(f));
    }
  });
});
