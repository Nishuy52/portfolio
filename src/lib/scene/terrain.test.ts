import { describe, expect, it } from "vitest";
import { drawMountainInk } from "./mountainInk";
import { selectSceneConfig } from "./sceneMode";
import { surveyTerrain } from "./survey";
import { PEAK_HEIGHT, SHELF, TERRAIN_SIZE, createTerrain, shelf } from "./terrain";

const terrain = createTerrain();
/** Coarse, for speed; snow is judged on the grid the full scene uses. */
const survey = surveyTerrain(terrain, 4);

describe("generated peak", () => {
  it("is deterministic for a seed and differs between seeds", () => {
    const again = createTerrain();
    const other = createTerrain(1);
    for (const [x, z] of [[0, 0], [40, 70], [-120, 33], [300, -280]]) {
      expect(again.heightAt(x, z)).toBe(terrain.heightAt(x, z));
    }
    expect(other.heightAt(40, 70)).not.toBe(terrain.heightAt(40, 70));
  });

  it("has its summit at PEAK_HEIGHT and nothing much higher", () => {
    expect(terrain.heightAt(0, 0)).toBeCloseTo(PEAK_HEIGHT, 6);
    let max = -Infinity;
    for (const h of survey.height) {
      expect(Number.isFinite(h)).toBe(true);
      max = Math.max(max, h);
    }
    expect(max).toBeLessThan(PEAK_HEIGHT * 1.06);
  });

  it("flattens the profile into a glacier bench without ever going downhill", () => {
    let prev = shelf(0);
    for (let i = 1; i <= 1000; i++) {
      const h = shelf(i / 1000);
      expect(h).toBeGreaterThan(prev);
      prev = h;
    }
    const mid = (SHELF.from + SHELF.to) / 2;
    expect(shelf(mid + 0.005) - shelf(mid - 0.005)).toBeLessThan(0.01 * 0.5);
  });
});

describe("survey", () => {
  it("covers the whole mesh, densest where the page looks", () => {
    expect(survey.xs[0]).toBeCloseTo(-TERRAIN_SIZE / 2);
    expect(survey.xs[survey.nx - 1]).toBeCloseTo(TERRAIN_SIZE / 2);
    for (let i = 1; i < survey.nx; i++) expect(survey.xs[i]).toBeGreaterThan(survey.xs[i - 1]);
    expect(survey.xs[2] - survey.xs[1]).toBeGreaterThan(survey.step * 3);
  });

  it("puts snow and rock at every height: cover follows the ground, not altitude bands", () => {
    // In every tenth of the mountain's height, both occur.
    const bands = Array.from({ length: 9 }, () => ({ snow: 0, rock: 0 }));
    survey.height.forEach((h, i) => {
      const band = bands[Math.floor((h / PEAK_HEIGHT) * 10)];
      if (band && h > 0) band[survey.snow[i] > 0 ? "snow" : "rock"]++;
    });
    bands.slice(1).forEach((b, k) => {
      expect(b.snow, `snow in band ${k + 1}`).toBeGreaterThan(0);
      expect(b.rock, `rock in band ${k + 1}`).toBeGreaterThan(0);
    });
  });

  it("keeps snow off the steepest ground and on the gentlest", () => {
    const config = selectSceneConfig({ webgl: true, reducedMotion: false, coarsePointer: false, smallViewport: false, lowPower: false }, "walk");
    const step = config.kind === "webgl" ? config.detail.terrainStep : NaN;
    const s = surveyTerrain(terrain, step);
    // Steepest first; the side the camera sees, above the valley floor.
    const classes = [0, 0.5, 0.65, 0.85].map((from) => ({ from, all: 0, snow: 0 }));
    s.height.forEach((h, i) => {
      const [x, z] = [s.xs[i % s.nx], s.zs[Math.floor(i / s.nx)]];
      if (h < 25 || z < 0 || Math.abs(x) > 90) return;
      const c = classes.findLast((q) => s.normal[i * 3 + 1] >= q.from)!;
      c.all++;
      if (s.snow[i] > 0) c.snow++;
    });
    const share = classes.map((c) => c.snow / c.all);
    for (let i = 1; i < share.length; i++) expect(share[i], `slope class ${i}`).toBeGreaterThan(share[i - 1]);
    expect(share[0]).toBeLessThan(0.45);
    expect(share[3]).toBeGreaterThan(0.85);
  });
});

describe("mountain pen work", () => {
  const detail = { hatchSpacing: 5, ridgeThreshold: 4 };
  const ink = drawMountainInk(survey, detail);

  it("is deterministic", () => {
    const again = drawMountainInk(surveyTerrain(createTerrain(), 4), detail);
    expect(again.position).toEqual(ink.position);
    expect(again.info).toEqual(ink.info);
  });

  it("is well formed: finite, in-range indices, always-drawn lines and hatching", () => {
    const vertices = ink.position.length / 3;
    expect(ink.info.length).toBe(vertices * 4);
    expect(ink.position.every(Number.isFinite)).toBe(true);
    expect(Math.max(...ink.index)).toBeLessThan(vertices);
    const ranks = Array.from({ length: vertices }, (_, i) => ink.info[i * 4 + 2]);
    expect(ranks.some((r) => r <= -0.5)).toBe(true);
    expect(ranks.some((r) => r > 0)).toBe(true);
  });
});
