import { describe, expect, it, vi } from "vitest";
import { vDist } from "@/lib/gear/math";
import type { Vec3 } from "@/lib/gear/types";
import { journeyAt } from "@/lib/scene/journey";
import { fromRidge } from "@/lib/scene/massif";
import { getRidge, ridgePlan } from "@/lib/scene/placements";
import type { StopId } from "./contract";
import { loadRig, sampleRig } from "./sample";
import { LAYOUT, RANGES, screensOf } from "./stops/eyes";

vi.setConfig({ testTimeout: 120_000 });

/** Metres a fist may go in a tenth of a screen of scroll: while the sling is lifted over and drawn down, and once it only reaches across to the hitch. */
const FOLLOWED = 0.35, REACHING = 0.5;
/** What the sampling and the hand's hold on a sling that gives add to that. */
const LOOSE = 0.02;
/** Screens it is brought up, over and down in at the least, and the lift alone, until both fists are above the top. */
const LEAST = { all: 0.35, lift: 0.12 };

describe.each<StopId>(["simul-ridge", "ridge-placement-1"])("the sling over the block at %s", (id) => {
  const screens = screensOf(id), N = Math.round(screens * 900);
  const { from, to } = RANGES.find((r) => r.id === id)!;
  const solid = getRidge().solids.find((s) => s.id === (id === "simul-ridge" ? "ridge-horn-0" : ridgePlan(LAYOUT.leads.length).sites.find((x) => x.id === id)!.feature.id))!, tip = fromRidge([...solid.tip])[1];
  /** Every pixel of the pass, and where both fists are. */
  const pass = async () => {
    await loadRig(id);
    const all: { p: number; right: Vec3; left: Vec3 }[] = [];
    for (let i = 0; i <= N; i++) {
      const { right, left } = sampleRig(id, i / N).grips;
      if (right?.phase === "pass" && left?.phase === "pass") all.push({ p: i / N, right: right.position as Vec3, left: left.position as Vec3 });
    }
    return all;
  };
  const height = (q: { right: Vec3; left: Vec3 }) => Math.min(q.right[1], q.left[1]);

  it("can be followed: no fist is quicker than the eye", async () => {
    const all = await pass(), top = all.reduce((a, b) => (height(b) > height(a) ? b : a)), waist = Math.min(...all.filter((q) => q.p > top.p).map(height));
    // Down once it is within a hand of the lowest it comes to.
    const down = all.find((q) => q.p > top.p && height(q) < waist + 0.1)!, tenth = 90;
    const worst = { followed: 0, reaching: 0 };
    for (let i = 9; i < all.length; i++) {
      const v = (Math.max(vDist(all[i].right, all[i - 9].right), vDist(all[i].left, all[i - 9].left)) * tenth) / 9;
      const which = all[i].p <= down.p ? "followed" : "reaching";
      worst[which] = Math.max(worst[which], v);
    }
    expect(worst.followed).toBeLessThan(FOLLOWED + LOOSE);
    expect(worst.reaching).toBeLessThan(REACHING + LOOSE);
    expect((all[all.length - 1].p - all[0].p) * screens).toBeGreaterThan(LEAST.all);
    expect((all.find((q) => height(q) > tip)!.p - all[0].p) * screens).toBeGreaterThan(LEAST.lift);
  });

  it("comes into the picture in the fists, inside its width", async () => {
    // What hangs between them hangs lower: with both fists in the picture as they come up, it is never there without them.
    const up = Math.tan((60 / 2) * (Math.PI / 180)), wide = (up * 1440) / 900;
    for (const q of (await pass()).filter((x) => x.p < 0.15)) {
      const j = journeyAt(from + (to - from) * q.p, LAYOUT), yaw = j.heading + j.aside;
      for (const h of ["right", "left"] as const) {
        const d = q[h].map((v, i) => v - j.eye[i]), f = -d[0] * Math.sin(yaw) - d[2] * Math.cos(yaw), r = d[0] * Math.cos(yaw) - d[2] * Math.sin(yaw);
        const z = f * Math.cos(j.pitch) + d[1] * Math.sin(j.pitch), y = d[1] * Math.cos(j.pitch) - f * Math.sin(j.pitch);
        if (z > 0 && y / z / up > -1) expect(Math.abs(r / z / wide), `${h} at ${q.p}`).toBeLessThan(0.95);
      }
    }
  });
});
