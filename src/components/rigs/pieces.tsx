"use client";

import { AlpineDraw, BoltHanger, Cam, Carabiner, GuidePlate, HexHead, IceScrew, Nut, Pulley, Rod, SportDraw, TricamHead } from "@/components/gear";
import { GEAR_COLORS } from "@/lib/gear/style";
import { AT_REST } from "@/lib/rigs/articulate";
import type { ItemSpec } from "@/lib/rigs/model";

/** An item as its own component draws it, at rest. */
export function PieceAtRest({ spec }: { spec: ItemSpec }) {
  const [a, b, c] = AT_REST[spec.kind];
  switch (spec.kind) {
    case "nut":
      return <Nut size={spec.size} />;
    case "cam":
      return <Cam size={spec.size} lobeAngle={a} stemTilt={spec.stem} />;
    case "hex":
      return <HexHead size={spec.size} />;
    case "tricam":
      return <TricamHead size={spec.size} />;
    case "ice-screw":
      return <IceScrew size={spec.size} crankOpen={a} />;
    case "carabiner":
      return <Carabiner kind={spec.biner} gate={spec.gate} open={a} locked={b} color={spec.color} gateColor={spec.gateColor} />;
    case "sport-draw":
      return <SportDraw topOpen={a} bottomOpen={b} />;
    case "alpine-draw":
      return <AlpineDraw extend={spec.extend} topOpen={a} bottomOpen={b} />;
    case "pulley":
      return <Pulley plate={a} sheave={b} cam={c} />;
    case "guide-plate":
      return <GuidePlate />;
    case "hanger":
      return <BoltHanger />;
    case "stitch":
      return <Rod from={[0, 0, 0]} to={[0, spec.length, 0]} radius={0.0004} color={GEAR_COLORS.dogbone} />;
  }
}
