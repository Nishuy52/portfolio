/** What the Munter's simulation and its playback share: the rope, and how key frames are packed. */

import type { Vec3 } from "./types";

/** 9.5 mm single rope. */
export const BELAY_ROPE_RADIUS = 0.00475;

/** Metres along the rope from its brake end. */
export const MUNTER_ROPE = {
  spacing: 0.0034,
  /** First hung over the bar here. */
  top: 0.28,
  /** Taken here for the loop. */
  grab: 0.3808,
  /** Drawn through to roll the hitch over. */
  flip: 0.128,
} as const;

export const FRAME_POINTS = 84;
export type SimPhase = "clip" | "grab" | "loop" | "turn" | "clipLoop" | "dress" | "flip" | "flipBack" | "ready";
const PHASES: readonly SimPhase[] = ["clip", "grab", "loop", "turn", "clipLoop", "dress", "flip", "flipBack", "ready"];

export interface PackedFrame {
  phase: SimPhase;
  /** Where along the rope the first and last points are. */
  from: number;
  to: number;
  /** Closer together in the hitch than down the hanging ends. */
  rope: Vec3[];
}

const WIDTH = 3 + FRAME_POINTS * 3;
/** Positions to a hundredth of a millimetre, lengths to a twentieth, 16 bits each. */
const PLACE = 1e5, ALONG = 2e4;

export function encodeFrames(frames: readonly PackedFrame[]): string {
  const data = new Int16Array(frames.length * WIDTH);
  frames.forEach((f, k) => data.set([PHASES.indexOf(f.phase), f.from * ALONG, f.to * ALONG, ...f.rope.flat().map((v) => v * PLACE)].map(Math.round), k * WIDTH));
  return btoa(Array.from(new Uint8Array(data.buffer), (b) => String.fromCharCode(b)).join(""));
}

export function decodeFrames(text: string): PackedFrame[] {
  const data = new Int16Array(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer);
  return Array.from({ length: data.length / WIDTH }, (_, k) => {
    const d = data.subarray(k * WIDTH, (k + 1) * WIDTH);
    return {
      phase: PHASES[d[0]],
      from: d[1] / ALONG,
      to: d[2] / ALONG,
      rope: Array.from({ length: FRAME_POINTS }, (_, i): Vec3 => [d[3 + i * 3] / PLACE, d[4 + i * 3] / PLACE, d[5 + i * 3] / PLACE]),
    };
  });
}
