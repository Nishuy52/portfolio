/**
 * Munter (Italian) hitch on an HMS carabiner, belaying the second straight off
 * the master point.
 *
 * FRAME: the carabiner's own (lib/gear/carabiner): narrow end up, clipped to
 * the master point; wide end down; spine -X, gate +X. Both strands hang down.
 *
 * SHAPE. Two turns over the bar in OPPOSITE directions, joined by a part that
 * passes round one of the hanging strands. Follow the rope up the ringed
 * strand: up the front, over the bar to the back, out round the side, across
 * the FRONT of the strand it came up, in between the two strands to the back,
 * up and over the bar again, and down the front as the other strand. (A clove
 * hitch has two turns in the same direction; a plain wrap has no ring.)
 *
 * WHICH STRAND IS RINGED. The one being pulled. Taking in, that is the brake
 * strand; when the second weighs the rope the hitch rolls over and rings the
 * load strand. Both strands down and side by side is its strongest braking
 * position, which is how it is held.
 *
 * GATE. The brake strand runs on the spine side, away from the sleeve, which a
 * moving rope can unscrew.
 */

import { carabinerBar, carabinerFramePath, carabinerPoints, gateOpenForStrand } from "./carabiner";
import { easeInOut, lerp, spans, vAdd, vLerp } from "./math";
import { relaxRope } from "./relax";
import { grip, timelineFrame } from "./timeline";
import { catmullRom } from "./tube";
import type { PlacementFrame, Vec3 } from "./types";

/** 9.5 mm single rope. */
export const BELAY_ROPE_RADIUS = 0.00475;
const R = BELAY_ROPE_RADIUS;
const POINTS = 150;

const BAR = carabinerBar("hms", "wide");
const FRAME = carabinerFramePath("hms", 60);
// Only the wide end: the rope is never near the rest once it is in.
const ROD = { path: FRAME, radius: carabinerPoints("hms").rodRadius };

export type Strand = "load" | "brake";

interface Lay {
  /** Where the two turns lie along the bar (ringed strand, other strand), and how far above it. */
  ringed: Vec3;
  other: Vec3;
  /** +1: the ringed strand is on the gate side. */
  side: 1 | -1;
  /** Looseness of the turns, metres. */
  slack: number;
  tail: number;
}

/** The rope laid out in the right order of crossings, from the ringed strand's tail to the other's. */
function lay({ ringed, other, side, slack, tail }: Lay): Vec3[] {
  const b = BAR.half + R + 0.0006 + slack;
  const w = 2 * R + 0.0006 + slack;
  const at = (c: Vec3, x: number, y: number, z: number): Vec3 => [c[0] + side * x, c[1] + y, c[2] + z];
  const mid = vLerp(ringed, other, 0.5);
  return [
    at(ringed, 0, -tail, b),
    at(ringed, 0, -tail * 0.5, b),
    at(ringed, 0, -b - w, b),
    at(ringed, 0, 0, b),
    at(ringed, 0, b, 0),
    at(ringed, 0.1 * w, 0, -b),
    // Out round the side and across the front of the strand it came up.
    at(ringed, 0.75 * w, -b * 0.95, -b * 0.55),
    at(ringed, w, -b - 0.45 * w, b * 0.5),
    at(ringed, 0, -b - 0.5 * w, b + w),
    // In between the two strands, to the back.
    [mid[0], ringed[1] - b - 0.45 * w, ringed[2] + b * 0.6],
    [lerp(mid[0], other[0], 0.5), other[1] - b * 0.95, other[2] - b * 0.55],
    at(other, 0, 0, -b),
    at(other, 0, b, 0),
    at(other, 0, 0, b),
    at(other, 0, -b - w, b),
    at(other, 0, -tail * 0.5, b),
    at(other, 0, -tail, b),
  ];
}

const seats = (side: 1 | -1): { ringed: Vec3; other: Vec3 } => {
  const c = BAR.centre;
  const on = (x: number): Vec3 => [c[0] + x, c[1] + BAR.rise(x, 0.002), 0];
  return { ringed: on(side * 0.0095 + 0.002), other: on(-side * 0.0095 + 0.002) };
};

const tight = new Map<string, Vec3[]>();

/** Pulled snug on the bar. The path runs from the brake hand to the second. */
export function munterPath(ringed: Strand = "brake", tail = 0.16): Vec3[] {
  const key = `${ringed}|${tail}`;
  const hit = tight.get(key);
  if (hit) return hit;
  const side = ringed === "load" ? 1 : -1;
  const path = relaxRope(catmullRom(lay({ ...seats(side), side, slack: 0.0004, tail }), POINTS), { radius: R, rod: ROD, rounds: 120, pull: 0.5 });
  if (ringed === "load") path.reverse();
  tight.set(key, path);
  return path;
}

export interface HitchTopology {
  /** Turns of the rope round the bar, added up with their direction. Munter: about 0. Clove: 2 or so. */
  winding: number;
  /** Times the rope passes over the bar. */
  passes: number;
  /** Whole turns of the rope round its own hanging strands. */
  rings: { load: number; brake: number };
}

/** Read the hitch from its geometry. `path` runs brake to load. */
export function hitchTopology(path: readonly Vec3[]): HitchTopology {
  const c = BAR.centre;
  const turn = (angles: number[]) => {
    let total = 0;
    for (let i = 1; i < angles.length; i++) {
      let d = angles[i] - angles[i - 1];
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
      total += d;
    }
    return total / (2 * Math.PI);
  };
  let passes = 0;
  for (let i = 1; i < path.length; i++) if (path[i - 1][2] * path[i][2] < 0 && path[i][1] > c[1]) passes++;
  const winding = turn(path.map((p) => Math.atan2(p[1] - c[1], p[2])));
  // Round a hanging strand: the turn, seen from above, of the part below the bar about that strand's line.
  const below = c[1] - BAR.half;
  const ring = (end: Vec3) => {
    const parts: Vec3[][] = [[]];
    for (const p of path) (p[1] < below + 0.004 ? parts[parts.length - 1] : parts[parts.length - 1].length ? parts[parts.push([]) - 1] : []).push(p);
    // The two hanging tails are the first and last stretches; what is between is the ring.
    return parts
      .filter((q) => q.length > 2 && !q.includes(path[0]) && !q.includes(path[path.length - 1]))
      .reduce((s, q) => s + turn(q.map((p) => Math.atan2(p[2] - end[2], p[0] - end[0]))), 0);
  };
  return { winding, passes, rings: { brake: Math.abs(ring(path[0])), load: Math.abs(ring(path[path.length - 1])) } };
}

export type MunterPhase = "clip" | "loops" | "fold" | "clipLoops" | "lock" | "takeIn";
export const MUNTER_PHASES = spans<MunterPhase>([["clip", 1.5], ["loops", 2], ["fold", 1], ["clipLoops", 2.5], ["lock", 1], ["takeIn", 5]]);

export interface MunterState {
  /** Offset of the carabiner from its place on the master point. */
  carabiner: Vec3;
  gateOpen: number;
  locked: number;
  /** Rope centreline, brake end first, in the carabiner's own frame when hung. */
  rope: Vec3[];
  /** Rope taken in since tying, metres: slide the rope's weave by this. */
  takenIn: number;
}

/** Rope taken in by one pull. */
const PULL = 0.35;
const PULLS = 3;

/**
 * Tie the hitch on the master point and bring in the slack: clip the HMS,
 * form two loops, fold them together, clip both in, lock the gate, take in
 * hand over hand. The hands never both leave the rope once it is clipped.
 */
export function munterBelay(progress: number, tail = 0.16): PlacementFrame<MunterPhase, MunterState> {
  return timelineFrame<MunterPhase, MunterState>(MUNTER_PHASES, progress, (at) => {
    const clip = easeInOut(at("clip")), loops = easeInOut(at("loops")), fold = easeInOut(at("fold")), into = easeInOut(at("clipLoops")), lock = easeInOut(at("lock"));
    const side = -1;
    const seat = seats(side);
    const { nose } = carabinerPoints("hms");
    // Held outside the gate, level with its opening; then in through it and down on to the bar.
    const outside: Vec3 = [0.075, nose[1] + 0.02, 0], gate: Vec3 = [0.02, nose[1] + 0.022, 0];
    const apart = lerp(0.03, 0.011, fold);
    const via = (seatAt: Vec3, dx: number): Vec3 => {
      const a = vAdd(outside, [dx, 0, 0]), b = vAdd(gate, [dx * 0.6, 0, 0]);
      return into < 0.6 ? vLerp(a, b, into / 0.6) : vLerp(b, seatAt, (into - 0.6) / 0.4);
    };
    const ringed = via(seat.ringed, -apart), other = via(seat.other, apart);
    const slack = lerp(0.008, 0.003, into);
    const shaped = catmullRom(lay({ ringed, other, side, slack, tail: tail + (ringed[1] - seat.ringed[1]) }), POINTS);
    // Before the loops are made, a bight of rope hanging in the hands.
    const bight = catmullRom(
      [0, 0.25, 0.42, 0.5, 0.58, 0.75, 1].map((u): Vec3 => {
        const k = Math.sin(Math.PI * u);
        return [outside[0] + (0.5 - u) * -0.1 * 1, seat.ringed[1] - tail + k ** 0.7 * (tail + 0.05), 0.012 + 0.02 * k];
      }),
      POINTS,
    );
    const loose = loops < 1 ? bight.map((p, i) => vLerp(p, shaped[i], loops)) : shaped;
    const snug = munterPath("brake", tail);
    const rope = lock >= 1 ? snug : relaxRope(lock > 0 ? loose.map((p, i) => vLerp(p, snug[i], lock)) : loose, { radius: R, rod: ROD, rounds: 10 });
    const gateOpen = into > 0 && into < 1 ? Math.max(...[ringed, other].map((p) => gateOpenForStrand("hms", p, R)), Math.min(1, 6 * Math.min(into, 1 - into))) : 0;
    const taking = at("takeIn") * PULLS;
    const stroke = taking % 1, pulls = Math.floor(taking);
    // Pull, then slide the hand back up while the other holds.
    const drawn = pulls >= PULLS ? 1 : easeInOut(Math.min(1, stroke / 0.6));
    const back = pulls >= PULLS ? 0 : easeInOut(Math.max(0, (stroke - 0.6) / 0.4));
    const takenIn = pulls >= PULLS ? PULLS * PULL : (pulls + drawn) * PULL;
    const brake = rope[0], load = rope[rope.length - 1];
    const down: Vec3 = [0, -1, 0], palm: Vec3 = [0, 0, -1];
    const tying = at("clipLoops") < 1;
    const top = (from: number, to: number) => rope.slice(from, to).reduce((m, p) => (p[1] > m[1] ? p : m));
    const reach = at("takeIn") > 0 ? drawn * (1 - back) * 0.1 : 0;
    return {
      state: { carabiner: [0.03 * (1 - clip), -0.05 * (1 - clip), 0.12 * (1 - clip)], gateOpen: clip < 1 ? Math.min(1, 4 * clip * (1 - clip)) : gateOpen, locked: lock, rope, takenIn },
      left: tying ? grip(top(0, POINTS / 2), [1, 0, 0], [0, 0, 1], "clip") : grip(vAdd(vLerp(load, rope[POINTS - 30], 0.3), [0, reach, 0]), palm, [1, 0, 0], "grip"),
      right: tying
        ? grip(top(POINTS / 2, POINTS), [-1, 0, 0], [0, 0, 1], "clip")
        : at("lock") < 1
          ? grip(vAdd(nose, [0.007, 0.012, 0]), [-1, 0, 0], [0, 0, 1], "grip")
          : grip(vAdd(vLerp(brake, rope[30], 0.6), [0, -reach, 0]), palm, down, "pull-rope"),
    };
  });
}
