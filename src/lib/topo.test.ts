import { describe, expect, it } from "vitest";
import { TOPO_SEEDS, generateTopo, topoSvg } from "./topo";

describe("generateTopo", () => {
  it("is deterministic for a seed", () => {
    expect(generateTopo("p1", { cells: 30 })).toEqual(generateTopo("p1", { cells: 30 }));
    // bypass the cache: a fresh option set computes again and must still match
    const a = generateTopo("p2", { cells: 31 });
    const b = generateTopo("p2", { cells: 31, levels: 12 });
    expect(a.paths.map((p) => p.d)).toEqual(b.paths.map((p) => p.d));
  });

  it("differs between seeds", () => {
    expect(generateTopo("p1").paths[0].d).not.toEqual(generateTopo("p2").paths[0].d);
  });

  it("emits finite, in-bounds path data of modest size", () => {
    for (const seed of TOPO_SEEDS) {
      const topo = generateTopo(seed);
      expect(topo.paths.length).toBeGreaterThan(4);
      const all = topo.paths.map((p) => p.d).join("");
      expect(all).toMatch(/^M/);
      expect(all).not.toMatch(/NaN|Infinity|undefined/);
      const nums = all.split(/[MLQ ]/).filter(Boolean).map(Number);
      expect(nums.every((n) => Number.isFinite(n) && n >= -1 && n <= 1201)).toBe(true);
      // keep the inline SVG light
      expect(all.length).toBeLessThan(40_000);
      expect(topo.paths.some((p) => p.index)).toBe(true);
    }
  });

  it("serialises a standalone SVG document", () => {
    const svg = topoSvg("p1");
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 1200 800"/);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toBe(topoSvg("p1"));
    expect(svg).not.toMatch(/<script|on\w+=/i);
  });
});
