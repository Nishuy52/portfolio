/**
 * The glacier crossing in first person (SPEC §16): a snow plateau from the
 * lip of the lower wall to the foot of the upper one, crevasses beside the
 * track, and the headwall ahead. Stage metres: the lip is z = 0, the walk
 * goes towards -z, the snow lies at y = WALL_BREAK.v.
 */

import { type Face, WALL_BREAK } from "./face";
import { type Vec3, lerp, normalize3, smoothstep } from "./math";
import { fbm, hash01, makeNoise2D, ridged } from "./noise";
import type { Drawing } from "./scenery";
import { addGrid, emptyMesh, spreadAxis, toSurface } from "./solids";
import { StrokeBuilder } from "./strokes";

const SEED = 8282;
const n1 = makeNoise2D(SEED);
const n2 = makeNoise2D(SEED + 1);
const BASE = WALL_BREAK.v;
const END = -WALL_BREAK.setback;

/** Height of the snow. Flat where the climber walks. */
export function snowHeightAt(x: number, z: number): number {
  const off = smoothstep(3, 14, Math.abs(x));
  return BASE + 0.1 + 0.07 * n2(x * 0.4, z * 0.3) + off * (1.1 * fbm(n1, x * 0.035, z * 0.05, 3) + 0.035 * Math.max(0, Math.abs(x) - 14));
}

export interface Crevasse {
  /** Middle, half length, half width (at the middle), metres. */
  x: number;
  z: number;
  half: number;
  gape: number;
  /** Turn from straight across the track, radians. */
  turn: number;
}

/** Open crevasses in loose families, well clear of the track. */
export const CREVASSES: readonly Crevasse[] = Array.from({ length: 44 }, (_, i): Crevasse => {
  const side = i % 2 ? 1 : -1;
  const half = 1.6 + 6.5 * hash01(i, 1, SEED) ** 1.6;
  const x = side * (3.6 + half * 0.85 + 26 * hash01(i, 2, SEED) ** 1.5);
  return { x, z: -4.5 - (WALL_BREAK.setback - 9) * hash01(i, 3, SEED), half, gape: 0.1 + 0.09 * half * (0.5 + hash01(i, 4, SEED)), turn: side * (0.1 + 0.3 * hash01(i, 5, SEED)) };
});

/** Skyline of the headwall over the glacier, metres. */
function skyline(x: number): number {
  const d = Math.abs(x - 9);
  return 58 * Math.max(0, 1 - (d / 105) ** 1.15) + 9 * (ridged(n1, x * 0.045, 5.5, 3) - 0.5) * smoothstep(0, 12, d) + 3;
}
/** The ice face in the middle of the headwall: 0 rock, 1 ice. */
function headwallIce(x: number, h: number): number {
  const mid = 4 + 0.12 * h + 2 * n1(h * 0.09, 2.2);
  const half = 7.5 - 0.05 * h + 1.6 * n1(h * 0.16, 7.7);
  return smoothstep(half + 0.7, half - 0.7, Math.abs(x - mid)) * smoothstep(7.5, 9.5, h + 1.6 * n2(x * 0.5, 3)) * smoothstep(46, 41, h);
}
/** How far the headwall stands out from its foot line; ~0 near the route,
 *  where the detailed wall takes over. */
function headwallOut(x: number, h: number): number {
  const near = smoothstep(11, 3.5, Math.hypot(x, h * 0.8));
  const ice = headwallIce(x, h);
  const ribs = (ridged(n1, x * 0.05 + 0.02 * h, h * 0.014, 3) - 0.55) * 11 + (ridged(n2, x * 0.17, h * 0.05, 3) - 0.5) * 3;
  const steps = 0.9 * n2(Math.round(x * 0.45 + 0.1 * h) * 1.7, Math.round(h * 0.3 - 0.1 * x) * 2.3);
  return lerp((ribs + steps) * (1 - 0.85 * ice) + ice * 0.8 * n1(x * 0.22, h * 0.09), 0.1 * n2(x, h), near) - 0.36 * Math.max(0, h - 7);
}
const headwallPoint = (x: number, h: number): Vec3 => [x, BASE - 0.3 + h, END + headwallOut(x, h)];

export type GlacierDrawing = Drawing;

export function drawGlacier(face: Face, detail: number): GlacierDrawing {
  const mesh = emptyMesh();
  const b = new StrokeBuilder();

  /* Snow. The first rows roll over the lip of the wall below. */
  const xs = spreadAxis(0.3 * detail, 7, 170, 1.1);
  const zs: number[] = [0, 0.12, 0.3, 0.6, 1];
  while (zs[zs.length - 1] < WALL_BREAK.setback + 2) zs.push(zs[zs.length - 1] + 0.42 * detail);
  addGrid(
    xs.length,
    zs.length,
    (i, j) => {
      const x = xs[i];
      const lip = Math.abs(x) < 4.4 ? face.hullHeightAt(x, BASE - 0.001) : -0.4;
      const z = lip * smoothstep(3, 0, zs[j]) - zs[j];
      const roll = smoothstep(0, 1, zs[j]);
      return { p: [x, lerp(BASE - 0.02, snowHeightAt(x, z), roll), z], cover: [0.6, 0.25 * smoothstep(-0.1, 0.5, n1(x * 0.05, z * 0.07)), 0] };
    },
    mesh,
  );

  /* Crevasses: a dark lens with a band of ice down its far wall. */
  for (const c of CREVASSES) {
    const N = 14;
    const [cs, sn] = [Math.cos(c.turn), Math.sin(c.turn)];
    const near: Vec3[] = [];
    const far: Vec3[] = [];
    const rows: { p: Vec3; cover: Vec3 }[][] = [[], [], [], []];
    for (let k = 0; k <= N; k++) {
      const t = (2 * k) / N - 1;
      const open = c.gape * (1 - t * t) ** 0.7 * (1 + 0.35 * n1(k * 0.7, c.x));
      const bend = 0.12 * c.half * (1 - t * t) + 0.1 * n2(k * 0.6, c.z);
      const at = (off: number): Vec3 => {
        const [lx, lz] = [t * c.half, -bend + off];
        const [x, z] = [c.x + lx * cs - lz * sn, c.z + lx * sn + lz * cs];
        return [x, snowHeightAt(x, z) + 0.02, z];
      };
      [open, -0.45 * open, -0.45 * open, -open].forEach((off, r) => rows[r].push({ p: at(off), cover: r < 2 ? [-1, 0, 1] : [-1, 1, 0] }));
      near.push(at(open + 0.02));
      far.push(at(-open - 0.02));
    }
    // Two flat strips: dark, then ice.
    for (const pair of [0, 2]) addGrid(N + 1, 2, (i, j) => ({ p: rows[pair + j][i].p, cover: rows[pair][i].cover }), mesh);
    const press = (w: number) => Array.from({ length: N + 1 }, (_, k) => w * (0.35 + 0.65 * Math.sin((Math.PI * k) / N)));
    b.add(far, [0, 1, 0], { width: press(0.05), alpha: 0.95 });
    b.add(near, [0, 1, 0], { width: press(0.075), alpha: 0.95 });
  }

  /* Wind marks on the snow, sparse; longer and fainter further off. */
  for (let i = 0; i < 520 / detail; i++) {
    const z = -1 - (WALL_BREAK.setback - 3) * hash01(i, 11, SEED);
    const x = (hash01(i, 12, SEED) - 0.5) * (14 + 1.5 * -z);
    const len = 0.5 + 2.6 * hash01(i, 13, SEED) ** 2;
    const pts = [0, 1, 2, 3, 4].map((k): Vec3 => {
      const [px, pz] = [x + len * (k / 4 - 0.5), z + 0.16 * n1(k * 0.8, i) + 0.12 * len * (k / 4 - 0.5)];
      return [px, snowHeightAt(px, pz) + 0.02, pz];
    });
    b.add(pts, [0, 1, 0], { width: 0.02 + 0.014 * hash01(i, 14, SEED), alpha: 0.55 });
  }
  /* Long swells, as contour lines. */
  for (let i = 0; i < 26; i++) {
    const z = -3 - i * 2.4 - hash01(i, 15, SEED);
    const x0 = (hash01(i, 16, SEED) - 0.5) * 40;
    const pts: Vec3[] = [];
    for (let k = 0; k <= 16; k++) {
      const x = x0 + (k - 8) * (0.9 + 0.05 * -z);
      const pz = z + 0.9 * n2(x * 0.09, i);
      pts.push([x, snowHeightAt(x, pz) + 0.02, pz]);
    }
    b.add(pts, [0, 1, 0], { width: 0.028, alpha: 0.5 });
  }

  drawHeadwall(mesh, b, detail);
  return { surface: toSurface(mesh), strokes: b.build() };
}

function drawHeadwall(mesh: ReturnType<typeof emptyMesh>, b: StrokeBuilder, detail: number): void {
  const xs = spreadAxis(0.45 * detail, 14, 118, 1.055);
  const rows = Math.round(84 / detail);
  const normalAt = (x: number, h: number): Vec3 => {
    const e = 0.3;
    return normalize3([-(headwallOut(x + e, h) - headwallOut(x - e, h)) / (2 * e), -(headwallOut(x, h + e) - headwallOut(x, h - e)) / (2 * e), 1]);
  };
  const snowAt = (x: number, h: number, n: Vec3) =>
    headwallIce(x, h) > 0.3 ? -1 : -0.62 + 1.25 * Math.max(0, n[1]) + 0.55 * fbm(n2, x * 0.09 + 5, h * 0.13, 3) + 0.5 * smoothstep(2.4, 0, h + n1(x * 0.4, 0));
  addGrid(
    xs.length,
    rows + 1,
    (i, j) => {
      const h = skyline(xs[i]) * (j / rows) ** 1.25;
      const p = headwallPoint(xs[i], h);
      return { p, cover: [snowAt(xs[i], h, normalAt(xs[i], h)), headwallIce(xs[i], h), 0] };
    },
    mesh,
  );

  const lift = (x: number, h: number): Vec3 => {
    const p = headwallPoint(x, h);
    return [p[0], p[1], p[2] + 0.06];
  };
  // Hatching: coarse over the whole wall, finer near the route, where the
  // climber walks right up to it.
  const passes = [
    { n: 5200, wide: 105, high: 56, size: 1, width: 0.05 },
    { n: 1500, wide: 17, high: 17, size: 0.4, width: 0.022 },
    { n: 1100, wide: 6, high: 7, size: 0.17, width: 0.008 },
  ];
  passes.forEach(({ n, wide, high, size, width }, pass) => {
    for (let i = 0; i < n / detail; i++) {
      const id = i + pass * 10007;
      const x = (hash01(id, 21, SEED) - 0.5) * 2 * wide;
      const h = high * hash01(id, 22, SEED);
      if (h > skyline(x) - 0.6) continue;
      const nn = normalAt(x, h);
      const ice = headwallIce(x, h);
      if (ice > 0.3 || snowAt(x, h, nn) > -0.05) continue;
      const len = size * (0.8 + 2.4 * hash01(id, 23, SEED));
      const lean = (nn[0] > 0 ? 0.3 : -0.3) + 0.3 * (hash01(id, 24, SEED) - 0.5);
      const pts = [0, 1, 2, 3].map((k) => lift(x + lean * len * (k / 3), Math.max(0, h - len * (k / 3))));
      b.add(pts, nn, { width: width * (0.7 + 0.6 * hash01(id, 25, SEED)), rank: hash01(id, 26, SEED) * 1.1 - 0.22, alpha: 0.9 });
      // Joints now and then.
      if (hash01(id, 27, SEED) < 0.16) {
        const w = size * (0.8 + 2.2 * hash01(id, 28, SEED));
        const joint = [0, 1, 2, 3].map((k) => lift(x + w * (k / 3), h + 0.25 * size * (hash01(id, 30 + k, SEED) - 0.5)));
        b.add(joint, [0, 0, 1], { width: width * 1.5, alpha: 0.9 });
      }
    }
  });
  // Ice: long lines that keep to the same few grooves.
  for (let i = 0; i < 240; i++) {
    const x0 = -5 + 22 * hash01(i, 41, SEED);
    if (n1(x0 * 0.9, 1.5) < 0) continue;
    const h0 = 8 + 36 * hash01(i, 42, SEED);
    const run: Vec3[] = [];
    for (let k = 0; k < 8 + 16 * hash01(i, 43, SEED); k++) {
      const h = h0 - k * 0.6;
      const x = x0 + 0.12 * (h - 8) + 0.35 * n2(h * 0.12, x0);
      if (h < 7 || headwallIce(x, h) < 0.5) break;
      run.push(lift(x, h));
    }
    if (run.length > 3) b.add(run, [0, 0, 1], { width: 0.05 + 0.09 * hash01(i, 44, SEED) ** 2, alpha: 0.8 });
  }
}

/* ---------- the walk ---------- */

/** The climber's eye over the snow, metres. */
export const EYE_HEIGHT = 1.62;
/** Distance to a card while it is being read. */
export const READING_DISTANCE = 3;
const FIRST_CARD = 13;
const CARD_SPACING = 9;

/** Where card `i` of `n` stands: distance along the walk and its side. */
export function cardStand(i: number, n: number): { z: number; side: 1 | -1 } {
  const spacing = Math.min(CARD_SPACING, (WALL_BREAK.setback - FIRST_CARD - 8) / Math.max(1, n - 1));
  return { z: -FIRST_CARD - spacing * i, side: i % 2 ? 1 : -1 };
}

