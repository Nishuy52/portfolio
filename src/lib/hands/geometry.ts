/**
 * The glove, sculpted in code. The hand is a signed distance field (tapered
 * capsules for the bones, blended where a real glove has webbing and
 * padding, kept apart between the fingers), meshed once with surface nets
 * and skinned to the skeleton. One closed surface means one clean ink
 * contour: no rings where a finger meets the palm.
 *
 * It is modelled with the fingers spread (SCULPT_POSE) so neighbours do not
 * fuse; the rig binds the skeleton in that same pose.
 *
 * The jacket sleeve is a separate folded tube over the glove's wrist.
 *
 * Extra attributes for the style shader:
 *   aRest  vec3  sculpt position, right-hand frame (pattern space)
 *   aPen   vec3  pen noise at aRest (style.ts penNoise)
 *   aPart  float 0 palm, 1 finger, 2 thumb, 3 (unused), 4 sleeve
 *   aLine  vec3  digits: across (m), distance from the tip (m, <= 0),
 *                towards the back (m); sleeve: angle 0..1, along (m), fold
 *   aJoint float signed distance along the digit to the nearest crease joint
 */

import { BufferAttribute, BufferGeometry, Quaternion, Vector3 } from "three";
import { penNoise } from "./style";
import {
  BONES,
  BONE_INDEX,
  type BoneName,
  type BoneTransform,
  type DigitName,
  FINGERS,
  type JointName,
  type JointRotations,
  type Side,
  digitBones,
  forwardKinematics,
  identityRotations,
  jointQuaternion,
} from "./skeleton";

export type HandQuality = "full" | "lite";
export const PART = { palm: 0, finger: 1, thumb: 2, sleeve: 4 } as const;

/** Edge of a meshing cell, metres. */
const CELL: Record<HandQuality, number> = { full: 0.003, lite: 0.0044 };

/** Joints that get a half-way bone, so a sharp bend keeps its thickness. */
export const HALF_JOINTS: readonly JointName[] = ["thumbCmc", "thumbMcp", "thumbIp", ...FINGERS.flatMap((f) => digitBones(f))];
/** Skin index of a joint's half-way bone (they follow the real bones). */
export const halfIndex = (j: JointName) => BONES.length + HALF_JOINTS.indexOf(j);

const SCULPT_ANGLES: Partial<Record<JointName, number>> = { indexMcp: 7, middleMcp: 1.5, ringMcp: -5, littleMcp: -11 };

/** Joint rotations of the pose the glove is sculpted and bound in. */
export function sculptRotations(): JointRotations {
  const rot = identityRotations();
  for (const [j, abd] of Object.entries(SCULPT_ANGLES) as [JointName, number][]) jointQuaternion(j, { abd }, rot[j]);
  return rot;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Smooth minimum: blends two surfaces over about k metres. */
const smin = (a: number, b: number, k: number) => {
  if (a - b > k) return b;
  if (b - a > k) return a;
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/* ---------- distance field ---------- */

/** A tapered capsule, optionally squashed along one axis. Plain numbers: this
 *  runs a few hundred thousand times. */
class Limb {
  private readonly ax: number;
  private readonly ay: number;
  private readonly az: number;
  private readonly bx: number;
  private readonly by: number;
  private readonly bz: number;
  private readonly inv: number;
  private readonly fx: number;
  private readonly fy: number;
  private readonly fz: number;
  private readonly press: number;
  private readonly dr: number;
  constructor(
    a: Vector3,
    b: Vector3,
    private readonly ra: number,
    rb: number,
    /** Thickness along `flat` relative to across it (< 1 flattens). */
    squash = 1,
    flat = new Vector3(0, 0, 1),
  ) {
    [this.ax, this.ay, this.az] = a.toArray();
    [this.bx, this.by, this.bz] = [b.x - a.x, b.y - a.y, b.z - a.z];
    this.inv = 1 / (this.bx * this.bx + this.by * this.by + this.bz * this.bz);
    [this.fx, this.fy, this.fz] = flat.toArray();
    this.press = 1 / squash - 1;
    this.dr = rb - ra;
  }
  distance(x: number, y: number, z: number): number {
    const px = x - this.ax, py = y - this.ay, pz = z - this.az;
    let t = (px * this.bx + py * this.by + pz * this.bz) * this.inv;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    let dx = px - this.bx * t, dy = py - this.by * t, dz = pz - this.bz * t;
    if (this.press !== 0) {
      const k = (dx * this.fx + dy * this.fy + dz * this.fz) * this.press;
      dx += this.fx * k;
      dy += this.fy * k;
      dz += this.fz * k;
    }
    return Math.sqrt(dx * dx + dy * dy + dz * dz) - this.ra - this.dr * t;
  }
}

interface Digit {
  name: DigitName;
  limbs: Limb[];
  /** Encloses the digit: past FAR from it, it is all that is evaluated. */
  bound: Limb;
  origin: Vector3;
  x: Vector3;
  y: Vector3;
  z: Vector3;
  /** Joint stations along the digit: [0, l1, l1 + l2], and its end. */
  at: [number, number, number];
  end: number;
}

function buildDigits(fk: Record<BoneName, BoneTransform>): Digit[] {
  return (["thumb", ...FINGERS] as const).map((name) => {
    const bones = digitBones(name);
    const defs = bones.map((b) => BONES[BONE_INDEX[b]]);
    const { position: origin, quaternion } = fk[bones[0]];
    const [x, y, z] = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)].map((v) => v.applyQuaternion(quaternion));
    const l = defs.map((d) => d.length);
    const at: Digit["at"] = [0, l[0], l[0] + l[1]];
    const end = l[0] + l[1] + l[2];
    const p = (s: number, lift = 0) => origin.clone().addScaledVector(y, s).addScaledVector(z, lift);
    const r = defs.map((d) => d.radius);
    const thumb = name === "thumb";
    // The last bone stops short so the padded tip ends at the skeleton's tip.
    const tipR = r[2][1];
    const limbs = [
      new Limb(p(0), p(at[1]), r[0][0], r[0][1], thumb ? 0.95 : 1, z),
      new Limb(p(at[1]), p(at[2]), r[1][0], r[1][1], 0.97, z),
      new Limb(p(at[2]), p(end - tipR * 0.55), r[2][0], tipR * 1.02, 0.9, z),
      // Finger pulp: the pad is fuller than the nail side.
      new Limb(p(end - 0.0155, -0.0022), p(end - 0.009, -0.0022), tipR * 0.92, tipR * 0.88),
      // Knuckle padding on the back of the middle joint.
      new Limb(p(at[1] - 0.003, 0.0014), p(at[1] + 0.003, 0.0014), r[1][0] * 1.0, r[1][0] * 1.0),
    ];
    const r0 = r[0][0] + 0.003;
    return { name, limbs, bound: new Limb(p(0), p(end - tipR), r0, r0), origin, x, y, z, at, end };
  });
}

interface Sculpt {
  digits: Digit[];
  palm: Limb[];
}

function sculpt(): Sculpt {
  const fk = forwardKinematics(sculptRotations());
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
  const knuckle = (f: (typeof FINGERS)[number]) => fk[`${f}Mcp`].position;
  const palm: Limb[] = [];
  // Metacarpals fan from the wrist to the knuckles.
  const base = { index: -0.014, middle: -0.005, ring: 0.005, little: 0.014 } as const;
  for (const f of FINGERS) {
    const k = knuckle(f);
    palm.push(new Limb(v(base[f], 0.012, 0), v(k.x, k.y - 0.004, k.z), 0.0155, f === "little" ? 0.0112 : 0.0124));
  }
  // Heel of the hand: thumb side and little-finger side padding.
  palm.push(new Limb(v(0.02, 0.022, -0.007), v(0.026, 0.056, -0.006), 0.0145, 0.0115));
  palm.push(new Limb(v(-0.017, 0.024, -0.009), v(-0.03, 0.05, -0.013), 0.0155, 0.0125));
  // The pad under the knuckles.
  palm.push(new Limb(v(-0.026, 0.078, -0.0065), v(0.024, 0.072, -0.0065), 0.0098, 0.0092));
  // Webbing between thumb and index.
  palm.push(new Limb(v(-0.028, 0.052, -0.007), v(-0.034, 0.07, -0.007), 0.0098, 0.0062));
  // Wrist, running up inside the sleeve.
  palm.push(new Limb(v(0, 0.012, 0), v(0, -0.09, 0), 0.0305, 0.034, 0.74));
  return { digits: buildDigits(fk), palm };
}

/** Wider than any blend, so nothing past it can touch the surface. */
const FAR = 0.016;

function digitDistance(d: Digit, x: number, y: number, z: number): number {
  const far = d.bound.distance(x, y, z);
  if (far > FAR) return far;
  let m = 1;
  for (const l of d.limbs) m = smin(m, l.distance(x, y, z), 0.005);
  return m;
}
function palmDistance(s: Sculpt, x: number, y: number, z: number): number {
  let m = 1;
  for (const l of s.palm) m = smin(m, l.distance(x, y, z), 0.014);
  return m;
}
function handDistance(s: Sculpt, x: number, y: number, z: number): number {
  let fingers = 1;
  for (let i = 1; i < s.digits.length; i++) fingers = smin(fingers, digitDistance(s.digits[i], x, y, z), 0.0022);
  const thumb = digitDistance(s.digits[0], x, y, z);
  return smin(smin(palmDistance(s, x, y, z), fingers, 0.0085), thumb, 0.013);
}

/* ---------- meshing ---------- */

interface Net {
  positions: number[];
  normals: number[];
  index: number[];
}

/** Naive surface nets over the hand's bounding box, skipping empty space. */
function surfaceNets(field: (x: number, y: number, z: number) => number, h: number): Net {
  const lo = [-0.108, -0.094, -0.066];
  const hi = [0.082, 0.206, 0.04];
  const n = lo.map((l, i) => Math.ceil((hi[i] - l) / h) + 2);
  const [nx, ny, nz] = n;
  const D = new Float32Array(nx * ny * nz).fill(1);
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  // Coarse pass: blocks further from the surface than they are wide stay empty.
  const B = 5;
  const reach = B * h * Math.sqrt(3) * 0.5 * 1.5 + h * 2;
  for (let k0 = 0; k0 < nz; k0 += B)
    for (let j0 = 0; j0 < ny; j0 += B)
      for (let i0 = 0; i0 < nx; i0 += B) {
        const c = field(lo[0] + (i0 + B / 2) * h, lo[1] + (j0 + B / 2) * h, lo[2] + (k0 + B / 2) * h);
        const empty = Math.abs(c) > reach;
        for (let k = k0; k < Math.min(nz, k0 + B); k++)
          for (let j = j0; j < Math.min(ny, j0 + B); j++)
            for (let i = i0; i < Math.min(nx, i0 + B); i++)
              D[at(i, j, k)] = empty ? c : field(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h);
      }

  const cell = new Int32Array(nx * ny * nz).fill(-1);
  const positions: number[] = [];
  const normals: number[] = [];
  const e = h * 0.4;
  const g = [0, 0, 0];
  const gradient = (x: number, y: number, z: number) => {
    // Four samples at the corners of a tetrahedron.
    const a = field(x + e, y - e, z - e), b = field(x - e, y - e, z + e), c = field(x - e, y + e, z - e), d = field(x + e, y + e, z + e);
    g[0] = a - b - c + d;
    g[1] = d - a - b + c;
    g[2] = d - a + b - c;
    const l = Math.hypot(g[0], g[1], g[2]) || 1;
    g[0] /= l;
    g[1] /= l;
    g[2] /= l;
  };
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) if (D[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))] < 0) mask |= 1 << c;
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, m = 0;
        for (let a = 0; a < 8; a++)
          for (const bit of [1, 2, 4]) {
            const b = a | bit;
            if (b === a || ((mask >> a) & 1) === ((mask >> b) & 1)) continue;
            const da = D[at(i + (a & 1), j + ((a >> 1) & 1), k + (a >> 2))];
            const db = D[at(i + (b & 1), j + ((b >> 1) & 1), k + (b >> 2))];
            const t = da / (da - db);
            sx += (a & 1) + (bit === 1 ? t : 0);
            sy += ((a >> 1) & 1) + (bit === 2 ? t : 0);
            sz += (a >> 2) + (bit === 4 ? t : 0);
            m++;
          }
        let x = lo[0] + (i + sx / m) * h, y = lo[1] + (j + sy / m) * h, z = lo[2] + (k + sz / m) * h;
        // One step onto the true surface smooths out the grid.
        gradient(x, y, z);
        const d = Math.max(-h, Math.min(h, field(x, y, z)));
        x -= g[0] * d;
        y -= g[1] * d;
        z -= g[2] * d;
        gradient(x, y, z);
        cell[at(i, j, k)] = positions.length / 3;
        positions.push(x, y, z);
        normals.push(g[0], g[1], g[2]);
      }

  const index: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const s = D[at(i, j, k)] < 0;
        if (s !== D[at(i + 1, j, k)] < 0) quad(cell[at(i, j - 1, k - 1)], cell[at(i, j, k - 1)], cell[at(i, j, k)], cell[at(i, j - 1, k)], !s);
        if (s !== D[at(i, j + 1, k)] < 0) quad(cell[at(i - 1, j, k - 1)], cell[at(i - 1, j, k)], cell[at(i, j, k)], cell[at(i, j, k - 1)], !s);
        if (s !== D[at(i, j, k + 1)] < 0) quad(cell[at(i - 1, j - 1, k)], cell[at(i, j - 1, k)], cell[at(i, j, k)], cell[at(i - 1, j, k)], !s);
      }
  return { positions, normals, index };
}

/* ---------- skin and pattern ---------- */

interface Mesh {
  pos: number[];
  normal: number[];
  rest: number[];
  part: number[];
  line: number[];
  joint: number[];
  skinIndex: number[];
  skinWeight: number[];
  index: number[];
}

/** Skin weights along one digit at station s: the bone before each joint
 *  hands over to the bone after it through the joint's half-way bone. */
function chainWeights(d: Digit, s: number, share: number, add: (bone: number, w: number) => void) {
  const joints = digitBones(d.name);
  const thumb = d.name === "thumb";
  const wide = thumb ? [0.02, 0.0095, 0.009] : [0.011, 0.0085, 0.0075];
  let k = 0;
  for (let i = 1; i < 3; i++) if (s > (d.at[i - 1] + d.at[i]) / 2) k = i;
  const before = k === 0 ? BONE_INDEX.wrist : BONE_INDEX[joints[k - 1]];
  const u = (s - d.at[k]) / wide[k]; // -1 .. 1 across the joint
  const t = clamp01(u * 0.5 + 0.5);
  const after = smooth(0.45, 1, t);
  const pre = 1 - smooth(0, 0.55, t);
  add(before, share * pre);
  add(BONE_INDEX[joints[k]], share * after);
  add(halfIndex(joints[k]), share * Math.max(0, 1 - pre - after));
}

function skinAt(s: Sculpt, x: number, y: number, z: number): [number[], number[]] {
  const w = new Map<number, number>();
  const add = (b: number, v: number) => {
    if (v > 1e-4) w.set(b, (w.get(b) ?? 0) + v);
  };
  if (y < 0.022) {
    // Wrist bends over a couple of centimetres.
    const f = 1 - smooth(-0.014, 0.02, y);
    add(BONE_INDEX.forearm, f);
    if (f >= 1) return [[BONE_INDEX.forearm, 0, 0, 0], [1, 0, 0, 0]];
  }
  const left = 1 - (w.get(BONE_INDEX.forearm) ?? 0);
  const palm = palmDistance(s, x, y, z);
  const dist = s.digits.map((d) => digitDistance(d, x, y, z));
  // How strongly each digit owns this point against the palm and each other.
  const near = Math.min(...dist.slice(1));
  const own = dist.map((d, i) => {
    const thumb = i === 0;
    const overPalm = smooth(thumb ? 0.011 : 0.013, thumb ? -0.006 : 0.0, d - palm);
    return overPalm * (thumb ? smooth(0.008, 0, d - near) : smooth(0.005, 0, d - near) * smooth(-0.002, 0.005, dist[0] - d));
  });
  const total = own.reduce((a, b) => a + b, 0);
  const k = total > 1 ? 1 / total : 1;
  own.forEach((o, i) => {
    if (o < 1e-3) return;
    const d = s.digits[i];
    const at = (x - d.origin.x) * d.y.x + (y - d.origin.y) * d.y.y + (z - d.origin.z) * d.y.z;
    chainWeights(d, at, o * k * left, add);
  });
  add(BONE_INDEX.wrist, left * Math.max(0, 1 - total * k));
  const top = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sum = top.reduce((a, [, v]) => a + v, 0);
  while (top.length < 4) top.push([0, 0]);
  return [top.map(([b]) => b), top.map(([, v]) => v / sum)];
}

function gloveMesh(quality: HandQuality): Mesh {
  const s = sculpt();
  const net = surfaceNets((x, y, z) => handDistance(s, x, y, z), CELL[quality]);
  const m: Mesh = { pos: [], normal: [], rest: [], part: [], line: [], joint: [], skinIndex: [], skinWeight: [], index: [] };
  const count = net.positions.length / 3;
  const owner = new Int8Array(count);
  const skins: [number[], number[]][] = [];
  for (let i = 0; i < count; i++) {
    const x = net.positions[i * 3], y = net.positions[i * 3 + 1], z = net.positions[i * 3 + 2];
    let best = palmDistance(s, x, y, z) - 0.001;
    owner[i] = -1;
    s.digits.forEach((d, j) => {
      const v = digitDistance(d, x, y, z);
      const along = (x - d.origin.x) * d.y.x + (y - d.origin.y) * d.y.y + (z - d.origin.z) * d.y.z;
      if (v < best && along > (j === 0 ? 0.02 : 0.006)) {
        best = v;
        owner[i] = j;
      }
    });
    skins.push(skinAt(s, x, y, z));
  }
  // Pattern coordinates belong to a triangle's part, so vertices on a part
  // border are written once per part (same position and normal: no gap).
  const made = new Map<number, number>();
  const vertex = (i: number, part: number): number => {
    const key = i * 8 + part + 1;
    const hit = made.get(key);
    if (hit !== undefined) return hit;
    const id = m.pos.length / 3;
    made.set(key, id);
    const [x, y, z] = net.positions.slice(i * 3, i * 3 + 3);
    m.pos.push(x, y, z);
    m.rest.push(x, y, z);
    m.normal.push(...net.normals.slice(i * 3, i * 3 + 3));
    m.skinIndex.push(...skins[i][0]);
    m.skinWeight.push(...skins[i][1]);
    if (part < 0) {
      m.part.push(PART.palm);
      m.line.push(0, 0, 0);
      m.joint.push(1);
    } else {
      const d = s.digits[part];
      const p = new Vector3(x, y, z).sub(d.origin);
      const along = p.dot(d.y);
      m.part.push(part === 0 ? PART.thumb : PART.finger);
      m.line.push(p.dot(d.x), along - d.end, p.dot(d.z));
      const [a, b] = [along - d.at[1], along - d.at[2]];
      m.joint.push(Math.abs(a) < Math.abs(b) ? a : b);
    }
    return id;
  };
  for (let t = 0; t < net.index.length; t += 3) {
    const tri = [net.index[t], net.index[t + 1], net.index[t + 2]];
    const [a, b, c] = tri.map((i) => owner[i]);
    const part = a === b || a === c ? a : b === c ? b : a;
    m.index.push(...tri.map((i) => vertex(i, part)));
  }
  return m;
}

/* ---------- sleeve ---------- */

/** Where the jacket cuff ends, below the wrist joint. */
export const SLEEVE_HEM = 0.036;
export const SLEEVE_LENGTH = 0.3;

/** Folds gathered at the cuff and easing towards the elbow, -1..1. */
function sleeveFold(theta: number, s: number): number {
  const ring = Math.sin(s * 105 + 1.6 * Math.sin(theta + 0.7) + 0.9 * Math.sin(2 * theta + 2.1));
  const slack = Math.sin(s * 47 + 2.2 * Math.sin(theta - 1.1));
  return (0.62 * ring + 0.38 * slack) * smooth(0.03, 0.06, s);
}

function sleeveMesh(m: Mesh, quality: HandQuality) {
  const [R, S] = quality === "full" ? [40, 62] : [18, 22];
  const point = (theta: number, s: number, inset = 0) => {
    const open = smooth(0, 0.3, s);
    const gather = 1 - 0.1 * Math.exp(-(((s - 0.035) / 0.012) ** 2)); // the cuff tab draws it in
    const bump = quality === "full" ? 0.0032 * sleeveFold(theta, s) : 0;
    const rx = (0.0415 + 0.013 * open) * gather + bump - inset;
    const rz = (0.0335 + 0.016 * open) * gather + bump - inset;
    return new Vector3(Math.sin(theta) * rx, -SLEEVE_HEM - s, Math.cos(theta) * rz);
  };
  const first = m.pos.length / 3;
  // Rows: from inside the hem, round its edge, then up the arm.
  const rows: { s: number; inset: number }[] = [{ s: 0.02, inset: 0.006 }, { s: 0.0008, inset: 0.0045 }];
  for (let i = 0; i <= S; i++) rows.push({ s: SLEEVE_LENGTH * (i / S) ** 1.25, inset: 0 });
  for (const { s, inset } of rows)
    for (let j = 0; j <= R; j++) {
      const th = (j / R) * Math.PI * 2;
      const p = point(th, s, inset);
      const e = 1e-3;
      const du = point(th + e, s, inset).sub(point(th - e, s, inset));
      const ds = point(th, s + e, inset).sub(point(th, s - e, inset));
      const n = du.cross(ds).normalize();
      if (n.dot(new Vector3(p.x, 0, p.z)) < 0) n.negate();
      if (inset > 0) n.lerp(new Vector3(0, 1, 0), 0.7).normalize();
      m.pos.push(p.x, p.y, p.z);
      m.rest.push(p.x, p.y, p.z);
      m.normal.push(n.x, n.y, n.z);
      m.part.push(PART.sleeve);
      m.line.push(j / R, s, sleeveFold(th, s));
      m.joint.push(1);
      m.skinIndex.push(BONE_INDEX.forearm, 0, 0, 0);
      m.skinWeight.push(1, 0, 0, 0);
    }
  const w = R + 1;
  for (let i = 0; i < rows.length - 1; i++)
    for (let j = 0; j < R; j++) {
      const a = first + i * w + j;
      m.index.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
    }
}

/* ---------- assembly ---------- */

const cache = new Map<HandQuality, Mesh>();
function rightHand(quality: HandQuality): Mesh {
  let m = cache.get(quality);
  if (!m) {
    m = gloveMesh(quality);
    sleeveMesh(m, quality);
    cache.set(quality, m);
  }
  return m;
}

/** Sculpt ahead of time (e.g. while idle), so the first use does not. */
export const prepareHands = (quality: HandQuality = "full"): void => void rightHand(quality);

/** Skinned glove geometry for one hand, in the sculpt pose. The sculpting is
 *  shared by both hands and done once per quality. */
export function buildHandGeometry(side: Side, quality: HandQuality = "full"): BufferGeometry {
  const m = rightHand(quality);
  const pos = Float32Array.from(m.pos);
  const normal = Float32Array.from(m.normal);
  const index = Uint32Array.from(m.index);
  if (side === "left") {
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] = -pos[i];
      normal[i] = -normal[i];
    }
    for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setAttribute("normal", new BufferAttribute(normal, 3));
  g.setAttribute("aRest", new BufferAttribute(Float32Array.from(m.rest), 3));
  g.setAttribute("aPen", penNoise(m.rest));
  g.setAttribute("aPart", new BufferAttribute(Float32Array.from(m.part), 1));
  g.setAttribute("aLine", new BufferAttribute(Float32Array.from(m.line), 3));
  g.setAttribute("aJoint", new BufferAttribute(Float32Array.from(m.joint), 1));
  g.setAttribute("skinIndex", new BufferAttribute(Uint16Array.from(m.skinIndex), 4));
  g.setAttribute("skinWeight", new BufferAttribute(Float32Array.from(m.skinWeight), 4));
  g.setIndex(new BufferAttribute(index, 1));
  g.computeBoundingSphere();
  return g;
}

/** Orientation half-way through a joint, for its half-way bone. */
export const halfWay = (rotation: Quaternion, out = new Quaternion()) => out.identity().slerp(rotation, 0.5);
