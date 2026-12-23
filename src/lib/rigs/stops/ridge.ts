/** Along the ridge: a sling over a block, and a cam in the side of one. */

import { ROPE_RADIUS } from "@/lib/gear/draw";
import { HORN_PHASES, hornPlacement, hornRock, type HornPhase } from "@/lib/gear/horn";
import { easeInOut, quatAxisAngle, quatMul, smoothstep, vAdd, vDot, vNorm, vScale, vSub } from "@/lib/gear/math";
import { WEBBING } from "@/lib/gear/sling";
import type { Vec3 } from "@/lib/gear/types";
import type { CrackFeature } from "@/lib/scene/face";
import { captureBoulder, getRidge, ridgePlan } from "@/lib/scene/placements";
import type { RidgeHornFeature } from "@/lib/scene/ridge";
import { frameAt, type Frame, type Moment, type Stop } from "../model";
import { along, bring, finished, hipOf, moved, phasesOf } from "./common";
import { LAYOUT, eyeAt } from "./eyes";
import { clipGate, clipLoad, clipRope, hangDraw, intoBasket, placeCam } from "./wall";

const feature = (id: string) => ridgePlan(LAYOUT.leads.length).sites.find((s) => s.id === id)!.feature;
/** How far the carabiner turns from flat to the rock towards the way on. */
const TURNED = 0.8;
/** And how far the pull towards the climber lifts it off. */
const LEAN = 0.38;

/** A frame at a rock: z out of it, y up. */
const facing = (at: Vec3, normal: Vec3): Frame => frameAt(at, quatAxisAngle([0, 1, 0], Math.atan2(normal[0], normal[2])));
/** The rope's leader end, straight from the carabiner to the harness. */
const toHarness = (seat: Vec3, through: Vec3, hip: Vec3): Vec3[] => {
  const way = vNorm(vSub(hip, seat));
  return [vAdd(seat, vScale(through, 0.0125)), vAdd(vAdd(seat, vScale(through, 0.03)), vScale(way, 0.02)), vAdd(vAdd(seat, vScale(through, 0.034)), vScale(way, 0.09))];
};

export function slungHorn(): Stop {
  const id = "ridge-placement-1";
  const f = feature(id) as RidgeHornFeature;
  const horn = getRidge().hornShapeOf(f.id), solid = hornRock(horn);
  const rock = facing(f.sling.centre, f.normal);
  const { eye, yaw } = eyeAt(id);
  const hip = hipOf(eye, yaw);
  const side = vDot(vSub(hip, rock.pose.position), rock.turn([1, 0, 0])) >= 0 ? 1 : -1;
  const phase = phasesOf<HornPhase | "bring" | "rope">([["bring", 1], ["raise", 2], ["drop", 2.6], ["settle", 2.4], ["tension", 1.3], ["rope", 5]]);
  // From where they stand, a little below its top.
  const toss = { hands: [0.12 * side, 0.12, 0.42] as Vec3 };
  const end = hornPlacement(1, { horn }).state;
  if (!end.fit.fits || !end.carabiner) throw new Error("No sling goes round the block");
  const carabiner = end.carabiner;
  // The bar it hangs by.
  const bar: Vec3 = [carabiner.position[0], Math.min(...end.sling.map((p) => p[1])) + WEBBING.dyneema.b, carabiner.position[2]];
  const at = (progress: number): Moment => {
    const on = phase.at(progress);
    const s = hornPlacement(along(HORN_PHASES, on), { horn, toss });
    const turned = easeInOut(on("rope") / 0.4);
    const spin = quatAxisAngle([0, 1, 0], side * TURNED * turned);
    // The sling twists with the carabiner over its last hand's breadth.
    const share = (p: Vec3) => (turned > 0 ? 1 - smoothstep(0.02, 0.24, p[1] - bar[1]) : 0);
    const twist = (p: Vec3) => quatAxisAngle([0, 1, 0], side * TURNED * turned * share(p));
    const about = (p: Vec3): Vec3 => {
      const w = share(p);
      if (!w) return p;
      const q = vAdd(bar, frameAt([0, 0, 0], twist(p)).turn(vSub(p, bar)));
      return w < 1 ? solid.push(q, WEBBING.dyneema.b + 0.0012) : q;
    };
    const pose = turned > 0 ? { position: vAdd(bar, frameAt([0, 0, 0], quatMul(spin, quatAxisAngle([1, 0, 0], -LEAN * turned))).turn(vSub(carabiner.position, bar))), orientation: quatMul(spin, quatAxisAngle([1, 0, 0], -LEAN * turned)) } : s.state.carabiner!;
    // Its gate is on the side away from the way on.
    const flip = side > 0 ? quatAxisAngle([0, 1, 0], Math.PI) : ([0, 0, 0, 1] as const);
    const hung = rock.place(pose);
    const body = flipped(hung.position, hung.orientation, flip, frameAt(hung.position, hung.orientation).point(vSub(bar, carabiner.position)));
    const m: Moment = {
      items: { biner: { pose: body.pose, params: [0, 0] } },
      strands: { sling: { points: s.state.sling.map((p) => rock.point(about(p))), across: s.state.slingAcross.map((a, i) => rock.turn(frameAt([0, 0, 0], twist(s.state.sling[i])).turn(a))) }, rope: null },
      grips: rock.grips(s.grips),
      ropeIn: null,
      ropeOut: null,
    };
    if (on("bring") < 1) return moved(m, bring(hip, rock.point(toss.hands), on("bring")));
    if (on("rope") <= 0) return m;
    const seat = body.point(intoBasket(1, ROPE_RADIUS).strand);
    const through = vScale(body.turn([0, 0, 1]), side > 0 ? -1 : 1);
    // Up onto what it lies on; not onto the top of the block it hangs beside.
    const ground = (p: Vec3): Vec3 => [p[0], Math.max(p[1], getRidge().heightAt(p[0], p[2]) + ROPE_RADIUS + 0.002), p[2]];
    const out = rock.turn([0, 0, 1]);
    // From the second, by way of the boulder behind: along the ground, up to the carabiner's far side.
    const back = vSub(captureBoulder().position, seat), way = vNorm([back[0], 0, back[2]]), far = vAdd(seat, vScale(through, -0.0125));
    const from = (d: number) => ground(vAdd(far, vAdd(vScale(way, d), [0, -0.35 * d, 0])));
    const rope = clipRope(on("rope"), { biner: body, seat }, hip, out, () => 1, { ends: { back: [from(0.2), from(0.09), vAdd(far, [0, -0.002, 0])], front: toHarness(seat, through, hip).map(ground) }, second: captureBoulder().position });
    m.strands.rope = { points: rope.points.map(ground) };
    m.items.biner = { pose: body.pose, params: [rope.gate, 0] };
    m.grips = rope.grips;
    m.ropeIn = ground(rope.ropeIn);
    m.ropeOut = ground(rope.ropeOut);
    return m;
  };
  return finished({ id, origin: rock.point([0, -0.5, 0.2]), items: { biner: { kind: "carabiner", biner: "offset-d", gate: "straight" } }, strands: { sling: { look: "dyneema", closed: true }, rope: { look: "rope" } }, at });
}
/** Turned half round about its own long axis, which goes through `bar`. */
function flipped(position: Vec3, orientation: Frame["pose"]["orientation"], flip: readonly [number, number, number, number], bar: Vec3): Frame {
  const now = frameAt(position, orientation);
  const [x, y, z] = [vSub(bar, position)].map((d): Vec3 => [vDot(d, now.turn([1, 0, 0])), vDot(d, now.turn([0, 1, 0])), vDot(d, now.turn([0, 0, 1]))])[0];
  const turned = frameAt([0, 0, 0], quatMul(orientation, [...flip]));
  return frameAt(vSub(bar, turned.turn([x, y, z])), turned.pose.orientation);
}

export function ridgeCam(): Stop {
  const id = "ridge-placement-2";
  const f = feature(id) as CrackFeature;
  const rock = facing(f.position as Vec3, f.normal as Vec3);
  const { eye, yaw } = eyeAt(id);
  const hip = hipOf(eye, yaw);
  const side = vDot(vSub(hip, f.position as Vec3), rock.turn([1, 0, 0])) >= 0 ? 1 : -1;
  const out = rock.turn([0, 0, 1]);
  // The face it is in stands plumb.
  const room = (p: Vec3) => vDot(vSub(p, f.position as Vec3), out);
  const cam = placeCam("cam", "cam-30", { frame: rock, width: f.width });
  const runner = hangDraw("draw", "twisted", { ...cam, through: out }, side > 0 ? -1 : 1, room, Math.atan2(out[0], out[2]) + side * TURNED);
  const through = vScale(runner.biner.turn([0, 0, 1]), side > 0 ? -1 : 1), seat = runner.seat;
  const ends = (seat: Vec3) => {
    const at3 = (a: number, y: number) => vAdd(seat, vAdd([0, y, 0], vScale(through, a)));
    return { back: [at3(-0.03, -0.17), at3(-0.024, -0.085), at3(-0.0125, -0.014)], front: toHarness(seat, through, hip) };
  };
  const { at: phases } = phasesOf([["bring", 1.2], ["place", 7], ["fetch", 1.8], ["hook", 1.8], ["rope", 5]]);
  const second = feature("ridge-placement-1").position as Vec3;
  const hang = runner.hangs((p) => {
    const on = phases(p), { push, slack } = clipLoad(on("rope"));
    return { t: on("hook"), off: bring(hip, cam.clip, on("fetch")), push: side * push, slack };
  });
  const at = (progress: number): Moment => {
    const on = phases(progress);
    const p = cam.at(on("place"));
    const m: Moment = { items: { ...p.items, drawTop: null, drawBottom: null }, strands: { drawSling: null, drawKeeper: null, rope: null }, grips: p.grips, ropeIn: null, ropeOut: null };
    if (on("bring") < 1) return moved(m, bring(hip, p.grips.right?.position ?? cam.clip, on("bring")));
    if (on("fetch") <= 0) return m;
    const d = runner.at(on("hook"), clipGate(on("rope")), bring(hip, cam.clip, on("fetch")), hang(progress));
    const rope = on("rope") > 0 ? clipRope(on("rope"), d.low, hip, through, () => 1, { ends: ends(d.low.seat), second }) : null;
    Object.assign(m.items, d.items);
    Object.assign(m.strands, d.strands);
    m.grips = d.grips;
    if (rope) {
      m.strands.rope = { points: rope.points };
      m.grips = rope.grips;
      m.ropeIn = rope.ropeIn;
      m.ropeOut = rope.ropeOut;
    }
    return m;
  };
  return finished({ id, origin: seat, items: { ...cam.items, ...runner.items }, strands: { ...runner.strands, rope: { look: "rope" } }, at });
}
