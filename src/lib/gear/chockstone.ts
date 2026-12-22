/**
 * Cordelette threaded behind a wedged chockstone and tied to a figure-eight
 * master point: the last belay, on this one piece.
 *
 * FRAME (metres). Middle of the stone at the origin, +Z out of the crack, +Y
 * up, the crack's side walls on +-X.
 *
 * RIGGING. One loop of cord is pushed down behind the stone, so that a bight
 * hangs out below and the other stays on top. The two bights are brought
 * together in front and tied as one: two separate strands go round the stone,
 * and the knot leaves two loops for the belay carabiner.
 */

import { clamp, easeInOut, lerp, secant, smoothstep, spans, vAdd, vLerp, vNorm, vScale, vSub } from "./math";
import { carabinerBar } from "./carabiner";
import { figureEight, partOf, pathLength, type FigureEight } from "./figureEight";
import { CORDELETTE_RADIUS } from "./sling";
import { lengths, pointsAt, rockFromSections, tautLoop, tautLoopOfLength, type Rock, type RockSection } from "./taut";
import { grip, timelineFrame } from "./timeline";
import { MAX_STRAND_ANGLE } from "./horn";
import type { PlacementFrame, Vec2, Vec3 } from "./types";

export interface Chockstone {
  /** Wall to wall, front to back, top to bottom. */
  width: number;
  depth: number;
  height: number;
  /** Clear space behind the stone at its narrowest. */
  gap: number;
}

export const CHOCKSTONE: Chockstone = { width: 0.8, depth: 0.5, height: 0.44, gap: 0.07 };

/** Angular boulder section, (z, y) in halves. */
const FACETS: readonly Vec2[] = [
  [1, 0.12],
  [0.8, 0.72],
  [0.2, 1],
  [-0.5, 0.92],
  [-1, 0.42],
  [-0.94, -0.35],
  [-0.4, -0.96],
  [0.42, -0.9],
];

/** Slices across the crack from wall to wall: `y` is the position along X, outlines are (z, y). */
export function chockstoneSections(stone: Chockstone): RockSection[] {
  return [-0.5, -0.36, -0.18, 0, 0.2, 0.38, 0.5].map((x, i) => {
    const s = [0.72, 0.93, 0.98, 1, 1.02, 0.86, 0.7][i];
    const tip = [0.16, 0.03, 0.05, 0, -0.06, 0.02, -0.14][i];
    return { y: x * stone.width, outline: FACETS.map(([z, y]): Vec2 => [(z * s * stone.depth) / 2, ((y * s + tip) * stone.height) / 2]) };
  });
}

// The rock code stacks slices along y; the stone's lie along x. Turn the axes round, and back.
const inward = (p: Vec3): Vec3 => [p[2], p[0], p[1]];
const outward = (p: Vec3): Vec3 => [p[1], p[2], p[0]];

const rocks = new WeakMap<Chockstone, Rock>();

export function chockstoneRock(stone: Chockstone): Rock {
  const hit = rocks.get(stone);
  if (hit) return hit;
  const rock = rockFromSections(chockstoneSections(stone));
  const turned: Rock = {
    push: (p, lift) => {
      const a = inward(p), b = rock.push(a, lift);
      return a === b ? p : outward(b);
    },
    normal: (p) => outward(rock.normal(inward(p))),
    cut: (o, n) => rock.cut(inward(o), inward(n)).map(outward),
  };
  rocks.set(stone, turned);
  return turned;
}

/** Cord lengths to choose from, metres, before tying. */
export const CORDS = [6, 7, 8] as const;
/** What the double fisherman's that joins the loop uses. */
const JOIN = 0.45;

const R = CORDELETTE_RADIUS;
const BAR = carabinerBar("hms", "narrow");
/** The way the belay pulls: down, and out from the stone. */
const PULL = vNorm([0, -1, 0.45]);
const LIFT = R + 0.0008;

export type ChockstoneFit =
  | { fits: true; /** Cord used, metres. */ cord: number; /** Between the upper and lower strands at the knot. */ angle: number }
  | { fits: false; reason: "no-gap" | "too-big" };

export interface ChockstoneRig {
  /** Two strands round the stone, each from the knot over the top, behind and back under to the knot. */
  strands: [Vec3[], Vec3[]];
  contact: [number, number];
  knot: FigureEight;
  /** Top of the knot, where the strands meet. */
  knotAt: Vec3;
  angle: number;
}

const rigs = new WeakMap<Chockstone, Map<number, ChockstoneRig | null>>();

/** A loop of this much cord weighted, or null if it cannot go round. */
export function chockstoneRig(stone: Chockstone = CHOCKSTONE, cord: number = CORDS[1]): ChockstoneRig | null {
  let byCord = rigs.get(stone);
  if (!byCord) rigs.set(stone, (byCord = new Map()));
  let rig = byCord.get(cord);
  if (rig === undefined) byCord.set(cord, (rig = buildRig(stone, cord - JOIN)));
  return rig;
}

function buildRig(stone: Chockstone, loop: number): ChockstoneRig | null {
  const knot = figureEight(R, BAR.half);
  const inKnot = knot.strands.reduce((l, s) => l + pathLength(s), 0);
  const each = (loop - inKnot) / 2;
  if (each <= 0) return null;
  const rock = chockstoneRock(stone);
  const lane = R * 1.03;
  const wrap = (x: number) => (bar: Vec3) =>
    // Front bight's strand goes over the top, back bight's comes from below.
    tautLoop(rock, [x, 0, -stone.depth / 2 - LIFT], [x, 1, -stone.depth / 2 - LIFT], bar, [[0, 0, lane], [0, 0, -lane]], LIFT);
  const found = [-lane, lane].map((x) => tautLoopOfLength(wrap(x), (d) => vAdd([x, 0, 0], vScale(PULL, d)), each));
  const [a, b] = found;
  if (!a || !b) return null;
  // Upper strand first.
  const upFirst = (pts: Vec3[]) => (pts[Math.floor(pts.length * 0.3)][1] > pts[Math.floor(pts.length * 0.7)][1] ? pts : [...pts].reverse());
  const n = Math.max(a.loop.points.length, b.loop.points.length);
  const same = (pts: Vec3[]) => (pts.length === n ? pts : partOf(pts, 1, n));
  return {
    strands: [same(upFirst(a.loop.points)), same(upFirst(b.loop.points))],
    contact: a.loop.contact,
    knot,
    knotAt: vLerp(a.bar, b.bar, 0.5),
    angle: Math.max(a.loop.angle, b.loop.angle),
  };
}

/** The shortest cord that goes round and leaves a sensible angle, or why none does. */
export function fitChockstone(stone: Chockstone = CHOCKSTONE, cords: readonly number[] = CORDS): ChockstoneFit {
  // A bight of cord has to go down behind it.
  if (stone.gap < 4 * R) return { fits: false, reason: "no-gap" };
  for (const cord of [...cords].sort((a, b) => a - b)) {
    const rig = chockstoneRig(stone, cord);
    if (rig && rig.angle <= MAX_STRAND_ANGLE) return { fits: true, cord, angle: rig.angle };
  }
  return { fits: false, reason: "too-big" };
}

export type ChockstonePhase = "offer" | "thread" | "gather" | "tie" | "tension";
export const CHOCKSTONE_PHASES = spans<ChockstonePhase>([["offer", 1], ["thread", 4], ["gather", 2.5], ["tie", 3.5], ["tension", 1.5]]);

export interface ChockstoneState {
  fit: ChockstoneFit;
  /** The two strands round the stone, up to the knot. */
  strands: Vec3[][];
  /** The four strands through the knot as far as it is tied, in the placement frame. */
  knot: Vec3[][];
  /** Middle of the bar of a carabiner hanging in the master loops, once tied. */
  masterPoint: Vec3 | null;
}

/**
 * Hold the doubled cord above the stone, feed one end down behind until it
 * comes out below, bring both ends together in front, tie them, and weight it.
 */
export function chockstonePlacement(progress: number, stone: Chockstone = CHOCKSTONE): PlacementFrame<ChockstonePhase, ChockstoneState> {
  const fit = fitChockstone(stone);
  return timelineFrame<ChockstonePhase, ChockstoneState>(CHOCKSTONE_PHASES, progress, (at) => {
    const rig = fit.fits ? chockstoneRig(stone, fit.cord) : null;
    if (!rig) return { state: { fit, strands: [], knot: [], masterPoint: null } };
    const offer = easeInOut(at("offer")), thread = at("thread"), gather = easeInOut(at("gather")), tie = at("tie"), tension = easeInOut(at("tension"));
    const rock = chockstoneRock(stone);
    const slack = (1 - tension) * (stone.gap > 0.03 ? 0.012 : 0.004);
    const strands = rig.strands.map((taut, k) => {
      const s = lengths(taut), total = s[s.length - 1];
      const fractions = s.map((l) => l / total);
      // Threading: the leading end runs along the finished line, a little off the rock; the rest hangs in front.
      const lead = lerp(0.16, 0.985, thread);
      const hold: Vec3 = [taut[0][0], stone.height * 0.62, stone.depth * 0.62];
      const over = pointsAt(taut, fractions.map((f) => f * lead)).map((p) => rock.push(p, LIFT + slack));
      const away = vScale([0, 0.12, 0.25], 1 - offer);
      const held = 1 - gather, settled = gather * (0.7 + 0.3 * tension);
      // `spare` cord hangs in front, from the hand that feeds it or, once gathered, as slack in both strands.
      const shape = (spare: number) =>
        taut.map((t, i): Vec3 => {
          const f = fractions[i];
          const front = 1 - smoothstep(0, 0.2, f);
          const belly = Math.sin(Math.PI * clamp(f / 0.3)) ** 2 + gather * Math.sin(Math.PI * clamp((f - 0.7) / 0.3)) ** 2;
          let p = vLerp(vLerp(over[i], hold, held * front), t, settled);
          p = vAdd(p, vScale([0, -0.9, 0.45], spare * belly));
          p = vAdd(p, away);
          return i > 0 && i < taut.length - 1 && offer >= 1 ? rock.push(p, LIFT + slack * 0.5) : p;
        });
      if (tension >= 1) return taut;
      return shape(Math.max(0, secant((x) => lengths(shape(x)).at(-1)! - total, 0.3, 0.4, 4)));
    });
    const place = (p: Vec3) => vAdd(rig.knotAt, vSub(p, rig.knot.top));
    // Tying: the ends are led along the path of the knot.
    const tied = easeInOut(tie);
    const knot = tied > 0 ? rig.knot.strands.map((q) => (tied < 1 ? partOf(q, tied) : q).map(place)) : [];
    const tip = tied > 0 && tied < 1 ? place(pointsAt(rig.knot.middle, [clamp(tied * 1.4)])[0]) : null;
    const end = strands[0][strands[0].length - 1], start = strands[0][0];
    const seat = place(rig.knot.seat);
    const back: Vec3 = [0, 0, -1], up: Vec3 = [0, 1, 0];
    return {
      state: { fit, strands, knot, masterPoint: tied >= 1 ? seat : null },
      left: tension >= 1 ? null : grip(tied > 0 ? place(rig.knot.top) : gather > 0 ? start : [0, stone.height * 0.62, stone.depth * 0.62], back, up, "grip"),
      right: tension >= 1 ? null : grip(tip ?? (tied >= 1 ? seat : end), back, [0, -1, 0], tied >= 1 ? "pull-rope" : "grip"),
    };
  });
}
