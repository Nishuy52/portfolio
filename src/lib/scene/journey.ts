/**
 * The camera plan (SPEC §13) as a pure function of scroll progress, so it is
 * reversible by construction:
 *
 *   approach, base   wide; the climber walks to the foot of the face
 *   -> fly in        over the last screen before P1
 *   P1–P3            first person on the close-up face (rock -> mixed)
 *   -> pull back     wide again for the glacier crossing
 *   -> fly in        P4 (mixed), P5 (ice headwall), On lead (last belay)
 *   -> pull back     wide: the climber three-quarters up, trail going on
 *
 * The scene damps progress itself, not the pose, so everything moves
 * together and with weight.
 */

import { type Vec3, clamp, clamp01, lerp, lerp3, normalize3, progressIn, smoothstep } from "./math";
import type { RouteLayout, SegmentId } from "./route";
import { type Trail, keyOf } from "./trail";

export interface Journey {
  /** 0 = wide view of the mountain, 1 = first person on the face. */
  firstPerson: number;
  /** Position along the trail in key space (trail.ts). */
  trail: number;
  /** Height of the climber's eye on the close-up face, metres (face.ts). */
  eyeV: number;
  /** Which wide frame the camera is in, or comes from and goes to. */
  frame: "approach" | "glacier" | "end";
  /** 0..1 within that wide frame, for a slow drift. */
  drift: number;
  /** What the figure is doing. */
  gait: "walk" | "climb";
}

/** Progress of the four camera moves: [start, end] each. */
export function cameraMoves({ stops, screen }: RouteLayout) {
  const s = (id: SegmentId) => stops.find((q) => q.id === id)!;
  const around = (p: number, before: number, after: number): [number, number] => [p - before * screen, p + after * screen];
  const p1 = s("p1");
  const flyIn: [number, number] = [Math.max(p1.at - screen, s("base").at * 0.35), p1.at - 0.12 * screen];
  const pullBack = around(s("glacier").from, 0.3, 0.3);
  const flyInAgain = around(s("glacier").to, 0.4, 0.15);
  // On a very tall viewport half a screen spans a whole pitch: never leave
  // P3 before it is centred, nor reach P4 after.
  pullBack[0] = Math.max(pullBack[0], s("p3").at);
  pullBack[1] = Math.min(Math.max(pullBack[1], pullBack[0] + 0.3 * screen), s("glacier").at);
  flyInAgain[0] = Math.max(flyInAgain[0], s("glacier").at);
  flyInAgain[1] = Math.min(flyInAgain[1], s("p4").at);
  const last = s("still-climbing").from;
  const pullOut: [number, number] = [last - 0.35 * screen, Math.min(last + 0.3 * screen, lerp(last, 1, 0.8))];
  return { flyIn, pullBack, flyInAgain, pullOut };
}

/** Eased interpolation through [progress, value] knots: settles on each. */
function through(knots: readonly (readonly [number, number])[], p: number): number {
  if (p <= knots[0][0]) return knots[0][1];
  for (let i = 1; i < knots.length; i++) {
    if (p <= knots[i][0]) {
      const t = progressIn(knots[i - 1][0], knots[i][0], p);
      return lerp(knots[i - 1][1], knots[i][1], t * t * (3 - 2 * t));
    }
  }
  return knots[knots.length - 1][1];
}

/** Linear version, for the walk (an even pace). */
function along(knots: readonly (readonly [number, number])[], p: number): number {
  for (let i = 1; i < knots.length; i++) {
    if (p <= knots[i][0]) return lerp(knots[i - 1][1], knots[i][1], progressIn(knots[i - 1][0], knots[i][0], p));
  }
  return knots[knots.length - 1][1];
}

/** The climber is already on the way when the page opens. */
const START = 0.5;

export function journeyAt(progress: number, layout: RouteLayout): Journey {
  const p = clamp01(progress);
  const m = cameraMoves(layout);
  const at = (id: SegmentId) => layout.stops.find((q) => q.id === id)!.at;
  const inside = ([a, b]: [number, number], t: number) => lerp(a, b, t);

  const firstPerson =
    smoothstep(...m.flyIn, p) - smoothstep(...m.pullBack, p) + smoothstep(...m.flyInAgain, p) - smoothstep(...m.pullOut, p);

  const middle = (m.flyIn[1] + m.pullBack[0]) / 2;
  const upper = (m.flyInAgain[1] + m.pullOut[0]) / 2;
  const frame = p < middle ? "approach" : p < upper ? "glacier" : "end";
  const drift =
    frame === "approach"
      ? progressIn(0, m.flyIn[1], p)
      : frame === "glacier"
        ? progressIn(m.pullBack[0], m.flyInAgain[1], p)
        : progressIn(m.pullOut[0], 1, p);

  const eyeV =
    p < (m.pullBack[1] + m.flyInAgain[0]) / 2
      ? through([[m.flyIn[1], 1.6], [at("p1"), 3.1], [at("p2"), 8.4], [at("p3"), 14.1], [m.pullBack[1], 16.2]], p)
      : through([[m.flyInAgain[0], 20.4], [at("p4"), 22.3], [at("p5"), 28.8], [at("on-lead"), 31.4], [m.pullOut[1], 32.2]], p);

  const trail = along(
    [
      [0, START],
      [inside(m.flyIn, 0.45), keyOf("foot")],
      [inside(m.pullBack, 0.35), keyOf("glacier-in")],
      [inside(m.flyInAgain, 0.6), keyOf("glacier-out")],
      [inside(m.pullOut, 0.5), keyOf("last-belay")],
    ],
    p,
  );
  const onFoot = trail < keyOf("foot") || (trail >= keyOf("glacier-in") && trail < keyOf("glacier-out")) || trail > keyOf("ridge");
  const gait = onFoot ? "walk" : "climb";

  return { firstPerson: clamp01(firstPerson), trail, eyeV, frame, drift, gait };
}

/* ---------- camera ---------- */

export interface CameraPose {
  position: Vec3;
  target: Vec3;
  /** Vertical field of view, degrees. */
  fov: number;
  near: number;
  /** Horizontal lens shift: where `target` lands in the frame, NDC -1..1.
   *  Keeps the subject in the open part of the page, right of the text. */
  shift: number;
  /** Distance from the eye to the target (world units). */
  distance: number;
}

/** World units per metre of the close-up face. */
export const FACE_SCALE = 0.35;
/** The climber's eye to the wall, metres. */
export const EYE_DISTANCE = 2.1;
export const FIRST_PERSON_FOV = 60;
export const WIDE_FOV = 36;

interface WideFrame {
  target: Vec3;
  distance: number;
  /** Degrees: + = camera further east; + = higher. */
  azimuth: number;
  elevation: number;
}

/** [start, end] of each wide frame's slow drift. */
const FRAMES: Record<Journey["frame"], [WideFrame, WideFrame]> = {
  approach: [
    { target: [2, 36, 50], distance: 262, azimuth: -4, elevation: 5 },
    { target: [2, 36, 66], distance: 225, azimuth: -2, elevation: 5 },
  ],
  glacier: [
    { target: [16, 50, 70], distance: 128, azimuth: -6, elevation: 6 },
    { target: [24, 53, 66], distance: 118, azimuth: 2, elevation: 5 },
  ],
  end: [
    { target: [8, 58, 40], distance: 190, azimuth: 8, elevation: 2 },
    { target: [6, 55, 40], distance: 215, azimuth: 6, elevation: 1 },
  ],
};

function direction(azimuth: number, elevation: number): Vec3 {
  const [a, e] = [(azimuth * Math.PI) / 180, (elevation * Math.PI) / 180];
  return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
}

/** Lens shift for a viewport: the content column is left-aligned from about
 *  1050px, and fills the width on small screens. */
export function lensShift(width: number): number {
  return 0.58 * smoothstep(768, 1050, width);
}

export interface StagePlacement {
  /** World position of the face's (0, 0, 0). */
  origin: Vec3;
  /** Where the climber's eye looks, world: a point just above it. */
  lookAt: Vec3;
}

/**
 * The close-up face is one long wall in its own coordinates; the stage slides
 * it so the climber's stance always meets the climber's place on the trail.
 * While the camera is close the mountain is hidden, so the slide never shows.
 */
export function stageAt(j: Journey, trail: Trail): StagePlacement {
  const [x, y, z] = trail.at(j.trail);
  const south = 0.9;
  return {
    origin: [x, y - FACE_SCALE * (j.eyeV - 1.5), z + south],
    lookAt: [x, y + FACE_SCALE * 1.75, z + south + FACE_SCALE * 0.15],
  };
}

export function cameraPoseAt(j: Journey, trail: Trail, viewport: { width: number; height: number }): CameraPose {
  const aspect = viewport.width / Math.max(1, viewport.height);
  const [a, b] = FRAMES[j.frame];
  const d = j.drift;
  const back = aspect < 1.15 ? Math.pow(1.15 / aspect, 0.55) : 1;
  const wide = {
    target: lerp3(a.target, b.target, d),
    distance: lerp(a.distance, b.distance, d) * back,
    direction: direction(lerp(a.azimuth, b.azimuth, d), lerp(a.elevation, b.elevation, d)),
  };

  const t = j.firstPerson;
  const near = { target: stageAt(j, trail).lookAt, distance: FACE_SCALE * (EYE_DISTANCE - 0.15), direction: normalize3([0.05, -0.13, 1]) };
  // One continuous move: first find the climber, then close in (distance
  // shrinks evenly in log space, so the approach never seems to rush), and
  // swing in from the side to end square to the wall.
  const target = lerp3(wide.target, near.target, smoothstep(0, 0.55, t));
  const distance = wide.distance * Math.pow(near.distance / wide.distance, t);
  const swing = Math.sin(Math.PI * t) * 0.34 * (j.frame === "glacier" ? -1 : 1);
  const dir = normalize3([
    lerp(wide.direction[0], near.direction[0], t) + swing,
    lerp(wide.direction[1], near.direction[1], t) + 0.16 * Math.sin(Math.PI * t),
    lerp(wide.direction[2], near.direction[2], t),
  ]);
  return {
    position: [target[0] + dir[0] * distance, target[1] + dir[1] * distance, target[2] + dir[2] * distance],
    target,
    fov: lerp(WIDE_FOV, FIRST_PERSON_FOV, smoothstep(0.35, 1, t)),
    near: clamp(distance * 0.03, 0.01, 4),
    shift: lensShift(viewport.width) * lerp(0.86, 1, t),
    distance,
  };
}

/**
 * How the two drawings cross-dissolve during a fly-in. The wall starts as a
 * small round vignette at the climber and opens past the frame only once it
 * is close enough to fill it; the mountain stays behind it until then.
 */
export function dissolveAt(firstPerson: number): { wide: number; patchRadius: number; figure: number } {
  const t = firstPerson;
  return {
    wide: 1 - smoothstep(0.8, 0.95, t),
    // Metres.
    patchRadius: t <= 0.54 ? 0 : 4 * smoothstep(0.54, 0.86, t) + 8 * smoothstep(0.84, 0.96, t),
    figure: 1 - smoothstep(0.6, 0.74, t),
  };
}
