/** The rock, ice and snow of the whole route as a hand meets them. For the planner and the tests: too slow for the page. */

import { Quaternion, Vector3 } from "three";
import { getFace } from "@/lib/scene/climbView";
import { FACE_V, TOP_OUT, WALL_BREAK, WALL_TOP } from "@/lib/scene/face";
import { createGlacierGround } from "@/lib/scene/glacier";
import { icicleRadius } from "@/lib/scene/ice";
import { fromRidge } from "@/lib/scene/massif";
import type { Vec3 } from "@/lib/scene/math";
import { getRidge } from "@/lib/scene/placements";
import type { HandPlacement } from "../ik";
import type { PoseSample } from "../poses";
import { BONES, type BoneName, type Side, forwardKinematics } from "../skeleton";
import type { RigidPose } from "../tool";

const face = getFace();
const glacier = createGlacierGround(face);
const ridge = getRidge();
/** A height field looked up on a 2 cm lattice: the same few places are asked for many thousand times. */
function lattice(height: (x: number, z: number) => number): (x: number, z: number) => number {
  const seen = new Map<number, number>();
  const step = 0.02;
  const node = (i: number, k: number) => {
    const key = (i + 50000) * 100000 + (k + 50000);
    let h = seen.get(key);
    if (h === undefined) seen.set(key, (h = height(i * step, k * step)));
    return h;
  };
  return (x, z) => {
    const [i, k] = [Math.floor(x / step), Math.floor(z / step)];
    const [a, b] = [x / step - i, z / step - k];
    return (node(i, k) * (1 - a) + node(i + 1, k) * a) * (1 - b) + (node(i, k + 1) * (1 - a) + node(i + 1, k + 1) * a) * b;
  };
}
export const groundAt = lattice((x, z) => glacier.heightAt(x, -z));
export const crestAt = lattice((x, z) => ridge.topAt(x, z));
const bareAt = lattice((x, z) => ridge.heightAt(x, z));

/** Height over ground that rises, square to it. */
function over(height: (x: number, z: number) => number, x: number, y: number, z: number): number {
  const h = y - height(x, z);
  if (h > 0.4 || h < -0.4) return h;
  const d = 0.03;
  return h / Math.hypot(1, (height(x + d, z) - height(x - d, z)) / (2 * d), (height(x, z + d) - height(x, z - d)) / (2 * d));
}

/** What stands off the wall: horns, as rings from the bottom up, and icicles. */
const horns = face.hornForms.map((form) => {
  const rings = Array.from({ length: 13 }, (_, i) => form.ring(i / 12).map(([x, , z]) => [x, z] as const));
  const [base, top] = [form.ring(0)[0][1], form.tip[1]];
  return { rings, base, top, tip: form.tip };
});
const icicles = face.ice.curtainsBetween(FACE_V.from, FACE_V.to).flatMap((c) =>
  c.icicles.flatMap((i) => {
    const e = face.ice.edgeAt(c, i.u);
    if (e.strength < 0.3 || face.iceThicknessAt(i.u, e.v) < 0.1) return [];
    return [{ icicle: i, u: i.u, v: e.v + 0.04, w: face.hullHeightAt(i.u, e.v + 0.04) - i.radius * 0.8 }];
  }),
);
/** Distance from a point on the wall to the nearest horn or icicle, if near. */
function standingOff(x: number, y: number, z: number): number {
  let near = Infinity;
  for (const { rings, base, top, tip } of horns) {
    if (y < base - 0.2 || y > top + 0.2 || Math.hypot(x - tip[0], z - tip[2]) > 1) continue;
    const t = Math.min(12, Math.max(0, ((y - base) / (top - base)) * 12));
    const [i, k] = [Math.min(11, Math.floor(t)), t - Math.min(11, Math.floor(t))];
    // Convex, corners in order: inside is behind every edge.
    const ring = rings[i].map(([a, b], n) => [a + (rings[i + 1][n][0] - a) * k, b + (rings[i + 1][n][1] - b) * k]);
    let [inside, edge] = [true, Infinity];
    ring.forEach(([ax, az], n) => {
      const [bx, bz] = ring[(n + 1) % ring.length];
      const [ex, ez] = [bx - ax, bz - az];
      if (ex * (z - az) - ez * (x - ax) > 0) inside = false;
      const f = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
      edge = Math.min(edge, Math.hypot(x - ax - f * ex, z - az - f * ez));
    });
    const [side, up] = [inside ? -edge : edge, Math.max(base - y, y - top)];
    near = Math.min(near, side > 0 && up > 0 ? Math.hypot(side, up) : Math.max(side, up));
  }
  for (const { icicle, u, v, w } of icicles) {
    if (Math.abs(x - u) > 0.3 || y > v + 0.2 || y < v - icicle.length - 0.2) continue;
    const t = Math.min(1, Math.max(0, (v - y) / (icicle.length + 0.04)));
    near = Math.min(near, Math.hypot(x - u, z - w, y - (v - t * (icicle.length + 0.04))) - icicleRadius(icicle, t));
  }
  return near;
}

/** The upper wall starts here, and what is this far in is behind it. */
const UPPER = { foot: WALL_BREAK.rise + 20.1, back: -WALL_BREAK.setback - 4 } as const;

/** How far a point is outside whatever is there, metres; negative inside.
 *  `hull` ignores cracks. */
export function clearanceAt(x: number, y: number, z: number, hull = true): number {
  const upper = y > UPPER.foot;
  if (z < -8 && !(upper && z > UPPER.back)) return groundClearance(x, y, z, hull);
  return Math.min(groundClearance(x, y, z, hull), upper ? standingOff(x, y - WALL_BREAK.rise, z + WALL_BREAK.setback) : standingOff(x, y, z));
}

function groundClearance(x: number, y: number, z: number, hull: boolean): number {
  const out = (u: number, v: number, w: number) => w - (hull ? face.hullHeightAt(u, v) : face.heightAt(u, v));
  // At the top of a wall it is out of the rock that is over the edge or in front of it.
  if (z > -8 && y < TOP_OUT + 0.3) return y < TOP_OUT - 0.4 ? out(x, y, z) : Math.max(out(x, Math.min(y, TOP_OUT - 0.02), z), over(groundAt, x, y, z));
  if (y > UPPER.foot && z > UPPER.back) {
    const wall = out(x, Math.min(y, WALL_TOP - 0.02) - WALL_BREAK.rise, z + WALL_BREAK.setback);
    if (y > WALL_TOP - 0.4) return Math.max(wall, over(crestAt, x, y, z));
    // At its foot it is the wall or the ground, whichever is nearer.
    return y < UPPER.foot + 2.4 && z > -WALL_BREAK.setback - 1 ? Math.min(over(groundAt, x, y, z), wall) : wall;
  }
  if (y <= WALL_TOP - 4.5) return over(groundAt, x, y, z);
  const clear = over(crestAt, x, y, z);
  if (clear > 0.1) return clear;
  // From above, the whole of a block is rock down to the ground: its waist, where a sling lies, is not.
  const beside = besideBlock(x, y, z);
  return beside === null ? clear : Math.min(beside, over(bareAt, x, y, z));
}

/** The ridge's blocks as they stand, ring over ring from the bottom. */
const blocks = ridge.solids.flatMap((solid) => {
  if (!solid.id.startsWith("ridge-horn")) return [];
  const levels = solid.levels.map((t) => solid.ring(t).map((p) => fromRidge([...p])));
  const rings = [...levels, levels[0].map(() => fromRidge([...solid.tip]))];
  const at = rings.map((ring) => ring.reduce((sum, p) => sum + p[1], 0) / ring.length);
  const [xs, zs] = [0, 2].map((c) => rings.flatMap((ring) => ring.map((p) => p[c])));
  return [{ rings, at, box: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] }];
});
/** How far a point is from the block it is at, metres, negative inside; null where there is none. */
function besideBlock(x: number, y: number, z: number): number | null {
  for (const { rings, at, box } of blocks) {
    if (x < box[0] || x > box[1] || z < box[2] || z > box[3]) continue;
    const top = at.length - 1;
    const i = Math.min(top - 1, Math.max(0, at.findLastIndex((h) => h <= y))), k = Math.min(1, Math.max(0, (y - at[i]) / (at[i + 1] - at[i] || 1)));
    const ring = rings[i].map((p, n) => [p[0] + (rings[i + 1][n][0] - p[0]) * k, p[2] + (rings[i + 1][n][2] - p[2]) * k]);
    let [inside, edge] = [false, Infinity];
    ring.forEach(([ax, az], n) => {
      const [bx, bz] = ring[(n + 1) % ring.length], [ex, ez] = [bx - ax, bz - az];
      if (az > z !== bz > z && x < ax + (ex * (z - az)) / ez) inside = !inside;
      const f = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
      edge = Math.min(edge, Math.hypot(x - ax - f * ex, z - az - f * ez));
    });
    const side = inside ? -edge : edge, up = y - at[top];
    return side > 0 && up > 0 ? Math.hypot(side, up) : Math.max(side, up);
  }
  return null;
}


/** Balls that fill a glove: finger joints and pads, the palm and the wrist. */
interface Ball {
  at: Vector3;
  r: number;
  tip: boolean;
}
const ballsOf = new WeakMap<PoseSample, Partial<Record<Side, Ball[]>>>();
/** The library's own poses are asked for over and over. */
function cachedBalls(pose: PoseSample, side: Side): Ball[] {
  let of = ballsOf.get(pose);
  if (!of) ballsOf.set(pose, (of = {}));
  return (of[side] ??= gloveBalls(pose, side));
}
export function gloveBalls(pose: PoseSample, side: Side): Ball[] {
  const fk = forwardKinematics(pose.rotations);
  const s = side === "right" ? 1 : -1;
  const balls: Ball[] = [];
  for (const b of BONES) {
    if (b.name === ("forearm" as BoneName) || b.name === "wrist") continue;
    const t = fk[b.name];
    const last = /Dip$|Ip$/.test(b.name);
    for (const k of last ? [0.4, 0.85] : [0, 0.5]) balls.push({ at: new Vector3(0, b.length * k, 0).applyQuaternion(t.quaternion).add(t.position), r: b.radius[1] * 0.9, tip: last });
  }
  for (const [x, y] of [[0, 0.01], [0.02, 0.05], [-0.02, 0.05], [0, 0.08]]) balls.push({ at: new Vector3(x, y, 0), r: 0.013, tip: false });
  for (const b of balls) b.at.x *= s;
  return balls;
}

/** Deepest point of a glove in the rock, metres (0 = clear), and of its fingertips. */
export function gloveDepth(wrist: Vector3, hand: Quaternion, pose: PoseSample, side: Side, hull = true): { palm: number; tips: number } {
  let [palm, tips] = [0, 0];
  const p = new Vector3();
  for (const { at, r, tip } of cachedBalls(pose, side)) {
    p.copy(at).applyQuaternion(hand).add(wrist);
    const deep = r - clearanceAt(p.x, p.y, p.z, hull);
    if (tip) tips = Math.max(tips, deep);
    else palm = Math.max(palm, deep);
  }
  return { palm, tips };
}

/** How far each fingertip but the thumb's is off the rock behind it or under it, metres, from the index on. */
export function tipsOff(wrist: Vector3, hand: Quaternion, pose: PoseSample, side: Side): number[] {
  const fk = forwardKinematics(pose.rotations), s = side === "right" ? 1 : -1;
  return BONES.filter((b) => /Dip$/.test(b.name)).map((b) => {
    const q = new Vector3(0, b.length * 0.85, 0).applyQuaternion(fk[b.name].quaternion).add(fk[b.name].position);
    q.setX(q.x * s).applyQuaternion(hand).add(wrist);
    const r = b.radius[1] * 0.9, behind = clearanceAt(q.x, q.y, q.z) - r;
    let under = 0;
    while (under < behind && clearanceAt(q.x, q.y - under - r, q.z) > 0) under += 0.004;
    return Math.min(behind, under);
  });
}

/** Deepest part of the forearm, from the cuff to near the elbow. */
export function forearmDepth(p: HandPlacement, eye: Vec3): number {
  let deep = 0;
  for (const k of [0.05, 0.11, 0.17]) {
    const q = new Vector3(0, -k, 0).applyQuaternion(p.forearm).add(p.wrist);
    deep = Math.max(deep, 0.034 - clearanceAt(q.x + eye[0], q.y + eye[1], q.z + eye[2]));
  }
  return deep;
}

/** Down the shaft, and the back of the head, but not the pick. */
export const SHAFT: readonly Vec3[] = [[0, -0.02, 0.004], [0, 0.06, 0], [0, 0.14, 0.02], [0, 0.22, 0.02], [0, 0.3, 0.005], [0, 0.33, 0.02]];
export function shaftDepth(tool: RigidPose, eye: Vec3 = [0, 0, 0]): number {
  let deep = 0;
  for (const s of SHAFT) {
    const q = new Vector3(...s).applyQuaternion(tool.quaternion).add(tool.position);
    deep = Math.max(deep, 0.013 - clearanceAt(q.x + eye[0], q.y + eye[1], q.z + eye[2]));
  }
  return deep;
}
/** Here, and ways out to each side. Depth is measured straight down on the
 *  ridge: beside an upright face the way out is sideways, and shorter. */
const OUT = [0, 0.02, 0.05, 0.09, 0.14].flatMap((r) => (r ? [0, 1, 2, 3, 4, 5, 6, 7].map((k) => new Vector3(r * Math.cos((k * Math.PI) / 4), 0, r * Math.sin((k * Math.PI) / 4))) : [new Vector3()]));
/** How deep something is in the rock: the shortest way out. */
export const outOf = (deep: (off: Vector3) => number) => {
  let least = deep(OUT[0]);
  if (least < 0.005) return least;
  // From near to far: none further out than the best can better it.
  for (const d of OUT.slice(1)) {
    if (d.length() >= least) break;
    least = Math.min(least, d.length() + Math.max(0, deep(d)));
  }
  return least;
};
/** The sleeve from below the cuff to the shoulder, and how thick it is there. */
export function sleeve({ wrist, forearm, body }: Pick<HandPlacement, "wrist" | "forearm" | "body">): { at: Vector3; thick: number }[] {
  const elbow = new Vector3(0, -0.3, 0).applyQuaternion(forearm).add(wrist);
  return [
    ...[0.05, 0.11, 0.17, 0.23, 0.29].map((k) => ({ at: wrist.clone().lerp(elbow, k / 0.3), thick: 0.034 })),
    ...[0.2, 0.4, 0.6, 0.8].map((k) => ({ at: elbow.clone().lerp(body, k), thick: 0.04 })),
  ];
}
export { face };
