"use client";

import { CylinderGeometry } from "three";
import {
  carabinerFramePath,
  carabinerPoints,
  carabinerSection,
  gateLength,
  gatePath,
  gateRotation,
  sleeveSpan,
  wireGatePath,
  type CarabinerKind,
  type GateKind,
} from "@/lib/gear/carabiner";
import { ANODISED, GEAR_COLORS, tubeGeometry } from "@/lib/gear/style";
import { buildTube } from "@/lib/gear/tube";
import { Part, Rod, bone, type GroupProps } from "./Part";

export interface CarabinerProps extends GroupProps {
  kind?: CarabinerKind;
  gate?: GateKind;
  /** Gate 0 closed, 1 fully open (swings inwards). */
  open?: number;
  /** Screwgate sleeve: 0 backed off, 1 screwed over the nose. */
  locked?: number;
  color?: string;
  gateColor?: string;
}

/** Carabiner in its own frame (lib/gear/carabiner): narrow end +Y, basket −Y, gate +X. */
export function Carabiner({
  kind = "offset-d",
  gate = kind === "hms" ? "screwgate" : "straight",
  open = 0,
  locked = 1,
  color = GEAR_COLORS.alloy,
  gateColor = color,
  ...group
}: CarabinerProps) {
  const { hinge, gateRadius, rodDepth } = carabinerPoints(kind);
  const sleeve = sleeveSpan(kind, locked);
  // A sleeve over the nose holds the gate shut.
  const angle = gateRotation(kind, gate === "screwgate" && locked > 0.35 ? 0 : open);
  return (
    <group {...group}>
      <Part
        shape={`biner|${kind}`}
        build={() => tubeGeometry(buildTube(carabinerFramePath(kind), { section: carabinerSection(kind), up: [0, 0, 1], radial: 14 }))}
        color={color}
        metal
        creases={false}
      />
      <Rod from={[hinge[0], hinge[1], -rodDepth * 1.12]} to={[hinge[0], hinge[1], rodDepth * 1.12]} radius={0.0017} color={GEAR_COLORS.steel} metal />
      <group position={[...hinge]} rotation={[0, 0, angle]} {...bone("gate")}>
        {gate === "wire" ? (
          <Part
            shape={`gate|${kind}|wire`}
            build={() => tubeGeometry(buildTube(wireGatePath(kind), { section: { a: 0.0012, b: 0.0012 }, radial: 8 }))}
            color={GEAR_COLORS.steel}
            metal
            creases={false}
          />
        ) : (
          <Part
            shape={`gate|${kind}|${gate}`}
            build={() => tubeGeometry(buildTube(gatePath(kind, gate), { section: { a: gateRadius, b: gateRadius }, up: [0, 0, 1], radial: 14 }))}
            color={gateColor}
            metal
          />
        )}
        {gate === "screwgate" && (
          <>
            {/* Shows only while the sleeve is backed off: not locked. */}
            <Rod
              from={[0, -(gateLength(kind) - 0.0085), 0]}
              to={[0, -(gateLength(kind) - 0.001), 0]}
              radius={gateRadius + 0.0005}
              color={ANODISED.red}
            />
            <Part
              shape="sleeve"
              {...bone("sleeve")}
              build={sleeveGeometry}
              position={[0, -(sleeve.from + sleeve.to) / 2, 0]}
              rotation={[0, sleeve.rotation, 0]}
              scale={[sleeve.radius, sleeve.to - sleeve.from, sleeve.radius]}
              color={GEAR_COLORS.gateLock}
              metal
            />
          </>
        )}
      </group>
    </group>
  );
}

/** Fluted screw sleeve, unit radius and height. */
function sleeveGeometry() {
  const g = new CylinderGeometry(1, 1, 1, 48, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    if (Math.hypot(x, z) < 0.5) continue;
    const k = 1 - 0.07 * (0.5 + 0.5 * Math.cos(Math.atan2(z, x) * 12));
    p.setX(i, x * k);
    p.setZ(i, z * k);
  }
  g.computeVertexNormals();
  return g;
}
