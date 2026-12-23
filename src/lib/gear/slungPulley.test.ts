import { describe, expect, it, vi } from "vitest";
import { hangerSeat } from "./bolt";
import { carabinerBar } from "./carabiner";
import { hornRock } from "./horn";
import { quatRotate, vAdd, vDist } from "./math";
import { pulleyHang, pulleyPlacement } from "./progressCapture";
import { SLUNG_BOULDER, SLUNG_PULLEY_PHASES, slungPulleyPlacement, slungSeat } from "./slungPulley";
import type { Vec3 } from "./types";

// Whole timelines are swept, which is slow when everything runs at once.
vi.setConfig({ testTimeout: 30_000 });

const steps = Array.from({ length: 201 }, (_, i) => i / 200);

describe("progress capture on a slung boulder", () => {
  it("leaves the bolt version as it was", () => {
    expect(pulleyPlacement(0.7, { seat: hangerSeat(0) })).toEqual(pulleyPlacement(0.7));
  });

  it("hangs the locker's bar in the bottom of the sling", () => {
    const { sling, pulley } = slungPulleyPlacement(1).state;
    const c = pulley!.carabiner;
    const bar = vAdd(c.position, quatRotate(c.orientation, carabinerBar("offset-d", "wide").centre));
    const lowest = sling.sling.reduce((m, p) => (p[1] < m[1] ? p : m));
    // Under the bar: its half-thickness and the webbing's.
    expect(bar[1] - lowest[1]).toBeGreaterThan(0.0045);
    expect(bar[1] - lowest[1]).toBeLessThan(0.009);
    expect(Math.hypot(bar[0] - lowest[0], bar[2] - lowest[2])).toBeLessThan(0.002);
  });

  it("keeps pulley and rope clear of the boulder", () => {
    const { pulley } = slungPulleyPlacement(1).state;
    const rock = hornRock(SLUNG_BOULDER);
    const { position, orientation } = pulley!.pulley;
    const local: Vec3[] = [...pulley!.rope, [-0.038, 0.036, 0], [0.03, 0.036, 0], [0, -0.03, 0]];
    for (const p of local.map((q) => vAdd(position, quatRotate(orientation, q)))) expect(rock.push(p, 0.006)).toBe(p);
  });

  it("slings the boulder first, then rigs the pulley, without a jump between", () => {
    const join = SLUNG_PULLEY_PHASES.find((p) => p.name === "open")!.start;
    expect(slungPulleyPlacement(join - 1e-6).state.pulley).toBeNull();
    const before = slungPulleyPlacement(join - 1e-6).state.sling.sling, after = slungPulleyPlacement(join).state.sling.sling;
    before.forEach((p, i) => expect(vDist(p, after[i])).toBeLessThan(1e-3));
    SLUNG_PULLEY_PHASES.slice(1).forEach((p, i) => expect(p.start).toBeCloseTo(SLUNG_PULLEY_PHASES[i].end, 12));
    expect(SLUNG_PULLEY_PHASES.at(-1)!.end).toBeCloseTo(1, 12);
  });

  it("is the same both ways, serialisable, and names its phase on the grips", () => {
    const forward = steps.map((p) => slungPulleyPlacement(p));
    [...steps].reverse().forEach((p, i) => expect(slungPulleyPlacement(p)).toEqual(forward[200 - i]));
    for (const f of forward) {
      expect(JSON.stringify(JSON.parse(JSON.stringify(f)))).toBe(JSON.stringify(f));
      for (const g of Object.values(f.grips)) expect(g.phase).toBe(f.phase);
    }
  });

  it("draws nothing on a boulder no sling fits", () => {
    const boulder = { ...SLUNG_BOULDER, gap: 0.001 };
    expect(slungSeat(boulder)).toBeNull();
    expect(slungPulleyPlacement(1, { boulder }).state.pulley).toBeNull();
    expect(pulleyHang(hangerSeat(0))).toEqual(pulleyHang());
  });
});
