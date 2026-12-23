/**
 * How a stop is described while it is worked out: rigid items, soft strands,
 * the hands and the ends of the rope, as a pure function of progress. The
 * bake (pack.ts) samples it; the page only ever plays back the samples.
 *
 * Everything is in stage metres.
 */

import { quatMul, quatRotate, vAdd } from "@/lib/gear/math";
import type { CarabinerKind, GateKind } from "@/lib/gear/carabiner";
import type { Grips, Pose, Quat, Vec3 } from "@/lib/gear/types";
import type { StopId } from "./contract";

/** A rigid thing. Those that move in themselves name what moves: see articulate.ts. */
export type ItemSpec =
  | { kind: "nut" | "hex" | "tricam" | "ice-screw"; size: string }
  /** `stem`: angle of the stem out from straight down, so that its sling hangs plumb. */
  | { kind: "cam"; size: string; stem: number }
  | { kind: "carabiner"; biner: CarabinerKind; gate: GateKind; color?: string; gateColor?: string }
  /** `extend` 0 tripled, 1 the full sling. */
  | { kind: "sport-draw" }
  | { kind: "alpine-draw"; extend: number }
  | { kind: "pulley" | "hanger" | "guide-plate" }
  /** A row of stitching. */
  | { kind: "stitch"; length: number };

/** What a strand is made of: section and colour are the renderer's. */
export type StrandLook = "rope" | "cord" | "dyneema" | "alpine" | "dogbone" | "keeper" | "hex-cord" | "hex-tack" | "tricam-strap" | "tricam-eye";
export interface StrandSpec {
  look: StrandLook;
  closed?: boolean;
  /** Size id, where the section or colour goes by it. */
  size?: string;
}

export interface ItemState {
  pose: Pose;
  /** In the order articulate.ts gives for its kind. */
  params?: readonly number[];
}
export interface StrandState {
  points: readonly Vec3[];
  /** Way its width lies, where it is flat. */
  across?: readonly Vec3[];
  /** Metres it has run along its own shape. */
  slide?: number;
}

/** One moment. What is null or missing is not drawn. */
export interface Moment {
  items: Record<string, ItemState | null>;
  strands: Record<string, StrandState | null>;
  grips: Grips;
  ropeIn: Vec3 | null;
  ropeOut: Vec3 | null;
}

export interface Stop {
  id: StopId;
  /** Near everything in it: what is stored is measured from here. */
  origin: Vec3;
  items: Record<string, ItemSpec>;
  strands: Record<string, StrandSpec>;
  /** Drawn at progress 0 as well: it was there before the climber. */
  already?: readonly string[];
  at(progress: number): Moment;
}

/** A frame standing in the stage. */
export interface Frame {
  pose: Pose;
  point(p: Vec3): Vec3;
  turn(v: Vec3): Vec3;
  place(p: Pose): Pose;
  grips(g: Grips): Grips;
}

export function frameAt(position: Vec3, orientation: Quat): Frame {
  const point = (p: Vec3) => vAdd(position, quatRotate(orientation, p));
  const place = (p: Pose): Pose => ({ position: point(p.position), orientation: quatMul(orientation, p.orientation) });
  return {
    pose: { position, orientation },
    point,
    turn: (v) => quatRotate(orientation, v),
    place,
    grips: ({ left, right }) => ({ ...(left && { left: { ...left, ...place(left) } }), ...(right && { right: { ...right, ...place(right) } }) }),
  };
}
