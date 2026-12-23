/** Loose stones and boulders: irregular shapes for addSolid, and the pen work
 *  on any free-standing rock. */

import { type Vec3, clamp, lerp, normalize3 } from "./math";
import { hash01 } from "./noise";
import { facetNormal } from "./solids";
import type { StrokeBuilder } from "./strokes";

const SEED = 9393;

export interface Stone {
  /** Bottom to top, each anticlockwise from above. */
  rings: Vec3[][];
  tip: Vec3;
}

/** A boulder sitting at `at`: `size` across, up and along z. Angular, no two
 *  alike: slabs, wedges and blocks, tipped over or bedded. */
export function boulder(at: Vec3, size: Vec3, seed: number): Stone {
  const r = (k: number) => hash01(seed, k, SEED);
  const n = 5 + Math.floor(3.4 * r(1));
  const corners = Array.from({ length: n }, (_, k) => {
    const a = ((k + 0.5 + 0.95 * (r(10 + k) - 0.5)) / n) * Math.PI * 2;
    const round = (v: number) => Math.sign(v) * Math.abs(v) ** 0.8;
    const far = 0.72 + 0.5 * r(30 + k);
    return [round(Math.cos(a)) * far, -round(Math.sin(a)) * far] as const;
  });
  const [lx, lz] = [0.9 * (r(2) - 0.5), 0.6 * (r(3) - 0.5)];
  const slope = [1.5 * (r(4) - 0.5), r(5) - 0.5];
  const ring = (t: number): Vec3[] =>
    corners.map(([cx, cz], k) => {
      const girth = 0.5 * (1.05 - 0.1 * t - (0.05 + 0.4 * r(7)) * t ** 4 - 0.2 * r(50 + k + Math.round(t * 4) * 11) * t);
      const [x, z] = [cx * girth * size[0], cz * girth * size[2]];
      return [at[0] + x + lx * size[1] * t, at[1] + size[1] * t * (1 + slope[0] * (x / size[0]) * 2 * t + slope[1] * (z / size[2]) * 2 * t), at[2] + z + lz * size[1] * t];
    });
  const rings = [0, 0.3, 0.6, 0.85, 1].map(ring);
  const top = rings[rings.length - 1];
  const mid = [0, 1, 2].map((c) => top.reduce((sum, p) => sum + p[c], 0) / n) as Vec3;
  return { rings, tip: [mid[0], mid[1] + 0.04 * size[1], mid[2]] };
}

/** Corners, rim and shading strokes on a stone, on the sides that can be
 *  seen from +z. `dist` makes the pen broader for stones further off. */
export function inkSolid(b: StrokeBuilder, rings: readonly Vec3[][], id: string, dist = 1): void {
  const n = rings[0].length;
  const seed = [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);
  const top = rings[rings.length - 1];
  const w = (v: number) => v * Math.min(4, dist);
  for (let k = 0; k < n; k++) {
    const [p, q] = [rings[1][k], rings[1][(k + 1) % n]];
    const r = rings[1][(k + n - 1) % n];
    const outward = facetNormal(p, q, rings[2][(k + 1) % n]);
    const before = facetNormal(r, p, rings[2][k]);
    // Two parts of one plane have no edge between them.
    const plane = outward[0] * before[0] + outward[1] * before[1] + outward[2] * before[2] > 0.985;
    if (!plane && (outward[2] + before[2] > 0.1 || Math.abs(outward[0] - before[0]) > 1)) {
      b.add(rings.slice(1).map((ring) => ring[k]).reverse(), normalize3([outward[0] + before[0], 0.1, outward[2] + before[2]]), { width: w(0.0065), alpha: 0.9 });
    }
    b.add([top[k], [lerp(top[k][0], top[(k + 1) % n][0], 0.5), top[k][1], lerp(top[k][2], top[(k + 1) % n][2], 0.5)], top[(k + 1) % n]], [0, 0.8, 0.6], { width: w(0.0068), alpha: 0.95 });
    if (outward[2] < 0.05 && Math.abs(outward[0]) < 0.5) continue;
    const size = Math.hypot(q[0] - p[0], q[2] - p[2]);
    const tall = top[k][1] - rings[0][k][1];
    const lines = Math.min(46, Math.round(tall / (0.03 * dist)));
    // Each face has a slant of its own, and is hatched in loose bunches.
    const slant = 0.55 + 0.75 * hash01(seed + k, 201, SEED);
    for (let i = 0; i < lines; i++) {
      const bunch = Math.floor(i / 5 + hash01(seed + k, 202, SEED));
      if (lines > 8 && hash01(seed + k, 210 + bunch, SEED) < 0.45) continue;
      const h = hash01(seed + k, i, SEED);
      const at = (t: number, across: number): Vec3 => {
        const f = clamp(t, 0, 1) * (rings.length - 1);
        const j = Math.min(rings.length - 2, Math.floor(f));
        const edge = (ring: Vec3[]) => [0, 1, 2].map((c) => lerp(ring[k][c], ring[(k + 1) % n][c], across)) as Vec3;
        const [e0, e1] = [edge(rings[j]), edge(rings[j + 1])];
        return [0, 1, 2].map((c) => lerp(e0[c], e1[c], f - j)) as Vec3;
      };
      const t = 0.12 + (0.85 * (i + h)) / lines;
      // Short on a big face: the pen works from the wrist.
      const reach = (0.35 + 0.6 * hash01(seed + k, i + 60, SEED)) * Math.min(1, (0.42 * Math.max(1, dist)) / size);
      const fall = Math.min(0.3, (size / tall) * slant);
      const start = 0.04 + (size > 0.45 ? (0.9 - 0.9 * reach) * hash01(seed + k, i + 120, SEED) ** 2 : 0);
      b.add([at(t, start), at(t - fall * reach * 0.5, start + reach * 0.45), at(t - fall * reach, start + reach * 0.9)], outward, { width: w(0.004), rank: 1.05 * h - 0.12, alpha: 0.9 });
    }
  }
}

/** Pen work for big flat faces seen from close by: strokes in loose bunches,
 *  each face with a slant of its own, and a crack or two that wanders down
 *  it. The edges are heavier than anything on the faces. `busy`: how much of
 *  it there is. */
export function inkFacets(b: StrokeBuilder, rings: readonly Vec3[][], id: string, busy = 1): void {
  const n = rings[0].length;
  const seed = [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 11);
  const mix = (p: Vec3, q: Vec3, t: number) => p.map((v, c) => lerp(v, q[c], t)) as Vec3;
  const levels = rings.length - 1;
  for (let k = 0; k < n; k++) {
    const q = (k + 1) % n;
    const side = rings.map((r) => Math.hypot(r[q][0] - r[k][0], r[q][2] - r[k][2]));
    const size = Math.max(...side);
    const mid = Math.floor(levels / 2);
    const out = facetNormal(rings[mid][k], rings[mid][q], rings[mid + 1][q]);
    const before = facetNormal(rings[mid][(k + n - 1) % n], rings[mid][k], rings[mid + 1][k]);
    if (out[0] * before[0] + out[1] * before[1] + out[2] * before[2] < 0.985) {
      const edge = rings.map((r) => r[k]).reverse();
      b.add(edge, normalize3([out[0] + before[0], 0.1, out[2] + before[2]]), { width: edge.map((_, i) => 0.005 + 0.006 * hash01(seed + k, i, SEED)), alpha: 0.95 });
    }
    b.add([rings[levels][k], mix(rings[levels][k], rings[levels][q], 0.5), rings[levels][q]], [0, 0.8, 0.6], { width: [0.006, 0.01, 0.005], alpha: 0.95 });
    if (size < 0.06) continue;
    // Heights along the face, metres, to space the pen evenly.
    const heights = rings.map((r) => (r[k][1] + r[q][1]) / 2);
    const [low, high] = [heights[0], heights[levels]];
    const at = (x: number, y: number): Vec3 | null => {
      const j = Math.min(levels - 1, Math.max(0, heights.findIndex((h) => h > y) - 1));
      const across = x / side[j];
      if (y < low || y > high || across < 0.02 || across > 0.98) return null;
      const t = clamp((y - heights[j]) / Math.max(1e-6, heights[j + 1] - heights[j]), 0, 1);
      const p = mix(mix(rings[j][k], rings[j][q], across), mix(rings[j + 1][k], rings[j + 1][q], across), t);
      return p.map((v, c) => v + out[c] * 0.004) as Vec3;
    };
    const draw = (pts: (Vec3 | null)[], width: number | ((i: number) => number), rank?: number) => {
      const run = pts.filter((p): p is Vec3 => p !== null);
      if (run.length > 1) b.add(run, out, { width: typeof width === "number" ? width : run.map((_, i) => width(i)), rank, alpha: 0.9 });
    };
    const slant = 1.25 + 0.7 * (hash01(seed, k + 3, SEED) - 0.5);
    const bunches = Math.min(190, Math.round(busy * 46 * size * (high - low) + 2));
    for (let i = 0; i < bunches; i++) {
      const r = (m: number) => hash01(seed + 57 * k, i * 40 + m, SEED);
      const [x0, y0] = [size * r(1), lerp(low, high, r(2))];
      const angle = slant + 0.35 * (r(3) - 0.5);
      const [dx, dy] = [Math.cos(angle), -Math.sin(angle)];
      const lines = 2 + Math.floor(7 * r(4) ** 1.5);
      const long = 0.06 + 0.32 * r(5) ** 2;
      const gap = 0.012 + 0.02 * r(6);
      for (let m = 0; m < lines; m++) {
        const reach = long * (0.45 + 0.8 * r(10 + m));
        const [x, y] = [x0 + m * gap * -dy + 0.02 * (r(20 + m) - 0.5), y0 + m * gap * dx + 0.05 * (r(30 + m) - 0.5)];
        draw([0, 0.5, 1].map((t) => at(x + dx * reach * t, y + dy * reach * t)), 0.0026 + 0.003 * r(7), 1.1 * r(8) - 0.5);
      }
    }
    // Cracks: from an edge or the top, down and across.
    for (let c = 0; c < (size > 0.22 ? 2 : 0); c++) {
      const r = (m: number) => hash01(seed + 91 * k + c, m + 300, SEED);
      let [x, y] = [size * (0.2 + 0.6 * r(1)), lerp(lerp(low, high, 0.55), high, r(2))];
      const drift = (r(3) - 0.5) * 0.9;
      const pts: (Vec3 | null)[] = [];
      const steps = 9 + Math.floor(8 * r(4));
      for (let m = 0; m < steps; m++) {
        pts.push(at(x, y));
        // A kink sideways now and then, where it meets a joint.
        const step = 0.05 + 0.07 * r(10 + m);
        const turn = drift + 0.9 * (r(30 + m) - 0.5) + (r(50 + m) > 0.84 ? 1.2 * Math.sign(r(70 + m) - 0.5) : 0);
        [x, y] = [x + Math.sin(turn) * step, y - Math.cos(turn) * step];
        if (m === 4 && r(5) > 0.4) draw([at(x, y), at(x + 0.05, y - 0.06), at(x + 0.07, y - 0.15)], 0.003);
      }
      draw(pts, (i) => (0.0035 + 0.005 * r(90 + i)) * Math.min(1, (steps - i) / 4));
    }
  }
}
