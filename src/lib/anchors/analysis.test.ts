import { describe, expect, it } from "vitest";
import { analyseAnchor, breakPiece, type AnchorAnalysis } from "./analysis";
import { mechanismOf, solveLoaded, type LoadedState } from "./mechanics";
import { hornFromSize, slingChockstone, slingFlake, slingHorn, type FlakeShape, type StoneShape } from "./features";
import { isBomberFlake, camFitsWidth, hexFitsWidth, holdsDirection, makeBolt, makeCam, makeChockstone, makeFlake, makeHex, makeHornSling, makeIceScrew, makeNut, makeTricam, makeVThread, tricamFitsWidth } from "./pieces";
import { tieRig, type RigRequest } from "./rigging";
import { CORDS, slungFeatureKn } from "./strengths";
import type { Anchor, CheckId, MasterPoint, Piece, Rating, SoftGood } from "./types";
import { add, distance, dot, length, scale, vec, type Vec3 } from "./vec";

const DOWN = vec(0, -1, 0);
const LOCKER: MasterPoint = { carabiners: [{ locking: true }], gatesOpposed: false };
const CORD: SoftGood = { kind: "cordelette", lengthM: 8 };
/** Goes round either lone feature. */
const CORD_8M: SoftGood = { kind: "cordelette", lengthM: 8 };
const CORD_8MM: SoftGood = { kind: "cordelette", lengthM: 8, cord: "8mm" };
const SLING_240: SoftGood = { kind: "sling", lengthM: 2.4 };

const bolt = (id: string, x: number, y = 2, condition: Rating = "good", featureId = id) =>
  makeBolt({ id, featureId, position: vec(x, y, 0), boltKind: "expansion", condition });
const nut = (id: string, x: number, y = 2, setDirection: "down" | "up" = "down", crackQuality: Rating = "good") =>
  makeNut({ id, featureId: `crack-${id}`, position: vec(x, y, 0), nut: { id: "n", label: "nut", minMm: 10, maxMm: 14, strengthKn: 10 }, widthMm: 12, setDirection, crackQuality, crackDepthMm: 60 })!;
const screw = (id: string, x: number, y = 2) => makeIceScrew({ id, featureId: "ice", position: vec(x, y, 0), lengthCm: 17, iceThicknessCm: 30, iceQuality: "good" });
const thread = (id: string, x: number, y = 2) => makeVThread({ id, featureId: "ice", position: vec(x, y, 0), iceThicknessCm: 30, iceQuality: "good" });
const horn = (id: string, x: number, y = 2) => makeHornSling({ id, featureId: id, position: vec(x, y, 0), hornQuality: "good", shape: hornFromSize(0.18, 0.14, 0.2), slingM: 0.6 })!;
const STONE: StoneShape = { width: 0.8, depth: 0.5, height: 0.44, gap: 0.07 };
const stone = (over: Partial<Parameters<typeof makeChockstone>[0]> = {}) =>
  makeChockstone({ id: "stone", featureId: "stone", position: vec(0, 2, 0), shape: STONE, wedging: "good", rockQuality: "good", material: CORD_8M, ...over })!;
const FLAKE: FlakeShape = { width: 0.66, depth: 0.18, height: 0.9, gap: 0.07, lean: 0.12 };
const flake = (over: Partial<Parameters<typeof makeFlake>[0]> = {}) =>
  makeFlake({ id: "flake", featureId: "flake", position: vec(0, 2, 0), shape: FLAKE, attachment: "good", rockQuality: "good", material: CORD_8M, ...over })!;
const withKn = <T extends Piece>(p: T, nominalKn: number): T => ({ ...p, nominalKn });

function tie(kind: RigRequest["kind"], pieces: Piece[], extra: Partial<RigRequest> = {}): Anchor {
  const a = tieRig({ kind, pieces, material: kind === "cordelette" || kind === "horn-bolt" ? CORD : SLING_240, masterPoint: LOCKER, targetAngleDeg: 40, ...extra });
  if (!a) throw new Error("could not tie");
  return a;
}
const cam = (id: string, x: number) =>
  makeCam({ id, featureId: `crack-${id}`, position: vec(x, 2, 0), cam: { id: "c", label: "cam", minMm: 20, maxMm: 40, strengthKn: 12 }, widthMm: 26, crackOrientation: "vertical", crackQuality: "good", crackDepthMm: 80 })!;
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
  const cam = { id: "c", label: "cam", minMm: 20, maxMm: 40, strengthKn: 12 };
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

  it("strength: two good pieces of any type at 10 kN each are enough", () => {
    for (const pair of [
      [bolt("a", -0.15), bolt("b", 0.15)],
      [nut("a", -0.15), nut("b", 0.15)],
      [horn("a", -0.2), horn("b", 0.2)],
      [horn("a", -0.2), nut("b", 0.2)],
    ]) {
      const r = analyseAnchor(tie("cordelette", pair));
      expect(failing(r)).toEqual([]);
      expect(r.strength.rule).toBe("two-strong");
    }
  });

  it.each([
    // kN of each piece, failing checks
    [[10, 10], []],
    [[9.9, 10], ["redundancy", "strength"]],
    [[9.9, 10.1], ["redundancy"]],
    [[9.9, 30], ["redundancy"]],
    [[9.9, 9.9, 0.2], []],
    [[7, 7, 6], []],
    [[7, 7, 5.9], ["strength"]],
    [[9.9, 5, 5], ["strength"]],
    [[9.9, 5, 5.1], []],
    [[10, 10, 2], []],
    [[5, 5, 5, 5], []],
    [[5, 5, 5, 4.9], ["strength"]],
  ])("strength: %s kN fails on %s", (kns, checks) => {
    const pieces = kns.map((kn, i) => withKn(nut(`n${i}`, 0.16 * (i - (kns.length - 1) / 2)), kn));
    expect(failing(analyseAnchor(tie("cordelette", pieces, { material: { kind: "cordelette", lengthM: 12 } })))).toEqual(checks);
  });

  it("strength: a marginal or poor placement is credited with nothing", () => {
    for (const quality of ["marginal", "poor"] as const) {
      const r = analyseAnchor(tie("cordelette", [bolt("a", -0.15), withKn(bolt("b", 0.15, 2, quality), 25)]));
      expect(failing(r)).toEqual(expect.arrayContaining(["redundancy", "strength"]));
      expect(r.strength.pieces[1]).toEqual({ pieceId: "b", nominalKn: 25, creditedKn: 0 });
    }
    // Three placed, one of them marginal: two weak nuts are not enough.
    const weak = [withKn(nut("a", -0.2), 9), nut("b", 0, 2.2, "down", "marginal"), withKn(nut("c", 0.2), 9)];
    expect(failing(analyseAnchor(tie("cordelette", weak)))).toEqual(["redundancy", "strength"]);
  });

  it("strength never excuses another fault", () => {
    const strong = [withKn(bolt("a", -0.4), 40), withKn(bolt("b", 0.4), 40)];
    expect(failing(analyseAnchor(tie("cordelette", strong, { targetAngleDeg: 100 })))).toEqual(["arm-angle"]);
    expect(failing(analyseAnchor(tie("sliding-x", strong, { omitLimiters: true })))).toEqual(["extension", "rigging-redundancy"]);
  });

  it.each([
    ["bolt", () => bolt("a", 0)],
    ["horn", () => horn("a", 0)],
    ["nut", () => nut("a", 0)],
    ["screw", () => screw("a", 0)],
    ["V-thread", () => thread("a", 0)],
    ["cam", () => cam("a", 0)],
  ] as const)("a single %s alone always fails, however strong", (_, make) => {
    const r = analyseAnchor(tie("cordelette", [withKn(make(), 50)]));
    expect(failing(r)).toEqual(["break", "extension", "redundancy"]);
    expect(r.reliesOn).toBeNull();
  });

  it("redundancy: an extra marginal piece never sinks two good bolts, but is still flagged", () => {
    const r = analyseAnchor(tie("cordelette", [bolt("a", -0.2), nut("n", 0, 2.2, "down", "marginal"), bolt("b", 0.2)]));
    expect(severityOf(r, "redundancy")).toEqual(["pass"]);
    expect(r.verdict).toBe("warn");
  });

  it("redundancy: two clips on one bolt are one bolt", () => {
    expect(failing(analyseAnchor(tie("cordelette", [bolt("a", -0.1, 2, "good", "one"), bolt("b", 0.1, 2, "good", "one")])))).toEqual(["redundancy", "strength"]);
  });

  it("is configurable", () => {
    expect(failing(analyseAnchor(twoBolts(), { rules: { minStrongKn: 16 } }))).toEqual(["redundancy"]);
    expect(failing(analyseAnchor(twoBolts(), { rules: { minTotalKn: 31 } }))).toEqual(["strength"]);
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

  it("an opposed nut does not count toward the strength rule", () => {
    const pieces = [withKn(nut("a", -0.2), 9), withKn(nut("c", 0.2), 9), nut("up", 0, 0.8, "up")];
    expect(failing(analyseAnchor(tie("cordelette", pieces, { roles: { up: "opposed" } })))).toEqual(["redundancy", "strength"]);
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
    expect(failing(analyseAnchor(threeNuts({ material: { kind: "cordelette", lengthM: 5 } })))).toEqual(["material"]);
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

describe("figure-eight master point", () => {
  it("is the default and takes more cord than an overhand", () => {
    const eight = threeNuts();
    expect(eight.rigging).toMatchObject({ masterPointKnot: "figure-eight" });
    const barely: SoftGood = { kind: "cordelette", lengthM: 7 };
    expect(failing(analyseAnchor(threeNuts({ material: barely })))).toEqual(["material"]);
    expect(failing(analyseAnchor(threeNuts({ material: barely, masterPointKnot: "overhand" })))).toEqual([]);
  });
});

describe("horns", () => {
  const place = (w: number, d: number, h: number, slingM: number, gap = 0.04) =>
    makeHornSling({ id: "h", featureId: "h", position: vec(0, 2, 0), hornQuality: "good", shape: hornFromSize(w, d, h, gap), slingM });

  it("need a longer sling as they get bigger, until none fits", () => {
    const shortest = (w: number, d: number) => [0.6, 1.2, 2.4].find((s) => slingHorn(hornFromSize(w, d, 0.3), s)) ?? null;
    expect([shortest(0.1, 0.1), shortest(0.45, 0.25), shortest(1, 0.45), shortest(2.2, 1.5)]).toEqual([0.6, 1.2, 2.4, null]);
    expect(place(1, 0.45, 0.4, 1.2)).toBeNull();
  });

  it("keeps the strands within 60°, and the sling's length adds up", () => {
    for (let w = 0.08; w <= 1; w += 0.04) {
      const fit = slingHorn(hornFromSize(w, w * 0.6, 0.3), 1.2);
      if (fit) expect(fit.strandAngleDeg).toBeLessThanOrEqual(60);
    }
    // A thin round peg: two straight strands from the carabiner, so reach is close to the sling's length.
    const peg = slingHorn(hornFromSize(0.02, 0.02, 0.3, 0.04, 2), 0.6)!;
    expect(peg.reachM).toBeGreaterThan(0.58);
    expect(peg.reachM).toBeLessThan(0.6);
  });

  it("are unusable without a gap or without height, and doubted when low or small", () => {
    expect(place(0.2, 0.2, 0.2, 0.6, 0.005)).toBeNull();
    expect(place(0.2, 0.2, 0.04, 0.6)).toBeNull();
    expect(place(0.2, 0.2, 0.06, 0.6)!.rating).toBe("marginal");
    expect(place(0.2, 0.2, 0.2, 0.6)).toMatchObject({ rating: "good", nominalKn: 22 });
    expect(place(0.09, 0.09, 0.2, 0.6)!.nominalKn).toBeLessThan(10);
  });
});

describe("hexes and tricams", () => {
  const hex = { id: "h", label: "hex", narrowMm: [38, 41], wideMm: [45, 48], strengthKn: 10 } as const;
  const tricam = { id: "t", label: "tricam", minMm: 20, maxMm: 40, strengthKn: 10 };
  const common = { id: "x", featureId: "k", position: vec(0, 0, 0), crackQuality: "good" as const };

  it.each([
    [37.9, null],
    [38, { side: "narrow", seatMm: 38 }],
    [45, { side: "narrow", seatMm: 41 }],
    [46, { side: "wide", seatMm: 46 }],
    [53, { side: "wide", seatMm: 48 }],
    [54, null],
  ])("hex in a %s mm crack that narrows by up to a tenth: %o", (w, seat) => {
    expect(hexFitsWidth(hex, w)).toEqual(seat);
  });

  it.each([
    [20.5, null],
    [22, "marginal"],
    [23, "good"],
    [36, "good"],
    [37, "marginal"],
    [39.5, null],
  ])("20-40 mm tricam in a %s mm crack: %s", (w, rating) => {
    expect(tricamFitsWidth(tricam, w).rating).toBe(rating);
  });

  it("hold where they were set", () => {
    const up = vec(0, 1, 0);
    const out = vec(0, 0, 1);
    const h = makeHex({ ...common, hex, widthMm: 40, crackDepthMm: 90 })!;
    const v = makeTricam({ ...common, tricam, widthMm: 30, crackOrientation: "vertical", crackDepthMm: 90 })!;
    const level = makeTricam({ ...common, tricam, widthMm: 30, crackOrientation: "horizontal", crackDepthMm: 90 })!;
    const held = (p: Piece) => [DOWN, out, up].map((d) => holdsDirection(p.holds, d));
    expect(held(h)).toEqual([true, false, false]);
    expect(held(v)).toEqual([true, false, false]);
    expect(held(level)).toEqual([true, true, false]);
    expect(makeTricam({ ...common, tricam, widthMm: 30, crackOrientation: "vertical", crackDepthMm: 30 })!.rating).toBe("poor");
    expect(makeHex({ ...common, hex, widthMm: 40, crackDepthMm: 30 })!.rating).toBe("poor");
  });
});

describe("a chockstone on its own", () => {
  const rig = (p: Piece, extra: Partial<RigRequest> = {}) => tie("slung-feature", [p], extra);

  it("passes when big, well wedged and in sound rock, but is never called redundant", () => {
    const r = analyseAnchor(rig(stone()));
    expect(r.verdict).toBe("pass");
    expect(r.reliesOn).toMatch(/one solid natural feature/);
    expect(r.strength.rule).toBe("lone-feature");
    expect(r.serene.Redundant).toBe("accepted");
    expect(r.ernest.Redundant).toBe("accepted");
    expect(severityOf(r, "redundancy")).toEqual(["accepted"]);
    expect(breakPiece(rig(stone()), "stone").holds).toBe(false);
  });

  it.each([
    ["too narrow", { shape: { ...STONE, width: 0.49 } }],
    ["too shallow", { shape: { ...STONE, depth: 0.29 } }],
    ["too flat", { shape: { ...STONE, height: 0.29 } }],
    ["loosely wedged", { wedging: "marginal" }],
    ["in poor rock", { rockQuality: "marginal" }],
  ] as const)("fails when %s", (_, over) => {
    const r = analyseAnchor(rig(stone(over)));
    expect(failing(r)).toContain("redundancy");
    expect(r.reliesOn).toBeNull();
    expect(r.serene.Redundant).toBe("fail");
  });

  it("passes at exactly the smallest size allowed", () => {
    expect(analyseAnchor(rig(stone({ shape: { width: 0.5, depth: 0.3, height: 0.3, gap: 0.05 } }))).verdict).toBe("pass");
  });

  it("needs rigging good for 10 kN, and shows what it really holds", () => {
    expect(failing(analyseAnchor(rig(withKn(stone(), 10))))).toEqual([]);
    expect(analyseAnchor(rig(stone())).findings.find((f) => f.check === "strength")!.message).toMatch(/about 15 kN \(at least 10 kN/);
    const r = analyseAnchor(rig(withKn(stone(), 9.9)));
    expect(failing(r)).toEqual(["strength"]);
    expect(r.strength.rule).toBeNull();
    // Still says what it relies on, and still not redundant.
    expect(r.reliesOn).toMatch(/one solid natural feature/);
    expect(r.serene.Redundant).toBe("accepted");
  });

  it("still has to pass every other check", () => {
    expect(failing(analyseAnchor(rig(stone(), { masterPoint: { carabiners: [{ locking: false }], gatesOpposed: false } })))).toEqual(["master-point"]);
    expect(failing(analyseAnchor(rig(stone(), { belay: "munter" })))).toEqual(["belay"]);
    const hms: MasterPoint = { carabiners: [{ locking: true, hms: true }], gatesOpposed: false };
    expect(analyseAnchor(rig(stone(), { belay: "munter", masterPoint: hms })).verdict).toBe("pass");
  });

  it("cannot be slung without room behind it or with too little cord", () => {
    expect(slingChockstone({ ...STONE, gap: 0.0139 }, CORD, "figure-eight")).toBeNull();
    expect(slingChockstone({ ...STONE, gap: 0.014 }, CORD, "figure-eight")).not.toBeNull();
    expect(slingChockstone(STONE, { kind: "cordelette", lengthM: 5 }, "figure-eight")).toBeNull();
    expect(slingChockstone(STONE, CORD, "figure-eight")!.strandAngleDeg).toBeLessThanOrEqual(60);
  });

  it("needs room behind for both strands of thicker cord", () => {
    expect(slingChockstone({ ...STONE, gap: 0.0159 }, CORD_8MM, "figure-eight")).toBeNull();
    expect(slingChockstone({ ...STONE, gap: 0.016 }, CORD_8MM, "figure-eight")).not.toBeNull();
  });

  it("is an ordinary piece alongside others", () => {
    const r = analyseAnchor(tie("cordelette", [bolt("b", -0.4), stone({ position: vec(0.2, 2.2, 0) })], { material: { kind: "cordelette", lengthM: 8 } }));
    expect(r.reliesOn).toBeNull();
    expect(r.strength.rule).toBe("two-strong");
    expect(r.serene.Redundant).toBe("pass");
  });
});

describe("a flake on its own", () => {
  const rig = (p: Piece, extra: Partial<RigRequest> = {}) => tie("slung-feature", [p], extra);
  const least = { width: 0.5, depth: 0.15, height: 0.5, gap: 0.05, root: 0.5 };

  it("passes when large, solid and slung low, but is never called redundant", () => {
    const r = analyseAnchor(rig(flake()));
    expect(r.verdict).toBe("pass");
    expect(r.reliesOn).toMatch(/one solid natural feature/);
    expect(r.strength.rule).toBe("lone-feature");
    expect(r.strength.totalKn).toBeCloseTo(14.5, 0);
    expect([r.serene.Redundant, r.ernest.Redundant]).toEqual(["accepted", "accepted"]);
    expect(breakPiece(rig(flake()), "flake").holds).toBe(false);
  });

  it("passes at exactly the smallest size allowed", () => {
    expect(analyseAnchor(rig(flake({ shape: least }))).verdict).toBe("pass");
    expect(analyseAnchor(rig(flake({ shape: { ...least, lean: -0.25 } }))).verdict).toBe("pass");
    expect(analyseAnchor(rig(flake({ shape: { ...least, height: 0.6, root: 0.56 } }))).verdict).toBe("pass");
  });

  it.each([
    ["too narrow", { shape: { ...least, width: 0.49 } }],
    ["too thin", { shape: { ...least, depth: 0.149 } }],
    ["too little above the sling", { shape: { ...least, height: 0.49, root: 0.4 } }],
    ["leaning too far", { shape: { ...least, lean: -0.26 } }],
    ["likely to snap at the foot", { shape: { ...least, height: 0.6, root: 0.57 } }],
    ["slung above its middle", { shape: { ...least, root: 0.51 } }],
    ["poorly attached", { attachment: "marginal" }],
    ["in poor rock", { rockQuality: "marginal" }],
  ] as const)("fails when %s", (_, over) => {
    const r = analyseAnchor(rig(flake(over)));
    expect(failing(r)).toContain("redundancy");
    expect(r.reliesOn).toBeNull();
    expect(r.serene.Redundant).toBe("fail");
  });

  it("is only bomber with good attachment and good rock", () => {
    const good = { shape: FLAKE, attachment: "good", rockQuality: "good" } as const;
    expect(isBomberFlake(good)).toBe(true);
    expect(isBomberFlake({ ...good, attachment: "marginal" })).toBe(false);
    expect(isBomberFlake({ ...good, rockQuality: "marginal" })).toBe(false);
  });

  it("needs rigging good for 10 kN", () => {
    const at = (kn: number) => failing(analyseAnchor(rig(withKn(flake(), kn))));
    expect(at(9.9)).toEqual(["strength"]);
    expect(at(10)).toEqual([]);
    const long = (cord: "7mm" | "8mm"): SoftGood => ({ kind: "cordelette", lengthM: 10, cord });
    expect(failing(analyseAnchor(rig(flake({ material: long("7mm") }))))).toEqual([]);
    expect(failing(analyseAnchor(rig(flake({ material: long("8mm") }))))).toEqual([]);
    expect(failing(analyseAnchor(rig(flake({ shape: least, material: { kind: "sling", lengthM: 3 } }))))).toEqual([]);
    expect(failing(analyseAnchor(rig(flake()), { rules: { loneFeatureMinKn: 30 } }))).toEqual(["strength"]);
  });

  it("says it does not hold a hard upward pull, and can be made to fail for it", () => {
    const r = analyseAnchor(rig(flake()));
    expect(severityOf(r, "upward-pull")).toEqual(["info"]);
    expect(failing(analyseAnchor(rig(flake()), { rules: { missingUpwardPull: "fail" } }))).toEqual(["upward-pull"]);
  });

  it("still has to pass every other check", () => {
    expect(failing(analyseAnchor(rig(flake(), { masterPoint: { carabiners: [{ locking: false }], gatesOpposed: false } })))).toEqual(["master-point"]);
    expect(failing(analyseAnchor(rig(flake(), { belay: "munter" })))).toEqual(["belay"]);
  });

  it("cannot be slung without a gap, enough height or enough cord", () => {
    expect(flake({ shape: { ...FLAKE, gap: 0.0139 } })).toBeNull();
    expect(flake({ shape: { ...FLAKE, gap: 0.014 } })).not.toBeNull();
    expect(flake({ shape: { ...FLAKE, gap: 0.0159 }, material: CORD_8MM })).toBeNull();
    expect(flake({ shape: { ...FLAKE, gap: 0.016 }, material: CORD_8MM })).not.toBeNull();
    expect(flake({ shape: { ...FLAKE, height: 0.149 } })).toBeNull();
    expect(flake({ shape: { ...FLAKE, height: 0.15 } })).not.toBeNull();
    expect(slingFlake(FLAKE, { ...CORD_8MM, lengthM: 6 }, "figure-eight")).toBeNull();
  });

  it("counts as a downward piece alongside others, never an upward one", () => {
    const r = analyseAnchor(tie("cordelette", [nut("n", -0.5), flake({ position: vec(0.3, 2.4, 0) })], { material: { kind: "cordelette", lengthM: 10 } }));
    expect(r.reliesOn).toBeNull();
    expect(r.strength.rule).toBe("two-strong");
    expect(severityOf(r, "upward-pull")).toEqual(["warn"]);
  });
});

describe("strength of the cord round a lone feature", () => {
  it("is four knotted legs, less the angle between them", () => {
    expect(slungFeatureKn({ kind: "cordelette" }, 0)).toBe(15.6);
    expect(slungFeatureKn({ kind: "cordelette", cord: "8mm" }, 0)).toBe(28.8);
    expect(slungFeatureKn({ kind: "cordelette", cord: "8mm" }, 60)).toBe(24.9);
    expect(slungFeatureKn({ kind: "sling" }, 0)).toBe(17.6);
  });

  it("clears 10 kN with any cord or sling at any angle allowed", () => {
    for (let angle = 0; angle <= 60; angle += 5) {
      expect(slungFeatureKn({ kind: "cordelette", cord: "8mm" }, angle)).toBeGreaterThanOrEqual(10);
      expect(slungFeatureKn({ kind: "cordelette", cord: "7mm" }, angle)).toBeGreaterThanOrEqual(10);
      expect(slungFeatureKn({ kind: "sling" }, angle)).toBeGreaterThanOrEqual(10);
    }
    expect(CORDS["8mm"].strandKn).toBe(18);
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
