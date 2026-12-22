import { describe, expect, it } from "vitest";
import { vDist } from "@/lib/gear/math";
import type { Vec3 } from "@/lib/gear/types";
import { ROPE_DT, RopeSim, saggingPath } from "./ropeSim";

const A: Vec3 = [-0.5, 1, 0.05];
const B: Vec3 = [0.5, 1, 0.05];

/** Rope pinned at both ends through two carabiners, as on the preview. */
function throughDraws(length = 2.6, points = 90) {
  const c1: Vec3 = [-0.2, 0.3, 0.06], c2: Vec3 = [0.15, 0.9, 0.06];
  const start: Vec3 = [-0.1, -0.6, 0.15], end: Vec3 = [0.1, 1.2, 0.2];
  const rope = new RopeSim({ points, length, route: [start, c1, c2, end] });
  rope.pin(0, start);
  rope.pin(-1, end);
  rope.thread("low", c1);
  rope.thread("high", c2);
  return { rope, c1, c2, start, end };
}

const distanceToRope = (rope: RopeSim, p: Vec3) => {
  let best = Infinity;
  for (let i = 1; i < rope.count; i++) {
    const a = rope.point(i - 1), b = rope.point(i);
    for (let j = 0; j <= 20; j++) best = Math.min(best, vDist([a[0] + ((b[0] - a[0]) * j) / 20, a[1] + ((b[1] - a[1]) * j) / 20, a[2] + ((b[2] - a[2]) * j) / 20], p));
  }
  return best;
};

describe("saggingPath", () => {
  it("uses up the length and keeps the ends", () => {
    const pts = saggingPath([A, B], 1.5, 80);
    expect(pts).toHaveLength(80);
    expect(vDist(pts[0], A)).toBeLessThan(1e-9);
    expect(vDist(pts[79], B)).toBeLessThan(1e-6);
    const l = pts.reduce((s, p, i) => (i ? s + vDist(pts[i - 1], p) : 0), 0);
    expect(l).toBeGreaterThan(1.49);
    expect(l).toBeLessThan(1.501);
  });
});

describe("RopeSim", () => {
  it("keeps its length while it swings and when settled", () => {
    const rope = new RopeSim({ points: 100, length: 1.6, route: [A, B] });
    rope.pin(0, A);
    let worst = 0;
    for (let i = 0; i < 600; i++) {
      rope.step(); // one end free: it swings hard
      worst = Math.max(worst, Math.abs(rope.measure() / 1.6 - 1));
    }
    expect(worst).toBeLessThan(0.02);
    expect(Math.abs(rope.measure() / 1.6 - 1)).toBeLessThan(0.01);
  });

  it("hangs as a catenary: symmetric, lowest in the middle", () => {
    const rope = new RopeSim({ points: 81, length: 1.5, route: [A, B] });
    rope.pin(0, A);
    rope.pin(-1, B);
    rope.settle(900);
    const mid = rope.point(40);
    expect(Math.abs(mid[0])).toBeLessThan(0.01);
    for (let i = 0; i <= 80; i++) expect(rope.point(i)[1]).toBeGreaterThanOrEqual(mid[1] - 1e-3);
    // Catenary of length 1.5 over a 1 m span: a = 0.3082 m, so the sag is 0.503 m.
    expect(1 - mid[1]).toBeGreaterThan(0.48);
    expect(1 - mid[1]).toBeLessThan(0.53);
  });

  it("holds pins exactly, moves them, and lets go", () => {
    const rope = new RopeSim({ length: 1.4, route: [A, B] });
    rope.pin(0, A);
    rope.pin(-1, B);
    rope.settle(30);
    expect(rope.point(0)).toEqual([...A]);
    const moved: Vec3 = [0.4, 1.1, 0.1];
    rope.pin(-1, moved);
    rope.step();
    expect(vDist(rope.point(rope.count - 1), moved)).toBeLessThan(1e-9);
    rope.unpin(-1);
    rope.settle(120);
    expect(rope.point(rope.count - 1)[1]).toBeLessThan(0.2);
    expect(rope.point(0)).toEqual([...A]);
  });

  it("stays in its carabiners as they move", () => {
    const { rope, c1, c2 } = throughDraws();
    for (let i = 0; i < 400; i++) {
      const s = 0.12 * Math.sin(i * 0.05);
      rope.thread("low", [c1[0] + s, c1[1], c1[2]]);
      rope.thread("high", [c2[0], c2[1] + s, c2[2]]);
      rope.step();
      expect(distanceToRope(rope, [c1[0] + s, c1[1], c1[2]])).toBeLessThan(0.006);
      expect(distanceToRope(rope, [c2[0], c2[1] + s, c2[2]])).toBeLessThan(0.006);
    }
    expect(rope.ringAt("low")!).toBeLessThan(rope.ringAt("high")!);
  });

  it("feeds through a carabiner when one side is pulled", () => {
    const { rope, end } = throughDraws(2.6);
    rope.settle(240);
    const low = rope.ringAt("low")!, high = rope.ringAt("high")!;
    for (let i = 1; i <= 120; i++) {
      rope.pin(-1, [end[0], end[1] + (0.62 * i) / 120, end[2]]);
      rope.step();
    }
    rope.settle(240);
    // Rope ran up through the high carabiner, and once the bight between them
    // was gone, through the low one too.
    expect(high - rope.ringAt("high")!).toBeGreaterThan(0.5);
    expect(low - rope.ringAt("low")!).toBeGreaterThan(0.1);
    expect(Math.abs(rope.measure() / 2.6 - 1)).toBeLessThan(0.02);
  });

  it("tells slack from taut", () => {
    const rope = new RopeSim({ length: 1.4, route: [A, B] });
    rope.pin(0, A);
    rope.pin(-1, B);
    rope.settle(120);
    expect(rope.slack().slack).toBeCloseTo(0.4, 6);
    expect(rope.slack().taut).toBe(false);
    for (let i = 1; i <= 200; i++) {
      rope.setLength(1.4 - (0.399 * i) / 200);
      rope.step();
    }
    rope.settle(240);
    expect(rope.slack().taut).toBe(true);
    // Pulled nearly straight.
    expect(1 - rope.point(rope.count >> 1)[1]).toBeLessThan(0.05);
  });

  it("does not pass into the rock", () => {
    const surface = (x: number, y: number) => 0.04 * Math.sin(6 * x) * Math.cos(5 * y);
    const start: Vec3 = [-0.4, 0.8, 0.1];
    const rope = new RopeSim({ length: 1.4, route: [start, [0.4, 0.7, 0.12]], surface });
    rope.pin(0, start);
    for (let i = 0; i < 500; i++) {
      rope.step();
      for (let j = 1; j < rope.count; j++) {
        const [x, y, z] = rope.point(j);
        expect(z - surface(x, y)).toBeGreaterThan(0);
      }
    }
  });

  it("is stable when its pins are thrown about, and comes to rest", () => {
    const { rope, end } = throughDraws();
    for (let i = 0; i < 300; i++) {
      rope.pin(-1, [end[0] + (i % 2 ? 0.4 : -0.4), end[1], end[2]]);
      rope.step();
    }
    rope.pin(-1, end);
    for (const v of rope.positions) expect(Math.abs(v)).toBeLessThan(5);
    rope.settle(900);
    const before = rope.positions.slice();
    rope.step();
    const moved = Math.max(...rope.positions.map((v, i) => Math.abs(v - before[i])));
    expect(moved).toBeLessThan(2e-4);
  });

  it("is deterministic and independent of how the frame time is cut up", () => {
    const a = throughDraws().rope, b = throughDraws().rope;
    for (let i = 0; i < 60; i++) a.step();
    let steps = 0;
    while (steps < 60) steps += b.advance(ROPE_DT / 2 + 1e-12);
    expect([...b.positions]).toEqual([...a.positions]);
  });

  it("steps 120 points well inside a frame", () => {
    const { rope } = throughDraws(2.6, 120);
    rope.settle(120);
    const t0 = performance.now();
    rope.settle(400);
    const ms = (performance.now() - t0) / 400;
    // Target is < 0.5 ms on a desktop; the limit here is looser so a busy machine does not fail it.
    expect(ms).toBeLessThan(2);
    if (process.env.ROPE_BENCH) process.stderr.write(`rope: ${ms.toFixed(3)} ms per step\n`);
  });
});
