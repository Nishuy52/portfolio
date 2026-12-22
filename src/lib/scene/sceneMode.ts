/**
 * Which version of the 3D backdrop a device gets (SPEC §9), and the small
 * frame-time monitor that lowers resolution on slow devices. Pure, so the
 * choice is unit-tested; SceneBackdrop gathers the inputs.
 */

import type { FaceDetail } from "./faceMesh";
import type { InkDetail } from "./mountainInk";

export interface SceneEnvironment {
  /** A WebGL2 context could be created (and has not been lost). */
  webgl: boolean;
  reducedMotion: boolean;
  /** Primary pointer is coarse (touch). */
  coarsePointer: boolean;
  /** Viewport narrower than SMALL_VIEWPORT_PX. */
  smallViewport: boolean;
  /** Few cores or little memory reported by the browser. */
  lowPower: boolean;
}

export const SMALL_VIEWPORT_PX = 768;

export type SceneConfig =
  | { kind: "css" }
  | {
      kind: "webgl";
      /** "lite": coarser terrain, fewer pen strokes, lower resolution. */
      quality: "full" | "lite";
      /**
       * "smooth": camera follows scroll continuously (damped).
       * "stepped": camera moves only from segment to segment.
       * "static": camera never moves from the opening wide view; a frame is
       * drawn only when the light changes (prefers-reduced-motion).
       */
      motion: "smooth" | "stepped" | "static";
      detail: SceneDetail;
      /** Device-pixel-ratio cap; the frame monitor can go lower. */
      maxDpr: number;
    };

/** How finely things are drawn. */
export interface SceneDetail {
  /** Grid spacing of the peak where it matters, world units. */
  terrainStep: number;
  mountain: InkDetail;
  face: FaceDetail;
}

const DETAIL: Record<"full" | "lite", SceneDetail> = {
  full: {
    terrainStep: 1.7,
    mountain: { hatchSpacing: 2.3, ridgeThreshold: 4.6 },
    face: { step: 0.033, hatch: 0.03 },
  },
  lite: {
    terrainStep: 2.8,
    mountain: { hatchSpacing: 4, ridgeThreshold: 3.8 },
    face: { step: 0.06, hatch: 0.055 },
  },
};

export function selectSceneConfig(env: SceneEnvironment, devicePixelRatio = 1): SceneConfig {
  if (!env.webgl) return { kind: "css" };
  const lite = env.coarsePointer || env.smallViewport || env.lowPower;
  const motion = env.reducedMotion ? "static" : lite ? "stepped" : "smooth";
  const quality = lite ? "lite" : "full";
  return { kind: "webgl", quality, motion, detail: DETAIL[quality], maxDpr: Math.min(devicePixelRatio, lite ? 1.25 : 1.5) };
}

/** Lowest resolution the monitor will drop to. */
export const MIN_DPR = 0.75;

/**
 * Frame-time monitor for an on-demand render loop. drei's PerformanceMonitor
 * counts frames per wall-clock window, which reads idle time between
 * on-demand bursts as a low frame rate; this one only averages consecutive
 * frames (gaps longer than `gapMs` start a new run), so it judges the device
 * only while it is actually animating.
 */
export function createFrameMonitor({
  window = 40,
  slowMs = 1000 / 45,
  gapMs = 100,
}: { window?: number; slowMs?: number; gapMs?: number } = {}) {
  let last = -1;
  let sum = 0;
  let count = 0;
  return {
    /** Record a frame at time `now` (ms). Returns true when the last
     *  `window` consecutive frames averaged slower than `slowMs`. */
    frame(now: number): boolean {
      const dt = last < 0 ? Infinity : now - last;
      last = now;
      if (dt > gapMs) {
        sum = 0;
        count = 0;
        return false;
      }
      sum += dt;
      count++;
      if (count < window) return false;
      const slow = sum / count > slowMs;
      sum = 0;
      count = 0;
      return slow;
    },
  };
}

/** Next resolution after the monitor reports a slow run. */
export function lowerDpr(dpr: number): number {
  return Math.max(MIN_DPR, Math.round((dpr - 0.25) * 100) / 100);
}
