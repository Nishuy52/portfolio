// Anchor analysis: geometry, simplified load sharing, and the SERENE / ERNEST
// checks. Conservative by design: anything the model cannot vouch for is a
// warning or a failure, never a pass.

import { mechanismOf, solveLoaded, widestAngleAt, withoutPiece, type ArmState, type LoadedState, type Mechanism } from "./mechanics";
import { UP, holdsDirection, isBomberFeature, isIce } from "./pieces";
import { materialProblem } from "./rigging";
import { RIGGING_GEOMETRY, withRules, type AnchorRules } from "./rules";
import type { Anchor, CheckId, ErnestLetter, Finding, Piece, SereneLetter, Severity, Verdict } from "./types";
import { distance, dot, normalize, sub, type Vec3 } from "./vec";

export interface AnalysisOptions {
  rules?: Partial<AnchorRules>;
  /** Height (y) of the ledge the belayer stands on, if there is one. */
  ledgeY?: number;
}

export interface BreakResult {
  pieceId: string;
  masterPointBefore: Vec3;
  /** Null when nothing is left holding the master point. */
  masterPointAfter: Vec3 | null;
  /** Straight-line distance the master point moves (m). */
  extensionM: number;
  /** How far it drops along the load direction (m): the part that becomes a shock load. */
  dropM: number;
  arms: ArmState[];
  /**
   * Static check only: what is left balances the load, on placements that are
   * not poor and hold their new pull direction. Read with `shockLoad`: a rig
   * can hold on paper and still be shock-loaded.
   */
  holds: boolean;
  shockLoad: boolean;
  /** Whether a good piece would still hold an upward pull. */
  holdsUpward: boolean;
  /** Pieces still carrying load afterwards. */
  remainingLoadedPieces: number;
  reasons: string[];
}

export interface AnchorAnalysis {
  verdict: Verdict;
  /** Loaded state under the expected load; null if the rig cannot be tied. */
  loaded: LoadedState | null;
  masterPoint: Vec3 | null;
  /** Widest angle between loaded arms at the master point (degrees). */
  armAngleDeg: number;
  findings: Finding[];
  breaks: BreakResult[];
  worstDropM: number;
  /** Good pieces that share the expected load. */
  goodPieceCount: number;
  strength: StrengthSummary;
  /** Set when the anchor is a single natural feature: show it beside the verdict, always. */
  reliesOn: string | null;
  /** Worst finding for each letter. */
  serene: Record<SereneLetter, Severity>;
  ernest: Record<ErnestLetter, Severity>;
  /** Shown beside any force arrows. */
  loadModelNote: string;
}

export const LOAD_MODEL_NOTE =
  "Simplified static model: one steady load, straight inextensible arms, no friction; when statics alone cannot split the load, arms act as equal cord springs (shorter arms take more). Real loads are dynamic. Illustrative, not instruction.";

const LETTERS: Record<string, { serene: SereneLetter[]; ernest: ErnestLetter[] }> = {
  solid: { serene: ["Solid"], ernest: ["Strong"] },
  angle: { serene: ["Solid", "Equalised"], ernest: ["Strong", "Equalised"] },
  equalised: { serene: ["Equalised"], ernest: ["Equalised"] },
  redundant: { serene: ["Redundant"], ernest: ["Redundant"] },
  strength: { serene: ["Solid"], ernest: ["Strong"] },
  extension: { serene: ["NoExtension"], ernest: ["NoExtension"] },
  efficient: { serene: ["Efficient"], ernest: ["Timely"] },
};

const SEVERITY_ORDER: Severity[] = ["pass", "info", "accepted", "warn", "fail"];
const worse = (a: Severity, b: Severity) => (SEVERITY_ORDER.indexOf(b) > SEVERITY_ORDER.indexOf(a) ? b : a);

function letterScores(findings: Finding[]) {
  const serene: Record<SereneLetter, Severity> = { Solid: "pass", Equalised: "pass", Redundant: "pass", Efficient: "pass", NoExtension: "pass" };
  const ernest: Record<ErnestLetter, Severity> = { Equalised: "pass", Redundant: "pass", NoExtension: "pass", Strong: "pass", Timely: "pass" };
  for (const f of findings) {
    for (const l of f.serene) serene[l] = worse(serene[l], f.severity);
    for (const l of f.ernest) ernest[l] = worse(ernest[l], f.severity);
  }
  return { serene, ernest };
}

function finding(check: CheckId, group: keyof typeof LETTERS, severity: Severity, message: string, pieceIds?: string[]): Finding {
  return { check, severity, message, ...LETTERS[group], ...(pieceIds ? { pieceIds } : {}) };
}

/** Malformed data throws rather than slipping through a comparison with NaN and passing. */
function validate(anchor: Anchor) {
  const ids = anchor.pieces.map((p) => p.id);
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate piece ids");
  const r = anchor.rigging;
  const used = "arms" in r ? r.arms.map((a) => a.pieceId) : [...r.pieceIds];
  for (const id of used) if (!ids.includes(id)) throw new Error(`Rigging references unknown piece "${id}"`);
  for (const id of ids) if (!used.includes(id)) throw new Error(`Piece "${id}" is not attached to the rigging`);
  if (new Set(used).size !== used.length) throw new Error("A piece is attached to the rigging twice");
  const lengths = "arms" in r ? r.arms.map((a) => a.lengthM) : [r.spanM, ...(r.limitersM ?? [])];
  if (![...lengths, r.material.lengthM].every((l) => Number.isFinite(l) && l > 0)) throw new Error("Rigging lengths must be positive");
  for (const v of [anchor.expectedLoadDirection, ...anchor.pieces.map((p) => p.position)])
    if (![v.x, v.y, v.z].every(Number.isFinite)) throw new Error("Positions and directions must be finite");
}

/** What a piece is worth to the anchor: its nominal strength, or nothing unless it is a good placement pulled the right way. */
export interface PieceStrength {
  pieceId: string;
  nominalKn: number;
  creditedKn: number;
}

export interface StrengthSummary {
  /** Every piece that carries the expected load (opposed pieces do not). */
  pieces: PieceStrength[];
  totalKn: number;
  /** Which part of the rule is met; null if none. */
  rule: "two-strong" | "three-or-more" | "lone-feature" | null;
}

/** Two clips on one bolt, or two slings on one horn, stone or flake, are one piece. */
function uniqueFeatures(pieces: Piece[]): Piece[] {
  const seen = new Set<string>();
  return pieces.filter((p) => {
    if (p.type !== "bolt" && !("slingReachM" in p)) return true;
    const key = `${p.type}:${p.featureId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function armHolds(anchor: Anchor, arm: ArmState): boolean {
  const piece = anchor.pieces.find((p) => p.id === arm.pieceId)!;
  return holdsDirection(piece.holds, arm.pullDirection);
}

/**
 * Good pieces that end up holding an upward pull on the master point. Pieces
 * that lift out or are not good are dropped and the rest re-solved, so what is
 * returned holds on its own.
 */
function heldUpwardBy(anchor: Anchor, start: Mechanism): string[] {
  let mech: Mechanism | null = start;
  while (mech) {
    const state = solveLoaded(mech, UP);
    if (!state || !state.balanced) return [];
    const loaded = state.arms.filter((a) => a.tension > 1e-9);
    const lost = loaded.filter((a) => anchor.pieces.find((p) => p.id === a.pieceId)!.rating !== "good" || !armHolds(anchor, a));
    if (!lost.length) return loaded.filter((a) => a.pullDirection.y > 0).map((a) => a.pieceId);
    for (const a of lost) mech = mech && withoutPiece(mech, a.pieceId);
  }
  return [];
}

/**
 * Break a piece: it pulls or fails, the master point drops onto what is left.
 * Reports the shift, the new load split, whether the rest still holds, and
 * whether the drop is big enough to shock-load the remaining pieces.
 */
export function breakPiece(anchor: Anchor, pieceId: string, options: AnalysisOptions = {}): BreakResult {
  validate(anchor);
  const rules = withRules(options.rules);
  const d = normalize(anchor.expectedLoadDirection);
  const mech = mechanismOf(anchor);
  const before = solveLoaded(mech, d);
  if (!before) throw new Error("Cannot break a piece of a rig that cannot be tied");
  const after = withoutPiece(mech, pieceId);
  const state = after ? solveLoaded(after, d) : null;
  const reasons: string[] = [];
  if (!state) {
    return {
      pieceId,
      masterPointBefore: before.masterPoint,
      masterPointAfter: null,
      extensionM: Infinity,
      dropM: Infinity,
      arms: [],
      holds: false,
      shockLoad: true,
      holdsUpward: false,
      remainingLoadedPieces: 0,
      reasons: ["nothing is left holding the master point"],
    };
  }
  const delta = sub(state.masterPoint, before.masterPoint);
  const dropM = Math.max(0, dot(delta, d));
  const loadedArms = state.arms.filter((a) => a.taut && a.tension > 1e-9);
  let holds = state.balanced && loadedArms.length > 0;
  if (!state.balanced) reasons.push("the remaining arms cannot balance the load");
  for (const a of loadedArms) {
    const p = anchor.pieces.find((q) => q.id === a.pieceId)!;
    if (p.rating === "poor") {
      holds = false;
      reasons.push(`${p.id} is a poor placement`);
    }
    if (!armHolds(anchor, a)) {
      holds = false;
      reasons.push(`${p.id} is now pulled in a direction it does not hold`);
    }
  }
  const shockLoad = dropM > rules.extensionWarnM;
  if (shockLoad) reasons.push(`master point drops ${(dropM * 100).toFixed(0)} cm: what is left is shock-loaded`);
  if (holds && loadedArms.length === 1) reasons.push("holds, but on a single piece: no longer redundant");
  return {
    pieceId,
    masterPointBefore: before.masterPoint,
    masterPointAfter: state.masterPoint,
    extensionM: distance(state.masterPoint, before.masterPoint),
    dropM,
    arms: state.arms,
    holds,
    shockLoad,
    holdsUpward: heldUpwardBy(anchor, after!).length > 0,
    remainingLoadedPieces: loadedArms.length,
    reasons,
  };
}

export function verdictOf(findings: Finding[]): Verdict {
  if (findings.some((f) => f.severity === "fail")) return "fail";
  if (findings.some((f) => f.severity === "warn")) return "warn";
  return "pass";
}

export function analyseAnchor(anchor: Anchor, options: AnalysisOptions = {}): AnchorAnalysis {
  validate(anchor);
  const rules = withRules(options.rules);
  const d = normalize(anchor.expectedLoadDirection);
  const findings: Finding[] = [];
  const r = anchor.rigging;

  // Can it be tied at all?
  const material = materialProblem(anchor);
  if (material) findings.push(finding("material", "solid", "fail", material));
  const mech = mechanismOf(anchor);
  const loaded = solveLoaded(mech, d);
  if (!loaded) {
    findings.push(finding("geometry", "solid", "fail", "The arms are too short to meet at a master point."));
    return {
      verdict: "fail",
      loaded: null,
      masterPoint: null,
      armAngleDeg: 0,
      findings,
      breaks: [],
      worstDropM: Infinity,
      goodPieceCount: 0,
      strength: { pieces: [], totalKn: 0, rule: null },
      reliesOn: null,
      ...letterScores(findings),
      loadModelNote: LOAD_MODEL_NOTE,
    };
  }
  if (!loaded.balanced) findings.push(finding("equilibrium", "solid", "fail", "The arms cannot hold a load in the expected direction."));
  if (options.ledgeY !== undefined && loaded.masterPoint.y < options.ledgeY + RIGGING_GEOMETRY.minAboveLedgeM)
    findings.push(finding("ledge", "efficient", "warn", "The master point hangs at or near ledge level: awkward to belay from. Build higher or shorten the arms."));

  // Arm angle.
  const loadedRoleArms = loaded.arms.filter((a) => a.role === "loaded");
  const armAngle = widestAngleAt(loadedRoleArms.map((a) => anchor.pieces.find((p) => p.id === a.pieceId)!.position), loaded.masterPoint);
  if (armAngle > rules.armAngleFailDeg)
    findings.push(finding("arm-angle", "angle", "fail", `Arm angle ${armAngle.toFixed(0)}° is over the ${rules.armAngleFailDeg}° limit: the arms multiply the load on each piece.`));
  else if (armAngle > rules.armAngleWarnDeg)
    findings.push(finding("arm-angle", "angle", "warn", `Arm angle ${armAngle.toFixed(0)}° is over ${rules.armAngleWarnDeg}°: aim narrower.`));
  else findings.push(finding("arm-angle", "angle", "pass", `Arm angle ${armAngle.toFixed(0)}°.`));

  // Each piece: rating and direction of pull.
  const directionOk = new Map<string, boolean>();
  for (const arm of loaded.arms) {
    const ok = armHolds(anchor, arm);
    directionOk.set(arm.pieceId, ok);
    if (!ok) findings.push(finding("direction", "solid", "fail", `${arm.pieceId} is pulled in a direction it does not hold.`, [arm.pieceId]));
  }
  for (const p of anchor.pieces) {
    if (p.rating !== "good")
      findings.push(finding("piece-strength", "solid", "warn", `${p.id} is ${p.rating} (${p.ratingReasons.join("; ")}) and counts for nothing, whatever it is marked.`, [p.id]));
  }
  const opposed = new Set("arms" in r ? r.arms.filter((a) => a.role === "opposed").map((a) => a.pieceId) : []);
  // Opposed pieces do nothing for the expected load, so they never count toward redundancy.
  const counted = uniqueFeatures(anchor.pieces.filter((p) => p.rating === "good" && directionOk.get(p.id) && !opposed.has(p.id)));
  if (anchor.pieces.every((p) => p.rating === "good" && directionOk.get(p.id)))
    findings.push(finding("piece-strength", "solid", "pass", "Every piece is good and pulled in a direction it holds."));

  // The one exception to needing more than one piece (SPEC 16b, 18a).
  const countedIds = new Set(counted.map((p) => p.id));
  const only = anchor.pieces.length === 1 ? anchor.pieces[0] : null;
  const loneFeature = only && countedIds.has(only.id) && isBomberFeature(only) && r.kind === "slung-feature" ? only : null;

  // Upward pull.
  const upward = heldUpwardBy(anchor, mech);
  if (upward.length) findings.push(finding("upward-pull", "solid", "pass", `Upward pull held by ${upward.join(", ")}.`, upward));
  else if (loneFeature?.type === "flake" && rules.missingUpwardPull !== "fail")
    findings.push(
      finding("upward-pull", "solid", "info", `Does not hold a hard upward pull. The cord sits ${Math.round(loneFeature.shape.height * 100)} cm below the top of the flake, so it should not lift off in normal use.`),
    );
  else findings.push(finding("upward-pull", "solid", rules.missingUpwardPull, "No good piece holds an upward pull: a leader fall could lift this anchor."));

  // Load sharing (simplified).
  const slack = loadedRoleArms.filter((a) => a.tension <= 1e-9);
  if (slack.length) findings.push(finding("load-share", "equalised", "warn", `${slack.map((a) => a.pieceId).join(", ")} carries no load in the expected direction.`, slack.map((a) => a.pieceId)));
  const tensions = loadedRoleArms.map((a) => a.tension).filter((t) => t > 1e-9);
  if (tensions.length >= 2) {
    const ratio = Math.max(...tensions) / Math.min(...tensions);
    if (ratio > rules.shareImbalanceWarnRatio)
      findings.push(finding("load-share", "equalised", "warn", `Uneven sharing: the busiest arm takes ${ratio.toFixed(1)}× the lightest.`));
    else if (!slack.length) findings.push(finding("load-share", "equalised", "pass", "Load shared between the arms."));
  }
  const backups = loaded.arms.filter((a) => a.role === "backup");
  if (backups.length)
    findings.push(
      finding("load-share", "equalised", "warn", `${backups.map((a) => a.pieceId).join(", ")} is a slack backup: one piece takes the whole load. Usual when testing a rappel, not for a belay.`, backups.map((a) => a.pieceId)),
    );
  if ("arms" in r && loadedRoleArms.length > 1)
    findings.push(finding("load-share", "equalised", "info", "Pre-equalised: the split only holds for the expected direction. If the pull swings, one arm takes most of it."));

  // Redundancy.
  const strengths = anchor.pieces
    .filter((p) => !opposed.has(p.id))
    .map((p): PieceStrength => ({ pieceId: p.id, nominalKn: p.nominalKn, creditedKn: countedIds.has(p.id) ? p.nominalKn : 0 }));
  const totalKn = strengths.reduce((t, p) => t + p.creditedKn, 0);
  const strong = counted.filter((p) => p.nominalKn >= rules.minStrongKn).length;
  const enoughPieces = strong >= 2 || counted.length >= rules.minPiecesWhenWeak;
  const neededKn = loneFeature ? rules.loneFeatureMinKn : rules.minTotalKn;
  const enoughStrength = totalKn >= neededKn - 1e-9;
  const strength: StrengthSummary = {
    pieces: strengths,
    totalKn,
    rule: !enoughStrength ? null : loneFeature ? "lone-feature" : !enoughPieces ? null : strong >= 2 ? "two-strong" : "three-or-more",
  };
  const kn = (x: number) => `${Number(x.toFixed(1))} kN`;
  const reliesOn = loneFeature ? "Relies on one solid natural feature." : null;
  if (loneFeature) {
    const stone = loneFeature.type === "chockstone";
    findings.push(
      finding(
        "redundancy",
        "redundant",
        "accepted",
        `${reliesOn} It is not redundant: if the ${loneFeature.type} moves, everything goes. Accepted only for ${stone ? "a large, well-wedged stone" : "a large, solidly attached flake, slung low,"} in sound rock.`,
        [loneFeature.id],
      ),
      enoughStrength
        ? finding("strength", "strength", "pass", `The knotted cord round it holds about ${kn(totalKn)} (at least ${kn(neededKn)} needed).`)
        : finding("strength", "strength", "fail", `The knotted cord round it only holds about ${kn(totalKn)}; a single feature needs rigging good for ${kn(neededKn)}. Use stronger cord.`),
    );
  } else {
    findings.push(
      enoughPieces
        ? finding("redundancy", "redundant", "pass", strong >= 2 ? `At least two good pieces hold ${kn(rules.minStrongKn)} or more each.` : `${counted.length} good pieces share the load.`)
        : finding(
            "redundancy",
            "redundant",
            "fail",
            counted.length < 2
              ? `${counted.length === 1 ? "Only one good piece is" : "No good piece is"} pulled the right way.`
              : `Not every piece holds ${kn(rules.minStrongKn)}, so at least ${rules.minPiecesWhenWeak} good pieces are needed; there are ${counted.length}.`,
          ),
      enoughStrength
        ? finding("strength", "strength", "pass", `The good pieces add up to ${kn(totalKn)} (at least ${kn(rules.minTotalKn)} needed).`)
        : finding("strength", "strength", "fail", `The good pieces add up to ${kn(totalKn)}; at least ${kn(rules.minTotalKn)} is needed.`),
    );
  }
  if (r.kind === "sliding-x" && !r.limitersM)
    findings.push(finding("rigging-redundancy", "redundant", "fail", "Without limiter knots a sliding-X is one loop of sling: a single cut anywhere drops the master point."));
  if (r.kind === "quad" && r.strandsClipped < 2)
    findings.push(finding("rigging-redundancy", "redundant", "fail", "Only one quad strand is clipped, so one strand is a single point of failure: clip two or three."));

  const biners = anchor.masterPoint.carabiners;
  const lockers = biners.filter((c) => c.locking).length;
  if (lockers >= 1) findings.push(finding("master-point", "redundant", "pass", "Locking carabiner on the master point."));
  else if (biners.length >= 2 && anchor.masterPoint.gatesOpposed)
    findings.push(finding("master-point", "redundant", "info", "Two non-lockers, gates opposed and reversed, on the master point."));
  else
    findings.push(
      finding("master-point", "redundant", "fail", biners.length ? "A single non-locking carabiner on the master point is a single point of failure." : "Nothing is clipped to the master point."),
    );

  if (anchor.belay === "munter") {
    const hms = biners.some((c) => c.locking && c.hms);
    findings.push(
      hms
        ? finding("belay", "solid", "pass", "The Munter hitch is on a locking HMS carabiner.")
        : finding("belay", "solid", "fail", "A Munter hitch needs a locking HMS carabiner: it has to roll through freely, and a moving rope can open a plain gate."),
    );
  }

  for (let i = 0; i < anchor.pieces.length; i++)
    for (let j = i + 1; j < anchor.pieces.length; j++) {
      const a = anchor.pieces[i];
      const b = anchor.pieces[j];
      const min = isIce(a) && isIce(b) ? rules.minIceSpacingM : rules.minRockSpacingM;
      if (distance(a.position, b.position) < min)
        findings.push(finding("spacing", "redundant", "warn", `${a.id} and ${b.id} are closer than ${min * 100} cm and may share one weakness.`, [a.id, b.id]));
    }
  const rockPieces = anchor.pieces.filter((p) => !isIce(p));
  if (rockPieces.length === anchor.pieces.length && anchor.pieces.length > 1 && new Set(anchor.pieces.map((p) => p.featureId)).size === 1)
    findings.push(finding("single-feature", "redundant", "warn", "Every piece is in one feature: if that feature fails, all of them do."));

  // Break each piece in turn.
  const breaks = anchor.pieces.map((p) => breakPiece(anchor, p.id, options));
  const failing = breaks.filter((b) => !b.holds);
  if (loneFeature) findings.push(finding("break", "redundant", "accepted", `Nothing backs up the ${loneFeature.type}.`));
  else if (failing.length)
    findings.push(finding("break", "redundant", "fail", `If ${failing.map((b) => b.pieceId).join(" or ")} fails, the rest does not hold.`, failing.map((b) => b.pieceId)));
  const worstDropM = breaks.reduce((m, b) => Math.max(m, b.dropM), 0);
  if (r.kind === "sliding-x" && !r.limitersM)
    findings.push(finding("extension", "extension", "fail", "Sliding-X without limiter knots: if one piece fails the master point runs to the end of the sling."));
  if (loneFeature) findings.push(finding("extension", "extension", "info", "One piece, so there is no other piece for the load to drop on to."));
  else if (!Number.isFinite(worstDropM)) findings.push(finding("extension", "extension", "fail", "With one piece gone nothing holds the master point at all."));
  else if (worstDropM > rules.extensionFailM)
    findings.push(finding("extension", "extension", "fail", `A piece failing drops the master point ${(worstDropM * 100).toFixed(0)} cm: a serious shock load.`));
  else if (worstDropM > rules.extensionWarnM)
    findings.push(finding("extension", "extension", "warn", `A piece failing drops the master point ${(worstDropM * 100).toFixed(0)} cm.`));
  else if (!(r.kind === "sliding-x" && !r.limitersM))
    findings.push(finding("extension", "extension", "pass", `Worst-case drop ${(worstDropM * 100).toFixed(0)} cm if a piece fails.`));

  // Efficient / Timely: information only.
  findings.push(
    anchor.pieces.length > rules.maxEfficientPieces
      ? finding("efficiency", "efficient", "info", `${anchor.pieces.length} pieces is a lot to build and clean.`)
      : finding("efficiency", "efficient", "pass", `${anchor.pieces.length} ${anchor.pieces.length === 1 ? "piece" : "pieces"}, one master point.`),
  );

  return {
    verdict: verdictOf(findings),
    loaded,
    masterPoint: loaded.masterPoint,
    armAngleDeg: armAngle,
    findings,
    breaks,
    worstDropM,
    goodPieceCount: counted.length,
    strength,
    reliesOn,
    ...letterScores(findings),
    loadModelNote: LOAD_MODEL_NOTE,
  };
}
