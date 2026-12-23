/**
 * Order triangles so that neighbours follow each other (Sander, Nehab and
 * Barczak's "tipsify"): the GPU then skins most vertices once instead of
 * two or three times. Shape and winding are unchanged.
 */

/** Vertices a GPU can be relied on to remember. */
const CACHE = 20;

export function orderForCache(index: ArrayLike<number>, vertices: number): Uint32Array {
  const live = new Int32Array(vertices);
  for (let i = 0; i < index.length; i++) live[index[i]]++;
  const start = new Int32Array(vertices + 1);
  for (let v = 0; v < vertices; v++) start[v + 1] = start[v] + live[v];
  const fill = start.slice();
  const triangles = new Int32Array(index.length);
  for (let i = 0; i < index.length; i++) triangles[fill[index[i]]++] = Math.floor(i / 3);

  const stamp = new Int32Array(vertices);
  const done = new Uint8Array(index.length / 3);
  const out = new Uint32Array(index.length);
  const recent: number[] = [];
  let n = 0;
  let clock = CACHE + 1;
  let cursor = 0;
  for (let fan = vertices > 0 ? 0 : -1; fan >= 0; ) {
    const ring: number[] = [];
    for (let k = start[fan]; k < start[fan + 1]; k++) {
      const t = triangles[k];
      if (done[t]) continue;
      done[t] = 1;
      for (let c = 0; c < 3; c++) {
        const v = index[t * 3 + c];
        out[n++] = v;
        ring.push(v);
        recent.push(v);
        live[v]--;
        if (clock - stamp[v] > CACHE) stamp[v] = clock++;
      }
    }
    // On to the neighbour that will still be remembered after its own fan.
    fan = -1;
    let best = -1;
    for (const v of ring) {
      if (live[v] <= 0) continue;
      const age = clock - stamp[v];
      const score = age + 2 * live[v] <= CACHE ? age : 0;
      if (score > best) [best, fan] = [score, v];
    }
    while (fan < 0 && recent.length) {
      const v = recent.pop()!;
      if (live[v] > 0) fan = v;
    }
    while (fan < 0 && cursor < vertices) {
      if (live[cursor] > 0) fan = cursor;
      cursor++;
    }
  }
  return out;
}
