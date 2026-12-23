import { describe, expect, it, vi } from "vitest";
import { CAM_ANGLE, CAM_SIZES, camDims, camHalfExtent, camLobeAngleForWidth, camPose, camWidthAtLobeAngle, lobeProfile } from "./cam";
import { carabinerPoints, carabinerSeat, gateOpenForStrand } from "./carabiner";
import { CHOCKSTONE, CHOCKSTONE_PHASES, chockstonePlacement, chockstoneRock, fitChockstone } from "./chockstone";
import { gapToCarabiner, gapToSelf } from "./clearance";
import { ALPINE_SPANS, ROPE_RADIUS, alpineDraw, sportDraw, type DrawLayout } from "./draw";
import { crossings, figureEight, pathLength } from "./figureEight";
import { ICE_SCREW, ICE_SCREW_SIZES, iceScrewDrive, iceScrewRotationForDepth } from "./iceScrew";
import { DEG, quatRotate, vDist } from "./math";
import { NUT_SIZES, nutSeatOffset, nutWidthAt } from "./nut";
import {
  CAM_PHASES, CLIP_PHASES, EXTEND_PHASES, ICE_SCREW_PHASES, NUT_BITE, NUT_PHASES,
  alpineExtension, camPlacement, iceScrewPlacement, nutPlacement, ropeClip,
} from "./placements";
import { ALPINE_SLING, CORDELETTE_RADIUS, WEBBING } from "./sling";
import { polylineLength } from "./tube";
import type { Grips, Vec3 } from "./types";

// Whole timelines are swept, which is slow when everything runs at once.
vi.setConfig({ testTimeout: 30_000 });

const mm = 1000;
/** Within 0.1 % of its length. */
const STRETCH = 1.2;
const steps = Array.from({ length: 201 }, (_, i) => i / 200);
const across = (s: { minWidth: number; maxWidth: number }) => [0, 0.25, 0.5, 0.75, 1].map((t) => s.minWidth + t * (s.maxWidth - s.minWidth));

describe("cam", () => {
  it("meets both walls at one constant angle over its whole range", () => {
    for (const s of CAM_SIZES)
      for (const w of across(s)) {
        const fit = camLobeAngleForWidth(s, w);
        expect(fit.contact).toBe(true);
        expect(fit.contacts[0][0]).toBeCloseTo(w / 2, 9);
        expect(fit.contacts[1][0]).toBeCloseTo(-w / 2, 9);
        // Axle to contact against the wall's normal, measured from the points.
        const axle = -camDims(s).axleSpacing / 2;
        expect(Math.atan2(-fit.contacts[0][1], fit.contacts[0][0] - axle)).toBeCloseTo(CAM_ANGLE, 9);
      }
  });

  it("puts the turned lobe's edge, not only the formula, on the wall", () => {
    for (const s of CAM_SIZES)
      for (const w of across(s)) {
        const { lobeAngle } = camLobeAngleForWidth(s, w);
        const lobe = camPose(s, lobeAngle).lobes[0];
        const c = Math.cos(lobe.rotation), n = Math.sin(lobe.rotation);
        const reach = Math.max(...lobeProfile(camDims(s), 400).map(([x, y]) => x * c - y * n + lobe.position[0]));
        expect(reach * mm).toBeCloseTo((w / 2) * mm, 1);
      }
  });

  it("turns less as the crack widens, and the width comes back from the angle", () => {
    for (const s of CAM_SIZES) {
      const angles = across(s).map((w) => camLobeAngleForWidth(s, w).lobeAngle);
      angles.slice(1).forEach((a, i) => expect(a).toBeLessThan(angles[i]));
      across(s).forEach((w, i) => expect(camWidthAtLobeAngle(s, angles[i])).toBeCloseTo(w, 9));
    }
  });

  it("flags over-camming, tipping out and not fitting", () => {
    for (const s of CAM_SIZES) {
      const at = (t: number) => camLobeAngleForWidth(s, s.minWidth + t * (s.maxWidth - s.minWidth));
      expect(at(0.3)).toMatchObject({ contact: true, ideal: true, overCammed: false, tippedOut: false });
      expect(at(0.02)).toMatchObject({ contact: true, overCammed: true, ideal: false });
      expect(at(0.9)).toMatchObject({ contact: true, tippedOut: true, ideal: false });
      expect(at(1.1)).toMatchObject({ contact: false, tippedOut: true });
      expect(at(-0.1)).toMatchObject({ contact: false, fits: false });
    }
  });

  it("goes in narrower than the crack, then opens on to the walls", () => {
    for (const s of CAM_SIZES)
      for (const t of [0.15, 0.35, 0.6]) {
        const w = s.minWidth + t * (s.maxWidth - s.minWidth);
        for (const p of steps.filter((_, i) => i % 4 === 0)) {
          const { state } = camPlacement(s, p, { crackWidth: w });
          if (state.position[2] < camDims(s).headWidth / 2) expect((camHalfExtent(s, state.lobeAngle) - w / 2) * mm, `${s.id} ${t} ${p}`).toBeLessThan(0.05);
        }
        expect(camPlacement(s, 1, { crackWidth: w }).state.contact).toBe(true);
      }
  });
});

describe("nut", () => {
  it("seats where it is as wide as the crack", () => {
    for (const s of NUT_SIZES)
      for (const w of across(s)) {
        expect(nutWidthAt(s, -nutSeatOffset(s, w))).toBeCloseTo(w, 9);
        const end = nutPlacement(s, 1, { crackWidth: w }).state;
        expect(end.seated).toBe(true);
        expect(end.position[1]).toBeCloseTo(nutSeatOffset(s, w), 9);
      }
  });

  it("only ever moves down once it is in, and beds by a set amount", () => {
    const s = NUT_SIZES[3];
    const from = NUT_PHASES.find((p) => p.name === "slide")!.start;
    const ys = steps.filter((p) => p >= from).map((p) => nutPlacement(s, p).state.position[1]);
    ys.slice(1).forEach((y, i) => expect(y).toBeLessThanOrEqual(ys[i] + 1e-12));
    const set = NUT_PHASES.find((p) => p.name === "set")!;
    expect(nutPlacement(s, set.start).state.position[1] - nutPlacement(s, 1).state.position[1]).toBeCloseTo(NUT_BITE, 9);
  });
});

describe("ice screw", () => {
  it("goes in by one pitch a turn, clockwise, and stops loop down", () => {
    for (const s of ICE_SCREW_SIZES) {
      for (const p of [0, 0.2, 0.5, 0.9]) {
        const a = iceScrewDrive(s, p), b = iceScrewDrive(s, p + 0.05);
        expect((a.rotation - b.rotation) / (2 * Math.PI)).toBeCloseTo((b.depth - a.depth) / ICE_SCREW.pitch, 9);
        expect(b.rotation).toBeLessThan(a.rotation);
        expect(a.turns * ICE_SCREW.pitch).toBeCloseTo(a.depth, 12);
      }
      expect(iceScrewRotationForDepth(s, s.length)).toBe(0);
    }
  });

  it("keeps depth and turn coupled through the placement, and is only pushed by turning", () => {
    for (const s of ICE_SCREW_SIZES)
      for (const p of steps) {
        const { state } = iceScrewPlacement(s, p);
        expect(state.drive.rotation).toBeCloseTo(iceScrewRotationForDepth(s, state.drive.depth), 9);
        if (p > ICE_SCREW_PHASES[0].end) expect(state.position[2]).toBeCloseTo(s.length - state.drive.depth, 9);
      }
  });

  it("ends fully in, hanger on the ice and crank folded", () => {
    const s = ICE_SCREW_SIZES[1];
    const { state } = iceScrewPlacement(s, 1);
    expect(state.drive.depth).toBeCloseTo(s.length, 9);
    expect(state.crankOpen).toBe(0);
    expect(quatRotate(state.orientation, [0, -1, 0])[1]).toBeCloseTo(-1, 9);
  });

  it("drives with the crank open and never opens it with the hanger on the ice", () => {
    const drive = ICE_SCREW_PHASES.find((p) => p.name === "drive")!;
    for (const p of steps) if (p >= drive.start && p <= drive.end) expect(iceScrewPlacement(ICE_SCREW_SIZES[2], p).state.crankOpen).toBeCloseTo(1, 9);
  });
});

describe("rope clip", () => {
  it("opens the gate only by what the rope pushes, and shuts it behind", () => {
    let widest = 0;
    for (const p of steps) {
      const { state, phase } = ropeClip(p);
      widest = Math.max(widest, state.gateOpen);
      if (phase !== "snap") expect(state.gateOpen).toBeCloseTo(state.clipped ? 0 : gateOpenForStrand("offset-d", state.strand, ROPE_RADIUS), 9);
    }
    expect(widest).toBeGreaterThan(0.3);
    expect(ropeClip(1).state).toMatchObject({ gateOpen: 0, clipped: true });
    expect(vDist(ropeClip(1).state.strand, carabinerSeat("offset-d", "wide", ROPE_RADIUS))).toBeLessThan(1e-9);
  });
});

describe("draws", () => {
  const X: Vec3 = [1, 0, 0];
  const metal = (d: DrawLayout, strip: { a: number; b: number }) => Math.min(gapToCarabiner(d.sling, strip, X, "offset-d", d.top), gapToCarabiner(d.sling, strip, X, "offset-d", d.bottom)) * mm;

  it("sport: the dogbone clears both carabiners", () => {
    expect(metal(sportDraw(), WEBBING.dogbone)).toBeGreaterThan(0);
  });

  it("alpine: the sling clears the metal and itself at every length, and does not stretch", () => {
    for (let e = 0; e <= 1.0001; e += 0.05) {
      const d = alpineDraw(e);
      expect(metal(d, WEBBING.alpine), `extend ${e}`).toBeGreaterThan(0);
      expect(gapToSelf(d.sling, WEBBING.alpine) * mm, `extend ${e}`).toBeGreaterThan(-0.5);
      expect(Math.abs(polylineLength(d.sling, true) - 2 * ALPINE_SLING) * mm).toBeLessThan(STRETCH);
    }
  });

  it("alpine: is about three times as long let out", () => {
    expect(ALPINE_SPANS.extended / ALPINE_SPANS.tripled).toBeGreaterThan(2.8);
    expect(alpineDraw(1).bottom.position[1]).toBeLessThan(alpineDraw(0).bottom.position[1]);
  });

  it("extending: keeps its length, and only brushes the lower carabiner on the way out", () => {
    let worst = 9;
    for (const p of steps) {
      const { draw, gateOpen } = alpineExtension(p).state;
      expect(Math.abs(polylineLength(draw.sling, true) - 2 * ALPINE_SLING) * mm).toBeLessThan(STRETCH);
      worst = Math.min(worst, gapToCarabiner(draw.sling, WEBBING.alpine, X, "offset-d", draw.bottom, gateOpen) * mm);
    }
    expect(worst).toBeGreaterThan(-2.5);
  });
});

describe("figure-eight on a bight", () => {
  const knot = figureEight(CORDELETTE_RADIUS, carabinerPoints("hms").rodRadius);

  it("is a figure-eight: over and under by turns, at each of its crossings twice", () => {
    const c = crossings(knot.middle);
    expect(c.length).toBeGreaterThanOrEqual(8);
    expect(c.length % 2).toBe(0);
    c.slice(1).forEach((o, i) => expect(o).toBe(-c[i]));
  });

  it("has four strands that end together in two loops round the bar", () => {
    const ends = knot.strands.map((s) => s[s.length - 1]);
    expect(vDist(ends[0], ends[1])).toBeLessThan(0.001);
    expect(vDist(ends[2], ends[3])).toBeLessThan(0.001);
    for (const s of knot.strands) expect(pathLength(s)).toBeGreaterThan(0.15);
  });
});

describe("chockstone", () => {
  it("fits the stone, stays off the rock and ends weighted", () => {
    const fit = fitChockstone();
    expect(fit.fits).toBe(true);
    if (fit.fits) expect(fit.angle).toBeLessThanOrEqual(60 * DEG);
    const { state } = chockstonePlacement(1);
    expect(state.masterPoint).not.toBeNull();
    const rock = chockstoneRock(CHOCKSTONE);
    for (const s of state.strands) for (const q of s) expect(vDist(q, rock.push(q, CORDELETTE_RADIUS)) * mm).toBeLessThan(0.5);
  });

  it("says why when it cannot", () => {
    expect(fitChockstone({ ...CHOCKSTONE, gap: 0.005 })).toEqual({ fits: false, reason: "no-gap" });
    expect(fitChockstone({ width: 2, depth: 2, height: 2, gap: 0.1 })).toEqual({ fits: false, reason: "too-big" });
  });
});

describe("every timeline", () => {
  type Frame = { phase: string; state: object; grips: Grips };
  const cam = CAM_SIZES[4], nut = NUT_SIZES[3], screw = ICE_SCREW_SIZES[1];
  const all: [string, readonly { name: string; start: number; end: number }[], (p: number) => Frame, (f: Frame) => Vec3, number][] = [
    ["nut", NUT_PHASES, (p) => nutPlacement(nut, p), (f) => (f.state as { position: Vec3 }).position, 0.02],
    ["cam", CAM_PHASES, (p) => camPlacement(cam, p, { crackWidth: 0.038 }), (f) => (f.state as { position: Vec3 }).position, 0.02],
    ["ice screw", ICE_SCREW_PHASES, (p) => iceScrewPlacement(screw, p), (f) => (f.state as { position: Vec3 }).position, 0.02],
    ["extension", EXTEND_PHASES, (p) => alpineExtension(p), (f) => (f.state as { draw: DrawLayout }).draw.bottom.position, 0.02],
    ["clip", CLIP_PHASES, (p) => ropeClip(p), (f) => (f.state as { strand: Vec3 }).strand, 0.03],
    ["chockstone", CHOCKSTONE_PHASES, (p) => chockstonePlacement(p), (f) => (f.state as { strands: Vec3[][] }).strands[0][40], 0.35],
  ];

  it.each(all)("%s: phases join, motion is continuous, the same both ways, hands well formed", (_, table, at, point, most) => {
    expect(table[0].start).toBe(0);
    expect(table[table.length - 1].end).toBeCloseTo(1, 12);
    table.slice(1).forEach((p, i) => expect(p.start).toBeCloseTo(table[i].end, 12));
    const forward = steps.map(at);
    forward.slice(1).forEach((f, i) => expect(vDist(point(f), point(forward[i]))).toBeLessThan(most));
    for (const f of forward)
      for (const g of Object.values(f.grips)) {
        expect(Math.hypot(...g.orientation)).toBeCloseTo(1, 9);
        expect(g.phase).toBe(f.phase);
      }
    [...steps].reverse().forEach((p, i) => expect(at(p)).toEqual(forward[200 - i]));
    // Outside 0..1 it holds its ends.
    expect(at(-1).state).toEqual(at(0).state);
    expect(at(2).state).toEqual(at(1).state);
  });
});
