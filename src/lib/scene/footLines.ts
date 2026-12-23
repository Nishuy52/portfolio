/**
 * The main lines of the first pitch and of the ledge below it, as they are
 * seen from where the camera is when that wall takes over from the wide
 * drawing (journey.ts). On the drawn cliff they are laid where they cover
 * the real ones from there (mountainInk.ts), so that the foot of the climb
 * can be recognised on the way in and stays where it is when it changes.
 */

import { CLIMBER_EYE, LEADER_AT_FOOT } from "./climberModel";
import { CRACK_COUNT, type Face } from "./face";
import { footHeightAt, lipAt } from "./foot";
import type { Vec3 } from "./math";
import { hash01 } from "./noise";
import { STAGE_SCALE } from "./scale";

/** The wall takes over about this far from the climber, metres. */
const SEEN_FROM = 14;

export interface FootLines {
  /** Where they are seen from, and points on them, in the world. */
  from: Vec3;
  lines: { points: Vec3[]; width: number }[];
}

/** `foot`: where the climber's feet are, in the world. */
export function footLines(face: Face, foot: Vec3): FootLines {
  const [x0, y0, z0] = LEADER_AT_FOOT;
  const world = ([x, y, z]: Vec3): Vec3 => [foot[0] + STAGE_SCALE * (x - x0), foot[1] + STAGE_SCALE * (y - y0 + CLIMBER_EYE), foot[2] + STAGE_SCALE * (z - z0)];
  const lines: FootLines["lines"] = [];
  const add = (points: Vec3[], metres: number) => {
    if (points.length > 2) lines.push({ points: points.map(world), width: STAGE_SCALE * metres });
  };
  // The cracks, where they are open.
  for (let k = 0; k < CRACK_COUNT; k++) {
    let line: Vec3[] = [];
    let wide = 0;
    for (let v = 0.2; v <= 8; v += 0.3) {
      const c = face.crackAt(k, v);
      if (c.width > 0.008) {
        line.push([c.u, v, 0]);
        wide = Math.max(wide, c.width);
      } else {
        add(line, 0.02 + 0.5 * wide);
        [line, wide] = [[], 0];
      }
    }
    add(line, 0.02 + 0.5 * wide);
  }
  // The edges of the blocks between them.
  for (let i = 0; i < 90; i++) {
    const h = (q: number) => hash01(i, q, 611);
    const [u, v] = [6.4 * (h(1) - 0.5), 0.3 + 7.4 * h(2)];
    const long = 0.35 + 0.9 * h(3) ** 2;
    const steep = h(4) < 0.45;
    add([0, 1, 2, 3].map((q) => (steep ? [u + 0.12 * (h(5 + q) - 0.5), v + (long * q) / 3, 0] : [u + (long * q) / 3, v + 0.12 * (h(5 + q) - 0.5), 0]) as Vec3), 0.012 + 0.02 * h(9));
  }
  // The arêtes of the wall, the ledge along its foot, and its lip.
  const along = (from: number, to: number, step: number, at: (x: number) => Vec3) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => at(from + i * step));
  for (const u of [-3.4, 3.4]) add(along(0.2, 8, 0.4, (v) => [u + 0.12 * (hash01(Math.round(v * 10), 3, 611) - 0.5), v, 0]), 0.045);
  // The pen lifts now and then, and lets go to the sides.
  for (const [from, to] of [[-4.6, -2.5], [-2.2, 0.4], [0.7, 1.9], [2.3, 4.4]]) add(along(from, to, 0.3, (x) => [x, footHeightAt(x, 0.2), 0.2]), 0.022);
  for (const [from, to] of [[-5.6, -4.1], [-3.4, -1.3], [-0.9, 2.2], [2.7, 3.6], [4.4, 5.6]]) add(along(from, to, 0.3, (x) => [x, footHeightAt(x, lipAt(x)), lipAt(x)]), 0.032);
  const eye: Vec3 = [x0, y0, z0 + SEEN_FROM];
  return { from: world(eye), lines };
}
