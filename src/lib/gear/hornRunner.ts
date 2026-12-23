/**
 * Will the leader's rope lift a slung horn? A sling on a horn holds a pull
 * down or out; drawn upwards it slides back over the tip. As the leader
 * climbs on, the rope pulls straight between the climbers, and the runner has
 * to be long enough to follow it without the sling feeling the pull.
 *
 * MODEL. The rope hangs in a shallow curve between its two ends, tighter the
 * more it drags. The slack in the sling and the runner's own length let the
 * rope move freely about the horn. Only once both have run out does the horn
 * feel a pull, and if the rope is then above the sling line the pull is up.
 *
 * Same frame as the horn, +Y straight up; the sling itself is unchanged.
 */

import { carabinerPoints, carabinerSeat } from "./carabiner";
import { ROPE_RADIUS, alpineDraw, narrowRod, narrowWrap, sportDraw, type DrawLayout } from "./draw";
import { HORN_SLINGS, fitHornSling, loaded, type Horn } from "./horn";
import { vDist, vLerp, vSub } from "./math";
import { WEBBING } from "./sling";
import type { Vec2, Vec3 } from "./types";
import { convexHull, growOutline, nearestEdge, wrapOutline } from "./wrap";

/** What joins the rope to the horn's sling: its own carabiner, a quickdraw, or an alpine draw let out to its full 60 cm. */
export type Extension = "carabiner" | "sport" | "alpine";
const DRAWS: Record<Exclude<Extension, "carabiner">, () => DrawLayout> = { sport: () => sportDraw(), alpine: () => alpineDraw(1) };

/** From where it bears in the sling to the rope in it. */
export const EXTENSION_REACH: Record<Extension, number> = {
  carabiner: vDist(narrowRod(), carabinerSeat("offset-d", "wide", ROPE_RADIUS)),
  sport: vDist([0, 0, 0], DRAWS.sport().ropeSeat),
  alpine: vDist([0, 0, 0], DRAWS.alpine().ropeSeat),
};

/** Where a draw's top carabiner bears in the weighted sling: the origin of the draw frame. Null if the sling does not fit. */
export function hornSeat(horn: Horn, sling: number): Vec3 | null {
  const at = loaded(horn, sling);
  return at && vSub(at.bar, [0, carabinerPoints("offset-d").rodRadius, 0]);
}

/** Newtons per metre of a 9.5 mm rope (about 60 g/m), and a firm drag on it: a climber still moves against 50 N. */
const ROPE_WEIGHT = 0.59;
export const ROPE_DRAG = 50;

export interface RopePast {
  /** The rope's last fixed point behind: the second, or the runner before. */
  from: Vec3;
  /** The leader's tie-in. */
  to: Vec3;
  /** Pull along the rope in newtons. */
  drag?: number;
}

/** The point of the rope nearest to the front of the horn. */
function nearest(front: Vec3, { from, to, drag = ROPE_DRAG }: RopePast): Vec3 {
  const span = vDist(from, to);
  let best = from;
  for (let i = 0; i <= 400; i++) {
    const t = i / 400;
    const [x, y, z] = vLerp(from, to, t);
    const p: Vec3 = [x, y - (ROPE_WEIGHT * span * span * t * (1 - t)) / (2 * drag), z];
    if (vDist(p, front) < vDist(best, front)) best = p;
  }
  return best;
}

/** Length of strand from `p` round the back of the horn at the sling line, and back to `p`. */
function strandTo(outline: readonly Vec2[], p: Vec3): number {
  let at: Vec2 = [p[0], p[2]];
  // Right above the rock, the strand comes over its nearest edge.
  const edge = nearestEdge(outline, at);
  if (edge.distance < 0.01) at = [at[0] + edge.normal[0] * (0.01 - edge.distance), at[1] + edge.normal[1] * (0.01 - edge.distance)];
  const { points, length } = wrapOutline(outline, at);
  const free = (q: Vec2) => vDist([q[0], 0, q[1]], p);
  return length + free(points[0]) + free(points[points.length - 1]);
}

export interface RunnerCheck {
  lifts: boolean;
  /** How much further away the rope could pass, in metres; negative if it is out of reach. */
  spare: number;
}

/** Does the rope, on its way past, pull this sling upwards? */
export function checkRunner(horn: Horn, sling: number, extension: Extension, rope: RopePast): RunnerCheck {
  const outline = growOutline(convexHull(horn.outline), WEBBING.dyneema.b + 0.0012);
  const front: Vec3 = [0, 0, Math.max(...outline.map((p) => p[1]))];
  const p = nearest(front, rope);
  const reach = EXTENSION_REACH[extension];
  const away = vDist(p, front);
  // The runner lies along the line from the horn to the rope, as far as it goes.
  const bottom = vLerp(front, p, Math.max(0, 1 - reach / away));
  const spare = (2 * sling - Math.PI * narrowWrap(WEBBING.dyneema) - strandTo(outline, bottom)) / 2;
  return { lifts: spare < 0 && p[1] > 0, spare };
}

export type RunnerFit = { fits: true; sling: number; extension: Extension; /** Reach to spare at the worst place. */ spare: number } | { fits: false; /** Metres short, with the longest of them. */ short: number };

/** The shortest runner that stays put for every place the leader climbs to: the horn's own sling first, extended before it is changed for a longer one. */
export function fitRunner(horn: Horn, ropes: readonly RopePast[], slings: readonly number[] = HORN_SLINGS): RunnerFit {
  let short = Infinity;
  for (const sling of [...slings].sort((a, b) => a - b)) {
    if (!fitHornSling(horn, [sling]).fits) continue;
    for (const extension of ["carabiner", "sport", "alpine"] as const) {
      const checks = ropes.map((r) => checkRunner(horn, sling, extension, r));
      if (checks.every((c) => !c.lifts)) return { fits: true, sling, extension, spare: Math.min(...checks.map((c) => c.spare)) };
      short = Math.min(short, Math.max(...checks.map((c) => -c.spare)));
    }
  }
  return { fits: false, short };
}
