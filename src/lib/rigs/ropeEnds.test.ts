import { expect, it } from "vitest";
import { vDist } from "@/lib/gear/math";
import type { StopId } from "./contract";
import { loadRig, sampleRig } from "./sample";
import { eyeAt } from "./stops/eyes";
import { hipOf } from "./stops/common";

it.each(["simul-glacier", "simul-ridge"] as StopId[])("the rope runs through the harness from the start at %s", async (id) => {
  await loadRig(id);
  const { eye, yaw } = eyeAt(id), hip = hipOf(eye, yaw);
  for (const p of [0.002, 0.02]) {
    const { ropeIn, ropeOut } = sampleRig(id, p);
    expect(vDist(ropeIn!, hip)).toBeLessThan(0.8);
    expect(vDist(ropeOut!, hip)).toBeLessThan(0.8);
  }
  for (let p = 0.01; p <= 1; p += 0.01) expect(sampleRig(id, p).ropeIn && sampleRig(id, p).ropeOut, `at ${p}`).toBeTruthy();
});
