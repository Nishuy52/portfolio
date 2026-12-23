"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import type { Mesh } from "three";
import { GEAR_COLORS, createLiveTube, outlineMaterial, refreshLiveTube, toonMaterial, type LiveTube } from "@/lib/gear/style";
import type { RopeSim } from "@/lib/rope/ropeSim";

const SUBDIVISIONS = 3;

/**
 * Draws a RopeSim as an inked, woven rope, and steps it in fixed steps while
 * `running`. `drive` is called before each frame's steps with the frame time:
 * move pins and carabiners there. When not running, the rope is redrawn
 * whenever the canvas renders, so settle the sim and invalidate for a still.
 *
 * In a `frameloop="demand"` canvas it asks for the next frame while running.
 */
export function Rope({
  sim,
  running = true,
  drive,
  color = GEAR_COLORS.rope,
  weave = GEAR_COLORS.ropeWeave,
}: {
  sim: RopeSim;
  running?: boolean;
  drive?: (sim: RopeSim, seconds: number) => void;
  color?: string;
  weave?: string;
}) {
  const live = useRef<{ sim: RopeSim; tube: LiveTube } | null>(null);
  const body = useRef<Mesh>(null);
  const hull = useRef<Mesh>(null);
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    invalidate();
    return () => {
      live.current?.tube.geometry.dispose();
      live.current = null;
    };
  }, [sim, invalidate]);

  useFrame((_, delta) => {
    const options = { section: { a: sim.radius, b: sim.radius }, radial: 10 };
    if (live.current?.sim !== sim) {
      live.current?.tube.geometry.dispose();
      const tube = createLiveTube(sim.curveSize(SUBDIVISIONS), options);
      live.current = { sim, tube };
      if (body.current) body.current.geometry = tube.geometry;
      if (hull.current) hull.current.geometry = tube.geometry;
    }
    if (running) {
      // After a pause the first frame reports the whole gap.
      const seconds = Math.min(delta, 1 / 20);
      drive?.(sim, seconds);
      sim.advance(seconds);
      invalidate();
    }
    const { tube } = live.current!;
    sim.writeCurve(tube.points, SUBDIVISIONS);
    refreshLiveTube(tube, options);
  });

  return (
    <group dispose={null}>
      <mesh ref={body} material={toonMaterial(color, { weave })} />
      <mesh ref={hull} material={outlineMaterial()} />
    </group>
  );
}
