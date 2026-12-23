"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { type BufferGeometry, DoubleSide, type Mesh, ShaderMaterial } from "three";
import type { Draftsman } from "@/lib/scene/draftsman";
import { type SceneUniforms, createSurfaceGeometry } from "./materials";

/** Over the wash of the wall, under its outlines and pen lines, so the
 *  drawing stays crisp in the light. */
const ORDER = 14.5;

const vertexShader = /* glsl */ `
attribute vec3 aCover;
varying float vLight;
varying vec2 vWall;
void main() {
  vLight = aCover.x;
  vWall = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const fragmentShader = /* glsl */ `
uniform vec3 uLamp;
uniform float uStrength;
varying float vLight;
varying vec2 vWall;
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  // A warm wash laid on with a loaded brush: a soft pool with two faint,
  // broken edges in it.
  float brush = (vnoise(vWall * 7.0) - 0.5) * 0.14 + (vnoise(vWall * 26.0) - 0.5) * 0.08;
  float l = vLight * (1.0 + brush);
  float pool = 0.55 * l + 0.2 * smoothstep(0.3, 0.42, l + brush) * l + 0.25 * smoothstep(0.62, 0.72, l + brush) * l;
  float a = pool * uStrength;
  if (a < 0.003) discard;
  gl_FragColor = vec4(uLamp, a);
  #include <colorspace_fragment>
}
`;

/** Never brighter than this over the rock: a wash, not a lamp shining at the
 *  reader. */
const MOST = 0.5;

/**
 * The light of the headlamps on the rock at the foot of P1 (lib/scene/
 * headlamp). It comes in with the wall. `strength` is read every frame, 0..1; nothing
 * is drawn at 0.
 */
export function HeadlampGlow({ draftsman, uniforms, strength }: { draftsman: Draftsman; uniforms: SceneUniforms; strength: () => number }) {
  const invalidate = useThree((s) => s.invalidate);
  const mesh = useRef<Mesh>(null);
  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: { uLamp: uniforms.uLamp, uStrength: { value: 0 } },
        transparent: true,
        // Laid over the wall it follows, before anyone in front of it is drawn.
        depthTest: false,
        depthWrite: false,
        side: DoubleSide,
      }),
    [uniforms],
  );
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    let made: BufferGeometry | undefined;
    let live = true;
    void draftsman.request("headlamp", {}).then((surface) => {
      if (!live) return;
      made = createSurfaceGeometry(surface);
      setGeometry(made);
      invalidate();
    });
    return () => {
      live = false;
      made?.dispose();
    };
  }, [draftsman, invalidate]);

  useFrame(() => {
    if (!mesh.current) return;
    const s = strength() * uniforms.uStage.value;
    mesh.current.visible = s > 0.004;
    (mesh.current.material as ShaderMaterial).uniforms.uStrength.value = s * MOST;
  });

  return geometry && <mesh ref={mesh} name="headlamp-glow" geometry={geometry} material={material} renderOrder={ORDER} frustumCulled={false} visible={false} />;
}
