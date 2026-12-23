/**
 * What moves within a piece, by the names its component gives its groups
 * (components/gear, `bone`): gates, sleeves, lobes, the crank, the pulley's
 * plate. The rest of it is "root".
 */

import { camDims, camPose, camSize } from "@/lib/gear/cam";
import { carabinerPoints, gateRotation, sleeveSpan } from "@/lib/gear/carabiner";
import { alpineDraw, sportDraw, type DrawLayout } from "@/lib/gear/draw";
import { iceScrewPoints } from "@/lib/gear/iceScrew";
import { QUAT_IDENTITY, quatAxisAngle, quatFromBasis, quatMul, quatRotate, vAdd, vCross, vNorm, vSub } from "@/lib/gear/math";
import { PULLEY } from "@/lib/gear/progressCapture";
import type { Pose, Vec3 } from "@/lib/gear/types";
import type { ItemSpec } from "./model";

const REST: Pose = { position: [0, 0, 0], orientation: QUAT_IDENTITY };
const Z: Vec3 = [0, 0, 1], X: Vec3 = [1, 0, 0], Y: Vec3 = [0, 1, 0];
const within = (a: Pose, b: Pose): Pose => ({ position: vAdd(a.position, quatRotate(a.orientation, b.position)), orientation: quatMul(a.orientation, b.orientation) });

type Bones = Record<string, Pose>;

/** Params for each kind, in order:
 *  carabiner: gate open, sleeve locked. cam: lobe angle, sling swung out from plumb, and to the right. ice-screw: crank open.
 *  draws: top gate, bottom gate. pulley: plate, sheave, cam. */
export function bonesOf(spec: ItemSpec, params: ArrayLike<number>): Bones {
  switch (spec.kind) {
    case "carabiner": {
      const { hinge } = carabinerPoints(spec.biner);
      const [open, locked] = [params[0], params[1]];
      const gate: Pose = { position: hinge, orientation: quatAxisAngle(Z, gateRotation(spec.biner, spec.gate === "screwgate" && locked > 0.35 ? 0 : open)) };
      if (spec.gate !== "screwgate") return { root: REST, gate };
      const s = sleeveSpan(spec.biner, locked);
      return { root: REST, gate, sleeve: within(gate, { position: [0, -(s.from + s.to) / 2, 0], orientation: quatAxisAngle(Y, s.rotation) }) };
    }
    case "cam": {
      const { lobes, triggerY, wires } = camPose(camSize(spec.size), params[0]);
      const d = camDims(camSize(spec.size));
      const bones: Bones = {
        root: REST,
        trigger: { position: [0, triggerY, 0], orientation: QUAT_IDENTITY },
        sling: { position: [0, d.thumbY - d.thumbRadius * 1.12, 0], orientation: quatMul(quatAxisAngle(X, spec.stem - params[1]), quatAxisAngle(Z, params[2])) },
      };
      lobes.forEach((l, i) => (bones[`lobe${i}`] = { position: l.position, orientation: quatAxisAngle(Z, l.rotation) }));
      wires.forEach(([a, b], i) => {
        const y = vNorm(vSub(b, a)), x = vNorm(vCross(y, X));
        bones[`wire${i}`] = { position: b, orientation: quatFromBasis(x, y, vCross(x, y)) };
      });
      return bones;
    }
    case "ice-screw": {
      const { pin, crankAngle } = iceScrewPoints(params[0]);
      return { root: REST, crank: { position: pin, orientation: quatAxisAngle(X, crankAngle) } };
    }
    case "sport-draw":
    case "alpine-draw": {
      const d = layoutOf(spec);
      const { hinge } = carabinerPoints("offset-d");
      const gate = (p: Pose, open: number) => within(p, { position: hinge, orientation: quatAxisAngle(Z, gateRotation("offset-d", open)) });
      return { root: REST, "top.gate": gate(d.top, params[0]), "bottom.gate": gate(d.bottom, params[1]) };
    }
    case "pulley": {
      const [px, py] = PULLEY.camPivot;
      return {
        root: REST,
        plate: { position: [0, 0, 0], orientation: quatAxisAngle(Z, params[0]) },
        sheave: { position: [0, 0, 0], orientation: quatAxisAngle(Z, params[1]) },
        cam: { position: [px, py, 0], orientation: quatAxisAngle(Z, params[2]) },
      };
    }
    default:
      return { root: REST };
  }
}

export function layoutOf(spec: Extract<ItemSpec, { kind: "sport-draw" | "alpine-draw" }>): DrawLayout {
  return spec.kind === "sport-draw" ? sportDraw() : alpineDraw(spec.extend);
}

/** Params every piece can be drawn at to be taken apart. */
export const AT_REST: Record<ItemSpec["kind"], readonly number[]> = {
  carabiner: [0, 1],
  cam: [0.2, 0, 0],
  "ice-screw": [0],
  "sport-draw": [0, 0],
  "alpine-draw": [0, 0],
  pulley: [0, 0, 0],
  nut: [],
  hex: [],
  tricam: [],
  hanger: [],
  "guide-plate": [],
  stitch: [],
};
