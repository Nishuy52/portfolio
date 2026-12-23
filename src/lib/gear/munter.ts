/**
 * Munter (Italian) hitch on an HMS carabiner, belaying the second straight off
 * the master point: tied with one hand, rolled over and back to check it, then
 * used to take in.
 *
 * FRAME: the carabiner's own (lib/gear/carabiner): narrow end up, on the
 * master point; wide end down; spine -X, gate +X; +Z towards the belayer.
 * Both strands hang down.
 *
 * TYING, from the step photos in Climbing magazine, "Learn This: One Handed
 * Munter and Clove Hitches". The rope is clipped with the brake side coming up
 * the front, over the bar and down behind. The hand takes the strand BEHIND,
 * palm up, and flicks it into a loop with the carabiner side in FRONT of the
 * tail; turns the loop so its near side goes behind; and clips it. Taking the
 * front strand, or turning the loop the other way, makes a clove hitch or
 * nothing: see hitchTopology.
 *
 * SHAPE. Two turns over the bar in opposite directions, joined by a part that
 * rings one of the hanging strands: the one that carries the pull. As tied,
 * and holding the second, that is the load strand. Pull the brake strand and
 * the hitch rolls through the carabiner and rings the brake strand instead:
 * that is how it lies for taking in.
 *
 * GATE. The brake strand is on the spine side, away from the sleeve, which a
 * moving rope can unscrew. The clipped loop, and so the load strand, is on the
 * gate side.
 *
 * The rope's motion was worked out by munterSim and is only played back here.
 */

import { carabinerBar, carabinerPoints, gateToFrame } from "./carabiner";
import { clamp, easeInOut, lerp, spans, vAdd, vCross, vDist, vDot, vLerp, vScale, vSub } from "./math";
import { BELAY_ROPE_RADIUS, MUNTER_ROPE, decodeFrames, type PackedFrame, type SimPhase } from "./munterFormat";
import { MUNTER_FRAMES } from "./munterFrames";
import { pointsAt } from "./taut";
import { grip, timelineFrame } from "./timeline";
import { catmullRom } from "./tube";
import type { PlacementFrame, Vec3 } from "./types";

export { BELAY_ROPE_RADIUS };

const R = BELAY_ROPE_RADIUS;
const POINTS = 180;
const BAR = carabinerBar("hms", "wide");

export type Strand = "load" | "brake";
/** Holding: the load strand is ringed. Taking in: the brake strand is. */
export type MunterOrientation = "holding" | "takingIn";

let frames: PackedFrame[] | undefined;
const range = new Map<SimPhase, [number, number]>();
function load(): PackedFrame[] {
  if (!frames) {
    frames = decodeFrames(MUNTER_FRAMES);
    frames.forEach((f, i) => range.set(f.phase, [range.get(f.phase)?.[0] ?? Math.max(0, i - 1), i]));
  }
  return frames;
}

type Lie = Omit<PackedFrame, "phase">;

/** The rope `t` of the way through a stage, smoothly between key frames. */
function lieAt(stage: SimPhase, t: number): Lie {
  const all = load();
  const [a, b] = range.get(stage)!;
  // Frames are spaced by distance moved; start and stop gently.
  const u = lerp(a, b, lerp(t, easeInOut(t), 0.6));
  const i = Math.min(all.length - 2, Math.floor(u)), k = u - i;
  const f = [Math.max(0, i - 1), i, i + 1, Math.min(all.length - 1, i + 2)].map((j) => all[j]);
  const w = [((2 - k) * k - 1) * k * 0.5, ((3 * k - 5) * k * k + 2) * 0.5, ((4 - 3 * k) * k + 1) * k * 0.5, (k - 1) * k * k * 0.5];
  const mix = (get: (f: PackedFrame) => number) => f.reduce((s, fr, j) => s + w[j] * get(fr), 0);
  return {
    from: mix((g) => g.from),
    to: mix((g) => g.to),
    rope: f[1].rope.map((_, n): Vec3 => [mix((g) => g.rope[n][0]), mix((g) => g.rope[n][1]), mix((g) => g.rope[n][2])]),
  };
}

/** Distance along the rope of each point. */
function distances({ from, to, rope }: Lie): number[] {
  const s = [0];
  for (let i = 1; i < rope.length; i++) s.push(s[i - 1] + vDist(rope[i - 1], rope[i]));
  return s.map((d) => from + (d / s[s.length - 1]) * (to - from));
}

/** Least the gate must open to clear the rope. */
function gateFor(rope: readonly Vec3[]): number {
  const { gateRadius, hinge, nose } = carabinerPoints("hms");
  const L = vDist(hinge, nose);
  const near = rope.filter((p) => Math.abs(p[2]) < 0.012 && p[1] > -0.045);
  let best = { open: 0, gap: -Infinity };
  for (let o = 0; o <= 1.0001; o += 0.02) {
    const a = gateToFrame("hms", o, [0, 0, 0]), b = gateToFrame("hms", o, [0, -L, 0]);
    const d = vSub(b, a);
    let gap = Infinity;
    for (const p of near) {
      const v = vSub(p, a);
      const t = clamp((v[0] * d[0] + v[1] * d[1]) / (L * L), 0, 1);
      gap = Math.min(gap, vDist(p, vAdd(a, vScale(d, t))) - gateRadius - R);
    }
    if (gap > best.gap + (0)) best = { open: o, gap };
    if (best.gap >= 0) break;
  }
  return best.open;
}

/** Cut or lengthen both hanging ends to `tail` below the bar. */
function withTails(lie: Lie, tail: number): { points: Vec3[]; from: number } {
  const { rope } = lie;
  const low = BAR.centre[1] - tail;
  let a = 0, b = rope.length - 1;
  while (rope[a + 1][1] < low) a++;
  while (rope[b - 1][1] < low) b--;
  const end = (i: number, j: number): [Vec3, number] => {
    const k = (low - rope[i][1]) / (rope[j][1] - rope[i][1]);
    return [vLerp(rope[i], rope[j], k), k];
  };
  const [p, k] = end(a, a + 1), [q] = end(b, b - 1);
  const d = distances(lie);
  const path = [p, ...rope.slice(a + 1, b), q];
  // Same number of points whatever the length, evenly spaced.
  return { points: pointsAt(catmullRom(path, 400), Array.from({ length: POINTS }, (_, i) => i / (POINTS - 1))), from: lerp(d[a], d[a + 1], k) };
}

/** The finished hitch either way round. The path runs from the brake hand to the second. */
export function munterPath(orientation: MunterOrientation = "takingIn", tail = 0.16): Vec3[] {
  return withTails(lieAt(orientation === "holding" ? "dress" : "ready", 1), tail).points;
}

export interface HitchTopology {
  /** Turns of the rope round the bar, added up with their direction. Munter: about 0. Clove: 2 or so. */
  winding: number;
  /** Times the rope passes over the bar. */
  passes: number;
  /** How far the rope rings each hanging strand: about 1 for the ringed one, near 0 for the other. */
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
  // How far the part between the first and last pass over the bar links with a hanging strand: Gauss's integral, which has no jumps.
  const over = path.flatMap((p, i) => (i && path[i - 1][2] * p[2] < 0 && p[1] > c[1] ? [i] : []));
  const from = over[0] ?? 0, to = over[over.length - 1] ?? 0;
  const middle = path.slice(from, to + 1);
  const ring = (strand: readonly Vec3[]) => {
    let sum = 0;
    for (let i = 1; i < middle.length; i++)
      for (let j = 1; j < strand.length; j++) {
        const d = vSub(vLerp(middle[i], middle[i - 1], 0.5), vLerp(strand[j], strand[j - 1], 0.5));
        const l = Math.hypot(...d);
        if (l > R) sum += vDot(d, vCross(vSub(middle[i], middle[i - 1]), vSub(strand[j], strand[j - 1]))) / l ** 3;
      }
    return sum / (4 * Math.PI);
  };
  return { winding, passes, rings: { brake: from < to ? Math.abs(ring(path.slice(0, from))) : 0, load: from < to ? Math.abs(ring(path.slice(to))) : 0 } };
}

export type MunterPhase = "clip" | "reach" | "loop" | "turn" | "clipLoop" | "dress" | "lock" | "flip" | "flipBack" | "ready" | "takeIn";
export const MUNTER_PHASES = spans<MunterPhase>([
  ["clip", 2],
  ["reach", 0.6],
  ["loop", 2.4],
  ["turn", 1],
  ["clipLoop", 1.6],
  ["dress", 1],
  ["lock", 1],
  ["flip", 1.6],
  ["flipBack", 1.6],
  ["ready", 1.6],
  ["takeIn", 5],
]);

export interface MunterState {
  gateOpen: number;
  locked: number;
  /** Rope centreline, brake end first, in the carabiner's frame. */
  rope: Vec3[];
  /** Rope that has gone past the brake end of `rope`, metres: slide the weave by this. */
  drawn: number;
  /** Rope taken in for the second. */
  takenIn: number;
  /**
   * Where each hand holds the rope: metres along `rope` from its first point,
   * past either end where the hand has gone beyond what is drawn; null when it
   * is off the rope. The grips are at these points.
   */
  hold: { left: number; right: number | null };
  /** Which way the hitch lies: 0 holding the second, 1 taking in, between while it rolls through. */
  flip: number;
}

/** Rope taken in by one pull. */
const PULL = 0.25;
const PULLS = 3;

/**
 * One hand ties; the other holds the brake strand throughout. `right` is the
 * tying hand, and then the hand on the load strand. The check: pull the brake
 * strand and the hitch rolls through; pull the load strand and it rolls back;
 * pull the brake strand again, and take in. `below`: how far under the bar
 * the hands stay on the strands.
 */
export function munterBelay(progress: number, tail = 0.16, below = 0.062): PlacementFrame<MunterPhase, MunterState> {
  return timelineFrame<MunterPhase, MunterState>(MUNTER_PHASES, progress, (at) => {
    const stages: [MunterPhase, SimPhase][] = [["ready", "ready"], ["flipBack", "flipBack"], ["flip", "flip"], ["dress", "dress"], ["clipLoop", "clipLoop"], ["turn", "turn"], ["loop", "loop"], ["reach", "grab"], ["clip", "clip"]];
    const [phase, stage] = stages.find(([p]) => at(p) > 0) ?? ["clip", "clip"];
    const lie = lieAt(stage, at(phase));
    const { points: rope, from } = withTails(lie, tail);

    const taking = at("takeIn") * PULLS;
    const pulls = Math.min(PULLS, Math.floor(taking)), stroke = taking - pulls;
    // Slide the hand back up, then pull; the other hand holds meanwhile.
    const back = easeInOut(clamp(stroke / 0.4)), pull = easeInOut(clamp((stroke - 0.4) / 0.6));
    const takenIn = (pulls + pull) * PULL;
    const low = pulls ? PULL : MUNTER_ROPE.flip;
    const reach = pulls >= PULLS ? PULL : low * (1 - back) + pull * PULL;

    const lock = easeInOut(at("lock"));
    const { nose } = carabinerPoints("hms");
    const down: Vec3 = [0, -1, 0], away: Vec3 = [0, 0, -1];

    // The hand on the rope moves with it: first over the top, then on the strand behind.
    const loop = easeInOut(at("loop")), turn = easeInOut(at("turn"));
    const held = lerp(MUNTER_ROPE.top, MUNTER_ROPE.grab + 0.01, easeInOut(at("reach")));
    const palm = vLerp([0, 1, 0.01], [-0.35, 0.05, 0.93], loop), fingers = vLerp([-1, 0, 0], vLerp([-0.7, 0.7, 0], [-1, 0.15, 0], turn), loop);
    const s = [0];
    for (let i = 1; i < rope.length; i++) s.push(s[i - 1] + vDist(rope[i - 1], rope[i]));
    const total = s[s.length - 1];
    /** `below` the bar and `moved` further down, as a distance along the rope: 0 the brake strand, 1 the load strand. */
    const onStrand = (which: 0 | 1, moved: number): number => {
      const y = BAR.centre[1] - below - moved;
      const [end, dir] = which ? [rope.length - 1, -1] : [0, 1];
      if (y <= rope[end][1]) return which ? total + rope[end][1] - y : y - rope[end][1];
      let i = end;
      while (rope[i + dir][1] < y) i += dir;
      return lerp(s[i], s[i + dir], (y - rope[i][1]) / (rope[i + dir][1] - rope[i][1]));
    };
    /** The point there, straight on past the ends. */
    const pointAt = (d: number): Vec3 => {
      const i = clamp(s.findIndex((v) => v >= d), 1, s.length - 1);
      const j = d > total ? s.length - 1 : i;
      return vLerp(rope[j - 1], rope[j], (d - s[j - 1]) / (s[j] - s[j - 1]));
    };
    const f = easeInOut(at("flip")), b = easeInOut(at("flipBack")), r = easeInOut(at("ready"));
    const checking = at("lock") >= 1;
    const brake = f * (1 - b) + r;
    const tying = at("clipLoop") < 1;
    const leftAt = onStrand(0, at("takeIn") > 0 ? reach : MUNTER_ROPE.flip * brake);
    const rightAt = tying
      ? held - from
      : at("dress") < 1 || checking
        ? // Lets the load strand run up through the hand while the brake strand is pulled.
          onStrand(1, at("flip") >= 1 ? MUNTER_ROPE.flip * b * (1 - r) : 0)
        : null;
    const right = () => {
      if (rightAt === null) return grip(vAdd(nose, [0.007, 0.012, 0]), [-1, 0, 0], [0, 0, 1], "grip");
      if (at("reach") <= 0) return grip(pointAt(rightAt), [-1, 0, 0], [0, 0, 1], "clip");
      if (tying) return grip(pointAt(rightAt), palm, fingers, at("clipLoop") > 0 ? "clip" : "grip");
      return grip(pointAt(rightAt), away, down, at("dress") < 1 || (at("flipBack") > 0 && at("flipBack") < 1) ? "pull-rope" : "grip");
    };
    return {
      state: { gateOpen: at("lock") > 0 ? 0 : gateFor(rope), locked: lock, rope, drawn: from + takenIn, takenIn, hold: { left: leftAt, right: rightAt }, flip: brake },
      left: grip(pointAt(leftAt), away, down, checking && at("flipBack") % 1 === 0 ? "pull-rope" : "grip"),
      right: right(),
    };
  });
}
