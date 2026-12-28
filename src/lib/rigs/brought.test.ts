import { expect, it } from "vitest";
import { vDist } from "@/lib/gear/math";
import { steps } from "./checks";
import type { StopId } from "./contract";
import { STOPS } from "./stops";

/** What is in the rock before the climber comes: the bolt's hanger. */
const THERE: Partial<Record<StopId, readonly string[]>> = { "simul-glacier": ["hanger"] };
/** A hand has hold of something this near the middle of a piece, or of what hangs on it, metres. */
const HELD = 0.3;

it.each(Object.keys(STOPS) as StopId[])("at %s nothing is there before a hand brings it", { timeout: 120_000 }, (id) => {
  const stop = STOPS[id]!(), seen = new Set<string>(), wrong: string[] = [];
  const shown = (of: Record<string, unknown>) => Object.keys(of).filter((k) => of[k]);
  const first = stop.at(0);
  expect([...shown(first.items), ...shown(first.strands)]).toEqual([...(THERE[id] ?? [])]);
  for (const name of THERE[id] ?? []) seen.add(name);
  for (const p of steps(400)) {
    const m = stop.at(p);
    for (const name of shown(m.items)) {
      if (seen.has(name)) continue;
      seen.add(name);
      const at = m.items[name]!.pose.position, near = Math.min(Infinity, ...Object.values(m.grips).map((g) => vDist(g.position, at)));
      if (near > HELD) wrong.push(`${name} at ${p}: the nearest hand is ${near.toFixed(2)} m off`);
    }
  }
  expect(wrong).toEqual([]);
});
