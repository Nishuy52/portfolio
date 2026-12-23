/**
 * The cliff on either side of the first pitch, and the ledge going on along
 * its foot. Only for the way in: from out there the climbed wall alone would
 * stand in the picture like a pillar. From the climber's own eye none of it
 * is drawn. Stage metres.
 */

import { type Vec3, clamp, lerp, normalize3, smoothstep } from "./math";
import { footHeightAt } from "./foot";
import { fbm, hash01, makeNoise2D, ridged } from "./noise";
import type { Drawing } from "./scenery";
import { addSheet } from "./sheet";
import { emptyMesh, toSurface } from "./solids";
import { StrokeBuilder } from "./strokes";

const SEED = 6143;
const n1 = makeNoise2D(SEED);
const n2 = makeNoise2D(SEED + 1);

const HALF = 34;
const TOP = 24;
const FOOT = -2;
/** The drawing of the foot (foot.ts) ends here; this goes on from it. */
const EDGE = 13;
const REACH = 19.7;

/** How far the cliff stands out: behind the climbed wall in the middle, then
 *  ribs and corners, leaning back a little. */
function reliefAt(x: number, y: number): number {
  const off = Math.max(0, Math.abs(x) - 4.6);
  const ribs = 1.5 * (ridged(n1, x * 0.13 + 0.02 * y, y * 0.018 + 5, 2) - 0.5);
  const steps = 0.5 * (ridged(n2, x * 0.4, y * 0.11, 2) - 0.5) + 0.16 * n1(x * 1.3, y * 0.7);
  return -1.7 - 0.03 * y - 0.05 * off + (ribs + steps) * smoothstep(0, 2.5, off);
}
const groundAt = (x: number, z: number) => footHeightAt(clamp(x, -EDGE, EDGE), z) + 0.5 * n1(x * 0.21, z * 0.12 + 7) * smoothstep(EDGE, EDGE + 4, Math.abs(x));

export function drawFlanks(coarse: number): Drawing {
  const mesh = emptyMesh();
  const b = new StrokeBuilder();
  const [nx, ny] = [Math.round(120 / coarse), Math.round(40 / coarse)];
  const cliff = addSheet(nx + 1, ny + 1, (i, j) => {
    const [x, y] = [lerp(-HALF, HALF, i / nx), lerp(FOOT, TOP, j / ny)];
    return { p: [x, y, reliefAt(x, y)], cover: [-0.7, 0, 0] };
  }, mesh);
  const on = (x: number, y: number): Vec3 => {
    const p = cliff.at(((x + HALF) / (2 * HALF)) * nx, ((y - FOOT) / (TOP - FOOT)) * ny);
    return [p[0], p[1], p[2] + 0.02];
  };
  const facing = (x: number, y: number): Vec3 => {
    const e = 0.4;
    return normalize3([reliefAt(x - e, y) - reliefAt(x + e, y), reliefAt(x, y - e) - reliefAt(x, y + e), 2 * e]);
  };
  for (const side of [-1, 1]) {
    const [columns, rows] = [Math.round(26 / coarse), Math.round(40 / coarse)];
    addSheet(columns + 1, rows + 1, (i, j) => {
      const x = side > 0 ? lerp(EDGE, HALF, i / columns) : lerp(-HALF, -EDGE, i / columns);
      const z = lerp(-4, REACH, (1 - j / rows) ** 1.4);
      return { p: [x, groundAt(x, z), z], cover: [0.25 + 0.5 * fbm(n2, x * 0.35, z * 0.25, 2) - 0.03 * z, 0, 0] };
    }, mesh);
  }

  const h = (i: number, k: number) => hash01(i, k, SEED);
  const place = (i: number, k: number): [number, number] => {
    const x = lerp(4.2, HALF - 1, h(i, k) ** 1.25);
    return [h(i, k + 1) < 0.5 ? -x : x, lerp(-0.3, TOP - 2, h(i, k + 2) ** 1.3)];
  };
  // Cracks that run up the cliff, wandering, and blocks between them.
  for (let i = 0; i < 90; i++) {
    const [x, y] = place(i, 0);
    const long = 1.5 + 6 * h(i, 4) ** 1.5;
    const n = Math.ceil(long / 0.45);
    const line = Array.from({ length: n + 1 }, (_, k) => {
      const v = Math.min(TOP, y + (long * k) / n);
      return on(x + 0.5 * n2(i * 3.1, v * 0.4) + 0.1 * (h(i * 31 + k, 5) - 0.5), v);
    });
    const heavy = 0.02 + 0.03 * h(i, 6) ** 2;
    b.add(line, facing(x, y), { width: line.map((_, k) => heavy * Math.min(1, (k + 0.4) / 2, (n - k + 0.4) / 2) * (0.6 + 0.7 * h(i * 17 + k, 7))), alpha: 0.95 });
  }
  for (let i = 0; i < 620 / coarse; i++) {
    const [x, y] = place(i, 10);
    const long = 0.3 + 1.1 * h(i, 14) ** 2;
    const up = 0.35 * (h(i, 15) - 0.5);
    b.add([0, 1, 2, 3].map((k) => on(x + (long * k) / 3, y + up * k * 0.33 + 0.09 * (h(i, 16 + k) - 0.5))), facing(x, y), { width: 0.012 + 0.02 * h(i, 20), alpha: 0.9 });
  }
  // Short lines down the rock, closer together in the shade.
  for (let i = 0; i < 1200 / coarse; i++) {
    const [x, y] = place(i, 30);
    const long = 0.25 + 0.9 * h(i, 34) ** 1.5;
    const lean = 0.12 * (h(i, 35) - 0.5);
    b.add([0, 1, 2].map((k) => on(x + (lean * k) / 2, y - (long * k) / 2)), facing(x, y), { width: 0.008 + 0.014 * h(i, 36), rank: 1.15 * h(i, 37) - 0.35, alpha: 0.9 });
  }
  return { surface: toSurface(mesh), strokes: b.build() };
}
