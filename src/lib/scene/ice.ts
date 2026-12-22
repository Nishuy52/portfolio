/**
 * The shape of steep water ice (P5, and the smears on P4), in face metres.
 * Water runs down it, so nearly everything is vertical: columns of uneven
 * width that merge and split, on broad bulges, with a few curtain edges
 * where the ice overhangs itself. Large areas are left plain.
 */

import { clamp01, lerp, smoothstep } from "./math";
import { fbm, hash01, makeNoise2D } from "./noise";

/** An overhanging edge: open-ended, wandering, fading out at both ends. */
export interface IceCurtain {
  id: number;
  u: number;
  v: number;
  /** Reach to each side of `u`, metres. */
  half: number;
  slope: number;
  /** How far the edge stands out, metres. */
  drop: number;
  /** How far up the ice it swells from. */
  height: number;
  icicles: readonly Icicle[];
}
export interface Icicle {
  u: number;
  length: number;
  radius: number;
}

export interface Ice {
  /** Height over the smooth ice surface, metres. */
  reliefAt(u: number, v: number): number;
  /** 0 = busy (columns, edges, cauliflower), 1 = plain solid ice. */
  quietAt(u: number, v: number): number;
  /** Signed groove fields: a column boundary runs wherever one is 0. */
  grooveAt(scale: 0 | 1, u: number, v: number): number;
  /** Cauliflowered (bubbly) ice, 0..1. */
  cauliflowerAt(u: number, v: number): number;
  /** u at height v of the stream line with label s. */
  streamAt(s: number, v: number): number;
  curtainsBetween(from: number, to: number): IceCurtain[];
  /** The edge's height at u, and how strong it is there (0 = ended). */
  edgeAt(c: IceCurtain, u: number): { v: number; strength: number };
}

const CELL_U = 1.55;
const CELL_V = 1.45;

export function createIce(seed: number): Ice {
  const nWarp = makeNoise2D(seed);
  const nColumn = makeNoise2D(seed + 1);
  const nQuiet = makeNoise2D(seed + 2);
  const nEdge = makeNoise2D(seed + 3);
  const nBubble = makeNoise2D(seed + 4);

  // Streams wander sideways slowly, so columns lean together and part.
  const warp = (u: number, v: number) => 0.34 * nWarp(u * 0.5, v * 0.24) + 0.06 * nWarp(u * 1.7 + 9, v * 0.6);
  const streamAt = (s: number, v: number) => {
    let u = s;
    for (let i = 0; i < 6; i++) u = s - warp(u, v);
    return u;
  };

  const quietAt = (u: number, v: number) => smoothstep(0.02, 0.36, fbm(nQuiet, u * 0.62 + 2.3, v * 0.42, 2));
  const grooveAt = (scale: 0 | 1, u: number, v: number) => {
    const s = u + warp(u, v);
    return scale === 0 ? nColumn(s * 1.15, v * 0.11) : nColumn(s * 3.3 + 40, v * 0.2);
  };
  const cauliflowerAt = (u: number, v: number) => smoothstep(0.3, 0.46, nBubble(u * 0.85 + 3, v * 0.75)) * (1 - quietAt(u, v));

  const cache = new Map<number, IceCurtain | null>();
  const curtain = (i: number, j: number): IceCurtain | null => {
    const key = (i + 512) * 4096 + (j + 512);
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const r = (k: number) => hash01(i, j, seed + 50 + k);
    let made: IceCurtain | null = null;
    if (r(0) < 0.62) {
      const big = r(1) ** 2;
      const u = (i + 0.15 + 0.7 * r(2)) * CELL_U;
      const half = 0.16 + 0.75 * big;
      const icicles: Icicle[] = [];
      if (r(3) < 0.42) {
        // One loose cluster, somewhere along the edge; mostly short ones.
        const n = 2 + Math.floor(5 * r(4));
        let at = u + (r(5) - 0.65) * half * 0.8;
        for (let k = 0; k < n; k++) {
          const q = (m: number) => hash01(i * 31 + k, j, seed + 80 + m);
          const length = 0.05 + 0.34 * q(0) ** 2.6;
          icicles.push({ u: at, length, radius: 0.008 + 0.045 * length + 0.006 * q(1) });
          at += 0.025 + 0.085 * q(2) ** 1.6;
        }
      }
      made = {
        id: (i + 64) * 977 + (j + 64) * 7703,
        u,
        v: (j + 0.1 + 0.8 * r(6)) * CELL_V,
        half,
        slope: 0.75 * (r(7) - 0.5),
        drop: 0.035 + 0.12 * big + 0.03 * r(8),
        height: 0.4 + 0.9 * r(9),
        icicles,
      };
    }
    cache.set(key, made);
    return made;
  };
  const edgeAt = (c: IceCurtain, u: number) => {
    const x = (u - c.u) / c.half;
    const v = c.v + c.slope * (u - c.u) + 0.15 * nEdge(u * 1.5, c.id * 0.37) + 0.045 * nEdge(u * 5.2, c.id * 0.61 + 5);
    // One end dies away sooner than the other.
    const strength = smoothstep(-1, -0.45, x) * smoothstep(1, c.slope > 0 ? 0.1 : 0.7, x);
    return { v, strength };
  };

  const reliefAt = (u: number, v: number) => {
    const busy = 1 - 0.8 * quietAt(u, v);
    // |noise| is round on top and sharp in the groove, like ice columns.
    const columns = 0.17 * Math.min(0.55, Math.abs(grooveAt(0, u, v))) + 0.06 * Math.min(0.5, Math.abs(grooveAt(1, u, v)));
    const bulge = 0.17 * nWarp(u * 0.6 + 20, v * 0.52) + 0.06 * nWarp(u * 1.3 + 50, v * 1.1);
    let hang = 0;
    const [ci, cj] = [Math.floor(u / CELL_U), Math.floor(v / CELL_V)];
    for (let j = cj - 1; j <= cj + 1; j++) {
      for (let i = ci - 1; i <= ci + 1; i++) {
        const c = curtain(i, j);
        if (!c || Math.abs(u - c.u) >= c.half) continue;
        const e = edgeAt(c, u);
        const t = (v - e.v) / c.height;
        if (t <= 0 || t >= 1) continue;
        hang = Math.max(hang, c.drop * e.strength * Math.sqrt(clamp01(t * 14)) * (1 - t) ** 1.7);
      }
    }
    const cauliflower = cauliflowerAt(u, v);
    const bubbles = cauliflower > 0 ? 0.045 * cauliflower * Math.abs(nBubble(u * 7.5, v * 8.5)) : 0;
    return columns * busy + bulge + hang + bubbles;
  };

  const curtainsBetween = (from: number, to: number) => {
    const out: IceCurtain[] = [];
    for (let j = Math.floor(from / CELL_V) - 1; j <= Math.ceil(to / CELL_V); j++) {
      for (let i = -4; i <= 3; i++) {
        const c = curtain(i, j);
        if (c && c.v >= from && c.v < to) out.push(c);
      }
    }
    return out;
  };

  return { reliefAt, quietAt, grooveAt, cauliflowerAt, streamAt, curtainsBetween, edgeAt };
}

/** Radius of an icicle at fraction t from its root. */
export const icicleRadius = (i: Icicle, t: number) => i.radius * lerp(1, 0.06, t ** 0.8);
