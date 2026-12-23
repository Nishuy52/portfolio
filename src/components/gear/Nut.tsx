"use client";

import { buildNutHeadGeometry, nutPoints, nutSize, nutWirePaths, type NutSize } from "@/lib/gear/nut";
import { GEAR_COLORS, tubeGeometry } from "@/lib/gear/style";
import { buildTube } from "@/lib/gear/tube";
import { Part, Rod, type GroupProps } from "./Part";

export interface NutProps extends GroupProps {
  size: NutSize | string;
}

/** Wired nut in its own frame (lib/gear/nut): head at the origin, broad faces ±X, wire down −Y. */
export function Nut({ size, ...group }: NutProps) {
  const s = typeof size === "string" ? nutSize(size) : size;
  const p = nutPoints(s);
  const wire = (key: "strands" | "clipLoop") => () =>
    tubeGeometry(buildTube(nutWirePaths(s)[key], { section: { a: s.wireRadius, b: s.wireRadius }, radial: 10 }));
  return (
    <group {...group}>
      <Part shape={`nut|${s.id}`} build={() => buildNutHeadGeometry(s)} color={s.color} metal />
      <Part shape={`nutwire|${s.id}`} build={wire("strands")} color={GEAR_COLORS.steel} metal creases={false} />
      <Part shape={`nutloop|${s.id}`} build={wire("clipLoop")} color={GEAR_COLORS.steel} metal creases={false} />
      <Rod from={p.swageTop} to={p.swageBottom} radius={s.wireRadius * 2.25} color={GEAR_COLORS.sleeve} metal />
    </group>
  );
}
