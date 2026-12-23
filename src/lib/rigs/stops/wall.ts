/** Pieces on the climbed walls, each fitted to the face as it is there, and what is clipped to them. */

import { camSize, camDims } from "@/lib/gear/cam";
import { ROPE_RADIUS, alpineDraw, sportDraw } from "@/lib/gear/draw";
import { HEX_CORD, hexSize } from "@/lib/gear/hex";
import { ICE_SCREW, iceScrewPoints, iceScrewSize } from "@/lib/gear/iceScrew";
import { DEG, easeInOut, lerp, quatAxisAngle, quatFromBasis, quatMul, quatRotate, smoothstep, vAdd, vCross, vDot, vLerp, vNorm, vScale, vSub } from "@/lib/gear/math";
import { nutPoints, nutSize } from "@/lib/gear/nut";
import { CLIP_PHASES, camPlacement, iceScrewPlacement, nutPlacement, ropeClip } from "@/lib/gear/placements";
import { hexPlacement } from "@/lib/gear/hex";
import { stitchedLoop, WEBBING } from "@/lib/gear/sling";
import { grip } from "@/lib/gear/timeline";
import { tricamDims, tricamPlacement, tricamSize } from "@/lib/gear/tricam";
import { catmullRom } from "@/lib/gear/tube";
import type { Grips, Pose, Quat, Vec3 } from "@/lib/gear/types";
import { getFace } from "@/lib/scene/climbView";
import { onStage, wallRise, wallSetback } from "@/lib/scene/face";
import { frameAt, type Frame, type ItemSpec, type ItemState, type StrandSpec, type StrandState } from "../model";
import { resample } from "./common";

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
    holds: { along: spot.frame.turn([0, -1, 0]), within: 42 * DEG },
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
export function iceNear(u0: number, v0: number, reach: number, away: readonly IceSpot[] = []): IceSpot | null {
  const face = getFace();
  let best: (IceSpot & { worth: number }) | null = null;
  for (let u = u0 - reach; u <= u0 + reach + 1e-9; u += 0.03)
    for (let v = v0 - reach; v <= v0 + reach + 1e-9; v += 0.03) {
      const thickness = face.iceThicknessAt(u, v);
      if (thickness < 0.12 || face.ice.quietAt(u, v) < 0.6) continue;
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
/** The longest screw with ice left behind it. */
export const screwFor = ({ thickness }: IceSpot): string => [22, 19, 16, 13, 10].find((l) => l / 100 <= thickness - 0.015)?.toString() ?? "10";

export function placeScrew(name: string, spot: IceSpot): Placed {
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
      const f = iceScrewPlacement(size, t);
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

export type DrawKind = "sport" | "alpine" | "twisted";

export interface Runner {
  items: Record<string, ItemSpec>;
  strands: Record<string, StrandSpec>;
  /** `t` 0 to 1: its top carabiner goes onto the piece. `ropeGate`: of the other one. */
  at(t: number, ropeGate: number, off: Vec3): { items: Record<string, ItemState>; strands: Record<string, StrandState>; grips: Grips };
  /** The rope-end carabiner once it hangs: its frame, and the rope's seat in it. */
  biner: Frame;
  seat: Vec3;
}

/**
 * A draw hanging from a piece: plumb, or as far off plumb as the rock under it
 * needs. `gate` is the side its gates face, -1 left; `yaw` turns it to face
 * along the rope.
 */
export function hangDraw(name: string, kind: DrawKind, piece: Pick<Placed, "clip" | "radius" | "through">, gate: 1 | -1, room: (p: Vec3) => number, yaw = 0): Runner {
  const d = kind === "alpine" ? alpineDraw(0) : sportDraw();
  const face = quatMul(quatAxisAngle([0, 1, 0], yaw), quatAxisAngle([0, 1, 0], gate < 0 ? Math.PI : 0));
  const out = quatRotate(quatAxisAngle([0, 1, 0], yaw), [0, 0, 1]);
  // Lean out over whatever bulges below.
  let slope = 0;
  const low = d.ropeSeat[1] - 0.012;
  for (let i = 4; i <= 40; i++) {
    const y = (low * i) / 40, need = i > 30 ? 0.022 : 0.012;
    for (const x of [-0.02, 0, 0.02]) {
      const p = vAdd(piece.clip, [x, y, 0]);
      slope = Math.max(slope, (need - room(p)) / -y);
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
  const sling = twist ? resample([...d.sling, d.sling[0]], 97).slice(0, -1) : [];
  const keeper = twist ? resample(d.sling.filter((p) => p[1] < d.lowerRod[1] + 0.012), 24) : [];
  const biner = frameAt(...Object.values(all.place(d.bottom)) as [Vec3, Quat]);
  const seated = quatRotate(flip, intoBasket(1, piece.radius).strand);
  return {
    items: twist
      ? { [`${name}Top`]: { kind: "carabiner", biner: "offset-d", gate: "straight" }, [`${name}Bottom`]: { kind: "carabiner", biner: "offset-d", gate: "bent", color: "#2E6CB5", gateColor: "#B8BCC1" } }
      : { [name]: kind === "alpine" ? { kind: "alpine-draw", extend: 0 } : { kind: "sport-draw" } },
    strands: twist ? { [`${name}Sling`]: { look: "dogbone", closed: true }, [`${name}Keeper`]: { look: "keeper" } } : {},
    at(t, ropeGate, off) {
      const { strand, gate: open } = intoBasket(t, piece.radius);
      // The piece stays: the draw moves the other way.
      const shift = vAdd(off, all.turn(vSub(seated, quatRotate(flip, strand))));
      const f = frameAt(vAdd(origin, shift), turn);
      const flat = (points: readonly Vec3[]) => ({ points: points.map((p) => f.point(quatRotate(turned(p), p))), across: points.map((p) => f.turn(quatRotate(turned(p), [1, 0, 0]))) });
      return {
        items: twist
          ? { [`${name}Top`]: { pose: f.place(top), params: [open, 0] }, [`${name}Bottom`]: { pose: f.place(d.bottom), params: [ropeGate, 0] } }
          : { [name]: { pose: f.pose, params: [open, ropeGate] } },
        strands: twist ? { [`${name}Sling`]: flat(sling), [`${name}Keeper`]: flat(keeper) } : {},
        grips: t >= 1 ? {} : { right: { ...grip(vAdd(f.point(vAdd(top.position, [0, -0.02, 0])), vScale(out, 0.012)), vScale(out, -1), [0, 1, 0], "clip"), phase: "clip the draw" } },
      };
    },
    biner,
    seat: biner.point(intoBasket(1, ROPE_RADIUS).strand),
  };
}

/**
 * The rope being clipped, `t` 0 to 1: up from the harness, in through the
 * gate, over the basket. Its lower side comes from behind the carabiner, from
 * the wall and the second; the leader's side leaves in front. `ends`: three
 * points of each side as it comes to lie, where that is not down the wall.
 */
export function clipRope(t: number, { biner, seat }: Pick<Runner, "biner" | "seat">, hip: Vec3, out: Vec3, room: (p: Vec3) => number, ends?: { back: readonly Vec3[]; front: readonly Vec3[] }): { points: Vec3[]; gate: number; grips: Grips; ropeIn: Vec3; ropeOut: Vec3 } {
  const lift = easeInOut(t / 0.45), k = (t - 0.45) / 0.35;
  const { strand, gate } = intoBasket(Math.min(1, Math.max(0, k)), ROPE_RADIUS);
  const there = biner.point(strand);
  const s = k < 0 ? vAdd(vLerp(hip, there, lift), vScale(out, 0.05 * Math.sin(Math.PI * lift))) : there;
  const settle = easeInOut((t - 0.8) / 0.2);
  // Down the rock from the carabiner: against it where it bulges.
  const down = (y: number, z: number): Vec3 => {
    const p = vAdd(seat, vAdd([0, y, 0], vScale(out, z)));
    return vAdd(p, vScale(out, Math.max(0, ROPE_RADIUS + 0.002 - room(p))));
  };
  const behind = ends ? [...ends.back] : [down(-0.17, -0.02), down(-0.085, -0.016), down(-0.014, -0.0125)];
  const front = ends ? [...ends.front] : [vAdd(seat, vAdd([0, -0.001, 0], vScale(out, 0.0125))), vAdd(seat, vAdd([0, -0.016, 0], vScale(out, 0.03))), vAdd(seat, vAdd([0, -0.045, 0], vScale(out, 0.05)))];
  // While it is in the hand it hangs from it, a bight.
  const loose = (x: number, y: number, z: number): Vec3 => vAdd(s, vAdd([x, y, 0], vScale(out, z)));
  const held = [loose(0, -0.17, -0.03), loose(0, -0.09, -0.024), loose(0, -0.014, -0.0135), s, loose(0, -0.012, 0.0135), loose(0, -0.05, 0.03), loose(0, -0.1, 0.045)];
  const ended = [...behind, seat, ...front];
  const points = catmullRom(held.map((p, i) => vLerp(p, ended[i], settle)), 49);
  const letting = t >= 0.92;
  return {
    points,
    gate,
    ropeIn: points[0],
    ropeOut: points[points.length - 1],
    grips: letting ? {} : { right: { ...grip(vAdd(s, vScale(out, 0.02)), vScale(out, -1), [0, 1, 0], k < 0 ? "pull-rope" : "clip"), phase: "clip the rope" } },
  };
}
