/**
 * The close-up face (face.ts) turned into drawable chunks: a wash mesh whose
 * columns follow the cracks, so every crack has two real walls, and the pen
 * strokes on it (joints, hatching, crack edges, ledge lips, ice flutes).
 * Chunks are horizontal slices of the wall, built one at a time so the work
 * can be spread over idle frames. Pure and deterministic.
 */

import { type Vec3, clamp, clamp01, lerp, lerp3, normalize3, smoothstep } from "./math";
import type { Surface } from "./mountain";
import { type MeshLists, addSolid, emptyMesh, middleOf, toSurface } from "./solids";
import { hash01, makeNoise2D } from "./noise";
import type { HornForm } from "./horn";
import { type IceCurtain, icicleRadius } from "./ice";
import { type Block, ARETE_U, CRACK_COUNT, FACE_HALF_WIDTH, FACE_V, TOP_OUT, WALL_BREAK, type Face, fromLattice } from "./face";
import { CRACK_PLACEMENTS, ICE_PATCHES } from "./mixedLine";
import { type StrokeArrays, StrokeBuilder } from "./strokes";

/** Height of one chunk, metres. */
export const CHUNK_HEIGHT = 2.5;
export const CHUNK_COUNT = Math.ceil((FACE_V.to - FACE_V.from) / CHUNK_HEIGHT);

export interface FaceDetail {
  /** Mesh spacing up the wall, metres. */
  step: number;
  /** Spacing of hatching lines, metres. */
  hatch: number;
  /** Grain of the rock and ice, for an eye within arm's reach: strokes per
   *  square metre around the line of the climb. */
  grain: number;
}

export interface FaceChunk {
  surface: Surface;
  strokes: StrokeArrays;
}

const SEED = 4242;
/** Slow variation along a stroke, about -1..1. */
const wave = makeNoise2D(SEED);
/** Strokes stop this far from the centre line; beyond it is never in view
 *  close enough to need them. */
const INK_HALF_WIDTH = 4.3;
/** Its joints and hatching go on, thinner, as far as the wall is seen. */
const RIBS_HALF_WIDTH = 9;

/* ---------- mesh ---------- */

/** Cracks narrower than this are only a line. */
const MIN_OPEN = 0.004;

/** How icy the wall looks: thin ice has an edge, thick ice is solid. */
const iceCover = (thickness: number) => 0.55 * smoothstep(0.035, 0.06, thickness) + 0.45 * smoothstep(0.06, 0.2, thickness);

interface Column {
  u: number;
  /** Set for columns inside a crack. The first one is just under the lip,
   *  so the shade starts right at the edge, not part-way down the wall. */
  inside?: "lip" | "wall";
  /** How dark it is there: darkest in the middle, away from the edges. */
  dark?: number;
}

/** Every mesh column at height v. Between cracks columns are even; each
 *  crack edge gets its own columns, so cracks have two real walls. */
function columnsAt(face: Face, v: number, step: number): Column[] {
  const near = Math.max(3, Math.round(0.14 / step));
  const between = Math.max(6, Math.round(0.66 / step));
  const outer = Math.round(2.9 / step);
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
    // Where the back of the crack starts: straight in, or down a flare.
    const back = Math.max(0.001, Math.min(c.flare / 2, h - 0.0005));
    fill(prev, c.u - m, k === 0 ? outer : between, k === 0 ? 0.5 : 1);
    fill(c.u - m, c.u - h - 0.001, near);
    out.push(
      { u: c.u - h - 0.001 },
      { u: c.u - h, inside: open ? "lip" : undefined, dark: 0.8 },
      { u: c.u - h + back, inside: open ? "wall" : undefined, dark: 0.97 },
      { u: c.u, inside: open ? "wall" : undefined, dark: 1 },
      { u: c.u + h - back, inside: open ? "wall" : undefined, dark: 0.8 },
      { u: c.u + h, inside: open ? "lip" : undefined, dark: 0.45 },
    );
    fill(c.u + h + 0.001, c.u + m, near);
    prev = c.u + m;
  }
  fill(prev, FACE_HALF_WIDTH, outer, 2);
  out.push({ u: FACE_HALF_WIDTH });
  return out;
}

const HORN_RINGS = [0, 0.12, 0.22, 0.32, 0.42, 0.55, 0.7, 0.84, 0.94, 1];

/** A horn as a faceted solid, plus the dark gap that shows beside it. */
function addHorn(face: Face, form: HornForm, out: MeshLists): void {
  const rings = HORN_RINGS.map((t) => form.ring(t));
  addSolid(rings, form.tip, out);
  const mid = middleOf;

  // The gap: dark on the wall just past the horn's edge, from the
  // notch up, wider on the side away from the light. The horn is nearer the
  // eye than the wall and hides part of it, a deep one more.
  const depth = Math.max(...rings[4].map((p) => p[2])) - Math.min(...rings[4].map((p) => p[2]));
  const shade = Math.min(0.06, form.gap + 0.05 * depth);
  for (const [side, reach] of [[-1, 0.5], [1, 1]] as const) {
    const start = out.position.length / 3;
    const LEVELS = 12;
    for (let k = 0; k <= LEVELS; k++) {
      const t = lerp(form.slingAt - 0.05, 0.97, k / LEVELS);
      const ring = form.ring(t);
      const edge = side < 0 ? Math.min(...ring.map((p) => p[0])) : Math.max(...ring.map((p) => p[0]));
      const [middle, height] = mid(ring);
      const v = height - 0.25 * form.gap;
      // Comes up out of nothing at the bottom, and starts well behind the
      // horn: from the side one looks in there.
      const deep = smoothstep(0, 0.3, k / LEVELS);
      const open = reach * shade * smoothstep(0, 0.25, k / LEVELS) * (1 - 0.6 * smoothstep(0.7, 1, k / LEVELS));
      for (const [u, dark] of [[middle, 0.62 * deep], [edge + side * open * 0.5, 0.42 * deep], [edge + side * open, 0]]) {
        const w = Math.max(face.hullHeightAt(u, v), face.hullHeightAt(u, v + 0.02), face.hullHeightAt(u, v - 0.02));
        out.position.push(u, v, w + 0.01);
        out.normal.push(0, 0, 1);
        out.cover.push(-1, 0, dark);
      }
      if (k === LEVELS) break;
      for (const c of [0, 1]) {
        const i = start + k * 3 + c;
        if (side > 0) out.index.push(i, i + 1, i + 4, i, i + 4, i + 3);
        else out.index.push(i, i + 4, i + 1, i, i + 3, i + 4);
      }
    }
  }
}

/** Icicles under a curtain edge: thin cones hanging clear of the ice. */
function addIcicles(face: Face, c: IceCurtain, out: MeshLists): void {
  const SIDES = 6;
  const STEPS = 5;
  for (const icicle of c.icicles) {
    const e = face.ice.edgeAt(c, icicle.u);
    if (e.strength < 0.3 || face.iceThicknessAt(icicle.u, e.v) < 0.1) continue;
    const w = face.hullHeightAt(icicle.u, e.v + 0.04) - icicle.radius * 0.8;
    const base = out.position.length / 3;
    for (let r = 0; r <= STEPS; r++) {
      const rad = icicleRadius(icicle, r / STEPS);
      for (let s = 0; s < SIDES; s++) {
        const a = (s / SIDES) * Math.PI * 2;
        out.position.push(icicle.u + Math.cos(a) * rad, e.v + 0.04 - ((icicle.length + 0.04) * r) / STEPS, w - Math.sin(a) * rad);
        out.normal.push(...normalize3([Math.cos(a), -0.1, -Math.sin(a)]));
        out.cover.push(-1, 1, 0);
        if (r === STEPS) continue;
        // Rings go down here, so the winding is the reverse of a horn's.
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
  const out = emptyMesh();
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
      out.cover.push(face.snowAt(p[0], v), iceCover(face.iceThicknessAt(p[0], v)), columns[r + 1][c].inside ? columns[r + 1][c].dark! : 0);
      if (r < rows && c < nu - 1) {
        const i = r * nu + c;
        out.index.push(i, i + 1, i + nu, i + nu, i + 1, i + nu + 1);
      }
    }
  }
  face.horns.forEach((h, i) => {
    if (h.sling.v >= from && h.sling.v < to) addHorn(face, face.hornForms[i], out);
  });
  for (const c of face.ice.curtainsBetween(from, to)) addIcicles(face, c, out);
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
  style: { width: number; rank?: number; alpha?: number; wobble?: number; crest?: boolean; feature?: boolean },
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
    const bare = Math.abs(u) < RIBS_HALF_WIDTH && face.snowAt(u, v) < -0.03 && face.blankAt(u, v) < 0.5 && face.iceThicknessAt(u, v) < 0.07 && !inCrack(face, u, v);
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
      const away = smoothstep(ARETE_U, RIBS_HALF_WIDTH, Math.abs(mid[0]));
      if ((step < 0.04 && hash01(id, 7, SEED) < 0.4) || hash01(id, 8, SEED) < 0.75 * away) continue;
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

/** Long strokes down the ribs to either side, as on the mountain round it. */
function addFallLines(b: StrokeBuilder, face: Face, from: number, to: number): void {
  for (let i = 0; i < 130 * (to - from) / 2.5; i++) {
    const h = (k: number) => hash01(i + Math.round(from * 100) * 3, k, SEED + 77);
    const u = (h(1) > 0.5 ? 1 : -1) * lerp(ARETE_U + 0.4, RIBS_HALF_WIDTH, h(2));
    const v = lerp(from, to, h(3));
    const long = 0.5 + 1.7 * h(4) ** 1.5;
    const lean = 0.3 * (h(5) - 0.35);
    wallLine(b, face, [u, v], [u + lean * long, v - long], [Math.sign(u) * 0.5, 0, 0.8], { width: 0.014 + 0.022 * h(6) ** 2, rank: 1.1 * h(7) - 0.25, alpha: 0.9, wobble: 0.03 }, i);
  }
}

/** Hairline fractures that cross part of a block. */
function addFractures(b: StrokeBuilder, face: Face, q: Block): void {
  const edges = blockOutline(face, q);
  const id = (q.i + 64) * 389 + (q.j + 64) * 5051;
  const span = (k: 0 | 1) => Math.max(...edges.map((e) => e.a[k])) - Math.min(...edges.map((e) => e.a[k]));
  // A big face is split more.
  const n = Math.floor(3 * hash01(id, 1, SEED) + (edges.length > 2 ? 5 * Math.min(1, span(0) * span(1)) : 0));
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
      // Closer steps where the shape of the crack matters.
      const nearPlacement = (v: number) => CRACK_PLACEMENTS.some((p) => p.track === k && Math.abs(p.v - v) < 0.3);
      for (let v = from; v <= to + 0.051; v += nearPlacement(v) ? 0.02 : 0.05) {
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

/** Patches of ice that take a pick: a ragged edge and a few lines where the
 *  water ran. */
function addPatches(b: StrokeBuilder, face: Face, from: number, to: number): void {
  ICE_PATCHES.forEach((p, i) => {
    if (p.v < from || p.v >= to) return;
    const isIce = (u: number, v: number) => face.iceThicknessAt(u, v) > 0.045 && face.snowAt(u, v) < 0;
    const edge: Vec3[] = [];
    for (let k = 0; k <= 48; k++) {
      const a = (2 * Math.PI * k) / 48;
      let r = 0;
      while (r < 1.5 && isIce(p.u + Math.cos(a) * p.halfWidth * r, p.v + Math.sin(a) * p.halfHeight * r)) r += 0.03;
      edge.push(face.pointAt(p.u + Math.cos(a) * p.halfWidth * r, p.v + Math.sin(a) * p.halfHeight * r, 0.004));
    }
    b.add(edge, [0, 0, 1], { width: edge.map((_, k) => 0.0075 * smoothstep(0.1, 0.55, 0.5 + 0.5 * wave(k * 0.23, i * 3.7))), alpha: 0.95 });
    for (let k = 0; k < 9; k++) {
      const u = p.u + p.halfWidth * (-0.75 + (1.5 * k) / 8 + 0.12 * (hash01(i, k, SEED) - 0.5));
      const top = p.v + p.halfHeight * (0.75 - 0.8 * hash01(i, k + 10, SEED));
      const run: Vec3[] = [];
      for (let v = top; v > top - p.halfHeight * (0.5 + 0.7 * hash01(i, k + 20, SEED)) && isIce(u, v); v -= 0.03) run.push(face.pointAt(u + 0.008 * wave(v * 3, k), v, 0.004));
      if (run.length > 2) b.add(run, [0, 0, 1], { width: 0.004 + 0.003 * hash01(i, k + 30, SEED), alpha: 0.85 });
    }
  });
}

/** Edges for a pick or a hand, and the dimples for tricam points. */
function addEdges(b: StrokeBuilder, face: Face, from: number, to: number): void {
  face.edges.forEach((e, i) => {
    const [u0, v0] = e.position;
    if (v0 < from || v0 >= to) return;
    const slope = e.direction[1] / e.direction[0];
    const at = (t: number, down = 0): [number, number] => [u0 + t * e.length, v0 + slope * t * e.length - down];
    const lip = Array.from({ length: 7 }, (_, k): Vec3 => face.pointAt(...at(k / 6 - 0.5, 0.003 * hash01(i, k, SEED)), 0.003));
    b.add(lip, [0, 0, 1], { width: lip.map((_, k) => 0.0125 * (0.55 + 0.45 * Math.sin((Math.PI * (k + 0.5)) / 7))) });
    // The shadow under it.
    const n = Math.round(e.length / 0.016);
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n - 0.5;
      const len = (0.35 + 0.65 * hash01(i, k + 20, SEED)) * (0.02 + 1.1 * e.depth);
      const [u, v] = at(t, 0.008);
      wallLine(b, face, [u, v], [u - len * 0.25, v - len], [0, 0, 1], { width: 0.004, alpha: 0.9, rank: 0.6 * hash01(i, k + 40, SEED) }, i * 31 + k);
    }
  });
  for (const { pocket } of face.placements) {
    if (!pocket || pocket.position[1] < from || pocket.position[1] >= to) continue;
    const [u, v, w] = pocket.position;
    const ring = Array.from({ length: 10 }, (_, k): Vec3 => {
      const a = (2 * Math.PI * k) / 9;
      // In the plane of the crack's wall.
      const across = Math.cos(a) * pocket.radius;
      return [u + across * pocket.normal[2], v + Math.sin(a) * pocket.radius, w - across * pocket.normal[0] + 0.002];
    });
    b.add(ring, pocket.normal, { width: 0.004, alpha: 0.95 });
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

/** Ice, drawn as water made it: long flow lines down the grooves between
 *  columns, the odd overhanging edge, bubbly and shattered patches, and
 *  nothing at all on the plain ice in between. */
function addIce(b: StrokeBuilder, face: Face, from: number, to: number): void {
  const { ice } = face;
  const isIce = (u: number, v: number) => Math.abs(u) < INK_HALF_WIDTH && face.iceThicknessAt(u, v) > 0.09 && face.snowAt(u, v) < -0.02;
  if (![-3, -1.5, -0.5, 0, 0.5, 1.5, 3].some((u) => isIce(u, from) || isIce(u, (from + to) / 2) || isIce(u, to))) return;

  /** Collects a stroke, lifting the pen where `width` is 0. */
  const pen = (alpha: number) => {
    let run: Vec3[] = [];
    let widths: number[] = [];
    const lift = () => {
      if (run.length > 2) b.add(run, [0, 0, 1], { width: widths, alpha });
      run = [];
      widths = [];
    };
    const to = (u: number, v: number, width: number) => {
      if (width < 0.0008 || !isIce(u, v)) return lift();
      run.push(face.pointAt(u, v, 0.003));
      widths.push(width);
    };
    return { to, lift };
  };

  // Grooves: follow every zero of the column fields down the wall. All of it
  // depends on (u, v) only, so lines carry on across chunks.
  const DV = 0.05;
  const DU = 0.035;
  const rows = Math.round((to - from) / DV);
  for (const scale of [0, 1] as const) {
    let live: { u: number; p: ReturnType<typeof pen> }[] = [];
    for (let r = 0; r <= rows; r++) {
      const v = from + (r * (to - from)) / rows;
      const crossings: number[] = [];
      let g0 = ice.grooveAt(scale, -INK_HALF_WIDTH, v);
      for (let u = -INK_HALF_WIDTH + DU; u < INK_HALF_WIDTH; u += DU) {
        const g = ice.grooveAt(scale, u, v);
        if (g0 < 0 !== g < 0) crossings.push(u - DU * (g / (g - g0)));
        g0 = g;
      }
      const next: typeof live = [];
      for (const u of crossings) {
        const k = live.findIndex((l) => Math.abs(l.u - u) < 0.055);
        const line = k >= 0 ? live.splice(k, 1)[0] : { u, p: pen(0.92) };
        line.u = u;
        const quiet = ice.quietAt(u, v);
        // Pressure swells and dies along the line; minor grooves come and go.
        const press = 0.5 + 0.5 * wave(u * 0.8 + scale * 9, v * 0.55);
        const width =
          scale === 0
            ? 0.0125 * smoothstep(0.12, 0.8, press) * (1 - 0.75 * quiet)
            : 0.0066 * smoothstep(0.42, 0.85, press) * (1 - smoothstep(0.1, 0.55, quiet));
        line.p.to(u, v, width);
        next.push(line);
      }
      live.forEach((l) => l.p.lift());
      live = next;
    }
    live.forEach((l) => l.p.lift());
  }

  // Runnels: long hairlines between them, following the same streams.
  for (let k = -150; k <= 150; k++) {
    const s = k * 0.037 + 0.03 * (hash01(k, 1, SEED) - 0.5);
    const weight = hash01(k, 2, SEED);
    const p = pen(0.7);
    for (let r = 0; r <= rows; r += 2) {
      const v = from + (r * (to - from)) / rows;
      const u = ice.streamAt(s, v);
      const quiet = ice.quietAt(u, v);
      const on = wave(k * 3.71, v * 0.42) - 0.12 - 0.55 * quiet;
      p.to(u, v, on > 0 ? (0.003 + 0.003 * weight) * smoothstep(0, 0.2, on) : 0);
    }
    p.lift();
  }

  // Overhanging edges: one open, uneven line each, and a few strokes that
  // show the swell above it.
  for (const c of ice.curtainsBetween(from, to)) {
    const N = Math.ceil((2 * c.half) / 0.03);
    const edge = pen(0.95);
    for (let k = 0; k <= N; k++) {
      const u = c.u - c.half + (2 * c.half * k) / N;
      const e = ice.edgeAt(c, u);
      const broken = smoothstep(-0.35, 0.05, wave(u * 2.1, c.id * 0.17));
      edge.to(u, e.v + 0.008, (0.004 + 0.075 * c.drop) * e.strength * broken);
    }
    edge.lift();
    const contours = Math.round(1 + 3 * hash01(c.id, 3, SEED));
    for (let q = 0; q < contours; q++) {
      const up = c.height * (0.12 + 0.2 * q + 0.08 * hash01(c.id, 10 + q, SEED));
      const at = (hash01(c.id, 20 + q, SEED) - 0.5) * 1.1;
      const reach = 0.12 + 0.3 * hash01(c.id, 30 + q, SEED);
      const line = pen(0.6);
      for (let k = 0; k <= 10; k++) {
        const x = at + reach * (k / 5 - 1);
        const u = c.u + c.half * x;
        const e = ice.edgeAt(c, u);
        line.to(u, e.v + up - 0.05 * c.half * (k / 5 - 1) ** 2, 0.0052 * e.strength * Math.sin((Math.PI * (k + 0.5)) / 11));
      }
      line.lift();
    }
  }

  // Bubbly ice: short curls, any way up, thick on the ground where it is.
  for (let k = 0; k < (to - from) * 260; k++) {
    const id = Math.round(from * 10) * 977 + k;
    const u = INK_HALF_WIDTH * (2 * hash01(id, 7, SEED) - 1);
    const v = lerp(from, to, hash01(id, 8, SEED));
    if (ice.cauliflowerAt(u, v) < 0.15 + 0.7 * hash01(id, 9, SEED)) continue;
    const size = 0.012 + 0.05 * hash01(id, 10, SEED) ** 2;
    const turn = Math.PI * (0.1 + 0.8 * hash01(id, 11, SEED)) + (hash01(id, 12, SEED) > 0.8 ? Math.PI : 0);
    const arc = Math.PI * (0.35 + 0.5 * hash01(id, 13, SEED));
    const curl = pen(0.8);
    for (let q = 0; q <= 6; q++) {
      const a = turn + arc * (q / 6 - 0.5);
      curl.to(u + Math.cos(a) * size, v + Math.sin(a) * size * 0.8, 0.005 * Math.sin((Math.PI * (q + 0.6)) / 7.2));
    }
    curl.lift();
  }

  // Shattered spots, as if something hit it: a few crooked cracks.
  for (let k = 0; k < Math.round(to - from); k++) {
    const id = Math.round(from * 10) * 331 + k;
    if (hash01(id, 14, SEED) > 0.6) continue;
    const u = 2.6 * (2 * hash01(id, 15, SEED) - 1);
    const v = lerp(from, to, hash01(id, 16, SEED));
    const n = 3 + Math.floor(3 * hash01(id, 17, SEED));
    let a = Math.PI * 2 * hash01(id, 18, SEED);
    for (let q = 0; q < n; q++) {
      a += (Math.PI * 2 * (0.5 + hash01(id, 20 + q, SEED))) / n;
      const len = 0.05 + 0.22 * hash01(id, 30 + q, SEED) ** 2;
      const crack = pen(0.8);
      for (let m = 0; m <= 5; m++) {
        const kink = 0.3 * (hash01(id + q, 40 + m, SEED) - 0.5);
        crack.to(u + Math.cos(a + kink) * len * (m / 5 + 0.06), v + Math.sin(a + kink) * len * (m / 5 + 0.06), 0.0055 * (1 - 0.8 * (m / 5)));
      }
      crack.lift();
    }
  }
}

/** Pen work on a horn: its corners, its rim, and hatching on the side turned
 *  away from the light. */
function addHornInk(b: StrokeBuilder, form: HornForm, block: boolean, id: number): void {
  const ts = HORN_RINGS.filter((t) => t >= 0.2);
  const rings = ts.map((t) => form.ring(t));
  const n = rings[0].length;
  const out = (p: Vec3, by: number): Vec3 => [p[0], p[1], p[2] + by];
  const low = rings[1];
  for (let s = 0; s < n; s++) {
    const [p, q] = [low[s], low[(s + 1) % n]];
    const facing = normalize3([p[2] - q[2], 0, q[0] - p[0]]);
    // Corners seen from the front, not all the way down.
    const prev = low[(s + n - 1) % n];
    const before = normalize3([prev[2] - p[2], 0, p[0] - prev[0]]);
    if (facing[2] + before[2] > 0.25 && (block || hash01(id, s, SEED) > 0.35)) {
      const from = hash01(id, s + 20, SEED) > 0.5 ? 1 : 0;
      b.add(rings.slice(from).map((r) => out(r[s], 0.002)).reverse(), normalize3([facing[0] + before[0], 0, facing[2] + before[2]]), { width: block ? 0.0085 : 0.006, alpha: 0.9 });
    }
    if (facing[2] < 0.12) continue;
    // Hatching across the facet, slanting down.
    const size = Math.hypot(q[0] - p[0], q[2] - p[2]);
    const lines = Math.max(3, Math.round((rings[rings.length - 1][s][1] - low[s][1]) / 0.028));
    for (let k = 0; k < lines; k++) {
      const h = hash01(id * 7 + s, k + 40, SEED);
      const t = lerp(0.3, 0.97, (k + 0.6 * h) / lines);
      const [r0, r1] = [form.ring(t), form.ring(Math.max(0.2, t - Math.min(0.16, size * 0.9)))];
      const reach = 0.45 + 0.5 * hash01(id * 7 + s, k + 90, SEED);
      const a = out(lerp3(r0[s], r0[(s + 1) % n], 0.05), 0.002);
      const z = out(lerp3(r1[s], r1[(s + 1) % n], 0.05 + 0.9 * reach), 0.002);
      b.add([a, lerp3(a, z, 0.5), z], facing, { width: 0.0048, rank: 0.1 + 0.8 * h, alpha: 0.9 });
    }
  }
  const top = form.ring(1);
  for (let s = 0; s < n; s++) b.add([out(top[s], 0.003), out(lerp3(top[s], top[(s + 1) % n], 0.5), 0.003), out(top[(s + 1) % n], 0.003)], [0, 0.4, 1], { width: 0.0075, alpha: 0.95 });
}

/** A block this wide is climbed past, and looked down on from close by. */
const BIG_BLOCK = 0.7;
/** The rest of a big block, that shows from above: the corners and hatching of
 *  its sides, and joints and hatching across its top. */
function addBigBlockInk(b: StrokeBuilder, form: HornForm, id: number): void {
  // From where it comes out of the wall.
  const rings = HORN_RINGS.map((t) => form.ring(t));
  const top = rings[rings.length - 1], n = top.length;
  for (let s = 0; s < n; s++) {
    const [p, q] = [top[s], top[(s + 1) % n]];
    const size = Math.hypot(q[0] - p[0], q[2] - p[2]);
    const facing = normalize3([p[2] - q[2], 0, q[0] - p[0]]);
    // The front is drawn already, and nobody sees the back.
    if (facing[2] >= 0.12 || facing[2] < -0.75) continue;
    const off = (v: Vec3): Vec3 => [v[0] + 0.003 * facing[0], v[1], v[2] + 0.003 * facing[2]];
    for (const c of [s, (s + 1) % n]) b.add(rings.map((r) => off(r[c])).reverse(), facing, { width: 0.0085, alpha: 0.9 });
    const on = (i: number, t: number) => off(lerp3(rings[i][s], rings[i][(s + 1) % n], t));
    // Two joints round it, and hatching down it, some of it in any light.
    for (const i of [3, 6]) b.add([0, 0.3, 0.65, 1].map((t, m) => lerp3(on(i, t), on(i + 1, t), 0.8 * hash01(id * 11 + s, m + 9 * i, SEED))), facing, { width: 0.007, alpha: 0.9 });
    const lines = Math.max(3, Math.round(size / 0.022));
    for (let k = 0; k < lines; k++) {
      const h = hash01(id * 11 + s, k + 140, SEED);
      const t = (k + 0.2 + 0.6 * h) / lines, from = Math.floor(5 * hash01(id * 11 + s, k + 190, SEED));
      const down = [0, 1, 2, 3, 4].map((m) => on(from + m, clamp01(t + 0.04 * m)));
      b.add(down.reverse(), facing, { width: 0.0048, rank: k % 2 ? 0.1 + 0.8 * h : undefined, alpha: 0.9 });
    }
  }
  /** On the top, which is a fan of facets up to the tip. */
  const onTop = (x: number, z: number): Vec3 | null => {
    const [tx, ty, tz] = form.tip;
    for (let s = 0; s < n; s++) {
      const [p, q] = [top[s], top[(s + 1) % n]];
      const [ax, az, bx, bz] = [p[0] - tx, p[2] - tz, q[0] - tx, q[2] - tz];
      const d = ax * bz - az * bx;
      const i = ((x - tx) * bz - (z - tz) * bx) / d, j = (ax * (z - tz) - az * (x - tx)) / d;
      if (i >= 0 && j >= 0 && i + j <= 0.97) return [x, ty + i * (p[1] - ty) + j * (q[1] - ty) + 0.003, z];
    }
    return null;
  };
  const across = (from: Vec3, to: Vec3, width: number, rank: number | undefined, wobble: number, seed: number) => {
    let run: Vec3[] = [];
    for (let k = 0; k <= 9; k++) {
      const sway = k % 9 ? wobble * (hash01(seed, k + 240, SEED) - 0.5) : 0;
      const p = k < 9 ? onTop(lerp(from[0], to[0], k / 8) + sway, lerp(from[2], to[2], k / 8) + sway) : null;
      if (p) run.push(p);
      else {
        if (run.length > 1) b.add(run, [0, 1, 0.15], { width, rank, alpha: 0.9 });
        run = [];
      }
    }
  };
  const xs = top.map((p) => p[0]), zs = top.map((p) => p[2]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const at = (x: number, z: number): Vec3 => [lerp(x0, x1, x), 0, lerp(z0, z1, z)];
  // Joints: one along it, two across.
  across(at(0, 0.38), at(1, 0.55), 0.008, undefined, 0.035, id);
  across(at(0.3, 0.42), at(0.38, 1), 0.007, undefined, 0.03, id + 1);
  across(at(0.72, 0), at(0.64, 0.52), 0.007, undefined, 0.03, id + 2);
  const lines = Math.round((x1 - x0) / 0.026);
  for (let k = 0; k < lines; k++) {
    const h = hash01(id * 13, k + 300, SEED);
    const x = (k + 0.7 * h) / lines, z = 0.75 * hash01(id * 13, k + 350, SEED);
    across(at(x, z), at(x + 0.07, z + 0.2 + 0.35 * h), 0.0048, k % 2 ? 0.8 * h : undefined, 0, id + k);
  }
}

/** The lines that make the wall recognisable from across the glacier: its
 *  cracks, ledges and boldest joints. */
function addFeatureLines(b: StrokeBuilder, face: Face, own: Block[], from: number, to: number): void {
  for (let k = 0; k < CRACK_COUNT; k++) {
    let run: Vec3[] = [];
    let widths: number[] = [];
    const lift = () => {
      if (run.length > 1) b.add(run, [0, 0, 1], { width: widths, alpha: 1, feature: true });
      run = [];
      widths = [];
    };
    for (let v = from; v <= to + 0.01; v += 0.125) {
      const c = face.crackAt(k, v);
      if (c.width < 0.01) lift();
      else {
        run.push(face.pointAt(c.u, v, 0.004));
        widths.push(0.05 + 1.6 * c.width);
      }
    }
    lift();
  }
  for (const l of face.ledges) {
    const v = l.position[1] + 0.03;
    if (v < from || v >= to) continue;
    const n = Math.max(3, Math.round((l.to - l.from) / 0.3));
    b.add(Array.from({ length: n + 1 }, (_, i) => face.pointAt(clamp(lerp(l.from, l.to, i / n), -ARETE_U, ARETE_U), v - 0.03, 0.006)), [0, 0, 1], { width: 0.075, alpha: 0.9, feature: true });
  }
  const seen = new Set<string>();
  for (const q of own) {
    for (const e of blockOutline(face, q)) {
      const key = [q, e.other].map((o) => `${o.i},${o.j}`).sort().join("|");
      const step = Math.abs(face.hullHeightAt(q.u0, q.v0) - face.hullHeightAt(e.other.u0, e.other.v0));
      if (seen.has(key) || step < 0.13 || Math.max(Math.abs(e.a[0]), Math.abs(e.b[0])) > ARETE_U + 0.2) continue;
      seen.add(key);
      if (face.iceThicknessAt(q.u0, q.v0) > 0.12 || face.snowAt(e.a[0], e.a[1]) > 0) continue;
      wallLine(b, face, e.a, e.b, [0, 0, 1], { width: 0.2 * Math.min(0.2, step), alpha: 0.8, wobble: 0.009, crest: true, feature: true }, 0);
    }
  }
}

/** Half the width of the strip that is ever seen from arm's reach. */
const GRAIN_HALF_WIDTH = 1.5;

/** Hairline cracks, ticks and pits in the rock, flow lines in the ice: too
 *  fine to show until the wall is close. */
function addGrain(b: StrokeBuilder, face: Face, from: number, to: number, perMetre: number): void {
  const count = Math.round((to - from) * GRAIN_HALF_WIDTH * 2 * perMetre);
  for (let i = 0; i < count; i++) {
    const h = (k: number) => hash01(i + Math.round(from * 100) * 7, k, SEED + 31);
    const [u, v] = [(h(1) * 2 - 1) * GRAIN_HALF_WIDTH, lerp(from, to, h(2))];
    // In patches, with plain rock between.
    if (wave(u * 2.6 + 3, v * 2.2) + 0.9 * h(3) < 0.28) continue;
    const ice = face.iceThicknessAt(u, v);
    if (ice > 0.07) {
      if (face.snowAt(u, v) > -0.02) continue;
      const long = 0.08 + 0.3 * h(4) ** 2;
      const bubble = h(5) < 0.25;
      const pts = [0, 1, 2, 3, 4].map((k): Vec3 =>
        bubble
          ? face.pointAt(u + 0.03 * Math.cos(k * 0.8 + h(6) * 6), v + 0.018 * Math.sin(k * 0.8 + h(6) * 6), 0.003)
          : face.pointAt(u + 0.012 * wave(v * 3 + k * 0.5, i), v + long * (k / 4 - 0.5), 0.003),
      );
      b.add(pts, [0, 0, 1], { width: 0.0011 + 0.0016 * h(7), alpha: 0.7 });
      continue;
    }
    const lean = face.blockAt(u, v);
    const slant = 1.1 + 0.9 * hash01(lean.i + 50, lean.j + 50, SEED);
    const [du, dv] = [Math.cos(slant), Math.sin(slant)];
    const kind = h(8);
    if (kind < 0.3) {
      // A hairline crack that wanders.
      let [a, c] = [u, v];
      const n = 3 + Math.floor(4 * h(9));
      for (let k = 0; k < n; k++) {
        const turn = (h(20 + k) - 0.5) * 1.5;
        const step = 0.02 + 0.05 * h(30 + k);
        const [p, q] = [a + step * Math.cos(slant + turn + kind * 5), c + step * Math.sin(slant + turn + kind * 5)];
        wallLine(b, face, [a, c], [p, q], [0, 0, 1], { width: 0.0018 + 0.0016 * h(10), alpha: 0.85, wobble: 0.004 }, i + k);
        [a, c] = [p, q];
      }
    } else if (kind < 0.8) {
      const ticks = 2 + Math.floor(4 * h(11));
      for (let k = 0; k < ticks; k++) {
        const [p, q] = [u + k * 0.011 * dv, v - k * 0.011 * du];
        const long = 0.02 + 0.045 * h(12 + k);
        wallLine(b, face, [p, q], [p + du * long, q + dv * long], [0, 0, 1], { width: 0.0014 + 0.001 * h(13), alpha: 0.75, wobble: 0.001 }, i + k);
      }
    } else {
      wallLine(b, face, [u - 0.008, v + 0.003], [u, v - 0.003], [0, 0, 1], { width: 0.0032, alpha: 0.8 }, i);
      wallLine(b, face, [u, v - 0.003], [u + 0.009, v + 0.002], [0, 0, 1], { width: 0.0022, alpha: 0.8 }, i);
    }
  }
}

function drawInk(face: Face, from: number, to: number, detail: FaceDetail): StrokeArrays {
  // The two walls are two drawings: neither runs on over the other.
  const b = new StrokeBuilder(([, v]) => (from < WALL_BREAK.v ? v >= FACE_V.from && v <= TOP_OUT : v >= WALL_BREAK.v && v <= FACE_V.to));
  const blocks = new Map<Block, true>();
  for (let v = from; v < to; v += 0.2) for (let u = -RIBS_HALF_WIDTH; u < RIBS_HALF_WIDTH; u += 0.15) blocks.set(face.blockAt(u, v), true);
  // A block belongs to the chunk its site is in.
  const own = [...blocks.keys()].filter((q) => q.v0 >= from && q.v0 < to);
  for (const q of own) {
    const out = Math.abs(q.u0) > INK_HALF_WIDTH;
    addBlockHatching(b, face, q, out ? detail.hatch * 1.9 : detail.hatch);
    if (!out) addFractures(b, face, q);
  }
  addJoints(b, face, own);
  addFallLines(b, face, from, to);
  addFeatureLines(b, face, own, from, to);
  addLedges(b, face, from, to);
  addIce(b, face, from, to);
  addCracks(b, face, from, to);
  addEdges(b, face, from, to);
  addPatches(b, face, from, to);
  addGrain(b, face, from, to, detail.grain);
  face.horns.forEach((h, i) => {
    if (h.sling.v < from || h.sling.v >= to) return;
    addHornInk(b, face.hornForms[i], h.shape === "block", i + 1);
    if (h.shape === "block" && h.width > BIG_BLOCK) addBigBlockInk(b, face.hornForms[i], i + 1);
  });
  return b.build();
}

export function buildFaceChunk(face: Face, chunk: number, detail: FaceDetail): FaceChunk {
  const from = FACE_V.from + chunk * CHUNK_HEIGHT;
  const to = from < WALL_BREAK.v ? Math.min(TOP_OUT, from + CHUNK_HEIGHT) : Math.min(FACE_V.to, from + CHUNK_HEIGHT);
  return { surface: toSurface(buildMesh(face, from, to, detail)), strokes: drawInk(face, from, to, detail) };
}
