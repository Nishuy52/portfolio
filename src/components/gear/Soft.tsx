"use client";

import { useMemo } from "react";
import { vAdd } from "@/lib/gear/math";
import { CORDELETTE_RADIUS, WEBBING, coilPath, gatheredLoop, sewnOverlap } from "@/lib/gear/sling";
import { GEAR_COLORS } from "@/lib/gear/style";
import type { Vec3 } from "@/lib/gear/types";
import { Rod, SoftTube, type GroupProps } from "./Part";

const OUT: Vec3 = [0, 0, 1];

/** Sewn sling along any closed centreline from lib/gear/sling. `across` is the way its width lies. */
export function Sling({ points, across = OUT, color = GEAR_COLORS.dyneema, ...group }: GroupProps & { points: readonly Vec3[]; across?: Vec3 | readonly Vec3[]; color?: string }) {
  // The sewn overlap: a short doubled length on one side.
  const n = points.length;
  const [tack, tackAcross] = useMemo(() => {
    const at = Array.from({ length: 4 }, (_, i) => (Math.floor(n * 0.42) + i) % n);
    const ups = typeof across[0] === "number" ? (across as Vec3) : at.map((i) => (across as readonly Vec3[])[i]);
    return [at.map((i) => points[i]), ups];
  }, [points, across, n]);
  return (
    <group {...group}>
      <SoftTube points={points} closed section={WEBBING.dyneema} up={across} color={color} />
      <SoftTube points={tack} section={TACK} up={tackAcross} color={GEAR_COLORS.dogbone} />
    </group>
  );
}
const TACK = { a: WEBBING.dyneema.a * 1.02, b: WEBBING.dyneema.b * 2, power: 5 };

/** The same sling with its sewn overlap drawn as stitching, `sewn` metres along it from its first point. */
export function StitchedSling({ points, across, sewn, color = GEAR_COLORS.dyneema, ...group }: GroupProps & { points: readonly Vec3[]; across: readonly Vec3[]; sewn: number; color?: string }) {
  const { ply, across: up, rows } = useMemo(() => sewnOverlap(points, across, sewn), [points, across, sewn]);
  return (
    <group {...group}>
      <SoftTube points={points} closed section={WEBBING.dyneema} up={across} color={color} />
      <SoftTube points={ply} section={WEBBING.dyneema} up={up} color={color} />
      {rows.map(([from, to], i) => (
        <Rod key={i} from={from} to={to} radius={0.0004} color={GEAR_COLORS.dogbone} />
      ))}
    </group>
  );
}

/**
 * Cordelette round several pins and gathered to a master point. `cord` is the
 * untied length; `bend` is what the joining knot uses.
 */
export function Cordelette({
  pins,
  pull,
  cord = 6,
  bend = 0.3,
  color = GEAR_COLORS.cordelette,
  ...group
}: GroupProps & { pins: readonly Vec3[]; pull?: Vec3; cord?: number; bend?: number; color?: string }) {
  const { points, knot, join } = useMemo(() => {
    const loop = gatheredLoop(cord - bend, pins, pull);
    const g = loop.gather;
    // Joining knot part-way down the first arm, out of the way of the pieces and the master point.
    const a = loop.points[4], b = loop.points[6];
    return {
      points: loop.points,
      knot: coilPath(vAdd(g, [0, 0.016, 0]), vAdd(g, [0, -0.016, 0]), 0.0125, 2.5),
      join: coilPath(a, vAdd(a, [(b[0] - a[0]) * 0.35, (b[1] - a[1]) * 0.35, (b[2] - a[2]) * 0.35]), CORDELETTE_RADIUS * 1.5, 6),
    };
  }, [pins, pull, cord, bend]);
  return (
    <group {...group}>
      <SoftTube points={points} closed section={CORDELETTE_RADIUS} color={color} weave={GEAR_COLORS.dyneema} />
      <SoftTube points={knot} section={CORDELETTE_RADIUS} color={color} weave={GEAR_COLORS.dyneema} />
      <SoftTube points={join} section={CORDELETTE_RADIUS} color={color} weave={GEAR_COLORS.dyneema} />
    </group>
  );
}
