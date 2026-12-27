"use client";

import { useLayoutEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Frustum, type Group, MathUtils, Matrix4, type Mesh, Sphere } from "three";
import { GEAR_COLORS, type LiveTube, outlineMaterial, sweepLiveTube, toonMaterial } from "@/lib/gear/style";
import type { RigFrame, StopId } from "@/lib/rigs/contract";
import { getScene } from "@/lib/scene/climbView";
import { distance } from "@/lib/scene/figureKit";
import { ROPE_RADIUS, type Seen, fromHips, leaderRope, tieInOf } from "@/lib/scene/leaderRope";
import type { Vec3 } from "@/lib/scene/math";
import { longOf } from "@/lib/scene/tautRope";
import { ropeTaken, sampleRig } from "./mounts";

/** The most stretches there are at once (leaderRope). */
const RUNS = 5;
const TUBE = { section: { a: ROPE_RADIUS, b: ROPE_RADIUS }, radial: 8 };
/** Rope inside a rig, between the stretches on either side of it, metres. */
const IN_RIG = 0.2;

/** How the strand at the harness follows when the climber moves: it lags by a
 *  share of each step they take, at most so far, and swings back to rest in
 *  under a second. Metres, 1/s. */
const SWAY = { lag: 0.3, most: 0.07, spring: 9, damping: 0.55 } as const;

const stage = new Matrix4();
const frustum = new Frustum();
const ball = new Sphere();

/** The leader's own rope between the rigs, drawn like theirs. Only what is in
 *  the picture is worked out, and only what has moved is swept again. At rest
 *  its shape is that of the journey's place alone (leaderRope); `lively`: it
 *  sways a little on top of that as they move. */
export function LeaderRope({ lively }: { lively: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  const group = useRef<Group>(null);
  const runs = useRef<{ tube: LiveTube | null; key: string }[]>([]);
  /** Rigs that are done do not change. */
  const done = useRef(new Map<StopId, RigFrame>());
  const sway = useRef({ off: [0, 0], speed: [0, 0], knot: null as Vec3 | null });
  useLayoutEffect(() => {
    const kept = runs.current;
    // Something to compile the shaders for, before the rope is seen (Ready
    // in GearPass): they depend on what the geometry has.
    const { geometry } = sweepLiveTube(null, [[0, 0, 0], [0, 0.1, 0]], TUBE);
    for (const run of group.current!.children) for (const mesh of run.children as Mesh[]) mesh.geometry = geometry;
    return () => {
      geometry.dispose();
      kept.splice(0).forEach((r) => r.tube?.geometry.dispose());
    };
  }, []);

  /** Moves the sway on; true while it has not settled. */
  const swing = (knot: Vec3, seconds: number): boolean => {
    const now = sway.current;
    const from = now.knot;
    now.knot = knot;
    const far = from ? distance(from, knot) : Infinity;
    // From elsewhere on the page: nothing to follow.
    if (far > 1.5) {
      now.off = [0, 0];
      now.speed = [0, 0];
      return false;
    }
    const step = Math.min(seconds, 1 / 30);
    [0, 2].forEach((c, k) => {
      // Going up, too, sets it swinging: each step is off one foot.
      const moved = from![c] - knot[c] - 0.35 * Math.sign(k - 0.5) * (from![1] - knot[1]);
      const off = MathUtils.clamp(now.off[k] + SWAY.lag * moved, -SWAY.most, SWAY.most);
      now.speed[k] += (-SWAY.spring * SWAY.spring * off - 2 * SWAY.damping * SWAY.spring * now.speed[k]) * step;
      now.off[k] = off + now.speed[k] * step;
    });
    const still = Math.hypot(...now.off) < 0.0008 && Math.hypot(...now.speed) < 0.01;
    if (still) {
      now.off = [0, 0];
      now.speed = [0, 0];
    }
    return !still;
  };

  useFrame(({ camera }, seconds) => {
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
    group.current!.updateWorldMatrix(true, false);
    stage.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(group.current!.matrixWorld);
    frustum.setFromProjectionMatrix(stage);
    const seen: Seen = (line, stray) => line.some((p) => frustum.intersectsSphere(ball.set(ball.center.set(...p), stray)));
    const belaying = stops.passed[0] === "last-belay";
    const drawn = leaderRope(journey, rigs, belaying, seen, belaying ? ropeTaken("last-belay", stops.progress["last-belay"] ?? 0) : 0);

    const swaying = lively && inside && !belaying && !!drawn[0]?.length && swing(tieInOf(journey), seconds);
    if (swaying) {
      const [line, { off }] = [drawn[0], sway.current];
      const low = Math.min(...line.map((p) => p[1]));
      drawn[0] = line.map(([x, y, z], i) => {
        // The ends are held, and what lies on the ground stays there; off
        // the wall it only swings out.
        const free = Math.sin((Math.PI * i) / (line.length - 1)) * (journey.ground === "ridge" ? Math.min(1, (y - low) / 0.15) : 1);
        return [x + off[0] * free, y, z + (journey.ground === "ridge" ? off[1] : Math.max(0, off[1])) * free];
      });
      invalidate();
    } else if (!drawn[0]?.length) sway.current.knot = null;

    // The pattern belongs to the rope, which is tied to the climber: as they
    // climb it is drawn past every piece.
    let from = 0;
    if (inside && journey.ground !== "ridge" && drawn[0]?.length > 1) {
      const [knot, next] = drawn[0];
      const hidden = fromHips(knot, next, journey.heading);
      from = -longOf([...hidden, knot]);
      drawn[0] = [...hidden, ...drawn[0]];
    }
    group.current!.children.forEach((child, i) => {
      const points = drawn[i];
      child.visible = !!points?.length;
      if (!points?.length) return;
      const uStart = from;
      from += longOf(points) + IN_RIG;
      const key = uStart.toFixed(4) + points.map((p) => p.map((v) => v.toFixed(4)).join()).join();
      const run = (runs.current[i] ??= { tube: null, key: "" });
      if (run.key === key) return;
      run.key = key;
      run.tube = sweepLiveTube(run.tube, points, { ...TUBE, uStart });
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
