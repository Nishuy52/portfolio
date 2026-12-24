/** What the climber's own hands and arms take of the picture, and what they hide. */

import { Vector3 } from "three";
import { beforeAll, expect, it } from "vitest";
import { loadRig, sampleRig } from "@/lib/rigs/sample";
import { STOPS } from "@/lib/rigs/stops";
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

const LOOKS = 50;
/** Not placing it: on the way there, and what comes after. */
const NOT_YET = new Set(["approach"]), AFTER = /^(clip|tie|hang|lock|feed|pull|take)/;

it("a piece can be seen while it is placed, and all of it once the hand has left", { timeout: 300_000 }, () => {
  const seen = sightOf(), { across, up } = lensOf(view), wrong: string[] = [];
  let count = 0;
  for (const { id, from, to } of placements) {
    const stop = STOPS[id]!();
    const pieces = Object.entries(stop.items).flatMap(([name, spec]) => ((points) => (points ? [{ name, points }] : []))(pointsOf(spec)));
    if (!pieces.length) continue;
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
  }
  expect(count).toBeGreaterThan(8);
  expect(wrong).toEqual([]);
});
