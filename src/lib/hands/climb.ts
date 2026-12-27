/**
 * Climbing helper: a pure function of progress from a list of steps to where
 * both hands and both tools are, so scroll can scrub it either way.
 *
 * Steps, in order:
 *   hand   a gloved hand on a hold: reach -> grip -> weight
 *   stick  an ice tool: loosen -> draw back -> swing -> stick -> weight
 *   hook   a tool's pick laid on a rock edge or into a crack: loosen ->
 *          reach -> place -> a steady pull down -> weight. No swing.
 *   gear   one hand puts its tool away and works, then takes it up again,
 *          while the other hangs on
 *
 * Positions are in one fixed frame of the caller's choosing (face metres:
 * +Y up the face, +Z out of it). Hands alternate unless a step says which.
 */

import { Quaternion, Vector3 } from "three";
import type { GripTarget } from "./ik";
import { type PoseName, type PoseSample, blendPoses, clonePose, easeInOut, getPose } from "./poses";
import type { Side } from "./skeleton";
import { STICK_DEPTH, type RigidPose, handOnTool, toolAtTip } from "./tool";

interface StepBase {
  hand?: Side;
  /** Length of this step relative to the others (default 1). */
  weight?: number;
}

export interface HandHold extends StepBase {
  kind?: "hand";
  position: Vector3;
  /** Hand orientation on the hold (+Z of the hand points away from it). */
  quaternion: Quaternion;
  pose: PoseName;
}

export interface ToolHold extends StepBase {
  kind: "stick" | "hook";
  /** Where the pick meets the surface: the ice, or the lip of the edge. */
  position: Vector3;
  /** Out of the surface (default +Z). */
  normal?: Vector3;
  /** Sideways lean of the shaft, radians (+ = head to the right). */
  lean?: number;
  /** How deep the pick goes, metres (stick 0.022, hook 0.006). */
  depth?: number;
}

export type Hold = HandHold | ToolHold;

export interface GearStep extends StepBase {
  kind: "gear";
  hand: Side;
  /** Where the tool goes: left in the ice where it is, or on the harness. */
  stow: "planted" | "harness";
  /** The work: progress 0..1 to a hand target (from the gear timeline). */
  work: (t: number) => GripTarget | null;
}

export type ClimbStep = Hold | GearStep;

export type ClimbPhase = "loosen" | "reach" | "draw" | "swing" | "stick" | "place" | "pull" | "grip" | "weight" | "stow" | "work" | "take";

export interface ClimbHandState {
  target: GripTarget;
  pose: PoseSample;
  phase: ClimbPhase;
  /** This hand's tool, wherever it is; null when it has none in use. */
  tool: RigidPose | null;
  /** Whether the hand is holding it. */
  holding: boolean;
}

export interface ClimbState {
  left: ClimbHandState;
  right: ClimbHandState;
  /** Step in progress, and 0..1 through it. */
  move: number;
  moveT: number;
  /** 0..1 over the whole climb. */
  progress: number;
  /** How far the body should have risen since the start: from the middle of
   *  the holds before to the middle of the holds after, eased. */
  bodyOffset: Vector3;
  /** 1 on the frame a pick bites, dying away: for ice chips. */
  impact: number;
  /** Load on the moving tool or hand, 0..1. */
  load: number;
}

export interface ClimbOptions {
  start: { left: Hold; right: Hold };
  first?: Side;
  /** How far a bare hand arcs off the wall between holds, metres. */
  arc?: number;
  /** Where a tool hangs on the harness, relative to the body: added to
   *  bodyOffset. Default: low at that side. */
  harness?: Record<Side, RigidPose>;
}

export interface ClimbPlan {
  steps: readonly ClimbStep[];
  /** t in 0..1 over the whole climb. */
  sample(t: number): ClimbState;
  /** How far each gear step's work has got: 0 before it, 1 once placed. Drive
   *  the gear's own timeline with it to keep the piece in the hand. */
  gear(t: number): { step: number; work: number }[];
}

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const DEG = Math.PI / 180;
const axis = (a: Vector3, deg: number) => new Quaternion().setFromAxisAngle(a, deg * DEG);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
/** Progress of a sub-phase. */
const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const isTool = (h: Hold): h is ToolHold => h.kind === "stick" || h.kind === "hook";

export const HOOK_DEPTH = 0.006;

/** The tool resting in or on its hold, before the weight comes on. */
export function toolOnHold(h: ToolHold): RigidPose {
  const n = (h.normal ?? Z).clone().normalize();
  // Yaw to face the surface; the shaft stays plumb, however the ice leans.
  const yaw = new Quaternion().setFromAxisAngle(Y, Math.atan2(n.x, n.z));
  const q = yaw.multiply(axis(Z, -(h.lean ?? 0) / DEG));
  const depth = h.depth ?? (h.kind === "stick" ? STICK_DEPTH : HOOK_DEPTH);
  return toolAtTip(h.position.clone().addScaledVector(n, -depth), q);
}

/** Turn a tool about its own pick tip. */
function pitched(tool: RigidPose, tip: Vector3, deg: number): RigidPose {
  // In the tool's frame, + tips the head back out of the wall.
  return toolAtTip(tip, tool.quaternion.clone().multiply(axis(X, deg)));
}
const tipOf = (h: ToolHold) => {
  const n = (h.normal ?? Z).clone().normalize();
  return h.position.clone().addScaledVector(n, -(h.depth ?? (h.kind === "stick" ? STICK_DEPTH : HOOK_DEPTH)));
};

export const mixPose = (a: RigidPose, b: RigidPose, t: number): RigidPose => ({
  position: a.position.clone().lerp(b.position, t),
  quaternion: a.quaternion.clone().slerp(b.quaternion, t),
});

const DEFAULT_HARNESS: Record<Side, RigidPose> = {
  // Head up through a clip on the harness, pick turned back.
  left: { position: new Vector3(-0.3, -0.72, 0.62), quaternion: axis(Y, 80).multiply(axis(X, 10)) },
  right: { position: new Vector3(0.3, -0.72, 0.62), quaternion: axis(Y, -80).multiply(axis(X, 10)) },
};

/** The part of a gear step spent working, between putting the tool away and taking it up. */
const GEAR_WORK = [0.16, 0.84] as const;

const settle = (t: number) => Math.exp(-7 * t) * Math.cos(26 * t);

/** A tool leaving its hold: 0 still on it, 1 clear of the wall. */
export function leaveHold(h: ToolHold, t: number): RigidPose {
  const n = (h.normal ?? Z).clone().normalize();
  const tip = tipOf(h);
  const base = toolOnHold(h);
  if (h.kind === "hook") {
    // Lift straight up off the edge, then away.
    const up = easeInOut(span(t, 0, 0.55));
    const out = easeInOut(span(t, 0.4, 1));
    tip.addScaledVector(Y, 0.03 * up).addScaledVector(n, 0.07 * out);
    return pitched(base, tip, -6 * up);
  }
  // Rock the handle up and down to loosen the pick, then draw it out.
  const rock = Math.sin(span(t, 0, 0.6) * Math.PI * 3) * (1 - span(t, 0.5, 0.75));
  const out = easeInOut(span(t, 0.5, 1));
  tip.addScaledVector(n, 0.09 * out).addScaledVector(Y, 0.012 * out);
  return pitched(base, tip, -7 * rock);
}

/** Shares of a swing by which the tool is drawn back, and is in. */
export const SWING = [0.4, 0.74] as const;
/** The tool points this far back over the shoulder before it, degrees. */
const COCKED = 105;

/** Bring a tool from `from` onto its hold. t 0..1. A swing starts from beside
 *  the head, over `shoulder`. */
export function arriveOnHold(h: ToolHold, from: RigidPose, t: number, shoulder: Vector3): { tool: RigidPose; phase: ClimbPhase; impact: number; load: number } {
  const n = (h.normal ?? Z).clone().normalize();
  const base = toolOnHold(h);
  const tip = tipOf(h);
  if (h.kind === "hook") {
    // Up in front of the shoulder and wait there in view while the edge comes
    // within reach, then in above it, set the pick down and load it.
    const up = shoulder.clone().multiply(new Vector3(0.7, 1, 1)).add(new Vector3(0, 0.08, 0));
    up.addScaledVector(n, base.position.clone().addScaledVector(n, 0.09).sub(up).dot(n));
    const raised: RigidPose = { position: up, quaternion: base.quaternion.clone().multiply(axis(X, 14)) };
    const over = pitched(base, tip.clone().addScaledVector(Y, 0.035).addScaledVector(n, 0.03), -4);
    if (t < 0.92) return { tool: mixPose(mixPose(from, raised, easeInOut(span(t, 0, 0.45))), over, easeInOut(span(t, 0.58, 0.92)) ** 2), phase: "reach", impact: 0, load: 0 };
    const down = easeInOut(span(t, 0.92, 0.965));
    const pull = easeInOut(span(t, 0.96, 1));
    const lift = 0.035 * (1 - down) + 0.004 * (1 - pull) * down;
    const tool = pitched(base, tip.clone().addScaledVector(Y, lift).addScaledVector(n, 0.03 * (1 - down)), -4 * (1 - down) + 5 * down * (1 - pull));
    return { tool, phase: down < 1 ? "place" : "pull", impact: 0, load: pull };
  }
  // The swing: the hand drawn back beside the head with the elbow up, the
  // tool behind the shoulder; the forearm comes over, the wrist flicks last
  // and the pick goes in nearly level. All in one plane, square to the ice.
  const [DRAWN, IN] = SWING;
  // Drawn back it never leans in over the head, whichever way the ice faces.
  const inward = n.x * shoulder.x < 0 ? Math.atan2(n.x, n.z) / DEG : 0;
  const turned = (back: number, u: number) => axis(Y, -inward * (1 - u)).multiply(base.quaternion).multiply(axis(X, back));
  const cocked: RigidPose = { position: shoulder.clone().add(new Vector3(0, 0.27, 0)).addScaledVector(n, 0.16), quaternion: turned(COCKED, 0) };
  const side = cocked.position.clone().sub(base.position).addScaledVector(n, -cocked.position.clone().sub(base.position).dot(n)).setY(0);
  if (t < DRAWN) {
    // Out and to the side on the way back, clear of ice and face.
    const tool = mixPose(from, cocked, easeInOut(t / DRAWN));
    tool.position.addScaledVector(side, 0.15 * Math.sin((Math.PI * t) / DRAWN)).addScaledVector(n, 0.1 * Math.sin((Math.PI * t) / DRAWN));
    return { tool, phase: "draw", impact: 0, load: 0 };
  }
  if (t < IN) {
    const u = span(t, DRAWN, IN) ** 1.4; // speeds up all the way in
    const via = base.position.clone().addScaledVector(n, 0.2).addScaledVector(Y, 0.16).addScaledVector(side, 0.7);
    const position = cocked.position.clone().multiplyScalar((1 - u) ** 2).addScaledVector(via, 2 * u * (1 - u)).addScaledVector(base.position, u * u);
    // The hand leads, the head follows.
    return { tool: { position, quaternion: turned(COCKED * (1 - u ** 2.2), u) }, phase: "swing", impact: 0, load: 0 };
  }
  // Dead stop with a shiver, a pull to try it, and weight.
  const s = span(t, IN, 1);
  const pull = Math.sin(Math.PI * span(s, 0.35, 0.7)) ** 2;
  return { tool: pitched(base, tip, 1.3 * settle(s) * (1 - s) + 2 * pull), phase: "stick", impact: Math.exp(-9 * s) * (1 - s), load: Math.max(0.5 * pull, easeInOut(span(s, 0.65, 1))) };
}

export function planClimb(steps: readonly ClimbStep[], opts: ClimbOptions): ClimbPlan {
  const arc = opts.arc ?? 0.08;
  const harness = opts.harness ?? DEFAULT_HARNESS;

  interface Move {
    step: ClimbStep;
    hand: Side;
    /** Both hands' holds as the step starts. */
    before: Record<Side, Hold>;
    after: Record<Side, Hold>;
    from: number;
    to: number;
  }
  const moves: Move[] = [];
  const current: Record<Side, Hold> = { ...opts.start };
  let next: Side = opts.first ?? "right";
  let clock = 0;
  for (const step of steps) {
    const hand = step.hand ?? next;
    const before = { ...current };
    if (step.kind !== "gear") {
      current[hand] = step;
      next = hand === "left" ? "right" : "left";
    }
    const length = step.weight ?? (step.kind === "gear" ? 3 : 1);
    moves.push({ step, hand, before, after: { ...current }, from: clock, to: clock + length });
    clock += length;
  }

  const middle = (h: Record<Side, Hold>) => h.left.position.clone().add(h.right.position).multiplyScalar(0.5);
  const origin = middle(opts.start);

  /** A hand at rest on its hold; `pull` 0..1 is how hard the tool is hung on. */
  const settled = (h: Hold, side: Side, pull = 1): ClimbHandState => {
    if (!isTool(h))
      return {
        target: { position: h.position.clone(), quaternion: h.quaternion.clone(), pose: h.pose, phase: "weight" },
        pose: clonePose(getPose(h.pose)),
        phase: "weight",
        tool: null,
        holding: false,
      };
    // Weight swings the handle in under the pick a touch and beds a hook down.
    const tip = tipOf(h);
    if (h.kind === "hook") tip.addScaledVector(Y, 0.004 * (1 - pull));
    return holdingTool(pitched(toolOnHold(h), tip, h.kind === "hook" ? 5 * (1 - pull) : 1.5 * (1 - pull)), side, "weight");
  };
  const holdingTool = (tool: RigidPose, side: Side, phase: ClimbPhase): ClimbHandState => ({
    target: { ...handOnTool(tool, side), pose: "toolGrip", phase },
    pose: clonePose(getPose("toolGrip")),
    phase,
    tool,
    holding: true,
  });

  /** The harness, as far up as the body has come by the start of a move. */
  const beltAt = (m: Move): RigidPose => {
    const h = harness[m.hand];
    return { position: h.position.clone().add(middle(m.before)).sub(origin), quaternion: h.quaternion.clone() };
  };
  /** Off its hold and down to the harness (0..1), and the way back. */
  const holster = (h: ToolHold, belt: RigidPose, t: number): RigidPose => {
    const off = 0.45;
    return t < off ? leaveHold(h, t / off) : mixPose(leaveHold(h, 1), belt, easeInOut(span(t, off, 1)));
  };

  function stepState(m: Move, k: number): { moving: ClimbHandState; impact: number; load: number; lift: number } {
    const { step, hand } = m;
    const from = m.before[hand];
    if (step.kind === "gear") return gearState(m, step, k);

    // Loosen / reach / arrive / weight.
    const lift = easeInOut(span(k, 0.7, 1));
    if (isTool(step)) {
      const LEAVE = isTool(from) ? 0.24 : 0.36;
      if (k < LEAVE) {
        const u = k / LEAVE;
        if (isTool(from)) return { moving: holdingTool(leaveHold(from, u), hand, "loosen"), impact: 0, load: 0, lift };
        // Off a hand hold, down to the harness for the tool.
        const at = handOnTool(beltAt(m), hand);
        const e = easeInOut(u);
        const target: GripTarget = { position: from.position.clone().lerp(at.position, e), quaternion: from.quaternion.clone().slerp(at.quaternion, e), pose: "toolGrip", phase: "take" };
        const pose = blendPoses(blendPoses(getPose(from.pose), getPose("reach"), easeInOut(span(u, 0, 0.4))), getPose("toolGrip"), easeInOut(span(u, 0.7, 1)));
        return { moving: { target, pose, phase: "take", tool: beltAt(m), holding: false }, impact: 0, load: 0, lift };
      }
      const start = isTool(from) ? leaveHold(from, 1) : beltAt(m);
      const a = arriveOnHold(step, start, span(k, LEAVE, 0.8), middle(m.before).sub(origin).add(new Vector3(hand === "right" ? 0.19 : -0.19, -0.24, 0.1)));
      const state = k >= 0.8 ? settled(step, hand) : holdingTool(a.tool, hand, a.phase);
      return { moving: state, impact: k >= 0.8 ? 0 : a.impact, load: k >= 0.8 ? 1 : a.load, lift };
    }

    // A bare hand. A tool in it goes on the harness first.
    const reachPose = getPose("reach");
    if (isTool(from)) {
      const STOW = 0.4;
      if (k < STOW) return { moving: holdingTool(holster(from, beltAt(m), k / STOW), hand, "stow"), impact: 0, load: 0, lift };
      k = (k - STOW) / (1 - STOW);
    }
    const start = isTool(from) ? handOnTool(beltAt(m), hand) : from;
    const startPose = getPose(isTool(from) ? "toolGrip" : from.pose);
    if (k < 0.5) {
      const u = easeInOut(k / 0.5);
      const quaternion = start.quaternion.clone().slerp(step.quaternion, u);
      const position = start.position.clone().lerp(step.position, u);
      position.addScaledVector(Z.clone().applyQuaternion(quaternion), Math.sin(Math.PI * u) * arc);
      // Off the hold first, open while travelling, already shaping on arrival.
      const open = easeInOut(span(k, 0, 0.2));
      const shape = easeInOut(span(k, 0.38, 0.5)) * 0.35;
      const pose = blendPoses(blendPoses(startPose, reachPose, open), getPose(step.pose), shape);
      return { moving: { target: { position, quaternion, pose: "reach", phase: "reach" }, pose, phase: "reach", tool: null, holding: false }, impact: 0, load: 0, lift };
    }
    const g = easeInOut(span(k, 0.5, 0.68));
    const target: GripTarget = { position: step.position.clone(), quaternion: step.quaternion.clone(), pose: step.pose, phase: g < 1 ? "grip" : "weight" };
    const pose = blendPoses(reachPose, getPose(step.pose), 0.35 + 0.65 * g);
    return { moving: { target, pose, phase: g < 1 ? "grip" : "weight", tool: null, holding: false }, impact: 0, load: g, lift };
  }

  function gearState(m: Move, step: GearStep, k: number): { moving: ClimbHandState; impact: number; load: number; lift: number } {
    const { hand } = m;
    const from = m.before[hand];
    const none = { impact: 0, load: 0, lift: 0 };
    const [A, B] = GEAR_WORK; // away, work, back
    const belt = beltAt(m);

    // The tool on its own path; a planted tool just stays where it is.
    const carry = (t: number): RigidPose | null => {
      if (!isTool(from)) return null;
      return step.stow === "planted" ? toolOnHold(from) : holster(from, belt, t);
    };
    const seat = (t: number): ClimbHandState => {
      const tool = carry(t);
      return tool ? holdingTool(tool, hand, "stow") : { ...settled(from, hand) };
    };
    const away = seat(1);
    const work = (t: number): ClimbHandState | null => {
      const target = step.work(clamp01(t));
      return target && { target, pose: clonePose(getPose(target.pose)), phase: "work", tool: carry(1), holding: false };
    };
    const between = (a: ClimbHandState, b: ClimbHandState | null, t: number, phase: ClimbPhase): ClimbHandState => {
      if (!b) return a;
      const u = easeInOut(t);
      const position = a.target.position.clone().lerp(b.target.position, u).addScaledVector(Z, 0.05 * Math.sin(Math.PI * u));
      const quaternion = a.target.quaternion.clone().slerp(b.target.quaternion, u);
      const mid = blendPoses(blendPoses(a.pose, getPose("reach"), easeInOut(span(t, 0, 0.4)) * 0.7), b.pose, easeInOut(span(t, 0.45, 1)));
      return { target: { position, quaternion, pose: b.target.pose, phase }, pose: mid, phase, tool: carry(1), holding: false };
    };
    const planted = step.stow === "planted" || !isTool(from);
    const HALF = planted ? 0 : A * 0.6;
    if (k < HALF) return { ...none, moving: seat(k / HALF) };
    if (k < A) return { ...none, moving: between(away, work(0), span(k, HALF, A), "stow") };
    if (k < B) return { ...none, moving: work(span(k, A, B)) ?? away };
    // Back the way it came. On the harness the tool is picked up and replaced
    // in its old hold, so the next step starts from there.
    const back = planted ? 1 : 1 - A * 0.6;
    if (k < back) return { ...none, moving: between(away, work(1), 1 - span(k, B, back), "take") };
    if (planted) return { ...none, moving: settled(from, hand) };
    return { ...none, moving: { ...seat(1 - span(k, back, 1)), phase: "take" } };
  }

  function sample(t: number): ClimbState {
    if (moves.length === 0)
      return { left: settled(opts.start.left, "left"), right: settled(opts.start.right, "right"), move: 0, moveT: 1, progress: 1, bodyOffset: new Vector3(), impact: 0, load: 1 };
    const at = clamp01(t) * clock;
    let i = moves.findIndex((m) => at < m.to);
    if (i < 0) i = moves.length - 1;
    const m = moves[i];
    const k = clamp01((at - m.from) / (m.to - m.from));
    const { moving, impact, load, lift } = stepState(m, k);
    const other: Side = m.hand === "left" ? "right" : "left";
    const holding = settled(m.before[other], other);
    const bodyOffset = middle(m.before).lerp(middle(m.after), lift).sub(origin);
    return {
      left: m.hand === "left" ? moving : holding,
      right: m.hand === "right" ? moving : holding,
      move: i,
      moveT: k,
      progress: at / clock,
      bodyOffset,
      impact,
      load,
    };
  }
  const gear = (t: number) => {
    const at = clamp01(t) * clock;
    return moves.flatMap((m, step) => (m.step.kind === "gear" ? [{ step, work: span((at - m.from) / (m.to - m.from), ...GEAR_WORK) }] : []));
  };
  return { steps, sample, gear };
}
