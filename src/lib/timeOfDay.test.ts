import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  FIXED_DAY_TOD,
  TOD_CROSSOVER,
  contrastRatio,
  luminance,
  mixHex,
  paletteAt,
} from "./timeOfDay";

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

function backgroundsAt(tod: number) {
  const p = paletteAt(tod);
  const plain = [
    { name: "sky (bare page on home)", color: p.sky },
    { name: "surface (page)", color: p.surface },
    ...PANEL_OPACITIES.map((a) => ({ name: `panel ${Math.round(a * 100)}%`, color: mixHex(p.sky, p.surface, a) })),
  ];
  return [
    ...plain,
    // Contours only live inside panels and on paper pages, never on bare sky.
    ...plain
      .filter((bg) => !bg.name.startsWith("sky"))
      .map((bg) => ({ name: `${bg.name} + contour`, color: mixHex(bg.color, p.textMuted, CONTOUR_OPACITY) })),
  ];
}

// accent covers link text, section labels and the nav active state.
const ROLES = [
  { role: "text", min: 7, pick: (tod: number) => paletteAt(tod).text },
  { role: "textMuted", min: 4.5, pick: (tod: number) => paletteAt(tod).textMuted },
  { role: "accent", min: 4.5, pick: (tod: number) => paletteAt(tod).accent },
] as const;

describe("time-of-day palette contrast", () => {
  it("finds the translucent panels in the stylesheets", () => {
    expect(PANEL_OPACITIES.length).toBeGreaterThan(0);
  });

  for (const { role, min, pick } of ROLES) {
    it(`${role} stays >= ${min}:1 on every background at every tod (${STEPS + 1} samples)`, () => {
      let worst = { ratio: Infinity, tod: 0, bg: "" };
      for (let i = 0; i <= STEPS; i++) {
        const tod = i / STEPS;
        const fg = pick(tod);
        for (const bg of backgroundsAt(tod)) {
          const ratio = contrastRatio(fg, bg.color);
          if (ratio < worst.ratio) worst = { ratio, tod, bg: bg.name };
        }
      }
      console.log(`min ${role}: ${worst.ratio.toFixed(2)}:1 at tod=${worst.tod.toFixed(4)} on ${worst.bg}`);
      expect(worst.ratio, `${role} at tod=${worst.tod} on ${worst.bg}`).toBeGreaterThanOrEqual(min);
    });
  }

  it("reads a sane contour opacity from globals.css", () => {
    expect(CONTOUR_OPACITY).toBeGreaterThan(0);
    expect(CONTOUR_OPACITY).toBeLessThanOrEqual(0.25);
  });

  it(`primary button text (--surface on --accent) stays >= 4.5:1 at every tod (${STEPS + 1} samples)`, () => {
    let worst = { ratio: Infinity, tod: 0 };
    for (let i = 0; i <= STEPS; i++) {
      const tod = i / STEPS;
      const p = paletteAt(tod);
      const ratio = contrastRatio(p.surface, p.accent);
      if (ratio < worst.ratio) worst = { ratio, tod };
    }
    console.log(`min button: ${worst.ratio.toFixed(2)}:1 at tod=${worst.tod.toFixed(4)}`);
    expect(worst.ratio, `button at tod=${worst.tod}`).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps surfaces out of the mid-luminance band", () => {
    for (let i = 0; i <= STEPS; i++) {
      const tod = i / STEPS;
      const { sky, surface } = paletteAt(tod);
      for (const c of [sky, surface]) {
        const l = luminance(c);
        if (tod < TOD_CROSSOVER) expect(l, `${c} at ${tod}`).toBeLessThan(0.1);
        else expect(l, `${c} at ${tod}`).toBeGreaterThan(0.4);
      }
    }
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
  const vars = (b: string) => ({
    sky: resolve(b.match(/--sky:\s*([^;]+);/)![1].trim()),
    surface: resolve(b.match(/--surface:\s*([^;]+);/)![1].trim()),
    text: resolve(b.match(/--text:\s*([^;]+);/)![1].trim()),
    textMuted: resolve(b.match(/--text-muted:\s*([^;]+);/)![1].trim()),
    accent: resolve(b.match(/--accent:\s*([^;]+);/)![1].trim()),
  });
  const lower = (p: ReturnType<typeof paletteAt>) =>
    Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v.toLowerCase()]));

  it(":root (non-home routes) matches paletteAt(FIXED_DAY_TOD)", () => {
    expect(vars(block(":root"))).toEqual(lower(paletteAt(FIXED_DAY_TOD)));
  });

  it("home first paint matches paletteAt(0)", () => {
    expect(vars(block(":root:has([data-tod-home])"))).toEqual(lower(paletteAt(0)));
  });
});
