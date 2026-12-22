"use client";

import {
  buildIceScrewHangerGeometry,
  buildIceScrewHeadGeometry,
  buildIceScrewKnobGeometry,
  buildIceScrewThreadGeometry,
  buildIceScrewTubeGeometry,
  iceScrewPoints,
  iceScrewSize,
  type IceScrewSize,
} from "@/lib/gear/iceScrew";
import { GEAR_COLORS } from "@/lib/gear/style";
import { Part, Rod, type GroupProps } from "./Part";

export interface IceScrewProps extends GroupProps {
  size: IceScrewSize | string | number;
  /** Knob 0 folded flat, 1 standing out to crank. */
  crankOpen?: number;
}

/**
 * Ice screw in its own frame (lib/gear/iceScrew): tip −Z, hanger at z = 0
 * pointing down −Y. The whole screw turns as one, so drive it with the
 * position and quaternion that iceScrewPlacement gives.
 */
export function IceScrew({ size, crankOpen = 0, ...group }: IceScrewProps) {
  const s = typeof size === "object" ? size : iceScrewSize(size);
  const { knobPivot, knobFold } = iceScrewPoints(crankOpen);
  return (
    <group {...group}>
      <Part shape={`tube|${s.id}`} build={() => buildIceScrewTubeGeometry(s)} color={GEAR_COLORS.steel} metal />
      <Part shape={`thread|${s.id}`} build={() => buildIceScrewThreadGeometry(s)} color={GEAR_COLORS.steel} metal doubleSide />
      <Part shape="screw-head" build={buildIceScrewHeadGeometry} color={GEAR_COLORS.steel} metal />
      <Part shape="screw-hanger" build={buildIceScrewHangerGeometry} color={s.color} metal />
      <Rod
        from={[-0.006, knobPivot[1], knobPivot[2]]}
        to={[0.006, knobPivot[1], knobPivot[2]]}
        radius={0.002}
        color={GEAR_COLORS.steel}
      />
      <group position={[...knobPivot]} rotation={[knobFold, 0, 0]}>
        <Part shape="screw-knob" build={buildIceScrewKnobGeometry} color={GEAR_COLORS.crank} />
      </group>
    </group>
  );
}
