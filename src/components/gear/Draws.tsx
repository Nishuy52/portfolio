"use client";

import { useMemo } from "react";
import { alpineDraw, sportDraw, type DrawLayout } from "@/lib/gear/draw";
import { WEBBING } from "@/lib/gear/sling";
import { ANODISED, GEAR_COLORS } from "@/lib/gear/style";
import type { Vec3 } from "@/lib/gear/types";
import { Carabiner } from "./Carabiner";
import { Posed, SoftTube, bone, type GroupProps } from "./Part";

const ACROSS: Vec3 = [1, 0, 0];

interface GateProps {
  /** Gate openings, 0..1. */
  topOpen?: number;
  bottomOpen?: number;
}

/** Sport quickdraw, draw frame (lib/gear/draw): straight gate above, bent gate on the rope end. */
export function SportDraw({ topOpen, bottomOpen, color = GEAR_COLORS.dogbone, ...group }: GroupProps & GateProps & { color?: string }) {
  const d = useMemo(() => sportDraw(), []);
  const keeper = useMemo(() => d.sling.filter((p) => p[1] < d.lowerRod[1] + 0.012), [d]);
  return (
    <group {...group}>
      <Posed pose={d.top} {...bone("top")}>
        <Carabiner gate="straight" open={topOpen} />
      </Posed>
      <Posed pose={d.bottom} {...bone("bottom")}>
        <Carabiner gate="bent" open={bottomOpen} color={ANODISED.blue} gateColor={GEAR_COLORS.alloy} />
      </Posed>
      <SoftTube points={d.sling} closed section={WEBBING.dogbone} up={ACROSS} color={color} />
      {/* Rubber keeper that stops the rope-end carabiner turning. */}
      <SoftTube points={keeper} section={KEEPER} up={ACROSS} color={GEAR_COLORS.keeper} />
    </group>
  );
}
const KEEPER = { a: WEBBING.dogbone.a * 0.72, b: WEBBING.dogbone.b * 1.5, power: 5 };

/**
 * Alpine draw, draw frame. `extend` 0 is tripled, 1 the full 60 cm sling;
 * pass `layout` (from alpineExtension) to show the extension itself.
 */
export function AlpineDraw({
  extend = 0,
  layout,
  topOpen,
  bottomOpen,
  color = GEAR_COLORS.dyneema,
  ...group
}: GroupProps & GateProps & { extend?: number; layout?: DrawLayout; color?: string }) {
  const own = useMemo(() => alpineDraw(extend), [extend]);
  const d = layout ?? own;
  return (
    <group {...group}>
      <Posed pose={d.top} {...bone("top")}>
        <Carabiner gate="wire" open={topOpen} color={ANODISED.gold} />
      </Posed>
      <Posed pose={d.bottom} {...bone("bottom")}>
        <Carabiner gate="wire" open={bottomOpen} color={ANODISED.gold} />
      </Posed>
      <SoftTube points={d.sling} closed section={WEBBING.alpine} up={ACROSS} color={color} />
    </group>
  );
}
