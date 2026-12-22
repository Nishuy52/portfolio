/**
 * Shaders for the climb backdrop: a technical-illustration look rather than
 * photoreal. Terrain is toon-shaded in three hard light steps per material
 * (rock, snow, blue ice, glacier), with topographic contour lines, index
 * contours and ink silhouette outlines, then hazed into the horizon colour.
 *
 * Every colour comes from scenePalette.ts (uniforms) and the output is only
 * ever a blend of them, which is what lets the contrast tests bound the
 * scene. Colours are mixed in linear light and encoded to sRGB by three's
 * colorspace chunk; the Canvas is `flat` (no tone mapping) so the encoded
 * output equals the palette hex values exactly.
 */

import { BackSide, Color, ShaderMaterial, Vector3, Vector4 } from "three";
import type { ScenePalette } from "@/lib/scene/scenePalette";
import { PEAK_HEIGHT, ZONE_BOUNDARIES } from "@/lib/scene/terrain";

const terrainVertex = /* glsl */ `
attribute float aJitter;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vJitter;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vJitter = aJitter;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const terrainFragment = /* glsl */ `
uniform vec3 uRockShade;
uniform vec3 uRockLit;
uniform vec3 uSnowShade;
uniform vec3 uSnowLit;
uniform vec3 uIceShade;
uniform vec3 uIceLit;
uniform vec3 uGlacierShade;
uniform vec3 uGlacierLit;
uniform vec3 uLine;
uniform vec3 uInk;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform float uFogDensity;
uniform float uLineAlpha;
uniform float uPeak;
uniform float uQuality;
// Zone edges (fraction of the peak height): mixed, glacier, mixed, ice; summit.
uniform vec4 uZones;
uniform float uSummitZone;

varying vec3 vWorld;
varying vec3 vNormal;
varying float vJitter;

float above(float edge, float x, float w) {
  return smoothstep(edge - w, edge + w, x);
}

void main() {
  vec3 n = normalize(vNormal);
  float alt = vWorld.y / uPeak + vJitter * 0.05;
  float slope = 1.0 - n.y;
  float sw = fwidth(slope) + 1e-4;

  // Toon light: shade / mid / lit, hard steps with a pixel of antialiasing.
  float ndl = dot(n, normalize(uSunDir));
  float la = fwidth(ndl) + 0.002;
  float light = 0.5 * smoothstep(0.02 - la, 0.02 + la, ndl) + 0.5 * smoothstep(0.42 - la, 0.42 + la, ndl);

  vec3 rock = mix(uRockShade, uRockLit, light);
  vec3 snow = mix(uSnowShade, uSnowLit, light);
  vec3 ice = mix(uIceShade, uIceLit, light);
  vec3 glacier = mix(uGlacierShade, uGlacierLit, light);

  // Edge widths of about a pixel keep every boundary crisp (toon), at any distance.
  float zw = fwidth(alt) + 1e-5;
  float mixed = above(uZones.x, alt, zw);
  float glacierBand = above(uZones.y, alt, zw) * (1.0 - above(uZones.z, alt, zw));
  float iceBand = above(uZones.w, alt, zw);
  float summit = above(uSummitZone, alt, zw);

  // Base surface: rock, then glacier ice in its band and blue ice on the
  // headwall wherever it is not so steep that rock shows through.
  vec3 base = rock;
  base = mix(base, glacier, glacierBand * (1.0 - above(0.58, slope, sw)));
  base = mix(base, ice, iceBand * (1.0 - above(0.72, slope, sw)));

  // Snow holds on slopes flatter than a limit that rises with altitude:
  // ledges only on the rock, more in the mixed bands, the steep headwall
  // stays icy, the summit is plastered.
  float limit = mix(0.07 * above(0.12, alt, 0.02), 0.3, mixed);
  limit = mix(limit, 0.14, glacierBand);
  limit = mix(limit, 0.2, iceBand);
  limit = mix(limit, 0.5, summit);
  // The mixed bands are patchy (snow and rock), the rest more even.
  float mixedOnly = mixed * (1.0 - glacierBand) * (1.0 - iceBand);
  float snowSlope = slope + vJitter * mix(0.06, 0.28, mixedOnly);
  float snowCover = 1.0 - above(limit, snowSlope, sw);
  vec3 col = mix(base, snow, snowCover);

  vec3 toEye = cameraPosition - vWorld;
  float dist = length(toEye);
  // Inked snow line: a hairline where snow meets rock or ice, like a
  // hand-drawn guidebook topo. Fades with distance; full quality only.
  float snowEdge = 1.0 - smoothstep(0.6, 1.6, abs(snowSlope - limit) / sw);
  col = mix(col, uInk, snowEdge * 0.4 * uQuality * (1.0 - smoothstep(220.0, 420.0, dist)));

  // Crevasses on the glacier band: short broken ink strokes across the
  // fall line.
  float ch = vWorld.y + vJitter * 6.0;
  float cw = fwidth(ch);
  float crevasse = 1.0 - smoothstep(0.3 * cw, 1.1 * cw, abs(fract(ch / 2.6) - 0.5) * 2.6);
  crevasse *= step(0.55, fract(vWorld.x * 0.07 + vJitter * 4.0));
  crevasse *= glacierBand * (1.0 - snowCover) * (1.0 - smoothstep(0.6, 1.4, cw));
  col = mix(col, uInk, crevasse * 0.45);

  // Close up (full quality): pen hatching in the shade step, fading out
  // before the strokes get dense enough to read as a tone.
  float hx = (vWorld.x + vWorld.z) * 0.9 + vWorld.y * 0.6;
  float hxw = fwidth(hx);
  float hatch = 1.0 - smoothstep(0.25 * hxw, 0.9 * hxw, abs(fract(hx) - 0.5));
  hatch *= (1.0 - smoothstep(0.2, 0.45, light)) * (1.0 - smoothstep(0.3, 0.7, hxw)) * uQuality;
  col = mix(col, uInk, hatch * 0.22);

  // Topographic contours every 4 units, index contours every 20.
  float h = vWorld.y;
  float hw = fwidth(h);
  float d = abs(fract(h / 4.0 + 0.5) - 0.5) * 4.0;
  float contour = 1.0 - smoothstep(0.3 * hw, 1.0 * hw, d);
  float di = abs(fract(h / 20.0 + 0.5) - 0.5) * 20.0;
  float index = 1.0 - smoothstep(0.8 * hw, 1.8 * hw, di);
  float lines = max(contour * 0.65, index * mix(0.65, 1.0, uQuality));
  // Fade out where the lines would crowd into a tone (far away, grazing).
  lines *= 1.0 - smoothstep(0.7, 1.6, hw);
  // Close up (full quality): faint minor contours every unit, so near
  // faces read as drawn surfaces rather than flat fills.
  float dm = abs(fract(h + 0.5) - 0.5);
  float minor = (1.0 - smoothstep(0.3 * hw, 1.0 * hw, dm)) * (1.0 - smoothstep(0.12, 0.3, hw));
  lines = max(lines, minor * 0.4 * uQuality);
  col = mix(col, uLine, lines * uLineAlpha);

  // Ink outline where the surface turns away from the eye (silhouettes,
  // ridge crests). Full quality only.
  float ndv = dot(n, toEye / dist);
  float rim = 1.0 - smoothstep(0.06, 0.16, ndv);
  col = mix(col, uInk, rim * 0.8 * uQuality);

  // Atmosphere: distance haze plus valley mist, into the horizon colour.
  float haze = 1.0 - exp(-pow(dist * uFogDensity, 1.5));
  float mist = (1.0 - smoothstep(0.0, 16.0, vWorld.y)) * 0.35;
  col = mix(col, uHorizon, clamp(max(haze, mist), 0.0, 1.0));

  gl_FragColor = vec4(col, 1.0);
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

void main() {
  vec3 d = normalize(vDir);
  float t = smoothstep(-0.02, 0.38, d.y);
  vec3 col = mix(uHorizon, uZenith, t);
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  float g = pow(s, mix(28.0, 3.0, uGlowStrength)) * uGlowStrength * (1.0 - 0.6 * t);
  col = mix(col, uGlow, clamp(g, 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

export function createTerrainMaterial(quality: "full" | "lite"): ShaderMaterial {
  const [mixedAt, glacierAt, glacierTop, iceAt, summitAt] = ZONE_BOUNDARIES;
  return new ShaderMaterial({
    vertexShader: terrainVertex,
    fragmentShader: terrainFragment,
    uniforms: {
      uRockShade: { value: new Color() },
      uRockLit: { value: new Color() },
      uSnowShade: { value: new Color() },
      uSnowLit: { value: new Color() },
      uIceShade: { value: new Color() },
      uIceLit: { value: new Color() },
      uGlacierShade: { value: new Color() },
      uGlacierLit: { value: new Color() },
      uLine: { value: new Color() },
      uInk: { value: new Color() },
      uHorizon: { value: new Color() },
      uSunDir: { value: new Vector3(0, 1, 0) },
      uFogDensity: { value: 0.002 },
      uLineAlpha: { value: 0.5 },
      uPeak: { value: PEAK_HEIGHT },
      uQuality: { value: quality === "full" ? 1 : 0 },
      uZones: { value: new Vector4(mixedAt, glacierAt, glacierTop, iceAt) },
      uSummitZone: { value: summitAt },
    },
  });
}

/** The summit patch's material: same shader and the very same uniforms
 *  object (so applyPalette on `base` drives both), drawn with a small depth
 *  offset towards the camera so it wins where it overlaps the coarse mesh. */
export function createPatchMaterial(base: ShaderMaterial): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: terrainVertex,
    fragmentShader: terrainFragment,
    uniforms: base.uniforms,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  });
}

export function createSkyMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: BackSide,
    depthWrite: false,
    uniforms: {
      uZenith: { value: new Color() },
      uHorizon: { value: new Color() },
      uGlow: { value: new Color() },
      uSunDir: { value: new Vector3(0, 1, 0) },
      uGlowStrength: { value: 0 },
    },
  });
}

/** Write a palette (and the live CSS sky) into both materials. */
export function applyPalette(
  terrain: ShaderMaterial,
  sky: ShaderMaterial,
  p: ScenePalette,
  zenith: string,
): void {
  const t = terrain.uniforms;
  t.uRockShade.value.set(p.rockShade);
  t.uRockLit.value.set(p.rockLit);
  t.uSnowShade.value.set(p.snowShade);
  t.uSnowLit.value.set(p.snowLit);
  t.uIceShade.value.set(p.iceShade);
  t.uIceLit.value.set(p.iceLit);
  t.uGlacierShade.value.set(p.glacierShade);
  t.uGlacierLit.value.set(p.glacierLit);
  t.uLine.value.set(p.line);
  t.uInk.value.set(p.ink);
  t.uHorizon.value.set(p.horizon);
  t.uSunDir.value.set(...p.sun);
  t.uFogDensity.value = p.fogDensity;
  t.uLineAlpha.value = p.lineAlpha;

  const s = sky.uniforms;
  s.uZenith.value.set(zenith);
  s.uHorizon.value.set(p.horizon);
  s.uGlow.value.set(p.glow);
  s.uSunDir.value.set(...p.sun);
  s.uGlowStrength.value = p.glowStrength;
}
