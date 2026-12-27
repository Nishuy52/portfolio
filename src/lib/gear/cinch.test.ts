import { describe, expect, it, vi } from "vitest";
import { hangerSeat } from "./bolt";
import { carabinerBar } from "./carabiner";
import { CINCH_MARGIN, RIDGE_BOULDER, RIDGE_PULLS, cinchHold, minimumBulge, waistedBoulder } from "./cinch";
import { CINCH_BOULDER, CINCH_PHASES, CINCH_PULLEY_PHASES, RIDGE_ROPE, cinchPlacement, cinchPulleyPlacement, fitCinch, type CinchOptions } from "./cinchPulley";
import { HORN_EXAMPLES, hornRock, hornSections, type Horn } from "./horn";
import { DEG, lerp, quatAxisAngle, quatRotate, vAdd, vDist, vDot, vNorm, vSub } from "./math";
import { PULLEY, camAngleOnRope, camResponse, camRim, pulleyPlacement } from "./progressCapture";
import { bearing, creepAngle, crestRope } from "./ridgeRope";
import { WEBBING, sewnOverlap } from "./sling";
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

/** The sling as seen facing its hitch. */
const facing = ({ sling, fit }: ReturnType<typeof cinchPlacement>["state"]) => {
  const back = quatAxisAngle([0, 1, 0], -(fit as { bearing: number }).bearing);
  return sling.map((p) => quatRotate(back, p));
};
const facingHitch = () => facing(cinchPlacement(1).state);
/** A rope or anything else in the pulley's frame, in the boulder's. */
const world = (f: ReturnType<typeof cinchPulleyPlacement>, local: readonly Vec3[]) => local.map((q) => vAdd(f.state.pulley!.pulley.position, quatRotate(f.state.pulley!.pulley.orientation, q)));

describe("the pulley on a cinched sling", () => {
  it("keeps the sling's length and stays out of the rock all the way", () => {
    const rock = hornRock(CINCH_BOULDER);
    for (const p of steps) {
      const { sling, fit } = cinchPlacement(p).state;
      expect(fit.fits).toBe(true);
      // To a millimetre in 2.4 m.
      expect(Math.abs(lengths([...sling, sling[0]]).at(-1)! - 2.4)).toBeLessThan(0.0015);
      for (const q of sling) expect(vDist(rock.push(q, 0.0012), q)).toBeLessThan(3e-4);
    }
  });

  it("goes over the top in two hands, limp until it is pulled tight", () => {
    const { end } = CINCH_PHASES.find((p) => p.name === "pass")!, n = 160;
    // By length, there and back: its points are not evenly spaced.
    const middleOf = (s: Vec3[]) => {
      const along = lengths(s);
      return s[along.findIndex((x) => x >= along[along.length - 1] / 4)];
    };
    let highest = -1, over = false;
    for (let i = 0; i <= n; i++) {
      const p = Math.min(i / n, 1 - 1e-6), { state, grips } = cinchPlacement(p);
      // Both hands on it from first to last.
      for (const h of ["left", "right"] as const) expect(Math.min(...state.sling.map((q) => vDist(q, grips[h]!.position))), `${h} at ${p}`).toBeLessThan(0.02);
      const middle = middleOf(state.sling);
      highest = Math.max(highest, middle[1]);
      over ||= middle[1] > CINCH_BOULDER.height - 0.01;
      // No end stands up: what is highest is in a hand, on the rock, or between the two.
      const top = state.sling.reduce((a, b) => (b[1] > a[1] ? b : a)), rock = hornRock(CINCH_BOULDER);
      const held = Object.values(grips).some((g) => vDist(g!.position, top) < 0.07), lies = vDist(rock.push(top, 0.012), top) > 1e-6 || Math.abs(top[1] - CINCH_BOULDER.height) < 0.012;
      if (p < end) expect(held || lies, `${top} at ${p}`).toBe(true);
    }
    expect(over).toBe(true);
    // Limp in front when it is all the way round: it hangs below the sling line, and is drawn up level.
    const front = (p: number) => Math.min(...facing(cinchPlacement(p).state).filter((q) => Math.abs(q[0]) > 0.05 && q[2] > 0).map((q) => q[1]));
    expect(front(end)).toBeLessThan(-0.05);
    expect(highest).toBeGreaterThan(0.4);
  });

  it("moves without a jump, and only ever tightens", () => {
    let last = cinchPlacement(0).state;
    for (const p of Array.from({ length: 400 }, (_, i) => (i + 1) / 400)) {
      const now = cinchPlacement(p).state;
      expect(now.sling.length).toBe(last.sling.length);
      now.sling.forEach((q, i) => expect(vDist(q, last.sling[i])).toBeLessThan(0.04));
      expect(now.slack).toBeLessThanOrEqual(last.slack);
      last = now;
    }
    expect(last.slack).toBe(0);
  });

  it("takes the tail through the eye, not past it", () => {
    // Where the tail crosses the plane of the eye, it is inside the eye's bend: under the flat of it, and out over the lower strand.
    const sling = facingHitch();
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

  it("keeps the locker's bar in the end of the tail, along the line of the pull", () => {
    for (const fall of [0, 1]) {
      const { sling, pulley } = cinchPulleyPlacement(1, { fall }).state;
      const c = pulley!.carabiner;
      const [bar, far] = (["wide", "narrow"] as const).map((e) => vAdd(c.position, quatRotate(c.orientation, carabinerBar("offset-d", e).centre)));
      const lie = vNorm(vSub(far, bar));
      const end = sling.sling.reduce((m, p) => (vDot(p, lie) > vDot(m, lie) ? p : m));
      expect(vDist(bar, end)).toBeGreaterThan(0.0045);
      expect(vDist(bar, end)).toBeLessThan(0.0095);
    }
  });

  it("pulls evenly on the hitch: 120 degrees between the strands round the rock", () => {
    const sling = facingHitch();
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
    before.sling.sling.forEach((p, i) => expect(vDist(p, after.sling.sling[i])).toBeLessThan(3e-3));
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
    }
    expect(fitCinch(waistedBoulder({ ...RIDGE_BOULDER, width: 1.2, depth: 1 }))).toMatchObject({ fits: false, reason: "too-big" });
    const loose = tapering();
    expect(cinchPulleyPlacement(1, { boulder: loose }).state).toMatchObject({ pulley: null, sling: { sling: [] } });
  });

  it("leaves the bolt version as it was", () => {
    expect(pulleyPlacement(0.7, { seat: hangerSeat(0) })).toEqual(pulleyPlacement(0.7));
  });
});

describe("in line with the ridge", () => {
  const big = waistedBoulder({ ...RIDGE_BOULDER, width: 0.62, depth: 0.46, bulge: 0.11, above: 0.3, height: 0.8 });
  const cases: [string, CinchOptions][] = [
    ["the usual one", {}],
    ["rope on the other side", { line: crestRope({ beside: 0.7 }) }],
    ["a big boulder beside a steeper crest", { boulder: big, line: crestRope({ beside: -0.98, slope: 28 * DEG }) }],
    ["a crest that runs askew", { line: crestRope({ direction: [0.5, -0.8], slope: 5 * DEG }) }],
  ];

  for (const [name, opts] of cases)
    describe(name, () => {
      const line = opts.line ?? RIDGE_ROPE, rock = hornRock(opts.boulder ?? CINCH_BOULDER);
      const on = vNorm(vSub(line.to, line.from));

      it("brings the rope from the second and sends it on to the leader, both along the crest", () => {
        const f = cinchPulleyPlacement(1, opts);
        const rope = world(f, f.state.pulley!.rope);
        expect(vDist(rope[0], line.from)).toBeLessThan(1e-6);
        expect(vDist(rope.at(-1)!, line.to)).toBeLessThan(1e-6);
        // Never doubling back, and nowhere far off the crest's line.
        for (let i = 1; i < rope.length; i++) expect(vDot(vNorm(vSub(rope[i], rope[i - 1])), on)).toBeGreaterThan(Math.cos(20 * DEG));
      });

      it("sits still on the rock while the leader climbs on", () => {
        const { aslant, bearing: at, sling } = cinchPulleyPlacement(1, opts).state;
        expect(at).toBe((sling.fit as { bearing: number }).bearing);
        expect(aslant!).toBeLessThan(creepAngle() - 5 * DEG);
      });

      it("slips round towards a falling second only until the sling bites, and points at them", () => {
        const run = cinchPulleyPlacement(1, opts), f = cinchPulleyPlacement(1, { ...opts, fall: 1 });
        expect(f.state.aslant!).toBeLessThan(creepAngle() + 0.5 * DEG);
        const round = (b: number) => Math.abs(Math.atan2(Math.sin(b - bearing(line.from)), Math.cos(b - bearing(line.from))));
        expect(round(f.state.bearing)).toBeLessThanOrEqual(round(run.state.bearing));
        expect(Math.abs(f.state.bearing - run.state.bearing)).toBeLessThan(65 * DEG);
        const { carabiner, pulley } = f.state.pulley!;
        expect(vDot(vNorm(vSub(pulley.position, carabiner.position)), vNorm(vSub(line.from, carabiner.position)))).toBeGreaterThan(Math.cos(25 * DEG));
      });

      it("keeps the rope, the pulley and the locker clear of the rock throughout", () => {
        const frames = [...steps.filter((p) => p > 0.37).map((p) => cinchPulleyPlacement(p, opts)), ...[0.2, 0.4, 0.6, 1].map((fall) => cinchPulleyPlacement(1, { ...opts, fall }))];
        for (const f of frames) {
          const { carabiner, rope } = f.state.pulley!;
          for (const p of world(f, [...rope, [-0.038, 0.036, 0], [0.03, 0.036, 0], [0, -0.022, 0]])) expect(vDist(rock.push(p, 0.0048), p)).toBeLessThan(1e-4);
          for (const q of [[-0.024, 0, 0], [0.026, 0, 0], [0, 0.046, 0]] as Vec3[]) {
            const p = vAdd(carabiner.position, quatRotate(carabiner.orientation, q));
            expect(vDist(rock.push(p, 0.004), p)).toBeLessThan(1e-9);
          }
        }
      });

      it("holds the sling by its shape against pulls along this crest", () => {
        const { fit } = cinchPulleyPlacement(1, opts).state.sling;
        expect(fit.hold.holds).toBe(true);
        expect(Math.min(fit.hold.leader, fit.hold.second, fit.hold.margin)).toBeGreaterThan(0.3);
      });
    });

  it("grips when the second falls, and runs for the leader", () => {
    for (const fall of [0, 1]) {
      const { rope, cam } = cinchPulleyPlacement(1, { fall }).state.pulley!;
      // The rope lies on the sheave right under the cam, and the cam's teeth reach it.
      const under = rope.filter((p) => Math.abs(p[0] - PULLEY.camPivot[0]) < 0.0012 && Math.abs(p[1]) < 0.03);
      expect(under.length).toBeGreaterThan(0);
      const top = PULLEY.camPivot[1] - camRim(-90 * DEG - cam);
      for (const p of under) expect(Math.abs(p[1] + 0.00475 - top)).toBeLessThan(0.0015);
      // The second's strand is the one on the side the cam bites for.
      expect(rope[0][0]).toBeLessThan(0);
      expect(rope.at(-1)![0]).toBeGreaterThan(rope[0][0]);
    }
    expect(camResponse("load")).toBe("grips");
    expect(camResponse("free")).toBe("runs");
    expect(cinchPulleyPlacement(1).state.pulley!.run).toBeCloseTo(0.6, 9);
    // It bites deeper under the second's weight.
    expect(cinchPulleyPlacement(1, { fall: 1 }).state.pulley!.cam).toBeCloseTo(camAngleOnRope(0.0095, 2 * PULLEY.bite), 9);
  });

  it("swings with the load without a jump", () => {
    let last = cinchPulleyPlacement(1).state;
    for (let i = 1; i <= 40; i++) {
      const now = cinchPulleyPlacement(1, { fall: i / 40 }).state;
      expect(vDist(now.pulley!.pulley.position, last.pulley!.pulley.position)).toBeLessThan(0.05);
      last = now;
    }
    for (let i = 0, prev = cinchPulleyPlacement(0.38).state; i <= 300; i++) {
      const now = cinchPulleyPlacement(lerp(0.38, 1, i / 300)).state;
      if (prev.pulley && now.pulley) expect(vDist(now.pulley.pulley.position, prev.pulley.pulley.position)).toBeLessThan(0.04);
      prev = now;
    }
  });
});

describe("the sewn overlap", () => {
  it("lies flat round the back, clear of the hitch, the locker and every bend", () => {
    for (const opts of [{}, { line: crestRope({ beside: 0.7 }) }]) {
      const f = cinchPulleyPlacement(1, opts);
      const { sling, slingAcross, sewn, fit } = f.state.sling;
      const { ply, rows } = sewnOverlap(sling, slingAcross, sewn);
      expect(rows).toHaveLength(6);
      // Straight, so on one facet.
      const d = vNorm(vSub(ply.at(-1)!, ply[0]));
      for (let i = 1; i < ply.length; i++) expect(vDot(vNorm(vSub(ply[i], ply[i - 1])), d)).toBeGreaterThan(0.999);
      const out = (fit as { bearing: number }).bearing;
      const middle = ply[10];
      expect(Math.cos(bearing(middle) - out)).toBeLessThan(-0.5);
      expect(Math.min(...rows.flat().map((p) => vDist(p, f.state.pulley!.carabiner.position)))).toBeGreaterThan(0.25);
      // On the outside of the sling, not between it and the rock.
      const rock = hornRock(CINCH_BOULDER);
      for (const p of rows.flat()) expect(rock.push(p, 0.0024 + 2 * WEBBING.dyneema.b)).toBe(p);
    }
  });

  it("stays at one place on the sling as it goes round", () => {
    const at = new Set(steps.map((p) => cinchPulleyPlacement(p).state.sling.sewn));
    expect(at.size).toBe(1);
  });
});
