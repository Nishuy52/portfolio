import { Vector3 } from "three";
import { expect, it } from "vitest";
import { vDist } from "@/lib/gear/math";
import type { Vec3 } from "@/lib/gear/types";
import { facingOf, shiftOf } from "@/lib/hands/journey/sample";
import { journeyAt, lensOf, turnFor } from "@/lib/scene/journey";
import { steps } from "./checks";
import type { StopId } from "./contract";
import { STOPS } from "./stops";
import { LAYOUT, RANGES } from "./stops/eyes";

/** What is in the rock before the climber comes: the bolt's hanger. */
const THERE: Partial<Record<StopId, readonly string[]>> = { "simul-glacier": ["hanger"] };
/** A hand has hold of something this near the middle of a piece, or of what hangs on it, metres. */
const HELD = 0.3;
/** How far a piece reaches from its middle, at the most, metres. */
const REACHES = 0.08;
const VIEW = { width: 1440, height: 900 };

/** Whether any of a piece at `at` can be in the picture. It sets off from the harness, under the picture, with a hand still on its way to it: only what is seen has to be in a hand. */
function inPicture(id: StopId, p: number, at: Vec3): boolean {
  const { from, to } = RANGES.find((r) => r.id === id)!, j = journeyAt(from + (to - from) * p, LAYOUT), turn = turnFor(VIEW, j.ground), { across, up } = lensOf(VIEW);
  const q = new Vector3(...at).sub(new Vector3(...j.eye)).applyQuaternion(facingOf(j, turn.yaw).view.invert());
  return q.z < REACHES && Math.abs(q.x - q.z * across * shiftOf(j, turn)) < -q.z * across + REACHES && Math.abs(q.y) < -q.z * up + REACHES;
}

it.each(Object.keys(STOPS) as StopId[])("at %s nothing is seen before a hand brings it", { timeout: 1_200_000 }, (id) => {
  const stop = STOPS[id]!(), seen = new Set<string>(), wrong: string[] = [];
  const shown = (of: Record<string, unknown>) => Object.keys(of).filter((k) => of[k]);
  const first = stop.at(0);
  expect([...shown(first.items), ...shown(first.strands)]).toEqual([...(THERE[id] ?? [])]);
  for (const name of THERE[id] ?? []) seen.add(name);
  for (const p of steps(400)) {
    const m = stop.at(p);
    for (const name of shown(m.items)) {
      if (seen.has(name)) continue;
      const at = m.items[name]!.pose.position;
      if (!inPicture(id, p, at)) continue;
      seen.add(name);
      const ends = [at, ...(name === "drawBottom" && m.items.drawTop ? [m.items.drawTop.pose.position] : [])];
      // A draw is brought by its top end; on a long sling the other hangs an arm's length below it.
      const near = Math.min(Infinity, ...Object.values(m.grips).flatMap((g) => ends.map((e) => vDist(g.position, e))));
      if (near > HELD) wrong.push(`${name} at ${p}: the nearest hand is ${near.toFixed(2)} m off`);
    }
  }
  expect(wrong).toEqual([]);
});
