"use client";

import type { ChockstoneState } from "@/lib/gear/chockstone";
import { BELAY_ROPE_RADIUS, type MunterState } from "@/lib/gear/munter";
import { carabinerBar } from "@/lib/gear/carabiner";
import { vSub } from "@/lib/gear/math";
import { CORDELETTE_RADIUS } from "@/lib/gear/sling";
import { GEAR_COLORS } from "@/lib/gear/style";
import type { Vec3 } from "@/lib/gear/types";
import { Carabiner } from "./Carabiner";
import { SoftTube, type GroupProps } from "./Part";

/** The cordelette of a chockstone anchor: strands round the stone and the figure-eight. */
export function ChockstoneCord({ state, color = GEAR_COLORS.cordelette, ...group }: GroupProps & { state: ChockstoneState; color?: string }) {
  const look = { section: CORDELETTE_RADIUS, color, weave: GEAR_COLORS.dyneema };
  return (
    <group {...group}>
      {state.strands.map((points, i) => (
        <SoftTube key={`s${i}`} points={points} {...look} />
      ))}
      {state.knot.map((points, i) => (
        <SoftTube key={`k${i}`} points={points} {...look} />
      ))}
    </group>
  );
}

const TOP = carabinerBar("hms", "narrow").centre;
/** Where an HMS sits when its narrow end hangs in something at `bar`. */
export const hmsAt = (bar: Vec3): Vec3 => vSub(bar, TOP);

/** HMS locker with the belay rope tied to it in a Munter hitch. */
export function MunterBelay({ state, color = GEAR_COLORS.rope, ...group }: GroupProps & { state: MunterState; color?: string }) {
  return (
    <group {...group}>
      <group position={[...state.carabiner]}>
        <Carabiner kind="hms" open={state.gateOpen} locked={state.locked} />
      </group>
      <SoftTube points={state.rope} section={BELAY_ROPE_RADIUS} color={color} weave={GEAR_COLORS.ropeWeave} radial={12} slide={state.takenIn} />
    </group>
  );
}
