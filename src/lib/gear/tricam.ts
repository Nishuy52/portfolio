/**
 * Tricam: a rigid cam that pivots on one point.
 *
 * FRAME (metres). Tip of the stinger at the origin, rails towards +X, tape
 * running down; Z is the piece's width, along the crack's depth.
 *
 * SHAPE AND MECHANICS. The rails are a logarithmic spiral about the tip,
 * r = r0 e^(k a) with k = tan(CAM_ANGLE), so the line from tip to contact
 * always meets the wall at the same angle. The tape is pinned near the big end
 * and runs down between the rails, leaving at the wall: pulling it turns the
 * piece about the tip on to a larger radius, which is what makes it bite.
 *
 * SIZES. Active ranges are those published for one common make (CampSaver's
 * listing); other shops print slightly different figures. The cam angle is not
 * published: it is the least that covers the range before the big end would
 * swing back into the wall the tip is on. Body width is an estimate from photos.
 */

import { ExtrudeGeometry, Shape, type BufferGeometry } from "three";
import { DEG, clamp, easeInOut, lerp, quatAxisAngle, smoothstep, spans, vAdd, vScale } from "./math";
import { grip, timelineFrame } from "./timeline";
import { polylineLength } from "./tube";
import type { PlacementFrame, Pose, Vec2, Vec3 } from "./types";

export interface TricamSize {
  id: string;
  label: string;
  color: string;
  minWidth: number;
  maxWidth: number;
}

const RAW: readonly [string, number, number, string][] = [
  ["0.5", 16, 28, "#D9809A"],
  ["1", 20, 30, "#C9362E"],
  ["1.5", 26, 38, "#7B5A3C"],
  ["2", 29, 41, "#6C4FA3"],
  ["2.5", 32, 48, "#2E6CB5"],
  ["3", 38, 54, "#2B3A5C"],
];
export const TRICAM_SIZES: readonly TricamSize[] = RAW.map(([label, min, max, color]) => ({ id: `tricam-${label}`, label, color, minWidth: min / 1000, maxWidth: max / 1000 }));
export function tricamSize(id: string): TricamSize {
  const s = TRICAM_SIZES.find((t) => t.id === id);
  if (!s) throw new Error(`Unknown tricam size ${id}`);
  return s;
}

/** Turn from the wall's normal to the big end when the small end is touching. */
const UPRIGHT = 84 * DEG;

/** Angle between the tip-to-contact line and the normal to the wall, and the angle the rails cover. */
function spiral({ minWidth, maxWidth }: TricamSize) {
  const range = Math.log(maxWidth / minWidth);
  let lo = 0.3, hi = UPRIGHT;
  for (let i = 0; i < 40; i++) {
    const sweep = (lo + hi) / 2;
    // The larger root: the longer the rails, the gentler the cam.
    if (sweep + Math.atan(range / sweep) > UPRIGHT) hi = sweep;
    else lo = sweep;
  }
  return { sweep: lo, k: range / lo, angle: Math.atan(range / lo) };
}
export const tricamAngle = (size: TricamSize) => spiral(size).angle;

/** Tape: two plies sewn together, then one ply round the eye. */
export const TRICAM_TAPE = { b: 0.0013, eyeB: 0.0008 };

export function tricamDims(size: TricamSize) {
  const { sweep, k, angle } = spiral(size);
  const r0 = size.minWidth / Math.cos(angle);
  const width = 0.55 * size.minWidth + 0.008;
  const rail = 0.0035;
  return { r0, sweep, k, angle, width, rail, tape: width / 2 - rail - 0.0006, groove: 2 * TRICAM_TAPE.b + 0.0012, radius: (a: number) => r0 * Math.exp(k * a) };
}

export interface TricamFit {
  contact: boolean;
  reason?: "too-narrow" | "too-wide";
  /** Turn of the piece about its tip, +Z, at which it spans the crack. */
  rotation: number;
  /** Where on the rails it touches, 0 small end to 1 big end. */
  used: number;
  /** Rail contact relative to the tip. */
  touch: Vec2;
}

/** Crack width to rotation, active mode: tip on the left wall, rails on the right. */
export function tricamFit(size: TricamSize, width: number): TricamFit {
  const { sweep, k, angle } = spiral(size);
  const a = Math.log(width / size.minWidth) / k;
  const on = clamp(a, 0, sweep);
  const contact = a > -1e-9 && a < sweep + 1e-9;
  const w = size.minWidth * Math.exp(k * on);
  return { contact, ...(!contact && { reason: a < 0 ? ("too-narrow" as const) : ("too-wide" as const) }), rotation: angle - on, used: on / sweep, touch: [w, w * k] };
}

const polar = (r: number, a: number): Vec2 => [r * Math.cos(a), r * Math.sin(a)];

/** Side outline: `rim` in from the rails, `nose` how near the tip it starts. */
export function tricamOutline(size: TricamSize, rim = 0, nose = 0.34): Vec2[] {
  const { r0, sweep, radius } = tricamDims(size);
  const round = 0.1;
  const arc = Array.from({ length: 45 }, (_, i): Vec2 => {
    const a = lerp(-round, sweep + round, i / 44);
    // Ends rounded off, inside the spiral.
    const over = a < 0 ? -a / round : a > sweep ? (a - sweep) / round : 0;
    return polar(radius(Math.min(a, sweep)) - rim - 0.2 * r0 * (1 - Math.sqrt(1 - over * over * 0.98)), a);
  });
  const first = arc[0], last = arc[arc.length - 1];
  const mid = sweep / 2;
  const bend = (p: Vec2, q: Vec2, pull: number): Vec2[] => {
    const c = polar(pull * r0, mid);
    return [0.2, 0.4, 0.6, 0.8].map((t): Vec2 => [(1 - t) ** 2 * p[0] + 2 * t * (1 - t) * c[0] + t * t * q[0], (1 - t) ** 2 * p[1] + 2 * t * (1 - t) * c[1] + t * t * q[1]]);
  };
  const a = polar(nose * r0, mid + 0.35), b = polar(nose * r0, mid - 0.35);
  return [...arc, ...bend(last, a, 0.62), a, b, ...bend(b, first, 0.62)];
}

function slab(outline: readonly Vec2[], from: number, to: number): BufferGeometry {
  const s = new Shape();
  outline.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return new ExtrudeGeometry(s, { depth: to - from, bevelEnabled: false }).translate(0, 0, from);
}

export const buildTricamRail = (size: TricamSize, side: 1 | -1) => {
  const { width, rail } = tricamDims(size);
  return slab(tricamOutline(size), side > 0 ? width / 2 - rail : -width / 2, side > 0 ? width / 2 : -width / 2 + rail);
};
export const buildTricamCore = (size: TricamSize) => {
  const { width, rail, groove } = tricamDims(size);
  return slab(tricamOutline(size, groove, 0.3), -width / 2 + rail, width / 2 - rail);
};

/** Pin and stinger, piece frame. */
export function tricamPoints(size: TricamSize) {
  const { sweep, radius, r0, groove, width } = tricamDims(size);
  const a = sweep - 0.1;
  const p = polar(radius(a) - groove - 0.0032, a);
  return { pin: [p[0], p[1], 0] as Vec3, pinHalf: width / 2 + 0.0004, stingerBase: [...polar(0.5 * r0, sweep / 2), 0] as unknown as Vec3, stingerRadius: 0.17 * r0 };
}

/** Straight tape below the piece, to the top of the eye, and the eye. */
const STRAP = 0.12, EYE = 0.045;

export interface TricamTape {
  /** Doubled part, from the pin to the eye. */
  strap: Vec3[];
  eye: Vec3[];
  /** Which way the tape is wide at each point: out of the crack in the groove, and a quarter turn round at the eye, which so opens sideways for a carabiner that lies along the wall. */
  strapAcross: Vec3[];
  eyeAcross: Vec3[];
  clip: Vec3;
}

/** The tape with the piece turned by `rotation`, about its tip. It runs in the groove to where the groove points along the pull. `placed`: how far it is turned once placed, which is what its length is measured by. */
export function tricamTape(size: TricamSize, rotation: number, lean = 0, placed = rotation): TricamTape {
  const { sweep, radius, angle } = tricamDims(size);
  const start = sweep - 0.1;
  const leave = clamp(angle - rotation, 0, start);
  const inset = TRICAM_TAPE.b + 0.0006;
  const groove = (leave: number, turn: number): Vec3[] =>
    Array.from({ length: 24 }, (_, i) => {
      const [x, y] = polar(radius(lerp(start, leave, i / 23)) - inset, lerp(start, leave, i / 23) + turn);
      return [x, y, 0];
    });
  const strap = groove(leave, rotation);
  // What more of it lies in the groove than once it is placed, hangs out less.
  const hanging = STRAP + polylineLength(groove(clamp(angle - placed, 0, start), placed)) - polylineLength(strap);
  const strapAcross = strap.map((): Vec3 => [0, 0, 1]);
  const end = strap[strap.length - 1];
  const dir: Vec3 = [0, -Math.cos(lean), Math.sin(lean)];
  for (let i = 1; i <= 12; i++) {
    // Eases from straight down in the groove to the way it is pulled.
    const d = (hanging * i) / 12;
    const t = smoothstep(0, 0.03, d);
    strap.push([end[0], end[1] - d * lerp(1, -dir[1], t), d * dir[2] * t]);
    const a = (Math.PI / 2) * smoothstep(0.02, hanging - 0.01, d);
    strapAcross.push([Math.sin(a), 0, Math.cos(a)]);
  }
  const top = strap[strap.length - 1];
  const side: Vec3 = [0, Math.sin(lean), Math.cos(lean)];
  const eye = Array.from({ length: 33 }, (_, i): Vec3 => {
    const t = i / 32;
    const down = Math.sin(Math.PI * t) ** 0.8 * EYE, out = Math.sin(2 * Math.PI * t) * 0.009;
    return vAdd(top, vAdd(vScale(dir, down), vScale(side, out)));
  });
  return { strap, eye, strapAcross, eyeAcross: eye.map((): Vec3 => [1, 0, 0]), clip: vAdd(top, vScale(dir, EYE - 0.001)) };
}

export type TricamPhase = "approach" | "insert" | "seat" | "set" | "load";
export const TRICAM_PHASES = spans<TricamPhase>([["approach", 1.5], ["insert", 2.5], ["seat", 1.5], ["set", 2], ["load", 1]]);

export interface TricamState extends Pose {
  fit: TricamFit;
  /** Turn about the tip; the pose already includes it. */
  rotation: number;
  tape: TricamTape;
  tension: number;
}

/** Crack walls at x = +-width/2, face at z = 0. Tip on the left wall. */
export function tricamPlacement(size: TricamSize, progress: number, opts: { crackWidth: number; depth?: number }): PlacementFrame<TricamPhase, TricamState> {
  const d = tricamDims(size);
  const { crackWidth, depth = d.width / 2 + 0.004 } = opts;
  const fit = tricamFit(size, crackWidth);
  return timelineFrame<TricamPhase, TricamState>(TRICAM_PHASES, progress, (at) => {
    const approach = easeInOut(at("approach")), insert = easeInOut(at("insert")), seat = easeInOut(at("seat")), set = smoothstep(0.1, 0.7, at("set"));
    // Carried in turned back, so that it is narrower than the crack, as far as the big end leaves room for.
    const back = clamp(UPRIGHT - d.sweep - fit.rotation, 0.3 * DEG, 20 * DEG) * (1 - set);
    const rotation = fit.rotation + back;
    const turn = quatAxisAngle([0, 0, 1], rotation);
    // Turned back it is narrower than the crack: carry it in the middle.
    const span = Math.max(...tricamOutline(size).map(([x, y]) => x * Math.cos(rotation) - y * Math.sin(rotation)));
    const spare = Math.max(0, crackWidth - span);
    const tip: Vec3 = [-crackWidth / 2 + (spare / 2) * (1 - seat), -0.02 * (1 - approach), lerp(lerp(0.16, 0.1, approach), -depth, insert)];
    const lean = lerp(35, 18, at("load")) * DEG;
    const tape = tricamTape(size, rotation, lean, fit.rotation);
    const tension = Math.max(Math.sin(Math.PI * at("set")) * 0.6, at("load"));
    const move = (p: Vec3) => vAdd(p, tip);
    const hold = seat < 1 || at("set") <= 0 ? tape.strap[27] : tape.clip;
    const done = !fit.contact || at("load") >= 1;
    return {
      state: { position: tip, orientation: turn, fit, rotation, tape: { ...tape, strap: tape.strap.map(move), eye: tape.eye.map(move), clip: move(tape.clip) }, tension },
      right: done ? null : grip(move(hold), [-1, 0, 0], at("set") > 0 ? [0, -1, 0] : [0, 1, -0.3], at("set") > 0 ? "pull-rope" : "place-nut"),
    };
  });
}

/** Rail contact and tip of a placed piece, placement frame: both must be on the walls. */
export function tricamContacts(state: TricamState): { tip: Vec3; rail: Vec3 } {
  const [x, y] = state.fit.touch;
  return { tip: state.position, rail: vAdd(state.position, [x, y, 0]) };
}

