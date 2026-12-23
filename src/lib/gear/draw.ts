/**
 * Quickdraws: how the two carabiners and the sling sit together.
 *
 * FRAME (metres). The origin is where the top carabiner bears on what it is
 * clipped to (inside face of its wide end); the draw hangs down −Y and both
 * carabiners lie in the XY plane, parallel to the rock, gates on +X.
 */

import { carabinerBar, carabinerPoints, carabinerSeat, gateToFrame } from "./carabiner";
import { DEG, clamp, lerp, quatAxisAngle } from "./math";
import { ALPINE_SLING, WEBBING, alpineSlingPath, alpineSpans, stitchedLoop, type AlpineSlingPose } from "./sling";
import type { Pose, Vec3 } from "./types";

/** Rope diameter the draws are sized against. */
export const ROPE_RADIUS = 0.00475;

const KIND = "offset-d" as const;
const FLIP = quatAxisAngle([1, 0, 0], 180 * DEG);

/** Centre of the rod at the narrow end, carabiner frame. */
export const narrowRod = (): Vec3 => carabinerBar(KIND, "narrow").centre;

/**
 * Wrap radius for flat webbing centred `x` along the narrow bar: clear of the
 * metal over its whole width, by half its thickness.
 */
export function narrowWrap(section: { a: number; b: number }, x = 0): number {
  const bar = carabinerBar(KIND, "narrow");
  return bar.half + bar.rise(x, section.a) + section.b + 0.0004;
}

export interface DrawLayout {
  top: Pose;
  bottom: Pose;
  /** Rods the sling runs round, draw frame. */
  upperRod: Vec3;
  lowerRod: Vec3;
  /** Sling centreline, draw frame. */
  sling: Vec3[];
  /** Centre of a rope sitting in the bottom carabiner's basket. */
  ropeSeat: Vec3;
  /** The bar under it, for RopeSim.thread. */
  ropeBar: typeof ROPE_BAR;
}

/**
 * The basket bar relative to the centre of a rope resting on it, and how the
 * leader's side passes in front of the carabiner and the sling above it.
 */
export const ROPE_BAR = { offset: [0, -(carabinerPoints(KIND).rodRadius + ROPE_RADIUS), 0] as Vec3, radius: carabinerPoints(KIND).rodRadius, front: 0.0158, frontLength: 0.24 };

function layout(span: number, sling: Vec3[], sway: Vec3 = [0, 0, 0]): DrawLayout {
  const rod = narrowRod();
  const bearing = carabinerSeat(KIND, "wide", 0);
  // Top carabiner is flipped about X: (x, y) → (x, −y).
  const top: Vec3 = [-bearing[0], bearing[1], 0];
  const upperRod: Vec3 = [top[0] + rod[0], top[1] - rod[1], 0];
  const lowerRod: Vec3 = [upperRod[0] + sway[0], upperRod[1] - span, sway[2]];
  const bottom: Vec3 = [lowerRod[0] - rod[0], lowerRod[1] - rod[1], lowerRod[2]];
  const seat = carabinerSeat(KIND, "wide", ROPE_RADIUS);
  return {
    top: { position: top, orientation: FLIP },
    bottom: { position: bottom, orientation: [0, 0, 0, 1] },
    upperRod,
    lowerRod,
    sling: sling.map((p) => [p[0] + upperRod[0], p[1] + upperRod[1], p[2]]),
    ropeSeat: [bottom[0] + seat[0], bottom[1] + seat[1], bottom[2]],
    ropeBar: ROPE_BAR,
  };
}

/** Sport draw. `span` is rod to rod; 0.105 gives a draw of about 27 cm overall with a 12 cm dogbone. */
export function sportDraw(span = 0.105): DrawLayout {
  const r = narrowWrap(WEBBING.dogbone);
  return layout(span, stitchedLoop(span, r, r, WEBBING.dogbone.b));
}

const alpineWrap = (x: number) => narrowWrap(WEBBING.alpine, x);
export const ALPINE_SPANS = alpineSpans(alpineWrap);
/** Room the freed loops need to hang clear above the lower carabiner. */
const LOOP_CLEAR = 0.012;

/**
 * Alpine draw at `extend` 0 (tripled, all strands clipped) to 1 (full 60 cm
 * sling). Anything above 0 has the two spare loops already out of the bottom
 * carabiner, so there is a step at 0: alpineExtension shows the unclipping
 * itself, using `pose`.
 */
export function alpineDraw(extend: number, pose: Partial<AlpineSlingPose> = {}): DrawLayout {
  const e = clamp(extend);
  const { tripled, extended } = ALPINE_SPANS;
  const span = pose.span ?? (e > 0 ? lerp(tripled + LOOP_CLEAR, extended, e) : tripled);
  return layout(span, alpineSlingPath({ span, hooked: pose.hooked ?? (e > 0 ? 0 : 1), sideways: pose.sideways ?? 0, wrap: alpineWrap }));
}

/** Nose of the bottom carabiner's gate, draw frame. */
export function drawGateTip(d: DrawLayout, open: number): Vec3 {
  const { hinge, nose } = carabinerPoints(KIND);
  const L = Math.hypot(nose[0] - hinge[0], nose[1] - hinge[1]);
  const p = gateToFrame(KIND, open, [0, -L, 0]);
  return [p[0] + d.bottom.position[0], p[1] + d.bottom.position[1], p[2] + d.bottom.position[2]];
}

export { ALPINE_SLING };
