/**
 * The gear's look (lib/gear/style) for a whole stop drawn at once: colours
 * come per vertex, and each moving part has its place and turn in uniforms.
 */

import { BackSide, Color, DoubleSide, ShaderMaterial } from "three";
import { GEAR_LIGHT, INK, PAPER, outlineFragment, toonFragment } from "@/lib/gear/style";

const bones = /* glsl */ `
attribute float bone;
// w: 1 shown, 0 not there.
uniform vec4 uPlace[BONES];
uniform vec4 uTurn[BONES];
vec3 turned(vec3 v) {
  vec4 q = uTurn[int(bone)];
  return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
}
vec3 placed(vec3 v) {
  vec4 p = uPlace[int(bone)];
  return p.w > 0.5 ? p.xyz + turned(v) : vec3(0.0);
}
`;

const toonVertex = /* glsl */ `
${bones}
attribute vec3 tint;
attribute vec3 weave;
// Metal, hatching, woven.
attribute vec3 look;
varying vec3 vNormal;
varying vec3 vView;
varying vec2 vUv;
varying vec3 uColor;
varying float uMetal;
varying float uHatch;
varying float uWeave;
varying vec3 uWeaveColor;
void main() {
  vec4 world = modelMatrix * vec4(placed(position), 1.0);
  vNormal = normalize(mat3(modelMatrix) * turned(normal));
  vView = cameraPosition - world.xyz;
  vUv = uv;
  uColor = tint;
  uWeaveColor = weave;
  uMetal = look.x;
  uHatch = look.y;
  uWeave = look.z;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const outlineVertex = /* glsl */ `
${bones}
attribute vec3 outlineNormal;
uniform float uWidth;
void main() {
  vec4 mv = modelViewMatrix * vec4(placed(position), 1.0);
  mv.xyz += normalize(normalMatrix * turned(outlineNormal)) * uWidth * max(-mv.z, 0.05);
  gl_Position = projectionMatrix * mv;
}
`;

const creaseVertex = /* glsl */ `
${bones}
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(placed(position), 1.0);
}
`;

export interface RigMaterials {
  toon: ShaderMaterial;
  outline: ShaderMaterial;
  crease: ShaderMaterial;
  /** Four numbers a bone. */
  place: Float32Array;
  turn: Float32Array;
}

export function rigMaterials(count: number): RigMaterials {
  const place = new Float32Array(count * 4), turn = new Float32Array(count * 4);
  const defines = { BONES: count };
  const pose = { uPlace: { value: place }, uTurn: { value: turn } };
  const ink = { value: new Color(INK) };
  return {
    place,
    turn,
    toon: new ShaderMaterial({
      defines,
      vertexShader: toonVertex,
      fragmentShader: toonFragment("varying"),
      // Some parts are open: one setting for all of them keeps this one draw.
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      uniforms: { ...pose, uInk: ink, uPaper: { value: new Color(PAPER) }, uLightDir: { value: GEAR_LIGHT.clone() } },
    }),
    outline: new ShaderMaterial({
      defines,
      vertexShader: outlineVertex,
      fragmentShader: outlineFragment,
      side: BackSide,
      uniforms: { ...pose, uInk: ink, uWidth: { value: 0.0013 } },
    }),
    crease: new ShaderMaterial({ defines, vertexShader: creaseVertex, fragmentShader: outlineFragment, uniforms: { ...pose, uInk: ink } }),
  };
}
