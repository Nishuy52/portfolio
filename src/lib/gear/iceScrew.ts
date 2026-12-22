/**
 * Tubular ice screw with an external thread, cutting teeth, a hanger fixed
 * to the head and a folding crank knob on the hanger's arm.
 *
 * FRAME (metres). Axis on Z, tip towards −Z (into the ice), z = 0 at the
 * underside of the hanger, which meets the ice when the screw is fully in.
 * At rotation 0 the hanger points down (−Y).
 *
 * DRIVE. Tube, hanger and knob turn as one: cranking the knob is what turns
 * the tube. A thread advances one pitch per turn, so rotation is tied to
 * depth. The thread is right-handed: turning clockwise as the climber sees it
 * (negative about +Z) drives it in. The rotation is phased so the hanger
 * comes round to hang straight down exactly at full depth.
 *
 * DIMENSIONS are typical, not a maker's: tube Ø 17 mm, bore Ø 13 mm, thread
 * crest Ø 22 mm, pitch 6.5 mm, four teeth. Lengths follow the anchor
 * engine's rack (13, 17, 22 cm) plus a 10 cm stubby.
 */

import { BufferAttribute, BufferGeometry, CylinderGeometry, ExtrudeGeometry, LatheGeometry, Path, Shape, Vector2 } from "three";
import { clamp } from "./math";
import { ANODISED } from "./style";
import type { Vec3 } from "./types";

export interface IceScrewSize {
  id: string;
  lengthCm: number;
  /** Tip to hanger. */
  length: number;
  color: string;
}

export const ICE_SCREW_SIZES: readonly IceScrewSize[] = [
  { id: "screw-10", lengthCm: 10, length: 0.1, color: ANODISED.red },
  { id: "screw-13", lengthCm: 13, length: 0.13, color: ANODISED.gold },
  { id: "screw-17", lengthCm: 17, length: 0.17, color: ANODISED.blue },
  { id: "screw-22", lengthCm: 22, length: 0.22, color: ANODISED.green },
];

export function iceScrewSize(id: string | number): IceScrewSize {
  const s = ICE_SCREW_SIZES.find((x) => x.id === id || x.lengthCm === Number(id));
  if (!s) throw new Error(`Unknown ice screw ${id}`);
  return s;
}

export const ICE_SCREW = {
  tubeRadius: 0.0085,
  boreRadius: 0.0065,
  threadCrestRadius: 0.0112,
  pitch: 0.0065,
  /** The thread runs from just behind the teeth over this share of the length. */
  threadedFraction: 0.68,
  toothHeight: 0.005,
  hangerThickness: 0.003,
  /** Clip eye centre below the axis. */
  eyeDrop: 0.034,
  eyeRadius: 0.0085,
  /** Knob pivot from the axis, on the arm opposite the eye. */
  crankArm: 0.04,
  knobLength: 0.026,
  knobRadius: 0.0065,
} as const;

/** Rotation about +Z at a tip depth. Zero (hanger down) at full depth. */
export function iceScrewRotationForDepth(size: IceScrewSize, depth: number): number {
  return ((size.length - depth) / ICE_SCREW.pitch) * Math.PI * 2;
}

export interface IceScrewDrive {
  /** Tip depth below the ice surface, 0..length. */
  depth: number;
  /** Rotation of the whole screw about +Z. */
  rotation: number;
  /** Turns made since the teeth touched the ice. */
  turns: number;
}

/** Helical drive from a 0..1 share of the full depth. */
export function iceScrewDrive(size: IceScrewSize, progress: number): IceScrewDrive {
  const depth = clamp(progress) * size.length;
  return { depth, rotation: iceScrewRotationForDepth(size, depth), turns: depth / ICE_SCREW.pitch };
}

/** Tube, bore and toothed tip. */
export function buildIceScrewTubeGeometry(size: IceScrewSize): BufferGeometry {
  const L = size.length;
  const { tubeRadius: R, boreRadius: r, toothHeight } = ICE_SCREW;
  // Profile from the bore at the head, down inside to the tip, out and back up.
  // The tip rows sit at z = −L and are pulled back between the teeth below.
  const geo = new LatheGeometry(
    [
      new Vector2(r, 0.002),
      new Vector2(r, -L + toothHeight + 0.001),
      new Vector2(r, -L),
      new Vector2(R * 0.95, -L),
      new Vector2(R, -L + toothHeight + 0.001),
      new Vector2(R, 0.002),
      new Vector2(r, 0.002),
    ],
    64,
  );
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > -L + 1e-6) continue;
    const a = Math.atan2(pos.getZ(i), pos.getX(i)) / (Math.PI * 2);
    const f = (((a * 4) % 1) + 1) % 1;
    // Raked teeth: a long slope up to a steep cutting face.
    const back = f < 0.8 ? f / 0.8 : (1 - f) / 0.2;
    pos.setY(i, -L + (1 - back) * toothHeight);
  }
  // Lathe axis Y → Z, tip still at −L.
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * External thread: a thin triangular fin wound on the tube. Right-handed
 * (z rises anticlockwise), so under the drive every point of it moves along
 * the same fixed helix in the ice.
 */
export function buildIceScrewThreadGeometry(size: IceScrewSize): BufferGeometry {
  const { tubeRadius, threadCrestRadius, pitch, threadedFraction, toothHeight } = ICE_SCREW;
  const from = -size.length + toothHeight + 0.0015;
  const span = size.length * threadedFraction;
  const turns = span / pitch;
  const n = Math.round(turns * 28);
  const half = pitch * 0.11;
  const pos: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = t * turns * Math.PI * 2;
    // Runs in at the tip and out at the top.
    const fade = clamp(t * turns * 1.3) * clamp((1 - t) * turns * 1.3);
    const c = Math.cos(a), s = Math.sin(a);
    const z = from + t * span;
    const crest = tubeRadius + (threadCrestRadius - tubeRadius) * fade;
    const root = tubeRadius - 0.0003;
    // The crest is doubled so the two flanks shade separately and its edge inks.
    pos.push(root * c, root * s, z - half, crest * c, crest * s, z, crest * c, crest * s, z, root * c, root * s, z + half);
    if (i < n) {
      const b = i * 4;
      index.push(b, b + 4, b + 1, b + 4, b + 5, b + 1, b + 2, b + 6, b + 3, b + 6, b + 7, b + 3);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** Hanger plate, in the XY plane on z = 0..thickness: clip eye below, crank arm above. */
export function buildIceScrewHangerGeometry(): BufferGeometry {
  const { hangerThickness, eyeDrop, eyeRadius, crankArm } = ICE_SCREW;
  const s = new Shape();
  const hub = 0.0145, rim = eyeRadius + 0.0055, tip = 0.0085;
  s.moveTo(hub, 0);
  s.quadraticCurveTo(hub * 0.72, crankArm * 0.55, tip, crankArm);
  s.absarc(0, crankArm, tip, 0, Math.PI, false);
  s.quadraticCurveTo(-hub * 0.72, crankArm * 0.55, -hub, 0);
  s.quadraticCurveTo(-hub * 0.95, -eyeDrop * 0.55, -rim, -eyeDrop);
  s.absarc(0, -eyeDrop, rim, Math.PI, Math.PI * 2, false);
  s.quadraticCurveTo(hub * 0.95, -eyeDrop * 0.55, hub, 0);
  const eye = new Path();
  eye.absarc(0, -eyeDrop, eyeRadius, 0, Math.PI * 2, true);
  s.holes.push(eye);
  return new ExtrudeGeometry(s, { depth: hangerThickness, bevelEnabled: false, curveSegments: 20 });
}

/** Head ring that carries the hanger, open down the bore. */
export function buildIceScrewHeadGeometry(): BufferGeometry {
  const { boreRadius: r, hangerThickness: t } = ICE_SCREW;
  const R = 0.0118, h = 0.0055;
  const pts = [[r, t - 0.0005], [r, t + h], [R - 0.001, t + h], [R, t + h - 0.001], [R, t - 0.0005], [r, t - 0.0005]];
  const g = new LatheGeometry(pts.reverse().map(([x, y]) => new Vector2(x, y)), 36);
  // Reversed profile, then Y → Z: normals face out.
  g.rotateX(Math.PI / 2);
  return g;
}

/** Crank knob about its pivot, standing up the +Z axis. */
export function buildIceScrewKnobGeometry(): BufferGeometry {
  const { knobLength: L, knobRadius: R } = ICE_SCREW;
  const g = new CylinderGeometry(R, R * 0.86, L, 20);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, L / 2 + 0.003);
  return g;
}

/**
 * Points on the screw in its own frame at rotation 0. `crankOpen` 0 is the
 * knob folded flat across the hanger, 1 standing out to be cranked.
 */
export function iceScrewPoints(crankOpen: number) {
  const { eyeDrop, eyeRadius, crankArm, knobLength, hangerThickness } = ICE_SCREW;
  const fold = (1 - clamp(crankOpen)) * (Math.PI / 2);
  const reach = 0.003 + knobLength * 0.55;
  return {
    /** Where a carabiner bears in the clip eye. */
    eye: [0, -eyeDrop - eyeRadius + 0.005, hangerThickness / 2] as Vec3,
    knobPivot: [0, crankArm, hangerThickness + 0.0045] as Vec3,
    /** Folding about X lays the knob down over the head (−Y). */
    knobFold: fold,
    knobGrip: [0, crankArm - Math.sin(fold) * reach, hangerThickness + 0.0045 + Math.cos(fold) * reach] as Vec3,
  };
}
