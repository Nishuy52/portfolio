import { describe, expect, it } from "vitest";
import type { StopId } from "@/lib/rigs/contract";
import { getFace } from "./climbView";
import { ARETE_U, WALL_BREAK, onStage } from "./face";
import { journeyAt, lensOf, scheduleOf } from "./journey";
import { ROPE_RADIUS, belayHands, fromHips, leaderRope, tieInOf } from "./leaderRope";
import { createGlacierGround } from "./glacier";
import type { Vec3 } from "./math";
import { SECOND_PATH, SECOND_WAY, getRidge, siteFeatures } from "./placements";
import { stopsAt } from "./stops";
import { distance } from "./figureKit";
import { paceAt, secondAt, takenIn } from "./second";
import { heap, longOf, partOf, ropeOver, ropeOverCrest, taut } from "./tautRope";
import { walkPage } from "./testPage";

/** In place of the gear: the rope runs just off each feature, once the piece
 *  would be in. */
const sampleRig = (id: StopId, progress: number): { ropeOut: Vec3 | null; ropeIn: Vec3 | null } => {
  if (progress < 0.7) return { ropeOut: null, ropeIn: null };
  if (id === "last-belay") {
    const at = getRidge().stance.masterPoint;
    return { ropeOut: [at[0], at[1] - 0.4, at[2]], ropeIn: [at[0], at[1] - 0.12, at[2]] };
  }
  const [f] = siteFeatures(id, getFace(), 4);
  const at = f.position.map((v, i) => v + 0.12 * f.normal[i]) as Vec3;
  const [x, y, z] = id.startsWith("p") || id === "simul-glacier" ? onStage(at) : at;
  return { ropeOut: [x, y, z], ropeIn: [x, y - 0.03, z] };
};

const { layout } = walkPage(900);
const plan = scheduleOf(layout);

const snow = createGlacierGround(getFace());

/** How far a point is out of the rock or snow (< 0 inside it). */
function outside([x, y, z]: readonly number[], ground: string): number {
  if (ground === "ridge") return y - getRidge().topAt(x, z);
  const upper = ground === "upper-wall";
  if (ground === "glacier" && z < 0) return y - snow.heightAt(x, -z);
  if (Math.abs(x) > ARETE_U) return Infinity;
  const v = upper ? y - WALL_BREAK.rise : y;
  return z + (upper ? WALL_BREAK.setback : 0) - getFace().heightAt(x, v);
}

/** The rope all the way along, in order; every 0.2% of the page. */
const frames = Array.from({ length: 501 }, (_, i) => i / 500)
  .filter((p) => p > plan.flyIn[1] && p < plan.lookUp[0])
  .map((p) => {
    const journey = journeyAt(p, layout);
    const stops = stopsAt(p, plan, layout.screen, journey);
    const rigs = stops.passed.map((id) => sampleRig(id, stops.progress[id]!));
    return { p, journey, stops, rigs, runs: leaderRope(journey, rigs, stops.passed[0] === "last-belay") };
  });

describe("the leader's rope", () => {
  it("is pulled tight over what stands in its way", () => {
    expect(taut(0, 0, [0, -1, 1, -1, 0])).toEqual([0, 0.5, 1, 0.5, 0]);
    expect(taut(0, 4, [9, 0, 0, 0, 9])).toEqual([0, 1, 2, 3, 4]);
  });

  it("runs from the harness through every piece near it", () => {
    for (const { journey, rigs, runs } of frames) {
      tieInOf(journey).forEach((v, k) => expect(runs[0][0][k]).toBeCloseTo(v, 9));
      const through = rigs.slice(0, 3).filter((r) => r.ropeOut && r.ropeIn);
      if (journey.ground !== "glacier" && journey.along < SECOND_WAY.to + 2) through.forEach((r, i) => {
        r.ropeOut!.forEach((v, k) => expect(runs[i].at(-1)![k]).toBeCloseTo(v, 9));
        r.ropeIn!.forEach((v, k) => expect(runs[i + 1][0][k]).toBeCloseTo(v, 9));
      });
      expect(runs.length).toBeLessThanOrEqual(5);
    }
  });

  it("has no end in the picture, however far down the climber looks", () => {
    const { up } = lensOf({ width: 1440, height: 900 });
    for (const { p, journey, runs } of frames) {
      if (journey.ground === "ridge" || !runs[0]?.length) continue;
      const [x, y, z] = fromHips(runs[0][0], runs[0][1], journey.heading)[0].map((v, i) => v - journey.eye[i]);
      const ahead = -x * Math.sin(journey.heading) - z * Math.cos(journey.heading);
      const [c, s] = [Math.cos(journey.pitch), Math.sin(journey.pitch)];
      const [high, deep] = [y * c - ahead * s, ahead * c + y * s];
      expect(deep <= 0 || high / deep < -up - 0.05, `at ${p}: ${high / deep}`).toBe(true);
    }
  });

  it("never goes through rock or snow", { timeout: 60_000 }, () => {
    const bad: string[] = [];
    for (const { p, journey, rigs, runs } of frames) {
      runs.forEach((run, r) => run.slice(1).forEach((b, i) => {
        const a = run[i];
        const mid = a.map((v, k) => (v + b[k]) / 2);
        // Beside a slung rock the way round it is the rig's.
        if (journey.ground === "ridge" && rigs.some((q) => q.ropeOut && distance([...q.ropeOut], mid as Vec3) < 1.2)) return;
        const out = outside(mid, journey.ground);
        if (out < -ROPE_RADIUS && !bad.some((b) => b.includes(` at ${mid.map((v) => v.toFixed(2))}:`))) bad.push(`${p.toFixed(3)} ${journey.ground} run ${r} at ${mid.map((v) => v.toFixed(2))}: ${out.toFixed(3)}`);
      }));
    }
    expect(bad).toEqual([]);
  });

  it("has a length: slack hangs, and is drawn straight as the ends part", () => {
    const [a, b0]: Vec3[] = [[0, 1, 0], [0, 1, -2]];
    for (const slack of [0.4, 0.2, 0.05, 0]) {
      const b: Vec3 = [b0[0], b0[1], -(2.4 - slack)];
      const run = heldAt(a, b, slack);
      expect(longOf(run) / 2.4).toBeGreaterThan(0.99);
      expect(longOf(run) / 2.4).toBeLessThan(1.01);
      // It sags less and less, and not at all in the end.
      const sag = 1 - Math.min(...run.map((p) => p[1]));
      expect(sag / Math.sqrt((3 * slack * 2.4) / 8 || 1)).toBeLessThan(1.25);
      if (slack) expect(sag).toBeGreaterThan(0.6 * Math.sqrt((3 * slack * 2.4) / 8));
      else expect(sag).toBeLessThan(1e-6);
    }
  });

  it("is worked out within a frame, at the last belay too", () => {
    const at = frames.filter((f) => f.stops.passed[0] === "last-belay");
    expect(at.length).toBeGreaterThan(5);
    const took = at.map(({ journey, rigs }) => {
      const t = performance.now();
      leaderRope(journey, rigs, true);
      return performance.now() - t;
    });
    // A few milliseconds; it was 60 when every stone was looked at closely.
    expect(took.sort((a, b) => a - b)[took.length >> 1]).toBeLessThan(12);
  });

  it("does not jump from one step to the next", () => {
    const at = (p: number) => {
      const journey = journeyAt(p, layout);
      const stops = stopsAt(p, plan, layout.screen, journey);
      return { journey, ids: stops.passed.join(), rigs: stops.passed.map((id) => sampleRig(id, stops.progress[id]!)), belaying: stops.passed[0] === "last-belay" };
    };
    // In the places where it is in the picture.
    for (const id of ["p1-protection", "simul-ridge", "ridge-placement-1", "ridge-placement-2", "last-belay"] as const) {
      const { from, to } = plan.placements.find((q) => q.id === id)!;
      let was: ReturnType<typeof at> & { run: Vec3[] } | null = null;
      for (let p = lerpTo(from, to, 0.72); p < to + 0.4 * layout.screen; p += 0.004 * layout.screen) {
        const now = at(p);
        const run = leaderRope(now.journey, now.rigs, now.belaying)[0];
        if (was && was.ids === now.ids) {
          const moved = distance(tieInOf(was.journey), tieInOf(now.journey));
          const most = Math.max(...run.map((q, i) => distance(q, was!.run[i])));
          expect(most, `${id} at ${p.toFixed(4)}`).toBeLessThan(0.05 + 4 * moved);
        }
        was = { ...now, run };
      }
    }
  });
});

const lerpTo = (a: number, b: number, t: number) => a + (b - a) * t;
const heldAt = (a: Vec3, b: Vec3, slack: number) => ropeOver(a, b, 40, slack, (t) => [a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t], () => -9);

describe("the rope to the second", () => {
  const { from, to } = SECOND_WAY;
  const long = to - from;
  const end = journeyAt(plan.lookUp[1], layout);
  const hitch = getRidge().stance.masterPoint;
  const { load } = belayHands(end);
  const along = Array.from({ length: 121 }, (_, i) => i / 120);

  it("grows slack as they step up, and is taken in while they wait", () => {
    for (const p of along) {
      const { rope, tieIn } = secondAt(SECOND_PATH, p, hitch, false, load);
      const { slack } = paceAt(p, long);
      // As much more than the shortest way as they have to spare.
      const tight = longOf(ropeOverCrest(tieIn, load[0], 60)) + distance(load[0], load[1]) + distance(load[1], hitch);
      expect(longOf(rope) - tight).toBeGreaterThan(0.05 + 0.3 * slack - 0.06);
      expect(longOf(rope) - tight).toBeLessThan(0.05 + 0.3 * slack + 0.06);
      expect(distance(rope[0], tieIn) + distance(rope.at(-1)!, hitch)).toBeLessThan(1e-6);
    }
    // All of it goes through the leader's hands, in both directions of scroll.
    const taken = along.map((p) => takenIn(p, long));
    expect(taken[0]).toBe(0);
    expect(taken.at(-1)).toBeCloseTo(long, 6);
  });

  it("falls in loose loops, more of them as it is taken in", () => {
    const line = heap([0, 0, 0], 12, 0.17, 444, () => 0);
    expect(longOf(line)).toBeGreaterThan(3 + long);
    for (const [x, y, z] of line) {
      expect(y).toBeGreaterThan(ROPE_RADIUS);
      expect(y).toBeLessThan(0.16);
      expect(Math.hypot(x, z)).toBeLessThan(0.35);
    }
    // No tighter than a rope bends.
    for (let i = 2; i < line.length; i++) {
      const [a, b, c] = [line[i - 2], line[i - 1], line[i]];
      const [u, v] = [b.map((q, k) => q - a[k]), c.map((q, k) => q - b[k])];
      const turn = Math.acos(Math.min(1, u.reduce((q, w, k) => q + w * v[k], 0) / (Math.hypot(...u) * Math.hypot(...v))));
      expect((Math.hypot(...u) + Math.hypot(...v)) / 2 / Math.max(turn, 1e-6), `${i}`).toBeGreaterThan(0.025);
    }
    expect(longOf(partOf(line, 4, 150))).toBeCloseTo(4, 1);
  });
});
