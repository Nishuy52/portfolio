/**
 * Expansion bolt and bent-plate hanger.
 *
 * FRAME (metres). Placement frame: rock surface z = 0, +Z out of the rock,
 * +Y up, bolt axis on Z through the origin.
 *
 * SHAPE. One plate folded through 90° about a vertical line beside the bolt:
 * the base lies flat on the rock with the bolt through it, and the ear stands
 * straight out from the rock and drops below the bolt. The ear's eye is
 * therefore bored parallel to the rock (along X), which is what lets the
 * carabiner hang flat against the face.
 *
 * DIMENSIONS are typical: M10 stud, 17 mm hex nut, 3 mm plate, 20 mm eye.
 */

import { CylinderGeometry, ExtrudeGeometry, Path, Shape, type BufferGeometry } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Vec3 } from "./types";

export const BOLT = {
  diameter: 0.01,
  nutAcrossFlats: 0.017,
  nutHeight: 0.008,
  washerRadius: 0.0105,
  washerThickness: 0.0018,
  studProtrusion: 0.005,
  plate: 0.003,
  boltHoleRadius: 0.0054,
  /** Inside radius of the fold. */
  foldRadius: 0.003,
  /** Outer face of the ear, across from the bolt. */
  earX: 0.0165,
  eyeRadius: 0.0095,
  /** Eye centre below the bolt, and out from the rock. */
  eyeDrop: 0.019,
  eyeOut: 0.0215,
} as const;

/** Eye centre and bore axis, placement frame. */
export function hangerEye(): { centre: Vec3; axis: Vec3 } {
  return { centre: [BOLT.earX - BOLT.plate / 2, -BOLT.eyeDrop, BOLT.eyeOut], axis: [1, 0, 0] };
}

/** Where a strand or biner rod of radius `radius` bears: the bottom of the eye. */
export function hangerSeat(radius: number): Vec3 {
  const { centre } = hangerEye();
  return [centre[0], centre[1] - BOLT.eyeRadius + radius, centre[2]];
}

export function buildHangerGeometry(): BufferGeometry {
  const { plate: t, foldRadius: r, earX, eyeRadius, eyeDrop, eyeOut, boltHoleRadius } = BOLT;
  const foldX = earX - t - r; // the flat base ends here
  const top = 0.0125, foldBottom = -0.0125;
  const extrude = (s: Shape) => new ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 20 });

  // Base, in XY, front face at z = t.
  const base = new Shape();
  base.moveTo(foldX, foldBottom);
  base.lineTo(foldX, top);
  base.lineTo(-0.002, top + 0.0015);
  base.absarc(0, 0, 0.014, Math.PI * 0.55, Math.PI * 1.45, false);
  base.lineTo(foldX, foldBottom);
  const hole = new Path();
  hole.absarc(0, 0, boltHoleRadius, 0, Math.PI * 2, true);
  base.holes.push(hole);
  const baseGeo = extrude(base);

  // Fold: a quarter annulus in XZ, extruded along Y.
  const fold = new Shape();
  fold.absarc(0, 0, r + t, 0, Math.PI / 2, false);
  fold.absarc(0, 0, r, Math.PI / 2, 0, true);
  const foldGeo = new ExtrudeGeometry(fold, { depth: top - foldBottom, bevelEnabled: false, curveSegments: 10 });
  // (u, v, w) → x = foldX + u, z = (r + t) − v, y = bottom + w.
  foldGeo.rotateX(-Math.PI / 2); // (u, v, w) → (u, w, −v)
  foldGeo.translate(foldX, foldBottom, r + t);

  // Ear, drawn in (z, y) then turned into the YZ plane.
  const z0 = r + t;
  const rim = eyeRadius + 0.0062;
  const ear = new Shape();
  ear.moveTo(z0, top);
  ear.quadraticCurveTo(eyeOut + rim * 0.55, top, eyeOut + rim * 0.95, -eyeDrop + rim * 0.32);
  ear.absarc(eyeOut, -eyeDrop, rim, 0.33, -Math.PI * 0.86, true);
  ear.lineTo(z0, foldBottom);
  ear.lineTo(z0, top);
  const eye = new Path();
  eye.absarc(eyeOut, -eyeDrop, eyeRadius, 0, Math.PI * 2, true);
  ear.holes.push(eye);
  const earGeo = extrude(ear);
  // (u, v, w) → z = u, y = v, x = earX − w.
  earGeo.rotateY(-Math.PI / 2); // (u, v, w) → (−w, v, u)
  earGeo.translate(earX, 0, 0);

  return mergeGeometries([baseGeo, foldGeo, earGeo])!;
}

/** Washer, hex nut and stud end. */
export function buildBoltHeadGeometries() {
  const { plate: t, washerThickness, washerRadius, nutAcrossFlats, nutHeight, diameter, studProtrusion } = BOLT;
  const along = (r: number, len: number, from: number, sides: number) => {
    const g = new CylinderGeometry(r, r, len, sides);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, from + len / 2);
    return g;
  };
  return {
    washer: along(washerRadius, washerThickness, t, 28),
    nut: along(nutAcrossFlats / 2 / Math.cos(Math.PI / 6), nutHeight, t + washerThickness, 6),
    stud: along(diameter / 2, nutHeight + studProtrusion, t + washerThickness, 18),
  };
}
