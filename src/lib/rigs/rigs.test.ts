import { beforeAll, describe, expect, it } from "vitest";
import { analyseAnchor } from "@/lib/anchors";
import { DEFAULT_RACK } from "@/lib/anchors/face";
import { makeCam, makeIceScrew, makeNut } from "@/lib/anchors/pieces";
import { tieRig } from "@/lib/anchors/rigging";
import type { Piece } from "@/lib/anchors/types";
import { carabinerFramePath, carabinerPoints } from "@/lib/gear/carabiner";
import { pathLength } from "@/lib/gear/figureEight";
import { quatAxisAngle, quatRotate, vDist, vLerp, vNorm, vSub } from "@/lib/gear/math";
import type { Vec3 } from "@/lib/gear/types";
import { getFace } from "@/lib/scene/climbView";
import { wallRise, wallSetback } from "@/lib/scene/face";
import { getRidge } from "@/lib/scene/placements";
import type { StopId } from "./contract";
import { frameAt, type Stop } from "./model";
import { loadRig, sampleRig } from "./sample";
import { BELAYS, belayRig, type BelayId } from "./stops/belay";
import { STOPS } from "./stops";

const ids = Object.keys(STOPS) as StopId[];
const made = new Map<StopId, Stop>();
const stopOf = (id: StopId) => made.get(id) ?? made.set(id, STOPS[id]!()).get(id)!;
const onRidge = (id: StopId) => id === "last-belay" || id === "simul-ridge" || id.startsWith("ridge");
const steps = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n);
const RADIUS: Record<string, number> = { rope: 0.00475, cord: 0.0035 };

/** How deep a line of this radius is into the rock at `p`, less than 0 when clear. */
function inWall([x, y, z]: Vec3, radius: number): number {
  const face = getFace(), up = y > 30 ? 30 : 0;
  return Math.max(face.heightAt(x, y - wallRise(up)), face.iceThicknessAt(x, y - wallRise(up)) > 0 ? face.heightAt(x, y - wallRise(up)) : -Infinity) - wallSetback(up) - (z - radius);
}
/** On the ridge: whether it is further inside than `slack` whichever way is out. */
function inRidge([x, y, z]: Vec3, slack: number): boolean {
  const top = (a: number) => getRidge().topAt(x + slack * Math.cos(a), z + slack * Math.sin(a));
  return y + slack < getRidge().topAt(x, z) && [0, 1, 2, 3, 4, 5, 6, 7].every((k) => y + slack < top((k * Math.PI) / 4));
}

describe.each(ids)("rig at %s", (id) => {
  beforeAll(() => loadRig(id));

  it("goes through no rock", () => {
    const stop = stopOf(id);
    const inside: Record<string, string> = {};
    // Not while things are still coming up from the harness, out of view.
    for (const p of steps(40).filter((x) => x > 0.06)) {
      const m = stop.at(p);
      const check = (what: string, q: Vec3, radius: number) => {
        const deep = onRidge(id) ? inRidge(q, 0.002) : inWall(q, radius) > 0.0015;
        if (deep) inside[what] ??= `${p}: ${q.map((v) => v.toFixed(3))}, ${onRidge(id) ? "" : (inWall(q, radius) * 1000).toFixed(1)} mm`;
      };
      for (const [k, s] of Object.entries(m.strands)) for (const [i, q] of (s?.points ?? []).entries()) if (i % 3 === 0) check(k, q, RADIUS[stop.strands[k].look] ?? 0.001);
      for (const [k, i] of Object.entries(m.items)) {
        const spec = stop.items[k];
        if (!i || spec.kind !== "carabiner") continue;
        const f = frameAt(i.pose.position, i.pose.orientation);
        for (const q of carabinerFramePath(spec.biner, 40)) check(k, f.point(q), carabinerPoints(spec.biner).rodDepth);
      }
    }
    expect(inside).toEqual({});
  });

  it("keeps every sling and cord its length", () => {
    const stop = stopOf(id);
    // The cord goes on through its knot, and the tricam's tape into its eye: measured as one.
    const whole = new Map<string, { least: number; most: number }>();
    for (const p of steps(80)) {
      const m = stop.at(p);
      const sums = new Map<string, number>();
      for (const [k, s] of Object.entries(m.strands)) {
        const { look, closed } = stop.strands[k];
        // The lanyard is let out and drawn in at the harness.
        if (!s || look === "rope" || k === "lanyard") continue;
        const points = closed ? [...s.points, s.points[0]] : s.points, name = look === "cord" ? "cord" : look.startsWith("tricam") ? "tape" : k;
        sums.set(name, (sums.get(name) ?? 0) + pathLength(points));
      }
      for (const [k, l] of sums) {
        const w = whole.get(k) ?? { least: l, most: l };
        whole.set(k, { least: Math.min(w.least, l), most: Math.max(w.most, l) });
      }
    }
    for (const [k, { least, most }] of whole) expect(most - least, `${k}: ${least} to ${most}`).toBeLessThan(Math.max(0.0025, 0.012 * most));
  });

  it("moves without a jump, hands and rope ends too", () => {
    const stop = stopOf(id);
    const jumps: Record<string, string> = {};
    const step = (what: string, a: Vec3 | null | undefined, b: Vec3 | null | undefined, most: number, p: number) => {
      if (a && b && vDist(a, b) > most && !smooth(what, p)) jumps[what] ??= `${p}: ${(vDist(a, b) * 1000).toFixed(0)} mm`;
    };
    // Quick is not a jump: a quick move gets short when its time does.
    const place = (what: string, p: number): Vec3 | null | undefined => {
      if (what === "ropeIn" || what === "ropeOut") return sampleRig(id, p)[what];
      if (what.endsWith(" hand")) return sampleRig(id, p).grips[what.slice(0, -5) as "left" | "right"]?.position;
      const m = stop.at(p), s = m.strands[what];
      return m.items[what]?.pose.position ?? s?.points[0];
    };
    const smooth = (what: string, to: number) => {
      let a = to - 1 / 500, b = to;
      const far = (x: number, y: number) => {
        const [u, v] = [place(what, x), place(what, y)];
        return u && v ? vDist(u, v) : Infinity;
      };
      const whole = far(a, b);
      for (let i = 0; i < 4; i++) {
        const mid = (a + b) / 2;
        if (far(a, mid) > far(mid, b)) b = mid;
        else a = mid;
      }
      return far(a, b) < 0.25 * whole + 0.002;
    };
    let last = sampleRig(id, 0.001), was = stop.at(0.001);
    for (const p of steps(500).slice(1)) {
      const now = sampleRig(id, p), m = stop.at(p);
      for (const e of ["ropeIn", "ropeOut"] as const) {
        step(e, last[e], now[e], 0.09, p);
        // Once the rope is in, it stays in.
        if (last[e] && !now[e]) jumps[e] = `gone at ${p}`;
      }
      for (const h of ["left", "right"] as const) step(`${h} hand`, last.grips[h]?.position, now.grips[h]?.position, 0.14, p);
      for (const [k, i] of Object.entries(m.items)) step(k, was.items[k]?.pose.position, i?.pose.position, 0.09, p);
      for (const [k, s] of Object.entries(m.strands)) for (let i = 0; s && i < s.points.length; i += 5) step(k, was.strands[k]?.points[i], s.points[i], 0.12, p);
      last = now;
      was = m;
    }
    expect(jumps).toEqual({});
  });

  it("runs back the way it came, and is held before and after", () => {
    const there = steps(40).map((p) => JSON.stringify(sampleRig(id, p)));
    const back = steps(40).reverse().map((p) => JSON.stringify(sampleRig(id, p))).reverse();
    expect(back).toEqual(there);
    expect(sampleRig(id, -1)).toEqual(sampleRig(id, 0));
    expect(sampleRig(id, 2)).toEqual(sampleRig(id, 1));
    expect(sampleRig(id, 0)).toEqual({ grips: {}, ropeIn: null, ropeOut: null });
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
    expect(vDist(pieces[0].fit.at, pieces[1].fit.at)).toBeGreaterThan(id === "p4-belay" ? 0.3 : 0.15);
  });
});
