import { describe, expect, it } from "vitest";
import { analyseAnchor } from "@/lib/anchors";
import { DEFAULT_RACK } from "@/lib/anchors/face";
import { makeCam, makeIceScrew, makeNut } from "@/lib/anchors/pieces";
import { tieRig } from "@/lib/anchors/rigging";
import type { Piece } from "@/lib/anchors/types";
import { pathLength } from "@/lib/gear/figureEight";
import { quatAxisAngle, quatRotate, vCross, vDist, vDot, vLen, vLerp, vNorm, vScale, vSub } from "@/lib/gear/math";
import type { Vec3 } from "@/lib/gear/types";
import { journeyAt } from "@/lib/scene/journey";
import { bowOf, checkRigs, stopOf } from "./checks";
import { BELAYS, belayRig, startOf, type BelayId } from "./stops/belay";
import { LAYOUT, RANGES } from "./stops/eyes";

checkRigs(Object.keys(BELAYS) as BelayId[]);

describe.each(Object.keys(BELAYS) as BelayId[])("arms at %s", (id) => {
  it("are slack while the belay is built, and all tight once the climber's weight is on it", () => {
    const bows = (progress: number) => {
      const m = stopOf(id).at(progress);
      return ["armA", "armB"].flatMap((k) => {
        const p = m.strands[k]!.points;
        return [bowOf(p.slice(0, 20)), bowOf(p.slice(34))];
      });
    };
    for (const p of [startOf(id, "tie") + 0.01, startOf(id, "load") - 0.005]) for (const bow of bows(p)) expect(bow, `at ${p}`).toBeGreaterThan(0.008);
    // Not quite straight only where the joining knot holds its two strands apart.
    for (const bow of bows(1)) expect(bow).toBeLessThan(0.005);
  });
});

describe.each(Object.keys(BELAYS) as BelayId[])("anchor at %s", (id) => {
  it("is good by the anchor library, on the strength rule for two pieces", () => {
    const { pieces, master, angle } = belayRig(id);
    // In the frame of the crack: straight down is along it.
    const lean = Math.max(...pieces.map((p) => Math.atan2(p.holds.along[2], -p.holds.along[1])));
    const vec = (p: Vec3) => {
      const [x, y, z] = quatRotate(quatAxisAngle([1, 0, 0], lean), p);
      return { x, y, z };
    };
    const list = pieces.map(({ fit }, i): Piece | null => {
      const common = { id: `piece-${i}`, featureId: `at-${i}`, position: vec(pieces[i].clip) };
      const rock = { widthMm: fit.width * 1000, crackQuality: "good", crackDepthMm: 240 } as const;
      if (fit.size.startsWith("cam")) return makeCam({ ...common, ...rock, cam: DEFAULT_RACK.cams.find((c) => c.id === fit.size)!, crackOrientation: "vertical" });
      if (fit.size.startsWith("nut")) return makeNut({ ...common, ...rock, nut: DEFAULT_RACK.nuts.find((n) => n.id === fit.size)!, setDirection: "down" });
      return makeIceScrew({ ...common, lengthCm: Number(fit.size), iceThicknessCm: fit.width * 100, iceQuality: "good" });
    });
    expect(list).not.toContain(null);
    const anchor = tieRig({
      pieces: list as Piece[],
      kind: "cordelette",
      material: { kind: "cordelette", lengthM: 6, cord: "7mm" },
      loadDirection: vec(vNorm(vSub(master, vLerp(pieces[0].clip, pieces[1].clip, 0.5)))),
      masterPoint: { carabiners: [{ locking: true, hms: true }], gatesOpposed: false },
      targetAngleDeg: (angle * 180) / Math.PI,
    })!;
    const found = analyseAnchor(anchor);
    expect(found.findings.filter((f) => f.severity === "fail").map((f) => f.message)).toEqual([]);
    expect(found.strength.rule).toBe("two-strong");
    expect(found.strength.totalKn).toBeGreaterThanOrEqual(20);
    for (const p of found.strength.pieces) expect(p.creditedKn).toBeGreaterThanOrEqual(10);
    expect((angle * 180) / Math.PI).toBeLessThanOrEqual(60);
    expect(vDist(pieces[0].fit.at, pieces[1].fit.at)).toBeGreaterThan(0.15);
  });
});

describe.each(["p2-belay"] as BelayId[])("slack at %s", (id) => {
  const { from, to } = RANGES.find((r) => r.id === id)!;
  const start = startOf(id, "feed"), times = Array.from({ length: 60 }, (_, i) => start + ((1 - start) * (i + 1)) / 60);
  /** From when the laps have come up from the harness, out of view, and lie where they stay. */
  const laid = times.filter((p) => p > start + 0.6 * (startOf(id, "clipRope") - start));
  const lookAt = (p: number) => {
    const m = stopOf(id).at(p), sling = m.strands.lanyard!.points, rope = m.strands.rope!.points;
    return { eye: journeyAt(from + (to - from) * p, LAYOUT).eye as Vec3, sling, rope };
  };
  /** How near the line of sight to `q` comes to a strand, and how far in front of it the strand is there. */
  const sight = (eye: Vec3, q: Vec3, strand: readonly Vec3[]) => {
    const way = vNorm(vSub(q, eye)), far = vDist(q, eye);
    let best = { miss: Infinity, before: 0 };
    for (let i = 1; i < strand.length; i++)
      for (let k = 0; k < 8; k++) {
        const s = vSub(vLerp(strand[i - 1], strand[i], k / 8), eye), d = vDot(s, way), miss = vLen(vSub(s, vScale(way, d)));
        if (miss < best.miss) best = { miss, before: far - d };
      }
    return best;
  };

  it("lies over the front of the sling, one rope that is never hidden behind it there", () => {
    for (const p of laid) {
      const { eye, sling, rope } = lookAt(p);
      // A lap goes over where the rope is highest between two bights.
      const crests = rope.slice(0, 150).flatMap((q, i) => (i > 3 && rope.slice(i - 4, i + 5).every((o) => o[1] <= q[1]) && sight(eye, q, sling).miss < 0.02 ? [i] : []));
      expect(crests.length, `at ${p}`).toBeGreaterThanOrEqual(3);
      for (const c of crests) for (let i = c - 3; i <= c + 3; i++) {
        const { miss, before } = sight(eye, rope[i], sling);
        if (miss < 0.0034 + 0.00475) expect(before, `behind the sling at ${p}: ${rope[i]}`).toBeLessThan(0);
      }
    }
  });

  it("bends no tighter than a rope does, from the tie-in to the plate", () => {
    let worst = Infinity, where = "";
    for (const p of laid) {
      const { rope } = lookAt(p);
      for (let i = 1; i < 205; i++) {
        const [a, q, b] = [rope[i - 1], rope[i], rope[i + 1]], [u, v] = [vSub(q, a), vSub(b, q)];
        const round = (vLen(u) + vLen(v)) / 2 / Math.atan2(vLen(vCross(u, v)), vDot(u, v));
        if (round < worst) [worst, where] = [round, `${p}, point ${i}: ${q}`];
      }
    }
    expect(worst, where).toBeGreaterThan(0.011);
  });

  it("gets longer by what is pulled through, and never shorter", () => {
    const take = startOf(id, "take"), long = (p: number) => pathLength(lookAt(p).rope.slice(0, 210));
    let last = long(take);
    const first = last;
    for (let i = 1; i <= 40; i++) {
      const now = long(take + ((1 - take) * i) / 40);
      expect(now - last, `at ${i} of 40`).toBeGreaterThan(-0.004);
      last = now;
    }
    expect(Math.abs(last - first - 0.15 * 2)).toBeLessThan(0.02);
  });
});
