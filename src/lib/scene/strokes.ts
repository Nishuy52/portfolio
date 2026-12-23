/**
 * Pen strokes as geometry. Every ink line in the scene that is not a
 * silhouette (ridge lines, hatching, crack edges, the trail) is a ribbon
 * that the stroke shader (components/scene/materials) expands to a width in
 * screen pixels, so lines stay crisp at any distance and hug the surface
 * they were drawn on. This module only fills typed arrays; it is pure.
 */

import type { Vec3 } from "./math";

export interface StrokeStyle {
  /** Pen width in world units at each point (one number = tapered ends). */
  width: number | readonly number[];
  /**
   * Hatching threshold in 0..1: the stroke appears once the surface is at
   * least this dark, so shading builds up line by line as the light moves.
   * Omit (or negative) for lines that are always drawn.
   */
  rank?: number;
  /** A main line of the drawing, for seeing it from afar: `width` is how wide
   *  it is then, it never gets thicker than a pen line on screen, and it
   *  gives way to the finer lines along it as they become visible. */
  feature?: boolean;
  /** Ink strength 0..1. */
  alpha?: number;
}

export interface StrokeArrays {
  position: Float32Array;
  /** Direction of travel along the stroke (not normalised). */
  direction: Float32Array;
  normal: Float32Array;
  /** side (-1 | 1), width (negative: a `feature`), rank, alpha */
  info: Float32Array;
  index: Uint32Array;
}

export class StrokeBuilder {
  private position: number[] = [];
  private direction: number[] = [];
  private normal: number[] = [];
  private info: number[] = [];
  private index: number[] = [];
  count = 0;

  /** `within`: the pen lifts where this is false. */
  private readonly within?: (p: Vec3) => boolean;

  constructor(within?: (p: Vec3) => boolean) {
    this.within = within;
  }

  /** Add a stroke through `points`; `normal` is the surface it lies on
   *  (used for its shading), one for all points or one per point. */
  add(points: readonly Vec3[], normal: Vec3 | readonly Vec3[], style: StrokeStyle): void {
    const n = points.length;
    if (n < 2) return;
    const perPoint = Array.isArray(normal[0]);
    if (this.within && !points.every(this.within)) {
      for (let from = 0, i = 0; i <= n; i++) {
        if (i < n && this.within(points[i])) continue;
        const cut = <T,>(list: readonly T[]) => list.slice(from, i);
        this.add(cut(points), perPoint ? cut(normal as readonly Vec3[]) : normal, { ...style, width: typeof style.width === "number" ? style.width : cut(style.width) });
        from = i + 1;
      }
      return;
    }
    const base = this.position.length / 3;
    for (let i = 0; i < n; i++) {
      const p = points[i];
      const a = points[Math.max(0, i - 1)];
      const b = points[Math.min(n - 1, i + 1)];
      const nn = (perPoint ? (normal as readonly Vec3[])[i] : normal) as Vec3;
      // A pen stroke: quick swell in, long taper out.
      const t = i / (n - 1);
      const w = typeof style.width === "number" ? style.width * (0.35 + 0.65 * Math.sin(Math.PI * Math.pow(t, 0.7))) : style.width[i];
      for (const side of [-1, 1]) {
        this.position.push(p[0], p[1], p[2]);
        this.direction.push(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        this.normal.push(nn[0], nn[1], nn[2]);
        this.info.push(side, style.feature ? -w : w, style.rank ?? -1, style.alpha ?? 1);
      }
      if (i > 0) {
        const v = base + i * 2;
        this.index.push(v - 2, v - 1, v, v, v - 1, v + 1);
      }
    }
    this.count++;
  }

  build(): StrokeArrays {
    return {
      position: Float32Array.from(this.position),
      direction: Float32Array.from(this.direction),
      normal: Float32Array.from(this.normal),
      info: Float32Array.from(this.info),
      index: Uint32Array.from(this.index),
    };
  }
}
