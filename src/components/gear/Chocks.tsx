"use client";

import { ConeGeometry, Quaternion, Vector3 } from "three";
import { HEX_CORD, buildHexGeometry, hexSize, type HexSize, type HexState } from "@/lib/gear/hex";
import { vLerp, vLen } from "@/lib/gear/math";
import { GEAR_COLORS } from "@/lib/gear/style";
import { TRICAM_TAPE, buildTricamCore, buildTricamRail, tricamDims, tricamPoints, tricamSize, type TricamSize, type TricamState } from "@/lib/gear/tricam";
import type { Vec3 } from "@/lib/gear/types";
import { Part, Posed, Rod, SoftTube } from "./Part";

/** Tricam without its tape. */
export function TricamHead({ size }: { size: TricamSize | string }) {
  const s = typeof size === "string" ? tricamSize(size) : size;
  const p = tricamPoints(s);
  const stinger = () => {
    // Point at the origin, base in the body.
    const l = vLen(p.stingerBase);
    const dir = new Vector3(...p.stingerBase).normalize();
    return new ConeGeometry(p.stingerRadius, l, 20)
      .translate(0, -l / 2, 0)
      .applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, -1, 0), dir));
  };
  return (
    <>
      <Part shape={`tricam|${s.id}|r`} build={() => buildTricamRail(s, 1)} color={GEAR_COLORS.alloy} metal />
      <Part shape={`tricam|${s.id}|l`} build={() => buildTricamRail(s, -1)} color={GEAR_COLORS.alloy} metal />
      <Part shape={`tricam|${s.id}|c`} build={() => buildTricamCore(s)} color={GEAR_COLORS.alloy} metal />
      <Part shape={`tricam|${s.id}|s`} build={stinger} color={GEAR_COLORS.alloy} metal />
      <Rod from={[p.pin[0], p.pin[1], -p.pinHalf]} to={[p.pin[0], p.pin[1], p.pinHalf]} radius={0.0019} color={GEAR_COLORS.steel} metal />
    </>
  );
}

/** Tricam as placed: head at `state`'s pose, tape already in the placement frame. */
export function Tricam({ size, state }: { size: TricamSize | string; state: TricamState }) {
  const s = typeof size === "string" ? tricamSize(size) : size;
  const d = tricamDims(s);
  const strap = { a: d.tape, b: TRICAM_TAPE.b, power: 5 }, eye = { a: d.tape * 0.96, b: TRICAM_TAPE.eyeB, power: 5 };
  return (
    <>
      <Posed pose={state}>
        <TricamHead size={s} />
      </Posed>
      <SoftTube points={state.tape.strap} section={strap} up={OUT} color={s.color} />
      <SoftTube points={state.tape.eye} section={eye} up={[1, 0, 0]} color={s.color} />
    </>
  );
}
const OUT: Vec3 = [0, 0, 1];

/** Hex without its sling. */
export function HexHead({ size }: { size: HexSize | string }) {
  const s = typeof size === "string" ? hexSize(size) : size;
  return <Part shape={`hex|${s.id}`} build={() => buildHexGeometry(s)} color={s.color} metal />;
}

/** Hex as placed, with its sling. */
export function Hex({ size, state }: { size: HexSize | string; state: HexState }) {
  const s = typeof size === "string" ? hexSize(size) : size;
  const mid = Math.floor(state.sling.length / 2);
  // Sewn part, just above the eye.
  const sewn = [vLerp(state.sling[mid - 20], state.sling[mid + 20], 0.5), vLerp(state.sling[mid - 11], state.sling[mid + 11], 0.5)];
  return (
    <>
      <Posed pose={state}>
        <HexHead size={s} />
      </Posed>
      <SoftTube points={state.sling} closed section={HEX_CORD} color={GEAR_COLORS.dyneema} />
      <SoftTube points={sewn} section={{ a: 0.0072, b: 0.0032, power: 4 }} up={OUT} color={s.color} />
    </>
  );
}
