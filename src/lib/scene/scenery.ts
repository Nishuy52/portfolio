/**
 * What the climber sees looking out (SPEC §16a): a deep valley running away
 * between ranges, drawn in the same ink and wash as the mountain. It is a
 * ring of ground around the viewer, always centred on them, so it has no
 * edge to find; climbing only sinks it (`viewerHeight`). Not real places.
 *
 * Axes match the stage: x right along the wall, y up, -z into the mountain.
 * "Left of -z" angles are positive. Metres.
 */

import { type Vec3, clamp01, lerp, normalize3, smoothstep } from "./math";
import type { Surface } from "./mountain";
import { fbm, hash01, makeNoise2D, ridged } from "./noise";
import { type MeshLists, addGrid, emptyMesh, toSurface } from "./solids";
import { type StrokeArrays, StrokeBuilder } from "./strokes";
import { VALLEY_SUNRISE, firstLightAt } from "./sun";

const SEED = 6161;
const n1 = makeNoise2D(SEED);
const n2 = makeNoise2D(SEED + 1);

/** The part of the ring any camera can turn to, radians left of -z. */
export const SCENERY_ARC = { from: (-140 * Math.PI) / 180, to: (140 * Math.PI) / 180 } as const;
const NEAR = 220;
const FAR = 9500;

/** How high the viewer is over the valley floor, at 0..1 of the climb. */
export function viewerHeight(climbed: number): number {
  return lerp(330, 1250, clamp01(climbed));
}

/** The valley runs off to the left of the wall, a little away from it. */
const AXIS = (96 * Math.PI) / 180;
const [AX, AZ] = [-Math.sin(AXIS), -Math.cos(AXIS)];

/** Distance from the valley's river line; + is the far (south) side. */
function across(x: number, z: number): [number, number] {
  const along = x * AX + z * AZ;
  const off = -x * AZ + z * AX;
  return [along, off + 420 * n1(along * 0.00042, 3.3) + 110 * n1(along * 0.0016, 9.1)];
}

/** Ground height over the valley floor. */
export function sceneryHeight(x: number, z: number): number {
  const [along, off] = across(x, z);
  const r = Math.hypot(x, z);
  // Far away the valley closes: the sun comes up over a low col there.
  const side = Math.max(smoothstep(260, 2100, Math.abs(off)), 0.62 * smoothstep(4200, 7600, Math.abs(along)));
  // Spurs come down to the river from both sides, and the ranges stand up
  // in ridges behind them, higher with distance.
  const range = ridged(n1, x * 0.00055 + 3.1, z * 0.00055 - 1.7, 4);
  const spurs = ridged(n2, x * 0.0016, z * 0.0016, 3);
  const big = 420 + 900 * range * range + 620 * smoothstep(2500, 7500, r);
  return side * (big + 330 * (spurs - 0.45)) + 26 * fbm(n2, x * 0.004, z * 0.004, 3) + 14;
}

function normalOf(x: number, z: number, e: number): Vec3 {
  return normalize3([
    -(sceneryHeight(x + e, z) - sceneryHeight(x - e, z)) / (2 * e),
    1,
    -(sceneryHeight(x, z + e) - sceneryHeight(x, z - e)) / (2 * e),
  ]);
}

function snowOf(x: number, z: number, y: number, n: Vec3): number {
  const steep = Math.hypot(n[0], n[2]) / n[1];
  return -0.75 + 1.5 * smoothstep(250, 1050, y) - 0.75 * Math.max(0, steep - 0.35) + 0.4 * fbm(n2, x * 0.002, z * 0.002, 3) + 0.25 * -n[2];
}

export interface Drawing {
  surface: Surface;
  strokes: StrokeArrays;
}

/** `detail` 1 = full; larger is coarser. */
export function drawScenery(detail: number): Drawing {
  const mesh: MeshLists = emptyMesh();
  const arc = SCENERY_ARC.to - SCENERY_ARC.from;
  const nx = Math.round(540 / detail);
  const nz = Math.round(135 / detail);
  const ringAt = (t: number) => NEAR * (FAR / NEAR) ** t;
  const place = (a: number, r: number): [number, number] => [-Math.sin(a) * r, -Math.cos(a) * r];
  addGrid(
    nx,
    nz,
    (i, j) => {
      const r = ringAt(j / (nz - 1));
      const [x, z] = place(SCENERY_ARC.to - (arc * i) / (nx - 1), r);
      const y = sceneryHeight(x, z);
      return { p: [x, y, z], cover: [snowOf(x, z, y, normalOf(x, z, r * 0.006)), 0, 0] };
    },
    mesh,
  );

  const b = new StrokeBuilder();
  const lift = (x: number, z: number, r: number): Vec3 => [x, sceneryHeight(x, z) + r * 0.0012, z];
  // Hatching down the slopes, even on the page: seeds spread in angle and in
  // log distance, strokes as long as they are far.
  const count = Math.round(19000 / (detail * detail));
  for (let i = 0; i < count; i++) {
    const r = ringAt(0.02 + 0.93 * hash01(i, 2, SEED));
    const [x, z] = place(SCENERY_ARC.from + arc * hash01(i, 1, SEED), r);
    const n = normalOf(x, z, r * 0.006);
    const steep = Math.hypot(n[0], n[2]) / n[1];
    if (steep < 0.22) continue;
    // Facing away from the viewer: hidden, or too thin to draw.
    if (n[0] * -x + n[2] * -z + n[1] * r * 0.12 < 0) continue;
    const snow = snowOf(x, z, sceneryHeight(x, z), n) > 0;
    if (snow && hash01(i, 3, SEED) > 0.35) continue;
    const len = r * (0.016 + 0.03 * hash01(i, 4, SEED));
    const l = Math.hypot(n[0], n[2]);
    const pts = [0, 1, 2, 3].map((k) => lift(x + (n[0] / l) * len * (k / 3), z + (n[2] / l) * len * (k / 3), r));
    b.add(pts, n, { width: r * (0.0011 + 0.0009 * hash01(i, 5, SEED)), rank: hash01(i, 6, SEED) * 1.1 - 0.12, alpha: snow ? 0.6 : 0.85 });
  }
  // The river, and moraine lines beside it.
  for (const [off, width] of [[0, 1], [70, 0.5], [-90, 0.5], [170, 0.35]] as const) {
    let run: Vec3[] = [];
    let widths: number[] = [];
    for (let s = -8000; s < 8000; s += 45) {
      // Solve for the point at that offset from the river line.
      let q = off;
      for (let k = 0; k < 6; k++) q += off - across(s * AX - q * AZ, s * AZ + q * AX)[1];
      const [x, z] = [s * AX - q * AZ, s * AZ + q * AX];
      const r = Math.hypot(x, z);
      const broken = off !== 0 && n2(s * 0.004, off) < 0;
      if (r < NEAR || broken) {
        b.add(run, [0, 1, 0], { width: widths, alpha: 0.8 });
        [run, widths] = [[], []];
        continue;
      }
      run.push(lift(x, z, r));
      widths.push(r * 0.0022 * width);
    }
    b.add(run, [0, 1, 0], { width: widths, alpha: 0.8 });
  }
  const surface = toSurface(mesh);
  const n = surface.position.length / 3;
  surface.firstLight = Float32Array.from({ length: n }, (_, i) =>
    firstLightAt(sceneryHeight, surface.position[i * 3], surface.position[i * 3 + 2], VALLEY_SUNRISE, { reach: 5200, steps: 9, base: 0.075, dip: 0.0001 }),
  );
  return { surface, strokes: b.build() };
}
