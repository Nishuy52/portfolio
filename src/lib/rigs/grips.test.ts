import { Quaternion, Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";
import { carabinerBar } from "@/lib/gear/carabiner";
import { ICE_SCREW } from "@/lib/gear/iceScrew";
import { vDist } from "@/lib/gear/math";
import type { Vec3 } from "@/lib/gear/types";
import { fromGripPoint } from "@/lib/hands/grips";
import { placeHand, wristForGrip } from "@/lib/hands/ik";
import { getPose } from "@/lib/hands/poses";
import { journeyAt } from "@/lib/scene/journey";
import { inRock, steps } from "./checks";
import type { StopId } from "./contract";
import { loadRig, sampleRig } from "./sample";
import { STOPS } from "./stops";
import { LAYOUT, RANGES, screensOf } from "./stops/eyes";
import { ARM } from "./stops/palms";

vi.setConfig({ testTimeout: 120_000 });

const HANDS = ["left", "right"] as const;
/** Anyone leans a little further into a move than the arm alone allows for: the hands do the same on the way. */
const LEAN = 0.1;
/** Metres a hand may go, and degrees it may turn, for a hundredth of a screen of scroll. */
const QUICKEST = 0.33, SPIN = 90;

/** How far a point is from coming out of the rock: beside an upright face of the ridge that is sideways, not up. */
function outOf(id: StopId, { x, y, z }: Vector3): number {
  let deep = inRock(id, [x, y, z]);
  for (const r of [0.02, 0.05, 0.1]) for (let k = 0; r < deep && k < 8; k++) deep = Math.min(deep, r + Math.max(0, inRock(id, [x + r * Math.cos((k * Math.PI) / 4), y, z + r * Math.sin((k * Math.PI) / 4)])));
  return deep;
}

describe.each(RANGES)("hands at $id", ({ id, from, to }) => {
  it("reach what they hold, from where the climber is, outside the rock", async () => {
    await loadRig(id);
    const short: Record<string, string> = {}, inside: Record<string, string> = {};
    const worst: Record<string, number> = {};
    const arm: Record<string, string> = {}, deepest: Record<string, number> = {};
    for (const p of steps(200)) {
      const { grips } = sampleRig(id, p), j = journeyAt(from + (to - from) * p, LAYOUT);
      const view = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), j.heading + j.aside).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), j.pitch)).invert();
      for (const side of HANDS) {
        const g = grips[side];
        if (!g) continue;
        const t = fromGripPoint(g, { side });
        const at = { position: t.position.sub(new Vector3(...j.eye)).applyQuaternion(view), quaternion: view.clone().multiply(t.quaternion) };
        const h = placeHand({ ...at, pose: t.pose }, undefined, side, ARM);
        const missing = h.arm.reached ? 0 : wristForGrip({ position: at.position, quaternion: h.hand }, getPose(t.pose), side).distanceTo(h.wrist);
        if (missing > LEAN && missing > (worst[side] ?? 0)) {
          worst[side] = missing;
          short[side] = `${missing.toFixed(2)} m at ${p}`;
        }
        // A hand that comes up from the harness passes nothing.
        const deep = inRock(id, g.position as Vec3);
        if (deep > 0.03) inside[side] ??= `${(deep * 1000).toFixed(0)} mm at ${p}`;
        // And the whole of the forearm: from the wrist to the elbow, down the middle of it.
        const back = view.clone().invert(), eye = new Vector3(...j.eye);
        for (let i = 0; i < 8; i++) {
          const q = h.wrist.clone().lerp(h.arm.elbow, i / 8).applyQuaternion(back).add(eye);
          const through = outOf(id, q);
          if (through > (deepest[side] ?? 0.025)) {
            deepest[side] = through;
            arm[side] = `${(through * 1000).toFixed(0)} mm at ${p}, ${((i / 8) * 100).toFixed(0)}% down, ${g.phase}`;
          }
        }
      }
    }
    expect(short).toEqual({});
    expect(inside).toEqual({});
    expect(arm, "forearm").toEqual({});
  });

  it("let go, go over and take hold: never there at once, never spun round", async () => {
    await loadRig(id);
    const fast: Record<string, string> = {}, worst: Record<string, number> = {};
    const N = 1000, per = N / (100 * screensOf(id));
    const lie = (g: Parameters<typeof fromGripPoint>[0], side: "left" | "right") => fromGripPoint(g, { side }).quaternion;
    let last = sampleRig(id, 0).grips;
    for (const p of steps(N)) {
      const { grips } = sampleRig(id, p);
      for (const side of HANDS) {
        const [a, b] = [last[side], grips[side]];
        if (!a || !b) continue;
        // On a crank it is held to a limit of its own, below.
        const cranking = b.phase === "drive";
        const d = vDist(a.position, b.position) * per, turn = (lie(a, side).angleTo(lie(b, side)) * per * 180) / Math.PI;
        if (d > (worst[side] ?? QUICKEST) && !cranking) [worst[side], fast[side]] = [d, `${d.toFixed(2)} m at ${p}, ${b.phase}`];
        if (turn > (worst[`${side} turn`] ?? SPIN)) [worst[`${side} turn`], fast[`${side} turn`]] = [turn, `${turn.toFixed(0)} degrees at ${p}`];
      }
      last = grips;
    }
    expect(fast).toEqual({});
  });
});

/** Metres the hand on the crank of an ice screw goes for a pixel of scroll. */
const CRANK = 0.075;

it.each([["p4-protection-2", "screw"], ["p5-protection", "screw"], ["p5-protection-2", "screw"], ["p5-protection-3", "screw"]] as const)("cranks the screw at %s no faster than an arm goes, at every pixel, and it goes in as far as it turns", async (id, name) => {
  await loadRig(id);
  const N = Math.round(900 * screensOf(id)), stop = STOPS[id]!();
  let worst = 0, turned = 0, deep = 0, off = 0, cranked = 0;
  for (const p of steps(N)) {
    const [a, b] = [sampleRig(id, Math.max(0, p - 1 / N)).grips.right, sampleRig(id, p).grips.right];
    if (a?.phase !== "drive" || b?.phase !== "drive") continue;
    cranked++;
    worst = Math.max(worst, vDist(a.position, b.position));
    const [was, is] = [p - 1 / N, p].map((q) => stop.at(q).items[name]!.pose);
    turned += (2 * Math.acos(Math.min(1, Math.abs(was.orientation.reduce((s, v, i) => s + v * is.orientation[i], 0))))) / (2 * Math.PI);
    deep += vDist(was.position, is.position);
    off = Math.max(off, Math.abs(deep - turned * ICE_SCREW.pitch));
  }
  expect(cranked).toBeGreaterThan(100);
  expect(worst).toBeLessThan(CRANK);
  expect(turned).toBeGreaterThan(8);
  expect(off).toBeLessThan(0.0005);
});

it("leaves the Munter in sight: from the moment it is tied, both hands are well below it", () => {
  const stop = STOPS["last-belay"]!(), bar = carabinerBar("hms", "wide").centre[1];
  for (const p of steps(200)) {
    const m = stop.at(p), hms = m.items.hms;
    if (!hms || !["flip", "flipBack", "ready", "takeIn"].includes(stop.at(Math.max(0, p - 0.02)).grips.left?.phase ?? "")) continue;
    for (const side of HANDS) if (m.grips[side]) expect(hms.pose.position[1] + bar - m.grips[side].position[1], `${side} at ${p}`).toBeGreaterThan(0.1);
  }
});
