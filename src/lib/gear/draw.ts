/**
 * Quickdraws: how the two carabiners and the sling sit together.
 *
 * FRAME (metres). The origin is where the top carabiner bears on what it is
 * clipped to (inside face of its wide end); the draw hangs down −Y and both
 * carabiners lie in the XY plane, parallel to the rock, gates on +X.
 */

import { carabinerFramePath, carabinerPoints, carabinerSeat, gateToFrame } from "./carabiner";
import { DEG, clamp, lerp, quatAxisAngle } from "./math";
import { ALPINE_SLING, WEBBING, alpineSlingPath, alpineSpans, stitchedLoop, type AlpineSlingPose } from "./sling";
import type { Pose, Vec3 } from "./types";

/** Rope diameter the draws are sized against. */
export const ROPE_RADIUS = 0.00475;

const KIND = "offset-d" as const;
const FLIP = quatAxisAngle([1, 0, 0], 180 * DEG);

/** Centre of the rod at the narrow end, carabiner frame. */
export function narrowRod(): Vec3 {
  return carabinerFramePath(KIND).reduce((m, q) => (q[1] > m[1] ? q : m));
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
}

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
  };
}

const rodWrap = (halfThickness: number) => carabinerPoints(KIND).rodRadius + halfThickness;

/** Sport draw. `span` is rod to rod; 0.105 gives a draw of about 27 cm overall with a 12 cm dogbone. */
export function sportDraw(span = 0.105): DrawLayout {
  const r = rodWrap(WEBBING.dogbone.b);
  return layout(span, stitchedLoop(span, r, r, WEBBING.dogbone.b));
}

const alpineRadius = rodWrap(WEBBING.dyneema.b);
export const ALPINE_SPANS = alpineSpans(alpineRadius);

/**
 * Alpine draw at `extend` 0 (tripled) to 1 (full 60 cm sling), with the spare
 * loops already dropped from the bottom carabiner whenever extend > 0. Use
 * `pose` to override the loops for the unclipping itself.
 */
export function alpineDraw(extend: number, pose: Partial<AlpineSlingPose> = {}): DrawLayout {
  const e = clamp(extend);
  const span = pose.span ?? lerp(ALPINE_SPANS.tripled, ALPINE_SPANS.extended, e);
  return layout(
    span,
    alpineSlingPath({
      span,
      hooked: pose.hooked ?? clamp(1 - e / 0.06),
      sideways: pose.sideways ?? 0,
      radius: alpineRadius,
    }),
  );
}

/** Nose of the bottom carabiner's gate, draw frame. */
export function drawGateTip(d: DrawLayout, open: number): Vec3 {
  const { hinge, nose } = carabinerPoints(KIND);
  const L = Math.hypot(nose[0] - hinge[0], nose[1] - hinge[1]);
  const p = gateToFrame(KIND, open, [0, -L, 0]);
  return [p[0] + d.bottom.position[0], p[1] + d.bottom.position[1], p[2] + d.bottom.position[2]];
}

export { ALPINE_SLING };
