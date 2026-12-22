/**
 * The close-up face (face.ts) turned into drawable chunks: a wash mesh whose
 * columns follow the cracks, so every crack has two real walls, and the pen
 * strokes on it (joints, hatching, crack edges, ledge lips, ice flutes).
 * Chunks are horizontal slices of the wall, built one at a time so the work
 * can be spread over idle frames. Pure and deterministic.
 */

import { type Vec3, clamp01, lerp, lerp3, normalize3, smoothstep } from "./math";
import type { Surface } from "./mountain";
import { hash01 } from "./noise";
import { type Block, CRACK_COUNT, FACE_HALF_WIDTH, FACE_V, type Face, type HornFeature, fromLattice, lobeLip } from "./face";
import { type StrokeArrays, StrokeBuilder } from "./strokes";

/** Height of one chunk, metres. */
export const CHUNK_HEIGHT = 2.5;
export const CHUNK_COUNT = Math.ceil((FACE_V.to - FACE_V.from) / CHUNK_HEIGHT);

export interface FaceDetail {
  /** Mesh spacing up the wall, metres. */
  step: number;
  /** Spacing of hatching lines, metres. */
  hatch: number;
}

export interface FaceChunk {
  surface: Surface;
  strokes: StrokeArrays;
}

const SEED = 4242;
/** Strokes stop this far from the centre line; beyond it is never in view
 *  close enough to need them. */
const INK_HALF_WIDTH = 4.3;

/* ---------- mesh ---------- */

/** Cracks narrower than this are only a line. */
const MIN_OPEN = 0.004;

interface Column {
  u: number;
  /** Set for columns inside a crack. The first one is just under the lip,
   *  so the dark starts right at the edge, not part-way down the wall. */
  inside?: "lip" | "wall";
}

/** Every mesh column at height v. Between cracks columns are even; each
 *  crack edge gets its own columns, so cracks have two real walls. */
function columnsAt(face: Face, v: number, step: number): Column[] {
  const near = Math.max(3, Math.round(0.14 / step));
  const between = Math.max(6, Math.round(0.66 / step));
  const outer = Math.round(1.6 / step);
  const out: Column[] = [];
  const fill = (a: number, b: number, n: number, bend = 1) => {
    for (let i = 0; i < n; i++) out.push({ u: lerp(a, b, Math.pow(i / n, bend)) });
  };
  let prev = -FACE_HALF_WIDTH;
  for (let k = 0; k < CRACK_COUNT; k++) {
    const c = face.crackAt(k, v);
    const open = c.width > MIN_OPEN;
    const h = Math.max(c.width / 2, 0.0015);
    const m = h + 0.14;
    fill(prev, c.u - m, k === 0 ? outer : between, k === 0 ? 0.6 : 1);
    fill(c.u - m, c.u - h - 0.001, near);
    out.push(
      { u: c.u - h - 0.001 },
      { u: c.u - h, inside: open ? "lip" : undefined },
      { u: c.u - h + 0.001, inside: open ? "wall" : undefined },
      { u: c.u, inside: open ? "wall" : undefined },
      { u: c.u + h - 0.001, inside: open ? "wall" : undefined },
      { u: c.u + h, inside: open ? "lip" : undefined },
    );
    fill(c.u + h + 0.001, c.u + m, near);
    prev = c.u + m;
  }
  fill(prev, FACE_HALF_WIDTH, outer, 1.7);
  out.push({ u: FACE_HALF_WIDTH });
  return out;
}

/** A tapering, slightly crooked spike of rock standing off the wall. */
function addHorn(h: HornFeature, out: { position: number[]; normal: number[]; cover: number[]; index: number[] }): void {
  const RINGS = 6;
  const SIDES = 9;
  const base = out.position.length / 3;
  const root: Vec3 = [h.position[0], h.position[1] - 0.05, h.position[2] - 0.08];
  for (let r = 0; r <= RINGS; r++) {
    const t = r / RINGS;
    // Bends outwards first, then up.
    const c: Vec3 = [
      lerp(root[0], h.tip[0], t),
      lerp(root[1], h.tip[1], Math.pow(t, 1.5)),
      lerp(root[2], h.tip[2], Math.pow(t, 0.7)),
    ];
    const rad = h.radius * (1.25 - 1.05 * Math.pow(t, 1.2));
    for (let s = 0; s < SIDES; s++) {
      const a = (s / SIDES) * Math.PI * 2;
      const lump = 0.82 + 0.36 * hash01(s, 0, SEED + Math.round(h.position[1] * 100)) + 0.12 * (hash01(s, r, SEED) - 0.5);
      const n: Vec3 = normalize3([Math.cos(a), 0.35 * t - Math.sin(a) * 0.6, Math.sin(a) * 0.8]);
      out.position.push(c[0] + Math.cos(a) * rad * lump, c[1] - Math.sin(a) * 0.6 * rad * lump, c[2] + Math.sin(a) * rad * 0.8 * lump);
      out.normal.push(...n);
      out.cover.push(-1, 0, 0);
      if (r < RINGS) {
        const [p, q] = [base + r * SIDES + s, base + r * SIDES + ((s + 1) % SIDES)];
        out.index.push(p, p + SIDES, q, q, p + SIDES, q + SIDES);
      }
    }
  }
}

function buildMesh(face: Face, from: number, to: number, detail: FaceDetail) {
  const rows = Math.round((to - from) / detail.step);
  const dv = (to - from) / rows;
  // One extra row each side so normals match across chunks.
  const all: Vec3[][] = [];
  const columns: Column[][] = [];
  for (let r = -1; r <= rows + 1; r++) {
    const v = from + r * dv;
    const cols = columnsAt(face, v, detail.step);
    columns.push(cols);
    all.push(cols.map(({ u, inside }) => [u, v, inside === "lip" ? face.hullHeightAt(u, v) - 0.008 : face.heightAt(u, v)] as Vec3));
  }
  const nu = all[0].length;
  const out = { position: [] as number[], normal: [] as number[], cover: [] as number[], index: [] as number[] };
  for (let r = 0; r <= rows; r++) {
    const row = all[r + 1];
    const v = from + r * dv;
    for (let c = 0; c < nu; c++) {
      const p = row[c];
      const [l, rr] = [row[Math.max(0, c - 1)], row[Math.min(nu - 1, c + 1)]];
      const [d, u] = [all[r][c], all[r + 2][c]];
      const [ax, ay, az] = [rr[0] - l[0], rr[1] - l[1], rr[2] - l[2]];
      const [bx, by, bz] = [u[0] - d[0], u[1] - d[1], u[2] - d[2]];
      const n = normalize3([ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]);
      out.position.push(...p);
      out.normal.push(...n);
      out.cover.push(face.snowAt(p[0], v), smoothstep(0.02, 0.2, face.iceThicknessAt(p[0], v)), columns[r + 1][c].inside ? 1 : 0);
      if (r < rows && c < nu - 1) {
        const i = r * nu + c;
        out.index.push(i, i + 1, i + nu, i + nu, i + 1, i + nu + 1);
      }
    }
  }
  for (const h of face.horns) if (h.position[1] >= from && h.position[1] < to) addHorn(h, out);
  return out;
}

/* ---------- ink ---------- */

interface Edge {
  a: [number, number];
  b: [number, number];
  other: Block;
}

/** The block's outline in face coordinates: its lattice cell clipped by the
 *  bisector to every neighbour. Convex, counter-clockwise. */
export function blockOutline(face: Face, q: Block): Edge[] {
  type P = { p: [number, number]; other: Block | null };
  let poly: P[] = [
    [-2, -2],
    [2, -2],
    [2, 2],
    [-2, 2],
  ].map(([x, y]) => ({ p: [q.a + x, q.b + y] as [number, number], other: null }));
  for (let j = q.j - 2; j <= q.j + 2; j++) {
    for (let i = q.i - 2; i <= q.i + 2; i++) {
      if (i === q.i && j === q.j) continue;
      const o = face.block(i, j);
      const [nx, ny] = [o.a - q.a, o.b - q.b];
      const limit = (o.a * o.a + o.b * o.b - q.a * q.a - q.b * q.b) / 2;
      const side = ([x, y]: [number, number]) => nx * x + ny * y - limit;
      const next: P[] = [];
      poly.forEach((cur, k) => {
        const nxt = poly[(k + 1) % poly.length];
        const [s0, s1] = [side(cur.p), side(nxt.p)];
        const cut = (): [number, number] => {
          const t = s0 / (s0 - s1);
          return [lerp(cur.p[0], nxt.p[0], t), lerp(cur.p[1], nxt.p[1], t)];
        };
        if (s0 <= 0) {
          next.push(cur);
          if (s1 > 0) next.push({ p: cut(), other: o });
        } else if (s1 <= 0) next.push({ p: cut(), other: cur.other });
      });
      poly = next;
    }
  }
  return poly
    .map((e, k) => ({ a: fromLattice(...e.p), b: fromLattice(...poly[(k + 1) % poly.length].p), other: e.other! }))
    .filter((e) => e.other);
}

function inCrack(face: Face, u: number, v: number): boolean {
  for (let k = 0; k < CRACK_COUNT; k++) {
    const c = face.crackAt(k, v);
    if (Math.abs(u - c.u) < c.width / 2) return true;
  }
  return false;
}

/** Draws a line on the wall between two (u, v) points, lifting the pen over
 *  snow, ice, blank rock and cracks. */
function wallLine(
  b: StrokeBuilder,
  face: Face,
  from: [number, number],
  to: [number, number],
  normal: Vec3,
  style: { width: number; rank?: number; alpha?: number; wobble?: number; crest?: boolean },
  id: number,
): void {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const n = Math.max(2, Math.ceil(len / 0.05));
  const [du, dv] = [(to[0] - from[0]) / len, (to[1] - from[1]) / len];
  let run: Vec3[] = [];
  const flush = () => {
    if (run.length >= 2) b.add(run, normal, style);
    run = [];
  };
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const off = (hash01(id, i, SEED) - 0.5) * (style.wobble ?? 0.006);
    const u = lerp(from[0], to[0], t) - dv * off;
    const v = lerp(from[1], to[1], t) + du * off;
    const bare = Math.abs(u) < INK_HALF_WIDTH && face.snowAt(u, v) < -0.03 && face.blankAt(u, v) < 0.5 && face.iceThicknessAt(u, v) < 0.07 && !inCrack(face, u, v);
    if (!bare) {
      flush();
      continue;
    }
    const p = face.pointAt(u, v, 0.002);
    // Along a step, stay on its upper edge instead of flickering between
    // the two sides.
    if (style.crest) {
      for (const side of [-0.016, 0.016]) p[2] = Math.max(p[2], face.hullHeightAt(u - dv * side, v + du * side) + 0.002);
    }
    run.push(p);
  }
  flush();
}

function addJoints(b: StrokeBuilder, face: Face, blocks: Block[]): void {
  for (const q of blocks) {
    for (const e of blockOutline(face, q)) {
      // Each joint once.
      if (e.other.j < q.j || (e.other.j === q.j && e.other.i < q.i)) continue;
      const id = (q.i + 64) * 7919 + (q.j + 64) * 104729 + e.other.i * 31 + e.other.j * 17;
      const mid: [number, number] = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];
      const h = (x: Block) => x.offset + x.tiltU * (mid[0] - x.u0) + x.tiltV * (mid[1] - x.v0);
      const step = Math.abs(h(q) - h(e.other));
      const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
      if (len < 0.05) continue;
      // Some tight joints are left out, so blocks read as larger masses.
      if (step < 0.04 && hash01(id, 7, SEED) < 0.4) continue;
      // A confident line that runs slightly past the corner.
      const over = (0.015 + 0.04 * hash01(id, 1, SEED)) / len;
      const a: [number, number] = [lerp(e.a[0], e.b[0], -over), lerp(e.a[1], e.b[1], -over)];
      const z: [number, number] = [lerp(e.a[0], e.b[0], 1 + over), lerp(e.a[1], e.b[1], 1 + over)];
      wallLine(b, face, a, z, [0, 0, 1], { width: 0.0034 + 0.058 * Math.min(step, 0.15), alpha: 0.95, wobble: 0.009, crest: true }, id);
      // The proud side throws a shadow: a second, broken line beside it.
      if (step > 0.05) {
        const s = h(q) > h(e.other) ? 1 : -1;
        const nx = (-(e.b[1] - e.a[1]) / len) * -s * 0.012;
        const ny = ((e.b[0] - e.a[0]) / len) * -s * 0.012;
        const [t0, t1] = [0.1 + 0.3 * hash01(id, 2, SEED), 0.6 + 0.35 * hash01(id, 3, SEED)];
        wallLine(
          b,
          face,
          [lerp(a[0], z[0], t0) + nx, lerp(a[1], z[1], t0) + ny],
          [lerp(a[0], z[0], t1) + nx, lerp(a[1], z[1], t1) + ny],
          [0, 0, 1],
          { width: 0.004, alpha: 0.8, crest: true },
          id + 5,
        );
      }
    }
  }
}

/** Hairline fractures that cross part of a block. */
function addFractures(b: StrokeBuilder, face: Face, q: Block): void {
  const edges = blockOutline(face, q);
  const id = (q.i + 64) * 389 + (q.j + 64) * 5051;
  const n = Math.floor(3 * hash01(id, 1, SEED));
  for (let k = 0; k < n && edges.length > 2; k++) {
    const e = edges[Math.floor(edges.length * hash01(id, 2 + k, SEED))];
    const t = 0.2 + 0.6 * hash01(id, 12 + k, SEED);
    const a: [number, number] = [lerp(e.a[0], e.b[0], t), lerp(e.a[1], e.b[1], t)];
    const reach = 0.35 + 0.6 * hash01(id, 22 + k, SEED);
    const aim: [number, number] = [q.u0 + 0.12 * (hash01(id, 32 + k, SEED) - 0.5), q.v0 + 0.16 * (hash01(id, 42 + k, SEED) - 0.5)];
    const m: [number, number] = [lerp(a[0], aim[0], reach), lerp(a[1], aim[1], reach)];
    wallLine(b, face, a, m, [0, 0, 1], { width: 0.0065, alpha: 0.9, wobble: 0.02 }, id + k);
    if (hash01(id, 52 + k, SEED) > 0.5) {
      wallLine(b, face, m, [m[0] + 0.1 * (hash01(id, 62 + k, SEED) - 0.5), m[1] - 0.06 - 0.1 * hash01(id, 72 + k, SEED)], [0, 0, 1], { width: 0.005, alpha: 0.85, wobble: 0.015 }, id + k + 9);
    }
  }
}

/** Parallel hatching on one block, clipped to its outline. Which lines show
 *  depends on how far the block is turned from the light. */
function addBlockHatching(b: StrokeBuilder, face: Face, q: Block, spacing: number): void {
  const edges = blockOutline(face, q);
  if (edges.length < 3) return;
  const id = (q.i + 64) * 613 + (q.j + 64) * 9241;
  const turn = hash01(id, 1, SEED) - 0.5;
  // Lines run down the block, leaning the way it faces.
  const angle = (q.tiltU > 0 ? 1 : -1) * (0.95 + turn * 0.5);
  const [cu, cv] = [Math.cos(angle), Math.sin(angle)];
  const [nu, nv] = [-cv, cu];
  const across = edges.map((e) => e.a[0] * nu + e.a[1] * nv);
  const [lo, hi] = [Math.min(...across), Math.max(...across)];
  const normal = normalize3([-q.tiltU * 1.15, -q.tiltV * 1.15, 1]);
  let k = 0;
  for (let c = lo + spacing * 0.7; c < hi - spacing * 0.3; c += spacing * (0.75 + 0.5 * hash01(id, k, SEED + 3)), k++) {
    const ts: number[] = [];
    for (const e of edges) {
      const [s0, s1] = [e.a[0] * nu + e.a[1] * nv - c, e.b[0] * nu + e.b[1] * nv - c];
      if (s0 < 0 === s1 < 0) continue;
      const t = s0 / (s0 - s1);
      ts.push(lerp(e.a[0], e.b[0], t) * cu + lerp(e.a[1], e.b[1], t) * cv);
    }
    if (ts.length < 2) continue;
    const [t0, t1] = [Math.min(...ts) + 0.018, Math.max(...ts) - 0.018];
    const len = t1 - t0;
    if (len < 0.05) continue;
    const r = hash01(id, k, SEED + 4);
    // Start at one side of the block and stop short of the other.
    const reach = 0.35 + 0.6 * hash01(id, k, SEED + 5);
    const top = hash01(id, 2, SEED) > 0.4;
    const [s, e] = top ? [t1 - len * reach, t1] : [t0, t0 + len * reach];
    const at = (t: number): [number, number] => [nu * c + cu * t, nv * c + cv * t];
    wallLine(b, face, at(e), at(s), normal, { width: 0.0032 + 0.0022 * r, rank: 0.12 + 0.8 * r, alpha: 0.85, wobble: 0.005 }, id + k * 7);
  }
}

function addCracks(b: StrokeBuilder, face: Face, from: number, to: number): void {
  for (let k = 0; k < CRACK_COUNT; k++) {
    for (const side of [-1, 1]) {
      let run: Vec3[] = [];
      let widths: number[] = [];
      const flush = () => {
        if (run.length >= 2) b.add(run, [0, 0, 1], { width: widths });
        run = [];
        widths = [];
      };
      for (let v = from; v <= to + 0.051; v += 0.05) {
        const c = face.crackAt(k, v);
        if (c.width < 0.003 || face.snowAt(c.u, v) > 0.02) {
          flush();
          continue;
        }
        const u = c.u + side * (c.width / 2 + 0.002);
        run.push(face.pointAt(u, v, 0.003));
        const press = 0.75 + 0.5 * hash01(k, Math.round(v * 6), SEED + side);
        widths.push((side < 0 ? 0.011 : 0.0075) * press * smoothstep(0.003, 0.014, c.width));
      }
      flush();
    }
    // Short ticks off the crack: broken, weathered edges.
    for (let v = from; v < to; v += 0.09) {
      const id = Math.round(v * 100) + k * 5000;
      const c = face.crackAt(k, v);
      if (c.width < 0.006 || hash01(id, 1, SEED) > 0.6) continue;
      const side = hash01(id, 2, SEED) > 0.5 ? 1 : -1;
      const len = 0.03 + 0.09 * hash01(id, 3, SEED);
      const u = c.u + side * (c.width / 2 + 0.004);
      wallLine(b, face, [u, v], [u + side * len, v - len * (0.4 + hash01(id, 4, SEED))], [0, 0, 1], { width: 0.005, alpha: 0.9 }, id);
    }
  }
}

function addLedges(b: StrokeBuilder, face: Face, from: number, to: number): void {
  for (const l of face.ledges) {
    const v = l.position[1] + 0.05;
    if (v < from || v >= to) continue;
    const id = Math.round(v * 1000);
    let run: Vec3[] = [];
    const lip: Vec3[][] = [];
    for (let u = Math.max(l.from, -INK_HALF_WIDTH); u <= Math.min(l.to, INK_HALF_WIDTH); u += 0.06) {
      if (face.snowAt(u, v - 0.03) > 0.02) {
        if (run.length > 1) lip.push(run);
        run = [];
      } else run.push(face.pointAt(u, v - 0.02 + 0.012 * (hash01(Math.round(u * 50), id, SEED) - 0.5), 0.004));
    }
    if (run.length > 1) lip.push(run);
    for (const r of lip) b.add(r, [0, 0, 1], { width: 0.013 });
    // The front of the ledge, hatched down from the lip.
    for (let u = l.from; u < l.to; u += 0.035) {
      const k = Math.round(u * 100) + id;
      const r = hash01(k, 5, SEED);
      const len = 0.05 + l.depth * 0.9 * hash01(k, 6, SEED);
      wallLine(b, face, [u, v - 0.035], [u - len * 0.22, v - 0.035 - len], [0, 0, 1], { width: 0.0045, alpha: 0.9, rank: r < 0.45 ? undefined : r * 0.8 }, k);
    }
  }
}

/** Ice: the lip of every curtain, flow lines running up from it, and a few
 *  scallops on the open surface. */
function addIce(b: StrokeBuilder, face: Face, from: number, to: number): void {
  const isIce = (u: number, v: number) => face.iceThicknessAt(u, v) > 0.09 && face.snowAt(u, v) < 0 && Math.abs(u) < INK_HALF_WIDTH;
  for (const l of face.lobesBetween(from, to)) {
    if (!isIce(l.u, l.v)) continue;
    const id = (l.i + 64) * 977 + (l.j + 64) * 7703;
    const mine = (u: number, v: number) => {
      const q = face.lobeAt(u, v);
      return q !== null && q.i === l.i && q.j === l.j && isIce(u, v);
    };
    // The rounded lip, where no other curtain hangs over it.
    let run: Vec3[] = [];
    let widths: number[] = [];
    const flush = () => {
      if (run.length > 2) b.add(run, [0, 0, 1], { width: widths, alpha: 0.95 });
      run = [];
      widths = [];
    };
    for (let k = -11; k <= 11; k++) {
      const x = k / 11.5;
      const u = l.u + x * l.half;
      const v = lobeLip(l, x) + 0.012;
      if (!mine(u, v)) {
        flush();
        continue;
      }
      run.push(face.pointAt(u, v, 0.004));
      widths.push((0.0035 + 0.075 * l.proud) * (1 - 0.75 * x * x) * (0.8 + 0.4 * hash01(id, k + 20, SEED)));
    }
    flush();
    // Flow lines up from the lip, closer together towards the sides where
    // the curtain turns away.
    const lines = 7;
    for (let k = 0; k < lines; k++) {
      const s = (k + 0.5 + 0.5 * (hash01(id, k, SEED) - 0.5)) / lines;
      const x = Math.sin((s - 0.5) * Math.PI) * 0.93;
      const edge = Math.abs(x);
      const len = l.height * (0.12 + 0.5 * hash01(id, k + 40, SEED) * (0.5 + edge));
      const v0 = lobeLip(l, x) + 0.02 + 0.05 * hash01(id, k + 50, SEED);
      const pts: Vec3[] = [];
      for (let q = 0; q <= 6; q++) {
        const v = v0 + (len * q) / 6;
        const u = l.u + x * l.half * (1 - 0.12 * (q / 6)) + 0.006 * (hash01(id + k, q, SEED) - 0.5);
        if (!mine(u, v)) break;
        pts.push(face.pointAt(u, v, 0.003));
      }
      if (pts.length < 3) continue;
      const n = normalize3([x * 0.9, -0.15, 1]);
      b.add(pts.reverse(), n, { width: 0.0045 + 0.003 * edge, rank: 0.1 + 0.75 * hash01(id, k + 60, SEED) - 0.25 * edge, alpha: 0.85 });
    }
  }
  // Dinner-plates and pocks: short arcs on the open ice.
  for (let k = 0; k < (to - from) * 9; k++) {
    const id = Math.round(from * 10) * 31 + k;
    const u = -3 + 6 * hash01(id, 7, SEED);
    const v = lerp(from, to, hash01(id, 8, SEED));
    const len = 0.03 + 0.07 * hash01(id, 9, SEED);
    if (!isIce(u, v) || !isIce(u + len, v)) continue;
    const pts: Vec3[] = [-2, -1, 0, 1, 2].map((s) => face.pointAt(u + (len * s) / 2, v - 0.3 * len * (1 - (s / 2) ** 2), 0.003));
    b.add(pts, [0, 0, 1], { width: 0.0045, alpha: 0.6 });
  }
}

function drawInk(face: Face, from: number, to: number, detail: FaceDetail): StrokeArrays {
  const b = new StrokeBuilder();
  const blocks = new Map<Block, true>();
  for (let v = from; v < to; v += 0.2) for (let u = -INK_HALF_WIDTH - 0.3; u < INK_HALF_WIDTH + 0.3; u += 0.15) blocks.set(face.blockAt(u, v), true);
  // A block belongs to the chunk its site is in.
  const own = [...blocks.keys()].filter((q) => q.v0 >= from && q.v0 < to);
  for (const q of own) {
    addBlockHatching(b, face, q, detail.hatch);
    addFractures(b, face, q);
  }
  addJoints(b, face, own);
  addLedges(b, face, from, to);
  addIce(b, face, from, to);
  addCracks(b, face, from, to);
  for (const h of face.horns) {
    if (h.position[1] < from || h.position[1] >= to) continue;
    // Shading down the side of the horn away from the light.
    for (let k = 0; k < 7; k++) {
      const x = -0.6 + 0.2 * k;
      const foot: Vec3 = [h.position[0] + h.radius * x, h.position[1] - 0.02, h.position[2] + h.radius * 0.75];
      const top = lerp3(foot, h.tip, clamp01(0.35 + 0.5 * hash01(k, 1, SEED)));
      b.add([top, lerp3(top, foot, 0.5), foot], [x, 0, 1], { width: 0.0045, alpha: 0.9 });
    }
  }
  return b.build();
}

export function buildFaceChunk(face: Face, chunk: number, detail: FaceDetail): FaceChunk {
  const from = FACE_V.from + chunk * CHUNK_HEIGHT;
  const to = from + CHUNK_HEIGHT;
  const mesh = buildMesh(face, from, to, detail);
  return {
    surface: {
      position: Float32Array.from(mesh.position),
      normal: Float32Array.from(mesh.normal),
      cover: Float32Array.from(mesh.cover),
      index: Uint32Array.from(mesh.index),
    },
    strokes: drawInk(face, from, to, detail),
  };
}
