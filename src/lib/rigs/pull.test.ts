import { describe, expect, it, vi } from "vitest";
import { quatRotate, vAdd, vDist, vDot, vLen, vNorm, vScale, vSub } from "@/lib/gear/math";
import { PULLEY } from "@/lib/gear/progressCapture";
import type { Vec3 } from "@/lib/gear/types";
import type { StopId } from "./contract";
import { STOPS } from "./stops";

/**
 * Nothing stands out by itself: the progress capture lies along what pulls on
 * it, which is a hand on the second's strand, the rope that hangs from it, and
 * its own weight.
 */
vi.setConfig({ testTimeout: 300_000 });

const DEG = 180 / Math.PI;
/** Newtons: a hand testing a strand, a strand's own weight, and pulley and locker. */
const HAND = 40, STRAND = 0.4, WEIGHT = 3.3;
/** Its weight is on the hands while they clip and lock it, and let it down. */
const CARRIED = ["clip", "lock", "release", "hold the sling"];
const angle = (a: Vec3, b: Vec3) => Math.acos(Math.min(1, vDot(vNorm(a), vNorm(b)))) * DEG;

describe.each(["simul-glacier", "simul-ridge"] as StopId[])("the progress capture at %s", (id) => {
  it("lies along the pull on it, all the way, and a pulled strand is taut", () => {
    const stop = STOPS[id]!(), n = 250;
    let pulled = 0, hung = 0;
    for (let i = 1; i <= n; i++) {
      const p = i / n, m = stop.at(p), { pulley, locker } = m.items, rope = m.strands.rope?.points;
      if (!pulley || !locker || !rope) continue;
      const hands = Object.values(m.grips), { position, orientation } = pulley.pose;
      if (hands.some((h) => h && CARRIED.includes(h.phase ?? ""))) continue;
      const axis = quatRotate(orientation, [0, -1, 0]), hook = vAdd(position, quatRotate(orientation, [PULLEY.hole[0], PULLEY.hole[1], 0]));
      // Where the two strands leave the wheel.
      const on = rope.map((q) => vDist(q, position) < PULLEY.sheave + 0.0095 / 2 + 0.001), first = on.indexOf(true), last = on.lastIndexOf(true);
      const [second, leader] = [vNorm(vSub(rope[first - 2], rope[first])), vNorm(vSub(rope[last + 2], rope[last]))];
      const hand = hands.find((h) => h?.phase === "pull to test");
      const pull = vAdd(vAdd(vScale(second, hand ? HAND : STRAND), vScale(leader, STRAND)), [0, -WEIGHT, 0]);
      expect(angle(axis, pull), `pulley at ${p}`).toBeLessThan(8);
      expect(angle(vSub(hook, locker.pose.position), pull), `locker at ${p}`).toBeLessThan(15);
      if (!hand) {
        hung++;
        continue;
      }
      // On its way down from the device it does not pull yet.
      const from = rope[first], to = hand.position;
      if (vDist(from, to) < 0.09) continue;
      pulled++;
      expect(angle(vSub(to, from), axis), `hand at ${p}`).toBeLessThan(12);
      const way = second;
      const bow = Math.max(...rope.slice(0, first).map((q) => vSub(q, from)).filter((q) => vDot(q, way) < vDist(from, to)).map((q) => vLen(vSub(q, vScale(way, vDot(q, way))))));
      expect(bow, `strand at ${p}`).toBeLessThan(0.004);
    }
    expect(pulled).toBeGreaterThan(10);
    expect(hung).toBeGreaterThan(20);
  });
});
