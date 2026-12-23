import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { carabinerBar, carabinerFramePath, carabinerPoints, gateToFrame } from "./carabiner";
import { vDist } from "./math";
import { BELAY_ROPE_RADIUS as R, MUNTER_PHASES, hitchTopology, munterBelay, munterPath } from "./munter";
import { decodeFrames, encodeFrames } from "./munterFormat";
import { MUNTER_FRAMES } from "./munterFrames";
import { nearestOnPath, selfDistance } from "./relax";
import { catmullRom } from "./tube";
import type { Vec3 } from "./types";

// Whole timelines are swept, which is slow when everything runs at once.
vi.setConfig({ testTimeout: 30_000 });

const FRAME = carabinerFramePath("hms", 80);
const metal = carabinerPoints("hms");
const bar = carabinerBar("hms", "wide");
const length = (p: readonly Vec3[]) => p.reduce((s, q, i) => (i ? s + vDist(p[i - 1], q) : 0), 0);
const start = (name: string) => MUNTER_PHASES.find((p) => p.name === name)!.start;
const end = (name: string) => MUNTER_PHASES.find((p) => p.name === name)!.end;
const STEPS = Array.from({ length: 241 }, (_, i) => (i / 240) * end("ready"));

const gapToFrame = (rope: readonly Vec3[]) => Math.min(...rope.filter((p) => Math.abs(p[2]) < 0.02).map((p) => vDist(p, nearestOnPath(FRAME, p)) - metal.rodRadius - R));
const gapToGate = (rope: readonly Vec3[], open: number) => {
  const gate = [gateToFrame("hms", open, [0, 0, 0]), gateToFrame("hms", open, [0, -vDist(metal.hinge, metal.nose), 0])];
  return Math.min(...rope.filter((p) => Math.abs(p[2]) < 0.02 && p[1] > -0.045).map((p) => vDist(p, nearestOnPath(gate, p)) - metal.gateRadius - R), 1);
};
/** Radius of the circle through points a rope's radius apart. */
const tightest = (p: readonly Vec3[]) => {
  const k = Math.max(1, Math.round(0.008 / vDist(p[0], p[1])));
  let r = Infinity;
  for (let i = k; i + k < p.length; i++) {
    const a = vDist(p[i - k], p[i]), b = vDist(p[i], p[i + k]), c = vDist(p[i - k], p[i + k]), h = (a + b + c) / 2;
    r = Math.min(r, (a * b * c) / 4 / Math.sqrt(Math.max(1e-20, h * (h - a) * (h - b) * (h - c))));
  }
  return r;
};

describe("which hitch it is", () => {
  // Laid by hand round the bar: two turns the same way, and one turn.
  const c = bar.centre, r = bar.half + R;
  const helix = (turns: number): Vec3[] => {
    const coil = Array.from({ length: 40 * turns }, (_, i): Vec3 => {
      const a = (i / (40 * turns)) * (turns - 0.5) * 2 * Math.PI;
      return [c[0] - 0.01 + (0.02 * i) / (40 * turns), c[1] + r * Math.sin(a), r * Math.cos(a)];
    });
    const last = coil[coil.length - 1];
    return [[coil[0][0], c[1] - 0.1, r], ...coil, [last[0], c[1] - 0.1, last[2]]];
  };

  it("tells a clove hitch and a plain wrap from a Munter", () => {
    const clove = hitchTopology(helix(2)), wrap = hitchTopology(helix(1)), munter = hitchTopology(munterPath("holding"));
    expect(clove.passes).toBe(2);
    expect(Math.abs(clove.winding)).toBeGreaterThan(1.4);
    expect(wrap.passes).toBe(1);
    // Two opposite turns that do not ring each other: pull, and it comes off.
    const c0 = c[0], y = c[1];
    const loose = hitchTopology(catmullRom([[c0 - 0.01, y - 0.1, r], [c0 - 0.01, y, r], [c0 - 0.01, y + r, 0], [c0 - 0.01, y, -r], [c0, y - 0.03, -r], [c0 + 0.01, y, -r], [c0 + 0.01, y + r, 0], [c0 + 0.01, y, r], [c0 + 0.01, y - 0.1, r]], 180));
    expect(loose.passes).toBe(2);
    expect(Math.max(loose.rings.load, loose.rings.brake)).toBeLessThan(0.35);
    expect(munter.passes).toBe(2);
    expect(Math.abs(munter.winding)).toBeLessThan(0.1);
  });

  it("is a Munter as tied, ringing the load strand", () => {
    for (const p of [end("dress"), end("lock")]) {
      const t = hitchTopology(munterBelay(p).state.rope);
      expect(t.passes).toBe(2);
      expect(Math.abs(t.winding)).toBeLessThan(0.1);
      expect(t.rings.load).toBeGreaterThan(0.75);
      expect(t.rings.brake).toBeLessThan(0.3);
    }
  });

  it("is still one after each roll, the ring changing strands", () => {
    for (const [phase, ringed, other] of [["flip", "brake", "load"], ["flipBack", "load", "brake"], ["ready", "brake", "load"]] as const) {
      const { state } = munterBelay(end(phase));
      const t = hitchTopology(state.rope);
      expect(t.passes, phase).toBe(2);
      expect(Math.abs(t.winding), phase).toBeLessThan(0.1);
      expect(t.rings[ringed], phase).toBeGreaterThan(0.75);
      expect(t.rings[other], phase).toBeLessThan(0.3);
      expect(state.flip).toBeCloseTo(ringed === "brake" ? 1 : 0, 6);
    }
  });

  it("the crossing goes through the carabiner as it rolls", () => {
    for (const phase of ["flip", "flipBack", "ready"]) {
      let onTop = false;
      for (let p = start(phase); p < end(phase); p += 0.0015) {
        const t = hitchTopology(munterBelay(p).state.rope);
        // Never off the bar, and never wound on to it.
        expect(Math.abs(t.winding)).toBeLessThan(0.15);
        expect(t.passes).toBeGreaterThanOrEqual(2);
        // The crossing lies along the top of the bar half way.
        onTop ||= t.passes === 4;
      }
      expect(onTop, phase).toBe(true);
    }
  });

  it("brings both strands down side by side, brake on the spine side as tied", () => {
    const p = munterPath("holding");
    expect(p[0][0]).toBeLessThan(p[p.length - 1][0]);
    for (const o of ["holding", "takingIn"] as const) expect(Math.abs(munterPath(o)[0][0] - munterPath(o)[149][0])).toBeLessThan(0.035);
  });
});

describe("the rope on the way", () => {
  it("never enters the metal, the gate or itself", () => {
    const worst = { frame: 1, gate: 1, self: 1 };
    for (const p of STEPS) {
      const { rope, gateOpen } = munterBelay(p).state;
      worst.frame = Math.min(worst.frame, gapToFrame(rope));
      worst.gate = Math.min(worst.gate, gapToGate(rope, gateOpen));
      worst.self = Math.min(worst.self, selfDistance(rope, 0.022) - 2 * R);
    }
    expect(worst.frame * 1000).toBeGreaterThan(-0.15);
    expect(worst.gate * 1000).toBeGreaterThan(-0.15);
    // Rope pressed on rope flattens by a little.
    expect(worst.self * 1000).toBeGreaterThan(-0.75);
  });

  it("keeps the gate shut once it is locked", () => {
    for (const p of STEPS.filter((q) => q > start("lock"))) expect(munterBelay(p).state.gateOpen).toBe(0);
  });

  it("keeps its length", () => {
    // What is drawn is as long as the stretch of rope it stands for.
    for (const f of decodeFrames(MUNTER_FRAMES)) expect(length(f.rope) / (f.to - f.from)).toBeGreaterThan(0.99);
  });

  it("does not kink", () => {
    for (const p of STEPS) expect(tightest(munterBelay(p).state.rope), `at ${p}`).toBeGreaterThan(1.7 * R);
  });

  it("does not jump, and scrubs backwards", () => {
    const at = (p: number) => munterBelay(p).state.rope;
    const forward = STEPS.map(at);
    let most = 0;
    for (let i = 1; i < forward.length; i++) most = Math.max(most, ...forward[i].filter((q) => q[1] > -0.12).map((q) => vDist(q, nearestOnPath(forward[i - 1], q))));
    expect(most).toBeLessThan(0.012);
    [...STEPS].reverse().forEach((p, i) => i % 20 || expect(at(p)).toEqual(forward[STEPS.length - 1 - i]));
  });

  it("takes in only after the check", () => {
    expect(munterBelay(end("ready")).state.takenIn).toBe(0);
    expect(munterBelay(1).state.takenIn).toBeCloseTo(3 * 0.24, 6);
    let before = 0;
    for (let p = start("takeIn"); p <= 1; p += 0.01) {
      const { takenIn, flip } = munterBelay(p).state;
      expect(takenIn).toBeGreaterThanOrEqual(before - 1e-9);
      expect(flip).toBe(1);
      before = takenIn;
    }
  });
});

describe("hands", () => {
  it("one hand ties; the other never lets go of the brake strand", () => {
    for (const p of STEPS) {
      const { grips, state } = munterBelay(p);
      expect(grips.left).toBeDefined();
      expect(grips.right).toBeDefined();
      if (p > start("reach") && p < end("clipLoop")) expect(vDist(nearestOnPath(state.rope, grips.right!.position), grips.right!.position)).toBeLessThan(0.002);
    }
  });

  it("are where the state says they are along the rope, off it only to lock the gate", () => {
    for (let p = 0; p <= 1; p += 0.005) {
      const { grips, state, phase } = munterBelay(p);
      expect(state.hold.right === null, phase).toBe(phase === "lock");
      for (const side of ["left", "right"] as const) {
        const d = state.hold[side];
        if (d === null || d < 0 || d > length(state.rope)) continue;
        let s = 0, i = 1;
        while (i < state.rope.length - 1 && s + vDist(state.rope[i - 1], state.rope[i]) < d) s += vDist(state.rope[i - 1], state.rope[i++]);
        expect(vDist(grips[side]!.position, state.rope[i - 1])).toBeLessThan(0.004);
      }
    }
  });

  it("do not jump within a stage", () => {
    for (const span of MUNTER_PHASES)
      for (const side of ["left", "right"] as const) {
        const n = span.name === "takeIn" ? 240 : 60;
        let last = munterBelay(span.start + 1e-6).grips[side]!.position;
        for (let i = 1; i <= n; i++) {
          const q = munterBelay(span.start + ((span.end - span.start) * i) / (n + 0.001)).grips[side]!.position;
          expect(vDist(q, last), `${span.name} ${side}`).toBeLessThan(0.03);
          last = q;
        }
      }
  });
});

it("packs frames without losing them", () => {
  const f = decodeFrames(MUNTER_FRAMES);
  expect(encodeFrames(f)).toBe(MUNTER_FRAMES);
});

describe("the motion Jason approved", () => {
  // Any change here changes what he confirmed as correct: show him before updating it.
  it("plays the same key frames", () => {
    expect(createHash("sha256").update(MUNTER_FRAMES).digest("hex")).toMatchInlineSnapshot(`"1716462c64bf1e052bf4a54041df21ecdb0dd7b1791a52168fd22029ca8ab506"`);
  });

  it("in the same order, through the same shapes", () => {
    expect(MUNTER_PHASES.map((p) => p.name)).toEqual(["clip", "reach", "loop", "turn", "clipLoop", "dress", "lock", "flip", "flipBack", "ready", "takeIn"]);
    const key = (p: number) => {
      const { rope, flip } = munterBelay(p).state;
      return [flip, ...[45, 75, 90, 105, 135].map((i) => rope[i].map((v) => Math.round(v * 1000)).join(" "))].join(" | ");
    };
    const middle = (n: string) => (start(n) + end(n)) / 2;
    expect({ loop: key(end("loop")), tied: key(end("dress")), rolling: key(middle("flip")), flipped: key(end("flip")), rollingBack: key(middle("flipBack")), back: key(end("flipBack")), ready: key(end("ready")), takingIn: key(1) }).toMatchInlineSnapshot(`
      {
        "back": "0 | -2 -96 10 | -1 -51 -11 | 18 -66 -5 | 11 -39 2 | 9 -98 -12",
        "flipped": "1 | -6 -89 11 | 11 -55 -9 | 5 -52 11 | -13 -54 17 | -4 -92 -10",
        "loop": "0 | 2 -88 11 | 26 -50 -9 | 65 -52 0 | 73 -24 -2 | 52 -91 -9",
        "ready": "1 | -3 -90 14 | 5 -40 -2 | 7 -70 9 | -5 -54 17 | -2 -93 -9",
        "rolling": "0.500000000000002 | -4 -91 10 | 5 -43 -19 | 11 -46 10 | 8 -47 -10 | -2 -94 -21",
        "rollingBack": "0.500000000000002 | -5 -91 10 | 10 -31 -8 | 17 -57 6 | 7 -37 -2 | -7 -94 -10",
        "takingIn": "1 | -3 -90 14 | 5 -40 -2 | 7 -70 9 | -5 -54 17 | -2 -93 -9",
        "tied": "0 | 2 -93 11 | 5 -55 -10 | 22 -72 9 | 15 -44 -10 | 20 -96 -1",
      }
    `);
  });
});
