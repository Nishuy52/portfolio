import { describe, expect, it } from "vitest";
import { createFace } from "./face";
import { createIce } from "./ice";

const { ice } = createFace();

describe("water ice", () => {
  it("is deterministic", () => {
    const [a, b] = [createIce(5), createIce(5)];
    expect(a.reliefAt(0.3, 29.1)).toBe(b.reliefAt(0.3, 29.1));
    expect(a.curtainsBetween(26, 34)).toEqual(b.curtainsBetween(26, 34));
  });

  it("leaves large plain areas as well as busy ones, and says which", () => {
    let [quiet, busy, all] = [0, 0, 0];
    for (let v = 26; v < 36; v += 0.1) {
      for (let u = -3; u <= 3; u += 0.1) {
        const q = ice.quietAt(u, v);
        all++;
        if (q > 0.7) quiet++;
        if (q < 0.3) busy++;
      }
    }
    expect(quiet / all).toBeGreaterThan(0.15);
    expect(busy / all).toBeGreaterThan(0.3);
    const best = createFace().featuresNear(0, 29, 2.5, ["ice"]).filter((f) => f.kind === "ice" && f.quiet > 0.7 && f.thickness > 0.16);
    expect(best.length).toBeGreaterThan(0);
  });

  it("runs vertically: it varies much faster across than down", () => {
    let [across, down] = [0, 0];
    for (let v = 27; v < 35; v += 0.13) {
      for (let u = -2; u <= 2; u += 0.11) {
        const g = ice.grooveAt(1, u, v);
        across += Math.abs(ice.grooveAt(1, u + 0.05, v) - g);
        down += Math.abs(ice.grooveAt(1, u, v + 0.05) - g);
      }
    }
    expect(across / down).toBeGreaterThan(4);
  });

  it("has a few overhanging edges, all different, only some with icicles", () => {
    const edges = ice.curtainsBetween(20, 38);
    expect(edges.length).toBeGreaterThan(10);
    const halves = edges.map((c) => c.half);
    expect(Math.max(...halves) / Math.min(...halves)).toBeGreaterThan(3);
    const hung = edges.filter((c) => c.icicles.length > 0).length;
    expect(hung).toBeGreaterThan(0);
    expect(hung / edges.length).toBeLessThan(0.7);
    // Open-ended: nothing closes into a U or V.
    for (const c of edges) for (const x of [-1, 1]) expect(ice.edgeAt(c, c.u + x * c.half).strength).toBeCloseTo(0, 9);
  });
});
