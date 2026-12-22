import { describe, expect, it } from "vitest";
import {
  DEFAULT_RACK,
  PRESETS,
  analyseAnchor,
  buildSteps,
  crackDirection,
  generateAnchor,
  presetById,
  randomFace,
  type Anchor,
  type Face,
  type GeneratedAnchor,
  type Rack,
  type Terrain,
} from ".";
import { holdsDirection } from "./pieces";
import { seededRandom } from "./random";
import { vec, type Vec3 } from "./vec";

const EMPTY: Face = { cracks: [], horns: [], bolts: [], ice: [] };
const failing = (g: GeneratedAnchor) => [...new Set(g.findings.filter((f) => f.severity === "fail").map((f) => f.check))].sort();

/**
 * A second opinion on "good", written without the analysis code: the angle is
 * recomputed from raw coordinates, pieces are recounted, and arm lengths are
 * re-measured. Returns every objection.
 */
function objections(anchor: Anchor): string[] {
  const out: string[] = [];
  const a = analyseAnchor(anchor);
  const mp = a.masterPoint!;
  const r = anchor.rigging;
  const arms = "arms" in r ? r.arms : r.pieceIds.map((pieceId) => ({ pieceId, lengthM: null, role: "loaded" }));
  const main = arms.filter((x) => x.role !== "opposed").map((x) => anchor.pieces.find((p) => p.id === x.pieceId)!);
  const bearing = (p: Vec3) => (Math.atan2(p.x - mp.x, p.y - mp.y) * 180) / Math.PI;
  const angles = main.map((p) => bearing(p.position));
  if (Math.max(...angles) - Math.min(...angles) > 60.01) out.push("arms wider than 60°");
  if (main.some((p) => p.position.y < mp.y)) out.push("a loaded piece is below the master point");

  const good = main.filter((p) => p.rating === "good" && holdsDirection(p.holds, vec(mp.x - p.position.x, mp.y - p.position.y, 0)));
  if (good.length !== main.length) out.push("a piece is not good or is pulled the wrong way");
  const strongPair = good.filter((p) => p.type === "bolt" || p.type === "ice-screw" || p.type === "v-thread").length >= 2;
  const hornAndBolt = good.some((p) => p.type === "horn-sling") && good.some((p) => p.type === "bolt");
  if (good.length < (strongPair || hornAndBolt ? 2 : 3)) out.push("not enough pieces");

  if (!anchor.masterPoint.carabiners.some((c) => c.locking) && !(anchor.masterPoint.carabiners.length >= 2 && anchor.masterPoint.gatesOpposed)) out.push("master point can unclip");
  if (r.kind === "sliding-x" && !r.limitersM) out.push("no limiter knots");
  for (const arm of arms) {
    const p = anchor.pieces.find((q) => q.id === arm.pieceId)!.position;
    if (arm.lengthM !== null && Math.hypot(p.x - mp.x, p.y - mp.y) > arm.lengthM + 1e-6) out.push("an arm does not reach the master point");
  }
  for (const b of a.breaks) if (!b.holds || b.dropM > 0.1) out.push(`breaking ${b.pieceId} is not safe`);
  // Someone must hold an upward pull: a bolt, screw, horizontal cam or an opposed nut.
  if (!anchor.pieces.some((p) => p.rating === "good" && holdsDirection(p.holds, vec(0, 1, 0)))) out.push("nothing holds upward");
  return out;
}

describe("presets", () => {
  it.each(PRESETS.filter((p) => p.intent === "good").map((p) => [p.id, p] as const))("%s passes", (_, preset) => {
    const g = preset.build();
    expect(g.findings.filter((f) => f.severity === "fail" || f.severity === "warn")).toEqual([]);
    expect(g.verdict).toBe("pass");
    expect(objections(g.anchor!)).toEqual([]);
  });

  it("are the rigs they claim to be", () => {
    const shape = (id: Parameters<typeof presetById>[0]) => {
      const a = presetById(id).build().anchor!;
      return [a.rigging.kind, a.rigging.material.kind, ...a.pieces.map((p) => p.type).sort()];
    };
    expect(shape("trad-3").slice(0, 2)).toEqual(["cordelette", "cordelette"]);
    expect(presetById("trad-3").build().analysis!.goodPieceCount).toBe(3);
    expect(shape("bolts-quad")).toEqual(["quad", "sling", "bolt", "bolt"]);
    expect(shape("ice-thread-screw")).toEqual(["v-thread-screw", "sling", "ice-screw", "v-thread"]);
    expect(shape("horn-bolt")).toEqual(["horn-bolt", "sling", "bolt", "horn-sling"]);
  });

  it.each([
    ["bad-wide-angle", ["arm-angle"]],
    ["bad-no-limiters", ["extension", "rigging-redundancy"]],
    ["bad-non-locker", ["master-point"]],
  ] as const)("%s fails for its own mistake only", (id, checks) => {
    const g = presetById(id).build();
    expect(g.verdict).toBe("fail");
    expect(failing(g)).toEqual(checks);
    expect(presetById(id).mistake).toBeTruthy();
  });
});

describe("generateAnchor", () => {
  const faces = (terrain: Terrain, n: number) => Array.from({ length: n }, (_, i) => ({ seed: i + 1, face: randomFace(i + 1, terrain) }));

  it("is deterministic for a seed, and seeds vary the result", () => {
    const { face } = presetById("trad-3");
    const run = (seed: number) => generateAnchor({ face, seed });
    expect(run(7)).toEqual(run(7));
    expect(randomFace(3, "mixed")).toEqual(randomFace(3, "mixed"));
    const spots = new Set([1, 2, 3, 4, 5].map((s) => JSON.stringify(run(s).anchor!.pieces.map((p) => p.position))));
    expect(spots.size).toBeGreaterThan(1);
  });

  it.each(["rock", "mixed", "ice"] as const)("never labels a failing rig good on random %s faces", (terrain) => {
    const verdicts = { pass: 0, warn: 0, fail: 0 };
    const random = seededRandom(99);
    for (const { seed, face } of faces(terrain, 80)) {
      // A third of the climbers carry a thin rack, or are pulled off to one side.
      const poorRack: Rack = { ...DEFAULT_RACK, cams: DEFAULT_RACK.cams.filter(() => random() < 0.4), slingsM: [0.6], cordelettesM: [5], lockers: seed % 2, nonLockers: seed % 5, screwsCm: [13, 10] };
      const g = generateAnchor({ face, seed, rack: seed % 3 ? DEFAULT_RACK : poorRack, loadDirection: seed % 4 ? undefined : vec(random() - 0.5, -1, 0) });
      verdicts[g.verdict]++;
      if (!g.anchor) {
        expect(g.verdict).toBe("fail");
        expect(g.findings.length).toBeGreaterThan(0);
        continue;
      }
      // The label is the analysis verdict, and agrees with the findings.
      expect(analyseAnchor(g.anchor, { ledgeY: face.ledgeY }).verdict).toBe(g.verdict);
      const worst = g.findings.some((f) => f.severity === "fail") ? "fail" : g.findings.some((f) => f.severity === "warn") ? "warn" : "pass";
      expect(g.verdict).toBe(worst);
      if (g.verdict === "pass") expect(objections(g.anchor), `${terrain} seed ${seed}`).toEqual([]);
      else expect(g.findings.some((f) => f.severity === g.verdict)).toBe(true);
      expect(g.steps.length).toBeGreaterThan(0);
    }
    // The sample must exercise both outcomes to mean anything.
    expect(verdicts.pass).toBeGreaterThan(5);
    expect(verdicts.fail).toBeGreaterThan(5);
  }, 60_000);

  it("places every piece on the feature it names, in reach, and uses each rack item once", () => {
    for (const { seed, face } of faces("mixed", 30)) {
      const { anchor } = generateAnchor({ face, seed });
      if (!anchor) continue;
      for (const p of anchor.pieces) {
        expect(p.position.y).toBeLessThanOrEqual(2.2);
        const crack = face.cracks.find((c) => c.id === p.featureId);
        if (!crack) continue;
        const d = crackDirection(crack.orientation);
        const s = (p.position.x - crack.start.x) * d.x + (p.position.y - crack.start.y) * d.y;
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(crack.lengthM);
        expect(crack.start.x + s * d.x).toBeCloseTo(p.position.x, 9);
      }
      const labels = anchor.pieces.flatMap((p) => ("sizeLabel" in p ? [p.sizeLabel] : []));
      for (const label of labels) expect(labels.filter((l) => l === label).length).toBeLessThanOrEqual(2); // doubles rack
    }
  });

  it("sizes cams to the crack", () => {
    const { face } = presetById("trad-3");
    const wide = { ...face, cracks: face.cracks.map((c) => ({ ...c, widthMm: 200 })) };
    expect(generateAnchor({ face: wide })).toMatchObject({ verdict: "fail", anchor: null });
    for (const p of generateAnchor({ face }).anchor!.pieces) if (p.type === "cam") expect([p.widthMm, p.rating]).toEqual([45, "good"]);
  });

  it("returns the best attempt, marked as failing, when nothing good is possible", () => {
    const rusty: Face = {
      ...EMPTY,
      bolts: [
        { id: "a", position: vec(-0.15, 2, 0), boltKind: "expansion", condition: "poor" },
        { id: "b", position: vec(0.15, 2, 0), boltKind: "expansion", condition: "poor" },
      ],
    };
    const g = generateAnchor({ face: rusty });
    expect(g.anchor!.pieces).toHaveLength(2);
    expect(g.verdict).toBe("fail");
    expect(failing(g)).toContain("redundancy");
    const single = generateAnchor({ face: { ...rusty, bolts: [{ ...rusty.bolts[0], condition: "good" }] } });
    expect(single.anchor!.pieces).toHaveLength(1);
    expect(single.verdict).toBe("fail");
    expect(generateAnchor({ face: EMPTY })).toMatchObject({ verdict: "fail", anchor: null, steps: [] });
  });

  it("falls back from locker to opposed pair, and fails a lone non-locker", () => {
    const { face } = presetById("bolts-quad");
    const biners = (lockers: number, nonLockers: number) => generateAnchor({ face, rack: { ...DEFAULT_RACK, lockers, nonLockers } });
    expect(biners(0, 4)).toMatchObject({ verdict: "pass", anchor: { masterPoint: { gatesOpposed: true } } });
    expect(biners(0, 1).verdict).toBe("fail");
    expect(biners(0, 0).verdict).toBe("fail");
  });

  it("uses two screws when a V-thread cannot be drilled", () => {
    const { face } = presetById("ice-thread-screw");
    const g = generateAnchor({ face, rack: { ...DEFAULT_RACK, vThreadKit: false } });
    expect(g.anchor!.pieces.map((p) => p.type)).toEqual(["ice-screw", "ice-screw"]);
    expect(g.verdict).toBe("pass");
  });

  it("honours a requested rigging", () => {
    const { face } = presetById("bolts-quad");
    for (const rigging of ["quad", "sliding-x", "cordelette"] as const) expect(generateAnchor({ face, rigging })).toMatchObject({ verdict: "pass", anchor: { rigging: { kind: rigging } } });
  });
});

describe("buildSteps", () => {
  it("places and clips each piece before rigging, then ties, clips the master point and belays", () => {
    for (const preset of PRESETS) {
      const g = preset.build();
      const kinds = g.steps.map((s) => s.kind);
      expect(g.steps.map((s) => s.index)).toEqual(g.steps.map((_, i) => i));
      const ids = g.anchor!.pieces.map((p) => p.id);
      for (const s of g.steps) for (const id of s.pieceIds) expect(ids).toContain(id);
      for (const id of ids) {
        const mine = g.steps.filter((s) => s.pieceIds[0] === id && (s.kind === "place-piece" || s.kind === "clip-piece"));
        expect(mine.map((s) => s.kind)).toEqual(["place-piece", "clip-piece"]);
      }
      expect(kinds.indexOf("attach-rigging")).toBeGreaterThan(kinds.indexOf("clip-piece"));
      expect(kinds.indexOf("clip-master-point")).toBeGreaterThan(kinds.indexOf("attach-rigging"));
      expect(kinds.at(-1)).toBe("clip-belay");
    }
  });

  it("describes the rig that was built", () => {
    const kinds = (id: Parameters<typeof presetById>[0]) => presetById(id).build().steps.map((s) => s.kind);
    expect(kinds("bolts-quad")).toContain("tie-limiters");
    expect(kinds("bad-no-limiters")).not.toContain("tie-limiters");
    expect(kinds("bad-no-limiters")).toContain("add-twist");
    expect(kinds("trad-3")).toEqual(expect.arrayContaining(["equalise", "tie-master-point", "tension-opposed"]));
    expect(buildSteps(presetById("bad-non-locker").build().anchor!).find((s) => s.kind === "clip-master-point")!.text).toMatch(/non-locking/);
  });
});
