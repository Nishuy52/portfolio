import { describe, expect, it } from "vitest";
import { STAGE_SCALE, journeyAt, scheduleOf } from "./journey";
import { walkPage } from "./testPage";
import { createTestView } from "./testView";

/** On the way in the wall that is climbed takes over from the drawn mountain.
 *  Whatever of it shows, from its first trace on, has to fill the picture:
 *  an edge or a corner of it in front of the mountain is a box. */
describe("the wall on the way in", () => {
  it.each([[1614, 1030], [1500, 855], [1440, 900], [2560, 1080], [1000, 1500], [800, 1000]])("fills the picture at %i x %i whenever it is there", (width, height) => {
    const { layout, scrollMax } = walkPage(height);
    const { flyIn } = scheduleOf(layout);
    const { picture } = createTestView(layout, { width, height }, undefined, 100);
    const open: string[] = [];
    let seen = 0;
    let lastWithout = Infinity;
    for (let px = flyIn[0] * scrollMax; px < flyIn[1] * scrollMax; px += 15) {
      if (journeyAt(px / scrollMax, layout).firstPerson > 0.62) break;
      const { pose, part } = picture(px / scrollMax);
      const metres = pose.distance / STAGE_SCALE;
      if (pose.stageAlpha === 0) {
        lastWithout = metres;
        expect(pose.climber).toBe(0);
        continue;
      }
      seen++;
      // A patch of it would have an edge of its own.
      expect(pose.patch).toBeNull();
      if (pose.climber > 0) expect(pose.stageAlpha, "the wall is all there before the people").toBe(1);
      const share = part.reduce((n, q) => n + (q < 0 ? 1 : 0), 0) / part.length;
      if (share > 0) open.push(`${Math.round(px)} px, ${metres.toFixed(1)} m: ${(100 * share).toFixed(2)}% open`);
    }
    expect(open).toEqual([]);
    expect(seen).toBeGreaterThan(10);
    // Until then only the drawn cliff, coming closer.
    expect(lastWithout).toBeLessThan(18);
  }, 60_000);
});
