import { describe, expect, it } from "vitest";
import { CRACK_COUNT, FACE_PITCHES, FACE_V, type CrackFeature, type IceFeature, createFace, faceTerrainAt } from "./face";
import { CHUNK_COUNT, buildFaceChunk } from "./faceMesh";

const face = createFace();
const pitch = (n: number) => FACE_PITCHES[n - 1];
const mid = (n: number) => (pitch(n).from + pitch(n).to) / 2;

describe("close-up face", () => {
  it("is deterministic for a seed and differs between seeds", () => {
    const again = createFace();
    const other = createFace(1);
    let same = 0;
    for (let i = 0; i < 200; i++) {
      const [u, v] = [-3 + (i % 20) * 0.3, FACE_V.from + 1 + i * 0.17];
      expect(again.heightAt(u, v)).toBe(face.heightAt(u, v));
      expect(again.snowAt(u, v)).toBe(face.snowAt(u, v));
      if (other.heightAt(u, v) === face.heightAt(u, v)) same++;
    }
    expect(same).toBeLessThan(10);
    expect(again.featuresNear(0, 8, 1.5)).toEqual(face.featuresNear(0, 8, 1.5));
  });

  it("stays near the plane of the wall where it is climbed, in metres", () => {
    for (let v = FACE_V.from; v < FACE_V.to; v += 0.21) {
      for (let u = -3; u < 3; u += 0.23) {
        expect(Math.abs(face.heightAt(u, v)), `(${u}, ${v})`).toBeLessThan(1);
        const n = face.normalAt(u, v);
        expect(Math.hypot(...n)).toBeCloseTo(1, 6);
        expect(n[2]).toBeGreaterThan(0);
      }
    }
  });

  it("is rock for P1–P2, mixed for P3–P4 and ice for P5", () => {
    const share = (n: number, test: (u: number, v: number) => boolean) => {
      let hit = 0;
      let all = 0;
      for (let v = pitch(n).from; v < pitch(n).to; v += 0.1) for (let u = -2; u <= 2; u += 0.1) {
        all++;
        if (test(u, v)) hit++;
      }
      return hit / all;
    };
    const ice = (u: number, v: number) => face.iceThicknessAt(u, v) > 0.12;
    const snow = (u: number, v: number) => face.snowAt(u, v) > 0;
    for (const n of [1, 2]) {
      expect(share(n, ice)).toBe(0);
      expect(share(n, snow)).toBeLessThan(0.02);
    }
    for (const n of [3, 4]) {
      expect(share(n, snow)).toBeGreaterThan(0.07);
      expect(share(n, snow)).toBeLessThan(0.6);
      expect(share(n, ice)).toBeLessThan(0.3);
    }
    // Thin at the foot, where it starts out of mixed ground, and at the lip.
    expect(share(5, ice)).toBeGreaterThan(0.65);
    expect(share(5, (u, v) => face.iceThicknessAt(u, v) > 0)).toBeGreaterThan(0.9);
    FACE_PITCHES.forEach((p, i) => expect(faceTerrainAt(mid(i + 1))).toBe(p.terrain));
  });

  it("opens cracks to exactly their stated width and depth", () => {
    let checked = 0;
    for (let v = 0.2; v < 11; v += 0.35) {
      for (let k = 0; k < CRACK_COUNT; k++) {
        const c = face.crackAt(k, v);
        if (c.width < 0.02) continue;
        checked++;
        const depthAt = (u: number) => face.hullHeightAt(u, v) - face.heightAt(u, v);
        expect(depthAt(c.u)).toBeCloseTo(c.depth, 5);
        expect(depthAt(c.u + c.width * 0.49)).toBeGreaterThan(c.depth * 0.7);
        expect(depthAt(c.u + c.width * 0.51)).toBe(0);
        expect(depthAt(c.u - c.width * 0.51)).toBe(0);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe("features near a point", () => {
  const near = <K extends "crack" | "horn" | "ledge" | "bolt" | "ice">(n: number, kind: K) => face.featuresNear(0.3, mid(n), 2.6, [kind]);

  it("returns only the kinds asked for, within the radius, nearest first", () => {
    const all = face.featuresNear(0, 14, 1.5);
    expect(new Set(all.map((f) => f.kind)).size).toBeGreaterThan(2);
    const cracks = face.featuresNear(0, 8, 1, ["crack"]);
    expect(cracks.every((f) => f.kind === "crack")).toBe(true);
    const d = cracks.map((f) => Math.hypot(f.position[0], f.position[1] - 8));
    for (let i = 0; i < d.length; i++) {
      expect(d[i]).toBeLessThanOrEqual(1);
      if (i) expect(d[i]).toBeGreaterThanOrEqual(d[i - 1]);
    }
  });

  it("has what each pitch's protection needs", () => {
    // P1 nut: a finger-width crack that narrows downwards.
    const nuts = near(1, "crack") as CrackFeature[];
    expect(nuts.some((c) => c.width > 0.01 && c.width < 0.035 && c.taper < -0.005)).toBe(true);
    // P2 cam: hand width, near-parallel.
    const cams = near(2, "crack") as CrackFeature[];
    expect(cams.some((c) => c.width > 0.05 && c.width < 0.11 && Math.abs(c.taper) < 0.03)).toBe(true);
    // P3 slung horn, P4 bolt on blank rock, P5 ice deep enough for a screw.
    expect(near(3, "horn").length).toBeGreaterThan(0);
    const [bolt] = near(4, "bolt");
    expect(bolt).toBeDefined();
    expect(face.featuresNear(bolt.position[0], bolt.position[1], 0.15, ["crack"])).toHaveLength(0);
    const ice = near(5, "ice") as IceFeature[];
    expect(ice.filter((i) => i.thickness > 0.16).length).toBeGreaterThan(5);
  });

  it("describes cracks consistently: unit direction, on the surface", () => {
    for (const c of near(2, "crack") as CrackFeature[]) {
      expect(Math.hypot(...c.orientation)).toBeCloseTo(1, 6);
      expect(c.orientation[1]).toBeGreaterThan(0.5);
      expect(c.position[2]).toBeCloseTo(face.hullHeightAt(c.position[0], c.position[1]), 6);
    }
  });
});

describe("face chunks", () => {
  const detail = { step: 0.12, hatch: 0.12, grain: 0 };
  it("are deterministic, finite, and meet their neighbours", () => {
    const a = buildFaceChunk(face, 3, detail);
    expect(buildFaceChunk(createFace(), 3, detail)).toEqual(a);
    const b = buildFaceChunk(face, 4, detail);
    expect(a.surface.position.every(Number.isFinite)).toBe(true);
    expect(a.surface.normal.every(Number.isFinite)).toBe(true);
    // The top row of one chunk is the bottom row of the next.
    const top = -2 + 4 * 2.5;
    const row = (p: Float32Array) => {
      const out: string[] = [];
      for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 1] - top) < 1e-5) out.push(`${p[i].toFixed(4)},${p[i + 2].toFixed(4)}`);
      return out;
    };
    expect(row(a.surface.position).length).toBeGreaterThan(40);
    expect(row(b.surface.position)).toEqual(row(a.surface.position));
  });

  it("cover the whole wall with ink on every one", () => {
    expect(CHUNK_COUNT * 2.5).toBeGreaterThanOrEqual(FACE_V.to - FACE_V.from);
    for (let i = 0; i < CHUNK_COUNT; i++) {
      const c = buildFaceChunk(face, i, { step: 0.25, hatch: 0.2, grain: 0 });
      expect(c.strokes.index.length, `chunk ${i}`).toBeGreaterThan(100);
      expect(Math.max(...c.surface.index)).toBeLessThan(c.surface.position.length / 3);
    }
  }, 30_000);
});
