import { describe, expect, it } from "vitest";
import { AIGUILLE_PAIR, BONE, PAIR_PIECES } from "./aiguillePair";
import { BELAY, BELAYER_AT, belayRopes, drawBelayer } from "./belayer";
import { CLIMBER_EYE, CLIMBER_HEIGHT, HELMET, LEADER_AT_FOOT, LEADER_ROPE_END, LEADER_TIE_IN, STANCES, TONE, drawClimber } from "./climberModel";
import { createFace } from "./face";
import { add, distance, lengthOf } from "./figureKit";
import { HEADLAMPS, drawHeadlamp, headlampStrength } from "./headlamp";
import { drawRopeTeam } from "./landmarks";
import type { Vec3 } from "./math";
import { drawParty } from "./party";
import { BODY } from "./person";
import { SECOND_PATH, getRidge } from "./placements";
import type { Drawing } from "./scenery";
import { drawSecond, paceAt, posable, poseSecond, secondAt } from "./second";

const vertices = ({ surface }: Drawing): { p: Vec3; tone: number }[] =>
  Array.from({ length: surface.position.length / 3 }, (_, i) => ({
    p: [...surface.position.subarray(i * 3, i * 3 + 3)] as Vec3,
    tone: Math.round(surface.cover[i * 3]),
  }));
/** Shortest distance from `p` to a path. */
const toPath = (p: Vec3, path: readonly Vec3[]) =>
  Math.min(...path.slice(1).flatMap((b, i) => Array.from({ length: 41 }, (_, k) => distance(p, add(path[i], [b[0] - path[i][0], b[1] - path[i][1], b[2] - path[i][2]], k / 40)))));

const face = createFace();

describe("leader at the foot of P1", () => {
  it("is 1.75 m tall, helmet and all, within 3 cm", () => {
    const top = CLIMBER_EYE + HELMET.centre[1] + HELMET.high;
    expect(CLIMBER_HEIGHT).toBe(1.75);
    expect(Math.abs(top - CLIMBER_HEIGHT)).toBeLessThan(0.03);
  });

  it("ties the rope in at the front of the harness, nowhere near the pack", () => {
    const { live } = belayRopes();
    expect(live[0]).toEqual(LEADER_ROPE_END);
    expect(distance(LEADER_ROPE_END, LEADER_TIE_IN)).toBeLessThan(0.12);
    expect(LEADER_TIE_IN[2]).toBeLessThan(LEADER_AT_FOOT[2]);
    const pack = vertices(drawClimber("reach")).filter((v) => v.tone === TONE.pack);
    expect(pack.length).toBeGreaterThan(0);
    for (const { p } of pack) expect(toPath(add(p, LEADER_AT_FOOT), live)).toBeGreaterThan(0.08);
  });

  it("has a hand and a foot on the rock, not in it", () => {
    const { hands, legs } = STANCES.reach;
    const [hand, toe] = [add(hands[0].wrist, hands[0].along, 0.1), add(legs[0].ankle, legs[0].toes, 0.17)].map((p) => add(p, LEADER_AT_FOOT));
    for (const [x, y, z] of [hand, toe]) expect(Math.abs(z - face.heightAt(x, y))).toBeLessThan(0.12);
  });
});

describe("belayer", () => {
  const { live, brake } = belayRopes();

  it("holds the brake strand below the device, which hangs on the belay loop", () => {
    expect(toPath(BELAY.brakeHand, brake)).toBeLessThan(0.02);
    expect(BELAY.brakeHand[1]).toBeLessThan(BELAY.device[1] - 0.1);
    expect(distance(BELAY.device, BELAY.belayLoop)).toBeLessThan(0.15);
    expect(distance(live.at(-1)!, BELAY.device)).toBeLessThan(0.03);
    expect(distance(brake[0], BELAY.device)).toBeLessThan(0.03);
  });

  it("gives a little slack, not a lot", () => {
    const slack = lengthOf(live) / (distance(live[0], BELAY.guideHand) + distance(BELAY.guideHand, live.at(-1)!));
    expect(slack).toBeGreaterThan(1.02);
    expect(slack).toBeLessThan(1.35);
    expect(Math.min(...live.map((p) => p[1]))).toBeGreaterThan(0.4);
  });

  it("stands near the wall with the rope stacked on the ground", () => {
    expect(BELAYER_AT[1]).toBe(CLIMBER_EYE);
    expect(BELAYER_AT[2] - face.heightAt(BELAYER_AT[0], 1)).toBeLessThan(1.3);
    expect(BELAY.stack[1]).toBe(0);
    expect(Math.min(...vertices(drawBelayer()).map((v) => v.p[1]))).toBeGreaterThan(-0.03);
  });

  it("neither hides the leader nor stands in the camera's way", () => {
    const body = vertices(drawBelayer()).filter((v) => v.tone !== TONE.rope);
    const leader = vertices(drawClimber("reach")).map((v) => v.p[0] + LEADER_AT_FOOT[0]);
    expect(Math.max(...body.map((v) => v.p[0]))).toBeLessThan(Math.min(...leader));
    for (const { p } of body) expect(Math.hypot(p[0] - LEADER_AT_FOOT[0], p[1] - LEADER_AT_FOOT[1])).toBeGreaterThan(0.4);
  });
});

describe("headlamps", () => {
  it("are out by daylight", () => {
    expect(headlampStrength(0.08)).toBe(1);
    expect(headlampStrength(0.3)).toBe(0);
  });

  it("light the rock in front of the leader", () => {
    const { position, cover } = drawHeadlamp(face);
    let best = 0;
    for (let i = 3; i < cover.length; i += 3) if (cover[i] > cover[best]) best = i;
    expect(cover[best]).toBeGreaterThan(0.5);
    expect(Math.hypot(position[best] - HEADLAMPS[0].at[0], position[best + 1] - HEADLAMPS[0].at[1])).toBeLessThan(0.8);
  });
});

describe("the pair on the aiguille", () => {
  it("is exactly two climbers: a hanging belay, and a leader above", () => {
    expect(AIGUILLE_PAIR.map((c) => c.role)).toEqual(["hanging belay", "leading"]);
    const [belayer, leader] = AIGUILLE_PAIR;
    expect(leader.at).toBeGreaterThan(belayer.at);
    expect(PAIR_PIECES).toHaveLength(2);
    for (const y of PAIR_PIECES) {
      expect(y).toBeGreaterThan(belayer.at);
      expect(y).toBeLessThan(leader.at + leader.tieIn[1]);
    }
  });

  it("has people of true size: no bone longer than life", () => {
    for (const { limbs, feet, head } of AIGUILLE_PAIR) {
      for (const { bone, from, to } of limbs) expect(Math.hypot(from[0] - to[0], from[1] - to[1]), bone).toBeLessThanOrEqual(BONE[bone] + 0.02);
      for (const [, y] of feet) expect(head[1] + 0.12 - y).toBeLessThan(CLIMBER_HEIGHT);
    }
  });

  it("hangs the belayer below the anchor with both feet on the rock", () => {
    const [belayer] = AIGUILLE_PAIR;
    expect(belayer.tieIn[1]).toBeLessThan(-0.5);
    for (const [out] of belayer.feet) expect(out).toBeLessThan(0.06);
  });
});

it("draws everyone the same every time", () => {
  expect(drawParty("reach")).toEqual(drawParty("reach"));
  expect(drawRopeTeam()).toEqual(drawRopeTeam());
});

describe("the second on the ridge", () => {
  const hitch = getRidge().stance.masterPoint;
  const along = Array.from({ length: 241 }, (_, i) => i / 240);
  const stances = along.map((p) => secondAt(SECOND_PATH, p, hitch));

  it("is as tall as everyone else: the same bones, whatever the stance", () => {
    for (const { legs, arms } of stances) {
      for (const [hip, knee, ankle] of legs) {
        expect(distance(hip, knee)).toBeCloseTo(BODY.thigh, 3);
        expect(distance(knee, ankle)).toBeCloseTo(BODY.shank, 3);
      }
      for (const [shoulder, elbow, wrist] of arms) {
        expect(distance(shoulder, elbow)).toBeCloseTo(BODY.upperArm, 3);
        expect(distance(elbow, wrist)).toBeCloseTo(BODY.forearm, 3);
      }
    }
  });

  it("is on their feet, not crawling: hips high, leaning in no more than 49 degrees", () => {
    const hips = stances.map(({ legs, feet }) => (legs[0][0][1] + legs[1][0][1]) / 2 - (feet[0][1] + feet[1][1]) / 2);
    expect(Math.min(...hips)).toBeGreaterThan(0.55);
    expect(hips.sort((a, b) => a - b)[hips.length >> 1]).toBeGreaterThan(0.68);
    for (const { lean } of stances) expect(lean).toBeLessThanOrEqual(0.85);
    expect(stances.map((s) => s.lean).sort((a, b) => a - b)[stances.length >> 1]).toBeLessThan(0.6);
  });

  it("keeps feet and holding hands on the rock, never both feet off", () => {
    for (const { hands, feet, planted, free } of stances) {
      expect(planted.feet.some(Boolean)).toBe(true);
      const all = [...hands, ...feet];
      const on = [...planted.hands, ...planted.feet];
      const loose = [...free, false, false];
      // Not swinging a leg over the tall blocks.
      expect(Math.abs(feet[0][1] - feet[1][1])).toBeLessThan(0.5);
      expect(on.filter((v, i) => !v && !loose[i]).length).toBeLessThanOrEqual(2);
      all.forEach(([x, y, z], i) => {
        if (on[i]) expect(y).toBeCloseTo(SECOND_PATH.heightAt(x, z), 6);
      });
    }
    // And there are holds to use.
    expect(stances.filter((s) => s.planted.hands.some(Boolean)).length / stances.length).toBeGreaterThan(0.4);
  });

  it("does not slide a planted hand or foot", () => {
    stances.slice(1).forEach((now, i) => {
      const was = stances[i];
      for (const which of ["hands", "feet"] as const) {
        for (const k of [0, 1]) if (now.planted[which][k] && was.planted[which][k]) {
          const d = distance(now[which][k], was[which][k]);
          // Still there, or a whole move further on.
          expect(d < 1e-6 || d > 0.3).toBe(true);
        }
      }
    });
  });

  it("ties the rope in at the harness and runs it to the leader's hitch with little slack", () => {
    for (const { rope, tieIn, legs } of stances) {
      expect(distance(rope[0], tieIn)).toBeLessThan(1e-6);
      expect(distance(rope.at(-1)!, hitch)).toBeLessThan(1e-6);
      const hips = add(legs[0][0], [legs[1][0][0] - legs[0][0][0], legs[1][0][1] - legs[0][0][1], legs[1][0][2] - legs[0][0][2]], 0.5);
      expect(distance(tieIn, hips)).toBeLessThan(0.3);
      // Against the same rope pulled tight over the crest.
      expect(lengthOf(rope) / lengthOf(SECOND_PATH.rope(tieIn, hitch, rope.length - 1, 0))).toBeLessThan(1.02);
      expect(lengthOf(rope) / distance(tieIn, hitch)).toBeLessThan(1.15);
    }
  });

  it("waits while the rope is taken in, and only shows the waits with reduced motion", () => {
    const steps = along.map((p) => paceAt(p, SECOND_PATH.length).steps);
    expect(steps.filter((s, i) => i && s === steps[i - 1]).length / steps.length).toBeGreaterThan(0.2);
    expect(steps.every((s, i) => !i || s >= steps[i - 1])).toBe(true);
    const still = new Set(along.map((p) => paceAt(p, SECOND_PATH.length, true).steps));
    expect(still.size).toBeLessThan(10);
    for (const p of along) expect(secondAt(SECOND_PATH, p, hitch, true).planted.feet).toEqual([true, true]);
  });

  it("is posed the same every time, from data a worker can send", () => {
    const rig = structuredClone(drawSecond());
    const [a, b] = [posable(rig), posable(rig)];
    poseSecond(rig, stances[90], b);
    for (const out of [a, b]) poseSecond(rig, stances[50], out);
    expect(a).toEqual(b);
    expect(a.surface.position.every(Number.isFinite)).toBe(true);
    expect(rig.starts.surface.at(-1)).toBe(rig.surface.position.length);
  });
});
