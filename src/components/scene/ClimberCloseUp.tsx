"use client";

import { type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import type { BufferGeometry, Group, Mesh } from "three";
import { getTimeOfDay } from "@/lib/timeOfDay";
import { getJourney } from "@/lib/scene/climbView";
import type { ClimberPose } from "@/lib/scene/climberModel";
import type { Draftsman } from "@/lib/scene/draftsman";
import { headlampStrength } from "@/lib/scene/headlamp";
import type { Party } from "@/lib/scene/party";
import type { CameraPose } from "@/lib/scene/journey";
import { smoothstep } from "@/lib/scene/math";
import { HeadlampGlow } from "./HeadlampGlow";
import { type SceneUniforms, createOutlineMaterial, createStrokeGeometry, createStrokeMaterial, createSurfaceGeometry, createWashMaterial } from "./materials";

export interface CloseUp {
  /** Put the climber where this frame has them. */
  show(pose: CameraPose, as: ClimberPose): void;
}

/** After the wall and the ground, sharing their depth. */
const ORDER = 17;

/** The headlamps light the rock at the foot of the wall as it is drawn, and
 *  for the reader until they have climbed out of it. */
function lampStrength(): number {
  const { frame, ground, eye, firstPerson } = getJourney();
  if (frame !== "approach" || ground !== "lower-wall" || firstPerson <= 0) return 0;
  return headlampStrength(getTimeOfDay()) * smoothstep(3, 1.9, eye[1]);
}

/**
 * The people as the camera comes up behind the leader and goes through their
 * head (lib/scene/party): leader and belayer at the foot of the wall, the
 * leader alone at the last belay.
 */
export function ClimberCloseUp({ ref, draftsman, uniforms, outlinePx }: { ref: Ref<CloseUp>; draftsman: Draftsman; uniforms: SceneUniforms; outlinePx: number }) {
  const invalidate = useThree((s) => s.invalidate);
  const group = useRef<Group>(null);
  const [drawn, setDrawn] = useState<{ pose: ClimberPose; surface: BufferGeometry; ink: BufferGeometry; inside: Party["inside"] }[]>([]);
  const materials = useMemo(
    () => ({ wash: createWashMaterial(uniforms, "climber"), outline: createOutlineMaterial(uniforms, "climber", outlinePx), strokes: createStrokeMaterial(uniforms, "climber") }),
    [uniforms, outlinePx],
  );
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);

  useEffect(() => {
    let live = true;
    const made: BufferGeometry[] = [];
    for (const pose of ["reach", "belay"] as const) {
      void draftsman.request("climber", { pose }).then((d) => {
        if (!live) return;
        const [surface, ink] = [createSurfaceGeometry(d.surface), createStrokeGeometry(d.strokes)];
        made.push(surface, ink);
        setDrawn((all) => [...all, { pose, surface, ink, inside: d.inside }]);
        invalidate();
      });
    }
    return () => {
      live = false;
      made.forEach((g) => g.dispose());
      setDrawn([]);
    };
  }, [draftsman, invalidate]);

  useImperativeHandle(ref, () => ({
    show(pose, as) {
      const root = group.current!;
      // At the belay their arm would swing across the view from inside.
      root.visible = pose.climber > 0 && (as === "reach" || pose.wide);
      // At the foot they are drawn where they stand (lib/scene/party).
      if (as === "belay") root.position.set(...pose.climberAt);
      else root.position.set(0, 0, 0);
      for (const figure of root.children) {
        figure.visible = figure.name === as;
        // From inside, the far side of the outline would fill the frame.
        const outline = figure.children.find((m) => (m as Mesh).material === materials.outline);
        if (outline) outline.visible = pose.wide;
        // Nor may the face, in front of the camera there.
        for (const m of figure.children as Mesh[]) {
          const { surface, strokes } = figure.userData as Party["inside"];
          m.geometry.setDrawRange(0, pose.wide ? Infinity : m.material === materials.strokes ? strokes : surface);
        }
      }
    },
  }), [materials]);

  return (
    <>
      <HeadlampGlow draftsman={draftsman} uniforms={uniforms} strength={lampStrength} />
      <group ref={group} name="climber-close-up" visible={false}>
        {drawn.map(({ pose, surface, ink, inside }) => (
          <group key={pose} name={pose} userData={inside}>
            <mesh geometry={surface} material={materials.wash} renderOrder={ORDER} frustumCulled={false} />
            <mesh geometry={surface} material={materials.outline} renderOrder={ORDER + 1} frustumCulled={false} />
            <mesh geometry={ink} material={materials.strokes} renderOrder={ORDER + 2} frustumCulled={false} />
          </group>
        ))}
      </group>
    </>
  );
}
