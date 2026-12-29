import { describe, expect, it } from "vitest";
import { BELAYS } from "@/lib/rigs/stops/belay";
import { PIECES } from "@/lib/rigs/stops/protection";
import { getFace } from "./climbView";
import { type Schedule, scheduleOf } from "./journey";
import { wallFeatures } from "./placements";
import { walkPage } from "./testPage";

/** How often there is gear to place and a card to read. */

const LOWER = ["p1-protection", "p2-protection", "p2-belay", "p3-protection", "p3-protection-2", "simul-glacier"] as const;
const UPPER = ["p4-protection", "p4-protection-2", "p5-protection"] as const;

/** Most of the page there may be, in screens, and of the wall, in metres,
 *  from one piece to the next. */
const BARE = { screens: 1.05, metres: 3.5 } as const;

/** How high the gear of a stop really sits, lowest first: the rigs look for
 *  the best rock or ice near the height that was asked for. */
function seats(id: (typeof LOWER | typeof UPPER)[number]): number[] {
  if (id === "simul-glacier") return [wallFeatures(getFace(), id)[0].position[1]];
  const pieces = id === "p2-belay" ? BELAYS[id]() : [PIECES[id]!.piece()];
  return pieces.map((p) => p.fit.at[1]).sort((a, b) => a - b);
}

it.each([["lower", LOWER], ["upper", UPPER]] as const)("has a piece at least every 3.5 m of the %s wall, where the gear really sits", (_, ids) => {
  const high = ids.map(seats);
  for (let i = 1; i < ids.length; i++) expect(high[i][0] - high[i - 1][high[i - 1].length - 1], `up to ${ids[i]}`).toBeLessThanOrEqual(BARE.metres);
});

describe.each([792, 900, 1030])("the pace, in a window %i px high", (vh) => {
  const { layout, scrollMax } = walkPage(vh);
  const s = scheduleOf(layout);
  const { screen: sc, cards } = layout;
  const at = (id: Schedule["placements"][number]["id"]) => s.placements.find((q) => q.id === id)!;
  /** From `a` to `b`, but for the while the climber stands and reads. */
  const climbed = (a: number, b: number) =>
    (b - a - Object.values(s.cards).reduce((sum, c) => sum + Math.max(0, Math.min(b, c.leave) - Math.max(a, c.read)), 0)) / sc;

  it("never leaves the climber long without a piece on the steep ground", () => {
    const [onto, over] = s.topOuts;
    const stretches: [string, number, number][] = [
      ["off the ground", s.flyIn[1], at("p1-protection").from],
      ...LOWER.slice(1).map((id, i): [string, number, number] => [id, at(LOWER[i]).to, at(id).from]),
      ["onto the glacier", at("simul-glacier").to, onto[0]],
      ["the foot of the upper wall", s.atUpperWall, at("p4-protection").from],
      ...UPPER.slice(1).map((id, i): [string, number, number] => [id, at(UPPER[i]).to, at(id).from]),
      ["onto the ridge", at("p5-protection").to, over[0]],
    ];
    // Between the last two screws there is clear ice between their cards.
    for (const [name, a, b] of stretches) expect(climbed(a, b), `before ${name}`).toBeLessThan(name === "p5-protection" ? 1.2 : BARE.screens);
    // From the last Detour over the scramble to the first piece.
    expect((at("p4-protection").from - s.items[s.items.length - 1][1]) / sc).toBeLessThan(1.3);
  });

  it("has a card every three screens or so", () => {
    const middle = (id: "p1" | "p2" | "p3" | "p4" | "p5") => (cards[id].top + cards[id].bottom) / 2;
    const reads = [middle("p1"), middle("p2"), middle("p3"), layout.items[0]];
    const after = [layout.items[layout.items.length - 1], middle("p4"), middle("p5"), cards["on-lead"].top];
    // Up on the ice it is a short way from one screw and its card to the next.
    const least = (a: number) => (a === middle("p4") ? 1.6 : 2.4);
    for (const list of [reads, after])
      for (let i = 1; i < list.length; i++) {
        const apart = (list[i] - list[i - 1]) / sc;
        expect(apart).toBeGreaterThan(least(list[i - 1]));
        // The belay and the two ways off the walls take a little longer, the
        // first with a look at the sunrise.
        expect(apart).toBeLessThan(3.85);
      }
  });

  it("shows a card beside the piece that goes in, and has it gone before the next", () => {
    for (const [card, stop] of [["p1", "p2-protection"], ["p3", "p3-protection-2"], ["p4", "p4-protection-2"], ["p5", "p5-protection"]] as const) {
      const { from, to } = at(stop);
      expect(cards[card].top - from).toBeGreaterThan(0);
      // On P4 it waits for the screw to be in: it comes up over that hand.
      expect((cards[card].top - from) / sc).toBeLessThan(card === "p4" ? 0.95 : 0.85);
      if (card === "p4") expect((cards[card].top - 0.5 * sc - from) / (to - from), "share of the stop gone as the card comes").toBeGreaterThan(0.6);
      const other = card === "p4" ? "p5" : "p4";
      expect(cards[other].bottom + 0.5 * sc < s.cards[card].read || cards[other].top - 0.5 * sc > s.cards[card].leave, `${card} is read alone`).toBe(true);
      expect((to - from) / sc).toBeGreaterThan(0.44);
      const next = s.placements[s.placements.findIndex((q) => q.id === stop) + 1];
      expect((next.from - cards[card].bottom) / sc, `${card} is off the page`).toBeGreaterThan(0.5);
    }
    expect((at("p2-belay").to - at("p2-belay").from) / sc).toBeGreaterThan(1.45);
  });

  it("keeps the page no longer than it was", () => {
    if (vh === 1030) expect(scrollMax).toBeLessThan(37800);
  });
});
