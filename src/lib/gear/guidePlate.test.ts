import { describe, expect, it } from "vitest";
import { carabinerFramePath } from "./carabiner";
import { PLATE, plateRope, ropeLocker } from "./guidePlate";
import { quatRotate, vAdd, vDist } from "./math";

const R = 0.00475;
const front = PLATE.body[2];

describe("guide mode", () => {
  it("has the second's strand on top of the brake strand, away from the rock", () => {
    for (const locked of [0, 0.5, 1]) {
      const { points } = plateRope(locked), brake = points[0], load = points[points.length - 1];
      // Outside the slot the second's strand lies over the brake strand.
      expect(load[2]).toBeGreaterThan(brake[2] + 2 * R - 1e-4);
      // And in the slot, above it.
      const inside = points.map((p, i) => ({ p, i })).filter(({ p }) => Math.abs(p[2]) < front * 0.8);
      const mid = points.length / 2, mean = (l: typeof inside) => l.reduce((s, { p }) => s + p[1], 0) / l.length;
      expect(mean(inside.filter(({ i }) => i > mid))).toBeGreaterThan(mean(inside.filter(({ i }) => i < mid)) + 0.008);
    }
  });

  it("pinches the brake strand between the loaded strand and the lip, and lets it run when there is no load", () => {
    const nearest = (locked: number) => {
      const { points } = plateRope(locked, 0, 200);
      const brake = points.slice(0, 60).filter((p) => p[2] > front - 0.004), load = points.slice(140);
      const pinch = Math.min(...brake.map((p) => Math.min(...load.map((q) => vDist(p, q))))) - 2 * R;
      const lip = Math.min(...brake.map((p) => Math.hypot(p[2] - (front - 0.003), p[1] + PLATE.slot.half[1] + 0.003))) - 0.003 - R;
      return { pinch, lip };
    };
    const held = nearest(1), free = nearest(0);
    expect(Math.abs(held.pinch)).toBeLessThan(0.0006);
    expect(Math.abs(held.lip)).toBeLessThan(0.0006);
    expect(free.pinch).toBeGreaterThan(0.002);
  });

  it("keeps the rope inside its slot, and the locker's spine in the bight, behind the plate", () => {
    for (const locked of [0, 1]) {
      const { points } = plateRope(locked, 0, 160);
      for (const p of points) if (Math.abs(p[2]) < front - 0.003) expect(Math.abs(p[1]) + R).toBeLessThan(PLATE.slot.half[1] + 0.0006);
      const { pose } = ropeLocker(1, locked);
      const rod = carabinerFramePath("offset-d", 240).map((p) => vAdd(pose.position, quatRotate(pose.orientation, p)));
      // Behind the plate, all of it.
      for (const p of rod) expect(p[2] + 0.0042).toBeLessThan(-front + 1e-6);
      const near = rod.reduce((m, p) => (Math.abs(p[0] - PLATE.slot.at) < Math.abs(m[0] - PLATE.slot.at) && p[1] > -0.004 ? p : m));
      expect(Math.abs(near[1])).toBeLessThan(0.001);
      // Its spine is up, and what is left of it hangs below.
      expect(Math.min(...rod.map((p) => p[1]))).toBeLessThan(-0.04);
      for (const p of points) for (const q of rod) expect(Math.hypot(p[0] - q[0], (p[1] - q[1]) * 1, p[2] - q[2])).toBeGreaterThan(0.0085);
    }
  });

  it("puts the locker through the bight nose first and turns it round without a jump", () => {
    let last = ropeLocker(0, 0).pose;
    for (let i = 1; i <= 200; i++) {
      const { pose } = ropeLocker(i / 200, 0);
      expect(vDist(pose.position, last.position), `at ${i / 200}`).toBeLessThan(0.006);
      last = pose;
    }
  });
});
