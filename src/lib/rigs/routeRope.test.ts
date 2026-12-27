import { beforeAll, describe, expect, it, vi } from "vitest";
import { vDist, vDot, vNorm, vSub } from "@/lib/gear/math";
import type { Vec3 } from "@/lib/gear/types";
import { BELAY } from "@/lib/scene/belayer";
import { journeyAt, scheduleOf } from "@/lib/scene/journey";
import { leaderRope } from "@/lib/scene/leaderRope";
import { stopsAt } from "@/lib/scene/stops";
import { walkPage } from "@/lib/scene/testPage";
import type { StopId } from "./contract";
import { inRock, stopOf } from "./checks";
import { loadRig, sampleRig } from "./sample";

/** The leader's rope over the whole route, through the rigs as they are. */

vi.setConfig({ testTimeout: 300_000, hookTimeout: 120_000 });

const LOWER = ["p1-protection", "p1-protection-2", "p2-protection", "p2-belay", "p3-protection", "p3-protection-2", "simul-glacier"] as const;
const UPPER = ["p4-protection", "p4-protection-2", "p5-protection", "p5-protection-2", "p5-protection-3"] as const;
const RIDGE = ["simul-ridge", "ridge-placement-1", "ridge-placement-2", "last-belay"] as const;

const { layout } = walkPage(900);
const plan = scheduleOf(layout);
const range = (id: StopId) => plan.placements.find((q) => q.id === id)!;
const at = (p: number) => {
  const journey = journeyAt(p, layout), stops = stopsAt(p, plan, layout.screen, journey), belaying = stops.passed[0] === "last-belay";
  const rigs = stops.passed.map((id) => sampleRig(id, stops.progress[id]!));
  return { journey, stops, rigs, runs: leaderRope(journey, rigs, belaying) };
};
type Now = ReturnType<typeof at>;

describe("the leader's rope over the route", () => {
  beforeAll(() => Promise.all(plan.placements.map((q) => loadRig(q.id))));

  it("goes to every piece in the order they are placed", () => {
    expect(plan.placements.map((q) => q.id)).toEqual([...LOWER, ...UPPER, ...RIDGE]);
    for (const wall of [LOWER, UPPER, RIDGE]) wall.forEach((id, i) => {
      // On the wall, half-way to the next.
      const next = wall[i + 1], p = next ? (range(id).to + range(next).from) / 2 : range(id).to - 1e-6;
      expect(at(p).stops.passed, `after ${id}`).toEqual(wall.slice(0, i + 1).toReversed());
    });
  });

  it("runs unbroken from the leader through the last three of them, and to the belayer at the foot", () => {
    for (const [from, to] of [[range("p1-protection").to, range("simul-glacier").from], [range("p4-protection").to, range("p5-protection-3").to], [range("simul-ridge").to, range("last-belay").from]])
      for (let k = 0; k <= 60; k++) {
        const { stops, rigs, runs } = at(from + ((to - from) * k) / 60), through = rigs.slice(0, 3).filter((r) => r.ropeIn && r.ropeOut);
        through.forEach((r, i) => {
          expect(vDist(runs[i].at(-1)!, r.ropeOut!), `${stops.passed}`).toBeLessThan(1e-6);
          expect(vDist(runs[i + 1][0], r.ropeIn!), `${stops.passed}`).toBeLessThan(1e-6);
        });
        // Every piece that is done has the rope in it.
        for (const id of stops.passed) if (stops.progress[id]! >= 1) expect(sampleRig(id, 1).ropeIn, id).not.toBeNull();
        if (stops.passed.at(-1) === "p1-protection" && stops.passed.length <= 3) expect(vDist(runs[through.length].at(-1)!, BELAY.guideHand)).toBeLessThan(1e-6);
      }
  });

  it("goes on out of each piece the way it came through", () => {
    const bad: string[] = [];
    for (const id of [...LOWER, ...UPPER, "ridge-placement-1", "ridge-placement-2"] as const) {
      const { journey, runs } = at(range(id).to + 0.02 * layout.screen), rope = stopOf(id).at(1).strands.rope!.points;
      if (journey.ground === "glacier") continue;
      const bend = (a: Vec3, b: Vec3, c: Vec3) => (Math.acos(Math.min(1, vDot(vNorm(vSub(b, a)), vNorm(vSub(c, b))))) * 180) / Math.PI;
      const ahead = (run: readonly Vec3[]) => run.find((q) => vDist(q, run[0]) > 0.02)!;
      const up = runs[0].toReversed(), [first, last] = [rope[0], rope.at(-1)!];
      // Whichever end of the rig's own rope is the leader's.
      const out = vDist(up[0], last) < vDist(up[0], first) ? rope : rope.toReversed();
      const on = bend(ahead(out.toReversed()), out.at(-1)!, ahead(up)), back = bend(ahead(out), out[0], ahead(runs[1]));
      // At the belay the slack hangs in a bight at the harness, and the leader climbs away from that.
      if ((on > 75 && id !== "p2-belay") || back > 75) bad.push(`${id}: ${on.toFixed(0)} to the leader, ${back.toFixed(0)} to the second`);
    }
    expect(bad).toEqual([]);
  });

  it("does not jump as a stop ends, or as the next one's rope goes in", () => {
    const step = 0.002 * layout.screen, bad: string[] = [];
    const ends = ({ rigs }: Now) => rigs.map((r) => [r.ropeIn, r.ropeOut] as const);
    for (const { id, to } of plan.placements) {
      if (id === "last-belay") continue;
      const [a, b] = [at(to - step), at(to + step)];
      ends(a).slice(0, 3).forEach((e, i) => e.forEach((q, k) => { if (q && vDist(q, ends(b)[i][k]!) > 0.005) bad.push(`${id}: end ${k} of ${a.stops.passed[i]}`); }));
      a.runs.forEach((run, r) => {
        const most = Math.max(...run.map((q, i) => (b.runs[r]?.[i] ? vDist(q, b.runs[r][i]) : Infinity)));
        if (most > 0.06) bad.push(`${id}: run ${r} by ${(most * 1000).toFixed(0)} mm`);
      });
    }
    expect(bad).toEqual([]);
  });

  it("lies on the walls, not in them", () => {
    const deep: Record<string, string> = {};
    for (const wall of [LOWER.slice(0, -1), UPPER]) for (const id of wall) {
      const { runs } = at(range(id).to + 0.1 * layout.screen);
      for (const run of runs.slice(0, 4)) for (const q of run) {
        // Not on the ground at the foot, or on the snow.
        const d = q[1] > 0.2 && (q[1] < 25 || q[2] < -51) ? inRock(id, q) : 0;
        if (d > 0.006) deep[id] = `${(d * 1000).toFixed(0)} mm at ${q.map((v) => v.toFixed(2))}`;
      }
    }
    expect(deep).toEqual({});
  });
});
