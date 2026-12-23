/**
 * The body every drawn person shares: helmet, head, jacket, arms, gloves,
 * legs, boots and harness, on a skeleton with real segment lengths. Metres;
 * the origin is the eye, y up, facing -z. Limbs are given by where the hands
 * and feet are; elbows and knees follow.
 */

import {
  type Kit,
  type OnSheet,
  type Sheet,
  TONE,
  TURN,
  add,
  addSheet,
  band,
  carabiner,
  cross,
  cuff,
  distance,
  hatch,
  lineOn,
  normalOf,
  squareTo,
  sub,
  tilt,
  tube,
  wire,
} from "./figureKit";
import { type Vec3, lerp, lerp3, normalize3, smoothstep } from "./math";
import { hash01 } from "./noise";

/** Height of the eye over the ground, and of the whole person, metres. */
export const CLIMBER_EYE = 1.6;
export const CLIMBER_HEIGHT = 1.75;

/** Lengths between joints for that height (Drillis and Contini's body
 *  segment ratios), and where the limbs start. */
export const BODY = {
  upperArm: 0.186 * CLIMBER_HEIGHT,
  forearm: 0.146 * CLIMBER_HEIGHT,
  hand: 0.108 * CLIMBER_HEIGHT,
  thigh: 0.245 * CLIMBER_HEIGHT,
  shank: 0.246 * CLIMBER_HEIGHT,
  /** Ankle over the sole, boots on. */
  ankle: 0.09,
  shoulder: [0.187, -0.21, 0.01] as Vec3,
  hip: [0.09, -0.68, 0.035] as Vec3,
} as const;

export type Side = 1 | -1;
/** Right, then left. */
export const SIDES = [1, -1] as const;
const mirror = (p: Vec3, side: number): Vec3 => [p[0] * side, p[1], p[2]];
const SEED = 4242;

/** The joint between two bones: `pole` is the way it bends. Out of reach,
 *  the limb is straight. */
export function bend(a: Vec3, b: Vec3, first: number, second: number, pole: Vec3): Vec3 {
  const d = Math.min(distance(a, b), (first + second) * 0.999);
  const axis = normalize3(sub(b, a));
  const along = (first * first - second * second + d * d) / (2 * d);
  return add(add(a, axis, along), squareTo(pole, axis), Math.sqrt(Math.max(0, first * first - along * along)));
}

/** Normal of the plane a limb bends in. */
const planeOf = (a: Vec3, joint: Vec3, b: Vec3): Vec3 => normalize3(cross(sub(joint, a), sub(b, joint)));

/* ---------- head ---------- */

/** The helmet: centre, and half its width, height above and length. */
export const HELMET = { centre: [0, 0.02, 0.07] as Vec3, wide: 0.132, high: 0.15, long: 0.156 } as const;

export const helmet: Sheet = (a, t) => {
  const [c, s] = [Math.cos(a * TURN), Math.sin(a * TURN)];
  // The rim is lower at the back and flares a little.
  const rim = -0.07 - 0.045 * smoothstep(-0.2, 1, s) + 0.075 * smoothstep(-0.35, -0.95, s);
  const up = Math.sin((t * Math.PI) / 2);
  const out = Math.max(0, Math.cos((t * Math.PI) / 2)) ** 0.82 * (1 + 0.05 * (1 - t) ** 6);
  const [x, y, z] = HELMET.centre;
  return [x + c * HELMET.wide * out, y + lerp(rim, HELMET.high, up), z + s * HELMET.long * out];
};

/** Where the head nods, and the headlamp on the brow. */
export const NAPE: Vec3 = [0, -0.13, 0.06];
const LAMP: Vec3 = [0, 0.058, -0.104];
/** A point of the head once it looks up by `pitch`. */
export const nod = (p: Vec3, pitch: number): Vec3 => add(NAPE, tilt(sub(p, NAPE), pitch));

export interface Lamp {
  /** Middle of the lens, and the way it shines (unit). */
  at: Vec3;
  direction: Vec3;
}
/** The headlamp shines a little below where the face points. */
export const lampOf = (pitch: number): Lamp => ({ at: nod(add(LAMP, [0, 0, -1], 0.034), pitch), direction: tilt([0, -0.05, -1], pitch).map((v) => v / Math.hypot(1, 0.05)) as Vec3 });

export function drawHelmet(kit: Kit, pitch = 0, close = true): void {
  const shell: Sheet = pitch ? (a, t) => nod(helmet(a, t), pitch) : helmet;
  const centre = nod(HELMET.centre, pitch);
  addSheet(kit, shell, TONE.helmet, close ? 56 : 36, close ? 22 : 14, false);
  lineOn(kit, shell, [[0.25, 0.1], [0.25, 0.5], [0.25, 0.94]], 0.0035);
  for (const side of [-1, 1]) {
    const A = (a: number) => 0.25 + side * a;
    lineOn(kit, shell, [[A(0.02), 0.03], [A(0.055), 0.4], [A(0.1), 0.86]], 0.003);
    lineOn(kit, shell, [[A(0.13), 0.02], [A(0.15), 0.34], [A(0.2), 0.7]], 0.003);
    lineOn(kit, shell, [[A(0.33), 0.05], [A(0.35), 0.4], [A(0.38), 0.75]], 0.003);
    // Vents: flat dark slots, the lip away from the light drawn heavier.
    [[0.082, 0.22, 0.14], [0.095, 0.42, 0.14], [0.125, 0.62, 0.11], [0.185, 0.24, 0.12], [0.2, 0.42, 0.11]].forEach(([a, t, tall]) => {
      const at = (s: number, edge: number) => {
        const half = 0.016 * Math.max(0.05, Math.sin(Math.PI * s)) ** 0.5;
        const q: OnSheet = [A(a + 0.014 * s + edge * half), t + tall * s];
        const n = normalOf(shell, ...q, centre);
        return { p: add(shell(...q), n, 0.0012), n };
      };
      const c = kit.mesh.position.length / 3;
      for (let j = 0; j <= 8; j++) {
        for (const edge of [-side, side]) {
          const { p, n } = at(j / 8, edge);
          kit.mesh.position.push(...p);
          kit.mesh.normal.push(...n);
          kit.mesh.cover.push(TONE.dark, 0, 0);
        }
        const v = c + j * 2;
        // `a` runs from right to left seen from behind.
        if (j) kit.mesh.index.push(v - 1, v - 2, v, v - 1, v, v + 1);
      }
      for (const edge of [-1, 1]) {
        const lip = Array.from({ length: 9 }, (_, j) => at(j / 8, edge));
        kit.b.add(lip.map((q) => q.p), lip.map((q) => q.n), { width: edge > 0 ? 0.0045 : 0.003, alpha: 1 });
      }
    });
    hatch(kit, shell, [A(0.2), A(0.44)], [0.04, 0.5], close ? 26 : 14, 0.0018, 3 + side);
    hatch(kit, shell, [A(0.02), A(0.075)], [0.05, 0.3], 9, 0.0014, 9 + side);
  }
  if (close) {
    // Scuffs that only show at arm's length.
    for (let i = 0; i < 60; i++) {
      const h = (k: number) => hash01(i, 60 + k, SEED);
      const [a, t] = [0.25 + (h(1) - 0.5) * 0.36, 0.05 + 0.8 * h(2)];
      lineOn(kit, shell, [[a, t], [a + 0.012 * (h(3) - 0.3), t + 0.03 + 0.05 * h(4)]], 0.0006 + 0.0006 * h(5));
    }
    // Shading on the back, too fine to see until the helmet fills the frame.
    for (let i = 0; i < 150; i++) {
      const h = (k: number) => hash01(i, 80 + k, SEED);
      const a = 0.11 + 0.28 * ((i + h(1)) / 150);
      const from = 0.16 + 0.5 * h(2) ** 1.4;
      lineOn(kit, shell, [[a, from], [a + 0.008, from + 0.05 + 0.1 * h(3)]], 0.0005 + 0.0005 * h(4), 1.05 * h(5) - 0.2);
    }
  }
  /* The headlamp's strap, all the way round, and the clip that holds it at
     the back. */
  for (const t of [0.05, 0.12]) band(kit, shell, t, 0.0035, 0.05, [0, 1]);
  hatch(kit, shell, [0.04, 0.46], [0.09, 0.15], close ? 44 : 20, 0.0011, 17, 0);
  const on = (p: Vec3) => nod(p, pitch);
  // (Below the way the camera goes in.)
  wire(kit, [[-0.02, -0.092, 0.231], [0.02, -0.092, 0.231]].map((p) => on(p as Vec3)), 0.0095, TONE.dark);
}

/** The lamp on the brow. */
function drawLamp(kit: Kit, pitch: number): void {
  const on = (p: Vec3) => nod(p, pitch);
  const [x, y, z] = LAMP;
  addSheet(kit, tube([[x, y, z + 0.02], [x, y, z - 0.024]].map((p) => on(p as Vec3)), [[0.034, 0.022], [0.031, 0.02]], 3), TONE.dark, 16, 2);
  wire(kit, [[x, y, z - 0.022], [x, y, z - 0.031]].map((p) => on(p as Vec3)), 0.016, TONE.rope, { around: 12, per: 1 });
}

/** Face and headlamp, for people seen from the front or side. */
export function drawFace(kit: Kit, pitch = 0): void {
  drawLamp(kit, pitch);
  const face: Sheet = (a, t) => {
    const [c, s] = [Math.cos(a * TURN), Math.sin(a * TURN)];
    // From the chin up to under the helmet's brim.
    const wide = 0.075 * smoothstep(-0.25, 0.5, t) + 0.002;
    const front = 0.03 + 0.062 * smoothstep(-0.2, 0.3, t);
    const nose = 0.026 * Math.exp(-(((t - 0.52) / 0.12) ** 2)) * Math.max(0, -s) ** 40;
    const brow = 0.006 * smoothstep(0.62, 0.8, t);
    const deep = s < 0 ? front + nose + brow : 0.075 * smoothstep(-0.3, 0.6, t);
    return nod([c * wide, -0.118 + 0.17 * t, 0.045 + s * deep], pitch);
  };
  addSheet(kit, face, TONE.pack, 40, 14);
  // Eyes, mouth, ear; the chin strap.
  for (const side of [-1, 1]) {
    lineOn(kit, face, [[0.75 + side * 0.05, 0.69], [0.75 + side * 0.085, 0.705], [0.75 + side * 0.12, 0.68]], 0.006);
    lineOn(kit, face, [[0.75 + side * 0.012, 0.42], [0.75 + side * 0.03, 0.47]], 0.004);
    wire(kit, [nod([0.082 * side, 0, 0.05], pitch), nod([0.076 * side, -0.07, 0.03], pitch), nod([0.03 * side, -0.128, -0.012], pitch)], 0.007, TONE.dark, { flat: { ratio: 0.3, face: [side, 0, 0] } });
  }
  lineOn(kit, face, [[0.7, 0.25], [0.75, 0.235], [0.8, 0.25]], 0.005);
  hatch(kit, face, [0.55, 0.68], [0.05, 0.6], 8, 0.0022, 71);
}

/* ---------- jacket and trousers ---------- */

export function drawJacket(kit: Kit, hoodUp = false): void {
  if (!hoodUp) {
    /* Hood, down on the shoulders. */
    const hood = tube([[0, -0.085, 0.07], [0, -0.13, 0.088], [0, -0.175, 0.09], [0, -0.23, 0.07]], [[0.08, 0.085], [0.118, 0.115], [0.14, 0.12], [0.16, 0.1]], 2.2, 0.014);
    addSheet(kit, hood, TONE.jacket, 32, 10, false);
    for (let i = 0; i < 9; i++) lineOn(kit, hood, [[0.06 + i * 0.045, 0.2 + 0.1 * (i % 3)], [0.09 + i * 0.043, 0.55], [0.08 + i * 0.044, 0.88 - 0.08 * (i % 2)]], 0.0035);
    band(kit, hood, 0.4, 0.005, 0.05);
    hatch(kit, hood, [0.32, 0.52], [0.3, 0.95], 16, 0.0022, 21);
    hatch(kit, hood, [0, 0.18], [0.3, 0.95], 12, 0.0022, 22);
  }
  const torso = tube(
    [[0, -0.115, 0.045], [0, -0.165, 0.04], [0, -0.215, 0.034], [0, -0.33, 0.028], [0, -0.5, 0.03], [0, -0.6, 0.034], [0, -0.675, 0.036]],
    [[0.062, 0.066], [0.1, 0.082], [0.176, 0.1], [0.182, 0.124], [0.156, 0.115], [0.153, 0.115], [0.174, 0.132]],
    2.4,
    0.012,
  );
  addSheet(kit, torso, TONE.jacket, 36, 26);
  hatch(kit, torso, [0.34, 0.5], [0.3, 0.95], 14, 0.003, 30);
  hatch(kit, torso, [0, 0.14], [0.3, 0.95], 14, 0.003, 31);
  hatch(kit, torso, [0.52, 0.7], [0.35, 0.95], 10, 0.0028, 32);
  band(kit, torso, 0.985, 0.005, 0, [0, 1]);
  // The zip, and creases where the harness gathers the cloth.
  lineOn(kit, torso, [[0.75, 0.06], [0.75, 0.45], [0.75, 0.97]], 0.004);
  for (let i = 0; i < 12; i++) lineOn(kit, torso, [[0.03 + i / 12, 0.74 - 0.03 * (i % 3)], [0.035 + i / 12, 0.82]], 0.003);
}

const seat = tube([[0, -0.62, 0.036], [0, -0.7, 0.04], [0, -0.78, 0.045], [0, -0.85, 0.045]], [[0.16, 0.12], [0.172, 0.128], [0.165, 0.118], [0.1, 0.07]], 2.3, 0.006);

export interface Leg {
  /** Ankle joint, the way the toes point, and the way the knee bends. */
  ankle: Vec3;
  toes: Vec3;
  knee: Vec3;
}

/** Hip, knee, ankle. */
export function legJoints(leg: Leg, side: Side): [hip: Vec3, knee: Vec3, ankle: Vec3] {
  const hip = mirror(BODY.hip, side);
  return [hip, bend(hip, leg.ankle, BODY.thigh, BODY.shank, leg.knee), leg.ankle];
}

function legSheet(leg: Leg, side: Side): Sheet {
  const [hip, knee] = legJoints(leg, side);
  return tube(
    [hip, lerp3(hip, knee, 0.5), knee, lerp3(knee, leg.ankle, 0.4), lerp3(knee, leg.ankle, 0.86)],
    [[0.09, 0.105], [0.082, 0.088], [0.064, 0.07], [0.064, 0.07], [0.054, 0.058]],
    2.15,
    0.016,
    planeOf(hip, knee, leg.ankle),
  );
}

export function drawSeat(kit: Kit): void {
  addSheet(kit, seat, TONE.trousers, 32, 8);
  lineOn(kit, seat, [[0.25, 0.3], [0.25, 0.65], [0.25, 0.98]], 0.004);
  hatch(kit, seat, [0.33, 0.5], [0.2, 0.95], 8, 0.003, 48);
}

export function drawLegs(kit: Kit, legs: readonly [right: Leg, left: Leg]): void {
  drawSeat(kit);
  legs.forEach((leg, i) => {
    const side = SIDES[i];
    const sheet = legSheet(leg, side);
    addSheet(kit, sheet, TONE.trousers, 22, 26);
    lineOn(kit, sheet, [[side > 0 ? 0.03 : 0.47, 0.08], [side > 0 ? 0.03 : 0.47, 0.5], [side > 0 ? 0.03 : 0.47, 0.95]], 0.0035);
    // Folds behind the knee and over the boot.
    for (const t of [0.42, 0.48, 0.54]) lineOn(kit, sheet, [[0.1, t + 0.01], [0.25, t + 0.02], [0.4, t - 0.008]], 0.0035);
    for (const t of [0.84, 0.92]) lineOn(kit, sheet, [[0.08, t], [0.22, t + 0.025], [0.42, t]], 0.003);
    hatch(kit, sheet, [0.31, 0.5], [0.22, 0.98], 13, 0.003, 50 + side);
    hatch(kit, sheet, [0, 0.14], [0.25, 0.9], 7, 0.003, 53 + side);
    drawBoot(kit, leg, side);
  });
}

export function drawBoot(kit: Kit, { ankle, toes }: Leg, side: Side): void {
  const f = normalize3(toes);
  const right = normalize3(cross(f, [0, 1, 0]));
  const up = cross(right, f);
  const at = (ahead: number, high: number): Vec3 => add(add(ankle, f, ahead), up, high);
  const low = -BODY.ankle;
  // The gaiter-like cuff, the upper and a stiff sole with a heel.
  addSheet(kit, tube([at(0.0, 0.085), at(-0.004, 0.03), at(0.002, -0.025)], [[0.056, 0.062], [0.05, 0.058], [0.046, 0.064]], 2.2), TONE.dark, 18, 4);
  const upper: Sheet = (a, t) => {
    // t: heel to toe; a: once around, 0.25 up.
    const [c, s] = [Math.cos(a * TURN), Math.sin(a * TURN)];
    const nose = Math.sqrt(Math.max(0, 1 - (Math.max(0, t - 0.72) / 0.29) ** 2));
    const heel = Math.sqrt(Math.max(0, 1 - (Math.max(0, 0.14 - t) / 0.15) ** 2));
    const wide = lerp(0.036, 0.05, smoothstep(0.15, 0.7, t)) * nose * heel;
    const high = lerp(0.075, 0.042, smoothstep(0.25, 0.75, t)) * nose ** 0.6 * heel ** 0.5;
    const top = low + 0.016 + high * Math.max(0, s) ** 0.7;
    return add(at(lerp(-0.082, 0.2, t), s > 0 ? top : low + 0.014), right, Math.sign(c) * Math.abs(c) ** 0.8 * wide);
  };
  addSheet(kit, upper, TONE.dark, 18, 14);
  for (const [t0, t1] of [[0.34, 0.4], [0.44, 0.5], [0.54, 0.6]]) lineOn(kit, upper, [[0.12, t0], [0.25, t1], [0.38, t0]], 0.0035);
  const sole = (ahead: number, across: number) => add(at(ahead, low + 0.007), right, across);
  wire(kit, [sole(-0.086, -0.012), sole(-0.03, -0.038), sole(0.1, -0.05), sole(0.18, -0.03), sole(0.204, 0), sole(0.18, 0.03), sole(0.1, 0.05), sole(-0.03, 0.038), sole(-0.086, 0.012)], 0.009, TONE.dark, { closed: true, per: 2, around: 5 });
  hatch(kit, upper, side > 0 ? [0, 0.12] : [0.38, 0.5], [0.15, 0.85], 7, 0.0025, 56 + side);
}

/* ---------- arms and gloves ---------- */

/** A gloved hand: wrist, the way the back of the hand runs, the way the palm
 *  faces, and 0 (flat) to 1 (closed) for the fingers. */
export interface Hand {
  wrist: Vec3;
  along: Vec3;
  palm: Vec3;
  curl: number;
  elbow: Vec3;
}

/** How far up the hand, and off the palm, a held rope runs. */
const GRIP = { along: 0.078, off: 0.03 } as const;

/** Middle of what a hand is closed around. */
export const gripOf = (h: Hand): Vec3 => add(add(h.wrist, h.along, GRIP.along), h.palm, GRIP.off);

/** The hand that holds a rope at `at`, thumb towards `thumb`, coming from
 *  behind `forward`. */
export function holding(side: Side, at: Vec3, thumb: Vec3, forward: Vec3, elbow: Vec3): Hand {
  const axis = normalize3(thumb);
  const along = squareTo(forward, axis);
  const palm = side > 0 ? cross(axis, along) : cross(along, axis);
  return { wrist: add(add(at, along, -GRIP.along), palm, -GRIP.off), along, palm, curl: 1, elbow };
}

export function shoulderOf(side: Side, raised = 0): Vec3 {
  return mirror(add(BODY.shoulder, [0, 1, 0], raised), side);
}

/** Shoulder, elbow, wrist, fingertips (of a flat hand). */
export function armJoints(hand: Hand, side: Side, raised = 0): [shoulder: Vec3, elbow: Vec3, wrist: Vec3, tips: Vec3] {
  const shoulder = shoulderOf(side, raised);
  return [shoulder, bend(shoulder, hand.wrist, BODY.upperArm, BODY.forearm, hand.elbow), hand.wrist, add(hand.wrist, hand.along, BODY.hand)];
}

export function drawArms(kit: Kit, hands: readonly [right: Hand, left: Hand], raised: readonly [number, number] = [0, 0]): void {
  hands.forEach((hand, i) => {
    const side = SIDES[i];
    const [shoulder, elbow] = armJoints(hand, side, raised[i]);
    const arm = tube(
      [add(add(shoulder, normalize3(sub(elbow, shoulder)), -0.042), [-0.04 * side, 0, 0]), add(add(shoulder, normalize3(sub(elbow, shoulder)), -0.008), [-0.014 * side, 0, 0]), lerp3(shoulder, elbow, 0.34), lerp3(shoulder, elbow, 0.78), lerp3(elbow, hand.wrist, 0.1), lerp3(elbow, hand.wrist, 0.5), lerp3(elbow, hand.wrist, 0.9)],
      [[0.034, 0.04], [0.06, 0.064], [0.068, 0.072], [0.056, 0.06], [0.055, 0.058], [0.052, 0.054], [0.04, 0.042]],
      2,
      0.02,
      planeOf(shoulder, elbow, hand.wrist),
    );
    addSheet(kit, arm, TONE.jacket, 20, 28);
    for (const t of [0.28, 0.34, 0.5, 0.55, 0.6, 0.66]) lineOn(kit, arm, [[0.1, t], [0.25, t + 0.016], [0.4, t - 0.01]], 0.0035);
    lineOn(kit, arm, [[side > 0 ? 0 : 0.5, 0.1], [side > 0 ? 0 : 0.5, 0.5], [side > 0 ? 0 : 0.5, 0.96]], 0.003);
    hatch(kit, arm, [0.32, 0.55], [0.1, 0.95], 15, 0.0028, 60 + side);
    hatch(kit, arm, [0.0, 0.1], [0.2, 0.9], 6, 0.0028, 64 + side);
    drawGlove(kit, hand, side, normalize3(sub(hand.wrist, elbow)));
  });
}

export function drawGlove(kit: Kit, { wrist, along, palm, curl }: Hand, side: Side, forearm: Vec3): void {
  const thumb = side > 0 ? cross(along, palm) : cross(palm, along);
  const at = (up: number, off: number, across: number): Vec3 => add(add(add(wrist, along, up), palm, off), thumb, across);
  // Cuff over the sleeve, and the back of the hand.
  addSheet(kit, tube([add(wrist, forearm, -0.065), add(wrist, forearm, -0.03), add(wrist, forearm, 0.008)], [[0.05, 0.052], [0.046, 0.048], [0.036, 0.036]]), TONE.dark, 16, 4);
  const slab: Sheet = (a, t) => {
    const [c, s] = [Math.cos(a * TURN), Math.sin(a * TURN)];
    const wide = lerp(0.034, 0.047, smoothstep(0, 0.6, t));
    return at(lerp(-0.012, 0.094, t), s * lerp(0.026, 0.019, t), Math.sign(c) * Math.abs(c) ** 0.75 * wide);
  };
  addSheet(kit, slab, TONE.dark, 16, 5);
  // Knuckles and seams, on the side away from the palm.
  lineOn(kit, slab, [[0.95, 0.75], [0.75, 0.86], [0.55, 0.75]], 0.004);
  for (const a of [0.66, 0.75, 0.84]) lineOn(kit, slab, [[a, 0.2], [a, 0.82]], 0.0025);
  // Little finger to forefinger.
  [0.86, 1, 1.04, 0.96].forEach((long, f) => {
    const across = -0.036 + f * 0.024;
    const bones: Vec3[] = [at(0.084, 0, across)];
    let angle = 0;
    [0.036, 0.03, 0.022].forEach((bone, k) => {
      angle += curl * [1.25, 1.35, 0.85][k] + 0.12;
      const p = bones[bones.length - 1];
      bones.push(add(add(p, along, Math.cos(angle) * bone * long), palm, Math.sin(angle) * bone * long));
    });
    wire(kit, bones, (t) => lerp(0.0125, 0.0105, t), TONE.dark, { around: 7, per: 3 });
  });
  wire(kit, [at(0.02, 0.008, 0.03), at(0.05, 0.012 + 0.012 * curl, 0.056 - 0.006 * curl), at(0.08, 0.012 + 0.034 * curl, 0.054 - 0.018 * curl)], 0.0125, TONE.dark, { around: 7, per: 3 });
}

/* ---------- harness ---------- */

/** The belt sits on the hip bones, over the jacket. */
const BELT = { y: -0.615, half: 0.024 } as const;
const belt = tube([[0, BELT.y + BELT.half, 0.034], [0, BELT.y, 0.034], [0, BELT.y - BELT.half, 0.035]], [[0.165, 0.127], [0.168, 0.13], [0.168, 0.13]], 2.4);

/** The two tie-in points at the front of the harness: the rope goes through
 *  both, and the belay loop joins them. */
export const TIE_IN = { upper: [0, -0.628, -0.112] as Vec3, lower: [0, -0.715, -0.108] as Vec3 } as const;
/** Bottom of the belay loop, where a belay device's locker hangs. */
export const BELAY_LOOP: Vec3 = [0, -0.672, -0.138];

/** On the harness: a gear loop's lowest point, by side and place (0 =
 *  front). */
export function gearLoop(side: Side, place: 0 | 1, t: number): Vec3 {
  const [from, to] = place === 0 ? [0.9, 0.99] : [0.02, 0.13];
  const around = lerp(from, to, t);
  const p = belt(side > 0 ? around : 0.5 - around, 1);
  const out = normalize3([p[0], 0, p[2] - 0.034]);
  const droop = Math.sin(Math.PI * t);
  return add([p[0], p[1] + 0.012 - 0.042 * droop, p[2]], out, 0.006 + 0.014 * droop);
}

/** Without `legs`, only what sits on the hips. */
export function drawHarness(kit: Kit, legs: readonly Leg[] = []): void {
  addSheet(kit, belt, TONE.dark, 36, 2, false);
  for (const t of [0.04, 0.96]) band(kit, belt, t, 0.005, 0, [0, 1]);
  // Buckle, left of the middle.
  const q = belt(0.71, 0.5);
  wire(kit, [add(q, [-0.02, 0.016, -0.004]), add(q, [0.02, 0.016, -0.006]), add(q, [0.02, -0.016, -0.006]), add(q, [-0.02, -0.016, -0.004])], 0.0035, TONE.helmet, { closed: true, per: 1, around: 4 });
  for (const side of SIDES) {
    for (const place of [0, 1] as const) wire(kit, Array.from({ length: 6 }, (_, k) => gearLoop(side, place, k / 5)), 0.0042, TONE.dark, { per: 2, around: 5 });
  }
  legs.forEach((leg, i) => {
    const side = SIDES[i];
    const sheet = legSheet(leg, side);
    const loop = cuff(sheet, 0.16, 0.245, 0.006);
    addSheet(kit, loop, TONE.dark, 22, 2, false);
    for (const t of [0.02, 0.98]) band(kit, loop, t, 0.0045, 0, [0, 1]);
    // Elastic risers behind; in front the loops meet at the tie-in.
    const [top, bottom] = [belt(side > 0 ? 0.18 : 0.32, 1), loop(0.25, 0.05)];
    wire(kit, [top, add(lerp3(top, bottom, 0.5), [0, 0, 0.012]), bottom], 0.004, TONE.dark, { per: 3, around: 4 });
    const inner = loop(side > 0 ? 0.66 : 0.84, 0.3);
    wire(kit, [inner, add(lerp3(inner, TIE_IN.lower, 0.6), [0, 0, -0.012]), TIE_IN.lower], 0.012, TONE.dark, { per: 3, flat: { ratio: 0.3, face: [0, 0, 1] } });
  });
  // The belay loop.
  const [u, l] = [TIE_IN.upper, TIE_IN.lower];
  wire(kit, [add(u, [0, 0.004, 0]), add(lerp3(u, l, 0.3), [0, 0, -0.026]), add(lerp3(u, l, 0.7), [0, 0, -0.026]), add(l, [0, -0.004, 0])], 0.009, TONE.rope, { per: 3, flat: { ratio: 0.35, face: [0, 0, 1] } });
}

/** The rope tied in: through both points, with a figure-eight just off the
 *  harness. Returns the way the rope leaves it. */
export function drawTieIn(kit: Kit, r: number): Vec3 {
  const { upper: u, lower: l } = TIE_IN;
  const knot: Vec3 = [-0.004, -0.668, -0.182];
  wire(kit, [add(knot, [0, 0.022, 0.012]), add(u, [0, 0.012, -0.022]), add(u, [0, -0.006, 0.006]), add(l, [0, 0.004, 0.004]), add(l, [0, -0.008, -0.022]), add(knot, [0, -0.022, 0.012])], r, TONE.rope, { per: 4 });
  // A figure eight, followed through: two strands side by side.
  for (const strand of [-1, 1]) {
    const eight = Array.from({ length: 14 }, (_, k): Vec3 => {
      const s = (k / 14) * TURN;
      return add(knot, [0.016 * Math.sin(2 * s) + strand * r * 0.95, 0.034 * Math.cos(s), 0.0085 * Math.sin(3 * s) - 0.001]);
    });
    wire(kit, eight, r, TONE.rope, { closed: true, per: 3 });
  }
  return add(knot, [0, -0.03, -0.004]);
}

/* ---------- what hangs on the harness ---------- */

export type Rack = "draw" | "alpine-draw" | "cam" | "nuts" | "screw" | "locker";

/** One piece hanging from `top`; `out` is away from the body. */
export function hang(kit: Kit, top: Vec3, out: Vec3, kind: Rack, size = 1): void {
  const down = normalize3(add([0, -1, 0], out, 0.1));
  const across = normalize3(cross(down, out));
  const at = (d: number, x = 0, o = 0) => add(add(add(top, down, d), across, x), out, o);
  if (kind === "draw") {
    carabiner(kit, top, down, across, 0.095, TONE.helmet, 0.0042);
    wire(kit, [at(0.088), at(0.15), at(0.205)], 0.0085, TONE.rope, { per: 2, flat: { ratio: 0.35, face: out } });
    carabiner(kit, at(0.2), down, across, 0.095, TONE.helmet, 0.0042);
  } else if (kind === "alpine-draw") {
    carabiner(kit, top, down, across, 0.095, TONE.helmet, 0.0042);
    for (const s of [-1, 0, 1]) wire(kit, [at(0.09), at(0.15, 0.014 * s, 0.006 * s), at(0.215, 0.002 * s)], 0.0045, TONE.pack, { per: 3, around: 4 });
    carabiner(kit, at(0.21), down, across, 0.095, TONE.helmet, 0.0042);
  } else if (kind === "locker") {
    carabiner(kit, top, down, across, 0.11, TONE.helmet, 0.0055);
  } else if (kind === "cam") {
    carabiner(kit, top, down, across, 0.085, TONE.helmet, 0.0038);
    wire(kit, [at(0.08), at(0.13)], 0.007, TONE.rope, { per: 2, flat: { ratio: 0.35, face: out } });
    wire(kit, [at(0.13), at(0.215)], 0.0045, TONE.helmet, { per: 1, around: 5 });
    wire(kit, [at(0.16, -0.022), at(0.16, 0.022)], 0.004, TONE.dark, { per: 1, around: 5 });
    // Four lobes on an axle.
    for (const [x, turn] of [[-0.017, 1], [-0.006, -1], [0.006, 1], [0.017, -1]]) {
      const lobe = [[-0.012, 0], [0.004, 0.016 * size], [0.026 * size, 0.018 * size], [0.02 * size, -0.004]].map(([d, o]) => at(0.215 + d, x, o * turn));
      wire(kit, lobe, 0.0042, TONE.helmet, { closed: true, per: 2, around: 4 });
    }
  } else if (kind === "nuts") {
    carabiner(kit, top, down, across, 0.095, TONE.helmet, 0.0042);
    [-2, -1, 0, 1, 2].forEach((s, i) => {
      const long = 0.2 + 0.012 * ((i * 3) % 4);
      wire(kit, [at(0.085), at(0.13, 0.008 * s, 0.003 * s), at(long, 0.013 * s, 0.004 * s)], 0.0018, TONE.helmet, { per: 2, around: 4 });
      wire(kit, [at(long, 0.013 * s, 0.004 * s), at(long + 0.016 + 0.003 * i, 0.0135 * s, 0.004 * s)], 0.006 + 0.0008 * i, TONE.helmet, { per: 1, around: 4 });
    });
  } else {
    // An ice screw, hanger up, teeth down.
    wire(kit, [at(0.004), at(0.17)], 0.0085, TONE.helmet, { per: 1, around: 8 });
    wire(kit, [at(0.0, -0.014), at(0.0, 0.016), at(0.034, 0.03), at(0.03, 0.002)], 0.0045, TONE.dark, { closed: true, per: 2, around: 4 });
    for (let i = 0; i < 5; i++) kit.b.add([at(0.06 + i * 0.02, -0.008, 0.009), at(0.068 + i * 0.02, 0.008, 0.009)], out, { width: 0.004, alpha: 1 });
  }
}

/** Hang a row of pieces from a gear loop. */
export function rack(kit: Kit, side: Side, place: 0 | 1, pieces: readonly Rack[]): void {
  pieces.forEach((kind, i) => {
    const t = pieces.length > 1 ? lerp(0.2, 0.82, i / (pieces.length - 1)) : 0.5;
    const p = gearLoop(side, place, t);
    hang(kit, add(p, [0, 0.008, 0]), normalize3([p[0], 0, p[2] - 0.034]), kind, 0.8 + 0.25 * ((i * 2) % 3));
  });
}

