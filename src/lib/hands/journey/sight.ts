/** For the planner and the tests: what the climber's own hands and sleeves hide, and what of them shows. */

import { Quaternion, Triangle, Vector3 } from "three";
import { ELBOW_AT, UPPER_SLEEVE, upperSleeve } from "../geometry";
import type { HandPlacement } from "../ik";
import type { Side } from "../skeleton";
import { type HandPair, createHandPair } from "../pair";
import type { JourneyHand } from "./sample";

/** Whether each of `points` (from the eye, stage axes) can be seen past the hands. */
export function sightOf(): (hands: Record<Side, JourneyHand>, points: readonly Vector3[]) => boolean[] {
  const pair: HandPair = createHandPair("lite");
  const v = new Vector3();
  return (hands, points) => {
    pair.update({ left: { placed: hands.left.placement, pose: hands.left.pose }, right: { placed: hands.right.placement, pose: hands.right.pose } });
    pair.object.updateMatrixWorld(true);
    const free = points.map(() => true);
    const rays = points.map((p) => ({ far: p.length() - 0.008, way: p.clone().normalize() }));
    for (const side of ["left", "right"] as const) {
      const { mesh } = pair.rigs[side];
      const { position } = mesh.geometry.attributes;
      const at: Vector3[] = [];
      for (let i = 0; i < position.count; i++) at.push(mesh.applyBoneTransform(i, v.fromBufferAttribute(position, i)).clone().applyMatrix4(mesh.matrixWorld));
      const index = mesh.geometry.index!;
      const bary = new Vector3();
      for (let t = 0; t < index.count; t += 3) {
        const [a, b, c] = [at[index.getX(t)], at[index.getX(t + 1)], at[index.getX(t + 2)]];
        const n = b.clone().sub(a).cross(v.copy(c).sub(a));
        const off = n.dot(a);
        rays.forEach(({ far, way }, i) => {
          if (!free[i]) return;
          const d = off / n.dot(way);
          if (!(d > 0.02 && d < far)) return;
          if (Triangle.getBarycoord(v.copy(way).multiplyScalar(d), a, b, c, bary) && bary.x >= 0 && bary.y >= 0 && bary.z >= 0) free[i] = false;
        });
      }
    }
    return free;
  };
}

/** How wide the sleeve is at its open end, from the middle. */
const SLEEVE_END = 0.057;
const UP = new Vector3(0, 1, 0);
/** Whether the open end of the sleeve could be seen: a ring square to the upper
 *  arm, whose far side the arm itself hides unless the opening faces the eye.
 *  `back` turns what is seen to the picture. */
export function sleeveEndSeen({ body, wrist, forearm }: Pick<HandPlacement, "body" | "wrist" | "forearm">, back: Quaternion, shift: number, { across, up }: { across: number; up: number }): boolean {
  const elbow = UP.clone().multiplyScalar(-ELBOW_AT).applyQuaternion(forearm).add(wrist);
  const out = body.clone().sub(elbow).normalize(), end = elbow.clone().addScaledVector(out, UPPER_SLEEVE * upperSleeve(elbow, body)), square = new Quaternion().setFromUnitVectors(UP, out);
  return Array.from({ length: 12 }, (_, k) => new Vector3(SLEEVE_END, 0, 0).applyAxisAngle(UP, (k * Math.PI) / 6)).some((q) => {
    const near = q.applyQuaternion(square).dot(end) < 0 || out.dot(end) < 0;
    const { x, y, z } = q.add(end).applyQuaternion(back);
    return near && z < -0.02 && Math.abs(x / -z / across + shift) < 1 && Math.abs(y / -z / up) < 1;
  });
}
