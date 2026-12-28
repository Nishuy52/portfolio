/**
 * The live journey view: the saved choice, what the device can do, and the
 * page layout that follows from them. The only writer of <html data-journey>
 * after the inline script in the root layout (viewMode.ts).
 */

import { useSyncExternalStore } from "react";
import { scrollPageTo } from "@/lib/scrollTo";
import { AT_TOP, type PageBoxes, type Switch, carried, wayBack } from "./place";
import { SMALL_VIEWPORT_PX } from "./sceneMode";
import { type JourneyLayout, type JourneyView, VIEW_STORAGE_KEY, type ViewEnvironment, layoutFor, parseView, viewFor } from "./viewMode";

export interface ViewState {
  view: JourneyView;
  layout: JourneyLayout;
  env: ViewEnvironment;
}

const QUERIES = {
  reducedMotion: "(prefers-reduced-motion: reduce)",
  coarsePointer: "(pointer: coarse)",
  smallViewport: `(max-width: ${SMALL_VIEWPORT_PX - 1}px)`,
} as const;

let saved: JourneyView | null = null;
/** False once there turns out to be no 3D scene to show either view in. */
let sceneAvailable = true;
let state: ViewState | null = null;
const listeners = new Set<() => void>();

export function readEnvironment(): ViewEnvironment {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const matches = (q: string) => window.matchMedia(q).matches;
  return {
    reducedMotion: matches(QUERIES.reducedMotion),
    coarsePointer: matches(QUERIES.coarsePointer),
    smallViewport: matches(QUERIES.smallViewport),
    lowPower: (nav.hardwareConcurrency || 8) <= 2 || (nav.deviceMemory || 8) <= 2,
  };
}

function work(): ViewState {
  const env = readEnvironment();
  const view = viewFor(saved, env);
  return { view, layout: sceneAvailable ? layoutFor(view, env) : "wide", env };
}

/* ---------- keeping the reader's place ---------- */

/** The things on the page a reader can be at, in order. In the walk the
 *  cards along the way are fixed; their list items hold their place. */
function places(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-card]:not(:has([data-way-item])), [data-way-item], [data-stay]")];
}

/** Where the place should be after the switch: as it was, or, if it was
 *  mostly out of view, near the top. */
export function restingTop(top: number, height: number, viewport: number): number {
  const visible = Math.min(viewport, top + height) - Math.max(0, top);
  if (visible >= 0.5 * Math.min(height, viewport)) return top;
  return Math.max(0.12 * viewport, Math.min(0.3 * viewport, (viewport - height) / 2));
}

/** The page as it was last laid out, and how far down it the reader was. */
let boxes: PageBoxes | null = null;
let at = 0;
let lastSwitch: Switch | null = null;

function measure(): PageBoxes {
  const spans = places().map((el) => {
    const { top, height } = el.getBoundingClientRect();
    return { top: top + window.scrollY, height };
  });
  return { spans, height: document.documentElement.scrollHeight, window: window.innerHeight };
}

const onScroll = () => void (at = window.scrollY);

function onResize(): void {
  const now = measure();
  const y = boxes && carried(at, boxes, now);
  boxes = now;
  if (y === null) return;
  lastSwitch = null;
  scrollPageTo(y);
  at = window.scrollY;
}

let stopWatching: (() => void) | undefined;
function watchPage(): () => void {
  // What is on the page can also change its height without the window.
  const grown = new ResizeObserver(() => (boxes = measure()));
  grown.observe(document.body);
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onResize);
  onScroll();
  return () => {
    grown.disconnect();
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", onResize);
    boxes = lastSwitch = null;
  };
}

/** Runs `change` (which may lay the page out differently) and scrolls so
 *  the card being read stays where it is on screen. */
function keepPlace(change: () => void): void {
  const vh = window.innerHeight;
  if (window.scrollY < AT_TOP * vh) return change();
  let best: { el: HTMLElement; off: number; top: number; height: number } | null = null;
  for (const el of places()) {
    const { top, height } = el.getBoundingClientRect();
    const off = Math.max(top - vh / 2, vh / 2 - top - height, 0);
    if (!best || off < best.off) best = { el, off, top, height };
  }
  change();
  if (!best) return;
  const now = best.el.getBoundingClientRect();
  const top = best.el.hasAttribute("data-way-item") ? (vh - now.height) / 2 : restingTop(best.top, now.height, vh);
  scrollPageTo(window.scrollY + now.top - top);
}

/* ---------- the store ---------- */

function refresh(): void {
  const next = work();
  const same = state && next.view === state.view && next.layout === state.layout && Object.entries(next.env).every(([k, v]) => state!.env[k as keyof ViewEnvironment] === v);
  if (same) return;
  state = next;
  const root = document.documentElement;
  if (root.dataset.journey !== next.layout) {
    const [from, to, left] = [root.dataset.journey ?? "", next.layout, window.scrollY];
    const back = wayBack(lastSwitch, from, to, left);
    const change = () => (root.dataset.journey = to);
    if (back === null) keepPlace(change);
    else {
      change();
      scrollPageTo(back);
    }
    at = window.scrollY;
    lastSwitch = { from, to, left, landed: at };
    boxes = measure();
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const lists = Object.values(QUERIES).map((q) => window.matchMedia(q));
  lists.forEach((l) => l.addEventListener("change", refresh));
  stopWatching ??= watchPage();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) stopWatching = void stopWatching?.();
    lists.forEach((l) => l.removeEventListener("change", refresh));
  };
}

function getState(): ViewState {
  if (!state) {
    try {
      saved = parseView(localStorage.getItem(VIEW_STORAGE_KEY));
    } catch {
      // Storage blocked: the default is used.
    }
    state = work();
    document.documentElement.dataset.journey = state.layout;
  }
  return state;
}

/** The reader picks a view. Remembered; device changes never override it. */
export function chooseView(view: JourneyView): void {
  saved = view;
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, view);
  } catch {
    // Storage blocked: the choice lasts for this visit.
  }
  refresh();
}

/** Without a 3D scene the page is laid out as a plain page. */
export function setSceneAvailable(available: boolean): void {
  getState();
  sceneAvailable = available;
  refresh();
}

/** Null on the server and during hydration. */
export function useJourneyView(): ViewState | null {
  return useSyncExternalStore(subscribe, getState, () => null);
}
