import { describe, expect, it } from "vitest";
import { SMALL_VIEWPORT_PX } from "./sceneMode";
import { type JourneyView, VIEW_RESTORE_SCRIPT, VIEW_STORAGE_KEY, type ViewEnvironment, layoutFor, offersChoice, parseView, viewFor } from "./viewMode";

const desktop: ViewEnvironment = { reducedMotion: false, coarsePointer: false, smallViewport: false, lowPower: false };
const KEYS = ["reducedMotion", "coarsePointer", "smallViewport", "lowPower"] as const;
const ENVIRONMENTS = Array.from({ length: 16 }, (_, i) => Object.fromEntries(KEYS.map((k, b) => [k, !!(i & (1 << b))])) as unknown as ViewEnvironment);

describe("journey view", () => {
  it("defaults to first person on capable desktops and progression everywhere else", () => {
    expect(viewFor(null, desktop)).toBe("first-person");
    for (const k of KEYS) expect(viewFor(null, { ...desktop, [k]: true }), k).toBe("progression");
  });

  it("keeps an explicit choice wherever there is a switch, and the short page elsewhere", () => {
    for (const saved of ["first-person", "progression"] as const) for (const env of ENVIRONMENTS) expect(viewFor(saved, env)).toBe(offersChoice(env) ? saved : "progression");
  });

  it("gives the full walk only to capable desktops; others who choose first person get steps", () => {
    expect(layoutFor("first-person", desktop)).toBe("walk");
    for (const k of ["reducedMotion", "lowPower"] as const) expect(layoutFor("first-person", { ...desktop, [k]: true }), k).toBe("steps");
    for (const env of ENVIRONMENTS) expect(layoutFor("progression", env)).toBe("wide");
  });

  it("ignores anything unexpected in storage", () => {
    expect(parseView("first-person")).toBe("first-person");
    for (const bad of [null, "", "walk", "{}"]) expect(parseView(bad)).toBeNull();
  });

  it("restores before first paint exactly what the app then works out", () => {
    expect(VIEW_RESTORE_SCRIPT).toContain(`max-width: ${SMALL_VIEWPORT_PX - 1}px`);
    for (const saved of [null, "first-person", "progression", "junk"]) {
      for (const env of ENVIRONMENTS) {
        const attributes: Record<string, string> = {};
        const matches: Record<string, boolean> = { "(prefers-reduced-motion: reduce)": env.reducedMotion, "(pointer: coarse)": env.coarsePointer, "(max-width: 767px)": env.smallViewport };
        new Function("localStorage", "matchMedia", "navigator", "document", VIEW_RESTORE_SCRIPT)(
          { getItem: (k: string) => (k === VIEW_STORAGE_KEY ? saved : null) },
          (q: string) => ({ matches: matches[q] }),
          { hardwareConcurrency: env.lowPower ? 2 : 8 },
          { documentElement: { setAttribute: (k: string, v: string) => (attributes[k] = v) } },
        );
        const view: JourneyView = viewFor(parseView(saved), env);
        expect(attributes["data-journey"], `${saved} ${JSON.stringify(env)}`).toBe(layoutFor(view, env));
      }
    }
  });
});
