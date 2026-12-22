/**
 * The generated peak behind the climb (SPEC §5, §13): a deterministic
 * heightfield, not modelled on any real mountain. A concave alpine cone with
 * three arêtes (two framing the south face the route climbs, one behind),
 * ridged rock detail that grows with altitude, a glacier shelf across the
 * face, and low foothills that fade into the fog.
 *
 * Nothing here is coloured by altitude: snow and rock follow steepness,
 * exposure and curvature (see survey.ts).
 */

import { type Noise2D, fbm, makeNoise2D, ridged } from "./noise";
import { lerp, smoothstep } from "./math";

export const TERRAIN_SEED = 5252;
/** Summit height in world units. */
export const PEAK_HEIGHT = 100;
/** Side of the square terrain mesh, centred on the summit. */
export const TERRAIN_SIZE = 1040;
/** Radius of the main cone at its base. */
export const PEAK_RADIUS = 175;
/** Cone profile exponent: > 1 is concave (steep top, long gentle base). */
export const PEAK_PROFILE = 1.55;

/** The glacier shelf: the altitude band (fraction of PEAK_HEIGHT) where the
 *  profile flattens into a bench. */
export const SHELF = { from: 0.42, to: 0.54 } as const;
/** How strongly the shelf flattens the profile (0 = none, < 2). At 1.4 the
 *  slope in the middle of the bench is 0.3x, and 2.4x at its rims. */
const SHELF_STRENGTH = 1.4;

/** Monotonic remap of a normalised height that flattens the shelf band
 *  (and steepens its rims), leaving the ends of the band fixed. */
export function shelf(b: number): number {
  const { from, to } = SHELF;
  if (b <= from || b >= to) return b;
  const t = (b - from) / (to - from);
  const g = t + SHELF_STRENGTH * (t - t * t * (3 - 2 * t));
  return from + (to - from) * g;
}

/** Arête directions (atan2(z, x)); +z points at the camera (south face). */
const ARETES = [Math.PI / 2 - 0.95, Math.PI / 2 + 0.95, -Math.PI / 2 + 0.2];

function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * The two pieces of ground the route needs (SPEC §16b), as masks in plan:
 * a rock buttress on the lower face for P1–P2, and a steep ice face hung
 * between rock ribs under the east ridge for P5. Both change the shape of
 * the mountain, not just its colour.
 */
export function routeGround(x: number, z: number): { buttress: number; ice: number } {
  const buttress = Math.exp(-(((x - 7) / 5.2) ** 2)) * smoothstep(82, 72, z) * smoothstep(47, 55, z);
  // Narrower and further back as it rises; the edges wander.
  const across = (x - 34.5 - 0.35 * (38 - z)) / (10.5 + 1.4 * Math.sin(z * 0.9) + 0.9 * Math.sin(z * 2.3 + 1));
  const ice = smoothstep(1.08, 0.82, Math.abs(across)) * smoothstep(37, 35.2, z + 0.7 * Math.sin(x * 1.1)) * smoothstep(25.4, 27.2, z);
  return { buttress, ice };
}

export interface Terrain {
  /** Ground height at (x, z), in world units. Deterministic for a seed. */
  heightAt(x: number, z: number): number;
}

function rawHeight(n: Noise2D, nWarp: Noise2D, nDetail: Noise2D, x: number, z: number): number {
  // Domain warp so the cone and ridges are not perfectly geometric.
  const wx = x + 26 * fbm(nWarp, x * 0.006, z * 0.006, 3);
  const wz = z + 26 * fbm(nWarp, x * 0.006 + 31.7, z * 0.006 - 12.3, 3);
  // Slightly broader east-west than north-south.
  const r = Math.hypot(wx / 1.18, wz) / PEAK_RADIUS;
  const theta = Math.atan2(wz, wx);

  const base = Math.max(0, 1 - r);
  const cone = Math.pow(base, PEAK_PROFILE);

  let ridge = 0;
  for (const a of ARETES) {
    const d = angleDiff(theta, a);
    // Ridges narrow towards the summit, like real arêtes.
    const width = 0.12 + 0.2 * r;
    ridge = Math.max(ridge, Math.exp(-(d * d) / (2 * width * width)));
  }
  // Faces between the arêtes sit lower (concave). Faded in away from the
  // summit so the top is a point, not a star.
  const faceDip = 0.3 * (1 - ridge) * Math.min(1, r / 0.18);
  const profile = cone * (1 - faceDip);
  const body = shelf(profile);
  // The glacier fills in the ground it lies on: hardly any rock breaks it.
  const bench = smoothstep(SHELF.from - 0.05, SHELF.from + 0.03, profile) * smoothstep(SHELF.to + 0.02, SHELF.to - 0.05, profile);
  const rough = 1 - 0.85 * bench * smoothstep(-40, 20, z);

  // A fore-summit on the south-west arête breaks the symmetry.
  const fx = x + 78;
  const fz = z - 30;
  const foreSummit = 15 * Math.exp(-(fx * fx + fz * fz) / (2 * 30 * 30));

  // Spurs and couloirs running down the fall line: noise sampled around a
  // circle (seamless in theta) so it is stretched along the radius. Big
  // buttresses first, then the ribs and gullies that cut them.
  const [ct, st] = [Math.cos(theta), Math.sin(theta)];
  const flank = Math.pow(cone, 0.7) * smoothstep(1.05, 0.8, cone);
  const wander = 0.35 * fbm(nDetail, r * 3.1, theta * 0.8, 2);
  const spurs =
    ((ridged(nDetail, ct * 3.4 + 11 + wander, st * 3.4 - 4, 2) - 0.5) * 26 +
      (ridged(nWarp, ct * 8.5 + 3 + wander * 1.6, st * 8.5 + 9 + r * 0.6, 2) - 0.5) * 13 * (0.7 + 0.5 * fbm(nDetail, r * 5, theta, 2))) *
    flank *
    rough;
  // Rock ribs, buttresses and ledges, stronger where the mountain is high.
  const detail =
    rough *
    ((ridged(nDetail, x * 0.022, z * 0.022, 4) - 0.5) * 12 * (0.2 + cone) +
    (ridged(nWarp, x * 0.07, z * 0.07, 2) - 0.5) * 4 * (0.3 + cone));
  // Foothills and moraine, fading out on the cone itself.
  const foothills = (fbm(n, x * 0.008, z * 0.008, 4) * 0.5 + 0.35) * 22 * (1 - Math.min(1, cone * 3));
  // Distant ranges behind and beside the peak: layered silhouettes in the haze.
  const dist = Math.hypot(x, z);
  const ranges = ridged(n, x * 0.0045 + 7.1, z * 0.0045 - 3.3, 3) * 70 * smoothstep(260, 420, dist) * smoothstep(150, 0, z);

  const ground = PEAK_HEIGHT * body + foreSummit + spurs + detail + foothills + ranges;
  const { buttress, ice } = routeGround(x, z);
  if (buttress < 0.001 && ice < 0.001) return ground;
  // The ice lies on a clean slab, swelling a little where it bulges.
  const slab = 48 + 1.95 * (38 - z) - 0.05 * (x - 36) + 0.7 * Math.sin(x * 0.55 + 1) + 0.9 * nDetail(x * 0.16, z * 0.22);
  return lerp(ground + 8 * buttress, Math.min(slab, ground + 5), 0.9 * ice);
}

export function createTerrain(seed: number = TERRAIN_SEED): Terrain {
  const n = makeNoise2D(seed);
  const nWarp = makeNoise2D(seed + 1);
  const nDetail = makeNoise2D(seed + 2);
  // Normalise so the summit sits at PEAK_HEIGHT whatever the noise did.
  const scale = PEAK_HEIGHT / rawHeight(n, nWarp, nDetail, 0, 0);
  return { heightAt: (x, z) => rawHeight(n, nWarp, nDetail, x, z) * scale };
}
