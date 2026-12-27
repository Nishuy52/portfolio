import { beforeAll, describe, expect, it, vi } from "vitest";
import { vDist, vDot, vLen, vNorm, vSub } from "@/lib/gear/math";
import { lengths, pointsAt } from "@/lib/gear/taut";
import type { Vec3 } from "@/lib/gear/types";
import { WALL_SITES, type WallSiteId } from "@/lib/scene/placements";
import { inRock, steps, stopOf } from "./checks";
import type { StopId } from "./contract";
import { STOPS } from "./stops";
import { hipOf } from "./stops/common";
import { eyeAt } from "./stops/eyes";

vi.setConfig({ testTimeout: 120_000 });

/** Out of view below: at a belay the climber hangs back from the wall. */
function hipAt(id: StopId): Vec3 {
  const { eye, yaw } = eyeAt(id), site = id in WALL_SITES ? WALL_SITES[id as WallSiteId] : null;
  return hipOf(eye, yaw, 0.72, 0.12 + (site && "back" in site ? site.back : 0));
}

/** Behind the climber, or down at the harness and under it: nobody sees how that lies. */
function unseenAt(id: StopId): (q: Vec3) => boolean {
  const hip = hipAt(id), { eye, yaw } = eyeAt(id);
  return (q) => vDist(q, hip) < 0.3 || q[1] < hip[1] - 0.28 || (q[0] - eye[0]) * Math.sin(yaw) + (q[2] - eye[2]) * Math.cos(yaw) > 0.03;
}

const mid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

/**
 * Nothing soft holds itself up: a run of rope, cord or sling that stands above
 * the straight line between two things that hold it does so only over rock,
 * over gear or in a hand. `span` metres of it at a time, longer than any bend
 * its own stiffness keeps. A sling is limper than a rope, and has to lie or
 * hang from the first moment it is seen.
 */
const STANDS = { rope: 0.05, sling: 0.035 };
/** The tightest a sling with nothing on it bends in the air. */
const ROUND = 0.016;

describe.each(Object.keys(STOPS) as StopId[])("what is soft at %s", (id) => {
  // Working the stop out takes far longer than looking at it: once for all three, on its own time.
  beforeAll(() => void stopOf(id), 600_000);

  it("does not stand up by itself", () => {
    const unseen = unseenAt(id), stop = stopOf(id), up: Record<string, string> = {}, worst: Record<string, number> = {};
    for (const p of steps(40)) {
      const m = stop.at(p);
      const holds: Vec3[] = [...Object.values(m.items).flatMap((i) => (i ? [i.pose.position] : [])), ...Object.values(m.grips).map((g) => g!.position)];
      for (const [k, s] of Object.entries(m.strands)) {
        const sling = stop.strands[k].look === "dyneema";
        if (!s || s.points.length < 8 || p < (sling ? 0.05 : 0.1)) continue;
        for (let i = 0; i < s.points.length; i += 3) {
          let j = i, long = 0;
          while (j < s.points.length - 1 && long < 0.16) long += vDist(s.points[j], s.points[++j]);
          if (long < 0.16) break;
          const a = s.points[i], b = s.points[j], n = Math.floor((i + j) / 2), q = s.points[n], c = mid(a, b);
          const over = q[1] - c[1];
          // As stiff as a rope is, it turns over in a bend 5 cm across at the least.
          if (over < (sling ? STANDS.sling : STANDS.rope) || over <= (worst[k] ?? 0)) continue;
          // Something under it: rock, gear, a hand, or itself pulled over another strand.
          const near = (d: number) => holds.some((h) => vLen(vSub(h, q)) < d);
          const rest = [0, 0.01, 0.02, 0.03].some((d) => inRock(id, [q[0], q[1] - d, q[2]]) > -0.012 || inRock(id, [q[0], q[1], q[2] - d]) > -0.012);
          const on = Object.entries(m.strands).some(([o, t]) => o !== k && t?.points.some((x) => vDist(x, q) < 0.02));
          // At the harness or under the picture, out of view, it comes out of the hand or off the loop it hung from.
          if (near(0.14) || unseen(q) || rest || on) continue;
          worst[k] = over;
          up[k] = `${(over * 1000).toFixed(0)} mm at ${p}: ${q.map((v) => v.toFixed(2))}`;
        }
      }
    }
    expect(up).toEqual({});
  });

  it("has a hand, a piece or rock at the top of all that goes up", () => {
    const unseen = unseenAt(id), stop = stopOf(id), loose: Record<string, string> = {};
    for (const p of steps(160).filter((x) => x > 0)) {
      const m = stop.at(p);
      const holds: Vec3[] = [...Object.values(m.items).flatMap((i) => (i ? [i.pose.position] : [])), ...Object.values(m.grips).map((g) => g!.position)];
      for (const [k, s] of Object.entries(m.strands)) {
        if (!s || !["rope", "cord"].includes(stop.strands[k].look) || stop.strands[k].closed) continue;
        const l = lengths(s.points), all = l[l.length - 1];
        if (all < 0.12) continue;
        const at = (d: number) => pointsAt(s.points, [d / all])[0], others = Object.entries(m.strands).flatMap(([o, t]) => (o !== k && t ? t.points : []));
        for (let d = 0; d <= all; d += Math.max(0.01, all / 200)) {
          const q = at(d);
          // Higher than what is on both sides of it, or than all there is next to an end.
          if (![d - 0.05, d + 0.05].every((e) => e < 0 || e > all || at(e)[1] < q[1] - 0.02)) continue;
          const held = holds.some((h) => vDist(h, q) < 0.11) || unseen(q) || others.some((o) => vDist(o, q) < 0.02) || [[0, 0], [0, -0.02], [-0.02, 0], [0, -0.03]].some(([y, z]) => inRock(id, [q[0], q[1] + y, q[2] + z]) > -0.012);
          if (!held) loose[k] ??= `at ${p}: ${q.map((v) => v.toFixed(2))}, ${d.toFixed(2)} of ${all.toFixed(2)}`;
        }
      }
    }
    expect(loose).toEqual({});
  });

  it("bends in the air as softly as a sling does", () => {
    const hip = hipAt(id), stop = stopOf(id), sharp: Record<string, string> = {}, worst: Record<string, number> = {};
    // From when it comes into view.
    for (const p of steps(40).filter((x) => x >= 0.075)) {
      const m = stop.at(p), gear = Object.values(m.items).flatMap((i) => (i ? [i.pose.position] : []));
      for (const [k, s] of Object.entries(m.strands)) {
        if (!s || stop.strands[k].look !== "dyneema") continue;
        const l = lengths(s.points), all = l[l.length - 1], at = (d: number) => pointsAt(s.points, [d / all])[0];
        for (let d = 0.02; d < all - 0.02; d += 0.01) {
          const [a, q, b] = [at(d - 0.015), at(d), at(d + 0.015)];
          const angle = Math.acos(Math.max(-1, Math.min(1, vDot(vNorm(vSub(q, a)), vNorm(vSub(b, q)))))), round = 0.015 / angle;
          if (round >= ROUND || round >= (worst[k] ?? Infinity)) continue;
          // Round gear, against the rock, or where a doubled sling ends in its own loop, it is as tight as what it goes round.
          const doubled = vDist(a, b) < 0.012 || Math.min(d, all - d, Math.abs(d - all / 2)) < 0.07;
          // Or through its own eye.
          const crossed = s.points.some((o, i) => Math.abs(l[i] - d) > 0.15 && Math.abs(l[i] - all + d) > 0.15 && vDist(o, q) < 0.02);
          // Or drawn tight in a fist.
          const fist = Object.values(m.grips).some((g) => g!.pose === "pull-rope" && vDist(g!.position, q) < 0.05);
          // Under the picture: as far below the eye as the ground, or at the harness.
          const below = q[1] < hip[1] - 0.3 || vDist(q, hip) < 0.3;
          if (doubled || crossed || fist || below || gear.some((g) => vDist(g, q) < 0.09) || [[0, 0], [0.03, 0], [-0.03, 0], [0, 0.03], [0, -0.03]].some(([x, z]) => inRock(id, [q[0] + x, q[1], q[2] + z]) > -0.03)) continue;
          worst[k] = round;
          sharp[k] = `${(round * 1000).toFixed(0)} mm at ${p}: ${q.map((v) => v.toFixed(2))}, ${d.toFixed(2)} of ${all.toFixed(2)}`;
        }
      }
    }
    expect(sharp).toEqual({});
  });
});
