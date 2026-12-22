import { describe, expect, it } from "vitest";
import { PEAK_HEIGHT, SHELF, createTerrain } from "./terrain";
import { KEY_WAYPOINTS, THREE_QUARTERS_ALTITUDE, TRAIL_LIFT, createTrail, keyOf } from "./trail";

const terrain = createTerrain();
const trail = createTrail(terrain);

describe("trail", () => {
  it("lies on the ground everywhere", () => {
    // The samples are draped; between two of them (0.8 apart) the line may
    // step across the gap from one rib to the next.
    for (const [x, y, z] of trail.points) expect(y - TRAIL_LIFT).toBeCloseTo(terrain.heightAt(x, z), 6);
  });

  it("goes from the valley to the summit, always onwards", () => {
    expect(trail.altitudeAt(keyOf("valley"))).toBeLessThan(0.15);
    expect(trail.altitudeAt(keyOf("summit"))).toBeCloseTo(1, 1);
    let prev = -1;
    for (let k = 0; k <= KEY_WAYPOINTS.length - 1; k += 0.05) {
      expect(trail.distanceAt(k)).toBeGreaterThan(prev);
      prev = trail.distanceAt(k);
    }
  });

  it("crosses the glacier on its shelf and ends the page about three-quarters up", () => {
    for (let k = keyOf("glacier-in"); k <= keyOf("glacier-out"); k += 0.1) {
      expect(trail.altitudeAt(k)).toBeGreaterThan(SHELF.from - 0.01);
      expect(trail.altitudeAt(k)).toBeLessThan(SHELF.to + 0.01);
    }
    expect(trail.altitudeAt(keyOf("three-quarters"))).toBeCloseTo(THREE_QUARTERS_ALTITUDE, 1);
    expect(THREE_QUARTERS_ALTITUDE).toBeGreaterThan(0.7);
    expect(THREE_QUARTERS_ALTITUDE).toBeLessThan(0.8);
  });

  it("is never hidden from the south: nothing in front of the face is as high", () => {
    for (let k = keyOf("foot"); k <= keyOf("summit"); k += 0.05) {
      const [x, y, z] = trail.at(k);
      for (let s = z + 4; s < 230; s += 2) expect(terrain.heightAt(x, s), `k=${k} z=${s}`).toBeLessThan(y + 0.03 * PEAK_HEIGHT);
    }
  });

  it("clamps outside its ends and is deterministic", () => {
    expect(trail.at(-1)).toEqual(trail.at(0));
    expect(trail.at(99)).toEqual(trail.at(KEY_WAYPOINTS.length - 1));
    expect(createTrail(createTerrain()).points).toEqual(trail.points);
  });
});
