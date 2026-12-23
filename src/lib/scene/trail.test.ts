import { describe, expect, it } from "vitest";
import type { Vec3 } from "./math";
import { drawMountain } from "./mountain";
import { DETAIL } from "./sceneMode";
import { SEGMENT_LEG, SEGMENT_TERRAIN } from "./route";
import { type GroundCover, coverAt, drawnTerrain, surveyTerrain } from "./survey";
import { PEAK_HEIGHT, SHELF, createTerrain } from "./terrain";
import { BELAY_ALTITUDE, KEY_WAYPOINTS, TRAIL_LIFT, createTrail, keyOf } from "./trail";

// Laid on the mountain as it is drawn.
const terrain = drawnTerrain(surveyTerrain(createTerrain(), DETAIL.full.terrainStep));
const trail = createTrail(terrain);

describe("trail", () => {
  it("lies on the ground everywhere", () => {
    // The samples are draped; between two of them (0.8 apart) the line may
    // step across the gap from one rib to the next.
    for (const [x, y, z] of trail.points) expect(y - TRAIL_LIFT).toBeCloseTo(terrain.heightAt(x, z), 6);
  });

  it.each(["full", "lite"] as const)("the dashes lie on the drawn mountain all along, at %s detail", (detail) => {
    const { terrainStep, mountain } = DETAIL[detail];
    const drawing = drawMountain(terrainStep, mountain);
    // Against the triangles that are drawn, looked up from above.
    const { position, index } = drawing.surface;
    const at = (i: number): Vec3 => [position[i * 3], position[i * 3 + 1], position[i * 3 + 2]];
    const cells = new Map<string, number[]>();
    for (let i = 0; i < index.length; i += 3) {
      const t = [0, 1, 2].map((k) => at(index[i + k]));
      const [x0, x1, z0, z1] = [Math.min(...t.map((p) => p[0])), Math.max(...t.map((p) => p[0])), Math.min(...t.map((p) => p[2])), Math.max(...t.map((p) => p[2]))].map((v) => Math.floor(v / 4));
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) cells.set(`${x},${z}`, [...(cells.get(`${x},${z}`) ?? []), i]);
    }
    const heightAt = (x: number, z: number) => {
      for (const i of cells.get(`${Math.floor(x / 4)},${Math.floor(z / 4)}`) ?? []) {
        const [a, b, c] = [0, 1, 2].map((k) => at(index[i + k]));
        const area = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
        const u = ((b[0] - x) * (c[2] - z) - (b[2] - z) * (c[0] - x)) / area;
        const v = ((c[0] - x) * (a[2] - z) - (c[2] - z) * (a[0] - x)) / area;
        if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) return u * a[1] + v * b[1] + (1 - u - v) * c[1];
      }
      return NaN;
    };
    const p = drawing.trail.position;
    expect(p.length).toBeGreaterThan(300);
    for (let i = 0; i < p.length; i += 3) {
      const above = p[i + 1] - heightAt(p[i], p[i + 2]);
      expect(above, `at ${p[i]}, ${p[i + 2]}`).toBeGreaterThan(0);
      expect(above, `at ${p[i]}, ${p[i + 2]}`).toBeLessThan(TRAIL_LIFT + 0.05);
    }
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

  it("crosses the glacier on its shelf and ends the page high on the ridge, short of the summit", () => {
    for (let k = keyOf("glacier-in"); k <= keyOf("glacier-out"); k += 0.1) {
      expect(trail.altitudeAt(k)).toBeGreaterThan(SHELF.from - 0.01);
      expect(trail.altitudeAt(k)).toBeLessThan(SHELF.to + 0.01);
    }
    expect(trail.altitudeAt(keyOf("last-belay"))).toBeCloseTo(BELAY_ALTITUDE, 1);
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
    expect(createTrail(terrain).points).toEqual(trail.points);
  });
});

describe("the ground under the trail matches the route", () => {
  // The grid the full scene draws.
  const survey = surveyTerrain(createTerrain(), DETAIL.full.terrainStep);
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
      expect(share("rock"), `${id} rock`).toBeGreaterThan(0.1);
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
