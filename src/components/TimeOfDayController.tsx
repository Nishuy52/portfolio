"use client";

import { useLayoutEffect } from "react";
import { usePathname } from "next/navigation";
import {
  FIXED_DAY_TOD,
  TOD_STORAGE_KEY,
  applyTodToDocument,
  clearTodFromDocument,
  readTodVars,
  setTimeOfDay,
} from "@/lib/timeOfDay";

/**
 * Maps scroll progress on the home page to the time-of-day value and CSS
 * variables. Updates are throttled to one per animation frame. Every other
 * route uses the fixed paper/day state from globals.css.
 *
 * First paint on reload: the inline script in the root layout restores the
 * variables saved here on `pagehide`, so a mid-page reload paints in the
 * right light instead of night. This layout effect then re-syncs from the
 * real scroll position before the browser paints the hydrated page, and
 * keeps listening, which also catches the browser's own scroll restoration
 * and any later page-height change.
 */
export function TimeOfDayController() {
  const pathname = usePathname();
  const isHome = pathname === "/";

  // Layout effects never run during SSR, so this is safe in a client component.
  useLayoutEffect(() => {
    const root = document.documentElement;

    if (!isHome) {
      clearTodFromDocument(root);
      setTimeOfDay(FIXED_DAY_TOD);
      return;
    }

    let frame = 0;
    const update = () => {
      frame = 0;
      const max = root.scrollHeight - window.innerHeight;
      const progress = max > 0 ? window.scrollY / max : 0;
      setTimeOfDay(progress);
      applyTodToDocument(progress, root);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const save = () => {
      try {
        sessionStorage.setItem(TOD_STORAGE_KEY, JSON.stringify(readTodVars(root)));
      } catch {
        // storage unavailable (private mode, quota): first paint falls back to night
      }
    };

    update();
    // Enable the short colour crossfade only after the first synchronous
    // apply, so a reload never animates in from night.
    const enable = requestAnimationFrame(() => root.setAttribute("data-tod-live", ""));

    // Page height can change without a scroll or resize (fonts, images,
    // content loading in): observe the document's size directly.
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(document.body);

    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("pagehide", save);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      cancelAnimationFrame(enable);
      resizeObserver.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("pagehide", save);
      root.removeAttribute("data-tod-live");
      clearTodFromDocument(root);
    };
  }, [isHome]);

  return null;
}
