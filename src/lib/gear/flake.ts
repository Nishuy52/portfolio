/**
 * The last belay: a cordelette round one large flake that stands off the wall,
 * tied to a figure-eight master point.
 *
 * FRAME (metres), as for a horn: origin in the middle of the flake at the
 * SLING LINE, the bottom of the notch behind it; +Z out from the wall, +Y up.
 *
 * RIGGING. The loop of cord is doubled, its two bights held together, and
 * dropped over the flake like a sling. It goes down behind to the bottom of
 * the notch, so that a downward pull can only seat it. The two bights are tied
 * together in front: two strands go round the rock, side by side, and the knot
 * leaves two loops for the belay carabiner.
 */

import { carabinerBar } from "./carabiner";
import { figureEight, pathLength, type FigureEight } from "./figureEight";
import { MAX_STRAND_ANGLE, bandAcross, chipped, held, hornRock, type Horn } from "./horn";
import { clamp, easeInOut, lerp, secant, smoothstep, spans, vAdd, vDist, vLerp, vNorm, vScale, vSub } from "./math";
import { CORDELETTE_RADIUS } from "./sling";
import { lengths, pointsAt, seatedLoop, tautLoop, tautLoopOfLength, type RockSection, type TautLoop } from "./taut";
import { grip, timelineFrame } from "./timeline";
import { tossed, type Toss } from "./toss";
import { polylineLength } from "./tube";
import type { PlacementFrame, Vec2, Vec3 } from "./types";
import { convexHull } from "./wrap";

export interface FlakeSize {
  /** Side to side and front to back at the sling line. */
  width: number;
  depth: number;
  /** Sling line up to the crest. */
  height: number;
  /** Clear space behind it at the sling line. */
  gap: number;
  /** Sideways metres per metre up. */
  lean?: number;
  /** Sling line down to where its foot runs into the wall. */
  root?: number;
}

export const LARGE_FLAKE: FlakeSize = { width: 0.66, depth: 0.18, height: 0.9, gap: 0.07, lean: 0.12 };

/**
 * A flake as a horn: a blade with a blunt edge down its
 * front, a little wider above the sling line, broken away in steps on one
 * side up to a crest on the other. It joins the wall below.
 */
export function flakeHorn({ width, depth, height, gap, lean = 0, root = 0.85 * height }: FlakeSize): Horn {
  const outline = convexHull(chipped(width, depth, 2.1, [6, 40, 66, 138, 172, 204, 252, 300, 342]));
  const zs = outline.map((p) => p[1]);
  const back = Math.min(...zs), front = Math.max(...zs), wall = back - gap - 0.01;
  /** Half-widths left and right, and thickness, as shares of those at the sling line. */
  const above: readonly (readonly [number, number, number, number])[] = [
    [0, 1, 1, 1],
    [0.1, 1.07, 1, 1],
    [0.36, 0.99, 1.08, 0.94],
    [0.42, 0.8, 1.07, 0.9],
    [0.64, 0.66, 0.88, 0.76],
    [0.69, 0.42, 0.87, 0.68],
    [0.88, 0.1, 0.66, 0.46],
    [0.93, -0.12, 0.62, 0.4],
    [1, -0.3, 0.42, 0.2],
  ];
  const slice = (y: number, left: number, right: number, b: number, f: number): RockSection => ({
    y,
    outline: outline.map(([x, z]): Vec2 => [x * (x < 0 ? 1 : right) + (x < 0 ? -x * (1 - left) : 0) + lean * y, lerp(b, f, (z - back) / (front - back))]),
  });
  const below = [1, 0.8, 0.6, 0.42, 0.28, 0.18, 0.1, 0.05].map((t) => {
    const b = lerp(back, wall, smoothstep(0, clamp(0.05 / root, 0.12, 0.4), t));
    return slice(-root * t, 1 - 0.45 * t ** 1.6, 1 - 0.12 * t ** 2, b, lerp(front, wall + 0.02, smoothstep(0.05, 1.05, t)));
  });
  const up = above.map(([t, l, r, thick]) => {
    const mid = back + (front - back) * 0.45;
    return slice(height * t, l, r, lerp(mid, back, thick), lerp(mid, front, thick));
  });
  return { outline, height, gap, lean, sections: [...below, ...up] };
}

/** Cord lengths to choose from, metres, before tying. */
export const FLAKE_CORDS = [6, 7, 8, 8.5, 10] as const;
/** What the double fisherman's that joins the loop uses. */
export const JOIN = 0.45;
const R = CORDELETTE_RADIUS;
const LIFT = R + 0.0008;
const LANE = R * 1.03;
/** One bight comes into the front of the knot, the other into the back. */
const ENDS = [[0, 0, LANE], [0, 0, -LANE]] as const satisfies readonly [Vec3, Vec3];
/** Least height above the sling line worth trusting not to let it lift off. */
const LEAST_HEIGHT = 0.15;

export type FlakeFit =
  | { fits: true; /** Cord used, metres. */ cord: number; /** Between the strands at the knot. */ angle: number; /** The flake spreads below, so the loop does not lie in one plane. */ seated?: true }
  | { fits: false; reason: "no-gap" | "too-short" | "too-big" };

interface Rig {
  knot: FigureEight;
  /** Cord each of the knot's four strands uses. */
  inKnot: number[];
  taut: TautLoop;
  /** Top of the knot. */
  knotAt: Vec3;
}

const knots: { knot: FigureEight; inKnot: number[] }[] = [];
export function masterKnot() {
  if (!knots[0]) {
    const knot = figureEight(R, carabinerBar("hms", "narrow").half);
    knots[0] = { knot, inKnot: knot.strands.map(pathLength) };
  }
  return knots[0];
}

const rigs = new WeakMap<Horn, Map<string, Rig | null>>();

/** A loop of this much cord weighted, or null if it cannot go round. */
function rigFor(flake: Horn, cord: number, seated = false): Rig | null {
  let byCord = rigs.get(flake);
  if (!byCord) rigs.set(flake, (byCord = new Map()));
  const key = `${cord}|${seated}`;
  let rig = byCord.get(key);
  if (rig === undefined) {
    const { knot, inKnot } = masterKnot();
    const each = (cord - JOIN - inKnot.reduce((a, b) => a + b)) / 2;
    const zs = flake.outline.map((p) => p[1]);
    // The lower cord rests on the bottom of the notch, and the other on that.
    const seat: Vec3 = [0, 1.5 * LANE, Math.min(...zs) - LIFT];
    // The knot hangs clear in front of the rock.
    const front = Math.max(...zs) + Math.max(...knot.strands.flat().map((p) => -p[2])) + R + 0.004;
    const rock = hornRock(flake);
    const draw = (bar: Vec3) => (seated ? seatedLoop(rock, seat, bar, ENDS, LIFT) : tautLoop(rock, seat, [1, 0, 0], bar, ENDS, LIFT));
    const barAt = (d: number): Vec3 => [0, -d, front];
    const letOut = () => {
      const d = secant((x) => (draw(barAt(x))?.length ?? 0) - each, 0.34 * each, 0.37 * each, 8);
      const loop = draw(barAt(d));
      return loop && d > 0.1 && Math.abs(loop.length - each) < 1e-3 ? { loop, bar: barAt(d) } : null;
    };
    const found = each <= 0 ? null : seated ? letOut() : tautLoopOfLength(draw, barAt, each);
    byCord.set(key, (rig = found && { knot, inKnot, taut: found.loop, knotAt: found.bar }));
  }
  return rig;
}

/** The shortest cord that goes round and leaves a sensible angle, or why none does. */
export function fitFlake(flake: Horn, cords: readonly number[] = FLAKE_CORDS): FlakeFit {
  if (flake.gap < 4 * R) return { fits: false, reason: "no-gap" };
  if (flake.height < LEAST_HEIGHT) return { fits: false, reason: "too-short" };
  for (const seated of [false, true])
    for (const cord of [...cords].sort((a, b) => a - b)) {
      const rig = rigFor(flake, cord, seated);
      if (rig && rig.taut.angle <= MAX_STRAND_ANGLE) return { fits: true, cord, angle: rig.taut.angle, ...(seated && { seated }) };
    }
  return { fits: false, reason: "too-big" };
}

export type FlakePhase = "raise" | "drop" | "settle" | "tie" | "tension";
export const FLAKE_PHASES = spans<FlakePhase>([["raise", 2], ["drop", 3], ["settle", 1.5], ["tie", 4], ["tension", 1.5]]);

export interface FlakeState {
  fit: FlakeFit;
  /** The two strands round the flake, from the knot, round behind and back to it. */
  strands: Vec3[][];
  /** The four strands on from there: hanging bights, then the figure-eight. Same length throughout. */
  knot: Vec3[][];
  /** Middle of the bar of a carabiner hanging in the master loops, once tied and weighted: see hmsAt. */
  masterPoint: Vec3 | null;
}

/** With so much of a strand left to tie it begins to settle, and has: before the knot's last crossing, where a free end would swing out. Metres. */
const LAST = [0.16, 0.095] as const;

/**
 * A strand of the knot when `f` of it has been tied: the finished line that
 * far, and `rest` more hanging from there as one side of a bight. The last of
 * it settles into its place.
 */
export function partTied(path: readonly Vec3[], f: number, foot: Vec3, rest: number): Vec3[] {
  if (f >= 1) return [...path];
  const n = path.length;
  const tied = f > 0 ? pointsAt(path, Array.from({ length: n }, (_, i) => Math.min(1, i / (n - 1)) * f)) : [];
  const from = f > 0 ? tied[n - 1] : path[0];
  const way = f > 0 ? vNorm(vSub(from, tied[n - 2])) : ([0, -1, 0] as Vec3);
  // Curves over from the way the cord was going to straight down.
  const turn = Math.min(0.05, rest / 2);
  const loose = (drop: number) =>
    Array.from({ length: n }, (_, i): Vec3 => {
      const s = (i / (n - 1)) * rest, t = clamp(s / turn);
      const bend = vAdd(vScale(way, turn * (t - t * t / 2)), [0, -turn * (t * t) / 2, 0]);
      const p = vAdd(from, vAdd(bend, [0, -Math.max(0, s - turn) * drop, 0]));
      // The two sides of a bight close at its end.
      const shut = smoothstep(rest - 0.02, rest, s);
      return [lerp(p[0], foot[0], shut * 0.8), p[1], lerp(p[2], foot[2], shut * 0.8)];
    });
  const free = loose(Math.max(0, secant((d) => polylineLength(loose(d)) - rest, 1, 1.05, 5)));
  if (f <= 0) return free;
  const near = 1 - smoothstep(LAST[1], LAST[0], rest), done = pointsAt(path, Array.from({ length: n }, (_, i) => i / (n - 1)));
  return pointsAt([...tied, ...free.slice(1)], Array.from({ length: n }, (_, i) => i / (n - 1))).map((p, i) => vLerp(p, done[i], near));
}

/**
 * Hold the doubled loop open above the crest, drop it over and down behind,
 * tie the two bights together in front, and weight it. `toss`: flick it over
 * from there instead.
 */
export function flakePlacement(progress: number, flake: Horn = DEFAULT_FLAKE, cords: readonly number[] = FLAKE_CORDS, toss?: Toss): PlacementFrame<FlakePhase, FlakeState> {
  const fit = fitFlake(flake, cords);
  return timelineFrame<FlakePhase, FlakeState>(FLAKE_PHASES, progress, (at) => {
    const rig = fit.fits ? rigFor(flake, fit.cord, fit.seated) : null;
    if (!rig) return { state: { fit, strands: [], knot: [], masterPoint: null } };
    const { taut, knot, inKnot, knotAt } = rig;
    const raise = easeInOut(at("raise")), drop = easeInOut(at("drop")), settle = easeInOut(at("settle")), tie = easeInOut(at("tie")), tension = easeInOut(at("tension"));
    const rock = hornRock(flake);
    const n = taut.points.length;
    const y = lerp(flake.height + 0.05, 0.03, drop) * (1 - settle) + 0.002 * settle;
    const spare = Math.max(0.0005, Math.min(0.02, flake.gap - 4 * R - 0.002));
    const open = lerp(lerp(0.03 + Math.abs(flake.lean ?? 0) * flake.height, spare, drop), 0.001, settle);
    const tight = clamp(0.4 * settle + 0.6 * tension);
    const along = lengths(taut.points), length = along[n - 1];
    const fractions = along.map((l) => l / length);
    const thrown = 0.45 * at("raise") + 0.55 * at("drop");
    const throwIt = (give: number) => (toss && thrown < 1 ? tossed(thrown, flake, toss, held(flake, 0.03, spare, knotAt, give, fractions, LIFT, ENDS), give, fractions, ENDS) : null);
    const mix = (give: number) => {
      const loose = throwIt(give) ?? held(flake, y, open, knotAt, give, fractions, LIFT, ENDS);
      const points = loose.points.map((p, i) => vLerp(p, taut.points[i], tight)).map((p, i) => ((tight > 0 || toss) && i > 0 && i < n - 1 ? rock.push(p, LIFT) : p));
      return { points, bar: vLerp(loose.bar, knotAt, tight) };
    };
    const now = tight >= 1 ? { points: taut.points, bar: knotAt } : mix(secant((g) => polylineLength(mix(g).points) - length, length, length * 1.01, 6));
    // The two cords lie where the edges of a tape would: side by side on the rock, side by side into the knot.
    const across = bandAcross(taut, now.points);
    const away = vScale([0, -0.1, 0.25], toss ? 0 : 1 - raise);
    const pairs = now.points.map((p, i): [Vec3, Vec3] => {
      const side = vScale(across[i], LANE);
      let a = vAdd(p, side), b = vSub(p, side);
      if (tight > 0 && i > taut.contact[0] - 24 && i < taut.contact[1] + 24)
        for (let k = 0; k < 6; k++) {
          a = rock.push(a, LIFT);
          b = rock.push(b, LIFT);
          const d = vSub(a, b), short = 2 * LANE - vDist(a, b);
          if (short < 1e-5) break;
          // Squeezed together in a hollow: ease apart, and off the rock again.
          const apart = vScale(vNorm(d), short / 2);
          a = vAdd(a, apart);
          b = vSub(b, apart);
        }
      return [vAdd(a, away), vAdd(b, away)];
    });
    const strands = [pairs.map((q) => q[0]), pairs.map((q) => q[1])];
    const top = vAdd(now.bar, away);
    const place = (p: Vec3) => vAdd(top, vSub(p, knot.top));
    // Strands 0 and 1 are the two sides of one bight, 2 and 3 of the other.
    const reached = knot.strands.map((path) => pointsAt(path, [tie])[0]);
    const ties = knot.strands.map((path, k) => {
      const other = k ^ 1;
      // What is left of the bight is shared so that its two sides end level.
      const left = ((1 - tie) * (inKnot[k] + inKnot[other])) / 2;
      const level = clamp((reached[k][1] - reached[other][1]) / 2, -left, left);
      return partTied(path, tie, vLerp(reached[k], reached[other], 0.5), left + level).map(place);
    });
    const back: Vec3 = [0, 0, -1], up: Vec3 = [0, 1, 0];
    const hands = throwIt(length);
    const side = (s: 1 | -1) => hands ? grip(hands[s < 0 ? "left" : "right"], back, up, "grip") : grip(strands[0].reduce((m, p) => (p[0] * s > m[0] * s ? p : m)), [-s, 0, 0], [0, 1, 0.2], "grip");
    const seat = place(knot.seat);
    const over = at("settle") > 0;
    // The hand that ties follows the end of the tied part.
    const tip = place(pointsAt(knot.middle, [tie])[0]);
    return {
      state: { fit, strands, knot: ties, masterPoint: tension >= 1 ? seat : null },
      left: tension >= 1 ? null : over ? grip(top, back, up, "grip") : side(-1),
      right: tension >= 1 ? null : over ? grip(vLerp(tip, seat, smoothstep(0, 0.3, at("tension"))), back, [0, -1, 0], at("tension") > 0 ? "pull-rope" : "grip") : side(1),
    };
  });
}

export const DEFAULT_FLAKE: Horn = flakeHorn(LARGE_FLAKE);

/** Least distance between two cords' centrelines, for checking: `skip` leaves out points this close to each end. */
export function cordGap(a: readonly Vec3[], b: readonly Vec3[], skip = 0): number {
  let least = Infinity;
  for (let i = skip; i < a.length - skip; i++) for (let j = skip; j < b.length - skip; j++) least = Math.min(least, vDist(a[i], b[j]));
  return least;
}
