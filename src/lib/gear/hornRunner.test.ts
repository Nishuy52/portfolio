import { describe, expect, it } from "vitest";
import { HORN_EXAMPLES, fitHornSling } from "./horn";
import { EXTENSION_REACH, checkRunner, fitRunner, type RopePast } from "./hornRunner";
import type { Vec3 } from "./types";

/** Tie-ins 0.8 m above the horn's sling line, on a ridge climbing at `behind` degrees before the horn and `ahead` after it. */
function rope(behind: number, ahead: number, back: number, on: number, drag?: number): RopePast {
  const at = (deg: number, d: number): Vec3 => [0.5, 0.8 + Math.sin((deg * Math.PI) / 180) * d, -Math.cos((deg * Math.PI) / 180) * d];
  return { from: at(behind, -back), to: at(ahead, on), drag };
}
const past = (behind: number, ahead: number, back: number, drag?: number) => [1, 2, 4, 6, 8, 10].map((on) => rope(behind, ahead, back, on, drag));

describe("the leader's rope past a slung horn", () => {
  const horn = HORN_EXAMPLES.spike;
  const sling = (fitHornSling(horn) as { sling: number }).sling;

  it("measures each runner from the sling to the rope", () => {
    expect(EXTENSION_REACH.carabiner).toBeGreaterThan(0.05);
    expect(EXTENSION_REACH.carabiner).toBeLessThan(0.1);
    expect(EXTENSION_REACH.sport).toBeGreaterThan(0.2);
    expect(EXTENSION_REACH.alpine).toBeGreaterThan(0.68);
    expect(EXTENSION_REACH.alpine).toBeLessThan(0.85);
  });

  it("finds that the rope lifts a sling on its carabiner alone, and that an alpine draw follows it", () => {
    const r = rope(25, 25, 5, 5);
    const short = checkRunner(horn, sling, "carabiner", r), long = checkRunner(horn, sling, "alpine", r);
    expect(short.lifts).toBe(true);
    expect(long.lifts).toBe(false);
    // The draw is worth its extra length, no more.
    expect(long.spare - short.spare).toBeLessThanOrEqual(EXTENSION_REACH.alpine - EXTENSION_REACH.carabiner + 1e-9);
    expect(long.spare - short.spare).toBeGreaterThan(0.8 * (EXTENSION_REACH.alpine - EXTENSION_REACH.carabiner));
  });

  it("needs more reach the tighter the rope and the more the ridge steepens", () => {
    const spare = (r: RopePast) => checkRunner(horn, sling, "alpine", r).spare;
    expect(spare(rope(25, 25, 5, 5, 200))).toBeLessThan(spare(rope(25, 25, 5, 5, 50)));
    expect(spare(rope(25, 55, 5, 5))).toBeLessThan(spare(rope(25, 25, 5, 5)));
  });

  it("does not call a rope that draws the sling down a lift", () => {
    const below: RopePast = { from: [0, -3, 5], to: [0, -2.2, -5], drag: 1000 };
    const c = checkRunner(horn, sling, "carabiner", below);
    expect(c.spare).toBeLessThan(0);
    expect(c.lifts).toBe(false);
  });

  it("picks the shortest runner that is never lifted, for each horn", () => {
    const seen: string[] = [];
    for (const h of Object.values(HORN_EXAMPLES)) {
      const ropes = past(25, 25, 5);
      const fit = fitRunner(h, ropes);
      expect(fit.fits).toBe(true);
      if (!fit.fits) continue;
      seen.push(`${fit.sling} ${fit.extension}, ${fit.spare.toFixed(2)} m to spare`);
      for (const r of ropes) expect(checkRunner(h, fit.sling, fit.extension, r).lifts).toBe(false);
    }
    expect(seen).toMatchInlineSnapshot(`
      [
        "0.6 alpine, 0.38 m to spare",
        "1.2 carabiner, 0.17 m to spare",
        "2.4 carabiner, 0.75 m to spare",
      ]
    `);
  });

  it("says how much is missing where the ridge steepens too sharply for any of them", () => {
    const fit = fitRunner(horn, past(0, 70, 8, 400));
    expect(fit.fits).toBe(false);
    if (!fit.fits) expect(fit.short).toBeGreaterThan(0);
  });
});
