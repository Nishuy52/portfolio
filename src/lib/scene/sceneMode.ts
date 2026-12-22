/**
 * Which version of the 3D backdrop a device gets (SPEC §9), and the small
 * frame-time monitor that lowers resolution on slow devices. Pure, so the
 * choice is unit-tested; SceneBackdrop gathers the inputs.
 */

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
      /** "lite": coarser terrain, no ink outlines, lower resolution. */
      quality: "full" | "lite";
      /**
       * "smooth": camera follows scroll continuously (damped).
       * "stepped": camera moves only from segment to segment.
       * "static": camera never moves; a frame is drawn only when the light
       * changes (prefers-reduced-motion).
       */
      motion: "smooth" | "stepped" | "static";
      /** Grid resolution of the terrain mesh (quads per side). */
      segments: number;
      /** Quads per side of the finer summit patch (terrain.ts
       *  SUMMIT_PATCH_HALF), where the camera is close; 0 = no patch. */
      patchSegments: number;
      /** Device-pixel-ratio cap; the frame monitor can go lower. */
      maxDpr: number;
    };

export function selectSceneConfig(env: SceneEnvironment, devicePixelRatio = 1): SceneConfig {
  if (!env.webgl) return { kind: "css" };
  const lite = env.coarsePointer || env.smallViewport || env.lowPower;
  const motion = env.reducedMotion ? "static" : lite ? "stepped" : "smooth";
  if (lite) {
    return { kind: "webgl", quality: "lite", motion, segments: 110, patchSegments: 0, maxDpr: Math.min(devicePixelRatio, 1) };
  }
  return { kind: "webgl", quality: "full", motion, segments: 260, patchSegments: 220, maxDpr: Math.min(devicePixelRatio, 1.5) };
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
