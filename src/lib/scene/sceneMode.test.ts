import { describe, expect, it } from "vitest";
import { MIN_DPR, createFrameMonitor, lowerDpr, selectSceneConfig } from "./sceneMode";

const desktop = { webgl: true, reducedMotion: false, coarsePointer: false, smallViewport: false, lowPower: false };

describe("selectSceneConfig", () => {
  it("gives desktops the full scene with a smooth camera and DPR capped at 1.5", () => {
    expect(selectSceneConfig(desktop, "walk", 2)).toMatchObject({ kind: "webgl", quality: "full", motion: "smooth", maxDpr: 1.5 });
    expect(selectSceneConfig(desktop, "walk", 1)).toMatchObject({ maxDpr: 1 });
  });

  it("falls back to the CSS backdrop without WebGL, whatever else is true", () => {
    expect(selectSceneConfig({ ...desktop, webgl: false }, "walk")).toEqual({ kind: "css" });
    expect(selectSceneConfig({ ...desktop, webgl: false, reducedMotion: true, coarsePointer: true }, "wide")).toEqual({ kind: "css" });
  });

  it("gives touch, narrow and low-power devices the lite scene with a stepped camera", () => {
    for (const k of ["coarsePointer", "smallViewport", "lowPower"] as const) {
      const c = selectSceneConfig({ ...desktop, [k]: true }, "steps", 3);
      expect(c, k).toMatchObject({ kind: "webgl", quality: "lite", motion: "stepped", maxDpr: 1.25 });
      // Lite stays light: coarser meshes and fewer strokes.
      const full = selectSceneConfig(desktop, "walk");
      if (c.kind === "webgl" && full.kind === "webgl") {
        expect(c.detail.terrainStep).toBeGreaterThan(full.detail.terrainStep * 1.5);
        expect(c.detail.mountain.hatchSpacing).toBeGreaterThan(full.detail.mountain.hatchSpacing * 1.5);
        expect(c.detail.face.step).toBeGreaterThan(full.detail.face.step * 1.5);
      }
    }
  });

  it("never moves the camera under reduced motion, on any device: the wide view stands, steps are cuts", () => {
    expect(selectSceneConfig({ ...desktop, reducedMotion: true }, "wide")).toMatchObject({ motion: "static", quality: "full" });
    expect(selectSceneConfig({ ...desktop, reducedMotion: true, coarsePointer: true }, "wide")).toMatchObject({ motion: "static", quality: "lite" });
    expect(selectSceneConfig({ ...desktop, reducedMotion: true }, "steps")).toMatchObject({ motion: "cut" });
  });
});

describe("frame monitor", () => {
  const run = (m: ReturnType<typeof createFrameMonitor>, start: number, n: number, dt: number) => {
    let slow = false;
    for (let i = 0; i < n; i++) slow = m.frame(start + i * dt) || slow;
    return slow;
  };

  it("reports a run of slow consecutive frames", () => {
    expect(run(createFrameMonitor({ window: 20 }), 0, 30, 40)).toBe(true);
  });

  it("does not report fast frames", () => {
    expect(run(createFrameMonitor({ window: 20 }), 0, 100, 16.7)).toBe(false);
  });

  it("ignores idle gaps between on-demand bursts", () => {
    const m = createFrameMonitor({ window: 20 });
    let slow = false;
    // Bursts of 5 fast frames separated by 2s of idle: never a slow run.
    for (let b = 0; b < 20; b++) slow = run(m, b * 2000, 5, 16.7) || slow;
    expect(slow).toBe(false);
  });

  it("steps resolution down to a floor", () => {
    expect(lowerDpr(1.5)).toBe(1.25);
    let d = 1.5;
    for (let i = 0; i < 10; i++) d = lowerDpr(d);
    expect(d).toBe(MIN_DPR);
  });
});
