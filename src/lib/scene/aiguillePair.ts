/**
 * The two climbers on the aiguille across from P2 (SPEC §18.2): one hanging in
 * the harness at the anchor with both feet on the rock, belaying; the other
 * leading above, the rope between them through two pieces. Seen from the side
 * against the sky, forty metres off, so each is a handful of pen strokes; at
 * true size, that is about 30 px tall. Stage metres. Pure.
 */

import { BODY } from "./person";
import { distance } from "./figureKit";
import { type Vec3, lerp, smoothstep } from "./math";
import { type StrokeArrays, StrokeBuilder } from "./strokes";

/** Out from the rock, and up, metres. */
type P = readonly [out: number, up: number];

interface Limb {
  bone: "torso" | "thigh" | "shank" | "upperArm" | "forearm";
  from: P;
  to: P;
  width: readonly [number, number];
}
export interface AiguilleClimber {
  role: "hanging belay" | "leading";
  /** Heights are from here (NEEDLE's own height scale). */
  at: number;
  limbs: readonly Limb[];
  head: P;
  /** What touches the rock. */
  feet: readonly P[];
  hands: readonly P[];
  tieIn: P;
}

/** Height of the anchor on the aiguille, and of the leader's lower foot. */
const ANCHOR = 12.8;
const LEADER = ANCHOR + 4.35;

function person(role: AiguilleClimber["role"], at: number, j: { hip: P; neck: P; head: P; tieIn: P; knees: [P, P]; feet: [P, P]; elbows: [P, P]; hands: [P, P] }): AiguilleClimber {
  const shoulder: P = [lerp(j.neck[0], j.hip[0], 0.12), lerp(j.neck[1], j.hip[1], 0.12)];
  const limbs = [0, 1].flatMap((i): Limb[] => [
    { bone: "thigh", from: j.hip, to: j.knees[i], width: [0.17, 0.13] },
    { bone: "shank", from: j.knees[i], to: j.feet[i], width: [0.125, 0.1] },
    { bone: "upperArm", from: shoulder, to: j.elbows[i], width: [0.12, 0.1] },
    { bone: "forearm", from: j.elbows[i], to: j.hands[i], width: [0.095, 0.085] },
  ]);
  return { role, at, limbs: [...limbs, { bone: "torso", from: j.neck, to: j.hip, width: [0.24, 0.23] }], head: j.head, feet: j.feet, hands: j.hands, tieIn: j.tieIn };
}

/** Exactly these two. */
export const AIGUILLE_PAIR: readonly [AiguilleClimber, AiguilleClimber] = [
  // Sitting back in the harness, weight on the anchor: thighs level, feet
  // flat on the rock below the knees, looking up.
  person("hanging belay", ANCHOR, {
    hip: [0.53, -0.94],
    neck: [0.67, -0.44],
    head: [0.7, -0.27],
    tieIn: [0.41, -0.88],
    knees: [[0.14, -0.77], [0.16, -0.96]],
    feet: [[0.03, -1.18], [0.03, -1.36]],
    // One hand on the live rope, the brake hand down by the hip.
    elbows: [[0.46, -0.66], [0.62, -0.79]],
    hands: [[0.3, -0.48], [0.4, -1.02]],
  }),
  // A high step and a long reach, hips in to the rock.
  person("leading", LEADER, {
    hip: [0.3, 0.86],
    neck: [0.27, 1.38],
    head: [0.27, 1.55],
    tieIn: [0.18, 0.92],
    knees: [[0.24, 0.45], [0.05, 0.74]],
    feet: [[0.04, 0.06], [0.03, 0.4]],
    elbows: [[0.13, 1.6], [0.17, 1.14]],
    hands: [[0.03, 1.83], [0.03, 1.32]],
  }),
];

/** The leader's protection: heights on the aiguille. */
export const PAIR_PIECES: readonly number[] = [ANCHOR + 2.0, ANCHOR + 4.1];

/** `edge(y)`: the skyline of the aiguille at a height, stage metres. `out`:
 *  the way the open air is, across the view (unit, level). */
export function drawAiguillePair(edge: (y: number) => Vec3, out: Vec3): StrokeArrays {
  const b = new StrokeBuilder();
  const towards: Vec3 = [-out[2], 0, out[0]];
  const place = (y: number, off: number): Vec3 => {
    const [x, , z] = edge(y);
    return [x + out[0] * off, y, z + out[2] * off];
  };
  const pen = (points: Vec3[], width: number | number[]) => b.add(points, towards, { width: typeof width === "number" ? points.map(() => width) : width, alpha: 1 });

  const figures = AIGUILLE_PAIR.map((c) => {
    // The body keeps its shape beside uneven rock: it hangs off the furthest
    // point near it, and only hands and feet follow the surface.
    const heights = [...c.feet, ...c.hands].map(([, up]) => c.at + up);
    const [lo, hi] = [Math.min(...heights), Math.max(...heights)];
    const reach = (p: Vec3) => p[0] * out[0] + p[2] * out[2];
    const base = Array.from({ length: 13 }, (_, i) => edge(lerp(lo, hi, i / 12))).reduce((m, p) => (reach(p) > reach(m) ? p : m));
    const at = ([o, up]: P): Vec3 => {
      const y = c.at + up;
      const free: Vec3 = [base[0] + out[0] * o, y, base[2] + out[2] * o];
      const held = place(y, o);
      const t = smoothstep(0.03, 0.22, o);
      return [lerp(held[0], free[0], t), y, lerp(held[2], free[2], t)];
    };
    for (const { from, to, width } of c.limbs) pen([at(from), at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]), at(to)], [width[0], (width[0] + width[1]) / 2, width[1]]);
    for (const [o, up] of c.feet) pen([at([o + 0.09, up - 0.03]), at([o - 0.02, up + 0.015])], [0.1, 0.08]);
    // Helmet, tipped back to look up.
    const [hx, hy] = c.head;
    pen([[0.055, -0.085], [0.02, -0.03], [-0.01, 0.045], [-0.03, 0.1]].map(([x, y]) => at([hx + x, hy + y])), [0.13, 0.245, 0.25, 0.13]);
    return { ...c, place: at };
  });

  const [belayer, leader] = figures;
  // Pack on the leader's back.
  pen([[0.43, 1.36], [0.46, 1.16], [0.44, 0.96]].map((p) => leader.place(p as unknown as P)), [0.15, 0.2, 0.15]);

  /* The anchor: two pieces brought to one point, the belayer's weight on it. */
  const master = place(ANCHOR - 0.14, 0.12);
  for (const up of [0.34, 0.12]) {
    pen([place(ANCHOR + up, 0), master], 0.045);
    pen([place(ANCHOR + up + 0.035, 0.0), place(ANCHOR + up - 0.035, 0.03)], 0.1);
  }
  pen([master, belayer.place(belayer.tieIn)], 0.055);

  /* The rope: device, guide hand, both pieces, the leader's harness. */
  const clips = PAIR_PIECES.map((y) => place(y, 0.15));
  PAIR_PIECES.forEach((y, i) => {
    pen([place(y + 0.06, 0), clips[i]], 0.05);
    pen([place(y + 0.09, -0.01), place(y + 0.02, 0.03)], 0.1);
  });
  const run = [belayer.place(belayer.tieIn), belayer.place(belayer.hands[0]), ...clips, leader.place(leader.tieIn)];
  const rope: Vec3[] = [];
  for (let i = 0; i + 1 < run.length; i++) {
    for (let k = i ? 1 : 0; k <= 6; k++) {
      const t = k / 6;
      // Nearly straight between pieces, bellying a little into the air.
      const belly = Math.min(0.09, 0.035 * distance(run[i], run[i + 1])) * 4 * t * (1 - t);
      rope.push([0, 1, 2].map((c) => lerp(run[i][c], run[i + 1][c], t) + out[c] * belly) as Vec3);
    }
  }
  pen(rope, 0.05);
  return b.build();
}

/** Longest a bone may look from any side: its real length. */
export const BONE: Record<Limb["bone"], number> = { thigh: BODY.thigh, shank: BODY.shank, upperArm: BODY.upperArm, forearm: BODY.forearm + 0.09, torso: 0.53 };
