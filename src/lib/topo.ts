/**
 * Deterministic topographic contour lines for background texture (SPEC §3).
 *
 * A seeded height field (a few soft "peaks" plus low-frequency value noise)
 * is sampled on a coarse grid, contoured with marching squares, joined into
 * polylines and emitted as smoothed SVG path data. Same seed, same output,
 * so server and client render identical markup and the build is stable.
 * Pure: no DOM, no randomness outside the seed.
 */

export interface TopoOptions {
  /** viewBox width and height. */
  width?: number;
  height?: number;
  /** Grid cells across the width (height follows the aspect ratio). */
  cells?: number;
  /** Number of contour levels. */
  levels?: number;
}

export interface Topo {
  width: number;
  height: number;
  /** One path per level; every 4th level is an "index" contour. */
  paths: { d: string; index: boolean }[];
}

/** 32-bit FNV-1a, to turn a string seed into a number. */
function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 PRNG. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function heightField(seed: string, cols: number, rows: number): number[][] {
  const rand = rng(hashString(seed));
  const peaks = Array.from({ length: 3 + Math.floor(rand() * 3) }, () => ({
    x: rand() * 1.2 - 0.1,
    y: rand() * 1.2 - 0.1,
    r: 0.18 + rand() * 0.35,
    h: 0.5 + rand() * 0.8,
  }));
  // Low-frequency value-noise lattice for irregular, natural-looking lines.
  const N = 6;
  const lattice = Array.from({ length: (N + 1) * (N + 1) }, () => rand());
  const noise = (u: number, v: number) => {
    const x = Math.min(u, 0.9999) * N;
    const y = Math.min(v, 0.9999) * N;
    const i = Math.floor(x);
    const j = Math.floor(y);
    const fx = x - i;
    const fy = y - j;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const at = (a: number, b: number) => lattice[b * (N + 1) + a];
    const top = at(i, j) + (at(i + 1, j) - at(i, j)) * sx;
    const bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * sx;
    return top + (bottom - top) * sy;
  };
  const aspect = rows / cols;
  const field: number[][] = [];
  for (let r = 0; r <= rows; r++) {
    const row: number[] = [];
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const v = r / rows;
      let h = noise(u, v) * 0.45;
      for (const p of peaks) {
        const dx = u - p.x;
        const dy = (v - p.y) * aspect;
        h += p.h * Math.exp(-(dx * dx + dy * dy) / (p.r * p.r));
      }
      row.push(h);
    }
    field.push(row);
  }
  return field;
}

type Pt = [number, number];

/** Marching squares for one level: returns line segments in grid units. */
function segmentsAt(field: number[][], level: number): [Pt, Pt][] {
  const rows = field.length - 1;
  const cols = field[0].length - 1;
  const out: [Pt, Pt][] = [];
  const lerp = (a: number, b: number) => (level - a) / (b - a);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const tl = field[r][c];
      const tr = field[r][c + 1];
      const br = field[r + 1][c + 1];
      const bl = field[r + 1][c];
      const code = (tl > level ? 8 : 0) | (tr > level ? 4 : 0) | (br > level ? 2 : 0) | (bl > level ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const top: Pt = [c + lerp(tl, tr), r];
      const right: Pt = [c + 1, r + lerp(tr, br)];
      const bottom: Pt = [c + lerp(bl, br), r + 1];
      const left: Pt = [c, r + lerp(tl, bl)];
      const center = (tl + tr + br + bl) / 4;
      switch (code) {
        case 1:
        case 14:
          out.push([left, bottom]);
          break;
        case 2:
        case 13:
          out.push([bottom, right]);
          break;
        case 3:
        case 12:
          out.push([left, right]);
          break;
        case 4:
        case 11:
          out.push([top, right]);
          break;
        case 6:
        case 9:
          out.push([top, bottom]);
          break;
        case 7:
        case 8:
          out.push([left, top]);
          break;
        case 5: // saddle: resolve with the cell centre
          if (center > level) out.push([left, top], [bottom, right]);
          else out.push([left, bottom], [top, right]);
          break;
        case 10:
          if (center > level) out.push([left, bottom], [top, right]);
          else out.push([left, top], [bottom, right]);
          break;
      }
    }
  }
  return out;
}

const key = ([x, y]: Pt) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`;

/** Join segments that share endpoints into polylines. */
function joinSegments(segs: [Pt, Pt][]): Pt[][] {
  const byEnd = new Map<string, number[]>();
  segs.forEach(([a, b], i) => {
    for (const p of [a, b]) {
      const k = key(p);
      const list = byEnd.get(k);
      if (list) list.push(i);
      else byEnd.set(k, [i]);
    }
  });
  const used = new Uint8Array(segs.length);
  const lines: Pt[][] = [];
  const extend = (line: Pt[]) => {
    for (;;) {
      const end = line[line.length - 1];
      const next = (byEnd.get(key(end)) ?? []).find((i) => !used[i]);
      if (next === undefined) return;
      used[next] = 1;
      const [a, b] = segs[next];
      line.push(key(a) === key(end) ? b : a);
    }
  };
  segs.forEach(([a, b], i) => {
    if (used[i]) return;
    used[i] = 1;
    const line: Pt[] = [a, b];
    extend(line);
    line.reverse();
    extend(line);
    lines.push(line);
  });
  return lines;
}

const fmt = (n: number) => String(Math.round(n * 10) / 10);

/** Polyline -> smoothed path data (quadratic curves through midpoints). */
function toPath(line: Pt[], sx: number, sy: number): string {
  const pts = line.map(([x, y]) => [x * sx, y * sy] as Pt);
  if (pts.length < 3) return `M${fmt(pts[0][0])} ${fmt(pts[0][1])}L${fmt(pts[1][0])} ${fmt(pts[1][1])}`;
  let d = `M${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += `Q${fmt(pts[i][0])} ${fmt(pts[i][1])} ${fmt(mx)} ${fmt(my)}`;
  }
  const last = pts[pts.length - 1];
  d += `L${fmt(last[0])} ${fmt(last[1])}`;
  return d;
}

const cache = new Map<string, Topo>();

export function generateTopo(seed: string, options: TopoOptions = {}): Topo {
  const { width = 1200, height = 800, cells = 40, levels = 12 } = options;
  const cacheKey = `${seed}|${width}|${height}|${cells}|${levels}`;
  const hit = cache.get(cacheKey);
  if (hit) return hit;

  const cols = cells;
  const rows = Math.max(2, Math.round((cells * height) / width));
  const field = heightField(seed, cols, rows);
  let min = Infinity;
  let max = -Infinity;
  for (const row of field) for (const h of row) {
    if (h < min) min = h;
    if (h > max) max = h;
  }
  const sx = width / cols;
  const sy = height / rows;
  const paths: Topo["paths"] = [];
  for (let l = 1; l <= levels; l++) {
    const level = min + ((max - min) * l) / (levels + 1);
    const lines = joinSegments(segmentsAt(field, level)).filter((line) => line.length >= 3);
    if (lines.length === 0) continue;
    paths.push({ d: lines.map((line) => toPath(line, sx, sy)).join(""), index: l % 4 === 0 });
  }
  const topo = { width, height, paths };
  cache.set(cacheKey, topo);
  return topo;
}

/** Seeds served as /topo/<seed>.svg: one per climb segment and case study. */
export const TOPO_SEEDS: readonly string[] = [
  "base",
  "p1",
  "p2",
  "p3",
  "p4",
  "p5",
  "glacier",
  "on-lead",
  "still-climbing",
  "case",
];

/** Standalone SVG document for a seed, black strokes for use as a mask. */
export function topoSvg(seed: string): string {
  const topo = generateTopo(seed);
  const paths = topo.paths
    .map((p) => `<path d="${p.d}"${p.index ? ' stroke-width="2.6"' : ""}/>`)
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${topo.width} ${topo.height}" ` +
    `preserveAspectRatio="xMidYMid slice" fill="none" stroke="#000" stroke-width="1.5" ` +
    `stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`
  );
}
