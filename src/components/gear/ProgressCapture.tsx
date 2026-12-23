"use client";

import { PULLEY, buildCam, buildPulleyPlate, buildSheave, type PulleyState } from "@/lib/gear/progressCapture";
import { ANODISED, GEAR_COLORS } from "@/lib/gear/style";
import { Carabiner } from "./Carabiner";
import { Part, Posed, Rod, SoftTube, bone } from "./Part";

const Z = PULLEY.gap / 2 + PULLEY.plate / 2;

/** The pulley alone, in its own frame. */
export function Pulley({ plate, sheave, cam, cutaway = false }: Pick<PulleyState, "plate" | "sheave" | "cam"> & { cutaway?: boolean }) {
  const [px, py] = PULLEY.camPivot;
  return (
    <>
      <Part shape="pulley|back" build={() => buildPulleyPlate(false)} color={GEAR_COLORS.trigger} metal position={[0, 0, -Z]} />
      <group rotation={[0, 0, plate]} {...bone("plate")} visible={!cutaway}>
        <Part shape="pulley|swing" build={() => buildPulleyPlate(true)} color={ANODISED.gold} metal position={[0, 0, Z]} />
      </group>
      <group rotation={[0, 0, sheave]} {...bone("sheave")}>
        <Part shape="pulley|sheave" build={buildSheave} color={GEAR_COLORS.stainless} metal doubleSide />
        {[0, 1, 2].map((i) => (
          // Marks on the rim, so that turning shows.
          <Rod key={i} from={[0.0148 * Math.cos(i * 2.1), 0.0148 * Math.sin(i * 2.1), 0.0052]} to={[0.0148 * Math.cos(i * 2.1), 0.0148 * Math.sin(i * 2.1), 0.0059]} radius={0.0011} color={GEAR_COLORS.trigger} />
        ))}
      </group>
      <Rod from={[0, 0, -Z - 0.0018]} to={[0, 0, Z + 0.0032]} radius={PULLEY.axle} color={GEAR_COLORS.alloy} metal />
      <group position={[px, py, 0]} rotation={[0, 0, cam]} {...bone("cam")}>
        <Part shape="pulley|cam" build={buildCam} color={GEAR_COLORS.steel} metal />
      </group>
      <Rod from={[px, py, -Z - 0.001]} to={[px, py, PULLEY.gap / 2 - 0.0006]} radius={0.003} color={GEAR_COLORS.alloy} metal />
      <Rod from={[PULLEY.catchPin[0], PULLEY.catchPin[1], -Z - 0.001]} to={[PULLEY.catchPin[0], PULLEY.catchPin[1], -PULLEY.gap / 2 + 0.003]} radius={0.0019} color={GEAR_COLORS.alloy} metal />
    </>
  );
}

/** Progress-capture pulley, its locker and the rope through it, in the bolt's placement frame. `cutaway` leaves off the swinging plate, to show the cam on the rope. */
export function ProgressCapture({ state, ropeRadius = 0.00475, cutaway = false }: { state: PulleyState; ropeRadius?: number; cutaway?: boolean }) {
  return (
    <>
      <Posed pose={state.carabiner}>
        <Carabiner kind="offset-d" gate="screwgate" open={state.gateOpen} locked={state.locked} />
      </Posed>
      <Posed pose={state.pulley}>
        <Pulley plate={state.plate} sheave={state.sheave} cam={state.cam} cutaway={cutaway} />
        <SoftTube points={state.rope} section={ropeRadius} color={GEAR_COLORS.rope} weave={GEAR_COLORS.ropeWeave} radial={12} slide={-state.run} />
      </Posed>
    </>
  );
}
