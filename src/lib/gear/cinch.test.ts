import { describe, expect, it, vi } from "vitest";
import { hangerSeat } from "./bolt";
import { carabinerBar } from "./carabiner";
import { CINCH_MARGIN, RIDGE_BOULDER, RIDGE_PULLS, cinchHold, minimumBulge, waistedBoulder } from "./cinch";
import { CINCH_BOULDER, CINCH_PULLEY_PHASES, cinchPlacement, cinchPulleyPlacement, cinchSeat, fitCinch } from "./cinchPulley";
import { HORN_EXAMPLES, hornRock, hornSections, type Horn } from "./horn";
import { lerp, quatRotate, vAdd, vDist, vDot, vNorm, vSub } from "./math";
import { pulleyPlacement } from "./progressCapture";
import { lengths } from "./taut";
import type { Vec3 } from "./types";

// Whole timelines are swept, which is slow when everything runs at once.
vi.setConfig({ testTimeout: 60_000 });

const steps = Array.from({ length: 101 }, (_, i) => i / 100);
const bare = { ...RIDGE_BOULDER, rough: 0 };

/** The same foot, but tapering steadily from the sling line to the top. */
const tapering = (): Horn => {
  const h = waistedBoulder({ ...bare, bulge: 0 });
  const sections = h.sections!.map(({ y, outline }) => ({ y, outline: outline.map(([x, z]) => (y > 0 ? ([x * lerp(1, 0.5, y / h.height), z * lerp(1, 0.5, y / h.height)] as const) : ([x, z] as const))) }));
  return { ...h, sections };
};

describe("the shape that holds a cinched sling", () => {
  it("holds against the leader, the second and any other pull, with margin", () => {
    const hold = cinchHold(CINCH_BOULDER);
    expect(hold.holds).toBe(true);
    for (const m of [hold.margin, hold.leader, hold.second]) expect(m).toBeGreaterThan(0.4);
    // Free to tip any way there can only be an easier way off, give or take the grid.
    expect(hold.margin).toBeLessThan(Math.min(hold.leader, hold.second) + 0.02);
    expect(hold.wayOff).toBeCloseTo(hold.loop * (1 + hold.margin), 9);
    // The pulls are the two it has to take: up and on, and down and back.
    expect(RIDGE_PULLS.leader[1]).toBeGreaterThan(0);
    expect(RIDGE_PULLS.second[1]).toBeLessThan(0);
    expect(vDot(RIDGE_PULLS.leader, RIDGE_PULLS.second)).toBeLessThan(0);
  });

  it("does not hold on rock that only tapers, or goes straight up", () => {
    for (const h of [tapering(), waistedBoulder({ ...bare, bulge: 0 })]) {
      const hold = cinchHold(h);
      expect(hold.holds).toBe(false);
      for (const m of [hold.margin, hold.leader, hold.second]) expect(m).toBeLessThan(0.001);
      expect(fitCinch(h)).toMatchObject({ fits: false, reason: "slides-off" });
    }
    // Nor on the horns that a sling is only laid over.
    for (const horn of Object.values(HORN_EXAMPLES)) expect(cinchHold({ ...horn, sections: hornSections(horn) }).holds).toBe(false);
  });

  it("counts a bulge on one side only for less than one all round", () => {
    const whole = waistedBoulder(bare);
    const oneSided: Horn = { ...whole, sections: whole.sections!.map(({ y, outline }) => ({ y, outline: outline.map(([x, z], i) => (y > 0 && x < 0 ? whole.outline[i] : ([x, z] as const))) })) };
    expect(cinchHold(oneSided).margin).toBeLessThan(cinchHold(whole).margin * 0.75);
  });

  it("gives the least bulge that holds, and holds from there on", () => {
    for (const size of [bare, { ...bare, width: 0.62, depth: 0.46, height: 0.6 }, { ...bare, width: 0.24, depth: 0.2 }]) {
      const least = minimumBulge(size)!;
      expect(cinchHold(waistedBoulder({ ...size, bulge: least * 1.03 })).holds).toBe(true);
      expect(cinchHold(waistedBoulder({ ...size, bulge: least * 0.9 })).holds).toBe(false);
      expect(least / size.width).toBeGreaterThan(0.03);
      expect(least / size.width).toBeLessThan(0.05);
    }
    expect(CINCH_MARGIN).toBe(0.08);
  });

  it("gives the same answer on a finer grid", () => {
    expect(cinchHold(CINCH_BOULDER, { fine: 3 }).margin).toBeCloseTo(cinchHold(CINCH_BOULDER).margin, 1);
  });
});

describe("the pulley on a cinched sling", () => {
  it("keeps the sling's length and stays out of the rock all the way", () => {
    const rock = hornRock(CINCH_BOULDER);
    for (const p of steps) {
      const { sling, fit } = cinchPlacement(p).state;
      expect(fit.fits).toBe(true);
      expect(lengths([...sling, sling[0]]).at(-1)!).toBeCloseTo(2.4, 3);
      for (const q of sling) expect(vDist(rock.push(q, 0.0012), q)).toBeLessThan(3e-4);
    }
  });

  it("moves without a jump, and only ever tightens", () => {
    let last = cinchPlacement(0).state;
    for (const p of Array.from({ length: 400 }, (_, i) => (i + 1) / 400)) {
      const now = cinchPlacement(p).state;
      expect(now.sling.length).toBe(last.sling.length);
      now.sling.forEach((q, i) => expect(vDist(q, last.sling[i])).toBeLessThan(0.03));
      expect(now.slack).toBeLessThanOrEqual(last.slack);
      last = now;
    }
    expect(last.slack).toBe(0);
  });

  it("takes the tail through the eye, not past it", () => {
    // Where the tail crosses the plane of the eye, it is inside the eye's bend: under the flat of it, and out over the lower strand.
    const { sling } = cinchPlacement(1).state;
    const lowest = sling.reduce((m, q) => (q[1] < m[1] ? q : m));
    const n = sling.length;
    const strand = (n - 26) / 2;
    const eye = sling.slice(n - 13);
    const mid = eye[6];
    const tail = sling.slice(strand - 100, strand);
    const beneath = tail.reduce((m, q) => (Math.abs(q[0] - mid[0]) < Math.abs(m[0] - mid[0]) ? q : m));
    expect(mid[2] - beneath[2]).toBeGreaterThan(0.0024);
    const lower = sling.slice(n - 13 - 24, n - 13);
    const over = tail.find((q) => q[1] < -0.024)!;
    const crossed = lower.reduce((m, q) => (Math.abs(q[0] - over[0]) < Math.abs(m[0] - over[0]) ? q : m));
    expect(over[2] - crossed[2]).toBeGreaterThan(0.0024);
    expect(lowest[1]).toBeLessThan(-0.05);
  });

  it("hangs the locker's bar in the bottom of the tail, clear of the rock", () => {
    const { sling, pulley } = cinchPulleyPlacement(1).state;
    const c = pulley!.carabiner;
    const bar = vAdd(c.position, quatRotate(c.orientation, carabinerBar("offset-d", "wide").centre));
    const lowest = sling.sling.reduce((m, p) => (p[1] < m[1] ? p : m));
    expect(bar[1] - lowest[1]).toBeGreaterThan(0.0045);
    expect(bar[1] - lowest[1]).toBeLessThan(0.009);
    expect(Math.hypot(bar[0] - lowest[0], bar[2] - lowest[2])).toBeLessThan(0.002);
    const rock = hornRock(CINCH_BOULDER);
    const { position, orientation } = pulley!.pulley;
    const local: Vec3[] = [...pulley!.rope, [-0.038, 0.036, 0], [0.03, 0.036, 0], [0, -0.03, 0]];
    for (const p of local.map((q) => vAdd(position, quatRotate(orientation, q)))) expect(rock.push(p, 0.006)).toBe(p);
  });

  it("pulls evenly on the hitch: 120 degrees between the strands round the rock", () => {
    const { sling } = cinchPlacement(1).state;
    const strand = (sling.length - 26) / 2;
    // Either side of the hitch, on the straight runs to the rock.
    const front = sling.slice(0, strand).filter((q) => q[2] > 0.13 && q[1] > -0.012);
    const right = front.filter((q) => q[0] > 0.05 && q[0] < 0.08), left = front.filter((q) => q[0] < -0.02 && q[0] > -0.06);
    const flat = (a: Vec3, b: Vec3) => vNorm([b[0] - a[0], 0, b[2] - a[2]]);
    const turn = vDot(flat(right[0], right.at(-1)!), flat(left.at(-1)!, left[0]));
    expect((Math.acos(turn) * 180) / Math.PI).toBeCloseTo(120, -1);
  });

  it("slings first, then rigs the pulley, the same both ways and serialisable", () => {
    const join = CINCH_PULLEY_PHASES.find((p) => p.name === "open")!.start;
    const before = cinchPulleyPlacement(join - 1e-6).state, after = cinchPulleyPlacement(join).state;
    expect(before.pulley).toBeNull();
    before.sling.sling.forEach((p, i) => expect(vDist(p, after.sling.sling[i])).toBeLessThan(1e-3));
    CINCH_PULLEY_PHASES.slice(1).forEach((p, i) => expect(p.start).toBeCloseTo(CINCH_PULLEY_PHASES[i].end, 12));
    expect(CINCH_PULLEY_PHASES.at(-1)!.end).toBeCloseTo(1, 12);
    const forward = steps.map((p) => cinchPulleyPlacement(p));
    [...steps].reverse().forEach((p, i) => expect(cinchPulleyPlacement(p)).toEqual(forward[100 - i]));
    for (const f of forward) {
      expect(JSON.stringify(JSON.parse(JSON.stringify(f)))).toBe(JSON.stringify(f));
      for (const g of Object.values(f.grips)) expect(g.phase).toBe(f.phase);
    }
  });

  it("gives both hands work to do, on the sling", () => {
    for (const name of ["pass", "girth", "cinch"] as const) {
      const { start, end } = CINCH_PULLEY_PHASES.find((p) => p.name === name)!;
      const f = cinchPulleyPlacement(lerp(start, end, 0.3));
      expect(Object.keys(f.grips).sort()).toEqual(["left", "right"]);
      for (const g of Object.values(f.grips)) expect(Math.min(...f.state.sling.sling.map((p) => vDist(p, g.position)))).toBeLessThan(0.013);
    }
  });

  it("fits other boulders, and draws nothing on one it does not", () => {
    for (const [size, sling] of [[{ width: 0.15, depth: 0.12 }, 0.6], [{ width: 0.62, depth: 0.5 }, 2.4], [{ width: 0.5, depth: 0.4 }, 1.8]] as const) {
      const boulder = waistedBoulder({ ...RIDGE_BOULDER, ...size });
      expect(fitCinch(boulder)).toMatchObject({ fits: true, sling });
      const { sling: points } = cinchPlacement(1, { boulder }).state;
      expect(lengths([...points, points[0]]).at(-1)!).toBeCloseTo(sling * 2, 3);
      expect(vSub(cinchSeat(boulder)!, [0, 0, 0])[1]).toBeLessThan(-0.05);
    }
    expect(fitCinch(waistedBoulder({ ...RIDGE_BOULDER, width: 1.2, depth: 1 }))).toMatchObject({ fits: false, reason: "too-big" });
    const loose = tapering();
    expect(cinchSeat(loose)).toBeNull();
    expect(cinchPulleyPlacement(1, { boulder: loose }).state).toMatchObject({ pulley: null, sling: { sling: [] } });
  });

  it("leaves the bolt version as it was", () => {
    expect(pulleyPlacement(0.7, { seat: hangerSeat(0) })).toEqual(pulleyPlacement(0.7));
  });
});
