/**
 * The generated peak behind the climb (SPEC §5): a deterministic heightfield,
 * not modelled on any real mountain. A concave alpine cone with three arêtes
 * (two framing the south face the camera climbs, one behind), ridged rock
 * detail that grows with altitude, and low foothills that fade into the fog.
 *
 * Terrain zones are bands of altitude (fraction of PEAK_HEIGHT) that echo the
 * route: rock for P1–P2, mixed for P3, the glacier band crossed between P3
 * and P4, mixed for P4, the steep ice headwall for P5, then the summit. The
 * terrain shader reads the same bands (see components/scene/terrainMaterial).
 */

import { type Noise2D, fbm, makeNoise2D, ridged } from "./noise";

export const TERRAIN_SEED = 5252;
/** Summit height in world units. */
export const PEAK_HEIGHT = 100;
/** Side of the square terrain mesh, centred on the summit. The grid is
 *  denser near the summit (see gridCoordinate). */
export const TERRAIN_SIZE = 1040;
/** Radius of the main cone at its base. */
export const PEAK_RADIUS = 175;
/** Cone profile exponent: > 1 is concave (steep top, long gentle base). */
export const PEAK_PROFILE = 1.8;

export type ZoneId = "rock" | "mixed" | "glacier" | "ice" | "summit";

export interface TerrainZone {
  id: ZoneId;
  /** Altitude band as a fraction of PEAK_HEIGHT, [from, to). */
  from: number;
  to: number;
}

export const TERRAIN_ZONES: readonly TerrainZone[] = [
  { id: "rock", from: -Infinity, to: 0.3 },
  { id: "mixed", from: 0.3, to: 0.42 },
  { id: "glacier", from: 0.42, to: 0.55 },
  { id: "mixed", from: 0.55, to: 0.65 },
  { id: "ice", from: 0.65, to: 0.88 },
  { id: "summit", from: 0.88, to: Infinity },
];

/** Zone boundaries in ascending order, for the shader uniforms. */
export const ZONE_BOUNDARIES = TERRAIN_ZONES.slice(1).map((z) => z.from);

export function zoneAt(altitude: number): ZoneId {
  for (const z of TERRAIN_ZONES) if (altitude < z.to) return z.id;
  return "summit";
}

/** Arête directions (atan2(z, x)); +z points at the camera (south face). */
const ARETES = [Math.PI / 2 - 0.95, Math.PI / 2 + 0.95, -Math.PI / 2 + 0.2];

function angleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Half the side of the square summit patch: a finer mesh (full quality
 *  only) over the upper mountain, where the camera is close (P4–summit). */
export const SUMMIT_PATCH_HALF = 110;
/** Width of the band inside the patch edge over which the fine detail fades
 *  out, so the patch meets the coarse mesh at the same height. */
const PATCH_FADE = 30;

export interface Terrain {
  /** Ground height at (x, z), in world units. Deterministic for a seed. */
  heightAt(x: number, z: number): number;
  /** heightAt plus rock detail too small for the coarse mesh: extra ridged
   *  octaves that grow with altitude, zero at the summit point and outside
   *  the summit patch. Sampled only by the summit patch mesh. */
  fineHeightAt(x: number, z: number): number;
  /** Low-frequency value in [-1, 1] used to wobble zone and snow edges. */
  jitterAt(x: number, z: number): number;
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
  const body = cone * (1 - faceDip);

  // A fore-summit on the south-west arête breaks the symmetry.
  const fx = x + 78;
  const fz = z - 30;
  const foreSummit = 15 * Math.exp(-(fx * fx + fz * fz) / (2 * 30 * 30));

  // Spurs and couloirs running down the fall line: noise sampled around a
  // circle (seamless in theta), varied along the radius.
  const spurs =
    (ridged(nDetail, Math.cos(theta) * 5.5 + 11, Math.sin(theta) * 5.5 - 4, 3) - 0.45) *
    (0.6 + 0.4 * fbm(nDetail, r * 6, theta * 0.5, 2)) *
    14 *
    cone *
    (1.2 - cone);
  // Rock ribs, buttresses and ledges, stronger where the mountain is high.
  const detail =
    (ridged(nDetail, x * 0.022, z * 0.022, 4) - 0.5) * 16 * (0.2 + cone) +
    (ridged(nWarp, x * 0.07, z * 0.07, 2) - 0.5) * 4 * (0.3 + cone);
  // Foothills and moraine, fading out on the cone itself.
  const foothills = (fbm(n, x * 0.008, z * 0.008, 4) * 0.5 + 0.35) * 22 * (1 - Math.min(1, cone * 3));
  // Distant ranges behind and beside the peak: layered silhouettes in the haze.
  const dist = Math.hypot(x, z);
  const ranges = ridged(n, x * 0.0045 + 7.1, z * 0.0045 - 3.3, 3) * 70 * smoothstep(260, 420, dist) * smoothstep(150, 0, z);

  return PEAK_HEIGHT * body + foreSummit + spurs + detail + foothills + ranges;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function createTerrain(seed: number = TERRAIN_SEED): Terrain {
  const n = makeNoise2D(seed);
  const nWarp = makeNoise2D(seed + 1);
  const nDetail = makeNoise2D(seed + 2);
  const nJitter = makeNoise2D(seed + 3);
  const nFine = makeNoise2D(seed + 4);
  // Normalise so the summit sits at PEAK_HEIGHT whatever the noise did.
  const scale = PEAK_HEIGHT / rawHeight(n, nWarp, nDetail, 0, 0);
  const heightAt = (x: number, z: number) => rawHeight(n, nWarp, nDetail, x, z) * scale;
  return {
    heightAt,
    fineHeightAt: (x, z) => {
      const h = heightAt(x, z);
      const edge = Math.max(Math.abs(x), Math.abs(z));
      const w =
        smoothstep(0.3, 0.8, h / PEAK_HEIGHT) *
        smoothstep(SUMMIT_PATCH_HALF, SUMMIT_PATCH_HALF - PATCH_FADE, edge) *
        (1 - Math.exp(-(x * x + z * z) / (2 * 5 * 5)));
      if (w <= 0) return h;
      // Buttresses and gullies (~11 units), then facets and steps (~3).
      const fine =
        (ridged(nFine, x * 0.09, z * 0.09, 2) - 0.5) * 7 + (ridged(nFine, x * 0.3 + 17, z * 0.3 - 5, 2) - 0.5) * 2.4;
      return h + fine * w;
    },
    jitterAt: (x, z) => fbm(nJitter, x * 0.03, z * 0.03, 2),
  };
}

/** Distance from the summit axis to the south face at `altitude` (0..1),
 *  ignoring noise: the inverse of the cone profile. Used to aim the camera. */
export function faceRadiusAt(altitude: number): number {
  const a = Math.min(1, Math.max(0, altitude));
  return PEAK_RADIUS * (1 - Math.pow(a, 1 / PEAK_PROFILE));
}

/** Maps an even grid coordinate u in [-1, 1] to world space so vertices are
 *  about 6x denser at the summit than at the fogged edges of the mesh. */
export function gridCoordinate(u: number): number {
  return (TERRAIN_SIZE / 2) * u * (0.35 + 0.65 * u * u);
}
