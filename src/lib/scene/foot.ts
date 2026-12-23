/**
 * The ground at the foot of the climb: a ledge of trodden snow, level enough
 * for two to stand on, banked against the wall; in front of it the slope that
 * leads up here, snow between ribs of rock. Stage metres.
 */

import { type Face, ARETE_U } from "./face";
import { type Vec3, clamp01, lerp, normalize3, smoothstep } from "./math";
import { fbm, hash01, makeNoise2D, ridged } from "./noise";
import type { Drawing } from "./scenery";
import { addSheet } from "./sheet";
import { addSolid, emptyMesh, toSurface } from "./solids";
import { boulder, inkSolid } from "./stones";
import { StrokeBuilder } from "./strokes";

const SEED = 2718;
const n1 = makeNoise2D(SEED);
const n2 = makeNoise2D(SEED + 1);

const HALF_WIDTH = 13;
/** The slope runs this far down and out from the ledge. */
const REACH = 17;
/** Level ground from the wall to the lip, metres, in front of the line. */
const LEDGE = 2.7;
/** Room for the climber and a belayer beside them. */
export const LEVEL = { halfWidth: 2, depth: 2.1 } as const;

/** How far out the lip is at x. */
export function lipAt(x: number): number {
  const off = Math.max(0, Math.abs(x) - LEVEL.halfWidth);
  return LEDGE - 0.26 * off + 0.35 * n1(x * 0.42, 3.1) + 0.12 * n1(x * 1.6, 8.8);
}

/** Height of the ground at the foot. */
export function footHeightAt(x: number, z: number): number {
  const over = z - lipAt(x);
  const off = Math.max(0, Math.abs(x) - LEVEL.halfWidth);
  // Banked against the wall, trodden flat in front of it.
  const aside = 0.1 * off + 0.35 * n1(x * 0.33, 1.7) * smoothstep(0, 3, off);
  const bank = 0.16 * smoothstep(0.75, 0.05, z) + 0.05 * n2(x * 0.9, z * 0.8) * smoothstep(0, 1.4, off);
  if (over <= 0) return aside + bank;
  const rounded = over < 0.8 ? (over * over) / 1.6 : over - 0.4;
  const ribs = ridged(n2, x * 0.24 + 0.05 * over, over * 0.05 + 4, 2) - 0.5;
  return aside + bank - 1.02 * rounded + (0.9 * ribs + 0.35 * n1(x * 0.6, over * 0.5)) * smoothstep(0.4, 4, over);
}

/** Snow where > 0. */
function snowAt(x: number, z: number): number {
  const over = z - lipAt(x);
  const ribs = ridged(n2, x * 0.24 + 0.05 * Math.max(0, over), Math.max(0, over) * 0.05 + 4, 2);
  const broken = 0.35 * fbm(n1, x * 0.7, z * 0.5, 2);
  return over < 0.3 ? 0.4 + broken * 0.6 * smoothstep(1.5, 3, Math.abs(x)) - 0.75 * smoothstep(3.2, 7, Math.abs(x)) * (0.6 + broken) : 0.42 - 0.95 * smoothstep(0.52, 0.74, ribs) + broken - 0.02 * over;
}

export function drawFoot(face: Face, detail: number): Drawing {
  const mesh = emptyMesh();
  const b = new StrokeBuilder();
  const [nx, nz] = [Math.round(100 / detail), Math.round(70 / detail)];
  const xAt = (i: number) => HALF_WIDTH * (2 * (i / nx) - 1);
  /** From just inside the wall, close together on the ledge. */
  const from = (x: number) => face.hullHeightAt(Math.min(9.9, Math.max(-9.9, x)), 0.1) - 0.5;
  const zAt = (x: number, j: number) => lerp(from(x), LEDGE + REACH, (j / nz) ** 1.7);
  const slope = (x: number, z: number): Vec3 => {
    const e = 0.12;
    return normalize3([footHeightAt(x - e, z) - footHeightAt(x + e, z), 2 * e, footHeightAt(x, z - e) - footHeightAt(x, z + e)]);
  };
  // Rows run away from the viewer.
  const sheet = addSheet(nx + 3, nz + 2, (column, row) => {
    const x = xAt(Math.min(nx, Math.max(0, column - 1)));
    const z = zAt(x, nz - Math.max(0, row - 1));
    // Round its edges it goes on down.
    const under = column === 0 || column === nx + 2 || row === 0 ? 16 : 0;
    return { p: [x, footHeightAt(x, z) - under, z], cover: [snowAt(x, z), 0, 0] };
  }, mesh);
  const lay = (x: number, z: number, up = 0.012): Vec3 => {
    const i = clamp01((x / HALF_WIDTH + 1) / 2) * nx;
    const start = from(x);
    const j = nz - nz * clamp01((z - start) / (LEDGE + REACH - start)) ** (1 / 1.7);
    const [px, y, pz] = sheet.at(i + 1, j + 1);
    return [px, y + up, pz];
  };

  // Rock showing through: broken blocks along the lip and up the ribs.
  for (let i = 0; i < 90; i++) {
    const r = (k: number) => hash01(i, k, SEED);
    const x = (r(1) - 0.5) * 2 * (HALF_WIDTH - 1);
    const onLip = i < 34;
    const z = onLip ? lipAt(x) + 0.7 * (r(2) - 0.25) : lipAt(x) + 0.8 + 11 * r(2);
    // The way in, and the ground beside the climber, stay clear.
    if (z < LEDGE + 1 ? Math.abs(x) < LEVEL.halfWidth + 0.5 : snowAt(x, z) > -0.05) continue;
    const w = 0.22 + (onLip ? 0.55 : 0.9) * r(3) ** 1.7;
    const s = boulder([x, footHeightAt(x, z) - 0.45 * w, z], [w, w * (0.6 + 0.7 * r(4)), w * (0.7 + 0.5 * r(5))], 500 + i);
    addSolid(s.rings, s.tip, mesh, r(6) > 0.45, true);
    inkSolid(b, s.rings, `foot-${i}`, 1.3);
  }
  // Long strokes down the slope, on rock and in the shade of the ribs.
  for (let i = 0; i < 760 / detail; i++) {
    const r = (k: number) => hash01(i, k + 20, SEED);
    const x = (r(1) - 0.5) * 2 * HALF_WIDTH;
    const z = lipAt(x) + 0.5 + (REACH - 3) * r(2);
    const snow = snowAt(x, z) > 0;
    if (snow && r(3) > 0.22) continue;
    const long = 0.4 + 1.6 * r(4) ** 1.6;
    const lean = 0.35 * (r(5) - 0.4);
    b.add([0, 1, 2, 3].map((k) => lay(x + (lean * long * k) / 3, z + (long * k) / 3)), slope(x, z), { width: 0.012 + 0.024 * r(6) ** 2, rank: (snow ? 0.4 : -0.25) + 1.0 * r(7), alpha: snow ? 0.6 : 0.9 });
  }
  // The ledge: footprints and a few wind lines.
  for (let i = 0; i < 46; i++) {
    const r = (k: number) => hash01(i, k + 60, SEED);
    const [x, z] = [(r(1) - 0.5) * 6, 0.35 + 2 * r(2)];
    const long = 0.12 + 0.5 * r(3) ** 2;
    b.add([0, 1, 2, 3].map((k) => lay(x + long * (k / 3 - 0.5), z + 0.06 * Math.sin(k + 5 * r(4)))), [0, 1, 0], { width: 0.006 + 0.006 * r(5), alpha: 0.6 });
  }
  // Where snow meets wall.
  const seam: Vec3[] = [];
  for (let x = -ARETE_U - 2; x <= ARETE_U + 2; x += 0.12) {
    let z = face.hullHeightAt(x, 0.15);
    for (let k = 0; k < 3; k++) z = face.hullHeightAt(x, footHeightAt(x, z));
    seam.push([x, footHeightAt(x, z) + 0.012, z + 0.02]);
  }
  b.add(seam, [0, 0.5, 1], { width: seam.map((_, k) => 0.006 + 0.012 * hash01(k >> 2, 5, SEED)), alpha: 0.9 });
  return { surface: toSurface(mesh), strokes: b.build() };
}
