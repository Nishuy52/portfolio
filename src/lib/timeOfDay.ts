/**
 * Time-of-day system.
 *
 * A single value `tod` in 0..1 (scroll progress over the home page) drives
 * the light cycle: night -> alpenglow -> day -> summit glare. It is written
 * to `--tod` on <html> along with derived surface/text/accent colours, and is
 * exposed to React (and later the 3D scene) through a tiny external store.
 *
 * Text and accent colours are not blindly interpolated: they are picked per
 * frame from a light or a dark candidate by contrast against the current
 * surface, so the copy stays readable through the dark-to-light crossover.
 */

import { useSyncExternalStore } from "react";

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

// Spec §3 palette, tuned per stop.
export const TOD_STOPS: readonly Stop[] = [
  { at: 0.0, sky: "#0F1B2D", surface: "#16233A" }, // night (blue hour)
  { at: 0.28, sky: "#4A3550", surface: "#2A3A52" }, // alpenglow (around P1)
  { at: 0.62, sky: "#9CC3DB", surface: "#F3EDE1" }, // full day, guidebook paper
  { at: 1.0, sky: "#EAF4F8", surface: "#FBF8F2" }, // summit glare
];

const INK = "#1E2328";
const PAPER = "#F3EDE1";
const ICE = "#CFE3EC";
const ACCENT_LIGHT_A = "#F2B33D"; // headlamp
const ACCENT_LIGHT_B = "#E2683C"; // alpenglow
const ACCENT_DARK = "#A3431B"; // alpenglow darkened for paper (>4.5:1)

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

function mix(a: string, b: string, t: number): string {
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  return rgbToHex([
    ra[0] + (rb[0] - ra[0]) * t,
    ra[1] + (rb[1] - ra[1]) * t,
    ra[2] + (rb[2] - ra[2]) * t,
  ]);
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function pickReadable(surface: string, light: string, dark: string): string {
  return contrast(surface, light) >= contrast(surface, dark) ? light : dark;
}

function sample(tod: number, key: "sky" | "surface"): string {
  const t = Math.min(1, Math.max(0, tod));
  for (let i = 0; i < TOD_STOPS.length - 1; i++) {
    const a = TOD_STOPS[i];
    const b = TOD_STOPS[i + 1];
    if (t <= b.at) {
      const local = (t - a.at) / (b.at - a.at);
      // smoothstep so each stop "settles" rather than passing linearly
      const eased = local * local * (3 - 2 * local);
      return mix(a[key], b[key], eased);
    }
  }
  return TOD_STOPS[TOD_STOPS.length - 1][key];
}

export interface TodPalette {
  sky: string;
  surface: string;
  text: string;
  textMuted: string;
  accent: string;
}

export function paletteAt(tod: number): TodPalette {
  const sky = sample(tod, "sky");
  const surface = sample(tod, "surface");
  const lightText = mix(ICE, PAPER, Math.min(1, tod / 0.4));
  const text = pickReadable(surface, lightText, INK);
  const lightAccent = mix(ACCENT_LIGHT_A, ACCENT_LIGHT_B, Math.min(1, tod / 0.4));
  const accent = pickReadable(surface, lightAccent, ACCENT_DARK);
  return { sky, surface, text, textMuted: mix(text, surface, 0.25), accent };
}

/** Sky colour only — what the 3D scene clears to. */
export function skyColorAt(tod: number): string {
  return sample(tod, "sky");
}

const VARS = [
  "--tod",
  "--sky",
  "--surface",
  "--text",
  "--text-muted",
  "--accent",
] as const;

export function applyTodToDocument(tod: number, root: HTMLElement): void {
  const p = paletteAt(tod);
  root.style.setProperty("--tod", tod.toFixed(4));
  root.style.setProperty("--sky", p.sky);
  root.style.setProperty("--surface", p.surface);
  root.style.setProperty("--text", p.text);
  root.style.setProperty("--text-muted", p.textMuted);
  root.style.setProperty("--accent", p.accent);
}

/** Remove inline overrides so the stylesheet's fixed day state applies. */
export function clearTodFromDocument(root: HTMLElement): void {
  VARS.forEach((v) => root.style.removeProperty(v));
}
