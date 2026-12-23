"use client";

import { useLayoutEffect } from "react";
import { usePathname } from "next/navigation";
import {
  FIXED_DAY_TOD,
  TOD_STORAGE_KEY,
  applyTodToDocument,
  clearTodFromDocument,
  readTodVars,
  setPageProgress,
  setTimeOfDay,
} from "@/lib/timeOfDay";
import { lightAlong } from "@/lib/scene/light";
import { measurePage } from "@/lib/scene/measurePage";

/**
 * Maps scroll on the home page to the page progress, the time of day at that
 * place (lib/scene/light.ts) and its CSS variables. Updates are throttled to one per animation frame. Every other
 * route uses the fixed paper/day state from globals.css.
 *
 * First paint on reload: the inline script in the root layout restores the
 * variables saved here, so a mid-page reload paints in the right light
 * instead of night. The saved copy is rewritten shortly after every update
 * settles (and on `pagehide`), so it never lags the page, and it is removed
 * when leaving the home page, so it can never be applied stale. This layout effect then re-syncs from the
 * real scroll position before the browser paints the hydrated page, and
 * keeps listening, which also catches the browser's own scroll restoration
 * and any later page-height change.
 */
/** Quiet period after the last update before the state is saved. */
const SAVE_SETTLE_MS = 150;

export function TimeOfDayController() {
  const pathname = usePathname();
  const isHome = pathname === "/";

  // Layout effects never run during SSR, so this is safe in a client component.
  useLayoutEffect(() => {
    const root = document.documentElement;

    if (!isHome) {
      clearTodFromDocument(root);
      setTimeOfDay(FIXED_DAY_TOD);
      try {
        sessionStorage.removeItem(TOD_STORAGE_KEY);
      } catch {
        // storage unavailable: nothing was saved either
      }
      return;
    }

    let frame = 0;
    let light = lightAlong(measurePage(false).layout);
    let saveTimer = 0;
    const save = () => {
      window.clearTimeout(saveTimer);
      saveTimer = 0;
      try {
        sessionStorage.setItem(TOD_STORAGE_KEY, JSON.stringify(readTodVars(root)));
      } catch {
        // storage unavailable (private mode, quota): first paint falls back to night
      }
    };
    const update = () => {
      frame = 0;
      const max = root.scrollHeight - window.innerHeight;
      const progress = max > 0 ? window.scrollY / max : 0;
      const tod = light(progress);
      setTimeOfDay(tod);
      setPageProgress(progress);
      applyTodToDocument(tod, root);
      // Throttled save: once updates have settled for SAVE_SETTLE_MS.
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(save, SAVE_SETTLE_MS);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    update();
    const remeasure = () => {
      light = lightAlong(measurePage(false).layout);
      schedule();
    };
    // Enable the soft change of the navigation's colours only after the first synchronous
    // apply, so a reload never animates in from night.
    const enable = requestAnimationFrame(() => root.setAttribute("data-tod-live", ""));

    // Page height can change without a scroll or resize (fonts, images,
    // content loading in): observe the document's size directly.
    const resizeObserver = new ResizeObserver(remeasure);
    resizeObserver.observe(document.body);

    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", remeasure);
    window.addEventListener("pagehide", save);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(saveTimer);
      cancelAnimationFrame(enable);
      resizeObserver.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", remeasure);
      window.removeEventListener("pagehide", save);
      root.removeAttribute("data-tod-live");
      clearTodFromDocument(root);
    };
  }, [isHome]);

  return null;
}
