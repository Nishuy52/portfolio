/**
 * Shaders for the climb backdrop: a guidebook sketch. Surfaces carry only a
 * light wash (paper snow, a pale rock tone, one ice tint); the drawing is
 * done by ink: silhouette outlines (an inverted hull), pen strokes
 * (lib/scene/strokes) whose hatching thickens with the shade, and an inked
 * snow line. At night the sketch is a negative: pale lines on blue paper.
 *
 * Every colour comes from scenePalette.ts (uniforms) and the output is only
 * ever a blend of them, which is what lets the contrast tests bound the
 * scene. Washes are mixed in linear light and encoded to sRGB by three's
 * colorspace chunk; the Canvas is `flat` (no tone mapping), so the encoded
 * output stays between the palette's hex values.
 */

import { lerp, smoothstep } from "@/lib/scene/math";
import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  FrontSide,
  type IUniform,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  type WebGLRenderer,
} from "three";
import { NEAR, OWN_BEAM } from "@/lib/scene/headlamp";
import { type CameraPose, STAGE_SCALE } from "@/lib/scene/journey";
import type { GazeLamp } from "@/lib/scene/leaderLight";
import type { ScenePalette } from "@/lib/scene/scenePalette";
import type { Surface } from "@/lib/scene/mountain";
import type { StrokeArrays } from "@/lib/scene/strokes";
import type { Sun } from "@/lib/scene/sun";

/** Uniforms shared (by reference) by every material in the scene. */
export function createSceneUniforms() {
  return {
    uRockShade: { value: new Color() },
    uRockLit: { value: new Color() },
    uSnowShade: { value: new Color() },
    uSnowLit: { value: new Color() },
    uIce: { value: new Color() },
    uInk: { value: new Color() },
    uVoid: { value: new Color() },
    uLamp: { value: new Color() },
    uHorizon: { value: new Color() },
    uZenith: { value: new Color() },
    uGlow: { value: new Color() },
    uFirstLight: { value: new Color() },
    uSun: { value: new Color() },
    uSunDir: { value: new Vector3(0, 1, 0) },
    /** Towards the disc; and how clearly it is drawn. */
    uDisc: { value: new Vector3(0, -1, 0) },
    uDiscStrength: { value: 0 },
    uMoon: { value: new Vector3(0, -1, 0) },
    uMoonStrength: { value: 0 },
    /** Its radius, radians: larger than life. */
    uDiscSize: { value: 0.04 },
    /** Height of the sun over the horizon, radians. */
    uSunHeight: { value: 0 },
    uDawn: { value: 0 },
    uBlush: { value: 0 },
    uGlowStrength: { value: 0 },
    uFogDensity: { value: 0.002 },
    uLineAlpha: { value: 0.3 },
    /** 1 = night negative (hatching marks the lit side), 0 = ink on paper. */
    uNegative: { value: 0 },
    /** Drawing buffer size in px, and px per CSS px. */
    uViewport: { value: new Vector2(1, 1) },
    uDpr: { value: 1 },
    /** Visibility of the wide mountain (0 = washed out into the haze). */
    uWide: { value: 1 },
    /** Opacity of the first-person drawing over the wide mountain. */
    uStage: { value: 0 },
    /** And of the pen lines of either, where the one takes over from the other
     *  all over the picture: the old ones go before the new ones come. */
    uWideInk: { value: 1 },
    uStageInk: { value: 1 },
    /** Before the camera is in the climber's head only a patch of the ground
     *  around them is drawn close-up: its centre, and radii in world units
     *  (0 = everything is). */
    uPatch: { value: new Vector3() },
    uPatchSize: { value: new Vector3() },
    /** Opacity of the climber seen from close by. */
    uClimber: { value: 0 },
    /** And of their dark shape, before that. */
    uShade: { value: 0 },
    /** The lamp on the reader's own helmet: how bright, where, which way. */
    uGaze: { value: 0 },
    uGazeAt: { value: new Vector3() },
    uGazeTo: { value: new Vector3(0, 0, -1) },
    /** Nearer than this the climber is not drawn (the near plane). */
    uCut: { value: 0.02 },
  } satisfies Record<string, IUniform>;
}
export type SceneUniforms = ReturnType<typeof createSceneUniforms>;

const NOISE = /* glsl */ `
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
`;

/** How much of a surface point shows through the air in front of it. On the
 *  wide mountain that includes the edges of the sheet, which run out into
 *  bare paper; in first person the ground always fills the frame. */
const PRESENCE = /* glsl */ `
#ifdef STAGE
uniform float FADE;
#ifdef PATCH
uniform vec3 uPatch;
uniform vec3 uPatchSize;
#endif
float fade(vec3 world) {
#ifdef PATCH
  if (uPatchSize.x > 0.0) {
    vec3 q = (world - uPatch) / uPatchSize;
    float ragged = (vnoise(world.xy * 0.9) - 0.5) * 0.16 + (vnoise(world.xy * 3.1) - 0.5) * 0.08;
    return FADE * smoothstep(1.0, 0.6, length(q) + ragged);
  }
#endif
  return FADE;
}
float presence(vec3 world) {
#if HAZE_FROM > 0
  float d = length(cameraPosition - world) / float(HAZE_FROM);
  return exp(-pow(d, 1.4));
#else
  return 1.0;
#endif
}
#else
uniform float uWide;
uniform float uFogDensity;
float presence(vec3 world) {
  float dist = length(cameraPosition - world);
  float haze = 1.0 - exp(-pow(dist * uFogDensity, 1.6));
  float ragged = (vnoise(world.xz * 0.045) - 0.5) * 60.0;
  float sheet = smoothstep(262.0, 175.0, length(world.xz * vec2(0.92, 1.0) - vec2(0.0, 20.0)) + ragged);
  // Beyond the sheet only the far ranges stay, faint.
  float far = smoothstep(-120.0, -220.0, world.z);
  float valley = smoothstep(-2.0, 12.0, world.y);
  return (1.0 - haze) * max(sheet * mix(0.35, 1.0, valley), far * 0.75) * uWide;
}
#endif
`;

const washVertex = /* glsl */ `
/** snow (> 0 where it lies), ice 0..1, hollow 0..1 (crack interiors) */
attribute vec3 aCover;
#ifndef FIRST_LIGHT
/** height of the sun, radians, when its light first reaches this point */
attribute float aFirstLight;
#endif
varying float vFirstLight;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vCover;
void main() {
  vLocal = position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vCover = aCover;
#ifdef FIRST_LIGHT
  vFirstLight = FIRST_LIGHT;
#else
  vFirstLight = aFirstLight;
#endif
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const washFragment = /* glsl */ `
uniform vec3 uRockShade;
uniform vec3 uRockLit;
uniform vec3 uSnowShade;
uniform vec3 uSnowLit;
uniform vec3 uIce;
uniform vec3 uInk;
uniform vec3 uVoid;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uFirstLight;
uniform float uSunHeight;
uniform float uDawn;
uniform float uBlush;
uniform float uLineAlpha;
uniform vec3 uLamp;
uniform float uCut;
uniform float uShade;
#ifdef LAMP
uniform float uGaze;
uniform vec3 uGazeAt;
uniform vec3 uGazeTo;
#endif
varying float vFirstLight;
uniform float uDpr;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vCover;
${NOISE}
${PRESENCE}

void main() {
  vec3 n = normalize(vNormal);
  float ndl = dot(n, normalize(uSunDir));
#ifdef STAGE
  // Steep ground is seen from the front, flat ground from above.
  vec2 q = vec2(vLocal.x + vLocal.z * 0.37, vLocal.y + vLocal.z) * GRAIN;
  float wobble = (vnoise(q) - 0.5) * 0.24 + (vnoise(q * 3.7) - 0.5) * 0.16;
#else
  vec2 q = vec2(vWorld.x + vWorld.z * 0.3, vWorld.y) * 0.22;
  float wobble = (vnoise(q) - 0.5) * 0.3 + (vnoise(q * 4.3) - 0.5) * 0.2;
#endif
  // Brushed wash: two soft-edged tones, edges broken like a loaded brush.
  float light = 0.55 * smoothstep(-TONE_EDGE, TONE_EDGE, ndl - 0.05 + wobble * 0.5)
              + 0.45 * smoothstep(-TONE_EDGE, TONE_EDGE, ndl - 0.42 + wobble * 0.5);

  // Around sunrise only what the sun has reached is lit.
  float reached = smoothstep(-LIGHT_EDGE, LIGHT_EDGE, uSunHeight - vFirstLight + wobble * LIGHT_EDGE * 1.6);
  light *= mix(1.0, 0.25 + 0.75 * reached, uDawn);

#ifdef CLIMBER
  // vCover.x: which part (TONE in lib/scene/climberModel).
  float part = floor(vCover.x + 0.5);
  vec3 cloth = part < 0.5 ? mix(mix(uSnowShade, uRockShade, 0.4), mix(uSnowShade, uSnowLit, 0.6), light)
             : part < 1.5 ? mix(mix(uIce, uRockShade, 0.45), uIce, light)
             : part < 2.5 ? mix(uRockShade, uRockLit, light)
             : part < 3.5 ? mix(mix(uVoid, uRockShade, 0.45), uRockShade, light)
             : part < 4.5 ? mix(uVoid, uRockShade, 0.3 * light)
             : mix(uLamp, uRockShade, 0.45 - 0.3 * light);
  // Where the camera is cutting through it, the edge is inked.
  float gone = 1.0 / gl_FragCoord.w;
  cloth = mix(uInk, cloth, smoothstep(uCut * 1.12, uCut * 1.45, gone + wobble * uCut * 0.4));
  // First a dark shape; the drawing comes in on it.
  if (uShade > 0.0) cloth = mix(uVoid, cloth, FADE);
  gl_FragColor = vec4(cloth, max(uShade, FADE));
#else
  vec3 rock = mix(uRockShade, uRockLit, light);
  vec3 snow = mix(uSnowShade, uSnowLit, light);
  snow = mix(snow, uIce, vCover.y * (0.85 - 0.6 * light) * (0.8 + wobble));
  rock = mix(rock, mix(uIce, uSnowLit, light * ICE_LIT), vCover.y);

  float s = vCover.x + wobble * SNOW_WOBBLE;
  float sw = fwidth(s) + 1e-4;
  float cover = smoothstep(-0.5 * sw, 0.5 * sw, s);
  vec3 col = mix(rock, snow, cover);
  // First light: on slopes turned towards it, a broad glow rather than a
  // beam, stronger on snow than on rock.
  vec3 low = normalize(vec3(uSunDir.x, 0.3, uSunDir.z));
  float faces = smoothstep(GLOW_FROM + wobble * 0.12, GLOW_FROM + 0.9 + wobble * 0.12, dot(n, low));
  col = mix(col, uFirstLight, uBlush * reached * faces * mix(0.62, 0.92, max(cover, vCover.y)));
  // The snow line, inked: heavier on its lower, shaded edge.
  float edge = 1.0 - smoothstep(0.5 * uDpr, 1.3 * uDpr, abs(s) / sw);
  edge *= smoothstep(0.75, 0.35, sw) * (0.6 + 0.4 * step(0.35, vnoise(q * 1.7 + 9.0)));
  col = mix(col, uInk, edge * (0.95 - 0.35 * light));

#ifndef STAGE
  // Contours as fine texture on the snow, every 5 units; dropped where they
  // would crowd into a tone.
  float h = vWorld.y;
  // Where bare ice meets rock.
  float iw = fwidth(vCover.y) + 1e-4;
  float rim = (1.0 - smoothstep(0.5 * uDpr, 1.2 * uDpr, abs(vCover.y - 0.4) / iw)) * (1.0 - cover) * step(iw, 0.6);
  col = mix(col, uInk, rim * 0.7);
  float hw = fwidth(h);
  float d = abs(fract(h / 5.0 + 0.5) - 0.5) * 5.0;
  float contour = (1.0 - smoothstep(0.35 * hw, 1.1 * hw, d)) * (1.0 - smoothstep(0.35, 0.9, hw));
  col = mix(col, uInk, contour * uLineAlpha * cover * smoothstep(420.0, 260.0, length(cameraPosition - vWorld)));
#endif

  col = mix(col, uVoid, vCover.z);

  col = mix(uHorizon, col, presence(vWorld));
#ifdef STAGE
  gl_FragColor = vec4(col, fade(vWorld));
#else
  gl_FragColor = vec4(col, 1.0);
#endif
#endif
  #include <colorspace_fragment>
#ifdef LAMP
  // A warm wash where the lamp shines, as lib/scene/headlamp has it; laid on
  // last, like the light of the others (HeadlampGlow).
  if (uGaze > 0.0) {
    vec3 ray = (vWorld - uGazeAt) / STAGE_SCALE;
    float away = length(ray);
    ray /= away;
    float off = dot(ray, uGazeTo);
    float beam = 0.62 * smoothstep(BEAM_EDGE, BEAM_CORE, off) + 0.5 * smoothstep(BEAM_SPILL, 1.0, off);
    float lit = beam * (0.25 + 0.75 * clamp(-dot(ray, n), 0.0, 1.0)) * pow(LAMP_NEAR / max(LAMP_NEAR, away), 1.3);
    lit = clamp(lit, 0.0, 1.0) * (1.0 + wobble * 0.6);
    float pool = 0.7 * lit + 0.12 * smoothstep(0.26, 0.42, lit) * lit + 0.18 * smoothstep(0.58, 0.8, lit) * lit;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(vec4(uLamp, 1.0)).rgb, pool * uGaze * LAMP_MOST);
  }
#endif
}
`;

/** Silhouettes: the mesh again, pushed out along its normals by a few
 *  pixels and drawn back faces only, so ink shows wherever the surface folds
 *  out of sight. The pen presses unevenly. */
const outlineVertex = /* glsl */ `
uniform vec2 uViewport;
uniform float uDpr;
varying vec3 vLocal;
varying vec3 vWorld;
${NOISE}
void main() {
  vLocal = position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vec3 n = normalize(mat3(modelMatrix) * normal);
  vec4 clip = projectionMatrix * viewMatrix * world;
  vec2 dir = (mat3(viewMatrix) * n).xy;
  dir /= max(length(dir), 1e-4);
  float press = 0.55 + 0.9 * vnoise(world.xy * PRESS_SCALE + world.z * 0.05);
  clip.xy += dir * (LINE_PX * uDpr * press * 2.0 / uViewport) * clip.w;
  gl_Position = clip;
}
`;

const outlineFragment = /* glsl */ `
uniform vec3 uInk;
uniform vec3 uHorizon;
varying vec3 vLocal;
varying vec3 vWorld;
${NOISE}
${PRESENCE}
void main() {
  vec3 col = mix(uHorizon, uInk, presence(vWorld));
#ifdef STAGE
  gl_FragColor = vec4(col, fade(vWorld));
#else
  gl_FragColor = vec4(col, 1.0);
#endif
  #include <colorspace_fragment>
}
`;

export const strokeVertex = /* glsl */ `
attribute vec3 aDirection;
/** side, width (world units), rank (< 0: always drawn), alpha */
attribute vec4 aInfo;
uniform vec2 uViewport;
uniform float uDpr;
uniform vec3 uSunDir;
uniform float uNegative;
varying vec3 vLocal;
varying vec3 vWorld;
varying float vAcross;
varying float vHalf;
varying float vAlpha;
void main() {
  vLocal = position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  float scale = length(modelMatrix[0].xyz);
  // Lean towards the eye along the view ray: same pixel, just in front.
  vec3 toEye = cameraPosition - world.xyz;
  float dist = length(toEye);
  vec4 view = viewMatrix * vec4(world.xyz + toEye / dist * min(NUDGE * scale, dist * 0.1), 1.0);
  vec4 clip = projectionMatrix * view;
  vec4 here = projectionMatrix * viewMatrix * world;
  vec4 ahead = projectionMatrix * viewMatrix * vec4(world.xyz + normalize(mat3(modelMatrix) * aDirection) * dist * 0.004, 1.0);
  vec2 dir = (ahead.xy / ahead.w - here.xy / here.w) * uViewport;
  dir = normalize(dir + vec2(1e-5, 0.0));

  // Shade (or, in the night negative, light) falling on the surface.
  float ndl = dot(normalize(mat3(modelMatrix) * normal), normalize(uSunDir));
  float lit = smoothstep(-0.15, 0.8, ndl);
  float drive = mix(1.0 - lit, lit * 0.8, uNegative);
  float rank = aInfo.z;
  float gate = rank < -0.5 ? 1.0 : smoothstep(rank - 0.12, rank + 0.12, drive);

  float px = abs(aInfo.y) * scale * projectionMatrix[1][1] * uViewport.y * 0.5 / clip.w;
  float yields = aInfo.y < 0.0 ? 1.0 - smoothstep(6.0 * uDpr, 15.0 * uDpr, px) : 1.0;
  px = min(px, (aInfo.y < 0.0 ? 2.1 : MAX_PX) * uDpr) * step(1e-5, abs(aInfo.y));
  // Thinner than a pixel: keep one pixel and fade instead.
  float widthPx = max(px * (0.4 + 0.6 * gate), 1.0);
  vAlpha = aInfo.w * gate * yields * min(1.0, px / (0.8 * uDpr));
#ifdef FINE_FROM
  // From across the glacier only the bold lines of the wall are drawn.
  vAlpha *= smoothstep(FINE_FROM, FINE_FROM * 3.2, px / uDpr);
#endif
#ifdef MARK
  // Drawn on the map, not on the ground: gone before it is walked on.
  vAlpha *= smoothstep(18.0, 60.0, dist);
#endif
#ifdef CLIMBER
  // Not the lines on the far side, once the camera is inside.
  vAlpha *= smoothstep(-0.05, 0.12, dot(normalize(mat3(modelMatrix) * normal), toEye / dist));
#endif
  vHalf = widthPx * 0.5;
  // Too faint to draw: no width. It keeps its place, or a stroke that is
  // faint at one end only would be stretched to wherever this end went.
  vAcross = vAlpha < 0.01 ? 0.0 : aInfo.x * (vHalf + 1.0);
  clip.xy += vec2(-dir.y, dir.x) * vAcross * 2.0 / uViewport * clip.w;
  gl_Position = clip;
}
`;

const strokeFragment = /* glsl */ `
uniform vec3 uInk;
uniform vec3 uSnowLit;
uniform vec3 uSnowShade;
uniform float uNegative;
uniform float uDpr;
uniform float uWideInk;
uniform float uStageInk;
varying vec3 vLocal;
varying vec3 vWorld;
varying float vAcross;
varying float vHalf;
varying float vAlpha;
${NOISE}
${PRESENCE}
void main() {
  float cover = 1.0 - smoothstep(vHalf - 0.6, vHalf + 0.6, abs(vAcross));
  // Paper tooth: the pen skips a little.
  float tooth = 0.7 + 0.5 * vnoise(gl_FragCoord.xy / (uDpr * 4.3)) * vnoise(gl_FragCoord.yx / (uDpr * 2.1) + 7.0) * 2.0;
  float a = cover * vAlpha * min(1.0, tooth) * presence(vWorld);
#ifdef CLIMBER
  a *= FADE;
#elif defined(STAGE)
  a *= fade(vWorld) * uStageInk;
#else
  a *= uWideInk;
#endif
  if (a < 0.004) discard;
#ifdef ERASER
  gl_FragColor = vec4(mix(uSnowLit, uSnowShade, uNegative), a);
#else
  gl_FragColor = vec4(uInk, a);
#endif
  #include <colorspace_fragment>
}
`;

const skyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 clip = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  // Pin to the far plane so the dome never occludes terrain.
  gl_Position = clip.xyww;
}
`;

const skyFragment = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform vec3 uInk;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform vec3 uDisc;
uniform float uDiscStrength;
uniform float uGlowStrength;
uniform vec3 uMoon;
uniform float uMoonStrength;
varying vec3 vDir;
${NOISE}
/** Half the width of the drawn disc, radians. */
uniform float uDiscSize;
void main() {
  vec3 d = normalize(vDir);
  // A graded wash: tint at the top of the sheet running down into paper.
  float t = smoothstep(0.0, 0.42, d.y + (vnoise(d.xy * 9.0) - 0.5) * 0.06);
  vec3 col = mix(uHorizon, uZenith, t * 0.85);
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  float g = pow(s, mix(28.0, 3.0, uGlowStrength)) * uGlowStrength * (1.0 - 0.6 * t);
  col = mix(col, uGlow, clamp(g, 0.0, 1.0));

  if (uMoonStrength > 0.0 && dot(d, uMoon) > 0.9) {
    vec3 across = normalize(vec3(-uMoon.z, 0.0, uMoon.x));
    vec2 p = vec2(dot(d, across), dot(d, cross(across, uMoon))) / 0.034;
    float r = length(p);
    float px = fwidth(r) + 1e-4;
    float turn = atan(p.y, p.x);
    float hand = (vnoise(vec2(cos(turn), sin(turn)) * 2.0 + 21.0) - 0.5) * 0.05;
    col = mix(col, uInk, uMoonStrength * 0.16 * exp(-max(0.0, r - 1.0) * 1.1));
    float disc = 1.0 - smoothstep(1.0 - px, 1.0 + px, r + hand);
    // Lit from the left and above; seas laid on thinly, the dark limb hatched.
    float lit = smoothstep(-0.12, 0.12, 0.62 - length(p - vec2(0.36, 0.16)) * 0.72 + 0.14 * (vnoise(p * 2.0 + 3.0) - 0.5));
    float seas = smoothstep(0.52, 0.66, vnoise(p * 1.7 + 11.0)) * 0.28;
    float hatch = smoothstep(0.62, 0.9, abs(fract((p.x + p.y * 0.7) * 5.0) - 0.5) * 2.0);
    vec3 face = mix(mix(col, uInk, 0.14 + 0.3 * hatch), uInk, lit * (0.92 - seas));
    col = mix(col, face, disc * uMoonStrength);
    float rim = 1.0 - smoothstep(0.6, 1.6, abs(r - hand - 1.02) / px);
    col = mix(col, uInk, rim * 0.8 * uMoonStrength);
  }

  if (uDiscStrength > 0.0 && dot(d, uDisc) > 0.7) {
    // Across and up from the middle of the disc, in disc radii.
    vec3 across = normalize(vec3(-uDisc.z, 0.0, uDisc.x));
    vec2 p = vec2(dot(d, across), dot(d, cross(across, uDisc))) / uDiscSize;
    float r = length(p);
    float px = fwidth(r) + 1e-4;
    float turn = atan(p.y, p.x);
    float hand = (vnoise(vec2(cos(turn), sin(turn)) * 2.2 + 9.0) - 0.5) * 0.045;
    // Warm wash around it, then haze bands, drawn with the brush.
    col = mix(col, uSun, uDiscStrength * 0.34 * exp(-max(0.0, r - 1.0) * 0.42));
    float level = p.y * 0.62 + vnoise(vec2(p.x * 0.16, 3.0)) * 0.9;
    float lane = abs(fract(level) - 0.5) / (fwidth(level) + 1e-4);
    float band = (1.0 - smoothstep(0.6, 1.8, lane)) * smoothstep(0.42, 0.62, vnoise(vec2(p.x * 0.35, floor(level) * 7.3)));
    band *= exp(-abs(p.x) * 0.14) * smoothstep(7.0, 2.0, abs(p.y)) * step(1.0, r);
    col = mix(col, uSun, band * 0.5 * uDiscStrength);
    // Nothing but haze further out than the longest ray.
    if (r > 1.0 && r < 4.3) {
      // Loose pen rays, none like the next: they start and end where they
      // like, lean a little, and here and there the pen skips.
      vec3 pen = mix(uSun, uInk, 0.3);
      float spoke = (turn + 0.05 * (vnoise(vec2(r * 1.3, 5.0)) - 0.5)) / 6.2832 * 23.0;
      float near = floor(spoke + 0.5);
      float id = mod(near, 23.0);
      float skew = (hash21(vec2(id, 1.0)) - 0.5) * 0.55 + (hash21(vec2(id, 2.0)) - 0.5) * 0.16 * (r - 1.0);
      float off = abs(spoke - near - skew) / 23.0 * 6.2832 * r / px;
      float from = 1.22 + 0.4 * hash21(vec2(id, 3.0));
      float reach = from + 0.45 + 2.1 * pow(hash21(vec2(id, 4.0)), 1.8);
      float heavy = 0.7 + 0.8 * hash21(vec2(id, 6.0));
      float ray = (1.0 - smoothstep(heavy * 0.6, heavy * 0.6 + 1.0, off * mix(1.0, 1.7, smoothstep(from, reach, r)))) * smoothstep(from, from + 0.05, r) * smoothstep(reach, reach - 0.12, r);
      ray *= step(0.12, hash21(vec2(id, 7.0))) * smoothstep(0.2, 0.34, vnoise(vec2(r * 3.1, id * 5.7)));
      col = mix(col, pen, ray * 0.85 * uDiscStrength * smoothstep(0.055, 0.1, uDisc.y));
    }
    // The disc: colour laid on with the brush, a little past its line here
    // and short of it there.
    float fill = 1.0 - smoothstep(1.0 - px, 1.0 + px, r + hand);
    col = mix(col, uSun, fill * (0.86 + 0.14 * vnoise(p * 2.3 + 4.0)) * uDiscStrength);
    float rim = (1.0 - smoothstep(0.7, 1.7, abs(r - hand * 1.2 - 1.03) / px)) * smoothstep(0.1, 0.3, vnoise(vec2(cos(turn), sin(turn)) * 1.4 + 3.0));
    col = mix(col, uInk, rim * 0.6 * uDiscStrength);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

/** Which drawing a material belongs to: the wide mountain (world units), or
 *  in first person the climbed wall, the glacier and ridge, or the scenery
 *  beyond, or the climber seen from behind (all in metres). */
export type Subject = "wide" | "wall" | "ground" | "scenery" | "climber";

/** What the reader's own headlamp lights. */
const LAMP = {
  LAMP: "",
  STAGE_SCALE: STAGE_SCALE.toFixed(4),
  BEAM_CORE: OWN_BEAM.core.toFixed(4),
  BEAM_EDGE: OWN_BEAM.edge.toFixed(4),
  BEAM_SPILL: OWN_BEAM.spill.toFixed(4),
  LAMP_NEAR: NEAR.toFixed(2),
  LAMP_MOST: "0.42",
} as const;

/** First-person groups are scaled: haze distances below are world units. */
const LOOK = {
  wide: { SNOW_WOBBLE: "0.5", ICE_LIT: "0.3", TONE_EDGE: "0.07", PRESS_SCALE: "0.12", NUDGE: "0.6", MAX_PX: "3.4", LIGHT_EDGE: "0.03", GLOW_FROM: "-0.45" },
  wall: { STAGE: "", ...LAMP, FADE: "uStage", PATCH: "", HAZE_FROM: "350", GRAIN: "9.0", SNOW_WOBBLE: "0.12", ICE_LIT: "0.75", TONE_EDGE: "0.025", PRESS_SCALE: "2.2", FIRST_LIGHT: "0.19 - 0.0095 * position.y", LIGHT_EDGE: "0.014", GLOW_FROM: "-0.1", NUDGE: "0.05", MAX_PX: "6.5", FINE_FROM: "0.45" },
  ground: { STAGE: "", ...LAMP, FADE: "uStage", PATCH: "", HAZE_FROM: "350", GRAIN: "1.6", SNOW_WOBBLE: "0.3", ICE_LIT: "0.5", TONE_EDGE: "0.05", PRESS_SCALE: "0.9", FIRST_LIGHT: "0.19 - 0.0095 * position.y", LIGHT_EDGE: "0.014", GLOW_FROM: "-0.1", NUDGE: "0.1", MAX_PX: "9.0" },
  scenery: { STAGE: "", FADE: "uStage", HAZE_FROM: "760", GRAIN: "0.012", SNOW_WOBBLE: "0.5", ICE_LIT: "0.3", TONE_EDGE: "0.08", PRESS_SCALE: "0.1", NUDGE: "14.0", MAX_PX: "2.6", LIGHT_EDGE: "0.02", GLOW_FROM: "-0.25" },
  climber: { STAGE: "", FADE: "uClimber", HAZE_FROM: "0", GRAIN: "14.0", SNOW_WOBBLE: "0.0", ICE_LIT: "0.5", TONE_EDGE: "0.05", PRESS_SCALE: "4.0", FIRST_LIGHT: "0.0", LIGHT_EDGE: "0.014", GLOW_FROM: "-0.1", NUDGE: "0.012", MAX_PX: "9.0", CLIMBER: "" },
} as const satisfies Record<Subject, Record<string, string>>;

export function createWashMaterial(u: SceneUniforms, subject: Subject): ShaderMaterial {
  const stage = subject !== "wide";
  return new ShaderMaterial({
    vertexShader: washVertex,
    fragmentShader: washFragment,
    uniforms: u,
    defines: { ...LOOK[subject] },
    transparent: stage,
    side: stage && subject !== "climber" ? DoubleSide : FrontSide,
  });
}

export function createOutlineMaterial(u: SceneUniforms, subject: Subject, linePx: number): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: outlineVertex,
    fragmentShader: outlineFragment,
    uniforms: u,
    defines: { ...LOOK[subject], LINE_PX: linePx.toFixed(2) },
    transparent: subject !== "wide",
    side: BackSide,
  });
}

/** `eraser` strokes are bare paper: cleared ground under a line that has to
 *  read over hatching. */
/** `mark`: the dashed trail, or the paper cleared for it, which only the far
 *  view shows. */
export function createStrokeMaterial(u: SceneUniforms, subject: Subject, mark?: "trail" | "bed"): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: strokeVertex,
    fragmentShader: strokeFragment,
    uniforms: u,
    defines: { ...LOOK[subject], ...(mark ? { MARK: "" } : {}), ...(mark === "bed" ? { ERASER: "", NUDGE: "1.0", MAX_PX: "9.0" } : {}) },
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
}

export function createSkyMaterial(u: SceneUniforms): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    uniforms: u,
    side: BackSide,
    depthWrite: false,
    depthTest: false,
  });
}

export function createSurfaceGeometry(s: Surface): BufferGeometry {
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(s.position, 3));
  geo.setAttribute("normal", new BufferAttribute(s.normal, 3));
  geo.setAttribute("aCover", new BufferAttribute(s.cover, 3));
  if (s.firstLight) geo.setAttribute("aFirstLight", new BufferAttribute(s.firstLight, 1));
  geo.setIndex(new BufferAttribute(s.index, 1));
  geo.computeBoundingSphere();
  return geo;
}

export function createStrokeGeometry(s: StrokeArrays): BufferGeometry {
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(s.position, 3));
  geo.setAttribute("aDirection", new BufferAttribute(s.direction, 3));
  geo.setAttribute("normal", new BufferAttribute(s.normal, 3));
  geo.setAttribute("aInfo", new BufferAttribute(s.info, 4));
  geo.setIndex(new BufferAttribute(s.index, 1));
  geo.computeBoundingSphere();
  return geo;
}

/** Write a palette, the live CSS sky and the sun into the shared uniforms. */
export function applyPalette(u: SceneUniforms, p: ScenePalette, zenith: string, sun: Sun): void {
  u.uRockShade.value.set(p.rockShade);
  u.uRockLit.value.set(p.rockLit);
  u.uSnowShade.value.set(p.snowShade);
  u.uSnowLit.value.set(p.snowLit);
  u.uIce.value.set(p.ice);
  u.uInk.value.set(p.ink);
  u.uVoid.value.set(p.void);
  u.uLamp.value.set(p.lamp);
  u.uHorizon.value.set(p.horizon);
  u.uZenith.value.set(zenith);
  u.uGlow.value.set(p.glow);
  u.uFirstLight.value.set(p.firstLight);
  u.uSun.value.set(p.sun);
  u.uSunDir.value.set(...sun.direction);
  u.uDisc.value.set(...sun.disc);
  u.uDiscStrength.value = sun.discStrength;
  u.uMoon.value.set(...sun.moon);
  u.uMoonStrength.value = sun.moonStrength;
  u.uDiscSize.value = sun.discSize;
  u.uSunHeight.value = sun.elevation;
  u.uDawn.value = p.dawn;
  u.uBlush.value = p.blush;
  u.uGlowStrength.value = p.glowStrength;
  u.uFogDensity.value = p.fogDensity;
  u.uLineAlpha.value = p.lineAlpha;
  u.uNegative.value = p.negative;
}

/** Write where the reader's own headlamp shines. */
export function applyGaze(u: SceneUniforms, lamp: GazeLamp): void {
  u.uGaze.value = lamp.strength;
  u.uGazeAt.value.set(...lamp.at);
  u.uGazeTo.value.set(...lamp.to);
}

/** Write this frame's view: drawing buffer size, and how much of each
 *  drawing shows. */
export function applyView(u: SceneUniforms, gl: WebGLRenderer, pose: CameraPose): void {
  u.uWide.value = pose.wide ? 1 : 0;
  u.uStage.value = pose.stageAlpha;
  const taking = pose.wide && !pose.patch;
  u.uWideInk.value = taking ? smoothstep(0.62, 0.08, pose.stageAlpha) : 1;
  u.uStageInk.value = taking ? smoothstep(0.3, 0.9, pose.stageAlpha) : 1;
  u.uClimber.value = pose.climber;
  u.uShade.value = pose.shade;
  u.uCut.value = pose.near;
  u.uPatch.value.set(...(pose.patch?.centre ?? [0, 0, 0]));
  u.uPatchSize.value.set(...(pose.patch?.size ?? [0, 0, 0]));
  gl.getDrawingBufferSize(u.uViewport.value);
  u.uDpr.value = gl.getPixelRatio();
}

/* ---------- climber figure (lib/scene/figure) ---------- */

/** How heavy the outline of a person is who is this tall on screen, in CSS
 *  pixels: finer as they get smaller. */
export function outlineShare(tall: number): number {
  return lerp(0.3, 1, smoothstep(15, 130, tall));
}

const figureVertex = /* glsl */ `
/** limb index, corner x, corner y, halo (0 | 1) */
attribute vec4 aLimb;
uniform vec4 uLimbs[LIMBS];
uniform vec4 uStyle[LIMBS];
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uOrigin;
uniform float uSize;
uniform float uHalo;
varying vec2 vP;
varying float vLen;
varying vec4 vStyle;
varying float vIsHalo;
void main() {
  int i = int(aLimb.x + 0.5);
  vec4 limb = uLimbs[i];
  vec4 st = uStyle[i];
  float grow = aLimb.w * uHalo;
  float r = max(st.x, st.y) + grow + 0.02;
  vec2 axis = limb.zw - limb.xy;
  float len = length(axis);
  vec2 d = len > 1e-4 ? axis / len : vec2(0.0, 1.0);
  vec2 s = vec2(-d.y, d.x);
  // Local frame: x across, y along the limb.
  vP = vec2(aLimb.y * r, mix(-r, len + r, aLimb.z));
  vLen = len;
  vStyle = st;
  vIsHalo = aLimb.w;
  vec2 q = limb.xy + d * vP.y + s * vP.x;
  vec3 world = uOrigin + (uRight * q.x + uUp * q.y) * uSize;
  vec3 toEye = cameraPosition - world;
  world += normalize(toEye) * uSize * 0.4;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const figureFragment = /* glsl */ `
uniform vec3 uInk;
uniform vec3 uSnowLit;
uniform vec3 uVoid;
uniform vec3 uLamp;
uniform float uHalo;
uniform float uOpacity;
uniform float uNegative;
uniform float uLampOn;
varying vec2 vP;
varying float vLen;
varying vec4 vStyle;
varying float vIsHalo;
void main() {
  // Tapered capsule: radius runs from style.x to style.y along the limb.
  float t = clamp(vLen > 0.0 ? vP.y / vLen : 0.0, 0.0, 1.0);
  float r = mix(vStyle.x, vStyle.y, t) + vIsHalo * uHalo;
  float d = length(vec2(vP.x, vP.y - clamp(vP.y, 0.0, vLen))) - r;
  float aa = fwidth(d) + 1e-4;
  float a = (1.0 - smoothstep(-0.7 * aa, 0.7 * aa, d)) * uOpacity;
  vec3 col = uInk;
  if (vStyle.z > 0.5) { col = uLamp; a *= uLampOn; }
  if (vIsHalo > 0.5) { col = mix(uSnowLit, uVoid, uNegative); a *= vStyle.z > 0.5 ? 0.0 : 1.0; }
  if (a < 0.004) discard;
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}
`;

export function createFigureMaterial(u: SceneUniforms, limbs: number): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: figureVertex,
    fragmentShader: figureFragment,
    uniforms: {
      ...u,
      uLimbs: { value: Array.from({ length: limbs }, () => new Vector4()) },
      uStyle: { value: Array.from({ length: limbs }, () => new Vector4()) },
      uRight: { value: new Vector3(1, 0, 0) },
      uUp: { value: new Vector3(0, 1, 0) },
      uOrigin: { value: new Vector3() },
      uSize: { value: 1 },
      uHalo: { value: 0.05 },
      uOpacity: { value: 1 },
      uLampOn: { value: 1 },
    },
    defines: { LIMBS: limbs },
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
}
