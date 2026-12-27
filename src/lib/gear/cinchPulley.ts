/**
 * Progress capture on a waisted boulder: a sling girth-hitched round the waist
 * and drawn tight, with the pulley on its locker hanging from it. The boulder
 * holds the sling by its shape (see cinch), so neither the second's fall nor
 * the leader climbing past can pull it off.
 *
 * THE HITCH. The sling goes round the rock doubled. One end, the eye, stays in
 * front; the other, the tail, comes round to meet it, goes through and hangs
 * down over the eye's lower strand. Weight on the tail draws the loop shut.
 *
 * METHOD. The limp sling is lifted over the top of the rock and let down behind
 * it, an end in each fist (see slingOver). One end goes through the other, and
 * is pulled: until then what lies in front of the rock sags. Whatever the loop
 * round the rock gives up goes into the tail, so the sling keeps its length.
 *
 * THE LINE. The rope runs along the crest past one side of the boulder. The
 * rig lies along the pull on it (see ridgeRope), and the hitch sits where the
 * leader's pull will not work the sling round the rock, as near to the
 * second's side as that allows. A falling second pulls so nearly along the
 * crest that the sling does slip round a little before it bites.
 *
 * Same frame as the horn: origin at the sling line, +Y straight up. The hitch
 * is worked out facing +Z and then turned to its place round the boulder.
 */

import { CINCH_LIFT, cinchHold, RIDGE_BOULDER, waistedBoulder, type CinchHold } from "./cinch";
import { narrowWrap } from "./draw";
import { hornRock, hornSections, type Horn } from "./horn";
import { DEG, bisect, clamp, easeInOut, lerp, quatAxisAngle, quatMul, quatRotate, smoothstep, spans, vAdd, vCross, vDist, vDot, vLerp, vNorm, vScale, vSub } from "./math";
import { clipping, PULLEY, PULLEY_PHASES, camAngleOnRope, pulleyPlacement, pulleyRope, type PulleyPhase, type PulleyState, type Threading } from "./progressCapture";
import { bearing, creepAngle, crestRope, lockerAt, pulleyAt, ridgeRopePath, rigTurn, seatFrom, settle, swingTowards, type RidgeRope } from "./ridgeRope";
import { WEBBING } from "./sling";
import { HELD, NODES, slingOver, widthsOf, type Climber, type Over } from "./slingOver";
import { drawnRock, edgesOf, lengths, type Drawn } from "./taut";
import { grip, timelineFrame } from "./timeline";
import type { GripPoint, PhaseSpan, PlacementFrame, Vec2, Vec3 } from "./types";
import { convexHull, depthInside, growOutline, wrapOutline } from "./wrap";

export const CINCH_BOULDER: Horn = waistedBoulder(RIDGE_BOULDER);
export const CINCH_SLINGS = [0.6, 1.2, 1.8, 2.4] as const;

const STRIP = WEBBING.dyneema;
/** The two strands lie edge to edge round the rock: half the distance between them. */
const PAIR = STRIP.a + 0.0004;
const BAR_R = narrowWrap(STRIP);
/** The eye round the tail: how far past the hitch it reaches, how far it stands open and how far off the rock. */
const EYE = { past: 0.009, open: 0.0118, over: 0.0036 };
/** How far the weight draws the hitch down below the waist. */
const DIP = 0.012;
/** Or, on a horn, how far under it the hitch lies, and how far off the rock. */
const UNDER = 0.055, FLAT = 0.0075;
/** The tail from the hitch down to the locker: long enough for the gate, short enough for nothing to swing. */
const TAIL = { least: 0.05, most: 0.7 };
/** Limp, the sling sags in front of the rock over this share of the way round on either side of the hitch, and this much of its slack stands off the rock instead. */
const SAG = { share: 0.38, off: 0.25 };
/** How far short of the eye the tail's end is when it has come all the way round. */
const SHORT = 0.022;

const UP: Vec3 = [0, 1, 0];
const mix = (a: Vec3, b: Vec3, t: number) => vNorm(vLerp(a, b, t));

/** Where the tail comes out through the eye, from the hitch, and where it turns to its load. */
const OUT_AT: Vec3 = [0.004, -0.0005, 0.0025], TURN_AT: Vec3 = [0.0085, 0, 0.011];
/** From the turn on it runs straight after this far. */
const EASED = 0.03;
/** Path of the tail through the eye and off along `lie`: under the bend of the eye, out, and over whatever strand lies that way. */
function throughEye(lie: Vec3) {
  const end = vAdd(TURN_AT, vScale(lie, EASED));
  const points: Vec3[] = [[0, 0, 0], ...Array.from({ length: 13 }, (_, i) => vLerp(vLerp(OUT_AT, TURN_AT, i / 12), vLerp(TURN_AT, end, i / 12), i / 12))];
  const at = lengths(points);
  return { points, at, length: at[at.length - 1], end };
}

/** How the tail lies: along its load, and which way its width goes. */
interface Tail {
  lie: Vec3;
  width: Vec3;
  /** Pulled down, the hitch lies on the rock this far under the sling line, its strands running down into it. Left out, it is pulled out. */
  under?: number;
}

interface Track {
  /** Round the rock, hitch to hitch. */
  loop: number;
  hitch: Vec3;
  tail: Tail;
  through: number;
  /** The longest straight run round the back, as distances from the hitch: where the sewn overlap goes. */
  flat: [number, number];
  /** Middle of the doubled sling, and which way is off the rock, at `s` from the hitch round to the hitch and on down the tail. `up`: from one strand to the other, where that is not plumb. */
  at(s: number): { p: Vec3; out: Vec3; up?: Vec3 };
  /** Where it is loose: a strand moved off the rock. */
  clear?: (p: Vec3) => Vec3;
}

/** Height of the ground under a point, in the frame of the rock the sling goes round. */
export type Ground = (p: Vec3) => number;

/** A loose sling is kept this much further off than a tight one. */
const MARGIN = 0.0006;

/** The rock the sling goes round, in the hitch's frame: its outline at the sling line, and a point moved clear of all of it. */
interface Block {
  outline: readonly Vec2[];
  clear: (p: Vec3, more?: number) => Vec3;
  /** Half its size along a level direction, where that is widest from the sling line up. */
  half: (way: Vec3) => number;
  top: number;
}

/** The sling's way round the rock, hitch in front, with as much in it as if it stood `open` off the rock all round. */
function track({ outline: rock, clear }: Pick<Block, "outline" | "clear">, open: number, tail: Tail): Track {
  if (open <= 0) return level(rock, 0, tail);
  const off = SAG.off * open, long = level(rock, open, tail).loop, base = level(rock, off, tail);
  // Every half centimetre, so that it can bend anywhere.
  const n = Math.ceil(base.loop / 0.005), spots = Array.from({ length: n + 1 }, (_, i) => base.at((i / n) * base.loop));
  const sagged = (deep: number) => spots.map(({ p }, i): Vec3 => {
    const u = i / n, v = Math.min(u, 1 - u) / SAG.share;
    return v >= 1 || v <= 0 ? p : clear([p[0], p[1] - deep * Math.sin(Math.PI * v) ** 2, p[2]]);
  });
  const line = sagged(bisect((d) => lengths(sagged(d)).at(-1)! - long, 0, 0.4, 24));
  const s = lengths(line), loop = s[n];
  return {
    ...base,
    loop,
    clear: (p) => clear(p, -MARGIN),
    flat: [base.flat[0] * (loop / base.loop), base.flat[1] * (loop / base.loop)],
    at(d) {
      if (d > loop) return base.at(base.loop + d - loop);
      if (d < 0) return { p: vAdd(line[0], vScale(vNorm(vSub(line[1], line[0])), d)), out: [0, 0, 1] };
      let lo = 0, hi = n;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (s[m] <= d) lo = m;
        else hi = m;
      }
      const t = (d - s[lo]) / (s[hi] - s[lo] || 1);
      return { p: vLerp(line[lo], line[hi], t), out: mix(spots[lo].out, spots[hi].out, t) };
    },
  };
}

/** The same all at one height, standing evenly off the rock. */
function level(rock: readonly Vec2[], open: number, tail: Tail): Track {
  const outline = growOutline(convexHull(rock), CINCH_LIFT + open);
  const front = Math.max(...outline.map((p) => p[1]));
  const opening = (z: number) => {
    const { points } = wrapOutline(outline, [0, z]);
    const [a, b] = [points[0], points[points.length - 1]].map((p) => vNorm([p[0], 0, p[1] - z]));
    return Math.acos(clamp(vDot(a, b), -1, 1));
  };
  // The strands pull evenly on the hitch at 120 degrees to one another and to the tail.
  const z = tail.under ? FLAT : bisect((d) => (2 * Math.PI) / 3 - opening(front + d), 0.0005, 0.3, 24);
  const hitch: Vec3 = [0, -(tail.under ?? DIP), front + z];
  const { points, normals } = wrapOutline(outline, [0, hitch[2]], [0, hitch[2]], 0.004);
  const solid = (p: Vec2): Vec3 => [p[0], 0, p[1]];
  // To the right first, round the back, and in from the left.
  const right = points[0][0] > 0;
  const order = points.map((_, i) => (right ? i : points.length - 1 - i));
  const line = [hitch, ...order.map((i) => solid(points[i])), hitch];
  const outs: Vec3[] = [[0, 0, 1], ...order.map((i) => solid(normals[i])), [0, 0, 1]];
  const s = lengths(line);
  const loop = s[s.length - 1];
  const eye = throughEye(tail.lie);
  let flat: [number, number] = [loop / 2, loop / 2];
  for (let i = 1, j = 1; i < line.length - 1; i++) {
    if (vDot(outs[i], outs[j]) < 0.9999) j = i;
    if (s[j] > loop * 0.25 && s[i] < loop * 0.75 && s[i] - s[j] > flat[1] - flat[0]) flat = [s[j], s[i]];
  }
  return {
    loop,
    hitch,
    tail,
    through: eye.length,
    flat,
    at(d) {
      // On past the hitch, straight.
      if (d < 0) return { p: vAdd(hitch, vScale(vNorm(vSub(line[1], hitch)), d)), out: [0, 0, 1] };
      if (d > loop) {
        const t = d - loop;
        if (t >= eye.length) return { p: vAdd(hitch, vAdd(eye.end, vScale(tail.lie, t - eye.length))), out: [0, 0, 1] };
        let k = 1;
        while (eye.at[k] < t) k++;
        return { p: vAdd(hitch, vLerp(eye.points[k - 1], eye.points[k], (t - eye.at[k - 1]) / (eye.at[k] - eye.at[k - 1]))), out: [0, 0, 1] };
      }
      let lo = 0, hi = s.length - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (s[m] <= d) lo = m;
        else hi = m;
      }
      const t = (d - s[lo]) / (s[hi] - s[lo] || 1);
      return { p: vLerp(line[lo], line[hi], t), out: mix(outs[lo], outs[hi], t) };
    },
  };
}

interface Laid {
  points: Vec3[];
  across: Vec3[];
  length: number;
  /** Middle of the bend at the tail's end: where the locker's bar goes. */
  bar: Vec3;
  /** Middle of the eye's bend. */
  eye: Vec3;
}

const ENDS = 13;

/** The closed sling lying on the track from the eye at `from` to the tail's end at `to`. */
function lay(way: Track, from: number, to: number, fine: number): Laid {
  // Close together through the hitch and at the ends, wider round the back.
  const a = from + 0.06, b = to - fine;
  const spots = [
    ...Array.from({ length: 24 }, (_, i) => lerp(from, a, i / 24)),
    ...Array.from({ length: 110 }, (_, i) => lerp(a, b, i / 110)),
    ...Array.from({ length: 101 }, (_, i) => lerp(b, to, i / 100)),
  ];
  // Only an eye that has reached the hitch is opened round the tail.
  const round = smoothstep(-0.12, -EYE.past, from);
  // Face to face down the tail, square to its width.
  const faces = vNorm(vCross(way.tail.width, way.tail.lie));
  const side = spots.map((s) => {
    const { p, out, up = UP } = way.at(s);
    const d = s - from;
    const eye = round * (1 - smoothstep(0.018, 0.046, d));
    // Edge to edge round the rock; face to face, across the locker's bar, down the tail.
    const turn = smoothstep(way.loop - 0.006, way.loop + 0.016, s);
    const apart = mix(up, faces, turn);
    const end = smoothstep(0.03, 0.004, to - s);
    const down = turn > 0 ? lerp(PAIR, STRIP.b + 0.0001, smoothstep(way.loop - 0.012, way.loop + 0.01, s)) : PAIR;
    return {
      p: vAdd(p, vScale(out, EYE.over * eye)),
      out,
      apart,
      half: lerp(lerp(down, BAR_R, end * turn), EYE.open, eye),
      turn,
      across: mix(up, way.tail.width, turn),
    };
  });
  const strand = (k: 1 | -1) => side.map((q) => vAdd(q.p, vScale(q.apart, k * q.half)));
  /** Half a turn from one strand to the other, going on past the end by `reach`. */
  const bend = (q: (typeof side)[number], along: Vec3, reach: number, k: 1 | -1) =>
    Array.from({ length: ENDS }, (_, i): Vec3 => {
      const t = (Math.PI * (i + 1)) / (ENDS + 1);
      return vAdd(q.p, vAdd(vScale(q.apart, k * q.half * Math.cos(t)), vScale(along, reach * Math.sin(t))));
    });
  const first = side[0], last = side[side.length - 1];
  const before = vNorm(vSub(side[side.length - 1].p, side[side.length - 3].p)), after = vNorm(vSub(side[0].p, side[1].p));
  const points = [...strand(1), ...bend(last, before, last.half, 1), ...strand(-1).reverse(), ...bend(first, after, lerp(first.half, 0.005, round), -1)].map(way.clear ?? ((p) => p));
  const n = points.length;
  const width = (q: (typeof side)[number], i: number, flat: Vec3, soft: number) => {
    const t = Math.sin((Math.PI * (i + 1)) / (ENDS + 1));
    return mix(q.across, flat, t * soft);
  };
  const raw = [
    ...side.map((q) => q.across),
    // A loose end stands on edge to turn; round a bar it lies flat.
    ...Array.from({ length: ENDS }, (_, i) => width(last, i, last.out, 1 - last.turn)),
    ...[...side].reverse().map((q) => q.across),
    // The eye lies flat over the tail.
    ...Array.from({ length: ENDS }, (_, i) => width(first, i, mix(first.out, after, round), 1)),
  ];
  const across = raw.map((w, i) => {
    const d = vNorm(vSub(points[(i + 1) % n], points[(i + n - 1) % n]));
    const flat = vSub(w, vScale(d, vDot(w, d)));
    return Math.hypot(...flat) > 0.05 ? vNorm(flat) : vNorm(vCross(d, side[0].out));
  });
  return { points, across, length: lengths([...points, points[0]]).at(-1)!, bar: last.p, eye: first.p };
}

export type CinchFit =
  | { fits: true; sling: number; /** Hitch to locker, once cinched. */ tail: number; /** Where the hitch sits, round from +Z towards +X, radians. */ bearing: number; hold: CinchHold }
  | { fits: false; reason: "slides-off" | "too-big" | "too-small"; hold: CinchHold };

const FINE = (tail: number) => 0.05 + tail;

/** Where the tail's end comes to, with the eye at the hitch and the loop `open` off the rock. */
function tailEnd(rock: Pick<Block, "outline" | "clear">, sling: number, open: number, fine: number, tail: Tail): { way: Track; to: number } {
  const way = track(rock, open, tail);
  let to = sling - EYE.past;
  for (let i = 0; i < 12; i++) {
    const over = (2 * sling - lay(way, -EYE.past, to, fine).length) / 2;
    to += over;
    if (Math.abs(over) < 1e-6) break;
  }
  return { way, to };
}
/** The locker's bar, given where the tail's end has come to. */
const barOf = (way: Track, to: number) => way.at(to).p;

const drawn = new WeakMap<Horn, Drawn>();
/** As it is drawn, which is what a sling that is still loose lies on. */
function solidOf(horn: Horn): Drawn {
  let rock = drawn.get(horn);
  if (!rock) drawn.set(horn, (rock = drawnRock(horn.edges ?? edgesOf(hornSections(horn).map(({ y, outline }) => outline.map(([x, z]): Vec3 => [x, y, z]))))));
  return rock;
}
/** Into the hitch's frame, facing +Z, from the boulder's; and back. */
function facing(boulder: Horn, angle: number): Block {
  const c = Math.cos(angle), s = Math.sin(angle), turn = spun(angle), solid = solidOf(boulder), lift = CINCH_LIFT + MARGIN;
  const sections = hornSections(boulder).filter((q) => q.y >= 0), lid = sections[sections.length - 1];
  return {
    outline: convexHull(boulder.outline).map(([x, z]): Vec2 => [x * c - z * s, x * s + z * c]),
    clear: (p, more = 0) => {
      const q = turn.out(p), r = solid.push(q, lift + more);
      if (r === q) return p;
      // Near a flat top the way out is up.
      return !boulder.edges && lid.y + lift + more - q[1] < vDist(q, r) && depthInside(convexHull(lid.outline), [q[0], q[2]]) > 0 ? turn.in([q[0], lid.y + lift + more, q[2]]) : turn.in(r);
    },
    half: (way) => Math.max(...sections.flatMap((q) => q.outline.map(([x, z]) => Math.abs(vDot(turn.in([x, 0, z]), way))))),
    top: solid.top,
  };
}
const spun = (angle: number) => {
  const q = quatAxisAngle(UP, angle), back = quatAxisAngle(UP, -angle);
  return { out: (p: Vec3) => quatRotate(q, p), in: (p: Vec3) => quatRotate(back, p), q };
};

/** How the tail lies in the hitch's frame, for a rig along `lie` in the boulder's: its width goes along the locker's bar. */
function tailAlong(lie: Vec3, rope: RidgeRope, angle: number): Tail {
  const turn = spun(angle);
  const bar = turn.in(quatRotate(rigTurn(lie, rope), [1, 0, 0]));
  return { lie: turn.in(lie), width: vDot(bar, [0, 1, 0.3]) < 0 ? vScale(bar, -1) : bar };
}

interface Layout {
  fit: CinchFit;
  /** Loop's stand-off with the tail's end only just round to the eye. */
  loosest: number;
  /** How the rig lies with nobody pulling, resting on the rock; and with the rope drawn straight. */
  rest: Vec3;
  run: Vec3;
  swing: number;
  /** Middle of the sewn overlap, from the eye along the sling. */
  sewn: number;
}

/** Half the size of what hangs in the tail, with a little room. */
const GIRTH = 0.034;

/** Hanging, the rig swings out only as far as the rock below makes it. */
function restingOn(boulder: Horn, angle: number, from: Vec3): Vec3 {
  const rock = hornRock(boulder), { out } = spun(angle);
  for (let tilt = 0; tilt < 90; tilt += 3) {
    const lie = out([0, -Math.cos(tilt * DEG), Math.sin(tilt * DEG)]), off = out([0, Math.sin(tilt * DEG), Math.cos(tilt * DEG)]);
    const clear = Array.from({ length: 12 }, (_, i) => vAdd(vAdd(from, vScale(lie, 0.02 * (i + 1) + 0.05)), vScale(off, -GIRTH)));
    if (clear.every((p) => rock.push(p, 0.004) === p)) return lie;
  }
  return out([0, 0, 1]);
}

const layouts = new WeakMap<Horn, Map<string, Layout>>();

/** Everything that stays put through the timeline: which sling, where its hitch goes, and how the rig comes to lie. */
function layoutOf(boulder: Horn, rope: RidgeRope, slings: readonly number[]): Layout {
  let known = layouts.get(boulder);
  if (!known) layouts.set(boulder, (known = new Map()));
  const key = JSON.stringify([rope, slings]);
  const hit = known.get(key);
  if (hit) return hit;
  const on = vNorm(vSub(rope.to, rope.from)).map((x) => Math.round(x * 1e4) / 1e4) as unknown as Vec3;
  const hold = cinchHold(boulder, { pulls: { leader: on, second: vScale(on, -1) } });
  const nothing = { loosest: 0, rest: [0, -1, 0], run: [0, -1, 0], swing: 0, sewn: 0 } as const;
  const solve = (): Layout => {
    if (!hold.holds) return { ...nothing, fit: { fits: false, reason: "slides-off", hold } };
    const plain: Tail = { lie: [0, 0, 1], width: UP };
    const loop = track(facing(boulder, 0), 0, plain).loop;
    // Out towards the rope to begin with.
    const middle = vLerp(rope.from, rope.to, 0.5);
    let short = false;
    for (const sling of [...slings].sort((a, b) => a - b)) {
      if (sling - loop < TAIL.least) {
        short = true;
        continue;
      }
      if (sling - loop > TAIL.most) continue;
      const fine = FINE(sling - loop);
      const side = Math.sign(near(bearing(rope.from) - bearing(middle)));
      let angle = bearing(middle), lie = vNorm([middle[0], 0, middle[2]] as Vec3), swing = 0;
      for (let i = 0; i < 4; i++) {
        const block = facing(boulder, angle), t = tailAlong(lie, rope, angle);
        const { way, to } = tailEnd(block, sling, 0, fine, t);
        const anchor = spun(angle).out(vAdd(way.hitch, TURN_AT));
        const settled = settle(anchor, vDist(barOf(way, to), vAdd(way.hitch, TURN_AT)), rope, { start: lie });
        ({ lie, swing } = settled);
        // Towards the second as far as the running rope lets it, with some of that in hand.
        angle = bearing(settled.pull) + side * (creepAngle() - SPARE);
      }
      const block = facing(boulder, angle);
      const { way, to } = tailEnd(block, sling, 0, fine, tailAlong(lie, rope, angle));
      const tail = to - way.loop;
      if (tail < TAIL.least) {
        short = true;
        continue;
      }
      const rest = restingOn(boulder, angle, spun(angle).out(vAdd(way.hitch, TURN_AT)));
      const hanging = tailAlong(rest, rope, angle);
      // Loose enough that the tail's end only just comes round to the eye.
      const loosest = bisect((o) => {
        const { way: w, to: end } = tailEnd(block, sling, o, fine, hanging);
        return w.loop - SHORT - end;
      }, 0, tail / 4, 20);
      return { fit: { fits: true, sling, tail, bearing: angle, hold }, loosest, rest, run: lie, swing, sewn: (way.flat[0] + way.flat[1]) / 2 + EYE.past };
    }
    return { ...nothing, fit: { fits: false, reason: short ? "too-big" : "too-small", hold } };
  };
  const layout = solve();
  known.set(key, layout);
  return layout;
}
/** Kept in hand of the angle at which the sling would creep. */
const SPARE = 10 * DEG;
const near = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

export const RIDGE_ROPE = crestRope();

export interface CinchOptions {
  boulder?: Horn;
  /** Nominal sling length. Left out, the shortest that fits is used. */
  sling?: number;
  /** Where the rope runs past the boulder. */
  line?: RidgeRope;
  /** What the sling comes down to where it is not held. */
  ground?: Ground;
  /** Who does it, in the boulder's frame. */
  climber?: Climber;
}

/** The shortest sling that girth-hitches round the waist and leaves a usable tail, and where its hitch goes, if the shape holds it at all. */
export const fitCinch = (boulder: Horn, { sling, line = RIDGE_ROPE }: Omit<CinchOptions, "boulder"> = {}): CinchFit => layoutOf(boulder, line, sling ? [sling] : CINCH_SLINGS).fit;

export type CinchPhase = "pass" | "girth" | "cinch";
/** `draw`: the rope comes tight between the climbers and swings the rig into line. */
export type CinchPulleyPhase = CinchPhase | PulleyPhase | "draw";
export const CINCH_PHASES = spans<CinchPhase>([["pass", 4], ["girth", 2.5], ["cinch", 3]]);
const weight = (n: PulleyPhase) => {
  const { start, end } = PULLEY_PHASES.find((p) => p.name === n)!;
  return (end - start) * 17;
};
export const CINCH_PULLEY_PHASES: readonly PhaseSpan<CinchPulleyPhase>[] = spans<CinchPulleyPhase>([
  ["pass", 5], ["girth", 3], ["cinch", 3.5],
  ...PULLEY_PHASES.flatMap((p): [CinchPulleyPhase, number][] => (p.name === "run" ? [["draw", 3], ["run", weight("run")]] : [[p.name, weight(p.name)]])),
]);

export interface CinchState {
  /** False if the shape does not hold a sling, or none fits: then nothing is drawn. */
  fit: CinchFit;
  /** Sling centreline, closed, one length throughout, and which way its width lies. */
  sling: Vec3[];
  slingAcross: Vec3[];
  /** Middle of the sewn overlap, as a distance along the sling from its first point: flat against the back of the boulder. */
  sewn: number;
  /** How far the loop stands off the rock, in metres: 0 once cinched. */
  slack: number;
}

const turned = (g: Omit<GripPoint, "phase">, q: GripPoint["orientation"]) => ({ ...g, position: quatRotate(q, g.position), orientation: quatMul(q, g.orientation) });

/** The cinched sling with its hitch at `angle` and its tail along `lie`, and where the locker then bears. */
function cinched(boulder: Horn, line: RidgeRope, { fit, sewn }: Layout & { fit: { fits: true } }, angle: number, lie: Vec3) {
  const { out } = spun(angle);
  const { way, to } = tailEnd(facing(boulder, angle), fit.sling, 0, FINE(fit.tail), tailAlong(lie, line, angle));
  const laid = lay(way, -EYE.past, to, FINE(fit.tail));
  const state: CinchState = { fit, sling: laid.points.map(out), slingAcross: laid.across.map(out), sewn, slack: 0 };
  return { state, seat: seatFrom(out(laid.bar), lie), anchor: out(vAdd(way.hitch, TURN_AT)) };
}

/** With no ground given, it is this far under the sling line. */
const LOOSE = 0.75;
/** How far out of the eye the end is when it is taken hold of on the other side. */
const OUT = 0.02;
/** The climber is behind it, square to it, where nothing is said. */
const BEFORE: Climber = { eye: [0, 0.45, 0.56], forward: [0, 0, -1] };

/** The sling limp round the block with its ends together, and how it gets there. */
interface Limp {
  /** How it lies at a moment of the pass. */
  pass: (t: number) => { way: Track; fists: Omit<Over, "points"> };
  from: number;
  to: number;
}
const limps = new WeakMap<Horn, Map<string, Limp>>();
function limpOver(horn: Horn, angle: number, block: Block, sling: number, tail: Tail, fine: number, loosest: number, climber: Climber, ground: Ground): Limp {
  let known = limps.get(horn);
  if (!known) limps.set(horn, (known = new Map()));
  const name = JSON.stringify([angle, sling, tail, climber]), hit = known.get(name);
  if (hit) return hit;
  const { way, to } = tailEnd(block, sling, loosest, fine, tail), from = -EYE.past, length = to - from;
  const goal = Array.from({ length: NODES }, (_, i) => way.at(from + (i / (NODES - 1)) * length).p);
  const across = vNorm(vCross(climber.forward, UP));
  const over = slingOver({ climber, length, goal, clear: block.clear, ground, half: block.half(across), deep: block.half(climber.forward), top: block.top });
  const NEAR = 0.012;
  const touch = (p: Vec3) => {
    const off = vSub(block.clear(p, NEAR), p), near = clamp(Math.hypot(...off) / NEAR);
    return { out: near > 1e-3 ? vNorm(off) : UP, near };
  };
  const limp: Limp = {
    from,
    to,
    pass: (t) => {
      const { points, right, left, way: moved } = over(t), s = lengths(points), all = s[s.length - 1], done = smoothstep(0.86, 1, moved);
      const wide = widthsOf(points, vScale(climber.forward, -1), touch);
      const at: Track["at"] = (d) => {
        const x = ((d - from) / length) * all;
        if (x <= 0) return { p: vAdd(points[0], vScale(vNorm(vSub(points[1], points[0])), x)), out: vNorm(vCross(wide[0], vSub(points[1], points[0]))), up: wide[0] };
        let lo = 0, hi = s.length - 1;
        while (hi - lo > 1) {
          const m = (lo + hi) >> 1;
          if (s[m] <= x) lo = m;
          else hi = m;
        }
        const f = clamp((x - s[lo]) / (s[hi] - s[lo] || 1)), up = mix(wide[lo], wide[hi], f), end = way.at(d);
        const run = vSub(points[hi], points[lo]);
        return { p: block.clear(smooth(points, lo, f), 0.002 * (1 - done)), out: mix(vNorm(vCross(up, run)), end.out, done), up: mix(up, UP, done) };
      };
      return { way: { ...way, at }, fists: { right, left, way: moved } };
    },
  };
  known.set(name, limp);
  return limp;
}
/** On a curve through the points, not from corner to corner. */
function smooth(p: readonly Vec3[], i: number, t: number): Vec3 {
  const [a, b, c, d] = [p[Math.max(0, i - 1)], p[i], p[Math.min(p.length - 1, i + 1)], p[Math.min(p.length - 1, i + 2)]];
  return [0, 1, 2].map((k) => b[k] + 0.5 * t * (c[k] - a[k] + t * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + t * (3 * (b[k] - c[k]) + d[k] - a[k])))) as unknown as Vec3;
}

interface Hands {
  right: Vec3;
  left: Vec3;
  /** Which way their thumbs point. */
  thumbs: { right: Vec3; left: Vec3 };
  /** The end is out on the other side of the eye. */
  through: boolean;
  /** The ends are being brought to where the hitch will be, or are there. */
  near: boolean;
}

/** Where the sling lies at each moment of it, facing +Z, where the hands have it, and how far the loop stands off the rock. */
function laying(horn: Horn, angle: number, block: Block, sling: number, tail: Tail, fine: number, loosest: number, at: (n: CinchPhase) => number, climber: Climber, ground: Ground): { laid: Laid; hands: Hands; open: number } {
  const pass = at("pass"), girth = easeInOut(at("girth")), cinch = easeInOut(at("cinch"));
  const open = loosest * lerp(lerp(1, 0.55, girth), 0, cinch);
  if (pass < 1) {
    const { pass: over, from, to } = limpOver(horn, angle, block, sling, tail, fine, loosest, climber, ground), { way, fists } = over(pass);
    let first = from;
    for (let i = 0; i < 32; i++) first += (lay(way, first, to, fine).length - 2 * sling) / 4;
    const laid = lay(way, first, to, fine);
    return { laid, hands: { right: way.at(from + fists.right.held).p, left: way.at(from + fists.left.held).p, thumbs: { right: fists.right.thumb, left: fists.left.thumb }, through: false, near: fists.way >= 0.86 }, open };
  }
  const { way, to } = tailEnd(block, sling, open, fine, tail);
  const laid = lay(way, -EYE.past, to, fine), through = to > way.loop + OUT;
  // Pushed as far as the eye from behind; once it is out, that hand takes it by its end.
  return { laid, hands: { thumbs: { right: vNorm(vAdd(vScale(vCross(climber.forward, UP), -0.85), [0, 0.15, 0])), left: UP }, right: way.at(HELD - EYE.past).p, left: through ? laid.bar : way.at(to - HELD).p, through, near: true }, open };
}

/** Pass the sling round the waist, put its end through the eye, and draw it tight. */
export function cinchPlacement(progress: number, opts: CinchOptions = {}): PlacementFrame<CinchPhase, CinchState> {
  const { boulder = CINCH_BOULDER, sling, line = RIDGE_ROPE, ground, climber } = opts;
  const layout = layoutOf(boulder, line, sling ? [sling] : CINCH_SLINGS);
  const { fit, loosest, rest, sewn } = layout;
  return timelineFrame<CinchPhase, CinchState>(CINCH_PHASES, progress, (at) => {
    if (!fit.fits) return { state: { fit, sling: [], slingAcross: [], sewn: 0, slack: 0 } };
    const angle = fit.bearing, block = facing(boulder, angle), who = seenFrom(climber, angle);
    const { laid, hands, open } = laying(boulder, angle, block, fit.sling, tailAlong(rest, line, angle), FINE(fit.tail), loosest, at, who, turnedGround(ground, angle));
    return passed(laid, hands, at, angle, who, { fit, sewn, slack: open });
  });
}

const seenFrom = (climber: Climber | undefined, angle: number): Climber => (climber ? { eye: spun(angle).in(climber.eye), forward: spun(angle).in(climber.forward) } : BEFORE);
const turnedGround = (ground: Ground | undefined, angle: number): Ground => (ground ? (p) => ground(spun(angle).out(p)) : () => -LOOSE);

/** From the eye, down to the shoulders and out to each. */
const SHOULDER = { down: 0.25, out: 0.18 };
/** The state and the hands of a sling on its way round, from how it lies facing +Z. */
function passed<S extends object>(laid: Laid, hands: Hands, at: (n: CinchPhase) => number, angle: number, { eye, forward }: Climber, rest: S) {
  const { out, q } = spun(angle), across = vNorm(vCross(forward, UP));
  const hand = (s: 1 | -1, p: Vec3, pose: "grip" | "pull-rope" | "place-nut", down = 0) => {
    const from = vAdd(eye, vAdd([0, -SHOULDER.down, 0], vScale(across, s * SHOULDER.out)));
    const fingers = vNorm(vAdd(vNorm(vSub(p, from)), [0, -down, 0])), along = vNorm(vAdd(s > 0 ? hands.thumbs.right : hands.thumbs.left, vScale(forward, down))), thumb = vNorm(vSub(along, vScale(fingers, vDot(along, fingers))));
    return turned(grip(p, vNorm(vScale(vCross(fingers, thumb), -s)), fingers, pose), q);
  };
  const threading = at("pass") >= 1 && !hands.through;
  return {
    state: { ...rest, sling: laid.points.map(out), slingAcross: laid.across.map(out), bar: out(laid.bar) },
    right: at("cinch") < 1 ? hand(1, hands.right, hands.near ? "grip" : "pull-rope") : null,
    left: hand(-1, hands.left, at("cinch") > 0 || !hands.near ? "pull-rope" : threading ? "place-nut" : "grip", at("cinch") > 0 ? 0.6 : 0),
  };
}

export interface HitchState {
  sling: Vec3[];
  slingAcross: Vec3[];
  /** Middle of the bar of whatever is clipped in the tail. */
  bar: Vec3;
  /** Hitch to bar. */
  tail: number;
}

/**
 * The same hitch on a horn that is pulled down, not along: a sling much longer
 * than the way round it is taken up, and what is clipped in hangs close under
 * the hitch, plumb. The horn need not hold it any other way. `angle`: where
 * the hitch sits, round from +Z towards +X. Null if the sling is too short.
 */
export function hornHitch(horn: Horn, sling: number, angle = 0, ground?: Ground, climber?: Climber): ((progress: number) => PlacementFrame<CinchPhase, HitchState>) | null {
  const rock = facing(horn, angle), who = seenFrom(climber, angle), tail: Tail = { lie: [0, -1, 0], width: [1, 0, 0], under: UNDER };
  const tight = track(rock, 0, tail), fine = FINE(sling - tight.loop);
  if (sling - tight.loop < TAIL.least) return null;
  const { to: end } = tailEnd(rock, sling, 0, fine, tail);
  const loosest = bisect((o) => {
    const { way, to } = tailEnd(rock, sling, o, fine, tail);
    return way.loop - SHORT - to;
  }, 0, (end - tight.loop) / 4, 20);
  return (progress) =>
    timelineFrame<CinchPhase, HitchState>(CINCH_PHASES, progress, (at) => {
      const { laid, hands } = laying(horn, angle, rock, sling, tail, fine, loosest, at, who, turnedGround(ground, angle));
      return passed(laid, hands, at, angle, who, { tail: end - tight.loop });
    });
}

export interface CinchPulleyState {
  sling: CinchState;
  /** Null until the sling is cinched, and for good if it does not fit. The rope runs from `line.from` to `line.to`, in the pulley's frame like the bolt version's. */
  pulley: PulleyState | null;
  /** Where the hitch is now, round from +Z towards +X; it slips from `fit.bearing` only when the second falls. */
  bearing: number;
  /** Angle between the pull on the sling and straight out from the rock at the hitch: under creepAngle() it stays put. Null until the rope is tight. */
  aslant: number | null;
}

/** How the rig lies with `fall` of the second's weight on it, once the hitch has slipped as far as the pull takes it. */
function loaded(boulder: Horn, line: RidgeRope, layout: Layout & { fit: { fits: true } }, fall: number) {
  const { fit } = layout;
  const lies = (angle: number) => {
    const way = track(facing(boulder, angle), 0, { lie: [0, 0, 1], width: UP });
    return settle(spun(angle).out(vAdd(way.hitch, TURN_AT)), EASED + fit.tail - way.through, line, { fall, start: layout.run });
  };
  let angle = fit.bearing, lie = lies(angle);
  const off = (a: number, s: { pull: Vec3 }) => near(bearing(s.pull) - a);
  if (Math.abs(off(angle, lie)) > creepAngle()) {
    const sign = Math.sign(off(angle, lie));
    const slip = bisect((d) => sign * off(fit.bearing + sign * d, lies(fit.bearing + sign * d)) - creepAngle(), 0, 100 * DEG, 14);
    angle = fit.bearing + sign * slip;
    lie = lies(angle);
  }
  return { ...lie, angle, aslant: Math.abs(off(angle, lie)) };
}

/**
 * Cinch the sling round the waist, rig the pulley on it as on a bolt, and let
 * the rope come tight along the crest. `fall`, 0 to 1, then puts the second's
 * weight on it: the cam bites and the rig swings round to point at them. With
 * nothing pulling the sling is limp, and all of it hangs down the rock.
 */
export function cinchPulleyPlacement(
  progress: number,
  opts: CinchOptions & { rope?: number; threading?: Threading; run?: number; fall?: number; fitted?: boolean; /** The rope stays slack, and a hand on the second's strand pulls the rig `by` 0 to 1 of the way from hanging to lying along `way`. Left out, the timeline draws the rope tight along the ridge and keeps it so. */ tug?: { way: Vec3; by: number } } = {},
): PlacementFrame<CinchPulleyPhase, CinchPulleyState> {
  const { boulder = CINCH_BOULDER, sling, line = RIDGE_ROPE, ground, climber, fall = 0, rope = 0.0095, ...pulleyOpts } = opts;
  const all = layoutOf(boulder, line, sling ? [sling] : CINCH_SLINGS);
  return timelineFrame<CinchPulleyPhase, CinchPulleyState>(CINCH_PULLEY_PHASES, progress, (at) => {
    // The same phases on the two separate timelines.
    const on = <P extends string>(table: readonly PhaseSpan<P>[]) => table.reduce((p, s) => p + (s.end - s.start) * at(s.name as unknown as CinchPulleyPhase), 0);
    if (at("cinch") < 1 || !all.fit.fits) {
      const f = cinchPlacement(on(CINCH_PHASES), { boulder, sling, line, ground, climber });
      return { state: { sling: f.state, pulley: null, bearing: all.fit.fits ? all.fit.bearing : 0, aslant: null }, ...f.grips };
    }
    const layout = { ...all, fit: all.fit };
    const f = pulleyPlacement(on(PULLEY_PHASES), { ...pulleyOpts, rope, seat: [0, 0, 0] });
    const { tug } = opts, drawn = tug ? 0 : easeInOut(at("draw"));
    const weight = drawn >= 1 ? clamp(fall) : 0;
    const now = drawn >= 1 ? loaded(boulder, line, layout, weight) : null;
    // Clipping on, the tail is held out from the rock to make room; locked, the hand lets it down.
    const held = swingTowards(layout.rest, spun(layout.fit.bearing).out(vNorm([0, -0.25, 1])), smoothstep(0.02, 0.35, at("clip")) * (1 - easeInOut(at("release"))));
    const lie = now?.lie ?? (tug ? swingTowards(held, tug.way, tug.by) : swingTowards(held, layout.run, drawn)), angle = now?.angle ?? layout.fit.bearing;
    const { state, seat } = cinched(boulder, line, layout, angle, lie);
    const turn = rigTurn(lie, line);
    // In the hands it is kept off the rock until it is brought to the sling.
    const off = spun(layout.fit.bearing).out([0, 0, 0.05 * (1 - smoothstep(0.35, 0.65, clipping(at("clip"), !!pulleyOpts.fitted)))]);
    const place = (p: Vec3) => vAdd(vAdd(seat, off), quatRotate(turn, p));
    const clipped = at("clip") >= 1;
    const pulley = clipped
      ? pulleyAt(seat, turn, now ? now.swing : layout.swing * drawn)
      : { position: place(f.state.pulley.position), orientation: quatMul(turn, f.state.pulley.orientation) };
    const carabiner = clipped ? lockerAt(seat, turn) : { position: place(f.state.carabiner.position), orientation: quatMul(turn, f.state.carabiner.orientation) };
    // Laid in from the open side, as on a bolt.
    const shift = vSub(f.state.rope[30], pulleyRope(rope)[30]);
    const path = ridgeRopePath(pulley, line, 1 - drawn, shift, rope);
    if (pulleyOpts.threading?.load === "leader") path.reverse();
    const hands = Object.fromEntries(Object.entries(f.grips).map(([side, { position, orientation, pose }]) => [side, { position: place(position), orientation: quatMul(turn, orientation), pose }]));
    return {
      state: {
        sling: state,
        pulley: { ...f.state, pulley, carabiner, rope: path, cam: weight > 0 ? camAngleOnRope(rope, PULLEY.bite * (1 + weight)) : f.state.cam },
        bearing: angle,
        aslant: now?.aslant ?? null,
      },
      ...hands,
    };
  });
}
