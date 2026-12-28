"use client";

import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { type BufferGeometry, DoubleSide, Mesh, ShaderMaterial, Vector4 } from "three";
import type { Draftsman } from "@/lib/scene/draftsman";
import { LEADER_POOL } from "@/lib/scene/headlamp";
import type { LeaderLight } from "@/lib/scene/leaderLight";
import { type SceneUniforms, createSurfaceGeometry } from "./materials";

/** Over the wash of the wall, under its outlines and pen lines, so the
 *  drawing stays crisp in the light. */
const ORDER = 14.5;

const vertexShader = /* glsl */ `
attribute vec3 aCover;
uniform float uLeader;
uniform float uBelayer;
varying float vLight;
varying vec2 vWall;
void main() {
  vLight = aCover.y * uLeader + (aCover.x - aCover.y) * uBelayer;
  vWall = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const fragmentShader = /* glsl */ `
uniform vec3 uLamp;
uniform float uStrength;
/** Its bright core: middle, radius, opacity. */
uniform vec4 uCore;
/** 0 when it is only a dot, 1 when it lights the rock. */
uniform float uSoft;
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
  float away = length(vWall - uCore.xy) / uCore.z;
  // A dot from afar; the larger it gets, the softer it runs into the pool.
  float soft = uSoft;
  float spot = 1.0 - smoothstep(mix(0.5, 0.0, soft), mix(1.3, 3.4, soft), away * (1.0 + brush));
  a = mix(a, 1.0, uCore.w * spot * mix(1.0, 0.8, soft));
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
 * headlamp), seen from afar on the way in as well (lib/scene/leaderLight),
 * over the drawn cliff and the wall alike. `light` is read every frame;
 * nothing is drawn at strength 0.
 */
export function HeadlampGlow({ draftsman, uniforms, light }: { draftsman: Draftsman; uniforms: SceneUniforms; light: RefObject<LeaderLight | null> }) {
  const invalidate = useThree((s) => s.invalidate);
  const get = useThree((s) => s.get);
  const mesh = useRef<Mesh>(null);
  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: { uLamp: uniforms.uLamp, uStrength: { value: 0 }, uLeader: { value: 1 }, uBelayer: { value: 1 }, uCore: { value: new Vector4(LEADER_POOL[0], LEADER_POOL[1], 1, 0) }, uSoft: { value: 0 } },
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
    void draftsman.request("headlamp", {}).then(async (surface) => {
      if (!live) return;
      made = createSurfaceGeometry(surface);
      const { gl, scene, camera } = get();
      await gl.compileAsync(new Mesh(made, material), camera, scene);
      if (!live) return;
      setGeometry(made);
      invalidate();
    });
    return () => {
      live = false;
      made?.dispose();
    };
  }, [draftsman, material, get, invalidate]);

  useFrame(() => {
    if (!mesh.current) return;
    const now = light.current;
    mesh.current.visible = !!now && now.strength > 0.004;
    if (!now || !mesh.current.visible) return;
    mesh.current.position.set(...now.origin);
    mesh.current.scale.setScalar(now.scale);
    const u = (mesh.current.material as ShaderMaterial).uniforms;
    u.uStrength.value = now.strength * MOST;
    u.uLeader.value = now.leader;
    u.uBelayer.value = now.belayer;
    u.uCore.value.z = now.core;
    u.uCore.value.w = now.coreAlpha * now.strength;
    u.uSoft.value = now.coreSoft;
  });

  return geometry && <mesh ref={mesh} name="headlamp-glow" geometry={geometry} material={material} renderOrder={ORDER} frustumCulled={false} visible={false} />;
}
