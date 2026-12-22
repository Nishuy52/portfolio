import { describe, expect, it } from "vitest";
import {
  PEAK_HEIGHT,
  SUMMIT_PATCH_HALF,
  TERRAIN_SIZE,
  TERRAIN_ZONES,
  ZONE_BOUNDARIES,
  createTerrain,
  faceRadiusAt,
  gridCoordinate,
  zoneAt,
} from "./terrain";

describe("generated peak", () => {
  const terrain = createTerrain();

  it("is deterministic for a seed and differs between seeds", () => {
    const again = createTerrain();
    const other = createTerrain(1);
    for (const [x, z] of [[0, 0], [40, 70], [-120, 33], [300, -280]]) {
      expect(again.heightAt(x, z)).toBe(terrain.heightAt(x, z));
    }
    expect(other.heightAt(40, 70)).not.toBe(terrain.heightAt(40, 70));
  });

  it("has its summit at PEAK_HEIGHT and nothing on the mesh much higher", () => {
    expect(terrain.heightAt(0, 0)).toBeCloseTo(PEAK_HEIGHT, 6);
    let max = -Infinity;
    for (let u = -1; u <= 1; u += 0.02) {
      for (let v = -1; v <= 1; v += 0.02) {
        const h = terrain.heightAt(gridCoordinate(u), gridCoordinate(v));
        expect(Number.isFinite(h)).toBe(true);
        max = Math.max(max, h);
      }
    }
    expect(max).toBeLessThan(PEAK_HEIGHT * 1.06);
  });

  it("climbs from the valley to the summit along the south face", () => {
    // Coarse samples: noise may wobble locally but the face rises overall.
    const samples = [180, 140, 100, 60, 20, 0].map((z) => terrain.heightAt(0, z));
    for (let i = 1; i < samples.length; i++) expect(samples[i]).toBeGreaterThan(samples[i - 1]);
    expect(samples[0]).toBeLessThan(PEAK_HEIGHT * 0.25);
  });

  it("has a grid that covers the mesh and is densest at the summit", () => {
    expect(gridCoordinate(1)).toBeCloseTo(TERRAIN_SIZE / 2);
    expect(gridCoordinate(-1)).toBeCloseTo(-TERRAIN_SIZE / 2);
    const step = 0.01;
    expect(gridCoordinate(step) - gridCoordinate(0)).toBeLessThan(gridCoordinate(1) - gridCoordinate(1 - step));
  });

  it("adds fine detail only inside the summit patch, meeting the coarse mesh at its edge", () => {
    expect(terrain.fineHeightAt(0, 0)).toBeCloseTo(PEAK_HEIGHT, 6);
    let maxDiff = 0;
    for (let u = -1.2; u <= 1.2; u += 0.01) {
      for (const [x, z] of [
        [u * SUMMIT_PATCH_HALF, SUMMIT_PATCH_HALF],
        [SUMMIT_PATCH_HALF, u * SUMMIT_PATCH_HALF],
        [u * 300, -250],
      ]) {
        // On the patch edge and outside it the two agree exactly.
        expect(terrain.fineHeightAt(x, z)).toBe(terrain.heightAt(x, z));
      }
      for (let v = -1; v <= 1; v += 0.05) {
        const [x, z] = [u * SUMMIT_PATCH_HALF, v * SUMMIT_PATCH_HALF];
        maxDiff = Math.max(maxDiff, Math.abs(terrain.fineHeightAt(x, z) - terrain.heightAt(x, z)));
      }
    }
    // Detail, not a new landform: a few units on a 100-unit peak.
    expect(maxDiff).toBeGreaterThan(0.5);
    expect(maxDiff).toBeLessThan(6.5);
  });

  it("aims the camera at the face: radius shrinks to 0 at the summit", () => {
    expect(faceRadiusAt(1)).toBe(0);
    expect(faceRadiusAt(0)).toBeGreaterThan(faceRadiusAt(0.5));
  });
});

describe("terrain zones", () => {
  it("run rock, mixed, glacier, mixed, ice, summit from the bottom up", () => {
    expect(TERRAIN_ZONES.map((z) => z.id)).toEqual(["rock", "mixed", "glacier", "mixed", "ice", "summit"]);
    for (let i = 1; i < TERRAIN_ZONES.length; i++) expect(TERRAIN_ZONES[i].from).toBe(TERRAIN_ZONES[i - 1].to);
    expect(ZONE_BOUNDARIES).toHaveLength(5);
  });

  it("maps altitude to the zone it falls in", () => {
    expect(zoneAt(-0.1)).toBe("rock");
    expect(zoneAt(0.1)).toBe("rock");
    expect(zoneAt(0.3)).toBe("mixed");
    expect(zoneAt(0.5)).toBe("glacier");
    expect(zoneAt(0.6)).toBe("mixed");
    expect(zoneAt(0.75)).toBe("ice");
    expect(zoneAt(0.95)).toBe("summit");
    expect(zoneAt(1.2)).toBe("summit");
  });
});
