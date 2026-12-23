/**
 * Time-of-day system.
 *
 * Two values follow the scroll on the home page. `pageProgress` is how far
 * down the page is (0..1): the camera follows it. `timeOfDay` is the light
 * (0..1): night -> alpenglow -> day. Where on the page it is which time is
 * set by the sections (lib/scene/light.ts), so it is the same at the same
 * card in both views and on every screen.
 *
 * The sky and the drawing change continuously with the light. Text does not:
 * no text colour is readable on every colour from night to day, so each card
 * has one fixed THEME, and the navigation changes over once, with a soft
 * fade, at DAYLIGHT.
 */

import { useSyncExternalStore } from "react";
import { DAYLIGHT, TOD_STORAGE_KEY, TOD_VAR_NAMES } from "./todRestore";

export { DAYLIGHT, TOD_STORAGE_KEY };

/* ---------- stores ---------- */

type Listener = (value: number) => void;

function createValue() {
  let current = 0;
  const listeners = new Set<Listener>();
  return {
    get: () => current,
    set(value: number) {
      const next = Math.min(1, Math.max(0, value));
      if (next === current) return;
      current = next;
      listeners.forEach((l) => l(next));
    },
    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const light = createValue();
export const getTimeOfDay = light.get;
export const setTimeOfDay = light.set;
export const subscribeTimeOfDay = light.subscribe;

const progress = createValue();
export const getPageProgress = progress.get;
export const setPageProgress = progress.set;
export const subscribePageProgress = progress.subscribe;

/** React hook: re-renders on every change. For per-frame consumers prefer
 *  `subscribeTimeOfDay` / `getTimeOfDay` and mutate refs instead. */
export function useTimeOfDay(): number {
  return useSyncExternalStore(subscribeTimeOfDay, getTimeOfDay, () => 0);
}

/** Fixed state used by every non-home route (paper / full day). */
export const FIXED_DAY_TOD = 1;

/* ---------- colour ---------- */

type RGB = [number, number, number];

function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(rgb: RGB): string {
  return "#" + rgb.map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("");
}

/** Linear sRGB-space mix, matching CSS `color-mix(in srgb, ...)`. */
export function mixHex(a: string, b: string, t: number): string {
  const [ra, rb] = [hexToRgb(a), hexToRgb(b)];
  return rgbToHex([0, 1, 2].map((i) => ra[i] + (rb[i] - ra[i]) * t) as RGB);
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(0, c) ** (1 / 2.4) - 0.055);

/** Lightness, and the two opponent axes, of OKLab: equal steps look equal. */
export function toOklab(hex: string): RGB {
  const [r, g, b] = hexToRgb(hex).map((c) => toLinear(c / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: RGB): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return rgbToHex([
    255 * toGamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    255 * toGamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    255 * toGamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ]);
}

/** A mix that looks even from one end to the other. */
export function mixOklab(a: string, b: string, t: number): string {
  if (a === b || t <= 0) return a;
  if (t >= 1) return b;
  const [ra, rb] = [toOklab(a), toOklab(b)];
  return fromOklab([0, 1, 2].map((i) => ra[i] + (rb[i] - ra[i]) * t) as RGB);
}

/** WCAG relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => toLinear(c / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/* ---------- themes ---------- */

export interface Theme {
  surface: string;
  text: string;
  textMuted: string;
  accent: string;
}

/** Fixed colours of the cards ([data-theme] in globals.css, kept equal by a
 *  test). `night` is also the navigation until DAYLIGHT, `paper` after it and
 *  on every other page. */
export const THEMES = {
  night: { surface: "#16233A", text: "#CFE3EC", textMuted: "#A7B9C3", accent: "#F2B33D" },
  /** For the climb in the alpenglow. */
  dusk: { surface: "#2A2440", text: "#F7EFE6", textMuted: "#CDBFC4", accent: "#F9B189" },
  paper: { surface: "#F3EDE1", text: "#1E2328", textMuted: "#43474B", accent: "#8A3312" },
} as const satisfies Record<string, Theme>;
export type ThemeName = keyof typeof THEMES;

export const themeOfNav = (tod: number): ThemeName => (tod < DAYLIGHT ? "night" : "paper");

/* ---------- the sky ---------- */

/** The top of the sky. */
const SKY_STOPS: readonly (readonly [at: number, sky: string])[] = [
  [0, "#0F1B2D"],
  [0.1, "#101D31"],
  [0.2, "#2B2F52"],
  [0.4, "#8A86B4"],
  [0.5, "#9C9AC4"],
  [0.6, "#A9A9CC"],
  [0.8, "#A9BFDA"],
  [1, "#A9CBE0"],
];

/** Value of a list of stops at `t`, settling at each. */
export function between<T>(stops: readonly (readonly [number, T])[], t: number, mix: (a: T, b: T, t: number) => T): T {
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [[a, va], [b, vb]] = [stops[i - 1], stops[i]];
    if (t > b) continue;
    const k = (t - a) / (b - a);
    // Half eased: it neither stops at a stop nor turns a corner there.
    return mix(va, vb, 0.5 * k + 0.5 * k * k * (3 - 2 * k));
  }
  return stops[stops.length - 1][1];
}

/** Sky colour: what the CSS backdrop and the top of the 3D sky show. */
export function skyColorAt(tod: number): string {
  return between(SKY_STOPS, tod, mixOklab);
}

/**
 * Opacity (0..1) of the --surface backplate behind the hero text, which sits
 * on the open 3D scene with no panel. The scene is a line drawing, pale lines
 * on dark at night, so the plate is always there: it knocks the linework
 * back behind the letters. At night --surface is close to the scene's own
 * tones, so it reads as clear paper rather than as a box. It thickens as the
 * scene brightens, for tall viewports where the hero is still in view.
 * A function of the light only, so the guarantee holds at any viewport size:
 * scenePalette.test.ts checks every text role over the whole scene envelope
 * composited under this opacity at every time of day.
 */
const HERO_SCRIM_STOPS: readonly (readonly [number, number])[] = [
  [0.08, 0.8],
  [0.16, 0.94],
  [0.3, 0.97],
];

export function heroScrimAt(tod: number): number {
  // Rounded up to the 3 decimals written to CSS, so the tested value is the
  // one the page uses.
  return Math.ceil(between(HERO_SCRIM_STOPS, tod, (a, b, t) => a + (b - a) * t) * 1000) / 1000;
}

/** Written alongside the TOD_VAR_NAMES but not saved for the reload script:
 *  the scrim only matters once the WebGL canvas shows, after hydration. */
const HERO_SCRIM_VAR = "--hero-scrim";
/** On <html> from DAYLIGHT on: the navigation is on paper. */
export const DAYLIGHT_ATTRIBUTE = "data-daylight";

const VARS = TOD_VAR_NAMES;

export function applyTodToDocument(tod: number, root: HTMLElement): void {
  root.style.setProperty("--tod", tod.toFixed(4));
  root.style.setProperty("--sky", skyColorAt(tod));
  root.style.setProperty(HERO_SCRIM_VAR, heroScrimAt(tod).toFixed(3));
  root.toggleAttribute(DAYLIGHT_ATTRIBUTE, themeOfNav(tod) === "paper");
}

/** Remove inline overrides so the stylesheet's fixed day state applies. */
export function clearTodFromDocument(root: HTMLElement): void {
  VARS.forEach((v) => root.style.removeProperty(v));
  root.style.removeProperty(HERO_SCRIM_VAR);
  root.removeAttribute(DAYLIGHT_ATTRIBUTE);
}

/* ---------- first paint on reload ---------- */

/** Current inline time-of-day variables on `root`, for saving on pagehide. */
export function readTodVars(root: HTMLElement): Record<string, string> {
  const out: Record<string, string> = {};
  VARS.forEach((v) => {
    const value = root.style.getPropertyValue(v);
    if (value) out[v] = value;
  });
  return out;
}
