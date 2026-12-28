/** What the stops share: phases, bringing things up from the harness, easing the hands from hold to hold, and lengths of rope. */

import { lerp, phaseProgress, quatAxisAngle, quatMul, quatRotate, quatSlerp, smoothstep, spans, vAdd, vCross, vDist, vDot, vLen, vLerp, vNorm, vScale, vSub } from "@/lib/gear/math";
import { fromGripPoint } from "@/lib/hands/grips";
import { REST } from "@/lib/gear/slingOver";
import { lengths, pointsAt } from "@/lib/gear/taut";
import type { GripPoint, Grips, PhaseSpan, Quat, Vec3 } from "@/lib/gear/types";
import type { ItemState, Moment, Stop, StrandState } from "../model";
import { screensOf } from "./eyes";
import { fromArm, palmsClear } from "./palms";

export type Phases<P extends string> = (name: P) => number;

/** Phases by weight; `at(name)` runs 0 to 1 over its phase. */
export function phasesOf<P extends string>(parts: readonly (readonly [P, number])[]) {
  const table = spans(parts);
  return { table, at: (progress: number): Phases<P> => (name) => phaseProgress(table, name, progress) };
}

/** Where a library timeline is, when each of its phases is run by `at`. */
export const along = <P extends string>(table: readonly PhaseSpan<P>[], at: (name: P) => number): number => table.reduce((p, s) => p + (s.end - s.start) * at(s.name), 0);

const each = <A, B>(r: Record<string, A | null>, f: (a: A) => B): Record<string, B | null> => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v && f(v)]));
const movedItem = (off: Vec3) => (i: ItemState): ItemState => ({ ...i, pose: { ...i.pose, position: vAdd(i.pose.position, off) } });
const movedStrand = (off: Vec3) => (s: StrandState): StrandState => ({ ...s, points: s.points.map((p) => vAdd(p, off)) });
export const movedGrips = (g: Grips, off: Vec3): Grips => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, { ...v, position: vAdd(v.position, off) }]));

/** Everything in a moment, `off` further away. */
export function moved(m: Moment, off: Vec3): Moment {
  return {
    items: each(m.items, movedItem(off)),
    strands: each(m.strands, movedStrand(off)),
    grips: movedGrips(m.grips, off),
    ropeIn: m.ropeIn && vAdd(m.ropeIn, off),
    ropeOut: m.ropeOut && vAdd(m.ropeOut, off),
  };
}

/** The way from the harness to the work: `t` 0 out of sight at the hip, 1 there. */
export const bring = (from: Vec3, to: Vec3, t: number): Vec3 => vScale(vSub(from, to), 1 - smoothstep(0, 1, t));

/** A sling comes up in both fists from out of the picture over the first `share` of its pass, and goes over the block in the rest: the one slows down as the other sets off, so that the fists keep one pace. `short`: how much of the way up is left, 1 to 0. `over`: how far the pass itself is. */
export function comingUp(pass: number, share: number): { short: number; over: number } {
  const slows = REST * (1 - share), pace = 1 / (share + slows / 2), past = pass - share;
  return { short: past < 0 ? 1 - pace * pass : past < slows ? (pace * (slows - past) ** 2) / (2 * slows) : 0, over: Math.max(0, past / (1 - share)) };
}
/** What the hands have, `off` from there, but not the rope that runs past them. */
export const fromUnder = (m: Moment, off: Vec3): Moment => ({ ...moved(m, off), ropeIn: m.ropeIn, ropeOut: m.ropeOut });
/** Out of the picture from where the fists start: down, and back towards the climber, metres. */
export const under = (yaw: number, { down, back }: { down: number; back: number }): Vec3 => [Math.sin(yaw) * back, -down, Math.cos(yaw) * back];

/** 0 to 1 the way something hanging does when the pull on it changes: a little past, and back. */
export const settled = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.exp(-5 * t) * Math.cos(8 * t) * (1 - t * t));

/** The progress capture is on the rope from the start, hung from the harness by its own locker: its timeline with opening, threading and closing it done, once `ready`: what comes before them there has to be over. */
export const onTheRope = <P extends string>(at: (name: P) => number, ready = true) => (name: P | "open" | "rope" | "close"): number => (name === "open" || name === "rope" || name === "close" ? Number(ready) : at(name as P));

/** The point `d` metres along a path, straight on past its end. */
export function pointAlong(path: readonly Vec3[], d: number): Vec3 {
  const s = lengths(path), i = Math.max(1, Math.min(path.length - 1, s.findIndex((l) => l >= d)));
  return d >= s[s.length - 1] ? vLerp(path[path.length - 2], path[path.length - 1], 1 + (d - s[s.length - 1]) / (s[s.length - 1] - s[s.length - 2])) : vLerp(path[i - 1], path[i], (d - s[i - 1]) / (s[i] - s[i - 1]));
}

/** Points at even shares along a path. */
export const resample = (path: readonly Vec3[], n: number): Vec3[] => pointsAt(path, Array.from({ length: n }, (_, i) => i / (n - 1)));

/** The part of a path within `before` and `after` metres of its point `middle`, in `n` points. */
export function around(path: readonly Vec3[], middle: number, before: number, after: number, n: number): Vec3[] {
  const s = lengths(path), all = s[s.length - 1];
  const [from, to] = [Math.max(0, s[middle] - before), Math.min(all, s[middle] + after)];
  return pointsAt(path, Array.from({ length: n }, (_, i) => lerp(from, to, i / (n - 1)) / all));
}

const LOOK = 1 / 400;
/** A hold has changed when a hand is this far on, or turned this much, at once. */
const HOP = 0.012, TURN = 0.25;
/** The quickest a hand goes over, for each screen the page moves: metres, radians. */
const HASTE = { along: 16, about: 50 };

type Hand = "left" | "right";
const HANDS = ["left", "right"] as const;
/** The way the hand itself lies on a grip: what a pose makes of it is the hands' business, and they turn between poses. */
const lieOf = (g: GripPoint, side: Hand): Quat => fromGripPoint(g, { side }).quaternion.toArray() as unknown as Quat;
/** And back: the grip a hand lying like this would have. */
function gripLying(g: GripPoint, side: Hand, position: Vec3, lie: Quat): GripPoint {
  const [x, y, z, w] = fromGripPoint({ ...g, orientation: [0, 0, 0, 1] }, { side }).quaternion.toArray();
  return { ...g, position, orientation: quatMul(lie, [-x, -y, -z, w]) };
}
const STILL: Quat = [0, 0, 0, 1];
const inverse = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w];
const turnOf = (p: Quat, q: Quat) => 2 * Math.acos(Math.min(1, Math.abs(p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3])));

/**
 * Hands go from one hold to the next instead of being there at once: where a
 * hold changes, the hand lets go a little before, goes over, and takes hold a
 * little after, as long as the way and the turn need. At progress 0 nothing is
 * out yet.
 */
export function finished(stop: Stop): Stop {
  const natural = fromArm(stop.id);
  const inner = (progress: number): Moment => {
    const m = stop.at(progress);
    return { ...m, grips: Object.fromEntries(HANDS.flatMap((h) => (m.grips[h] ? [[h, natural(progress, h, m.grips[h])]] : []))) };
  };
  const screens = screensOf(stop.id);
  interface Hop {
    at: number;
    before: number;
    after: number;
    /** How the hand lies on each side of it. */
    from: Quat;
    to: Quat;
  }
  const hops: Record<Hand, Hop[]> = { left: [], right: [] };
  const apart = (p: GripPoint, q: GripPoint, h: Hand) => Math.max(vDist(p.position, q.position) / HOP, turnOf(lieOf(p, h), lieOf(q, h)) / TURN);
  let last = inner(0).grips;
  for (let i = 1; i <= 1 / LOOK; i++) {
    const now = inner(i * LOOK).grips;
    for (const h of HANDS) {
      const [a, b] = [last[h], now[h]];
      if (!a || !b || apart(a, b, h) < 1) continue;
      // Is it a step, or only quick?
      let lo = (i - 1) * LOOK, hi = i * LOOK, p = a, q = b;
      for (let k = 0; k < 20 && apart(p, q, h) > 0.7; k++) {
        const mid = (lo + hi) / 2, m = inner(mid).grips[h];
        if (!m) break;
        if (apart(m, p, h) < apart(m, q, h)) [lo, p] = [mid, m];
        else [hi, q] = [mid, m];
      }
      if (apart(p, q, h) <= 0.7) continue;
      // Eased in and out, the middle is half as quick again as the whole.
      const half = (0.75 * Math.max(vDist(p.position, q.position) / HASTE.along, turnOf(lieOf(p, h), lieOf(q, h)) / HASTE.about, 0.01)) / screens;
      hops[h].push({ at: (lo + hi) / 2, before: half, after: half, from: lieOf(p, h), to: lieOf(q, h) });
    }
    last = now;
  }
  // Two close together share the time between them.
  for (const h of HANDS)
    hops[h].forEach((x, k) => {
      const next = hops[h][k + 1];
      if (!next || next.at - x.at >= x.after + next.before) return;
      const share = (next.at - x.at) / (x.after + next.before);
      x.after *= share;
      next.before *= share;
    });
  const at = (progress: number): Moment => {
    const m = inner(progress);
    if (progress <= 0) {
      const only = <T,>(r: Record<string, T | null>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, stop.already?.includes(k) ? v : null]));
      return { items: only(m.items), strands: only(m.strands), grips: {}, ropeIn: null, ropeOut: null };
    }
    const grips: { left?: GripPoint; right?: GripPoint } = { ...m.grips };
    for (const h of HANDS) {
      const hop = hops[h].find((x) => progress > x.at - x.before && progress < x.at + x.after);
      if (!grips[h] || !hop) continue;
      const a = inner(Math.min(progress, hop.at - 1e-6)).grips[h], b = inner(Math.max(progress, hop.at + 1e-6)).grips[h];
      if (!a || !b) continue;
      const t = smoothstep(hop.at - hop.before, hop.at + hop.after, progress);
      // Always round the same way, though both holds may turn meanwhile and be half a turn apart.
      const [a0, b0] = [hop.from, hop.to], away = quatMul(lieOf(b, h), inverse(b0)), left = quatMul(lieOf(a, h), inverse(a0));
      const lie = quatMul(quatMul(quatSlerp(STILL, away, t), quatSlerp(STILL, left, 1 - t)), quatSlerp(a0, b0, t));
      grips[h] = gripLying(t < 0.5 ? a : b, h, vLerp(a.position, b.position, t), lie);
    }
    return { ...m, grips };
  };
  const palm = palmsClear(stop.id, at);
  return {
    ...stop,
    at: (progress) => {
      const m = at(progress);
      let grips: Grips | null = null;
      return {
        ...m,
        // Only for those who ask: finding the way out of the rock takes a second or two for a stop.
        get grips() {
          return (grips ??= Object.fromEntries(HANDS.flatMap((h) => (m.grips[h] ? [[h, palm(progress, h, m.grips[h])]] : []))));
        },
      };
    },
  };
}

/** Where the harness is when the eye is at `eye`, looking `yaw` left of -z: out of sight below. */
export const hipOf = (eye: Vec3, yaw: number, down = 0.72, forward = 0.12): Vec3 => [eye[0] - Math.sin(yaw) * forward, eye[1] - down, eye[2] - Math.cos(yaw) * forward];

/** The rope through a pulley, `before` and `after` metres of it from its point `middle`: from where it leaves the wheel at `off` it falls away, slack, to `to`. */
export function throughPulley(path: readonly Vec3[], middle: number, off: number, before: number, after: number, n: number, to: Vec3): Vec3[] {
  const s = lengths(path);
  return fallingAway(around(path, middle, before, after, n), after - (s[off] - s[middle]), to, 0.026, 1.2);
}

/**
 * Rope that nothing pulls straight: from `from` metres before its end it turns
 * over as tightly as it likes to, no more, and falls away towards `to`:
 * more steeply the heavier it is against the pull that way.
 */
export function fallingAway(points: readonly Vec3[], from: number, to: Vec3, radius = 0.05, heavy = 0.3): Vec3[] {
  const s = lengths(points), all = s[s.length - 1], first = s.findIndex((l) => l > all - from);
  return [...points.slice(0, first), ...turningTo(points[first - 1], vNorm(vSub(points[first - 1], points[first - 2])), s.slice(first).map((l, i) => l - s[first - 1 + i]), (p) => falling(p, to, heavy), radius)];
}

/** Which way slack rope goes from `p`, falling away towards `to`. */
export const falling = (p: Vec3, to: Vec3, heavy: number): Vec3 => vNorm(vAdd(vNorm(vSub(to, p)), [0, -heavy, 0]));

/** Rope from `start`, going `way` there, in `lengths` one after the other: it turns no tighter than `radius` to the way it wants to go, given where it is and how far along. */
export function turningTo(start: Vec3, way: Vec3, lengths: readonly number[], wanted: (p: Vec3, along: number) => Vec3, radius: number): Vec3[] {
  const out: Vec3[] = [], steps = 6;
  let p = start, along = 0;
  for (const length of lengths) {
    const step = length / steps;
    for (let k = 0; k < steps; k++) {
      const want = wanted(p, along), axis = vCross(way, want), angle = Math.atan2(vLen(axis), vDot(way, want));
      // Straight back over itself: out of the rock, whichever way that is.
      const about = vLen(axis) > 1e-3 ? vNorm(axis) : ([1, 0, 0] as Vec3);
      way = vNorm(quatRotate(quatAxisAngle(about, Math.min(angle * 0.5, step / radius)), way));
      p = vAdd(p, vScale(way, step));
      along += step;
    }
    out.push(p);
  }
  return out;
}
