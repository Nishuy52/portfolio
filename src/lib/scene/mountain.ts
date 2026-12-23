/**
 * The whole wide mountain as typed arrays, ready to upload: surface, pen
 * work and the trail. Pure, so it runs in the drawing worker (drawing.ts).
 */

import { createFace } from "./face";
import { footLines } from "./footLines";
import type { Vec3 } from "./math";
import { type InkDetail, drawMountainInk } from "./mountainInk";
import { type StrokeArrays, StrokeBuilder } from "./strokes";
import { type Survey, drawnTerrain, isSplitFromCorner, surveyTerrain } from "./survey";
import { WIDE_LIGHT, firstLightAt } from "./sun";
import { type Terrain, createTerrain } from "./terrain";
import { type Trail, type TrailTrace, keyOf, traceTrail, trailFrom } from "./trail";

/** A shaded surface; `cover` is snow, ice, hollow (see the wash shader). */
export interface Surface {
  position: Float32Array;
  normal: Float32Array;
  cover: Float32Array;
  /** Height of the sun, radians, when it first reaches each point (sun.ts);
   *  for ground seen from afar. */
  firstLight?: Float32Array;
  index: Uint32Array;
}

export interface MountainDrawing {
  surface: Surface;
  ink: StrokeArrays;
  trail: StrokeArrays;
  /** Wider dashes under the trail that clear the hatching for it. */
  trailBed: StrokeArrays;
  trace: TrailTrace;
}

export function drawMountain(terrainStep: number, detail: InkDetail): MountainDrawing {
  const terrain = createTerrain();
  const survey = surveyTerrain(terrain, terrainStep);
  const trace = traceTrail(drawnTerrain(survey));
  const trail = trailFrom(trace);
  const foot = trail.at(keyOf("foot"));
  return {
    surface: { ...surveySurface(survey), firstLight: firstLightOn(survey, terrain) },
    ink: drawMountainInk(survey, detail, { foot, belay: trail.at(keyOf("last-belay")) }, footLines(createFace(), foot)),
    trail: drawTrail(trail, 0.36, 0.95),
    trailBed: drawTrail(trail, 1.15, 0.8),
    trace,
  };
}

function surveySurface(s: Survey): Surface {
  const n = s.nx * s.nz;
  const position = new Float32Array(n * 3);
  const cover = new Float32Array(n * 3);
  for (let j = 0, i = 0; j < s.nz; j++) {
    for (let k = 0; k < s.nx; k++, i++) {
      position.set([s.xs[k], s.height[i], s.zs[j]], i * 3);
      cover.set([s.snow[i], s.ice[i], 0], i * 3);
    }
  }
  const index = new Uint32Array((s.nx - 1) * (s.nz - 1) * 6);
  for (let j = 0, o = 0; j < s.nz - 1; j++) {
    for (let k = 0; k < s.nx - 1; k++, o += 6) {
      const i = j * s.nx + k;
      const flip = isSplitFromCorner(s, i);
      index.set(
        flip
          ? [i, i + s.nx, i + s.nx + 1, i, i + s.nx + 1, i + 1]
          : [i, i + s.nx, i + 1, i + 1, i + s.nx, i + s.nx + 1],
        o,
      );
    }
  }
  return { position, normal: s.normal, cover, index };
}

function firstLightOn(s: Survey, terrain: Terrain): Float32Array {
  const out = new Float32Array(s.nx * s.nz);
  for (let j = 0, i = 0; j < s.nz; j++) {
    for (let k = 0; k < s.nx; k++, i++) out[i] = firstLightAt(terrain.heightAt, s.xs[k], s.zs[j], WIDE_LIGHT, { reach: 150, steps: 14, base: 0.12, dip: 0.0024 });
  }
  return out;
}

/** The route: a faint dashed line from the valley to the summit. */
function drawTrail(trail: Trail, width: number, alpha: number): StrokeArrays {
  const b = new StrokeBuilder();
  // Dashes of even length over the ground, however steep it is.
  const DASH = 2.1;
  const GAP = 1.7;
  let dash: Vec3[] = [];
  let covered = 0;
  trail.points.forEach((p, i) => {
    const q = trail.points[Math.max(0, i - 1)];
    // Where the line steps back behind a rib, lift the pen.
    const hop = Math.abs(p[2] - q[2]) > 4;
    covered += Math.hypot(p[0] - q[0], p[1] - q[1], hop ? 0 : p[2] - q[2]);
    if (hop) dash = [];
    if (covered % (DASH + GAP) < DASH) dash.push(p);
    else {
      b.add(dash, [0, 1, 0], { width: dash.map(() => width), alpha });
      dash = [];
    }
  });
  return b.build();
}
