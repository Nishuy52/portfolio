/** What a person's hands and arms can do, and would, over the whole page on the real gear. */

import { Quaternion, Vector3 } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { loadRig, sampleRig } from "@/lib/rigs/sample";
import { lensOf, turnFor } from "@/lib/scene/journey";
import { ELBOW_AT, UPPER_SLEEVE, upperSleeve } from "../geometry";
import { ARM_LIMITS, anglesOf } from "../ik";
import type { Side } from "../skeleton";
import { unpackPlan } from "./plan";
import { PLAN } from "./planData";
import { routeAt } from "./route";
import { type JourneyHand, facingOf, shiftOf } from "./sample";
import { walkOf } from "./walk";

const view = { width: 1614, height: 1030 };
const SIDES = ["left", "right"] as const;
/** Pixels of the page between two looks. */
const STEP = 3;
/** A hand is in the picture without holding anything for at most this much of a screen. */
const REACH = 0.15;
/** How wide the sleeve is at its open end, from the middle. */
const SLEEVE_END = 0.057;

interface Look {
  px: number;
  /** For messages: where on the way, and at what. */
  where: string;
  hands: Record<Side, JourneyHand>;
  shown: Record<Side, boolean>;
  /** Whether the open end of the sleeve could be seen. */
  open: Record<Side, boolean>;
}
const looks: Look[] = [];
const Y = new Vector3(0, 1, 0);

beforeAll(async () => {
  await Promise.all(unpackPlan(PLAN).stops.map((q) => loadRig(q.id)));
  const walk = walkOf(view, sampleRig), { across, up } = lensOf(view);
  for (let px = 0.02 * walk.px; px < walk.px; px += STEP) {
    const { journey: j, stop, hands } = walk.handsAt(px / walk.px);
    const turn = turnFor(view, j.ground), shift = shiftOf(j, turn), back = facingOf(j, turn.yaw).view.invert();
    const shown = ({ placement: { wrist, hand, forearm } }: JourneyHand) =>
      ([[hand, 0.16], [hand, 0.08], [hand, 0], [forearm, -0.1]] as [Quaternion, number][]).some(([q, d]) => {
        const { x, y, z } = Y.clone().multiplyScalar(d).applyQuaternion(q).add(wrist).applyQuaternion(back);
        return z < -0.02 && Math.abs(x / -z / across + shift) < 1 && Math.abs(y / -z / up) < 1;
      });
    // The sleeve ends in a ring square to the upper arm, whose far
    // side the arm itself hides unless the opening faces the eye.
    const open = ({ placement: { body, wrist, forearm } }: JourneyHand) => {
      const elbow = Y.clone().multiplyScalar(-ELBOW_AT).applyQuaternion(forearm).add(wrist);
      const out = body.clone().sub(elbow).normalize(), end = elbow.clone().addScaledVector(out, UPPER_SLEEVE * upperSleeve(elbow, body)), square = new Quaternion().setFromUnitVectors(Y, out);
      return Array.from({ length: 12 }, (_, k) => new Vector3(SLEEVE_END, 0, 0).applyAxisAngle(Y, (k * Math.PI) / 6)).some((q) => {
        const near = q.applyQuaternion(square).dot(end) < 0 || out.dot(end) < 0;
        const { x, y, z } = q.add(end).applyQuaternion(back);
        return near && z < -0.02 && Math.abs(x / -z / across + shift) < 1 && Math.abs(y / -z / up) < 1;
      });
    };
    looks.push({ open: { left: open(hands.left), right: open(hands.right) }, px, where: `px ${px.toFixed(0)}, route ${routeAt(j).toFixed(1)} ${stop ?? ""}`, hands, shown: { left: shown(hands.left), right: shown(hands.right) } });
  }
}, 60_000);

describe.each(SIDES)("the %s arm", (side) => {
  it("stays inside what a wrist, a forearm and an elbow can do", () => {
    const wrong: string[] = [];
    for (const { where, hands } of looks) {
      const { arm, hand, forearm, wrist } = hands[side].placement;
      const along = arm.wrist.clone().sub(arm.elbow);
      const a = anglesOf(hand, along, arm.shoulder.clone().sub(arm.elbow), side);
      const off = [
        Math.abs(a.flex) > ARM_LIMITS.flex && "bent",
        (a.aside > ARM_LIMITS.thumb || a.aside < -ARM_LIMITS.little) && "bent aside",
        Math.abs(a.roll) > ARM_LIMITS.roll && "forearm turned",
        (a.elbow < 1 || a.elbow > 150) && "elbow",
        // What is drawn is the arm that was worked out.
        (Y.clone().applyQuaternion(forearm).angleTo(along) > 0.02 || wrist.distanceTo(arm.wrist) > 1e-4) && "forearm off the elbow",
      ].filter(Boolean);
      if (off.length) wrong.push(`${where} ${hands[side].on}: ${off.join(", ")} (${[a.flex, a.aside, a.roll, a.elbow].map((v) => v.toFixed(0))})`);
    }
    expect(wrong).toEqual([]);
  });

  it("never shows the end of its sleeve", () => {
    // But for a few pixels of the page as a hand flies from a draw to its hold.
    const seen = looks.filter((l) => l.open[side]);
    expect(seen.length, seen.map((l) => l.where).join("; ")).toBeLessThanOrEqual(3);
  });

  it("works with a nearly straight wrist most of the time", () => {
    const seen = looks.filter((l) => l.shown[side] && ["gear", "rock", "tool"].includes(l.hands[side].on));
    const straight = seen.filter(({ hands }) => {
      const { arm, hand } = hands[side].placement;
      return Y.clone().applyQuaternion(hand).angleTo(arm.wrist.clone().sub(arm.elbow)) < (32 * Math.PI) / 180;
    });
    expect(seen.length).toBeGreaterThan(300);
    expect(straight.length / seen.length).toBeGreaterThan(0.75);
  });

  it("is in the picture to hold something, or on its way", () => {
    const wrong: string[] = [];
    let from: Look | null = null;
    for (const l of [...looks, { ...looks[0], shown: { left: false, right: false } }]) {
      const h = l.hands[side];
      const idle = l.shown[side] && !h.tool && (h.on === "nothing" || h.on === "moving");
      if (idle) from ??= l;
      else if (from) {
        const run = l.px - from.px;
        if (run > REACH * view.height) wrong.push(`${from.where}: ${run.toFixed(0)} px`);
        from = null;
      }
    }
    expect(wrong).toEqual([]);
  });
});
