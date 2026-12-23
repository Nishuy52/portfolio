import { describe, expect, it } from "vitest";
import { sampleRig } from "@/components/scene/mounts";
import { getFace } from "./climbView";
import { ARETE_U, WALL_BREAK } from "./face";
import { journeyAt, scheduleOf } from "./journey";
import { ROPE_RADIUS, leaderRope, tieInOf } from "./leaderRope";
import { createGlacierGround } from "./glacier";
import type { Vec3 } from "./math";
import { getRidge } from "./placements";
import { stopsAt } from "./stops";
import { distance } from "./figureKit";
import { taut } from "./tautRope";
import { walkPage } from "./testPage";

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
    return { p, journey, stops, rigs, runs: leaderRope(journey, rigs) };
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
      if (journey.ground !== "glacier") through.forEach((r, i) => {
        r.ropeOut!.forEach((v, k) => expect(runs[i].at(-1)![k]).toBeCloseTo(v, 9));
        r.ropeIn!.forEach((v, k) => expect(runs[i + 1][0][k]).toBeCloseTo(v, 9));
      });
      expect(runs.length).toBeLessThanOrEqual(5);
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
});
