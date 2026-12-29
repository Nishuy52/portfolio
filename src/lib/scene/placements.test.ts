import { describe, expect, it } from "vitest";
import { createFace } from "./face";
import { LEVEL, footHeightAt } from "./foot";
import { type Vec3, turnBy } from "./math";
import { BELAY_STAND, SECOND_PATH, SECOND_WAY, WALL_SITES, type WallSiteId, belayFlake, captureBoulder, getRidge, isStop, ridgePlan, ropePast, ropeToSecond, wallFeatures } from "./placements";
import { createRidge } from "./ridge";

/** What the gear, hands, rope and people builders take from the route. */

const onStage = ({ position, turn }: { position: Vec3; turn: number }, p: Vec3) => turnBy(turn, p).map((v, i) => v + position[i]) as Vec3;
const between = (a: Vec3, b: Vec3, n = 60) => Array.from({ length: n + 1 }, (_, i) => a.map((v, k) => v + ((b[k] - v) * i) / n) as Vec3);

describe("stops on the walls", () => {
  it("have the rock or ice that each piece needs, within reach", () => {
    const face = createFace();
    for (const id of Object.keys(WALL_SITES) as WallSiteId[]) {
      const { suits, kind, u, v } = WALL_SITES[id];
      const features = wallFeatures(face, id);
      expect(features.length, id).toBe(kind === "belay" ? suits.length : 1);
      for (const f of features) expect(Math.hypot(f.position[0] - u, f.position[1] - v), id).toBeLessThan(1.3);
    }
  });
});

describe("the ground the ropes lie on", () => {
  it("is measured a little at a time, and is the same as all at once", () => {
    const [bit, once] = [createRidge(), createRidge()];
    let steps = 0;
    while (!bit.survey(0.001)) steps++;
    expect(steps).toBeGreaterThan(50);
    for (const { position: [x, , z] } of once.horns) expect(bit.topAt(x, z)).toBe(once.topAt(x, z));
  });
});

describe("stops on the ridge", () => {
  const { sites, stands } = ridgePlan(3);
  it("are at every other card, a horn and a crack in turn, in order", () => {
    expect(sites.map((s) => s.card!.index)).toEqual([0, 1, 2, 3].filter(isStop));
    expect(sites.map((s) => s.feature.kind)).toEqual(["horn", "crack"]);
    for (let i = 1; i < stands.length; i++) expect(stands[i]).toBeGreaterThan(stands[i - 1] + 2);
    expect(stands[stands.length - 1]).toBeLessThan(BELAY_STAND);
  });
});

describe("the slung rocks", () => {
  it("hold a sling at the waist: the boulder is wider above and below it", () => {
    const { shape, position } = captureBoulder();
    const across = (o: readonly (readonly [number, number])[]) => Math.max(...o.map((p) => p[0])) - Math.min(...o.map((p) => p[0]));
    const waist = across(shape.outline);
    expect(Math.max(...shape.sections.filter((s) => s.y > 0.1).map((s) => across(s.outline)))).toBeGreaterThan(waist * 1.2);
    expect(across(shape.sections[0].outline)).toBeGreaterThan(waist * 1.2);
    expect(position).toEqual(getRidge().horns.find((h) => h.id === "ridge-horn-0")!.sling.centre);
  });

  it("let the rope run past the boulder along the crest, clear of all rock", () => {
    const rock = captureBoulder();
    const { from, to } = rock.line;
    expect(Math.hypot(...to.map((v, i) => v - from[i]))).toBeGreaterThan(5);
    for (const p of between(from, to)) {
      expect(Math.hypot(p[0], p[2])).toBeGreaterThan(0.6);
      const [x, y, z] = onStage(rock, p);
      expect(y - getRidge().topAt(x, z)).toBeGreaterThan(0.2);
    }
    for (const p of ropePast("ridge-placement-1", 3)!.to) expect(p.every(Number.isFinite)).toBe(true);
  });

  it("end with a flake whose master point hangs within reach of the stance", () => {
    const { shape, position } = belayFlake();
    const { stance } = getRidge();
    expect(shape.height).toBeGreaterThan(0.5);
    expect(position[1] - stance.masterPoint[1]).toBeGreaterThan(1);
    expect(position[1] - stance.masterPoint[1]).toBeLessThan(1.25);
    expect(Math.hypot(...stance.eye.map((v, i) => v - stance.masterPoint[i]))).toBeLessThan(1.5);
  });
});

describe("the second", () => {
  it("climbs on the rock, with handholds beside the way", () => {
    let holds = 0;
    for (let s = 0; s <= SECOND_PATH.length; s += 0.1) {
      const { position: [x, y, z], heading } = SECOND_PATH.at(s);
      expect(Math.abs(SECOND_PATH.heightAt(x, z) - y), `at ${s}`).toBeLessThan(0.3);
      for (const side of [-0.9, -0.7, -0.5, 0.5, 0.7, 0.9]) {
        const up = SECOND_PATH.heightAt(x + side * Math.cos(heading), z - side * Math.sin(heading)) - y;
        if (up > 0.5 && up < 1.3) holds++;
      }
    }
    expect(holds).toBeGreaterThan(3);
  });

  it("is on a rope that runs over the crest and not through it", () => {
    for (const s of [SECOND_WAY.from, SECOND_WAY.to]) for (const [x, y, z] of ropeToSecond(s).slice(0, 34)) expect(y - getRidge().heightAt(x, z)).toBeGreaterThan(0);
  });
});

describe("the foot of the first pitch", () => {
  it("is level enough for two to stand side by side", () => {
    const heights: number[] = [];
    for (let x = -LEVEL.halfWidth; x <= LEVEL.halfWidth; x += 0.2) for (let z = 0.6; z <= LEVEL.depth; z += 0.2) heights.push(footHeightAt(x, z));
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.05);
  });
});
