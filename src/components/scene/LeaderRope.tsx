"use client";

import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group, Mesh } from "three";
import { GEAR_COLORS, type LiveTube, outlineMaterial, sweepLiveTube, toonMaterial } from "@/lib/gear/style";
import type { RigFrame, StopId } from "@/lib/rigs/contract";
import { getScene } from "@/lib/scene/climbView";
import { ROPE_RADIUS, leaderRope } from "@/lib/scene/leaderRope";
import { sampleRig } from "./mounts";

/** The most stretches there are at once (leaderRope). */
const RUNS = 5;
const TUBE = { section: { a: ROPE_RADIUS, b: ROPE_RADIUS }, radial: 8 };

/** The leader's own rope between the rigs, drawn like theirs. Only what has
 *  moved is swept again. */
export function LeaderRope() {
  const group = useRef<Group>(null);
  const runs = useRef<{ tube: LiveTube | null; key: string }[]>([]);
  /** Rigs that are done do not change. */
  const done = useRef(new Map<StopId, RigFrame>());
  useEffect(() => {
    const kept = runs.current;
    return () => kept.splice(0).forEach((r) => r.tube?.geometry.dispose());
  }, []);

  useFrame(() => {
    const { journey, stops, inside, gear } = getScene();
    // On the way in the rope at the foot belongs to the drawing of the two.
    const shown = inside || (gear && journey.frame === "end");
    group.current!.visible = shown;
    if (!shown) return;
    const rigs = stops.passed.map((id) => {
      const progress = stops.progress[id] ?? 0;
      const known = progress >= 1 && done.current.get(id);
      if (known) return known;
      const now = sampleRig(id, progress);
      if (progress >= 1 && now.ropeIn && now.ropeOut) done.current.set(id, now);
      return now;
    });
    // Once the second is on their way, theirs takes over from the belay down.
    const all = leaderRope(journey, rigs);
    const drawn = journey.second === null ? all : rigs[0]?.ropeOut ? all.slice(0, 1) : [];
    group.current!.children.forEach((child, i) => {
      const points = drawn[i];
      child.visible = !!points;
      if (!points) return;
      const key = points.map((p) => p.map((v) => v.toFixed(4)).join()).join();
      const run = (runs.current[i] ??= { tube: null, key: "" });
      if (run.key === key) return;
      run.key = key;
      // From the far end, so that the pattern on it stays put as they climb.
      run.tube = sweepLiveTube(run.tube, points.toReversed(), TUBE);
      for (const mesh of child.children as Mesh[]) mesh.geometry = run.tube.geometry;
    });
  });

  return (
    <group ref={group} dispose={null} visible={false}>
      {Array.from({ length: RUNS }, (_, i) => (
        <group key={i}>
          <mesh material={toonMaterial(GEAR_COLORS.rope, { weave: GEAR_COLORS.ropeWeave })} />
          <mesh material={outlineMaterial()} />
        </group>
      ))}
    </group>
  );
}
