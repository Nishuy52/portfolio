/**
 * The belayer at the foot of P1 (SPEC §18.1), and the rope between them and
 * the leader. They stand close to the wall, left of the leader and half
 * turned to them, looking up: a tube device on the belay loop, the right hand
 * on the brake strand below it, the left on the live rope, and the rest of
 * the rope stacked beside them. Stage metres (climberModel.ts).
 */

import { LEADER_ROPE_END, ROPE_RADIUS, drawLoadedPack } from "./climberModel";
import { type Kit, TONE, add, carabiner, finish, hanging, newKit, placed, spin, together, wire } from "./figureKit";
import { type Vec3, lerp, lerp3, normalize3 } from "./math";
import { hash01 } from "./noise";
import {
  BELAY_LOOP,
  CLIMBER_EYE,
  type Hand,
  type Lamp,
  type Leg,
  drawArms,
  drawFace,
  drawHarness,
  drawHelmet,
  drawJacket,
  drawLegs,
  gripOf,
  holding,
  lampOf,
  rack,
} from "./person";
import type { Drawing } from "./scenery";

/** Where they stand (their eye), and how far they are turned from facing the
 *  wall towards the leader: left +, radians. */
export const BELAYER_AT: Vec3 = [-0.98, CLIMBER_EYE, 0.88];
export const BELAYER_TURN = -0.86;
const LOOKING_UP = 0.6;

/** From the belayer's own metres (eye at the origin, facing -z) to the
 *  stage's. */
const toStage = (p: Vec3): Vec3 => add(spin(p, BELAYER_TURN), BELAYER_AT);

/* Their own metres. */
/** The device hangs from its locker on the belay loop. */
const LOCKER: Vec3 = add(BELAY_LOOP, [0, 0.008, 0.002]);
const DEVICE: Vec3 = [0.004, -0.678, -0.262];
const GUIDE_AT: Vec3 = [-0.05, -0.43, -0.42];
const BRAKE_AT: Vec3 = [0.165, -0.85, -0.22];

const HANDS: readonly [right: Hand, left: Hand] = [
  holding(1, BRAKE_AT, [-0.65, 0.75, -0.1], [-0.1, -0.35, -1], [0.75, 0, 0.65]),
  holding(-1, GUIDE_AT, [-0.1, 0.6, -0.55], [0.6, 0.25, -0.7], [-0.8, -0.6, 0.2]),
];
const LEGS: readonly [right: Leg, left: Leg] = [
  { ankle: [0.15, -1.51, 0.09], toes: [0.35, 0, -1], knee: [0.3, 0, -1] },
  { ankle: [-0.13, -1.51, -0.12], toes: [-0.12, 0, -1], knee: [-0.12, 0, -1] },
];

/** Middle of the rope on the ground, stage metres. */
const STACK: Vec3 = [-0.55, 0, 1.2];

/** Where things are, on the stage. */
export const BELAY = {
  device: toStage(DEVICE),
  belayLoop: toStage(BELAY_LOOP),
  brakeHand: toStage(gripOf(HANDS[0])),
  guideHand: toStage(gripOf(HANDS[1])),
  stack: STACK,
} as const;

export function belayerLamp(): Lamp {
  const { at, direction } = lampOf(LOOKING_UP);
  return { at: toStage(at), direction: spin(direction, BELAYER_TURN) };
}

/** The rope on the stage. `live` runs from the leader's knot past their left
 *  hip to the guide hand and into the device; `brake` out of the device,
 *  through the brake hand and down to the stack. */
export function belayRopes(): { live: Vec3[]; brake: Vec3[] } {
  const { device, guideHand, brakeHand } = BELAY;
  const top = add(device, [0, 0.022, 0]);
  const under = add(device, [0, -0.022, 0]);
  const sag = hanging(LEADER_ROPE_END, guideHand, 0.24, 8);
  // Out of the knot it drops before it turns for the belayer.
  sag[1] = lerp3(sag[1], add(LEADER_ROPE_END, [-0.05, -0.09, -0.03]), 0.6);
  return {
    live: [...sag, lerp3(guideHand, top, 0.5), top],
    brake: [
      under,
      lerp3(under, brakeHand, 0.5),
      brakeHand,
      add(lerp3(brakeHand, [STACK[0], 0.3, STACK[2]], 0.5), [0.02, -0.06, 0]),
      [STACK[0] - 0.06, 0.12, STACK[2] - 0.04],
      [STACK[0] + 0.03, 0.07, STACK[2] + 0.08],
    ],
  };
}

/** A tube device: two slots, a wire keeper, the locker through both bights. */
function drawDevice(kit: Kit): void {
  const out: Vec3 = normalize3([DEVICE[0] - LOCKER[0], DEVICE[1] - LOCKER[1], DEVICE[2] - LOCKER[2]]);
  carabiner(kit, add(LOCKER, out, -0.012), out, [0, 1, 0], 0.112, TONE.helmet, 0.0058);
  for (const y of [-0.019, 0.019]) {
    wire(kit, [[-0.02, y], [0.028, y]].map(([x, h]) => add(DEVICE, [x, h, 0])), 0.013, TONE.dark, { per: 1, around: 8, flat: { ratio: 0.5, face: [0, 1, 0] } });
  }
  for (const x of [-0.02, 0.004, 0.028]) wire(kit, [add(DEVICE, [x, -0.02, 0]), add(DEVICE, [x, 0.02, 0])], 0.0055, TONE.dark, { per: 1 });
  wire(kit, [add(DEVICE, [-0.018, -0.012, 0.01]), add(DEVICE, [-0.02, -0.01, 0.05]), add(DEVICE, [-0.012, 0.0, 0.082])], 0.002, TONE.helmet, { per: 3, around: 4 });
  // The bight of rope through the device, round the locker.
  wire(kit, [[0, 0.022, 0], [0, 0.013, 0.026], [0, 0, 0.034], [0, -0.013, 0.026], [0, -0.022, 0]].map((p) => add(DEVICE, p as Vec3)), ROPE_RADIUS, TONE.rope, { per: 3 });
}

/** Rope stacked for the lead: laid down in loose loops, one on another, the
 *  leader's end on top. */
function drawStack(kit: Kit): void {
  const LOOPS = 13;
  const h = (i: number, k: number) => hash01(i, k, 919);
  const pts: Vec3[] = [];
  for (let i = 0; i < LOOPS; i++) {
    const up = i / (LOOPS - 1);
    const reach = lerp(0.2, 0.13, up);
    const [cx, cz] = [(h(i, 1) - 0.5) * 0.1, (h(i, 2) - 0.5) * 0.09];
    const [rx, rz] = [reach * (0.75 + 0.5 * h(i, 3)), reach * (0.6 + 0.45 * h(i, 4))];
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2 * (i % 2 ? -1 : 1) + h(i, 5);
      pts.push([STACK[0] + cx + rx * Math.cos(a), 0.008 + 0.075 * up + 0.016 * h(i * 7 + k, 6), STACK[2] + cz + rz * Math.sin(a)]);
    }
  }
  // The tail, tied in a stopper knot, lies outside the pile.
  pts.unshift([STACK[0] + 0.33, 0.008, STACK[2] + 0.1], [STACK[0] + 0.27, 0.008, STACK[2] + 0.02]);
  wire(kit, pts, ROPE_RADIUS, TONE.rope, { per: 4, around: 5 });
}

/** The belayer, the rope to the leader and the stack: one drawing, stage
 *  metres. */
export function drawBelayer(): Drawing {
  const kit = newKit();
  drawHelmet(kit, LOOKING_UP, false);
  drawFace(kit, LOOKING_UP);
  drawJacket(kit);
  drawLoadedPack(kit);
  drawLegs(kit, LEGS);
  drawHarness(kit, LEGS);
  rack(kit, 1, 1, ["locker", "alpine-draw"]);
  rack(kit, -1, 1, ["locker"]);
  drawArms(kit, HANDS);
  drawDevice(kit);
  const ropes = newKit();
  const { live, brake } = belayRopes();
  wire(ropes, live, ROPE_RADIUS, TONE.rope, { per: 5 });
  wire(ropes, brake, ROPE_RADIUS, TONE.rope, { per: 5 });
  drawStack(ropes);
  return together([placed(finish(kit), BELAYER_AT, BELAYER_TURN), finish(ropes)]);
}
