"use client";

import { type RefObject, useEffect, useMemo } from "react";
import type { Group } from "three";
import type { MountainDrawing } from "@/lib/scene/mountain";
import {
  type SceneUniforms,
  createOutlineMaterial,
  createStrokeGeometry,
  createStrokeMaterial,
  createSurfaceGeometry,
  createWashMaterial,
} from "./materials";

/** The peak as a sketch: wash, silhouette lines, pen strokes, the trail. */
export function WideMountain({
  drawing,
  uniforms,
  outlinePx,
  groupRef,
}: {
  drawing: MountainDrawing;
  uniforms: SceneUniforms;
  outlinePx: number;
  groupRef: RefObject<Group | null>;
}) {
  const made = useMemo(
    () => ({
      surface: createSurfaceGeometry(drawing.surface),
      ink: createStrokeGeometry(drawing.ink),
      trail: createStrokeGeometry(drawing.trail),
      trailBed: createStrokeGeometry(drawing.trailBed),
      eraser: createStrokeMaterial(uniforms, "wide", "bed"),
      wash: createWashMaterial(uniforms, "wide"),
      outline: createOutlineMaterial(uniforms, "wide", outlinePx),
      strokes: createStrokeMaterial(uniforms, "wide"),
      dashes: createStrokeMaterial(uniforms, "wide", "trail"),
    }),
    [drawing, uniforms, outlinePx],
  );
  useEffect(() => () => Object.values(made).forEach((x) => x.dispose()), [made]);

  return (
    <group ref={groupRef} name="wide-mountain">
      <mesh geometry={made.surface} material={made.wash} />
      <mesh geometry={made.surface} material={made.outline} />
      <mesh geometry={made.ink} material={made.strokes} renderOrder={1} />
      <mesh geometry={made.trailBed} material={made.eraser} renderOrder={2} />
      <mesh geometry={made.trail} material={made.dashes} renderOrder={3} />
    </group>
  );
}
