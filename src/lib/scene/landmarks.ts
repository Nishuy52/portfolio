/**
 * One striking thing per outward look (SPEC §16a): a slender aiguille with two
 * climbers on it (P2, right), a hanging ice dagger under a rock roof
 * (P4, right), and a tottering serac over the glacier far below (P5, left).
 * The other looks have the mountains and the sunrise.
 *
 * Stage metres. Each stands at about LANDMARK_BEARING from the eye that
 * looks at it: between the card and the edge of the wall, whatever the window.
 */

import { drawAiguillePair } from "./aiguillePair";
import { WALL_BREAK } from "./face";
import { type Vec3, clamp01, lerp, lerp3, normalize3, smoothstep } from "./math";
import { fbm, hash01, makeNoise2D, ridged } from "./noise";
import type { Drawing } from "./scenery";
import { type MeshLists, addGrid, emptyMesh, facetNormal, toSurface } from "./solids";
import { type StrokeArrays, StrokeBuilder } from "./strokes";

const SEED = 5757;
const n1 = makeNoise2D(SEED);
const n2 = makeNoise2D(SEED + 1);

/** Degrees either side of the way the climb faces. */
export const LANDMARK_BEARING = 84;

export type LandmarkId = "aiguille" | "ice-dagger" | "serac";

export interface Landmark {
  id: LandmarkId;
  side: "left" | "right";
  /** Box around the part that is meant to be seen. */
  min: Vec3;
  max: Vec3;
}

/** The aiguille stands on its own out over the valley. */
const NEEDLE = { x: 42, z: 2.4, top: 22.6, base: -75 } as const;
const back = -WALL_BREAK.setback;
/** The upper wall stands this much higher than its v. */
const raised = WALL_BREAK.rise;
/** The roof juts out past the right edge of the upper wall. */
const ROOF = { x: 3.75, y: raised + 26.78, z: back + 0.4 } as const;
const DAGGER = { x: 3.5, z: back + 0.8, length: 2.1, radius: 0.19 } as const;
const SERAC = { x: -30, z: back - 2.4, top: raised + 31.3, foot: raised + 20.3 } as const;

export const LANDMARKS: readonly Landmark[] = [
  { id: "aiguille", side: "right", min: [NEEDLE.x - 4, 0, NEEDLE.z - 4], max: [NEEDLE.x + 4, NEEDLE.top, NEEDLE.z + 4] },
  { id: "ice-dagger", side: "right", min: [DAGGER.x - 0.3, ROOF.y - DAGGER.length, DAGGER.z - 0.3], max: [DAGGER.x + 0.3, ROOF.y, DAGGER.z + 0.3] },
  { id: "serac", side: "left", min: [SERAC.x - 4, SERAC.foot, SERAC.z - 4], max: [SERAC.x + 4, SERAC.top, SERAC.z + 4] },
];

/** Goes on without a seam where the angle comes round again. */
const TURN = 2 * Math.PI;
function closing(radius: (h: number, a: number, y: number) => number): typeof radius {
  return (h, angle, y) => {
    const a = angle - TURN * Math.floor(angle / TURN);
    const near = smoothstep(TURN - 0.7, TURN, a);
    return near ? lerp(radius(h, a, y), radius(h, a - TURN, y), near) : radius(h, a, y);
  };
}

/** A standing shape given by its radius at each height and angle. */
function column(
  mesh: MeshLists,
  at: { x: number; z: number; from: number; to: number },
  rows: number,
  cols: number,
  girth: (h: number, a: number, y: number) => number,
  shift: (h: number) => [number, number],
  cover: (p: Vec3, n: Vec3, h: number) => Vec3,
): (h: number, a: number) => Vec3 {
  const radius = closing(girth);
  const point = (h: number, a: number): Vec3 => {
    const y = lerp(at.from, at.to, h);
    const r = radius(h, a, y);
    const [sx, sz] = shift(h);
    return [at.x + sx + Math.cos(a) * r, y, at.z + sz + Math.sin(a) * r];
  };
  addGrid(
    cols + 1,
    rows + 3,
    (i, row) => {
      const h = clamp01((row - 1) / rows);
      const a = Math.PI * 2 * (1 - i / cols);
      const p = point(h, a);
      // Closed at both ends.
      if (row === 0 || row === rows + 2) {
        const [sx, sz] = shift(h);
        return { p: [at.x + sx, p[1], at.z + sz], cover: cover(p, [0, row ? 1 : -1, 0], h) };
      }
      return { p, cover: cover(p, facetNormal(p, point(h, a - 0.06), point(Math.min(1, h + 0.012), a)), h) };
    },
    mesh,
  );
  return point;
}

/** Hatch strokes and long edges down a column. */
function inkColumn(b: StrokeBuilder, point: (h: number, a: number) => Vec3, count: number, size: number, width: number, keep: (p: Vec3, n: Vec3) => boolean, plumb = false, stepAt = 0): void {
  for (let i = 0; i < count; i++) {
    const a = Math.PI * 2 * hash01(i, 1, SEED + count);
    const h = 0.03 + 0.94 * hash01(i, 2, SEED + count);
    const p = point(h, a);
    const n = facetNormal(p, point(h, a - 0.05), point(Math.min(1, h + 0.01), a));
    if (!keep(p, n)) continue;
    const len = size * (0.5 + 1.4 * hash01(i, 3, SEED + count));
    const slant = plumb ? 0.02 : (hash01(i, 4, SEED + count) - 0.3) * 0.28;
    const pts = [0, 1, 2, 3].map((k) => {
      const q = point(Math.max(h > stepAt ? stepAt + 0.004 : 0, h - len * (k / 3)), a + slant * (k / 3));
      return q.map((v, c) => v + n[c] * width * 0.6) as Vec3;
    });
    b.add(pts, n, { width: width * (0.6 + 0.8 * hash01(i, 5, SEED + count)), rank: plumb ? -1 : 1.1 * hash01(i, 6, SEED + count) - 0.22, alpha: 0.9 });
  }
}

const isRock = (snow: number) => snow <= 0;

/** Its girth at a height, before the faces and cracks. */
function needleGirth(up: number): number {
  return 0.3 + 5.6 * (1 - up) ** 0.68 + 0.9 * smoothstep(0.9, 0.86, up) + 14 * smoothstep(0.55, 0, up) ** 2;
}

/** Slender above, with a shoulder; the plinth runs out into the valley. */
function needleRadius(_h: number, a: number, y: number): number {
  const body = needleGirth((y - NEEDLE.base) / (NEEDLE.top - NEEDLE.base));
  // Flat granite faces meeting in edges, split by a few long cracks.
  const faces = 0.8 + 0.2 * Math.abs(Math.cos(a * 2.5 + 0.8 * n1(y * 0.05, 1)));
  const step = 0.1 * n2(Math.round(a * 3) * 3.7, Math.round(y * 0.42 + a) * 1.9);
  return body * (faces + step + 0.1 * fbm(n1, a * 1.5, y * 0.12, 2));
}
const needleShift = (h: number): [number, number] => [0.9 * n1(h * 5, 7), 0.6 * n1(h * 5, 17)];

function drawAiguille(detail: number): Drawing {
  const mesh = emptyMesh();
  const b = new StrokeBuilder();
  const snowOf = (p: Vec3, n: Vec3) => -0.75 + 1.15 * Math.max(0, n[1]) + 0.55 * fbm(n2, p[0] * 0.3, p[1] * 0.22, 2);
  const point = column(mesh, { ...NEEDLE, from: NEEDLE.base, to: NEEDLE.top }, Math.round(150 / detail), Math.round(44 / detail), needleRadius, needleShift, (p, n) => [snowOf(p, n), 0, 0]);
  inkColumn(b, point, Math.round(1500 / detail), 0.018, 0.075, (p, n) => isRock(snowOf(p, n)));
  // Long cracks: what makes granite read as granite.
  for (let i = 0; i < 26; i++) {
    const a = Math.PI * 2 * hash01(i, 11, SEED);
    const h0 = 0.45 + 0.5 * hash01(i, 12, SEED);
    const pts = Array.from({ length: 9 }, (_, k): Vec3 => point(Math.max(0, h0 - 0.014 * k * (0.6 + hash01(i, 13, SEED))), a + 0.05 * n1(k * 0.7, i)));
    const n = facetNormal(pts[8], point(h0 - 0.1, a - 0.05), pts[0]);
    b.add(pts.map((p) => p.map((v, c) => v + n[c] * 0.05) as Vec3), n, { width: 0.1, alpha: 0.9 });
  }
  return { surface: toSurface(mesh), strokes: b.build() };
}

/** The skyline of the aiguille at height `y`, on the side `out`: the drawn
 *  mesh's own rows and columns, so what is on it touches it. */
export function needleEdge(y: number, out: Vec3): Vec3 {
  const [rows, cols] = [150, 44];
  const row = ((y - NEEDLE.base) / (NEEDLE.top - NEEDLE.base)) * rows;
  const at = (j: number): Vec3 => {
    const [h, high] = [j / rows, lerp(NEEDLE.base, NEEDLE.top, j / rows)];
    const [sx, sz] = needleShift(h);
    const ring = Array.from({ length: cols }, (_, i): Vec3 => {
      const a = Math.PI * 2 * (1 - i / cols);
      const r = closing(needleRadius)(h, a, high);
      return [NEEDLE.x + sx + Math.cos(a) * r, high, NEEDLE.z + sz + Math.sin(a) * r];
    });
    return ring.reduce((m, p) => (p[0] * out[0] + p[2] * out[2] > m[0] * out[0] + m[2] * out[2] ? p : m));
  };
  return lerp3(at(Math.floor(row)), at(Math.floor(row) + 1), row % 1);
}

/** The two climbers up its edge, against the sky (aiguillePair.ts). */
export function drawRopeTeam(): StrokeArrays {
  // Across the view from where P2 is climbed.
  const out = normalize3([-NEEDLE.z, 0, NEEDLE.x]);
  return drawAiguillePair((y) => needleEdge(y, out), out);
}

function drawDagger(detail: number): Drawing {
  const mesh = emptyMesh();
  const b = new StrokeBuilder();
  /* The roof: a slab of rock let into the edge of the wall. */
  const slab = (h: number, a: number) => {
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const square = (v: number) => Math.sign(v) * Math.abs(v) ** 0.45;
    const thin = 0.86 + 0.14 * Math.sin(Math.PI * h) + 0.07 * n1(a * 1.6, h * 2);
    return [ROOF.x + 0.05 * n2(h * 4, a) + square(c) * 1.15 * thin, ROOF.y + 0.75 * h ** 0.9 + 0.1 * c * h, ROOF.z + square(s) * 0.98 * thin] as Vec3;
  };
  const [nu, nv] = [Math.round(56 / detail), Math.round(12 / detail)];
  addGrid(nu + 1, nv + 3, (i, j) => {
    const a = Math.PI * 2 * (1 - i / nu);
    // Closed below and above: the first and last rows draw in to a point.
    const h = clamp01((j - 1) / nv);
    const p = slab(h, a);
    if (j === 0 || j === nv + 2) return { p: [ROOF.x, p[1] + (j ? 0.06 : 0), ROOF.z], cover: [j ? 0.5 : -1, 0, 0] };
    return { p, cover: [j > nv ? 0.35 : -1, 0, 0] };
  }, mesh);
  for (let i = 0; i < 260; i++) {
    const a = Math.PI * 2 * hash01(i, 21, SEED);
    const h = 0.1 + 0.88 * hash01(i, 22, SEED);
    const n = facetNormal(slab(h, a), slab(h, a - 0.05), slab(h + 0.02, a));
    const lift = (p: Vec3) => p.map((v, c) => v + n[c] * 0.008) as Vec3;
    const len = 0.12 + 0.3 * hash01(i, 23, SEED);
    b.add([0, 1, 2, 3].map((k) => lift(slab(Math.max(0, h - len * (k / 3)), a + 0.08 * (k / 3)))), n, { width: 0.008, rank: 1.05 * hash01(i, 24, SEED) - 0.3, alpha: 0.9 });
  }
  for (const h of [0.02, 0.97]) {
    const ring = Array.from({ length: 41 }, (_, k) => slab(h, (Math.PI * 2 * k) / 40));
    b.add(ring, [0, 0.3, 1], { width: ring.map((_, k) => 0.013 + 0.008 * n1(k * 0.6, h)), alpha: 0.95 });
  }

  /* The dagger and its lesser neighbours: long flowing ice, fused lobes. */
  const hang = (x: number, z: number, length: number, r0: number, id: number) => {
    const point = column(
      mesh,
      { x, z, from: ROOF.y - length, to: ROOF.y + 0.03 },
      Math.max(8, Math.round((length * 26) / detail)),
      Math.round(18 / detail),
      (h, a) => r0 * (0.03 + 0.97 * h ** 0.62 + 0.75 * smoothstep(0.86, 1, h)) * (1 + 0.2 * Math.cos(a * 3 + id) * smoothstep(0.1, 0.5, h) + 0.13 * n1(h * length * 5, id + 3)),
      (h) => [0.05 * n2(h * 2.2, id) * (1 - h), 0.04 * n2(h * 2.2, id + 9) * (1 - h)],
      (_p, _n, h) => [-1, 0.75 + 0.25 * h, 0],
    );
    inkColumn(b, point, Math.round(26 * length * (r0 / 0.1)), 0.13, 0.0075, () => true, true);
  };
  hang(DAGGER.x, DAGGER.z, DAGGER.length, DAGGER.radius, 1);
  for (let i = 0; i < 11; i++) {
    const t = i / 10;
    const x = ROOF.x - 1.05 + 2.1 * t;
    if (Math.abs(x - DAGGER.x) < 0.24) continue;
    hang(x, DAGGER.z - 0.12 + 0.12 * n1(i * 1.3, 4), 0.3 + 0.85 * hash01(i, 31, SEED) ** 2, 0.035 + 0.05 * hash01(i, 32, SEED), i + 5);
  }
  return { surface: toSurface(mesh), strokes: b.build() };
}

/** The glacier crossed earlier, far down on the left: metres below the lip. */
const BELOW = -105 + raised;

function drawSerac(detail: number): Drawing {
  const mesh = emptyMesh();
  const b = new StrokeBuilder();
  /* A buttress carrying a leaning tower of old ice. */
  const at = { x: SERAC.x, z: SERAC.z, from: BELOW, to: SERAC.top };
  const span = SERAC.top - BELOW;
  const shelf = (SERAC.foot - BELOW) / span;
  const isIce = (h: number) => smoothstep(shelf - 0.004, shelf + 0.004, h);
  // Broken along steep, uneven faces rather than in courses.
  const block = (y: number, a: number) => n2(Math.round(a * 2.1 + 0.11 * y) * 2.7, 1.5) + 0.6 * n2(Math.round(a * 1.3 - 0.16 * y) * 3.1, 8.5);
  const radius = (h: number, a: number, y: number) => {
    const rock = (5 + 26 * (1 - h / shelf) ** 1.1) * (0.8 + 0.4 * ridged(n1, a * 1.1, y * 0.03, 3));
    if (h < shelf) return rock;
    const t = (h - shelf) / (1 - shelf);
    // Undercut at the foot, overhanging above, broken off square on top.
    const crest = 0.8 + 0.2 * n1(Math.cos(a) * 1.7 + 3, Math.sin(a) * 1.7) * 1.6;
    return (4.2 + 1.9 * smoothstep(0, 0.5, t) + 1.1 * block(y, a) + 0.5 * n1(a * 2, y * 0.35)) * Math.sqrt(Math.max(0, 1 - (t / Math.min(1, crest)) ** 7) + 0.0004);
  };
  const shift = (h: number): [number, number] => {
    const t = Math.max(0, (h - shelf) / (1 - shelf));
    return [1.7 * t * t, 1.1 * t];
  };
  const coverOf = (p: Vec3, n: Vec3, h: number): Vec3 => {
    const ice = isIce(h);
    const flutes = -0.35 + 0.9 * Math.max(0, n[1]) + 0.5 * n1(p[0] * 0.5 + p[2] * 0.5, p[1] * 0.07);
    return [ice > 0.5 ? (h > 0.985 ? 0.6 : -1 + 1.7 * Math.max(0, n[1])) : flutes, ice, 0];
  };
  const point = column(mesh, at, Math.round(190 / detail), Math.round(52 / detail), radius, shift, coverOf);
  inkColumn(b, point, Math.round(1700 / detail), 0.02, 0.055, (p, n) => {
    const h = (p[1] - BELOW) / span;
    return h > 0 && Math.abs(h - shelf) > 0.012 && coverOf(p, n, h)[0] <= 0;
  }, false, shelf);
  // Layers of old snow in the serac, and the cracks that will let it go.
  for (let i = 0; i < 6; i++) {
    const h = shelf + (1 - shelf) * (0.1 + 0.13 * i + 0.05 * n1(i, 77));
    const pts = Array.from({ length: 33 }, (_, k) => {
      const a = (Math.PI * 2 * k) / 32;
      return point(h + 0.012 * n1(Math.cos(a) * 1.3, Math.sin(a) * 1.3 + i), a);
    });
    b.add(pts, [0.6, 0.2, 0.7], { width: pts.map((_, k) => 0.045 * smoothstep(-0.3, 0.3, n2(k * 0.3, i * 2.1))), alpha: 0.75 });
  }
  for (let i = 0; i < 26; i++) {
    const a = 0.27 * i + 0.3 * n1(i, 5);
    const pts = Array.from({ length: 28 }, (_, k) => point(shelf + (1 - shelf) * (0.07 + 0.03 * k * (0.5 + 0.5 * hash01(i, 41, SEED))), a + 0.07 * n2(k * 0.27, i)));
    b.add(pts, [0.6, 0.1, 0.8], { width: 0.06 + 0.07 * hash01(i, 42, SEED), alpha: 0.95 });
  }

  /* The glacier below: a tongue of ice winding away. */
  const reach = 240;
  const middle = (d: number) => 34 * n1(d * 0.012, 3) + d * 0.12;
  const half = (d: number) => 46 + 10 * n1(d * 0.03, 8) - d * 0.07;
  const lay = (d: number, across: number): Vec3 => {
    const z = back + 25 - middle(d) + across * half(d);
    return [-12 - d, BELOW + 3 * n1(d * 0.05, across * 2) - 0.12 * d - 5 * Math.abs(across) ** 4, z];
  };
  addGrid(Math.round(60 / detail), Math.round(24 / detail), (i, j) => {
    const p = lay((reach * i) / (Math.round(60 / detail) - 1), 1 - (2 * j) / (Math.round(24 / detail) - 1));
    return { p, cover: [0.6, 0.3 * smoothstep(0, 0.4, n1(p[0] * 0.03, p[2] * 0.04)), 0] };
  }, mesh);
  for (let i = 0; i < 90; i++) {
    const d = reach * hash01(i, 51, SEED);
    const c = -0.8 + 1.6 * hash01(i, 52, SEED);
    const w = 0.12 + 0.3 * hash01(i, 53, SEED);
    b.add([0, 1, 2, 3, 4].map((k) => {
      const p = lay(d + 3.5 * Math.sin((Math.PI * k) / 4), c + w * (k / 4 - 0.5));
      return [p[0], p[1] + 0.4, p[2]] as Vec3;
    }), [0, 1, 0], { width: 0.5 + 0.5 * hash01(i, 54, SEED), alpha: 0.85 });
  }
  return { surface: toSurface(mesh), strokes: b.build() };
}

export function drawLandmark(id: LandmarkId, detail: number): Drawing {
  if (id === "aiguille") return drawAiguille(detail);
  if (id === "ice-dagger") return drawDagger(detail);
  return drawSerac(detail);
}

