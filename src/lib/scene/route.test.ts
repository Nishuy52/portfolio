import { describe, expect, it } from "vitest";
import { FACE_PITCHES } from "./face";
import { DEFAULT_LAYOUT, SEGMENT_IDS, SEGMENT_TERRAIN, layoutFromBoxes, segmentAt, steppedProgressAt } from "./route";

const VH = 800;
/** The page's sections stacked with uneven heights. */
const boxes = SEGMENT_IDS.map((id, i) => ({ id, height: 700 + (i % 3) * 250, top: 0 }));
boxes.reduce((y, b) => ((b.top = y), y + b.height), 0);
const total = boxes[boxes.length - 1].top + boxes[boxes.length - 1].height;

describe("route layout", () => {
  it("measures stops: centred sections, clamped, in order", () => {
    const { stops, screen } = layoutFromBoxes([{ id: "not-a-segment", top: 50, height: 10 }, ...boxes], VH, total - VH);
    expect(stops.map((s) => s.id)).toEqual([...SEGMENT_IDS]);
    expect(screen).toBeCloseTo(VH / (total - VH));
    expect(stops[0].at).toBe(0);
    expect(stops[stops.length - 1].at).toBe(1);
    const base = boxes[1];
    expect(stops[1].at).toBeCloseTo((base.top + base.height / 2 - VH / 2) / (total - VH));
    let last = 0;
    for (const s of stops) for (const v of [s.from, s.at, s.to]) {
      expect(v).toBeGreaterThanOrEqual(last);
      last = v;
    }
  });

  it("falls back to even stops when the page cannot scroll or a segment is missing", () => {
    expect(layoutFromBoxes(boxes, VH, 0)).toBe(DEFAULT_LAYOUT);
    expect(layoutFromBoxes(boxes.slice(1), VH, total - VH)).toBe(DEFAULT_LAYOUT);
  });

  it("reports the nearest segment, and stepped progress is that segment's own stop", () => {
    const glacier = DEFAULT_LAYOUT.stops.find((s) => s.id === "glacier")!;
    expect(segmentAt(glacier.at + 0.01, DEFAULT_LAYOUT)).toBe("glacier");
    expect(steppedProgressAt(glacier.at + 0.01, DEFAULT_LAYOUT)).toBe(glacier.at);
    expect(segmentAt(0, DEFAULT_LAYOUT)).toBe("approach");
    expect(segmentAt(1, DEFAULT_LAYOUT)).toBe("still-climbing");
  });

  it("puts each pitch on the terrain the page markup and the generated face give it", () => {
    // page.tsx PITCH_GEAR terrain: rock, rock, mixed, mixed, ice.
    const declared = ["rock", "rock", "mixed", "mixed", "ice"] as const;
    declared.forEach((t, i) => {
      expect(SEGMENT_TERRAIN[`p${i + 1}` as keyof typeof SEGMENT_TERRAIN]).toBe(t);
      expect(FACE_PITCHES[i].terrain).toBe(t);
    });
  });
});
