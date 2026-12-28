/**
 * The first time in a visit that the home page is opened, a still of the
 * mountain and a bar are over it until the scene is drawn (components/scene/LoadingVeil). Written to
 * <html data-loading> before the first paint: "on", then "off" while it
 * clears, then nothing.
 */

const SEEN = "climb-seen";
/** Nobody waits longer than this for the picture, ms. */
export const MOST_WAIT = 6000;
/** It clears in this time (LoadingVeil.module.css), ms. */
const CLEARS = 850;

/** Runs in <head>. Lifts by itself, whatever becomes of the scene, and as
 *  soon as the reader does anything. */
export const LOADING_SCRIPT = `(function(){try{if(location.pathname!=="/"||location.hash||sessionStorage.getItem("${SEEN}"))return;sessionStorage.setItem("${SEEN}","1");var h=document.documentElement,on=["wheel","touchmove","keydown","pointerdown"];h.setAttribute("data-loading","on");var lift=function(){if(h.getAttribute("data-loading")!=="on")return;h.style.setProperty("--loaded","1");h.setAttribute("data-loading","off");on.forEach(function(e){removeEventListener(e,lift)});setTimeout(function(){h.removeAttribute("data-loading");h.style.removeProperty("--loaded")},${CLEARS})};on.forEach(function(e){addEventListener(e,lift,{passive:true})});addEventListener("climb-ready",lift,{once:true});addEventListener("DOMContentLoaded",function(){if(h.getAttribute("data-loading")==="on")h.style.setProperty("--loaded","0.15")},{once:true});setTimeout(lift,${MOST_WAIT})}catch(e){}})()`;

/** How far along it is when each of these is done; about their share of the
 *  wait. */
const STEPS = { page: 0.25, code: 0.35, drawing: 0.7 } as const;

export function loaded(step: keyof typeof STEPS): void {
  const html = document.documentElement;
  if (html.dataset.loading !== "on") return;
  html.style.setProperty("--loaded", String(Math.max(STEPS[step], Number(html.style.getPropertyValue("--loaded")))));
}

/** The picture is there, or there will be none. */
export const liftVeil = (): void => void window.dispatchEvent(new Event("climb-ready"));
