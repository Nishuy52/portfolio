import { describe, expect, it } from "vitest";
import { type Schedule, scheduleOf } from "./journey";
import { WALL_SITES, type WallSiteId } from "./placements";
import { walkPage } from "./testPage";

/** How often there is gear to place and a card to read. */

const LOWER = ["p1-protection", "p1-protection-2", "p2-protection", "p2-belay", "p3-protection", "p3-protection-2", "simul-glacier"] as const;
const UPPER = ["p4-protection", "p4-protection-2", "p5-protection", "p5-protection-2", "p5-protection-3"] as const;

/** Most of the page there may be, in screens, and of the wall, in metres,
 *  from one piece to the next. */
const BARE = { screens: 1.05, metres: 3.2 } as const;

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
      ["onto the ridge", at("p5-protection-3").to, over[0]],
    ];
    for (const [name, a, b] of stretches) expect(climbed(a, b), `before ${name}`).toBeLessThan(BARE.screens);
    const high = (ids: readonly WallSiteId[]) => ids.slice(1).map((id, i) => WALL_SITES[id].v - WALL_SITES[ids[i]].v);
    for (const metres of [...high(LOWER), ...high(UPPER)]) expect(metres).toBeLessThanOrEqual(BARE.metres + 1e-6);
    // From the last Detour over the scramble to the first piece.
    expect((at("p4-protection").from - s.items[s.items.length - 1][1]) / sc).toBeLessThan(1.3);
  });

  it("has a card every three screens or so", () => {
    const middle = (id: "p1" | "p2" | "p3" | "p4" | "p5") => (cards[id].top + cards[id].bottom) / 2;
    const reads = [middle("p1"), middle("p2"), middle("p3"), layout.items[0]];
    const after = [layout.items[layout.items.length - 1], middle("p4"), middle("p5"), cards["on-lead"].top];
    for (const list of [reads, after])
      for (let i = 1; i < list.length; i++) {
        const apart = (list[i] - list[i - 1]) / sc;
        expect(apart).toBeGreaterThan(2.4);
        // The belay and the two ways off the walls take a little longer.
        expect(apart).toBeLessThan(3.7);
      }
  });

  it("shows a card beside the piece that goes in, and has it gone before the next", () => {
    for (const [card, stop] of [["p1", "p2-protection"], ["p3", "p3-protection-2"], ["p4", "p4-protection-2"], ["p5", "p5-protection-2"]] as const) {
      const { from, to } = at(stop);
      expect(cards[card].top - from).toBeGreaterThan(0);
      expect((cards[card].top - from) / sc).toBeLessThan(0.5);
      expect((to - from) / sc).toBeGreaterThan(0.44);
      const next = s.placements[s.placements.findIndex((q) => q.id === stop) + 1];
      expect((next.from - cards[card].bottom) / sc, `${card} is off the page`).toBeGreaterThan(0.5);
    }
    expect((at("p2-belay").to - at("p2-belay").from) / sc).toBeGreaterThan(1.45);
  });

  it("keeps the page no longer than it was", () => {
    if (vh === 1030) expect(scrollMax).toBeLessThan(47100);
  });
});
