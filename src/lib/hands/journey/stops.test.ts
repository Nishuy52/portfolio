/** The hands at every stop, on the real gear and the real rock. */

import { Quaternion, Vector3 } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { carabinerBar } from "@/lib/gear/carabiner";
import type { StopId } from "@/lib/rigs/contract";
import { loadRig, sampleRig } from "@/lib/rigs/sample";
import { lastBelay } from "@/lib/rigs/stops/lastBelay";
import { lensOf, plannedOf, turnFor } from "@/lib/scene/journey";
import { walkPage } from "@/lib/scene/testPage";
import type { Side } from "../skeleton";
import { type JourneyHand, facingOf } from "./sample";
import { sightOf } from "./sight";
import { forearmDepth, gloveDepth } from "./surface";
import { walkOf } from "./walk";

const SIDES = ["left", "right"] as const;
/** Pixels of the page between two looks. */
const STEP = 3;
/** The climber stands still: a hand moves at most this far for a pixel, metres. */
const FASTEST = 0.03;
/** ... and turns this far, radians. */
const TURNS = 0.12;
/** Here, and a little to each side. */
const ROUND = [[0, 0], [0.025, 0], [-0.025, 0], [0, 0.025], [0, -0.025]].map(([x, z]) => new Vector3(x, 0, z));

const Y = new Vector3(0, 1, 0);
const view = { width: 1440, height: 900 };
const { placements } = plannedOf(walkPage(view.height).layout);

interface Look {
  p: number;
  eye: Vector3;
  hands: Record<Side, JourneyHand>;
  /** Whether any of the hand is in the picture. */
  shown: Record<Side, boolean>;
}
const { across, up } = lensOf(view);
function isShown({ placement: { wrist, hand, forearm } }: JourneyHand, away: Quaternion): boolean {
  return [Y.clone().multiplyScalar(0.15).applyQuaternion(hand), Y.clone().multiplyScalar(0.07).applyQuaternion(hand), new Vector3(), Y.clone().multiplyScalar(-0.1).applyQuaternion(forearm)].some((q) => {
    const { x, y, z } = q.add(wrist).applyQuaternion(away);
    return z < -0.05 && Math.abs(x) < -z * across && Math.abs(y) < -z * up;
  });
}
const walk = walkOf(view, sampleRig);
function looksAt(id: StopId): Look[] {
  const { from, to } = placements.find((q) => q.id === id)!;
  const list: Look[] = [];
  for (let px = from * walk.px + 0.5; px < to * walk.px; px += STEP) {
    const { journey, hands } = walk.handsAt(px / walk.px);
    const away = facingOf(journey, turnFor(view, journey.ground).yaw).view.invert();
    list.push({ shown: { left: isShown(hands.left, away), right: isShown(hands.right, away) }, p: (px / walk.px - from) / (to - from), eye: new Vector3(...journey.eye), hands });
  }
  return list;
}
/** The worst of each run of faults, so that a failure can be read. */
const listed = (of: { p: number; side: Side; by: number; what: string }[]) => {
  const out: typeof of = [];
  for (const f of of.toSorted((a, b) => (a.side < b.side ? -1 : a.side > b.side ? 1 : a.p - b.p))) {
    const last = out[out.length - 1];
    if (last && last.side === f.side && f.p - last.p < 0.03) {
      if (f.by > last.by) Object.assign(last, f);
    } else out.push({ ...f });
  }
  return out.map((f) => `${f.side} at ${f.p.toFixed(3)}: ${f.by.toFixed(3)} ${f.what}`);
};

describe.each(placements.map((q) => q.id))("hands at %s", (id) => {
  let looks: Look[] = [];
  beforeAll(async () => {
    await loadRig(id);
    looks = looksAt(id);
  });

  it("reach what they hold", () => {
    const wrong = looks.flatMap(({ p, hands, shown }) =>
      SIDES.filter((side) => shown[side] && hands[side].on === "gear" && !hands[side].placement.arm.reached).map((side) => ({ p, side, by: 1, what: "out of reach" })),
    );
    expect(listed(wrong)).toEqual([]);
  });

  it("go into no rock", { timeout: 60_000 }, () => {
    const wrong = looks.filter((_, i) => i % 3 === 0).flatMap(({ p, eye, hands, shown }) =>
      SIDES.filter((side) => shown[side]).flatMap((side) => {
        const h = hands[side];
        // Fingers go into a crack with the piece they place.
        // Depth is measured down on the ridge: beside an upright face, a
        // little way off sideways is out of it.
        const by = Math.min(...ROUND.map((d) => {
          const at = d.clone().add(eye);
          return Math.max(gloveDepth(h.placement.wrist.clone().add(at), h.placement.hand, h.pose, side, false).palm, forearmDepth(h.placement, at.toArray()));
        }));
        return by > 0.03 ? [{ p, side, by, what: `m deep, ${h.on}` }] : [];
      }),
    );
    expect(listed(wrong)).toEqual([]);
  });

  it("move and turn without a jump", () => {
    const wrong = looks.slice(1).flatMap(({ p, hands, shown }, i) =>
      SIDES.filter((side) => shown[side] && looks[i].shown[side]).flatMap((side) => {
        const [a, b] = [looks[i].hands[side], hands[side]];
        const by = a.placement.wrist.distanceTo(b.placement.wrist) / STEP, turn = a.placement.hand.angleTo(b.placement.hand) / STEP;
        return [...(by > FASTEST ? [{ p, side, by, what: `m a pixel, ${b.on}` }] : []), ...(turn > TURNS ? [{ p, side, by: turn, what: `rad a pixel, ${b.on}` }] : [])];
      }),
    );
    expect(listed(wrong)).toEqual([]);
  });

  it("one at a time leave what they hold", () => {
    const both = looks.filter(({ hands, shown }) => SIDES.every((side) => hands[side].on === "moving" && shown[side])).map(({ p }) => ({ p, side: "left" as const, by: 1, what: "both off" }));
    expect(listed(both)).toEqual([]);
  });
});

it("the Munter stays in sight while it is tied, checked and used", { timeout: 90_000 }, async () => {
  await loadRig("last-belay");
  const stop = lastBelay(), seen = sightOf();
  let [shown, all] = [0, 0];
  for (const { p, eye, hands } of looksAt("last-belay").filter((_, i) => i % 5 === 0)) {
    const { items, strands } = stop.at(p);
    if (!strands.rope || !items.hms) continue;
    const bar = new Vector3(...carabinerBar("hms", "wide").centre).applyQuaternion(new Quaternion(...items.hms.pose.orientation)).add(new Vector3(...items.hms.pose.position));
    const hitch = strands.rope.points.map((q) => new Vector3(...q)).filter((q) => q.distanceTo(bar) < 0.035);
    // Before the rope is up there is nothing to see.
    if (!hitch.length) continue;
    all++;
    if (seen(hands, hitch.map((q) => q.sub(eye))).filter(Boolean).length > hitch.length * 0.66) shown++;
  }
  expect(all).toBeGreaterThan(30);
  expect(shown / all).toBeGreaterThan(0.8);
});
