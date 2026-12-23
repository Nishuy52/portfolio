/**
 * A belay plate hung from the anchor in guide mode, to bring up the second.
 *
 * FRAME (metres). Origin in the middle of the plate between its two slots;
 * +Y up, to the large hole it hangs by; +Z out from the rock, towards the
 * climber; the rock behind it at -Z. One strand is used: the slot at +X.
 *
 * HOW IT HOLDS. A bight goes through the slot from the front, and a locker
 * through the bight behind the plate, its spine against the rope and the
 * plate. The second's strand comes out on TOP and hangs down over the brake
 * strand, which comes out UNDER it. Weight on the second's strand draws the
 * locker up against the back of the plate and lays that strand on the brake
 * strand, which is pinched between it and the lip of the slot. The other way
 * round, with the brake strand on top, nothing pinches it.
 * As in Petzl's "How to belay from above": the climber's end on top, the
 * locker through the bight and the cable with its spine to the rope and the
 * plate, and a pull down on the climber's end to see that it holds.
 */

import { ExtrudeGeometry, Path, Shape, type BufferGeometry } from "three";
import { carabinerBar, carabinerFramePath, carabinerPoints } from "./carabiner";
import { clamp, easeInOut, lerp, quatFromBasis, smoothstep, vAdd, vLerp, vNorm, vScale, vSub } from "./math";
import { lengths, pointsAt } from "./taut";
import type { Pose, Vec3 } from "./types";

export const PLATE = {
  /** Half-sizes of the body; its slots, and how far apart they are. */
  body: [0.0235, 0.0205, 0.012] as Vec3,
  slot: { at: 0.0117, half: [0.0068, 0.0157] as const },
  /** The hole it hangs by, and the small one below for letting it out. */
  hole: { y: 0.036, r: 0.0098, rim: 0.0052, thick: 0.0062 },
  release: { y: -0.0262, r: 0.0032, rim: 0.003 },
  cable: 0.0015,
} as const;

const R = 0.00475;
const D = carabinerPoints("offset-d");
/** Rounding of the slot's lower lip in front, and its middle in (z, y). */
const LIP = 0.003, PIVOT = [PLATE.body[2] - LIP, -PLATE.slot.half[1] - LIP] as const;

/** Plate hung by its large hole on the wide end of a locker: its place, from the middle of that bar. */
export const plateUnder = (bar: Vec3): Vec3 => vSub(bar, [0, PLATE.hole.y + PLATE.hole.r - D.rodRadius, 0]);

/** How far behind the plate the rope's locker bears: 1 drawn up against it, 0 with the rope running. */
const behind = (locked: number) => -PLATE.body[2] - D.rodDepth - lerp(0.0035, 0.0002, locked);

export interface PlateRope {
  /** The brake strand from where it leaves the lip, through the plate, to the second's strand once that hangs straight. */
  points: Vec3[];
  /** The two strands' nearest approach in front of the lip less a rope's width, and the brake strand's to the lip: 0 for both, and it is pinched. */
  gap: number;
}

/**
 * The rope through the slot. `locked` 0 running, 1 the second's weight on it.
 * `out`: how far in front of its place the bight still is.
 */
export function plateRope(locked: number, out = 0, n = 44): PlateRope {
  const spine = behind(locked), round = D.rodRadius + R, back = D.rodDepth + R;
  const gap = lerp(0.0048, 0.0001, locked), slackBrake = lerp(0.0016, 0.0001, locked);
  const inner = LIP + R + slackBrake, outer = inner + 2 * R + gap;
  const arc = (r: number, from: number, to: number) => Array.from({ length: 9 }, (_, i) => {
    const a = lerp(from, to, i / 8);
    return [PIVOT[0] + r * Math.cos(a), PIVOT[1] + r * Math.sin(a)] as const;
  });
  const bend = Array.from({ length: 13 }, (_, i) => {
    const a = -Math.PI / 2 - (Math.PI * i) / 12;
    return [spine + back * Math.cos(a), round * Math.sin(a)] as const;
  });
  const path = [...arc(inner, 0, Math.PI / 2), ...bend, ...arc(outer, Math.PI / 2, 0)].map(([z, y]): Vec3 => [PLATE.slot.at, y, z + out]);
  return { points: pointsAt(path, Array.from({ length: n }, (_, i) => i / (n - 1))), gap };
}

/** Spine of the rope's locker where the bight goes over it, in the locker's own frame, and the way there from its nose: round the wide end. */
const ROUND = (() => {
  const path = carabinerFramePath("offset-d", 120).reverse();
  const end = path.findIndex((p) => p[0] < -0.0225 && p[1] > 0.0095);
  const way = path.slice(0, end + 1), s = lengths(way);
  return { way, long: s[s.length - 1] };
})();
/** Ahead of the nose, where the bight is before the carabiner goes in. */
const AHEAD = 0.034;

/**
 * The rope's locker going on, `t` 0 to 1: nose first through the bight with
 * its gate open, then turned round until its spine lies in it. Plate frame.
 */
export function ropeLocker(t: number, locked: number): { pose: Pose; gate: number } {
  const { way, long } = ROUND;
  const d = lerp(-AHEAD, long, t < 0.45 ? easeInOut(t / 0.45) * 0.42 : lerp(0.42, 1, easeInOut((t - 0.45) / 0.55)));
  const share = clamp(d / long);
  const [a, b] = pointsAt(way, [Math.max(0, share - 0.06), Math.min(1, share + 0.06)]);
  const first = vNorm(vSub(way[4], way[0]));
  const along = share >= 1 ? ([0, 1, 0] as Vec3) : vNorm(vSub(b, a));
  const at = d < 0 ? vAdd(way[0], vScale(first, d)) : pointsAt(way, [share])[0];
  // The rod runs along +X where it goes through the bight, the inside of the carabiner under it.
  const to = d < 0 ? first : along;
  // Rows of the turn that takes `to` to +X and its left, the outside, to +Y.
  const x: Vec3 = [to[0], to[1], 0], y: Vec3 = [-to[1], to[0], 0];
  const orientation = quatFromBasis([x[0], y[0], 0], [x[1], y[1], 0], [0, 0, 1]);
  const spot: Vec3 = [PLATE.slot.at, 0, behind(locked)];
  const turned: Vec3 = [x[0] * at[0] + x[1] * at[1], y[0] * at[0] + y[1] * at[1], 0];
  return { pose: { position: vSub(spot, turned), orientation }, gate: smoothstep(0, 0.12, t) * (1 - smoothstep(0.4, 0.5, t)) };
}

/** The keeper cable, from one side of the back round the locker's spine to the other. */
export const cablePath: readonly Vec3[] = (() => {
  const z = -PLATE.body[2] + 0.002, c = -0.0125, far = -PLATE.body[2] - 0.0205;
  return [[c - 0.006, 0.0125, z], [c - 0.004, 0.0125, z - 0.009], [c - 0.001, 0.009, far + 0.003], [c, 0, far], [c + 0.001, -0.009, far + 0.003], [c + 0.004, -0.0125, z - 0.009], [c + 0.006, -0.0125, z]];
})();

const box = (s: Shape | Path, x: number, y: number, w: number, h: number, r: number) => {
  s.moveTo(x - w + r, y - h);
  s.lineTo(x + w - r, y - h);
  s.absarc(x + w - r, y - h + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - r);
  s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  s.lineTo(x - w + r, y + h);
  s.absarc(x - w + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x - w, y - h + r);
  s.absarc(x - w + r, y - h + r, r, Math.PI, Math.PI * 1.5, false);
};

/** The body with its two slots. */
export function buildPlateBody(): BufferGeometry {
  const [w, h, d] = PLATE.body, bevel = 0.0012;
  const s = new Shape();
  box(s, 0, 0, w - bevel, h - bevel, 0.007);
  for (const side of [-1, 1]) {
    const slot = new Path(), [a, b] = PLATE.slot.half;
    box(slot, side * PLATE.slot.at, 0, a + bevel * 0.5, b + bevel * 0.5, 0.0055);
    s.holes.push(slot);
  }
  return new ExtrudeGeometry(s, { depth: 2 * (d - bevel), bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, curveSegments: 6 }).translate(0, 0, bevel - d);
}

/** The web between the slots, drawn out above to the large hole and below to the small one. */
export function buildPlateEye(): BufferGeometry {
  const { hole, release, body } = PLATE;
  const s = new Shape();
  const top = hole.r + hole.rim, low = release.r + release.rim, waist = 0.0085;
  s.moveTo(waist, -body[1]);
  s.lineTo(waist + 0.001, body[1]);
  s.absarc(0, hole.y, top, -0.7, Math.PI + 0.7, false);
  s.lineTo(-waist - 0.001, body[1]);
  s.lineTo(-waist, -body[1]);
  s.absarc(0, release.y, low, Math.PI + 0.2, 2 * Math.PI - 0.2, false);
  s.closePath();
  for (const { y, r } of [hole, release]) {
    const p = new Path();
    p.absarc(0, y, r, 0, Math.PI * 2, true);
    s.holes.push(p);
  }
  // Drawn in (z, y), and as thick as the web across X.
  return new ExtrudeGeometry(s, { depth: hole.thick, bevelEnabled: false, curveSegments: 14 }).translate(0, 0, -hole.thick / 2).rotateY(Math.PI / 2);
}


/** Two carabiners in one loop of cord lie side by side: the bar of each is this far from its middle. */
export const BESIDE = D.rodDepth + 0.0009;
