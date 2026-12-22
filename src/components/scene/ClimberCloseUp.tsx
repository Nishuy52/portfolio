"use client";

import { type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import type { BufferGeometry, Group, Mesh } from "three";
import type { ClimberPose } from "@/lib/scene/climberModel";
import type { Draftsman } from "@/lib/scene/draftsman";
import type { CameraPose } from "@/lib/scene/journey";
import { type SceneUniforms, createOutlineMaterial, createStrokeGeometry, createStrokeMaterial, createSurfaceGeometry, createWashMaterial } from "./materials";

export interface CloseUp {
  /** Put the climber where this frame has them. */
  show(pose: CameraPose, as: ClimberPose): void;
}

/** After the wall and the ground, sharing their depth. */
const ORDER = 17;

/**
 * The climber as the camera comes up behind them and goes through their head
 * (lib/scene/climberModel), at the foot of the wall and at the last belay.
 */
export function ClimberCloseUp({ ref, draftsman, uniforms, outlinePx }: { ref: Ref<CloseUp>; draftsman: Draftsman; uniforms: SceneUniforms; outlinePx: number }) {
  const invalidate = useThree((s) => s.invalidate);
  const group = useRef<Group>(null);
  const [drawn, setDrawn] = useState<{ pose: ClimberPose; surface: BufferGeometry; ink: BufferGeometry }[]>([]);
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
        setDrawn((all) => [...all, { pose, surface, ink }]);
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
      root.visible = pose.climber > 0;
      root.position.set(...pose.climberAt);
      for (const figure of root.children) {
        figure.visible = figure.name === as;
        // From inside, the far side of the outline would fill the frame.
        const outline = figure.children.find((m) => (m as Mesh).material === materials.outline);
        if (outline) outline.visible = pose.wide;
      }
    },
  }), [materials]);

  return (
    <group ref={group} name="climber-close-up" visible={false}>
      {drawn.map(({ pose, surface, ink }) => (
        <group key={pose} name={pose}>
          <mesh geometry={surface} material={materials.wash} renderOrder={ORDER} frustumCulled={false} />
          <mesh geometry={surface} material={materials.outline} renderOrder={ORDER + 1} frustumCulled={false} />
          <mesh geometry={ink} material={materials.strokes} renderOrder={ORDER + 2} frustumCulled={false} />
        </group>
      ))}
    </group>
  );
}
