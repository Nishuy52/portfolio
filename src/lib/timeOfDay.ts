/**
 * Time-of-day system.
 *
 * A single value `tod` in 0..1 (scroll progress over the home page) drives
 * the light cycle: night -> alpenglow -> day -> summit glare. It is written
 * to `--tod` on <html> along with derived surface/text/accent colours, and is
 * exposed to React (and later the 3D scene) through a tiny external store.
 *
 * Surfaces never sit in the mid-luminance band: they are dark below
 * TOD_CROSSOVER and light above it, and text / muted / accent swap to their
 * light-background variants at exactly that point (see TOD_CROSSOVER).
 */

import { useSyncExternalStore } from "react";
import { TOD_STORAGE_KEY, TOD_VAR_NAMES } from "./todRestore";

export { TOD_STORAGE_KEY };

/* ---------- store ---------- */

type Listener = (value: number) => void;

let current = 0;
const listeners = new Set<Listener>();

export function getTimeOfDay(): number {
  return current;
}

export function setTimeOfDay(value: number): void {
  const next = Math.min(1, Math.max(0, value));
  if (next === current) return;
  current = next;
  listeners.forEach((l) => l(next));
}

export function subscribeTimeOfDay(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook: re-renders on every change. For per-frame consumers prefer
 *  `subscribeTimeOfDay` / `getTimeOfDay` and mutate refs instead. */
export function useTimeOfDay(): number {
  return useSyncExternalStore(subscribeTimeOfDay, getTimeOfDay, () => 0);
}

/** Fixed state used by every non-home route (paper / full day). */
export const FIXED_DAY_TOD = 0.62;

/* ---------- palette ---------- */

type RGB = [number, number, number];

interface Stop {
  at: number;
  sky: string;
  surface: string;
}

/**
 * Scroll position at which the page flips from its dark regime (night,
 * alpenglow) to its light regime (day, summit glare).
 *
 * Why a flip and not a continuous blend: interpolating a dark surface into a
 * light one has to pass through mid-grey, and no text, muted or accent colour
 * holds 4.5:1 against mid-grey. So surfaces stay clearly dark below the
 * crossover and clearly light above it, and every foreground role swaps to
 * its light-background variant at exactly the same tod. The visual
 * "crossfade" is a short time-based CSS transition on the colour variables
 * (see globals.css), not a band of mid-luminance scroll positions.
 */
export const TOD_CROSSOVER = 0.45;

// Spec §3 palette. Four named stops plus the two edges of the crossover.
// Dark regime: surfaces stay at luminance <= ~0.08.
const DARK_STOPS: readonly Stop[] = [
  { at: 0.0, sky: "#0F1B2D", surface: "#16233A" }, // night (blue hour)
  { at: 0.28, sky: "#4A3550", surface: "#263650" }, // alpenglow (around P1)
  { at: TOD_CROSSOVER, sky: "#4E3852", surface: "#273750" }, // last light before sunrise; dark enough for text over pale scene ink
];
// Light regime: surfaces stay at luminance >= ~0.5.
const LIGHT_STOPS: readonly Stop[] = [
  { at: TOD_CROSSOVER, sky: "#E8C9B8", surface: "#EFE5D6" }, // sunrise, warm paper
  { at: 0.62, sky: "#A9CBE0", surface: "#F3EDE1" }, // full day, guidebook paper
  { at: 1.0, sky: "#EAF4F8", surface: "#FBF8F2" }, // summit glare
];

/** The four named stops, for reference and tests. */
export const TOD_STOPS = {
  night: 0.0,
  alpenglow: 0.28,
  day: 0.62,
  summitGlare: 1.0,
} as const;

const INK = "#1E2328";
const INK_MUTED = "#43474B";
const PAPER = "#F3EDE1";
const ICE = "#CFE3EC";
const ICE_MUTED = "#A7B9C3";
const DUSK_MUTED = "#C4B6B4";
// Accent has one variant per regime: the spec's headlamp -> alpenglow pair,
// lifted slightly so it holds 4.5:1 on the alpenglow sky, and a deep
// alpenglow "route ink" for paper.
const ACCENT_HEADLAMP = "#F2B33D";
const ACCENT_ALPENGLOW = "#F7A57B";
const ACCENT_ON_PAPER = "#8A3312";

function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: RGB): string {
  return (
    "#" +
    [r, g, b]
      .map((c) => Math.round(c).toString(16).padStart(2, "0"))
      .join("")
  );
}

/** Linear sRGB-space mix, matching CSS `color-mix(in srgb, ...)`. */
export function mixHex(a: string, b: string, t: number): string {
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  return rgbToHex([
    ra[0] + (rb[0] - ra[0]) * t,
    ra[1] + (rb[1] - ra[1]) * t,
    ra[2] + (rb[2] - ra[2]) * t,
  ]);
}

/** WCAG relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function sample(stops: readonly Stop[], t: number, key: "sky" | "surface"): string {
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t <= b.at) {
      const local = Math.max(0, (t - a.at) / (b.at - a.at));
      // smoothstep so each stop "settles" rather than passing linearly
      const eased = local * local * (3 - 2 * local);
      return mixHex(a[key], b[key], eased);
    }
  }
  return stops[stops.length - 1][key];
}

export interface TodPalette {
  sky: string;
  surface: string;
  text: string;
  textMuted: string;
  accent: string;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

export function paletteAt(tod: number): TodPalette {
  const t = clamp01(tod);
  if (t < TOD_CROSSOVER) {
    const warm = clamp01(t / TOD_STOPS.alpenglow);
    return {
      sky: sample(DARK_STOPS, t, "sky"),
      surface: sample(DARK_STOPS, t, "surface"),
      text: mixHex(ICE, PAPER, warm),
      textMuted: mixHex(ICE_MUTED, DUSK_MUTED, warm),
      accent: mixHex(ACCENT_HEADLAMP, ACCENT_ALPENGLOW, warm),
    };
  }
  return {
    sky: sample(LIGHT_STOPS, t, "sky"),
    surface: sample(LIGHT_STOPS, t, "surface"),
    text: INK,
    textMuted: INK_MUTED,
    accent: ACCENT_ON_PAPER,
  };
}

/** Sky colour only — what the 3D scene clears to. */
export function skyColorAt(tod: number): string {
  return paletteAt(tod).sky;
}

/**
 * Opacity (0..1) of the --surface backplate behind the hero text, which sits
 * on the open 3D scene with no panel. The scene is a line drawing, pale lines
 * on dark at night, so the plate is always there: it knocks the linework
 * back behind the letters. At night --surface is close to the scene's own
 * tones, so it reads as clear paper rather than as a box. It thickens with
 * the alpenglow, where the lines are brighter, for tall viewports where the
 * hero is still in view.
 * A function of tod only, so the guarantee holds at any viewport size:
 * scenePalette.test.ts checks every text role over the whole scene envelope
 * composited under this opacity at every tod.
 */
const HERO_SCRIM_STOPS: readonly (readonly [number, number])[] = [
  [0.1, 0.8],
  [0.2, 0.92],
  [TOD_CROSSOVER, 0.92],
];
const HERO_SCRIM_LIGHT = 0.85;

export function heroScrimAt(tod: number): number {
  // Rounded up to the 3 decimals written to CSS, so the tested value is the
  // one the page uses.
  return Math.ceil(heroScrimRaw(clamp01(tod)) * 1000) / 1000;
}

function heroScrimRaw(t: number): number {
  if (t >= TOD_CROSSOVER) return HERO_SCRIM_LIGHT;
  if (t <= HERO_SCRIM_STOPS[0][0]) return HERO_SCRIM_STOPS[0][1];
  for (let i = 1; i < HERO_SCRIM_STOPS.length; i++) {
    const [b, vb] = HERO_SCRIM_STOPS[i];
    const [a, va] = HERO_SCRIM_STOPS[i - 1];
    if (t <= b) return va + ((vb - va) * (t - a)) / (b - a);
  }
  return HERO_SCRIM_STOPS[HERO_SCRIM_STOPS.length - 1][1];
}

/** Written alongside the TOD_VAR_NAMES but not saved for the reload script:
 *  the scrim only matters once the WebGL canvas shows, after hydration. */
const HERO_SCRIM_VAR = "--hero-scrim";

const VARS = TOD_VAR_NAMES;

export function applyTodToDocument(tod: number, root: HTMLElement): void {
  const p = paletteAt(tod);
  root.style.setProperty("--tod", tod.toFixed(4));
  root.style.setProperty("--sky", p.sky);
  root.style.setProperty("--surface", p.surface);
  root.style.setProperty("--text", p.text);
  root.style.setProperty("--text-muted", p.textMuted);
  root.style.setProperty("--accent", p.accent);
  root.style.setProperty(HERO_SCRIM_VAR, heroScrimAt(tod).toFixed(3));
}

/** Remove inline overrides so the stylesheet's fixed day state applies. */
export function clearTodFromDocument(root: HTMLElement): void {
  VARS.forEach((v) => root.style.removeProperty(v));
  root.style.removeProperty(HERO_SCRIM_VAR);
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
