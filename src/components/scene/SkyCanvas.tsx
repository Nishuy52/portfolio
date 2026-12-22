"use client";

import { useEffect, useRef } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import type { Color } from "three";
import {
  getTimeOfDay,
  skyColorAt,
  subscribeTimeOfDay,
} from "@/lib/timeOfDay";

/** Slightly longer than the 220ms CSS transition on --sky (globals.css). */
const FOLLOW_MS = 300;

/** Keeps the scene background in sync with the time-of-day store without
 *  re-rendering React: mutate the colour, then request one frame.
 *
 *  At the crossover the CSS colour variables fade over 220ms. If the canvas
 *  jumped straight to the new sky, text mid-fade would sit on the wrong
 *  background (~1.2:1 contrast). So whenever the target sky changes, follow
 *  the live, transitioning computed --sky for the length of the fade instead. */
function TimeOfDayBackground() {
  const colorRef = useRef<Color>(null);
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    const root = document.documentElement;
    let lastTarget = skyColorAt(getTimeOfDay());
    let followUntil = 0;
    let raf = 0;

    const follow = () => {
      const live = getComputedStyle(root).getPropertyValue("--sky").trim();
      colorRef.current?.set(live || lastTarget);
      invalidate();
      if (performance.now() < followUntil) {
        raf = requestAnimationFrame(follow);
      } else {
        raf = 0;
        colorRef.current?.set(lastTarget);
        invalidate();
      }
    };

    const apply = (tod: number) => {
      const target = skyColorAt(tod);
      if (target === lastTarget) return;
      lastTarget = target;
      followUntil = performance.now() + FOLLOW_MS;
      if (!raf) raf = requestAnimationFrame(follow);
    };

    colorRef.current?.set(lastTarget);
    invalidate();
    const unsubscribe = subscribeTimeOfDay(apply);
    return () => {
      unsubscribe();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [invalidate]);

  return (
    <color
      ref={colorRef}
      attach="background"
      args={[skyColorAt(getTimeOfDay())]}
    />
  );
}

/** Phase 1 wiring proof: an empty full-viewport scene whose clear colour
 *  follows the time of day. The peak, fog and lights arrive in phase 3. */
export default function SkyCanvas() {
  return (
    <Canvas
      dpr={[1, 1.5]}
      frameloop="demand"
      gl={{ antialias: false, alpha: false }}
      aria-hidden="true"
    >
      <TimeOfDayBackground />
    </Canvas>
  );
}
