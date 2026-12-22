"use client";

import { type RefObject, useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial, PlaneGeometry } from "three";
import { getFace, getJourney } from "@/lib/scene/climbView";
import { CHUNK_COUNT, CHUNK_HEIGHT, type FaceDetail, buildFaceChunk } from "@/lib/scene/faceMesh";
import { FACE_V } from "@/lib/scene/face";
import {
  type SceneUniforms,
  createOutlineMaterial,
  createStrokeGeometry,
  createStrokeMaterial,
  createWashMaterial,
} from "./materials";

/** Chunks further than this from the eye (metres) are not drawn. */
const VIEW_RANGE = 3.4;

/** Safari has no requestIdleCallback. */
const whenIdle = (f: () => void): (() => void) => {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(f, { timeout: 250 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(f, 30);
  return () => window.clearTimeout(id);
};

/**
 * The wall in first person. Lives in the stage group, in face metres. Built
 * chunk by chunk in idle time after the first frame, nearest to the climber
 * first, so it never delays the page.
 */
export function CloseUpFace({ detail, uniforms, outlinePx }: { detail: FaceDetail; uniforms: SceneUniforms; outlinePx: number }) {
  const invalidate = useThree((s) => s.invalidate);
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
    let cancel = () => {};
    const buildNext = () => {
      const v = getJourney().eyeV;
      left.sort((a, b) => Math.abs(middle(a) - v) - Math.abs(middle(b) - v));
      const i = left.shift();
      if (i === undefined) return;
      const c = buildFaceChunk(getFace(), i, detail);
      const surface = new BufferGeometry();
      surface.setAttribute("position", new BufferAttribute(c.position, 3));
      surface.setAttribute("normal", new BufferAttribute(c.normal, 3));
      surface.setAttribute("aCover", new BufferAttribute(c.cover, 3));
      surface.setIndex(new BufferAttribute(c.index, 1));
      surface.computeBoundingSphere();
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
      chunk.visible = Math.abs(chunk.userData.v - v) < VIEW_RANGE;
      root.add(chunk);
      if (chunk.visible) invalidate();
      cancel = whenIdle(buildNext);
    };
    cancel = whenIdle(buildNext);
    return () => {
      cancel();
      root.clear();
      made.forEach((g) => g.dispose());
    };
  }, [detail, materials, invalidate]);

  useFrame(() => {
    const v = getJourney().eyeV;
    for (const c of group.current!.children) c.visible = Math.abs(c.userData.v - v) < VIEW_RANGE;
  });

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
