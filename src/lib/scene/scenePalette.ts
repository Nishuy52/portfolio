/**
 * Colours and light of the 3D backdrop over the time of day: night (moonlit,
 * blue hour) -> alpenglow -> day -> summit glare. Built from the SPEC §3
 * tokens and split at TOD_CROSSOVER exactly like the CSS palette, so the
 * scene is dark while the panels are dark and light while they are light.
 *
 * Every pixel the terrain and sky shaders write is a blend of these colours
 * (plus the CSS sky), so the contrast tests can bound the scene behind the
 * panels and the hero from this table alone (see scenePalette.test.ts).
 */

import { TOD_CROSSOVER, mixHex, skyColorAt } from "../timeOfDay";

export interface ScenePalette {
  /** Sky at the horizon and fog colour (distance haze blends into it). */
  horizon: string;
  /** Glow around the sun (alpenglow, summit glare). */
  glow: string;
  rockShade: string;
  rockLit: string;
  snowShade: string;
  snowLit: string;
  /** Blue ice of the headwall. */
  iceShade: string;
  iceLit: string;
  glacierShade: string;
  glacierLit: string;
  /** Contour lines. */
  line: string;
  /** Silhouette ink outlines. */
  ink: string;
  /** Direction towards the sun (or moon), not normalised. */
  sun: [number, number, number];
  /** 0..1: how far the glow spreads around the sun. */
  glowStrength: number;
  /** Exponential distance-fog density (per world unit). */
  fogDensity: number;
  /** Opacity of the contour lines. */
  lineAlpha: number;
}

type Stop = { at: number } & ScenePalette;

const NIGHT: ScenePalette = {
  horizon: "#1A2A42",
  glow: "#1E2D47",
  rockShade: "#101826",
  rockLit: "#1C2738",
  snowShade: "#1A273B",
  snowLit: "#2C3B53",
  iceShade: "#162438",
  iceLit: "#23354F",
  glacierShade: "#172638",
  glacierLit: "#26384F",
  line: "#33435B",
  ink: "#0A111C",
  sun: [-0.6, 0.55, 0.45],
  glowStrength: 0.15,
  fogDensity: 0.0024,
  lineAlpha: 0.55,
};

const DARK_STOPS: readonly Stop[] = [
  { at: 0, ...NIGHT },
  // Night holds through the hero, so the text over the open scene stays on
  // a dark backdrop until it has scrolled away.
  { at: 0.2, ...NIGHT },
  {
    // Alpenglow: the sun is still below the horizon for the valleys; the
    // upper snow catches pink-orange light.
    at: 0.28,
    horizon: "#5A3D57",
    glow: "#6E4255",
    rockShade: "#1B1F31",
    rockLit: "#3E3346",
    snowShade: "#2B2E48",
    snowLit: "#6A4B5E",
    iceShade: "#232B45",
    iceLit: "#4F4560",
    glacierShade: "#252D48",
    glacierLit: "#544A64",
    line: "#1A1828",
    ink: "#120F1A",
    sun: [0.85, 0.12, 0.25],
    glowStrength: 0.6,
    fogDensity: 0.002,
    lineAlpha: 0.5,
  },
  {
    at: TOD_CROSSOVER,
    horizon: "#5E405A",
    glow: "#744659",
    rockShade: "#1D2133",
    rockLit: "#42364A",
    snowShade: "#2D3049",
    snowLit: "#6E4E61",
    iceShade: "#252D47",
    iceLit: "#524863",
    glacierShade: "#272F4A",
    glacierLit: "#574C66",
    line: "#1A1828",
    ink: "#120F1A",
    sun: [0.85, 0.16, 0.25],
    glowStrength: 0.65,
    fogDensity: 0.002,
    lineAlpha: 0.5,
  },
];

const LIGHT_STOPS: readonly Stop[] = [
  {
    // Sunrise: warm, long light from the east.
    at: TOD_CROSSOVER,
    horizon: "#F1D6C4",
    glow: "#FBE6CF",
    rockShade: "#8E7F86",
    rockLit: "#C9A08E",
    snowShade: "#C7C2D3",
    snowLit: "#F8E3D3",
    iceShade: "#8FA3C2",
    iceLit: "#C9D4E2",
    glacierShade: "#8AA2C4",
    glacierLit: "#CBD8E6",
    line: "#B0703A",
    ink: "#2A2A33",
    sun: [0.8, 0.3, 0.35],
    glowStrength: 0.5,
    fogDensity: 0.0016,
    lineAlpha: 0.45,
  },
  {
    // Full day: guidebook illustration.
    at: 0.62,
    horizon: "#D4E5EF",
    glow: "#F4F6F2",
    rockShade: "#6F7680",
    rockLit: "#A89F94",
    snowShade: "#B9CDDB",
    snowLit: "#F4F6F3",
    iceShade: "#5F93BA",
    iceLit: "#A8CCE1",
    glacierShade: "#4A8FC0",
    glacierLit: "#A3C8DE",
    line: "#8F5A30",
    ink: "#1E2328",
    sun: [0.8, 0.5, 0.3],
    glowStrength: 0.3,
    fogDensity: 0.0013,
    lineAlpha: 0.4,
  },
  {
    at: 0.85,
    horizon: "#E3EEF4",
    glow: "#FBFCFB",
    rockShade: "#7C838C",
    rockLit: "#B8B0A6",
    snowShade: "#C6D8E4",
    snowLit: "#FAFBFA",
    iceShade: "#6E9FC2",
    iceLit: "#B6D5E7",
    glacierShade: "#5C9AC6",
    glacierLit: "#B2D2E5",
    line: "#8F5A30",
    ink: "#1E2328",
    sun: [0.6, 0.65, 0.35],
    glowStrength: 0.55,
    fogDensity: 0.0016,
    lineAlpha: 0.38,
  },
  {
    // Summit glare: high sun, bleached snow, bright haze.
    at: 1,
    horizon: "#EEF6F9",
    glow: "#FFFFFF",
    rockShade: "#8C939B",
    rockLit: "#C9C3BB",
    snowShade: "#D3E2EB",
    snowLit: "#FFFFFF",
    iceShade: "#80ACCB",
    iceLit: "#C6E0EE",
    glacierShade: "#74A8CC",
    glacierLit: "#C2DDEC",
    line: "#9A6638",
    ink: "#2A3036",
    sun: [0.45, 0.8, 0.4],
    glowStrength: 0.9,
    fogDensity: 0.0019,
    lineAlpha: 0.32,
  },
];

const COLOR_KEYS = [
  "horizon",
  "glow",
  "rockShade",
  "rockLit",
  "snowShade",
  "snowLit",
  "iceShade",
  "iceLit",
  "glacierShade",
  "glacierLit",
  "line",
  "ink",
] as const satisfies readonly (keyof ScenePalette)[];

const NUMBER_KEYS = ["glowStrength", "fogDensity", "lineAlpha"] as const;

/** Linear blend of two palettes (colours in sRGB space, like mixHex). */
export function mixScenePalette(a: ScenePalette, b: ScenePalette, t: number): ScenePalette {
  const out = { ...a, sun: [...a.sun] as ScenePalette["sun"] };
  for (const k of COLOR_KEYS) out[k] = mixHex(a[k], b[k], t);
  for (const k of NUMBER_KEYS) out[k] = a[k] + (b[k] - a[k]) * t;
  for (let i = 0; i < 3; i++) out.sun[i] = a.sun[i] + (b.sun[i] - a.sun[i]) * t;
  return out;
}

function sample(stops: readonly Stop[], t: number): ScenePalette {
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t <= b.at) {
      const local = b.at > a.at ? Math.max(0, (t - a.at) / (b.at - a.at)) : 1;
      return mixScenePalette(a, b, local * local * (3 - 2 * local));
    }
  }
  return stops[stops.length - 1];
}

export function scenePaletteAt(tod: number): ScenePalette {
  const t = Math.min(1, Math.max(0, tod));
  return t < TOD_CROSSOVER ? sample(DARK_STOPS, t) : sample(LIGHT_STOPS, t);
}

/** True when `tod` is in the light (day) regime. */
export function isLightRegime(tod: number): boolean {
  return tod >= TOD_CROSSOVER;
}

/** Every colour the scene can paint at `tod`, including the CSS sky (the
 *  zenith of the sky dome). Shaded pixels are blends of these. */
export function sceneColorsAt(tod: number): string[] {
  const p = scenePaletteAt(tod);
  return [skyColorAt(tod), ...COLOR_KEYS.map((k) => p[k])];
}
