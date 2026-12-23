/**
 * The second, following along the ridge while the leader belays (SPEC §18):
 * the belayer from the foot of P1, the same clothes, harness, pack and tools.
 * Seen from outside as the camera pulls out, from behind and the side: 8 m
 * away and further.
 *
 * They scramble: on their feet, leaning in a little, stepping between the
 * blocks and over them, a hand on whatever stands between waist and chest
 * height and out for balance where nothing does. One hand or one foot moves
 * at a time, and each stays where it was put until it moves again. After every
 * few steps they wait for the rope to be taken in. All of it follows
 * from how far along the way they are, so it runs both ways with the scroll.
 *
 * The body is drawn once, in rigid pieces (`drawSecond`); `poseSecond` puts
 * the pieces where a stance has them, in one set of buffers. Metres, in the
 * axes of the path given (the stage's). Pure.
 */

import { drawLoadedPack, ROPE_RADIUS } from "./climberModel";
import { type Kit, TONE, add, addSheet, band, cross, distance, finish, hatch, lineOn, newKit, spin, squareTo, sub, tilt, together, tube, wire } from "./figureKit";
import { type Vec3, clamp01, lerp, lerp3, normalize3, smoothstep } from "./math";
import { BODY, NAPE, SIDES, bend, drawBoot, drawFace, drawGlove, drawHarness, drawHelmet, drawJacket, drawSeat, drawTieIn, rack } from "./person";
import type { ScramblePath } from "./placements";
import type { Drawing } from "./scenery";

/* ---------- the way ---------- */

/** Steps between waits for the rope, and the share of the time they move. */
const BURST = 4;
const MOVING = 0.7;
const STEP = 0.38;

const burstsOf = (length: number) => Math.max(1, Math.round(length / (STEP * BURST)));

/** Steps taken at `progress` (0..1), and how much slack there is to take in
 *  (0..1): it grows as they move and goes while they wait. `still`: only the
 *  waits, for reduced motion. */
export function paceAt(progress: number, length: number, still = false): { steps: number; stride: number; slack: number } {
  const bursts = burstsOf(length);
  const stride = length / (bursts * BURST);
  const x = clamp01(progress) * bursts;
  if (still) return { steps: Math.round(x) * BURST, stride, slack: 0 };
  const burst = Math.min(bursts - 1, Math.floor(x));
  const f = x - burst;
  const moved = clamp01(f / MOVING);
  return { steps: (burst + moved) * BURST, stride, slack: f < MOVING ? moved : 1 - smoothstep(MOVING, 1, f) };
}

/** Slack in the rope between them: a little, and what they have come up since
 *  the leader last took in, metres. */
const SLACK = { least: 0.05, most: 0.3 } as const;
/** Rope the leader has taken in by then, metres. */
export function takenIn(progress: number, length: number): number {
  const { steps, stride, slack } = paceAt(progress, length);
  return Math.max(0, steps * stride - SLACK.most * slack);
}

/* ---------- stance ---------- */

/** A piece's axes and origin. */
interface Frame {
  x: Vec3;
  y: Vec3;
  z: Vec3;
  at: Vec3;
}

export interface SecondStance {
  /** Right, then left: where the palm and the sole rest, or are on the way
   *  to. */
  hands: readonly [Vec3, Vec3];
  feet: readonly [Vec3, Vec3];
  /** Whether each is on the rock. */
  planted: { hands: readonly [boolean, boolean]; feet: readonly [boolean, boolean] };
  /** Hands with nothing to hold, out for balance. */
  free: readonly [boolean, boolean];
  /** How far they lean forward, radians. */
  lean: number;
  /** Hip, knee, ankle; shoulder, elbow, wrist. */
  legs: readonly (readonly [Vec3, Vec3, Vec3])[];
  arms: readonly (readonly [Vec3, Vec3, Vec3])[];
  /** Where the rope leaves the knot at their harness. */
  tieIn: Vec3;
  /** From the knot to the end given. */
  rope: Vec3[];
  frames: readonly Frame[];
}

const HIPS: Vec3 = [0, BODY.hip[1], BODY.hip[2]];
const LEG = (BODY.thigh + BODY.shank) * 0.975;
const ARM = (BODY.upperArm + BODY.forearm) * 0.98;
/** Hands go this far ahead of the feet, to rock this high above them: what
 *  can be used standing up. */
const HANDS_AHEAD = 0.34;
const HOLD = { least: 0.5, good: 0.92, most: 1.3 } as const;
/** Leaning forward, radians: at ease, and as far as they will for a hold. */
const LEAN = { ease: 0.5, most: 0.85 } as const;
/** Hips over the ankles, metres: at ease, and as low as they will go. */
const HIPS_UP = { ease: 0.74, least: 0.5 } as const;
const PALM = { back: 0.085, up: 0.035 } as const;
/** From drawTieIn, their own metres. */
const KNOT: Vec3 = [-0.004, -0.698, -0.186];
const ROPE_POINTS = 48;
/** Of those, on each stretch at the leader. */
const TIGHT = 3;

const best = (spots: readonly (readonly [Vec3, number])[]): Vec3 => spots.reduce((m, p) => (p[1] > m[1] ? p : m))[0];

function spotAt(path: ScramblePath, s: number, aside: number): Vec3 {
  const { position, heading } = path.at(s);
  const p = add(position, spin([1, 0, 0], heading), aside);
  return [p[0], path.heightAt(p[0], p[2]), p[2]];
}

/** The n-th foothold: the flattest place near where the foot would fall, not
 *  up on a block that stands beside the way. */
function foothold(path: ScramblePath, n: number, stride: number, side: number): Vec3 {
  const way = spotAt(path, n * stride, 0)[1];
  return best([0.05, 0.12, 0.19, 0.25].flatMap((aside) => [-0.07, 0, 0.07].map((on) => {
    const p = spotAt(path, n * stride + on, aside * side);
    const rough = Math.abs(spotAt(path, n * stride + on + 0.12, aside * side)[1] - p[1]);
    return [p, -rough - 2 * Math.max(0, Math.abs(p[1] - way) - 0.12) - 0.5 * Math.abs(aside - 0.19) - 0.3 * Math.abs(on)] as const;
  })));
}

/** The n-th handhold: a block within reach at a good height over the feet
 *  either side of it in time; none if there is nothing so high. */
function handhold(path: ScramblePath, n: number, stride: number, side: number): Vec3 | null {
  const ground = (remembered(foothold, path, n, stride, side)![1] + remembered(foothold, path, n + 1, stride, -side)![1]) / 2;
  const spots = [0.1, 0.18, 0.26, 0.34, 0.42].flatMap((aside) => [-0.1, 0, 0.1, 0.2].flatMap((on) => {
    const p = spotAt(path, n * stride + HANDS_AHEAD + on, aside * side);
    const high = p[1] - ground;
    return high < HOLD.least || high > HOLD.most ? [] : [[p, -Math.abs(high - HOLD.good) - 0.7 * Math.abs(aside - 0.26) - 0.6 * Math.abs(on)] as const];
  }));
  return spots.length ? best(spots) : null;
}

const holdsOf = new WeakMap<ScramblePath, Map<string, Vec3 | null>>();
/** Each hold is looked for once. */
function remembered(find: typeof handhold, path: ScramblePath, n: number, stride: number, side: number): Vec3 | null {
  let known = holdsOf.get(path);
  if (!known) holdsOf.set(path, (known = new Map()));
  const key = `${find === foothold ? "f" : "h"}${side}:${n}`;
  let hold = known.get(key);
  if (hold === undefined) known.set(key, (hold = find(path, n, stride, side)));
  return hold;
}

/** Where a limb of this parity is: `turn` counts the moves of the pair.
 *  With nothing to hold it is at `loose`. */
function moving(hold: (n: number) => Vec3 | null, turn: number, parity: number, clearOf: (p: Vec3) => number, lift: number, loose: Vec3): { at: Vec3; planted: boolean; free: boolean } {
  const i = Math.floor(turn);
  const u = turn - i;
  // Of this parity: the last one put down, and the next.
  const next = (i + 1 - parity) % 2 === 0;
  if (!next || u === 0) {
    const at = hold(next ? i - 1 : i);
    return { at: at ?? loose, planted: !!at, free: !at };
  }
  const [from, to] = [hold(i - 1), hold(i + 1)];
  if (!from && !to) return { at: loose, planted: false, free: true };
  const p = lerp3(from ?? loose, to ?? loose, smoothstep(0, 1, u));
  // Over whatever low stands between the two; round what is tall.
  const arc = Math.sin(Math.PI * u);
  return { at: [p[0], Math.max(p[1], lerp(p[1], Math.min(clearOf(p), Math.max(from?.[1] ?? -Infinity, to?.[1] ?? -Infinity) + 0.05), Math.min(1, 3 * arc))) + lift * arc, p[2]], planted: false, free: false };
}

const frameOf = (at: Vec3, up: Vec3, back: Vec3): Frame => {
  const y = normalize3(up);
  const z = squareTo(back, y);
  return { x: cross(y, z), y, z, at };
};
const through = (f: Frame, [x, y, z]: Vec3): Vec3 => add(add(add(f.at, f.x, x), f.y, y), f.z, z);

/** The body on its holds, `progress` (0..1) of the way along, tied in to a
 *  rope that ends at `ropeTo` (the hitch on the leader's anchor). `past`:
 *  what it runs by on the leader before it gets there. */
export function secondAt(path: ScramblePath, progress: number, ropeTo: Vec3, still = false, past: readonly Vec3[] = []): SecondStance {
  const { steps, stride, slack } = paceAt(progress, path.length, still);
  const here = Math.floor(steps + 1e-6);
  const u = Math.max(0, steps - here);
  // In each step a hand moves first, then the foot across from it.
  const handTurn = here + (u < 0.5 ? smoothstep(0, 1, u * 2) * 0.9999 : 0.9999);
  const footTurn = here + (u > 0.5 ? (u - 0.5) * 2 : 0);
  const over = (p: Vec3) => path.heightAt(p[0], p[2]);
  const s = steps * stride;
  const { heading, slope } = path.at(s);
  const [forward, right] = [spin([0, 0, -1], heading), spin([1, 0, 0], heading)];
  const pair = (hold: typeof handhold, turn: number, shift: number, lift: number, loose: readonly Vec3[]) =>
    SIDES.map((side, i) => moving((n) => remembered(hold, path, n, stride, side), turn, (i + shift) % 2, over, lift, loose[i]));
  // A hand that has just been put down waits there for the foot.
  const settled = u >= 0.5 ? here + 1 : u === 0 ? here : handTurn;
  // (There is always somewhere to stand.)
  const feet = pair(foothold, footTurn, 0, 0.09, [[0, 0, 0], [0, 0, 0]]);
  const standing = lerp3(feet[0].at, feet[1].at, 0.5);
  // A free hand is out to the side, rising and falling with the steps.
  const sway = Math.sin(Math.PI * footTurn);
  const loose = SIDES.map((side) => add(add(add(standing, right, (0.43 + 0.03 * sway * side) * side), forward, 0.4 + 0.07 * sway * side), [0, 1, 0], 0.86 + 0.05 * sway * side));
  const hands = pair(handhold, settled, 1, 0.07, loose);

  /* Feet lie along the rock under them. */
  const boots = feet.map(({ at }) => {
    const toe = add(at, forward, 0.17);
    const rise = Math.max(-0.4, Math.min(0.55, Math.atan2(over(toe) - over(at), 0.17)));
    const along: Vec3 = normalize3(add([forward[0], 0, forward[2]], [0, 1, 0], Math.tan(lerp(slope, rise, 0.7))));
    const up = squareTo([0, 1, 0], along);
    return { along, up, ankle: add(at, up, BODY.ankle) };
  });
  const wrists = hands.map(({ at }) => add(add(at, forward, -PALM.back), [0, PALM.up + 0.02, 0]));

  /* The body: at ease, unless a foot or a hand on a hold asks for more. */
  const middle = lerp3(boots[0].ankle, boots[1].ankle, 0.5);
  const crest = path.at(s).position;
  const above = add(lerp3(middle, [crest[0], middle[1], crest[2]], 0.25), forward, 0.05 + 0.15 * Math.sin(slope));
  const trunkAt = (high: number, lean: number, on: number): Frame => {
    const base = add(above, forward, on);
    const turned = (p: Vec3) => spin(tilt(p, -lean), heading);
    return { x: turned([1, 0, 0]), y: turned([0, 1, 0]), z: turned([0, 0, 1]), at: [base[0], middle[1] + high, base[2]] };
  };
  const onTrunk = (f: Frame, p: Vec3) => through(f, sub(p, HIPS));
  const jointOf = (f: Frame, p: Vec3, side: number) => onTrunk(f, [p[0] * side, p[1], p[2]]);
  // Only hands on the rock, or on their way, ask anything of the body.
  const reachOf = (f: Frame) => Math.max(0, ...SIDES.flatMap((side, i) => (hands[i].free ? [] : [distance(jointOf(f, BODY.shoulder, side), wrists[i])])));
  const legOf = (f: Frame) => Math.max(...SIDES.map((side, i) => distance(jointOf(f, BODY.hip, side), boots[i].ankle)));
  /** Largest value for which `ok`, between one that is and one that may be. */
  const halve = (lo: number, hi: number, ok: (v: number) => boolean) => {
    if (ok(hi)) return hi;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (ok(mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  let gripping = true;
  const holds = (h: number, on: number) => { const f = trunkAt(h, LEAN.most, on); return legOf(f) < LEG && (!gripping || reachOf(f) < ARM); };
  // Hips go forward only as far as a hold makes them; from there, as high as
  // both feet and, leaning in, both hands reach.
  const heights = [HIPS_UP.ease, 0.69, 0.63, 0.56, HIPS_UP.least];
  const reachable = (on: number) => heights.some((h) => holds(h, on));
  // On a big step up a hand lets go before a foot does.
  gripping = reachable(0) || reachable(0.3);
  const on = reachable(0) ? 0 : -halve(-0.3, 0, (v) => reachable(-v));
  const low = heights.find((h) => holds(h, on)) ?? HIPS_UP.least;
  const high = halve(low, HIPS_UP.ease, (h) => holds(h, on));
  const ease = LEAN.ease + 0.35 * Math.max(0, slope);
  const lean = -halve(-LEAN.most, -ease, (l) => reachOf(trunkAt(high, -l, on)) < ARM);
  const trunk = trunkAt(high, lean, on);
  // A hand goes no further than the arm.
  const palms = wrists.map((wrist, i) => {
    const shoulder = jointOf(trunk, BODY.shoulder, SIDES[i]);
    const d = distance(shoulder, wrist);
    return d < ARM * 1.01 ? wrist : lerp3(shoulder, wrist, ARM / d);
  });

  const legs = SIDES.map((side, i) => {
    const hip = jointOf(trunk, BODY.hip, side);
    const knee = bend(hip, boots[i].ankle, BODY.thigh, BODY.shank, add(add(forward, right, 0.55 * side), [0, 0.35, 0]));
    return [hip, knee, boots[i].ankle] as const;
  });
  const arms = SIDES.map((side, i) => {
    const shoulder = jointOf(trunk, BODY.shoulder, side);
    const elbow = bend(shoulder, palms[i], BODY.upperArm, BODY.forearm, add(add([0, -0.8, 0], right, 0.55 * side), forward, -0.6));
    return [shoulder, elbow, palms[i]] as const;
  });
  // They look where they are going: past their hands, up the ridge.
  const look = -0.06 + 0.6 * slope;
  const looking = (p: Vec3) => spin(tilt(p, look), heading);
  const head: Frame = { x: looking([1, 0, 0]), y: looking([0, 1, 0]), z: looking([0, 0, 1]), at: onTrunk(trunk, NAPE) };

  const tieIn = onTrunk(trunk, KNOT);
  const given = SLACK.least + SLACK.most * slack;
  // Tight from where it comes to the leader.
  const [first, ...rest] = [...past, ropeTo];
  const rope = [
    ...path.rope(tieIn, first, ROPE_POINTS - 1 - rest.length * TIGHT, given),
    ...rest.flatMap((to, k) => Array.from({ length: TIGHT }, (_, i) => lerp3([first, ...rest][k], to, (i + 1) / TIGHT))),
  ];

  const limb = (from: Vec3, to: Vec3, joint: Vec3, a: Vec3, b: Vec3): Frame => frameOf(from, sub(from, to), sub(lerp3(a, b, 0.5), joint));
  const frames = [
    trunk,
    head,
    ...legs.flatMap(([hip, knee, ankle], i) => [limb(hip, knee, knee, hip, ankle), limb(knee, ankle, knee, hip, ankle), frameOf(ankle, boots[i].up, boots[i].along.map((v) => -v) as Vec3)]),
    ...arms.flatMap(([shoulder, elbow, wrist], i) => {
      const flat = normalize3(add(forward, [0, 1, 0], hands[i].planted ? 0.1 : 0.35));
      return [limb(shoulder, elbow, elbow, wrist, shoulder), limb(elbow, wrist, elbow, shoulder, wrist), frameOf(wrist, squareTo([0, 1, 0], flat), flat.map((v) => -v) as Vec3)];
    }),
  ];
  return {
    hands: [hands[0].at, hands[1].at],
    feet: [feet[0].at, feet[1].at],
    free: [hands[0].free, hands[1].free],
    lean,
    planted: { hands: [hands[0].planted && palms[0] === wrists[0], hands[1].planted && palms[1] === wrists[1]], feet: [feet[0].planted, feet[1].planted] },
    legs,
    arms,
    tieIn,
    rope,
    frames,
  };
}

/* ---------- the drawing ---------- */

/** The pieces as drawn, each in its own axes, and where each one's vertices
 *  begin. The rope comes last; its shape is worked out with every pose. */
export interface SecondRig extends Drawing {
  starts: { surface: number[]; strokes: number[] };
}

/** One bone hanging from the origin, rounded over both joints. */
function bone(kit: Kit, long: number, radii: readonly (readonly [number, number])[], tone: typeof TONE.jacket | typeof TONE.trousers, side: number, seed: number): void {
  const [top, high, low, end] = radii;
  const sheet = tube(
    [[0, top[1] * 0.8, 0], [0, 0, 0], [0, -long * 0.45, 0], [0, -long, 0], [0, -long - end[1] * 0.75, 0]],
    [[top[0] * 0.45, top[1] * 0.45], high, low, end, [end[0] * 0.45, end[1] * 0.45]],
    2.1,
    0.014,
  );
  addSheet(kit, sheet, tone, 14, 12);
  for (const t of [0.34, 0.5, 0.68]) lineOn(kit, sheet, [[0.1, t], [0.25, t + 0.025], [0.4, t - 0.01]], 0.0045);
  hatch(kit, sheet, side > 0 ? [0.0, 0.16] : [0.34, 0.5], [0.24, 0.8], 7, 0.0035, seed);
}

export function drawSecond(): SecondRig {
  const pieces: Drawing[] = [];
  const piece = (draw: (kit: Kit) => void) => {
    const kit = newKit();
    draw(kit);
    pieces.push(finish(kit));
  };
  const moved = (d: Drawing, by: Vec3): Drawing => {
    const shift = (from: Float32Array) => from.map((v, i) => v - by[i % 3]);
    return { surface: { ...d.surface, position: shift(d.surface.position) }, strokes: { ...d.strokes, position: shift(d.strokes.position) } };
  };
  // In the order of `frames`.
  piece((kit) => {
    drawJacket(kit);
    drawSeat(kit);
    drawHarness(kit);
    drawLoadedPack(kit);
    // What they have cleaned on the way.
    rack(kit, 1, 1, ["alpine-draw", "cam"]);
    rack(kit, -1, 1, ["locker", "draw"]);
    drawTieIn(kit, ROPE_RADIUS);
  });
  pieces[0] = moved(pieces[0], HIPS);
  piece((kit) => {
    drawHelmet(kit, 0, false);
    drawFace(kit);
  });
  pieces[1] = moved(pieces[1], NAPE);
  for (const side of SIDES) {
    piece((kit) => {
      bone(kit, BODY.thigh, [[0.09, 0.1], [0.09, 0.103], [0.08, 0.086], [0.064, 0.07]], TONE.trousers, side, 81 + side);
      const loop = tube([[0, -0.09, 0], [0, -0.13, 0]], [[0.094, 0.102], [0.092, 0.1]], 2.1);
      addSheet(kit, loop, TONE.dark, 16, 1, false);
      band(kit, loop, 0.98, 0.005, 0, [0, 1]);
    });
    piece((kit) => bone(kit, BODY.shank, [[0.062, 0.066], [0.064, 0.07], [0.064, 0.07], [0.052, 0.056]], TONE.trousers, side, 85 + side));
    piece((kit) => drawBoot(kit, { ankle: [0, 0, 0], toes: [0, 0, -1], knee: [0, 0, -1] }, side));
  }
  for (const side of SIDES) {
    piece((kit) => bone(kit, BODY.upperArm, [[0.068, 0.07], [0.068, 0.072], [0.064, 0.068], [0.055, 0.058]], TONE.jacket, side, 89 + side));
    piece((kit) => bone(kit, BODY.forearm, [[0.054, 0.056], [0.055, 0.058], [0.052, 0.054], [0.04, 0.042]], TONE.jacket, side, 93 + side));
    piece((kit) => drawGlove(kit, { wrist: [0, 0, 0], along: [0, 0, -1], palm: [0, -1, 0], curl: 0.3, elbow: [side, 0, 0] }, side, [0, 0, -1]));
  }
  piece((kit) => wire(kit, Array.from({ length: ROPE_POINTS }, (_, i): Vec3 => [0, 0, -i]), ROPE_RADIUS, TONE.rope, { per: 2, around: 5 }));
  const starts = (of: (d: Drawing) => Float32Array) => pieces.reduce<number[]>((all, d) => [...all, all[all.length - 1] + of(d).length], [0]);
  return { ...together(pieces), starts: { surface: starts((d) => d.surface.position), strokes: starts((d) => d.strokes.position) } };
}

/** Somewhere to pose a rig: the parts of it that change. */
export function posable(rig: SecondRig): Drawing {
  const { surface, strokes } = rig;
  return {
    surface: { ...surface, position: surface.position.slice(), normal: surface.normal.slice() },
    strokes: { ...strokes, position: strokes.position.slice(), direction: strokes.direction.slice(), normal: strokes.normal.slice() },
  };
}

/** Put the rig in a stance, into what `posable` gave. */
export function poseSecond(rig: SecondRig, { frames, rope }: SecondStance, out: Drawing): void {
  const put = (from: Float32Array, to: Float32Array, start: number, end: number, { x, y, z }: Frame, [ax, ay, az]: Vec3) => {
    const [x0, x1, x2] = x;
    const [y0, y1, y2] = y;
    const [z0, z1, z2] = z;
    for (let i = start; i < end; i += 3) {
      const a = from[i];
      const b = from[i + 1];
      const c = from[i + 2];
      to[i] = x0 * a + y0 * b + z0 * c + ax;
      to[i + 1] = x1 * a + y1 * b + z1 * c + ay;
      to[i + 2] = x2 * a + y2 * b + z2 * c + az;
    }
  };
  const turned: Vec3 = [0, 0, 0];
  frames.forEach((f, k) => {
    const [s0, s1] = [rig.starts.surface[k], rig.starts.surface[k + 1]];
    put(rig.surface.position, out.surface.position, s0, s1, f, f.at);
    put(rig.surface.normal, out.surface.normal, s0, s1, f, turned);
    const [k0, k1] = [rig.starts.strokes[k], rig.starts.strokes[k + 1]];
    put(rig.strokes.position, out.strokes.position, k0, k1, f, f.at);
    put(rig.strokes.direction, out.strokes.direction, k0, k1, f, turned);
    put(rig.strokes.normal, out.strokes.normal, k0, k1, f, turned);
  });
  const kit = newKit();
  wire(kit, rope, ROPE_RADIUS, TONE.rope, { per: 2, around: 5 });
  out.surface.position.set(kit.mesh.position, rig.starts.surface[frames.length]);
  out.surface.normal.set(kit.mesh.normal, rig.starts.surface[frames.length]);
}
