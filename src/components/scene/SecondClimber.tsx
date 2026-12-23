"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { type BufferAttribute, type BufferGeometry, type Group, Vector3 } from "three";
import { CLIMBER_HEIGHT } from "@/lib/scene/climberModel";
import type { Draftsman } from "@/lib/scene/draftsman";
import { type Vec3, lerp, smoothstep } from "@/lib/scene/math";
import type { Drawing } from "@/lib/scene/scenery";
import type { ScramblePath } from "@/lib/scene/placements";
import { type SecondRig, posable, poseSecond, secondAt } from "@/lib/scene/second";
import { type SceneUniforms, createOutlineMaterial, createStrokeGeometry, createStrokeMaterial, createSurfaceGeometry, createWashMaterial } from "./materials";

const at = new Vector3();
const scale = new Vector3();

/** Where the second is this frame. */
export interface SecondView {
  path: ScramblePath;
  /** 0..1 along it. */
  progress: number;
  /** The leader's end of the rope: the hitch on the anchor. */
  ropeTo: Vec3;
  /** What it runs by on the leader before that: hip and hand. */
  past?: readonly Vec3[];
  opacity: number;
  /** Only the poses in which they wait (reduced motion). */
  still: boolean;
}

/**
 * The second on the ridge (lib/scene/second), in the axes of the path: put it
 * in the group that carries the stage. `view` is read every frame; null, or
 * no opacity, draws nothing. Posed only when something has changed.
 */
export function SecondClimber({ draftsman, uniforms, outlinePx, view, order = 17 }: { draftsman: Draftsman; uniforms: SceneUniforms; outlinePx: number; view: () => SecondView | null; order?: number }) {
  const invalidate = useThree((s) => s.invalidate);
  const group = useRef<Group>(null);
  const posed = useRef("");
  const [drawn, setDrawn] = useState<{ rig: SecondRig; out: Drawing; surface: BufferGeometry; ink: BufferGeometry } | null>(null);
  // They come and go on their own, whatever the leader's close-up does, and
  // their outline gets finer as they get smaller.
  const own = useMemo(() => ({ ...uniforms, uClimber: { value: 0 }, uDpr: { value: 1 } }), [uniforms]);
  const live = useRef(own);
  const materials = useMemo(
    () => ({ wash: createWashMaterial(own, "climber"), outline: createOutlineMaterial(own, "climber", outlinePx), strokes: createStrokeMaterial(own, "climber") }),
    [own, outlinePx],
  );
  useEffect(() => {
    live.current = own;
  }, [own]);
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);

  useEffect(() => {
    let live = true;
    const made: BufferGeometry[] = [];
    void draftsman.request("second", {}).then((rig) => {
      if (!live) return;
      const out = posable(rig);
      const [surface, ink] = [createSurfaceGeometry(out.surface), createStrokeGeometry(out.strokes)];
      made.push(surface, ink);
      posed.current = "";
      setDrawn({ rig, out, surface, ink });
      invalidate();
    });
    return () => {
      live = false;
      made.forEach((g) => g.dispose());
      setDrawn(null);
    };
  }, [draftsman, invalidate]);

  useFrame(({ camera, gl, size }) => {
    const now = view();
    group.current!.visible = !!now && now.opacity > 0 && !!drawn;
    if (!now || !drawn || now.opacity <= 0) return;
    live.current.uClimber.value = now.opacity;
    const { position } = now.path.at(now.progress * now.path.length);
    const away = group.current!.localToWorld(at.set(...position)).distanceTo(camera.position);
    const tall = (CLIMBER_HEIGHT * group.current!.getWorldScale(scale).y * camera.projectionMatrix.elements[5] * size.height) / (2 * away);
    live.current.uDpr.value = gl.getPixelRatio() * lerp(0.3, 1, smoothstep(15, 130, tall));
    const key = [now.progress.toFixed(5), now.still, ...[...now.ropeTo, ...(now.past ?? []).flat()].map((v) => v.toFixed(3))].join();
    if (key === posed.current) return;
    posed.current = key;
    poseSecond(drawn.rig, secondAt(now.path, now.progress, now.ropeTo, now.still, now.past), drawn.out);
    for (const [geometry, names] of [[drawn.surface, ["position", "normal"]], [drawn.ink, ["position", "aDirection", "normal"]]] as const) {
      for (const name of names) (geometry.getAttribute(name) as BufferAttribute).needsUpdate = true;
    }
  });

  return (
    <group ref={group} name="second" visible={false}>
      {drawn && (
        <>
          <mesh geometry={drawn.surface} material={materials.wash} renderOrder={order} frustumCulled={false} />
          <mesh geometry={drawn.surface} material={materials.outline} renderOrder={order + 1} frustumCulled={false} />
          <mesh geometry={drawn.ink} material={materials.strokes} renderOrder={order + 2} frustumCulled={false} />
        </>
      )}
    </group>
  );
}
