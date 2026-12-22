"use client";

import { type RefObject, useEffect, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import { BufferAttribute, BufferGeometry, type Camera, type ShaderMaterial, Vector3 } from "three";
import { getJourney } from "@/lib/scene/climbView";
import { CLIMBER_HEIGHT } from "@/lib/scene/climberModel";
import { STAGE_SCALE } from "@/lib/scene/journey";
import { smoothstep } from "@/lib/scene/math";
import { FIGURE_LIMBS, climbPose, mixPose, standPose, walkPose } from "@/lib/scene/figure";
import type { Trail } from "@/lib/scene/trail";
import { type SceneUniforms, createFigureMaterial } from "./materials";

/** Height in world units: the same as the climber seen from close by. */
const REAL_SIZE = CLIMBER_HEIGHT * STAGE_SCALE;
/** From afar the figure is drawn larger than life, at this fraction of the
 *  viewing distance: about 30px on a laptop screen. */
const MAP_SIZE = 0.0175;
/** World units per walking / climbing cycle: slower than life, so the steps
 *  read while scrolling. */
const STRIDE = 5.5;
const REACH = 3.4;

/** Puts the figure on the trail in this frame's pose. */
function poseFigure(material: ShaderMaterial, camera: Camera, trail: Trail, opacity: number): void {
  const j = getJourney();
  const u = material.uniforms;
  u.uOpacity.value = opacity;
  if (opacity <= 0) return;

  here.set(...trail.at(j.trail));
  ahead.set(...trail.at(j.trail + 0.02)).sub(here);
  right.setFromMatrixColumn(camera.matrixWorld, 0);
  const distance = camera.position.distanceTo(here);
  u.uSize.value = Math.max(REAL_SIZE, distance * MAP_SIZE);
  u.uOrigin.value.copy(here);
  u.uUp.value.set(0, 1, 0);
  // The figure faces the way it is going.
  u.uRight.value.copy(right).setY(0).normalize();
  if (j.gait === "walk" && ahead.dot(right) < 0) u.uRight.value.negate();

  const covered = trail.distanceAt(j.trail);
  const moving = j.gait === "walk" ? walkPose(covered / STRIDE) : climbPose(covered / REACH);
  // Standing still with their back to the camera while it comes.
  const pose = mixPose(moving, standPose(j.frame === "end"), j.frame === "end" ? 1 : smoothstep(0, 0.12, j.firstPerson));
  pose.forEach((l, i) => {
    u.uLimbs.value[i].set(...l.from, ...l.to);
    u.uStyle.value[i].set(...l.radius, l.lamp ? 1 : 0, 0);
  });
  u.uLampOn.value = u.uNegative.value;
}

/** One quad per limb, twice: a paper halo under everything, then the ink. */
function limbGeometry(): BufferGeometry {
  const limb: number[] = [];
  const index: number[] = [];
  for (const halo of [1, 0]) {
    for (let i = 0; i < FIGURE_LIMBS; i++) {
      const v = limb.length / 4;
      for (const [x, y] of [[-1, 0], [1, 0], [-1, 1], [1, 1]]) limb.push(i, x, y, halo);
      index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
    }
  }
  const geo = new BufferGeometry();
  // Three needs a position attribute to count vertices; the shader places
  // everything from aLimb.
  geo.setAttribute("position", new BufferAttribute(new Float32Array((limb.length / 4) * 3), 3));
  geo.setAttribute("aLimb", new BufferAttribute(Float32Array.from(limb), 4));
  geo.setIndex(index);
  return geo;
}

const right = new Vector3();
const here = new Vector3();
const ahead = new Vector3();

export function ClimberFigure({
  trail,
  uniforms,
  opacity,
}: {
  trail: Trail;
  uniforms: SceneUniforms;
  /** Written by the scene each frame, before this component's useFrame. */
  opacity: RefObject<number>;
}) {
  const made = useMemo(
    () => ({ geometry: limbGeometry(), material: createFigureMaterial(uniforms, FIGURE_LIMBS) }),
    [uniforms],
  );
  useEffect(() => () => Object.values(made).forEach((x) => x.dispose()), [made]);

  useFrame(({ camera }) => poseFigure(made.material, camera, trail, opacity.current));

  return <mesh name="climber" geometry={made.geometry} material={made.material} frustumCulled={false} renderOrder={5} />;
}
