/** No card of the walk stands over a hand, at the window sizes it is read in. */

import { type Quaternion, Vector3 } from "three";
import { expect, it } from "vitest";
import { facingOf, shiftOf } from "@/lib/hands/journey/sample";
import { walkOf } from "@/lib/hands/journey/walk";
import { loadRig, sampleRig } from "@/lib/rigs/sample";
import { CARD_SIDE, type CardGroup, cardRightOf, itemPlacementAt, lensOf, scheduleOf, standOf, turnFor } from "./journey";
import { walkPage } from "./testPage";

/** Edges from the middle of the window, in half windows. */
interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** On the wall a sleeve comes up from the hip past the near edge of the
   *  card, no further in than this. */
  sleeve: number;
}
/** Of a card beside the way (page.module.css), and the tallest of them. */
const WAY_CARD = { width: 480, height: 420 } as const;
/** Above this, beside the navigation, a card on the wall is on its way out. */
const TOP = -0.85;
/** The wrist is where the sleeve begins, and goes with it, but only so far under
 *  that edge: at P4 the hand is back on its tool as the card comes up, its cuff
 *  behind the lower corner of the card, fingers and tool beside it. */
const CUFF = 0.08;
/** Pixels of the page between two looks. */
const STEP = 6;

it.each([{ width: 1254, height: 792 }, { width: 1440, height: 900 }, { width: 1614, height: 1030 }])("no card covers a hand, at $width x $height", { timeout: 120_000 }, async (view) => {
  const page = walkPage(view.height), { layout } = page;
  await Promise.all(scheduleOf(layout).placements.map(({ id }) => loadRig(id)));
  const walk = walkOf(view, sampleRig, page);
  const { across, up } = lensOf(view);
  const right = 2 * cardRightOf(view) - 1, wide = 1088 / view.width;
  const groups: [CardGroup, number][] = [["glacier", layout.items.length], ["ridge", layout.leads.length]];

  const wrong: string[] = [];
  const seen = new Set<string>();
  for (let px = 0.1 * walk.px; px < walk.px; px += STEP) {
    const p = px / walk.px;
    const { journey: j, stop, hands } = walk.handsAt(p);
    const cards: [string, Box][] = [];
    // They go up with the page, from the moment the piece beside them goes in.
    for (const id of ["p1", "p2", "p3", "p4", "p5"] as const) {
      const [y0, y1] = [layout.cards[id].top, layout.cards[id].bottom].map((edge) => (2 * (edge - p)) / layout.screen);
      if (y0 < 1 && y1 > TOP) cards.push([id, { ...(CARD_SIDE[id] === "left" ? { x0: right - wide, x1: right } : { x0: -right, x1: wide - right }), y0, y1, sleeve: 0.18 }]);
    }
    for (const [group, n] of groups)
      for (let i = 0; i < n; i++) {
        const at = itemPlacementAt(j, group, standOf(group, i, n), view, WAY_CARD.width);
        // Once it is past reading it grows, and slides out by the edge.
        if (at.opacity < 0.3 || at.scale > 1.25) continue;
        const [x, y] = [(2 * at.x) / view.width, (2 * at.y) / view.height];
        const [w, h] = [(WAY_CARD.width * at.scale) / view.width, (WAY_CARD.height * at.scale) / view.height];
        cards.push([`${group} ${i}`, { x0: x - w, x1: x + w, y0: y - h, y1: y + h, sleeve: 0 }]);
      }
    if (!cards.length) continue;
    for (const [name] of cards) seen.add(name);
    const turn = turnFor(view, j.ground), shift = shiftOf(j, turn);
    const back = facingOf(j, turn.yaw).view.invert();
    for (const side of ["left", "right"] as const) {
      const { wrist, hand, forearm } = hands[side].placement;
      for (const [part, q, d] of [["hand", hand, 0.17], ["cuff", hand, 0], ["sleeve", forearm, -0.12], ["sleeve", forearm, -0.24]] as [string, Quaternion, number][]) {
        const at = new Vector3(0, d, 0).applyQuaternion(q).add(wrist).applyQuaternion(back);
        if (at.z > -0.02) continue;
        const [x, y] = [at.x / -at.z / across + shift, -at.y / -at.z / up];
        if (Math.abs(x) > 1 || Math.abs(y) > 1) continue;
        for (const [name, c] of cards) {
          const edge = part === "sleeve" ? c.sleeve : part === "cuff" ? Math.min(CUFF, c.sleeve) : 0;
          if (x > c.x0 + edge && x < c.x1 - edge && y > c.y0 && y < c.y1 && (c.sleeve === 0 || y > TOP)) wrong.push(`${name} over the ${side} ${part} at px ${px.toFixed(0)} ${stop ?? ""}: ${x.toFixed(2)}, ${y.toFixed(2)}`);
        }
      }
    }
  }
  expect(seen.size).toBe(5 + layout.items.length + layout.leads.length);
  expect(wrong).toEqual([]);
});
