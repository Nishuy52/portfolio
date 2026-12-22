/**
 * What to do when the backdrop's WebGL context is lost (SPEC §9).
 *
 * Two kinds of loss reach the canvas's `webglcontextlost` listener:
 * - our own: unmounting the Canvas (e.g. a quality or motion mode change
 *   remounts it) makes R3F call `gl.forceContextLoss()` after the React
 *   cleanups have run. That is not a failure and must not drop the page to
 *   the CSS backdrop.
 * - a genuine one (GPU reset, driver update, too many contexts): the
 *   browser may hand the context back with `webglcontextrestored`. We wait
 *   for that once; a second loss, or no restore in time, falls back.
 *
 * Pure, so the classification is unit-tested; MountainScene wires it to the
 * canvas events and a timer.
 */

/** How long to wait for `webglcontextrestored` before giving up. */
export const RESTORE_TIMEOUT_MS = 3000;

export type LossAction =
  /** Our own teardown (or already handled): do nothing. */
  | "ignore"
  /** Genuine loss: keep the canvas, wait for a restore (with a timeout). */
  | "await-restore"
  /** Give up: show the CSS backdrop for the rest of the session. */
  | "fallback";

export function createContextLossTracker({ maxRestores = 1 }: { maxRestores?: number } = {}) {
  let disposed = false;
  let waiting = false;
  let restores = 0;
  let failed = false;
  return {
    /** The scene is being unmounted: every later loss is our own. */
    dispose(): void {
      disposed = true;
    },
    /** A `webglcontextlost` event arrived. */
    lost(): LossAction {
      if (disposed || failed) return "ignore";
      if (restores < maxRestores) {
        waiting = true;
        return "await-restore";
      }
      failed = true;
      return "fallback";
    },
    /** A `webglcontextrestored` event arrived. True: redraw and carry on. */
    restored(): boolean {
      if (disposed || failed || !waiting) return false;
      waiting = false;
      restores++;
      return true;
    },
    /** The restore timeout expired. */
    timedOut(): LossAction {
      if (disposed || failed || !waiting) return "ignore";
      waiting = false;
      failed = true;
      return "fallback";
    },
  };
}
