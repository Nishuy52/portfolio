// The anchor generator: reads a face, takes gear from a rack, tries plausible
// rigs and returns the best one WITH its analysis. It never decides for itself
// that a rig is good: the verdict is always analyseAnchor's, and when nothing
// sound can be built it returns the best attempt and says what is wrong.

import { analyseAnchor, type AnalysisOptions, type AnchorAnalysis } from "./analysis";
import { DEFAULT_RACK, pointOnCrack, type Face, type Rack } from "./face";
import { flatLengthM } from "./features";
import { DOWN, makeBolt, makeCam, makeChockstone, makeFlake, makeHex, makeHornSling, makeIceScrew, makeNut, makeTricam, makeVThread, ratingRank } from "./pieces";
import { seededRandom, shuffled } from "./random";
import { materialProblem, tieRig } from "./rigging";
import { DIRECTIONAL_TOLERANCE, ICE_RULES, RIGGING_GEOMETRY, withRules, type AnchorRules } from "./rules";
import { buildSteps, type BuildStep } from "./steps";
import type { Anchor, Finding, MasterPoint, Piece, RiggingKind, SoftGood, Verdict } from "./types";
import { angleDeg, distance, vec, type Vec3 } from "./vec";

/**
 * Kind of anchor to look for. "mixed" is two or more pieces of anything, and
 * covers trad. "chockstone" and "flake" are one feature on its own, and are
 * only chosen over other rigs when those have real problems.
 */
export type Strategy = "bolts" | "ice" | "horn-bolt" | "mixed" | "chockstone" | "flake";

export interface GenerateOptions {
  face: Face;
  rack?: Rack;
  seed?: number;
  /** Default straight down. */
  loadDirection?: Vec3;
  /** Restrict what to try; default everything the face allows. */
  strategy?: Strategy;
  /** Restrict how two pieces are joined; default quad first, then sliding-X, then cordelette. */
  rigging?: RiggingKind;
  rules?: Partial<AnchorRules>;
  /** Fewest load-sharing pieces a "mixed" rig may have. Default 2; it uses 3 when two are not strong enough. */
  minPieces?: 2 | 3;
  /** Belay the second on a Munter hitch, on a locking HMS carabiner. */
  belay?: Anchor["belay"];
}

export interface GeneratedAnchor {
  /** "pass" is the only verdict to present as good. */
  verdict: Verdict;
  strategy: Strategy | null;
  /** Null when the face takes no gear, or none of the kind asked for. */
  anchor: Anchor | null;
  analysis: AnchorAnalysis | null;
  findings: Finding[];
  steps: BuildStep[];
}

/** Highest piece the belayer can place standing on the ledge (m above it). */
const REACH_ABOVE_LEDGE_M = 2.2;
const SITE_SPACING_M = 0.28;
/** Cap on main placements considered for a "mixed" rig (120 combinations). */
const MAX_MIXED_SITES = 10;
/** How many of the best rigs get a try with an opposed nut added. */
const OPPOSED_TRIES = 10;

/** One way to fill a spot on the face. `gear` names the rack item it uses up. */
interface Placement {
  gear: string | null;
  make: (id: string) => Piece;
}
/** A spot on the face, with the ways to fill it: best placement first, then strength, then preference. */
interface Site {
  position: Vec3;
  featureId: string;
  options: Placement[];
}

/** A stone or flake is tied off with its own cord, so nothing more comes off the rack. */
const NO_MATERIAL: SoftGood = { kind: "sling", lengthM: 0 };

interface Attempt {
  strategy: Strategy;
  anchor: Anchor;
  analysis: AnchorAnalysis;
  score: number;
  gear: Set<string>;
}

function combinations<T>(xs: T[], n: number): T[][] {
  if (n === 0) return [[]];
  return xs.flatMap((x, i) => combinations(xs.slice(i + 1), n - 1).map((rest) => [x, ...rest]));
}

export function generateAnchor(options: GenerateOptions): GeneratedAnchor {
  const { face, rack = DEFAULT_RACK, seed = 1, loadDirection = DOWN, strategy } = options;
  const random = seededRandom(seed);
  const analysisOptions: AnalysisOptions = { rules: options.rules, ledgeY: face.ledgeY };
  const inReach = (p: Vec3) => face.ledgeY === undefined || p.y <= face.ledgeY + REACH_ABOVE_LEDGE_M;

  const masterPoint: MasterPoint =
    rack.lockers > 0
      ? { carabiners: [{ locking: true, ...(options.belay ? { hms: true } : {}) }], gatesOpposed: false }
      : { carabiners: Array.from({ length: Math.min(2, rack.nonLockers) }, () => ({ locking: false })), gatesOpposed: rack.nonLockers >= 2 };

  const rules = withRules(options.rules);
  /** Icy cracks spit cams and nuts out; tricams and hexes bite better. */
  const preferred = (p: Piece) => face.terrain !== "mixed" || (p.type !== "cam" && p.type !== "nut");

  // ---- Where gear could go --------------------------------------------------

  const site = (position: Vec3, featureId: string, optionsForSite: { gear: string | null; make: (id: string) => Piece | null }[]): Site => ({
    position,
    featureId,
    options: optionsForSite
      .flatMap((o) => {
        const sample = o.make("sample");
        return sample ? [{ gear: o.gear, make: (id: string) => ({ ...sample, id }), rank: ratingRank(sample.rating) * 4 + (sample.nominalKn >= rules.minStrongKn ? 2 : 0) + (preferred(sample) ? 1 : 0) }] : [];
      })
      .sort((a, b) => b.rank - a.rank),
  });

  const nutOptions = (c: Face["cracks"][number], position: Vec3, setDirection: "down" | "up") =>
    c.orientation === "horizontal" || (c.constriction !== setDirection && c.constriction !== "both")
      ? [] // A nut needs a constriction along the pull; single nuts are not placed in horizontal cracks.
      : rack.nuts.map((nut, i) => ({
          gear: `nut:${i}`,
          make: (id: string) => makeNut({ id, position, featureId: c.id, nut, widthMm: c.widthMm, setDirection, crackQuality: c.quality, crackDepthMm: c.depthMm }),
        }));

  const crackSites: Site[] = [];
  const opposedSites: Site[] = [];
  for (const c of face.cracks) {
    for (let s = Math.min(c.lengthM / 2, SITE_SPACING_M * (0.2 + 0.6 * random())); s < c.lengthM; s += SITE_SPACING_M) {
      const position = pointOnCrack(c, s);
      const cams = rack.cams.map((cam, i) => ({
        gear: `cam:${i}`,
        make: (id: string) =>
          makeCam({ id, position, featureId: c.id, cam, widthMm: c.widthMm, crackOrientation: c.orientation, crackQuality: c.quality, crackDepthMm: c.depthMm }),
      }));
      const tricams = rack.tricams.map((tricam, i) => ({
        gear: `tricam:${i}`,
        make: (id: string) =>
          makeTricam({ id, position, featureId: c.id, tricam, widthMm: c.widthMm, crackOrientation: c.orientation, crackQuality: c.quality, crackDepthMm: c.depthMm }),
      }));
      // Hexes seat like nuts, where the crack narrows below them.
      const hexes =
        c.orientation === "horizontal" || c.constriction === "none" || c.constriction === "up"
          ? []
          : rack.hexes.map((hex, i) => ({
              gear: `hex:${i}`,
              make: (id: string) => makeHex({ id, position, featureId: c.id, hex, widthMm: c.widthMm, crackQuality: c.quality, crackDepthMm: c.depthMm }),
            }));
      const active = [...(face.terrain === "mixed" ? tricams : []), ...cams];
      const passive = [...hexes, ...nutOptions(c, position, "down")];
      crackSites.push(site(position, c.id, random() < 0.5 ? [...passive, ...active] : [...active, ...passive]));
      opposedSites.push(site(position, c.id, nutOptions(c, position, "up")));
    }
  }
  const boltSites = face.bolts.map((b) =>
    site(b.position, b.id, [{ gear: null, make: (id) => makeBolt({ id, position: b.position, featureId: b.id, boltKind: b.boltKind, condition: b.condition }) }]),
  );
  // Shortest sling first: it only has to reach a carabiner.
  const slings = rack.slingsM.map((m, i) => ({ m, gear: `sling:${i}` })).sort((a, b) => a.m - b.m);
  const hornSites = face.horns.map((h) =>
    site(h.position, h.id, slings.map((s) => ({ gear: s.gear, make: (id) => makeHornSling({ id, position: h.position, featureId: h.id, hornQuality: h.quality, shape: h.shape, slingM: s.m }) }))),
  );
  const cords = rack.cordelettes.map((c, i) => ({ material: { kind: "cordelette" as const, ...c }, gear: `cord:${i}` })).sort((a, b) => a.material.lengthM - b.material.lengthM);
  // Anything that goes round a stone or flake will do, shortest first.
  const loops = [...slings.map((s) => ({ material: { kind: "sling" as const, lengthM: s.m }, gear: s.gear })), ...cords].sort((a, b) => flatLengthM(a.material) - flatLengthM(b.material));
  const stoneSites = face.chockstones.map((c) =>
    site(c.position, c.id, loops.map((l) => ({ gear: l.gear, make: (id) => makeChockstone({ id, position: c.position, featureId: c.id, shape: c.shape, wedging: c.wedging, rockQuality: c.rockQuality, material: l.material }) }))),
  );
  const flakeSites = face.flakes.map((f) =>
    site(f.position, f.id, loops.map((l) => ({ gear: l.gear, make: (id) => makeFlake({ id, position: f.position, featureId: f.id, shape: f.shape, attachment: f.attachment, rockQuality: f.rockQuality, material: l.material }) }))),
  );
  const canThread = rack.vThreadKit && rack.screwsCm.some((l) => l >= ICE_RULES.vThreadDrillScrewCm);
  const icePairs = face.ice.map((patch) => {
    // Two spots in the patch, side by side and staggered so they do not share a fracture line.
    const dx = Math.min(patch.widthM / 2 - 0.05, 0.18 + 0.06 * random());
    const dy = Math.min(patch.heightM / 2 - 0.05, 0.1 + 0.05 * random());
    const side = random() < 0.5 ? -1 : 1;
    const low = vec(patch.center.x - side * dx, patch.center.y - dy, patch.center.z);
    const high = vec(patch.center.x + side * dx, patch.center.y + dy, patch.center.z);
    const common = { featureId: patch.id, iceThicknessCm: patch.thicknessCm, iceQuality: patch.quality };
    const screws = (position: Vec3) =>
      rack.screwsCm
        .map((lengthCm, i) => ({ lengthCm, gear: `screw:${i}` }))
        .sort((a, b) => b.lengthCm - a.lengthCm)
        .map((s) => ({ gear: s.gear, make: (id: string) => makeIceScrew({ id, position, lengthCm: s.lengthCm, ...common }) }));
    return {
      lowScrew: site(low, patch.id, screws(low)),
      highScrew: site(high, patch.id, screws(high)),
      thread: canThread ? site(low, patch.id, [{ gear: null, make: (id) => makeVThread({ id, position: low, ...common }) }]) : null,
    };
  });
  const usable = (sites: Site[]) => sites.filter((s) => s.options.length > 0 && inReach(s.position));

  // ---- Trying rigs ----------------------------------------------------------

  /** Take gear for each site without using any item twice; null if it runs out. */
  function fill(sites: Site[], used: Set<string>, firstIndex = 1): { pieces: Piece[]; gear: Set<string> } | null {
    const gear = new Set(used);
    const pieces: Piece[] = [];
    for (const s of sites) {
      const option = s.options.find((o) => o.gear === null || !gear.has(o.gear));
      if (!option) return null;
      if (option.gear) gear.add(option.gear);
      const piece = option.make("");
      pieces.push({ ...piece, id: `${piece.type}-${firstIndex + pieces.length}` });
    }
    return { pieces, gear };
  }

  /** What is left to tie with, in the order to try it: cord first for a cordelette rig, slings first otherwise. */
  const materialsLeft = (used: Set<string>, kind: RiggingKind): SoftGood[] => {
    const sewn = slings.filter((s) => !used.has(s.gear)).map((s) => ({ kind: "sling" as const, lengthM: s.m }));
    const cord = cords.filter((c) => !used.has(c.gear)).map((c) => c.material);
    return kind === "cordelette" ? [...cord, ...sewn] : [...sewn, ...cord];
  };

  /**
   * Failures first, then warnings, then fewer pieces, simpler rigging, gear
   * that suits the ground and a sensible angle. Standing on an accepted
   * exception costs more than one warning, so a lone feature never beats a
   * redundant anchor that is sound or nearly so.
   */
  function scoreOf(anchor: Anchor, analysis: AnchorAnalysis, preference: number): number {
    const count = (severity: Finding["severity"]) => analysis.findings.filter((f) => f.severity === severity).length;
    return count("fail") * 10000 + count("accepted") * 75 + count("warn") * 100 + anchor.pieces.filter((p) => !preferred(p)).length * 2 + anchor.pieces.length * 4 + preference * 2 + analysis.armAngleDeg / 100;
  }

  const attempts: Attempt[] = [];

  /** Tie these sites every reasonable way and keep the best result. */
  function attempt(strategyTried: Strategy, sites: Site[], kinds: RiggingKind[], opposed?: Site): Attempt | null {
    const filled = fill([...sites].sort((a, b) => a.position.x - b.position.x), new Set());
    if (!filled) return null;
    let { pieces, gear } = filled;
    let roles: Record<string, "opposed"> | undefined;
    if (opposed) {
      const extra = fill([opposed], gear, pieces.length + 1);
      if (!extra) return null;
      pieces = [...pieces, ...extra.pieces];
      gear = extra.gear;
      roles = { [extra.pieces[0].id]: "opposed" };
    }
    // One draw per combination: varies the choice between equally good rigs.
    const taste = random();
    let best: Attempt | null = null;
    // Preferred rigging, shortest material and narrowest angle first: the first pass wins.
    search: for (const [k, kind] of kinds.entries())
      for (const material of kind === "slung-feature" ? [NO_MATERIAL] : materialsLeft(gear, kind)) {
        let longEnough = false;
        for (const targetAngleDeg of RIGGING_GEOMETRY.targetArmAnglesDeg) {
          const anchor = tieRig({ pieces, kind, material, loadDirection, masterPoint, targetAngleDeg, roles, belay: options.belay });
          if (!anchor) continue;
          const tooShort = materialProblem(anchor) !== null;
          if (tooShort && best) continue;
          longEnough ||= !tooShort;
          const analysis = analyseAnchor(anchor, analysisOptions);
          const score = scoreOf(anchor, analysis, k) + taste;
          if (!best || score < best.score) best = { strategy: strategyTried, anchor, analysis, score, gear };
          if (analysis.verdict === "pass") break search;
        }
        // Fixed arms are the same whatever they are tied from, so longer material changes nothing.
        if (longEnough && kind !== "quad" && kind !== "sliding-x") break;
      }
    if (best) attempts.push(best);
    return best;
  }

  const wants = (s: Strategy) => strategy === undefined || strategy === s;
  const pairKinds: RiggingKind[] = options.rigging ? [options.rigging] : ["quad", "sliding-x", "cordelette"];

  if (wants("bolts")) for (const pair of combinations(usable(boltSites), 2)) attempt("bolts", pair, pairKinds);
  if (wants("horn-bolt")) for (const h of usable(hornSites)) for (const b of usable(boltSites)) attempt("horn-bolt", [h, b], ["horn-bolt"]);
  if (wants("ice"))
    for (const { lowScrew, highScrew, thread } of icePairs) {
      if (thread && usable([thread, highScrew]).length === 2) attempt("ice", [thread, highScrew], ["v-thread-screw"]);
      else if (usable([lowScrew, highScrew]).length === 2) attempt("ice", [lowScrew, highScrew], pairKinds);
    }

  // Alone, the strength of the cord matters, so every sling and cord that fits is tried.
  for (const [lone, sites] of [["chockstone", stoneSites], ["flake", flakeSites]] as const)
    if (wants(lone)) for (const s of usable(sites)) for (const option of s.options) attempt(lone, [{ ...s, options: [option] }], ["slung-feature"]);

  const redundantPass = () => attempts.some((a) => a.analysis.verdict === "pass" && !a.analysis.reliesOn);
  /** If nothing would hold an upward pull, try a nut set for one below the master point. */
  function addOpposed(main: Site[], result: Attempt) {
    const mp = result.analysis.masterPoint;
    if (!mp || !result.analysis.findings.some((f) => f.check === "upward-pull" && f.severity !== "pass")) return;
    for (const s of usable(opposedSites)) {
      const pull = { x: mp.x - s.position.x, y: mp.y - s.position.y, z: mp.z - s.position.z };
      if (distance(mp, s.position) >= RIGGING_GEOMETRY.minArmM && angleDeg(pull, vec(0, 1, 0)) <= DIRECTIONAL_TOLERANCE.nutHalfAngleDeg) attempt("mixed", main, ["cordelette"], s);
    }
  }

  if (wants("mixed") && !redundantPass()) {
    const sites = shuffled(usable([...crackSites, ...hornSites, ...stoneSites, ...flakeSites, ...boltSites, ...icePairs.flatMap((p) => [p.lowScrew, p.highScrew])]), random).slice(0, MAX_MIXED_SITES);
    for (const n of new Set([options.minPieces ?? 2, 3])) {
      const tried: { sites: Site[]; result: Attempt }[] = [];
      for (const combo of combinations(sites, n)) {
        const result = attempt("mixed", combo, ["cordelette"]);
        if (result) tried.push({ sites: combo, result });
      }
      tried.sort((a, b) => a.result.score - b.result.score);
      for (const { sites: main, result } of tried.slice(0, OPPOSED_TRIES)) addOpposed(main, result);
      if (redundantPass()) break;
    }
    // Too few placements for any of that: show the best single piece, and why it is not enough.
    if (!attempts.length) for (const s of sites) attempt("mixed", [s], ["cordelette"]);
  }

  const best = attempts.reduce<Attempt | null>((b, a) => (!b || a.score < b.score ? a : b), null);
  if (!best) {
    const nothing: Finding = {
      check: "redundancy",
      severity: "fail",
      message: strategy ? "This face and rack cannot make that kind of anchor." : "Nothing on this face takes the gear on the rack: there is no anchor here.",
      serene: ["Solid", "Redundant"],
      ernest: ["Strong", "Redundant"],
    };
    return { verdict: "fail", strategy: null, anchor: null, analysis: null, findings: [nothing], steps: [] };
  }
  const { anchor, analysis } = best;
  return { verdict: analysis.verdict, strategy: best.strategy, anchor, analysis, findings: analysis.findings, steps: buildSteps(anchor) };
}
