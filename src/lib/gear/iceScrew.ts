/**
 * Lightweight tubular ice screw: a wide, thin-walled aluminium tube with a
 * three-toothed stainless tip, an aluminium hanger whose clip loop stands out
 * from the ice in a plane through the screw's axis, and a wire crank that
 * folds round the edge of that loop, its studded knob nesting by the head.
 *
 * Shape, proportions and length colours follow photographs of the Blue Ice
 * Aero Lite, at Jason's request. No logo or lettering is modelled.
 *
 * FRAME (metres). Axis on Z, tip towards −Z (into the ice), z = 0 at the
 * underside of the hanger plate, which meets the ice when the screw is fully
 * in. At rotation 0 the clip loop hangs down (−Y).
 *
 * DRIVE. Tube, hanger and crank turn as one: cranking the knob is what turns
 * the tube. A thread advances one pitch per turn, so rotation is tied to
 * depth. The thread is right-handed: turning clockwise as the climber sees it
 * (negative about +Z) drives it in. The rotation is phased so that the loop
 * comes round to hang straight down exactly at full depth.
 *
 * DIMENSIONS. Published: lengths, tube diameter 21.8 mm, three teeth. Scaled
 * off the photographs against that diameter: pitch 7 mm (0.32 of the
 * diameter), thread 1.5 mm high, wall about 1.4 mm, steel tip about 26 mm,
 * and everything on the hanger and crank.
 */

import {
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  LatheGeometry,
  Path,
  Shape,
  Vector2,
} from "three";
import { DEG, clamp } from "./math";
import { catmullRom } from "./tube";
import type { Vec3 } from "./types";

export interface IceScrewSize {
  id: string;
  lengthCm: number;
  /** Tip to hanger. */
  length: number;
  /** Hanger and knob colour: the length code. */
  color: string;
  /** Length of tube that carries thread, measured from the tip end. */
  threaded: number;
}

const size = (lengthCm: number, color: string, threaded: number): IceScrewSize => ({ id: `screw-${lengthCm}`, lengthCm, length: lengthCm / 100, color, threaded });

export const ICE_SCREW_SIZES: readonly IceScrewSize[] = [
  size(10, "#A5344C", 0.074),
  size(13, "#BD9135", 0.094),
  size(16, "#2B7C93", 0.097),
  size(19, "#54575B", 0.097),
  size(22, "#226547", 0.097),
];

export function iceScrewSize(id: string | number): IceScrewSize {
  const s = ICE_SCREW_SIZES.find((x) => x.id === id || x.lengthCm === Number(id));
  if (!s) throw new Error(`Unknown ice screw ${id}`);
  return s;
}

export const ICE_SCREW = {
  tubeRadius: 0.0109,
  boreRadius: 0.0095,
  threadCrestRadius: 0.0124,
  pitch: 0.007,
  teeth: 3,
  /** Depth of the gullet in front of each cutting edge. */
  gullet: 0.0135,
  /** Length of the stainless tip, teeth included. */
  tipLength: 0.026,
  plate: 0.0045,
  /** Ring round the tube, and the thickness of the clip loop. */
  ringRadius: 0.0195,
  loopThick: 0.0066,
  wireRadius: 0.00115,
  knobLength: 0.032,
} as const;

/**
 * The clip loop lies in the plane x = 0. Its points are given as distance out
 * from the axis (down, −Y, once placed) and height off the ice, in mm.
 */
type Loop = readonly (readonly [number, number])[];
const LOOP_OUTLINE: Loop = [
  [14, 0], [26, 0], [38, 1.6], [50, 6], [60, 14], [66, 24], [68.4, 33.5], [70.5, 40.2], [66, 40.8],
  [61, 42], [50, 43.4], [43.4, 43.4], [40.6, 40.4], [34.5, 27.5], [28, 13.9], [24, 7.2], [19, 4.5], [14, 4.5],
];
const LOOP_HOLE: Loop = [[46.5, 36.6], [54, 36.2], [58.6, 31.5], [57.8, 23], [50.5, 14.6], [39.5, 9.8], [36.4, 13], [41, 25]];
/** Crank pin through the loop's outer corner. */
const PIN = [64, 35.8] as const;
/** Knob centreline when folded, from the wire's end towards the head. */
const KNOB_FROM = [37.5, 45.2] as const;
const KNOB_TO = [22, 17.2] as const;
/** Half-sizes of the knob in the plane of the loop and across it, at each end. */
const KNOB_HALF = [[3.6, 5.6], [5.4, 7]] as const;
const KNOB_STUD = 1.5;

const mm = ([out, up]: readonly [number, number], x = 0): Vec3 => [x / 1000, -out / 1000, up / 1000];

/** Swing of the crank about its pin, from folded round the loop to the knob standing parallel to the screw. */
export const CRANK_SWING = Math.PI / 2 + Math.atan2(KNOB_FROM[1] - KNOB_TO[1], KNOB_FROM[0] - KNOB_TO[0]);

/** Rotation about +Z at a tip depth. Zero (loop down) at full depth. */
export function iceScrewRotationForDepth(s: IceScrewSize, depth: number): number {
  return ((s.length - depth) / ICE_SCREW.pitch) * Math.PI * 2;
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
export function iceScrewDrive(s: IceScrewSize, progress: number): IceScrewDrive {
  const depth = clamp(progress) * s.length;
  return { depth, rotation: iceScrewRotationForDepth(s, depth), turns: depth / ICE_SCREW.pitch };
}

const TAU = Math.PI * 2;
const mod1 = (x: number) => x - Math.floor(x);

/**
 * How far the tip's edge stands back from the points of the teeth at angle
 * `a` about +Z. The screw turns clockwise (towards smaller angles), so each
 * tooth has its steep cutting edge on that side with a deep rounded gullet in
 * front of it, and a long hollow slope trailing behind.
 */
export function toothSetback(a: number): number {
  const { teeth, gullet } = ICE_SCREW;
  const f = mod1((a / TAU) * teeth);
  if (f < 0.03) return (1 - f / 0.03) * gullet; // the cutting edge
  const slope = 0.0072 * Math.pow((f - 0.03) / 0.71, 0.75);
  if (f < 0.74) return slope;
  // Gullet: down in a rounded U to the foot of the next cutting edge.
  const g = (f - 0.74) / 0.26;
  return 0.0072 + (gullet - 0.0072) * Math.sqrt(1 - (1 - g) ** 2);
}

/** Setback of the joint between tip and tube: a line with three square tabs. */
const jointAt = (a: number) => {
  const f = mod1((a / TAU) * 3 + 0.3);
  const tab = clamp((0.17 - Math.abs(f - 0.5)) / 0.025);
  return ICE_SCREW.tipLength - 0.0035 + 0.0045 * tab;
};

/** Hollow tube wall between two edge curves (z from the tip), inside and out, with both rims. */
function wall(length: number, from: (a: number) => number, to: (a: number) => number): BufferGeometry {
  const { tubeRadius: R, boreRadius: r } = ICE_SCREW;
  const n = 180;
  const pos: number[] = [];
  const at = (rad: number, a: number, back: number) => [rad * Math.cos(a), rad * Math.sin(a), -length + back];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, b = ((i + 1) / n) * TAU;
    const [f0, f1, t0, t1] = [from(a), from(b), to(a), to(b)];
    // The cutting edges are ground from the inside: the outer wall is a touch shorter.
    quad(at(R, a, f0), at(R, b, f1), at(R, b, t1), at(R, a, t0));
    quad(at(r, b, f1), at(r, a, f0), at(r, a, t0), at(r, b, t1));
    quad(at(r, a, f0), at(r, b, f1), at(R, b, f1), at(R, a, f0));
    quad(at(R, a, t0), at(R, b, t1), at(r, b, t1), at(r, a, t0));
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  roundNormals(g);
  return g;
}

/** Radial normals on the cylindrical walls, face normals on the rims. */
function roundNormals(g: BufferGeometry) {
  g.computeVertexNormals();
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const l = Math.hypot(p.getX(i), p.getY(i)) || 1;
    const x = p.getX(i) / l, y = p.getY(i) / l;
    const d = n.getX(i) * x + n.getY(i) * y;
    if (Math.abs(d) > 0.98) n.setXYZ(i, x * Math.sign(d), y * Math.sign(d), 0);
  }
}

export const buildIceScrewTipGeometry = (s: IceScrewSize) => wall(s.length, toothSetback, jointAt);
export const buildIceScrewTubeGeometry = (s: IceScrewSize) => wall(s.length, jointAt, () => s.length + 0.004);

/**
 * External thread: a thin, low flight. Right-handed (z rises anticlockwise),
 * so under the drive every point of it follows the same fixed helix in the
 * ice. `part` splits it where the steel tip meets the tube.
 */
export function buildIceScrewThreadGeometry(s: IceScrewSize, part: "tip" | "tube"): BufferGeometry {
  const { tubeRadius, threadCrestRadius, pitch, gullet, tipLength } = ICE_SCREW;
  const start = gullet - 0.0025, end = s.threaded;
  const split = tipLength - 0.001;
  const [z0, z1] = part === "tip" ? [start, split] : [split, end];
  const n = Math.round(((z1 - z0) / pitch) * 48);
  const root = tubeRadius - 0.0002;
  const pos: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= n; i++) {
    const back = z0 + ((z1 - z0) * i) / n;
    const a = (back / pitch) * TAU;
    // Runs in over the first quarter turn and out over the last.
    const fade = clamp(((back - start) / pitch) * 4) * clamp(((end - back) / pitch) * 4);
    const crest = root + (threadCrestRadius - root) * fade;
    const c = Math.cos(a), k = Math.sin(a), z = -s.length + back;
    const foot = 0.00075, flat = 0.00028;
    pos.push(root * c, root * k, z - foot, crest * c, crest * k, z - flat, crest * c, crest * k, z - flat);
    pos.push(crest * c, crest * k, z + flat, crest * c, crest * k, z + flat, root * c, root * k, z + foot);
    if (i < n) {
      const b = i * 6;
      for (const j of [0, 2, 4]) index.push(b + j, b + j + 6, b + j + 1, b + j + 6, b + j + 7, b + j + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** The hanger's ring, narrowing to the neck of the loop. */
export function buildIceScrewRingGeometry(): BufferGeometry {
  const { plate, ringRadius: R, loopThick } = ICE_SCREW;
  const s = new Shape();
  const from = -52 * DEG;
  s.absarc(0, 0, R, from, Math.PI - from, false);
  const w = loopThick / 2;
  const [x, y] = [R * Math.cos(from), R * Math.sin(from)];
  s.bezierCurveTo(-x + 0.0045, y - 0.0035, -w, -0.0215, -w, -0.027);
  s.lineTo(w, -0.027);
  s.bezierCurveTo(w, -0.0215, x - 0.0045, y - 0.0035, x, y);
  const bore = new Path();
  bore.absarc(0, 0, ICE_SCREW.tubeRadius - 0.0002, 0, TAU, true);
  s.holes.push(bore);
  const bevel = 0.0006;
  const g = new ExtrudeGeometry(s, { depth: plate - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 1, curveSegments: 40 });
  g.translate(0, 0, bevel);
  return g;
}

/** Clip loop: a rounded triangle standing out from the ring, with a small beak beyond the crank's pin. */
export function buildIceScrewLoopGeometry(): BufferGeometry {
  const t = ICE_SCREW.loopThick, bevel = 0.0011;
  const flat = (l: Loop, closed: boolean) =>
    catmullRom(l.map(([a, b]): Vec3 => [a / 1000, b / 1000, 0]), closed ? 64 : 90, closed).map(([x, y]) => new Vector2(x, y));
  const s = new Shape();
  // The neck end is square, the rest a smooth curve with a corner at the beak.
  const beak = 7;
  s.setFromPoints([...flat(LOOP_OUTLINE.slice(0, beak + 1), false), ...flat(LOOP_OUTLINE.slice(beak), false).slice(1)]);
  s.holes.push(new Path(flat(LOOP_HOLE, true)));
  const g = new ExtrudeGeometry(s, { depth: t - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 2 });
  g.translate(0, 0, -t / 2 + bevel);
  // (out, up, across) to (x, −out, up): a proper rotation, so windings hold.
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, -p.getZ(i), -p.getX(i), p.getY(i));
  g.computeVertexNormals();
  return g;
}

/** Head above the hanger: a hexagonal collar and a turned rim, open down the bore. */
export function buildIceScrewCollarGeometry(): BufferGeometry {
  const g = new CylinderGeometry(0.0141, 0.0141, 0.0035, 6, 1, true);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, ICE_SCREW.plate + 0.0017);
  return g;
}

export function buildIceScrewRimGeometry(): BufferGeometry {
  const { plate: t, boreRadius: r } = ICE_SCREW;
  const profile: [number, number][] = [[r, t], [r, t + 0.0075], [0.0118, t + 0.0075], [0.0133, t + 0.0062], [0.0133, t + 0.0044], [0.0121, t + 0.0034], [0.0141, t + 0.0034]];
  const g = new LatheGeometry(profile.reverse().map(([x, y]) => new Vector2(x, y)), 40);
  g.rotateX(Math.PI / 2);
  // Hard turned edges.
  const f = g.toNonIndexed();
  f.computeVertexNormals();
  return f;
}

/** Relative to the pin: the crank's own frame, drawn folded (rotation 0 about X). */
const fromPin = (p: readonly [number, number], x = 0) => mm([p[0] - PIN[0], p[1] - PIN[1]], x);

/** One of the crank's two wires: either side of the loop, round its top edge and into the knob. */
export function crankWirePath(side: 1 | -1): Vec3[] {
  const x = side * (ICE_SCREW.loopThick * 500 + ICE_SCREW.wireRadius * 1000 + 0.15);
  return catmullRom(
    [
      fromPin([PIN[0] + 0.6, PIN[1] - 0.4], x),
      fromPin([57, 41.6], x),
      fromPin([49, 46.4], x),
      fromPin([41.5, 48.6], x * 0.95),
      fromPin([KNOB_FROM[0] + 0.6, KNOB_FROM[1] + 1], x * 0.85),
      fromPin([KNOB_FROM[0] - 2.4, KNOB_FROM[1] - 4.4], x * 0.8),
    ],
    26,
  );
}

/** Tapered knob studded with small pyramids for grip in gloves. */
export function buildIceScrewKnobGeometry(): BufferGeometry {
  const from = fromPin(KNOB_FROM), to = fromPin(KNOB_TO);
  const d: Vec3 = [0, to[1] - from[1], to[2] - from[2]];
  const L = Math.hypot(...d);
  // Across the knob within the loop's plane.
  const across: Vec3 = [0, -d[2] / L, d[1] / L];
  const mix = (k: 0 | 1, v: number) => (KNOB_HALF[0][k] + (KNOB_HALF[1][k] - KNOB_HALF[0][k]) * v) / 1000;
  /** v along the knob, (a, x) in −1..1 across it. */
  const at = (v: number, a: number, x: number): Vec3 => {
    const q = mix(0, v) * a;
    return [mix(1, v) * x, from[1] + d[1] * v + across[1] * q, from[2] + d[2] * v + across[2] * q];
  };
  const pos: number[] = [];
  const tri = (n: Vec3, a: Vec3, b: Vec3, c: Vec3) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const out = (u[1] * w[2] - u[2] * w[1]) * n[0] + (u[2] * w[0] - u[0] * w[2]) * n[1] + (u[0] * w[1] - u[1] * w[0]) * n[2] > 0;
    pos.push(...a, ...(out ? b : c), ...(out ? c : b));
  };
  const rows = 8;
  const face = (cols: number, f: (v: number, u: number) => Vec3, n: Vec3) => {
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < cols; j++) {
        const q = (v: number, u: number) => f(v / rows, (2 * u) / cols - 1);
        const c = [q(i, j), q(i + 1, j), q(i + 1, j + 1), q(i, j + 1)];
        const m = q(i + 0.5, j + 0.5), h = KNOB_STUD / 1000;
        const top: Vec3 = [m[0] + n[0] * h, m[1] + n[1] * h, m[2] + n[2] * h];
        for (let k = 0; k < 4; k++) tri(n, c[k], c[(k + 1) % 4], top);
      }
  };
  for (const side of [1, -1] as const) {
    face(3, (v, u) => at(v, u, side), [side, 0, 0]);
    face(4, (v, u) => at(v, side, u), [0, across[1] * side, across[2] * side]);
    const v = side > 0 ? 1 : 0;
    const n: Vec3 = [0, (d[1] / L) * side, (d[2] / L) * side];
    tri(n, at(v, -1, -1), at(v, 1, -1), at(v, 1, 1));
    tri(n, at(v, -1, -1), at(v, 1, 1), at(v, -1, 1));
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Points on the screw in its own frame at rotation 0. `crankOpen` 0 is the
 * crank folded round the loop with the knob by the head, 1 swung out with the
 * knob standing parallel to the screw.
 */
export function iceScrewPoints(crankOpen: number) {
  const pin = mm(PIN);
  const angle = clamp(crankOpen) * CRANK_SWING;
  const c = Math.cos(angle), s = Math.sin(angle);
  const k = fromPin([(KNOB_FROM[0] + KNOB_TO[0]) / 2, (KNOB_FROM[1] + KNOB_TO[1]) / 2]);
  return {
    /** Where a carabiner bears: the bottom of the loop's hole once placed. */
    eye: mm([58.8, 29]),
    eyeCentre: mm([49, 25]),
    pin,
    /** Rotation of the crank's frame about +X. */
    crankAngle: angle,
    knobGrip: [pin[0], pin[1] + c * k[1] - s * k[2], pin[2] + s * k[1] + c * k[2]] as Vec3,
  };
}
