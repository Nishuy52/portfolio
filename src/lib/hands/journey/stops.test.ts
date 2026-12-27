/** The hands at every stop, on the real gear and the real rock. */

import { Quaternion, Vector3 } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { carabinerBar } from "@/lib/gear/carabiner";
import type { StopId } from "@/lib/rigs/contract";
import { loadRig, sampleRig } from "@/lib/rigs/sample";
import { lastBelay } from "@/lib/rigs/stops/lastBelay";
import { lensOf, plannedOf, turnFor } from "@/lib/scene/journey";
import { walkPage } from "@/lib/scene/testPage";
import { getPose } from "../poses";
import { JOINTS, type Side } from "../skeleton";
import { unpackPlan } from "./plan";
import { PLAN } from "./planData";
import { type JourneyHand, facingOf, shiftOf } from "./sample";
import { sightOf } from "./sight";
import { clearanceAt, gloveDepth } from "./surface";
import { walkOf } from "./walk";

const SIDES = ["left", "right"] as const;
/** Pixels of the page between two looks. */
const STEP = 1;
/** The climber stands still: a hand moves at most this far for a pixel, metres:
 *  over three of them, and in any one. The rigs' own grips reach .032 and .036. */
const FASTEST = 0.033, PEAK = 0.04;
/** Round with the crank of an ice screw it goes faster. */
const CRANKING = 0.075;
/** ... and turns this far, radians. */
const TURNS = 0.12;
/** Here, and ways out to each side. Depth is measured straight down on the
 *  ridge: beside an upright face the way out is sideways, and shorter. */
const OUT = [0, 0.02, 0.05, 0.09, 0.14].flatMap((r) => (r ? [0, 1, 2, 3, 4, 5, 6, 7].map((k) => new Vector3(r * Math.cos((k * Math.PI) / 4), 0, r * Math.sin((k * Math.PI) / 4))) : [new Vector3()]));
/** How deep something is in the rock: the shortest way out. */
const outOf = (deep: (off: Vector3) => number) => {
  const here = deep(OUT[0]);
  return here < 0.005 ? here : Math.min(here, ...OUT.slice(1).map((d) => d.length() + Math.max(0, deep(d))));
};
/** The sleeve from below the cuff to the shoulder, and how thick it is there. */
function sleeve({ wrist, forearm, body }: JourneyHand["placement"]): { at: Vector3; thick: number }[] {
  const elbow = new Vector3(0, -0.3, 0).applyQuaternion(forearm).add(wrist);
  return [
    ...[0.05, 0.11, 0.17, 0.23, 0.29].map((k) => ({ at: wrist.clone().lerp(elbow, k / 0.3), thick: 0.034 })),
    ...[0.2, 0.4, 0.6, 0.8].map((k) => ({ at: elbow.clone().lerp(body, k), thick: 0.04 })),
  ];
}

const Y = new Vector3(0, 1, 0);
const view = { width: 1440, height: 900 };
const { placements } = plannedOf(walkPage(view.height).layout);

interface Look {
  p: number;
  eye: Vector3;
  hands: Record<Side, JourneyHand>;
  /** Turns what is seen to the picture. */
  away: Quaternion;
  shift: number;
  /** Whether any of the hand is in the picture. */
  shown: Record<Side, boolean>;
}
const { across, up } = lensOf(view);
function inFrame(at: Vector3, away: Quaternion, shift: number): boolean {
  const { x, y, z } = at.clone().applyQuaternion(away);
  return z < -0.05 && Math.abs(x - z * across * shift) < -z * across && Math.abs(y) < -z * up;
}
function isShown({ placement: { wrist, hand, forearm } }: JourneyHand, away: Quaternion, shift: number): boolean {
  return [Y.clone().multiplyScalar(0.15).applyQuaternion(hand), Y.clone().multiplyScalar(0.07).applyQuaternion(hand), new Vector3(), Y.clone().multiplyScalar(-0.1).applyQuaternion(forearm)].some((q) => inFrame(q.add(wrist), away, shift));
}
const walk = walkOf(view, sampleRig);
function looksAt(id: StopId): Look[] {
  const { from, to } = placements.find((q) => q.id === id)!;
  const list: Look[] = [];
  for (let px = from * walk.px + 0.5; px < to * walk.px; px += STEP) {
    const { journey, hands } = walk.handsAt(px / walk.px);
    const turn = turnFor(view, journey.ground), away = facingOf(journey, turn.yaw).view.invert(), shift = shiftOf(journey, turn);
    list.push({ away, shift, shown: { left: isShown(hands.left, away, shift), right: isShown(hands.right, away, shift) }, p: (px / walk.px - from) / (to - from), eye: new Vector3(...journey.eye), hands });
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
    const wrong = looks.filter((_, i) => i % 9 === 0).flatMap(({ p, eye, away, shift, hands, shown }) =>
      SIDES.flatMap((side) => {
        const h = hands[side];
        // Fingers go into a crack with the piece they place.
        const palm = shown[side] ? outOf((d) => gloveDepth(h.placement.wrist.clone().add(eye).add(d), h.placement.hand, h.pose, side, false).palm) : 0;
        const arm = Math.max(0, ...sleeve(h.placement).filter(({ at }) => inFrame(at, away, shift)).map(({ at, thick }) => outOf((d) => thick - clearanceAt(at.x + eye.x + d.x, at.y + eye.y, at.z + eye.z + d.z, false))));
        return Math.max(palm, arm) > 0.03 ? [{ p, side, by: Math.max(palm, arm), what: `m deep, ${arm > palm ? "arm" : "palm"}, ${h.on}` }] : [];
      }),
    );
    expect(listed(wrong)).toEqual([]);
  });

  it("move and turn without a jump", () => {
    const wrong = looks.slice(3).flatMap(({ p, hands, shown }, i) =>
      SIDES.filter((side) => shown[side] && looks[i].shown[side]).flatMap((side) => {
        const run = [looks[i], looks[i + 1], looks[i + 2]].map((l) => l.hands[side].placement), now = hands[side].placement;
        const drives = [looks[i].p, p].some((q) => sampleRig(id, q)?.grips[side]?.phase === "drive");
        const by = now.wrist.distanceTo(run[2].wrist), mean = now.wrist.distanceTo(run[0].wrist) / 3, turn = now.hand.angleTo(run[2].hand);
        return [
          ...(mean > (drives ? CRANKING : FASTEST) ? [{ p, side, by: mean, what: `m a pixel over three, ${hands[side].on}` }] : []),
          ...(by > (drives ? CRANKING : PEAK) ? [{ p, side, by, what: `m in a pixel, ${hands[side].on}` }] : []),
          ...(turn > TURNS ? [{ p, side, by: turn, what: `rad a pixel, ${hands[side].on}` }] : []),
        ];
      }),
    );
    expect(listed(wrong)).toEqual([]);
  });

  it("go round with a crank no faster than an arm can", { timeout: 60_000 }, () => {
    const { from, to } = placements.find((q) => q.id === id)!;
    const wrong: { p: number; side: Side; by: number; what: string }[] = [];
    let was: Vector3 | null = null;
    for (let px = from * walk.px; px < to * walk.px; px++) {
      const p = (px / walk.px - from) / (to - from);
      const cranks = sampleRig(id, p)?.grips.right?.phase === "drive";
      const now: Vector3 | null = cranks ? walk.handsAt(px / walk.px).hands.right.placement.wrist : null;
      if (now && was && now.distanceTo(was) > CRANKING) wrong.push({ p, side: "right", by: now.distanceTo(was), what: "m a pixel" });
      was = now;
    }
    expect(listed(wrong)).toEqual([]);
  });

  // At the last belay he stands, and the cord lies over the spike by itself.
  it.skipIf(id === "last-belay")("one at a time leave what they hold", () => {
    const both = looks.filter(({ hands, shown }) => SIDES.every((side) => hands[side].on === "moving" && shown[side])).map(({ p }) => ({ p, side: "left" as const, by: 1, what: "both off" }));
    expect(listed(both)).toEqual([]);
  });
});

it("the Munter stays in sight while it is tied, checked and used", { timeout: 90_000 }, async () => {
  await loadRig("last-belay");
  const stop = lastBelay(), seen = sightOf();
  let [shown, all] = [0, 0];
  for (const { p, eye, hands } of looksAt("last-belay").filter((_, i) => i % 15 === 0)) {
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

it("a hand with nothing in it is loose", { timeout: 60_000 }, async () => {
  const { empty } = unpackPlan(PLAN), rest = getPose("rest").rotations, wrong: string[] = [];
  expect(empty.length).toBeGreaterThan(10);
  for (const { id, side, from, to } of empty) {
    await loadRig(id);
    const q = placements.find((x) => x.id === id)!;
    // It opens and closes at the ends.
    for (const p of [0.35, 0.5, 0.65].map((t) => from + (to - from) * t)) {
      if (p - from < 0.013 || to - p < 0.013) continue;
      const { pose } = walk.handsAt(q.from + (q.to - q.from) * p).hands[side];
      const off = Math.max(...JOINTS.map((j) => pose.rotations[j].angleTo(rest[j])));
      if (off > 0.1) wrong.push(`${id} ${side} at ${p.toFixed(3)}: ${off.toFixed(2)} rad`);
    }
  }
  expect(wrong).toEqual([]);
});

it("while he looks up at the spike no fist hangs beside the cord", () => {
  const shown = looksAt("last-belay").filter(({ p, shown }) => p > 0.23 && p < 0.34 && SIDES.some((side) => shown[side]));
  expect(shown.map(({ p }) => p.toFixed(3))).toEqual([]);
});
