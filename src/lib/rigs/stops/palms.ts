/**
 * Palms clear of the rock. The gear says where a hand takes hold and which way
 * it comes; what the rock is like there, it does not know. Where the glove or
 * the forearm would be in it, the hand turns about what it holds until it is
 * clear: no more than it has to, and no quicker than a hand would. Where no
 * turn is enough, it comes off the rock by a little, towards the eye. What is
 * held round its length may be held from any side of it: there the hand starts
 * from going straight on from its forearm.
 */

import { Matrix4, Quaternion, Vector3 } from "three";
import { quatMul, smoothstep } from "@/lib/gear/math";
import type { GripPoint, Quat, Vec3 } from "@/lib/gear/types";
import { fromGripPoint } from "@/lib/hands/grips";
import { DEFAULT_ARM, placeHand } from "@/lib/hands/ik";
import { getPose, type PoseName } from "@/lib/hands/poses";
import { BONES, forwardKinematics } from "@/lib/hands/skeleton";
import { getFace } from "@/lib/scene/climbView";
import { wallRise, wallSetback } from "@/lib/scene/face";
import { journeyAt } from "@/lib/scene/journey";
import { getRidge } from "@/lib/scene/placements";
import type { StopId } from "../contract";
import type { Moment } from "../model";
import { LAYOUT, RANGES } from "./eyes";

/** The arm as the hands have it in the journey. */
export const ARM = { ...DEFAULT_ARM, upperArm: 0.33, forearm: 0.3, pole: new Vector3(0.62, -0.5, 0.1) };

const HANDS = ["left", "right"] as const;
type Hand = (typeof HANDS)[number];

/** A height field looked up between points of a lattice: the same few places are asked for many thousand times. */
export function lattice(height: (a: number, b: number) => number, step: number): (a: number, b: number) => number {
  const seen = new Map<number, number>();
  const node = (i: number, k: number) => {
    const key = (i + 50000) * 100000 + (k + 50000);
    let h = seen.get(key);
    if (h === undefined) seen.set(key, (h = height(i * step, k * step)));
    return h;
  };
  return (x, y) => {
    const i = Math.floor(x / step), k = Math.floor(y / step), a = x / step - i, b = y / step - k;
    return (node(i, k) * (1 - a) + node(i + 1, k) * a) * (1 - b) + (node(i, k + 1) * (1 - a) + node(i + 1, k + 1) * a) * b;
  };
}
/** Without its cracks: nobody's palm goes into one. */
const wall = lattice((u, v) => getFace().hullHeightAt(u, v), 0.015);
const crest = lattice((x, z) => getRidge().topAt(x, z), 0.015);

/** How deep a point is in the rock at a stop, less than 0 when it is out of it. */
function rockAt(id: StopId): (x: number, y: number, z: number) => number {
  if (id === "last-belay" || id === "simul-ridge" || id.startsWith("ridge")) {
    return (x, y, z) => crest(x, z) - y;
  }
  return (x, y, z) => {
    const up = y > 30 ? 30 : 0;
    return wall(x, y - wallRise(up)) - wallSetback(up) - z;
  };
}

/** The glove without its fingertips, which may go where the piece goes: some balls in it, in the hand's frame. */
const gloves = new Map<string, { at: Vector3; r: number }[]>();
function gloveOf(pose: PoseName, side: Hand) {
  const key = `${pose} ${side}`;
  let of = gloves.get(key);
  if (!of) {
    const fk = forwardKinematics(getPose(pose).rotations), s = side === "right" ? 1 : -1;
    of = [];
    for (const b of BONES) {
      if (b.name === "wrist" || (b.name as string) === "forearm" || /Dip$|Ip$/.test(b.name)) continue;
      const t = fk[b.name];
      of.push({ at: new Vector3(0, b.length / 2, 0).applyQuaternion(t.quaternion).add(t.position), r: b.radius[1] * 0.9 });
    }
    for (const [x, y] of [[0, 0.01], [0.02, 0.05], [-0.02, 0.05], [0, 0.08]]) of.push({ at: new Vector3(x, y, 0), r: 0.013 });
    for (const b of of) b.at.x *= s;
    gloves.set(key, of);
  }
  return of;
}

const ROUND: readonly PoseName[] = ["slingPinch", "slingTug", "ropeFist", "nutPinch"];
/** About where the right forearm comes from, from the eye. */
const ELBOW = new Vector3(0.32, -0.55, 0.35);
const Y = new Vector3(0, 1, 0);
const straight = (g: GripPoint, side: Hand) => fromGripPoint(g, { side }).quaternion.toArray() as unknown as Quat;
/** The grip that a hand lying like this has. */
function gripLying(g: GripPoint, side: Hand, lie: Quat): GripPoint {
  const [x, y, z, w] = straight({ ...g, orientation: [0, 0, 0, 1] }, side);
  return { ...g, orientation: quatMul(lie, [-x, -y, -z, w]) };
}

/** How a hand lies on a grip before the rock is asked. */
function lieOf(g: GripPoint, side: Hand, eye: Vector3, yaw: number): Quaternion {
  const { pose, position, quaternion } = fromGripPoint(g, { side });
  if (!ROUND.includes(pose)) return quaternion;
  const x = new Vector3(1, 0, 0).applyQuaternion(quaternion), given = Y.clone().applyQuaternion(quaternion);
  const elbow = ELBOW.clone().setX(side === "right" ? ELBOW.x : -ELBOW.x).applyAxisAngle(Y, yaw).add(eye);
  const y = position.sub(elbow).normalize().addScaledVector(Y, 0.5);
  y.addScaledVector(x, -y.dot(x));
  // A rope along the arm says nothing of the way round it.
  const clear = smoothstep(0.15, 0.5, y.length());
  y.normalize().multiplyScalar(clear).addScaledVector(given, 1 - clear);
  y.addScaledVector(x, -y.dot(x)).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, new Vector3().crossVectors(x, y)));
}

/** A stop's grips as a hand comes to them by itself. To be asked before the hands are eased from hold to hold: the next hold may be of another kind. */
export function fromArm(id: StopId): (progress: number, side: Hand, grip: GripPoint) => GripPoint {
  const { from, to } = RANGES.find((r) => r.id === id)!;
  return (progress, side, grip) => {
    const j = journeyAt(from + (to - from) * progress, LAYOUT);
    return gripLying(grip, side, lieOf(grip, side, new Vector3(...j.eye), j.heading + j.aside).toArray() as unknown as Quat);
  };
}

/** Turns to try, in steps about the axes of the stage, and how many steps at most. */
const STEP = (12 * Math.PI) / 180;
const REACH = 9;
const NEAR: readonly Vec3[] = [0, 1, 2].flatMap((i) => [-1, 1].map((d): Vec3 => [i === 0 ? d : 0, i === 1 ? d : 0, i === 2 ? d : 0]));
/** A glove may press on the rock by this. */
const TOUCH = 0.008;
/** Where it is deeper than this however it turns, it comes out: by no more than fingers are long. */
const DEEP = 0.018, OUT = 0.035;
/** Looks at a stop, and over how many the turn is spread. */
const LOOKS = 180, SPREAD = 5;

const turn = (r: Vec3): Quat => {
  const a = Math.hypot(...r);
  if (a < 1e-9) return [0, 0, 0, 1];
  const s = Math.sin(a / 2) / a;
  return [r[0] * s, r[1] * s, r[2] * s, Math.cos(a / 2)];
};

/** A stop's grips with every palm out of the rock. */
export function palmsClear(id: StopId, at: (progress: number) => Moment): (progress: number, side: Hand, grip: GripPoint) => GripPoint {
  const down = rockAt(id), ridge = id === "last-belay" || id.includes("ridge");
  /** Beside an upright face of the ridge the way out is sideways, and shorter. */
  const deepAt = (x: number, y: number, z: number): number => {
    let deep = down(x, y, z);
    if (!ridge || deep < 0.01) return deep;
    for (const r of [0.02, 0.05, 0.1, 0.16]) {
      if (r >= deep) break;
      for (let k = 0; k < 8; k++) deep = Math.min(deep, r + Math.max(0, down(x + r * Math.cos((k * Math.PI) / 4), y, z + r * Math.sin((k * Math.PI) / 4))));
    }
    return deep;
  };
  const { from, to } = RANGES.find((r) => r.id === id)!;
  const cost = (g: GripPoint, lie0: Quat, side: Hand, r: Vec3, eye: Vector3, view: Quaternion, off = 0): number => {
    const t = fromGripPoint(g, { side }), hand = new Quaternion(...quatMul(turn(r), lie0));
    const inverse = view.clone().invert();
    t.position.addScaledVector(eye.clone().sub(t.position).normalize(), off);
    const p = placeHand({ position: t.position.sub(eye).applyQuaternion(inverse), quaternion: hand.premultiply(inverse), pose: t.pose }, undefined, side, ARM);
    const wrist = p.wrist.applyQuaternion(view).add(eye), lie = p.hand.premultiply(view), fore = p.forearm.premultiply(view);
    let deep = 0;
    const q = new Vector3();
    for (const b of gloveOf(t.pose, side)) {
      q.copy(b.at).applyQuaternion(lie).add(wrist);
      deep = Math.max(deep, deepAt(q.x, q.y, q.z) + b.r);
    }
    for (const k of [0.05, 0.12, 0.19, 0.26]) {
      q.set(0, -k, 0).applyQuaternion(fore).add(wrist);
      deep = Math.max(deep, deepAt(q.x, q.y, q.z) + 0.034);
    }
    return Math.max(0, deep - TOUCH);
  };
  let turns: Record<Hand, (Vec3 | null)[]> | null = null;
  const outs: Record<Hand, number[]> = { left: [], right: [] };
  const lookAt = (p: number) => {
    const j = journeyAt(from + (to - from) * p, LAYOUT);
    const view = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), j.heading + j.aside).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), j.pitch));
    return { eye: new Vector3(...j.eye), view };
  };
  const work = () => {
    const found: Record<Hand, (Vec3 | null)[]> = { left: [], right: [] };
    for (let i = 0; i <= LOOKS; i++) {
      const p = Math.max(1e-6, i / LOOKS), { grips } = at(p), { eye, view } = lookAt(p);
      for (const side of HANDS) {
        const g = grips[side];
        if (!g) {
          found[side].push(null);
          continue;
        }
        const was = found[side][i - 1] ?? null, lie = straight(g, side);
        const worth = (r: Vec3) => cost(g, lie, side, r, eye, view) * 60 + 0.12 * Math.hypot(...r) ** 2 + (was ? 0.5 * Math.hypot(r[0] - was[0], r[1] - was[1], r[2] - was[2]) ** 2 : 0);
        // From as it is, or as it was a moment ago, step by step to where it is better.
        let best: Vec3 = [0, 0, 0], least = worth(best);
        if (least > 0 || was) {
          // Where a little turn does not help, from well round either way too.
          const starts = was && Math.hypot(...was) > 1e-6 ? [was, best] : [best];
          for (let n = 0; n < starts.length; n++) {
            const start = starts[n];
            let here = start, now = worth(here);
            for (let size = STEP * 2, k = 0; size > STEP / 5 && k < REACH * 4; k++) {
              let next = here, low = now;
              for (const n of NEAR) {
                const r: Vec3 = [here[0] + n[0] * size, here[1] + n[1] * size, here[2] + n[2] * size];
                if (Math.hypot(...r) > REACH * STEP) continue;
                const w = worth(r);
                if (w < low - 1e-9) [next, low] = [r, w];
              }
              if (next === here) size /= 2;
              else [here, now] = [next, low];
            }
            if (now < least) [best, least] = [here, now];
            if (n === starts.length - 1 && n < 3 && cost(g, lie, side, best, eye, view) > 0.01) starts.push(...NEAR.map((v): Vec3 => [v[0] * 5 * STEP, v[1] * 5 * STEP, v[2] * 5 * STEP]));
          }
        }
        found[side].push(best);
      }
    }
    const spread = (of: readonly number[]) => {
      const most = of.map((_, i) => Math.max(...of.slice(Math.max(0, i - SPREAD), i + SPREAD + 1)));
      return most.map((_, i) => {
        const near = most.slice(Math.max(0, i - SPREAD), i + SPREAD + 1);
        return near.reduce((s, v) => s + v, 0) / near.length;
      });
    };
    // Spread out, so that it turns in time and not all at once.
    for (const side of HANDS) {
      // Begun early and held a little longer, so that it is all there when it is needed.
      const raw = found[side].map((r, i) => {
        let most = r;
        for (let k = -SPREAD; r && k <= SPREAD; k++) {
          const q = found[side][i + k];
          if (q && Math.hypot(...q) > Math.hypot(...most!)) most = q;
        }
        return most;
      });
      found[side] = raw.map((r, i) => {
        if (!r) return null;
        const sum = [0, 0, 0];
        let all = 0;
        for (let k = -SPREAD; k <= SPREAD; k++) {
          const q = raw[i + k];
          if (!q) continue;
          const w = 1 + Math.cos((Math.PI * k) / (SPREAD + 1));
          all += w;
          q.forEach((v, n) => (sum[n] += v * w));
        }
        return [sum[0] / all, sum[1] / all, sum[2] / all];
      });
      outs[side] = spread(found[side].map((r, i) => {
        const p = Math.max(1e-6, i / LOOKS), g = r && at(p).grips[side];
        // At the Munter turning is enough, and the hands stay low, out of the way of it.
        if (!r || !g || id === "last-belay") return 0;
        const { eye, view } = lookAt(p), lie = straight(g, side);
        let off = 0;
        while (off < OUT && cost(g, lie, side, r, eye, view, off) > DEEP - TOUCH) off += 0.005;
        return off;
      }));
    }
    return found;
  };
  return (progress, side, grip) => {
    const list = (turns ??= work())[side], s = progress * LOOKS, i = Math.min(LOOKS - 1, Math.floor(s)), f = s - i;
    const [a, b] = [list[i] ?? list[i + 1], list[i + 1] ?? list[i]];
    if (!a || !b) return grip;
    const r: Vec3 = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    const turned = Math.hypot(...r) < 1e-4 ? grip : gripLying(grip, side, quatMul(turn(r), straight(grip, side)));
    const off = outs[side][i] + (outs[side][i + 1] - outs[side][i]) * f;
    if (off < 1e-4) return turned;
    const { eye } = lookAt(progress);
    const [x, y, z] = eye.sub(new Vector3(...grip.position)).normalize().multiplyScalar(off).add(new Vector3(...grip.position)).toArray();
    return { ...turned, position: [x, y, z] };
  };
}
