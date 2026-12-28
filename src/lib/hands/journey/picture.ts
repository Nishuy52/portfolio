/** For tests: everything of the climber's that is drawn, hands, arms, gear and
 *  rope, as it lies in the picture at any pixel of the page, and what jumps
 *  from one to the next. */

import { Matrix4, Quaternion, Vector3 } from "three";
import { carabinerFramePath } from "@/lib/gear/carabiner";
import { bonesOf } from "@/lib/rigs/articulate";
import type { StopId } from "@/lib/rigs/contract";
import type { ItemSpec, ItemState } from "@/lib/rigs/model";
import { Player } from "@/lib/rigs/pack";
import { loadRig, loadedStop, ropeTaken, sampleRig } from "@/lib/rigs/sample";
import { lensOf, scheduleOf, turnFor } from "@/lib/scene/journey";
import { leaderRope } from "@/lib/scene/leaderRope";
import type { Vec3 } from "@/lib/scene/math";
import { stopsAt } from "@/lib/scene/stops";
import { walkPage } from "@/lib/scene/testPage";
import { ELBOW_AT } from "../geometry";
import type { Side } from "../skeleton";
import { pointsOf } from "./piece";
import { type JourneyHand, facingOf, shiftOf } from "./sample";
import { clearanceAt, gloveBalls } from "./surface";
import { walkOf } from "./walk";

export const VIEW = { width: 1614, height: 1030 };
const { across, up } = lensOf(VIEW);

/** One drawn thing, in stage metres: `line` where only its course counts, as rope runs along itself. */
interface Thing {
  points: Vector3[];
  line: boolean;
}
export interface Picture {
  px: number;
  eye: Vector3;
  /** Turns what is seen from the eye to the picture. */
  away: Quaternion;
  shift: number;
  things: Map<string, Thing>;
}

/** Points on a piece: what goes in the rock, what moves in it, and the frame of a carabiner. */
function onItem(spec: ItemSpec): (state: ItemState) => Vector3[] {
  const head = pointsOf(spec);
  const own = spec.kind === "carabiner" ? carabinerFramePath(spec.biner, 12) : spec.kind === "stitch" ? ([[0, 0, 0], [0, spec.length, 0]] as Vec3[]) : [];
  return (state) => {
    const root = new Matrix4().compose(new Vector3(...state.pose.position), new Quaternion(...state.pose.orientation).normalize(), new Vector3(1, 1, 1));
    const bones = Object.values(bonesOf(spec, state.params ?? [])).map((b) => b.position);
    return [...[...own, ...bones].map((p) => new Vector3(p[0], p[1], p[2]).applyMatrix4(root)), ...(head?.(state) ?? [])];
  };
}

function onHand({ placement: { wrist, hand, forearm, body }, pose, tool }: JourneyHand, side: Side, eye: Vector3): Record<string, Vector3[]> {
  const elbow = new Vector3(0, -ELBOW_AT, 0).applyQuaternion(forearm).add(wrist);
  return {
    glove: gloveBalls(pose, side).map(({ at }) => at.clone().applyQuaternion(hand).add(wrist).add(eye)),
    sleeve: [0.15, 0.3, 0.5, 0.7, 0.85, 1].map((k) => wrist.clone().lerp(elbow, k).add(eye)).concat([0.3, 0.6].map((k) => elbow.clone().lerp(body, k).add(eye))),
    ...(tool && { tool: [0, 0.08, 0.16, 0.24, 0.31].map((k) => new Vector3(0, k, 0).applyQuaternion(tool.quaternion).add(tool.position).add(eye)) }),
  };
}

/** The whole page as it is seen, once every rig is there. */
export async function pictures(): Promise<{ px: number; stops: readonly { id: StopId; from: number; to: number }[]; at(px: number): Picture }> {
  const page = walkPage(VIEW.height), plan = scheduleOf(page.layout), walk = walkOf(VIEW, sampleRig, page);
  await Promise.all(plan.placements.map((q) => loadRig(q.id)));
  const rigs = new Map(plan.placements.map(({ id }) => {
    const player = new Player(loadedStop(id)!);
    return [id, { player, on: player.baked.head.items.map((i) => onItem(i.spec)) }] as const;
  }));
  return {
    px: walk.px,
    stops: plan.placements.map(({ id, from, to }) => ({ id, from: from * walk.px, to: to * walk.px })),
    at(px) {
      const p = px / walk.px, { journey, hands } = walk.handsAt(p), stops = stopsAt(p, plan, page.layout.screen, journey);
      const turn = turnFor(VIEW, journey.ground), eye = new Vector3(...journey.eye), things = new Map<string, Thing>();
      for (const side of ["left", "right"] as const) for (const [what, points] of Object.entries(onHand(hands[side], side, eye))) things.set(`${side} ${what}`, { points, line: false });
      for (const id of stops.near) {
        const { player, on } = rigs.get(id)!, { items, strands } = player.baked.head;
        player.seek(stops.progress[id]!);
        player.items.forEach((i, k) => {
          if (i.shown) things.set(`${id} ${items[k].name}`, { points: on[k]({ pose: { position: [i.position[0], i.position[1], i.position[2]], orientation: [i.turn[0], i.turn[1], i.turn[2], i.turn[3]] }, params: [...i.params] }), line: false });
        });
        player.strands.forEach((s, k) => {
          if (s.shown) things.set(`${id} ${strands[k].name}`, { points: Array.from({ length: s.points.length / 3 }, (_, i) => new Vector3().fromArray(s.points, 3 * i)), line: true });
        });
      }
      const belaying = stops.passed[0] === "last-belay";
      leaderRope(journey, stops.passed.map((id) => sampleRig(id, stops.progress[id]!)), belaying, undefined, belaying ? ropeTaken("last-belay", stops.progress["last-belay"]!) : 0).forEach((run, i) => {
        if (run.length > 1) things.set(`rope ${i}`, { points: run.map((q) => new Vector3(...q)), line: true });
      });
      return { px, eye, away: facingOf(journey, turn.yaw).view.invert(), shift: shiftOf(journey, turn), things };
    },
  };
}

/** Behind the lens, or nearer than anything is drawn. */
const LENS = 0.03;
type Spot = { x: number; y: number; behind: boolean };
/** Where a point is in the picture, in its heights from the middle. */
export function spotOf(p: Vector3, { eye, away, shift }: Picture): Spot {
  const { x, y, z } = p.clone().sub(eye).applyQuaternion(away), far = Math.max(LENS, -z);
  return { x: (x / far + shift * across) / (2 * up), y: y / far / (2 * up), behind: -z < LENS };
}
const WIDE = across / up / 2;
const inside = (s: Spot) => !s.behind && Math.abs(s.x) < WIDE && Math.abs(s.y) < 0.5;
/** How much of the way between two places is in the picture. */
function gone(a: Spot, b: Spot): number {
  const cut = (s: Spot) => ({ x: Math.min(WIDE, Math.max(-WIDE, s.x)), y: Math.min(0.5, Math.max(-0.5, s.y)) });
  const [p, q] = [cut(a), cut(b)];
  return Math.hypot(p.x - q.x, p.y - q.y);
}
const toEdge = (s: Spot) => Math.min(WIDE - Math.abs(s.x), 0.5 - Math.abs(s.y));
function toLine(s: Spot, line: readonly Spot[]): number {
  let near = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    if (a.behind && b.behind) continue;
    const [dx, dy] = [b.x - a.x, b.y - a.y], t = Math.min(1, Math.max(0, ((s.x - a.x) * dx + (s.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    near = Math.min(near, Math.hypot(s.x - a.x - t * dx, s.y - a.y - t * dy));
  }
  return near;
}

/** Whether rock stands between the eye and a point: it may come and go there unseen. */
export function behindRock(p: Vector3, { eye }: Picture): boolean {
  const way = p.clone().sub(eye), long = way.length();
  for (let d = 0.1; d < long - 0.03; d += 0.02) {
    const q = eye.clone().addScaledVector(way, d / long);
    if (clearanceAt(q.x, q.y, q.z) < 0) return true;
  }
  return false;
}

export interface Leap {
  px: number;
  what: string;
  /** Share of the picture's height it moved at once, 1 for what came or went. */
  by: number;
  how: "came" | "went" | "moved";
}
/** What moved by more than `most` of the picture's height from one picture to
 *  the next: both in the picture and past the rock, which goes by as they climb. */
export function leaps(was: Picture, now: Picture, most: number): Leap[] {
  const out: Leap[] = [];
  const add = (what: string, by: number, how: Leap["how"]) => out.push({ px: now.px, what, by, how });
  for (const what of new Set([...was.things.keys(), ...now.things.keys()])) {
    const [a, b] = [was.things.get(what), now.things.get(what)];
    if (!a || !b) {
      const [thing, at] = a ? [a, was] : [b!, now];
      // Whatever part of it is on its way over the edge may go with the rest.
      if (thing.points.some((p) => { const s = spotOf(p, at); return inside(s) && toEdge(s) > most && !behindRock(p, at); })) add(what, 1, a ? "went" : "came");
      continue;
    }
    let by = 0;
    if (a.line) {
      const [then, here] = [a.points.map((p) => spotOf(p, was)), b.points.map((p) => spotOf(p, now))];
      // As it lay, seen from here.
      const carried = a.points.map((p) => spotOf(p, now)), left = b.points.map((p) => spotOf(p, was));
      here.forEach((s, i) => {
        if (!inside(s)) return;
        const d = Math.min(toLine(s, then), toLine(s, carried), toEdge(s));
        if (d > most && d > by && !behindRock(b.points[i], now)) by = d;
      });
      then.forEach((s, i) => {
        if (!inside(s)) return;
        const d = Math.min(toLine(s, here), toLine(s, left), toEdge(s));
        if (d > most && d > by && !behindRock(a.points[i], was)) by = d;
      });
    } else
      b.points.forEach((p, i) => {
        const q = a.points[i] ?? a.points[0], [s, t, r] = [spotOf(p, now), spotOf(q, was), spotOf(q, now)];
        if (!inside(s) && !inside(t)) return;
        const d = s.behind || t.behind ? toEdge(s.behind ? t : s) : Math.min(gone(s, t), gone(s, r));
        if (d > most && d > by && !(behindRock(p, now) && behindRock(q, was))) by = d;
      });
    if (by > most) add(what, by, "moved");
  }
  return out;
}
