/**
 * Fewer triangles for the same shape: edges are collapsed cheapest first
 * (Garland and Heckbert's quadric error), so flat palm and straight finger
 * lose the most and tips and webbing the least. For closed surfaces.
 */

export interface TriangleMesh {
  positions: number[];
  index: number[];
}

/** `longest`: no edge grows past this, so that bends and patterns that live
 *  on the vertices keep enough of them. `seat` puts a new vertex on the
 *  true surface; `outward` is that surface's normal near a point. */
export function decimate(mesh: TriangleMesh, target: number, longest: number, seat: (p: [number, number, number]) => void, outward: (x: number, y: number, z: number) => readonly [number, number, number]): TriangleMesh {
  const p = Float64Array.from(mesh.positions);
  const count = p.length / 3;
  let index = Uint32Array.from(mesh.index);
  const Q = new Float64Array(count * 10);
  const normal = (a: number, b: number, c: number): [number, number, number, number] => {
    const [ux, uy, uz] = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]];
    const [vx, vy, vz] = [p[c * 3] - p[a * 3], p[c * 3 + 1] - p[a * 3 + 1], p[c * 3 + 2] - p[a * 3 + 2]];
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(x, y, z);
    return l > 0 ? [x / l, y / l, z / l, l] : [0, 0, 0, 0];
  };
  for (let t = 0; t < index.length; t += 3) {
    const [x, y, z, area] = normal(index[t], index[t + 1], index[t + 2]);
    const a = index[t] * 3;
    const d = -(x * p[a] + y * p[a + 1] + z * p[a + 2]);
    const q = [x * x, x * y, x * z, x * d, y * y, y * z, y * d, z * z, z * d, d * d];
    for (let c = 0; c < 3; c++) for (let k = 0; k < 10; k++) Q[index[t + c] * 10 + k] += q[k] * area;
  }
  const error = (a: number, b: number, [x, y, z]: readonly number[]) => {
    const q = (k: number) => Q[a * 10 + k] + Q[b * 10 + k];
    return q(0) * x * x + 2 * q(1) * x * y + 2 * q(2) * x * z + 2 * q(3) * x + q(4) * y * y + 2 * q(5) * y * z + 2 * q(6) * y + q(7) * z * z + 2 * q(8) * z + q(9);
  };

  for (let pass = 0; pass < 40 && index.length / 3 > target; pass++) {
    const around: number[][] = Array.from({ length: count }, () => []);
    for (let t = 0; t < index.length; t += 3) for (let c = 0; c < 3; c++) around[index[t + c]].push(t);
    const edges: { a: number; b: number; cost: number; at: [number, number, number] }[] = [];
    for (let t = 0; t < index.length; t += 3)
      for (let c = 0; c < 3; c++) {
        const [a, b] = [index[t + c], index[t + ((c + 1) % 3)]];
        if (a > b) continue; // Closed: the other triangle has it the other way.
        const at: [number, number, number] = [(p[a * 3] + p[b * 3]) / 2, (p[a * 3 + 1] + p[b * 3 + 1]) / 2, (p[a * 3 + 2] + p[b * 3 + 2]) / 2];
        const length = Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
        // Among equals the shortest, which keeps triangles well shaped.
        edges.push({ a, b, at, cost: error(a, b, at) + 1e-9 * length * length });
      }
    edges.sort((e, f) => e.cost - f.cost);
    const touched = new Uint8Array(count);
    const into = Uint32Array.from({ length: count }, (_, i) => i);
    let left = index.length / 3 - target;
    // A share at a time, so that costs stay up to date.
    for (const { a, b, at } of edges.slice(0, Math.ceil(edges.length * 0.4))) {
      if (left <= 0) break;
      const ring = new Set([...around[a], ...around[b]]);
      const near = new Set<number>();
      for (const t of ring) for (let c = 0; c < 3; c++) near.add(index[t + c]);
      if ([...near].some((v) => touched[v])) continue;
      // Exactly two shared neighbours, or the surface would pinch.
      const of = (v: number) => new Set(around[v].flatMap((t) => [index[t], index[t + 1], index[t + 2]]));
      const [na, nb] = [of(a), of(b)];
      if ([...na].filter((v) => v !== a && v !== b && nb.has(v)).length !== 2) continue;
      seat(at);
      if ([...near].some((v) => v !== a && v !== b && Math.hypot(p[v * 3] - at[0], p[v * 3 + 1] - at[1], p[v * 3 + 2] - at[2]) > longest)) continue;
      const has = (t: number, v: number) => index[t] === v || index[t + 1] === v || index[t + 2] === v;
      const kept = [...ring].filter((t) => !(has(t, a) && has(t, b)));
      const before = kept.map((t) => normal(index[t], index[t + 1], index[t + 2]));
      const old = [a, b].map((v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
      for (const v of [a, b]) p.set(at, v * 3);
      const turned = kept.some((t, i) => {
        const [x, y, z, area] = normal(index[t], index[t + 1], index[t + 2]);
        if (area < 1e-9 || x * before[i][0] + y * before[i][1] + z * before[i][2] < 0.6) return true;
        const [q, r, s] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
        const o = outward((p[q] + p[r] + p[s]) / 3, (p[q + 1] + p[r + 1] + p[s + 1]) / 3, (p[q + 2] + p[r + 2] + p[s + 2]) / 3);
        return x * o[0] + y * o[1] + z * o[2] < 0.35;
      });
      if (turned) {
        [a, b].forEach((v, i) => p.set(old[i], v * 3));
        continue;
      }
      for (let k = 0; k < 10; k++) Q[a * 10 + k] += Q[b * 10 + k];
      into[b] = a;
      for (const v of near) touched[v] = 1;
      left -= 2;
    }
    const next: number[] = [];
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [into[index[t]], into[index[t + 1]], into[index[t + 2]]];
      if (a !== b && b !== c && a !== c) next.push(a, b, c);
    }
    if (next.length === index.length) break;
    index = Uint32Array.from(next);
  }

  const ids = new Map<number, number>();
  const positions: number[] = [];
  const out = Array.from(index, (v) => {
    let id = ids.get(v);
    if (id === undefined) {
      ids.set(v, (id = positions.length / 3));
      positions.push(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
    }
    return id;
  });
  return { positions, index: out };
}
