/** Worked out with the plan: when a hand at a stop has nothing in it, though
 *  the rig still leads it, on its way back for the next thing. */

import { Matrix4, Quaternion, Vector3 } from "three";
import { bonesOf } from "@/lib/rigs/articulate";
import type { StopId } from "@/lib/rigs/contract";
import type { ItemSpec } from "@/lib/rigs/model";
import { Player } from "@/lib/rigs/pack";
import { BAKED, loadRig, loadedStop, sampleRig } from "@/lib/rigs/sample";
import type { Side } from "../skeleton";
import { pointsOf } from "./piece";
import type { EmptyHand } from "./plan";

const LOOKS = 200;
/** What is this near the grip point is held, metres: from a strand ... */
const STRAND = 0.045;
/** ... and from the middle, or the joints, of a thing. */
const REACH: Partial<Record<ItemSpec["kind"], number>> = { nut: 0.12, "ice-screw": 0.1, cam: 0.08, carabiner: 0.14 };
const ELSE = 0.1;
/** Shorter than this share of a stop no hand opens. */
const SHORTEST = 0.02;

function toStrand(at: Vector3, points: Float32Array): number {
  const a = new Vector3(), along = new Vector3(), off = new Vector3();
  let near = Infinity;
  for (let i = 3; i < points.length; i += 3) {
    a.fromArray(points, i - 3);
    along.fromArray(points, i).sub(a);
    off.copy(at).sub(a);
    const t = Math.min(1, Math.max(0, off.dot(along) / (along.lengthSq() || 1)));
    near = Math.min(near, off.addScaledVector(along, -t).length());
  }
  return near;
}

export async function emptyHands(): Promise<EmptyHand[]> {
  const out: EmptyHand[] = [];
  for (const id of Object.keys(BAKED) as StopId[]) {
    await loadRig(id);
    const player = new Player(loadedStop(id)!), { items } = player.baked.head;
    const heads = items.map(({ spec }) => pointsOf(spec));
    const open: Partial<Record<Side, EmptyHand>> = {};
    for (let i = 0; i <= LOOKS; i++) {
      const p = i / LOOKS, { grips } = sampleRig(id, p);
      player.seek(p);
      const holds = (at: Vector3) =>
        player.strands.some((s) => s.shown && toStrand(at, s.points) < STRAND) ||
        items.some(({ spec }, k) => {
          const { shown, position, turn, params } = player.items[k];
          if (!shown) return false;
          const root = new Matrix4().compose(new Vector3().fromArray(position), new Quaternion().fromArray(turn).normalize(), new Vector3(1, 1, 1));
          const pose = { position: [...position] as [number, number, number], orientation: [...turn] as [number, number, number, number] };
          const points = [...Object.values(bonesOf(spec, params)).map((b) => new Vector3(...b.position).applyMatrix4(root)), ...(heads[k]?.({ pose, params: [...params] }) ?? [])];
          return points.some((q) => q.distanceTo(at) < (REACH[spec.kind] ?? ELSE));
        });
      for (const side of ["left", "right"] as const) {
        const grip = grips[side], now = open[side];
        if (!grip || holds(new Vector3(...grip.position))) delete open[side];
        else if (now) now.to = p;
        else out.push((open[side] = { id, side, from: p, to: p }));
      }
    }
  }
  return out.filter((e) => e.to - e.from >= SHORTEST);
}
