/** Ice screws go in at chest height, into sound ice, seen as they do. */

import { describe, expect, it } from "vitest";
import { getFace } from "@/lib/scene/climbView";
import { onStage } from "@/lib/scene/face";
import { journeyAt, plannedOf } from "@/lib/scene/journey";
import { WALL_SITES, type WallSiteId } from "@/lib/scene/placements";
import { walkPage } from "@/lib/scene/testPage";
import { STOPS } from "./stops";
import { PIECES } from "./stops/protection";

const page = walkPage(900), { placements } = plannedOf(page.layout);
const screws = (Object.keys(WALL_SITES) as WallSiteId[]).filter((id) => WALL_SITES[id].suits[0] === "ice-screw");
/** Below the eye, metres. */
const CHEST = [0.35, 0.45] as const;
/** Ice this thick, metres, is sound, and goes on for as far as this round a screw: below it and to each side. */
const THICK = 0.05, ROUND = 0.25;

describe.each(screws)("the ice screw at %s", (id) => {
  it("is at chest height when its teeth touch the ice", () => {
    const stop = STOPS[id]!(), { from, to } = placements.find((q) => q.id === id)!;
    let p = 0;
    while (stop.at(p).grips.right?.phase !== "start") p += 0.001;
    const low = journeyAt(from + p * (to - from), page.layout).eye[1] - stop.at(p).items.screw!.pose.position[1];
    expect(low).toBeGreaterThan(CHEST[0]);
    expect(low).toBeLessThan(CHEST[1]);
  });

  it("has sound ice all round", () => {
    const at = PIECES[id]!.piece().fit.at, face = getFace();
    const { v } = WALL_SITES[id], rise = onStage([0, v, 0])[1] - v;
    const thin: string[] = [];
    for (let a = 0; a <= 180; a += 15)
      for (let r = 0; r <= ROUND + 1e-9; r += 0.025) {
        const [u, w] = [at[0] - r * Math.cos((a * Math.PI) / 180), at[1] - rise - r * Math.sin((a * Math.PI) / 180)];
        if (face.iceThicknessAt(u, w) < THICK) thin.push(`${r.toFixed(3)} m off at ${a} degrees`);
      }
    expect(thin).toEqual([]);
  });
});
