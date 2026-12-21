"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import {
  FIXED_DAY_TOD,
  applyTodToDocument,
  clearTodFromDocument,
  setTimeOfDay,
} from "@/lib/timeOfDay";

/**
 * Maps scroll progress on the home page to the time-of-day value and CSS
 * variables. Updates are throttled to one per animation frame. Every other
 * route uses the fixed paper/day state from globals.css.
 */
export function TimeOfDayController() {
  const pathname = usePathname();
  const isHome = pathname === "/";

  useEffect(() => {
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

    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      clearTodFromDocument(root);
    };
  }, [isHome]);

  return null;
}
