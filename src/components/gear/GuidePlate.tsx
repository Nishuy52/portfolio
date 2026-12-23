"use client";

import { PLATE, buildPlateBody, buildPlateEye, cablePath } from "@/lib/gear/guidePlate";
import { GEAR_COLORS } from "@/lib/gear/style";
import { catmullRom } from "@/lib/gear/tube";
import { Part, SoftTube } from "./Part";

const CABLE = catmullRom(cablePath, 24);

/** A belay plate with two slots, the large hole it hangs by in guide mode, and its keeper cable. */
export function GuidePlate() {
  return (
    <>
      <Part shape="guide-plate|body" build={buildPlateBody} color={GEAR_COLORS.trigger} metal />
      <Part shape="guide-plate|eye" build={buildPlateEye} color={GEAR_COLORS.trigger} metal />
      <SoftTube points={CABLE} section={PLATE.cable} color={GEAR_COLORS.steel} metal radial={8} />
    </>
  );
}
