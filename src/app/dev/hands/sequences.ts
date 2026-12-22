/** Example routes for the climbing helper: rock (P1-P3), ice (P5), mixed (P4). */

import { Quaternion, Vector3 } from "three";
import { type ClimbPlan, type ClimbStep, type GripTarget, TASKS, WORK_SPOT, handFacing, planClimb } from "@/lib/hands";

const V = (x: number, y: number, z = 0) => new Vector3(x, y, z);
/** The wall in the preview, in front of the eye. */
export const WALL_Z = -0.56;

const facing = (lean = 0) => handFacing(V(0, 0, -1), V(Math.sin(lean), Math.cos(lean), 0));
const jam = (side: 1 | -1) => handFacing(V(side, 0, 0), V(0, 0.45, -1));

export interface Route {
  label: string;
  ground: "rock" | "ice" | "mixed";
  duration: number;
  plan: ClimbPlan;
  /** The piece placed at the route's gear step, and where. */
  piece?: { task: keyof typeof TASKS; at: Vector3 };
}

/** Placing gear during a climb: the task's right hand, moved to a point on
 *  the wall. */
function work({ task, at }: NonNullable<Route["piece"]>): (t: number) => GripTarget | null {
  return (t) => {
    const h = TASKS[task].sample(t).right;
    if (!h?.target) return null;
    const target = h.target as GripTarget;
    return { ...target, position: target.position.clone().sub(WORK_SPOT).add(at), quaternion: (target.quaternion as Quaternion).clone() };
  };
}

const SCREW = { task: "screw", at: V(0.05, 0.36, 0) } as const;
const TRICAM = { task: "tricam", at: V(0.03, 0.34, 0.012) } as const;

const rock: ClimbStep[] = [
  { position: V(0.17, 0.06, 0.012), quaternion: facing(0.1), pose: "jug" },
  { position: V(-0.13, 0.16, 0.01), quaternion: facing(-0.12), pose: "crimp" },
  { position: V(0.12, 0.3, -0.01), quaternion: jam(-1), pose: "handJam" },
  { position: V(-0.16, 0.4, 0.02), quaternion: facing(-0.05), pose: "slap" },
  { position: V(0.15, 0.52, 0.03), quaternion: handFacing(V(-0.8, 0, -0.6), V(0.1, 1, -0.3)), pose: "pinch" },
  { position: V(-0.14, 0.6, 0.012), quaternion: facing(-0.1), pose: "jug" },
];
const ice: ClimbStep[] = [
  { kind: "stick", position: V(0.15, 0.36) },
  { kind: "stick", position: V(-0.14, 0.5) },
  { kind: "gear", hand: "right", stow: "planted", weight: 4, work: work(SCREW) },
  { kind: "stick", position: V(0.16, 0.66), lean: 0.08 },
  { kind: "stick", position: V(-0.15, 0.8) },
];
// P4: hooks on edges and in a crack, sticks where there is ice, and a tricam.
const mixed: ClimbStep[] = [
  { kind: "hook", position: V(0.16, 0.3, 0.03) },
  { kind: "stick", position: V(-0.17, 0.42), lean: -0.06 },
  { kind: "gear", hand: "right", stow: "harness", weight: 4.5, work: work(TRICAM) },
  { kind: "hook", position: V(0.05, 0.56, 0.0), depth: 0.02, lean: 0.1 },
  // A good hold: the left tool goes on the harness for a move.
  { position: V(-0.15, 0.6, 0.03), quaternion: facing(-0.1), pose: "jug", weight: 1.5 },
  { kind: "stick", position: V(0.17, 0.76) },
  { kind: "hook", position: V(-0.1, 0.86, 0.03), weight: 1.4 },
];

const onRock = (x: number, y: number): ClimbStep & { kind?: "hand" } => ({ position: V(x, y, 0.012), quaternion: facing(x * 0.6), pose: "jug" });

export const ROUTES = {
  rock: { label: "Rock, bare gloves (P1-P3)", ground: "rock", duration: 16, plan: planClimb(rock, { start: { left: onRock(-0.15, -0.06), right: onRock(0.16, -0.16) } }) },
  ice: { label: "Steep ice, two tools (P5)", ground: "ice", duration: 22, piece: SCREW, plan: planClimb(ice, { start: { left: { kind: "stick", position: V(-0.14, 0.2) }, right: { kind: "stick", position: V(0.15, 0.06) } } }) },
  mixed: { label: "Mixed, hooks and sticks (P4)", ground: "mixed", duration: 28, piece: TRICAM, plan: planClimb(mixed, { start: { left: { kind: "hook", position: V(-0.14, 0.14, 0.03) }, right: { kind: "stick", position: V(0.16, 0.02) } } }) },
} as const satisfies Record<string, Route>;
export type RouteName = keyof typeof ROUTES;
