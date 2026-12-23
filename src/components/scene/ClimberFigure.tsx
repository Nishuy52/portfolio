"use client";

import { type RefObject, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { BufferAttribute, BufferGeometry, type Camera, type Group, type ShaderMaterial, Vector3 } from "three";
import { getJourney } from "@/lib/scene/climbView";
import { CLIMBER_HEIGHT } from "@/lib/scene/climberModel";
import { STAGE_SCALE } from "@/lib/scene/journey";
import { iconAt } from "@/lib/scene/icon";
import type { Vec3 } from "@/lib/scene/math";
import { FIGURE_LIMBS, type Limb, walkPose } from "@/lib/scene/figure";
import { type Trail, keyOf } from "@/lib/scene/trail";
import { type SceneUniforms, createFigureMaterial } from "./materials";

/** Height in world units: that of the climber seen from close by. */
const REAL_SIZE = CLIMBER_HEIGHT * STAGE_SCALE;

/** Written by the scene each frame, before the figures are posed. */
export interface FigureView {
  opacity: number;
  /** Times life size (iconScale). */
  scale: number;
  /** The ground they stand on is drawn: they come after it. */
  onStage: boolean;
  /** The second's feet, in the world; null while they are not there. */
  second: Vec3 | null;
}

/** Where the second's icon stands: at their feet, and as the two get larger
 *  than life further back down the ridge, so that they stay apart. */
function behind(trail: Trail, second: Vec3, scale: number): void {
  const at = keyOf("last-belay");
  const leader = trail.at(at);
  const gap = Math.hypot(...second.map((v, i) => v - leader[i]));
  const back = (metres: number) => {
    let k = at;
    while (k > at - 1 && trail.distanceAt(at) - trail.distanceAt(k) < metres) k -= 0.004;
    return trail.at(k);
  };
  const [near, far] = [back(gap), back(gap * scale)];
  here.set(...(second.map((v, i) => v + far[i] - near[i]) as Vec3));
}

/** Puts a figure on the trail in this frame's pose. */
function poseFigure(material: ShaderMaterial, camera: Camera, trail: Trail, { opacity, scale, second }: FigureView, isSecond: boolean): void {
  const j = getJourney();
  const u = material.uniforms;
  u.uOpacity.value = isSecond && !second ? 0 : opacity;
  if (u.uOpacity.value <= 0) return;

  if (isSecond) {
    behind(trail, second!, scale);
    u.uSize.value = REAL_SIZE * scale;
    u.uOrigin.value.copy(here);
    u.uRight.value.setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize().negate();
    setLimbs(u, walkPose(0.14, false));
    u.uLampOn.value = 0;
    return;
  }

  right.setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();
  const icon = iconAt(j, trail, [right.x, right.y, right.z]);
  u.uSize.value = REAL_SIZE * scale;
  u.uOrigin.value.set(...icon.feet);
  u.uUp.value.set(0, 1, 0);
  u.uRight.value.set(...icon.right);
  setLimbs(u, icon.limbs);
  u.uLampOn.value = u.uNegative.value;
}

function setLimbs(u: ShaderMaterial["uniforms"], pose: readonly Limb[]): void {
  pose.forEach((l, i) => {
    u.uLimbs.value[i].set(...l.from, ...l.to);
    u.uStyle.value[i].set(...l.radius, l.lamp ? 1 : 0, 0);
  });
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

export function ClimberFigure({
  trail,
  uniforms,
  view,
}: {
  trail: Trail;
  uniforms: SceneUniforms;
  view: RefObject<FigureView>;
}) {
  const made = useMemo(
    () => ({ geometry: limbGeometry(), leader: createFigureMaterial(uniforms, FIGURE_LIMBS), second: createFigureMaterial(uniforms, FIGURE_LIMBS) }),
    [uniforms],
  );
  useEffect(() => () => Object.values(made).forEach((x) => x.dispose()), [made]);

  const group = useRef<Group>(null);
  useFrame(({ camera }) => {
    // The stage and its wall are drawn at 6 to 16.
    for (const mesh of group.current!.children) mesh.renderOrder = view.current.onStage ? 16.5 : 5;
    poseFigure(made.leader, camera, trail, view.current, false);
    poseFigure(made.second, camera, trail, view.current, true);
  });

  return (
    <group ref={group}>
      <mesh name="climber" geometry={made.geometry} material={made.leader} frustumCulled={false} renderOrder={5} />
      <mesh name="climber-second" geometry={made.geometry} material={made.second} frustumCulled={false} renderOrder={5} />
    </group>
  );
}
