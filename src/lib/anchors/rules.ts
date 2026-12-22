// Every threshold the anchor analysis uses, in one place, with its basis.
//
// These encode COMMONLY TAUGHT guidance (SERENE / ERNEST as taught on
// trad and alpine courses, and the angle/load trigonometry found in
// standard texts such as "Climbing Anchors" by Long & Gaines and
// "Freedom of the Hills"). They are conservative, illustrative defaults
// for an educational visual, not a standard. Jason reviews every value.
// "Illustrative, not instruction. Learn anchors from a qualified instructor."

export interface AnchorRules {
  /**
   * Arm angle at the master point (widest pair of loaded arms).
   * Basis: for two symmetric arms each arm carries 1 / (2 cos(θ/2)) of the
   * load: 50% at 0°, ~58% at 60°, ~71% at 90°, 100% at 120°.
   * Warn above 60°: the usual "keep it under 60" guidance.
   * Fail above 90°: the commonly taught upper limit. 120° is where each arm
   * holds the full load (sharing gives no benefit at all), so many sources
   * quote 120° as an absolute maximum; we fail at 90° because the load climbs
   * steeply past it and this site should err conservative.
   */
  armAngleWarnDeg: number;
  armAngleFailDeg: number;
  /**
   * How many GOOD pieces, each pulled in a direction it holds, make the
   * anchor redundant. Basis: the common "2 bombproof bolts, 3 trad pieces".
   *  - bolts: enough good bolts on their own.
   *  - ice: two good pieces in ice (screws, V-thread), or one plus a bolt.
   *  - natural: a slung horn plus a good bolt. Horns without a bolt count as trad.
   *  - trad: anything else.
   * Extra pieces never count against an anchor that is already redundant.
   */
  minGoodPieces: { bolts: number; ice: number; natural: number; trad: number };
  /**
   * Extension: how far the master point DROPS along the load direction when
   * one piece fails (the distance that turns into a shock load).
   * Some drop is unavoidable geometry (a V straightening); the warning starts
   * at 10 cm and the fail at 30 cm. Both are illustrative judgement values,
   * not sourced figures. A sliding-X without limiter knots fails regardless.
   */
  extensionWarnM: number;
  extensionFailM: number;
  /** Equalisation: warn when the most loaded arm carries more than this many times the least loaded one. */
  shareImbalanceWarnRatio: number;
  /**
   * What to say when no good piece would hold an upward pull (a leader fall
   * lifting the belayer). Default "warn": schools differ on whether every
   * trad belay needs an upward piece, so a rig without one is never called
   * good, but is not called unsafe either.
   */
  missingUpwardPull: "fail" | "warn" | "info";
  /** Pieces closer than this in rock share a fracture or flake zone (warn). */
  minRockSpacingM: number;
  /** Ice screws / threads closer than this share a fracture zone (warn). */
  minIceSpacingM: number;
  /** More pieces than this is slow to build and clean (Efficient / Timely; a note, never a mark against safety). */
  maxEfficientPieces: number;
}

export const DEFAULT_RULES: AnchorRules = {
  armAngleWarnDeg: 60,
  armAngleFailDeg: 90,
  minGoodPieces: { bolts: 2, ice: 2, natural: 2, trad: 3 },
  extensionWarnM: 0.1,
  extensionFailM: 0.3,
  shareImbalanceWarnRatio: 2,
  missingUpwardPull: "warn",
  minRockSpacingM: 0.15,
  minIceSpacingM: 0.3,
  maxEfficientPieces: 4,
};

export function withRules(overrides?: Partial<AnchorRules>): AnchorRules {
  return { ...DEFAULT_RULES, ...overrides, minGoodPieces: { ...DEFAULT_RULES.minGoodPieces, ...overrides?.minGoodPieces } };
}

/**
 * Directional tolerance of each piece type (degrees). Judgement values,
 * deliberately tight; Jason to review.
 *  - nut: holds only near the direction it was set (30°).
 *  - cam in a vertical or diagonal crack: the stem can pivot toward the load
 *    a little (45° either side of down the crack).
 *  - cam in a horizontal crack: stem points out of the face and the lobes bear
 *    on the roof and floor, so it holds down, sideways and up (anything within
 *    95° of straight out, i.e. not pulled into the rock).
 *  - horn: sling stays on for pulls within 60° of straight down; it can roll
 *    or lift off for anything steeper or upward.
 *  - V-thread: holds down, sideways and outward (95° of down), not upward.
 *  - ice screw: holds any pull at least 60° away from straight out along its
 *    own axis (loaded in shear), so down, sideways and up along the face.
 */
export const DIRECTIONAL_TOLERANCE = {
  nutHalfAngleDeg: 30,
  camVerticalHalfAngleDeg: 45,
  camHorizontalHalfAngleDeg: 95,
  hornHalfAngleDeg: 60,
  vThreadHalfAngleDeg: 95,
  screwMinAngleFromOutDeg: 60,
} as const;

/**
 * Cam expansion bands. Expansion e = (width - min) / (max - min): 0 is fully
 * retracted, 1 fully open. Assumption (commonly taught; manufacturers advise
 * the retracted half of the range): good in [0.15, 0.5], i.e. lobes 50 to 85%
 * retracted; marginal when nearly over-cammed [0.05, 0.15) or opening toward
 * tipped out (0.5, 0.75]; outside [0.05, 0.75] we refuse to place it (over-cammed is hard to clean,
 * tipped out can walk or pull). The gear builder's camLobeAngleForWidth maps
 * the same width to a lobe angle; the two are reconciled on merge.
 */
export const CAM_EXPANSION_BANDS = { min: 0.05, goodLow: 0.15, goodHigh: 0.5, max: 0.75 } as const;

/** Ice placement rules (illustrative, Jason to review). */
export const ICE_RULES = {
  /** Screws shorter than this rate at best marginal. */
  minGoodScrewCm: 13,
  /** Extra ice beyond the screw length needed so it seats in ice, not rock. */
  screwThicknessMarginCm: 2,
  /** Ice thickness for a good V-thread (drilled with a ~21–22 cm screw at about 60°). */
  vThreadGoodThicknessCm: 20,
  vThreadMarginalThicknessCm: 15,
  /** Screw length needed to drill a V-thread (the drilling screw is not left in). */
  vThreadDrillScrewCm: 19,
} as const;

/** Rigging geometry constants (illustrative judgement values, metres). */
export const RIGGING_GEOMETRY = {
  /** Cord used up by the bend that joins a cordelette into a loop. */
  cordeletteBendM: 0.3,
  /** Pre-equalised rigs: loop length (laid flat) lost per arm to the master-point knot and its loop. */
  masterKnotPerArmM: 0.2,
  /** Quad and sliding-X: loop length (laid flat) lost to each limiter knot. */
  limiterKnotM: 0.08,
  /** Sling length used passing around a horn (laid flat). */
  hornWrapM: 0.15,
  /** How much further an arm can run past its equalised length before a limiter knot stops it. */
  limiterAllowanceM: 0.05,
  /** Slack left in a backup arm. */
  backupSlackM: 0.05,
  /** Design targets for the widest arm angle, tried in order (degrees). */
  targetArmAnglesDeg: [40, 55],
  /** Shortest arm the generator will tie, so knots and carabiners have room. */
  minArmM: 0.25,
  /** The master point should sit at least this far above a ledge. */
  minAboveLedgeM: 0.3,
} as const;
