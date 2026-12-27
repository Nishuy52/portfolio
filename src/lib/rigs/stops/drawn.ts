/** The blocks of the ridge as they are drawn. */

import type { Horn } from "@/lib/gear/horn";
import { quatRotate, vSub } from "@/lib/gear/math";
import { edgesOf } from "@/lib/gear/taut";
import type { Vec3 } from "@/lib/gear/types";
import { fromRidge } from "@/lib/scene/massif";
import { getRidge } from "@/lib/scene/placements";
import type { Frame } from "../model";

/** A block's shape with its faces: its corners are not all level with one another, as its slices have them. */
export function asDrawn(id: string, shape: Horn, { pose: { position, orientation: [x, y, z, w] } }: Frame): Horn {
  const solid = getRidge().solids.find((s) => s.id === id)!;
  const local = (p: Vec3): Vec3 => quatRotate([-x, -y, -z, w], vSub(fromRidge([...p]) as Vec3, position));
  return { ...shape, edges: edgesOf(solid.levels.map((t) => solid.ring(t).map(local)), local(solid.tip)) };
}
