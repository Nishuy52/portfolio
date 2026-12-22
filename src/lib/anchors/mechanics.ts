// Statics of a rigged anchor: where the master point sits under load, and how
// the load splits between arms.
//
// SIMPLIFICATION (shown to visitors as such): a single static load of 1 (the
// load direction is a unit vector), arms are straight inextensible lines, no
// friction at a sliding master point, carabiner and knot sizes ignored, piece
// clip points fixed. The master point settles where it sits lowest along the
// load direction subject to the arm lengths (the minimum-potential position).
// When more arms are taut than statics alone can resolve (three arms in the
// plane of the face), the split comes from treating arms as springs of the
// same cord, stiffness proportional to 1/length — so shorter arms take more,
// which is the effect the real world shows, but the numbers are only
// indicative. Real loads are dynamic, cord stretches unevenly, and pieces
// shift; none of that is modelled.

import type { Anchor, ArmRole, Rigging } from "./types";
import {
  add,
  angleDeg,
  cross,
  distance,
  dot,
  length,
  normalize,
  perpendicular,
  scale,
  solve3,
  sub,
  type Vec3,
} from "./vec";

const EPS = 1e-7;

interface ArmDef {
  pieceId: string;
  p: Vec3;
  L: number;
  role: ArmRole;
}

/** Internal mechanism derived from a rigging. */
export type Mechanism =
  | { kind: "fixed"; arms: ArmDef[] }
  | {
      kind: "sliding";
      a: { pieceId: string; p: Vec3 };
      b: { pieceId: string; p: Vec3 };
      /** Strand path a → MP → b. */
      S: number;
      /** Longest each arm can get (limiter knots; S if none). */
      maxA: number;
      maxB: number;
    };

export interface ArmState {
  pieceId: string;
  role: ArmRole;
  /** Current straight-line arm length piece → master point (m). */
  lengthM: number;
  taut: boolean;
  /** Tension as a multiple of the load on the master point (simplified, see file header). */
  tension: number;
  /** Unit vector from the piece toward the master point: the direction the piece is pulled. */
  pullDirection: Vec3;
}

export interface LoadedState {
  masterPoint: Vec3;
  arms: ArmState[];
  /** False when the arms cannot balance a load in this direction (e.g. pulled upward away from all pieces). */
  balanced: boolean;
}

export function mechanismOf(anchor: Anchor): Mechanism {
  const pos = (id: string) => {
    const p = anchor.pieces.find((q) => q.id === id);
    if (!p) throw new Error(`Rigging references unknown piece "${id}"`);
    return p.position;
  };
  const r: Rigging = anchor.rigging;
  switch (r.kind) {
    case "cordelette":
    case "v-thread-screw":
    case "horn-bolt":
    case "slung-chockstone":
      return { kind: "fixed", arms: r.arms.map((a) => ({ pieceId: a.pieceId, p: pos(a.pieceId), L: a.lengthM, role: a.role })) };
    case "quad":
    case "sliding-x": {
      const [ia, ib] = r.pieceIds;
      const lim = r.limitersM;
      return {
        kind: "sliding",
        a: { pieceId: ia, p: pos(ia) },
        b: { pieceId: ib, p: pos(ib) },
        S: r.spanM,
        maxA: lim ? Math.min(lim[0], r.spanM) : r.spanM,
        maxB: lim ? Math.min(lim[1], r.spanM) : r.spanM,
      };
    }
  }
}

/** The mechanism after one piece fails (pulls or breaks). Null if nothing is left. */
export function withoutPiece(m: Mechanism, pieceId: string): Mechanism | null {
  if (m.kind === "fixed") {
    const arms = m.arms.filter((a) => a.pieceId !== pieceId);
    return arms.length ? { kind: "fixed", arms } : null;
  }
  const other = m.a.pieceId === pieceId ? m.b : m.b.pieceId === pieceId ? m.a : null;
  if (!other) return m;
  // The master point slides along the sling until the remaining arm reaches
  // its limiter knot, or the full sling length when there is none.
  const L = other === m.a ? m.maxA : m.maxB;
  return { kind: "fixed", arms: [{ pieceId: other.pieceId, p: other.p, L, role: "loaded" }] };
}

/** Widest pairwise angle (degrees) between lines from `x` to each point. */
export function widestAngleAt(points: Vec3[], x: Vec3): number {
  let max = 0;
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++) max = Math.max(max, angleDeg(sub(points[i], x), sub(points[j], x)));
  return max;
}

// ---- Geometry primitives ----------------------------------------------------

/** Points maximising d·x on the intersection circle of two spheres; null if they do not meet. */
function bestOnTwoSpheres(p1: Vec3, r1: number, p2: Vec3, r2: number, d: Vec3): Vec3 | null {
  const D = distance(p1, p2);
  if (D < 1e-12) return null;
  const n = scale(sub(p2, p1), 1 / D);
  const a = (D * D + r1 * r1 - r2 * r2) / (2 * D);
  const h2 = r1 * r1 - a * a;
  if (h2 < -EPS) return null;
  const h = Math.sqrt(Math.max(0, h2));
  const c = add(p1, scale(n, a));
  const dp = sub(d, scale(n, dot(d, n)));
  const dir = length(dp) < 1e-12 ? perpendicular(n) : normalize(dp);
  return add(c, scale(dir, h));
}

/** Of the (up to two) points on three spheres, the one maximising d·x. */
function bestOnThreeSpheres(p: Vec3[], r: number[], d: Vec3): Vec3 | null {
  const d12 = distance(p[0], p[1]);
  if (d12 < 1e-12) return null;
  const ex = scale(sub(p[1], p[0]), 1 / d12);
  const v13 = sub(p[2], p[0]);
  const i = dot(ex, v13);
  const ey0 = sub(v13, scale(ex, i));
  const j = length(ey0);
  if (j < 1e-9) return null;
  const ey = scale(ey0, 1 / j);
  const ez = cross(ex, ey);
  const x = (r[0] * r[0] - r[1] * r[1] + d12 * d12) / (2 * d12);
  const y = (r[0] * r[0] - r[2] * r[2] + i * i + j * j) / (2 * j) - (i / j) * x;
  const z2 = r[0] * r[0] - x * x - y * y;
  if (z2 < -1e-6) return null;
  const z = Math.sqrt(Math.max(0, z2));
  const base = add(p[0], add(scale(ex, x), scale(ey, y)));
  const c1 = add(base, scale(ez, z));
  const c2 = add(base, scale(ez, -z));
  return dot(c1, d) >= dot(c2, d) ? c1 : c2;
}

/** Point on the ellipsoid |x-a|+|x-b| = S maximising d·x. Null if S <= |a-b|. */
function bestOnEllipsoid(a: Vec3, b: Vec3, S: number, d: Vec3): Vec3 | null {
  const D = distance(a, b);
  if (S <= D + 1e-9) return null;
  const m = scale(add(a, b), 0.5);
  const e1 = D < 1e-12 ? perpendicular(d) : scale(sub(b, a), 1 / D);
  const A = S / 2;
  const B = Math.sqrt(A * A - (D / 2) * (D / 2));
  const d1 = dot(d, e1);
  const dp = sub(d, scale(e1, d1));
  const d2 = length(dp);
  const e2 = d2 < 1e-12 ? perpendicular(e1) : scale(dp, 1 / d2);
  const k = Math.sqrt(A * A * d1 * d1 + B * B * d2 * d2);
  return add(m, add(scale(e1, (A * A * d1) / k), scale(e2, (B * B * d2) / k)));
}

function subsets<T>(xs: T[], maxSize: number): T[][] {
  const out: T[][] = [];
  const rec = (start: number, cur: T[]) => {
    if (cur.length) out.push(cur);
    if (cur.length === maxSize) return;
    for (let i = start; i < xs.length; i++) rec(i + 1, [...cur, xs[i]]);
  };
  rec(0, []);
  return out;
}

/**
 * Lowest master point (max d·x) inside the intersection of balls |x - p_i| <= L_i.
 * Exact for this convex problem: the optimum lies on the boundary of at most
 * three active spheres, so every 1-, 2- and 3-sphere candidate is tried.
 */
function lowestPointFixed(arms: ArmDef[], d: Vec3): Vec3 | null {
  let best: Vec3 | null = null;
  const feasible = (x: Vec3) => arms.every((a) => distance(x, a.p) <= a.L + 1e-6);
  for (const s of subsets(arms, 3)) {
    let x: Vec3 | null = null;
    if (s.length === 1) x = add(s[0].p, scale(d, s[0].L));
    else if (s.length === 2) x = bestOnTwoSpheres(s[0].p, s[0].L, s[1].p, s[1].L, d);
    else x = bestOnThreeSpheres(s.map((a) => a.p), s.map((a) => a.L), d);
    if (x && feasible(x) && (!best || dot(x, d) > dot(best, d) + 1e-12)) best = x;
  }
  return best;
}

/**
 * Tensions for taut arms with unit directions `u` (master point → piece) whose
 * pulls sum to `r`, the reaction to the load. Min-weighted-norm solution = spring model with stiffness
 * `k`; arms that would need to push go slack and the rest re-solve.
 */
function springTensions(u: Vec3[], k: number[], r: Vec3): number[] {
  let active = u.map((_, i) => i);
  for (let iter = 0; iter < u.length; iter++) {
    const M = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    for (const i of active) {
      const v = [u[i].x, u[i].y, u[i].z];
      for (let row = 0; row < 3; row++) for (let c = 0; c < 3; c++) M[row][c] += k[i] * v[row] * v[c];
    }
    const tr = M[0][0] + M[1][1] + M[2][2];
    for (let i = 0; i < 3; i++) M[i][i] += 1e-10 * Math.max(tr, 1);
    const delta = solve3(M, [r.x, r.y, r.z]);
    const t = u.map(() => 0);
    if (!delta) return t;
    const dv = { x: delta[0], y: delta[1], z: delta[2] };
    for (const i of active) t[i] = k[i] * dot(u[i], dv);
    const neg = active.filter((i) => t[i] < -1e-9);
    if (!neg.length) return t.map((x) => Math.max(0, x));
    const worst = neg.reduce((w, i) => (t[i] < t[w] ? i : w), neg[0]);
    active = active.filter((i) => i !== worst);
    if (!active.length) return u.map(() => 0);
  }
  return u.map(() => 0);
}

function residualOk(u: Vec3[], t: number[], r: Vec3): boolean {
  let s: Vec3 = { x: 0, y: 0, z: 0 };
  u.forEach((ui, i) => (s = add(s, scale(ui, t[i]))));
  return length(sub(s, r)) < 1e-3;
}

function state(x: Vec3, defs: { pieceId: string; p: Vec3; role: ArmRole; taut: boolean }[], t: number[], balanced: boolean): LoadedState {
  return {
    masterPoint: x,
    balanced,
    arms: defs.map((a, i) => {
      const len = distance(x, a.p);
      return {
        pieceId: a.pieceId,
        role: a.role,
        lengthM: len,
        taut: a.taut,
        tension: t[i],
        pullDirection: len < 1e-12 ? { x: 0, y: 0, z: 0 } : scale(sub(x, a.p), 1 / len),
      };
    }),
  };
}

/** Loaded state of a mechanism under a unit load in direction `dir`. Null if the rig cannot be tied (arms do not meet). */
export function solveLoaded(m: Mechanism, dir: Vec3): LoadedState | null {
  const d = normalize(dir);
  const reaction = scale(d, -1);
  if (m.kind === "fixed") {
    const x = lowestPointFixed(m.arms, d);
    if (!x) return null;
    const defs = m.arms.map((a) => ({ ...a, taut: distance(x, a.p) >= a.L - 1e-5 }));
    const tautIdx = defs.map((a, i) => (a.taut ? i : -1)).filter((i) => i >= 0);
    const u = tautIdx.map((i) => normalize(sub(defs[i].p, x)));
    const k = tautIdx.map((i) => 1 / Math.max(defs[i].L, 1e-3));
    const tt = springTensions(u, k, reaction);
    const t = defs.map(() => 0);
    tautIdx.forEach((i, j) => (t[i] = tt[j]));
    defs.forEach((a, i) => (a.taut = t[i] > 1e-9));
    return state(x, defs, t, residualOk(u, tt, reaction));
  }

  // Sliding: maximise d·x with |x-a|+|x-b| <= S, |x-a| <= maxA, |x-b| <= maxB.
  const { a, b, S, maxA, maxB } = m;
  const inside = (x: Vec3) =>
    distance(x, a.p) + distance(x, b.p) <= S + 1e-6 && distance(x, a.p) <= maxA + 1e-6 && distance(x, b.p) <= maxB + 1e-6;
  type Cand = { x: Vec3; mode: "ellipse" | "a" | "b" | "corner" };
  const cands: Cand[] = [];
  const e = bestOnEllipsoid(a.p, b.p, S, d);
  if (e) cands.push({ x: e, mode: "ellipse" });
  cands.push({ x: add(a.p, scale(d, maxA)), mode: "a" }, { x: add(b.p, scale(d, maxB)), mode: "b" });
  const c1 = bestOnTwoSpheres(a.p, maxA, b.p, S - maxA, d);
  const c2 = bestOnTwoSpheres(a.p, S - maxB, b.p, maxB, d);
  const c3 = bestOnTwoSpheres(a.p, maxA, b.p, maxB, d);
  for (const c of [c1, c2, c3]) if (c) cands.push({ x: c, mode: "corner" });
  let best: Cand | null = null;
  for (const c of cands) if (inside(c.x) && (!best || dot(c.x, d) > dot(best.x, d) + 1e-12)) best = c;
  if (!best) return null;
  const x = best.x;
  const ua = normalize(sub(a.p, x));
  const ub = normalize(sub(b.p, x));
  const defs = [
    { ...a, role: "loaded" as const, taut: true },
    { ...b, role: "loaded" as const, taut: true },
  ];
  let t: number[];
  if (best.mode === "a") t = [1, 0];
  else if (best.mode === "b") t = [0, 1];
  else if (best.mode === "ellipse") {
    // One continuous strand through a frictionless carabiner: equal tension.
    const w = add(ua, ub);
    const T = dot(reaction, w) / dot(w, w);
    t = [T, T];
  } else t = springTensions([ua, ub], [1, 1], reaction);
  defs[0].taut = t[0] > 1e-9;
  defs[1].taut = t[1] > 1e-9;
  return state(x, defs, t, residualOk([ua, ub], t, reaction));
}
