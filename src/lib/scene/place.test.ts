import { describe, expect, it } from "vitest";
import { type PageBoxes, carried, wayBack } from "./place";

const page = (scale: number, window: number): PageBoxes => ({
  spans: [{ top: 1000 * scale, height: 400 }, { top: 3000 * scale, height: 800 * scale }],
  height: 6000 * scale,
  window,
});

describe("the reader's place when the window changes", () => {
  const [low, high] = [page(1, 800), page(1.3, 1040)];

  it("keeps the same card, as far down it as it was", () => {
    // The middle of the window a quarter down the first card.
    const y = carried(1100 - 400, low, high)!;
    expect(y + 520).toBeCloseTo(1300 + 100);
    expect(carried(3400 - 400, low, high)! + 520).toBeCloseTo(3900 + 520);
  });

  it("comes back to where it was", () => {
    for (let y = 300; y < 5000; y += 37) expect(carried(carried(y, low, high)!, high, low)).toBeCloseTo(y, 0);
  });

  it("does not move for the address bar of a phone, nor at the top; the end stays the end", () => {
    expect(carried(2500, low, { ...low, window: 744 })).toBeNull();
    expect(carried(200, low, high)).toBeNull();
    expect(carried(5200, low, high)).toBe(7800 - 1040);
  });
});

describe("the reader's place when the view is changed and changed back", () => {
  const last = { from: "walk", to: "wide", left: 36000, landed: 7200 };
  it("is where it was, unless they have scrolled", () => {
    expect(wayBack(last, "wide", "walk", 7200)).toBe(36000);
    expect(wayBack(last, "wide", "walk", 7300)).toBeNull();
    expect(wayBack(last, "walk", "wide", 7200)).toBeNull();
    expect(wayBack(null, "wide", "walk", 7200)).toBeNull();
  });
});
