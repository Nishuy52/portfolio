/** What the hands hold along the route: the form the planner writes and the page plays back. */

import { Quaternion, Vector3 } from "three";
import type { StopId } from "@/lib/rigs/contract";
import type { PoseName } from "../poses";
import type { Side } from "../skeleton";

/**
 * free    nothing: low at its side of the view
 * hand    a glove on the rock
 * hook, stick   an ice tool on an edge, or in ice
 * ready   an ice tool in the hand, low in the view, for want of a hold
 * pack    behind the shoulder, at the backpack, where tools are taken out and put away
 * axe     carried over the glacier
 */
export type StayKind = "free" | "hand" | "hook" | "stick" | "ready" | "pack" | "axe";
export const STAY_KINDS: readonly StayKind[] = ["free", "hand", "hook", "stick", "ready", "pack", "axe"];

/** One hand in one place, between two moves. */
export interface Stay {
  kind: StayKind;
  /** Metres along the route (routeAt). The hand is on its way in between. */
  from: number;
  to: number;
  /** Stage metres: the grip point of the hand, or where the pick meets the hold. */
  position: Vector3;
  /** Of the hand. */
  quaternion: Quaternion;
  /** Out of the surface. */
  normal: Vector3;
  /** Sideways lean of the tool, radians; of an empty hand, how far it hangs
   *  back from its usual place, metres. */
  lean: number;
  pose: PoseName;
  /** How far a hand swings out from the rock on the way here, metres; for a
   *  swing of a tool, what is over 0.07 of it holds the drawn hand back from the ice. */
  arc: number;
  /** How far along the way here it is after each quarter of the
   *  scrolling, 0..1. The page does not climb evenly, and a swing should. */
  pace?: readonly [number, number, number];
}

export interface HandsPlan {
  left: readonly Stay[];
  right: readonly Stay[];
  /** Where on the route each stop is, and where the hands are free again:
   *  the same place, or at a belay when the card has been read. */
  stops: readonly { id: StopId; at: number; free: number }[];
  empty: readonly EmptyHand[];
  round: readonly WayRound[];
}
/** Over these shares of a stop a hand the rig leads has nothing in it. */
export interface EmptyHand {
  id: StopId;
  side: Side;
  from: number;
  to: number;
}
/** How a hand on gear goes round the rock beside it, at even places through a
 *  stop: see `round.ts`. */
export interface WayRound {
  id: StopId;
  side: Side;
  /** How many places the whole stop has. */
  places: number;
  /** The first place; before it and after the last there is nothing in the way. */
  first: number;
  /** Elbow swung, radians; wrist bent more, degrees; held off towards the climber, metres. */
  ways: readonly (readonly [swing: number, flex: number, off: number])[];
}
export type StaysOf = Record<Side, readonly Stay[]>;

/* ---------- as a file ---------- */

/** What is kept of a stay, all whole numbers: kind, from and to (mm), then the
 *  swing (mm) and how far it hangs back (mm) if it does, and the pace of a free one, or for a hold its pose, position (0.1 mm), hand (1/10000),
 *  normal (1/1000), lean (mrad), swing (mm), and its pace (1/1000). */
export type StayRow = readonly number[];
export interface PlanFile {
  /** Names the poses the rows count into. */
  poses: readonly PoseName[];
  stops: readonly (readonly [StopId, number, number])[];
  /** Stop, left (0) or right (1), from and to in 1/1000 of it. */
  empty: readonly (readonly [StopId, number, number, number])[];
  /** Stop, left (0) or right (1), places in all, the first of these, then swing (mrad), flex and off (mm) of each. */
  round: readonly (readonly [StopId, ...number[]])[];
  left: readonly StayRow[];
  right: readonly StayRow[];
}

const whole = (v: number, unit: number) => Math.round(v * unit) + 0;

export function packPlan(plan: HandsPlan): PlanFile {
  const poses = [...new Set([...plan.left, ...plan.right].map((s) => s.pose))].sort();
  const row = (s: Stay): StayRow => {
    const times = [STAY_KINDS.indexOf(s.kind), whole(s.from, 1000), whole(s.to, 1000)];
    if (s.pace && s.kind === "free") return [...times, whole(s.arc, 1e3), whole(s.lean, 1e3), ...s.pace.map((v) => whole(v, 1e3))];
    if (s.kind !== "hand" && s.kind !== "hook" && s.kind !== "stick") return s.lean ? [...times, whole(s.arc, 1e3), whole(s.lean, 1e3)] : [...times, whole(s.arc, 1e3)];
    return [
      ...times,
      poses.indexOf(s.pose),
      ...s.position.toArray().map((v) => whole(v, 1e4)),
      ...s.quaternion.toArray().map((v) => whole(v, 1e4)),
      ...s.normal.toArray().map((v) => whole(v, 1e3)),
      whole(s.lean, 1e3),
      whole(s.arc, 1e3),
      ...(s.pace ?? []).map((v) => whole(v, 1e3)),
    ];
  };
  return { poses, stops: plan.stops.map(({ id, at, free }) => [id, whole(at, 1e7), whole(free, 1e7)]), empty: plan.empty.map((e) => [e.id, e.side === "left" ? 0 : 1, whole(e.from, 1e3), whole(e.to, 1e3)]), round: plan.round.map((r) => [r.id, r.side === "left" ? 0 : 1, r.places, r.first, ...r.ways.flatMap(([swing, flex, off]) => [whole(swing, 1e3), whole(flex, 1), whole(off, 1e3)])]), left: plan.left.map(row), right: plan.right.map(row) };
}

export function unpackPlan(file: PlanFile): HandsPlan {
  const stay = ([kind, from, to, ...r]: StayRow): Stay => {
    const times = { kind: STAY_KINDS[kind], from: from / 1000, to: to / 1000 };
    if (r.length < 6) return { ...times, pose: "rest", position: new Vector3(), quaternion: new Quaternion(), normal: new Vector3(0, 0, 1), arc: r[0] / 1000, lean: (r[1] ?? 0) / 1000, ...(r.length === 5 && { pace: [r[2] / 1000, r[3] / 1000, r[4] / 1000] as const }) };
    const [pose, x, y, z, a, b, c, d, nx, ny, nz, lean, arc, ...pace] = r;
    return {
      ...times,
      pose: file.poses[pose],
      position: new Vector3(x, y, z).divideScalar(1e4),
      quaternion: new Quaternion(a, b, c, d).normalize(),
      normal: new Vector3(nx, ny, nz).normalize(),
      lean: lean / 1000,
      arc: arc / 1000,
      ...(pace.length === 3 && { pace: [pace[0] / 1000, pace[1] / 1000, pace[2] / 1000] as const }),
    };
  };
  return { left: file.left.map(stay), right: file.right.map(stay), stops: file.stops.map(([id, at, free]) => ({ id, at: at / 1e7, free: free / 1e7 })), empty: file.empty.map(([id, side, from, to]) => ({ id, side: side ? "right" : "left", from: from / 1e3, to: to / 1e3 })), round: file.round.map(([id, side, places, first, ...v]) => ({ id, side: side ? "right" : "left", places, first, ways: Array.from({ length: v.length / 3 }, (_, i) => [v[3 * i] / 1e3, v[3 * i + 1], v[3 * i + 2] / 1e3] as const) })) };
}
