// Every threshold the anchor analysis uses, in one place, with its basis.
//
// These encode COMMONLY TAUGHT guidance (SERENE / ERNEST as taught on
// trad and alpine courses, and the angle/load trigonometry found in
// standard texts such as "Climbing Anchors" by Long & Gaines and
// "Freedom of the Hills"). They are conservative, illustrative defaults
// for an educational visual, not a standard. Jason reviews every value.
// "Illustrative, not instruction. Learn anchors from a qualified instructor."

/**
 * What the rigging on a lone chockstone or flake must hold (kN): Jason's
 * minimum for one piece. He accepted 7 mm cord there, so the 20 kN total is
 * only for anchors of two or more pieces.
 */
export const LONE_FEATURE_MIN_KN = 10;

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
   * Strength (Jason, SPEC 14 item 8). Two pieces of ANY type are enough if
   * each holds minStrongKn and together they hold minTotalKn. If they do not,
   * minPiecesWhenWeak pieces are needed, still holding minTotalKn together.
   * Only good placements pulled the right way count; marginal and poor ones
   * are credited with nothing.
   */
  minStrongKn: number;
  minTotalKn: number;
  minPiecesWhenWeak: number;
  /** See LONE_FEATURE_MIN_KN. */
  loneFeatureMinKn: number;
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
  minStrongKn: 10,
  minTotalKn: 20,
  minPiecesWhenWeak: 3,
  loneFeatureMinKn: LONE_FEATURE_MIN_KN,
  extensionWarnM: 0.1,
  extensionFailM: 0.3,
  shareImbalanceWarnRatio: 2,
  missingUpwardPull: "warn",
  minRockSpacingM: 0.15,
  minIceSpacingM: 0.3,
  maxEfficientPieces: 4,
};

export function withRules(overrides?: Partial<AnchorRules>): AnchorRules {
  return { ...DEFAULT_RULES, ...overrides };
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
 *  - hex: as a nut.
 *  - tricam in a vertical or diagonal crack: set for one direction, like a nut
 *    (30°). In a horizontal crack the sling leaves over the lip, so it holds
 *    from straight down round to straight out, not up (60° either side of
 *    halfway between).
 *  - chockstone: the sling goes right round and the walls trap it, so a big
 *    solid stone holds any pull; any lesser stone is only trusted downward
 *    (60°), because an upward pull could lift it out.
 *  - flake: as a horn. The sling can be lifted off the top, so it is never
 *    counted as holding an upward pull.
 *  - V-thread: holds down, sideways and outward (95° of down), not upward.
 *  - ice screw: holds any pull at least 60° away from straight out along its
 *    own axis (loaded in shear), so down, sideways and up along the face.
 */
export const DIRECTIONAL_TOLERANCE = {
  nutHalfAngleDeg: 30,
  camVerticalHalfAngleDeg: 45,
  camHorizontalHalfAngleDeg: 95,
  tricamHalfAngleDeg: 30,
  tricamHorizontalHalfAngleDeg: 60,
  hornHalfAngleDeg: 60,
  looseStoneHalfAngleDeg: 60,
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

/**
 * Tricam: how much of its range is used, 0 smallest to 1 largest. Judgement
 * values that keep off both ends of the rails.
 */
export const TRICAM_BANDS = { min: 0.05, goodLow: 0.15, goodHigh: 0.8, max: 0.95 } as const;

/**
 * Hexes come in steps, so they are set where a crack narrows to fit: a
 * constriction is taken to be up to this much narrower than the crack.
 */
export const CONSTRICTION_TAPER = 0.1;

/**
 * Natural features (metres), all judgement values.
 * A horn needs enough height above the sling to keep it on. A stone may be
 * the whole anchor only if it is at least this big; nobody can lift it out or
 * shift it (roughly 100 kg and up).
 */
export const FEATURE_RULES = {
  minHornHeightM: 0.05,
  goodHornHeightM: 0.08,
  strongHornM: 0.1,
  strongStoneM: 0.2,
  largeStone: { width: 0.5, depth: 0.3, height: 0.3 },
  /**
   * A flake that may be the whole anchor. Height is what stands ABOVE the
   * sling: half a metre has to be climbed before the sling could come off.
   * It must also be slung low: at least as much flake above the sling as below.
   * Our judgement; no source gives sizes.
   */
  largeFlake: { width: 0.5, depth: 0.15, height: 0.5 },
  /**
   * Most bending stress at the foot of a lone flake if
   * flakeTestPullKn pulled straight out at the sling line. A 50 x 15 cm flake slung 50 cm above
   * its foot reaches 5.3. Sound granite is assumed to stand about twice this
   * limit; that is our judgement, not a measured rock strength.
   */
  maxFlakeBendingMPa: 6,
  /** Pull that limit is worked out for: about twice LONE_FEATURE_MIN_KN, since rock is harder to judge than cord. */
  flakeTestPullKn: 20,
  /** Sideways lean (metres per metre) past which a sling might work its way off. Judgement. */
  maxFlakeLean: 0.25,
  /** Least height above the sling for any use of a flake, as in the gear model. */
  minFlakeHeightM: 0.15,
} as const;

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

/**
 * Loop length (laid flat) lost per arm to the master-point knot and its loop.
 * The figure-eight, the default, is measured from the gear builder's knot in
 * 7 mm cord; the overhand is an estimate.
 */
export const MASTER_KNOT_M = { "figure-eight": 0.53, overhand: 0.35 } as const;
/** The same for 8 mm cord. */
export const MASTER_KNOT_8MM_M = { "figure-eight": 0.6, overhand: 0.4 } as const;

/** Rigging geometry constants (illustrative judgement values, metres). */
export const RIGGING_GEOMETRY = {
  /** Cord used up by the bend that joins a cordelette into a loop, for 7 mm; thicker cord takes more in proportion. */
  cordeletteBendM: 0.45,
  /** Quad and sliding-X: loop length (laid flat) lost to each limiter knot. */
  limiterKnotM: 0.08,
  /** Widest angle between the strands of a sling round a horn or stone (degrees); as for arms. */
  maxStrandAngleDeg: 60,
  /** Clear space needed behind a horn for a sling, and behind a stone or flake for one. Doubled cord needs two diameters. */
  minHornGapM: 0.01,
  minSlingThreadGapM: 0.015,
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
