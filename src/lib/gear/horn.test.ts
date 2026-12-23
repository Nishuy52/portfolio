import { describe, expect, it, vi } from "vitest";
import { HORN_EXAMPLES, HORN_PHASES, fitHornSling, hornFromSize, hornPlacement, hornRock, loaded, type Horn } from "./horn";
import { vDist, vDot, vLerp, vNorm, vSub } from "./math";
import { polylineLength } from "./tube";
import type { Rock } from "./taut";
import type { Vec3 } from "./types";

// Whole timelines are swept, which is slow when everything runs at once.
vi.setConfig({ testTimeout: 30_000 });

const horns = Object.entries(HORN_EXAMPLES) as [string, Horn][];

/** Deepest any point of a path gets into rock, metres. */
const depth = (rock: Rock, path: readonly Vec3[]) => {
  let worst = 0;
  for (let i = 1; i < path.length; i++)
    for (let t = 0; t < 1; t += 0.2) {
      const p = vLerp(path[i - 1], path[i], t);
      worst = Math.max(worst, vDist(p, rock.push(p, 0)));
    }
  return worst;
};
const bend = (a: Vec3, b: Vec3, c: Vec3) => Math.acos(Math.min(1, vDot(vNorm(vSub(b, a)), vNorm(vSub(c, b)))));

describe("loaded horn sling", () => {
  it.each(horns)("%s: bends only on rock, straight strands, right length, no penetration", (_, horn) => {
    const fit = fitHornSling(horn);
    expect(fit.fits).toBe(true);
    if (!fit.fits) return;
    const l = loaded(horn, fit.sling)!;
    const strand = l.taut.points;
    const [first, last] = l.taut.contact;
    const rock = hornRock(horn);
    for (let i = 1; i < strand.length - 1; i++) {
      if (i < first || i > last) expect(bend(strand[i - 1], strand[i], strand[i + 1])).toBeLessThan(1e-3);
      // Every bend is within 6 mm of rock.
      else if (bend(strand[i - 1], strand[i], strand[i + 1]) > 0.02) expect(vDist(strand[i], rock.push(strand[i], 0.006))).toBeGreaterThan(0);
    }
    expect(depth(rock, strand)).toBe(0);
    expect(polylineLength(l.points, true)).toBeCloseTo(2 * fit.sling, 3);
    // It leaves at a tangent: no kink where a strand meets rock.
    expect(bend(strand[first - 1], strand[first], strand[first + 1])).toBeLessThan(0.25);
    expect(bend(strand[last - 1], strand[last], strand[last + 1])).toBeLessThan(0.25);
    // Seated behind the horn, at the sling line.
    const back = strand.reduce((m, p) => (p[2] < m[2] ? p : m));
    expect(Math.abs(back[1])).toBeLessThan(0.02);
  });

  it("picks the sling by girth and says when none fits", () => {
    expect(horns.map(([, h]) => { const f = fitHornSling(h); return f.fits && f.sling; })).toEqual([0.6, 1.2, 2.4]);
    expect(fitHornSling(hornFromSize(2.2, 1.2, 0.8))).toMatchObject({ fits: false, reason: "too-big" });
    expect(fitHornSling(hornFromSize(0.3, 0.2, 0.2, 2.4, { gap: 0.002 }))).toMatchObject({ fits: false, reason: "no-gap" });
  });
});

describe("horn placement", () => {
  it.each(horns)("%s: right length throughout, continuous, repeatable, out of the rock", (name, horn) => {
    const fit = fitHornSling(horn);
    if (!fit.fits) throw new Error("does not fit");
    const rock = hornRock(horn);
    let last: Vec3[] | null = null;
    let deepest = 0;
    for (let i = 0; i <= 200; i++) {
      const { sling } = hornPlacement(i / 200, { horn }).state;
      expect(polylineLength(sling, true) / (2 * fit.sling)).toBeCloseTo(1, 2);
      if (last) expect(Math.max(...sling.map((p, k) => vDist(p, last![k])))).toBeLessThan(0.06);
      last = sling;
      // Moving webbing may shave a corner by a few mm; loaded, nothing touches.
      if (i > 120) deepest = Math.max(deepest, depth(rock, sling));
    }
    // Largest on the metre block; a millimetre or two on the others.
    expect(deepest * 1000).toBeLessThan(name === "block" ? 12 : 2);
    expect(hornPlacement(0.63, { horn })).toEqual(hornPlacement(0.63, { horn }));
    expect(HORN_PHASES.at(-1)!.end).toBeCloseTo(1);
  });
});
