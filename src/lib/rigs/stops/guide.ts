/** The second is brought up: a plate in guide mode on the master point, the rope through it, the pull that shows it holds, and the slack that falls away below. */

import { carabinerBar, carabinerFramePath } from "@/lib/gear/carabiner";
import { PLATE, plateRope, plateUnder, ropeLocker } from "@/lib/gear/guidePlate";
import { clamp, easeInOut, lerp, quatAxisAngle, quatFromBasis, quatMul, quatRotate, smoothstep, vAdd, vCross, vDot, vLerp, vNorm, vScale, vSub } from "@/lib/gear/math";
import { pathLength } from "@/lib/gear/figureEight";
import { lengths, pointsAt } from "@/lib/gear/taut";
import { grip } from "@/lib/gear/timeline";
import type { GripPoint, Vec3 } from "@/lib/gear/types";
import { frameAt, type ItemSpec, type ItemState, type StrandSpec, type StrandState } from "../model";
import { bring } from "./common";
import { hookOver } from "./lastBelay";

export type GuidePhase = "hang" | "lockPlate" | "feed" | "clipRope" | "lockRope" | "test" | "take";

const R = 0.00475;
const DOWN: Vec3 = [0, -1, 0];
/** Rope gained by one pull of the brake hand. */
const PULL = 0.15;
/** Where the brake hand waits below the lip, and how much of the second's strand is drawn. */
const HOLDS = 0.09, BELOW = 0.36;
/** The slack hangs plumb from the brake hand, down past the lower edge of the picture, where the leader's own rope takes over:
 *  so much of it below the lip before the first pull, and what each one takes in goes down with it. */
const HANGS = 0.8;
/** It has a little bend left in it from the coil: so far to a side, and over how much rope from one side to the other; below the hand it is plumb in this much. */
const SET = { by: 0.006, over: 0.23 }, PLUMB = 0.06;
/** How far the brake strand goes aside, round the second's. */
const ASIDE = 0.048;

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
  /** Where things come up from. */
  pocket: Vec3;
  /** Share of a move that goes on bringing the thing up from the harness. */
  fetch: number;
  /** Pulls of the brake strand. */
  pulls: number;
}

/** Share of fetching the bight in which the hand comes to it. */
const TAKEN = 0.5;
/** The hand that keeps the bight there while the other clips it has both its strands this far below the lip. */
const GATHERED = 0.045;
/** The same line in bends as wide as the rope's own stiffness gives it, still off the rock (`buried`: how deep a point is). It leaves the plate as it did. */
function eased(line: readonly Vec3[], buried: (p: Vec3) => number): Vec3[] {
  const n = line.length;
  let p = pointsAt(line, Array.from({ length: n }, (_, i) => i / (n - 1)));
  const s = lengths(p);
  for (let k = 0; k < 40; k++) {
    if (k % 10 === 5) {
      const off = p.map((q) => buried(vSub(q, [0, 0, 0.003])));
      p = p.map((q, i) => [q[0], q[1], q[2] + off.reduce((m, d, j) => (d > m ? Math.max(m, d * (1 - smoothstep(0, 0.07, Math.abs(s[j] - s[i])))) : m), 0)]);
    }
    p = p.map((q, i) => (i > 0 && i < n - 1 ? vLerp(q, vLerp(p[i - 1], p[i + 1], 0.5), 0.5 * smoothstep(0.03, 0.1, s[i])) : q));
  }
  return p;
}

export function guidePlate({ bar, out, room, pocket, fetch: FETCH, pulls }: GuideSite) {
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
  const buried = (p: Vec3) => Math.max(0, R + 0.002 - room(p));
  const clear = (p: Vec3): Vec3 => vAdd(p, [0, 0, buried(p)]);
  /** The way of the brake strand, `d` metres down from the lip. */
  const braked = (d: number): Vec3 => vAdd(vAdd(vScale(side, (-ASIDE * d * d) / (d * d + 0.0036)), vScale(DOWN, d)), vScale(flat, 0.1 * d));
  /** The rope through the plate: `held`, where the brake hand has it below the lip, and `taken`, what has come through so far. */
  const rope = (locked: number, ahead: number, off: Vec3, held: number, taken: number): { points: Vec3[]; brake: Vec3; load: Vec3; both: Vec3 } => {
    const through = plateRope(locked, ahead).points.map((p) => vAdd(plate.point(p), off));
    const lip = through[0], top = through[through.length - 1];
    // Down over the brake strand and away to the second.
    const down = Array.from({ length: 12 }, (_, i) => clear(vAdd(top, [0, (-BELOW * (i + 1)) / 12, 0])));
    const hand = vAdd(lip, braked(held)), long = HANGS + taken, below = long - held, HAND = 14, N = HAND + 80;
    // From the lip to the hand, and plumb from there; the bend is in the rope, and goes down with it.
    const plumb = Array.from({ length: N + 1 }, (_, i): Vec3 => {
      if (i < HAND) return vAdd(lip, braked((held * i) / HAND));
      const d = (below * (i - HAND)) / 80, bow = SET.by * smoothstep(0, 0.25, d) * Math.sin((Math.PI * (below - d)) / SET.over);
      return vAdd(hand, vAdd(vScale(DOWN, d), vAdd(vScale(side, bow), vScale(flat, 0.1 * PLUMB * (1 - Math.exp(-d / PLUMB))))));
    });
    // Down to what bulges it goes in a bow, and hangs plumb from there.
    const inside = plumb.map(buried), way = lengths(plumb);
    const line = plumb.map((p, i): Vec3 => [p[0], p[1], p[2] + inside.reduce((m, d, j) => (d > 0 && i ? Math.max(m, j <= i ? d : d * (1 - smoothstep(0, Math.min(0.2, way[j]), way[j] - way[i]))) : m), 0)]);
    const fallen = eased(line, buried);
    // Going round things takes rope: it ends so much less far down.
    const whole = pathLength(fallen), share = Math.min(1, long / whole);
    // The hand is on it, wherever it runs.
    const [brake] = pointsAt(fallen, [way[HAND] / whole]);
    const slack = pointsAt(fallen, Array.from({ length: N }, (_, i) => (share * i) / (N - 1))).reverse();
    return { points: [...slack.slice(0, -1), ...through, ...down], brake, load: vAdd(top, [0, -HOLDS, 0]), both: vLerp(vAdd(lip, braked(GATHERED)), vAdd(top, [0, -GATHERED, 0]), 0.5) };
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
    // One hand brings the bight; while it goes for the locker, the other has both strands just below the plate.
    if (feed < 1) f.grips = { right: { ...grip(vAdd(plate.point([PLATE.slot.at, -0.012, Math.max(0.03, ahead + 0.03)]), up), into, [0, 1, 0], "clip"), phase: "feed the bight" } };
    else if (clip > 0 && clip < 0.75) f.grips = { left: { ...grip(r.both, into, [0, 1, 0], "clip"), phase: "feed the bight" } };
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
