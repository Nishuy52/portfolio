/**
 * A short length of rope tied round metal, stepped slowly: position-based
 * dynamics with fixed length, a smallest bend radius, contact with itself and
 * with a rod, and friction. Used offline to work out how a hitch is tied;
 * nothing calls it while the page is running (see lib/rope for the live rope).
 */

import type { Vec3 } from "./types";

export interface Hold {
  /** Point of the rope that is held, and where. */
  i: number;
  at: Vec3;
  /** 1 holds it fast; less leads it there. */
  firm?: number;
}

export interface SolverOptions {
  radius: number;
  spacing: number;
  rod: { path: readonly Vec3[]; radius: number };
  friction: number;
}

export interface StepInput {
  holds?: readonly Hold[];
  /** Pull on each end, m/step^2, and on every point. */
  ends?: [Vec3, Vec3];
  gravity?: number;
  /** Smallest bend radius away from the metal, and on it. */
  bend: number;
  bendOnRod: number;
  damping?: number;
}

export class RopeSolver {
  readonly p: Float64Array;
  private readonly q: Float64Array;
  private readonly bar: Float64Array;
  readonly n: number;
  private pairs: number[] = [];
  private touching: Uint8Array;

  constructor(start: readonly Vec3[], readonly o: SolverOptions) {
    this.n = start.length;
    this.p = Float64Array.from(start.flat());
    this.q = Float64Array.from(this.p);
    this.bar = Float64Array.from(o.rod.path.flat());
    this.touching = new Uint8Array(this.n);
  }

  points(): Vec3[] {
    return Array.from({ length: this.n }, (_, i): Vec3 => [this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]]);
  }

  step({ holds = [], ends, gravity = 3e-6, bend, bendOnRod, damping = 0.92 }: StepInput, iterations = 40) {
    const { p, q, n } = this;
    const { radius, spacing, friction } = this.o;
    const held = new Uint8Array(n);
    for (const h of holds) if ((h.firm ?? 1) >= 1) held[h.i] = 1;
    // No point may move so far in a step that it could pass through the rope.
    const limit = radius * 0.3;
    for (let i = 0; i < n; i++) {
      const e = ends && (i === 0 ? ends[0] : i === n - 1 ? ends[1] : null);
      for (let k = 0; k < 3; k++) {
        const j = i * 3 + k;
        let v = (p[j] - q[j]) * damping;
        v = Math.max(-limit, Math.min(limit, v));
        q[j] = p[j];
        p[j] += v + (e ? e[k] : 0) - (k === 1 ? gravity : 0);
      }
    }
    this.findPairs(radius * 2 + limit * 2);
    for (let it = 0; it < iterations; it++) {
      for (const h of holds) {
        const f = h.firm ?? 1;
        for (let k = 0; k < 3; k++) p[h.i * 3 + k] += (h.at[k] - p[h.i * 3 + k]) * f;
      }
      this.lengths(held, spacing, it % 2 === 0);
      this.bends(held, bend, bendOnRod);
      this.selfContact(held, friction);
      this.rodContact(held, friction);
    }
    this.lengths(held, spacing, true);
    this.lengths(held, spacing, false);
  }

  private push(i: number, j: number, want: number, held: Uint8Array, onlyIfNearer: boolean) {
    const { p } = this;
    const a = i * 3, b = j * 3;
    const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
    if (onlyIfNearer && d >= want) return;
    const wa = held[i] ? 0 : 1, wb = held[j] ? 0 : 1;
    if (wa + wb === 0) return;
    const s = (d - want) / d / (wa + wb);
    p[a] += dx * s * wa;
    p[a + 1] += dy * s * wa;
    p[a + 2] += dz * s * wa;
    p[b] -= dx * s * wb;
    p[b + 1] -= dy * s * wb;
    p[b + 2] -= dz * s * wb;
  }

  private lengths(held: Uint8Array, spacing: number, forward: boolean) {
    if (forward) for (let i = 1; i < this.n; i++) this.push(i - 1, i, spacing, held, false);
    else for (let i = this.n - 1; i > 0; i--) this.push(i - 1, i, spacing, held, false);
  }

  private bends(held: Uint8Array, bend: number, onRod: number) {
    const { spacing } = this.o;
    const chord = (r: number, k: number) => 2 * r * Math.sin((k * spacing) / 2 / r);
    for (const k of [2, 4]) {
      const free = chord(bend, k), tight = chord(onRod, k);
      for (let i = 0; i + k < this.n; i++) this.push(i, i + k, this.touching[i + k / 2] ? tight : free, held, true);
    }
  }

  private findPairs(reach: number) {
    const { p, n } = this;
    const skip = Math.ceil((Math.PI * this.o.radius * 1.2) / this.o.spacing);
    this.pairs = [];
    for (let i = 0; i < n; i++)
      for (let j = i + skip; j < n; j++) {
        const dx = p[j * 3] - p[i * 3], dy = p[j * 3 + 1] - p[i * 3 + 1], dz = p[j * 3 + 2] - p[i * 3 + 2];
        if (dx * dx + dy * dy + dz * dz < reach * reach) this.pairs.push(i, j);
      }
  }

  private selfContact(held: Uint8Array, friction: number) {
    const { p, q, pairs } = this;
    const gap = 2 * this.o.radius;
    for (let k = 0; k < pairs.length; k += 2) {
      const a = pairs[k] * 3, b = pairs[k + 1] * 3;
      const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= gap * gap || d2 < 1e-14) continue;
      const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, nz = dz / d, depth = gap - d;
      const wa = held[pairs[k]] ? 0 : 1, wb = held[pairs[k + 1]] ? 0 : 1;
      if (wa + wb === 0) continue;
      const s = depth / (wa + wb);
      p[a] -= nx * s * wa; p[a + 1] -= ny * s * wa; p[a + 2] -= nz * s * wa;
      p[b] += nx * s * wb; p[b + 1] += ny * s * wb; p[b + 2] += nz * s * wb;
      // Rope drags on rope.
      let tx = p[b] - q[b] - p[a] + q[a], ty = p[b + 1] - q[b + 1] - p[a + 1] + q[a + 1], tz = p[b + 2] - q[b + 2] - p[a + 2] + q[a + 2];
      const tn = tx * nx + ty * ny + tz * nz;
      tx -= tn * nx; ty -= tn * ny; tz -= tn * nz;
      const l = Math.sqrt(tx * tx + ty * ty + tz * tz);
      if (l < 1e-12) continue;
      const f = Math.min(1, (friction * depth) / l) / (wa + wb);
      p[a] += tx * f * wa; p[a + 1] += ty * f * wa; p[a + 2] += tz * f * wa;
      p[b] -= tx * f * wb; p[b + 1] -= ty * f * wb; p[b + 2] -= tz * f * wb;
    }
  }

  private rodContact(held: Uint8Array, friction: number) {
    const { p, q, bar, touching } = this;
    const clear = this.o.rod.radius + this.o.radius;
    for (let i = 0; i < this.n; i++) {
      const a = i * 3;
      const x = p[a], y = p[a + 1], z = p[a + 2];
      touching[i] = 0;
      if (Math.abs(z) > clear * 1.3) continue;
      let best = (clear * 1.25) ** 2, bx = 0, by = 0, bz = 0, hit = false;
      for (let j = 3; j < bar.length; j += 3) {
        const ex = bar[j] - bar[j - 3], ey = bar[j + 1] - bar[j - 2], ez = bar[j + 2] - bar[j - 1];
        const t = Math.min(1, Math.max(0, ((x - bar[j - 3]) * ex + (y - bar[j - 2]) * ey + (z - bar[j - 1]) * ez) / (ex * ex + ey * ey + ez * ez)));
        const cx = bar[j - 3] + ex * t, cy = bar[j - 2] + ey * t, cz = bar[j - 1] + ez * t;
        const d2 = (x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2;
        if (d2 < best) { best = d2; bx = cx; by = cy; bz = cz; hit = true; }
      }
      if (!hit) continue;
      touching[i] = 1;
      const d = Math.sqrt(best) || 1e-9;
      if (d >= clear || held[i]) continue;
      const nx = (x - bx) / d, ny = (y - by) / d, nz = (z - bz) / d, depth = clear - d;
      p[a] += nx * depth; p[a + 1] += ny * depth; p[a + 2] += nz * depth;
      let tx = p[a] - q[a], ty = p[a + 1] - q[a + 1], tz = p[a + 2] - q[a + 2];
      const tn = tx * nx + ty * ny + tz * nz;
      tx -= tn * nx; ty -= tn * ny; tz -= tn * nz;
      const l = Math.sqrt(tx * tx + ty * ty + tz * tz);
      if (l < 1e-12) continue;
      const f = Math.min(1, (friction * depth) / l);
      p[a] -= tx * f; p[a + 1] -= ty * f; p[a + 2] -= tz * f;
    }
  }
}
