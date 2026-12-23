/**
 * A progress-capture pulley on a rope that runs along a ridge. Nothing hangs
 * plumb here: the rope comes from the second behind, through the pulley, and
 * goes on to the leader ahead, nearly straight. The sling, the locker and the
 * pulley lie along whatever is left over of the two pulls and their own weight.
 *
 * STATICS. The rig swings until it lies along the net pull on the pulley, and
 * the pulley turns in its own plane until the two strands balance about its
 * attachment hole. With the rope running, both strands pull almost alike and
 * the rig stands out sideways to the rope. With the second's weight on it the
 * cam holds, only the second's strand pulls, and the rig swings to point at
 * the second.
 */

import { carabinerPoints } from "./carabiner";
import { DEG, bisect, clamp, lerp, quatAxisAngle, quatFromBasis, quatMul, quatRotate, smoothstep, vAdd, vCross, vDist, vDot, vLerp, vNorm, vScale, vSub } from "./math";
import { PULLEY, pulleyHang } from "./progressCapture";
import type { Pose, Quat, Vec2, Vec3 } from "./types";

/** Two points the rope passes, a few metres either side of the boulder, in its frame: towards the second, and towards the leader. */
export interface RidgeRope {
  from: Vec3;
  to: Vec3;
}

export interface Crest {
  /** Level direction the leader goes in, (x, z). */
  direction?: Vec2;
  /** How steeply the crest climbs that way, radians. */
  slope?: number;
  /** How far the rope passes from the middle of the boulder: positive to its right as the leader goes. */
  beside?: number;
  /** Height of the rope beside the boulder, from the sling line. */
  height?: number;
  /** Distance to each point along the crest. */
  reach?: number;
}

/** The rope past a boulder from the lie of the crest, for when there are no points to give. */
export function crestRope({ direction = [0, -1], slope = 14 * DEG, beside = -0.62, height = 0.04, reach = 3 }: Crest = {}): RidgeRope {
  const [x, z] = direction, l = Math.hypot(x, z);
  const on: Vec3 = [(x / l) * Math.cos(slope), Math.sin(slope), (z / l) * Math.cos(slope)];
  const middle: Vec3 = [(-z / l) * beside, height, (x / l) * beside];
  return { from: vAdd(middle, vScale(on, -reach)), to: vAdd(middle, vScale(on, reach)) };
}

/** Angle round the boulder, from +Z towards +X. */
export const bearing = (v: Vec3) => Math.atan2(v[0], v[2]);

/**
 * How far the pull on a cinched sling may point away from straight out before
 * the sling creeps round the rock. The strands leave the hitch 60 degrees
 * either side, and the rock's friction lets one pull harder than the other by
 * the rope-round-a-post rule. The friction is an assumption, on the low side
 * for webbing on dry rock.
 */
export const SLING_FRICTION = 0.25;
export const creepAngle = (friction = SLING_FRICTION) => Math.atan(Math.sqrt(3) * Math.tanh((friction * (240 * DEG)) / 2));

/** Newtons: pull of the rope while it runs to the leader; what the sheave leaves of it behind; and a second hanging on the cam. */
export const RUNNING_PULL = 40;
const SHEAVE_LOSS = 0.09;
export const FALL_PULL = 2500;
/** Pulley and locker, 155 g, and the rope they hold up. */
const WEIGHT = 3.3;

/** `fall` 0 is the rope running to the leader, 1 the second's whole weight on the cam. Eased, as the rig swings most for the first few newtons. */
const pulls = (fall: number) => {
  const f = fall ** 2.2;
  return { second: RUNNING_PULL * (1 - SHEAVE_LOSS) * (FALL_PULL / RUNNING_PULL) ** f, leader: RUNNING_PULL * 0.12 ** f };
};

const HANG = pulleyHang([0, 0, 0]);
const HOLE: Vec3 = [PULLEY.hole[0], PULLEY.hole[1], 0];
/** Where the locker carries the pulley's hole, hanging plumb. */
const HOOK = vAdd(HANG.pulley.position, quatRotate(HANG.pulley.orientation, HOLE));
const ROD = carabinerPoints("offset-d").rodRadius;

/** The plumb rig's axes when it lies along `lie` instead of down, the rope still running from the second to the leader. */
export function rigTurn(lie: Vec3, { from, to }: RidgeRope): Quat {
  const y = vScale(lie, -1);
  const on = vSub(to, from);
  const z = vNorm(vSub(on, vScale(y, vDot(on, y))));
  return quatFromBasis(vCross(y, z), y, z);
}

/** Pulley hung from a locker bearing at `seat`, turned by `swing` in its own plane. */
export function pulleyAt(seat: Vec3, turn: Quat, swing: number): Pose {
  const orientation = quatMul(quatMul(turn, HANG.pulley.orientation), quatAxisAngle([0, 0, 1], swing));
  return { position: vSub(vAdd(seat, quatRotate(turn, HOOK)), quatRotate(orientation, HOLE)), orientation };
}
export const lockerAt = (seat: Vec3, turn: Quat): Pose => ({ position: vAdd(seat, quatRotate(turn, HANG.carabiner.position)), orientation: quatMul(turn, HANG.carabiner.orientation) });
export const seatFrom = (bar: Vec3, lie: Vec3): Vec3 => vAdd(bar, vScale(lie, ROD));

const into = ({ position, orientation: [x, y, z, w] }: Pose, p: Vec3) => quatRotate([-x, -y, -z, w], vSub(p, position));
const near = (a: number, middle: number) => a - 2 * Math.PI * Math.round((a - middle) / (2 * Math.PI));
/** Bend the rope takes easily. */
const EASY = 0.045;

/** Pulley frame, middle of the rope: over the sheave from the second's strand, pressed to it under the cam, and curving off towards the leader's. */
function overSheave(second: number, leader: number, rope: number) {
  const r = PULLEY.sheave + rope / 2;
  // It leaves at the cam, or further round if it has to turn back up.
  const off = Math.min(second - 90 * DEG, 90 * DEG - 40 * DEG * smoothstep(20 * DEG, 80 * DEG, leader) + Math.min(0, leader));
  const on = Math.max(second - 90 * DEG, off + 2 * DEG);
  const arc = Array.from({ length: 27 }, (_, i): Vec3 => {
    const a = lerp(on, off, i / 26);
    return [r * Math.cos(a), r * Math.sin(a), 0];
  });
  const heading = off - 90 * DEG;
  let [x, y] = arc[26];
  const step = Math.max((leader - heading) * EASY, 0.002) / 16;
  const curve = Array.from({ length: 16 }, (_, i): Vec3 => {
    const a = lerp(heading, leader, (i + 0.5) / 16);
    return [(x += step * Math.cos(a)), (y += step * Math.sin(a)), 0];
  });
  return [...arc, ...curve];
}

/** Directions of the two straight strands in the pulley's plane. */
function strands(pose: Pose, { from, to }: RidgeRope, rope: number) {
  const a = into(pose, from), b = into(pose, to);
  let second = near(Math.atan2(a[1], a[0]), 225 * DEG), leader = near(Math.atan2(b[1], b[0]), 45 * DEG);
  for (let i = 0; i < 4; i++) {
    const over = overSheave(second, leader, rope);
    const p = over[0], q = over[over.length - 1];
    second = near(Math.atan2(a[1] - p[1], a[0] - p[0]), 225 * DEG);
    leader = near(Math.atan2(b[1] - q[1], b[0] - q[0]), 45 * DEG);
  }
  return { a, b, second, leader };
}

export interface Settled {
  /** Unit vector the sling, locker and pulley lie along, from the hitch. */
  lie: Vec3;
  /** Turn of the pulley in its own plane from hanging plumb, radians. */
  swing: number;
  /** Net pull on the sling, newtons. */
  pull: Vec3;
}

/** Where the rig comes to rest, when a sling's end hangs `tail` from `anchor`. */
export function settle(anchor: Vec3, tail: number, rope: RidgeRope, opts: { fall?: number; ropeSize?: number; start?: Vec3 } = {}): Settled {
  const { fall = 0, ropeSize = 0.0095 } = opts;
  const t = pulls(fall);
  let lie = opts.start ?? vNorm(vSub(vLerp(rope.from, rope.to, 0.5), anchor));
  let swing = 0, pull: Vec3 = [0, 0, 0];
  for (let i = 0; i < 60; i++) {
    const seat = seatFrom(vAdd(anchor, vScale(lie, tail)), lie), turn = rigTurn(lie, rope);
    // The pulley turns until neither strand has the better of the other about its hole.
    const moment = (s: number) => {
      const { second, leader } = strands(pulleyAt(seat, turn, s), rope, ropeSize);
      const over = overSheave(second, leader, ropeSize);
      const about = (p: Vec3, a: number) => (p[0] - HOLE[0]) * Math.sin(a) - (p[1] - HOLE[1]) * Math.cos(a);
      return t.second * about(over[0], second) + t.leader * about(over[over.length - 1], leader);
    };
    swing = bisect(moment, -75 * DEG, 45 * DEG, 18);
    const { position } = pulleyAt(seat, turn, swing);
    const towards = (p: Vec3, n: number) => vScale(vNorm(vSub(p, position)), n);
    pull = vAdd(vAdd(towards(rope.from, t.second), towards(rope.to, t.leader)), [0, -WEIGHT, 0]);
    const next = vNorm(vLerp(lie, vNorm(pull), 0.5));
    const moved = vDist(next, lie);
    lie = next;
    if (moved < 1e-6) break;
  }
  return { lie, swing, pull };
}

const FAR = 40;

/**
 * The whole rope from the second's point to the leader's through a pulley, in
 * the pulley's frame. `slack` 1 hangs from it in easy loops, 0 is drawn
 * straight. `shift` moves the rope at the pulley aside, as it is laid in.
 */
export function ridgeRopePath(pose: Pose, rope: RidgeRope, slack: number, shift: Vec3 = [0, 0, 0], size = 0.0095): Vec3[] {
  const { a, b, second, leader } = strands(pose, rope, size);
  const over = overSheave(lerp(second, 270 * DEG, slack), lerp(leader, 84 * DEG, slack), size);
  const down = into({ position: [0, 0, 0], orientation: pose.orientation }, [0, -1, 0]);
  const run = (q: Vec3, before: Vec3, end: Vec3) => {
    const d = vNorm(vSub(q, before)), l = vDist(q, end);
    const c1 = vAdd(q, vScale(d, lerp(l / 3, 0.3, slack))), c2 = vLerp(end, q, 1 / 3);
    return Array.from({ length: FAR }, (_, i): Vec3 => {
      // Closer together near the pulley.
      const t = ((i + 1) / FAR) ** 1.6, u = 1 - t;
      const p = vAdd(vAdd(vScale(q, u ** 3), vScale(c1, 3 * u * u * t)), vAdd(vScale(c2, 3 * u * t * t), vScale(end, t ** 3)));
      return vAdd(p, vScale(down, slack * 0.08 * l * t * u));
    });
  };
  const points = [...run(over[0], over[1], a).reverse(), ...over, ...run(over[over.length - 1], over[over.length - 2], b)];
  return shift.some(Boolean) ? points.map((p) => vAdd(p, vScale(shift, Math.exp(-((Math.hypot(...p) / 0.18) ** 2))))) : points;
}

/** Turn one direction towards another by a share of the angle between them. */
export function swingTowards(a: Vec3, b: Vec3, t: number): Vec3 {
  const angle = Math.acos(clamp(vDot(a, b), -1, 1));
  return angle < 1e-6 ? b : vNorm(vAdd(vScale(a, Math.sin((1 - t) * angle)), vScale(b, Math.sin(t * angle))));
}
