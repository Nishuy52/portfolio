"use client";

import dynamic from "next/dynamic";
import { useCoarsePointer, usePrefersReducedMotion } from "@/lib/useReducedMotion";

/** GSAP, ScrollTrigger and Lenis load as a separate chunk, only on devices
 *  that use them, after hydration (this never renders on the server: the
 *  hooks below report reduced motion and touch until the client answers). */
const LenisOnGsapTicker = dynamic(() => import("./LenisOnGsapTicker"), { ssr: false });

/** Lenis smooth scrolling wired to GSAP ScrollTrigger. Not mounted at all
 *  when the user prefers reduced motion, or on touch-first devices, where
 *  native (momentum) scrolling is used instead (SPEC §9). */
export function SmoothScroll() {
  const reduced = usePrefersReducedMotion();
  const coarse = useCoarsePointer();
  if (reduced || coarse) return null;
  return <LenisOnGsapTicker />;
}
