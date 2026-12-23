import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DAYLIGHT, FIXED_DAY_TOD, THEMES, contrastRatio, luminance, mixHex, mixOklab, skyColorAt, themeOfNav, toOklab } from "./timeOfDay";

const STEPS = 2000;
const SRC = path.join(process.cwd(), "src");

function cssFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) return cssFiles(full);
    return d.name.endsWith(".css") ? [full] : [];
  });
}

/** Every translucent panel in the stylesheets: `color-mix(in srgb,
 *  var(--surface) NN%, transparent)` composited over the sky (the canvas and
 *  the CSS backdrop both paint --sky behind the home page). */
const PANEL_OPACITIES = [
  ...new Set(
    cssFiles(SRC).flatMap((f) =>
      [...fs.readFileSync(f, "utf8").matchAll(/color-mix\(\s*in srgb,\s*var\(--surface\)\s*(\d+(?:\.\d+)?)%,\s*transparent\s*\)/g)].map(
        (m) => Number(m[1]) / 100,
      ),
    ),
  ),
].sort();

/** Topographic contours (Topo.tsx) are drawn in --text-muted at
 *  --contour-opacity over panels and paper pages. Text can sit on a contour
 *  line, so treat "background + a full-opacity contour pixel" as its own
 *  background (conservative: lines are 1–2px). Contours never sit on the
 *  bare sky, only inside panels and on paper pages. */
const CONTOUR_OPACITY = Number(
  fs.readFileSync(path.join(SRC, "app", "globals.css"), "utf8").match(/--contour-opacity:\s*([\d.]+);/)![1],
);

const THEME_LIST = Object.entries(THEMES);

describe("the themes of the cards", () => {
  it("finds the translucent panels in the stylesheets", () => {
    expect(PANEL_OPACITIES.length).toBeGreaterThan(0);
  });

  it.each(THEME_LIST)("%s: every text role reads on its own surface, contour lines included", (_name, t) => {
    for (const bg of [t.surface, mixHex(t.surface, t.textMuted, CONTOUR_OPACITY)]) {
      expect(contrastRatio(t.text, bg)).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(t.textMuted, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.accent, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(THEME_LIST)("%s: so does the label of a filled button", (_name, t) => {
    expect(contrastRatio(t.surface, t.accent)).toBeGreaterThanOrEqual(4.5);
  });

  it("reads a sane contour opacity from globals.css", () => {
    expect(CONTOUR_OPACITY).toBeGreaterThan(0);
    expect(CONTOUR_OPACITY).toBeLessThanOrEqual(0.25);
  });

  it("the navigation changes theme once on the way up", () => {
    const names = Array.from({ length: STEPS + 1 }, (_, i) => themeOfNav(i / STEPS));
    expect(names.filter((n, i) => i > 0 && n !== names[i - 1])).toEqual(["paper"]);
    expect(themeOfNav(DAYLIGHT)).toBe("paper");
  });
});

describe("colour", () => {
  it("mixes evenly to the eye, and ends where it should", () => {
    const [a, b] = ["#1b2b44", "#f3ede1"];
    expect(mixOklab(a, b, 0)).toBe(a);
    expect(mixOklab(a, b, 1)).toBe(b);
    const [la, lm, lb] = [a, mixOklab(a, b, 0.5), b].map((c) => toOklab(c)[0]);
    expect(lm).toBeCloseTo((la + lb) / 2, 2);
  });

  it("the sky only gets lighter", () => {
    for (let i = 1; i <= 200; i++) expect(luminance(skyColorAt(i / 200))).toBeGreaterThanOrEqual(luminance(skyColorAt((i - 1) / 200)) - 0.002);
  });
});

describe("stylesheet time-of-day defaults", () => {
  const css = fs.readFileSync(path.join(SRC, "app", "globals.css"), "utf8");
  const block = (selector: string) => {
    const start = css.indexOf(`${selector} {`);
    return css.slice(start, css.indexOf("}", start));
  };
  const resolve = (value: string): string => {
    const ref = value.match(/^var\((--[\w-]+)\)$/);
    if (!ref) return value.toLowerCase();
    return resolve(css.match(new RegExp(`${ref[1]}:\\s*([^;]+);`))![1].trim());
  };
  const theme = (b: string) => ({
    surface: resolve(b.match(/--surface:\s*([^;]+);/)![1].trim()),
    text: resolve(b.match(/--text:\s*([^;]+);/)![1].trim()),
    textMuted: resolve(b.match(/--text-muted:\s*([^;]+);/)![1].trim()),
    accent: resolve(b.match(/--accent:\s*([^;]+);/)![1].trim()),
  });
  const sky = (b: string) => resolve(b.match(/--sky:\s*([^;]+);/)![1].trim());
  const lower = (p: object) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, (v as string).toLowerCase()]));

  it("other pages are on paper, in full daylight", () => {
    expect(theme(block(":root"))).toEqual(lower(THEMES.paper));
    expect(sky(block(":root"))).toBe(skyColorAt(FIXED_DAY_TOD).toLowerCase());
  });

  it("the home page first paints as night", () => {
    expect(sky(block(":root:has([data-tod-home])"))).toBe(skyColorAt(0).toLowerCase());
    expect(theme(block(":root:has([data-tod-home]):not([data-daylight])"))).toEqual(lower(THEMES.night));
  });

  it.each(THEME_LIST)("[data-theme=%s] is the same theme", (name, t) => {
    expect(theme(block(`[data-theme="${name}"]`))).toEqual(lower(t));
  });
});
