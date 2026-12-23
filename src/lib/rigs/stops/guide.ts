/** The second is brought up: a plate in guide mode on the master point, the rope through it, the pull that shows it holds, and the slack lapped over the sling. */

import { carabinerBar, carabinerFramePath } from "@/lib/gear/carabiner";
import { PLATE, plateRope, plateUnder, ropeLocker } from "@/lib/gear/guidePlate";
import { clamp, easeInOut, lerp, quatAxisAngle, quatFromBasis, quatMul, quatRotate, smoothstep, vAdd, vCross, vDist, vDot, vLerp, vNorm, vScale, vSub } from "@/lib/gear/math";
import { grip } from "@/lib/gear/timeline";
import type { GripPoint, Vec3 } from "@/lib/gear/types";
import { frameAt, type ItemSpec, type ItemState, type StrandSpec, type StrandState } from "../model";
import { bring, resample } from "./common";
import { hookOver } from "./lastBelay";

export type GuidePhase = "hang" | "lockPlate" | "feed" | "clipRope" | "lockRope" | "test" | "take";

const R = 0.00475;
const DOWN: Vec3 = [0, -1, 0];
/** Rope gained by one pull of the brake hand, and pulls to a lap over the sling. */
const PULL = 0.2, PER_LAP = 2;
/** Where the brake hand waits below the lip, and how much of the second's strand is drawn. */
const HOLDS = 0.09, BELOW = 0.36;
/** From the middle of the sling to the middle of a rope lying on it, and to one hanging beside it. */
const OVER = R + 0.0045, BESIDE_IT = R + 0.011;
/** Where on the sling the laps lie, from the carabiner down, and how far apart. */
const LAPS = { from: 0.5, step: 0.1 };

export const GUIDE_ITEMS: Record<string, ItemSpec> = {
  plate: { kind: "guide-plate" },
  plateLocker: { kind: "carabiner", biner: "offset-d", gate: "screwgate" },
  ropeLocker: { kind: "carabiner", biner: "offset-d", gate: "screwgate" },
};
export const GUIDE_STRANDS: Record<string, StrandSpec> = { rope: { look: "rope" } };

export interface GuideFrame {
  items: Record<string, ItemState>;
  strands: Record<string, StrandState>;
  grips: { left?: GripPoint; right?: GripPoint };
  ropeIn: Vec3 | null;
  ropeOut: Vec3 | null;
}

export interface GuideSite {
  /** Middle of the bar its locker hangs by, in the master point. */
  bar: Vec3;
  /** Out of the rock, there. */
  out: Vec3;
  room: (p: Vec3) => number;
  hip: Vec3;
  /** Where things come up from. */
  pocket: Vec3;
  /** Down the climber's sling, 0 at its carabiner, 1 at the harness. */
  sling: (t: number) => Vec3;
  /** Share of a move that goes on bringing the thing up from the harness. */
  fetch: number;
  /** Pulls of the brake strand. */
  pulls: number;
}

/** Share of fetching the bight in which the hand comes to it. */
const TAKEN = 0.5;

export function guidePlate({ bar, out, room, hip, pocket, sling, fetch: FETCH, pulls }: GuideSite) {
  const flat = vNorm([out[0], 0, out[2]]), side = vCross([0, 1, 0], flat);
  const upright = quatFromBasis(side, [0, 1, 0], flat);
  const narrow = carabinerBar("offset-d", "narrow").centre, wide = carabinerBar("offset-d", "wide").centre;
  const plateAt = plateUnder(vSub(wide, narrow));
  // Plumb, or resting on what bulges below.
  const shape: Vec3[] = [
    ...carabinerFramePath("offset-d", 20).map((p) => vSub(p, narrow)),
    ...[-1, 1].flatMap((x) => [-1, 1].map((y): Vec3 => vAdd(plateAt, [x * PLATE.body[0], y * PLATE.body[1], -PLATE.body[2]]))),
    ...((l) => carabinerFramePath("offset-d", 20).map((p) => vAdd(plateAt, vAdd(l.position, quatRotate(l.orientation, p)))))(ropeLocker(1, 0).pose),
  ];
  let tilt = 0;
  const turnBy = (a: number) => quatMul(upright, quatAxisAngle([1, 0, 0], -a));
  while (tilt < 0.9 && shape.some((p) => room(vAdd(bar, quatRotate(turnBy(tilt), p))) < 0.009)) tilt += 0.02;
  const turn = turnBy(tilt);
  const hung = frameAt(bar, turn);
  const plate = frameAt(hung.point(plateAt), turn);
  const clear = (p: Vec3): Vec3 => vAdd(p, vScale([0, 0, 1], Math.max(0, R + 0.002 - room(p))));
  const laps = Math.ceil(pulls / PER_LAP);
  /** Along the sling, and the side of it that is up. */
  const run = vNorm(vSub(sling(1), sling(0)));
  const front = vNorm(vSub([0, 1, 0], vScale(run, run[1])));
  /** The rope laid on the sling there. */
  const over = (k: number) => vAdd(sling(LAPS.from + LAPS.step * k), vScale(front, OVER));

  const rope = (locked: number, ahead: number, off: Vec3, held: number, taken: number): { points: Vec3[]; brake: Vec3; load: Vec3 } => {
    const through = plateRope(locked, ahead).points.map((p) => vAdd(plate.point(p), off));
    const lip = through[0], top = through[through.length - 1];
    // Down over the brake strand and away to the second.
    const down = Array.from({ length: 12 }, (_, i) => clear(vAdd(top, [0, (-BELOW * (i + 1)) / 12, 0])));
    const way = vNorm(vAdd(vAdd(vScale(side, -0.35), DOWN), vScale(flat, 0.1)));
    const hand = vAdd(lip, vScale(way, held));
    // Slack from the hand to the sling, and the laps on it.
    const start = over(0), sag = Math.max(0.05, 0.35 * vDist(hand, start));
    const c1 = vAdd(hand, vScale(way, sag)), c2 = vAdd(start, [0, 0.3 * sag, 0]);
    const slack = Array.from({ length: 16 }, (_, i): Vec3 => {
      const t = (i + 1) / 16, u = 1 - t;
      return vAdd(vAdd(vScale(hand, u ** 3), vScale(c1, 3 * u * u * t)), vAdd(vScale(c2, 3 * u * t * t), vScale(start, t ** 3)));
    });
    const lying: Vec3[] = [];
    for (let k = 0; k < laps; k++) {
      const [a, b] = [over(k), over(k + 1)], deep = Math.max(0, Math.min(PER_LAP * PULL, taken - k * PER_LAP * PULL)) / 2;
      const away = vScale(vNorm(vCross(DOWN, vSub(b, a))), k % 2 ? -1 : 1);
      for (let i = 1; i <= 16; i++) {
        const u = i / 16;
        const p = vAdd(vLerp(a, b, smoothstep(0.3, 0.7, u)), vAdd([0, -deep * (1 - Math.abs(2 * u - 1) ** 3), 0], vScale(away, 0.014 * Math.min(1, deep / 0.04) * Math.sqrt(Math.sin(Math.PI * u)))));
        lying.push(clear(p));
      }
    }
    const last = over(laps), away = vScale(vCross(run, front), BESIDE_IT);
    // Off the sling to one side, and down to the tie-in beside it.
    const home = resample([last, vAdd(vAdd(sling(LAPS.from + LAPS.step * laps + 0.05), away), vScale(front, OVER)), vAdd(sling(0.97), away)], 8).slice(1);
    const back = resample([lip, hand], 5).slice(1);
    return { points: [...home.map(clear).reverse(), ...lying.reverse(), ...slack.map(clear).reverse(), ...back.map(clear).reverse(), ...through, ...down], brake: hand, load: vAdd(top, [0, -HOLDS, 0]) };
  };

  const into = vScale(flat, -1);
  const at = (on: (n: GuidePhase) => number): GuideFrame | null => {
    if (on("hang") <= 0) return null;
    const { strand, gate } = hookOver("offset-d", clamp((on("hang") - FETCH) / (1 - FETCH)));
    const off = vAdd(bring(pocket, bar, on("hang") / FETCH), hung.turn(vSub(narrow, strand)));
    const body = frameAt(vAdd(hung.point(vScale(narrow, -1)), off), turn);
    const f: GuideFrame = {
      items: { plateLocker: { pose: body.pose, params: [gate, easeInOut(on("lockPlate"))] }, plate: { pose: { position: vAdd(plate.pose.position, off), orientation: turn } } },
      strands: {},
      grips: {},
      ropeIn: null,
      ropeOut: null,
    };
    if (on("hang") < 1) f.grips = { right: { ...grip(body.point([-0.012, -0.012, 0]), into, [0, 1, 0], "clip"), phase: "hang the plate" } };
    else if (on("lockPlate") < 1) f.grips = { right: { ...grip(body.point([0.022, -0.004, 0.006]), into, [0, 1, 0], "grip"), phase: "lock" } };
    if (on("feed") <= 0) return f;

    const feed = on("feed"), clip = on("clipRope");
    const pushed = easeInOut((feed - FETCH) / (1 - FETCH));
    // Pushed on a little to make room for the locker, then drawn up to it.
    const ahead = lerp(0.075, -0.006, pushed) + 0.006 * smoothstep(0.8, 1, clip);
    const front = plate.point([PLATE.slot.at, 0, 0.09]);
    // It waits there for the hand.
    const up = bring(pocket, front, clamp((feed / FETCH - TAKEN) / (1 - TAKEN)));
    // Pulled on, it bites; the brake hand frees it again to take in.
    const locked = smoothstep(0, 0.35, on("test")) * (1 - smoothstep(0, 0.05, on("take")));
    const all = on("take") * pulls, done = Math.min(pulls, Math.floor(all)), stroke = all - done;
    const back = smoothstep(0, 0.42, stroke), pull = smoothstep(0.42, 1, stroke);
    const taken = (done + pull) * PULL;
    const low = done ? PULL : 0;
    const held = HOLDS + (done >= pulls ? PULL : low * (1 - back) + PULL * pull);
    const r = rope(locked, ahead, up, held, taken);
    f.strands.rope = { points: r.points };
    f.ropeOut = r.points[0];
    f.ropeIn = r.points[r.points.length - 1];
    if (feed < 1 || (clip > 0 && clip < 0.75)) {
      // Both strands of the bight, just in front of the plate; while the other hand clips it, this one keeps it there.
      const g = { ...grip(vAdd(plate.point([PLATE.slot.at, -0.012, Math.max(0.03, ahead + 0.03)]), up), into, [0, 1, 0], "clip"), phase: "feed the bight" };
      f.grips = feed < 1 ? { right: g } : { left: g };
    }
    if (clip > 0) {
      const l = ropeLocker(clamp((clip - FETCH) / (1 - FETCH)), locked), whole = plate.place(l.pose);
      const from = bring(pocket, whole.position, clip / FETCH);
      // Up beside the plate, not through it.
      const beside = vScale(side, 0.07 * Math.sin(Math.PI * smoothstep(0, 1, clip / FETCH)));
      const here = frameAt(vAdd(whole.position, vAdd(from, beside)), whole.orientation);
      f.items.ropeLocker = { pose: here.pose, params: [l.gate, easeInOut(on("lockRope"))] };
      // By the end that comes out beside the plate.
      if (clip < 1) f.grips.right = { ...grip(here.point([-0.004, 0.036, 0]), into, [0, 1, 0], "clip"), phase: "clip the rope" };
      else if (on("lockRope") < 1) f.grips.right = { ...grip(here.point([0.022, 0.004, 0.006]), into, [0, 1, 0], "grip"), phase: "lock" };
    }
    if (on("lockRope") >= 1) {
      const brake = { ...grip(r.brake, into, DOWN, "grip"), phase: on("take") > 0 ? "take in" : "hold the brake strand" };
      const testing = on("take") <= 0;
      const drawn = testing ? 0.03 * smoothstep(0, 0.35, on("test")) : 0.03 * (1 - smoothstep(0, 0.05, on("take"))) - 0.05 * (done >= pulls ? 0 : pull * (1 - smoothstep(0.9, 1, stroke)));
      f.grips = { left: brake, right: { ...grip(vAdd(r.load, vScale(DOWN, drawn)), into, DOWN, testing ? "pull-rope" : "grip"), phase: testing ? "pull to test" : "take in" } };
    }
    return f;
  };
  return { at, plate, tilt, top: vDot(vSub(bar, plate.pose.position), [0, 1, 0]) };
}
