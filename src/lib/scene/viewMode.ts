/**
 * The two ways to see the journey (SPEC §16a): "first-person" climbs the
 * route, "progression" keeps the wide mountain with the climber moving up
 * it. Pure, so the default and the saved choice are unit-tested;
 * viewStore.ts holds the live value.
 */

export type JourneyView = "first-person" | "progression";

/**
 * How the page is laid out and driven, written to <html data-journey>:
 * - "walk": first person in full. Cards are spaced out along the route.
 * - "steps": first person on slow or reduced-motion computers.
 *   Normal page; the picture behind changes from section to section.
 * - "wide": progression, and whenever there is no 3D scene. Normal page.
 */
export type JourneyLayout = "walk" | "steps" | "wide";

export interface ViewEnvironment {
  reducedMotion: boolean;
  coarsePointer: boolean;
  smallViewport: boolean;
  lowPower: boolean;
}

export const VIEW_STORAGE_KEY = "journey-view";

/** A saved value, if it is one we wrote. */
export function parseView(saved: string | null): JourneyView | null {
  return saved === "first-person" || saved === "progression" ? saved : null;
}

/** Phones and tablets always have the short page, and no switch. */
export const offersChoice = (env: ViewEnvironment): boolean => !env.coarsePointer && !env.smallViewport;

/** Where there is a switch an explicit choice wins; otherwise first person
 *  only where it runs well and no one asked for less motion. */
export function viewFor(saved: JourneyView | null, env: ViewEnvironment): JourneyView {
  if (!offersChoice(env)) return "progression";
  if (saved) return saved;
  return env.reducedMotion || env.lowPower ? "progression" : "first-person";
}

export function layoutFor(view: JourneyView, env: ViewEnvironment): JourneyLayout {
  if (view === "progression") return "wide";
  return env.reducedMotion || env.lowPower ? "steps" : "walk";
}

/** Runs in <head> before the first paint, so the page is never laid out one
 *  way and then the other. Must agree with the functions above (tested). */
export const VIEW_RESTORE_SCRIPT = `(function(){try{var s=null;try{s=localStorage.getItem(${JSON.stringify(VIEW_STORAGE_KEY)})}catch(e){}var m=function(q){return matchMedia(q).matches};var n=navigator;var small=m("(pointer: coarse)")||m("(max-width: 767px)");var lite=m("(prefers-reduced-motion: reduce)")||(n.hardwareConcurrency||8)<=2||(n.deviceMemory||8)<=2;var v=small?"progression":s==="first-person"||s==="progression"?s:lite?"progression":"first-person";document.documentElement.setAttribute("data-journey",v==="progression"?"wide":lite?"steps":"walk")}catch(e){}})()`;
