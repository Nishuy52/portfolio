/**
 * The leader's headlamp on the way in, from a dot on the icon to the light on
 * the rock in front of them: one light, the pool that `drawHeadlamp` draws,
 * over whichever drawing is there. From afar it is as much larger than life
 * as the icon, and has a small bright core, so that it can be seen. Pure.
 */

import { CLIMBER_EYE, CLIMBER_HEIGHT, LEADER_AT_FOOT } from "./climberModel";
import { cross } from "./figureKit";
import { LEADER_POOL, headlampStrength } from "./headlamp";
import { type IconPose, iconAt } from "./icon";
import { type CameraPose, type Journey, STAGE_SCALE, iconScale } from "./journey";
import { type Vec3, normalize3, smoothstep } from "./math";
import { type Trail, keyOf } from "./trail";

export interface LeaderLight {
  /** 0..1. */
  strength: number;
  /** Of the leader's part of it: from inside, their lamp goes where the reader
   *  looks (`gazeLampAt`). */
  leader: number;
  /** Of the belayer's own light, which comes with them. */
  belayer: number;
  /** Where stage (0, 0, 0) is for this light, and world units per metre. */
  origin: Vec3;
  scale: number;
  /** Radius of the bright core, metres, and its opacity: it goes as the
   *  leader comes, whose head is in front of it. */
  core: number;
  coreAlpha: number;
  /** 0 a dot, 1 a soft light that runs into the pool. */
  coreSoft: number;
}

/** The core is never smaller than this on screen, px. */
const CORE_PX = 2.4;
/** Close by it is this large, metres. */
const CORE = 0.05;
/** The icon on foot carries its own lamp until it is this near the wall. */
const ARRIVING = 0.05;
const FEET: Vec3 = [LEADER_AT_FOOT[0], LEADER_AT_FOOT[1] - CLIMBER_EYE, LEADER_AT_FOOT[2]];
const OUT: LeaderLight = { strength: 0, leader: 1, belayer: 0, origin: [0, 0, 0], scale: STAGE_SCALE, core: CORE, coreAlpha: 0, coreSoft: 0 };

/** CSS pixels per world unit at the climber. */
export const pxPerUnit = (pose: CameraPose, height: number): number => height / (2 * pose.distance * Math.tan((pose.fov * Math.PI) / 360));

/** The camera's right, level. */
export function levelRight({ position, target }: CameraPose): Vec3 {
  return normalize3(cross(target.map((v, i) => v - position[i]) as Vec3, [0, 1, 0]));
}

/** `height` of the window in CSS px, `tod` the time of day. */
export function leaderLightAt(j: Readonly<Journey>, pose: CameraPose, trail: Trail, height: number, tod: number): LeaderLight {
  if (j.frame !== "approach" || j.ground !== "lower-wall") return OUT;
  const foot = keyOf("foot");
  const here = smoothstep(foot - ARRIVING, foot - ARRIVING * 0.3, j.trail);
  // For the reader until they have climbed out of it.
  const strength = here * headlampStrength(tod) * smoothstep(3, 1.9, j.eye[1]);
  if (strength <= 0) return OUT;
  if (!pose.wide) return { strength, leader: 0, belayer: 1, origin: pose.stage, scale: STAGE_SCALE, core: CORE, coreAlpha: 0, coreSoft: 0 };
  const times = iconScale(pose.distance / STAGE_SCALE);
  const scale = STAGE_SCALE * times;
  const icon = j.trail < foot ? iconAt(j, trail, levelRight(pose)) : null;
  const feet = icon?.feet ?? trail.at(foot);
  const aside = icon ? lampOn(icon, scale).map((v, i) => (v - (LEADER_POOL[i] - FEET[i]) * scale) * smoothstep(foot, foot - ARRIVING * 0.3, j.trail)) : [0, 0, 0];
  return {
    strength,
    leader: 1,
    belayer: pose.climber,
    origin: feet.map((v, i) => v - FEET[i] * scale + aside[i]) as Vec3,
    scale,
    core: Math.hypot(CORE_PX / (pxPerUnit(pose, height) * scale), CORE),
    coreAlpha: 1 - pose.climber,
    coreSoft: smoothstep(110, 35, pose.distance / STAGE_SCALE),
  };
}

/** The lamp on the reader's own helmet: world position, and the way it
 *  shines, which is the way they look. */
export interface GazeLamp {
  strength: number;
  at: Vec3;
  to: Vec3;
}
/** This far over the eyes, and tilted to light what they look at from this
 *  far away: the rock in front of them. Metres. */
const BROW = 0.1;
const MEETS = 0.6;

export function gazeLampAt(pose: CameraPose, tod: number): GazeLamp {
  const { position: [x, y, z], target, wide } = pose;
  const ahead = normalize3([target[0] - x, target[1] - y, target[2] - z]);
  return {
    strength: wide ? 0 : headlampStrength(tod),
    at: [x, y + BROW * STAGE_SCALE, z],
    to: normalize3([ahead[0] * MEETS, ahead[1] * MEETS - BROW, ahead[2] * MEETS]),
  };
}

/** The lamp of the icon, from its feet. */
function lampOn({ limbs, right }: IconPose, scale: number): Vec3 {
  const [x, y] = limbs[limbs.length - 1].from.map((v) => v * CLIMBER_HEIGHT * scale);
  return [right[0] * x, y, right[2] * x];
}
