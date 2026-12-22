import { describe, expect, it } from "vitest";
import { analyseAnchor, breakPiece, type AnchorAnalysis } from "./analysis";
import { mechanismOf, solveLoaded, type LoadedState } from "./mechanics";
import { camFitsWidth, holdsDirection, makeBolt, makeCam, makeHornSling, makeIceScrew, makeNut, makeVThread } from "./pieces";
import { tieRig, type RigRequest } from "./rigging";
import type { Anchor, CheckId, MasterPoint, Piece, Rating, SoftGood } from "./types";
import { add, distance, dot, length, scale, vec, type Vec3 } from "./vec";

const DOWN = vec(0, -1, 0);
const LOCKER: MasterPoint = { carabiners: [{ locking: true }], gatesOpposed: false };
const CORD: SoftGood = { kind: "cordelette", lengthM: 7 };
const SLING_240: SoftGood = { kind: "sling", lengthM: 2.4 };

const bolt = (id: string, x: number, y = 2, condition: Rating = "good", featureId = id) =>
  makeBolt({ id, featureId, position: vec(x, y, 0), boltKind: "expansion", condition });
const nut = (id: string, x: number, y = 2, setDirection: "down" | "up" = "down", crackQuality: Rating = "good") =>
  makeNut({ id, featureId: `crack-${id}`, position: vec(x, y, 0), nut: { id: "n", label: "nut", minMm: 10, maxMm: 14 }, widthMm: 12, setDirection, crackQuality, crackDepthMm: 60 })!;
const screw = (id: string, x: number, y = 2) => makeIceScrew({ id, featureId: "ice", position: vec(x, y, 0), lengthCm: 17, iceThicknessCm: 30, iceQuality: "good" });
const thread = (id: string, x: number, y = 2) => makeVThread({ id, featureId: "ice", position: vec(x, y, 0), iceThicknessCm: 30, iceQuality: "good" });
const horn = (id: string, x: number, y = 2) => makeHornSling({ id, featureId: id, position: vec(x, y, 0), hornQuality: "good", slingM: 0.6 });

function tie(kind: RigRequest["kind"], pieces: Piece[], extra: Partial<RigRequest> = {}): Anchor {
  const a = tieRig({ kind, pieces, material: kind === "cordelette" || kind === "horn-bolt" ? CORD : SLING_240, masterPoint: LOCKER, targetAngleDeg: 40, ...extra });
  if (!a) throw new Error("could not tie");
  return a;
}
const twoBolts = (kind: RigRequest["kind"] = "quad", extra: Partial<RigRequest> = {}) => tie(kind, [bolt("a", -0.15), bolt("b", 0.15)], extra);
const threeNuts = (extra: Partial<RigRequest> = {}) => tie("cordelette", [nut("a", -0.2), nut("b", 0, 2.2), nut("c", 0.2)], extra);

const severityOf = (r: AnchorAnalysis, check: CheckId) => r.findings.filter((f) => f.check === check).map((f) => f.severity);
const failing = (r: AnchorAnalysis) => [...new Set(r.findings.filter((f) => f.severity === "fail").map((f) => f.check))].sort();

/** Tensions must balance the load at the master point. */
function vectorSum(s: LoadedState): Vec3 {
  return s.arms.reduce((sum, a) => add(sum, scale(a.pullDirection, -a.tension)), vec(0, 0, 0));
}

describe("geometry and load sharing", () => {
  it.each([
    [1, 0.5 / Math.cos(Math.PI / 360)],
    [60, 1 / Math.sqrt(3)],
    [90, Math.SQRT1_2],
    [120, 1],
  ])("two symmetric arms at %s° each carry 1/(2cos(θ/2))", (angle, expected) => {
    const half = (angle * Math.PI) / 360;
    const p = [bolt("a", -Math.sin(half)), bolt("b", Math.sin(half))];
    const anchor: Anchor = {
      ...twoBolts("cordelette"),
      pieces: p,
      rigging: { kind: "cordelette", material: CORD, masterPointKnot: "overhand", arms: p.map((q) => ({ pieceId: q.id, lengthM: 1, role: "loaded" })) },
    };
    const s = solveLoaded(mechanismOf(anchor), DOWN)!;
    expect(s.masterPoint.y).toBeCloseTo(2 - Math.cos(half), 5);
    for (const a of s.arms) expect(a.tension).toBeCloseTo(expected, 4);
    expect(analyseAnchor(anchor).armAngleDeg).toBeCloseTo(angle, 2);
  });

  it("balances the load for every rigging, and shares it evenly when symmetric", () => {
    for (const anchor of [twoBolts("quad"), twoBolts("sliding-x"), twoBolts("cordelette"), threeNuts()]) {
      const s = analyseAnchor(anchor).loaded!;
      expect(length(add(vectorSum(s), DOWN))).toBeLessThan(1e-3);
      expect(s.arms[0].tension).toBeCloseTo(s.arms.at(-1)!.tension, 4);
      for (const a of s.arms) expect(a.tension).toBeGreaterThan(0);
    }
  });

  it("gives a shorter arm more of the load", () => {
    const s = analyseAnchor(tie("cordelette", [nut("a", -0.2), nut("b", 0, 1.9), nut("c", 0.2)])).loaded!;
    const [a, b] = s.arms;
    expect(b.lengthM).toBeLessThan(a.lengthM);
    expect(b.tension).toBeGreaterThan(a.tension);
  });

  it("finds the lowest reachable master point (against brute force)", () => {
    const cases = [twoBolts("quad"), tie("sliding-x", [bolt("a", -0.2, 2.1), bolt("b", 0.2)]), tie("cordelette", [nut("a", -0.3, 2.1), nut("b", 0.1, 2.3), nut("c", 0.2)])];
    for (const anchor of cases) {
      for (const d of [DOWN, vec(0.6, -0.8, 0), vec(-0.28, -0.96, 0)]) {
        const best = solveLoaded(mechanismOf(anchor), d)!.masterPoint;
        const r = anchor.rigging;
        const at = (id: string) => anchor.pieces.find((p) => p.id === id)!.position;
        const reachable = (x: Vec3) => {
          if ("arms" in r) return r.arms.every((a) => distance(x, at(a.pieceId)) <= a.lengthM + 1e-6);
          const [la, lb] = r.pieceIds.map((id) => distance(x, at(id)));
          const [ma, mb] = r.limitersM ?? [Infinity, Infinity];
          return la + lb <= r.spanM + 1e-6 && la <= ma + 1e-6 && lb <= mb + 1e-6;
        };
        expect(reachable(best)).toBe(true);
        let brute = -Infinity;
        for (let x = -1.5; x <= 1.5; x += 0.01) for (let y = 0; y <= 3; y += 0.01) if (reachable(vec(x, y, 0))) brute = Math.max(brute, dot(vec(x, y, 0), d));
        expect(dot(best, d)).toBeGreaterThanOrEqual(brute - 1e-6);
        expect(dot(best, d)).toBeLessThan(brute + 0.03);
      }
    }
  });

  it("reports a rig whose arms cannot meet", () => {
    const anchor = twoBolts("cordelette");
    if (!("arms" in anchor.rigging)) throw new Error();
    anchor.rigging.arms.forEach((a) => (a.lengthM = 0.1));
    expect(failing(analyseAnchor(anchor))).toEqual(["geometry"]);
  });

  it("throws on malformed rigs instead of passing them", () => {
    const a = twoBolts();
    expect(() => analyseAnchor({ ...a, pieces: [a.pieces[0], { ...a.pieces[1], position: vec(NaN, 0, 0) }] })).toThrow();
    expect(() => analyseAnchor({ ...a, pieces: a.pieces.slice(1) })).toThrow(/unknown piece/);
    expect(() => analyseAnchor({ ...a, pieces: [...a.pieces, bolt("loose", 1)] })).toThrow(/not attached/);
    expect(() => analyseAnchor({ ...a, expectedLoadDirection: vec(0, 0, 0) })).toThrow();
  });
});

describe("pieces", () => {
  const cam = { id: "c", label: "cam", minMm: 20, maxMm: 40 };
  it.each([
    [19, false, null],
    [20.5, false, null],
    [22, true, "marginal"],
    [23, true, "good"],
    [30, true, "good"],
    [31, true, "marginal"],
    [35, true, "marginal"],
    [36, false, null],
  ])("a 20-40 mm cam in a %s mm crack: fits %s, %s", (w, fits, rating) => {
    expect(camFitsWidth(cam, w)).toMatchObject({ fits, rating });
  });

  it("rates shallow or bad placements down", () => {
    const base = { id: "c", featureId: "k", position: vec(0, 0, 0), cam, widthMm: 26, crackOrientation: "vertical" as const, crackQuality: "good" as const };
    expect(makeCam({ ...base, crackDepthMm: 80 })!.rating).toBe("good");
    expect(makeCam({ ...base, crackDepthMm: 30 })!.rating).toBe("poor");
    expect(makeCam({ ...base, crackDepthMm: 80, crackQuality: "marginal" })!.rating).toBe("marginal");
    const ice = { id: "s", featureId: "i", position: vec(0, 0, 0), iceQuality: "good" as const };
    expect(makeIceScrew({ ...ice, lengthCm: 17, iceThicknessCm: 15 }).rating).toBe("poor");
    expect(makeIceScrew({ ...ice, lengthCm: 10, iceThicknessCm: 30 }).rating).toBe("marginal");
    expect(makeVThread({ ...ice, iceThicknessCm: 17 }).rating).toBe("marginal");
    expect(makeVThread({ ...ice, iceThicknessCm: 10 }).rating).toBe("poor");
  });

  it("knows which way each piece holds", () => {
    const up = vec(0, 1, 0);
    const side = vec(1, 0, 0);
    const out = vec(0, 0, 1);
    const table: [Piece, boolean, boolean, boolean][] = [
      // piece, up, sideways, straight out
      [bolt("b", 0), true, true, true],
      [nut("n", 0), false, false, false],
      [horn("h", 0), false, false, false],
      [screw("s", 0), true, true, false],
      [thread("v", 0), false, true, true],
    ];
    for (const [p, u, s, o] of table) {
      expect(holdsDirection(p.holds, DOWN)).toBe(true);
      expect([holdsDirection(p.holds, up), holdsDirection(p.holds, side), holdsDirection(p.holds, out)]).toEqual([u, s, o]);
    }
    expect(holdsDirection(nut("u", 0, 0, "up").holds, up)).toBe(true);
    expect(holdsDirection(nut("u", 0, 0, "up").holds, DOWN)).toBe(false);
  });
});

describe("checks", () => {
  it("passes sound two-bolt rigs", () => {
    for (const kind of ["quad", "sliding-x", "cordelette"] as const) {
      const r = analyseAnchor(twoBolts(kind));
      expect(r.verdict, kind).toBe("pass");
      expect(Object.values(r.serene).every((s) => s === "pass" || s === "info")).toBe(true);
    }
  });

  it("arm angle: passes at 60°, warns above it, fails above 90°", () => {
    const at = (targetAngleDeg: number) => analyseAnchor(tie("cordelette", [bolt("a", -0.4), bolt("b", 0.4)], { targetAngleDeg }));
    expect(severityOf(at(59.9), "arm-angle")).toEqual(["pass"]);
    expect(severityOf(at(61), "arm-angle")).toEqual(["warn"]);
    expect(at(61).verdict).toBe("warn");
    expect(severityOf(at(89.9), "arm-angle")).toEqual(["warn"]);
    const bad = at(91);
    expect(failing(bad)).toEqual(["arm-angle"]);
    expect(bad.serene).toMatchObject({ Solid: "fail", Equalised: "fail" });
    expect(bad.ernest).toMatchObject({ Strong: "fail", Equalised: "fail" });
  });

  it("redundancy: needs 2 bolts or 3 trad pieces, and only counts good ones", () => {
    expect(failing(analyseAnchor(tie("cordelette", [bolt("a", 0)])))).toEqual(["break", "extension", "redundancy"]);
    expect(failing(analyseAnchor(tie("cordelette", [nut("a", -0.15), nut("b", 0.15)])))).toEqual(["redundancy"]);
    expect(failing(analyseAnchor(tie("cordelette", [bolt("a", -0.15), bolt("b", 0.15, 2, "marginal")])))).toEqual(["redundancy"]);
    expect(failing(analyseAnchor(tie("cordelette", [nut("a", -0.2), nut("b", 0, 2.2, "down", "marginal"), nut("c", 0.2)])))).toEqual(["redundancy"]);
    expect(failing(analyseAnchor(threeNuts()))).toEqual([]);
    expect(failing(analyseAnchor(tie("cordelette", [horn("a", -0.2), horn("b", 0.2)])))).toEqual(["redundancy"]);
  });

  it("redundancy: an extra marginal piece never sinks two good bolts, but is still flagged", () => {
    const r = analyseAnchor(tie("cordelette", [bolt("a", -0.2), nut("n", 0, 2.2, "down", "marginal"), bolt("b", 0.2)]));
    expect(severityOf(r, "redundancy")).toEqual(["pass"]);
    expect(r.verdict).toBe("warn");
  });

  it("redundancy: two clips on one bolt are one bolt", () => {
    expect(failing(analyseAnchor(tie("cordelette", [bolt("a", -0.1, 2, "good", "one"), bolt("b", 0.1, 2, "good", "one")])))).toEqual(["redundancy"]);
  });

  it("is configurable", () => {
    expect(failing(analyseAnchor(twoBolts(), { rules: { minGoodPieces: { bolts: 3, ice: 2, natural: 2, trad: 3 } } }))).toEqual(["redundancy"]);
    expect(failing(analyseAnchor(threeNuts(), { rules: { missingUpwardPull: "fail" } }))).toEqual(["upward-pull"]);
  });

  it("direction: a nut pulled sideways fails", () => {
    const r = analyseAnchor(tie("cordelette", [nut("a", -0.2), nut("b", 0, 2.2), nut("c", 0.2)], { loadDirection: vec(1, -1, 0) }));
    expect(failing(r)).toContain("direction");
  });

  it("upward pull: three down-set nuts are never called good; an opposed nut fixes it", () => {
    const without = analyseAnchor(threeNuts());
    expect(severityOf(without, "upward-pull")).toEqual(["warn"]);
    expect(without.verdict).toBe("warn");
    const pieces = [nut("a", -0.2), nut("b", 0, 2.2), nut("c", 0.2), nut("up", 0, 0.8, "up")];
    const withUp = analyseAnchor(tie("cordelette", pieces, { roles: { up: "opposed" } }));
    expect(withUp.verdict).toBe("pass");
    expect(withUp.goodPieceCount).toBe(3);
    expect(withUp.loaded!.arms.find((a) => a.pieceId === "up")!.tension).toBe(0);
  });

  it("an opposed nut does not count as one of the three", () => {
    const pieces = [nut("a", -0.2), nut("c", 0.2), nut("up", 0, 0.8, "up")];
    expect(failing(analyseAnchor(tie("cordelette", pieces, { roles: { up: "opposed" } })))).toEqual(["redundancy"]);
  });

  it("extension: a sliding-X needs limiter knots", () => {
    const limited = analyseAnchor(twoBolts("sliding-x"));
    const loose = analyseAnchor(twoBolts("sliding-x", { omitLimiters: true }));
    expect(limited.worstDropM).toBeLessThan(0.1);
    expect(loose.worstDropM).toBeGreaterThan(0.3);
    expect(failing(loose)).toEqual(["extension", "rigging-redundancy"]);
    expect(loose.serene.NoExtension).toBe("fail");
  });

  it("master point: one non-locker fails, two opposed are accepted, nothing fails", () => {
    const at = (masterPoint: MasterPoint) => failing(analyseAnchor(twoBolts("quad", { masterPoint })));
    expect(at({ carabiners: [{ locking: false }], gatesOpposed: false })).toEqual(["master-point"]);
    expect(at({ carabiners: [{ locking: false }, { locking: false }], gatesOpposed: false })).toEqual(["master-point"]);
    expect(at({ carabiners: [{ locking: false }, { locking: false }], gatesOpposed: true })).toEqual([]);
    expect(at({ carabiners: [], gatesOpposed: false })).toEqual(["master-point"]);
  });

  it("quad: one clipped strand is a single point of failure", () => {
    expect(failing(analyseAnchor(twoBolts("quad", { strandsClipped: 1 })))).toEqual(["rigging-redundancy"]);
  });

  it("material: fails when the cord cannot reach", () => {
    expect(failing(analyseAnchor(threeNuts({ material: { kind: "cordelette", lengthM: 3 } })))).toEqual(["material"]);
    const quad = twoBolts();
    expect(failing(analyseAnchor({ ...quad, rigging: { ...quad.rigging, material: { kind: "sling", lengthM: 1.2 } } }))).toEqual(["material"]);
  });

  it("ice: equalised thread and screw pass; a slack backup screw is only cautioned", () => {
    const pieces = [thread("v", -0.2), screw("s", 0.2, 2.2)];
    expect(analyseAnchor(tie("v-thread-screw", pieces)).verdict).toBe("pass");
    const slack = analyseAnchor(tie("v-thread-screw", pieces, { roles: { s: "backup" } }));
    expect(slack.verdict).toBe("warn");
    expect(slack.loaded!.arms.find((a) => a.pieceId === "s")!.tension).toBe(0);
    expect(slack.breaks.find((b) => b.pieceId === "v")!.holds).toBe(true);
  });

  it("warns about close pieces, a shared crack and a low master point", () => {
    expect(severityOf(analyseAnchor(tie("cordelette", [bolt("a", -0.05), bolt("b", 0.05)])), "spacing")).toEqual(["warn"]);
    const same = threeNuts().pieces.map((p) => ({ ...p, featureId: "one" }));
    expect(severityOf(analyseAnchor({ ...threeNuts(), pieces: same }), "single-feature")).toEqual(["warn"]);
    expect(severityOf(analyseAnchor(twoBolts(), { ledgeY: 1.5 }), "ledge")).toEqual(["warn"]);
  });
});

describe("break a piece", () => {
  it("puts the whole load on the last piece, hanging straight below it", () => {
    const anchor = twoBolts("cordelette");
    const r = breakPiece(anchor, "a");
    expect(r).toMatchObject({ holds: true, shockLoad: false, remainingLoadedPieces: 1, holdsUpward: true });
    expect(r.arms).toHaveLength(1);
    expect(r.arms[0].tension).toBeCloseTo(1, 6);
    expect(r.masterPointAfter!.x).toBeCloseTo(0.15, 6);
    expect(r.extensionM).toBeCloseTo(distance(r.masterPointBefore, r.masterPointAfter!), 9);
  });

  it("limits a quad to its limiter knot", () => {
    const anchor = twoBolts("quad");
    if (anchor.rigging.kind !== "quad") throw new Error();
    const r = breakPiece(anchor, "b");
    expect(r.arms[0].lengthM).toBeCloseTo(anchor.rigging.limitersM[0], 6);
    expect(r.shockLoad).toBe(false);
  });

  it("flags the shock load on a sliding-X without limiters", () => {
    const r = breakPiece(twoBolts("sliding-x", { omitLimiters: true }), "a");
    expect(r.shockLoad).toBe(true);
    expect(r.arms[0].lengthM).toBeCloseTo((twoBolts("sliding-x").rigging as { spanM: number }).spanM, 6);
  });

  it("redistributes between two survivors of three", () => {
    const r = breakPiece(threeNuts(), "c");
    expect(r.holds).toBe(true);
    const sum = r.arms.reduce((s, a) => add(s, scale(a.pullDirection, -a.tension)), vec(0, 0, 0));
    expect(length(add(sum, DOWN))).toBeLessThan(1e-3);
  });

  it("does not hold on a poor piece or on nothing", () => {
    expect(breakPiece(tie("cordelette", [bolt("a", -0.15), bolt("b", 0.15, 2, "poor")]), "a").holds).toBe(false);
    expect(breakPiece(tie("cordelette", [bolt("a", 0)]), "a")).toMatchObject({ holds: false, masterPointAfter: null });
  });

  it("notices when the broken piece was the only one holding upward", () => {
    const anchor = tie("horn-bolt", [horn("h", -0.2), bolt("b", 0.2)]);
    expect(breakPiece(anchor, "h").holdsUpward).toBe(true);
    expect(breakPiece(anchor, "b").holdsUpward).toBe(false);
  });
});
