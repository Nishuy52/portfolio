/**
 * The leader's rope away from the stops: from their harness down through the
 * pieces they have placed, and on to whoever holds the other end. The rope at
 * a stop is part of its rig (lib/rigs), which says where it comes in and goes
 * out. In between it is taut: straight, and bent only over rock that stands
 * in its way. Stage metres. Pure.
 */

import { BELAY } from "./belayer";
import { LEADER_AT_FOOT, LEADER_ROPE_END } from "./climberModel";
import { getFace } from "./climbView";
import { ARETE_U, WALL_BREAK, onStage } from "./face";
import { GLACIER_WAY, createGlacierGround } from "./glacier";
import type { Journey } from "./journey";
import { CLEAR, ropeOverCrest, standing, taut } from "./tautRope";
import { SCRAMBLE, crestX, fromRidge } from "./massif";
import { type Vec3, clamp01, lerp, lerp3, turnBy } from "./math";
import { ridgeHeight } from "./ridge";

export const ROPE_RADIUS = 0.00475;

/** Where the rope leaves one rig towards the leader, and comes in from below;
 *  null while it does not run through. */
export interface Through {
  ropeOut: Readonly<Vec3> | null;
  ropeIn: Readonly<Vec3> | null;
}

/** The knot at the harness, by where the eye is and the way they face. */
export function tieInOf({ eye, heading }: Pick<Journey, "eye" | "heading">): Vec3 {
  const [x, y, z] = turnBy(heading, LEADER_ROPE_END.map((v, i) => v - LEADER_AT_FOOT[i]) as Vec3);
  return [eye[0] + x, eye[1] + y, eye[2] + z];
}

/** Parts of a span: the same for every one, so that the rope keeps its
 *  buffers while the leader moves. */
const SPAN = 28;
const parts = <T,>(at: (t: number) => T): T[] => Array.from({ length: SPAN + 1 }, (_, i) => at(i / SPAN));

/** The face on a coarse net, the highest corner of each mesh: looked up again
 *  and again as the leader climbs. */
const NET = 0.04;
const net = new Map<number, number>();
function faceOver(u: number, v: number): number {
  const corner = (i: number, j: number) => {
    const key = i * 4096 + j;
    let h = net.get(key);
    if (h === undefined) net.set(key, (h = getFace().heightAt(i * NET, j * NET)));
    return h;
  };
  const [i, j] = [Math.floor(u / NET), Math.floor(v / NET)];
  return Math.max(corner(i, j), corner(i + 1, j), corner(i, j + 1), corner(i + 1, j + 1));
}

function onWall(a: Vec3, b: Vec3, upper: boolean): Vec3[] {
  const [rise, back] = upper ? [WALL_BREAK.rise, WALL_BREAK.setback] : [0, 0];
  const under = standing(SPAN, Math.hypot(b[0] - a[0], b[1] - a[1]), (t) => {
    const [x, y] = lerp3(a, b, t);
    return Math.abs(x) < ARETE_U ? faceOver(x, y - rise) - back : -Infinity;
  });
  const z = taut(a[2], b[2], under);
  return parts((t) => lerp3(a, b, t)).map(([x, y], i) => [x, y, z[i]]);
}

let made: ReturnType<typeof createGlacierGround> | undefined;
const ground = () => (made ??= createGlacierGround(getFace()));
const snowAt = (x: number, d: number) => ground().heightAt(x, d);

/** Over snow and the rock at its edge, by way of `x` at a distance from the
 *  lip. */
function overSnow(x: (d: number) => number, from: number, to: number): Vec3[] {
  const under = standing(SPAN, Math.abs(to - from), (t) => snowAt(x(lerp(from, to, t)), lerp(from, to, t)));
  const y = taut(under[0], under[SPAN], under);
  return parts((t) => lerp(from, to, t)).map((d, i) => [x(d), y[i], -d]);
}
const onTrack = (from: number, to: number) => overSnow(GLACIER_WAY.x, from, to);

/** From the snow over the edge of the lower wall, to the bolt just under it. */
function overLip(from: number, bolt: Vec3): Vec3[] {
  const start = GLACIER_WAY.x(from);
  const edge = ground().edgeAt(bolt[0]);
  const top = overSnow((d) => lerp(bolt[0], start, clamp01((d - edge) / (from - edge))), from, edge);
  return [...top.filter((_, i) => i % 2 === 0), bolt];
}
/** Through the rigs, one after another. */
function down(from: Vec3, rigs: readonly Through[], to: Vec3, span: (a: Vec3, b: Vec3) => Vec3[]): Vec3[][] {
  const runs: Vec3[][] = [];
  let at = from;
  for (const { ropeIn, ropeOut } of rigs) {
    if (!ropeIn || !ropeOut) continue;
    runs.push(span(at, [...ropeOut]));
    at = [...ropeIn];
  }
  runs.push(span(at, to));
  return runs;
}

/**
 * The rope between the rigs, one run of points for each stretch. `rigs`: the
 * stops the leader has reached on the ground they are on (on the glacier, the
 * bolt below it), the newest first.
 */
export function leaderRope(journey: Pick<Journey, "eye" | "heading" | "ground" | "along">, rigs: readonly Through[]): Vec3[][] {
  const knot = tieInOf(journey);
  // Older ones are out of sight.
  const near = rigs.slice(0, 3);
  switch (journey.ground) {
    case "lower-wall":
      return down(knot, near, BELAY.device, (a, b) => onWall(a, b, false));
    case "upper-wall":
      return [...down(knot, near, onTrack(SCRAMBLE.to - 0.6, SCRAMBLE.to - 8)[0], (a, b) => onWall(a, b, true)), onTrack(SCRAMBLE.to - 0.6, SCRAMBLE.to - 8)];
    case "glacier": {
      const from = Math.max(2.6, journey.along - 1.6);
      const to = Math.max(2.4, from - 8);
      const track = onTrack(from, to);
      const drop = lerp3(knot, track[0], 0.5);
      const runs = [[knot, [drop[0], drop[1] - 0.12, drop[2]] as Vec3, ...track]];
      const { ropeIn, ropeOut } = rigs[0] ?? {};
      if (to === 2.4 && ropeIn && ropeOut) runs.push(overLip(to, [...ropeOut]), onWall([...ropeIn], onStage([0, 12.6, 0.1]), false));
      return runs;
    }
    case "ridge":
      return down(knot, near, fromRidge([crestX(-0.4), ridgeHeight(crestX(-0.4), -0.4) + CLEAR, 0.4]), (a, b) => ropeOverCrest(a, b, SPAN));
  }
}
