"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { type LenisRef, ReactLenis, useLenis } from "lenis/react";
import { useCoarsePointer, usePrefersReducedMotion } from "@/lib/useReducedMotion";

gsap.registerPlugin(ScrollTrigger, useGSAP);

function ScrollTriggerSync() {
  useLenis(ScrollTrigger.update);
  return null;
}

function LenisOnGsapTicker() {
  const lenisRef = useRef<LenisRef>(null);

  useEffect(() => {
    // Drive Lenis from GSAP's ticker so ScrollTrigger and Lenis share a frame.
    function update(time: number) {
      lenisRef.current?.lenis?.raf(time * 1000);
    }
    gsap.ticker.add(update);
    gsap.ticker.lagSmoothing(0);
    return () => {
      gsap.ticker.remove(update);
      // Restore GSAP's default (500ms threshold, 33ms adjusted lag) so
      // unmounting, e.g. reduced motion toggled on mid-session, leaves the
      // global ticker as we found it.
      gsap.ticker.lagSmoothing(500, 33);
    };
  }, []);

  return (
    <ReactLenis root options={{ autoRaf: false }} ref={lenisRef}>
      <ScrollTriggerSync />
    </ReactLenis>
  );
}

/** Lenis smooth scrolling wired to GSAP ScrollTrigger. Not mounted at all
 *  when the user prefers reduced motion, or on touch-first devices, where
 *  native (momentum) scrolling is used instead (SPEC §9). */
export function SmoothScroll() {
  const reduced = usePrefersReducedMotion();
  const coarse = useCoarsePointer();
  if (reduced || coarse) return null;
  return <LenisOnGsapTicker />;
}
