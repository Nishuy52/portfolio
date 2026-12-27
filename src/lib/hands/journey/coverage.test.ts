/** What the climber's own hands and arms take of the picture, and what they hide. */

import { Matrix4, Quaternion, Vector3 } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { bonesOf } from "@/lib/rigs/articulate";
import { stopOf } from "@/lib/rigs/checks";
import { loadRig, sampleRig } from "@/lib/rigs/sample";
import { lensOf, plannedOf, turnFor } from "@/lib/scene/journey";
import { walkPage } from "@/lib/scene/testPage";
import { type Cover, coverOf } from "./cover";
import { pointsOf } from "./piece";
import { facingOf, shiftOf } from "./sample";
import { sightOf } from "./sight";
import { walkOf } from "./walk";

const view = { width: 1614, height: 1030 };
const { placements } = plannedOf(walkPage(view.height).layout);
const walk = walkOf(view, sampleRig);

beforeAll(async () => {
  for (const q of placements) await loadRig(q.id);
});

it("mostly glove and forearm are seen, and never much of them", { timeout: 300_000 }, () => {
  const cover = coverOf(lensOf(view));
  const at: number[] = [];
  for (const q of placements) for (let i = 0; i < 30; i++) at.push(q.from + ((q.to - q.from) * (i + 0.5)) / 30);
  for (let p = 0.08; p < 0.95; p += 0.004) at.push(p);
  const list = at.map((p) => {
    const { journey, hands } = walk.handsAt(p), turn = turnFor(view, journey.ground);
    return { px: Math.round(p * walk.px), ...cover(hands, facingOf(journey, turn.yaw).view.invert(), shiftOf(journey, turn)) };
  });
  const over = (of: (c: Cover) => number, most: number) => list.filter((c) => of(c) > most).map((c) => `${c.px}: ${(100 * of(c)).toFixed(1)} %`);
  // Most as the first piece of an anchor comes up past the eye.
  expect(over((c) => c.upper, 0.115)).toEqual([]);
  expect(over((c) => c.upper + c.forearm + c.glove, 0.28)).toEqual([]);
  // More than a twentieth is rare.
  expect(over((c) => c.upper, 0.05).length / list.length).toBeLessThan(0.05);
});

it("the arm that holds on hides none of the draw", { timeout: 120_000 }, () => {
  const seen = sightOf(), wrong: string[] = [];
  for (const { id, from, to } of placements.filter((q) => q.id.endsWith("-protection"))) {
    const stop = stopOf(id);
    const draws = Object.entries(stop.items).filter(([name, spec]) => !pointsOf(spec) && name !== "rope");
    for (const p of [0.6, 0.8, 1]) {
      const { items } = stop.at(p), { journey, hands } = walk.handsAt(from + (to - from) * p), eye = new Vector3(...journey.eye);
      const points = draws.flatMap(([name, spec]) => {
        const item = items[name];
        if (!item) return [];
        const root = new Matrix4().compose(new Vector3(...item.pose.position), new Quaternion(...item.pose.orientation), new Vector3(1, 1, 1));
        return Object.values(bonesOf(spec, item.params ?? [])).map((b) => new Vector3(...b.position).applyMatrix4(root).sub(eye));
      });
      if (!points.length) continue;
      // The other one works on it, and may be in front of it.
      const gone = { ...hands.right, placement: hands.left.placement, pose: hands.left.pose };
      const free = seen({ ...hands, right: { ...gone, placement: { ...gone.placement, wrist: new Vector3(0, -5, 5), arm: { ...gone.placement.arm, shoulder: new Vector3(0, -5, 5.6), elbow: new Vector3(0, -5, 5.3), wrist: new Vector3(0, -5, 5) } } } }, points).filter(Boolean).length / points.length;
      if (free < 0.9) wrong.push(`${id} ${p}: ${(100 * free).toFixed(0)} % of the draw past the left arm`);
    }
  }
  expect(wrong).toEqual([]);
});

const LOOKS = 50;
/** Not placing it: on the way there, and what comes after. */
const NOT_YET = new Set(["approach"]), AFTER = /^(clip|tie|hang|lock|feed|pull|take)/;

describe("a piece can be seen while it is placed, and all of it once the hand has left", () => {
  let count = 0;
  it.each(placements)("at $id", { timeout: 300_000 }, ({ id, from, to }) => {
    const seen = sightOf(), { across, up } = lensOf(view), wrong: string[] = [];
    const stop = stopOf(id);
    const pieces = Object.entries(stop.items).flatMap(([name, spec]) => ((points) => (points ? [{ name, points }] : []))(pointsOf(spec)));
    if (!pieces.length) return;
    // While one is placed, and at the end.
    const moments = Array.from({ length: LOOKS + 1 }, (_, i) => i / LOOKS).flatMap((p) => {
      const phase = sampleRig(id, p).grips.right?.phase ?? "";
      const placing = !!phase && !NOT_YET.has(phase) && !AFTER.test(phase);
      return placing || p === 1 ? [{ placing, items: stop.at(p).items, ...walk.handsAt(from + (to - from) * p) }] : [];
    });
    for (const { name, points } of pieces) {
      const looks: { placing: boolean; free: number }[] = [];
      for (const { placing, items, journey, hands } of moments) {
        const item = items[name];
        if (!item) continue;
        const eye = new Vector3(...journey.eye), own = points(item).map((q) => q.sub(eye));
        // Above the picture there is nothing to hide.
        const turn = turnFor(view, journey.ground), at = own[0].clone().applyQuaternion(facingOf(journey, turn.yaw).view.invert());
        if (placing && (at.z > 0 || Math.abs(at.x / -at.z / across + shiftOf(journey, turn)) > 1 || Math.abs(at.y / at.z / up) > 1)) continue;
        // At a belay the other piece may be what is placed.
        if (placing && hands.right.placement.wrist.distanceTo(own[0]) > 0.3) continue;
        looks.push({ placing, free: seen(hands, own).filter(Boolean).length / own.length });
      }
      const placing = looks.filter((l) => l.placing);
      if (placing.length) {
        count++;
        const share = placing.filter((l) => l.free >= 0.3).length / placing.length;
        if (share < 0.6) wrong.push(`${id} ${name}: seen in ${(100 * share).toFixed(0)} % of its placing`);
      }
      const last = looks[looks.length - 1];
      if (last.free < 0.95) wrong.push(`${id} ${name}: ${(100 * last.free).toFixed(0)} % seen at the end`);
    }
    expect(wrong).toEqual([]);
  });
  it("on the way there are pieces enough", () => expect(count).toBeGreaterThan(8));
});

it("the knot of the last belay is seen while it is tied", { timeout: 120_000 }, () => {
  const seen = sightOf(), { from, to } = placements.find((q) => q.id === "last-belay")!, stop = stopOf("last-belay"), free: number[] = [];
  for (let p = 0; p < 1; p += 0.005) {
    if (!["tie", "tension"].includes(sampleRig("last-belay", p).grips.left?.phase ?? "")) continue;
    const { journey, hands } = walk.handsAt(from + (to - from) * p), eye = new Vector3(...journey.eye);
    const knot = Object.entries(stop.at(p).strands).flatMap(([name, s]) => (name.startsWith("knot") && s ? s.points.filter((_, i) => i % 4 === 0).map((q) => new Vector3(...q).sub(eye)) : []));
    free.push(seen(hands, knot).filter(Boolean).length / knot.length);
  }
  expect(free.length).toBeGreaterThan(15);
  expect(free.filter((f) => f >= 0.6).length / free.length, free.map((f) => f.toFixed(2)).join(" ")).toBeGreaterThan(0.8);
});
