/** The second is brought up: a plate in guide mode on the master point, the rope through it, the pull that shows it holds, and the slack lapped over the sling. */

import { carabinerBar, carabinerFramePath } from "@/lib/gear/carabiner";
import { WEBBING } from "@/lib/gear/sling";
import { hangRope } from "@/lib/rope/hang";
import { PLATE, plateRope, plateUnder, ropeLocker } from "@/lib/gear/guidePlate";
import { bisect, clamp, easeInOut, lerp, quatAxisAngle, quatFromBasis, quatMul, quatRotate, smoothstep, vAdd, vCross, vDist, vDot, vLen, vLerp, vNorm, vScale, vSub } from "@/lib/gear/math";
import { pathLength } from "@/lib/gear/figureEight";
import { grip } from "@/lib/gear/timeline";
import type { GripPoint, Vec3 } from "@/lib/gear/types";
import { frameAt, type ItemSpec, type ItemState, type StrandSpec, type StrandState } from "../model";
import { bring, resample } from "./common";
import { hookOver } from "./lastBelay";

export type GuidePhase = "hang" | "lockPlate" | "feed" | "clipRope" | "lockRope" | "test" | "take";

const R = 0.00475;
const DOWN: Vec3 = [0, -1, 0];
/** Rope gained by one pull of the brake hand. */
const PULL = 0.15;
/** Where the brake hand waits below the lip, and how much of the second's strand is drawn. */
const HOLDS = 0.09, BELOW = 0.36;
/**
 * The slack taken in lies over the climber's sling in laps. The rope the leader
 * drew up before the plate went on is there already: a long lap on the near
 * side, and a short one on the far side that grows with every pull.
 */
const LAPS = {
  /** Where the newest lies on the sling, metres down from the carabiner, and how far from one to the next. */
  first: 0.11,
  step: 0.042,
  count: 3,
  /** The bend over the sling. */
  round: 0.015,
  /** Rope in the long one, in the new one before the first pull, and in it at the most. */
  long: 0.62,
  short: 0.21,
  most: 0.58,
};
/** The loop from the brake hand to the sling hangs this far below the lip, and no less below the hand. */
const LOOP = { below: 0.32, least: 0.075 };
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
  /** Down the nearer strand of the climber's sling, metres from its carabiner. */
  sling: (d: number) => Vec3;
  /** Share of a move that goes on bringing the thing up from the harness. */
  fetch: number;
  /** Pulls of the brake strand. */
  pulls: number;
}

/** Share of fetching the bight in which the hand comes to it. */
const TAKEN = 0.5;
/** Share of feeding the bight by which the slack is over the sling. */
const LAID = 0.6;

/** Where one run of rope goes over into the next it does so in a bend, as stiff as it is. What lies on something stays there. */
function soft(line: readonly Vec3[], lies: readonly boolean[], clear: (p: Vec3) => Vec3): Vec3[] {
  let p = line.map((q, i) => (lies[i] ? q : clear(q)));
  // Evenly along each run, or the bends would come out sharper where points are close together.
  for (let a = 0; a < p.length - 1; a++) {
    if (lies[a + 1]) continue;
    let b = a + 1;
    while (b < p.length - 1 && !lies[b]) b++;
    p.splice(a, b - a + 1, ...resample(p.slice(a, b + 1), b - a + 1));
    a = b - 1;
  }
  const free = p.map((_, i) => i > 0 && i < p.length - 1 && !lies[i]);
  for (let k = 0; k < 30; k++) {
    p = p.map((q, i) => {
      if (!free[i]) return q;
      const a = vDist(p[i - 1], q), b = vDist(q, p[i + 1]);
      return vLerp(q, vLerp(p[i - 1], p[i + 1], a / (a + b)), 0.5 * Math.min(1, (0.006 / Math.max(a, b)) ** 2));
    });
    // Where rock is in its way it stands off it in a bow, not in a corner.
    if (k % 12 !== 5) continue;
    const off = p.map((q, i) => (free[i] ? clear(q)[2] - q[2] : 0));
    if (off.some((d) => d > 0)) p = p.map((q, i) => (free[i] ? [q[0], q[1], q[2] + off.reduce((m, d, j) => (d > m ? Math.max(m, d * (1 - smoothstep(0, 0.07, vDist(p[j], q)))) : m), 0)] : q));
  }
  return p;
}

/** A lap of rope hanging from `a` to `b` close beside it: its legs plumb, its foot as round as a rope turns by its own weight. */
function bight(a: Vec3, b: Vec3, long: number): Vec3[] {
  const N = 14, F = 16, middle = vLerp(a, b, 0.5), half = Math.hypot(b[0] - a[0], b[2] - a[2]) / 2;
  const e: Vec3 = [(b[0] - a[0]) / 2 / half, 0, (b[2] - a[2]) / 2 / half];
  const drawn = (drop: number): Vec3[] => {
    // Short, it has no room to open.
    const foot = Math.max(half, Math.min(FOOT, half + 0.12 * drop));
    const leg = (from: Vec3, s: 1 | -1) => Array.from({ length: N }, (_, i): Vec3 => {
      const t = (i + 1) / (N + 1), y = lerp(from[1], middle[1] - drop, t);
      return vAdd([middle[0], y, middle[2]], vScale(e, s * lerp(half, foot, smoothstep(0, 1, t))));
    });
    const round = Array.from({ length: F + 1 }, (_, i): Vec3 => {
      const t = (Math.PI * i) / F;
      return vAdd([middle[0], middle[1] - drop - foot * Math.sin(t), middle[2]], vScale(e, -foot * Math.cos(t)));
    });
    return [...leg(a, -1), ...round, ...leg(b, 1).reverse()];
  };
  const drop = bisect((d) => pathLength([a, ...drawn(d), b]) - long, 0.01, long, 24);
  return drawn(drop);
}
const FOOT = 0.028;

export function guidePlate({ bar, out, room, pocket, sling, fetch: FETCH, pulls }: GuideSite) {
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
  /** Along the sling, across it to the climber's side, and how much higher than its middle a rope across it lies. */
  const run = vNorm(vSub(sling(1), sling(0)));
  const near = vNorm(vScale(vCross([0, 1, 0], run), vDot(vCross([0, 1, 0], run), side) < 0 ? -1 : 1));
  const on = (WEBBING.alpine.b + R + 0.0012) / Math.hypot(run[0], run[2]);
  /** Over the sling `d` metres down it, from the far side to the near one, legs plumb. */
  const over = (d: number): Vec3[] =>
    Array.from({ length: 11 }, (_, i) => {
      const a = (Math.PI * i) / 10;
      return vAdd(vAdd(sling(d), vScale(near, -LAPS.round * Math.cos(a))), [0, on - LAPS.round * (1 - Math.sin(a)), 0]);
    });
  /** The way of the brake strand, `d` metres down from the lip. */
  const braked = (d: number): Vec3 => vAdd(vAdd(vScale(side, (-ASIDE * d * d) / (d * d + 0.0036)), vScale(DOWN, d)), vScale(flat, 0.1 * d));
  /** Rope in the loop between the hand and the sling. */
  const inLoop = (lip: Vec3, hand: Vec3, lies: Vec3) => {
    const low = Math.min(lip[1] - LOOP.below, Math.min(hand[1], lies[1]) - LOOP.least);
    return hand[1] + lies[1] - 2 * low + 0.4 * Math.hypot(hand[0] - lies[0], hand[2] - lies[2]);
  };
  const lipAtRest = plate.point(plateRope(0, 0).points[0]), newestAtRest = over(LAPS.first)[10];
  const loopAtRest = (held: number) => inLoop(lipAtRest, vAdd(lipAtRest, braked(held)), newestAtRest);

  /** From the tie-in to the lip before the first pull. */
  let whole: number | undefined;
  /** `laid`: how far the laps have been pushed up the sling from the harness. */
  const rope = (locked: number, ahead: number, off: Vec3, held: number, taken: number, laid: number): { points: Vec3[]; brake: Vec3; load: Vec3; lap: Vec3 } => {
    const through = plateRope(locked, ahead).points.map((p) => vAdd(plate.point(p), off));
    const lip = through[0], top = through[through.length - 1];
    // Down over the brake strand and away to the second.
    const down = Array.from({ length: 12 }, (_, i) => clear(vAdd(top, [0, (-BELOW * (i + 1)) / 12, 0])));
    const hand = vAdd(lip, braked(held)), from = LAPS.first + (1 - laid) * 0.75;
    const [newest, middle, oldest] = Array.from({ length: LAPS.count }, (_, k) => over(from + LAPS.step * k));
    // What comes through the plate and is not in the loop goes over the sling into the new lap, until that is as long as the last.
    const gained = LAPS.short + taken - (held - HOLDS) - (loopAtRest(held) - loopAtRest(HOLDS));
    const full = gained > LAPS.most, lap = Math.min(LAPS.most, gained), loop = inLoop(lip, hand, newest[10]) + gained - lap;
    const tie = vAdd(vAdd(sling(from + LAPS.step * 2 + 0.3), vScale(near, -0.03)), [0, -0.02, 0]);
    const hang = (a: Vec3, b: Vec3, long: number, points: number) => hangRope(a, b, long, { points, bend: 0.03 }).slice(1, -1);
    // From the tie-in: over the sling to the near side, back, and over to the hand from the near side again.
    const build = (more: number): Vec3[] => {
      const parts: { points: Vec3[]; lies?: true }[] = [
        { points: [tie, ...hang(tie, oldest[0], 1.12 * vDist(tie, oldest[0]), 24)] },
        { points: oldest, lies: true },
        { points: bight(oldest[10], middle[10], LAPS.long) },
        { points: [...middle].reverse(), lies: true },
        { points: bight(middle[0], newest[0], lap + (full ? 0 : more)) },
        { points: newest, lies: true },
        { points: hang(newest[10], hand, loop + (full ? more : 0), 50) },
        { points: Array.from({ length: 14 }, (_, i) => vAdd(lip, braked(held * (1 - i / 14)))) },
      ];
      return soft(parts.flatMap((p) => p.points), parts.flatMap((p) => p.points.map(() => !!p.lies)), clear);
    };
    // Drawn round the bends and off the rock it is not quite as long as it should be: made up for.
    let line = build(0);
    const long = pathLength(line);
    if (laid >= 1 && vLen(off) < 1e-6) {
      if (!whole && taken <= 0 && held === HOLDS) whole = long;
      const is = whole ?? (rope(0, 0, [0, 0, 0], HOLDS, 0, 1), whole!);
      line = build(is + taken - long);
    }
    return { points: [...line, ...through, ...down], brake: hand, load: vAdd(top, [0, -HOLDS, 0]), lap: newest[5] };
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
    // The other hand pushes the slack up the sling meanwhile.
    const r = rope(locked, ahead, up, held, taken, easeInOut(feed / LAID));
    f.strands.rope = { points: r.points };
    f.ropeOut = r.points[0];
    f.ropeIn = r.points[r.points.length - 1];
    if (feed < 1 || (clip > 0 && clip < 0.75)) {
      // Both strands of the bight, just in front of the plate; while the other hand clips it, this one keeps it there.
      const g = { ...grip(vAdd(plate.point([PLATE.slot.at, -0.012, Math.max(0.03, ahead + 0.03)]), up), into, [0, 1, 0], "clip"), phase: "feed the bight" };
      const lap = { ...grip(r.lap, DOWN, near, "grip"), phase: "lay the slack over the sling" };
      // The slack comes up with the bight, and the other hand to it there.
      f.grips = feed >= 1 ? { left: g } : vLen(up) < 0.12 ? { right: g, left: lap } : { right: g };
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
