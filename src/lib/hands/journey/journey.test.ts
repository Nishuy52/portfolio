/** The hands over the whole page, in small steps, on the real rock. */

import { Quaternion, Vector3 } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import type { SampleRig } from "@/lib/rigs/contract";
import { loadRig, sampleRig } from "@/lib/rigs/sample";
import { type Journey, cardRightOf, itemPlacementAt, lensOf, standOf, turnFor } from "@/lib/scene/journey";
import { walkPage } from "@/lib/scene/testPage";
import { SWING } from "../climb";
import { wristForGrip } from "../ik";
import { getPose } from "../poses";
import type { Side } from "../skeleton";
import { unpackPlan } from "./plan";
import { PLAN } from "./planData";
import { FINGER_OFF } from "./planner";
import { routeAt, upperRoute } from "./route";
import { WALL_BREAK, WALL_TOP } from "@/lib/scene/face";
import { type JourneyHand, LIFT, STOP_REACH, armNearEye, facingOf, handsAt, stopNear, shiftOf } from "./sample";
import { SHAFT, forearmDepth, gloveDepth, shaftDepth, tipsOff } from "./surface";
import { walkOf } from "./walk";

const plan = unpackPlan(PLAN);
const SIDES = ["left", "right"] as const;
/** The way to the height of the upper wall's foot. */
const UPPER = upperRoute(WALL_BREAK.rise);
/** From the foot of the wall on; before it the camera is outside the head. */
const START = 0.1;
/** Pixels of the page between two looks. */
const STEP = 6;
/** A hand in the picture moves at most this far for a pixel of the page, metres,
 *  beside the climber or past the rock, whichever is less: the page itself
 *  climbs up to 0.03 m a pixel. A tool is swung, and put away, faster. */
const FASTEST = 0.06, SWUNG = 0.12;
/** On a hold it stays, for all the route rounds: metres. */
const SLIDES = 0.03;

interface Look {
  px: number;
  /** Share of the page. */
  p: number;
  s: number;
  j: Journey;
  stop: string | null;
  hands: Record<Side, JourneyHand>;
}
const none: SampleRig = () => ({ grips: {}, ropeOut: null, ropeIn: null });

beforeAll(async () => void (await Promise.all(plan.stops.map((q) => loadRig(q.id)))));

const walked = new Map<string, Look[]>();
function looks(view: { width: number; height: number }): Look[] {
  const key = `${view.width}`;
  let list = walked.get(key);
  if (!list) {
    const w = walkOf(view, sampleRig);
    list = [];
    for (let px = START * w.px; px < w.px; px += STEP) {
      const { journey, stop, hands } = w.handsAt(px / w.px);
      list.push({ px, p: px / w.px, s: routeAt(journey), j: journey, stop, hands });
    }
    walked.set(key, list);
  }
  return list;
}
const where = (l: Look, side: Side) => `${side} hand ${l.hands[side].on} at px ${l.px.toFixed(0)}, route ${l.s.toFixed(2)} ${l.stop ?? ""}`;

it("has all four fingers on the rock it holds", () => {
  const off = SIDES.flatMap((side) =>
    plan[side].filter((s) => s.kind === "hand" && s.pose !== "handJam").flatMap((s) => {
      const pose = getPose(s.pose), far = Math.max(...tipsOff(wristForGrip(s, pose, side), s.quaternion, pose, side));
      // The planner's own limit, and the rounding of what is kept.
      return far > FINGER_OFF + 0.005 ? [`${side} ${s.pose} at route ${s.from.toFixed(2)}: ${(far * 100).toFixed(1)} cm`] : [];
    }),
  );
  expect(off).toEqual([]);
});

/** Outlines of the cards on the page, -1..1 each way. */
/** Whether a hand or its forearm is in the picture, or close to it: what is
 *  not, need not be right. */
function nearView({ j, hands }: Look, side: Side, view: { width: number; height: number }, margin = 1.3, only?: "sleeve"): boolean {
  const { across, up } = lensOf(view), turn = turnFor(view, j.ground), shift = shiftOf(j, turn);
  const back = facingOf(j, turn.yaw).view.invert();
  const { wrist, hand, forearm } = hands[side].placement;
  return ([[hand, 0.17], [hand, 0], [forearm, -0.12], [forearm, -0.24]] as [Quaternion, number][]).slice(only ? 2 : 0).some(([q, d]) => {
    const { x, y, z } = new Vector3(0, d, 0).applyQuaternion(q).add(wrist).applyQuaternion(back);
    return z < -0.02 && Math.abs(x / -z / across + shift) < margin && Math.abs(y / -z / up) < margin;
  });
}

/** Of a card beside the way (page.module.css), and the tallest of them. */
const WAY_CARD = { width: 480, height: 420 } as const;
/** A card on the wall is so wide; a sleeve may come up from the hip past its near edge, by this. */
const CARD_WIDTH = 544, BY_THE_HIP = 0.18;
function cardsAt(p: number, j: Journey, view: { width: number; height: number }): { x0: number; x1: number; y0: number; y1: number; sleeve?: number }[] {
  const { layout } = walkPage(view.height);
  const out: { x0: number; x1: number; y0: number; y1: number; sleeve?: number }[] = [];
  const add = (x: number, y: number, w: number, h: number) => out.push({ x0: (x - w / 2) / (view.width / 2), x1: (x + w / 2) / (view.width / 2), y0: (y - h / 2) / (view.height / 2), y1: (y + h / 2) / (view.height / 2) });
  if (Math.abs(j.turn) > 0.9 && j.ground !== "glacier") {
    // They go up with the page, each as high as it is.
    const right = 2 * cardRightOf(view) - 1, wide = (2 * CARD_WIDTH) / view.width;
    for (const id of ["p1", "p2", "p3", "p4", "p5"] as const) {
      const [y0, y1] = [layout.cards[id].top, layout.cards[id].bottom].map((edge) => (2 * (edge - p)) / layout.screen);
      if (y0 < 1 && y1 > -0.85) out.push({ ...(j.turn < 0 ? { x0: right - wide, x1: right } : { x0: -right, x1: wide - right }), y0, y1, sleeve: BY_THE_HIP });
    }
  }
  // The heading "Detours", at the lower right: see itemCards.ts.
  const first = standOf("glacier", 0, 2);
  if (j.ground === "glacier" && j.along > 4.2 && (first.along - j.along) / first.reading > 0.6) out.push({ x0: 0.55, x1: 0.9, y0: 0.66, y1: 0.83 });
  for (const [group, n] of [["glacier", 2], ["ridge", 3]] as const)
    for (let i = 0; i < n; i++) {
      const at = itemPlacementAt(j, group, standOf(group, i, n), view, WAY_CARD.width);
      // Once it is past reading it grows, and slides out by the edge.
      if (at.opacity > 0.8 && at.scale < 1.25) add(at.x, at.y, WAY_CARD.width * at.scale, WAY_CARD.height * at.scale);
    }
  return out;
}

describe.each([{ width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 1254, height: 792 }])("at $width x $height", (view) => {
  it("nothing goes into the rock or the ice deeper than it touches", { timeout: 120_000 }, () => {
    const wrong: string[] = [];
    for (const [i, l] of looks(view).entries()) {
      if (i % 2) continue;
      const eye = new Vector3(...l.j.eye);
      for (const side of SIDES) {
        const h = l.hands[side];
        // Where the gear is held is for the rigs to say, and the pretended one
        // here knows nothing of the rock: nor on the way to it and back.
        if (h.on === "gear" || (h.on === "moving" && stopNear(plan, l.s)) || !nearView(l, side, view)) continue;
        const { palm, tips } = gloveDepth(h.placement.wrist.clone().add(eye), h.placement.hand, h.pose, side, false);
        // Fingertips are soft, and curl round an edge.
        if (palm > 0.026 || tips > 0.042 || (forearmDepth(h.placement, l.j.eye) > 0.02 && nearView(l, side, view, 1.3, "sleeve"))) wrong.push(`${where(l, side)}: palm ${palm.toFixed(3)}, tips ${tips.toFixed(3)}`);
        if (h.tool && h.thing === "tool" && shaftDepth(h.tool, l.j.eye) > 0.03) wrong.push(`${where(l, side)}: tool`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("a hand on a hold stays where it is on the rock, within reach, one at a time", { timeout: 60_000 }, () => {
    const slid: string[] = [];
    let last: Look | null = null;
    for (const l of looks(view)) {
      const eye = new Vector3(...l.j.eye);
      for (const side of SIDES) {
        const h = l.hands[side], was = last?.hands[side];
        if (h.on !== "rock" && h.on !== "tool") continue;
        if (nearView(l, side, view)) expect(h.placement.arm.reached, where(l, side)).toBe(true);
        if (h.on !== "rock" || was?.on !== "rock") continue;
        const moved = h.placement.wrist.clone().add(eye).distanceTo(was.placement.wrist.clone().add(new Vector3(...last!.j.eye)));
        // The glove stays, and the wrist goes round it: out of the picture that may be quick.
        if (moved > SLIDES && nearView(l, side, view, 1)) slid.push(`${where(l, side)}: ${moved.toFixed(3)} m`);
      }
      // Over the top they let go together, and at the foot of the ice both tools go in from the snow.
      if (l.j.ground.endsWith("wall") && l.s < upperRoute(WALL_TOP) && !(l.s > 18.5 && l.s < 20) && !(l.s > UPPER + 17.35 && l.s < UPPER + 21.35) && !l.stop) expect(SIDES.filter((q) => l.hands[q].on === "moving").length, `px ${l.px}`).toBeLessThan(2);
      last = l;
    }
    expect(slid).toEqual([]);
  });

  it("moves without a jump, and a tool comes and goes only out of sight", { timeout: 60_000 }, () => {
    const wrong: string[] = [];
    let last: Look | null = null;
    for (const l of looks(view)) {
      if (last)
        for (const side of SIDES) {
          const [h, was] = [l.hands[side], last.hands[side]];
          if (h.on === "gear" || was.on === "gear" || l.stop) continue;
          const [now, then] = [h.placement.wrist, was.placement.wrist], gone = new Vector3(...l.j.eye).sub(new Vector3(...last.j.eye));
          const d = Math.min(now.distanceTo(then), now.clone().add(gone).distanceTo(then)) / STEP;
          if (d > (h.tool || was.tool ? SWUNG : FASTEST) && nearView(l, side, view, 1) && nearView(last, side, view, 1)) wrong.push(`${where(l, side)}: ${d.toFixed(3)} m a pixel`);
          if (!h.tool !== !was.tool || (h.tool && h.thing !== was.thing)) {
            const t = (h.tool ?? was.tool)!.position.clone().applyQuaternion(facingOf(l.j, turnFor(view, l.j.ground).yaw).view.invert());
            if (Math.abs(t.y) < -t.z * lensOf(view).up) wrong.push(`${where(l, side)}: a tool comes or goes in view`);
          }
        }
      last = l;
    }
    expect(wrong).toEqual([]);
  });

  it("leaves the cards alone, on either side", { timeout: 60_000 }, () => {
    const wrong: string[] = [];
    const seen = { left: 0, right: 0, straight: 0 };
    for (const l of looks(view)) {
      const cards = cardsAt(l.p, l.j, view);
      if (!cards.length) continue;
      seen[l.j.turn > 0.5 ? "right" : l.j.turn < -0.5 ? "left" : "straight"]++;
      const turn = turnFor(view, l.j.ground), shift = shiftOf(l.j, turn);
      const back = facingOf(l.j, turn.yaw).view.invert();
      const { across, up } = lensOf(view);
      for (const side of SIDES) {
        const { wrist, hand, forearm } = l.hands[side].placement;
        for (const [q, d] of [[hand, 0.17], [hand, 0], [forearm, -0.12], [forearm, -0.24]] as [Quaternion, number][]) {
          const p = new Vector3(0, d, 0).applyQuaternion(q).add(wrist).applyQuaternion(back);
          if (p.z > -0.02) continue;
          const [x, y] = [p.x / -p.z / across + shift, -p.y / -p.z / up];
          if (Math.abs(x) < 1 && Math.abs(y) < 1 && cards.some((c) => x > c.x0 + (q === forearm ? (c.sleeve ?? 0) : 0) && x < c.x1 - (q === forearm ? (c.sleeve ?? 0) : 0) && y > c.y0 && y < c.y1)) wrong.push(`${where(l, side)}: ${x.toFixed(2)}, ${y.toFixed(2)}`);
        }
      }
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(20);
    expect(wrong).toEqual([]);
  });

  it("no shaft is swung through the eye", { timeout: 60_000 }, () => {
    const w = walkOf(view, sampleRig), wrong: string[] = [];
    const at = looks(view).filter((l) => SIDES.some((side) => l.hands[side].on === "moving" && l.hands[side].thing === "tool" && l.hands[side].tool));
    for (const { px } of at)
      for (let d = 0; d < STEP; d++) {
        const { journey, hands } = w.handsAt((px + d) / w.px), back = facingOf(journey, turnFor(view, journey.ground).yaw).view.invert();
        for (const side of SIDES) {
          const { tool } = hands[side];
          if (!tool) continue;
          const near = Math.min(...SHAFT.map((s) => new Vector3(...s).applyQuaternion(tool.quaternion).add(tool.position).applyQuaternion(back)).filter((q) => q.z < 0).map((q) => q.length()));
          if (near < 0.09) wrong.push(`${side} at ${(px + d).toFixed(0)}: ${near.toFixed(3)} m`);
        }
      }
    expect(wrong).toEqual([]);
  });

  it("no arm hides the climb", { timeout: 60_000 }, () => {
    const wrong = looks(view).flatMap((l) => {
      const { view: gaze } = facingOf(l.j, turnFor(view, l.j.ground).yaw);
      return SIDES.filter((side) => l.hands[side].on === "rock" && armNearEye(l.hands[side].placement, gaze) < 0.24).map((side) => where(l, side));
    });
    expect(wrong).toEqual([]);
  });
});

/** From the eye to the ice, metres. */
const ROOM = 0.45;

it("a tool takes its time from hold to hold, and is seen to", { timeout: 60_000 }, () => {
  const view = { width: 1614, height: 1030 }, w = walkOf(view, sampleRig);
  const route = Array.from({ length: Math.floor(w.px) }, (_, px) => routeAt(w.journeyAt(px / w.px)));
  const pxOf = (s: number) => route.findIndex((v) => v >= s);
  let count = 0;
  const pieces = plan.stops.filter((q) => /^p[45]-/.test(q.id));
  const clear = pieces.slice(1).map(() => false);
  for (const side of SIDES)
    plan[side].forEach((to, i) => {
      if (to.kind !== "stick" && to.kind !== "hook") return;
      const [a, b] = [pxOf(plan[side][i - 1].to), pxOf(to.from)], lift = plan[side][i - 1].kind === "ready" ? 0 : LIFT;
      count++;
      expect(b - a, `${side} at px ${b}`).toBeGreaterThan(120);
      // Forward, from beside the head to the ice.
      expect((b - a) * (1 - lift) * (SWING[1] - SWING[0]), `${side} at px ${b}`).toBeGreaterThan(35);
      const between = pieces.findIndex((q, k) => k > 0 && to.from > pieces[k - 1].at && to.from < q.at) - 1;
      if (between < 0) return;
      const at = (u: number) => Math.round(a + (b - a) * (lift + (1 - lift) * u));
      // Drawn back until it is in; with the face right at the ice there is no
      // room in the picture for more than the end of it.
      const eye = new Vector3(...w.handsAt(at(SWING[1]) / w.px).journey.eye), room = eye.sub(to.position).dot(to.normal);
      const [first, last] = [at(room > ROOM ? SWING[0] : SWING[1] - (SWING[1] - SWING[0]) / 4), at(SWING[1]) + 10];
      clear[between] ||= Array.from({ length: last - first }, (_, k) => w.handsAt((first + k) / w.px)).every(({ journey: j, hands }) => nearView({ px: 0, p: 0, s: 0, j, stop: null, hands }, side, view, 1));
    });
  // One at least between any two pieces.
  expect(clear.map((c, k) => (c ? "" : `none seen before ${pieces[k + 1].id}`)).filter(Boolean)).toEqual([]);
  expect(count).toBeGreaterThan(8);
});

describe("the hands as a function of the journey", () => {
  const view = { width: 1440, height: 900 };
  const at = (j: Journey, rig = none, turnYaw = turnFor(view, j.ground).yaw) => handsAt({ journey: j, turnYaw, progress: () => 0.5, rig }, plan);
  const w = walkOf(view);

  it("the same place gives the same hands, from above or below", () => {
    const seen = [0.12, 0.2, 0.33, 0.49, 0.6, 0.7, 0.79].map((p) => JSON.stringify(w.handsAt(p).hands));
    expect([0.79, 0.7, 0.6, 0.49, 0.33, 0.2, 0.12].map((p) => JSON.stringify(w.handsAt(p).hands)).reverse()).toEqual(seen);
  });

  it("an idle hand stays put in the frame while the view turns", () => {
    // On the ridge with nothing in reach.
    const l = looks(view).find((q) => q.s > UPPER + 38.35 && q.hands.left.on === "nothing" && !q.stop)!;
    const inFrame = (j: Journey) => at(j).left.placement.wrist.applyQuaternion(facingOf(j, turnFor(view, j.ground).yaw).view.invert());
    const home = inFrame({ ...l.j, turn: 0, work: 0 });
    for (const [heading, pitch] of [[0, 0], [0.8, 0.1], [-1.2, -0.3], [2, 0.5]]) expect(inFrame({ ...l.j, turn: 0, work: 0, heading, pitch }).distanceTo(home)).toBeLessThan(1e-6);
  });

  it("without the gear the hands stay on the rock, and come to it as it is ready", () => {
    for (const stop of plan.stops.filter((q) => q.id.startsWith("p"))) {
      const l = looks(view).find((q) => q.stop === stop.id && Math.abs(q.s - stop.at) < STOP_REACH / 4)!;
      const rig: SampleRig = () => ({ grips: { right: { position: [l.j.eye[0] + 0.1, l.j.eye[1] - 0.2, l.j.eye[2] - 0.5], orientation: [0, 0, 0, 1], phase: "set", pose: "grip" } as never }, ropeOut: null, ropeIn: null });
      const none = at(l.j).right;
      expect(none.on).not.toBe("gear");
      let last = none.placement.wrist;
      for (let ready = 0; ready <= 1; ready += 0.05) {
        const { placement } = handsAt({ journey: l.j, turnYaw: 0, progress: () => 0.5, rig, ready: () => ready }, plan).right;
        // Up from below the picture, or behind, it may come any way it likes.
        if (last.z < -0.1 && last.y > 1.5 * last.z) expect(placement.wrist.distanceTo(last), `${stop.id} ${ready}`).toBeLessThan(0.16);
        last = placement.wrist;
      }
    }
  });
});
