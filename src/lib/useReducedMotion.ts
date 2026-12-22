"use client";

import { useSyncExternalStore } from "react";

/**
 * Live result of a CSS media query. `serverValue` is used for the server
 * render and hydration; pick the value that keeps motion-heavy things
 * unmounted until the client has answered.
 */
export function useMediaQuery(query: string, serverValue: boolean): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}

/**
 * True when the user prefers reduced motion. The server snapshot is `true`
 * so motion-heavy things (Lenis, the WebGL canvas) only mount after the
 * client has confirmed motion is allowed.
 */
export function usePrefersReducedMotion(): boolean {
  return useMediaQuery("(prefers-reduced-motion: reduce)", true);
}

/** True on touch-first devices (primary pointer is coarse). Server snapshot
 *  `true`, so Lenis stays off until the client says otherwise. */
export function useCoarsePointer(): boolean {
  return useMediaQuery("(pointer: coarse)", true);
}
