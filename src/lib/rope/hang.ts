/**
 * How a rope of a given length hangs between two points: a catenary, rounded
 * by the rope's own stiffness, lying on the ground where it comes down to it,
 * and straight once its ends are as far apart as it is long.
 *
 * Pure, and worked out afresh each time: nothing swings on from the last
 * call. y is up; metres.
 */

export type Point = readonly [number, number, number];

export interface HangOptions {
  /** Points along the rope, ends included. */
  points?: number;
  /** Height of the ground at (x, z). It is asked at 25 places on the way, and twice for each point. */
  ground?: (x: number, z: number) => number;
  /** Half its thickness: it lies this far over the ground. */
  radius?: number;
  /** The tightest bend it takes by its own weight. 3 cm suits a climbing rope, 1 cm thin cord, 0.3 cm Dyneema. */
  bend?: number;
}

/** Places along the way at which the ground is felt for. */
const FEELERS = 24;
/** Bends sideways of slack that lies on the ground. */
const SNAKES = 3;

const { abs, exp, log, max, min, sin, sqrt, PI } = Math;
// The built-in ones are several times slower.
const hypot = (x: number, y: number, z = 0) => sqrt(x * x + y * y + z * z);
const sinh = (x: number) => (abs(x) < 1e-3 ? x + (x * x * x) / 6 : (exp(x) - exp(-x)) / 2);
const asinh = (x: number) => (abs(x) < 1e-3 ? x - (x * x * x) / 6 : x < 0 ? -log(-x + sqrt(x * x + 1)) : log(x + sqrt(x * x + 1)));

/** z with sinh(z) / z = r, r > 1. */
function spread(r: number): number {
  let z = r < 3 ? sqrt(6 * (r - 1)) * (1 - 0.03 * min(6, r - 1)) : log(2 * r) + log(log(2 * r));
  for (let i = 0; i < 8; i++) {
    const s = sinh(z), step = (s / z - r) / ((Math.cosh(z) * z - s) / (z * z));
    z = max(1e-6, z - step);
    if (abs(step) < 1e-10) break;
  }
  return z;
}

/** A free span of a catenary: from where, its size `a`, slope at its start (as asinh), and length. */
interface Span {
  s: number;
  y: number;
  a: number;
  from: number;
  length: number;
}
/** asinh of the slope at the start of the catenary of size `a` over (d, h). */
const slopeAt = (d: number, h: number, a: number) => asinh(h / (2 * a * sinh(d / (2 * a)))) - d / (2 * a);
function spanOf(s: number, y: number, d: number, h: number, a: number): Span {
  const from = slopeAt(d, h, a);
  return { s, y, a, from, length: a * (sinh(from + d / a) - sinh(from)) };
}
/** The point `l` along a span. */
function along({ s, y, a, from }: Span, l: number): [number, number] {
  const at = asinh(sinh(from) + l / a);
  return [s + a * (at - from), y + a * (Math.cosh(at) - Math.cosh(from))];
}

/** Where a rising or falling `f` crosses nothing between `lo` and `hi`, to `close` of it. */
function root(f: (x: number) => number, lo: number, hi: number, close: number, flo = f(lo), fhi = f(hi)): number {
  let last = 0;
  for (let i = 0; i < 40; i++) {
    const mid = i % 8 === 7 ? (lo + hi) / 2 : (lo * fhi - hi * flo) / (fhi - flo), v = f(mid);
    if (abs(v) < close || hi - lo < 1e-12) return mid;
    if (v > 0 === fhi > 0) {
      [hi, fhi] = [mid, v];
      if (last === 1) flo /= 2;
      last = 1;
    } else {
      [lo, flo] = [mid, v];
      if (last === -1) fhi /= 2;
      last = -1;
    }
  }
  return (lo + hi) / 2;
}

export function hangRope(a: Point, b: Point, length: number, { points = 40, ground, radius = 0.00475, bend = 0.03 }: HangOptions = {}): [number, number, number][] {
  const n = points - 1;
  const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const far = hypot(dx, dy, dz), flat = hypot(dx, dz);
  const straight = (): [number, number, number][] => Array.from({ length: points }, (_, i) => [a[0] + (dx * i) / n, a[1] + (dy * i) / n, a[2] + (dz * i) / n]);
  if (length <= far * (1 + 1e-9) + 1e-9) return straight();

  // Everything happens in the upright plane through both ends.
  const [ux, uz] = flat > 1e-6 ? [dx / flat, dz / flat] : [1, 0];
  const d = max(flat, 1e-4);
  const size = d / (2 * spread(max(1 + 1e-12, sqrt(length * length - dy * dy) / d)));

  const s = new Float64Array(points), y = new Float64Array(points), side = new Float64Array(points);
  let spans: Span[] = [], total = 0, snake = 0, lies = [0, 0];
  const lay = (parts: Span[]) => {
    spans = parts;
    total = parts.reduce((l, p) => l + p.length, 0);
  };
  const free = () => lay([spanOf(0, 0, d, dy, size)]);

  if (!ground) free();
  else {
    // The ground itself, under the ends as well.
    const gs: number[] = [], gy: number[] = [];
    for (let i = 0; i <= FEELERS; i++) {
      // Closer together near the ends, where it comes down.
      const t = (1 - Math.cos((PI * i) / FEELERS)) / 2;
      gs.push(d * t);
      gy.push(ground(a[0] + ux * d * t, a[2] + uz * d * t) + radius - a[1]);
    }
    const groundAt = (i: number, x: number) => gy[i] + ((gy[i + 1] - gy[i]) * (x - gs[i])) / (gs[i + 1] - gs[i]);
    // Where it comes down from one end: the place it must clear the highest to reach, felt for between the others.
    const down = (c: number, from: number, top: number, way: 1 | -1): { x: number; y: number; at: number } | null => {
      const steep = (x: number, h: number) => slopeAt(max(1e-3 * d, way * (x - from)), h - top, c);
      let most = steep(d - from, from ? 0 : dy), k = -1;
      for (let i = 1; i < FEELERS; i++) {
        const v = steep(gs[i], gy[i]);
        if (v > most) [most, k] = [v, i];
      }
      if (k < 0) return null;
      let best = { x: gs[k], y: gy[k], at: k };
      for (const i of [k - 1, k]) {
        let [lo, hi] = [gs[i], gs[i + 1]];
        for (let n = 0; n < 7; n++) {
          const [u, v] = [lo + (hi - lo) * 0.382, lo + (hi - lo) * 0.618];
          if (steep(u, groundAt(i, u)) > steep(v, groundAt(i, v))) hi = v;
          else lo = u;
        }
        const x = (lo + hi) / 2, h = groundAt(i, x), v = steep(x, h);
        if (v > most) [most, best] = [v, { x, y: h, at: way > 0 ? i + 1 : i }];
      }
      return best;
    };
    // Drawn as tight as `c`: down from each end, and between those over whatever stands highest.
    const over = (c: number): Span[] => {
      const first = down(c, 0, 0, 1), last = first && down(c, d, dy, -1);
      if (!first || !last) return [spanOf(0, 0, d, dy, c)];
      if (last.x <= first.x + 1e-9) return [spanOf(0, 0, first.x, first.y, c), spanOf(first.x, first.y, d - first.x, dy - first.y, c)];
      const held = [[first.x, first.y]];
      const lies = (i: number, k: readonly number[]) => max(c, 2 * (k[0] - held[i][0]));
      for (let k = first.at; k <= last.at + 1; k++) {
        const next = k > last.at ? [last.x, last.y] : [gs[k], gy[k]];
        if (k <= last.at && (next[0] <= first.x + 1e-9 || next[0] >= last.x - 1e-9)) continue;
        while (held.length > 1) {
          const [i, j] = [held[held.length - 2], held[held.length - 1]], w = lies(held.length - 2, next);
          if (slopeAt(j[0] - i[0], j[1] - i[1], w) > slopeAt(next[0] - i[0], next[1] - i[1], w)) break;
          held.pop();
        }
        held.push(next);
      }
      return [
        spanOf(0, 0, first.x, first.y, c),
        ...held.slice(1).map((q, i) => spanOf(held[i][0], held[i][1], q[0] - held[i][0], q[1] - held[i][1], lies(i, q))),
        spanOf(last.x, last.y, d - last.x, dy - last.y, c),
      ];
    };
    const long = (c: number) => over(c).reduce((l, p) => l + p.length, 0);
    const parts = over(size);
    if (parts.length === 1) free();
    else {
      // Held up, it has more to spare than it would have hanging free: slacker.
      const least = min(size, max(d / 120, 1e-5));
      const lo = log(least);
      let hi = log(size);
      const most = long(least);
      if (most <= length) {
        lay(over(least));
        // Slack beyond that lies about on the ground.
        snake = length - total;
      }
      else {
        let fhi = long(size) - length;
        // Over a hump it can be too short even so: tighter then.
        while (fhi > 0 && hi < 12) fhi = long(exp((hi += 1))) - length;
        lay(over(exp(fhi > 0 ? hi : root((x) => long(exp(x)) - length, lo, hi, 5e-5 * length, most - length, fhi))));
      }
      lies = [spans[0].length, total - spans[spans.length - 1].length];
    }
  }

  // Points at even shares along it; what lies about takes its own share.
  let k = 0, before = 0;
  for (let i = 0; i <= n; i++) {
    let l = (i / n) * (total + snake);
    if (snake > 0) {
      const on = lies[1] - lies[0], room = on + snake;
      if (l > lies[0] + room) l -= snake;
      else if (l > lies[0]) {
        const t = (l - lies[0]) / room;
        side[i] = sin(PI * SNAKES * t) * sin(PI * t);
        l = lies[0] + on * t;
      }
    }
    while (k < spans.length - 1 && l > before + spans[k].length) before += spans[k++].length;
    [s[i], y[i]] = along(spans[k], l - before);
  }

  // Its stiffness: no bend tighter than it takes by itself. Smoothed evenly along it, ends held.
  const passes = min(40, (bend * bend) / ((length / n) * (length / n)) * 0.9);
  for (let left = passes; left > 0; left--) {
    const w = 0.25 * min(1, left);
    let [ps, py, pw] = [s[0], y[0], side[0]];
    for (let i = 1; i < n; i++) {
      const [cs, cy, cw] = [s[i], y[i], side[i]];
      s[i] += w * (ps + s[i + 1] - 2 * cs);
      y[i] += w * (py + y[i + 1] - 2 * cy);
      side[i] += w * (pw + side[i + 1] - 2 * cw);
      [ps, py, pw] = [cs, cy, cw];
    }
  }
  if (!ground) {
    // A narrow bight stands open at its foot.
    let low = 0;
    for (let i = 1; i <= n; i++) if (y[i] < y[low]) low = i;
    // The foot itself, between points.
    const step = length / n;
    let foot = low;
    if (low > 0 && low < n) {
      const c = y[low - 1] + y[low + 1] - 2 * y[low];
      if (c > 1e-12) foot = low + (y[low - 1] - y[low + 1]) / (2 * c);
      const mid = s[low] + (foot - low) * ((s[low + 1] - s[low - 1]) / 2);
      for (let i = 1; i < n; i++) {
        const u = (i - foot) * step, reach = min(foot, n - foot) * step;
        const open = 0.9 * bend * (1 - exp(-abs(u) / bend)) * exp(-abs(u) / (5 * bend)) * max(0, 1 - abs(u) / reach);
        const has = abs(s[i] - mid);
        s[i] += (u < 0 ? -1 : 1) * open * exp(-has / bend);
      }
    }
  }

  // Exactly as long as it is: a little more or less of what takes it off the straight line, or off its way over the ground.
  const lift = snake > 0 ? 0 : 1;
  const at = (g: number) => {
    let sum = 0, ls = 0, ly = 0, lw = 0;
    for (let i = 1; i <= n; i++) {
      const t = i / n, m = lift ? g : 1;
      const ns = t * d + m * (s[i] - t * d), ny = t * dy + m * (y[i] - t * dy), nw = (lift ? 1 : g) * side[i];
      sum += hypot(ns - ls, ny - ly, nw - lw);
      [ls, ly, lw] = [ns, ny, nw];
    }
    return sum;
  };
  const chord = at(0);
  const drawn = (aim: number): [number, number, number][] => {
    let hi = lift ? 1.02 : 0.3 * snake + 0.01;
    let end = at(hi);
    for (let i = 0; i < 24 && end < aim; i++) end = at((hi *= 1.5));
    const g = root((x) => at(x) - aim, 0, hi, 5e-5 * length, chord - aim, end - aim);
    return Array.from({ length: points }, (_, i) => {
      if (i === 0 || i === n) return i ? [b[0], b[1], b[2]] : [a[0], a[1], a[2]];
      const t = i / n, m = lift ? g : 1;
      const ns = t * d + m * (s[i] - t * d), nw = (lift ? 1 : g) * side[i];
      const x = a[0] + ux * ns - uz * nw, z = a[2] + uz * ns + ux * nw, h = a[1] + t * dy + m * (y[i] - t * dy);
      return [x, ground ? max(h, ground(x, z) + radius) : h, z];
    });
  };
  const out = drawn(length);
  if (!ground) return out;
  // Lifted onto the ground between the places felt for, it is not quite as long: made up for.
  let is = 0;
  for (let i = 1; i <= n; i++) is += hypot(out[i][0] - out[i - 1][0], out[i][1] - out[i - 1][1], out[i][2] - out[i - 1][2]);
  return drawn(max(far, 2 * length - is));
}
