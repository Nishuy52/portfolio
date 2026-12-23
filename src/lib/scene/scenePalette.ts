/**
 * Colours and light of the 3D backdrop over the time of day: night (moonlit,
 * blue hour) -> alpenglow -> day -> summit glare. Split at TOD_CROSSOVER
 * exactly like the CSS palette, so the scene is dark while the panels are
 * dark and light while they are light.
 *
 * A reduced palette (SPEC §13): paper, ink and one ice tint, with the time of
 * day as a light wash over them. By day it is ink on paper; in the dark
 * regime the same drawing is a negative, pale lines on blue paper, so the
 * linework never disappears.
 *
 * Every pixel the shaders write is a blend of these colours (plus the CSS
 * sky), so the contrast tests can bound the scene behind the panels and the
 * hero from this table alone (see scenePalette.test.ts).
 */

import { TOD_CROSSOVER, mixHex, skyColorAt } from "../timeOfDay";

export interface ScenePalette {
  /** Bare sheet: sky at the horizon, and what the drawing fades into. */
  horizon: string;
  /** Glow around the sun (alpenglow, summit glare). */
  glow: string;
  rockShade: string;
  rockLit: string;
  snowShade: string;
  snowLit: string;
  /** The one tint: glacier and water ice. */
  ice: string;
  /** Every drawn line. Pale in the dark regime (a negative). */
  ink: string;
  /** Inside cracks and under overhangs: always the darkest tone. */
  void: string;
  /** The climber's headlamp. */
  lamp: string;
  /** First light on snow and rock, before and at sunrise. */
  firstLight: string;
  /** The sun's disc and rays. */
  sun: string;
  /** 0..1: how much of the light still depends on where the sun reaches
   *  (sun.ts); by day everything is lit alike. */
  dawn: number;
  /** 0..1: how strongly the lit ground takes the colour of first light. */
  blush: number;
  /** 0..1: how far the glow spreads around the sun. */
  glowStrength: number;
  /** Exponential distance-fog density (per world unit). */
  fogDensity: number;
  /** Opacity of the contour lines. */
  lineAlpha: number;
  /** 1 in the dark regime (hatching marks light), 0 by day (marks shade). */
  negative: number;
}

type Stop = { at: number } & ScenePalette;

const NIGHT: ScenePalette = {
  horizon: "#1B2B44",
  glow: "#22344F",
  rockShade: "#121D2F",
  rockLit: "#1C2A40",
  snowShade: "#1D2C44",
  snowLit: "#2C3F5C",
  ice: "#27455F",
  ink: "#8FA4BA",
  void: "#0A111C",
  lamp: "#F2B33D",
  firstLight: "#33425C",
  sun: "#3A4A64",
  dawn: 0,
  blush: 0,
  glowStrength: 0.15,
  fogDensity: 0.0014,
  lineAlpha: 0.2,
  negative: 1,
};

const ALPENGLOW: ScenePalette = {
  // The sun is still below the horizon for the valleys; the upper snow
  // catches pink-orange light.
  horizon: "#5A3D57",
  glow: "#744659",
  rockShade: "#262640",
  rockLit: "#43344D",
  snowShade: "#3F3C5A",
  snowLit: "#6E4F62",
  ice: "#3C4866",
  ink: "#CFB5A8",
  void: "#141322",
  lamp: "#CF9A3A",
  firstLight: "#9E584F",
  sun: "#D9A884",
  dawn: 1,
  blush: 1,
  glowStrength: 0.6,
  fogDensity: 0.0014,
  lineAlpha: 0.16,
  negative: 1,
};

const DARK_STOPS: readonly Stop[] = [
  { at: 0, ...NIGHT },
  // Night holds through the hero.
  { at: 0.12, ...NIGHT },
  // The first pink on the summits, over ground still in blue shadow.
  { at: 0.19, ...NIGHT, firstLight: "#8C5054", sun: "#C98A6E", glow: "#4A3A54", horizon: "#33324C", glowStrength: 0.4, ink: "#A3AAB6", dawn: 1, blush: 0.9 },
  { at: 0.28, ...ALPENGLOW },
  { at: TOD_CROSSOVER, ...ALPENGLOW, glowStrength: 0.7 },
];

const LIGHT_STOPS: readonly Stop[] = [
  {
    // Sunrise: warm, long light from the east.
    at: TOD_CROSSOVER,
    horizon: "#F3E0CF",
    glow: "#FBE6CF",
    rockShade: "#C0AFAE",
    rockLit: "#EBD7C5",
    snowShade: "#DAD3D8",
    snowLit: "#FBEFE2",
    ice: "#C3D6E0",
    ink: "#26262C",
    void: "#26262C",
    lamp: "#E2683C",
    firstLight: "#F9CDB4",
    sun: "#F6CF8E",
    dawn: 1,
    blush: 0.8,
      glowStrength: 0.5,
    fogDensity: 0.0012,
    lineAlpha: 0.2,
    negative: 0,
  },
  {
    // Full day: ink on guidebook paper.
    at: 0.62,
    horizon: "#F3EDE1",
    glow: "#FBF8F2",
    rockShade: "#C2BDB4",
    rockLit: "#E8E1D5",
    snowShade: "#D9E0E2",
    snowLit: "#FBF8F1",
    ice: "#B7D7E5",
    ink: "#1E2328",
    void: "#1E2328",
    lamp: "#E2683C",
    firstLight: "#FBF0E0",
    sun: "#F6CF7E",
    dawn: 0,
    blush: 0,
      glowStrength: 0.3,
    fogDensity: 0.0011,
    lineAlpha: 0.2,
    negative: 0,
  },
  {
    // Summit glare: high sun, bleached snow, bright haze.
    at: 1,
    horizon: "#F9F6EF",
    glow: "#FFFFFF",
    rockShade: "#CDC9C1",
    rockLit: "#F0EBE1",
    snowShade: "#E2E9EB",
    snowLit: "#FFFFFF",
    ice: "#C4DFEA",
    ink: "#23282D",
    void: "#23282D",
    lamp: "#E2683C",
    firstLight: "#FFFFFF",
    sun: "#F6CF7E",
    dawn: 0,
    blush: 0,
      glowStrength: 0.8,
    fogDensity: 0.0012,
    lineAlpha: 0.18,
    negative: 0,
  },
];

const COLOR_KEYS = [
  "horizon",
  "glow",
  "rockShade",
  "rockLit",
  "snowShade",
  "snowLit",
  "ice",
  "ink",
  "void",
  "lamp",
  "firstLight",
  "sun",
] as const satisfies readonly (keyof ScenePalette)[];

const NUMBER_KEYS = ["glowStrength", "fogDensity", "lineAlpha", "negative", "dawn", "blush"] as const;

/** Linear blend of two palettes (colours in sRGB space, like mixHex). */
export function mixScenePalette(a: ScenePalette, b: ScenePalette, t: number): ScenePalette {
  const out = { ...a };
  for (const k of COLOR_KEYS) out[k] = mixHex(a[k], b[k], t);
  for (const k of NUMBER_KEYS) out[k] = a[k] + (b[k] - a[k]) * t;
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
