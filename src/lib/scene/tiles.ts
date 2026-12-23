/** Splits a drawing by place, so that what is behind the viewer or out of the
 *  frame costs nothing. The tiles share the vertices; each has its own
 *  triangles. */

export interface Tile {
  index: Uint32Array;
  centre: readonly [number, number, number];
  radius: number;
}

/** Tiles on a grid of `n` x `n` over the ground plan. */
export function tilesOf(position: Float32Array, index: Uint32Array, n: number): Tile[] {
  const lo = [Infinity, Infinity];
  const hi = [-Infinity, -Infinity];
  for (let i = 0; i < position.length; i += 3) {
    for (const k of [0, 1] as const) {
      const v = position[i + 2 * k];
      if (v < lo[k]) lo[k] = v;
      if (v > hi[k]) hi[k] = v;
    }
  }
  const cell = (i: number, k: 0 | 1) => Math.min(n - 1, Math.floor(((position[index[i] * 3 + 2 * k] - lo[k]) / (hi[k] - lo[k] || 1)) * n));
  const count = new Uint32Array(n * n);
  const of = new Uint16Array(index.length / 3);
  for (let t = 0; t < of.length; t++) count[(of[t] = cell(t * 3, 0) * n + cell(t * 3, 1))] += 3;
  const lists = Array.from(count, (c) => new Uint32Array(c));
  const at = new Uint32Array(n * n);
  for (let t = 0; t < of.length; t++) {
    const list = lists[of[t]];
    for (let k = 0; k < 3; k++) list[at[of[t]]++] = index[t * 3 + k];
  }
  return lists.filter((list) => list.length).map((list) => {
    const [a, b] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (const i of list) for (let c = 0; c < 3; c++) {
      const v = position[i * 3 + c];
      if (v < a[c]) a[c] = v;
      if (v > b[c]) b[c] = v;
    }
    return { index: list, centre: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] as const, radius: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2 };
  });
}
