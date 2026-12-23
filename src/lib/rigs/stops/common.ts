/** What the stops share: phases, bringing things up from the harness, easing the hands from hold to hold, and lengths of rope. */

import { easeInOut, lerp, phaseProgress, quatAxisAngle, quatRotate, quatSlerp, smoothstep, spans, vAdd, vCross, vDist, vDot, vLen, vLerp, vNorm, vScale, vSub } from "@/lib/gear/math";
import { lengths, pointsAt } from "@/lib/gear/taut";
import type { GripPoint, Grips, PhaseSpan, Vec3 } from "@/lib/gear/types";
import type { ItemState, Moment, Stop, StrandState } from "../model";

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
export const bring = (from: Vec3, to: Vec3, t: number): Vec3 => vScale(vSub(from, to), 1 - easeInOut(t));

/** Points at even shares along a path. */
export const resample = (path: readonly Vec3[], n: number): Vec3[] => pointsAt(path, Array.from({ length: n }, (_, i) => i / (n - 1)));

/** The part of a path within `before` and `after` metres of its point `middle`, in `n` points. */
export function around(path: readonly Vec3[], middle: number, before: number, after: number, n: number): Vec3[] {
  const s = lengths(path), all = s[s.length - 1];
  const [from, to] = [Math.max(0, s[middle] - before), Math.min(all, s[middle] + after)];
  return pointsAt(path, Array.from({ length: n }, (_, i) => lerp(from, to, i / (n - 1)) / all));
}

const LOOK = 1 / 400;
const HOP = 0.012;

/**
 * Hands go from one hold to the next instead of being there at once: where a
 * hold changes, the hand eases over within `reach` of progress either side.
 * And at progress 0 nothing is out yet.
 */
export function finished(stop: Stop, reach = 0.018): Stop {
  const hands = ["left", "right"] as const;
  const inner = stop.at;
  // Where each hand hops.
  const hops: Record<(typeof hands)[number], number[]> = { left: [], right: [] };
  const n = Math.round(1 / LOOK);
  let last = inner(0).grips;
  for (let i = 1; i <= n; i++) {
    const now = inner(i * LOOK).grips;
    for (const h of hands) {
      const [a, b] = [last[h], now[h]];
      if (!a || !b || vDist(a.position, b.position) < HOP) continue;
      // Is it a step, or only quick?
      let lo = (i - 1) * LOOK, hi = i * LOOK, p = a, q = b;
      for (let k = 0; k < 20 && vDist(p.position, q.position) > HOP * 0.7; k++) {
        const mid = (lo + hi) / 2, m = inner(mid).grips[h];
        if (!m) break;
        if (vDist(m.position, p.position) < vDist(m.position, q.position)) [lo, p] = [mid, m];
        else [hi, q] = [mid, m];
      }
      if (vDist(p.position, q.position) > HOP * 0.7) hops[h].push((lo + hi) / 2);
    }
    last = now;
  }
  const at = (progress: number): Moment => {
    const m = inner(progress);
    if (progress <= 0) {
      const only = <T,>(r: Record<string, T | null>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, stop.already?.includes(k) ? v : null]));
      return { items: only(m.items), strands: only(m.strands), grips: {}, ropeIn: null, ropeOut: null };
    }
    const grips: { left?: GripPoint; right?: GripPoint } = { ...m.grips };
    for (const h of hands) {
      const list = hops[h];
      const k = list.findIndex((x) => Math.abs(progress - x) < reach);
      if (!grips[h] || k < 0) continue;
      const x = list[k];
      // Two hops close together share the time between them.
      const before = Math.min(reach, k ? (x - list[k - 1]) / 2 : reach), after = Math.min(reach, k < list.length - 1 ? (list[k + 1] - x) / 2 : reach);
      if (progress < x - before || progress > x + after) continue;
      const a = inner(Math.min(progress, x - 1e-6)).grips[h], b = inner(Math.max(progress, x + 1e-6)).grips[h];
      if (!a || !b) continue;
      const t = smoothstep(x - before, x + after, progress);
      grips[h] = { ...(t < 0.5 ? a : b), position: vLerp(a.position, b.position, t), orientation: quatSlerp(a.orientation, b.orientation, t) };
    }
    return { ...m, grips };
  };
  return { ...stop, at };
}

/** Where the harness is when the eye is at `eye`, looking `yaw` left of -z: out of sight below. */
export const hipOf = (eye: Vec3, yaw: number, down = 0.72, forward = 0.12): Vec3 => [eye[0] - Math.sin(yaw) * forward, eye[1] - down, eye[2] - Math.cos(yaw) * forward];

/**
 * Rope that nothing pulls straight: from `from` metres before its end it turns
 * over as tightly as it likes to, no more, and falls away towards `to`.
 */
export function fallingAway(points: readonly Vec3[], from: number, to: Vec3, radius = 0.05): Vec3[] {
  const s = lengths(points), all = s[s.length - 1], first = s.findIndex((l) => l > all - from);
  const out = points.slice(0, first) as Vec3[];
  let way = vNorm(vSub(points[first - 1], points[first - 2]));
  const steps = 6;
  for (let i = first; i < points.length; i++) {
    let p = out[i - 1];
    const step = (s[i] - s[i - 1]) / steps;
    for (let k = 0; k < steps; k++) {
      const want = vNorm(vAdd(vNorm(vSub(to, p)), [0, -0.3, 0])), axis = vCross(way, want), angle = Math.atan2(vLen(axis), vDot(way, want));
      // Straight back over itself: out of the rock, whichever way that is.
      const about = vLen(axis) > 1e-3 ? vNorm(axis) : ([1, 0, 0] as Vec3);
      way = vNorm(quatRotate(quatAxisAngle(about, Math.min(angle * 0.5, step / radius)), way));
      p = vAdd(p, vScale(way, step));
    }
    out.push(p);
  }
  return out;
}
