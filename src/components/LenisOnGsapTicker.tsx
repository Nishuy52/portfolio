"use client";

import { useEffect, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { type LenisRef, ReactLenis, useLenis } from "lenis/react";

gsap.registerPlugin(ScrollTrigger, useGSAP);

function ScrollTriggerSync() {
  useLenis(ScrollTrigger.update);
  return null;
}

/** Lenis driven by GSAP's ticker, synced to ScrollTrigger. Loaded as its
 *  own chunk by SmoothScroll. */
export default function LenisOnGsapTicker() {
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
