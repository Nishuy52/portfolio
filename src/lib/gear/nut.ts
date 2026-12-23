/**
 * Wired nut (stopper): a curved, tapered alloy wedge on a swaged wire loop.
 *
 * FRAME (metres). Centre of the head at the origin, wire hanging down −Y.
 * The two broad main faces are ±X and bear on the crack walls; the narrow
 * side faces are ±Z, so the head's longer horizontal dimension runs into the
 * crack.
 *
 * SHAPE
 * - The gap between the main faces (X) tapers from the top down to the
 *   bottom, where the wire leaves, so a downward pull wedges it into a crack
 *   that narrows downwards. About 10–13° of taper in all.
 * - Both main faces curve the same way (one concave, one convex), so the nut
 *   seats on three points.
 * - The side faces taper the same way, more gently, so it can also be placed
 *   turned 90° in a wider crack.
 * - One loop of cable runs up through the head, over the top and back down;
 *   both strands meet in a swage and leave a clip loop below. The loop lies
 *   in the YZ plane, along the broad dimension.
 *
 * SIZES match the anchor engine's rack; colours are typical, not a maker's.
 */

import { BufferAttribute, BufferGeometry } from "three";
import { clamp, lerp } from "./math";
import { ANODISED } from "./style";
import { catmullRom } from "./tube";
import type { Vec3 } from "./types";

export interface NutSize {
  id: string;
  label: string;
  color: string;
  /** Gap between the main faces at the bottom and top: the widths it seats in. */
  minWidth: number;
  maxWidth: number;
  /** Mean broad dimension (Z). */
  breadth: number;
  height: number;
  wireRadius: number;
  /** Head bottom to swage. */
  strandLength: number;
}

const RAW: readonly [number, number, number, number, number, string][] = [
  // [min, max, breadth, height, wire Ø] in mm
  [6, 8, 11, 11, 1.8, ANODISED.silver],
  [8, 11, 14.5, 14, 2.4, ANODISED.green],
  [11, 14, 18, 17, 2.8, ANODISED.red],
  [14, 18, 22, 20, 3, ANODISED.gold],
  [18, 23, 27, 23, 3.2, ANODISED.blue],
  [23, 30, 33, 27, 3.4, ANODISED.purple],
];

export const NUT_SIZES: readonly NutSize[] = RAW.map(([min, max, breadth, height, wire, color]) => ({
  id: `nut-${min}`,
  label: `${min}-${max} mm`,
  color,
  minWidth: min / 1000,
  maxWidth: max / 1000,
  breadth: breadth / 1000,
  height: height / 1000,
  wireRadius: wire / 2000,
  strandLength: 0.068 + 0.9 * (height / 1000),
}));

export function nutSize(id: string): NutSize {
  const s = NUT_SIZES.find((n) => n.id === id);
  if (!s) throw new Error(`Unknown nut size ${id}`);
  return s;
}

/** Gap between the main faces at height y in the head (−h/2..h/2). */
export function nutWidthAt(size: NutSize, y: number): number {
  return lerp(size.minWidth, size.maxWidth, clamp((y + size.height / 2) / size.height));
}

/**
 * Centre of the head above the point where a crack is `width` wide, once the
 * nut has seated there (the height in the head that is `width` across).
 */
export function nutSeatOffset(size: NutSize, width: number): number {
  const t = (width - size.minWidth) / (size.maxWidth - size.minWidth);
  return size.height / 2 - clamp(t) * size.height;
}

export const SWAGE_LENGTH = 0.014;
export const CLIP_LOOP_LENGTH = 0.042;

/** Key points, nut frame. */
export function nutPoints(size: NutSize) {
  const swageTop = -size.height / 2 - size.strandLength;
  const swageBottom = swageTop - SWAGE_LENGTH;
  return {
    swageTop: [0, swageTop, 0] as Vec3,
    swageBottom: [0, swageBottom, 0] as Vec3,
    /** Bottom of the clip loop, where a carabiner bears. */
    clipPoint: [0, swageBottom - CLIP_LOOP_LENGTH, 0] as Vec3,
  };
}

/** The head: a curved wedge with chamfered corners, flat-shaded. */
export function buildNutHeadGeometry(size: NutSize): BufferGeometry {
  const rows = 8;
  const h = size.height;
  const bow = 0.09 * size.maxWidth;
  const ring = (i: number): Vec3[] => {
    const t = i / rows;
    const y = -h / 2 + t * h;
    const hw = lerp(size.minWidth, size.maxWidth, t) / 2;
    const hd = (size.breadth / 2) * lerp(0.92, 1.08, t);
    // Zero at both ends, so the end widths stay exact.
    const x = bow * (1 - (2 * t - 1) ** 2);
    const c = 0.16 * hw;
    return [
      [x + hw, y, -hd + c],
      [x + hw, y, hd - c],
      [x + hw - c, y, hd],
      [x - hw + c, y, hd],
      [x - hw, y, hd - c],
      [x - hw, y, -hd + c],
      [x - hw + c, y, -hd],
      [x + hw - c, y, -hd],
    ];
  };
  const rings = Array.from({ length: rows + 1 }, (_, i) => ring(i));
  const tris: number[] = [];
  const push = (...ps: Vec3[]) => ps.forEach((p) => tris.push(...p));
  for (let i = 0; i < rows; i++) {
    const a = rings[i], b = rings[i + 1];
    for (let j = 0; j < 8; j++) {
      const k = (j + 1) % 8;
      push(a[j], b[j], a[k], b[j], b[k], a[k]);
    }
  }
  for (const [r, up] of [[rings[0], false], [rings[rows], true]] as const) {
    const c: Vec3 = [0, r[0][1], 0];
    for (let j = 0; j < 8; j++) {
      const k = (j + 1) % 8;
      if (up) push(c, r[k], r[j]);
      else push(c, r[j], r[k]);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(tris), 3));
  geo.computeVertexNormals();
  return geo;
}

/** Wire centrelines: the strands through the head, and the clip loop. Ends sit inside the swage. */
export function nutWirePaths(size: NutSize): { strands: Vec3[]; clipLoop: Vec3[] } {
  const r = size.wireRadius;
  const top = size.height / 2;
  const hz = size.breadth * 0.24;
  const p = nutPoints(size);
  const inTop = p.swageTop[1] - SWAGE_LENGTH * 0.4;
  const side = (s: 1 | -1): Vec3[] => [
    [0, inTop, s * r],
    [0, p.swageTop[1] + 0.004, s * r * 1.05],
    [0, lerp(p.swageTop[1], -top, 0.55), s * lerp(r, hz, 0.62)],
    [0, -top - 0.002, s * hz],
    [0, top * 0.4, s * hz],
    [0, top + r * 0.3, s * hz * 0.94],
  ];
  const strands = catmullRom([...side(-1), [0, top + r * 1.5, 0], ...side(1).reverse()], 64);
  const inBottom = p.swageBottom[1] + SWAGE_LENGTH * 0.4;
  const y = (f: number) => p.swageBottom[1] - CLIP_LOOP_LENGTH * f;
  const w = 0.0095;
  const half = (s: 1 | -1): Vec3[] => [
    [0, inBottom, s * r],
    [0, y(0.03), s * r * 1.1],
    [0, y(0.4), s * w * 0.72],
    [0, y(0.72), s * w],
    [0, y(0.93), s * w * 0.68],
  ];
  const clipLoop = catmullRom([...half(-1), [0, y(1) + r, 0], ...half(1).reverse()], 48);
  return { strands, clipLoop };
}
