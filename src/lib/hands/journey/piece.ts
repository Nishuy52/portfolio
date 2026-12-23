/** For tests: where a piece of protection is, as points on what is seen of it. */

import { type BufferGeometry, Matrix4, Quaternion, Vector3 } from "three";
import { buildLobeGeometry, camSize } from "@/lib/gear/cam";
import { buildHexGeometry, hexSize } from "@/lib/gear/hex";
import { buildIceScrewCollarGeometry } from "@/lib/gear/iceScrew";
import { buildNutHeadGeometry, nutSize } from "@/lib/gear/nut";
import { buildTricamCore, tricamSize } from "@/lib/gear/tricam";
import type { Pose } from "@/lib/gear/types";
import { bonesOf } from "@/lib/rigs/articulate";
import type { ItemSpec, ItemState } from "@/lib/rigs/model";

const COUNT = 40;

/** Its head: what goes in the crack, or stays out of the ice. Not what the hand holds it by. */
function partsOf(spec: ItemSpec): [bone: string, geometry: BufferGeometry][] | null {
  switch (spec.kind) {
    case "nut":
      return [["root", buildNutHeadGeometry(nutSize(spec.size))]];
    case "hex":
      return [["root", buildHexGeometry(hexSize(spec.size))]];
    case "tricam":
      return [["root", buildTricamCore(tricamSize(spec.size))]];
    case "cam":
      return [0, 1, 2, 3].map((i) => [`lobe${i}`, buildLobeGeometry(camSize(spec.size))]);
    case "ice-screw":
      return [["root", buildIceScrewCollarGeometry()]];
    default:
      return null;
  }
}

const matrixOf = ({ position, orientation }: Pose) => new Matrix4().compose(new Vector3(...position), new Quaternion(...orientation), new Vector3(1, 1, 1));

/** Null for what is not protection. */
export function pointsOf(spec: ItemSpec): ((state: ItemState) => Vector3[]) | null {
  const parts = partsOf(spec);
  if (!parts) return null;
  const each = Math.ceil(COUNT / parts.length);
  const own = parts.map(([bone, { attributes: { position } }]) => ({ bone, at: Array.from({ length: each }, (_, i) => new Vector3().fromBufferAttribute(position, Math.floor(((i + 0.5) * position.count) / each))) }));
  return ({ pose, params }) => {
    const root = matrixOf(pose), bones = bonesOf(spec, params ?? []);
    return own.flatMap(({ bone, at }) => {
      const m = root.clone().multiply(matrixOf(bones[bone]));
      return at.map((p) => p.clone().applyMatrix4(m));
    });
  };
}
