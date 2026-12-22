/**
 * The pen work on the wide mountain, as strokes (strokes.ts): bold ridge
 * lines traced from the ridge network, hatching down the fall line on rock
 * and shaded faces, and crevasses on the glacier shelf. Computed once from
 * the survey; how much of the hatching shows depends on the light and is
 * decided in the shader. Deterministic.
 */

import { addBlockInk } from "./blockInk";
import { type Vec3, clamp01, lerp, smoothstep } from "./math";
import { hash01 } from "./noise";
import { type StrokeArrays, StrokeBuilder } from "./strokes";
import type { Survey } from "./survey";
import { PEAK_HEIGHT, SHELF } from "./terrain";

const SEED = 9001;

/** Bilinear lookups into a survey. */
function surveySampler(s: Survey) {
  const cell = (axis: Float32Array, v: number): [number, number] => {
    let lo = 0;
    let hi = axis.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (axis[mid] <= v) lo = mid;
      else hi = mid;
    }
    return [lo, clamp01((v - axis[lo]) / (axis[hi] - axis[lo]))];
  };
  const bilinear = (field: Float32Array, x: number, z: number, stride = 1, offset = 0): number => {
    const [k, fx] = cell(s.xs, x);
    const [j, fz] = cell(s.zs, z);
    const i = j * s.nx + k;
    const v = (q: number) => field[q * stride + offset];
    return lerp(lerp(v(i), v(i + 1), fx), lerp(v(i + s.nx), v(i + s.nx + 1), fx), fz);
  };
  return {
    height: (x: number, z: number) => bilinear(s.height, x, z),
    snow: (x: number, z: number) => bilinear(s.snow, x, z),
    ice: (x: number, z: number) => bilinear(s.ice, x, z),
    normal: (x: number, z: number): Vec3 => [
      bilinear(s.normal, x, z, 3, 0),
      bilinear(s.normal, x, z, 3, 1),
      bilinear(s.normal, x, z, 3, 2),
    ],
  };
}

/** Rough direction from the south face towards the wide camera. */
const TO_EYE: Vec3 = [-0.1, 0.05, 1];

/** Lines float this far above the mesh so facets do not cut them. */
const LIFT = 0.18;

function facing(n: Vec3): number {
  return n[0] * TO_EYE[0] + n[1] * TO_EYE[1] + n[2] * TO_EYE[2];
}

/** Moving-average smoothing that keeps the ends in place. */
function smoothLine(line: Vec3[], rounds: number): Vec3[] {
  let p = line;
  for (let r = 0; r < rounds; r++) {
    p = p.map((v, i) =>
      i === 0 || i === p.length - 1
        ? v
        : [0, 1, 2].map((c) => (p[i - 1][c] + 2 * v[c] + p[i + 1][c]) / 4) as Vec3,
    );
  }
  return p;
}

/** Ridge lines: follow the ridge network uphill from where each rib starts. */
function addRidges(b: StrokeBuilder, s: Survey, threshold: number): void {
  const at = surveySampler(s);
  const isRidge = (i: number) => i >= 0 && s.ridge[i] >= threshold;
  const inView = (i: number) => {
    const z = s.zs[Math.floor(i / s.nx)];
    const x = s.xs[i % s.nx];
    return z > -45 && z < 225 && Math.abs(x) < 185;
  };
  const fed = new Uint8Array(s.uphill.length);
  for (let i = 0; i < s.uphill.length; i++) if (isRidge(i) && s.uphill[i] >= 0) fed[s.uphill[i]] = 1;
  const heads: number[] = [];
  for (let i = 0; i < s.uphill.length; i++) if (isRidge(i) && !fed[i] && inView(i)) heads.push(i);
  // Lowest first, so the long arêtes are drawn whole and ribs join them.
  heads.sort((p, q) => s.height[p] - s.height[q]);

  const drawn = new Uint8Array(s.uphill.length);
  for (const head of heads) {
    const path: number[] = [];
    let i = head;
    while (i >= 0 && inView(i)) {
      path.push(i);
      if (drawn[i]) break;
      drawn[i] = 1;
      i = s.uphill[i];
    }
    if (path.length < 5) continue;
    const line = smoothLine(
      path.map((q) => [s.xs[q % s.nx], 0, s.zs[Math.floor(q / s.nx)]] as Vec3),
      4,
    ).map(([x, , z]) => [x, at.height(x, z) + LIFT, z] as Vec3);
    const normals = line.map(([x, , z]) => at.normal(x, z));
    // Heavier the more of the mountain hangs off the ridge; the pen lifts
    // and presses along the way.
    const widths = path.map((q, k) => {
      const weight = clamp01((s.ridge[q] - threshold) / 5);
      // Only a real edge gets a heavy line; broad shoulders fade out.
      const [c, d] = [s.height[q], 2 * s.nx];
      const crest = c - ((s.height[q - 2] ?? c) + (s.height[q + 2] ?? c) + (s.height[q - d] ?? c) + (s.height[q + d] ?? c)) / 4;
      const sharp = smoothstep(0.05, 1.1, crest);
      const press = 0.75 + 0.5 * hash01(head, k >> 2, SEED);
      const ends = Math.min(1, k / 3, (path.length - 1 - k) / 2 + 0.4);
      return (0.08 + 0.36 * weight) * sharp * press * ends;
    });
    b.add(line, normals, { width: widths, alpha: 0.95 });
  }
}

/** Walk from (x, z) down the fall line, turned by `skew` radians. */
function fallLine(at: ReturnType<typeof surveySampler>, x: number, z: number, step: number, n: number, skew: number): Vec3[] {
  const pts: Vec3[] = [[x, at.height(x, z) + LIFT, z]];
  const [c, sn] = [Math.cos(skew), Math.sin(skew)];
  let [px, pz] = [0, 0];
  for (let i = 0; i < n; i++) {
    const g = at.normal(x, z);
    const l = Math.hypot(g[0], g[2]) || 1;
    // Horizontal advance shrinks on steep ground so strokes keep one length.
    const d = (step * g[1] + step * 0.12) / l;
    const [dx, dz] = [(g[0] * c - g[2] * sn) * d, (g[0] * sn + g[2] * c) * d];
    // Stop at the bottom of a hollow instead of zigzagging across it.
    if (dx * px + dz * pz < 0) break;
    [px, pz] = [dx, dz];
    x += dx;
    z += dz;
    pts.push([x, at.height(x, z) + LIFT, z]);
  }
  return pts;
}

function addHatching(b: StrokeBuilder, s: Survey, spacing: number): void {
  const at = surveySampler(s);
  let id = 0;
  for (let z = -30; z < 225; z += spacing) {
    for (let x = -178; x < 178; x += spacing) {
      id++;
      const px = x + (hash01(id, 1, SEED) - 0.5) * spacing;
      const pz = z + (hash01(id, 2, SEED) - 0.5) * spacing;
      const n = at.normal(px, pz);
      if (facing(n) < 0.02) continue;
      const alt = at.height(px, pz) / PEAK_HEIGHT;
      if (alt < 0.015) continue;
      const snow = at.snow(px, pz);
      if (snow < 0 && at.ice(px, pz) > 0.3) continue;
      const steep = Math.hypot(n[0], n[2]) / n[1];
      const r = hash01(id, 3, SEED);
      const rock = snow < 0;
      if (rock) {
        // Steep ground covers more paper per unit of plan: draw more there.
        const copies = steep > 1.6 ? 4 : steep > 1 ? 3 : 2;
        for (let c = 0; c < copies; c++) {
          const q = hash01(id, 10 + c, SEED);
          const long = 0.7 + 1.3 * hash01(id, 20 + c, SEED);
          const [sx, sz] = [px + spacing * (hash01(id, 30 + c, SEED) - 0.5), pz + spacing * (hash01(id, 40 + c, SEED) - 0.5)];
          const pts = fallLine(at, sx, sz, long, 3, (q - 0.5) * 0.5 + 0.18);
          // Some strokes always show: rock has texture even in the sun.
          b.add(pts, n, { width: 0.09 + 0.12 * q, rank: hash01(id, 50 + c, SEED) * 1.15 - 0.3, alpha: 0.9 });
        }
        // Now and then a ledge: a short crooked line across the fall line.
        if (r < 0.3) {
          const l = Math.hypot(n[0], n[2]) || 1;
          const [ax, az] = [-n[2] / l, n[0] / l];
          const len = 0.8 + 2.2 * hash01(id, 60, SEED);
          const pts = [0, 1, 2, 3].map((k) => {
            const t = (k / 3) * len;
            const kink = 0.5 * (hash01(id, 61 + k, SEED) - 0.5);
            const [lx, lz] = [px + ax * t + (n[0] / l) * kink, pz + az * t + (n[2] / l) * kink];
            return [lx, at.height(lx, lz) + LIFT, lz] as Vec3;
          });
          if (Math.abs(pts[3][1] - pts[0][1]) < len) b.add(pts, n, { width: 0.16 * (0.6 + r * 2), alpha: 0.85 });
        }
      } else if (steep > 0.32) {
        // Snow stays paper-white; only its shaded slopes get sparse, long,
        // fine lines.
        if (hash01(id, 8, SEED) > 0.5) continue;
        const pts = fallLine(at, px, pz, 2.6 + 2.4 * hash01(id, 9, SEED), 4, 0);
        if (pts.some((p) => at.snow(p[0], p[2]) < 0)) continue;
        b.add(pts, n, { width: 0.09, rank: 0.42 + 0.55 * r, alpha: 0.6 });
      }
    }
  }
}

/** The ice face: long flow lines running together down the fall line, a few
 *  strokes over its bulges, and bare ice between. */
function addIceFace(b: StrokeBuilder, s: Survey): void {
  const at = surveySampler(s);
  const isIce = (p: Vec3) => at.ice(p[0], p[2]) > 0.45 && at.snow(p[0], p[2]) < 0;
  for (let i = 0; i < 420; i++) {
    const [x, z] = [20 + 32 * hash01(i, 71, SEED), 24 + 15 * hash01(i, 72, SEED)];
    // In families: lines crowd into some grooves and leave the rest plain.
    if (Math.sin(x * 1.15) + 0.5 * Math.sin(x * 2.9 + 1) < 0) continue;
    const pts = fallLine(at, x, z, 1.1, 3 + Math.floor(9 * hash01(i, 73, SEED)), 0).filter(isIce);
    if (pts.length < 3) continue;
    b.add(pts, at.normal(x, z), { width: 0.08 + 0.2 * hash01(i, 74, SEED) ** 2, alpha: 0.8 });
  }
  for (let i = 0; i < 46; i++) {
    const [x, z] = [24 + 24 * hash01(i, 81, SEED), 25 + 13 * hash01(i, 82, SEED)];
    const len = 1.2 + 3.2 * hash01(i, 83, SEED) ** 2;
    const pts = [0, 1, 2, 3, 4].map((k): Vec3 => {
      const t = k / 4 - 0.5;
      const [px, pz] = [x + len * t, z + 0.55 * t * t * len + 0.3 * t];
      return [px, at.height(px, pz) + LIFT, pz];
    });
    if (pts.every(isIce)) b.add(pts, at.normal(x, z), { width: 0.13, alpha: 0.75 });
  }
}

/** Crevasses: curved cuts across the glacier shelf, in loose families. */
function addCrevasses(b: StrokeBuilder, s: Survey): void {
  const at = surveySampler(s);
  for (let i = 0; i < 900; i++) {
    const x = -70 + 150 * hash01(i, 21, SEED);
    const z = 150 * hash01(i, 22, SEED);
    const alt = at.height(x, z) / PEAK_HEIGHT;
    if (alt < SHELF.from || alt > SHELF.to || at.ice(x, z) < 0.35) continue;
    const n = at.normal(x, z);
    if (facing(n) < 0) continue;
    // Across the slope, bowed downhill in the middle.
    const l = Math.hypot(n[0], n[2]) || 1;
    const [ax, az] = [-n[2] / l, n[0] / l];
    const len = 1.6 + 5 * hash01(i, 23, SEED) ** 2;
    const pts: Vec3[] = [];
    const widths: number[] = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6 - 0.5;
      const bow = (0.25 - t * t) * 1.4;
      const [px, pz] = [x + ax * len * t + (n[0] / l) * bow, z + az * len * t + (n[2] / l) * bow];
      pts.push([px, at.height(px, pz) + LIFT, pz]);
      widths.push(0.06 + 0.34 * smoothstep(0.5, 0, Math.abs(t)) * (0.4 + 0.6 * hash01(i, 24, SEED)));
    }
    b.add(pts, n, { width: widths, alpha: 0.9 });
  }
}

export interface InkDetail {
  /** Spacing of the hatching seeds (world units): larger = fewer strokes. */
  hatchSpacing: number;
  /** Ridge-network size (log2 cells) from which a rib is drawn. */
  ridgeThreshold: number;
}

/** Finer pen work around a place the camera comes close to: too thin to show
 *  from afar, it appears by itself on the way in. Shorter and denser the
 *  nearer to the middle. */
function addCloseDetail(b: StrokeBuilder, s: Survey, [cx, , cz]: Vec3, coarse: number): void {
  const at = surveySampler(s);
  for (const [radius, count, long, width] of [[34, 1500, 1.5, 0.028], [22, 2200, 0.8, 0.018], [11, 1800, 0.4, 0.011]] as const) {
    for (let i = 0; i < count / coarse; i++) {
      const h = (k: number) => hash01(i, k + radius, SEED + 5);
      const [r, a] = [radius * Math.sqrt(h(1)), h(2) * Math.PI * 2];
      const [x, z] = [cx + r * Math.cos(a), cz + r * Math.sin(a)];
      const n = at.normal(x, z);
      const rock = at.snow(x, z) < 0;
      if (rock) {
        b.add(fallLine(at, x, z, long * (0.5 + h(3)) * 0.4, 3, 0.2 + 0.3 * (h(4) - 0.5)), n, { width: width * (0.6 + 0.8 * h(5)), rank: 1.1 * h(6) - 0.3, alpha: 0.9 });
      } else if (h(7) < 0.5) {
        // Wind ripples: short, across the slope.
        const l = Math.hypot(n[0], n[2]) || 1;
        const pts = [-1, -0.5, 0, 0.5, 1].map((k): Vec3 => {
          const [px, pz] = [x - (n[2] / l) * k * long, z + (n[0] / l) * k * long + 0.12 * long * (1 - k * k)];
          return [px, at.height(px, pz) + LIFT, pz];
        });
        b.add(pts, n, { width: width * (0.5 + 0.6 * h(5)), alpha: 0.6 });
      }
    }
  }
}

/** The rock around the foot of the climb, in blocks like the wall that is
 *  drawn there up close (faceMesh.ts), so that one runs into the other. */
function addFootBlocks(b: StrokeBuilder, s: Survey, [fx, fy]: Vec3): void {
  const at = surveySampler(s);
  const [WIDE, LOW, HIGH] = [19, fy - 9, fy + 21];
  // Where the slope reaches each height, looking from the front.
  const [nx, ny] = [77, 61];
  const depth = new Float32Array(nx * ny);
  for (let i = 0; i < nx; i++) {
    const x = fx + lerp(-WIDE, WIDE, i / (nx - 1));
    let z = 100;
    for (let j = 0; j < ny; j++) {
      const y = lerp(LOW, HIGH, j / (ny - 1));
      while (z > 40 && at.height(x, z) < y) z -= 0.3;
      depth[j * nx + i] = z;
    }
  }
  const zAt = (x: number, y: number) => {
    const [u, v] = [clamp01((x - fx + WIDE) / (2 * WIDE)) * (nx - 1), clamp01((y - LOW) / (HIGH - LOW)) * (ny - 1)];
    const [i, j] = [Math.min(nx - 2, Math.floor(u)), Math.min(ny - 2, Math.floor(v))];
    const d = (a: number, c: number) => depth[c * nx + a];
    return lerp(lerp(d(i, j), d(i + 1, j), u - i), lerp(d(i, j + 1), d(i + 1, j + 1), u - i), v - j);
  };
  const point = (x: number, y: number): Vec3 => {
    const z = zAt(fx + x, LOW + y);
    return [fx + x, at.height(fx + x, z) + 0.05, z + 0.12];
  };
  for (const [cell, width] of [[2.1, 0.03], [0.95, 0.014]] as const) {
    addBlockInk(b, {
      cell,
      tall: cell * 1.25,
      shear: 0.12,
      wide: WIDE - 0.5,
      high: HIGH - LOW - 0.5,
      width,
      seed: SEED + Math.round(cell * 10),
      at: point,
      normal: (x, y) => at.normal(fx + x, zAt(fx + x, LOW + y)),
      keep: (x, y) => at.snow(fx + x, zAt(fx + x, LOW + y)) < -0.05 && Math.abs(zAt(fx + x + 0.5, LOW + y) - zAt(fx + x - 0.5, LOW + y)) < 2.2,
    });
  }
}

/** `closeUps`: the foot of the climb and the last belay. */
export function drawMountainInk(survey: Survey, detail: InkDetail, closeUps?: { foot: Vec3; belay: Vec3 }): StrokeArrays {
  const b = new StrokeBuilder();
  addHatching(b, survey, detail.hatchSpacing);
  addCrevasses(b, survey);
  addIceFace(b, survey);
  addRidges(b, survey, detail.ridgeThreshold);
  if (closeUps) {
    addCloseDetail(b, survey, closeUps.foot, detail.hatchSpacing / 2.4);
    addCloseDetail(b, survey, closeUps.belay, detail.hatchSpacing / 2.4);
    addFootBlocks(b, survey, closeUps.foot);
  }
  return b.build();
}
