/**
 * The peak surveyed on a rectilinear grid: heights, normals, where snow
 * lies, and the ridge network. One pass over the heightfield feeds both the
 * mesh and the pen work (mountainInk.ts), so the lines sit on the surface.
 *
 * The grid is even and dense over the part the page looks at (the south
 * side and the summit) and stretches out towards the fogged edges.
 */

import { fbm, makeNoise2D } from "./noise";
import { clamp, clamp01, lerp, smoothstep } from "./math";
import { PEAK_HEIGHT, SHELF, TERRAIN_SEED, TERRAIN_SIZE, type Terrain, routeGround } from "./terrain";

export interface Survey {
  /** Grid lines, ascending. */
  xs: Float32Array;
  zs: Float32Array;
  nx: number;
  nz: number;
  /** Spacing of the dense part of the grid (world units). */
  step: number;
  /** Row-major (z, then x), nx * nz. */
  height: Float32Array;
  /** Unit normals, 3 per point. */
  normal: Float32Array;
  /** Snow cover field: snow where > 0. Zero-crossing is the snow line. */
  snow: Float32Array;
  /** Ice in 0..1: the glacier shelf (under snow) and the ice face (bare). */
  ice: Float32Array;
  /** log2 of the area that climbs through each point: large on ridges. */
  ridge: Float32Array;
  /** Index of the uphill neighbour each point climbs to, or -1. */
  uphill: Int32Array;
}

/** Even spacing out to `dense`, then growing by `growth` per line to `max`. */
function halfAxis(step: number, dense: number, max: number, growth: number): number[] {
  const out: number[] = [];
  let p = 0;
  let d = step;
  while (p < max) {
    p += d;
    if (p > dense) d *= growth;
    out.push(Math.min(p, max));
  }
  return out;
}

function axis(step: number, denseNeg: number, densePos: number, max: number): Float32Array {
  const neg = halfAxis(step, denseNeg, max, 1.16).reverse();
  return Float32Array.from([...neg.map((v) => -v), 0, ...halfAxis(step, densePos, max, 1.16)]);
}

/** Whether the quad with its first corner at `i` is split from there: along
 *  its flatter diagonal, so that crests stay sharp. */
export function isSplitFromCorner({ height, nx }: Survey, i: number): boolean {
  return Math.abs(height[i] - height[i + nx + 1]) < Math.abs(height[i + 1] - height[i + nx]);
}

/** The ground as it is drawn: the flat faces of the grid, which cut off what
 *  is sharper than its spacing. What lies on the wide mountain lies on this. */
export function drawnTerrain(s: Survey): Terrain {
  const cell = (axis: Float32Array, v: number): [number, number] => {
    let [lo, hi] = [0, axis.length - 1];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (axis[mid] <= v) lo = mid;
      else hi = mid;
    }
    return [lo, clamp01((v - axis[lo]) / (axis[hi] - axis[lo]))];
  };
  return {
    heightAt: (x, z) => {
      const [k, u] = cell(s.xs, x);
      const [j, v] = cell(s.zs, z);
      const i = j * s.nx + k;
      const [a, b, c, d] = [s.height[i], s.height[i + 1], s.height[i + s.nx], s.height[i + s.nx + 1]];
      if (isSplitFromCorner(s, i)) return v > u ? a + (c - a) * v + (d - c) * u : a + (b - a) * u + (d - b) * v;
      return u + v < 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
    },
  };
}

export function surveyTerrain(terrain: Terrain, step: number): Survey {
  const xs = axis(step, 175, 175, TERRAIN_SIZE / 2);
  const zs = axis(step, 50, 215, TERRAIN_SIZE / 2);
  const nx = xs.length;
  const nz = zs.length;
  const n = nx * nz;
  const height = new Float32Array(n);
  for (let j = 0, i = 0; j < nz; j++) for (let k = 0; k < nx; k++, i++) height[i] = terrain.heightAt(xs[k], zs[j]);

  const normal = new Float32Array(n * 3);
  const snow = new Float32Array(n);
  const ice = new Float32Array(n);
  const noise = makeNoise2D(TERRAIN_SEED + 7);
  for (let j = 0, i = 0; j < nz; j++) {
    const j0 = Math.max(0, j - 1);
    const j1 = Math.min(nz - 1, j + 1);
    for (let k = 0; k < nx; k++, i++) {
      const k0 = Math.max(0, k - 1);
      const k1 = Math.min(nx - 1, k + 1);
      const hx = (height[j * nx + k1] - height[j * nx + k0]) / (xs[k1] - xs[k0]);
      const hz = (height[j1 * nx + k] - height[j0 * nx + k]) / (zs[j1] - zs[j0]);
      const l = Math.hypot(hx, hz, 1);
      normal[i * 3] = -hx / l;
      normal[i * 3 + 1] = 1 / l;
      normal[i * 3 + 2] = -hz / l;

      // Hollow (> 0) or crest (< 0), at the scale of a rock step and of a couloir.
      const at = (jj: number, kk: number) =>
        height[Math.min(nz - 1, Math.max(0, jj)) * nx + Math.min(nx - 1, Math.max(0, kk))];
      const spread = (q: number) => (at(j - q, k) + at(j + q, k) + at(j, k - q) + at(j, k + q)) / 4 - height[i];
      const hollow = clamp(spread(1) * 1.2 + spread(3) * 0.55, -2.2, 2.2);

      const alt = height[i] / PEAK_HEIGHT;
      const steep = Math.hypot(hx, hz);
      // The west side (away from the morning sun) keeps its snow longer.
      const lee = -normal[i * 3];
      const patch = fbm(noise, xs[k] * 0.03, zs[j] * 0.03, 3);
      // Snow lies where the ground is gentle enough to hold it. Gullies and
      // lee slopes hold it on steeper ground, crests shed it, and it thins
      // out gradually towards the valley (no line at a fixed height).
      const shelf = smoothstep(SHELF.from - 0.03, SHELF.from + 0.02, alt) * smoothstep(SHELF.to + 0.02, SHELF.to - 0.03, alt);
      const glacier = zs[j] > -10 ? shelf * smoothstep(1.5, 0.8, steep) : 0;
      snow[i] =
        glacier + 0.95 - 0.8 * steep + 0.62 * hollow + 0.35 * lee + 0.35 * patch + 0.5 * smoothstep(0.1, 0.7, alt) - 0.35 * smoothstep(0.25, 0.02, alt);

      // The route's own ground: the buttress is blown clear, the ice face is
      // too steep for snow to stay on.
      const route = routeGround(xs[k], zs[j]);
      snow[i] -= 2.2 * route.buttress;
      snow[i] = lerp(snow[i], -0.8, smoothstep(0.2, 0.6, route.ice));
      // Bare, too, around the foot of the climb, which is seen up close.
      snow[i] = lerp(snow[i], -0.6, smoothstep(1.1, 0.6, Math.hypot((xs[k] - 5.5) / 18, (zs[j] - 70) / 13) + 0.45 * patch));
      ice[i] = zs[j] > -10 ? clamp01(Math.max(glacier * 0.8, route.ice)) : 0;
    }
  }

  // Ridge network: let every point climb to its steepest uphill neighbour
  // and count how many pass through each one. Uphill paths gather on crests
  // the way water gathers in valleys, so large counts trace the arêtes and
  // the ribs that feed them.
  const uphill = new Int32Array(n).fill(-1);
  for (let j = 1; j < nz - 1; j++) {
    for (let k = 1; k < nx - 1; k++) {
      const i = j * nx + k;
      let best = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let dk = -1; dk <= 1; dk++) {
          if (!dj && !dk) continue;
          const q = i + dj * nx + dk;
          const s = (height[q] - height[i]) / Math.hypot(xs[k + dk] - xs[k], zs[j + dj] - zs[j]);
          if (s > best) {
            best = s;
            uphill[i] = q;
          }
        }
      }
    }
  }
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => height[a] - height[b]);
  const count = new Float32Array(n).fill(1);
  for (const i of order) if (uphill[i] >= 0) count[uphill[i]] += count[i];
  const ridge = count.map(Math.log2);

  return { xs, zs, nx, nz, step, height, normal, snow, ice, ridge, uphill };
}

export type GroundCover = "rock" | "snow" | "glacier" | "ice";

/** What the drawing shows at the survey point nearest (x, z). */
export function coverAt(s: Survey, x: number, z: number): GroundCover {
  const nearest = (axis: Float32Array, v: number) => {
    let i = axis.findIndex((q) => q >= v);
    if (i < 0) i = axis.length - 1;
    return i > 0 && v - axis[i - 1] < axis[i] - v ? i - 1 : i;
  };
  const i = nearest(s.zs, z) * s.nx + nearest(s.xs, x);
  if (s.snow[i] > 0) return s.ice[i] > 0.35 ? "glacier" : "snow";
  return s.ice[i] > 0.5 ? "ice" : "rock";
}
