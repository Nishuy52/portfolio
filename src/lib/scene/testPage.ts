/** For tests: the page as it is laid out in first person on a desktop. The
 *  gaps are those of page.module.css, the heights those of the real cards. */

import { type RouteLayout, SEGMENT_IDS, type SegmentId, layoutFromBoxes } from "./route";

const CARDS: Record<SegmentId, number> = {
  approach: 0, base: 915, p1: 780, p2: 648, p3: 596, glacier: 0, p4: 514, p5: 598, "on-lead": 0, "still-climbing": 0,
};
/** Clear way before each section, in screens. */
const BEFORE: Partial<Record<SegmentId, number>> = { p1: 5.39, p2: 2.62, p3: 2.14, glacier: 2.72, p4: 2.36, p5: 2.34, "on-lead": 3.42, "still-climbing": 3.2 };

/** From the heading "On lead" to its first card. */
const LEAD_IN = 0.15;

export function walkPage(vh: number, items = 6): { layout: RouteLayout; scrollMax: number; top: Record<SegmentId, number> } {
  const tops = {} as Record<SegmentId, number>;
  let y = 0;
  const leadHeights = [2.44, 0.86, 1.5, 0.7].map((h) => h * vh);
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

/** The page with one card a section, as measured in a browser: Progression
 *  on a desktop (1440 x 900), and on a phone (375 x 812). */
export function cardPage(phone = false): RouteLayout {
  const heights = phone ? [812, 951, 910, 935, 793, 1695, 732, 744, 1023, 538] : [900, 891, 787, 720, 687, 1415, 638, 687, 920, 510];
  const vh = phone ? 812 : 900;
  let y = 0;
  const boxes = SEGMENT_IDS.map((id, i) => {
    if (id === "still-climbing") y += 0.34 * vh;
    const [top, height] = [y, heights[i]];
    y += height;
    return { id, top, height, ...(i > 0 && i < 9 && { card: { top: top + 96, height: height - 192 } }) };
  });
  return layoutFromBoxes(boxes, vh, y - vh);
}
