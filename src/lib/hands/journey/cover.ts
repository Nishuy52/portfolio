/** For tests: how much of the picture the climber's own hands and arms take. */

import { type Quaternion, Vector3 } from "three";
import { createHandPair } from "../pair";
import { PART, TO_ELBOW } from "../geometry";
import type { Side } from "../skeleton";
import type { JourneyHand } from "./sample";

/** Shares of the picture, 0..1. */
export interface Cover {
  glove: number;
  forearm: number;
  /** Sleeve above the elbow. */
  upper: number;
}

const ROWS = 54;
const NEAR = 0.05;

/** `away` turns the eye's surroundings to the picture; `lens` as `lensOf` and `shift` as `shiftOf` have them. */
export function coverOf(lens: { across: number; up: number }): (hands: Record<Side, JourneyHand>, away: Quaternion, shift: number) => Cover {
  const pair = createHandPair("lite");
  const cols = Math.round((ROWS * lens.across) / lens.up);
  const depth = new Float32Array(cols * ROWS), what = new Uint8Array(cols * ROWS);
  const v = new Vector3();
  return (hands, away, shift) => {
    pair.update({ left: { placed: hands.left.placement, pose: hands.left.pose }, right: { placed: hands.right.placement, pose: hands.right.pose } });
    pair.object.updateMatrixWorld(true);
    depth.fill(Infinity);
    what.fill(0);
    for (const side of ["left", "right"] as const) {
      const { mesh } = pair.rigs[side];
      const { position, aPen, aLine } = mesh.geometry.attributes, index = mesh.geometry.index!;
      const at: Vector3[] = [];
      for (let i = 0; i < position.count; i++) at.push(mesh.applyBoneTransform(i, v.fromBufferAttribute(position, i)).clone().applyMatrix4(mesh.matrixWorld).applyQuaternion(away));
      for (let t = 0; t < index.count; t += 3) {
        const ids = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
        const part = Math.abs(aPen.getW(ids[0])) < PART.sleeve - 0.5 ? 1 : aLine.getY(ids[0]) < TO_ELBOW ? 2 : 3;
        // Cut off what is behind the picture.
        const poly: Vector3[] = [];
        for (let i = 0; i < 3; i++) {
          const [a, b] = [at[ids[i]], at[ids[(i + 1) % 3]]];
          if (a.z < -NEAR) poly.push(a);
          if (a.z < -NEAR !== b.z < -NEAR) poly.push(a.clone().lerp(b, (-NEAR - a.z) / (b.z - a.z)));
        }
        for (let i = 2; i < poly.length; i++) fill([poly[0], poly[i - 1], poly[i]], part, shift);
      }
    }
    const share = [0, 0, 0, 0];
    for (const w of what) share[w] += 1 / what.length;
    return { glove: share[1], forearm: share[2], upper: share[3] };
  };

  function fill(tri: Vector3[], part: number, shift: number) {
    const p = tri.map((q) => [((q.x / -q.z / lens.across + shift + 1) / 2) * cols, ((1 - q.y / -q.z / lens.up) / 2) * ROWS, -q.z]);
    const [x0, x1] = [Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0]))), Math.min(cols - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0])))];
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1]))), Math.min(ROWS - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1])))];
    const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(area) < 1e-9) return;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const [cx, cy] = [x + 0.5, y + 0.5];
        const b = ((cx - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (cy - p[0][1])) / area;
        const c = ((p[1][0] - p[0][0]) * (cy - p[0][1]) - (cx - p[0][0]) * (p[1][1] - p[0][1])) / area;
        if (b < 0 || c < 0 || b + c > 1) continue;
        const d = 1 / ((1 - b - c) / p[0][2] + b / p[1][2] + c / p[2][2]), i = y * cols + x;
        if (d < depth[i]) [depth[i], what[i]] = [d, part];
      }
  }
}
