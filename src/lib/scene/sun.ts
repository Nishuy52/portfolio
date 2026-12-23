/**
 * The sun over the climb (SPEC §3, §16): where it stands at each time of
 * day, and when each piece of ground first sees it. One direction drives the
 * disc in the sky, the lit faces, the cast shadows and the hatching.
 *
 * Each view looks a different way, so each has its own sunrise bearing:
 * straight out over the valley in first person, over the ranges beside the
 * peak in the wide view. From there the sun goes up and over to the front.
 */

import { type Vec3, clamp01, lerp, normalize3, smoothstep } from "./math";
import { createTrack } from "./track";

const DEG = Math.PI / 180;

/** Where it rises in first person: degrees left of the way the climb faces.
 *  A little out from the wall, so its light rakes across the rock. */
export const VALLEY_SUNRISE = 98;

/** It comes up this much to the right of that, over the low col. */
const SWING = 4;

/** In the wide view the disc stands beside the peak, where strictly it would
 *  light only the far side. There the light comes from further round on the
 *  same side, so the faces we look at show the dawn: a drawing's licence. */
export const WIDE_LIGHT = 118;

/** Moonlight before dawn, and the sun at the end of the page. */
const MOON: Vec3 = normalize3([-0.6, 0.55, 0.45]);
const NOON: Vec3 = normalize3([0.6, 0.66, 0.42]);

/** The disc is above the horizon from here on. */
export const SUNRISE_TOD = 0.42;
const OVER_TOP = 0.62;
/** Degrees over the horizon until the sun starts on its way over. */
const elevation = createTrack([
  [0.12, -7.5],
  [0.4, -1.6],
  [SUNRISE_TOD, 0],
  [0.44, 2.8],
  [0.52, 5],
  [0.6, 9],
  [OVER_TOP, 10.5],
]);

export interface Sun {
  /** Unit vector towards the light. */
  direction: Vec3;
  /** Unit vector towards the disc. */
  disc: Vec3;
  /** The disc's height over the horizon, radians (negative before it is up). */
  elevation: number;
  /** 0..1: how clearly the disc is drawn; it pales into the day. */
  discStrength: number;
  /** Its radius, radians: larger than life. */
  discSize: number;
  /** Unit vector towards the moon, and 0..1 how clearly it is drawn: it hangs
   *  over the valley until the dusk takes it. */
  moon: Vec3;
  moonStrength: number;
}

function towards(bearing: number, up: number): Vec3 {
  const [b, e] = [bearing * DEG, up * DEG];
  return [-Math.sin(b) * Math.cos(e), Math.sin(e), -Math.cos(b) * Math.cos(e)];
}

/** Where the moon is seen from the wall, beside the first card. */
const MOON_AT = towards(91, 7.8);

function slerp(a: Vec3, b: Vec3, t: number): Vec3 {
  const angle = Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  const s = Math.sin(angle);
  if (s < 1e-6) return b;
  return [0, 1, 2].map((i) => (a[i] * Math.sin((1 - t) * angle) + b[i] * Math.sin(t * angle)) / s) as Vec3;
}

/** The sun at time of day `tod`, rising `bearing` degrees left of -z and
 *  standing at `dayBearing` by day; `wide` for the view
 *  of the whole mountain. */
export function sunAt(tod: number, bearing: number, dayBearing: number, wide = false): Sun {
  const up = elevation(tod);
  const over = clamp01((tod - OVER_TOP) / (1 - OVER_TOP));
  const from = (b: number) => (over > 0 ? slerp(towards(b, elevation(OVER_TOP)), NOON, over ** 1.1) : towards(b, up));
  // The light climbs over to the front; the disc stays where it can be seen.
  const rising = bearing - (wide ? 0 : SWING * smoothstep(0.58, 0.48, tod));
  const disc = towards(lerp(rising, dayBearing, smoothstep(0.56, 0.9, tod)), up);
  const lit = from(wide ? WIDE_LIGHT : bearing);
  // Before dawn the moon lights the snow; the coming light takes over.
  const dawn = smoothstep(0.1, 0.24, tod);
  return {
    disc,
    direction: dawn >= 1 ? lit : normalize3([0, 1, 2].map((i) => lerp(MOON[i], lit[i], dawn)) as Vec3),
    elevation: Math.asin(disc[1]),
    discStrength: smoothstep(-2.6, -1.2, up),
    discSize: wide ? 0.027 : 0.04,
    moon: MOON_AT,
    moonStrength: wide ? 0 : smoothstep(0.32, 0.22, tod),
  };
}

/** Sunrise bearing for the wide view: in the open margin left of the cards,
 *  so the disc is never behind one. Where the cards fill the width it comes
 *  up left of the peak and shows between them. `across`: tan of half the
 *  width of view; `shift`: lens shift. */
export function wideSunrise(width: number, across: number, shift: number): number {
  const margin = Math.max(64, ((width - 1152) / 2 + 24) / 2);
  const x = width < 900 ? -0.5 : (2 * margin) / width - 1;
  return Math.atan((shift - x) * across) / DEG - 1;
}

/** Bearing of the sun by day, the same for every view: it then stands left of
 *  the mountain at the end of the page, 28% across the frame. `turned`: how
 *  far right of -z that view looks, degrees. */
export function daySun(width: number, across: number, shift: number, turned: number): number {
  const x = width < 900 ? -0.6 : -0.44;
  return Math.atan((shift - x) * across) / DEG + turned;
}

/**
 * How high the sun has to stand (radians) before the ground at (x, z) sees
 * it, coming from `bearing`: the steepest line of sight to the ground on
 * that side. High ground looks out over the ranges and low ground lies in
 * their shadow (`base`, less `dip` per unit of height), so the light reaches
 * the summits first and comes down.
 */
export function firstLightAt(
  heightAt: (x: number, z: number) => number,
  x: number,
  z: number,
  bearing: number,
  { reach, steps, base, dip }: { reach: number; steps: number; base: number; dip: number },
): number {
  const [dx, , dz] = towards(bearing, 0);
  const y = heightAt(x, z);
  let steepest = -0.02;
  for (let i = 1; i <= steps; i++) {
    const d = reach * (i / steps) ** 2;
    steepest = Math.max(steepest, (heightAt(x + dx * d, z + dz * d) - y) / d);
  }
  return Math.atan(steepest) * 0.6 + base - y * dip;
}
