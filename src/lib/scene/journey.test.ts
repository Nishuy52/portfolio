import { describe, expect, it } from "vitest";
import { FACE_PITCHES } from "./face";
import { FIGURE_LIMBS, climbPose, walkPose } from "./figure";
import { cameraMoves, cameraPoseAt, dissolveAt, journeyAt, lensShift } from "./journey";
import { DEFAULT_LAYOUT, type RouteLayout, SEGMENT_IDS, type SegmentId, layoutFromBoxes } from "./route";
import { createTerrain } from "./terrain";
import { createTrail, keyOf } from "./trail";

/** Section heights measured on the real page at 1500x1150 (rounded). */
const HEIGHTS: Record<SegmentId, number> = {
  approach: 1150, base: 1000, p1: 860, p2: 790, p3: 790, glacier: 1550, p4: 720, p5: 720, "on-lead": 1000, "still-climbing": 700,
};
function realLayout(viewport: number): RouteLayout {
  let top = 0;
  const boxes = SEGMENT_IDS.map((id) => {
    const b = { id, top, height: id === "approach" ? viewport : HEIGHTS[id] };
    top += b.height;
    return b;
  });
  return layoutFromBoxes(boxes, viewport, top - viewport);
}
const LAYOUTS: [string, RouteLayout][] = [
  ["even stops", DEFAULT_LAYOUT],
  ["laptop", realLayout(800)],
  ["desktop", realLayout(1150)],
  ["very tall", realLayout(2000)],
];

const trail = createTrail(createTerrain());
const VIEW = { width: 1500, height: 1150 };

describe.each(LAYOUTS)("camera plan (%s)", (_, layout) => {
  const at = (id: SegmentId) => layout.stops.find((s) => s.id === id)!.at;
  const j = (p: number) => journeyAt(p, layout);

  it("is wide at the start, the glacier and the end; first person on every pitch", () => {
    for (const p of [0, at("glacier"), 1]) expect(j(p).firstPerson, `wide at ${p}`).toBeLessThan(0.02);
    for (const id of ["p1", "p2", "p3", "p4", "p5"] as const) expect(j(at(id)).firstPerson, id).toBeGreaterThan(0.98);
  });

  it("flies in over at most the last screen before P1", () => {
    const [from, to] = cameraMoves(layout).flyIn;
    expect(to).toBeLessThan(at("p1"));
    expect(to).toBeGreaterThan(from);
    expect(at("p1") - from).toBeLessThanOrEqual(layout.screen + 1e-9);
  });

  it("keeps its four camera moves in order and apart", () => {
    const m = cameraMoves(layout);
    const flat = [m.flyIn, m.pullBack, m.flyInAgain, m.pullOut].flat();
    for (let i = 1; i < flat.length; i++) expect(flat[i], `move ${i}`).toBeGreaterThan(flat[i - 1]);
    expect(flat[flat.length - 1]).toBeLessThanOrEqual(1);
  });

  it("puts the climber on each pitch's own ground", () => {
    for (const p of FACE_PITCHES) {
      const { eyeV } = j(at(`p${p.pitch}` as SegmentId));
      expect(eyeV).toBeGreaterThan(p.from);
      expect(eyeV).toBeLessThan(p.to);
    }
  });

  it("only ever moves the climber on, to three-quarters of the way and no further", () => {
    let prev = j(0);
    for (let i = 1; i <= 1000; i++) {
      const next = j(i / 1000);
      expect(next.trail).toBeGreaterThanOrEqual(prev.trail);
      expect(next.eyeV).toBeGreaterThanOrEqual(prev.eyeV);
      prev = next;
    }
    expect(prev.trail).toBe(keyOf("last-belay"));
    expect(prev.trail).toBeLessThan(keyOf("summit"));
  });

  it("walks the approach and the glacier and climbs the rest", () => {
    expect(j(0).gait).toBe("walk");
    expect(j(at("glacier")).gait).toBe("walk");
    for (const id of ["p1", "p3", "p5"] as const) expect(j(at(id)).gait, id).toBe("climb");
    // Scrambling along the ridge at the end.
    expect(j(at("still-climbing")).gait).toBe("walk");
  });

  it("is one continuous move: no jumps in the pose anywhere", () => {
    const STEPS = 6000;
    let prev = cameraPoseAt(j(0), trail, VIEW);
    for (let i = 1; i <= STEPS; i++) {
      const p = i / STEPS;
      const pose = cameraPoseAt(j(p), trail, VIEW);
      // In first person the mountain is hidden, so sliding along the trail
      // with the wall is invisible; elsewhere the eye may move only a small
      // part of its viewing distance per step.
      if (j(p).firstPerson < 0.95) {
        const moved = Math.hypot(...pose.position.map((v, c) => v - prev.position[c]));
        expect(moved / Math.max(pose.distance, 1), `at ${p}`).toBeLessThan(0.12);
      }
      expect(Math.abs(pose.fov - prev.fov)).toBeLessThan(1.5);
      expect(pose.near).toBeLessThan(pose.distance);
      prev = pose;
    }
  });
});

describe("framing", () => {
  it("keeps the eye above the ground in the wide frames", () => {
    const terrain = createTerrain();
    for (let i = 0; i <= 200; i++) {
      const j = journeyAt(i / 200, DEFAULT_LAYOUT);
      if (j.firstPerson > 0.4) continue;
      const [x, y, z] = cameraPoseAt(j, trail, VIEW).position;
      expect(y - terrain.heightAt(x, z), `at ${i / 200}`).toBeGreaterThan(1);
    }
  });

  it("moves the subject right of the text only where there is room", () => {
    expect(lensShift(375)).toBe(0);
    expect(lensShift(768)).toBe(0);
    expect(lensShift(1440)).toBeGreaterThan(0.5);
  });

  it("steps back on narrow screens so the mountain fits", () => {
    const j = journeyAt(0, DEFAULT_LAYOUT);
    const phone = cameraPoseAt(j, trail, { width: 375, height: 812 });
    expect(phone.distance).toBeGreaterThan(cameraPoseAt(j, trail, VIEW).distance * 1.3);
  });

  it("dissolves completely: only the mountain when wide, only the wall when close", () => {
    expect(dissolveAt(0)).toEqual({ wide: 1, patchRadius: 0, figure: 1 });
    const close = dissolveAt(1);
    expect(close.wide).toBe(0);
    expect(close.figure).toBe(0);
    expect(close.patchRadius).toBeGreaterThan(8);
    // Never a frame with neither.
    for (let t = 0; t <= 1; t += 0.01) expect(dissolveAt(t).wide > 0.5 || dissolveAt(t).patchRadius > 4).toBe(true);
  });
});

describe("climber figure", () => {
  it("has the limbs the shader expects, finite, in both gaits", () => {
    for (let phase = 0; phase < 2; phase += 0.05) {
      for (const pose of [walkPose(phase), climbPose(phase)]) {
        expect(pose).toHaveLength(FIGURE_LIMBS);
        for (const l of pose) expect([...l.from, ...l.to, ...l.radius].every(Number.isFinite)).toBe(true);
      }
    }
  });

  it("repeats every stride, so scrolling back retraces the same steps", () => {
    expect(walkPose(1.25)[5].to[0]).toBeCloseTo(walkPose(0.25)[5].to[0]);
    expect(climbPose(1.25)[7].to[1]).toBeCloseTo(climbPose(0.25)[7].to[1]);
  });
});
