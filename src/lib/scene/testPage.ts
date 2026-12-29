/** For tests: the page as it is laid out in first person on a desktop. The
 *  gaps are those of page.module.css, the heights those of the real cards. */

import { type RouteLayout, SEGMENT_IDS, type SegmentId, layoutFromBoxes } from "./route";

const CARDS: Record<SegmentId, number> = {
  approach: 0, base: 878, p1: 694, p2: 610, p3: 560, glacier: 0, p4: 560, p5: 510, "on-lead": 0, "still-climbing": 0,
};
/** Clear way before each section, in screens. */
const BEFORE: Partial<Record<SegmentId, number>> = { p1: 3.74, p2: 2.62, p3: 2.14, glacier: 2.92, p4: 2.54, p5: 1.65, "on-lead": 2.32, "still-climbing": 2.67 };
/** Above and below the card "About", and what each sign on the glacier has. */
const PADDING = 0.12, SIGN = 0.9;

export function walkPage(vh: number, items = 4): { layout: RouteLayout; scrollMax: number; top: Record<SegmentId, number> } {
  const tops = {} as Record<SegmentId, number>;
  let y = 0;
  const leadHeights = [2.14, 1.18, 0.54].map((h) => h * vh);
  const boxes = SEGMENT_IDS.map((id) => {
    y += (BEFORE[id] ?? 0) * vh;
    const height = id === "approach" ? vh : id === "base" ? CARDS.base + 2 * PADDING * vh : id === "glacier" ? items * SIGN * vh : id === "on-lead" ? 109 + leadHeights.reduce((a, b) => a + b) : id === "still-climbing" ? 4.55 * vh : CARDS[id];
    tops[id] = y;
    y += height;
    return { id, top: tops[id], height, ...(id === "base" && { card: { top: tops[id] + PADDING * vh, height: CARDS.base } }) };
  });
  let at = tops["on-lead"] + 109;
  const leads = leadHeights.map((height) => ({ top: (at += height) - height, height }));
  const list = Array.from({ length: items }, (_, i) => ({ top: tops.glacier + i * SIGN * vh, height: SIGN * vh }));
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
