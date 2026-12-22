/**
 * The glacier crossing in first person (SPEC §16): a snow plateau from the
 * lip of the lower wall to the foot of the upper one, crevasses beside the
 * track, and at the far side a snow ramp and the bergschrund
 * under the upper wall. The wall itself is the real one (faceMesh.ts), and
 * the mountain behind it the real ridge (ridge.ts). Stage metres: the lip is z = 0, the walk
 * goes towards -z, the snow lies at y = WALL_BREAK.v.
 */

import { type Face, WALL_BREAK } from "./face";
import { type Vec3, clamp, clamp01, lerp, smoothstep } from "./math";
import { fbm, hash01, makeNoise2D } from "./noise";
import { flankAt } from "./ridge";
import type { Drawing } from "./scenery";
import { addGrid, emptyMesh, spreadAxis, toSurface } from "./solids";
import { StrokeBuilder } from "./strokes";

const SEED = 8282;
const n1 = makeNoise2D(SEED);
const n2 = makeNoise2D(SEED + 1);
const BASE = WALL_BREAK.v;
const END = -WALL_BREAK.setback;

/** Where the glacier ends: the foot of the upper wall, and to either side
 *  the line along which the mountain runs back from it (ridge.ts). */
export function footZ(x: number): number {
  const d = Math.abs(x);
  return END - flankAt(d) - 7 * clamp(d - 10, 0, 14);
}
/** The bergschrund: the gap between the ice and the rock, metres. */
const schrund = (x: number) => 1.5 + (0.6 * n1(x * 0.35, 3.3) + 0.8 * n1(x * 0.13, 8.8)) * smoothstep(1, 5, Math.abs(x)) + 0.16 * n2(x * 1.7, 5) + 0.05 * Math.min(12, Math.abs(x));
/** The snow steepens into a ramp under the wall, this high and long. */
const RAMP = { rise: 1.45, length: 6.5 } as const;

/** Height of the snow. Nearly flat where the climber walks. */
export function snowHeightAt(x: number, z: number): number {
  const off = smoothstep(3, 14, Math.abs(x));
  const flat = 0.1 + 0.07 * n2(x * 0.4, z * 0.3) + off * (1.1 * fbm(n1, x * 0.035, z * 0.05, 3) + 0.035 * Math.max(0, Math.abs(x) - 14));
  const toWall = z - footZ(x);
  const ramp = clamp01((RAMP.length + 1.2 - toWall) / RAMP.length);
  return BASE + flat + RAMP.rise * (1 + 0.35 * off * n1(x * 0.2, 9)) * ramp * ramp * (3 - 2 * ramp);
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
  return { x, z: -4.5 - (WALL_BREAK.setback - 16) * hash01(i, 3, SEED), half, gape: 0.1 + 0.09 * half * (0.5 + hash01(i, 4, SEED)), turn: side * (0.1 + 0.3 * hash01(i, 5, SEED)) };
});

export type GlacierDrawing = Drawing;

export function drawGlacier(face: Face, detail: number): GlacierDrawing {
  const mesh = emptyMesh();
  const b = new StrokeBuilder();

  /* Snow. The first rows roll over the lip of the wall below. */
  const xs = spreadAxis(0.3 * detail, 11, 170, 1.1);
  // Rows by share of the way across, so that the last follows the foot of
  // the mountain; then down into the gap.
  const zs: number[] = [0, 0.12, 0.3, 0.6, 1];
  while (zs[zs.length - 1] < WALL_BREAK.setback) zs.push(Math.min(WALL_BREAK.setback, zs[zs.length - 1] + 0.42 * detail));
  const edgeZ = (x: number) => footZ(x) + schrund(x);
  addGrid(
    xs.length,
    zs.length + 1,
    (i, j) => {
      const x = xs[i];
      if (j === zs.length) return { p: [x, snowHeightAt(x, edgeZ(x)) - 2.6, edgeZ(x) - 0.12], cover: [-1, 1, 0] };
      const lip = Math.abs(x) < 4.4 ? face.hullHeightAt(x, BASE - 0.001) : -0.4;
      const z = lip * smoothstep(3, 0, zs[j]) + (edgeZ(x) * zs[j]) / WALL_BREAK.setback;
      const roll = smoothstep(0, 1, zs[j]);
      const brink = j === zs.length - 1 ? -0.1 : 0;
      return { p: [x, lerp(BASE - 0.02, snowHeightAt(x, z), roll) + brink, z], cover: [0.6, 0.25 * smoothstep(-0.1, 0.5, n1(x * 0.05, z * 0.07)), 0] };
    },
    mesh,
  );
  // It is dark down there.
  addGrid(xs.length, 2, (i, j) => ({ p: [xs[i], BASE + (j ? 0.35 : -0.5), j ? footZ(xs[i]) - 0.3 : edgeZ(xs[i])], cover: [-1, 0, 1] }), mesh);
  /* The brink, drawn, and the crack's lesser branches in the ramp. */
  for (let k = 0; k + 1 < xs.length; k += 6) {
    const run = xs.slice(k, k + 7).filter((x) => Math.abs(x) < 60);
    if (run.length < 3) continue;
    b.add(run.map((x): Vec3 => [x, snowHeightAt(x, edgeZ(x)) - 0.08, edgeZ(x)]), [0, 0.6, 0.8], { width: run.map((x, i) => (0.035 + 0.03 * hash01(k, i, SEED)) * (1 + 0.04 * Math.abs(x))), alpha: 0.95 });
  }
  for (let i = 0; i < 26; i++) {
    const x0 = (hash01(i, 61, SEED) - 0.5) * 34;
    const back = 0.5 + 3.4 * hash01(i, 62, SEED);
    const len = 0.7 + 2.4 * hash01(i, 63, SEED);
    const pts = [0, 1, 2, 3, 4, 5].map((k): Vec3 => {
      const x = x0 + len * (k / 5 - 0.5);
      const z = edgeZ(x) + back + 0.2 * n2(x * 1.3, i);
      return [x, snowHeightAt(x, z) + 0.02, z];
    });
    b.add(pts, [0, 1, 0.3], { width: 0.03 + 0.025 * hash01(i, 64, SEED), alpha: 0.85 });
  }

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

  /* Sastrugi: the wind cuts the snow in short curved lips, in patches. */
  for (let i = 0; i < 900 / detail; i++) {
    const z = -1 - (WALL_BREAK.setback - 6) * hash01(i, 11, SEED);
    const x = (hash01(i, 12, SEED) - 0.5) * (14 + 1.5 * -z);
    if (n2(x * 0.16, z * 0.13) < 0.05) continue;
    const len = 0.25 + 1.5 * hash01(i, 13, SEED) ** 2;
    const bow = 0.3 * len * (hash01(i, 17, SEED) - 0.2);
    const pts = [0, 1, 2, 3, 4, 5].map((k): Vec3 => {
      const t = k / 5 - 0.5;
      const [px, pz] = [x + len * t, z + bow * (1 - 4 * t * t) + 0.35 * len * t + 0.05 * n1(k * 0.8, i)];
      return [px, snowHeightAt(px, pz) + 0.02, pz];
    });
    const w = 0.012 + 0.014 * hash01(i, 14, SEED);
    b.add(pts, [0, 1, 0], { width: pts.map((_, k) => w * (0.3 + 0.7 * Math.sin((Math.PI * (k + 0.6)) / 6.2))), alpha: 0.6 });
  }
  /* Long swells, broken contour lines that wander with the snow. */
  for (let i = 0; i < 20; i++) {
    const z = -5 - i * 3 - 1.5 * hash01(i, 15, SEED);
    const x0 = (hash01(i, 16, SEED) - 0.5) * 60;
    const pts: Vec3[] = [];
    for (let k = 0; k <= 24; k++) {
      const x = x0 + (k - 12) * (0.6 + 0.035 * -z);
      const pz = z + 2.6 * n2(x * 0.11, i * 1.7) + 0.5 * n1(x * 0.5, i);
      pts.push([x, snowHeightAt(x, pz) + 0.02, pz]);
    }
    b.add(pts, [0, 1, 0], { width: pts.map((p, k) => 0.026 * smoothstep(-0.25, 0.35, n1(p[0] * 0.3, i * 3.1)) * Math.sin((Math.PI * (k + 0.2)) / 24.4)), alpha: 0.45 });
  }

  return { surface: toSurface(mesh), strokes: b.build() };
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
  const spacing = Math.min(CARD_SPACING, (WALL_BREAK.setback - FIRST_CARD - 13) / Math.max(1, n - 1));
  return { z: -FIRST_CARD - spacing * i, side: i % 2 ? 1 : -1 };
}

