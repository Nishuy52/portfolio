/**
 * Verlet rope: a chain of points held at a fixed spacing, with gravity,
 * damping, a little bending stiffness, pins, carabiners it runs through, and
 * a rock surface it lies on. No three.js, no clock and no randomness: the
 * same calls always give the same rope.
 *
 * Units are metres and seconds; +Y is up and the surface is a height field
 * z = f(x, y) facing +Z (the face frame used by the gear and the anchors).
 *
 * METHOD. Fixed step (1/60 s) split into substeps, each a verlet move and
 * then a few passes over the constraints. A carabiner is a point the
 * rope must pass through with no say in WHICH part of the rope: every pass
 * corrects the closest point of the rope, so rope feeds through freely and
 * slack moves from one side to the other when it is pulled. With points this
 * far apart a hairpin over a carabiner does not creep under a small imbalance
 * of weight, which stands in for the friction of a real one.
 */

import { bisect, clamp, vDist, vLerp } from "@/lib/gear/math";
import type { Vec3 } from "@/lib/gear/types";

export const ROPE_DT = 1 / 60;

/** Height of the face at (x, y). */
export type SurfaceFn = (x: number, y: number) => number;

export interface RopeOptions {
  /** Number of points (60 to 120 is the intended range). */
  points?: number;
  /** Rope length between its ends (m). */
  length: number;
  /** Starting route: the two ends and any carabiners between, in order along the rope. */
  route: readonly Vec3[];
  radius?: number;
  gravity?: number;
  /** Velocity lost per second (1/s). */
  damping?: number;
  /** Tightest turn: neighbours-but-one are pushed apart below this share of twice the spacing. */
  minBend?: number;
  bendStiffness?: number;
  surface?: SurfaceFn;
  /** Share of sliding along the rock removed at each contact. */
  friction?: number;
  substeps?: number;
  iterations?: number;
}

/**
 * The carabiner bar a threaded rope lies on, along X. The rope comes up
 * behind it (−Z, the rock side) and leaves over it in front, as it must from
 * the belayer to the leader.
 */
export interface RopeBar {
  /** Centre of the bar, relative to the point the rope is threaded through. */
  offset: Vec3;
  /** Half-size of the bar. */
  radius: number;
  /** How far in front of the carabiner's plane the leader's side has to run to clear the draw, and for what length of rope. */
  front: number;
  frontLength: number;
}

/** Spare rope on lead, as a share of the straight route: a belayer giving a snug but free rope. */
export const LEAD_SLACK = 0.0025;
/** Spare rope while a loop is pulled up to clip. */
export const CLIP_SLACK = 0.09;

/** Rope length for a route (ends and carabiners in order) with a given share of slack. */
export function ropeLengthFor(route: readonly Vec3[], slack = LEAD_SLACK): number {
  return route.reduce((l, p, i) => (i ? l + vDist(route[i - 1], p) : 0), 0) * (1 + slack);
}

interface Pin {
  from: Vec3;
  to: Vec3;
}

interface Ring {
  id: string;
  from: Vec3;
  to: Vec3;
  /** Where along the rope it currently is, in point spacings from the start. */
  at: number;
  bar?: RopeBar;
}

export class RopeSim {
  readonly count: number;
  readonly radius: number;
  /** Flat xyz of every point. */
  readonly positions: Float64Array;
  surface: SurfaceFn | null;
  private readonly prev: Float64Array;
  private readonly invMass: Float64Array;
  private readonly pins = new Map<number, Pin>();
  private rings: Ring[] = [];
  private rest: number;
  private carry = 0;
  // Scratch for the link solver: directions, upper band, multipliers.
  private readonly dir: Float64Array;
  private readonly upper: Float64Array;
  private readonly lambda: Float64Array;
  private readonly o: Required<Pick<RopeOptions, "gravity" | "damping" | "minBend" | "bendStiffness" | "friction" | "substeps" | "iterations">>;

  constructor(opts: RopeOptions) {
    this.count = Math.max(4, opts.points ?? 90);
    this.radius = opts.radius ?? 0.00475;
    this.surface = opts.surface ?? null;
    this.o = {
      gravity: opts.gravity ?? 9.81,
      damping: opts.damping ?? 1.6,
      minBend: opts.minBend ?? 0.9,
      bendStiffness: opts.bendStiffness ?? 0.3,
      friction: opts.friction ?? 0.35,
      substeps: opts.substeps ?? 6,
      iterations: opts.iterations ?? 3,
    };
    this.positions = new Float64Array(this.count * 3);
    this.prev = new Float64Array(this.count * 3);
    this.dir = new Float64Array(this.count * 3);
    this.upper = new Float64Array(this.count);
    this.lambda = new Float64Array(this.count);
    this.invMass = new Float64Array(this.count).fill(1);
    this.rest = opts.length / (this.count - 1);
    this.reset(opts.route, opts.length);
  }

  /** Rope length between the ends. */
  get length(): number {
    return this.rest * (this.count - 1);
  }

  /** Pay rope out or take it in (spread along the rope; ease it over several steps). */
  setLength(length: number): void {
    this.rest = length / (this.count - 1);
  }

  /** Lay the rope along a route at rest, sharing any slack out as sag. Clears velocity, keeps pins and rings. */
  reset(route: readonly Vec3[], length = this.length): void {
    this.setLength(length);
    const path = saggingPath(route, length, this.count);
    path.forEach((p, i) => this.positions.set(p, i * 3));
    this.prev.set(this.positions);
    this.carry = 0;
  }

  point(i: number): Vec3 {
    const p = this.positions;
    return [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
  }

  /** Hold a point at a position. Calling again moves it, smoothly over the next step. */
  pin(index: number, at: Vec3): void {
    const i = index < 0 ? this.count + index : index;
    const had = this.pins.get(i);
    this.pins.set(i, { from: had ? had.from : this.point(i), to: at });
    this.invMass[i] = 0;
  }

  unpin(index: number): void {
    const i = index < 0 ? this.count + index : index;
    this.pins.delete(i);
    this.invMass[i] = 1;
  }

  /** The rope point nearest a position: use it to grab the rope. */
  nearest(p: Vec3, from = 0, to = this.count - 1): number {
    let best = from, d = Infinity;
    for (let i = from; i <= to; i++) {
      const q = vDist(this.point(i), p);
      if (q < d) {
        d = q;
        best = i;
      }
    }
    return best;
  }

  /** Run the rope through a carabiner, or move one it already runs through. `near` is the point index to thread first (default: the nearest). Give the `bar` for the drawn rope to wrap round it. */
  thread(id: string, at: Vec3, near?: number, bar?: RopeBar): void {
    const had = this.rings.find((r) => r.id === id);
    if (had) {
      had.to = at;
      had.bar = bar ?? had.bar;
      return;
    }
    const start = near ?? this.nearest(at, 1, this.count - 2);
    this.rings.push({ id, from: at, to: at, at: start, bar });
    this.rings.sort((a, b) => a.at - b.at);
  }

  unthread(id: string): void {
    this.rings = this.rings.filter((r) => r.id !== id);
  }

  /** Where along the rope (m from the start) a carabiner currently is. */
  ringAt(id: string): number | null {
    const r = this.rings.find((x) => x.id === id);
    return r ? r.at * this.rest : null;
  }

  /** Drawn length of the rope now. */
  measure(): number {
    let l = 0;
    for (let i = 1; i < this.count; i++) l += vDist(this.point(i - 1), this.point(i));
    return l;
  }

  /**
   * Rope spare between its fixed points (m), and whether it is taut. The
   * straight-line route runs through every pin and carabiner in order.
   */
  slack(): { slack: number; taut: boolean } {
    const stops = [
      ...[...this.pins].map(([i, p]) => ({ at: i, p: p.to })),
      ...this.rings.map((r) => ({ at: r.at, p: r.to })),
    ].sort((a, b) => a.at - b.at);
    if (stops.length < 2) return { slack: Infinity, taut: false };
    let route = 0;
    for (let i = 1; i < stops.length; i++) route += vDist(stops[i - 1].p, stops[i].p);
    const span = ([...this.pins.keys()].length > 1 ? stops[stops.length - 1].at - stops[0].at : this.count - 1) * this.rest;
    const slack = span - route;
    return { slack, taut: slack < 0.005 * span };
  }

  /** Advance by real time in fixed steps. Returns the number of steps taken (at most `maxSteps`; the rest is dropped). */
  advance(seconds: number, maxSteps = 4): number {
    this.carry += Math.max(0, seconds);
    let n = 0;
    while (this.carry >= ROPE_DT && n < maxSteps) {
      this.step();
      this.carry -= ROPE_DT;
      n++;
    }
    if (n === maxSteps) this.carry %= ROPE_DT;
    return n;
  }

  /** Run many steps at once: a settled rope for a still frame. */
  settle(steps = 240): void {
    for (let i = 0; i < steps; i++) this.step();
  }

  step(): void {
    const { substeps, iterations, gravity, damping } = this.o;
    const h = ROPE_DT / substeps;
    const keep = Math.exp(-damping * h);
    const fall = gravity * h * h;
    // Faster than this the rope is being teleported, not moved.
    const most = 15 * h;
    const { positions: P, prev: Q, invMass: W, count: n } = this;
    for (let s = 1; s <= substeps; s++) {
      for (let i = 0; i < n; i++) {
        if (W[i] === 0) continue;
        const k = i * 3;
        let dx = (P[k] - Q[k]) * keep, dy = (P[k + 1] - Q[k + 1]) * keep - fall, dz = (P[k + 2] - Q[k + 2]) * keep;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > most) {
          const c = most / d;
          dx *= c;
          dy *= c;
          dz *= c;
        }
        Q[k] = P[k];
        Q[k + 1] = P[k + 1];
        Q[k + 2] = P[k + 2];
        P[k] += dx;
        P[k + 1] += dy;
        P[k + 2] += dz;
      }
      const t = s / substeps;
      for (const [i, pin] of this.pins) {
        const p = vLerp(pin.from, pin.to, t);
        for (let a = 0; a < 3; a++) {
          Q[i * 3 + a] = p[a];
          P[i * 3 + a] = p[a];
        }
      }
      for (let it = 0; it < iterations; it++) {
        this.solveBend();
        this.solveRings(t);
        this.solveLinks();
      }
      this.solveRings(t);
      this.solveFronts();
      this.collide();
    }
    for (const pin of this.pins.values()) pin.from = pin.to;
    for (const r of this.rings) r.from = r.to;
  }

  /**
   * All the spacing constraints at once. Each link only shares points with
   * its two neighbours, so the linearised system is tridiagonal and one sweep
   * down and back solves it exactly. (Relaxing links one by one leaves a long
   * chain visibly stretchy at any affordable number of passes.)
   */
  private solveLinks(): void {
    const { positions: P, invMass: W, rest, dir: N, upper: U, lambda: L } = this;
    const m = this.count - 1;
    // Keeps the system solvable when a straight rope is pinned at both ends.
    const soft = 1e-4;
    let pn = 0; // coupling to the previous link
    for (let i = 0; i < m; i++) {
      const a = i * 3;
      const dx = P[a + 3] - P[a], dy = P[a + 4] - P[a + 1], dz = P[a + 5] - P[a + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
      N[a] = dx / d;
      N[a + 1] = dy / d;
      N[a + 2] = dz / d;
      if (i > 0) pn = -W[i] * (N[a] * N[a - 3] + N[a + 1] * N[a - 2] + N[a + 2] * N[a - 1]);
      const diag = W[i] + W[i + 1] + soft - (i > 0 ? pn * U[i - 1] : 0);
      L[i] = (d - rest - (i > 0 ? pn * L[i - 1] : 0)) / diag;
      if (i + 1 < m) {
        const ex = P[a + 6] - P[a + 3], ey = P[a + 7] - P[a + 4], ez = P[a + 8] - P[a + 5];
        const e = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1e-9;
        U[i] = (-W[i + 1] * (N[a] * ex + N[a + 1] * ey + N[a + 2] * ez)) / (e * diag);
      }
    }
    for (let i = m - 2; i >= 0; i--) L[i] -= U[i] * L[i + 1];
    for (let i = 0; i < m; i++) {
      const a = i * 3;
      const l0 = L[i] * W[i], l1 = L[i] * W[i + 1];
      P[a] += N[a] * l0;
      P[a + 1] += N[a + 1] * l0;
      P[a + 2] += N[a + 2] * l0;
      P[a + 3] -= N[a] * l1;
      P[a + 4] -= N[a + 1] * l1;
      P[a + 5] -= N[a + 2] * l1;
    }
  }

  private solveBend(): void {
    const { positions: P, invMass: W, rest } = this;
    const { minBend, bendStiffness } = this.o;
    const least = 2 * rest * minBend;
    let r = 0;
    for (let i = 0; i + 2 < this.count; i++) {
      // Over a carabiner the rope bends as tightly as the bar makes it.
      while (r < this.rings.length && this.rings[r].at < i) r++;
      if (r < this.rings.length && this.rings[r].at <= i + 2) continue;
      const a = i * 3, b = a + 6;
      const dx = P[b] - P[a], dy = P[b + 1] - P[a + 1], dz = P[b + 2] - P[a + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= least * least || d2 < 1e-12) continue;
      const w = W[i] + W[i + 2];
      if (w === 0) continue;
      const d = Math.sqrt(d2);
      const c = (bendStiffness * (d - least)) / (d * w);
      const ca = c * W[i], cb = c * W[i + 2];
      P[a] += dx * ca;
      P[a + 1] += dy * ca;
      P[a + 2] += dz * ca;
      P[b] -= dx * cb;
      P[b + 1] -= dy * cb;
      P[b + 2] -= dz * cb;
    }
  }

  private solveRings(t: number): void {
    const { positions: P, invMass: W, rings } = this;
    const last = this.count - 2;
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      const x = ring.from[0] + (ring.to[0] - ring.from[0]) * t;
      const y = ring.from[1] + (ring.to[1] - ring.from[1]) * t;
      const z = ring.from[2] + (ring.to[2] - ring.from[2]) * t;
      // Closest point on the few segments round where it was, never past a neighbour.
      const k = Math.floor(ring.at);
      const lo = Math.max(0, k - 2, r > 0 ? Math.ceil(rings[r - 1].at) : 0);
      const hi = Math.min(last, k + 2, r + 1 < rings.length ? Math.floor(rings[r + 1].at) - 1 : last);
      let best = Infinity, at = ring.at;
      for (let i = lo; i <= hi; i++) {
        const a = i * 3, b = a + 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
        const vx = x - P[a], vy = y - P[a + 1], vz = z - P[a + 2];
        const uu = ux * ux + uy * uy + uz * uz || 1e-12;
        const s = Math.min(1, Math.max(0, (ux * vx + uy * vy + uz * vz) / uu));
        const d = (vx - ux * s) ** 2 + (vy - uy * s) ** 2 + (vz - uz * s) ** 2;
        if (d < best) {
          best = d;
          at = i + s;
        }
      }
      ring.at = Math.min(last + 0.999, Math.max(0.001, at));
      const i = Math.min(last, Math.floor(ring.at));
      const s = ring.at - i, q = 1 - s;
      const w = q * q * W[i] + s * s * W[i + 1];
      if (w < 1e-6) continue;
      const a = i * 3, b = a + 3;
      const ca = (q * W[i]) / w, cb = (s * W[i + 1]) / w;
      const ex = x - (P[a] * q + P[b] * s), ey = y - (P[a + 1] * q + P[b + 1] * s), ez = z - (P[a + 2] * q + P[b + 2] * s);
      P[a] += ex * ca;
      P[a + 1] += ey * ca;
      P[a + 2] += ez * ca;
      P[b] += ex * cb;
      P[b + 1] += ey * cb;
      P[b + 2] += ez * cb;
    }
  }

  /** Past a carabiner the rope runs in front of the draw it hangs from. */
  private solveFronts(): void {
    const { positions: P, prev: Q, invMass: W, rest } = this;
    for (const { at, to, bar } of this.rings) {
      if (!bar) continue;
      const end = Math.min(this.count - 1, Math.floor(at + bar.frontLength / rest));
      for (let i = Math.ceil(at + 0.35); i <= end; i++) {
        const k = i * 3 + 2;
        const z = to[2] + bar.front * Math.min(1, ((i - at) * rest) / 0.05);
        if (W[i] === 0 || P[k] >= z) continue;
        P[k] = z;
        Q[k] = Math.max(Q[k], z);
      }
    }
  }

  private collide(): void {
    const f = this.surface;
    if (!f) return;
    const { positions: P, prev: Q, invMass: W, radius } = this;
    const e = 0.004;
    const mu = this.o.friction;
    for (let i = 0; i < this.count; i++) {
      if (W[i] === 0) continue;
      const k = i * 3;
      const x = P[k], y = P[k + 1];
      const h = f(x, y);
      if (P[k + 2] >= h + radius * 1.6) continue;
      // Outward normal of z = f(x, y); depth measured along it.
      let nx = (f(x - e, y) - f(x + e, y)) / (2 * e), ny = (f(x, y - e) - f(x, y + e)) / (2 * e), nz = 1;
      const l = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      nx *= l;
      ny *= l;
      nz *= l;
      const depth = radius - (P[k + 2] - h) * nz;
      if (depth <= 0) continue;
      P[k] += nx * depth;
      P[k + 1] += ny * depth;
      P[k + 2] += nz * depth;
      // Friction: drop part of this substep's slide along the rock, and any bounce.
      const vx = P[k] - Q[k], vy = P[k + 1] - Q[k + 1], vz = P[k + 2] - Q[k + 2];
      const vn = vx * nx + vy * ny + vz * nz;
      Q[k] += (vx - vn * nx) * mu + vn * nx;
      Q[k + 1] += (vy - vn * ny) * mu + vn * ny;
      Q[k + 2] += (vz - vn * nz) * mu + vn * nz;
    }
  }

  /** Points in the drawn curve for `subdivisions` per segment. */
  curveSize(subdivisions = 2): number {
    return (this.count - 1) * subdivisions + 1;
  }

  /** Smooth (Catmull-Rom) centreline through the points, into a flat xyz array. */
  writeCurve(out: Float32Array | Float64Array, subdivisions = 2): void {
    const P = this.positions, n = this.count;
    let k = 0;
    for (let i = 0; i < n - 1; i++) {
      const a = Math.max(0, i - 1) * 3, b = i * 3, c = b + 3, d = Math.min(n - 1, i + 2) * 3;
      for (let s = 0; s < subdivisions; s++) {
        const t = s / subdivisions, t2 = t * t, t3 = t2 * t;
        for (let x = 0; x < 3; x++) {
          out[k++] =
            0.5 *
            (2 * P[b + x] +
              (P[c + x] - P[a + x]) * t +
              (2 * P[a + x] - 5 * P[b + x] + 4 * P[c + x] - P[d + x]) * t2 +
              (3 * P[b + x] - P[a + x] - 3 * P[c + x] + P[d + x]) * t3);
        }
      }
    }
    for (let x = 0; x < 3; x++) out[k++] = P[(n - 1) * 3 + x];
    for (const r of this.rings) if (r.bar) this.wrap(out, subdivisions, r, r.bar);
  }

  /**
   * Redraw the few segments round a carabiner as what a taut rope does there:
   * straight on to the bar, round it, and straight off. The points of the
   * simulation are too far apart to bend that tightly themselves.
   */
  private wrap(out: Float32Array | Float64Array, sub: number, ring: Ring, bar: RopeBar): void {
    const last = (this.count - 1) * sub;
    const mid = Math.round(ring.at * sub);
    const reach = Math.min(2 * sub, mid, last - mid);
    if (reach < 3) return;
    const i0 = mid - reach, i1 = mid + reach;
    const R = bar.radius + this.radius;
    const cy = ring.to[1] + bar.offset[1], cz = ring.to[2] + bar.offset[2];
    // In the plane across the bar: angle 0 in front (+Z), 90° above.
    const end = (i: number) => {
      const y = out[i * 3 + 1] - cy, z = out[i * 3 + 2] - cz;
      return { x: out[i * 3], y, z, a: Math.atan2(y, z), d: Math.hypot(y, z) };
    };
    const p = end(i0), q = end(i1);
    if (p.d <= R || q.d <= R) return;
    // On to the bar from behind, turning over the top towards the front.
    const on = p.a - Math.acos(R / p.d);
    const off = q.a + Math.acos(R / q.d);
    const TAU = Math.PI * 2;
    let turn = (((on - off) % TAU) + TAU) % TAU;
    if (turn > 1.5 * Math.PI) turn = 0; // passes above without touching
    const legs = turn > 0 ? Math.max(1, Math.floor(reach * 0.45)) : reach;
    const n = i1 - i0;
    const touch = (a: number): [number, number] => [R * Math.sin(a), R * Math.cos(a)];
    const at = (a: readonly [number, number], b: readonly [number, number], t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    for (let j = 1; j < n; j++) {
      let yz: [number, number];
      if (turn === 0) yz = at([p.y, p.z], [q.y, q.z], j / n);
      else if (j < legs) yz = at([p.y, p.z], touch(on), j / legs);
      else if (j > n - legs) yz = at(touch(off), [q.y, q.z], (j - (n - legs)) / legs);
      else yz = touch(on - (turn * (j - legs)) / (n - 2 * legs));
      const k = (i0 + j) * 3;
      // Across the bar it settles to where the carabiner holds it.
      const t = j / n;
      const x = t < 0.5 ? p.x + (ring.to[0] - p.x) * clamp(t * 2) : ring.to[0] + (q.x - ring.to[0]) * clamp(t * 2 - 1);
      out[k] = x;
      out[k + 1] = cy + yz[0];
      out[k + 2] = cz + yz[1];
    }
    // Ease the corners where the straight lines meet the rest of the rope.
    for (let pass = 0; pass < 3; pass++)
      for (const [lo, hi] of [[i0 - 3, i0 + 1], [i1 - 1, i1 + 3]])
        for (let i = Math.max(1, lo); i <= Math.min(last - 1, hi); i++)
          for (let x = 0; x < 3; x++) out[i * 3 + x] += 0.5 * ((out[i * 3 - 3 + x] + out[i * 3 + 3 + x]) / 2 - out[i * 3 + x]);
  }
}

/**
 * `count` evenly spaced points along a route, with the length to spare hung
 * as a parabola in each span, in proportion to the spans.
 */
export function saggingPath(route: readonly Vec3[], length: number, count: number): Vec3[] {
  const FINE = 24;
  const build = (sag: number): Vec3[] => {
    const pts: Vec3[] = [route[0]];
    for (let i = 1; i < route.length; i++) {
      const reach = vDist(route[i - 1], route[i]);
      for (let j = 1; j <= FINE; j++) {
        const t = j / FINE;
        const p = vLerp(route[i - 1], route[i], t);
        // Out from the face as well as down, so a vertical span has somewhere to put its slack.
        const s = 4 * t * (1 - t) * sag * reach;
        pts.push([p[0], p[1] - s, p[2] + s * 0.35]);
      }
    }
    return pts;
  };
  const measure = (pts: readonly Vec3[]) => pts.reduce((l, p, i) => (i ? l + vDist(pts[i - 1], p) : 0), 0);
  const straight = measure(build(0));
  const pts = straight >= length ? build(0) : build(bisect((s) => measure(build(s)) - length, 0, 20));
  const total = measure(pts);
  const out: Vec3[] = [];
  let i = 1, done = 0;
  for (let k = 0; k < count; k++) {
    const want = (total * k) / (count - 1);
    while (i < pts.length - 1 && done + vDist(pts[i - 1], pts[i]) < want) done += vDist(pts[i - 1], pts[i++]);
    const seg = vDist(pts[i - 1], pts[i]) || 1;
    out.push(vLerp(pts[i - 1], pts[i], Math.min(1, (want - done) / seg)));
  }
  return out;
}
