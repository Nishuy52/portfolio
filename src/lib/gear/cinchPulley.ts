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
 * METHOD. The doubled sling slides along one track: in from the climber, round
 * the rock from right to left, through the eye and down. Whatever the loop
 * around the rock gives up goes into the tail, so the sling keeps its length.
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
import { hangRope } from "@/lib/rope/hang";
import { narrowWrap } from "./draw";
import { hornRock, type Horn } from "./horn";
import { DEG, bisect, clamp, easeInOut, lerp, quatAxisAngle, quatMul, quatRotate, smoothstep, spans, vAdd, vCross, vDist, vDot, vLerp, vNorm, vScale, vSub } from "./math";
import { clipping, PULLEY, PULLEY_PHASES, camAngleOnRope, pulleyPlacement, pulleyRope, type PulleyPhase, type PulleyState, type Threading } from "./progressCapture";
import { bearing, creepAngle, crestRope, lockerAt, pulleyAt, ridgeRopePath, rigTurn, seatFrom, settle, swingTowards, type RidgeRope } from "./ridgeRope";
import { WEBBING } from "./sling";
import { lengths, pointsAt } from "./taut";
import { grip, timelineFrame } from "./timeline";
import type { GripPoint, PhaseSpan, PlacementFrame, Vec2, Vec3 } from "./types";
import { convexHull, growOutline, wrapOutline } from "./wrap";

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
/** How far out from the hitch the sling is fed in, and how far round the rock, as a share of its depth, a hand goes with the end. */
const FED = 0.22, SIDE = 0.1;
/** Limp as it is, it turns over a hand or onto the ground no tighter than this. Left out, the ground is this far under the hitch. */
const LOOSE = { bend: 0.035, drop: 0.5 };
/** Where the hand holds it, from the hitch: up and out a little, so that it sags on its way to the rock. That close to the hitch it comes in level, on a curve of this radius. */
const HAND: Vec3 = [-0.125, 0.045, 0.105], COMES = { round: 0.14, level: 0.02 };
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
  /** Middle of the doubled sling, and which way is off the rock, at `s` from the hitch round to the hitch and on down the tail. `up`: from one strand to the other, where it is not fed in yet. */
  at(s: number): { p: Vec3; out: Vec3; up?: Vec3 };
  /** The same while the sling is still being fed in: there is no hitch yet, so it hangs from the rock to the hand. */
  slack(s: number): { p: Vec3; out: Vec3; up?: Vec3 };
}

/** Height of the ground under a point, in the frame of the rock the sling goes round. */
export type Ground = (p: Vec3) => number;

/** Where the loose part of the sling begins, which way it goes from there, level for how far, and how much of it there is to the hand. */
interface From {
  start: Vec3;
  way: Vec3;
  level: number;
  fed: number;
}

/**
 * The part of the sling not fed in yet, by distance from where it begins: it
 * sags to the hand, goes over it, and from there it hangs. Nothing holds it up
 * but the hand, and the ground where it comes down to it.
 */
function unfed({ start, way, level, fed }: From, hand: Vec3, ground: Ground): (d: number) => { p: Vec3; out: Vec3; up: Vec3 } {
  const STEP = 0.004, { round } = COMES, rows: { p: Vec3; out: Vec3; up: Vec3 }[] = [];
  const first = vAdd(start, [-round * Math.sin(level / round), 0, round * (1 - Math.cos(level / round))]);
  const sag = hangRope(first, hand, fed - level, { points: 60, bend: 0.03, ground: (x, z) => ground([x, start[1], z]) }), along = lengths(sag);
  const long = along[along.length - 1], last = vNorm(vSub(sag[sag.length - 1], sag[sag.length - 2]));
  /** On past the hand too, so that there is always somewhere to go. */
  const ahead = (d: number) => (d < long ? pointsAt(sag, [d / long])[0] : vAdd(sag[sag.length - 1], vScale(last, d - long)));
  let p = start, dir = way, on = way, up = UP;
  return (d) => {
    while ((rows.length - 1) * STEP <= d) {
      const s = rows.length * STEP, flat = Math.hypot(dir[0], dir[2]);
      if (flat > 0.05) on = [dir[0] / flat, 0, dir[2] / flat];
      // Tape bends over its flat, not its edge: upright on the rock, it has made a quarter turn by the time it goes over the hand.
      up = vNorm(vSub(up, vScale(dir, vDot(up, dir))));
      const turn = (Math.PI / 2) * smoothstep(0.25 * fed, 0.85 * fed, s), wide = vAdd(vScale(up, Math.cos(turn)), vScale(vCross(dir, up), Math.sin(turn)));
      rows.push({ p, out: vCross(wide, dir), up: wide });
      let want: Vec3;
      if (s < level) want = [-Math.cos(s / round), 0, Math.sin(s / round)];
      // As it hangs, but for the turn it takes to come round to that.
      else if (s < fed) want = vNorm(vSub(ahead(s - level + 0.03), p));
      else {
        // As steep as it can get, until the ground turns it off.
        const here = ground(p), slope = Math.atan2(here - ground(vAdd(p, vScale(on, 0.02))), 0.02), room = p[1] - here - PAIR - STRIP.b;
        const steep = room >= LOOSE.bend ? Math.PI / 2 : slope + (room > 0 ? Math.acos(1 - room / LOOSE.bend) : room * 10);
        want = vAdd(vScale(on, Math.cos(steep)), [0, -Math.sin(steep), 0]);
      }
      dir = swingTowards(dir, want, Math.min(1, STEP / LOOSE.bend / Math.max(1e-6, Math.acos(clamp(vDot(dir, want), -1, 1)))));
      p = vAdd(p, vScale(dir, STEP));
      // Into a hollow it cannot turn as fast as the ground does: it lies over it.
      if (s >= fed) p = [p[0], Math.max(p[1], PAIR + STRIP.b + Math.max(...[[0, 0], [0.012, 0], [-0.012, 0], [0, 0.012], [0, -0.012]].map(([x, z]) => ground([p[0] + x, p[1], p[2] + z])))), p[2]];
    }
    const k = Math.floor(d / STEP), t = d / STEP - k, [a, b] = [rows[k], rows[k + 1]];
    return { p: vLerp(a.p, b.p, t), out: mix(a.out, b.out, t), up: mix(a.up, b.up, t) };
  };
}

/** The sling's way round rock of this outline, standing `open` off it, hitch in front. */
function track(rock: readonly Vec2[], open: number, tail: Tail, ground?: Ground): Track {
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
  const under = ground ?? (() => hitch[1] - LOOSE.drop);
  let loose: ReturnType<typeof unfed> | undefined, free: ReturnType<typeof unfed> | undefined;
  return {
    loop,
    hitch,
    tail,
    through: eye.length,
    flat,
    slack(d) {
      if (d > s[1]) return this.at(d);
      free ??= unfed({ start: line[1], way: vNorm(vSub(line[1], line[2])), level: 0, fed: s[1] + FED }, vAdd(hitch, HAND), under);
      return free(s[1] - d);
    },
    at(d) {
      if (d < 0) {
        // In from the climber, on a curve that runs into the loop.
        loose ??= unfed({ start: hitch, way: [-1, 0, 0], level: COMES.level, fed: FED }, vAdd(hitch, HAND), under);
        return loose(-d);
      }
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
  const points = [...strand(1), ...bend(last, before, last.half, 1), ...strand(-1).reverse(), ...bend(first, after, lerp(first.half, 0.005, round), -1)];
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
function tailEnd(rock: readonly Vec2[], sling: number, open: number, fine: number, tail: Tail): { way: Track; to: number } {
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

/** Into the hitch's frame, facing +Z, from the boulder's; and back. */
const facing = (boulder: Horn, angle: number): Vec2[] => {
  const c = Math.cos(angle), s = Math.sin(angle);
  return convexHull(boulder.outline).map(([x, z]): Vec2 => [x * c - z * s, x * s + z * c]);
};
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
    const loop = track(boulder.outline, 0, plain).loop;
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
        const outline = facing(boulder, angle), t = tailAlong(lie, rope, angle);
        const { way, to } = tailEnd(outline, sling, 0, fine, t);
        const anchor = spun(angle).out(vAdd(way.hitch, TURN_AT));
        const settled = settle(anchor, vDist(barOf(way, to), vAdd(way.hitch, TURN_AT)), rope, { start: lie });
        ({ lie, swing } = settled);
        // Towards the second as far as the running rope lets it, with some of that in hand.
        angle = bearing(settled.pull) + side * (creepAngle() - SPARE);
      }
      const outline = facing(boulder, angle);
      const { way, to } = tailEnd(outline, sling, 0, fine, tailAlong(lie, rope, angle));
      const tail = to - way.loop;
      if (tail < TAIL.least) {
        short = true;
        continue;
      }
      const rest = restingOn(boulder, angle, spun(angle).out(vAdd(way.hitch, TURN_AT)));
      const hanging = tailAlong(rest, rope, angle);
      // Loose enough that the tail's end only just comes round to the eye.
      const loosest = bisect((o) => {
        const { way: w, to: end } = tailEnd(outline, sling, o, fine, hanging);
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
  /** What the rest of the sling comes down to. */
  ground?: Ground;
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

/** Where the sling lies at each moment of it, facing +Z, and how far the loop stands off the rock. */
function laying(rock: readonly Vec2[], sling: number, tail: Tail, fine: number, loosest: number, at: (n: CinchPhase) => number, ground?: Ground): { laid: Laid; fed: Vec3 | null; open: number } {
  const pass = easeInOut(at("pass")), girth = easeInOut(at("girth")), cinch = easeInOut(at("cinch"));
  const open = loosest * lerp(lerp(1, 0.55, girth), 0, cinch);
  let laid: Laid;
  /** Where the hand that feeds the sling in has it: no further out than an easy reach, whatever hangs on beyond. */
  let fed: Vec3 | null = null;
  if (pass < 1) {
    const line = track(rock, open, tail, ground);
    const to = lerp(0.05, line.loop - SHORT, pass);
    // Its end comes in on the line of the hitch.
    const come = smoothstep(-FED, -0.03, to - sling);
    const way: Track = { ...line, at: (d) => {
      const [a, b] = [line.slack(d), line.at(d)];
      return { p: vLerp(a.p, b.p, come), out: mix(a.out, b.out, come), up: mix(a.up ?? UP, b.up ?? UP, come) };
    } };
    let from = to - sling;
    for (let i = 0; i < 5; i++) from += (lay(way, from, to, fine).length - 2 * sling) / 2;
    laid = lay(way, from, to, fine);
    if (from < -FED) fed = way.at(-FED).p;
  } else {
    const { way, to } = tailEnd(rock, sling, open, fine, tail);
    laid = lay(way, -EYE.past, to, fine);
  }
  return { laid, fed, open };
}

/** Pass the sling round the waist, put its end through the eye, and draw it tight. */
export function cinchPlacement(progress: number, opts: CinchOptions = {}): PlacementFrame<CinchPhase, CinchState> {
  const { boulder = CINCH_BOULDER, sling, line = RIDGE_ROPE, ground } = opts;
  const layout = layoutOf(boulder, line, sling ? [sling] : CINCH_SLINGS);
  const { fit, loosest, rest, sewn } = layout;
  return timelineFrame<CinchPhase, CinchState>(CINCH_PHASES, progress, (at) => {
    if (!fit.fits) return { state: { fit, sling: [], slingAcross: [], sewn: 0, slack: 0 } };
    const rock = facing(boulder, fit.bearing);
    const { laid, fed, open } = laying(rock, fit.sling, tailAlong(rest, line, fit.bearing), FINE(fit.tail), loosest, at, ground && ((p) => ground(spun(fit.bearing).out(p))));
    return passed(laid, fed, at, fit.bearing, rock, { fit, sewn, slack: open });
  });
}

/** The state and the hands of a sling on its way round, from how it lies facing +Z. */
function passed<S extends object>(laid: Laid, fed: Vec3 | null, at: (n: CinchPhase) => number, angle: number, rock: readonly Vec2[], rest: S) {
  const { out, q } = spun(angle);
  const p = at("pass");
  const eye = (s: 1 | -1) => turned(grip(fed ?? laid.eye, [s, 0, -0.3], [0, 1, 0], "grip"), q);
  const end = (s: 1 | -1, pose: "grip" | "pull-rope" = "grip") => turned(grip(laid.bar, [s, 0, 0], pose === "grip" ? [0, 0, -1] : [0, -1, 0], pose), q);
  // The right hand flicks the end round behind the rock and lets it go. The left keeps hold until the right has taken over from it, and catches the end as it comes out on its own side.
  const beside = laid.bar[2] > SIDE * Math.max(...rock.map((o) => o[1])), out1 = laid.bar[0] > 0;
  const passing = beside && out1 && p < 0.5 ? { right: end(-1), left: eye(1) } : { right: eye(-1), left: p < 0.7 ? eye(1) : beside ? end(1) : null };
  return {
    state: { ...rest, sling: laid.points.map(out), slingAcross: laid.across.map(out), bar: out(laid.bar) },
    ...(p < 1
      ? passing
      : at("girth") < 1
        ? { right: eye(-1), left: end(1) }
        : // One hand holds the eye against the rock while the other draws the tail down.
          { right: end(-1, "pull-rope"), left: at("cinch") < 1 ? eye(1) : null }),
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
export function hornHitch(horn: Horn, sling: number, angle = 0, ground?: Ground): ((progress: number) => PlacementFrame<CinchPhase, HitchState>) | null {
  const rock = facing(horn, angle), tail: Tail = { lie: [0, -1, 0], width: [1, 0, 0], under: UNDER };
  const tight = track(rock, 0, tail), fine = FINE(sling - tight.loop);
  if (sling - tight.loop < TAIL.least) return null;
  const { to: end } = tailEnd(rock, sling, 0, fine, tail);
  const loosest = bisect((o) => {
    const { way, to } = tailEnd(rock, sling, o, fine, tail);
    return way.loop - SHORT - to;
  }, 0, (end - tight.loop) / 4, 20);
  return (progress) =>
    timelineFrame<CinchPhase, HitchState>(CINCH_PHASES, progress, (at) => {
      const { laid, fed } = laying(rock, sling, tail, fine, loosest, at, ground && ((p) => ground(spun(angle).out(p))));
      return passed(laid, fed, at, angle, rock, { tail: end - tight.loop });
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
  const { boulder = CINCH_BOULDER, sling, line = RIDGE_ROPE, ground, fall = 0, rope = 0.0095, ...pulleyOpts } = opts;
  const all = layoutOf(boulder, line, sling ? [sling] : CINCH_SLINGS);
  return timelineFrame<CinchPulleyPhase, CinchPulleyState>(CINCH_PULLEY_PHASES, progress, (at) => {
    // The same phases on the two separate timelines.
    const on = <P extends string>(table: readonly PhaseSpan<P>[]) => table.reduce((p, s) => p + (s.end - s.start) * at(s.name as unknown as CinchPulleyPhase), 0);
    if (at("cinch") < 1 || !all.fit.fits) {
      const f = cinchPlacement(on(CINCH_PHASES), { boulder, sling, line, ground });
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
