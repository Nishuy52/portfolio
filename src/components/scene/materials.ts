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
import type { ScenePalette } from "@/lib/scene/scenePalette";
import type { Surface } from "@/lib/scene/mountain";
import type { StrokeArrays } from "@/lib/scene/strokes";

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
    uSunDir: { value: new Vector3(0, 1, 0) },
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
    /** Close-up face: centre of the drawn patch (u, v) and its radius, m. */
    uPatch: { value: new Vector3(0, 0, 0) },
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

/** How much of a surface point is drawn: the wide mountain fades into haze
 *  (and into bare paper at the edges of the sheet), the close-up face is a
 *  vignette that grows out from the climber. */
const PRESENCE = /* glsl */ `
#ifdef CLOSE_UP
uniform vec3 uPatch;
/** Certainly past the vignette: 0.95 is as far as its ragged edge reaches.
 *  Checked first, so a fly-in does not shade wall it then throws away. */
#define SKIP_OUTSIDE if (length((vLocal.xy - uPatch.xy) * vec2(1.0, 0.85)) > uPatch.z + 0.95) discard;
float presence(vec3 p, vec3 world) {
  float d = length((p.xy - uPatch.xy) * vec2(1.0, 0.85));
  float ragged = (vnoise(p.xy * 1.7) - 0.5) * 1.3 + (vnoise(p.xy * 11.0) - 0.5) * 0.4;
  float edge = smoothstep(4.5, 4.0, abs(p.x) + ragged * 0.5);
  return edge * (1.0 - smoothstep(uPatch.z - 0.35, uPatch.z + 0.1, d + ragged));
}
#else
#define SKIP_OUTSIDE
uniform float uWide;
uniform float uFogDensity;
float presence(vec3 p, vec3 world) {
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
uniform float uLineAlpha;
uniform float uDpr;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vCover;
${NOISE}
${PRESENCE}

void main() {
  SKIP_OUTSIDE
  vec3 n = normalize(vNormal);
  float ndl = dot(n, normalize(uSunDir));
#ifdef CLOSE_UP
  vec2 q = vLocal.xy * 9.0;
  float wobble = (vnoise(q) - 0.5) * 0.24 + (vnoise(q * 3.7) - 0.5) * 0.16;
#else
  vec2 q = vec2(vWorld.x + vWorld.z * 0.3, vWorld.y) * 0.22;
  float wobble = (vnoise(q) - 0.5) * 0.3 + (vnoise(q * 4.3) - 0.5) * 0.2;
#endif
  // Brushed wash: two soft-edged tones, edges broken like a loaded brush.
  float light = 0.55 * smoothstep(-TONE_EDGE, TONE_EDGE, ndl - 0.05 + wobble * 0.5)
              + 0.45 * smoothstep(-TONE_EDGE, TONE_EDGE, ndl - 0.42 + wobble * 0.5);

  vec3 rock = mix(uRockShade, uRockLit, light);
  vec3 snow = mix(uSnowShade, uSnowLit, light);
  snow = mix(snow, uIce, vCover.y * (0.85 - 0.6 * light) * (0.8 + wobble));
  rock = mix(rock, mix(uIce, uSnowLit, light * ICE_LIT), vCover.y);

  float s = vCover.x + wobble * SNOW_WOBBLE;
  float sw = fwidth(s) + 1e-4;
  float cover = smoothstep(-0.5 * sw, 0.5 * sw, s);
  vec3 col = mix(rock, snow, cover);
  // The snow line, inked: heavier on its lower, shaded edge.
  float edge = 1.0 - smoothstep(0.5 * uDpr, 1.3 * uDpr, abs(s) / sw);
  edge *= smoothstep(0.75, 0.35, sw) * (0.6 + 0.4 * step(0.35, vnoise(q * 1.7 + 9.0)));
  col = mix(col, uInk, edge * (0.95 - 0.35 * light));

#ifndef CLOSE_UP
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

  float here = presence(vLocal, vWorld);
#ifdef CLOSE_UP
  if (here < 0.004) discard;
  gl_FragColor = vec4(col, here);
#else
  gl_FragColor = vec4(mix(uHorizon, col, here), 1.0);
#endif
  #include <colorspace_fragment>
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
  SKIP_OUTSIDE
  float here = presence(vLocal, vWorld);
#ifdef CLOSE_UP
  if (here < 0.004) discard;
  gl_FragColor = vec4(uInk, here);
#else
  gl_FragColor = vec4(mix(uHorizon, uInk, here), 1.0);
#endif
  #include <colorspace_fragment>
}
`;

const strokeVertex = /* glsl */ `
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

  float px = aInfo.y * scale * projectionMatrix[1][1] * uViewport.y * 0.5 / clip.w;
  px = min(px, MAX_PX * uDpr) * step(1e-5, aInfo.y);
  // Thinner than a pixel: keep one pixel and fade instead.
  float widthPx = max(px * (0.4 + 0.6 * gate), 1.0);
  vAlpha = aInfo.w * gate * min(1.0, px / (0.8 * uDpr));
  vHalf = widthPx * 0.5;
  vAcross = aInfo.x * (vHalf + 1.0);
  clip.xy += vec2(-dir.y, dir.x) * vAcross * 2.0 / uViewport * clip.w;
  gl_Position = vAlpha < 0.01 ? vec4(2.0, 2.0, 2.0, 1.0) : clip;
}
`;

const strokeFragment = /* glsl */ `
uniform vec3 uInk;
uniform vec3 uSnowLit;
uniform vec3 uSnowShade;
uniform float uNegative;
uniform float uDpr;
varying vec3 vLocal;
varying vec3 vWorld;
varying float vAcross;
varying float vHalf;
varying float vAlpha;
${NOISE}
${PRESENCE}
void main() {
  SKIP_OUTSIDE
  float cover = 1.0 - smoothstep(vHalf - 0.6, vHalf + 0.6, abs(vAcross));
  // Paper tooth: the pen skips a little.
  float tooth = 0.7 + 0.5 * vnoise(gl_FragCoord.xy / (uDpr * 4.3)) * vnoise(gl_FragCoord.yx / (uDpr * 2.1) + 7.0) * 2.0;
  float a = cover * vAlpha * min(1.0, tooth) * presence(vLocal, vWorld);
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
uniform vec3 uSunDir;
uniform float uGlowStrength;
varying vec3 vDir;
${NOISE}
void main() {
  vec3 d = normalize(vDir);
  // A graded wash: tint at the top of the sheet running down into paper.
  float t = smoothstep(0.0, 0.42, d.y + (vnoise(d.xy * 9.0) - 0.5) * 0.06);
  vec3 col = mix(uHorizon, uZenith, t * 0.85);
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  float g = pow(s, mix(28.0, 3.0, uGlowStrength)) * uGlowStrength * (1.0 - 0.6 * t);
  col = mix(col, uGlow, clamp(g, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

/** Which drawing a material belongs to: the wide mountain (world units) or
 *  the close-up face (metres, faded in as a vignette over the mountain). */
export type Subject = "wide" | "close-up";

export function createWashMaterial(u: SceneUniforms, subject: Subject): ShaderMaterial {
  const closeUp = subject === "close-up";
  return new ShaderMaterial({
    vertexShader: washVertex,
    fragmentShader: washFragment,
    uniforms: u,
    defines: {
      ...(closeUp ? { CLOSE_UP: "" } : {}),
      SNOW_WOBBLE: closeUp ? "0.12" : "0.5",
      ICE_LIT: closeUp ? "0.75" : "0.3",
      TONE_EDGE: closeUp ? "0.025" : "0.07",
    },
    transparent: closeUp,
    side: closeUp ? DoubleSide : FrontSide,
  });
}

export function createOutlineMaterial(u: SceneUniforms, subject: Subject, linePx: number): ShaderMaterial {
  const closeUp = subject === "close-up";
  return new ShaderMaterial({
    vertexShader: outlineVertex,
    fragmentShader: outlineFragment,
    uniforms: u,
    defines: {
      ...(closeUp ? { CLOSE_UP: "" } : {}),
      LINE_PX: linePx.toFixed(2),
      PRESS_SCALE: closeUp ? "9.0" : "0.12",
    },
    transparent: closeUp,
    side: BackSide,
  });
}

/** `eraser` strokes are bare paper: cleared ground under a line that has to
 *  read over hatching. */
export function createStrokeMaterial(u: SceneUniforms, subject: Subject, eraser = false): ShaderMaterial {
  const closeUp = subject === "close-up";
  return new ShaderMaterial({
    vertexShader: strokeVertex,
    fragmentShader: strokeFragment,
    uniforms: u,
    defines: {
      ...(closeUp ? { CLOSE_UP: "" } : {}),
      ...(eraser ? { ERASER: "" } : {}),
      NUDGE: closeUp ? "0.05" : eraser ? "1.0" : "0.6",
      MAX_PX: closeUp ? "9.0" : eraser ? "9.0" : "3.4",
    },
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

/** Write a palette (and the live CSS sky) into the shared uniforms. */
export function applyPalette(u: SceneUniforms, p: ScenePalette, zenith: string): void {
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
  u.uSunDir.value.set(...p.sun);
  u.uGlowStrength.value = p.glowStrength;
  u.uFogDensity.value = p.fogDensity;
  u.uLineAlpha.value = p.lineAlpha;
  u.uNegative.value = p.negative;
}

/** Write this frame's view: drawing buffer size, how much of the wide
 *  mountain shows, and the visible patch of the close-up face. */
export function applyView(u: SceneUniforms, gl: WebGLRenderer, wide: number, patchV: number, patchRadius: number): void {
  u.uWide.value = wide;
  u.uPatch.value.set(0, patchV, patchRadius);
  gl.getDrawingBufferSize(u.uViewport.value);
  u.uDpr.value = gl.getPixelRatio();
}

/* ---------- climber figure (lib/scene/figure) ---------- */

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
