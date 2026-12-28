/**
 * What the two headlamps light at the foot of P1 before dawn: how bright each
 * point of the rock is, worked out once on a grid that follows the wall. The
 * lamps themselves (`HEADLAMPS`, stage metres) are there for anything else
 * that needs them. Pure; the wash is components/scene/HeadlampGlow.
 */

import { belayerLamp } from "./belayer";
import { leaderLamp } from "./climberModel";
import type { Face } from "./face";
import { dot, sub } from "./figureKit";
import { type Vec3, clamp01, normalize3, smoothstep } from "./math";
import type { Surface } from "./mountain";
import type { Lamp } from "./person";
import { type MeshLists, addGrid, emptyMesh, toSurface } from "./solids";

/** The leader's, then the belayer's; `power` relative to the leader's. */
export const HEADLAMPS: readonly (Lamp & { power: number })[] = [
  { ...leaderLamp(), power: 1 },
  { ...belayerLamp(), power: 0.8 },
];

/** 1 at night, gone by the time the light on the summits has come down
 *  (scenePalette.ts: alpenglow from 0.19 to 0.28). */
export function headlampStrength(tod: number): number {
  return smoothstep(0.27, 0.14, tod);
}

/** Half angles of the bright middle and of the spill, as cosines. */
const BEAM = { core: Math.cos(0.2), edge: Math.cos(0.42), spill: Math.cos(1.05) } as const;
/** Of the reader's own, in whose light they are: it has no edge. */
export const OWN_BEAM = { core: Math.cos(0.05), edge: Math.cos(0.66), spill: BEAM.spill } as const;
/** Distance at which the leader's lamp gives full brightness. */
export const NEAR = 0.8;

/** How bright a lamp makes a point facing `normal`, 0..1. */
export function litBy({ at, direction, power }: Lamp & { power: number }, p: Vec3, normal: Vec3): number {
  const ray = sub(p, at);
  const d = Math.hypot(...ray);
  const way = normalize3(ray);
  const off = dot(way, direction);
  const beam = 0.62 * smoothstep(BEAM.edge, BEAM.core, off) + 0.5 * smoothstep(BEAM.spill, 1, off);
  const facing = clamp01(-dot(way, normal));
  return clamp01((power * beam * (0.25 + 0.75 * facing) * NEAR ** 1.3) / Math.max(NEAR, d) ** 1.3);
}

/** Where the leader's light is brightest on the wall, stage metres. */
export const LEADER_POOL: Vec3 = [0.25, 1.7, -0.03];

const REACH = { u: [-2.3, 2.5], v: [-0.1, 4.6], step: 0.075 } as const;

/** The lit rock: `cover.x` is the brightness, `cover.y` that of the leader's
 *  light alone. */
export function drawHeadlamp(face: Face): Surface {
  const mesh: MeshLists = emptyMesh();
  const [nu, nv] = [REACH.u, REACH.v].map(([a, b]) => Math.round((b - a) / REACH.step));
  addGrid(nu + 1, nv + 1, (i, j) => {
    const [u, v] = [REACH.u[0] + i * REACH.step, REACH.v[0] + j * REACH.step];
    const p: Vec3 = [u, v, face.hullHeightAt(u, v)];
    const n = face.normalAt(u, v);
    const edge = smoothstep(0, 0.12, Math.min(i / nu, 1 - i / nu, j / nv, 1 - j / nv));
    const [leader, belayer] = HEADLAMPS.map((lamp) => litBy(lamp, p, n));
    return { p, cover: [clamp01(leader + belayer) * edge, leader * edge, 0] };
  }, mesh);
  return toSurface(mesh);
}
