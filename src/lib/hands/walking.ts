/**
 * What is carried over the glacier: a walking axe. It hangs down -Y from the
 * grip, its pick along -Z.
 */

import { type BufferGeometry, BoxGeometry, CylinderGeometry, Matrix4, Quaternion, Vector3 } from "three";
import { TOOL_COLOURS, finishProp } from "./tool";

/** What a hand can carry: an ice tool or the axe. */
export type CarriedThing = "tool" | "axe";

/** From the grip down to the spike, metres. */
export const AXE_LENGTH = 0.68;

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
type Bit = readonly [BufferGeometry, string];

const rod = (from: Vector3, to: Vector3, r0: number, r1: number, colour: string, sides = 8): Bit => {
  const d = to.clone().sub(from);
  const g = new CylinderGeometry(r1, r0, d.length(), sides);
  return [g.applyMatrix4(new Matrix4().compose(from.clone().lerp(to, 0.5), new Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize()), V(1, 1, 1))), colour];
};
const box = (w: number, h: number, d: number, x: number, y: number, z: number, colour: string): Bit => [new BoxGeometry(w, h, d).translate(x, y, z), colour];

const PARTS: Record<Exclude<CarriedThing, "tool">, () => Bit[]> = {
  axe: () => [
    rod(V(0, -0.015, 0), V(0, -0.62, 0), 0.0115, 0.0125, "#7B858E"),
    rod(V(0, -0.62, 0), V(0, -AXE_LENGTH, 0), 0.009, 0.003, TOOL_COLOURS.steel, 6),
    box(0.012, 0.022, 0.2, 0, 0, -0.06, TOOL_COLOURS.steel),
    box(0.05, 0.004, 0.05, 0, 0.002, 0.07, TOOL_COLOURS.steel),
    box(0.02, 0.03, 0.05, 0, -0.002, 0, TOOL_COLOURS.head),
  ],
};

export function walkingGeometry(thing: Exclude<CarriedThing, "tool">): BufferGeometry {
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (const [g, colour] of PARTS[thing]()) {
    const base = pos.length / 3;
    const rgb = [1, 3, 5].map((i) => (parseInt(colour.slice(i, i + 2), 16) / 255) ** 2.2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      col.push(...rgb);
    }
    for (let i = 0; i < g.index!.count; i++) idx.push(base + g.index!.getX(i));
    g.dispose();
  }
  return finishProp(pos, col, idx);
}
