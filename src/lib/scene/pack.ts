/**
 * Drawings as bytes, small once zipped: numbers rounded to a grid, written as
 * how far each is from where the ones before it point, high and low bytes
 * apart. Of a pen stroke only its middle line is kept; its two edges, their
 * directions and its triangles are put back when it is read. Pure.
 */

import type { StrokeArrays } from "./strokes";

/** What each number is told from: `lag` before it, or the line through the
 *  two before it (0). */
interface Channel {
  lag: number;
}
interface Grid extends Channel {
  from: number;
  step: number;
}
type Coding =
  | { as: "grid"; length: number; parts: Grid[] }
  | { as: "unit"; length: number; parts: Channel[] }
  | { as: "index"; length: number; parts: Channel[] }
  /** Position, normal; width, rank and alpha. */
  | { as: "strokes"; length: number; position: Grid[]; normal: Channel[]; pen: Grid[] };
interface Marked {
  $: Coding;
}

/** Steps kept either side of 0 for each half of a direction. */
const UNIT = 127;
/** Steps kept over the range of each array, as powers of two. */
const BITS: Record<string, number> = { position: 16, cover: 8, firstLight: 9, pen: 8 };
const WIDTH: Record<string, number> = { position: 3, cover: 3, firstLight: 1 };

const zigzag = (v: number) => (v < 0 ? -2 * v - 1 : 2 * v);
const unzigzag = (v: number) => (v & 1 ? -(v + 1) / 2 : v / 2);

/** A direction as a point of an octahedron unfolded into a square. */
function fold(x: number, y: number, z: number): [number, number] {
  const n = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  const [u, v] = [x / n, y / n];
  const [a, b] = z < 0 ? [(1 - Math.abs(v)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (v < 0 ? -1 : 1)] : [u, v];
  return [Math.round(a * UNIT) + UNIT, Math.round(b * UNIT) + UNIT];
}
function unfold(a: number, b: number, out: Float32Array, at: number): void {
  let [x, y] = [a / UNIT - 1, b / UNIT - 1];
  const z = 1 - Math.abs(x) - Math.abs(y);
  if (z < 0) [x, y] = [(1 - Math.abs(y)) * (x < 0 ? -1 : 1), (1 - Math.abs(x)) * (y < 0 ? -1 : 1)];
  const n = Math.hypot(x, y, z);
  out[at] = x / n;
  out[at + 1] = y / n;
  out[at + 2] = z / n;
}

/** Where number `i` is expected. A stroke starts afresh at every point that
 *  is not `joined` to the one before. */
function expected(a: ArrayLike<number>, i: number, lag: number, joined?: Uint8Array): number {
  if (lag) return i >= lag ? a[i - lag] : 0;
  if (i === 0) return 0;
  return i === 1 || (joined && !(joined[i] && joined[i - 1])) ? a[i - 1] : 2 * a[i - 1] - a[i - 2];
}

class Writer {
  readonly parts: Uint8Array[] = [];
  private readonly size: (b: Uint8Array) => number;

  constructor(size: (b: Uint8Array) => number) {
    this.size = size;
  }

  /** Whole numbers, in `bytes` each, by whichever of `lags` zips smallest.
   *  Two bytes go round at 65536, and come back the same way. */
  channel(values: ArrayLike<number>, lags: readonly number[], bytes: 2 | 3, joined?: Uint8Array): Channel {
    const n = values.length;
    const tried = lags.map((lag) => {
      const out = new Uint8Array(n * bytes);
      for (let i = 0; i < n; i++) {
        const off = values[i] - expected(values, i, lag, joined);
        const d = zigzag(bytes === 2 ? ((off + 32768) & 65535) - 32768 : off);
        for (let b = 0; b < bytes; b++) out[b * n + i] = Math.floor(d / 256 ** b) & 255;
      }
      return { lag, out, size: lags.length > 1 ? this.size(out) : 0 };
    });
    const best = tried.reduce((a, b) => (b.size < a.size ? b : a));
    this.parts.push(best.out);
    return { lag: best.lag };
  }

  /** A power of two apart, on a grid through 0: whole numbers stay whole, and
   *  drawings that meet still meet. */
  grid(values: number[], bits: number, finest: number, lags: readonly number[], joined?: Uint8Array): Grid {
    const [least, most] = values.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], values.length ? [Infinity, -Infinity] : [0, 0]);
    const step = 2 ** Math.max(-finest, Math.ceil(Math.log2(Math.max(most - least, 1e-9) / (2 ** bits - 2))));
    const from = Math.floor(least / step);
    return { from, step, ...this.channel(values.map((v) => Math.round(v / step) - from), lags, 2, joined) };
  }
}

const every = (a: ArrayLike<number>, stride: number, k: number) => Array.from({ length: a.length / stride }, (_, i) => a[i * stride + k]);

function writeStrokes(w: Writer, s: StrokeArrays, finest: number): Coding {
  const points = s.position.length / 6;
  const joined = new Uint8Array(points);
  for (let i = 0; i < s.index.length; i += 6) joined[s.index[i + 2] / 2] = 1;
  w.parts.push(joined);
  const folded = Array.from({ length: points }, (_, i) => fold(s.normal[i * 6], s.normal[i * 6 + 1], s.normal[i * 6 + 2]));
  return {
    as: "strokes",
    length: points,
    position: [0, 1, 2].map((k) => w.grid(every(s.position, 6, k), BITS.position, finest, [0], joined)),
    normal: [0, 1].map((k) => w.channel(folded.map((f) => f[k]), [1], 2)),
    pen: [1, 2, 3].map((k) => w.grid(every(s.info, 8, k), BITS.pen, 16, [1])),
  };
}

function writeArray(w: Writer, name: string, a: Float32Array | Uint32Array, finest: number): Coding {
  const { length } = a;
  if (a instanceof Uint32Array) return { as: "index", length, parts: [w.channel(a, [1, 3, 6], 3)] };
  if (name === "normal") {
    const folded = Array.from({ length: length / 3 }, (_, i) => fold(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]));
    return { as: "unit", length, parts: [0, 1].map((k) => w.channel(folded.map((f) => f[k]), [1, 2], 2)) };
  }
  const width = WIDTH[name];
  if (!width) throw new Error(`No coding for "${name}"`);
  return { as: "grid", length, parts: Array.from({ length: width }, (_, k) => w.grid(every(a, width, k), BITS[name], name === "position" ? finest : 16, [0, 1, 2])) };
}

const isStrokes = (v: object): v is StrokeArrays => "direction" in v && "info" in v;
const isPlain = (v: unknown) => Array.isArray(v) || v === null || typeof v !== "object";

/** `finest`: positions are kept to 2^-finest. `size`: how big some bytes get
 *  once they are zipped. */
export function pack(drawing: unknown, finest: number, size: (b: Uint8Array) => number): Uint8Array {
  const w = new Writer(size);
  const mark = (name: string, v: unknown): unknown => {
    if (v instanceof Float32Array || v instanceof Uint32Array) return { $: writeArray(w, name, v, finest) } satisfies Marked;
    if (isPlain(v)) return v;
    if (isStrokes(v as object)) return { $: writeStrokes(w, v as StrokeArrays, finest) } satisfies Marked;
    return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, mark(k, x)]));
  };
  const head = new TextEncoder().encode(JSON.stringify(mark("", drawing)));
  const out = new Uint8Array(4 + head.length + w.parts.reduce((n, p) => n + p.length, 0));
  new DataView(out.buffer).setUint32(0, head.length, true);
  let at = 4;
  for (const p of [head, ...w.parts]) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function unpack(bytes: Uint8Array): unknown {
  let at = 4 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  const head = new TextDecoder().decode(bytes.subarray(4, at));

  const channel = ({ lag }: Channel, n: number, width: 2 | 3, joined?: Uint8Array): Int32Array => {
    const out = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const d = bytes[at + i] | (bytes[at + n + i] << 8) | (width === 3 ? bytes[at + 2 * n + i] << 16 : 0);
      const v = unzigzag(d) + expected(out, i, lag, joined);
      out[i] = width === 2 ? v & 65535 : v;
    }
    at += n * width;
    return out;
  };
  const grid = (g: Grid, n: number, joined?: Uint8Array): Float32Array => Float32Array.from(channel(g, n, 2, joined), (v) => (v + g.from) * g.step);

  const strokes = (c: Extract<Coding, { as: "strokes" }>): StrokeArrays => {
    const n = c.length;
    const joined = bytes.subarray(at, at + n);
    at += n;
    const middle = c.position.map((g) => grid(g, n, joined));
    const [a, b] = c.normal.map((q) => channel(q, n, 2));
    const pen = c.pen.map((g) => grid(g, n));
    const index = new Uint32Array(6 * joined.reduce((sum, j) => sum + j, 0));
    const out = { position: new Float32Array(6 * n), direction: new Float32Array(6 * n), normal: new Float32Array(6 * n), info: new Float32Array(8 * n), index };
    for (let i = 0, t = 0; i < n; i++) {
      const [before, after] = [joined[i] ? i - 1 : i, i + 1 < n && joined[i + 1] ? i + 1 : i];
      unfold(a[i], b[i], out.normal, 6 * i);
      out.normal.copyWithin(6 * i + 3, 6 * i, 6 * i + 3);
      for (const side of [0, 1]) {
        for (let k = 0; k < 3; k++) {
          out.position[6 * i + 3 * side + k] = middle[k][i];
          out.direction[6 * i + 3 * side + k] = middle[k][after] - middle[k][before];
        }
        out.info.set([2 * side - 1, pen[0][i], pen[1][i], pen[2][i]], 8 * i + 4 * side);
      }
      if (!joined[i]) continue;
      const v = 2 * i;
      index.set([v - 2, v - 1, v, v, v - 1, v + 1], t);
      t += 6;
    }
    return out;
  };

  const read = (c: Coding): unknown => {
    if (c.as === "strokes") return strokes(c);
    if (c.as === "index") return Uint32Array.from(channel(c.parts[0], c.length, 3));
    const n = c.length / (c.as === "unit" ? 3 : c.parts.length);
    const out = new Float32Array(c.length);
    if (c.as === "unit") {
      const [a, b] = c.parts.map((p) => channel(p, n, 2));
      for (let i = 0; i < n; i++) unfold(a[i], b[i], out, 3 * i);
    } else {
      c.parts.forEach((g, k) => grid(g, n).forEach((v, i) => (out[i * c.parts.length + k] = v)));
    }
    return out;
  };
  const unmark = (v: unknown): unknown => {
    if (isPlain(v)) return v;
    if ("$" in (v as object)) return read((v as Marked).$);
    return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, unmark(x)]));
  };
  return unmark(JSON.parse(head));
}
