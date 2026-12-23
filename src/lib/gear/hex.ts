/**
 * Hex: a hollow, lopsided six-sided chock on a sewn sling.
 *
 * FRAME (metres). Middle of the tube at the origin, tube axis on Z (into the
 * crack). The narrow pair of faces bears on +-X; turning the hex about Z
 * brings the wide pair there instead.
 *
 * SIZES are those published for one common make (narrow range, wide width);
 * the wide width of each size lands in the narrow range of a larger one. The
 * wide pair's own small range, the angles between faces and the tube length
 * are estimates.
 *
 * MECHANICS. Each pair of faces closes slightly towards the bottom, so the hex
 * wedges in a crack that narrows downwards. Both faces lie flat on the rock.
 */

import { ExtrudeGeometry, Path, Shape, type BufferGeometry } from "three";
import { ANODISED } from "./style";
import { DEG, easeInOut, lerp, quatAxisAngle, smoothstep, spans, vAdd, vLerp, vNorm, vScale, vSub } from "./math";
import { grip, timelineFrame } from "./timeline";
import { catmullRom } from "./tube";
import type { PlacementFrame, Pose, Vec2, Vec3 } from "./types";

export type HexSide = "narrow" | "wide";

export interface HexSize {
  id: string;
  label: string;
  color: string;
  /** Crack widths each pair of faces seats in. */
  narrow: readonly [number, number];
  wide: readonly [number, number];
  length: number;
}

const RAW: readonly [number, number, number, number, string][] = [
  // [size, narrow min, narrow max, wide] mm
  [3, 24, 25, 31, ANODISED.gold],
  [4, 28, 30, 36, ANODISED.silver],
  [5, 33, 35, 41, ANODISED.green],
  [6, 38, 41, 48, ANODISED.red],
  [7, 45, 48, 55, ANODISED.gold],
  [8, 52, 55, 64, ANODISED.blue],
  [9, 61, 64, 73, ANODISED.purple],
];
export const HEX_SIZES: readonly HexSize[] = RAW.map(([n, lo, hi, wide, color]) => ({
  id: `hex-${n}`,
  label: String(n),
  color,
  narrow: [lo / 1000, hi / 1000],
  wide: [(wide - 0.6 * (hi - lo) - 1) / 1000, wide / 1000],
  length: (0.62 * wide + 8) / 1000,
}));
export function hexSize(id: string): HexSize {
  const s = HEX_SIZES.find((h) => h.id === id);
  if (!s) throw new Error(`Unknown hex size ${id}`);
  return s;
}

/** Directions the wide pair and the end pair (with the sling holes) face, from the narrow pair. */
const WIDE = 50 * DEG, ENDS = 105 * DEG;
const WALL = 0.0032;
export const HEX_CORD = 0.0024;

interface Face {
  angle: number;
  /** Distance of the face from the middle. */
  out: number;
}

const shapes = new Map<string, { faces: Face[]; corners: Vec2[]; taper: Record<HexSide, number>; ends: number }>();

function corner(p: Face, q: Face): Vec2 {
  const s = Math.sin(q.angle - p.angle);
  return [(p.out * Math.sin(q.angle) - q.out * Math.sin(p.angle)) / s, (q.out * Math.cos(p.angle) - p.out * Math.cos(q.angle)) / s];
}
const cornersOf = (f: readonly Face[]) => f.map((face, i) => corner(face, f[(i + 1) % f.length]));

/** Faces and corners. `corners[i]` lies between faces i and i + 1; faces: narrow, wide, end, narrow, wide, end. */
export function hexShape(size: HexSize) {
  const hit = shapes.get(size.id);
  if (hit) return hit;
  const mean = (r: readonly [number, number]) => (r[0] + r[1]) / 2;
  const ends = 0.45 * mean(size.wide);
  const taper = { narrow: 1 * DEG, wide: 1 * DEG };
  let faces: Face[] = [], corners: Vec2[] = [];
  for (let k = 0; k < 6; k++) {
    const pair = (angle: number, t: number, out: number): [Face, Face] => [{ angle: angle - t, out }, { angle: angle + Math.PI + t, out }];
    const n = pair(0, taper.narrow, (mean(size.narrow) / 2) * Math.cos(taper.narrow)), w = pair(WIDE, taper.wide, (mean(size.wide) / 2) * Math.cos(taper.wide)), e = pair(ENDS, 0, ends);
    faces = [n[0], w[0], e[0], n[1], w[1], e[1]];
    corners = cornersOf(faces);
    // Face length sets the taper that gives the published range.
    const run = (i: number, j: number, turn: number) => {
      const y = (p: Vec2) => -p[0] * Math.sin(turn) + p[1] * Math.cos(turn);
      return Math.min(y(corners[i]), y(corners[j - 1])) - Math.max(y(corners[(i + 5) % 6]), y(corners[j]));
    };
    taper.narrow = Math.atan((size.narrow[1] - size.narrow[0]) / 2 / run(0, 3, 0));
    taper.wide = Math.atan((size.wide[1] - size.wide[0]) / 2 / run(1, 4, WIDE));
  }
  const made = { faces, corners, taper, ends };
  shapes.set(size.id, made);
  return made;
}

export interface HexFit {
  contact: boolean;
  reason?: "too-narrow" | "too-wide" | "between";
  side: HexSide;
  /** Turn about Z that puts that pair on the walls. */
  rotation: number;
  /** Middle of the tube above the point where the crack is this wide. */
  seat: number;
  /** Half-angle the walls must close at for the faces to lie flat. */
  taper: number;
  /** Height above which the crack opens out. */
  flare: number;
}

/** Crack width to the way round it goes. */
export function hexFit(size: HexSize, width: number): HexFit {
  const inside = (r: readonly [number, number]) => width >= r[0] - 1e-9 && width <= r[1] + 1e-9;
  const contact = inside(size.narrow) || inside(size.wide);
  const side: HexSide = inside(size.narrow) || (!contact && width < (size.narrow[1] + size.wide[0]) / 2) ? "narrow" : "wide";
  const { taper, corners } = hexShape(size);
  const r = size[side], t = taper[side];
  const reason = contact ? undefined : width < size.narrow[0] ? ("too-narrow" as const) : width > size.wide[1] ? ("too-wide" as const) : ("between" as const);
  const w = Math.min(r[1], Math.max(r[0], width));
  const rotation = side === "narrow" ? 0 : -WIDE;
  // The faces are wider apart at the top, so a wider crack is met lower down the hex: the hex sits higher.
  const seat = -(w - (r[0] + r[1]) / 2) / (2 * Math.tan(t));
  // It opens out just above the faces that bear.
  const bearing = side === "narrow" ? [5, 0, 2, 3] : [0, 1, 3, 4];
  const top = Math.max(...bearing.map((i) => corners[i]).map(([x, y]) => x * Math.sin(rotation) + y * Math.cos(rotation)));
  return { contact, ...(reason && { reason }), side, rotation, seat, taper: t, flare: seat + top + 0.0005 };
}

export function buildHexGeometry(size: HexSize): BufferGeometry {
  const { faces, corners } = hexShape(size);
  const inner = cornersOf(faces.map((f) => ({ ...f, out: f.out - WALL })));
  const draw = <T extends Path>(p: T, pts: readonly Vec2[]) => {
    pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
    p.closePath();
    return p;
  };
  const s = draw(new Shape(), corners);
  s.holes.push(draw(new Path(), inner));
  return new ExtrudeGeometry(s, { depth: size.length, bevelEnabled: false }).translate(0, 0, -size.length / 2);
}

const REACH = 0.15;
/** The sling, placement orientation: over the top, through both end faces, down to one eye. Closed. */
export function hexSling(size: HexSize, rotation: number, lean = 0): { points: Vec3[]; clip: Vec3 } {
  // Holes in the middle of the end faces.
  const { corners } = hexShape(size);
  const mx = (corners[1][0] + corners[2][0]) / 2, my = (corners[1][1] + corners[2][1]) / 2;
  const ends = Math.hypot(mx, my), a = Math.atan2(my, mx) + rotation;
  const up: Vec3 = [Math.cos(a), Math.sin(a), 0];
  const z = size.length * 0.24;
  const at = (d: number, s: number): Vec3 => vAdd(vScale(up, d), [0, 0, s]);
  const out = ends + HEX_CORD + 0.0002;
  const pull: Vec3 = [0, -Math.cos(lean), Math.sin(lean)];
  const exit = (s: 1 | -1) => at(-ends - 0.001, s * z);
  const mid = vScale(vAdd(exit(1), exit(-1)), 0.5);
  // Pulled down the middle of the crack.
  const clip = vAdd([0, mid[1], mid[2]], vScale(pull, REACH));
  const across = vNorm(vSub([0, 0, 1], vScale(pull, pull[2])));
  const side = (s: 1 | -1): Vec3[] => {
    const e = exit(s);
    const eye = vAdd(vAdd(clip, vScale(pull, -0.012)), vScale(across, s * 0.0085));
    // Back to the middle early: a crack that holds a hex pinches below it.
    const bend = vLerp(vAdd(e, vScale(up, -0.0045)), eye, 0.25), low = vLerp(e, eye, 0.6);
    return [at(out - 0.001, s * z * 0.8), at(ends - 0.003, s * z), at(0, s * z), e, vAdd(vAdd(e, vScale(up, -0.003)), vScale(pull, 0.006)), [bend[0] * 0.75, bend[1], bend[2]], [low[0] * 0.35, low[1], low[2]], eye];
  };
  return { points: catmullRom([at(out, 0), ...side(1), clip, ...side(-1).reverse()], 120, true), clip };
}

/** Half-width of the crack at height y: closes at the hex's own taper where it seats, flares above. */
export const hexCrack = (fit: HexFit, width: number, y: number) => width / 2 + Math.tan(fit.taper) * y + 0.42 * Math.max(0, y - fit.flare);

export type HexPhase = "approach" | "slot" | "turn" | "lower" | "set";
export const HEX_PHASES = spans<HexPhase>([["approach", 1.5], ["slot", 2], ["turn", 1.5], ["lower", 2.5], ["set", 2]]);

export interface HexState extends Pose {
  fit: HexFit;
  sling: Vec3[];
  clip: Vec3;
  tension: number;
}

/** How far the tug beds it. */
const BED = 0.0012;

/** In above the constriction, turn to the pair that fits, let it down until both faces are on the rock, and set it with a tug. */
export function hexPlacement(size: HexSize, progress: number, opts: { crackWidth: number; depth?: number }): PlacementFrame<HexPhase, HexState> {
  const { crackWidth, depth = size.length / 2 + 0.004 } = opts;
  const fit = hexFit(size, crackWidth);
  return timelineFrame<HexPhase, HexState>(HEX_PHASES, progress, (at) => {
    const approach = easeInOut(at("approach")), slot = easeInOut(at("slot")), turn = easeInOut(at("turn")), lower = easeInOut(at("lower")), set = smoothstep(0.1, 0.5, at("set"));
    const rotation = fit.rotation + (1 - turn) * 22 * DEG;
    const y = fit.seat + BED * (1 - set) + lerp(0.075 + 0.8 * size.wide[1], 0, lower) + 0.02 * (1 - approach);
    const position: Vec3 = [0, y, lerp(lerp(0.17, 0.11, approach), -depth, slot)];
    const s = hexSling(size, rotation, lerp(35, 20, lower) * DEG);
    const move = (p: Vec3) => vAdd(p, position);
    const pulling = at("set") > 0;
    return {
      state: { position, orientation: quatAxisAngle([0, 0, 1], rotation), fit, sling: s.points.map(move), clip: move(s.clip), tension: Math.sin(Math.PI * at("set")) },
      right: at("set") >= 1 || !fit.contact ? null : grip(move(pulling ? s.clip : vScale(s.clip, 0.35)), [-1, 0, 0], pulling ? [0, -1, 0] : [0, 1, -0.3], pulling ? "pull-rope" : "place-nut"),
    };
  });
}
