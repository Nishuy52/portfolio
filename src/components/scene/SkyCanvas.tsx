"use client";

import { useEffect, useRef } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import type { Color } from "three";
import {
  getTimeOfDay,
  skyColorAt,
  subscribeTimeOfDay,
} from "@/lib/timeOfDay";

/** Keeps the scene background in sync with the time-of-day store without
 *  re-rendering React: mutate the colour, then request one frame. */
function TimeOfDayBackground() {
  const colorRef = useRef<Color>(null);
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    const apply = (tod: number) => {
      colorRef.current?.set(skyColorAt(tod));
      invalidate();
    };
    apply(getTimeOfDay());
    return subscribeTimeOfDay(apply);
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
