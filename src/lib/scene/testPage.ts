/** For tests: the page as it is laid out in first person on a desktop. The
 *  gaps are those of page.module.css, the heights those of the real cards. */

import { type RouteLayout, SEGMENT_IDS, type SegmentId, layoutFromBoxes } from "./route";

const CARDS: Record<SegmentId, number> = {
  approach: 0, base: 915, p1: 780, p2: 648, p3: 596, glacier: 0, p4: 514, p5: 598, "on-lead": 0, "still-climbing": 0,
};
/** Clear way before each section, in screens. */
const BEFORE: Partial<Record<SegmentId, number>> = { p1: 4.3, p2: 1.9, p3: 1.9, glacier: 2.5, p4: 1.9, p5: 1.9, "on-lead": 1.9, "still-climbing": 3.3 };

/** From the heading "On lead" to its first card. */
const LEAD_IN = 0.45;

export function walkPage(vh: number, items = 6): { layout: RouteLayout; scrollMax: number; top: Record<SegmentId, number> } {
  const tops = {} as Record<SegmentId, number>;
  let y = 0;
  const leadHeights = [1.5, 0.86, 1.5, 0.7].map((h) => h * vh);
  const boxes = SEGMENT_IDS.map((id) => {
    y += (BEFORE[id] ?? 0) * vh;
    const height = id === "approach" ? vh : id === "glacier" ? items * 0.86 * vh : id === "on-lead" ? 108 + LEAD_IN * vh + leadHeights.reduce((a, b) => a + b) : id === "still-climbing" ? 6.6 * vh : CARDS[id];
    tops[id] = y;
    y += height;
    return { id, top: tops[id], height };
  });
  let at = tops["on-lead"] + 108 + LEAD_IN * vh;
  const leads = leadHeights.map((height) => ({ top: (at += height) - height, height }));
  const list = Array.from({ length: items }, (_, i) => ({ top: tops.glacier + i * 0.86 * vh, height: 0.86 * vh }));
  return { layout: layoutFromBoxes(boxes, vh, y - vh, list, leads), scrollMax: y - vh, top: tops };
}
