import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { THEMES, type Theme, contrastRatio, heroScrimAt, luminance, mixHex, skyColorAt, themeOfNav, toOklab } from "../timeOfDay";
import { lightAlong } from "./light";
import { INK_TURNS, sceneColorsAt, scenePaletteAt } from "./scenePalette";
import { cardPage, walkPage } from "./testPage";

/**
 * Contrast over the 3D backdrop. The scene is a drawing, not a flat --sky:
 * the panels, the nav and the hero sit over washes and, crossing them
 * anywhere, ink lines (pale ones on dark paper in the dark regime). Every pixel
 * the shaders write is a blend of the colours in sceneColorsAt(tod) (the
 * shaders mix washes in linear light, then encode to sRGB, and blend pen
 * strokes over them in sRGB; every step is monotonic per channel). So each channel of any scene pixel lies between the
 * per-channel minimum and maximum of that list, and so does its luminance:
 * the "darkest" and "brightest" bound colours below are a strict envelope,
 * not a sample. Panels are composited over both ends of that envelope, in
 * every theme at every time of day, whether or not a card is ever read in
 * that light: there is no exception.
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
  const fallback = mixHex(skyColorAt(tod), THEMES[themeOfNav(tod)].surface, FALLBACK_SURFACE_MIX);
  const colours = [...sceneColorsAt(tod), fallback].map(rgb);
  const lo = [0, 1, 2].map((i) => Math.min(...colours.map((c) => c[i])));
  const hi = [0, 1, 2].map((i) => Math.max(...colours.map((c) => c[i])));
  return { darkest: hex(lo), brightest: hex(hi) };
}

const ROLES = [
  { role: "text", min: 7 },
  { role: "textMuted", min: 4.5 },
  { role: "accent", min: 4.5 },
] as const satisfies readonly { role: keyof Theme; min: number }[];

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

const WASHES = ["horizon", "glow", "rockShade", "rockLit", "snowShade", "snowLit", "ice"] as const;
const difference = (a: string, b: string) => {
  const [p, q] = [toOklab(a), toOklab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};

describe("scene palette", () => {
  it("the ink stands out from every wash it is drawn on (>= 3:1), but for the dusk in which it turns over", () => {
    for (let i = 0; i <= STEPS; i++) {
      const tod = i / STEPS;
      if (tod > INK_TURNS[0] - 0.035 && tod < INK_TURNS[1] + 0.02) continue;
      const p = scenePaletteAt(tod);
      for (const k of WASHES) expect(contrastRatio(p.ink, p[k]), `${k} at ${tod}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("light and shade tell the shapes apart all the way", () => {
    for (let i = 0; i <= STEPS; i++) {
      const p = scenePaletteAt(i / STEPS);
      expect(difference(p.rockLit, p.rockShade), `rock at ${i / STEPS}`).toBeGreaterThan(0.045);
      expect(difference(p.snowLit, p.snowShade), `snow at ${i / STEPS}`).toBeGreaterThan(0.045);
    }
  });

  const layouts = { "in first person": walkPage(900).layout, "in Progression": cardPage(), "on a phone": cardPage(true) };
  for (const [name, layout] of Object.entries(layouts)) {
    it(`changes gradually ${name}: no colour moves far in one per cent of the page`, () => {
      const light = lightAlong(layout);
      const worst = { move: 0, what: "", at: 0 };
      const at = (p: number) => {
        const { ink, ...rest } = scenePaletteAt(light(p));
        const washes = Object.entries(rest).filter((e): e is [string, string] => typeof e[1] === "string");
        return { ink, washes: [...washes, ["sky", skyColorAt(light(p))] as [string, string]] };
      };
      for (let p = 0; p <= 0.99; p += 0.002) {
        const [a, b] = [at(p), at(p + 0.01)];
        a.washes.forEach(([k, c], i) => {
          const move = difference(c, b.washes[i][1]);
          if (move > worst.move) Object.assign(worst, { move, what: k, at: p });
        });
        // The pale lines of the night turn dark: quicker, but no flash.
        expect(difference(a.ink, b.ink), `ink at ${p}`).toBeLessThan(0.42);
      }
      console.log(`fastest colour ${name}: ${worst.what}, ${worst.move.toFixed(3)} per 1% at ${worst.at.toFixed(3)}`);
      expect(worst.move, `${worst.what} at ${worst.at}`).toBeLessThan(0.16);
    });

    it(`only ever gets lighter ${name}, from night to full day`, () => {
      const light = lightAlong(layout);
      expect([light(0), light(1)]).toEqual([0, 1]);
      for (let p = 0.002; p <= 1; p += 0.002) expect(light(p)).toBeGreaterThanOrEqual(light(p - 0.002));
    });
  }
});

describe("contrast over the 3D backdrop", () => {
  it("finds the translucent panels", () => {
    expect(PANEL_OPACITIES.length).toBeGreaterThan(0);
  });

  it("gives the hero text a --surface backplate whose opacity is --hero-scrim", () => {
    expect(HERO_PLATE).toMatch(/background:\s*var\(--surface\);/);
    expect(HERO_PLATE).toMatch(/opacity:\s*var\(--hero-scrim,\s*0\);/);
  });

  for (const { role, min } of ROLES) {
    for (const [name, theme] of Object.entries(THEMES)) {
      it(`${role} on every ${name} panel stays >= ${min}:1 over the darkest and brightest scene pixel at any time`, () => {
        let worst = { ratio: Infinity, tod: 0, bg: "" };
        for (let i = 0; i <= STEPS; i++) {
          const tod = i / STEPS;
          const { darkest, brightest } = envelopeAt(tod);
          for (const a of PANEL_OPACITIES) {
            const over = (bg: string) => mixHex(bg, theme.surface, a);
            const withContour = (c: string) => mixHex(c, theme.textMuted, CONTOUR_OPACITY);
            const cases = [
              { name: `panel ${a * 100}%`, lo: over(darkest), hi: over(brightest) },
              { name: `panel ${a * 100}% + contour`, lo: withContour(over(darkest)), hi: withContour(over(brightest)) },
            ];
            for (const c of cases) {
              const ratio = worstAgainstRange(theme[role], c.lo, c.hi);
              if (ratio < worst.ratio) worst = { ratio, tod, bg: c.name };
            }
          }
        }
        expect(worst.ratio, `${role} at tod=${worst.tod} on ${worst.bg}`).toBeGreaterThanOrEqual(min);
      });
    }

    it(`${role} in the hero stays >= ${min}:1 over the whole scene at any time (any viewport)`, () => {
      // Not tied to when the hero leaves the viewport (that depends on the
      // viewport's height): the backplate opacity is a function of the light.
      const { night } = THEMES;
      let worst = { ratio: Infinity, tod: 0, scrim: 0 };
      for (let i = 0; i <= STEPS; i++) {
        const tod = i / STEPS;
        const scrim = heroScrimAt(tod);
        const { darkest, brightest } = envelopeAt(tod);
        const ratio = worstAgainstRange(night[role], mixHex(darkest, night.surface, scrim), mixHex(brightest, night.surface, scrim));
        if (ratio < worst.ratio) worst = { ratio, tod, scrim };
      }
      expect(worst.ratio, `${role} at tod=${worst.tod}, scrim ${worst.scrim}`).toBeGreaterThanOrEqual(min);
    });
  }
});
