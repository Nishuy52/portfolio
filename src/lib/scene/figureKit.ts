/**
 * What the drawn people are made of: smooth sheets `at(a, t)`, so mesh and
 * pen lines come from the same function, and wires for rope, slings and
 * metal. Pure and deterministic; metres.
 */

import { type Vec3, clamp01, lerp, lerp3, normalize3 } from "./math";
import { hash01 } from "./noise";
import type { Drawing } from "./scenery";
import { type MeshLists, emptyMesh, facetNormal, toSurface } from "./solids";
import { StrokeBuilder } from "./strokes";

/** Index of each part's wash (materials.ts mixes them from the palette). */
export const TONE = { helmet: 0, jacket: 1, pack: 2, trousers: 3, dark: 4, rope: 5 } as const;
export type Tone = (typeof TONE)[keyof typeof TONE];

/** `a` once around (0..1; 0 = right, 0.25 = behind, 0.5 = left, 0.75 =
 *  front), `t` from one end to the other. */
export type Sheet = (a: number, t: number) => Vec3;
export type OnSheet = readonly [a: number, t: number];

const SEED = 4242;
export const TURN = Math.PI * 2;

export interface Kit {
  mesh: MeshLists;
  b: StrokeBuilder;
}
export const newKit = (): Kit => ({ mesh: emptyMesh(), b: new StrokeBuilder() });
export const finish = (kit: Kit): Drawing => ({ surface: toSurface(kit.mesh), strokes: kit.b.build() });

/* ---------- vectors ---------- */

export const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const sub = (a: Vec3, b: Vec3): Vec3 => add(a, b, -1);
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const distance = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** The part of `v` square to the unit vector `axis`, as a unit vector. */
export const squareTo = (v: Vec3, axis: Vec3): Vec3 => normalize3(add(v, axis, -dot(v, axis)));
/** Turned about x, looking up +. */
export function tilt([x, y, z]: Vec3, angle: number): Vec3 {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return [x, y * c - z * s, z * c + y * s];
}
/** Turned about the vertical, left +. */
export function spin([x, y, z]: Vec3, angle: number): Vec3 {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return [x * c + z * s, y, z * c - x * s];
}

/* ---------- curves ---------- */

/** Catmull-Rom through `path`, `per` points to a span. */
export function smooth(path: readonly Vec3[], per: number, closed = false): Vec3[] {
  const n = path.length;
  const at = (k: number) => (closed ? path[((k % n) + n) % n] : path[Math.min(n - 1, Math.max(0, k))]);
  const spans = closed ? n : n - 1;
  const out: Vec3[] = [];
  for (let i = 0; i < spans; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let j = 0; j < per; j++) {
      const u = j / per;
      out.push([0, 1, 2].map((k) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * u + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u * u + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * u * u * u)) as Vec3);
    }
  }
  if (!closed) out.push(path[n - 1]);
  return out;
}

export function lengthOf(path: readonly Vec3[]): number {
  return path.reduce((sum, p, i) => sum + (i ? distance(p, path[i - 1]) : 0), 0);
}

/** A rope hanging between two points, `sag` below the straight line. */
export function hanging(from: Vec3, to: Vec3, sag: number, points = 7): Vec3[] {
  return Array.from({ length: points }, (_, i) => {
    const t = i / (points - 1);
    const p = lerp3(from, to, t);
    return [p[0], p[1] - sag * 4 * t * (1 - t), p[2]];
  });
}

/* ---------- sheets ---------- */

/** A tapering tube through `path`; radii [across, front to back]. A limb that
 *  bends gives the normal of the plane it bends in, so its section never
 *  turns over on the way round the joint. */
export function tube(path: readonly Vec3[], radii: readonly (readonly [number, number])[], square = 2, fold = 0, plane?: Vec3): Sheet {
  const n = path.length - 1;
  const p = (k: number) => path[Math.min(n, Math.max(0, k))];
  const round = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / square);
  // In that plane, `a` still counts from the right, round behind.
  let [start, sense] = [0, 1];
  if (plane) {
    const along = normalize3(sub(path[n], path[0]));
    const [x, y] = [squareTo(plane, along), cross(along, squareTo(plane, along))];
    start = Math.atan2(y[0], x[0]);
    const behind = add([x[0] * -Math.sin(start), x[1] * -Math.sin(start), x[2] * -Math.sin(start)], y, Math.cos(start));
    if (behind[2] + 0.4 * behind[1] < 0) sense = -1;
  }
  return (a, t) => {
    const f = clamp01(t) * n;
    const i = Math.min(n - 1, Math.floor(f));
    const u = f - i;
    // Catmull-Rom, so limbs bend instead of hinging.
    const curve = (k: number, d: boolean) => {
      const [p0, p1, p2, p3] = [p(i - 1)[k], p(i)[k], p(i + 1)[k], p(i + 2)[k]];
      const [c1, c2, c3] = [p2 - p0, 2 * p0 - 5 * p1 + 4 * p2 - p3, 3 * p1 - p0 - 3 * p2 + p3];
      return d ? c1 + 2 * c2 * u + 3 * c3 * u * u : 0.5 * (2 * p1 + c1 * u + c2 * u * u + c3 * u * u * u);
    };
    const middle = [0, 1, 2].map((k) => curve(k, false)) as Vec3;
    const along = normalize3([0, 1, 2].map((k) => curve(k, true) + (k === 1 ? 1e-6 : 0)) as Vec3);
    // Across is x (or y, for what runs along x) as far as it can be; back is the rest of the frame,
    // turned to the viewer.
    const k = Math.abs(along[0]) > 0.85 ? 1 : 0;
    const x = plane ? squareTo(plane, along) : normalize3(along.map((v, q) => (q === k ? 1 : 0) - along[k] * v) as Vec3);
    const over = cross(along, x);
    const back = !plane && over[2] + 0.4 * over[1] < 0 ? (over.map((v) => -v) as Vec3) : over;
    const angle = start + sense * a * TURN;
    const crease = 1 + fold * Math.sin(t * n * 9 + 2.2 * Math.sin(angle + t * 5));
    const smoothed = u * u * (3 - 2 * u);
    const rx = lerp(radii[i][0], radii[i + 1][0], smoothed) * round(Math.cos(angle)) * crease;
    const rz = lerp(radii[i][1], radii[i + 1][1], smoothed) * round(Math.sin(angle)) * crease;
    return middle.map((v, q) => v + x[q] * rx + back[q] * rz) as Vec3;
  };
}

const middleAt = (sheet: Sheet, t: number): Vec3 => lerp3(lerp3(sheet(0, t), sheet(0.5, t), 0.5), lerp3(sheet(0.25, t), sheet(0.75, t), 0.5), 0.5);

/** A band around part of a sheet, standing off it by `lift`. */
export function cuff(sheet: Sheet, t0: number, t1: number, lift: number): Sheet {
  return (a, t) => {
    const s = lerp(t0, t1, t);
    const p = sheet(a, s);
    return add(p, normalize3(sub(p, middleAt(sheet, s))), lift);
  };
}

export function normalOf(sheet: Sheet, a: number, t: number, middle: Vec3): Vec3 {
  const e = 0.004;
  const n = facetNormal(sheet(a - e, t), sheet(a + e, t), sheet(a, Math.min(1, t + e)));
  return dot(n, sub(sheet(a, t), middle)) < 0 ? [-n[0], -n[1], -n[2]] : n;
}

function vertex(mesh: MeshLists, p: Vec3, n: Vec3, tone: Tone): void {
  mesh.position.push(...p);
  mesh.normal.push(...n);
  mesh.cover.push(tone, 0, 0);
}

/** A triangle wound to agree with its normals, whichever way the sheet runs. */
function triangle(mesh: MeshLists, q: number, r: number, s: number): void {
  const P = (k: number): Vec3 => [mesh.position[k * 3], mesh.position[k * 3 + 1], mesh.position[k * 3 + 2]];
  const N = (k: number): Vec3 => [mesh.normal[k * 3], mesh.normal[k * 3 + 1], mesh.normal[k * 3 + 2]];
  const agree = dot(facetNormal(P(q), P(r), P(s)), add(add(N(q), N(r)), N(s)));
  mesh.index.push(q, ...(agree >= 0 ? [r, s] : [s, r]));
}

export function addSheet({ mesh }: Kit, sheet: Sheet, tone: Tone, around: number, along: number, capped = true): void {
  const base = mesh.position.length / 3;
  for (let j = 0; j <= along; j++) {
    const t = j / along;
    const middle = middleAt(sheet, t);
    for (let i = 0; i <= around; i++) vertex(mesh, sheet(i / around, t), normalOf(sheet, i / around, Math.min(0.985, t), middle), tone);
  }
  for (let j = 0; j < along; j++) {
    for (let i = 0; i < around; i++) {
      const v = base + j * (around + 1) + i;
      triangle(mesh, v, v + 1, v + around + 1);
      triangle(mesh, v + around + 1, v + 1, v + around + 2);
    }
  }
  if (!capped) return;
  for (const end of [0, 1]) {
    const middle = middleAt(sheet, end);
    const n = normalize3(sub(middle, middleAt(sheet, end ? 0.94 : 0.06)));
    const c = mesh.position.length / 3;
    vertex(mesh, middle, n, tone);
    for (let i = 0; i <= around; i++) vertex(mesh, sheet(i / around, end), n, tone);
    for (let i = 0; i < around; i++) triangle(mesh, c, c + 1 + i, c + 2 + i);
  }
}

/* ---------- pen lines ---------- */

/** A pen line on a sheet. */
export function lineOn({ b }: Kit, sheet: Sheet, points: readonly OnSheet[], width: number, rank?: number): void {
  const pts: Vec3[] = [];
  const normals: Vec3[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    for (let k = i ? 1 : 0; k <= 5; k++) {
      const [a, t] = [lerp(points[i][0], points[i + 1][0], k / 5), lerp(points[i][1], points[i + 1][1], k / 5)];
      const n = normalOf(sheet, a, t, middleAt(sheet, t));
      pts.push(add(sheet(a, t), n, 0.0015));
      normals.push(n);
    }
  }
  b.add(pts, normals, { width, rank, alpha: 0.95 });
}

/** A line around part of a sheet: the half behind, unless told otherwise. */
export function band(kit: Kit, sheet: Sheet, t: number, width: number, sag = 0, [from, to]: OnSheet = [0, 0.5]): void {
  const n = Math.round((to - from) * 24);
  lineOn(kit, sheet, Array.from({ length: n + 1 }, (_, i): OnSheet => [from + i / 24, t + sag * Math.sin((from + i / 24) * TURN)]), width);
}

/** Shading lines over part of a sheet. */
export function hatch(kit: Kit, sheet: Sheet, a: OnSheet, t: OnSheet, count: number, width: number, id: number, slant = 0.1): void {
  for (let i = 0; i < count; i++) {
    const h = (k: number) => hash01(i + id * 37, k, SEED);
    const from = lerp(a[0], a[1], (i + 0.3 + 0.4 * h(1)) / count);
    const [t0, t1] = [lerp(t[0], t[1], 0.25 * h(2)), lerp(t[1], t[0], 0.35 * h(3))];
    lineOn(kit, sheet, [[from, t0], [from + slant * (a[1] - a[0]), t1]], width * (0.7 + 0.6 * h(4)), 0.1 + 0.8 * h(5));
  }
}

/* ---------- wires ---------- */

interface WireStyle {
  /** Points around, and along each span of the path. */
  around?: number;
  per?: number;
  closed?: boolean;
  /** Flattened: thickness as a share of the width, thin along `face`. */
  flat?: { ratio: number; face: Vec3 };
}

/** Something of one thickness: rope, webbing, metal. Its section is carried
 *  along without twisting, so it may run any way it likes. */
export function wire({ mesh }: Kit, path: readonly Vec3[], r: number | ((t: number) => number), tone: Tone, { around = 6, per = 4, closed = false, flat }: WireStyle = {}): void {
  const pts = smooth(path, per, closed);
  if (closed) pts.push(pts[0]);
  const last = pts.length - 1;
  const base = mesh.position.length / 3;
  let x: Vec3 | undefined;
  for (let j = 0; j <= last; j++) {
    const ahead = closed && j === last ? pts[1] : pts[Math.min(last, j + 1)];
    const behind = closed && j === 0 ? pts[last - 1] : pts[Math.max(0, j - 1)];
    const along = normalize3(sub(ahead, behind));
    const hint: Vec3 = flat ? cross(flat.face, along) : x ?? (Math.abs(along[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
    x = squareTo(hint, along);
    const y = cross(along, x);
    const radius = typeof r === "number" ? r : r(j / last);
    for (let i = 0; i <= around; i++) {
      const [c, s] = [Math.cos((i / around) * TURN), Math.sin((i / around) * TURN)];
      const thin = flat?.ratio ?? 1;
      const n = normalize3(add([x[0] * c * thin, x[1] * c * thin, x[2] * c * thin], y, s));
      vertex(mesh, add(add(pts[j], x, c * radius), y, s * radius * thin), n, tone);
    }
  }
  for (let j = 0; j < last; j++) {
    for (let i = 0; i < around; i++) {
      const v = base + j * (around + 1) + i;
      triangle(mesh, v, v + 1, v + around + 1);
      triangle(mesh, v + around + 1, v + 1, v + around + 2);
    }
  }
  if (closed) return;
  for (const [ring, n] of [[0, normalize3(sub(pts[0], pts[1]))], [last, normalize3(sub(pts[last], pts[last - 1]))]] as const) {
    const c = mesh.position.length / 3;
    vertex(mesh, pts[ring], n, tone);
    for (let i = 0; i <= around; i++) {
      const v = (base + ring * (around + 1) + i) * 3;
      vertex(mesh, [mesh.position[v], mesh.position[v + 1], mesh.position[v + 2]], n, tone);
    }
    for (let i = 0; i < around; i++) triangle(mesh, c, c + 1 + i, c + 2 + i);
  }
}

/** A carabiner hanging from `top`, in the plane of `down` and `across`. */
export function carabiner(kit: Kit, top: Vec3, down: Vec3, across: Vec3, size: number, tone: Tone = TONE.helmet, r = 0.0045): void {
  const w = size * 0.29;
  const at = (x: number, y: number) => add(add(top, down, y * size), across, x * w);
  // A D: the spine is straight, the gate side bellies out; wider above.
  wire(kit, [at(-0.75, 0.05), at(0.45, 0.02), at(1.05, 0.22), at(0.95, 0.72), at(0.3, 0.99), at(-0.7, 0.96), at(-0.95, 0.75), at(-0.95, 0.25)], r, tone, { closed: true, per: 3, around: 5 });
}

/* ---------- placing ---------- */

/** A finished drawing turned about the vertical (left +) and moved. */
export function placed(d: Drawing, at: Vec3, angle = 0): Drawing {
  const turn = (from: Float32Array, by: Vec3) => {
    const to = new Float32Array(from.length);
    for (let i = 0; i < from.length; i += 3) to.set(add(spin([from[i], from[i + 1], from[i + 2]], angle), by), i);
    return to;
  };
  const still: Vec3 = [0, 0, 0];
  return {
    surface: { ...d.surface, position: turn(d.surface.position, at), normal: turn(d.surface.normal, still) },
    strokes: { ...d.strokes, position: turn(d.strokes.position, at), direction: turn(d.strokes.direction, still), normal: turn(d.strokes.normal, still) },
  };
}

function joined<T extends Float32Array | Uint32Array>(all: readonly T[], shift?: readonly number[]): T {
  const out = new (all[0].constructor as new (n: number) => T)(all.reduce((n, a) => n + a.length, 0));
  let at = 0;
  all.forEach((a, k) => {
    out.set(shift ? a.map((v) => v + shift[k]) : a, at);
    at += a.length;
  });
  return out;
}

/** Several drawings as one, so they cost one draw call each for wash,
 *  outline and ink. */
export function together(all: readonly Drawing[]): Drawing {
  const starts = (sizes: number[]) => sizes.map((_, i) => sizes.slice(0, i).reduce((a, b) => a + b, 0));
  const s = all.map((d) => d.surface);
  const k = all.map((d) => d.strokes);
  return {
    surface: {
      position: joined(s.map((q) => q.position)),
      normal: joined(s.map((q) => q.normal)),
      cover: joined(s.map((q) => q.cover)),
      index: joined(s.map((q) => q.index), starts(s.map((q) => q.position.length / 3))),
    },
    strokes: {
      position: joined(k.map((q) => q.position)),
      direction: joined(k.map((q) => q.direction)),
      normal: joined(k.map((q) => q.normal)),
      info: joined(k.map((q) => q.info)),
      index: joined(k.map((q) => q.index), starts(k.map((q) => q.position.length / 3))),
    },
  };
}
