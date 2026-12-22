/**
 * Gear illustration style (SPEC §3): toon-stepped shading with ink outlines
 * and pen hatching in the shade step, on the site's paper and ink, with real
 * anodised accent colours. Self-contained here; unified with the scene's
 * materials when the phases merge.
 *
 * Outlines are inverted hulls: a back-face copy pushed out along a smoothed
 * normal (`outlineNormal`) by a width that grows with view distance, so the
 * ink line stays about the same on screen. Hard-edged pieces (nut wedges,
 * hangers) get averaged normals so the hull does not split at corners.
 *
 * Colours are mixed in linear light and encoded by three's colorspace chunk,
 * as the scene does; use a `flat` Canvas (no tone mapping) so lit colours
 * equal the hex values.
 */

import { BackSide, BufferAttribute, BufferGeometry, Color, DoubleSide, FrontSide, ShaderMaterial, Vector3 } from "three";
import type { TubeArrays } from "./tube";

export const INK = "#1E2328";
export const PAPER = "#F3EDE1";
export const ICE_TINT = "#CFE3EC";

/**
 * Material colours. Anodised colours are typical of current hardware, not
 * any one brand. Cams follow the near-universal size sequence (see cam.ts).
 */
export const GEAR_COLORS = {
  alloy: "#B8BCC1", // bare 7075 aluminium (carabiners, nut heads)
  steel: "#8D9399", // stainless wire, bolts, ice-screw tubes (chromoly)
  stainless: "#C4C7CB", // hangers
  sleeve: "#6E747A", // swage sleeves, axles
  trigger: "#3A3F45", // cam triggers, thumb loops (dark anodise / plastic)
  dyneema: "#ECE8DE", // white dyneema slings and dogbones
  dogbone: "#2F5E8C", // nylon quickdraw dogbone
  cordelette: "#5D7F3B", // 7 mm nylon accessory cord
  keeper: "#2A2E33", // rubber rope-end keeper
  rope: "#E4482A", // single dynamic rope, the strongest colour on the page
  ropeWeave: "#173E8C", // contrasting weave
  gateLock: "#D9A62E", // screwgate sleeve accent
  iceHanger: "#3C6FB5",
  crank: "#2A2E33",
} as const;

export const ANODISED = {
  silver: "#A9AEB4",
  purple: "#6C4FA3",
  green: "#3F9A4B",
  red: "#C9362E",
  gold: "#D8A52E",
  blue: "#2E6CB5",
  grey: "#7E848B",
} as const;

export interface ToonOptions {
  /** Hard white specular step for bare/anodised metal. */
  metal?: boolean;
  /** Pen hatching in the shade step (default on). */
  hatch?: boolean;
  doubleSide?: boolean;
}

const toonVertex = /* glsl */ `
varying vec3 vNormal;
varying vec3 vView;
varying vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vNormal = normalize(mat3(modelMatrix) * normal);
  vView = cameraPosition - world.xyz;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const toonFragment = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uInk;
uniform vec3 uPaper;
uniform vec3 uLightDir;
uniform float uMetal;
uniform float uHatch;
varying vec3 vNormal;
varying vec3 vView;
varying vec2 vUv;
void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(vView);
  vec3 l = normalize(uLightDir);
  float ndl = dot(n, l);
  float aa = fwidth(ndl) + 0.002;
  // Three hard steps: shade, mid, lit.
  float light = 0.5 * smoothstep(-0.05 - aa, -0.05 + aa, ndl) + 0.5 * smoothstep(0.45 - aa, 0.45 + aa, ndl);
  vec3 shade = mix(uColor, uInk, 0.42);
  vec3 mid = mix(uColor, uInk, 0.16);
  vec3 col = mix(shade, mix(mid, uColor, smoothstep(0.5, 1.0, light)), smoothstep(0.0, 0.5, light));
  // Metal: one hard highlight step towards paper.
  vec3 h = normalize(l + v);
  float ndh = dot(n, h);
  float sa = fwidth(ndh) + 0.002;
  col = mix(col, mix(uColor, uPaper, 0.75), uMetal * smoothstep(0.93 - sa, 0.93 + sa, ndh));
  // Pen hatching in the shade step (screen-space diagonals).
  float hx = (gl_FragCoord.x + gl_FragCoord.y) / 5.0;
  float hatch = 1.0 - smoothstep(0.12, 0.32, abs(fract(hx) - 0.5));
  col = mix(col, uInk, hatch * (1.0 - smoothstep(0.1, 0.4, light)) * 0.35 * uHatch);
  // Ink where the surface turns away (inner silhouettes the hull misses).
  float rim = 1.0 - smoothstep(0.08, 0.2, abs(dot(n, v)));
  col = mix(col, uInk, rim * 0.7);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

const outlineVertex = /* glsl */ `
attribute vec3 outlineNormal;
uniform float uWidth;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 nv = normalize(normalMatrix * outlineNormal);
  // Width grows with distance so the line holds its size on screen.
  mv.xyz += nv * uWidth * max(-mv.z, 0.05);
  gl_Position = projectionMatrix * mv;
}
`;

const outlineFragment = /* glsl */ `
uniform vec3 uInk;
void main() {
  gl_FragColor = vec4(uInk, 1.0);
  #include <colorspace_fragment>
}
`;

/** World light for the gear: high and to the left, like the scene's sun. */
export const GEAR_LIGHT = new Vector3(-0.45, 0.8, 0.55).normalize();

const toonCache = new Map<string, ShaderMaterial>();

export function toonMaterial(color: string, opts: ToonOptions = {}): ShaderMaterial {
  const key = `${color}|${opts.metal ? 1 : 0}|${opts.hatch === false ? 0 : 1}|${opts.doubleSide ? 1 : 0}`;
  const hit = toonCache.get(key);
  if (hit) return hit;
  const m = new ShaderMaterial({
    vertexShader: toonVertex,
    fragmentShader: toonFragment,
    side: opts.doubleSide ? DoubleSide : FrontSide,
    uniforms: {
      uColor: { value: new Color(color) },
      uInk: { value: new Color(INK) },
      uPaper: { value: new Color(PAPER) },
      uLightDir: { value: GEAR_LIGHT.clone() },
      uMetal: { value: opts.metal ? 1 : 0 },
      uHatch: { value: opts.hatch === false ? 0 : 1 },
    },
  });
  toonCache.set(key, m);
  return m;
}

const outlineCache = new Map<number, ShaderMaterial>();

/** Ink hull. `width` is the line half-width as a fraction of view distance
 *  (0.0016 ≈ 1.5 px at a 50° fov on a 900 px tall canvas). */
export function outlineMaterial(width = 0.0016): ShaderMaterial {
  const hit = outlineCache.get(width);
  if (hit) return hit;
  const m = new ShaderMaterial({
    vertexShader: outlineVertex,
    fragmentShader: outlineFragment,
    side: BackSide,
    uniforms: { uInk: { value: new Color(INK) }, uWidth: { value: width } },
  });
  outlineCache.set(width, m);
  return m;
}

/**
 * Add `outlineNormal`: the normal averaged over every vertex sharing a
 * position, so the hull stays closed across hard edges. Mutates and returns.
 */
export function withOutlineNormals(geo: BufferGeometry): BufferGeometry {
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const sums = new Map<string, [number, number, number]>();
  const keyOf = (i: number) => `${Math.round(pos.getX(i) * 1e5)},${Math.round(pos.getY(i) * 1e5)},${Math.round(pos.getZ(i) * 1e5)}`;
  for (let i = 0; i < pos.count; i++) {
    const k = keyOf(i);
    const s = sums.get(k) ?? [0, 0, 0];
    s[0] += nor.getX(i);
    s[1] += nor.getY(i);
    s[2] += nor.getZ(i);
    sums.set(k, s);
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const s = sums.get(keyOf(i))!;
    const l = Math.hypot(s[0], s[1], s[2]) || 1;
    out[i * 3] = s[0] / l;
    out[i * 3 + 1] = s[1] / l;
    out[i * 3 + 2] = s[2] / l;
  }
  geo.setAttribute("outlineNormal", new BufferAttribute(out, 3));
  return geo;
}

/** Wrap tube arrays as a geometry; smooth tubes reuse the normal as the hull normal. */
export function tubeGeometry(t: TubeArrays): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(t.positions, 3));
  g.setAttribute("normal", new BufferAttribute(t.normals, 3));
  g.setAttribute("outlineNormal", new BufferAttribute(t.normals, 3));
  g.setAttribute("uv", new BufferAttribute(t.uvs, 2));
  g.setIndex(new BufferAttribute(t.index, 1));
  g.computeBoundingSphere();
  return g;
}
