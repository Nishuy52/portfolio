"use client";

import { type RefObject, useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { type BufferGeometry, Group, Mesh, MeshBasicMaterial, type Object3D, PlaneGeometry } from "three";
import { getJourney } from "@/lib/scene/climbView";
import { dissolveAt } from "@/lib/scene/journey";
import { CHUNK_COUNT, CHUNK_HEIGHT, type FaceDetail } from "@/lib/scene/faceMesh";
import type { Draftsman } from "@/lib/scene/draftsman";
import { FACE_V } from "@/lib/scene/face";
import {
  type SceneUniforms,
  createOutlineMaterial,
  createStrokeGeometry,
  createStrokeMaterial,
  createSurfaceGeometry,
  createWashMaterial,
} from "./materials";

/** Chunks further than this from the eye (metres) are not drawn. */
const VIEW_RANGE = 4.6;

/** Only the chunks around the climber are drawn. */
function showNear(chunks: Object3D[]): void {
  const { eyeV, firstPerson } = getJourney();
  // During a fly-in, only as far as the vignette (and its ragged edge) goes.
  const reach = (dissolveAt(firstPerson).patchRadius + 1) / 0.85 + CHUNK_HEIGHT / 2;
  for (const c of chunks) c.visible = Math.abs(c.userData.v - eyeV) < Math.min(VIEW_RANGE, reach);
}

/**
 * The wall in first person. Lives in the stage group, in face metres. Drawn
 * chunk by chunk in the drawing worker after the mountain, nearest to the
 * climber first.
 */
export function CloseUpFace({
  detail,
  draftsman,
  uniforms,
  outlinePx,
}: {
  detail: FaceDetail;
  draftsman: Draftsman;
  uniforms: SceneUniforms;
  outlinePx: number;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const get = useThree((s) => s.get);
  const group = useRef<Group>(null);
  const materials = useMemo(
    () => ({
      wash: createWashMaterial(uniforms, "close-up"),
      outline: createOutlineMaterial(uniforms, "close-up", outlinePx),
      strokes: createStrokeMaterial(uniforms, "close-up"),
    }),
    [uniforms, outlinePx],
  );
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);

  useEffect(() => {
    const root = group.current!;
    const made: { dispose(): void }[] = [];
    const left = Array.from({ length: CHUNK_COUNT }, (_, i) => i);
    const middle = (i: number) => FACE_V.from + (i + 0.5) * CHUNK_HEIGHT;
    let live = true;
    const drawNext = async () => {
      const eye = getJourney().eyeV;
      left.sort((a, b) => Math.abs(middle(a) - eye) - Math.abs(middle(b) - eye));
      const i = left.shift();
      if (i === undefined) return;
      const c = await draftsman.request("chunk", { chunk: i, detail });
      if (!live) return;
      const surface = createSurfaceGeometry(c.surface);
      const ink = createStrokeGeometry(c.strokes);
      made.push(surface, ink);
      const chunk = new Group();
      chunk.userData.v = middle(i);
      const add = (geometry: BufferGeometry, material: (typeof materials)[keyof typeof materials], order: number) => {
        const mesh = new Mesh(geometry, material);
        mesh.renderOrder = order;
        chunk.add(mesh);
      };
      add(surface, materials.wash, 11);
      add(surface, materials.outline, 12);
      add(ink, materials.strokes, 13);
      // Not shown until its shaders are compiled, or the first fly-in would
      // stop dead while they are.
      const { gl, scene, camera } = get();
      await gl.compileAsync(chunk, camera, scene);
      if (!live) return;
      showNear([chunk]);
      root.add(chunk);
      if (chunk.visible) invalidate();
      void drawNext();
    };
    void drawNext();
    return () => {
      live = false;
      root.clear();
      made.forEach((g) => g.dispose());
    };
  }, [detail, draftsman, materials, invalidate, get]);

  useFrame(() => showNear(group.current!.children));

  return <group ref={group} name="close-up-face" />;
}

/**
 * Clears the depth buffer between the two drawings, so the close-up
 * vignette is drawn over the mountain it grows out of. Only used while both
 * are visible; in full first person the depth buffer is left alone.
 */
export function DepthBreak({ meshRef }: { meshRef: RefObject<Mesh | null> }) {
  const made = useMemo(
    () => ({
      geometry: new PlaneGeometry(0.001, 0.001),
      material: new MeshBasicMaterial({ transparent: true, colorWrite: false, depthWrite: false }),
    }),
    [],
  );
  useEffect(() => () => Object.values(made).forEach((x) => x.dispose()), [made]);
  return (
    <mesh
      ref={meshRef}
      geometry={made.geometry}
      material={made.material}
      frustumCulled={false}
      renderOrder={10}
      onBeforeRender={(gl) => gl.clearDepth()}
    />
  );
}
