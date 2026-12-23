/**
 * The climber on the wide mountain: a tiny ink figure, drawn as a dozen
 * tapered pen strokes in the plane facing the camera. Built to read at
 * 25–40 px: a big helmet and pack, clear gaps between the limbs. Pure; the
 * pose is a function of the distance covered, so scrolling back walks the
 * same steps in reverse.
 */

import { CLIMBER_EYE, CLIMBER_HEIGHT, jointsOf } from "./climberModel";
import { add } from "./figureKit";
import { type Vec3, lerp, lerp3 } from "./math";

/** Coordinates are in body heights: (0, 0) between the feet, 1 = top of the
 *  helmet, +x = the way the figure faces. */
export interface Limb {
  from: [number, number];
  to: [number, number];
  /** Stroke radius at each end. */
  radius: [number, number];
  /** Drawn in the headlamp colour. */
  lamp?: boolean;
}

export const FIGURE_LIMBS = 13;

type P = [number, number];

/** Knee or elbow between two joints, bent by `bend` to one side. */
function joint(a: P, b: P, bend: number): P {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const l = Math.hypot(dx, dy) || 1;
  return [(a[0] + b[0]) / 2 - (dy / l) * bend, (a[1] + b[1]) / 2 + (dx / l) * bend];
}

/** Side view, walking; `phase` in strides. On snow with one axe, in the
 *  leading hand; on the ridge it is on the pack with the other. */
export function walkPose(phase: number, axe = true): Limb[] {
  const s = Math.sin(phase * Math.PI * 2);
  const c = Math.cos(phase * Math.PI * 2);
  const bob = 0.018 * Math.abs(c);
  const hip: P = [0, 0.46 + bob];
  const neck: P = [0.09, 0.76 + bob];
  const head: P = [0.13, 0.885 + bob];
  const foot = (q: number, lift: number): P => [0.19 * q, Math.max(0, 0.11 * lift)];
  const f1 = foot(s, c);
  const f2 = foot(-s, -c);
  const k1 = joint(hip, f1, 0.05 + 0.06 * Math.max(0, c));
  const k2 = joint(hip, f2, 0.05 + 0.06 * Math.max(0, -c));
  const hand: P = [0.25 + 0.05 * s, 0.5 + bob];
  const hand2: P = [0.04 - 0.13 * s, 0.48 + bob];
  const axeFoot: P = [hand[0] + 0.05 + 0.06 * s, 0.02 + 0.05 * Math.max(0, c)];
  return [
    { from: [neck[0] - 0.13, neck[1] + 0.02], to: [hip[0] - 0.13, hip[1] + 0.08], radius: [0.085, 0.075] },
    { from: neck, to: hip, radius: [0.062, 0.055] },
    { from: hip, to: k2, radius: [0.045, 0.036] },
    { from: k2, to: f2, radius: [0.034, 0.028] },
    { from: f2, to: [f2[0] + 0.07, f2[1]], radius: [0.028, 0.024] },
    { from: hip, to: k1, radius: [0.05, 0.04] },
    { from: k1, to: f1, radius: [0.038, 0.03] },
    { from: f1, to: [f1[0] + 0.075, f1[1]], radius: [0.03, 0.025] },
    { from: neck, to: hand2, radius: [0.034, 0.024] },
    { from: neck, to: hand, radius: [0.036, 0.025] },
    axe ? { from: [hand[0] - 0.05, hand[1] + 0.05], to: axeFoot, radius: [0.016, 0.012] } : { from: hand, to: hand, radius: [0.012, 0.012] },
    { from: head, to: [head[0] + 0.012, head[1] + 0.02], radius: [0.082, 0.082] },
    { from: [head[0] + 0.085, head[1] + 0.015], to: [head[0] + 0.1, head[1] + 0.01], radius: [0.04, 0.034], lamp: true },
  ];
}

/** Seen from behind, on the wall: one hand and the opposite foot high, then
 *  the other pair. Hips stay close to the line, a pack on the back. */
export function climbPose(phase: number): Limb[] {
  const s = Math.sin(phase * Math.PI * 2);
  const up = (k: number) => 0.5 + 0.5 * k * s;
  const hip: P = [0.035 * s, 0.43 + 0.02 * Math.abs(s)];
  const neck: P = [0.02 * s, 0.74];
  const head: P = [0.045 * s, 0.86];
  const handL: P = [-0.13, lerp(0.8, 1.12, up(1))];
  const handR: P = [0.15, lerp(0.8, 1.14, up(-1))];
  const footL: P = [-0.12, lerp(-0.03, 0.2, up(-1))];
  const footR: P = [0.13, lerp(-0.03, 0.2, up(1))];
  const shoulderL: P = [neck[0] - 0.07, neck[1] - 0.02];
  const shoulderR: P = [neck[0] + 0.07, neck[1] - 0.02];
  const eL = joint(shoulderL, handL, 0.085 - 0.05 * up(1));
  const eR = joint(shoulderR, handR, -0.085 + 0.05 * up(-1));
  const kL = joint(hip, footL, -0.035 - 0.1 * up(-1));
  const kR = joint(hip, footR, 0.035 + 0.1 * up(1));
  return [
    { from: hip, to: kL, radius: [0.05, 0.038] },
    { from: kL, to: footL, radius: [0.036, 0.026] },
    { from: footL, to: [footL[0] - 0.03, footL[1] - 0.012], radius: [0.028, 0.022] },
    { from: hip, to: kR, radius: [0.05, 0.038] },
    { from: kR, to: footR, radius: [0.036, 0.026] },
    { from: footR, to: [footR[0] + 0.03, footR[1] - 0.012], radius: [0.028, 0.022] },
    { from: shoulderL, to: eL, radius: [0.035, 0.028] },
    { from: eL, to: handL, radius: [0.027, 0.022] },
    { from: shoulderR, to: eR, radius: [0.035, 0.028] },
    { from: eR, to: handR, radius: [0.027, 0.022] },
    { from: [neck[0], neck[1] - 0.02], to: hip, radius: [0.08, 0.06] },
    { from: [neck[0], neck[1] - 0.04], to: [lerp(neck[0], hip[0], 0.6), lerp(neck[1], hip[1], 0.62)], radius: [0.1, 0.085] },
    { from: head, to: [head[0], head[1] + 0.02], radius: [0.066, 0.068] },
  ];
}

/** Seen from behind, standing: a hand and a foot on the rock, or at the
 *  anchor. The outline of the full drawing: its joints, seen flat. */
export function standPose(belay: boolean): Limb[] {
  const flat = ([x, y]: Vec3): P => [x / CLIMBER_HEIGHT, (y + CLIMBER_EYE) / CLIMBER_HEIGHT];
  const { arms, legs } = jointsOf(belay ? "belay" : "reach");
  const y = (metres: number) => flat([0, metres, 0])[1];
  const hip = y(-0.72);
  const arm = ([shoulder, elbow, wrist, tips]: readonly Vec3[]): Limb[] => [
    { from: flat(shoulder), to: flat(elbow), radius: [0.042, 0.034] },
    { from: flat(elbow), to: flat(lerp3(wrist, tips, 0.6)), radius: [0.032, 0.026] },
  ];
  const leg = ([thigh, knee, ankle]: readonly Vec3[]): Limb[] => {
    const foot = flat(add(ankle, [0, -0.05, 0]));
    return [
      { from: flat(thigh), to: flat(knee), radius: [0.05, 0.04] },
      { from: flat(knee), to: foot, radius: [0.038, 0.031] },
      { from: foot, to: [foot[0], foot[1] - 0.01], radius: [0.03, 0.028] },
    ];
  };
  return [
    ...leg(legs[1]),
    ...leg(legs[0]),
    ...arm(arms[1]),
    ...arm(arms[0]),
    { from: [0, y(-0.3)], to: [0, hip], radius: [0.095, 0.098] },
    { from: [0, y(-0.24)], to: [0, y(-0.51)], radius: [0.088, 0.085] },
    { from: [0, y(0.02)], to: [0, y(0.04)], radius: [0.076, 0.076] },
  ];
}

/** From one pose to another, limb by limb. */
export function mixPose(a: readonly Limb[], b: readonly Limb[], t: number): readonly Limb[] {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const mix = (p: P, q: P): P => [lerp(p[0], q[0], t), lerp(p[1], q[1], t)];
  return a.map((l, i) => ({ from: mix(l.from, b[i].from), to: mix(l.to, b[i].to), radius: mix(l.radius, b[i].radius), lamp: l.lamp && t < 0.5 }));
}
