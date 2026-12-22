import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TOD_CROSSOVER, contrastRatio, heroScrimAt, luminance, mixHex, paletteAt } from "../timeOfDay";
import { isLightRegime, sceneColorsAt, scenePaletteAt } from "./scenePalette";

/**
 * Contrast over the 3D backdrop. The scene is a drawing, not a flat --sky:
 * the panels, the nav and the hero sit over washes and, crossing them
 * anywhere, ink lines (pale ones on dark paper in the dark regime). Every pixel
 * the shaders write is a blend of the colours in sceneColorsAt(tod) (the
 * shaders mix washes in linear light, then encode to sRGB, and blend pen
 * strokes over them in sRGB; every step is monotonic per channel). So each channel of any scene pixel lies between the
 * per-channel minimum and maximum of that list, and so does its luminance:
 * the "darkest" and "brightest" bound colours below are a strict envelope,
 * not a sample. Panels are composited over both ends of that envelope.
 *
 * The bound is for the steady state at each tod. At the crossover the
 * terrain colours crossfade over 220ms and the sky follows the live CSS --sky
 * for 300ms (MountainScene), so a few transient frames mix the dark and light
 * palettes and are not covered; by design they coincide with the 220ms CSS
 * crossfade of the text colours, which is not covered either.
 */

const STEPS = 2000;
const SRC = path.join(process.cwd(), "src");
const CSS = fs.readFileSync(path.join(SRC, "app", "globals.css"), "utf8");

function cssFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) return cssFiles(full);
    return d.name.endsWith(".css") ? [full] : [];
  });
}

const PANEL_OPACITIES = [
  ...new Set(
    cssFiles(SRC).flatMap((f) =>
      [
        ...fs
          .readFileSync(f, "utf8")
          .matchAll(/color-mix\(\s*in srgb,\s*var\(--surface\)\s*(\d+(?:\.\d+)?)%,\s*transparent\s*\)/g),
      ].map((m) => Number(m[1]) / 100),
    ),
  ),
].sort();

const CONTOUR_OPACITY = Number(CSS.match(/--contour-opacity:\s*([\d.]+);/)![1]);

/** Bottom of the CSS fallback backdrop (SceneBackdrop.module.css): --sky
 *  mixed with this much --surface. */
const FALLBACK_SURFACE_MIX =
  Number(
    fs
      .readFileSync(path.join(SRC, "components", "scene", "SceneBackdrop.module.css"), "utf8")
      .match(/color-mix\(in srgb, var\(--sky\) \d+%, var\(--surface\) (\d+)%\)/)![1],
  ) / 100;

/** The hero's backplate: its opacity must be exactly --hero-scrim, the
 *  variable applyTodToDocument writes from heroScrimAt(tod). */
const PAGE_CSS = fs.readFileSync(path.join(SRC, "app", "page.module.css"), "utf8");
const HERO_PLATE = PAGE_CSS.match(/\.heroText::before\s*\{([^}]*)\}/)?.[1] ?? "";

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function hex([r, g, b]: number[]): string {
  return "#" + [r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("");
}

/** Per-channel envelope of every colour behind the page at `tod`. */
function envelopeAt(tod: number) {
  const p = paletteAt(tod);
  const colours = [...sceneColorsAt(tod), mixHex(p.sky, p.surface, FALLBACK_SURFACE_MIX)].map(rgb);
  const lo = [0, 1, 2].map((i) => Math.min(...colours.map((c) => c[i])));
  const hi = [0, 1, 2].map((i) => Math.max(...colours.map((c) => c[i])));
  return { darkest: hex(lo), brightest: hex(hi) };
}

const ROLES = [
  { role: "text", min: 7, pick: (tod: number) => paletteAt(tod).text },
  { role: "textMuted", min: 4.5, pick: (tod: number) => paletteAt(tod).textMuted },
  { role: "accent", min: 4.5, pick: (tod: number) => paletteAt(tod).accent },
] as const;

/**
 * Worst contrast of `fg` against any background whose luminance lies between
 * the two given ends. Contrast against a luminance range is smallest at one
 * of its ends unless fg's own luminance falls inside it (then it is ~1:1).
 */
function worstAgainstRange(fg: string, a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  const lf = luminance(fg);
  if (lf >= l1 && lf <= l2) return 1;
  return Math.min(contrastRatio(fg, a), contrastRatio(fg, b));
}

describe("scene palette", () => {
  const WASHES = ["horizon", "glow", "rockShade", "rockLit", "snowShade", "snowLit", "ice"] as const;

  it("washes are dark below the crossover and light above it, like the CSS surfaces", () => {
    for (let i = 0; i <= STEPS; i++) {
      const tod = i / STEPS;
      const p = scenePaletteAt(tod);
      for (const k of WASHES) {
        if (isLightRegime(tod)) expect(luminance(p[k]), `${k} at ${tod}`).toBeGreaterThan(0.35);
        else expect(luminance(p[k]), `${k} at ${tod}`).toBeLessThan(0.15);
      }
    }
  });

  it("the ink always stands out from every wash it is drawn on (>= 3:1)", () => {
    // The linework carries the drawing, so it must never fade into the paper:
    // dark ink by day, a pale negative at night.
    for (let i = 0; i <= STEPS; i++) {
      const tod = i / STEPS;
      const p = scenePaletteAt(tod);
      for (const k of WASHES) expect(contrastRatio(p.ink, p[k]), `${k} at ${tod}`).toBeGreaterThanOrEqual(3);
      expect(p.negative).toBe(isLightRegime(tod) ? 0 : 1);
    }
  });

  it("interpolates smoothly within each regime (no jumps except the crossover)", () => {
    let prev = scenePaletteAt(0);
    for (let i = 1; i <= STEPS; i++) {
      const tod = i / STEPS;
      const next = scenePaletteAt(tod);
      if (isLightRegime(tod) === isLightRegime((i - 1) / STEPS)) {
        const jump = contrastRatio(prev.snowLit, next.snowLit);
        expect(jump, `snowLit jump at ${tod}`).toBeLessThan(1.05);
      }
      prev = next;
    }
  });
});

describe("contrast over the 3D backdrop", () => {
  it("finds the translucent panels", () => {
    expect(PANEL_OPACITIES.length).toBeGreaterThan(0);
  });

  it("gives the hero text a --surface backplate whose opacity is --hero-scrim", () => {
    expect(HERO_PLATE).toMatch(/background:\s*var\(--surface\);/);
    expect(HERO_PLATE).toMatch(/opacity:\s*var\(--hero-scrim,\s*0\);/);
  });

  it("never thins the hero backplate as the scene brightens within a regime", () => {
    for (let i = 1; i <= STEPS; i++) {
      const [a, b] = [(i - 1) / STEPS, i / STEPS];
      if (b !== TOD_CROSSOVER) expect(heroScrimAt(b)).toBeGreaterThanOrEqual(heroScrimAt(a));
    }
  });

  for (const { role, min, pick } of ROLES) {
    it(`${role} on every panel stays >= ${min}:1 over the darkest and brightest scene pixel`, () => {
      let worst = { ratio: Infinity, tod: 0, bg: "" };
      for (let i = 0; i <= STEPS; i++) {
        const tod = i / STEPS;
        const p = paletteAt(tod);
        const fg = pick(tod);
        const { darkest, brightest } = envelopeAt(tod);
        for (const a of PANEL_OPACITIES) {
          const over = (bg: string) => mixHex(bg, p.surface, a);
          const withContour = (c: string) => mixHex(c, p.textMuted, CONTOUR_OPACITY);
          const cases = [
            { name: `panel ${a * 100}%`, lo: over(darkest), hi: over(brightest) },
            { name: `panel ${a * 100}% + contour`, lo: withContour(over(darkest)), hi: withContour(over(brightest)) },
          ];
          for (const c of cases) {
            const ratio = worstAgainstRange(fg, c.lo, c.hi);
            if (ratio < worst.ratio) worst = { ratio, tod, bg: c.name };
          }
        }
      }
      console.log(`min ${role} on panels over scene: ${worst.ratio.toFixed(2)}:1 at tod=${worst.tod.toFixed(4)} on ${worst.bg}`);
      expect(worst.ratio, `${role} at tod=${worst.tod} on ${worst.bg}`).toBeGreaterThanOrEqual(min);
    });

    it(`${role} in the hero stays >= ${min}:1 over the whole scene at every tod (any viewport)`, () => {
      // Not tied to when the hero leaves the viewport (that depends on the
      // viewport's height): the backplate opacity is a function of tod only.
      let worst = { ratio: Infinity, tod: 0, scrim: 0 };
      for (let i = 0; i <= STEPS; i++) {
        const tod = i / STEPS;
        const p = paletteAt(tod);
        const scrim = heroScrimAt(tod);
        const { darkest, brightest } = envelopeAt(tod);
        const ratio = worstAgainstRange(pick(tod), mixHex(darkest, p.surface, scrim), mixHex(brightest, p.surface, scrim));
        if (ratio < worst.ratio) worst = { ratio, tod, scrim };
      }
      console.log(
        `min ${role} in hero over scene: ${worst.ratio.toFixed(2)}:1 at tod=${worst.tod.toFixed(4)} (scrim ${worst.scrim})`,
      );
      expect(worst.ratio, `${role} at tod=${worst.tod}`).toBeGreaterThanOrEqual(min);
    });
  }
});
