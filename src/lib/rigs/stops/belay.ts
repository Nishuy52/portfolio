/**
 * A belay on two good pieces: a carabiner on each, a loop of 7 mm cord over
 * both, tied off in a figure-eight master point, and the climber clipped into
 * it with a sling from the harness.
 *
 * Everything is drawn the way it is loaded: from the pieces towards the
 * climber, who hangs back on the sling.
 */

import { carabinerBar, carabinerFramePath } from "@/lib/gear/carabiner";
import { BESIDE } from "@/lib/gear/guidePlate";
import { JOIN, masterKnot, partTied } from "@/lib/gear/flake";
import { pathLength } from "@/lib/gear/figureEight";
import { bisect, clamp, easeInOut, quatAxisAngle, quatFromBasis, quatRotate, quatSlerp, smoothstep, vAdd, vCross, vDist, vDot, vLerp, vNorm, vScale, vSub } from "@/lib/gear/math";
import { CORDELETTE_RADIUS, WEBBING, coilPath } from "@/lib/gear/sling";
import { lengths, pointsAt } from "@/lib/gear/taut";
import { grip } from "@/lib/gear/timeline";
import { polylineLength } from "@/lib/gear/tube";
import type { Grips, Quat, Vec3 } from "@/lib/gear/types";
import { hangRope } from "@/lib/rope/hang";
import { WALL_SITES } from "@/lib/scene/placements";
import { frameAt, type Moment, type Stop } from "../model";
import type { StopId } from "../contract";
import { bring, finished, hipOf, moved, movedGrips, phasesOf, settled } from "./common";
import { eyeAt } from "./eyes";
import { GUIDE_ITEMS, GUIDE_STRANDS, guidePlate, type GuidePhase } from "./guide";
import { hookOver } from "./lastBelay";
import { iceNear, intoBasket, placeCam, placeNut, placeScrew, rockUnder, type Placed } from "./wall";

export type BelayId = Extract<StopId, "p1-belay" | "p2-belay" | "p4-belay">;
export const BELAYS: Record<BelayId, () => readonly [Placed, Placed]> = {
  "p1-belay": () => [placeCam("a", "cam-37", 6.6), placeCam("b", "cam-51", 6.36, 1)],
  "p2-belay": () => [placeCam("a", "cam-24", 11.645, 1), placeNut("b", "nut-23", 11.49, 0.06, 0.38)],
  "p4-belay": () => {
    const right = iceNear(0.55, 26.32, 0.12)!;
    return [placeScrew("a", iceNear(0.12, 26.36, 0.12, [right])!), placeScrew("b", right)];
  },
};

/** The anchor, and then the plate: at the first belay every move of it, at the others what differs. */
const BUILD = [
  ["bring", 1.7], ["placeA", 2.6], ["placeB", 3.9], ["hookA", 2.1], ["hookB", 2.2], ["cordUp", 1.1], ["cordA", 1.7], ["cordB", 1.7], ["tie", 2.6], ["locker", 1.8], ["lock", 0.5], ["load", 0.9],
] as const;
const GUIDE = [["hang", 2], ["lockPlate", 0.8], ["feed", 2.2], ["clipRope", 2.6], ["lockRope", 0.8], ["test", 1.6], ["take", 4.4]] as const;
/** There the plate comes on its locker ready to lock, and fewer pulls are shown. */
const BRISK = [["hang", 2.3], ["lockPlate", 0.2], ["feed", 2.7], ["clipRope", 3.15], ["lockRope", 0.9], ["test", 0.7], ["take", 2.2]] as const;
type Phase = (typeof BUILD)[number][0] | GuidePhase;
/** Less of the page there: what a hand could not do in its share of it gets more. A screw takes longer to go in than a cam. */
const SHORT = { bring: 2, placeB: 6.4, hookA: 2.4, hookB: 2.6, cordUp: 1.5, locker: 2.3 };
const LONGER: Partial<Record<BelayId, Partial<Record<Phase, number>>>> = { "p2-belay": { ...SHORT, placeA: 2.8 }, "p4-belay": { ...SHORT, lockRope: 1.2, placeB: 17.5, hookB: 2.8, cordUp: 5, cordB: 2.7, tie: 2.4, locker: 2.4 } };
/** Of two ice screws one is in when the view comes to it, the cord on it and slack from there to the harness: the other gets the page of both. */
const DONE: Partial<Record<BelayId, readonly Phase[]>> = { "p4-belay": ["bring", "placeA", "hookA", "cordA"] };
const partsAt = (id: BelayId) => [...BUILD, ...(id === "p1-belay" ? GUIDE : BRISK)].map(([name, weight]): [Phase, number] => [name, DONE[id]?.includes(name) ? 0 : (LONGER[id]?.[name] ?? weight)]);
const phasesAt = (id: BelayId) => {
  const { at } = phasesOf<Phase>(partsAt(id));
  return (progress: number) => {
    const on = at(progress);
    return (name: Phase) => (DONE[id]?.includes(name) ? 1 : on(name));
  };
};
/** When a phase begins, 0 to 1 over the stop. */
export const startOf = (id: BelayId, name: Phase): number => (DONE[id]?.includes(name) ? 0 : phasesOf<Phase>(partsAt(id)).table.find((p) => p.name === name)!.start);

/** Share of a phase that goes on bringing the thing up from the harness: more where there is less of the page for it, for a hand is only so quick. */
const FETCH = { piece: 0.2, biner: 0.42, locker: 0.45, plate: 0.45 }, HASTY = { piece: 0.27, biner: 0.6, locker: 0.6, plate: 0.63 };
/** Share of taking up the cord in which one hand lifts it to where the knot will be; then the other brings the far end of the loop. */
const LIFTED = 0.5;
const R = CORDELETTE_RADIUS;
const WIDE = carabinerBar("offset-d", "wide");
/** The cord over the carabiner's bottom bar: this far either side, and over it. */
const SIDE = WIDE.depth + R + 0.0002, OVER = WIDE.half + R;
/** The two pieces' strands never open wider than this at the knot. */
const WIDEST = (50 * Math.PI) / 180;
/** Points on each leg of an arm. */
const LEG = 20;
/** How far the master point is held up while it is tied, and how much higher it hangs before it is loaded, metres. */
const HELD = 0.015, HUNG = 0.008;
/** The parts the cord is drawn in. */
const CORDS = ["armA", "armB", "join0", "join1", "knot0", "knot1", "knot2", "knot3"] as const;
const DOWN: Vec3 = [0, -1, 0], OUT: Vec3 = [0, 0, 1];

const direction = (from: Vec3, to: Vec3) => vNorm(vSub(to, from));
/** Hanging along `pull`, with its Z as near `through` as that lets it be. */
function hanging(pull: Vec3, through: Vec3): Quat {
  const y = vScale(pull, -1), z = vNorm(vSub(through, vScale(y, vDot(through, y))));
  return quatFromBasis(vCross(y, z), y, z);
}

export interface BelayRig {
  stop: Stop;
  pieces: readonly [Placed, Placed];
  /** Middle of the bar of the carabiner in the master point, loaded. */
  master: Vec3;
  /** Between the strands at the knot, radians. */
  angle: number;
  /** Cord in the loop with its joining knot, and the sling to the harness, metres. */
  cord: number;
  lanyard: number;
  /** Where the plate hangs. */
  plate: Vec3;
}

export function belayRig(id: BelayId): BelayRig {
  const pieces = BELAYS[id]();
  const { eye, yaw } = eyeAt(id);
  // Leaning back to look at it all, their hips stay where they are.
  const site = WALL_SITES[id], hip = hipOf(eye, yaw, 0.72, 0.12 + ("back" in site ? site.back : 0));
  const phases = phasesAt(id), fetch = id === "p1-belay" ? FETCH : id === "p4-belay" ? { ...HASTY, piece: 0.13 } : HASTY;
  const rigged = !!DONE[id];
  const { knot, inKnot } = masterKnot();

  // The knot is on the line from between the pieces to the harness: then each arm takes its share.
  const middle = vLerp(pieces[0].clip, pieces[1].clip, 0.5), pull = direction(middle, hip);
  const between = (p: Vec3) => Math.acos(clamp(vDot(direction(p, pieces[0].clip), direction(p, pieces[1].clip)), -1, 1));
  let h = 0.1, top = middle;
  do top = vAdd(middle, vScale(pull, (h += 0.005)));
  while (h < 1 && (between(top) > WIDEST || pieces.some((p) => vDist(p.clip, top) < 0.2 || Math.acos(vDot(direction(p.clip, top), p.holds.along)) > p.holds.within)));
  if (h >= 1) throw new Error(`The pieces at ${id} do not hold the way they are pulled`);
  const loaded = hanging(pull, OUT);
  // What hangs loose hangs plumb, unless there is a ledge in the way: then it is held out over it.
  const upper = eye[2] < -20;
  const room = (p: Vec3) => p[2] - rockUnder(p, upper);
  const ledge = [0.15, 0.25, 0.35, 0.45].some((d) => [-0.03, 0, 0.03].some((x) => room(vAdd(top, [x, -d, 0])) < 0.03));
  const loose = ledge ? pull : DOWN, slack = hanging(loose, OUT);
  const belly: Vec3 = ledge ? vNorm([0, -0.35, 1]) : DOWN;

  const arms = pieces.map((piece) => {
    // Its sling is drawn the same way as the cord it holds.
    let way = direction(piece.clip, top), clip = piece.clip;
    for (let i = 0; i < 4; i++) {
      clip = piece.clipWhen?.(way) ?? piece.clip;
      way = direction(clip, top);
    }
    // Gate clear of the ice where the bar it hangs on lies across.
    const { through } = piece;
    const across = Math.abs(through[2]) < 0.7;
    // Until it is pulled on, it rests against whatever bulges below the piece.
    const lean = Array.from({ length: 11 }, (_, i) => 0.012 + i * 0.01).reduce((m, d) => Math.max(m, [-0.02, 0, 0.02].reduce((n, x) => Math.max(n, (0.014 - room(vAdd(piece.clip, [x, -d, 0]))) / d), 0)), 0);
    return { piece, way, rest: vNorm([0, -1, lean]), through: across ? vScale(through, -1) : through };
  });
  const biner = (k: number, swing: number) => {
    const { piece, way, rest, through } = arms[k];
    const now = vNorm(vLerp(rest, way, settled(swing)));
    const orientation = hanging(now, through);
    const clip = piece.clipWhen?.(now) ?? piece.clip;
    // It hangs from the middle of the strand.
    return { now, frame: frameAt(vSub(clip, quatRotate(orientation, carabinerBar("offset-d", "narrow").centre)), orientation), clip };
  };

  const inKnotFrame = frameAt([0, 0, 0], loaded);
  /** `lift`: how far it is held up from where the load draws it. */
  const atKnot = (turned: ReturnType<typeof frameAt>, p: Vec3, lift = 0, two = 0) => vAdd(vAdd(top, vScale(pull, -lift)), turned.turn(vSub(widened(p, two), knot.top)));
  /** The master point with a second carabiner beside the first: its loop as much wider, and shorter for it. */
  const under = knot.middle[knot.middle.length - 1][1];
  const widened = ([x, y, z]: Vec3, two: number): Vec3 => {
    const w = two * smoothstep(under, knot.seat[1] + 0.006, y);
    return w ? [x, y + 0.004 * w, z + BESIDE * w * clamp(z / 0.008, -1, 1)] : [x, y, z];
  };
  // Each piece has one strand of the front bight and one of the back: the loop runs through both.
  const right = vDot(vSub(arms[0].piece.clip, arms[1].piece.clip), inKnotFrame.turn([1, 0, 0])) > 0 ? 0 : 1;
  const rightStrands = knot.strands[0][0][0] > knot.strands[1][0][0] ? [0, 2] : [1, 3];
  const strandsOf = (k: number) => (k === right ? rightStrands : [rightStrands[0] ^ 1, rightStrands[1] ^ 1]);

  /** One arm of cord, from the knot over the strand's middle `over` and back. */
  const armPath = (k: number, over: Vec3, orientation: Quat, turned: ReturnType<typeof frameAt>, lift = 0, cord?: (straight: number) => number): Vec3[] => {
    const [front, back] = strandsOf(k).map((s) => atKnot(turned, knot.strands[s][0], lift));
    const y = quatRotate(orientation, [0, 1, 0]);
    let z = quatRotate(orientation, [0, 0, 1]);
    if (vDot(z, vSub(front, back)) < 0) z = vScale(z, -1);
    const centre = vSub(over, vScale(y, OVER));
    const round = Array.from({ length: 13 }, (_, i) => {
      const a = (i / 12) * Math.PI;
      return vAdd(centre, vAdd(vScale(z, SIDE * Math.cos(a)), vScale(y, OVER * Math.sin(a))));
    });
    const far = vDist(back, round[12]), near = vDist(front, round[0]), bar = pathLength(round);
    // Slack in it is in both legs, in the round bends of cord; none, and they are straight.
    const slack = cord ? Math.max(1, (cord(near + far + bar) - bar) / (near + far)) : 1;
    // As steep as they are, they stand apart sideways and out from the rock, lowest where they are heaviest.
    const x = quatRotate(orientation, [1, 0, 0]);
    const leg = (a: Vec3, b: Vec3, s: 1 | -1) => {
      const line = (size: number) =>
        Array.from({ length: LEG + 1 }, (_, i): Vec3 => {
          const t = i / LEG, bow = size * Math.sin(Math.PI * t ** 0.8) ** 1.5;
          const p = vAdd(vAdd(vLerp(a, b, t), vScale(x, 0.9 * s * bow)), vScale(OUT, (0.45 + 0.25 * s) * bow));
          return size ? [p[0], p[1], p[2] + Math.max(0, R + 0.0015 - room(p))] : p;
        });
      if (slack < 1.00002) return line(0).slice(0, -1);
      const long = vDist(a, b) * slack;
      // What it bows takes up grows with its square, near enough.
      const straight = long / slack;
      let size = 0.5 * Math.sqrt(straight * (long - straight));
      for (let i = 0; i < 6; i++) size *= Math.sqrt((long - straight) / Math.max(1e-9, pathLength(line(size)) - straight));
      return line(size).slice(0, -1);
    };
    // The joining knot holds the two strands apart.
    const eased = leg(back, round[12], -1).map((p, i) => {
      const s = far * (1 - i / LEG);
      return k || s > 0.14 ? p : vAdd(p, vScale(z, -0.0035 * Math.sin((Math.PI * s) / 0.14)));
    });
    return [...leg(front, round[0], 1), ...round, ...eased.reverse()];
  };
  const basket = intoBasket(1, R).strand;
  const final = arms.map((_, k) => {
    const { frame } = biner(k, 1);
    return pathLength(armPath(k, frame.point(basket), frame.pose.orientation, inKnotFrame));
  });
  const loop = final[0] + final[1] + inKnot.reduce((a, b) => a + b);

  const hms = carabinerBar("hms", "narrow").centre, wide = carabinerBar("hms", "wide");
  const seat = knot.seat;
  const webbing = wide.half + WEBBING.alpine.b + 0.0002, beside = wide.depth + WEBBING.alpine.b + 0.0002;
  /** The sling to the harness, hanging `sag` slack. */
  const slingTo = (at: ReturnType<typeof frameAt>, sag: number) => {
    const centre = at.point(wide.centre), [x, y, z] = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map(at.turn);
    // Over the inside of the bar, a leg each side of it.
    const round = Array.from({ length: 13 }, (_, i) => {
      const a = (i / 12) * Math.PI;
      return vAdd(centre, vAdd(vScale(z, beside * Math.cos(a)), vScale(y, webbing * Math.sin(a))));
    });
    // Thin and limp: its two legs hang apart, each in its own way.
    const leg = (s: 1 | -1, from: Vec3) =>
      Array.from({ length: 28 }, (_, i) => {
        const t = i / 27, bow = sag * Math.sin(Math.PI * t);
        return vAdd(vAdd(vLerp(from, vAdd(hip, vScale(z, 0.006 * s)), t), vScale(belly, bow * (1 + 0.18 * s))), vScale(x, 0.22 * s * bow * Math.sin(2.2 * Math.PI * t)));
      });
    const points = [...leg(1, round[0]).reverse(), ...round.slice(1, -1), ...leg(-1, round[12])];
    return { points, across: points.map(() => x) };
  };
  const taut = frameAt(vAdd(top, vSub(quatRotate(loaded, vSub(seat, knot.top)), quatRotate(loaded, hms))), loaded);
  const lanyard = pathLength(slingTo(taut, 0).points);
  // Let out far enough to clip, then drawn in at the harness as the climber sits back.
  const letOut = Math.max(lanyard, pathLength(slingTo(frameAt(vAdd(vSub(atKnot(frameAt([0, 0, 0], slack), seat, HELD), quatRotate(slack, hms)), quatRotate(slack, [0.09, 0, 0])), slack), 0).points)) + 0.06;

  const full = frameAt(vSub(vAdd(atKnot(inKnotFrame, seat, 0, 1), inKnotFrame.turn([0, 0, BESIDE])), quatRotate(loaded, hms)), loaded);
  // Where things come up from: with less of the page for it, from part of the way, still well below what is seen.
  const pocket = id === "p1-belay" ? hip : vLerp(hip, top, id === "p2-belay" ? 0.35 : 0.45);
  const guide = guidePlate({
    bar: vAdd(atKnot(inKnotFrame, seat, 0, 1), inKnotFrame.turn([0, 0, -BESIDE])),
    out: inKnotFrame.turn([0, 0, 1]),
    room,
    pocket,
    sling: (() => {
      const z = full.turn([0, 0, 1]), [from, to] = [vAdd(full.point(wide.centre), vScale(z, beside)), vAdd(hip, vScale(z, 0.006))];
      return (d: number) => vAdd(from, vScale(direction(from, to), d));
    })(),
    fetch: fetch.plate,
    pulls: id === "p1-belay" ? 4 : 2,
  });

  // The loop of cord on the first piece, on its way from hanging slack to the harness (0) to held where the knot will be, its far end beside it (1).
  let held: { strands: Record<string, readonly Vec3[]>; grips: Grips } | undefined;
  const slackCord = (u: number): { strands: Moment["strands"]; grips: Grips } => {
    if (!held) {
      const m = at(startOf(id, "cordB"));
      held = { strands: Object.fromEntries(CORDS.map((k) => [k, m.strands[k]!.points])), grips: m.grips };
    }
    const { strands: goal, grips } = held, arm = goal.armA, long = CORDS.map((k) => pathLength(goal[k]));
    const lifted = easeInOut(clamp(u / LIFTED)), brought = clamp((u - LIFTED) / (1 - LIFTED)), there = smoothstep(0.85, 1, brought);
    // Over the bar as it will be, wherever the carabiner has swung to.
    const [then, now] = [biner(0, 1), biner(0, clamp(u / LIFTED))].map((b) => b.frame.pose);
    const [qx, qy, qz, qw] = then.orientation, back: Quat = [-qx, -qy, -qz, qw];
    const round = arm.slice(LEG, LEG + 13).map((p) => vAdd(now.position, quatRotate(now.orientation, quatRotate(back, vSub(p, then.position)))));
    const [front, behind] = [arm[0], arm[arm.length - 1]], hand = vLerp(front, behind, 0.5), far = goal.armB[LEG + 6];
    // Half way between two shapes it would be shorter than in either: so much longer until then.
    const spare = 1 + 0.12 * there * (1 - there);
    const legs = [pathLength(arm.slice(0, LEG + 1)), pathLength(arm.slice(LEG + 12))].map((l) => l * spare), rest = (spare * (long[1] + long[4] + long[5] + long[6] + long[7])) / 2;
    const clear = (points: readonly Vec3[]) => points.map((p): Vec3 => [p[0], p[1], p[2] + Math.max(0, R + 0.0015 - room(p))]);
    const hang = (a: Vec3, b: Vec3, length: number, points: number): Vec3[] => hangRope(a, b, length, { points, bend: 0.012 });
    // The far end comes up from the harness, round what bulges between.
    const end = vAdd(vAdd(far, bring(hip, far, brought)), vScale(OUT, 0.06 * Math.sin(Math.PI * brought)));
    const half = (k: 0 | 1) => {
      const from = round[k ? 12 : 0], to = k ? behind : front, tip = vAdd(end, vScale(vSub(to, hand), 1 - brought));
      const all = hang(from, tip, legs[k] + rest, 240);
      const holds = vLerp(pointsAt(all, [legs[k] / (legs[k] + rest)])[0], to, lifted);
      return lifted > 0 ? { leg: hang(from, holds, legs[k], 60), rest: hang(holds, tip, rest, 160), holds } : { leg: pointsAt(all, Array.from({ length: 60 }, (_, i) => ((i / 59) * legs[k]) / (legs[k] + rest))), rest: pointsAt(all, Array.from({ length: 160 }, (_, i) => (legs[k] + (i / 159) * rest) / (legs[k] + rest))), holds };
    };
    const [a, b] = [half(0), half(1)];
    /** As the finished line is divided. */
    const shared = (path: readonly Vec3[], as: readonly Vec3[]) => {
      const s = lengths(as);
      return pointsAt(path, s.map((l) => l / s[s.length - 1]));
    };
    // Round from the hand by way of the far end and back, as the strands of the knot and the second arm divide it.
    const loop = [...b.rest, ...[...a.rest].reverse().slice(1)];
    const [sf, sb] = strandsOf(0), order: [string, boolean][] = [[`knot${sb}`, false], [`knot${sb ^ 1}`, true], ["armB", true], [`knot${sf ^ 1}`, false], [`knot${sf}`, true]];
    const sum = order.reduce((l, [k]) => l + pathLength(goal[k]), 0);
    const out: Record<string, Vec3[]> = { armA: [...shared(a.leg, [...arm.slice(0, LEG + 1)].reverse()).reverse(), ...round.slice(1, -1), ...shared(b.leg, arm.slice(LEG + 12))] };
    let from = 0;
    for (const [k, reversed] of order) {
      const as = reversed ? [...goal[k]].reverse() : goal[k], s = lengths(as), size = s[s.length - 1];
      const part = pointsAt(loop, s.map((l) => Math.min(1, (from + l) / sum)));
      out[k] = reversed ? part.reverse() : part;
      from += size;
    }
    // The knot that joins the loop goes with the strand it is on.
    const near = pathLength(arm.slice(LEG + 12)), size = Math.max(...["join0", "join1"].flatMap((k) => goal[k].map((p) => vDist(p, behind)))) / near;
    const [was, is] = [arm.slice(LEG + 12), b.leg].map((leg) => vNorm(vSub(pointsAt(leg, [1 - size])[0], leg[leg.length - 1])));
    const axis = vCross(was, is), angle = Math.atan2(Math.hypot(...axis), vDot(was, is)), turn = angle > 1e-5 ? quatAxisAngle(vNorm(axis), angle) : null;
    for (const k of ["join0", "join1"]) out[k] = goal[k].map((p) => vAdd(b.holds, turn ? quatRotate(turn, vSub(p, behind)) : vSub(p, behind)));
    const strands = Object.fromEntries(CORDS.map((k) => [k, { points: clear(out[k]).map((p, i) => vLerp(p, goal[k][i], there)) }]));
    return {
      strands,
      grips: {
        ...(u > 0 && grips.left && { left: { ...grips.left, position: vAdd(grips.left.position, vSub(vLerp(a.holds, b.holds, 0.5), hand)) } }),
        ...(brought > 0 && grips.right && { right: { ...grips.right, position: vAdd(grips.right.position, vSub(end, far)) } }),
      },
    };
  };

  const at = (progress: number): Moment => {
    const on = phases(progress);
    const m: Moment = { items: { binerA: null, binerB: null, locker: null, plate: null, plateLocker: null, ropeLocker: null }, strands: { rope: null, armA: null, armB: null, join0: null, join1: null, knot0: null, knot1: null, knot2: null, knot3: null, lanyard: null }, grips: {}, ropeIn: null, ropeOut: null };
    const swings = [rigged ? on("cordUp") / LIFTED : on("cordA"), on("cordB")].map((t, k) => clamp(k || !rigged ? (t - 0.6) / 0.4 : t));
    const biners = [biner(0, swings[0]), biner(1, swings[1])];
    for (const [k, name] of (["placeA", "placeB"] as const).entries()) {
      const { piece } = arms[k];
      const [from, share] = k ? [fetch.piece, on(name)] : [0, on(name)];
      const p = piece.at(clamp((share - from) / (1 - from)), biners[k].now);
      const up = k ? share / from : on("bring");
      const off = bring(pocket, p.grips.right?.position ?? piece.clip, clamp(up));
      const part = moved({ items: p.items, strands: p.strands, grips: p.grips, ropeIn: null, ropeOut: null }, off);
      const hidden = k > 0 && share <= 0;
      for (const [key, v] of Object.entries(part.items)) m.items[key] = hidden ? null : v;
      for (const [key, v] of Object.entries(part.strands)) m.strands[key] = hidden ? null : v;
      if (!hidden && share < 1) m.grips = part.grips;
    }
    for (const k of [0, 1]) {
      const t = on(k ? "hookB" : "hookA");
      if (t <= 0) continue;
      const { frame } = biners[k];
      const { strand, gate } = hookOver("offset-d", clamp((t - fetch.biner) / (1 - fetch.biner)));
      const way = vAdd(bring(pocket, frame.pose.position, t / fetch.biner), frame.turn(vSub(carabinerBar("offset-d", "narrow").centre, strand)));
      // Kept clear of what bulges until it is on.
      const near = frameAt(vAdd(frame.pose.position, way), frame.pose.orientation);
      const deep = carabinerFramePath("offset-d", 16).reduce((m, p) => Math.max(m, 0.012 - room(near.point(p))), 0);
      const off = vAdd(way, vScale(OUT, deep * (1 - smoothstep(0.8, 1, t))));
      const cord = intoBasket(on(k ? "cordB" : "cordA") * 1.6 - 0.6, R).gate;
      m.items[k ? "binerB" : "binerA"] = { pose: { ...frame.pose, position: vAdd(frame.pose.position, off) }, params: [Math.max(gate, cord), 0] };
      if (t < 1) m.grips = { right: { ...grip(vAdd(frame.point([-0.01, -0.02, 0.006]), off), [0, 0, -1], [0, 1, 0], "clip"), phase: "clip the piece" } };
    }
    if (rigged && on("cordUp") < 1) {
      const slack = slackCord(on("cordUp"));
      return { ...m, strands: { ...m.strands, ...slack.strands }, grips: { ...m.grips, ...slack.grips } };
    }
    if (on("cordUp") <= 0) return m;

    // The cord: held together where the knot will be, one loop over each carabiner.
    const load = easeInOut(on("load"));
    const turned = frameAt([0, 0, 0], quatSlerp(slack, loaded, load));
    const tie = easeInOut(on("tie"));
    const up: Vec3 = rigged ? [0, 0, 0] : bring(pocket, top, on("cordUp"));
    // Held up in the hand while it is tied; then it hangs by itself; then the climber draws it down.
    const two = smoothstep(0.7, 1, on("hang"));
    const lift = (HELD + (HUNG - HELD) * easeInOut(on("locker") / (fetch.locker - 0.05))) * (1 - load);
    const overs = biners.map(({ frame }, k) => {
      const t = on(k ? "cordB" : "cordA") * 1.6 - 0.6;
      const { strand } = intoBasket(clamp(t), R);
      const there = frame.point(strand);
      if (t >= 0) return there;
      const start = vLerp(top, there, Math.min(0.5, 0.1 / vDist(top, there)));
      const s = (t + 0.6) / 0.6;
      return vAdd(vLerp(start, there, easeInOut(s)), [0, 0, 0.05 * Math.sin(Math.PI * clamp(s))]);
    });
    const paths = overs.map((over, k) => armPath(k, over, biners[k].frame.pose.orientation, turned, lift, (straight) => {
      const t = easeInOut((on(k ? "cordB" : "cordA") - 0.3) / 0.7);
      return Math.min(final[k], straight * 1.02) * (1 - t) + final[k] * t;
    }));
    // Whatever is not in the arms hangs in the two bights below the hand.
    const over = (final[0] + final[1] - pathLength(paths[0]) - pathLength(paths[1])) / 4;
    const reached = knot.strands.map((path) => pointsAt(path, [tie])[0]);
    const ties = knot.strands.map((path, k) => {
      const other = k ^ 1;
      const left = ((1 - tie) * (inKnot[k] + inKnot[other])) / 2 + over;
      const level = clamp((reached[k][1] - reached[other][1]) / 2, -left, left);
      return partTied(path, tie, vLerp(reached[k], reached[other], 0.5), left + level).map((p) => atKnot(turned, p, lift, two));
    });
    const cord = (points: readonly Vec3[]) => ({ points: points.map((p) => vAdd(p, up)) });
    m.strands.armA = cord(paths[0]);
    m.strands.armB = cord(paths[1]);
    ties.forEach((p, k) => (m.strands[`knot${k}`] = cord(p)));
    // A double fisherman's joins the loop, on the back strand of the longer arm.
    const back = paths[0].slice(LEG + 12), reach = polylineLength(back);
    const along = (d: number) => pointsAt(back, [Math.min(1, d / reach)])[0];
    for (const k of [0, 1]) {
      const a = 0.044 + k * 0.024, [from, to] = [along(a), along(a + 0.0225)], axis = direction(from, to), foot = k ? to : from;
      const square = (v: Vec3) => vNorm(vSub(v, vScale(axis, vDot(v, axis))));
      const wound = coilPath(from, to, 2.05 * R, 3);
      // Turned so that its tail leaves on the side away from the other strand.
      const out = square(vSub(foot, pointsAt(paths[0].slice(0, LEG + 1), [1 - Math.min(1, a / reach)])[0]));
      const end = square(vSub(k ? wound[wound.length - 1] : wound[0], foot));
      const turn = quatAxisAngle(axis, Math.atan2(vDot(vCross(end, out), axis), vDot(end, out)));
      const coil = wound.map((p) => vAdd(from, quatRotate(turn, vSub(p, from))));
      const tail = [0.3, 0.65, 1].map((t) => vAdd(k ? coil[coil.length - 1] : coil[0], vAdd(vScale(axis, (k ? 0.03 : -0.03) * t), vScale(out, 0.006 * t))));
      m.strands[`join${k}`] = cord(k ? [...coil, ...tail] : [...tail.reverse(), ...coil]);
    }
    if (on("tie") < 1) {
      const tip = on("cordB") >= 1 ? atKnot(turned, pointsAt(knot.middle, [tie])[0], lift) : overs[on("cordA") < 1 ? 0 : 1];
      m.grips = movedGrips(
        { left: { ...grip(vAdd(top, vScale(pull, -lift)), vScale(OUT, -1), [0, 1, 0], "grip"), phase: "hold the cord" }, right: { ...grip(tip, vScale(OUT, -1), [0, on("cordB") >= 1 ? -1 : 1, 0], on("cordB") >= 1 ? "grip" : "clip"), phase: on("cordB") >= 1 ? "tie the master point" : "clip the cord" } },
        up,
      );
      return m;
    }

    if (on("locker") <= 0) return m;
    const { strand, gate } = hookOver("hms", clamp((on("locker") - fetch.locker) / (1 - fetch.locker)));
    const spot = vAdd(atKnot(turned, seat, lift, two), turned.turn([0, 0, BESIDE * two]));
    const body = frameAt(vSub(spot, turned.turn(strand)), turned.pose.orientation);
    const off = bring(pocket, body.pose.position, on("locker") / fetch.locker);
    const here = frameAt(vAdd(body.pose.position, off), turned.pose.orientation);
    m.items.locker = { pose: here.pose, params: [gate, easeInOut(on("lock"))] };
    const length = letOut + (lanyard - letOut) * load;
    const sag = load >= 1 ? 0 : bisect((x) => pathLength(slingTo(here, x).points) - length, 0, length);
    m.strands.lanyard = slingTo(here, sag);
    if (on("lock") < 1) m.grips = { right: { ...grip(here.point([0.02, on("locker") < 1 ? -0.03 : 0, 0.008]), vScale(OUT, -1), [0, 1, 0], on("locker") < 1 ? "clip" : "grip"), phase: on("locker") < 1 ? "clip in" : "lock" } };
    // The other hand keeps the cord off the rock until there is weight on it.
    if (on("load") <= 0) m.grips = { ...m.grips, left: { ...grip(vAdd(top, vScale(pull, -lift)), vScale(OUT, -1), [0, 1, 0], "grip"), phase: "hold the cord" } };
    const g = guide.at(on);
    if (!g) return m;
    Object.assign(m.items, g.items);
    Object.assign(m.strands, g.strands);
    m.grips = g.grips;
    m.ropeIn = g.ropeIn;
    m.ropeOut = g.ropeOut;
    return m;
  };

  const cords = Object.fromEntries(CORDS.map((k) => [k, { look: "cord" } as const]));
  const master = atKnot(inKnotFrame, seat);
  return {
    pieces,
    master,
    angle: between(top),
    cord: loop + JOIN,
    lanyard: lanyard / 2,
    plate: guide.plate.pose.position,
    stop: finished({
      id,
      origin: vLerp(top, master, 0.5),
      items: { ...pieces[0].items, ...pieces[1].items, binerA: { kind: "carabiner", biner: "offset-d", gate: "straight" }, binerB: { kind: "carabiner", biner: "offset-d", gate: "straight" }, locker: { kind: "carabiner", biner: "hms", gate: "screwgate" }, ...GUIDE_ITEMS },
      strands: { ...GUIDE_STRANDS, ...pieces[0].strands, ...pieces[1].strands, ...cords, lanyard: { look: "dyneema" } },
      ...(rigged && { already: [...Object.keys(pieces[0].items), "binerA", ...Object.keys(pieces[0].strands), ...CORDS] }),
      at,
    }),
  };
}
