import { describe, expect, it, vi } from "vitest";
import { HEX_CORD, HEX_PHASES, HEX_SIZES, hexCrack, hexFit, hexPlacement, hexShape } from "./hex";
import { DEG, quatRotate, vAdd, vDist } from "./math";
import { TRICAM_PHASES, TRICAM_SIZES, TRICAM_TAPE, tricamAngle, tricamContacts, tricamDims, tricamFit, tricamOutline, tricamPlacement } from "./tricam";
import type { Vec3 } from "./types";

// Whole timelines are swept, which is slow when everything runs at once.
vi.setConfig({ testTimeout: 30_000 });

const mm = 1000;
const steps = Array.from({ length: 101 }, (_, i) => i / 100);
const contiguous = (table: readonly { start: number; end: number }[]) => {
  expect(table[0].start).toBe(0);
  expect(table[table.length - 1].end).toBeCloseTo(1, 12);
  table.slice(1).forEach((p, i) => expect(p.start).toBeCloseTo(table[i].end, 12));
};

describe("tricam", () => {
  const widths = (s: (typeof TRICAM_SIZES)[number]) => [0, 0.25, 0.5, 0.75, 1].map((t) => s.minWidth + t * (s.maxWidth - s.minWidth));

  it("spans the crack exactly: tip on one wall, rails on the other", () => {
    for (const s of TRICAM_SIZES)
      for (const w of widths(s)) {
        const f = tricamPlacement(s, 1, { crackWidth: w }).state;
        const placed = tricamOutline(s).map(([x, y]) => vAdd(f.position, quatRotate(f.orientation, [x, y, 0])));
        expect(Math.max(...placed.map((p) => p[0])) * mm).toBeCloseTo((w / 2) * mm, 1);
        expect(Math.min(...placed.map((p) => p[0]))).toBeGreaterThan(-w / 2 - 1.5e-4);
        const c = tricamContacts(f);
        expect(c.tip[0]).toBeCloseTo(-w / 2, 9);
        expect(c.rail[0]).toBeCloseTo(w / 2, 9);
        // The touching point is on the outline, not only level with it.
        expect(Math.min(...placed.map((p) => vDist(p, c.rail))) * mm).toBeLessThan(1);
      }
  });

  it("meets the wall at the same angle whatever the width", () => {
    for (const s of TRICAM_SIZES) for (const w of widths(s)) expect(Math.atan2(...([...tricamFit(s, w).touch].reverse() as [number, number]))).toBeCloseTo(tricamAngle(s), 9);
  });

  it("cams at a workable angle", () => {
    for (const s of TRICAM_SIZES) expect(tricamAngle(s) / DEG).toBeLessThan(32);
  });

  it("turns further as the crack widens, and pulling the tape makes it wider", () => {
    for (const s of TRICAM_SIZES) {
      const turns = widths(s).map((w) => tricamFit(s, w).rotation);
      turns.slice(1).forEach((r, i) => expect(r).toBeLessThan(turns[i]));
      // Down on the rail side is a clockwise pull about the tip, the way the turns go.
      const f = tricamPlacement(s, 1, { crackWidth: (s.minWidth + s.maxWidth) / 2 }).state;
      const x = f.tape.strap[24][0] - f.position[0];
      expect(-x).toBeLessThan(0);
      const { r0, radius } = tricamDims(s);
      expect(radius(0.5)).toBeGreaterThan(r0);
    }
  });

  it("says when it does not fit", () => {
    for (const s of TRICAM_SIZES) {
      expect(tricamFit(s, s.minWidth * 0.97)).toMatchObject({ contact: false, reason: "too-narrow" });
      expect(tricamFit(s, s.maxWidth * 1.03)).toMatchObject({ contact: false, reason: "too-wide" });
      expect(tricamPlacement(s, 0.95, { crackWidth: s.maxWidth * 1.03 }).grips).toEqual({});
    }
  });

  it("stays between the walls all the way in, and the tape clear of rock and metal", () => {
    for (const s of TRICAM_SIZES)
      for (const w of widths(s))
        for (const p of steps) {
          const f = tricamPlacement(s, p, { crackWidth: w });
          const xs = tricamOutline(s).map(([x, y]) => vAdd(f.state.position, quatRotate(f.state.orientation, [x, y, 0]))[0]);
          if (f.state.position[2] < tricamDims(s).width) {
            expect(Math.max(...xs) * mm, `${s.id} ${w} ${p}`).toBeLessThan((w / 2) * mm + 0.15);
            expect(Math.min(...xs) * mm).toBeGreaterThan((-w / 2) * mm - 0.15);
          }
          for (const q of f.state.tape.strap) if (q[2] < 0) expect((q[0] + TRICAM_TAPE.b) * mm).toBeLessThan((w / 2) * mm + 0.15);
          for (const q of f.state.tape.eye) if (Math.abs(q[0]) > w / 2 - 0.002) expect(q[2]).toBeGreaterThan(0.004);
        }
  });

  it("fits its tape between the rails", () => {
    for (const s of TRICAM_SIZES) {
      const d = tricamDims(s);
      expect(d.tape).toBeLessThan(d.width / 2 - d.rail);
      expect(d.tape * 2 * mm).toBeGreaterThan(8);
    }
  });

  it("moves smoothly and the same both ways", () => {
    contiguous(TRICAM_PHASES);
    const s = TRICAM_SIZES[2];
    const at = (p: number) => tricamPlacement(s, p, { crackWidth: 0.032 }).state;
    const forward = steps.map(at);
    forward.slice(1).forEach((f, i) => expect(vDist(f.tape.clip, forward[i].tape.clip)).toBeLessThan(0.02));
    [...steps].reverse().forEach((p, i) => expect(at(p)).toEqual(forward[100 - i]));
  });
});

describe("hex", () => {
  const cases = HEX_SIZES.flatMap((s) => (["narrow", "wide"] as const).flatMap((side) => [0, 0.5, 1].map((t) => ({ s, side, w: s[side][0] + t * (s[side][1] - s[side][0]) }))));
  const placed = (s: (typeof HEX_SIZES)[number], w: number, p: number) => {
    const f = hexPlacement(s, p, { crackWidth: w }).state;
    return { f, corners: hexShape(s).corners.map(([x, y]): Vec3 => vAdd(f.position, quatRotate(f.orientation, [x, y, 0]))) };
  };

  it("picks the pair of faces that fits, and lies flat on both walls", () => {
    for (const { s, side, w } of cases) {
      const fit = hexFit(s, w);
      expect(fit).toMatchObject({ contact: true, side });
      const { corners } = placed(s, w, 1);
      const gaps = corners.map((c) => (hexCrack(fit, w, c[1]) - Math.abs(c[0])) * mm);
      for (const g of gaps) expect(g, `${s.id} ${side}`).toBeGreaterThan(-0.05);
      // Two corners on each wall: a face, not an edge.
      for (const wall of [1, -1]) expect(corners.filter((c, i) => Math.sign(c[0]) === wall && gaps[i] < 0.05)).toHaveLength(2);
    }
  });

  it("each size is wider one way round than the other, and sizes overlap", () => {
    for (const s of HEX_SIZES) expect(s.wide[0]).toBeGreaterThan(s.narrow[1]);
    HEX_SIZES.slice(0, -1).forEach((s, i) => expect(s.wide[1]).toBeLessThanOrEqual(HEX_SIZES[i + 1].narrow[1] + 0.0011));
  });

  it("says when it does not fit", () => {
    const s = HEX_SIZES[3];
    expect(hexFit(s, 0.03)).toMatchObject({ contact: false, reason: "too-narrow" });
    expect(hexFit(s, 0.06)).toMatchObject({ contact: false, reason: "too-wide" });
    expect(hexFit(s, (s.narrow[1] + s.wide[0]) / 2)).toMatchObject({ contact: false, reason: "between" });
  });

  it("goes in above the constriction without touching, and wedges only at the end", () => {
    for (const { s, w } of cases)
      for (const p of steps) {
        const { f, corners } = placed(s, w, p);
        if (f.position[2] > s.length) continue;
        for (const c of corners) expect((hexCrack(f.fit, w, c[1]) - Math.abs(c[0])) * mm, `${s.id} ${w} ${p}`).toBeGreaterThan(-0.05);
      }
  });

  it("keeps the sling out of the rock and out of the metal", () => {
    for (const { s, w } of cases) {
      const { f } = placed(s, w, 1);
      for (const q of f.sling) if (q[2] < 0) expect((hexCrack(f.fit, w, q[1]) - Math.abs(q[0]) - HEX_CORD) * mm, `${s.id} ${w}`).toBeGreaterThan(-0.3);
      // Across the inside it stays off the faces that bear.
      const { faces } = hexShape(s);
      const inv = [-f.orientation[0], -f.orientation[1], -f.orientation[2], f.orientation[3]] as const;
      for (const q of f.sling) {
        const [x, y] = quatRotate(inv, [q[0] - f.position[0], q[1] - f.position[1], 0]);
        if (faces.some((g) => x * Math.cos(g.angle) + y * Math.sin(g.angle) > g.out)) continue;
        for (const k of [0, 1, 3, 4]) expect((faces[k].out - 0.0032 - HEX_CORD - (x * Math.cos(faces[k].angle) + y * Math.sin(faces[k].angle))) * mm, `${s.id} face ${k}`).toBeGreaterThan(-0.05);
      }
    }
  });

  it("closes no more steeply than a chock can hold", () => {
    for (const s of HEX_SIZES) for (const t of Object.values(hexShape(s).taper)) expect(t).toBeLessThan(10 * DEG);
  });

  it("moves smoothly and the same both ways", () => {
    contiguous(HEX_PHASES);
    const at = (p: number) => hexPlacement(HEX_SIZES[3], p, { crackWidth: 0.0475 }).state;
    const forward = steps.map(at);
    forward.slice(1).forEach((f, i) => expect(vDist(f.clip, forward[i].clip)).toBeLessThan(0.02));
    [...steps].reverse().forEach((p, i) => expect(at(p)).toEqual(forward[100 - i]));
  });
});
