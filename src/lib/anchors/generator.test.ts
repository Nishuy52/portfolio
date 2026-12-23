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
  hornFromSize,
  isBomberFlake,
  isBomberStone,
  type Anchor,
  type Face,
  type GeneratedAnchor,
  type Rack,
  type Terrain,
} from ".";
import { holdsDirection } from "./pieces";
import { seededRandom } from "./random";
import { vec, type Vec3 } from "./vec";

const EMPTY: Face = { cracks: [], horns: [], bolts: [], ice: [], chockstones: [], flakes: [] };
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
  const lone = anchor.pieces.length === 1 ? anchor.pieces[0] : null;
  if (lone) {
    const s = lone.type === "chockstone" ? lone.shape : null;
    const bomberStone = s && lone.type === "chockstone" && s.width >= 0.5 && s.depth >= 0.3 && s.height >= 0.3 && lone.wedging === "good" && lone.rockQuality === "good";
    const f = lone.type === "flake" ? lone.shape : null;
    const bomberFlake = f && lone.type === "flake" && f.width >= 0.5 && f.depth >= 0.15 && f.height >= Math.max(0.5, f.root ?? 0) && lone.attachment === "good" && lone.rockQuality === "good";
    if (!bomberStone && !bomberFlake) out.push("one piece that is not a bomber feature");
    if (lone.nominalKn < 20 || r.material.cord !== "8mm") out.push("a lone feature on weak cord");
    if (!a.reliesOn || a.serene.Redundant !== "accepted") out.push("a lone feature passed off as redundant");
  } else {
    const kn = good.map((p) => p.nominalKn).sort((x, y) => y - x);
    if (kn.length < 2 || (kn[1] < 10 && kn.length < 3)) out.push("not enough pieces");
    if (kn.reduce((x, y) => x + y, 0) < 20) out.push("not strong enough");
    if (a.reliesOn || (a.serene.Redundant !== "pass" && a.serene.Redundant !== "info")) out.push("redundancy misreported");
  }

  if (!anchor.masterPoint.carabiners.some((c) => c.locking) && !(anchor.masterPoint.carabiners.length >= 2 && anchor.masterPoint.gatesOpposed)) out.push("master point can unclip");
  if (r.kind === "sliding-x" && !r.limitersM) out.push("no limiter knots");
  for (const arm of arms) {
    const p = anchor.pieces.find((q) => q.id === arm.pieceId)!.position;
    if (arm.lengthM !== null && Math.hypot(p.x - mp.x, p.y - mp.y) > arm.lengthM + 1e-6) out.push("an arm does not reach the master point");
  }
  if (!lone) for (const b of a.breaks) if (!b.holds || b.dropM > 0.1) out.push(`breaking ${b.pieceId} is not safe`);
  // Someone must hold an upward pull: a bolt, screw, horizontal cam or an opposed nut.
  if (lone?.type !== "flake" && !anchor.pieces.some((p) => p.rating === "good" && holdsDirection(p.holds, vec(0, 1, 0)))) out.push("nothing holds upward");
  return out;
}

describe("presets", () => {
  it.each(PRESETS.filter((p) => p.intent === "good").map((p) => [p.id, p] as const))("%s passes", (_, preset) => {
    const g = preset.build();
    expect(g.findings.filter((f) => f.severity === "fail" || f.severity === "warn")).toEqual([]);
    expect(g.verdict).toBe("pass");
    expect(objections(g.anchor!)).toEqual([]);
  });

  it("chockstone-munter relies on one feature, on a figure-eight and a locking HMS", () => {
    const g = presetById("chockstone-munter").build();
    expect(g.anchor).toMatchObject({ belay: "munter", rigging: { kind: "slung-feature", masterPointKnot: "figure-eight", material: { cord: "8mm" } }, masterPoint: { carabiners: [{ locking: true, hms: true }] } });
    expect(g.analysis!.reliesOn).toMatch(/one solid natural feature/);
    expect(g.steps.map((s) => s.kind)).toEqual(["thread-chockstone", "tie-master-point", "clip-master-point", "tie-munter", "lock-gate", "flip-check", "take-in-rope"]);
    expect(g.steps[1].text).toMatch(/figure-eight/);
    expect(g.steps[2].text).toMatch(/locking HMS/);
    expect(g.steps[3].text).toMatch(/one-handed/);
  });

  it("flake-munter is the last belay: one flake, 8 mm cord, figure-eight, locking HMS, Munter", () => {
    const g = presetById("flake-munter").build();
    expect(g.anchor).toMatchObject({
      belay: "munter",
      pieces: [{ type: "flake" }],
      rigging: { kind: "slung-feature", masterPointKnot: "figure-eight", material: { cord: "8mm" } },
      masterPoint: { carabiners: [{ locking: true, hms: true }] },
    });
    expect(g.analysis!.reliesOn).toMatch(/one solid natural feature/);
    expect(g.steps.map((s) => s.kind)).toEqual(["sling-flake", "tie-master-point", "clip-master-point", "tie-munter", "lock-gate", "flip-check", "take-in-rope"]);
  });

  it.each([
    // Phase names as in the gear library's CHOCKSTONE_PHASES, FLAKE_PHASES and MUNTER_PHASES.
    ["chockstone-munter", "chockstone", ["offer", "thread", "gather", "tie", "tension"]],
    ["flake-munter", "flake", ["raise", "drop", "settle", "tie", "tension"]],
  ] as const)("%s steps cover the gear timelines once each, in order", (id, timeline, phases) => {
    const { steps } = presetById(id).build();
    const of = (t: string) => steps.flatMap((s) => (s.motion?.timeline === t ? s.motion.phases : []));
    expect(of(timeline)).toEqual(phases);
    expect(of("munter")).toEqual(["clip", "reach", "loop", "turn", "clipLoop", "dress", "lock", "flip", "flipBack", "ready", "takeIn"]);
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
    ["bad-lone-horn", ["break", "extension", "redundancy"]],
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
      const poorRack: Rack = { ...DEFAULT_RACK, cams: DEFAULT_RACK.cams.filter(() => random() < 0.4), slingsM: [0.6], cordelettes: [{ lengthM: 5, cord: "7mm" }], lockers: seed % 2, nonLockers: seed % 5, screwsCm: [13, 10] };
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

  it("reaches for tricams and hexes on mixed ground, cams and nuts on rock", () => {
    const { face } = presetById("trad-3");
    // Widths both kinds of gear fit well.
    const cracks = face.cracks.map((c, i) => ({ ...c, widthMm: i ? 24.5 : 40, constriction: "both" as const }));
    const types = (terrain: Terrain) => [1, 2, 3].flatMap((seed) => generateAnchor({ face: { ...face, cracks, terrain }, seed, minPieces: 3 }).anchor!.pieces.slice(0, 3).map((p) => p.type));
    expect(types("mixed").every((t) => t === "tricam" || t === "hex")).toBe(true);
    expect(types("rock")).not.toContain("tricam");
  });

  it("uses a stone alone only if it is bomber, and prefers a sound redundant anchor", () => {
    const random = seededRandom(5);
    const seen = { pass: 0, fail: 0 };
    for (let i = 0; i < 120; i++) {
      const pickQuality = () => (random() < 0.8 ? ("good" as const) : ("marginal" as const));
      const stone = {
        id: "stone",
        position: vec(0, 2, 0),
        shape: { width: 0.3 + 0.6 * random(), depth: 0.2 + 0.4 * random(), height: 0.2 + 0.4 * random(), gap: 0.1 * random() },
        wedging: pickQuality(),
        rockQuality: pickQuality(),
      };
      const g = generateAnchor({ face: { ...EMPTY, chockstones: [stone] }, seed: i });
      const allowed = isBomberStone(stone);
      if (g.verdict === "pass") {
        seen.pass++;
        expect(allowed).toBe(true);
        expect(objections(g.anchor!)).toEqual([]);
      } else seen.fail++;
      const both = generateAnchor({ face: { ...presetById("bolts-quad").face, chockstones: [stone] }, seed: i });
      expect(both.analysis!.reliesOn).toBeNull();
      expect(both.verdict).toBe("pass");
    }
    expect(Math.min(seen.pass, seen.fail)).toBeGreaterThan(10);
  });

  it("uses a flake alone only if it is bomber, and prefers a sound redundant anchor", () => {
    const random = seededRandom(6);
    const seen = { pass: 0, fail: 0 };
    for (let i = 0; i < 150; i++) {
      const pickQuality = () => (random() < 0.85 ? ("good" as const) : ("marginal" as const));
      const flake = {
        id: "flake",
        position: vec(0, 2, 0),
        shape: { width: 0.4 + 0.4 * random(), depth: 0.1 + 0.2 * random(), height: 0.3 + 0.7 * random(), gap: 0.1 * random(), root: 0.2 + 0.4 * random() },
        attachment: pickQuality(),
        rockQuality: pickQuality(),
      };
      const g = generateAnchor({ face: { ...EMPTY, flakes: [flake] }, seed: i });
      if (g.verdict === "pass") {
        seen.pass++;
        expect(isBomberFlake(flake)).toBe(true);
        expect(objections(g.anchor!)).toEqual([]);
      } else seen.fail++;
      expect(generateAnchor({ face: { ...presetById("bolts-quad").face, flakes: [flake] }, seed: i }).analysis!.reliesOn).toBeNull();
      // Without the stronger cord no flake will do.
      expect(generateAnchor({ face: { ...EMPTY, flakes: [flake] }, seed: i, rack: { ...DEFAULT_RACK, cordelettes: [{ lengthM: 10, cord: "7mm" }] } }).verdict).toBe("fail");
    }
    expect(Math.min(seen.pass, seen.fail)).toBeGreaterThan(10);
  });

  it("anchors on two horns, with a sling to suit each", () => {
    const { shape } = presetById("horn-bolt").face.horns[0];
    const face: Face = {
      ...EMPTY,
      horns: [
        { id: "small", position: vec(-0.25, 2, 0), quality: "good", shape },
        { id: "block", position: vec(0.25, 2, 0), quality: "good", shape: hornFromSize(0.42, 0.25, 0.3) },
      ],
    };
    const g = generateAnchor({ face });
    expect(g.anchor!.pieces.map((p) => p.type === "horn-sling" && p.sling.lengthM)).toEqual([0.6, 1.2]);
    // Sound for a downward pull; nothing holds an upward one.
    expect(g.verdict).toBe("warn");
    expect(g.findings.filter((f) => f.severity === "warn").map((f) => f.check)).toEqual(["upward-pull"]);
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
      if (g.anchor!.rigging.kind === "slung-feature") continue; // checked step by step above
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
