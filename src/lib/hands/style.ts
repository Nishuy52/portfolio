/**
 * The look of the hands: the site's sketch style (SPEC §3, §13). Ink does
 * the drawing (contours, seams, creases, tapered pen strokes that follow the
 * form and gather in the shade); colour is a light two-tone wash over paper.
 * At night the sketch is a negative, like the scene: pale ink on dark blue,
 * hatching the lit side.
 *
 * Strokes and lines live on the surface, not the screen, so they stay put on
 * the glove as it moves, and step their spacing to stay pen-sized.
 *
 * Contours are an inverted hull a constant number of pixels wide, with a
 * hand-drawn swell. Colours are mixed in linear light and encoded by three's
 * colorspace chunk (the site's Canvas is `flat`), like the terrain.
 */

import { BackSide, Color, Float32BufferAttribute, FrontSide, ShaderMaterial, type Side, Vector3 } from "three";
import { type HandQuality, TO_ELBOW } from "./geometry";

export interface HandPalette {
  /** Glove shell (back of the hand and fingers). */
  shell: string;
  /** Leather palm, finger pads and thumb wrap. */
  leather: string;
  /** Cuff tab and tool accents. */
  accent: string;
  /** Jacket sleeve. */
  sleeve: string;
  /** Every drawn line. */
  ink: string;
  /** The sheet in the light and in the shade: what the wash sits on. */
  paper: string;
  shade: string;
  /** 1 = night negative: pale ink that hatches the lit side. */
  negative: number;
}

export const DEFAULT_HAND_PALETTE: HandPalette = {
  shell: "#7389A8",
  leather: "#D0AA7C",
  accent: "#E2703A",
  sleeve: "#6FAACF",
  ink: "#1E2328",
  paper: "#F3EDE1",
  shade: "#B9B4AC",
  negative: 0,
};

/** Fields this needs from the scene's palette (lib/scene/scenePalette). */
export interface SceneColours {
  ink: string;
  snowLit: string;
  snowShade: string;
  negative: number;
}

/** The hands' colours under the scene's current light: same ink, same
 *  sheet, same negative at night. The dyes stay; the wash mutes them. */
export function handPaletteFor(scene: SceneColours, base: Partial<HandPalette> = {}): HandPalette {
  return { ...DEFAULT_HAND_PALETTE, ...base, ink: scene.ink, paper: scene.snowLit, shade: scene.snowShade, negative: scene.negative };
}

/** Per-stroke randomness. Slower variation is baked per vertex (`penNoise`). */
const NOISE = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * vec3(443.897, 441.423, 437.195));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}
`;

const hash = (x: number, y: number, z: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
};
const smooth = (t: number) => t * t * (3 - 2 * t);
function noise(x: number, y: number, z: number): number {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [smooth(x - i), smooth(y - j), smooth(z - k)];
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const [a, b, d] = [c & 1, (c >> 1) & 1, c >> 2];
    sum += (a ? u : 1 - u) * (b ? v : 1 - v) * (d ? w : 1 - w) * hash(i + a, j + b, k + d);
  }
  return sum;
}

/** The hand's unevenness, baked per vertex so no pixel pays for it: pen
 *  pressure, breaks in the line, and the wobble of the wash's edge. */
export function penNoise(rest: ArrayLike<number>): Float32BufferAttribute {
  const out = new Float32Array(rest.length);
  for (let i = 0; i < rest.length; i += 3) {
    const [x, y, z] = [rest[i], rest[i + 1], rest[i + 2]];
    out[i] = noise(x * 140, y * 140, z * 140);
    out[i + 1] = noise(x * 60 + 7, y * 60 + 7, z * 60 + 7);
    out[i + 2] = noise(x * 110, y * 110, z * 110);
  }
  return new Float32BufferAttribute(out, 3);
}

/** The drawing: wash, ink lines, pen hatching. Shared by glove and tool. */
const INKING = /* glsl */ `
uniform vec3 uInk;
uniform vec3 uPaper;
uniform vec3 uShade;
uniform float uNegative;
uniform vec3 uLightDir;
uniform float uQuality;
uniform float uPixelRatio;

// Coverage of a line about px CSS pixels wide centred where d = 0; fw is how
// much d changes in a pixel. Fades out where the surface is so oblique that
// it would smear. Callers work fw out from the pattern's own derivatives,
// taken once: a derivative inside a branch makes the GPU run every branch.
float inkLine(float d, float px, float fw) {
  px *= uPixelRatio;
  return 1.0 - smoothstep(px * 0.5 - 0.5, px * 0.5 + 0.6, abs(d) / max(fw, 1e-6));
}

// One layer of pen strokes: lines of constant c.x, each broken into strokes
// along c.y that start and stop where they like and taper at both ends. The
// spacing steps by octaves so strokes keep their size on screen.
// fw is fwidth(c.x), taken by the caller outside any branch.
float strokes(vec2 c, float fw, float spacing, float strokeLength, float drive, float seed) {
  if (drive < 0.02) return 0.0;
  fw = max(fw, 1e-7);
  float per = fw / uPixelRatio; // metres per CSS px
  float oct = exp2(floor(log2(max(per * 4.4 / spacing, 0.3)) + 0.5));
  spacing *= oct;
  strokeLength *= oct;
  float bend = 0.3 * spacing * sin((c.y * 80.0 + c.x * 37.0) / oct + seed);
  float x = (c.x + bend) / spacing;
  float row = floor(x);
  // Most pixels lie between two strokes: done with them here.
  float d = abs(fract(x) - 0.5) * spacing / fw;
  if (d > (0.4 + 0.45 * drive) * uPixelRatio + 0.5) return 0.0;
  float r1 = hash31(vec3(row, seed, 3.1));
  float y = c.y / strokeLength + r1 * 7.0;
  float cell = floor(y);
  float r2 = hash31(vec3(row, cell, seed));
  float along = fract(y);
  float reach = 0.55 + 0.45 * r2;
  float taper = smoothstep(0.0, 0.25, along) * (1.0 - smoothstep(reach - 0.3, reach, along));
  float gate = smoothstep(r2 * 0.75 - 0.1, r2 * 0.75 + 0.12, drive);
  float halfPx = (0.4 + 0.45 * drive) * taper * gate * uPixelRatio;
  return (1.0 - smoothstep(halfPx - 0.5, halfPx + 0.5, d)) * step(0.02, taper * gate) * min(1.0, halfPx * 2.0);
}

// Two-tone wash over the sheet with an uneven brushed edge.
vec3 wash(vec3 base, float ndl, float brush, out float light) {
  float wobble = (brush - 0.5) * 0.24;
  float aa = fwidth(ndl) + 0.03;
  light = 0.55 * smoothstep(-aa, aa, ndl - 0.02 + wobble) + 0.45 * smoothstep(-aa, aa, ndl - 0.5 + wobble);
  vec3 lit = mix(uPaper, uPaper * base, 0.92);
  vec3 dark = mix(uShade, uShade * base, 0.86);
  // In the negative the sheet is dark: let the dye tint it instead.
  lit = mix(lit, mix(uPaper, base, 0.3), uNegative);
  dark = mix(dark, mix(uShade, base, 0.16), uNegative);
  return mix(dark, lit, light);
}

// How hard the pen works here: the shade by day, the light at night.
float penDrive(float ndl) {
  float lit = smoothstep(-0.45, 0.6, ndl);
  return mix(1.0 - lit, max(lit - 0.5, 0.0) * 0.8, uNegative);
}
`;

const vertexCommon = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
attribute vec4 aPen;
attribute vec4 aLine;
`;

const fillVertex = /* glsl */ `
${vertexCommon}
varying vec3 vRest;
varying vec4 vPen;
varying vec4 vLine;
varying vec3 vNormalV;
varying vec3 vViewPos;

void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
  vNormalV = normalize(normalMatrix * objectNormal);
  vViewPos = mv.xyz;
  // The pattern is the right hand's; the left is its mirror image.
  vRest = vec3(position.x * sign(aPen.w), position.yz);
  vPen = vec4(aPen.xyz, abs(aPen.w));
  vLine = aLine;
  gl_Position = projectionMatrix * mv;
}
`;

const fillFragment = /* glsl */ `
uniform vec3 uShell;
uniform vec3 uLeather;
uniform vec3 uAccent;
uniform vec3 uSleeve;
${NOISE}
${INKING}

varying vec3 vRest;
varying vec4 vPen;
varying vec4 vLine;
varying vec3 vNormalV;
varying vec3 vViewPos;

// The leather's edge on the palm: > 0 on the leather, metres from it.
float palmLeather(vec3 p) {
  return -p.z - 0.0045 - 0.004 * smoothstep(0.02, -0.01, p.y);
}

void main() {
  vec3 n = normalize(vNormalV);
  vec3 v = normalize(-vViewPos);
  float part = vPen.w;
  bool isPalm = part < 1.5;

  // Pen pressure, and the odd skip.
  float wob = vPen.x;
  float gap = smoothstep(0.07, 0.17, vPen.y);

  // Change per pixel of a pattern with gradient g over these coordinates.
  vec3 restX = dFdx(vRest), restY = dFdy(vRest);
  vec3 lineX = dFdx(vLine.xyz), lineY = dFdy(vLine.xyz);
  vec3 fwRest = abs(restX) + abs(restY);
  vec3 fwLine = abs(lineX) + abs(lineY);
  float fwJoint = fwidth(vLine.w);
  #define OVER_REST(g) (abs(dot(g, restX)) + abs(dot(g, restY)))
  #define OVER_LINE(g) (abs(dot(g, lineX)) + abs(dot(g, lineY)))
  vec2 hatchFw;

  vec3 base = uShell;
  float ink = 0.0;
  // Hatching runs round the form: x picks the stroke, y runs along it.
  vec2 hatchAt;

  if (isPalm) {
    vec3 p = vRest;
    hatchAt = vec2(p.y + p.x * 0.55, p.x - p.y * 0.55);
    hatchFw = vec2(OVER_REST(vec3(0.55, 1.0, 0.0)), OVER_REST(vec3(1.35, 0.56, 0.0)));
    float palmar = smoothstep(-0.001, -0.006, p.z);
    float dorsal = 1.0 - smoothstep(-0.001, 0.004, -p.z);
    // Leather palm: the whole front of the hand down to the heel.
    float edge = palmLeather(p);
    float leather = step(0.0, edge) * step(-0.004, p.y);
    base = mix(base, uLeather, leather);
    ink = max(ink, inkLine(edge, 1.0 + wob, fwRest.z) * step(-0.004, p.y) * gap);
    ink = max(ink, inkLine(p.y + 0.004, 1.0 + wob, fwRest.y) * palmar * gap);
    // Reinforced patch across the palm, stitched just inside its edge.
    vec2 q = vec2((p.x + 0.001) / 0.027, (p.y - 0.054) / 0.029);
    vec2 q2 = q * q;
    float level = sqrt(length(q2));
    float fwLevel = OVER_REST(vec3(q * q2 / vec2(0.027, 0.029), 0.0)) / max(level * level * level, 0.05);
    ink = max(ink, inkLine(level - 1.0, 1.0 + wob, fwLevel) * palmar * gap);
    float dash = step(0.42, fract(atan(q.y, q.x) * 8.0));
    ink = max(ink, inkLine(level - 0.88, 0.9, fwLevel) * palmar * dash * 0.8 * uQuality);
    // Back of the hand: the edge of the knuckle padding and the seams that
    // run from it down to the wrist.
    float arc = p.y - (0.078 - 5.0 * p.x * p.x);
    ink = max(ink, inkLine(arc, 1.0 + wob, OVER_REST(vec3(10.0 * p.x, 1.0, 0.0))) * dorsal * step(abs(p.x), 0.037) * gap);
    float run = step(0.026, p.y) * step(arc, 0.0);
    ink = max(ink, inkLine(abs(p.x - 0.001) - 0.0105 - 0.05 * max(p.y - 0.03, 0.0), 0.8 + 0.6 * wob, fwRest.x) * dorsal * run * gap * 0.8);
    // Wrist: elastic gather, then a strap with a tab in the accent colour.
    float strap = step(p.y, 0.006) * step(-0.015, p.y);
    float tab = strap * dorsal * step(-0.012, p.x) * step(p.x, 0.024);
    base = mix(base, uAccent, tab);
    ink = max(ink, max(inkLine(p.y - 0.006, 1.0 + wob, fwRest.y), inkLine(p.y + 0.015, 1.0 + wob, fwRest.y)) * gap);
    ink = max(ink, max(inkLine(p.x + 0.012, 1.0, fwRest.x), inkLine(p.x - 0.024, 1.0, fwRest.x)) * strap * dorsal);
    float gatherRow = p.x * 1.0 + 0.0015 * sin(p.y * 300.0);
    float gather = inkLine(abs(fract(gatherRow / 0.006) - 0.5) * 0.006, 0.8, fwRest.x) * smoothstep(0.006, 0.009, p.y) * smoothstep(0.02, 0.012, p.y);
    ink = max(ink, gather * dorsal * 0.55 * uQuality);
  } else if (part < 3.5) {
    bool isThumb = part > 2.5;
    float across = vLine.x, fromTip = vLine.y, back = vLine.z;
    hatchAt = vec2(fromTip + across * 0.35, across + back * 1.2);
    hatchFw = vec2(OVER_LINE(vec3(0.35, 1.0, 0.0)), OVER_LINE(vec3(1.15, 1.0, 0.96)));
    float palmar = step(back, 0.0);
    // Leather front, wrapped over the tip; the thumb wears more of it.
    float wrap = isThumb ? 0.0025 : 0.0005;
    float cap = fromTip + (isThumb ? 0.017 : 0.0125) + across * across * 60.0;
    float edge = max(wrap - back, cap);
    float fwEdge = wrap - back > cap ? fwLine.z : OVER_LINE(vec3(120.0 * across, 1.0, 0.0));
    // Near its root a digit takes over the palm's edge, so the two meet.
    float root = isThumb ? smoothstep(-0.05, -0.078, fromTip) : smoothstep(-0.068, -0.082, fromTip);
    edge = mix(edge, palmLeather(vRest), root);
    fwEdge = mix(fwEdge, fwRest.z, root);
    base = mix(base, uLeather, step(0.0, edge));
    ink = max(ink, inkLine(edge, 1.0 + wob * 0.9, fwEdge) * gap * 0.9);
    // Creases where the finger bends: across the back, and folds in front.
    float shift = vLine.w + 0.0004 * sin(across * 700.0 + vRest.y * 90.0);
    float crease = max(inkLine(shift - 0.0022, 0.9, fwJoint), inkLine(shift + 0.0026, 0.9, fwJoint));
    crease = max(crease, inkLine(shift, 1.0, fwJoint) * palmar);
    ink = max(ink, crease * smoothstep(0.0085, 0.004, abs(across + 0.0012 * sin(shift * 900.0))) * gap * 0.75 * uQuality);
  } else {
    float around = vLine.x, s = vLine.y, fold = vLine.z;
    base = uSleeve;
    float girth = around * 0.27;
    hatchAt = vec2(s + 0.004 * sin(around * 12.566) + girth * 0.3, girth);
    float swing = 0.05 * cos(around * 12.566) + 0.081;
    hatchFw = vec2(OVER_LINE(vec3(swing, 1.0, 0.0)), OVER_LINE(vec3(swing + 0.216, 1.0, 0.0)));
    // Hem and its stitching, the cuff tab, and the folds' own lines.
    ink = max(ink, inkLine(s - 0.0135, 1.0 + wob, fwLine.y) * gap);
    ink = max(ink, inkLine(s - 0.0165, 0.8, fwLine.y) * step(0.4, fract(girth / 0.005)) * 0.7 * uQuality);
    float onBack = abs(around < 0.5 ? around : around - 1.0);
    float tab = step(0.024, s) * step(s, 0.043) * step(onBack, 0.13);
    base = mix(base, mix(uSleeve, uInk, 0.35 * (1.0 - uNegative)), tab);
    ink = max(ink, max(inkLine(s - 0.024, 1.1, fwLine.y), inkLine(s - 0.043, 1.1, fwLine.y)) * step(onBack, 0.13));
    ink = max(ink, inkLine(onBack - 0.13, 1.1, fwLine.x) * step(0.024, s) * step(s, 0.043));
    float valley = smoothstep(-0.55, -0.85, fold);
    float long_ = smoothstep(0.35, 0.6, 0.5 + 0.28 * sin(around * 23.0 + s * 41.0) + 0.22 * sin(s * 77.0 - around * 31.0));
    ink = max(ink, inkLine(fold + 0.8, 1.2 + wob, fwLine.z) * long_ * gap * 0.85 * uQuality * step(0.05, s));
    base = mix(base, base * 0.8, valley * long_);
    // Where the arm bends the cloth bunches: creases that run in from the
    // inside of the elbow and die out round the arm.
    float bunch = 0.0;
    for (int i = -2; i <= 2; i++) {
      float k = float(i);
      // Fanned: close together inside the bend, apart round the back.
      float at = s - ${TO_ELBOW.toFixed(3)} - k * (0.011 + 0.03 * (0.5 - onBack)) + 0.003 * sin(around * 25.0 + k * 2.4);
      bunch = max(bunch, inkLine(at, 1.6 + wob - 0.3 * abs(k), fwLine.y) * smoothstep(0.1 + 0.06 * abs(k), 0.2 + 0.06 * abs(k), onBack));
    }
    ink = max(ink, bunch * gap * 0.9);
  }

  float ndl = dot(n, uLightDir);
  float light;
  vec3 col = wash(base, ndl, vPen.z, light);

#ifdef HATCH
  float drive = penDrive(ndl + (part > 3.5 ? vLine.z * 0.25 : 0.0));
  float pen = strokes(hatchAt, hatchFw.x, 0.002, 0.034, drive, part);
  if (drive > 0.51) pen = max(pen, strokes(vec2(hatchAt.x + hatchAt.y * 0.8, hatchAt.y), hatchFw.y, 0.0026, 0.026, max(drive - 0.5, 0.0) * 1.5, 8.0 + part));
  col = mix(col, uInk, pen * 0.72);
#endif

  col = mix(col, uInk, clamp(ink, 0.0, 1.0) * 0.85);

  // Ink where the surface turns away: folds and overlaps the hull misses.
  float rim = 1.0 - smoothstep(0.1, 0.2 + 0.1 * wob, dot(n, v));
  col = mix(col, uInk, rim * 0.8);

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

const outlineVertex = /* glsl */ `
${vertexCommon}
uniform float uOutline; // view-space width of one CSS px at unit depth
uniform float uOutlinePx;
void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
  vec3 nv = normalize(normalMatrix * objectNormal);
  // Pen pressure: the stroke swells and thins along the contour.
  float weight = 0.5 + aPen.y;
  mv.xyz += nv * uOutline * uOutlinePx * weight * max(-mv.z, 0.0);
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

export interface HandMaterials {
  fill: ShaderMaterial;
  outline: ShaderMaterial;
  /** Rigid things the hands carry (the ice tool): colours per vertex. */
  prop: ShaderMaterial;
  propOutline: ShaderMaterial;
}

const propVertex = /* glsl */ `
attribute vec3 aColor;
attribute vec3 aRest;
attribute vec3 aPen;
varying vec3 vRest;
varying vec3 vPen;
varying vec3 vColor3;
varying vec3 vNormalV;
varying vec3 vViewPos;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormalV = normalize(normalMatrix * normal);
  vViewPos = mv.xyz;
  vRest = aRest;
  vPen = aPen;
  vColor3 = aColor;
  gl_Position = projectionMatrix * mv;
}
`;

const propFragment = /* glsl */ `
${NOISE}
${INKING}
varying vec3 vRest;
varying vec3 vPen;
varying vec3 vColor3;
varying vec3 vNormalV;
varying vec3 vViewPos;
void main() {
  vec3 n = normalize(vNormalV);
  float ndl = dot(n, uLightDir);
  float light;
  vec3 col = wash(vColor3, ndl, vPen.z, light);
#ifdef HATCH
  vec2 at = vec2(vRest.y + vRest.z * 0.6 + vRest.x, vRest.z - vRest.y * 0.6 + vRest.x);
  float pen = strokes(at, fwidth(at.x), 0.002, 0.03, penDrive(ndl), 2.0);
  col = mix(col, uInk, pen * 0.7);
#endif
  float rim = 1.0 - smoothstep(0.08, 0.2, dot(n, normalize(-vViewPos)));
  col = mix(col, uInk, rim * 0.7);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

const propOutlineVertex = /* glsl */ `
attribute vec3 outlineNormal;
attribute vec3 aPen;
uniform float uOutline;
uniform float uOutlinePx;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 nv = normalize(normalMatrix * outlineNormal);
  float weight = 0.5 + aPen.y;
  mv.xyz += nv * uOutline * uOutlinePx * weight * max(-mv.z, 0.0);
  gl_Position = projectionMatrix * mv;
}
`;

export function createHandMaterials(quality: HandQuality = "full", palette: HandPalette = DEFAULT_HAND_PALETTE): HandMaterials {
  const full = quality === "full";
  // One set of uniforms, shared by reference.
  const u = {
    uShell: { value: new Color() },
    uLeather: { value: new Color() },
    uAccent: { value: new Color() },
    uSleeve: { value: new Color() },
    uInk: { value: new Color() },
    uPaper: { value: new Color() },
    uShade: { value: new Color() },
    uNegative: { value: 0 },
    uLightDir: { value: new Vector3(-0.45, 0.8, 0.55).normalize() },
    uQuality: { value: full ? 1 : 0 },
    uPixelRatio: { value: 1 },
    uOutline: { value: 0.0013 },
    uOutlinePx: { value: full ? 1.7 : 1.5 },
  };
  const defines: Record<string, string> = full ? { HATCH: "" } : {};
  const make = (vertexShader: string, fragmentShader: string, side: Side) =>
    new ShaderMaterial({ vertexShader, fragmentShader, side, uniforms: u, defines: { ...defines } });
  const m: HandMaterials = {
    fill: make(fillVertex, fillFragment, FrontSide),
    outline: make(outlineVertex, outlineFragment, BackSide),
    prop: make(propVertex, propFragment, FrontSide),
    propOutline: make(propOutlineVertex, outlineFragment, BackSide),
  };
  applyHandPalette(m, palette);
  return m;
}

export function applyHandPalette(m: HandMaterials, p: Partial<HandPalette>): void {
  const full = { ...DEFAULT_HAND_PALETTE, ...p };
  const u = m.outline.uniforms;
  u.uShell.value.set(full.shell);
  u.uLeather.value.set(full.leather);
  u.uAccent.value.set(full.accent);
  u.uSleeve.value.set(full.sleeve);
  u.uInk.value.set(full.ink);
  u.uPaper.value.set(full.paper);
  u.uShade.value.set(full.shade);
  u.uNegative.value = full.negative;
}

/** Light direction in view space (camera-relative): the scene's sun turned
 *  by the camera's inverse rotation. */
export function setHandLight(m: HandMaterials, viewDir: Vector3): void {
  m.outline.uniforms.uLightDir.value.copy(viewDir).normalize();
}

/** Keep lines a constant on-screen width: call when the camera's fov or the
 *  drawing-buffer size changes. */
export function setHandViewport(m: HandMaterials, fovDeg: number, heightCssPx: number, pixelRatio: number, outlinePx?: number): void {
  const u = m.outline.uniforms;
  u.uOutline.value = (2 * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(1, heightCssPx);
  if (outlinePx !== undefined) u.uOutlinePx.value = outlinePx;
  u.uPixelRatio.value = pixelRatio;
}

export function disposeHandMaterials(m: HandMaterials): void {
  for (const k of Object.values(m)) k.dispose();
}
