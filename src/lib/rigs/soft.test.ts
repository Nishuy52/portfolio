import { describe, expect, it, vi } from "vitest";
import { vDist, vLen, vSub } from "@/lib/gear/math";
import type { Vec3 } from "@/lib/gear/types";
import { inRock, steps, stopOf } from "./checks";
import type { StopId } from "./contract";
import { STOPS } from "./stops";
import { hipOf } from "./stops/common";
import { eyeAt } from "./stops/eyes";

vi.setConfig({ testTimeout: 120_000 });

const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

/**
 * Nothing soft holds itself up: a run of rope, cord or sling that stands above
 * the straight line between two things that hold it does so only over rock,
 * over gear or in a hand. `span` metres of it at a time, longer than any bend
 * its own stiffness keeps.
 */
describe.each(Object.keys(STOPS) as StopId[])("what is soft at %s", (id) => {
  it("does not stand up by itself", () => {
    const { eye, yaw } = eyeAt(id), hip = hipOf(eye, yaw);
    const stop = stopOf(id), up: Record<string, string> = {}, worst: Record<string, number> = {};
    for (const p of steps(40).slice(4)) {
      const m = stop.at(p);
      const holds: Vec3[] = [...Object.values(m.items).flatMap((i) => (i ? [i.pose.position] : [])), ...Object.values(m.grips).map((g) => g!.position)];
      for (const [k, s] of Object.entries(m.strands)) {
        if (!s || s.points.length < 8) continue;
        for (let i = 0; i < s.points.length; i += 3) {
          let j = i, long = 0;
          while (j < s.points.length - 1 && long < 0.16) long += vDist(s.points[j], s.points[++j]);
          if (long < 0.16) break;
          const a = s.points[i], b = s.points[j], n = Math.floor((i + j) / 2), q = s.points[n], c = mid(a, b);
          const over = q[1] - c[1];
          // As stiff as a rope is, it turns over in a bend 5 cm across at the least.
          if (over < 0.05 || over <= (worst[k] ?? 0)) continue;
          // Something under it: rock, gear, a hand, or itself pulled over another strand.
          const near = (d: number) => holds.some((h) => vLen(vSub(h, q)) < d);
          const rest = [0, 0.01, 0.02, 0.03].some((d) => inRock(id, [q[0], q[1] - d, q[2]]) > -0.012 || inRock(id, [q[0], q[1], q[2] - d]) > -0.012);
          const on = Object.entries(m.strands).some(([o, t]) => o !== k && t?.points.some((x) => vDist(x, q) < 0.02));
          // At the harness, out of view, it comes out of the hand or off the loop it hung from.
          if (near(0.13) || vDist(q, hip) < 0.3 || rest || on) continue;
          worst[k] = over;
          up[k] = `${(over * 1000).toFixed(0)} mm at ${p}: ${q.map((v) => v.toFixed(2))}`;
        }
      }
    }
    expect(up).toEqual({});
  });
});
