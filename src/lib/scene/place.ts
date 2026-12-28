/** The reader's place on a page that is laid out anew: the line across the
 *  middle of the window stays at the same words. Pure. */

/** Something on the page to be at, in px of the document. */
export interface Span {
  top: number;
  height: number;
}
export interface PageBoxes {
  spans: readonly Span[];
  /** Of the document and of the window. */
  height: number;
  window: number;
}

/** Less than this is no change, px. */
const SAME = 1;
/** Above this many windows down the page the reader is still at the top. */
export const AT_TOP = 0.3;

function edgesOf({ spans, height }: PageBoxes): number[] {
  const edges = [0];
  for (const { top, height: h } of spans) edges.push(Math.max(top, edges[edges.length - 1]), Math.max(top + h, edges[edges.length - 1]));
  return [...edges, Math.max(height, edges[edges.length - 1])];
}

/** Where to scroll to, from `y` on the page as it was; null to stay. The
 *  address bar of a phone changes the window and nothing on the page: that is
 *  no reason to move. */
export function carried(y: number, before: PageBoxes, after: PageBoxes): number | null {
  if (before.spans.length !== after.spans.length || y < AT_TOP * before.window) return null;
  const [a, b] = [edgesOf(before), edgesOf(after)];
  if (a.every((v, i) => Math.abs(v - b[i]) < SAME)) return null;
  if (y >= before.height - before.window - 2) return after.height - after.window;
  const line = y + before.window / 2;
  const i = Math.min(a.length - 2, Math.max(0, a.findLastIndex((v) => v <= line)));
  const share = a[i + 1] > a[i] ? (line - a[i]) / (a[i + 1] - a[i]) : 0;
  return Math.max(0, Math.min(after.height - after.window, b[i] + share * (b[i + 1] - b[i]) - after.window / 2));
}

/** Changing the view and back again is no journey. */
export interface Switch {
  from: string;
  to: string;
  /** Where the reader was, and where they were put. */
  left: number;
  landed: number;
}
/** Where to go back to, if they have not scrolled since. */
export function wayBack(last: Switch | null, from: string, to: string, y: number): number | null {
  return last && last.from === to && last.to === from && Math.abs(last.landed - y) < 2 ? last.left : null;
}
