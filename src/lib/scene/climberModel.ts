/**
 * The leader seen up close from behind (SPEC §16, §18): what the camera goes
 * through on its way into first person, and out of at the last belay.
 * Metres; the origin is the eye, y up, facing -z. The body itself is in
 * person.ts; here are the pack with its ice tools, and the two stances.
 */

import {
  type Kit,
  TONE,
  add,
  addSheet,
  band,
  finish,
  hanging,
  hatch,
  lineOn,
  newKit,
  tube,
  wire,
} from "./figureKit";
import { type Vec3, clamp01, lerp, normalize3 } from "./math";
import {
  CLIMBER_EYE,
  type Hand,
  type Lamp,
  type Leg,
  SIDES,
  TIE_IN,
  armJoints,
  drawArms,
  drawFace,
  drawHarness,
  drawHelmet,
  drawJacket,
  drawLegs,
  drawTieIn,
  gripOf,
  hang,
  holding,
  lampOf,
  legJoints,
  rack,
} from "./person";
import type { Drawing } from "./scenery";

export { CLIMBER_EYE, CLIMBER_HEIGHT, HELMET, helmet } from "./person";
export { TONE } from "./figureKit";

/** "reach": at the foot of the wall, a hand and a foot on the rock. "belay":
 *  at the last anchor, bringing up the second. */
export type ClimberPose = "reach" | "belay";

/** Radius of the rope: 10 mm, single. */
export const ROPE_RADIUS = 0.005;

/** Where the leader's eye is at the foot of P1, stage metres: close enough
 *  for the first hold (face.ts: a ledge at u 0.62, v 1.87) and the first
 *  foothold (u 0.35, v 0.46). */
export const LEADER_AT_FOOT: Vec3 = [0.25, CLIMBER_EYE, 0.8];

/* ---------- stances ---------- */

interface Stance {
  hands: readonly [right: Hand, left: Hand];
  raised: readonly [number, number];
  legs: readonly [right: Leg, left: Leg];
}

const STANDING: Stance["legs"] = [
  { ankle: [0.125, -1.51, 0.0], toes: [0.22, 0, -1], knee: [0.25, 0, -1] },
  { ankle: [-0.12, -1.51, 0.07], toes: [-0.2, 0, -1], knee: [-0.2, 0, -1] },
];

/** At the last anchor: the locker with the Munter hitch, and the two strands
 *  of it in the leader's hands. The strand to the second comes up from
 *  behind; the brake strand runs beside it, where a Munter holds best. */
export const BELAY_HMS: Vec3 = [0.0, -0.4, -0.5];
const LOAD_AT: Vec3 = [-0.13, -0.53, -0.4];
const BRAKE_AT: Vec3 = [0.11, -0.63, -0.38];

export const STANCES: Record<ClimberPose, Stance> = {
  reach: {
    hands: [
      // Over the edge of the ledge, and at the back gear loop.
      { wrist: [0.365, 0.118, -0.428], along: normalize3([0.0, 0.95, -0.32]), palm: normalize3([0, -0.32, -0.95]), curl: 0.32, elbow: [0.75, -0.65, 0.1] },
      { ...holding(-1, [-0.205, -0.655, 0.075], [0.1, 0.15, -1], [0.35, -1, 0], [-0.75, -0.1, 0.9]), curl: 0.6 },
    ],
    raised: [0.03, 0],
    legs: [
      { ankle: [0.115, -1.048, -0.42], toes: [-0.05, 0.02, -1], knee: [0.85, 0.35, -0.5] },
      { ankle: [-0.13, -1.51, 0.05], toes: [-0.25, 0, -1], knee: [-0.25, 0, -1] },
    ],
  },
  belay: {
    hands: [
      holding(1, BRAKE_AT, [-0.3, 0.8, -0.4], [-0.25, -0.1, -1], [0.7, -0.6, 0.5]),
      holding(-1, LOAD_AT, [0.5, 0.6, -0.45], [0.35, 0.1, -1], [-0.7, -0.6, 0.5]),
    ],
    raised: [0, 0],
    legs: STANDING,
  },
};

/** Shoulder, elbow, wrist and fingertips; hip, knee and ankle. Right, then
 *  left. */
export function jointsOf(pose: ClimberPose): { arms: Vec3[][]; legs: Vec3[][] } {
  const { hands, raised, legs } = STANCES[pose];
  return { arms: hands.map((hand, i) => armJoints(hand, SIDES[i], raised[i])), legs: legs.map((leg, i) => legJoints(leg, SIDES[i])) };
}

/** The leader's headlamp at the foot of the wall, stage metres. */
const LEADER_LOOKS_UP = 0.12;
export function leaderLamp(): Lamp {
  const { at, direction } = lampOf(0);
  // The helmet itself stays level (the camera goes through it); the lamp is
  // tipped up on its bracket.
  return { at: add(LEADER_AT_FOOT, at), direction: normalize3([direction[0], direction[1] + LEADER_LOOKS_UP, direction[2]]) };
}

/* ---------- pack and tools ---------- */

const PACK = {
  path: [[0, -0.165, 0.255], [0, -0.31, 0.27], [0, -0.47, 0.27], [0, -0.595, 0.25]] as Vec3[],
  radii: [[0.135, 0.09], [0.15, 0.106], [0.147, 0.106], [0.118, 0.08]] as [number, number][],
  square: 3.4,
} as const;
const pack = tube(PACK.path, PACK.radii, PACK.square, 0.005);

/** The outside of the pack behind (x, y), a little proud of it. */
function onPack(x: number, y: number, lift = 0): Vec3 {
  const { path, radii, square } = PACK;
  const i = Math.min(path.length - 2, Math.max(0, path.findIndex((p, k) => k > 0 && y >= p[1]) - 1));
  const u = clamp01((y - path[i][1]) / (path[i + 1][1] - path[i][1]));
  const [wide, deep, z] = [lerp(radii[i][0], radii[i + 1][0], u), lerp(radii[i][1], radii[i + 1][1], u), lerp(path[i][2], path[i + 1][2], u)];
  return [x, y, z + deep * Math.max(0, 1 - Math.min(1, Math.abs(x) / wide) ** square) ** (1 / square) + lift];
}

function drawPack(kit: Kit): void {
  addSheet(kit, pack, TONE.pack, 44, 16);
  const lid = tube([[0, -0.128, 0.25], [0, -0.155, 0.26], [0, -0.222, 0.268]], [[0.1, 0.075], [0.142, 0.103], [0.153, 0.118]], 3.2, 0.006);
  addSheet(kit, lid, TONE.pack, 44, 8);
  band(kit, lid, 0.55, 0.003);
  band(kit, lid, 0.97, 0.006);
  lineOn(kit, lid, [[0.14, 0.95], [0.17, 0.62], [0.25, 0.52], [0.33, 0.62], [0.36, 0.95]], 0.003);
  hatch(kit, lid, [0.36, 0.5], [0.1, 0.95], 10, 0.0026, 43);
  // Front panel seams, and the two straps across it with their buckles.
  for (const a of [0.155, 0.345]) lineOn(kit, pack, [[a, 0.1], [a + 0.002, 0.5], [a, 0.93]], 0.0035);
  for (const y of [-0.41, -0.465]) {
    wire(kit, [-0.13, -0.07, 0, 0.07, 0.13].map((x) => onPack(x, y - 0.01 * (1 - Math.abs(x) * 7), 0.002)), 0.0065, TONE.pack, { per: 2, flat: { ratio: 0.3, face: [0, 0, 1] } });
    wire(kit, [onPack(0.012, y - 0.01, 0.006), onPack(0.045, y - 0.008, 0.006)], 0.01, TONE.dark, { per: 1, flat: { ratio: 0.5, face: [0, 0, 1] } });
  }
  band(kit, pack, 0.87, 0.0035);
  hatch(kit, pack, [0.38, 0.5], [0.12, 0.95], 18, 0.003, 40);
  hatch(kit, pack, [0.17, 0.33], [0.3, 0.55], 15, 0.0022, 41, 0.2);
  hatch(kit, pack, [0, 0.1], [0.12, 0.9], 8, 0.003, 42);
  // Shoulder straps: over the shoulders, down the chest, back under the arms.
  for (const s of SIDES) {
    wire(kit, [[0.075 * s, -0.2, 0.165], [0.092 * s, -0.158, 0.09], [0.105 * s, -0.17, -0.02], [0.112 * s, -0.26, -0.1], [0.125 * s, -0.4, -0.108], [0.168 * s, -0.49, -0.02], [0.155 * s, -0.54, 0.12], [0.12 * s, -0.56, 0.2]], 0.026, TONE.pack, { per: 4, around: 8, flat: { ratio: 0.28, face: [0, 0.35, 1] } });
  }
  wire(kit, [[-0.112, -0.28, -0.115], [0, -0.285, -0.128], [0.112, -0.28, -0.115]], 0.008, TONE.dark, { per: 3, flat: { ratio: 0.4, face: [0, 0, 1] } });
}

/** The outline of a carried tool, for the right side, from the pick to the
 *  top of the grip: heads down at the bottom corners of the pack, picks laid
 *  inward across it under the webbing bridge, shafts bowed up its edges. */
export const CARRIED_TOOL = {
  pick: [[0.112, -0.578], [0.078, -0.572], [0.042, -0.557], [0.006, -0.532]],
  shaft: [[0.116, -0.584], [0.142, -0.53], [0.164, -0.45], [0.168, -0.37], [0.158, -0.3]],
  grip: [[0.158, -0.3], [0.147, -0.255], [0.139, -0.205], [0.132, -0.162]],
  pommel: [[0.133, -0.166], [0.123, -0.143], [0.1, -0.143], [0.087, -0.158]],
  spur: [[0.152, -0.27], [0.133, -0.281], [0.115, -0.276]],
} as const satisfies Record<string, readonly (readonly [number, number])[]>;

/** Two ice tools on the outside of the pack. */
function drawTools(kit: Kit): void {
  for (const side of SIDES) {
    // The left pick lies over the right one where they cross.
    const over = side < 0 ? 0.009 : 0;
    const lay = (points: readonly (readonly [number, number])[], lift: number): Vec3[] => points.map(([x, y]) => {
      const p = onPack(Math.min(x, 0.128), y, lift);
      return [x * side, y, p[2]];
    });
    const { pick, shaft, grip, pommel, spur } = CARRIED_TOOL;
    wire(kit, lay(shaft, 0.016), 0.0115, TONE.helmet, { per: 4, around: 8 });
    wire(kit, lay(grip, 0.017), 0.0155, TONE.dark, { per: 4, around: 8 });
    wire(kit, lay(pommel, 0.017), (t) => lerp(0.011, 0.0065, t), TONE.dark, { per: 3, around: 7 });
    wire(kit, lay(spur, 0.017), (t) => lerp(0.009, 0.005, t), TONE.dark, { per: 3, around: 6 });
    // Tape on the grip.
    lay(grip, 0.0335).slice(0, 3).forEach((p) => kit.b.add([add(p, [-0.013, -0.006, 0]), add(p, [0.013, 0.006, 0])], [0, 0, 1], { width: 0.0035, alpha: 1 }));
    // Head, with a small hammer or adze on the outside.
    wire(kit, lay([[0.126, -0.594], [0.116, -0.582], [0.104, -0.574]], 0.016), 0.0165, TONE.helmet, { per: 2, around: 8 });
    wire(kit, lay(side > 0 ? [[0.122, -0.592], [0.15, -0.6]] : [[0.122, -0.592], [0.142, -0.6], [0.158, -0.594]], 0.016), side > 0 ? 0.0115 : (t) => lerp(0.007, 0.013, t), TONE.helmet, { per: 2, flat: { ratio: side > 0 ? 0.9 : 0.35, face: [0, 1, 0.2] } });
    // The pick: a flat blade, toothed on the edge towards the grip.
    const blade = lay(pick, 0.014 + over);
    wire(kit, blade, (t) => lerp(0.0115, 0.0035, t), TONE.helmet, { per: 4, flat: { ratio: 0.3, face: [0, 0, 1] } });
    for (let i = 0; i < 9; i++) {
      const t = 0.24 + i * 0.085;
      const f = t * 3;
      const [k, u] = [Math.min(2, Math.floor(f)), f - Math.min(2, Math.floor(f))];
      const p = [0, 1, 2].map((q) => lerp(blade[k][q], blade[k + 1][q], u)) as Vec3;
      const tall = lerp(0.0115, 0.0035, t);
      kit.b.add([add(p, [0, tall * 0.2, 0.005]), add(p, [-0.0045 * side, tall + 0.007, 0.005])], [0, 0, 1], { width: 0.0035, alpha: 1 });
    }
    // The toggle through the eye of the head, and the elastic lock that
    // holds the shaft just under the grip.
    const eye = lay([[0.116, -0.584]], 0.034)[0];
    wire(kit, [add(eye, [-0.017 * side, 0.01, 0]), add(eye, [0.017 * side, -0.01, 0])], 0.0055, TONE.dark, { per: 1 });
    const lock = lay([[0.165, -0.322], [0.161, -0.304]], 0.016);
    wire(kit, lock, 0.019, TONE.dark, { per: 1, around: 8 });
    const cord = [[0.15, -0.318], [0.12, -0.33], [0.098, -0.35]].map(([x, y]) => add(onPack(Math.min(x, 0.128), y, 0.012), [(x - Math.min(x, 0.128)) * side, 0, 0])).map((p, i): Vec3 => [i ? p[0] * side : 0.15 * side, p[1], p[2]]);
    wire(kit, cord, 0.0022, TONE.dark, { per: 3, around: 4 });
    wire(kit, [cord[2], add(cord[2], [-0.004 * side, -0.014, 0])], 0.0055, TONE.dark, { per: 1 });
  }
  // The webbing bridge over the picks.
  for (const x of [-0.013, 0, 0.013]) {
    wire(kit, [onPack(x * 0.8, -0.5, 0.004), onPack(x, -0.53, 0.034), onPack(x * 1.3, -0.56, 0.032), onPack(x * 1.6, -0.592, 0.004)], 0.0062, TONE.pack, { per: 3, flat: { ratio: 0.3, face: [0, 0, 1] } });
  }
}

/** The pack with the tools on it, as both of them carry it. */
export function drawLoadedPack(kit: Kit): void {
  drawPack(kit);
  drawTools(kit);
}

/* ---------- the rope ---------- */

/** The rope at the last belay: tied in to the anchor in front; the hitch;
 *  the strand to the second, and the brake strand down to the slack. */
export function belayRope(): { tether: Vec3[]; load: Vec3[]; brake: Vec3[] } {
  const ground = -CLIMBER_EYE;
  const { hands } = STANCES.belay;
  return {
    tether: hanging([0, -0.7, -0.186], add(BELAY_HMS, [-0.03, 0.02, 0.0]), 0.05),
    load: [add(BELAY_HMS, [-0.012, -0.055, 0]), gripOf(hands[1]), [-0.21, -0.68, -0.23], [-0.27, -0.86, -0.02], [-0.29, -1.2, 0.2], [-0.25, ground + 0.03, 0.6], [-0.08, ground - 0.01, 1.3], [0.2, ground - 0.12, 2.4]],
    brake: [add(BELAY_HMS, [0.012, -0.055, 0]), gripOf(hands[0]), [0.16, -0.86, -0.36], [0.21, -1.25, -0.34], [0.26, ground + 0.03, -0.3], [0.36, ground + 0.012, -0.18], [0.44, ground + 0.012, -0.3], [0.34, ground + 0.02, -0.4], [0.25, ground + 0.025, -0.28], [0.37, ground + 0.03, -0.2]],
  };
}

function drawBelayRope(kit: Kit): void {
  hang(kit, add(BELAY_HMS, [0, 0.05, 0]), [0, 0, 1], "locker");
  const { tether, load, brake } = belayRope();
  for (const strand of [tether, load, brake]) wire(kit, strand, ROPE_RADIUS, TONE.rope, { per: 6 });
}

/* ---------- the leader ---------- */

/** The leader's face and lamp. The camera goes through their head, so these
 *  are left out once it is inside (party.ts). */
export function drawClimberFace(): Drawing {
  const kit = newKit();
  drawFace(kit);
  return finish(kit);
}

export function drawClimber(pose: ClimberPose): Drawing {
  const kit = newKit();
  const { hands, raised, legs } = STANCES[pose];
  drawHelmet(kit);
  drawJacket(kit);
  drawLoadedPack(kit);
  drawLegs(kit, legs);
  drawHarness(kit, legs);
  rack(kit, 1, 1, ["draw", "alpine-draw", "draw"]);
  rack(kit, 1, 0, ["cam", "cam", "cam"]);
  rack(kit, -1, 1, ["screw", "alpine-draw", "draw"]);
  rack(kit, -1, 0, ["nuts", "locker"]);
  drawArms(kit, hands, raised);
  drawTieIn(kit, ROPE_RADIUS);
  if (pose === "belay") drawBelayRope(kit);
  return finish(kit);
}

/** Where the rope leaves the leader's knot at the foot of the wall, stage
 *  metres. It runs to the belayer from here (belayer.ts). */
export const LEADER_ROPE_END: Vec3 = add(LEADER_AT_FOOT, [-0.004, -0.698, -0.186]);
/** The tie-in points themselves. */
export const LEADER_TIE_IN: Vec3 = add(LEADER_AT_FOOT, TIE_IN.upper);

