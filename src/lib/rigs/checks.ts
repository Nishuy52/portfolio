/** What every rig must hold to. Its tests are in three files, so that they run side by side. */

import { beforeAll, describe, expect, it, vi } from "vitest";
import { carabinerFramePath, carabinerPoints } from "@/lib/gear/carabiner";
import { pathLength } from "@/lib/gear/figureEight";
import { vAdd, vDist, vDot, vLerp, vNorm, vScale, vSub } from "@/lib/gear/math";
import type { Vec3 } from "@/lib/gear/types";
import { getFace } from "@/lib/scene/climbView";
import { toRidge } from "@/lib/scene/massif";
import { wallRise, wallSetback } from "@/lib/scene/face";
import { getRidge } from "@/lib/scene/placements";
import type { StopId } from "./contract";
import { frameAt, type Moment, type Stop } from "./model";
import { loadRig, sampleRig } from "./sample";
import { STOPS } from "./stops";
import { eyeAt } from "./stops/eyes";

vi.setConfig({ testTimeout: 300_000, hookTimeout: 60_000 });

const made = new Map<StopId, Stop>();
export const stopOf = (id: StopId) => made.get(id) ?? made.set(id, STOPS[id]!()).get(id)!;
const onRidge = (id: StopId) => id === "last-belay" || id === "simul-ridge" || id.startsWith("ridge");
export const steps = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n);
const RADIUS: Record<string, number> = { rope: 0.00475, cord: 0.0035 };

/** How deep a line of this radius is into the rock at `p`, less than 0 when clear. */
function inWall([x, y, z]: Vec3, radius: number): number {
  const face = getFace(), up = y > 30 ? 30 : 0;
  return Math.max(face.heightAt(x, y - wallRise(up)), face.iceThicknessAt(x, y - wallRise(up)) > 0 ? face.heightAt(x, y - wallRise(up)) : -Infinity) - wallSetback(up) - (z - radius);
}
let blocks: { y: number; ring: Vec3[] }[][] | undefined;
/** How deep a point is in the ridge, or in anything that stands on it: a block is wider above its waist than at it. */
export function inRidge(p: Vec3): number {
  const ridge = getRidge(), q = toRidge([...p]);
  blocks ??= ridge.solids.map((s) => s.levels.map((t): Vec3[] => s.ring(t)).map((ring) => ({ y: ring.reduce((sum, r) => sum + r[1], 0) / ring.length, ring })));
  let deep = ridge.heightAt(p[0], p[2]) - p[1];
  for (const levels of blocks) {
    const i = levels.findIndex((l) => l.y > q[1]);
    if (i <= 0) continue;
    const [low, up] = [levels[i - 1], levels[i]], t = (q[1] - low.y) / (up.y - low.y);
    const ring = low.ring.map((r, k) => vLerp(r, up.ring[k], t));
    // Convex, and anticlockwise from above: inside every edge.
    let within = Infinity;
    ring.forEach((r, k) => {
      const n = ring[(k + 1) % ring.length], dx = n[0] - r[0], dz = n[2] - r[2], l = Math.hypot(dx, dz);
      if (l > 1e-6) within = Math.min(within, (dz * (q[0] - r[0]) - dx * (q[2] - r[2])) / l);
    });
    deep = Math.max(deep, within);
  }
  return deep;
}

/** The same for any stop's rock. */
export const inRock = (id: StopId, p: Vec3): number => (onRidge(id) ? inRidge(p) : inWall(p, 0));

/** How far a run of points stands off the straight line between its ends. */
export function bowOf(points: readonly Vec3[]): number {
  const [a, b] = [points[0], points[points.length - 1]], way = vNorm(vSub(b, a));
  return Math.max(...points.map((p) => vDist(p, vAdd(a, vScale(way, vDot(vSub(p, a), way))))));
}

export function checkRigs(ids: readonly StopId[]) {
describe.each(ids)("rig at %s", (id) => {
  beforeAll(() => loadRig(id));

  it("goes through no rock", () => {
    const stop = stopOf(id);
    const inside: Record<string, string> = {}, worst: Record<string, number> = {};
    const { eye, yaw } = eyeAt(id);
    // Not while things are still coming up from the harness, out of view.
    for (const p of steps(40).filter((x) => x > 0.1)) {
      const m = stop.at(p);
      const check = (what: string, q: Vec3, radius: number) => {
        // On the ridge the ground falls away behind the climber: what trails there is never seen.
        if (onRidge(id) && (q[0] - eye[0]) * -Math.sin(yaw) + (q[2] - eye[2]) * -Math.cos(yaw) < 0) return;
        // Blocks are measured to the middle of what lies on them.
        const deep = onRidge(id) ? inRidge(q) : inWall(q, radius);
        if (deep > 0.0015 && !(deep <= (worst[what] ?? 0))) {
          worst[what] = deep;
          inside[what] = `${p}: ${q.map((v) => v.toFixed(3))}, ${(deep * 1000).toFixed(1)} mm`;
        }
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
    for (const [k, { least, most }] of whole) expect(most - least, `${k}: ${least} to ${most}`).toBeLessThan(Math.max(0.003, 0.012 * most));
  });

  it("moves without a jump, hands and rope ends too", () => {
    const stop = stopOf(id);
    // Many points of a cord are quick at once, and each asks for the same few moments.
    const solved = new Map<number, Moment>(), quick = new Map<string, boolean>();
    const momentAt = (p: number): Moment => {
      let m = solved.get(p);
      if (!m) {
        if (solved.size > 100) solved.clear();
        solved.set(p, (m = stop.at(p)));
      }
      return m;
    };
    const jumps: Record<string, string> = {};
    const step = (what: string, a: Vec3 | null | undefined, b: Vec3 | null | undefined, most: number, p: number) => {
      if (a && b && vDist(a, b) > most && !smooth(what, p)) jumps[what] ??= `${p}: ${(vDist(a, b) * 1000).toFixed(0)} mm`;
    };
    // Quick is not a jump: a quick move gets short when its time does.
    const place = (what: string, p: number): Vec3 | null | undefined => {
      if (what === "ropeIn" || what === "ropeOut") return sampleRig(id, p)[what];
      if (what.endsWith(" hand")) return sampleRig(id, p).grips[what.slice(0, -5) as "left" | "right"]?.position;
      const m = momentAt(p), s = m.strands[what];
      return m.items[what]?.pose.position ?? s?.points[0];
    };
    const smooth = (what: string, to: number) => {
      const key = `${what} ${to}`;
      if (!quick.has(key)) quick.set(key, isSmooth(what, to));
      return quick.get(key)!;
    };
    const isSmooth = (what: string, to: number) => {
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
    let last = sampleRig(id, 0.001), was = momentAt(0.001);
    for (const p of steps(500).slice(1)) {
      const now = sampleRig(id, p), m = momentAt(p);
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
}
