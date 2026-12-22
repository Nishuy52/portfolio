"use client";

import { type RefObject, useEffect, useMemo } from "react";
import { BufferAttribute, BufferGeometry, type Group } from "three";
import { drawMountainInk } from "@/lib/scene/mountainInk";
import type { Vec3 } from "@/lib/scene/math";
import type { SceneDetail } from "@/lib/scene/sceneMode";
import { StrokeBuilder, type StrokeArrays } from "@/lib/scene/strokes";
import { type Survey, surveyTerrain } from "@/lib/scene/survey";
import type { Terrain } from "@/lib/scene/terrain";
import type { Trail } from "@/lib/scene/trail";
import {
  type SceneUniforms,
  createOutlineMaterial,
  createStrokeGeometry,
  createStrokeMaterial,
  createWashMaterial,
} from "./materials";

function surveyGeometry(s: Survey): BufferGeometry {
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
      // Split each quad along its flatter diagonal: crests stay sharp.
      const flip = Math.abs(s.height[i] - s.height[i + s.nx + 1]) < Math.abs(s.height[i + 1] - s.height[i + s.nx]);
      index.set(
        flip
          ? [i, i + s.nx, i + s.nx + 1, i, i + s.nx + 1, i + 1]
          : [i, i + s.nx, i + 1, i + 1, i + s.nx, i + s.nx + 1],
        o,
      );
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(position, 3));
  geo.setAttribute("normal", new BufferAttribute(s.normal, 3));
  geo.setAttribute("aCover", new BufferAttribute(cover, 3));
  geo.setIndex(new BufferAttribute(index, 1));
  geo.computeBoundingSphere();
  return geo;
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

/** The peak as a sketch: wash, silhouette lines, pen strokes, the trail. */
export function WideMountain({
  terrain,
  trail,
  detail,
  uniforms,
  outlinePx,
  groupRef,
}: {
  terrain: Terrain;
  trail: Trail;
  detail: SceneDetail;
  uniforms: SceneUniforms;
  outlinePx: number;
  groupRef: RefObject<Group | null>;
}) {
  const made = useMemo(() => {
    const survey = surveyTerrain(terrain, detail.terrainStep);
    return {
      surface: surveyGeometry(survey),
      ink: createStrokeGeometry(drawMountainInk(survey, detail.mountain)),
      trail: createStrokeGeometry(drawTrail(trail, 0.36, 0.95)),
      trailBed: createStrokeGeometry(drawTrail(trail, 1.15, 0.8)),
      eraser: createStrokeMaterial(uniforms, "wide", true),
      wash: createWashMaterial(uniforms, "wide"),
      outline: createOutlineMaterial(uniforms, "wide", outlinePx),
      strokes: createStrokeMaterial(uniforms, "wide"),
    };
  }, [terrain, trail, detail, uniforms, outlinePx]);
  useEffect(() => () => Object.values(made).forEach((x) => x.dispose()), [made]);

  return (
    <group ref={groupRef} name="wide-mountain">
      <mesh geometry={made.surface} material={made.wash} />
      <mesh geometry={made.surface} material={made.outline} />
      <mesh geometry={made.ink} material={made.strokes} renderOrder={1} />
      <mesh geometry={made.trailBed} material={made.eraser} renderOrder={2} />
      <mesh geometry={made.trail} material={made.strokes} renderOrder={3} />
    </group>
  );
}
