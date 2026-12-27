/** Pieces on the climbed walls, each fitted to the face as it is there, and what is clipped to them. */

import { camSize, camDims } from "@/lib/gear/cam";
import { ROPE_RADIUS, alpineDraw, sportDraw } from "@/lib/gear/draw";
import { HEX_CORD, hexSize } from "@/lib/gear/hex";
import { ICE_SCREW, iceScrewPoints, iceScrewSize } from "@/lib/gear/iceScrew";
import { DEG, clamp, easeInOut, lerp, quatAxisAngle, quatFromBasis, quatMul, quatRotate, smoothstep, vAdd, vCross, vDot, vLerp, vNorm, vScale, vSub } from "@/lib/gear/math";
import { nutPoints, nutSize } from "@/lib/gear/nut";
import { CLIP_PHASES, ICE_SCREW_PHASES, type IceScrewPhase, camPlacement, iceScrewPlacement, nutPlacement, ropeClip } from "@/lib/gear/placements";
import { hexPlacement } from "@/lib/gear/hex";
import { stitchedLoop, WEBBING } from "@/lib/gear/sling";
import { grip } from "@/lib/gear/timeline";
import { tricamDims, tricamPlacement, tricamSize } from "@/lib/gear/tricam";
import { catmullRom } from "@/lib/gear/tube";
import type { Grips, Pose, Quat, Vec3 } from "@/lib/gear/types";
import { getFace } from "@/lib/scene/climbView";
import { onStage, wallRise, wallSetback } from "@/lib/scene/face";
import { frameAt, type Frame, type ItemSpec, type ItemState, type StrandSpec, type StrandState } from "../model";
import { along, fallingAway, phasesOf, resample } from "./common";
import { type Hang, type Webbing, about, hangs, limp, swung } from "./soft";

/** The crack that the pitches follow. */
export const MAIN = 1;

/** Height of the rock over the wall's plane at a stage point's place, ignoring cracks. */
export function rockUnder([x, y]: Vec3, upper: boolean): number {
  const v = y - (upper ? wallRise(30) : 0);
  return Math.max(getFace().hullHeightAt(x, v), getFace().heightAt(x, v)) - (upper ? wallSetback(30) : 0);
}

/** A piece being placed, `t` 0 to 1. */
export interface Placed {
  items: Record<string, ItemSpec>;
  strands: Record<string, StrandSpec>;
  /** `pull`: the way its sling is drawn, where it has one; plumb if left out. */
  at(t: number, pull?: Vec3): { items: Record<string, ItemState>; strands: Record<string, StrandState>; grips: Grips };
  /** Where a carabiner's rod bears once it is in: the strand's middle, its radius, and the way through it. */
  clip: Vec3;
  /** The same with the sling drawn some other way. */
  clipWhen?(pull: Vec3): Vec3;
  radius: number;
  through: Vec3;
  /** The pull it is set for, and how far off that it still holds, radians. */
  holds: { along: Vec3; within: number };
  /** For the anchor library: which piece, and how it sits. */
  fit: { size: string; at: Vec3; width: number; good: boolean };
}

export interface Spot {
  frame: Frame;
  width: number;
}
/** The main crack at a height: a frame at its mouth, +y up the crack. `slab` leans it back with the rock. */
function crackSpot(v: number, slab = 0): Spot {
  const face = getFace();
  const c = face.crackAt(MAIN, v), above = face.crackAt(MAIN, v + 0.05), below = face.crackAt(MAIN, v - 0.05);
  const lean = Math.atan2(above.u - below.u, 0.1);
  // What stands proud on either side is what the piece meets.
  const w = face.hullHeightAt(c.u, v);
  // The walls close in towards the back: the width where the piece bears, some 3 cm in.
  const width = c.width - (c.flare * Math.min(0.03, c.depth)) / c.depth;
  return { frame: frameAt(onStage([c.u, v, w]), quatMul(quatAxisAngle([0, 0, 1], -lean), quatAxisAngle([1, 0, 0], -slab))), width };
}

export function placeCam(name: string, id: string, where: number | Pick<Spot, "frame" | "width">, stem = 35 * DEG): Placed {
  const spot = typeof where === "number" ? crackSpot(where) : where, size = camSize(id);
  const end = camPlacement(size, 1, { crackWidth: spot.width, stemTilt: stem });
  const d = camDims(size);
  const sling = stitchedLoop(0.085, 0.0045, 0.0062, WEBBING.camSling.b, 0.014);
  const low = Math.min(...sling.map((p) => p[1]));
  const thumb = vAdd(end.state.position, quatRotate(end.state.orientation, [0, d.thumbY - d.thumbRadius * 1.12, 0]));
  const down: Vec3 = [0, -1, 0];
  const clipWhen = (pull: Vec3) => vAdd(spot.frame.point(thumb), vScale(pull, -low));
  const [qx, qy, qz, qw] = spot.frame.pose.orientation, back: Quat = [-qx, -qy, -qz, qw];
  const e = (spot.width * 1000 - size.minWidth * 1000) / ((size.maxWidth - size.minWidth) * 1000);
  // Set with its stem further out, it holds that much further out.
  const out = Math.max(0, stem - 35 * DEG);
  return {
    items: { [name]: { kind: "cam", size: id, stem } },
    strands: {},
    at: (t, pull = down) => {
      const f = camPlacement(size, t, { crackWidth: spot.width, stemTilt: stem });
      const [x, y, z] = quatRotate(back, pull);
      return { items: { [name]: { pose: spot.frame.place(f.state), params: [f.state.lobeAngle, Math.atan2(z, -y), Math.asin(x)] } }, strands: {}, grips: spot.frame.grips(f.grips) };
    },
    clip: clipWhen(down),
    clipWhen,
    radius: WEBBING.camSling.b,
    through: [0, 0, 1],
    holds: { along: spot.frame.turn([0, -Math.cos(out), Math.sin(out)]), within: 42 * DEG },
    fit: { size: id, at: spot.frame.pose.position, width: spot.width, good: end.state.contact && e >= 0.15 && e <= 0.5 },
  };
}

export function placeNut(name: string, id: string, v: number, slide = 0.06, slab = 0): Placed {
  const spot = crackSpot(v, slab), size = nutSize(id);
  const opts = { crackWidth: Math.min(spot.width, size.maxWidth - 0.0002), slide };
  const end = nutPlacement(size, 1, opts).state;
  const place = (q: Vec3) => spot.frame.point(vAdd(end.position, quatRotate(end.orientation, q)));
  return {
    items: { [name]: { kind: "nut", size: id } },
    strands: {},
    at: (t) => {
      const f = nutPlacement(size, t, opts);
      return { items: { [name]: { pose: spot.frame.place(f.state) } }, strands: {}, grips: spot.frame.grips(f.grips) };
    },
    clip: place(nutPoints(size).clipPoint),
    radius: size.wireRadius,
    through: [0, 0, 1],
    holds: { along: spot.frame.turn([0, -1, 0]), within: 27 * DEG },
    fit: { size: id, at: spot.frame.pose.position, width: spot.width, good: spot.width >= size.minWidth && spot.width <= size.maxWidth },
  };
}

export function placeHex(name: string, id: string, v: number): Placed {
  const spot = crackSpot(v), size = hexSize(id), opts = { crackWidth: spot.width };
  const end = hexPlacement(size, 1, opts).state;
  const sewn = (s: readonly Vec3[]) => {
    const mid = Math.floor(s.length / 2);
    return [vLerp(s[mid - 20], s[mid + 20], 0.5), vLerp(s[mid - 11], s[mid + 11], 0.5)];
  };
  return {
    items: { [name]: { kind: "hex", size: id } },
    strands: { [`${name}Sling`]: { look: "hex-cord", closed: true }, [`${name}Tack`]: { look: "hex-tack", size: id } },
    at: (t) => {
      const f = hexPlacement(size, t, opts), out = spot.frame.turn([0, 0, 1]);
      const tack = sewn(f.state.sling).map(spot.frame.point);
      return {
        items: { [name]: { pose: spot.frame.place(f.state) } },
        strands: { [`${name}Sling`]: { points: f.state.sling.map(spot.frame.point) }, [`${name}Tack`]: { points: tack, across: tack.map(() => out) } },
        grips: spot.frame.grips(f.grips),
      };
    },
    clip: spot.frame.point(end.clip),
    radius: HEX_CORD,
    through: [0, 0, 1],
    holds: { along: spot.frame.turn([0, -1, 0]), within: 27 * DEG },
    fit: { size: id, at: spot.frame.pose.position, width: spot.width, good: end.fit.contact },
  };
}

export function placeTricam(name: string, id: string, v: number, depth?: number): Placed {
  const spot = crackSpot(v), size = tricamSize(id);
  const opts = { crackWidth: spot.width, ...(depth && { depth: Math.max(depth, tricamDims(size).width / 2 + 0.004) }) };
  const end = tricamPlacement(size, 1, opts).state;
  const out = spot.frame.turn([0, 0, 1]);
  return {
    items: { [name]: { kind: "tricam", size: id } },
    strands: { [`${name}Strap`]: { look: "tricam-strap", size: id }, [`${name}Eye`]: { look: "tricam-eye", size: id } },
    at: (t) => {
      const f = tricamPlacement(size, t, opts), { strap, eye } = f.state.tape;
      const flat = (points: readonly Vec3[]) => ({ points: points.map(spot.frame.point), across: points.map(() => out) });
      return { items: { [name]: { pose: spot.frame.place(f.state) } }, strands: { [`${name}Strap`]: flat(strap), [`${name}Eye`]: flat(eye) }, grips: spot.frame.grips(f.grips) };
    },
    clip: spot.frame.point(end.tape.clip),
    radius: 0.0012,
    through: [0, 0, 1],
    holds: { along: spot.frame.turn([0, -1, 0]), within: 27 * DEG },
    fit: { size: id, at: spot.frame.pose.position, width: spot.width, good: end.fit.contact },
  };
}

export interface IceSpot {
  u: number;
  v: number;
  thickness: number;
  normal: Vec3;
  /** How far the ice stands up round it, over the plane of the hanger. */
  proud: number;
}
/** The best place for a screw near (u, v): thick, sound, and flat enough for the hanger to turn down onto. */
export function iceNear(u0: number, v0: number, reach: number, away: readonly IceSpot[] = [], quiet = 0.6): IceSpot | null {
  const face = getFace();
  let best: (IceSpot & { worth: number }) | null = null;
  for (let u = u0 - reach; u <= u0 + reach + 1e-9; u += 0.03)
    for (let v = v0 - reach; v <= v0 + reach + 1e-9; v += 0.03) {
      const thickness = face.iceThicknessAt(u, v);
      if (thickness < 0.12 || face.ice.quietAt(u, v) < quiet) continue;
      if (away.some((a) => Math.hypot(a.u - u, a.v - v) < 0.3)) continue;
      const at = face.pointAt(u, v);
      // Square to the ice as a whole, not to each ripple.
      const h = (du: number, dv: number) => face.hullHeightAt(u + du, v + dv);
      const r = 0.07;
      const normal = vNorm([(h(-r, 0) - h(r, 0)) / (2 * r), (h(0, -r) - h(0, r)) / (2 * r), 1]);
      let proud = 0;
      for (let k = 0; k < 24; k++) for (const s of [0.02, 0.035, 0.055]) {
        const a = (k / 24) * 2 * Math.PI, q = face.pointAt(u + s * Math.cos(a), v + s * Math.sin(a));
        proud = Math.max(proud, vDot(vSub(q, at), normal));
      }
      // Within easy reach of the straight-in: never far off the wall's own square.
      const worth = Math.min(thickness, 0.2) - 6 * proud - 0.12 * (1 - normal[2]) - 0.05 * Math.hypot(u - u0, v - v0);
      if (!best || worth > best.worth) best = { u, v, thickness, normal, proud, worth };
    }
  return best;
}
/** Turning it in takes most of the time: a crank goes round only so fast. */
const { at: driving } = phasesOf<IceScrewPhase>([["approach", 1.2], ["start", 2.2], ["crank-open", 1.5], ["drive", 14], ["crank-fold", 1.2], ["release", 1.2]]);
/** Bitten in already, there is only the crank. */
const { at: cranking } = phasesOf<IceScrewPhase>([["approach", 0], ["start", 0], ["crank-open", 2], ["drive", 12.4], ["crank-fold", 1.3], ["release", 1.1]]);

/** The longest screw with ice left behind it. */
export const screwFor = ({ thickness }: IceSpot): string => [22, 19, 16, 13, 10].find((l) => l / 100 <= thickness - 0.015)?.toString() ?? "10";

/** `bitten`: turns it is in the ice already when the hand comes to it. */
export function placeScrew(name: string, spot: IceSpot, bitten?: number): Placed {
  const id = screwFor(spot), size = iceScrewSize(id);
  const z = spot.normal, x = vNorm(vCross([0, 1, 0], z)), y = vCross(z, x);
  // Turned down until the loop is on the ice, or on what stands proud of it.
  const frame = frameAt(vAdd(onStage(getFace().pointAt(spot.u, spot.v)), vScale(z, spot.proud)), quatFromBasis(x, y, z));
  const end = iceScrewPlacement(size, 1).state;
  const place = (q: Vec3) => frame.point(vAdd(end.position, quatRotate(end.orientation, q)));
  const eye = place(iceScrewPoints(0).eye);
  return {
    items: { [name]: { kind: "ice-screw", size: id } },
    strands: {},
    at: (t) => {
      const f = iceScrewPlacement(size, along(ICE_SCREW_PHASES, (bitten === undefined ? driving : cranking)(t)), { steady: true, bitten });
      return { items: { [name]: { pose: frame.place(f.state), params: [f.state.crankOpen] } }, strands: {}, grips: frame.grips(f.grips) };
    },
    // The loop's bar lies across: a carabiner goes through it square to the ice.
    clip: vAdd(eye, vScale(y, -ICE_SCREW.loopThick / 2)),
    radius: ICE_SCREW.loopThick / 2,
    through: x,
    holds: { along: [0, -1, 0], within: 60 * DEG },
    fit: { size: id, at: frame.pose.position, width: spot.thickness, good: spot.thickness >= size.length },
  };
}

/* ---------- clipping ---------- */

const LIFTED = CLIP_PHASES.find((p) => p.name === "lift")!.end, SNAPPED = CLIP_PHASES.find((p) => p.name === "snap")!.end;
/** A strand going into a carabiner's wide end, `t` 0 to 1: beside the gate, through it, down into the basket. Carabiner frame. */
export function intoBasket(t: number, radius: number): { strand: Vec3; gate: number } {
  const { strand, gateOpen } = ropeClip(lerp(LIFTED, SNAPPED, t), { radius }).state;
  return { strand, gate: gateOpen };
}

/** `draped`: a 60 cm sling let out to its full length, over an edge under the piece. */
export type DrawKind = "sport" | "alpine" | "twisted" | "draped";

export interface Runner {
  items: Record<string, ItemSpec>;
  strands: Record<string, StrandSpec>;
  /** `t` 0 to 1: its top carabiner goes onto the piece. `ropeGate`: of the other one. `low`: that one's frame, and the rope's seat in it. */
  at(t: number, ropeGate: number, off: Vec3, hang: Hang): { items: Record<string, ItemState>; strands: Record<string, StrandState>; grips: Grips; low: Low };
  /** How it hangs all through a stop: see soft.ts. */
  hangs(drive: (progress: number) => { t: number; off: Vec3; push: number; slack: number }): (progress: number) => Hang;
  /** The rope-end carabiner once it hangs. */
  biner: Frame;
  seat: Vec3;
  /** Which way it draws the piece's own sling as it goes on, where that is not down. */
  pull?(t: number): Vec3;
}
export interface Low {
  biner: Frame;
  seat: Vec3;
}

/** The dogbone is stiff, and sewn together between its ends: it bends a little, as one. */
const DOGBONE: Webbing = { give: 0.0007, bow: [[1, 0.25, 1], [1, 0.25, 1]], twist: 0 };
/** Thin tape has no stiffness to speak of: one strand holds the carabiner up and the rest stand apart. */
const LIMP: Webbing = { give: 0.0045, bow: [[1.25, 0.6, 0.8], [0.9, -0.95, 0.3], [0.5, 0.3, 0.95], [1.05, 0.85, 0.5], [0.12, -0.5, 0.6], [0.8, -0.7, 0.7]], twist: 0.5 };

/**
 * A draw hanging from a piece: plumb, or as far off plumb as the rock under it
 * needs. `gate` is the side its gates face, -1 left; `yaw` turns it to face
 * along the rope.
 */
export function hangDraw(name: string, kind: DrawKind, piece: Pick<Placed, "clip" | "radius" | "through">, gate: 1 | -1, room: (p: Vec3) => number, yaw = 0): Runner {
  const d = kind === "alpine" ? alpineDraw(0) : sportDraw();
  const face = quatMul(quatAxisAngle([0, 1, 0], yaw), quatAxisAngle([0, 1, 0], gate < 0 ? Math.PI : 0));
  const out = quatRotate(quatAxisAngle([0, 1, 0], yaw), [0, 0, 1]);
  // Lean out over whatever bulges below: it lies against it.
  let slope = 0;
  const low = d.ropeSeat[1] - 0.012;
  for (let i = 5; i <= 40; i++) {
    const y = (low * i) / 40, wide = i < 12 ? 0.02 : i > 28 ? 0.027 : 0.009;
    for (const x of [-wide, 0, wide]) {
      const p = vAdd(piece.clip, [x, y, 0]);
      slope = Math.max(slope, (0.0075 - room(p)) / -y);
    }
  }
  const lean = quatAxisAngle(vNorm(vCross([0, -1, 0], out)), Math.atan(slope));
  const turn = quatMul(lean, face);
  // The strand it hangs from is as thick as it is: the rod bears under it.
  const origin = vAdd(piece.clip, quatRotate(turn, [0, piece.radius, 0]));
  const all = frameAt(origin, turn);
  // Onto a bar that lies across, the top one goes on turned a quarter and the sling twists.
  const twist = kind === "twisted" ? (() => {
    const t = quatRotate([-turn[0], -turn[1], -turn[2], turn[3]], piece.through);
    return Math.atan2(t[0], t[2]);
  })() : 0;
  const top: Pose = { position: quatRotate(quatAxisAngle([0, 1, 0], twist), d.top.position), orientation: quatMul(quatAxisAngle([0, 1, 0], twist), d.top.orientation) };
  const flip = top.orientation;
  const turned = (p: Vec3): Quat => quatAxisAngle([0, 1, 0], twist * smoothstep(d.lowerRod[1] + 0.015, d.upperRod[1] - 0.015, p[1]));
  const loop = resample([...d.sling, d.sling[0]], kind === "alpine" ? 193 : 97).slice(0, -1);
  const keeper = kind === "alpine" ? [] : resample(d.sling.filter((p) => p[1] < d.lowerRod[1] + 0.012), 24);
  const biner = frameAt(...Object.values(all.place(d.bottom)) as [Vec3, Quat]);
  const seated = quatRotate(flip, intoBasket(1, piece.radius).strand);
  const side = vCross([0, 1, 0], out), soft = kind === "alpine" ? LIMP : DOGBONE;
  const web: Webbing = { ...soft, bow: soft.bow.map(([a, x, z]) => [a, x, gate < 0 ? -z : z]) };
  const upper: Vec3 = quatRotate(quatAxisAngle([0, 1, 0], twist), d.upperRod);
  // The piece stays: the draw moves the other way.
  const from = (t: number, off: Vec3): Vec3 => {
    const p = vAdd(vAdd(origin, off), all.turn(vSub(seated, quatRotate(flip, intoBasket(t, piece.radius).strand))));
    if (t >= 1) return p;
    // On its way there the hand keeps it off the rock.
    const f = frameAt(p, turn);
    const deep = Math.max(0, ...Array.from({ length: 12 }, (_, i) => 0.012 - 0.013 * i).flatMap((y) => [-0.024, -0.012, 0, 0.012, 0.024].map((x) => 0.009 - room(f.point([x, y, 0])))));
    return vAdd(p, vScale(out, deep * (1 - smoothstep(0.7, 1, t))));
  };
  const ends = kind === "alpine" ? { gate: "wire", color: "#D8A52E" } as const : null;
  return {
    items: {
      [`${name}Top`]: { kind: "carabiner", biner: "offset-d", ...(ends ?? { gate: "straight" }) },
      [`${name}Bottom`]: { kind: "carabiner", biner: "offset-d", ...(ends ?? { gate: "bent", color: "#2E6CB5", gateColor: "#B8BCC1" }) },
    },
    strands: { [`${name}Sling`]: { look: kind === "alpine" ? "alpine" : "dogbone", closed: true }, ...(keeper.length && { [`${name}Keeper`]: { look: "keeper" as const } }) },
    hangs: (drive) =>
      hangs((p) => {
        const { t, off, push, slack } = drive(p);
        return { from: from(t, off), push: [push, 0], slack };
      }, { length: -low, side, out }),
    at(t, ropeGate, off, hang) {
      const open = intoBasket(t, piece.radius).gate;
      const at = from(t, off), f = frameAt(at, turn);
      // The hand holds the top one: only once it is let go does that swing too.
      const free = smoothstep(0.75, 1, t);
      // Swinging against the rock, it comes out along it.
      const [along, away] = hang.swing;
      let clear = 0;
      const plumb = swung([along, away], side, out);
      for (const y of [0.55, 0.7, 0.85, 1]) for (const x of [-0.02, 0, 0.02]) {
        const p = about(f.point([y > 0.6 ? 1.35 * x : x / 2, (low + 0.012) * y, 0]), at, plumb);
        clear = Math.max(clear, (0.0075 - room(p)) / (-low * y));
      }
      const swing = [along, away + Math.atan(clear)] as const;
      const held = swung([swing[0] * free, swing[1] * free], side, out), all = swung(swing, side, out);
      const pivot = about(f.point(upper), at, held);
      const g = frameAt(pivot, quatMul(all, turn));
      const point = (p: Vec3) => g.point(vSub(p, upper));
      const topAt = f.place(top);
      const { points, turned: twisted } = limp(loop, d.upperRod[1], d.lowerRod[1], web, hang.slack);
      const flat = (points: readonly Vec3[], by?: readonly number[]) => ({
        points: points.map((p) => point(quatRotate(turned(p), p))),
        across: points.map((p, i) => g.turn(quatRotate(turned(p), [Math.cos(by?.[i] ?? 0), 0, -Math.sin(by?.[i] ?? 0)]))),
      });
      // The lower one hangs from the end of the sling, by its own weight.
      const up: Vec3 = [0, web.give * hang.slack, 0], bar = point(vAdd(d.lowerRod, up)), tip = swung(hang.tip, side, out);
      const b = frameAt(about(point(vAdd(d.bottom.position, up)), bar, tip), quatMul(tip, quatMul(g.pose.orientation, d.bottom.orientation)));
      return {
        items: { [`${name}Top`]: { pose: { position: about(topAt.position, at, held), orientation: quatMul(held, topAt.orientation) }, params: [open, 0] }, [`${name}Bottom`]: { pose: b.pose, params: [ropeGate, 0] } },
        strands: { [`${name}Sling`]: flat(points, twisted), ...(keeper.length && { [`${name}Keeper`]: flat(keeper.map((p) => vAdd(p, up))) }) },
        grips: t >= 1 ? {} : { right: { ...grip(vAdd(f.point(vAdd(top.position, [0, -0.02, 0])), vScale(out, 0.012)), vScale(out, -1), [0, 1, 0], "clip"), phase: "clip the draw" } },
        low: { biner: b, seat: b.point(intoBasket(1, ROPE_RADIUS).strand) },
      };
    },
    biner,
    seat: biner.point(intoBasket(1, ROPE_RADIUS).strand),
  };
}

/** Kept off the rock by a sling that lies on it, and how short a bend it makes over an edge. */
const LIES = 0.004, EDGE = 5;
/** The way a string `long` goes that hangs from `from` with the rock in its way: straight to the edge that stands out the furthest, and on from there. Points a centimetre apart. */
function draped(from: Vec3, long: number, out: Vec3, room: (p: Vec3) => number): Vec3[] {
  const corners = [from];
  for (let left = long; left > 1e-6; ) {
    const a = corners[corners.length - 1];
    let slope = 0, drop = left;
    for (let y = 0.012; y < left; y += 0.004) {
      const stands = Math.max(...[-0.01, 0, 0.01].map((x) => LIES - room(vAdd(a, [x, -y, 0]))));
      if (stands / y > slope) [slope, drop] = [stands / y, y];
    }
    const way = vAdd([0, -drop, 0], vScale(out, slope * drop)), l = Math.hypot(...way);
    corners.push(vAdd(a, vScale(way, Math.min(1, left / l))));
    left -= l;
  }
  const line = resample(corners, Math.round(long / 0.01) + 1);
  return line.map((_, i) => {
    const r = Math.min(EDGE, i, line.length - 1 - i);
    let sum: Vec3 = [0, 0, 0];
    for (let k = -r; k <= r; k++) sum = vAdd(sum, line[i + k]);
    const p = vScale(sum, 1 / (2 * r + 1));
    return vAdd(p, vScale(out, Math.max(0, LIES - room(p))));
  });
}

/** A 60 cm sling at its full length on a piece over a ledge: across that and down over its edge, the lower carabiner hanging free under it. */
export function drapedDraw(name: string, piece: Placed, gate: 1 | -1, room: (p: Vec3) => number): Runner {
  const d = alpineDraw(1), out: Vec3 = [0, 0, 1], down: Vec3 = [0, -1, 0], x: Vec3 = [gate, 0, 0];
  const long = d.upperRod[1] - d.lowerRod[1], head = -d.upperRod[1];
  // The piece's own sling lies along the same line.
  const clipOf = (pull: Vec3) => piece.clipWhen?.(pull) ?? piece.clip;
  const thumb = vLerp(clipOf(down), clipOf([0, 1, 0]), 0.5);
  const first = (from: Vec3) => {
    const line = draped(from, head + long, out, room);
    return vNorm(vSub(line[6], line[0]));
  };
  const drawn = first(thumb), away = Math.atan2(drawn[2], -drawn[1]);
  const pull = (t: number): Vec3 => {
    const a = away * smoothstep(0.6, 1, t);
    return [0, -Math.cos(a), Math.sin(a)];
  };
  const loop = resample([...d.sling, d.sling[0]], 193).slice(0, -1);
  const web: Webbing = { ...LIMP, bow: [LIMP.bow[0], [0.9, -0.95, -0.3]] };
  const seated = intoBasket(1, piece.radius).strand;
  const hang = { side: vCross([0, 1, 0], out), out };
  const lay = (t: number, off: Vec3, slack: number) => {
    const bears = clipOf(pull(t)), bent = Math.atan2(pull(t)[2], -pull(t)[1]);
    // The top carabiner in the hand, its spine up the line of the pull.
    const y: Vec3 = [0, Math.cos(bent), -Math.sin(bent)], f = frameAt([0, 0, 0], quatFromBasis(x, y, vCross(x, y)));
    const flip = d.top.orientation, into = vSub(quatRotate(flip, seated), quatRotate(flip, intoBasket(t, piece.radius).strand));
    let at = vAdd(vAdd(vAdd(bears, vScale(y, piece.radius)), off), f.turn(into));
    if (t < 1) {
      const deep = Math.max(0, ...[0.012, -0.03, -0.06, -0.1].flatMap((h) => [-0.024, 0, 0.024].map((w) => 0.009 - room(vAdd(at, f.turn([w, h, 0]))))));
      at = vAdd(at, vScale(out, deep * (1 - smoothstep(0.7, 1, t))));
    }
    const top = frameAt(at, f.pose.orientation), rod = top.point(d.upperRod);
    const line = draped(rod, long, out, room), last = line.length - 1;
    const place = (p: Vec3): { at: Vec3; along: Vec3; z: Vec3 } => {
      const s = clamp((d.upperRod[1] - p[1]) / long) * last, i = Math.min(last - 1, Math.floor(s)), on = vLerp(line[i], line[i + 1], s - i);
      const tangent = (k: number) => vNorm(vSub(line[Math.min(last, k + 1)], line[Math.max(0, k - 1)]));
      const along = vNorm(vLerp(tangent(i), tangent(i + 1), s - i)), z = vCross(along, x);
      const past = p[1] > d.upperRod[1] ? d.upperRod[1] - p[1] : p[1] < d.lowerRod[1] ? d.lowerRod[1] - p[1] : 0;
      return { at: vAdd(on, vAdd(vScale(along, past), vAdd(vScale(x, p[0] - d.upperRod[0]), vScale(z, p[2])))), along, z };
    };
    const { points, turned } = limp(loop, d.upperRod[1], d.lowerRod[1], web, slack);
    const laid = points.map((p, i) => {
      const { at: q, along, z } = place(p);
      const clear = Math.max(0, 0.0012 - room(q));
      // Flat on the edge it lies over.
      return { p: vAdd(q, vScale(out, clear)), across: vNorm(vAdd(vScale(x, Math.cos(turned[i])), vScale(vCross(along, x), -Math.sin(turned[i])))), z };
    });
    return { top, bar: vAdd(line[last], [0, web.give * slack, 0]), laid };
  };
  const plumb = quatFromBasis(x, [0, 1, 0], vCross(x, [0, 1, 0]));
  const lowAt = (bar: Vec3, tip: Quat): Frame => {
    const turn = quatMul(tip, plumb);
    return frameAt(vAdd(bar, quatRotate(turn, vSub(d.bottom.position, d.lowerRod))), quatMul(turn, d.bottom.orientation));
  };
  const biner = lowAt(lay(1, [0, 0, 0], 0).bar, [0, 0, 0, 1]);
  return {
    items: Object.fromEntries(["Top", "Bottom"].map((k) => [name + k, { kind: "carabiner", biner: "offset-d", gate: "wire", color: "#D8A52E" } as const])),
    strands: { [`${name}Sling`]: { look: "alpine", closed: true } },
    pull,
    hangs: (drive) =>
      hangs((p) => {
        const { t, off, push, slack } = drive(p);
        return { from: lay(t, off, 0).top.pose.position, push: [push, 0], slack };
      }, { length: long, ...hang }),
    at(t, ropeGate, off, { swing, tip, slack }) {
      const { top, bar, laid } = lay(t, off, slack);
      // Only what hangs below the edge swings.
      const b = lowAt(bar, swung([swing[0] + tip[0], Math.max(0, swing[1] + tip[1])], hang.side, out));
      const hand = top.place(d.top);
      return {
        items: { [`${name}Top`]: { pose: hand, params: [intoBasket(t, piece.radius).gate, 0] }, [`${name}Bottom`]: { pose: b.pose, params: [ropeGate, 0] } },
        strands: { [`${name}Sling`]: { points: laid.map((q) => q.p), across: laid.map((q) => q.across) } },
        grips: t >= 1 ? {} : { right: { ...grip(vAdd(top.point(vAdd(d.top.position, [0, -0.02, 0])), vScale(out, 0.012)), vScale(out, -1), [0, 1, 0], "clip"), phase: "clip the draw" } },
        low: { biner: b, seat: b.point(intoBasket(1, ROPE_RADIUS).strand) },
      };
    },
    biner,
    seat: biner.point(intoBasket(1, ROPE_RADIUS).strand),
  };
}

/** The moments of clipping the rope: the hand comes up with it, in through the gate, and it is let go. */
const CLIP = { up: 0.45, in: 0.35 } as const;
export const clipGate = (t: number): number => (t > 0 ? intoBasket(clamp((t - CLIP.up) / CLIP.in), ROPE_RADIUS).gate : 0);
/** How the rope works on what it is clipped into: how far the hand pushes it over, against the gate, and how slack that leaves it. */
export function clipLoad(t: number): { push: number; slack: number } {
  const k = (t - CLIP.up) / CLIP.in;
  const press = smoothstep(0, 0.35, k) * smoothstep(0.75, 0.5, k);
  return { push: 0.16 * press, slack: (1 + 0.6 * press) * smoothstep(0.92, 0.8, t) };
}

/**
 * The rope being clipped, `t` 0 to 1: up from the harness, in through the
 * gate, over the basket. Its lower side comes from behind the carabiner, from
 * the wall and the second; the leader's side leaves in front. `ends`: three
 * points of each side as it comes to lie, where that is not down the wall.
 * `second`: where it comes from, where that is not from straight below.
 */
export function clipRope(t: number, { biner, seat }: Low, hip: Vec3, out: Vec3, room: (p: Vec3) => number, { ends, second }: { ends?: { back: readonly Vec3[]; front: readonly Vec3[] }; second?: Vec3 } = {}): { points: Vec3[]; gate: number; grips: Grips; ropeIn: Vec3; ropeOut: Vec3 } {
  const lift = easeInOut(t / CLIP.up), k = (t - CLIP.up) / CLIP.in;
  const { strand, gate } = intoBasket(clamp(k), ROPE_RADIUS);
  const there = biner.point(strand);
  const s = k < 0 ? vAdd(vLerp(hip, there, lift), vScale(out, 0.05 * Math.sin(Math.PI * lift))) : there;
  const settle = easeInOut((t - 0.8) / 0.2);
  // The second's side: down the rock from the carabiner, against it where it bulges.
  const from = second ? vNorm(vAdd(vNorm(vSub(second, seat)), [0, -0.25, 0])) : ([0, -1, 0] as Vec3);
  const down = (far: number, z: number): Vec3 => {
    const p = vAdd(vAdd(seat, vScale(from, far)), vScale(out, z));
    return vAdd(p, vScale(out, Math.max(0, ROPE_RADIUS + 0.002 - room(p))));
  };
  const behind = ends ? [...ends.back] : [down(0.13, -0.02), down(0.07, -0.016), vAdd(seat, vAdd([0, -0.014, 0], vScale(out, -0.0125)))];
  // The leader's side leaves in front, then falls away to the harness.
  const leaves = (p: Vec3, near: number): Vec3[] => {
    const way = vNorm(vAdd(vNorm(vSub(hip, p)), [0, -0.35, 0]));
    const off = vAdd(p, vScale(out, 0.0135));
    return [vAdd(off, [0, -0.012 * near, 0]), vAdd(vAdd(off, vScale(out, 0.007)), vScale(way, 0.045)), vAdd(vAdd(off, vScale(out, 0.007)), vScale(way, 0.095))];
  };
  const front = ends ? [...ends.front] : leaves(seat, 0.1);
  // While it is in the hand it hangs from it, a bight.
  const loose = (x: number, y: number, z: number): Vec3 => vAdd(s, vAdd([x, y, 0], vScale(out, z)));
  const held = [loose(0, -0.17, -0.03), loose(0, -0.09, -0.024), loose(0, -0.014, -0.0135), s, ...leaves(s, 1)];
  const ended = [...behind, seat, ...front];
  const line = catmullRom(held.map((p, i) => vLerp(p, ended[i], settle)), 49);
  // Its end turns to where it comes from.
  const turned = second ? fallingAway(line.toReversed(), 0.11, second, 0.04).reverse() : line;
  const points = turned.map((p) => vAdd(p, vScale(out, Math.max(0, ROPE_RADIUS + 0.001 - room(p)))));
  const letting = t >= 0.92;
  return {
    points,
    gate,
    ropeIn: points[0],
    ropeOut: points[points.length - 1],
    grips: letting ? {} : { right: { ...grip(vAdd(s, vScale(out, 0.02)), vScale(out, -1), [0, 1, 0], k < 0 ? "pull-rope" : "clip"), phase: "clip the rope" } },
  };
}
