/**
 * The leader's rope away from the stops: from their harness down through the
 * pieces they have placed, and on to whoever holds the other end. The rope at
 * a stop is part of its rig (lib/rigs), which says where it comes in and goes
 * out. In between, each stretch has a length: the shortest way over the rock,
 * and the slack the climber is given. It hangs, lies and tightens by that
 * (tautRope.ts), and it all follows from how far along the journey is. Stage
 * metres. Pure.
 */

import { hangRope } from "../rope/hang";
import { BELAY, liveRope } from "./belayer";
import { BELAY_HANDS, CLIMBER_EYE, LEADER_AT_FOOT, LEADER_ROPE_END } from "./climberModel";
import { getFace } from "./climbView";
import { ARETE_U, WALL_BREAK, onStage } from "./face";
import { distance } from "./figureKit";
import { GLACIER_WAY, createGlacierGround } from "./glacier";
import type { Journey } from "./journey";
import { CLEAR, heap, longOf, partOf, ropeAcross, ropeOverCrest, standing, taut } from "./tautRope";
import { SCRAMBLE, crestX, fromRidge } from "./massif";
import { type Vec3, clamp01, lerp, lerp3, turnBy } from "./math";
import { SECOND_WAY, getRidge } from "./placements";
import { ridgeHeight } from "./ridge";
import { takenIn } from "./second";

export const ROPE_RADIUS = 0.00475;

/** Where the rope leaves one rig towards the leader, and comes in from below;
 *  null while it does not run through. */
export interface Through {
  ropeOut: Readonly<Vec3> | null;
  ropeIn: Readonly<Vec3> | null;
}

/** How far the hips come along when the climber leans in to the work. */
const HIPS_FOLLOW = 0.5;

/** The knot at the harness, by where the eye is and the way they face. */
export function tieInOf({ eye, heading, leaning }: Pick<Journey, "eye" | "heading" | "leaning">, follow = HIPS_FOLLOW): Vec3 {
  const at = turnBy(heading, LEADER_ROPE_END.map((v, i) => v - LEADER_AT_FOOT[i]) as Vec3);
  return at.map((v, i) => eye[i] - (1 - follow) * leaning[i] + v) as Vec3;
}

/** On from the knot, right back under the eye: looking down at the waist, the
 *  end of the rope would show. In the climber's own axes. */
const TO_HIPS: Vec3 = [0.004, -0.05, 0.22];
/** The bend there takes up this much of the rope, metres. */
const BEND = 0.2;
/** The rope from the knot on, carried on to the hips in one soft bend. */
export function fromHips(line: readonly Vec3[], heading: number): Vec3[] {
  const knot = line[0];
  const hips = turnBy(heading, TO_HIPS).map((v, i) => v + knot[i]) as Vec3;
  const reach = Math.min(BEND, longOf(line) / 2);
  let s = 0, k = 1;
  while (k < line.length - 1 && s + distance(line[k - 1], line[k]) < reach) s += distance(line[k - 1], line[k++]);
  const on = lerp3(line[k - 1], line[k], clamp01((reach - s) / Math.max(1e-6, distance(line[k - 1], line[k]))));
  const bend = (t: number) => lerp3(lerp3(hips, knot, t), lerp3(knot, on, t), t);
  let gone = 0;
  const rest = line.map((p, i) => {
    if (i) gone += distance(line[i - 1], p);
    return gone < reach ? bend(0.5 + (0.5 * gone) / reach) : p;
  });
  return [...[0, 0.1, 0.2, 0.3, 0.4].map(bend), ...rest];
}

/** The slack in a stretch that runs up to the harness: a little, and more
 *  each time the belayer has paid out an armful. Metres. */
const SLACK = { least: 0.05, share: 0.012, armful: 0.07, every: 0.9 } as const;
const slackFor = (long: number, climbed: number) => SLACK.least + SLACK.share * long + SLACK.armful * (0.5 - 0.5 * Math.cos((climbed / SLACK.every) * Math.PI * 2));
/** And between two pieces, where its own weight keeps it drawn. */
const between = (long: number) => 0.01 + 0.006 * long;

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

function onWall(a: Vec3, b: Vec3, upper: boolean, slack: number): Vec3[] {
  const [rise, back] = upper ? [WALL_BREAK.rise, WALL_BREAK.setback] : [0, 0];
  const hung = hangRope(a, b, distance(a, b) + slack, { points: SPAN + 1 });
  const under = standing(SPAN, longOf(hung), (t) => {
    const i = Math.min(SPAN - 1, Math.floor(t * SPAN));
    const [x, y] = lerp3(hung[i], hung[i + 1], t * SPAN - i);
    return Math.abs(x) < ARETE_U ? faceOver(x, y - rise) - back : -Infinity;
  });
  // Pushed out by the rock it lies on.
  const z = taut(a[2], b[2], hung.map((p, i) => Math.max(p[2], under[i])));
  return hung.map(([x, y], i) => [x, y, z[i]]);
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

/** Whether any of a stretch may be in the picture: points on its line, and
 *  how far it may stray from that, metres. */
export type Seen = (line: readonly Vec3[], stray: number) => boolean;
const EVERYTHING: Seen = () => true;

/** Through the rigs, one after another. A stretch out of the picture is left
 *  empty. */
function down(from: Vec3, rigs: readonly Through[], to: Vec3, seen: Seen, span: (a: Vec3, b: Vec3, first: boolean) => Vec3[]): Vec3[][] {
  const runs: Vec3[][] = [];
  let at = from;
  const run = (a: Vec3, b: Vec3) => runs.push(seen(Array.from({ length: 9 }, (_, i) => lerp3(a, b, i / 8)), 0.35 + 0.12 * distance(a, b)) ? span(a, b, runs.length === 0) : []);
  for (const { ropeIn, ropeOut } of rigs) {
    if (!ropeIn || !ropeOut) continue;
    run(at, [...ropeOut]);
    at = [...ropeIn];
  }
  run(at, to);
  return runs;
}

/** The rope is down on the snow this far behind the knot, and lies over the
 *  lip once that is this far on from it, metres. */
const TRAILS = 0.9, JUST_OVER = 0.3;

/** From the foot of the upper wall back over the glacier. */
const OVER_ICE = { from: SCRAMBLE.to - 0.6, to: SCRAMBLE.to - 8 } as const;

/* ---------- at the last belay ---------- */

/** The rope taken in lies in a heap on the ledge, by the leader's left
 *  foot; in their own axes from the eye. `before`: metres of it when the
 *  second sets off. */
const HEAP = { at: [-0.26, 0, 0.14] as Vec3, loops: 12, reach: 0.17, before: 3 } as const;
let piled: { key: string; line: Vec3[]; long: number } | undefined;
function heapBy({ eye, heading, leaning }: Pick<Journey, "eye" | "heading" | "leaning">): { line: Vec3[]; long: number } {
  const feet = eye.map((v, i) => v - leaning[i]);
  const centre = turnBy(heading, HEAP.at).map((v, i) => v + feet[i]) as Vec3;
  const key = centre.map((v) => v.toFixed(3)).join();
  if (piled?.key !== key) {
    // On the ledge itself, not over the blocks around it.
    const most = feet[1] - CLIMBER_EYE + 0.12;
    const line = heap(centre, HEAP.loops, HEAP.reach, 444, (x, z) => Math.min(most, getRidge().topAt(x, z)));
    piled = { key, line, long: longOf(line) };
  }
  return piled;
}

/** From the knot to the heap, and the heap itself as far as it has grown:
 *  by `pulled` metres while the anchor is built, and as the second comes. */
function slackAtBelay(journey: Pick<Journey, "eye" | "heading" | "leaning" | "second">, pulled: number): Vec3[] {
  const { line, long } = heapBy(journey);
  const { from, to } = SECOND_WAY;
  const taken = journey.second === null ? 0 : takenIn((journey.second - from) / (to - from), to - from);
  const lying = partOf(line, Math.min(long, HEAP.before + pulled + taken), 150);
  return [...onLedge(tieInOf(journey), lying[0], 0.12, 18).slice(0, -1), ...lying];
}
const onLedge = (a: Vec3, b: Vec3, slack: number, n: number) => ropeAcross(a, b, n, slack, (x, z) => getRidge().topAt(x, z) + 0.004);

/** Where the leader's hands are while the second climbs, and what the strand
 *  to the second runs past on its way to them: the hip, then the hand. On the
 *  stage. */
export function belayHands({ eye, heading }: Pick<Journey, "eye" | "heading">): { brake: Vec3; load: [hip: Vec3, hand: Vec3] } {
  const place = (p: Readonly<Vec3>) => turnBy(heading, [...p]).map((v, i) => v + eye[i]) as Vec3;
  return { brake: place(BELAY_HANDS.brake), load: [place(BELAY_HANDS.hip), place(BELAY_HANDS.load)] };
}

/**
 * The rope between the rigs, one run of points for each stretch, each from
 * the leader's side on. `rigs`: the stops the leader has reached on the
 * ground they are on (on the glacier, the bolt below it), the newest first.
 * `belaying`: the newest is the last belay, where `pulled` metres have gone
 * through the hitch so far.
 */
export function leaderRope(journey: Pick<Journey, "eye" | "heading" | "leaning" | "ground" | "along" | "second">, rigs: readonly Through[], belaying = false, seen: Seen = EVERYTHING, pulled = 0): Vec3[][] {
  const knot = tieInOf(journey);
  const upright = tieInOf(journey, 0);
  // Older ones are out of sight.
  const near = rigs.slice(0, 3);
  /** Leaning in does not take the rope in: there is more to hang. */
  const spare = (b: Vec3, climbed: number) => slackFor(distance(upright, b), climbed) + Math.max(0, distance(upright, b) - distance(knot, b));
  const wall = (upper: boolean) => (a: Vec3, b: Vec3, first: boolean) => onWall(a, b, upper, first ? spare(b, journey.eye[1]) : between(distance(a, b)));
  switch (journey.ground) {
    case "lower-wall":
      // With nothing clipped yet it is all theirs (belayer.ts).
      return near.some((r) => r.ropeIn) ? down(knot, near, BELAY.guideHand, seen, wall(false)) : seen([knot, BELAY.guideHand], 0.5) ? [liveRope(knot)] : [];
    case "upper-wall": {
      const ice = onTrack(OVER_ICE.from, OVER_ICE.to);
      return [...down(knot, near, ice[0], seen, wall(true)), seen(ice, 0.3) ? ice : []];
    }
    case "glacier": {
      // Coming over the lip it runs from the knot back down, never ahead.
      const behind = -knot[2] - TRAILS;
      if (behind < JUST_OVER) return down(knot, near, BELAY.guideHand, seen, wall(false));
      const from = Math.min(behind, Math.max(2.6, journey.along - 1.6));
      const to = Math.min(from - 0.1, Math.max(2.4, from - 8));
      const line = Array.from({ length: 9 }, (_, i): Vec3 => {
        const d = lerp(from, to, i / 8);
        return [GLACIER_WAY.x(d), snowAt(GLACIER_WAY.x(d), d), -d];
      });
      const { ropeIn, ropeOut } = rigs[0] ?? {};
      const lip = to <= 2.4 && ropeIn && ropeOut;
      if (!seen(lip ? [knot, ...line, [...ropeOut]] : [knot, ...line], 0.5)) return [];
      const track = onTrack(from, to);
      const [mx, my, mz] = lerp3(knot, track[0], 0.5);
      const runs = [[knot, [mx, my - 0.12, mz] as Vec3, ...track]];
      if (lip) runs.push(overLip(to, [...ropeOut]), onWall([...ropeIn], onStage([0, 12.6, 0.1]), false, 0.03));
      return runs;
    }
    case "ridge": {
      const start = fromRidge([crestX(-0.4), ridgeHeight(crestX(-0.4), -0.4) + CLEAR, 0.4]);
      const crest = (a: Vec3, b: Vec3, first: boolean) => ropeOverCrest(a, b, SPAN, first ? spare(b, journey.along) : 0.04 + between(distance(a, b)));
      if (!belaying) return down(knot, near, start, seen, crest);
      const { ropeOut, ropeIn } = rigs[0] ?? {};
      if (journey.second !== null) {
        // The second's own rope takes over at the hitch (second.ts).
        if (!ropeOut) return [];
        const own = slackAtBelay(journey, pulled);
        const { brake } = belayHands(journey);
        return [[...own, ...onLedge(own[own.length - 1], brake, 0.1, 16).slice(1), ...hangRope(brake, [...ropeOut], distance(brake, [...ropeOut]) + 0.05, { points: 14 }).slice(1)]];
      }
      const own = slackAtBelay(journey, pulled);
      const top = own[own.length - 1];
      if (ropeOut && ropeIn) {
        // The strand to the second goes back past the leader's side.
        const [hip] = belayHands({ ...journey, eye: journey.eye.map((v, i) => v - journey.leaning[i]) as Vec3 }).load;
        const [back, ...rest] = down(hip, near.slice(1), start, EVERYTHING, (a, b) => crest(a, b, false));
        const load = [...hangRope([...ropeIn], hip, distance([...ropeIn], hip) + 0.03, { points: 14 }), ...back.slice(1)];
        return [[...own, ...onLedge(top, [...ropeOut], 0.14, 29).slice(1)], load, ...rest];
      }
      // Before the hitch is tied it runs on from the heap to the last piece.
      const [first, ...rest] = down(top, near.slice(1), start, EVERYTHING, (a, b) => crest(a, b, false));
      return [[...own, ...first.slice(1)], ...rest];
    }
  }
}
