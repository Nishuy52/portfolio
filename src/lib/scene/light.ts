/**
 * The light along the climb: which time of day it is at each place on the
 * page. It hangs on the sections, not on scroll distances, so a card is read
 * in the same light in both views and at every window size.
 */

import type { RouteLayout } from "./route";
import { type Knot, createTrack } from "./track";

/** The least of the page that night takes to turn into alpenglow. */
const DUSK = 0.056;

/** Time of day (0 night, 1 full day) by scroll progress. Night over the
 *  hero, the first pink at P1, alpenglow from P2 over the glacier to the top
 *  of P5, then the day comes up along the ridge. */
export function lightAlong({ cards, items, leads }: RouteLayout): (progress: number) => number {
  const ending = cards["still-climbing"].top;
  // Never in a rush, where the cards follow close on each other.
  const dusk = Math.min(cards.p1.bottom, Math.max(cards.p1.top, cards.p2.top - DUSK));
  const knots: Knot[] = [
    [0, 0],
    [cards.base.bottom, 0.08],
    [cards.p1.top, 0.14],
    [dusk, 0.2],
    [Math.max(cards.p2.top, dusk + DUSK), 0.4],
    [cards.p3.bottom, 0.46],
    [items[0], 0.5],
    [items[items.length - 1], 0.54],
    [(cards.p5.top + cards.p5.bottom) / 2, 0.6],
    [leads[0], 0.68],
    [leads[leads.length - 1], 0.88],
    [ending, 0.95],
    [1, 1],
  ];
  // A page too short to tell two of them apart keeps their order.
  return createTrack(knots.map(([at, value]) => [Math.min(1, Math.max(0, at)), value]));
}
