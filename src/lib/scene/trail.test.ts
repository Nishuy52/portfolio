import { describe, expect, it } from "vitest";
import { SEGMENT_LEG, SEGMENT_TERRAIN } from "./route";
import { type GroundCover, coverAt, surveyTerrain } from "./survey";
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
    expect(trail.altitudeAt(keyOf("last-belay"))).toBeCloseTo(THREE_QUARTERS_ALTITUDE, 1);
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

describe("the ground under the trail matches the route", () => {
  // The grid the full scene draws.
  const survey = surveyTerrain(terrain, 1.7);
  /** Share of each cover on the ground within a few steps of a leg. */
  const under = (segment: keyof typeof SEGMENT_LEG, spread: number) => {
    const [from, to] = SEGMENT_LEG[segment].map(keyOf);
    const count: Record<GroundCover, number> = { rock: 0, snow: 0, glacier: 0, ice: 0 };
    let all = 0;
    for (let k = from + 0.08; k <= to - 0.07; k += 0.03) {
      const [x, , z] = trail.at(k);
      for (const dx of spread ? [-spread, 0, spread] : [0]) {
        count[coverAt(survey, x + dx, z)]++;
        all++;
      }
    }
    return (c: GroundCover) => count[c] / all;
  };
  /** On a crest: the ground falls away both north and south. */
  const onCrest = (k: number) => {
    const [x, y, z] = trail.at(k);
    return terrain.heightAt(x, z + 7) < y - 2 && terrain.heightAt(x, z - 7) < y - 2;
  };

  it("rock, mixed, glacier, mixed, ice", () => {
    for (const id of ["p1", "p2"] as const) {
      expect(SEGMENT_TERRAIN[id]).toBe("rock");
      expect(under(id, 0)("rock"), id).toBeGreaterThan(0.85);
    }
    for (const id of ["p3", "p4"] as const) {
      expect(SEGMENT_TERRAIN[id]).toBe("mixed");
      const share = under(id, 4);
      expect(share("rock"), `${id} rock`).toBeGreaterThan(0.12);
      expect(share("snow") + share("ice") + share("glacier"), `${id} snow and ice`).toBeGreaterThan(0.12);
    }
    expect(under("glacier", 0)("glacier")).toBeGreaterThan(0.6);
    expect(SEGMENT_TERRAIN.p5).toBe("ice");
    expect(under("p5", 0)("ice")).toBeGreaterThan(0.9);
    // A real face, not a strip under the line.
    expect(under("p5", 4)("ice")).toBeGreaterThan(0.75);
  });

  it("then a rock ridge above the ice, where the climber ends, well below the summit", () => {
    expect(SEGMENT_TERRAIN["on-lead"]).toBe("ridge");
    expect(under("on-lead", 0)("ice")).toBeLessThan(0.1);
    for (let k = keyOf("ridge") + 0.2; k <= keyOf("last-belay"); k += 0.1) expect(onCrest(k), `k=${k}`).toBe(true);
    const [x, , z] = trail.at(keyOf("last-belay"));
    expect(coverAt(survey, x, z)).not.toBe("ice");
    expect(trail.altitudeAt(keyOf("last-belay"))).toBeGreaterThan(trail.altitudeAt(keyOf("ridge")));
    expect(trail.altitudeAt(keyOf("last-belay"))).toBeLessThan(0.82);
  });
});
