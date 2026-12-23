import { describe, expect, it } from "vitest";
import { DEG, quatRotate, vAdd, vDist } from "./math";
import { CORRECT_THREADING, PULLEY, PULLEY_PHASES, camAngleOnRope, camResponse, camRim, checkThreading, pulleyHang, pulleyPlacement, pulleyRope } from "./progressCapture";

const REVERSED = { load: "leader", free: "second" } as const;
const end = (n: string) => PULLEY_PHASES.find((p) => p.name === n)!.end;
const start = (n: string) => PULLEY_PHASES.find((p) => p.name === n)!.start;

describe("which way it holds", () => {
  it("grips rope going to the load and lets it run the other way, for every rope it takes", () => {
    for (const d of [PULLEY.minRope, 0.0085, 0.0095, PULLEY.maxRope]) {
      expect(camResponse("load", d)).toBe("grips");
      expect(camResponse("free", d)).toBe("runs");
    }
  });

  it("holds the second and lets the leader climb only when threaded the right way", () => {
    expect(checkThreading(CORRECT_THREADING)).toEqual({ ok: true });
    expect(checkThreading(REVERSED)).toEqual({ ok: false, reason: "reversed", holds: "leader" });
    expect(checkThreading({ load: "second", free: "second" })).toMatchObject({ ok: false, reason: "same-strand-twice" });
  });

  it("runs no rope to the leader when it is reversed", () => {
    expect(pulleyPlacement(1).state.run).toBeCloseTo(0.6, 9);
    expect(pulleyPlacement(1, { threading: REVERSED }).state.run).toBe(0);
  });

  it("puts the second's rope below and the leader's above", () => {
    const { rope, pulley } = pulleyPlacement(1).state;
    const [second, leader] = [rope[0], rope[rope.length - 1]].map((p) => vAdd(pulley.position, quatRotate(pulley.orientation, p)));
    expect(second[1]).toBeLessThan(pulley.position[1] - 0.2);
    expect(leader[1]).toBeGreaterThan(pulley.position[1] + 0.1);
    // Under the attachment hole, so the pulley hangs straight when it holds.
    expect(Math.abs(rope[0][0] - PULLEY.hole[0])).toBeLessThan(0.0015);
  });
});

describe("geometry", () => {
  it("rests the cam's teeth on the rope", () => {
    for (const d of [PULLEY.minRope, 0.0095, PULLEY.maxRope]) {
      const turn = camAngleOnRope(d);
      const reach = camRim(-90 * DEG - turn);
      expect(PULLEY.camPivot[1] - reach).toBeCloseTo(PULLEY.sheave + d - PULLEY.bite, 9);
      // Within the toothed part of the rim.
      expect(-90 * DEG - turn).toBeGreaterThan(-28 * DEG);
      expect(-90 * DEG - turn).toBeLessThan(64 * DEG);
    }
  });

  it("carries the rope round the sheave without a gap or a kink", () => {
    const d = 0.0095, p = pulleyRope(d);
    const near = Math.min(...p.map((q) => Math.hypot(q[0], q[1])));
    expect(near).toBeCloseTo(PULLEY.sheave + d / 2, 6);
    for (let i = 1; i < p.length - 1; i++) {
      const a = Math.atan2(p[i][1] - p[i - 1][1], p[i][0] - p[i - 1][0]), b = Math.atan2(p[i + 1][1] - p[i][1], p[i + 1][0] - p[i][0]);
      expect(Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)))).toBeLessThan(14 * DEG);
    }
  });

  it("hangs clear of the rock", () => {
    const { pulley } = pulleyHang();
    // The far edge of the plates, on the load side.
    expect(vAdd(pulley.position, quatRotate(pulley.orientation, [-0.0379, 0.036, 0]))[2]).toBeGreaterThan(0);
  });
});

describe("placing it", () => {
  const steps = Array.from({ length: 201 }, (_, i) => i / 200);

  it("closes the plate before the locker goes through it, and never opens it again", () => {
    for (const p of steps) {
      const { state } = pulleyPlacement(p);
      if (p >= start("clip")) expect(state.plate).toBeCloseTo(0, 9);
      else expect(vDist(state.carabiner.position, vAdd(state.pulley.position, [0, 0, 0]))).toBeGreaterThan(0.06);
    }
  });

  it("locks the gate, then lets the cam down, then runs", () => {
    expect(pulleyPlacement(end("lock")).state).toMatchObject({ locked: 1, gateOpen: 0, cam: 0, run: 0 });
    expect(pulleyPlacement(end("release")).state.cam).toBeCloseTo(camAngleOnRope(0.0095), 1);
    const { sheave, run } = pulleyPlacement(1).state;
    expect(-sheave * (PULLEY.sheave + 0.00475)).toBeCloseTo(run, 9);
  });

  it("ends hanging on the bolt", () => {
    const h = pulleyHang(), { state } = pulleyPlacement(1);
    expect(vDist(state.pulley.position, h.pulley.position)).toBeLessThan(1e-9);
    expect(vDist(state.carabiner.position, h.carabiner.position)).toBeLessThan(1e-9);
  });

  it("moves smoothly and the same both ways", () => {
    const at = (p: number) => pulleyPlacement(p).state;
    const forward = steps.map(at);
    forward.slice(1).forEach((f, i) => {
      expect(vDist(f.pulley.position, forward[i].pulley.position)).toBeLessThan(0.035);
      expect(vDist(f.carabiner.position, forward[i].carabiner.position)).toBeLessThan(0.035);
      expect(vDist(f.rope[20], forward[i].rope[20])).toBeLessThan(0.01);
    });
    [...steps].reverse().forEach((p, i) => expect(at(p)).toEqual(forward[200 - i]));
  });
});
