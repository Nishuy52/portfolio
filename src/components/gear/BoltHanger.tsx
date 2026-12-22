"use client";

import { buildBoltHeadGeometries, buildHangerGeometry } from "@/lib/gear/bolt";
import { GEAR_COLORS } from "@/lib/gear/style";
import { Part, type GroupProps } from "./Part";

/** Bolt and hanger in the placement frame (lib/gear/bolt): rock at z = 0. */
export function BoltHanger({ color = GEAR_COLORS.stainless, ...group }: GroupProps & { color?: string }) {
  return (
    <group {...group}>
      <Part shape="hanger" build={buildHangerGeometry} color={color} metal />
      <Part shape="bolt-washer" build={() => buildBoltHeadGeometries().washer} color={GEAR_COLORS.steel} metal />
      <Part shape="bolt-nut" build={() => buildBoltHeadGeometries().nut} color={GEAR_COLORS.steel} metal />
      <Part shape="bolt-stud" build={() => buildBoltHeadGeometries().stud} color={GEAR_COLORS.sleeve} metal />
    </group>
  );
}
