/** Worked out with the plan: how a hand on gear goes round the rock beside it,
 *  where the straight way to its grip would take the palm or the forearm
 *  through. The elbow swings, the wrist bends, and at worst the hand stands off
 *  a little: as little of each as clears the rock, and evenly from one place
 *  to the next. */

import { Vector3 } from "three";
import type { StopId } from "@/lib/rigs/contract";
import { loadRig, sampleRig } from "@/lib/rigs/sample";
import { plannedOf } from "@/lib/scene/journey";
import { walkPage } from "@/lib/scene/testPage";
import type { Side } from "../skeleton";
import { type HandsPlan, WAYS, type WayRound } from "./plan";
import { gloveDepth, outOf, sleeve, clearanceAt } from "./surface";
import { walkOf } from "./walk";

type Way = WayRound["ways"][number];
const STRAIGHT: Way = [0, 0, 0];
const CHOICES: readonly Way[] = [0, -0.45, 0.45, -0.9, 0.9].flatMap((swing) => [0, -21, 21, -42, 42].flatMap((flex) => [0, 0.012, 0.024, 0.045].map((off) => [swing, flex, off] as const)));
/** Rock drawn over this much of a glove is not seen, metres. */
const UNSEEN = 0.018;
/** Places either side of a deep one over which the hand may begin to go round. */
const EITHER_SIDE = 3;

const effort = ([swing, flex, off]: Way) => 0.5 * Math.abs(swing) + 0.35 * (flex / 30) ** 2 + 0.9 * (off / 0.012);
const change = (a: Way, b: Way) => {
  const [swing, flex, off] = [Math.abs(a[0] - b[0]) / 0.45, Math.abs(a[1] - b[1]) / 21, Math.abs(a[2] - b[2]) / 0.012];
  return 0.4 * (swing + flex + off) + HASTE * (Math.max(0, swing - 1) + Math.max(0, flex - 1) + Math.max(0, off - 2));
};
/** The price of more than a little from one place to the next: the hand would jerk. */
const HASTE = 3;

export async function roundTheRock(plan: HandsPlan): Promise<HandsPlan> {
  const view = { width: 1440, height: 900 }, page = walkPage(view.height);
  const trial = { ...plan, round: [] as WayRound[] };
  const walk = walkOf(view, sampleRig, page, trial);
  const round: WayRound[] = [];
  for (const { id, from, to } of plannedOf(page.layout).placements) {
    await loadRig(id);
    const deepAt = (side: Side, k: number, way: Way): number => {
      trial.round = [{ id, side, first: k, ways: [way] }];
      const { journey, hands } = walk.handsAt(from + (to - from) * Math.min(0.9999, k / WAYS));
      const { placement, pose } = hands[side], eye = new Vector3(...journey.eye);
      const palm = outOf((d) => gloveDepth(placement.wrist.clone().add(eye).add(d), placement.hand, pose, side, false).palm);
      return Math.max(palm, ...sleeve(placement).map(({ at, thick }) => outOf((d) => thick - clearanceAt(at.x + eye.x + d.x, at.y + eye.y + d.y, at.z + eye.z + d.z, false)))) + (placement.arm.reached ? 0 : 0.1);
    };
    for (const side of ["left", "right"] as const) round.push(...along(id, side, (k, way) => deepAt(side, k, way)));
  }
  return { ...plan, round };
}

/** The easiest run of ways through a stop. */
function along(id: StopId, side: Side, deepAt: (k: number, way: Way) => number): WayRound[] {
  const places = Array.from({ length: WAYS + 1 }, (_, k) => k);
  const straight = places.map((k) => (sampleRig(id, k / WAYS).grips[side] ? deepAt(k, STRAIGHT) : 0));
  const near = (k: number) => straight.some((d, i) => d > UNSEEN && Math.abs(i - k) <= EITHER_SIDE);
  if (!places.some(near)) return [];
  const cost = (d: number) => 260 * Math.max(0, d - UNSEEN);
  let runs = [{ way: STRAIGHT, sum: 0, all: [] as Way[] }];
  for (const k of places) {
    const choices = near(k) && sampleRig(id, k / WAYS).grips[side] ? CHOICES : [STRAIGHT];
    const before = runs;
    runs = choices.map((way) => {
      const best = before.reduce((a, b) => (b.sum + change(b.way, way) < a.sum + change(a.way, way) ? b : a));
      return { way, sum: best.sum + change(best.way, way) + effort(way) + cost(way === STRAIGHT ? straight[k] : deepAt(k, way)), all: [...best.all, way] };
    });
  }
  const ways = runs.reduce((a, b) => (b.sum < a.sum ? b : a)).all;
  const bent = places.filter((k) => ways[k].some((v) => v !== 0));
  return bent.length ? [{ id, side, first: bent[0], ways: ways.slice(bent[0], bent[bent.length - 1] + 1) }] : [];
}
