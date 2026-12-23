"use client";

import { useMemo } from "react";
import {
  buildCamTerminalGeometry,
  buildCamTriggerGeometry,
  buildLobeGeometry,
  camDims,
  camPose,
  camSize,
  camThumbLoopPath,
  type CamSize,
} from "@/lib/gear/cam";
import { WEBBING, stitchedLoop } from "@/lib/gear/sling";
import { GEAR_COLORS, tubeGeometry } from "@/lib/gear/style";
import { buildTube } from "@/lib/gear/tube";
import { Part, Rod, SoftTube, bone, type GroupProps } from "./Part";

export interface CamProps extends GroupProps {
  size: CamSize | string;
  /** The one moving parameter: 0 fully open, camDims(size).thetaMax fully retracted. */
  lobeAngle?: number;
  /** Stem angle out from vertical, so the sling still hangs plumb (0 = stem straight down). */
  stemTilt?: number;
  slingColor?: string;
}

const X_UP = [1, 0, 0] as const;

/** Cam in its own frame (lib/gear/cam): axles on Z either side of the origin, stem down −Y. */
export function Cam({ size, lobeAngle = 0, stemTilt = 0, slingColor, ...group }: CamProps) {
  const s = typeof size === "string" ? camSize(size) : size;
  const d = camDims(s);
  const pose = camPose(s, lobeAngle);
  const half = d.headWidth / 2 + 0.0022;
  const thumbBottom = d.thumbY - d.thumbRadius * 1.12;
  const sling = useMemo(() => stitchedLoop(0.085, 0.0045, 0.0062, WEBBING.camSling.b, 0.014), []);
  return (
    <group {...group}>
      {pose.lobes.map((lobe, i) => (
        <Part
          key={i}
          {...bone(`lobe${i}`)}
          shape={`lobe|${s.id}`}
          build={() => buildLobeGeometry(s)}
          color={s.color}
          metal
          position={[...lobe.position]}
          rotation={[0, 0, lobe.rotation]}
          scale={[lobe.side, 1, 1]}
        />
      ))}
      {([-1, 1] as const).map((side) => (
        <group key={side} position={[(side * d.axleSpacing) / 2, 0, 0]}>
          <Rod from={[0, 0, -half]} to={[0, 0, half]} radius={d.axleRadius} color={GEAR_COLORS.steel} metal />
          <Rod from={[0, 0, half - 0.0012]} to={[0, 0, half]} radius={d.axleRadius * 1.5} color={GEAR_COLORS.sleeve} metal />
          <Rod from={[0, 0, -half]} to={[0, 0, -half + 0.0012]} radius={d.axleRadius * 1.5} color={GEAR_COLORS.sleeve} metal />
        </group>
      ))}
      <Part shape={`terminal|${s.id}`} build={() => buildCamTerminalGeometry(s)} color={GEAR_COLORS.sleeve} metal />
      <Rod from={[0, -d.axleRadius * 3, 0]} to={[0, d.thumbY + d.thumbRadius, 0]} radius={d.stemRadius} color={GEAR_COLORS.steel} metal />
      <Rod from={[0, d.thumbY + d.thumbRadius * 1.0, 0]} to={[0, d.thumbY + d.thumbRadius * 1.9, 0]} radius={d.stemRadius * 1.45} color={GEAR_COLORS.trigger} />
      <Part
        shape={`thumb|${s.id}`}
        build={() => tubeGeometry(buildTube(camThumbLoopPath(s), { section: { a: d.stemRadius, b: d.stemRadius }, radial: 12 }))}
        color={GEAR_COLORS.trigger}
        creases={false}
      />
      <Part shape={`trigger|${s.id}`} build={() => buildCamTriggerGeometry(s)} color={GEAR_COLORS.trigger} position={[0, pose.triggerY, 0]} {...bone("trigger")} />
      {pose.wires.map(([a, b], i) => (
        <group key={i} {...bone(`wire${i}`)}>
          <Rod from={a} to={b} radius={0.0006} color={GEAR_COLORS.steel} />
        </group>
      ))}
      <group position={[0, thumbBottom, 0]} rotation={[stemTilt, 0, 0]} {...bone("sling")}>
        <SoftTube points={sling} closed section={WEBBING.camSling} up={X_UP} color={slingColor ?? s.color} />
      </group>
    </group>
  );
}
