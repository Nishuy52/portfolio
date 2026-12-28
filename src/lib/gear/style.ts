/**
 * Gear illustration style (SPEC §3): toon-stepped shading with ink outlines
 * and pen hatching in the shade step, on the site's paper and ink, with real
 * anodised accent colours. Self-contained here; unified with the scene's
 * materials when the phases merge.
 *
 * Outlines are inverted hulls: a back-face copy pushed out along a smoothed
 * normal (`outlineNormal`) by a width that grows with view distance, so the
 * ink line stays about the same on screen. Hard-edged pieces (nut wedges,
 * hangers) get averaged normals so the hull does not split at corners, and
 * their creases are drawn as ink lines (`creaseGeometry`).
 *
 * Colours are mixed in linear light and encoded by three's colorspace chunk,
 * as the scene does; use a `flat` Canvas (no tone mapping) so lit colours
 * equal the hex values.
 */

import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  EdgesGeometry,
  FrontSide,
  LineBasicMaterial,
  ShaderMaterial,
  Vector3,
} from "three";
import { createTubeArrays, writeTube, type TubeArrays, type TubeOptions } from "./tube";
import type { Vec3 } from "./types";

export const INK = "#1E2328";
export const PAPER = "#F3EDE1";
export const ICE_TINT = "#CFE3EC";

/**
 * Material colours. Anodised colours are typical of current hardware, not
 * any one brand. Cams follow the near-universal size sequence (see cam.ts).
 */
export const GEAR_COLORS = {
  alloy: "#B8BCC1", // bare 7075 aluminium (carabiners, nut heads)
  steel: "#9BA1A7", // stainless wire, bolts, ice-screw tubes (chromoly)
  stainless: "#C4C7CB", // hangers
  sleeve: "#6E747A", // swage sleeves, axles
  trigger: "#3A3F45", // cam triggers, thumb loops (dark anodise / plastic)
  dyneema: "#C5D2DA", // white dyneema, cooled so it reads on paper
  dogbone: "#2F5E8C", // nylon quickdraw dogbone
  cordelette: "#5D7F3B", // 7 mm nylon accessory cord
  keeper: "#2A2E33", // rubber rope-end keeper
  rope: "#E4482A", // single dynamic rope, the strongest colour on the page
  ropeWeave: "#173E8C", // contrasting weave
  gateLock: "#D9A62E", // screwgate sleeve accent
  screwTube: "#A3B2B9", // ice screw tube: cool polished aluminium
  screwTip: "#B9B5AB", // its stainless tip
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
  /** Contrast colour of a braided sheath (rope, cord). Needs uv.x in metres along the rope. */
  weave?: string;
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

/** With the look as uniforms, or as varyings where many parts are drawn as one (components/rigs). */
export const toonFragment = (look: "uniform" | "varying") => /* glsl */ `
uniform vec3 uInk;
uniform vec3 uPaper;
uniform vec3 uLightDir;
${look} vec3 uColor;
${look} float uMetal;
${look} float uHatch;
${look} float uWeave;
${look} vec3 uWeaveColor;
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
  vec3 base = uColor;
  float yarn = 0.0;
  if (uWeave > 0.5) {
    // Braided sheath: strands spiral both ways round the rope. Tracer strands
    // carry the contrast colour; the rest show as fine ink lines up close.
    float a = vUv.x / 0.034 + vUv.y;
    float b = vUv.x / 0.034 - vUv.y;
    float w = max(fwidth(vUv.x) / 0.034, 1e-4) * 1.5;
    float ta = abs(fract(a) - 0.5), tb = abs(fract(b) - 0.5);
    float tracer = max(1.0 - smoothstep(0.085 - w, 0.085 + w, ta), 1.0 - smoothstep(0.085 - w, 0.085 + w, tb));
    base = mix(base, uWeaveColor, tracer);
    float fine = max(fract(a * 7.0), fract(b * 7.0));
    yarn = smoothstep(0.8, 0.92, fine) * (1.0 - smoothstep(0.03, 0.09, w));
  }
  // A light wash: the lit step lets a little paper through.
  vec3 lit = mix(base, uPaper, 0.06);
  vec3 shade = mix(base, uInk, 0.38);
  vec3 mid = mix(base, uInk, 0.12);
  vec3 col = mix(shade, mix(mid, lit, smoothstep(0.5, 1.0, light)), smoothstep(0.0, 0.5, light));
  col = mix(col, uInk, yarn * 0.4);
  // Metal: one hard highlight step towards paper, on curved surfaces only: a
  // flat plate would flash all over at once.
  vec3 h = normalize(l + v);
  float ndh = dot(n, h);
  float sa = fwidth(ndh) + 0.002;
  col = mix(col, mix(uColor, uPaper, 0.75), uMetal * smoothstep(0.93 - sa, 0.93 + sa, ndh) * step(1e-4, length(fwidth(n))));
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

export const outlineFragment = /* glsl */ `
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
  const key = `${color}|${opts.metal ? 1 : 0}|${opts.hatch === false ? 0 : 1}|${opts.doubleSide ? 1 : 0}|${opts.weave ?? ""}`;
  const hit = toonCache.get(key);
  if (hit) return hit;
  const m = new ShaderMaterial({
    vertexShader: toonVertex,
    fragmentShader: toonFragment("uniform"),
    side: opts.doubleSide ? DoubleSide : FrontSide,
    // Pushed back a little so crease lines sit on top.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    uniforms: {
      uColor: { value: new Color(color) },
      uInk: { value: new Color(INK) },
      uPaper: { value: new Color(PAPER) },
      uLightDir: { value: GEAR_LIGHT.clone() },
      uMetal: { value: opts.metal ? 1 : 0 },
      uHatch: { value: opts.hatch === false ? 0 : 1 },
      uWeave: { value: opts.weave ? 1 : 0 },
      uWeaveColor: { value: new Color(opts.weave ?? color) },
    },
  });
  toonCache.set(key, m);
  return m;
}

const outlineCache = new Map<number, ShaderMaterial>();

/** Ink hull. `width` is the line half-width as a fraction of view distance
 *  (0.0013 ≈ 1.3 px at a 50° fov on a 900 px tall canvas). */
export function outlineMaterial(width = 0.0013): ShaderMaterial {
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
  // Vertices in one place, to a hundredth of a millimetre: each value is
  // numbered, so that the three go into one number as the key.
  const values = new Map<number, number>();
  const at = (v: number) => {
    const r = Math.round(v * 1e5);
    let n = values.get(r);
    if (n === undefined) values.set(r, (n = values.size));
    return n;
  };
  const n = pos.count * 3;
  const first = new Map<number, number>();
  const same = new Uint32Array(pos.count);
  const sums = new Float64Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const key = (at(pos.getX(i)) * n + at(pos.getY(i))) * n + at(pos.getZ(i));
    const f = first.get(key) ?? i;
    if (f === i) first.set(key, i);
    same[i] = f;
    sums[f * 3] += nor.getX(i);
    sums[f * 3 + 1] += nor.getY(i);
    sums[f * 3 + 2] += nor.getZ(i);
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const s = same[i] * 3;
    const l = Math.hypot(sums[s], sums[s + 1], sums[s + 2]) || 1;
    for (let k = 0; k < 3; k++) out[i * 3 + k] = sums[s + k] / l;
  }
  geo.setAttribute("outlineNormal", new BufferAttribute(out, 3));
  return geo;
}

/** Ink for crease lines (1 px). */
export const creaseMaterial = new LineBasicMaterial({ color: INK });

/** Creases sharper than `angle` degrees, for ink lines on hard-edged parts. */
export function creaseGeometry(geo: BufferGeometry, angle = 32): BufferGeometry {
  return new EdgesGeometry(geo, angle);
}

const shapes = new Map<string, BufferGeometry>();

/**
 * Build a rigid part once and share it: every piece's geometry is a pure
 * function of its key. Shared parts live for the life of the page.
 */
export function sharedGeometry(key: string, build: () => BufferGeometry): BufferGeometry {
  let g = shapes.get(key);
  if (!g) {
    g = withOutlineNormals(build());
    shapes.set(key, g);
  }
  return g;
}

export function sharedCreases(key: string, geo: BufferGeometry): BufferGeometry {
  const k = `creases|${key}`;
  let g = shapes.get(k);
  if (!g) {
    g = creaseGeometry(geo);
    shapes.set(k, g);
  }
  return g;
}

/** Everything shared here lets go of the renderer it was last drawn with,
 *  which each of them keeps alive. It can go on being used: another renderer
 *  takes it up again. */
export function releaseSharedGear(): void {
  for (const m of [...toonCache.values(), ...outlineCache.values(), creaseMaterial]) m.dispose();
  for (const g of shapes.values()) g.dispose();
}

/** A swept tube whose buffers are rewritten in place as its centreline moves. */
export interface LiveTube {
  geometry: BufferGeometry;
  arrays: TubeArrays;
  points: Float32Array;
  key: string;
}

export function createLiveTube(count: number, opts: TubeOptions): LiveTube {
  const arrays = createTubeArrays(count, opts);
  const g = new BufferGeometry();
  const attribute = (a: Float32Array, n: number) => new BufferAttribute(a, n).setUsage(DynamicDrawUsage);
  const normal = attribute(arrays.normals, 3);
  g.setAttribute("position", attribute(arrays.positions, 3));
  g.setAttribute("normal", normal);
  // A tube's own normals already close its hull.
  g.setAttribute("outlineNormal", normal);
  g.setAttribute("uv", attribute(arrays.uvs, 2));
  g.setIndex(new BufferAttribute(arrays.index, 1));
  return { geometry: g, arrays, points: new Float32Array(count * 3), key: tubeKey(count, opts) };
}

const tubeKey = (n: number, o: TubeOptions) => `${n}|${o.radial ?? 8}|${o.closed ? 1 : 0}|${o.caps ?? ""}`;

/** Re-sweep after `tube.points` has been filled. */
export function refreshLiveTube(tube: LiveTube, opts: TubeOptions): void {
  writeTube(tube.points, tube.points.length / 3, opts, tube.arrays);
  for (const name of ["position", "normal", "uv"]) tube.geometry.attributes[name].needsUpdate = true;
  tube.geometry.computeBoundingSphere();
}

/** The tube for a new centreline, reusing `tube` when it still fits. The old one is disposed when it does not. */
export function sweepLiveTube(tube: LiveTube | null, points: readonly Vec3[], opts: TubeOptions): LiveTube {
  let t = tube;
  if (!t || t.key !== tubeKey(points.length, opts)) {
    t?.geometry.dispose();
    t = createLiveTube(points.length, opts);
  }
  for (let i = 0; i < points.length; i++) t.points.set(points[i], i * 3);
  refreshLiveTube(t, opts);
  return t;
}

/** A fixed tube as a geometry. */
export function tubeGeometry(t: TubeArrays): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(t.positions, 3));
  g.setAttribute("normal", new BufferAttribute(t.normals, 3));
  g.setAttribute("uv", new BufferAttribute(t.uvs, 2));
  g.setIndex(new BufferAttribute(t.index, 1));
  return g;
}
