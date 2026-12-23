/**
 * Sweep a cross-section along a polyline: wires, carabiner rod, slings,
 * cord and the rope. Pure arrays (no three.js) so the rope can rewrite the
 * same buffers every frame without allocating.
 *
 * Frames are parallel-transported (rotation-minimising), so a round tube
 * never twists; a flat section (sling webbing) can instead follow an `up`
 * hint so its wide face turns the way webbing lies.
 */

import type { Vec3 } from "./types";

export interface TubeSection {
  /** Half-extent along the frame normal (the "up" side). */
  a: number;
  /** Half-extent along the binormal. */
  b: number;
  /** Superellipse exponent: 2 = ellipse/circle, 4+ = rounded rectangle. */
  power?: number;
}

export interface TubeOptions {
  section: TubeSection;
  radial?: number;
  closed?: boolean;
  /** Flat sections: the direction the width lies along, fixed or per point (webbing that twists). */
  up?: Vec3 | readonly Vec3[];
  /** The same per point, as a flat xyz array. */
  upFlat?: ArrayLike<number>;
  caps?: boolean;
  /** Metres of rope per unit of u (for the weave texture); default 1. */
  uScale?: number;
  /** Slides the weave along the tube, metres: rope running past. */
  uStart?: number;
}

export interface TubeArrays {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  index: Uint32Array;
}

/** Number of vertices and indices a tube of `n` points will use. */
export function tubeSize(n: number, radial: number, closed: boolean, caps: boolean) {
  const rings = closed ? n + 1 : n;
  const ring = radial + 1;
  const capV = !closed && caps ? 2 * (radial + 2) : 0;
  const capI = !closed && caps ? 2 * radial * 3 : 0;
  return { vertices: rings * ring + capV, indices: (rings - 1) * radial * 6 + capI };
}

export function createTubeArrays(n: number, opts: TubeOptions): TubeArrays {
  const radial = opts.radial ?? 8;
  const { vertices, indices } = tubeSize(n, radial, !!opts.closed, opts.caps ?? !opts.closed);
  const arrays: TubeArrays = {
    positions: new Float32Array(vertices * 3),
    normals: new Float32Array(vertices * 3),
    uvs: new Float32Array(vertices * 2),
    index: new Uint32Array(indices),
  };
  writeTubeIndex(n, opts, arrays.index);
  return arrays;
}

function writeTubeIndex(n: number, opts: TubeOptions, index: Uint32Array) {
  const radial = opts.radial ?? 8;
  const closed = !!opts.closed;
  const rings = closed ? n + 1 : n;
  const ring = radial + 1;
  let k = 0;
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * ring + j;
      const b = (i + 1) * ring + j;
      index[k++] = a;
      index[k++] = a + 1;
      index[k++] = b;
      index[k++] = b;
      index[k++] = a + 1;
      index[k++] = b + 1;
    }
  }
  if (!closed && (opts.caps ?? true)) {
    const base = rings * ring;
    for (let c = 0; c < 2; c++) {
      const centre = base + c * (radial + 2);
      for (let j = 0; j < radial; j++) {
        const p = centre + 1 + j;
        if (c === 0) {
          index[k++] = centre;
          index[k++] = p + 1;
          index[k++] = p;
        } else {
          index[k++] = centre;
          index[k++] = p;
          index[k++] = p + 1;
        }
      }
    }
  }
}

const outlines = new Map<string, Float64Array>();
/** Superellipse points and their outward normals, four numbers each. */
function sectionOutline(a: number, b: number, power: number, radial: number): Float64Array {
  const key = `${a}|${b}|${power}|${radial}`;
  let out = outlines.get(key);
  if (out) return out;
  out = new Float64Array((radial + 1) * 4);
  for (let j = 0; j <= radial; j++) {
    const th = (j / radial) * Math.PI * 2;
    const c = Math.cos(th);
    const s = Math.sin(th);
    const e = 2 / power;
    const gx = (Math.sign(c) * Math.pow(Math.abs(c), 2 - e)) / a;
    const gy = (Math.sign(s) * Math.pow(Math.abs(s), 2 - e)) / b;
    const gl = Math.hypot(gx, gy) || 1;
    out.set([a * Math.sign(c) * Math.pow(Math.abs(c), e), b * Math.sign(s) * Math.pow(Math.abs(s), e), gx / gl, gy / gl], j * 4);
  }
  outlines.set(key, out);
  return out;
}

// Scratch frames, grown on demand (the rope calls this every frame).
let scratch = new Float64Array(0);

/**
 * Write a tube along `pts` (flat xyz array of `n` points) into `out`, which
 * must come from createTubeArrays with the same n and options.
 */
export function writeTube(pts: ArrayLike<number>, n: number, opts: TubeOptions, out: TubeArrays): void {
  const radial = opts.radial ?? 8;
  const closed = !!opts.closed;
  const { a, b } = opts.section;
  const power = opts.section.power ?? 2;
  const uScale = opts.uScale ?? 1;
  if (scratch.length < n * 9) scratch = new Float64Array(n * 9);
  const T = scratch; // tangents at [0, 3n), normals at [3n, 6n), binormals at [6n, 9n)
  const N0 = 3 * n;
  const B0 = 6 * n;

  for (let i = 0; i < n; i++) {
    const ip = closed ? (i - 1 + n) % n : Math.max(0, i - 1);
    const inx = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
    let tx = pts[inx * 3] - pts[ip * 3];
    let ty = pts[inx * 3 + 1] - pts[ip * 3 + 1];
    let tz = pts[inx * 3 + 2] - pts[ip * 3 + 2];
    const l = Math.hypot(tx, ty, tz) || 1;
    tx /= l;
    ty /= l;
    tz /= l;
    T[i * 3] = tx;
    T[i * 3 + 1] = ty;
    T[i * 3 + 2] = tz;
  }

  // Initial normal: the up hint, else the axis least aligned with the tangent.
  const setNormal = (i: number, hx: number, hy: number, hz: number) => {
    const tx = T[i * 3], ty = T[i * 3 + 1], tz = T[i * 3 + 2];
    const d = hx * tx + hy * ty + hz * tz;
    let nx = hx - d * tx, ny = hy - d * ty, nz = hz - d * tz;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-6) return false;
    nx /= l;
    ny /= l;
    nz /= l;
    T[N0 + i * 3] = nx;
    T[N0 + i * 3 + 1] = ny;
    T[N0 + i * 3 + 2] = nz;
    return true;
  };
  const hints = opts.up;
  const flat = opts.upFlat;
  const hintAt = (i: number): Vec3 | undefined => flat ? [flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]] : (hints && typeof hints[0] !== "number" ? (hints as readonly Vec3[])[i] : (hints as Vec3 | undefined));
  const first = hintAt(0);
  if (!(first && setNormal(0, first[0], first[1], first[2]))) {
    const ax = Math.abs(T[0]), ay = Math.abs(T[1]), az = Math.abs(T[2]);
    if (ax <= ay && ax <= az) setNormal(0, 1, 0, 0);
    else if (ay <= az) setNormal(0, 0, 1, 0);
    else setNormal(0, 0, 0, 1);
  }
  for (let i = 1; i < n; i++) {
    const up = hintAt(i);
    if (up && setNormal(i, up[0], up[1], up[2])) {
      // Keep the hinted normal continuous (no flip between neighbours).
      const dot =
        T[N0 + i * 3] * T[N0 + (i - 1) * 3] + T[N0 + i * 3 + 1] * T[N0 + (i - 1) * 3 + 1] + T[N0 + i * 3 + 2] * T[N0 + (i - 1) * 3 + 2];
      if (dot > 0.2) continue;
      // The section is symmetric, so a hint pointing the other way is the same strip.
      if (dot < -0.2) {
        for (let k = 0; k < 3; k++) T[N0 + i * 3 + k] *= -1;
        continue;
      }
    }
    // Parallel transport: project the previous normal onto this plane.
    const px = T[N0 + (i - 1) * 3], py = T[N0 + (i - 1) * 3 + 1], pz = T[N0 + (i - 1) * 3 + 2];
    if (!setNormal(i, px, py, pz)) setNormal(i, py, pz, px);
  }
  for (let i = 0; i < n; i++) {
    const tx = T[i * 3], ty = T[i * 3 + 1], tz = T[i * 3 + 2];
    const nx = T[N0 + i * 3], ny = T[N0 + i * 3 + 1], nz = T[N0 + i * 3 + 2];
    T[B0 + i * 3] = ty * nz - tz * ny;
    T[B0 + i * 3 + 1] = tz * nx - tx * nz;
    T[B0 + i * 3 + 2] = tx * ny - ty * nx;
  }

  const ring = radial + 1;
  const rings = closed ? n + 1 : n;
  const P = out.positions;
  const Nn = out.normals;
  const UV = out.uvs;
  let u = opts.uStart ?? 0;
  // A closed strip may come back to its start half a turn round.
  const e0 = N0 + (n - 1) * 3;
  const seam = T[N0] * T[e0] + T[N0 + 1] * T[e0 + 1] + T[N0 + 2] * T[e0 + 2] < 0 ? -1 : 1;
  const outline = sectionOutline(a, b, power, radial);
  for (let r = 0; r < rings; r++) {
    const i = r % n;
    const flip = r === n ? seam : 1;
    if (r > 0) {
      const p = (r - 1) % n;
      u += Math.hypot(pts[i * 3] - pts[p * 3], pts[i * 3 + 1] - pts[p * 3 + 1], pts[i * 3 + 2] - pts[p * 3 + 2]);
    }
    for (let j = 0; j < ring; j++) {
      const x = outline[j * 4], y = outline[j * 4 + 1], gx = outline[j * 4 + 2], gy = outline[j * 4 + 3];
      const v = (r * ring + j) * 3;
      for (let k = 0; k < 3; k++) {
        const nk = T[N0 + i * 3 + k] * flip;
        const bk = T[B0 + i * 3 + k] * flip;
        P[v + k] = pts[i * 3 + k] + nk * x + bk * y;
        Nn[v + k] = nk * gx + bk * gy;
      }
      UV[(r * ring + j) * 2] = u / uScale;
      UV[(r * ring + j) * 2 + 1] = j / radial;
    }
  }

  if (!closed && (opts.caps ?? true)) {
    const base = rings * ring;
    for (let c = 0; c < 2; c++) {
      const i = c === 0 ? 0 : n - 1;
      const sign = c === 0 ? -1 : 1;
      const centre = base + c * (radial + 2);
      const src = c === 0 ? 0 : (rings - 1) * ring;
      for (let j = -1; j < radial + 1; j++) {
        const v = (centre + 1 + j) * 3;
        const from = j < 0 ? -1 : src + j;
        for (let k = 0; k < 3; k++) {
          P[v + k] = from < 0 ? pts[i * 3 + k] : P[from * 3 + k];
          Nn[v + k] = sign * T[i * 3 + k];
        }
        UV[(centre + 1 + j) * 2] = 0;
        UV[(centre + 1 + j) * 2 + 1] = 0;
      }
    }
  }
}

/** One-shot tube from a list of points. */
export function buildTube(points: readonly Vec3[], opts: TubeOptions): TubeArrays {
  const n = points.length;
  const flat = new Float64Array(n * 3);
  points.forEach((p, i) => flat.set(p, i * 3));
  const out = createTubeArrays(n, opts);
  writeTube(flat, n, opts, out);
  return out;
}

/** Catmull-Rom resample of control points into `count` points (uniform parameterisation). */
export function catmullRom(ctrl: readonly Vec3[], count: number, closed = false): Vec3[] {
  const m = ctrl.length;
  const segs = closed ? m : m - 1;
  const out: Vec3[] = [];
  const at = (i: number) => (closed ? ctrl[((i % m) + m) % m] : ctrl[Math.max(0, Math.min(m - 1, i))]);
  const total = closed ? count : count - 1;
  for (let s = 0; s < count; s++) {
    const f = (s / total) * segs;
    const i = Math.min(Math.floor(f), segs - 1);
    const t = f - i;
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const t2 = t * t, t3 = t2 * t;
    const c = (k: number) =>
      0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
    out.push([c(0), c(1), c(2)]);
  }
  return out;
}

/** Arc length of a polyline. */
export function polylineLength(points: readonly Vec3[], closed = false): number {
  let l = 0;
  for (let i = 1; i < points.length; i++) l += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1], points[i][2] - points[i - 1][2]);
  if (closed && points.length > 1) {
    const a = points[points.length - 1], b = points[0];
    l += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }
  return l;
}
