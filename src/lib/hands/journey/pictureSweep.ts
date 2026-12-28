/** For tests: the page gone over a pixel at a time, a part of it at once. */

import { expect, it } from "vitest";
import type { StopId } from "@/lib/rigs/contract";
import { type Leap, leaps, pictures } from "./picture";

/** What moves how fast is the hand's own business at a stop: these are shares
 *  of the picture's height for a pixel of the page. */
const MOST = { hand: 0.1, crank: 0.32, gear: 0.12 } as const;

const kindOf = (what: string, id: StopId | undefined): keyof typeof MOST =>
  id && /^p[45]-protection/.test(id) && /screw|^right/.test(what) ? "crank" : /^(left|right) /.test(what) ? "hand" : "gear";

/** Nothing jumps into the picture, out of it, or across it, from the stop
 *  `from` (or the top of the page) to the stop `to` (or its end). */
export function nothingPops(name: string, from: StopId | null, to: StopId | null): void {
  it(name, { timeout: 1_200_000 }, async () => {
    const page = await pictures();
    const at = (id: StopId) => Math.floor(page.stops.find((q) => q.id === id)!.from);
    const [first, last] = [from ? at(from) : 1, to ? at(to) : page.px - 1];
    const stopAt = (px: number) => page.stops.find((q) => px >= q.from && px <= q.to);
    const worst = new Map<string, Leap>();
    let was = page.at(first);
    for (let px = first + 1; px <= last; px++) {
      const now = page.at(px), stop = stopAt(px);
      for (const leap of leaps(was, now, 0.02)) {
        if (leap.how === "moved" && leap.by <= MOST[kindOf(leap.what, stop?.id)]) continue;
        const where = stop ? `${stop.id} ${((px - stop.from) / (stop.to - stop.from)).toFixed(2)}` : `on the way, near ${Math.round(px / 50) * 50}`;
        const key = `${leap.what} ${leap.how}, ${where}`;
        if (leap.by > (worst.get(key)?.by ?? 0)) worst.set(key, leap);
      }
      was = now;
    }
    expect([...worst].map(([key, { px, by }]) => `${key}: ${(100 * by).toFixed(0)}% at ${px}`)).toEqual([]);
  });
}
