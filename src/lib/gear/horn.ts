/**
 * Slinging a horn: any spike, flake or block that stands off the wall with a
 * gap behind it, from fist-sized to about a metre across.
 *
 * FRAME. The placement frame with its origin at the centre of the SLING LINE,
 * the bottom of the notch where the sling comes to rest. The horn is plain
 * data in metres so that the scene can hand its own shapes over.
 */

import { carabinerPoints } from "./carabiner";
import { narrowRod, narrowWrap } from "./draw";
import { QUAT_IDENTITY, clamp, easeInOut, lerp, secant, smoothstep, spans, vAdd, vCross, vDot, vLerp, vNorm, vScale, vSub } from "./math";
import { WEBBING } from "./sling";
import { lengths, pointsAt, rockFromSections, tautLoop, tautLoopOfLength, type Edges, type Rock, type RockSection, type TautLoop } from "./taut";
import { grip, timelineFrame } from "./timeline";
import { handsOn, tossed, type Toss } from "./toss";
import { polylineLength } from "./tube";
import type { PlacementFrame, Pose, Vec2, Vec3 } from "./types";
import { convexHull, growOutline } from "./wrap";


export interface Horn {
  /** Cross-section at the sling line. Hollows are bridged. */
  outline: readonly Vec2[];
  /** From the sling line up to the tip. */
  height: number;
  /** Clear space between the wall and the back of the horn at the sling line. */
  gap: number;
  /** Sideways metres per metre up. */
  lean?: number;
  /**
   * The real shape, if known: slices from the root to the tip in order of
   * height, all with the same number of points in the same order. Left out,
   * hornSections makes a plausible horn that is rooted in the wall.
   */
  sections?: readonly RockSection[];
  /** And as it is drawn, in the same frame, where that is finer: what a loose sling lies on. */
  edges?: Edges;
}

/** An outline from overall sizes, for when there is no cross-section to give: `square` 2 is an oval, 5 boxy. */
export function hornFromSize(width: number, depth: number, height: number, square = 2.4, rest: Partial<Horn> = {}): Horn {
  const round = (x: number) => Math.sign(x) * Math.abs(x) ** (2 / square);
  const outline = Array.from({ length: 24 }, (_, i): Vec2 => {
    const a = (i / 24) * Math.PI * 2;
    return [(round(Math.cos(a)) * width) / 2, (round(Math.sin(a)) * depth) / 2];
  });
  return { outline, height, gap: clamp(0.022 + 0.09 * depth, 0.025, 0.06), ...rest };
}

/** An angular outline: corners at uneven angles on a rounded box. */
export function chipped(width: number, depth: number, square: number, corners: readonly number[]): Vec2[] {
  const raw = corners.map((deg): Vec2 => {
    const a = (deg * Math.PI) / 180;
    const round = (x: number) => Math.sign(x) * Math.abs(x) ** (2 / square);
    return [round(Math.cos(a)), round(Math.sin(a))];
  });
  const fit = (k: 0 | 1, size: number) => {
    const v = raw.map((p) => p[k]);
    const lo = Math.min(...v), hi = Math.max(...v);
    return (x: number) => ((x - (lo + hi) / 2) / (hi - lo)) * size;
  };
  const [fx, fz] = [fit(0, width), fit(1, depth)];
  return raw.map((p): Vec2 => [fx(p[0]), fz(p[1])]);
}

export const HORN_EXAMPLES = {
  spike: { outline: chipped(0.1, 0.09, 2, [20, 75, 128, 176, 228, 280, 330]), height: 0.13, gap: 0.03, lean: 0.15 },
  flake: { outline: chipped(0.38, 0.12, 2.6, [14, 60, 105, 150, 195, 240, 292, 338]), height: 0.28, gap: 0.035, lean: 0.1 },
  block: { outline: chipped(0.96, 0.42, 5, [18, 48, 118, 152, 206, 236, 300, 336]), height: 0.4, gap: 0.06, lean: 0.03 },
} as const satisfies Record<string, Horn>;

/** Slices of a horn from its root in the wall to its tip. */
export function hornSections(horn: Horn): readonly RockSection[] {
  if (horn.sections) return horn.sections;
  const hull = convexHull(horn.outline);
  const front = Math.max(...hull.map((p) => p[1])), back = Math.min(...hull.map((p) => p[1]));
  const boxy = front - back > 0.25;
  // Just below the sling line the back runs into the wall, which closes the
  // notch; the front falls back to the wall further down.
  const root = 0.76 * horn.height, wall = back - horn.gap - 0.01;
  const slice = (y: number): RockSection => {
    const up = clamp(y / horn.height), down = clamp(-y / root);
    const s = 1 - (boxy ? 0.3 : 0.8) * up ** (boxy ? 1.7 : 1.5) + 0.12 * down;
    const b = lerp(back * s, wall, smoothstep(0, clamp(0.04 / root, 0.12, 0.4), down));
    const f = lerp(front * s, wall + 0.02, smoothstep(0.1, 1.1, down));
    return { y, outline: hull.map(([x, z]): Vec2 => [x * s + (horn.lean ?? 0) * y, lerp(b, f, (z - back) / (front - back))]) };
  };
  return [1, 0.8, 0.62, 0.46, 0.34, 0.24, 0.16, 0.1, 0.05].map((t) => slice(-root * t)).concat([0, 0.18, 0.36, 0.52, 0.68, 0.84, 1].map((t) => slice(horn.height * t)));
}

const rocks = new WeakMap<Horn, Rock>();
/** The horn as solid rock. */
export function hornRock(horn: Horn): Rock {
  let rock = rocks.get(horn);
  if (!rock) rocks.set(horn, (rock = rockFromSections(hornSections(horn))));
  return rock;
}

/** Nominal (laid flat) sewn sling lengths to choose from; the loop is twice this round. */
export const HORN_SLINGS = [0.6, 1.2, 2.4] as const;

/** Widest angle between the strands at the carabiner. At 60° each carries 58% of the load; it climbs quickly beyond. */
export const MAX_STRAND_ANGLE = (60 * Math.PI) / 180;

const STRIP = WEBBING.dyneema;
/** Sling centreline to rock. */
const LIFT = STRIP.b + 0.0012;
export type HornFit =
  | { fits: true; sling: number; /** Angle between the strands at the carabiner. */ angle: number; girth: number }
  | { fits: false; reason: "too-big" | "no-gap"; girth: number };

/** The shortest sling that goes round the horn with a sensible strand angle, or why none does. */
export function fitHornSling(horn: Horn, slings: readonly number[] = HORN_SLINGS, maxAngle = MAX_STRAND_ANGLE): HornFit {
  const hull = convexHull(horn.outline);
  const girth = hull.reduce((l, p, i) => l + Math.hypot(p[0] - hull[(i + 1) % hull.length][0], p[1] - hull[(i + 1) % hull.length][1]), 0);
  if (horn.gap < 2 * STRIP.b + 0.002) return { fits: false, reason: "no-gap", girth };
  for (const sling of [...slings].sort((a, b) => a - b)) {
    const h = loaded(horn, sling);
    if (h && h.angle <= maxAngle) return { fits: true, sling, angle: h.angle, girth };
  }
  return { fits: false, reason: "too-big", girth };
}

interface Loaded {
  /** Closed sling centreline: the strand round the rock, then under the carabiner's bar. */
  points: Vec3[];
  across: Vec3[];
  bar: Vec3;
  angle: number;
  /** How many of the points belong to the strand; the rest are under the bar. */
  strand: number;
  taut: TautLoop;
}

const BAR_R = narrowWrap(STRIP);
/** Strand ends: one comes down in front of the bar, one behind it. */
const ENDS = [[0, 0, BAR_R], [0, 0, -BAR_R]] as const satisfies readonly [Vec3, Vec3];
const underBar = (bar: Vec3): Vec3[] =>
  Array.from({ length: 11 }, (_, i): Vec3 => {
    const t = (Math.PI * (i + 1)) / 12;
    return [bar[0], bar[1] - BAR_R * Math.sin(t), bar[2] - BAR_R * Math.cos(t)];
  });

const cache = new WeakMap<Horn, Map<number, Loaded | null>>();

/** The sling weighted: the shortest loop behind the horn and through the carabiner. Null if it is too short. */
export function loaded(horn: Horn, sling: number): Loaded | null {
  let bySling = cache.get(horn);
  if (!bySling) cache.set(horn, (bySling = new Map()));
  const hit = bySling.get(sling);
  if (hit !== undefined) return hit;
  const hull = convexHull(horn.outline);
  const zs = hull.map((p) => p[1]);
  const seat: Vec3 = [0, 0, Math.min(...zs) - LIFT];
  // It hangs clear in front of the rock.
  const front = Math.max(...zs) + BAR_R + carabinerPoints("offset-d").rodDepth;
  const barAt = (d: number): Vec3 => [0, -d, front];
  const rock = hornRock(horn);
  const taut = tautLoopOfLength((bar) => tautLoop(rock, seat, [1, 0, 0], bar, ENDS, LIFT), barAt, sling * 2 - Math.PI * BAR_R);
  const result = taut && {
    points: [...taut.loop.points, ...underBar(taut.bar)],
    across: [...bandAcross(taut.loop, taut.loop.points), ...UNDER_ACROSS],
    bar: taut.bar,
    angle: taut.loop.angle,
    strand: taut.loop.points.length,
    taut: taut.loop,
  };
  bySling.set(sling, result);
  return result;
}

/** An outline from its front right corner round the back to its front left. */
function roundTheBack(outline: readonly Vec2[]): Vec2[] {
  const n = outline.length;
  const pick = (s: 1 | -1) => outline.reduce((m, p, i) => (p[0] * s + p[1] * 0.35 > outline[m][0] * s + outline[m][1] * 0.35 ? i : m), 0);
  const from = pick(1), to = pick(-1);
  const way = (step: 1 | -1) => {
    const out: Vec2[] = [];
    for (let i = from; ; i = (i + step + n) % n) {
      out.push(outline[i]);
      if (i === to) return out;
    }
  };
  const [a, b] = [way(1), way(-1)];
  const mean = (l: readonly Vec2[]) => l.reduce((s, p) => s + p[1], 0) / l.length;
  return mean(a) < mean(b) ? a : b;
}

const UNDER_ACROSS = Array.from({ length: 11 }, (): Vec3 => [1, 0, 0]);

/** Which way the band's width lies: flat to the rock, then turning evenly down each free strand to lie along the bar. */
export function bandAcross({ normals, contact: [first, last] }: TautLoop, points: readonly Vec3[]): Vec3[] {
  const n = points.length;
  const square = (a: Vec3, d: Vec3) => vNorm(vSub(a, vScale(d, vDot(a, d))));
  return points.map((_, i) => {
    const d = vNorm(vSub(points[Math.min(n - 1, i + 1)], points[Math.max(0, i - 1)]));
    // Even out the facets.
    const flat = vNorm([-3, -2, -1, 0, 1, 2, 3].map((k) => normals[clamp(i + k, first, last)]).reduce(vAdd));
    const across = vNorm(vCross(flat, d));
    const free = i < first ? 1 - i / first : i > last ? (i - last) / (n - 1 - last) : 0;
    return free ? square(vLerp(across, [across[0] < 0 ? -1 : 1, 0, 0], free), d) : across;
  });
}

/** A path with its corners eased into curves, about 5 cm long: slack webbing takes no sharp bend. */
function eased(path: readonly Vec3[]): Vec3[] {
  let p = pointsAt(path, Array.from({ length: 121 }, (_, i) => i / 120));
  const passes = Math.ceil((0.02 / (lengths(p).at(-1)! / 120)) ** 2) + 1;
  for (let k = 0; k < Math.min(40, passes); k++) p = p.map((q, i) => (i && i < 120 ? vLerp(q, vLerp(p[i - 1], p[i + 1], 0.5), 0.6) : q));
  return p;
}

/**
 * The loop held open by two hands at height `y`: round the back it follows
 * the horn's outline at a distance, and from the hands it hangs in an easy
 * curve to the carabiner. `spare` is the length to give it.
 */
export function held(
  horn: Horn, y: number, open: number, bar: Vec3, length: number, fractions: readonly number[],
  lift = LIFT, ends: readonly [Vec3, Vec3] = ENDS,
): { points: Vec3[]; bar: Vec3 } {
  const outline = growOutline(convexHull(horn.outline), lift + open);
  const front = Math.max(...outline.map((p) => p[1]));
  const shift = (horn.lean ?? 0) * y;
  // Left to right, as the taut loop runs.
  const back = roundTheBack(outline).reverse().map(([x, z]): Vec3 => [x + shift, y, z]);
  const build = (fall: number) => {
    const c: Vec3 = [shift, y - fall, bar[2]];
    const side = (p: Vec3, end: Vec3) => {
      const via: Vec3 = [p[0], y - fall * 0.22, front + 0.03];
      return Array.from({ length: 24 }, (_, i): Vec3 => {
        const t = (i + 1) / 24;
        return vLerp(vLerp(p, via, t), vLerp(via, end, t), t);
      });
    };
    const first = side(back[0], vAdd(c, ends[0])).reverse();
    return { bar: c, points: eased([...first, ...back, ...side(back[back.length - 1], vAdd(c, ends[1]))]) };
  };
  const { bar: at, points } = build(secant((f) => polylineLength(build(f).points) - length, length * 0.3, length * 0.4, 4));
  return { bar: at, points: pointsAt(points, fractions) };
}

export type HornPhase = "raise" | "drop" | "settle" | "tension";
export const HORN_PHASES = spans<HornPhase>([["raise", 2], ["drop", 3], ["settle", 2.5], ["tension", 1.5]]);

export interface HornPlacementOptions {
  horn?: Horn;
  /** Nominal sling length. Left out, the shortest that fits is used. */
  sling?: number;
  /** Where the hands flick the loop over from. Left out, they hold it open above the tip and let it down. */
  toss?: Toss;
}

export interface HornPlacementState {
  /** False if no sling goes round this horn: then nothing is drawn. */
  fit: HornFit;
  /** Sling centreline, closed; circumference 2 × nominal length throughout. */
  sling: Vec3[];
  /** Direction the webbing's width lies along at each point. */
  slingAcross: Vec3[];
  /** Carabiner hanging in the sling, narrow end up, flat to the rock. Null when nothing fits. */
  carabiner: Pose | null;
  tension: number;
}

/** Hold the loop open above the tip, drop it over, let it down into the notch, and weight it until it draws tight. */
export function hornPlacement(progress: number, opts: HornPlacementOptions = {}): PlacementFrame<HornPhase, HornPlacementState> {
  const horn = opts.horn ?? HORN_EXAMPLES.spike;
  const fit = fitHornSling(horn, opts.sling ? [opts.sling] : HORN_SLINGS);
  return timelineFrame<HornPhase, HornPlacementState>(HORN_PHASES, progress, (at) => {
    if (!fit.fits) return { state: { fit, sling: [], slingAcross: [], carabiner: null, tension: 0 } };
    const taut = loaded(horn, fit.sling)!;
    const raise = easeInOut(at("raise")), drop = easeInOut(at("drop")), settle = easeInOut(at("settle")), tension = easeInOut(at("tension"));
    // Over the tip, then down to just above the notch, then into it as it is weighted.
    const above = horn.height + 0.05, rest = Math.min(0.03, horn.height * 0.25);
    const y = lerp(above, rest, drop) * (1 - settle) + 0.002 * settle;
    // Never so wide that the back of the loop would not go down behind the horn.
    const spare = Math.max(0.0005, Math.min(0.02, horn.gap - 2 * STRIP.b - 0.0015));
    const open = lerp(lerp(Math.max(spare, 0.014 + Math.abs(horn.lean ?? 0) * above), spare, drop), 0.0008, settle);
    const tight = clamp(0.35 * settle + 0.65 * tension);
    const along = lengths(taut.points.slice(0, taut.strand));
    const length = along[along.length - 1];
    const fractions = along.map((l) => l / length);
    const rock = hornRock(horn);
    // Slack curve and taut line are matched point for point; the curve is given what keeps the length exact.
    const { toss } = opts, thrown = 0.45 * at("raise") + 0.55 * at("drop");
    const mix = (give: number) => {
      const loose = toss && thrown < 1 ? tossed(thrown, horn, toss, held(horn, rest, spare, taut.bar, give, fractions), give, fractions, ENDS) : held(horn, y, open, taut.bar, give, fractions);
      const points = loose.points.map((p, i) => vLerp(p, taut.points[i], tight)).map((p, i) => ((tight > 0 || toss) && i > 0 && i < taut.strand - 1 ? rock.push(p, LIFT) : p));
      return { points, bar: vLerp(loose.bar, taut.bar, tight) };
    };
    const now = tight >= 1 ? { points: taut.taut.points, bar: taut.bar } : mix(secant((g) => polylineLength(mix(g).points) - length, length, length * 1.01, 6));
    const away = vScale([0, -0.1, 0.22], toss ? 0 : 1 - raise);
    const strand = now.points.map((p) => vAdd(p, away)), bar = vAdd(now.bar, away);
    const carabiner: Pose = { position: vSub(bar, narrowRod()), orientation: QUAT_IDENTITY };
    const holding = at("settle") < 1;
    // Hands at the two widest points of the loop.
    const hands = toss && (thrown < 1 ? tossed(thrown, horn, toss, held(horn, rest, spare, taut.bar, length, fractions), length, fractions, ENDS) : null);
    const on = toss && handsOn({ points: strand, bar });
    const side = (s: 1 | -1) =>
      toss
        ? grip(hands ? hands[s < 0 ? "left" : "right"] : strand[on![s < 0 ? 0 : 1]], [0, 0, -1], [0, 1, 0], "grip")
        : grip(strand.reduce((m, p) => (p[0] * s > m[0] * s ? p : m)), [-s, 0, 0], [0, 1, 0.2], "grip");
    return {
      state: { fit, sling: [...strand, ...underBar(bar)], slingAcross: tight >= 1 ? taut.across : [...bandAcross(taut.taut, strand), ...UNDER_ACROSS], carabiner, tension },
      left: holding ? side(-1) : null,
      right: holding ? side(1) : grip(carabiner.position, [0, 0, -1], [0, -1, 0], "grip"),
    };
  });
}
