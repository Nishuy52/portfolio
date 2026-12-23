/** For tests: how much of something the climber's own hands and sleeves hide. */

import { Triangle, Vector3 } from "three";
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
