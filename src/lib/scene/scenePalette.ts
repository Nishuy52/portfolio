/**
 * Colours and light of the 3D backdrop over the time of day: night (moonlit,
 * blue hour) -> alpenglow -> day, one continuous list of stops, mixed so that
 * equal steps look equal.
 *
 * A reduced palette (SPEC §13): paper, ink and one ice tint, with the time of
 * day as a light wash over them. From the alpenglow on it is ink on tinted
 * paper; at night the same drawing is a negative, pale lines on blue paper.
 * The lines turn over in the dusk between the first two pitches, inside
 * INK_TURNS, while the washes under them carry the drawing.
 *
 * Every pixel the shaders write is a blend of these colours (plus the CSS
 * sky), so the contrast tests can bound the scene behind the panels and the
 * hero from this table alone (see scenePalette.test.ts).
 */

import { between, mixOklab, skyColorAt } from "../timeOfDay";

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
  /** Every drawn line. Pale at night (a negative). */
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
  /** 1 at night (hatching marks light), 0 from the alpenglow on (it marks
   *  shade). */
  negative: number;
}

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
  sun: "#59505F",
  dawn: 0,
  blush: 0,
  glowStrength: 0.15,
  fogDensity: 0.0014,
  lineAlpha: 0.2,
  negative: 1,
};

/** The first pink on the summits, over ground still in blue shadow. */
const FIRST_PINK: ScenePalette = {
  ...NIGHT,
  horizon: "#4B4263",
  glow: "#64476A",
  rockShade: "#1D2440",
  rockLit: "#2B3150",
  snowShade: "#2C3557",
  snowLit: "#454B72",
  ice: "#33507A",
  ink: "#A6AABD",
  void: "#0E1322",
  firstLight: "#8C5564",
  sun: "#A9766C",
  dawn: 1,
  blush: 0.8,
  glowStrength: 0.4,
};

/** Violet shadows, and rose and orange where the light comes first. */
const ALPENGLOW: ScenePalette = {
  horizon: "#F1B9A4",
  glow: "#FBC9A2",
  rockShade: "#8C7F9F",
  rockLit: "#D9A798",
  snowShade: "#A9A2C6",
  snowLit: "#F2C3B4",
  ice: "#93B2D3",
  ink: "#211E30",
  void: "#211E30",
  lamp: "#EE9A4A",
  firstLight: "#F7A07E",
  sun: "#F6A566",
  dawn: 1,
  blush: 1,
  glowStrength: 0.6,
  fogDensity: 0.0014,
  lineAlpha: 0.2,
  negative: 0,
};

/** The sun is up, low and warm; the shadows are still violet. */
const SUNRISE: ScenePalette = {
  ...ALPENGLOW,
  horizon: "#F6CBAE",
  glow: "#FCD8AE",
  rockShade: "#9C8EA6",
  rockLit: "#E9BFA3",
  snowShade: "#B9B3D0",
  snowLit: "#F9D6C0",
  ice: "#A3C1DB",
  firstLight: "#F9B28E",
  sun: "#F8B86C",
  glowStrength: 0.55,
};

/** Ink on guidebook paper. */
const DAY: ScenePalette = {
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
};

const STOPS: readonly (readonly [at: number, palette: ScenePalette])[] = [
  [0, NIGHT],
  [0.08, NIGHT],
  [0.2, FIRST_PINK],
  [0.4, ALPENGLOW],
  [0.54, SUNRISE],
  [0.6, SUNRISE],
  [0.95, DAY],
  [1, DAY],
];

/** Between these the lines go from pale to dark. */
export const INK_TURNS = [0.255, 0.33] as const;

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

function mixScenePalette(a: ScenePalette, b: ScenePalette, t: number): ScenePalette {
  if (a === b) return a;
  const out = { ...a };
  for (const k of COLOR_KEYS) out[k] = mixOklab(a[k], b[k], t);
  for (const k of NUMBER_KEYS) out[k] = a[k] + (b[k] - a[k]) * t;
  return out;
}

const TURN_STOPS: readonly (readonly [number, Pick<ScenePalette, "ink" | "negative">])[] = [
  [INK_TURNS[0], { ink: FIRST_PINK.ink, negative: 1 }],
  [INK_TURNS[1], { ink: ALPENGLOW.ink, negative: 0 }],
];

export function scenePaletteAt(tod: number): ScenePalette {
  const p = between(STOPS, tod, mixScenePalette);
  if (tod <= 0.2 || tod >= 0.4) return p;
  return { ...p, ...between(TURN_STOPS, tod, (a, b, t) => ({ ink: mixOklab(a.ink, b.ink, t), negative: a.negative + (b.negative - a.negative) * t })) };
}

/** Every colour the scene can paint at `tod`, including the CSS sky (the
 *  zenith of the sky dome). Shaded pixels are blends of these. */
export function sceneColorsAt(tod: number): string[] {
  const p = scenePaletteAt(tod);
  return [skyColorAt(tod), ...COLOR_KEYS.map((k) => p[k])];
}
