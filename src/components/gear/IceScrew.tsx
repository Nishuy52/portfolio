"use client";

import {
  ICE_SCREW,
  buildIceScrewCollarGeometry,
  buildIceScrewKnobGeometry,
  buildIceScrewLoopGeometry,
  buildIceScrewRimGeometry,
  buildIceScrewRingGeometry,
  buildIceScrewThreadGeometry,
  buildIceScrewTipGeometry,
  buildIceScrewTubeGeometry,
  crankWirePath,
  iceScrewPoints,
  iceScrewSize,
  type IceScrewSize,
} from "@/lib/gear/iceScrew";
import { GEAR_COLORS, tubeGeometry } from "@/lib/gear/style";
import { buildTube } from "@/lib/gear/tube";
import { Part, Rod, bone, type GroupProps } from "./Part";

export interface IceScrewProps extends GroupProps {
  size: IceScrewSize | string | number;
  /** Crank 0 folded round the clip loop, 1 swung out to be turned. */
  crankOpen?: number;
}

const WIRE = { a: ICE_SCREW.wireRadius, b: ICE_SCREW.wireRadius };

/**
 * Ice screw in its own frame (lib/gear/iceScrew): tip −Z, hanger plate at
 * z = 0 with its loop hanging down −Y. The whole screw turns as one, so drive
 * it with the position and quaternion that iceScrewPlacement gives.
 */
export function IceScrew({ size, crankOpen = 0, ...group }: IceScrewProps) {
  const s = typeof size === "object" ? size : iceScrewSize(size);
  const { pin, crankAngle } = iceScrewPoints(crankOpen);
  const pinHalf = ICE_SCREW.loopThick / 2 + 2 * ICE_SCREW.wireRadius + 0.0007;
  return (
    <group {...group}>
      <Part shape={`tube|${s.id}`} build={() => buildIceScrewTubeGeometry(s)} color={GEAR_COLORS.screwTube} metal />
      <Part shape={`tubethread|${s.id}`} build={() => buildIceScrewThreadGeometry(s, "tube")} color={GEAR_COLORS.screwTube} metal creases={false} />
      <Part shape={`tip|${s.id}`} build={() => buildIceScrewTipGeometry(s)} color={GEAR_COLORS.screwTip} metal />
      <Part shape={`tipthread|${s.id}`} build={() => buildIceScrewThreadGeometry(s, "tip")} color={GEAR_COLORS.screwTip} metal creases={false} />
      <Part shape="screw-collar" build={buildIceScrewCollarGeometry} color={GEAR_COLORS.screwTube} metal />
      <Part shape="screw-rim" build={buildIceScrewRimGeometry} color={GEAR_COLORS.screwTube} metal />
      <Part shape="screw-ring" build={buildIceScrewRingGeometry} color={s.color} metal />
      <Part shape="screw-loop" build={buildIceScrewLoopGeometry} color={s.color} metal />
      <group position={[...pin]} rotation={[crankAngle, 0, 0]} {...bone("crank")}>
        <Rod from={[-pinHalf, 0, 0]} to={[pinHalf, 0, 0]} radius={0.0012} color={GEAR_COLORS.steel} metal />
        {([1, -1] as const).map((side) => (
          <Part
            key={side}
            shape={`crankwire|${side}`}
            build={() => tubeGeometry(buildTube(crankWirePath(side), { section: WIRE, radial: 8 }))}
            color={GEAR_COLORS.steel}
            metal
            creases={false}
          />
        ))}
        <Part shape="screw-knob" build={buildIceScrewKnobGeometry} color={s.color} creases={false} />
      </group>
    </group>
  );
}
