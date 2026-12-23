// Piece constructors, qualitative ratings and directional capability.

import { flakeRoot, slingChockstone, slingFlake, slingHorn, hornSize, type FlakeShape, type HornShape, type StoneShape } from "./features";
import { CAM_EXPANSION_BANDS, CONSTRICTION_TAPER, DIRECTIONAL_TOLERANCE, FEATURE_RULES, ICE_RULES, LONE_FEATURE_MIN_KN, TRICAM_BANDS } from "./rules";
import { NOMINAL_KN, slungFeatureKn } from "./strengths";
import type {
  BoltKind,
  BoltPiece,
  CamPiece,
  ChockstonePiece,
  CrackOrientation,
  Directionality,
  FlakePiece,
  HexPiece,
  HornSlingPiece,
  IceScrewPiece,
  MasterKnot,
  NutPiece,
  Piece,
  Rating,
  SoftGood,
  TricamPiece,
  VThreadPiece,
} from "./types";
import { angleDeg, normalize, vec, type Vec3 } from "./vec";

const RANK: Record<Rating, number> = { good: 2, marginal: 1, poor: 0 };
export const ratingRank = (r: Rating) => RANK[r];
export function worstRating(...rs: Rating[]): Rating {
  return rs.reduce((w, r) => (RANK[r] < RANK[w] ? r : w), "good" as Rating);
}

export const DOWN = vec(0, -1, 0);
export const UP = vec(0, 1, 0);
const OUT = vec(0, 0, 1);

/** True if a piece holds a pull in direction `pull` (unit vector from piece toward the load). */
export function holdsDirection(holds: Directionality, pull: Vec3): boolean {
  switch (holds.kind) {
    case "omni":
      return true;
    case "cone":
      return angleDeg(holds.axis, pull) <= holds.halfAngleDeg + 1e-9;
    case "shear":
      return angleDeg(holds.outAxis, pull) >= holds.minAngleFromOutDeg - 1e-9;
  }
}

// ---- Cam sizing ------------------------------------------------------------

export interface CamSpec {
  id: string;
  label: string;
  /** Fully retracted width (mm). */
  minMm: number;
  /** Fully open width (mm). */
  maxMm: number;
  strengthKn: number;
}

export interface CamFit {
  fits: boolean;
  /** 0 = fully retracted, 1 = fully open; may fall outside [0, 1] when it does not fit. */
  expansion: number;
  rating: Rating | null;
}

/**
 * Whether a cam fits a crack of `widthMm`, and how well.
 * Assumptions (see CAM_EXPANSION_BANDS): parallel-sided crack of constant
 * width, expansion linear in width between the cam's retracted and open
 * widths, good in the lower-to-middle part of the range, refused when nearly
 * fully retracted or nearly tipped out.
 */
export function camFitsWidth(cam: CamSpec, widthMm: number): CamFit {
  const e = (widthMm - cam.minMm) / (cam.maxMm - cam.minMm);
  const b = CAM_EXPANSION_BANDS;
  if (e < b.min || e > b.max) return { fits: false, expansion: e, rating: null };
  const rating: Rating = e >= b.goodLow && e <= b.goodHigh ? "good" : "marginal";
  return { fits: true, expansion: e, rating };
}

// ---- Constructors -----------------------------------------------------------

interface Common {
  id: string;
  position: Vec3;
  featureId: string;
}

export function makeCam(
  o: Common & { cam: CamSpec; widthMm: number; crackOrientation: CrackOrientation; crackQuality: Rating; crackDepthMm: number },
): CamPiece | null {
  const fit = camFitsWidth(o.cam, o.widthMm);
  if (!fit.fits || !fit.rating) return null;
  const reasons: string[] = [`cam ${fit.rating === "good" ? "well within" : "near the edge of"} its range (${Math.round(fit.expansion * 100)}% open)`];
  let rating = worstRating(fit.rating, o.crackQuality);
  if (o.crackQuality !== "good") reasons.push(`${o.crackQuality} rock in the crack`);
  // Assumption: the lobes need at least the cam's open width of crack depth to sit fully inside.
  if (o.crackDepthMm < o.cam.maxMm) {
    rating = "poor";
    reasons.push("crack too shallow for the lobes to sit fully inside");
  }
  const horizontal = o.crackOrientation === "horizontal";
  const holds: Directionality = horizontal
    ? { kind: "cone", axis: OUT, halfAngleDeg: DIRECTIONAL_TOLERANCE.camHorizontalHalfAngleDeg }
    : { kind: "cone", axis: DOWN, halfAngleDeg: DIRECTIONAL_TOLERANCE.camVerticalHalfAngleDeg };
  return {
    type: "cam",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    sizeLabel: o.cam.label,
    widthMm: o.widthMm,
    expansion: fit.expansion,
    crackOrientation: o.crackOrientation,
    rating,
    ratingReasons: reasons,
    holds,
    nominalKn: o.cam.strengthKn,
    strengthBasis: "cam",
  };
}

export interface NutSpec {
  id: string;
  label: string;
  minMm: number;
  maxMm: number;
  strengthKn: number;
}

export function makeNut(
  o: Common & { nut: NutSpec; widthMm: number; setDirection: "down" | "up"; crackQuality: Rating; crackDepthMm: number },
): NutPiece | null {
  if (o.widthMm < o.nut.minMm || o.widthMm > o.nut.maxMm) return null;
  // Assumption: a nut needs at least its own width of depth to seat fully.
  const shallow = o.crackDepthMm < o.widthMm;
  return {
    type: "nut",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    sizeLabel: o.nut.label,
    widthMm: o.widthMm,
    setDirection: o.setDirection,
    rating: shallow ? "poor" : o.crackQuality,
    ratingReasons: [`set ${o.setDirection === "down" ? "for a downward pull" : "for an upward pull (opposed)"} in a constriction`, shallow ? "crack too shallow for the nut to seat fully" : `${o.crackQuality} rock`],
    holds: { kind: "cone", axis: o.setDirection === "down" ? DOWN : UP, halfAngleDeg: DIRECTIONAL_TOLERANCE.nutHalfAngleDeg },
    nominalKn: o.nut.strengthKn,
    strengthBasis: "nut",
  };
}

export function makeIceScrew(o: Common & { lengthCm: number; iceThicknessCm: number; iceQuality: Rating }): IceScrewPiece {
  const reasons: string[] = [];
  const short = o.lengthCm < ICE_RULES.minGoodScrewCm;
  let rating: Rating = o.iceQuality;
  if (o.iceQuality !== "good") reasons.push(`${o.iceQuality} ice`);
  if (o.iceThicknessCm < o.lengthCm + ICE_RULES.screwThicknessMarginCm) {
    rating = "poor";
    reasons.push("ice thinner than the screw");
  } else if (short) {
    rating = worstRating(rating, "marginal");
    reasons.push("short screw");
  }
  if (rating === "good") reasons.push(`${o.lengthCm} cm screw in good, thick ice`);
  return {
    type: "ice-screw",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    lengthCm: o.lengthCm,
    iceThicknessCm: o.iceThicknessCm,
    iceQuality: o.iceQuality,
    rating,
    ratingReasons: reasons,
    holds: { kind: "shear", outAxis: OUT, minAngleFromOutDeg: DIRECTIONAL_TOLERANCE.screwMinAngleFromOutDeg },
    nominalKn: short ? NOMINAL_KN.shortIceScrew : NOMINAL_KN.iceScrew,
    strengthBasis: short ? "ice-screw-short" : "ice-screw",
  };
}

export function makeVThread(o: Common & { iceThicknessCm: number; iceQuality: Rating }): VThreadPiece {
  const t = o.iceThicknessCm;
  const thick: Rating = t >= ICE_RULES.vThreadGoodThicknessCm ? "good" : t >= ICE_RULES.vThreadMarginalThicknessCm ? "marginal" : "poor";
  const rating = worstRating(thick, o.iceQuality);
  const reasons = [`${o.iceQuality} ice, ${t} cm thick`];
  return {
    type: "v-thread",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    iceThicknessCm: t,
    iceQuality: o.iceQuality,
    rating,
    ratingReasons: reasons,
    holds: { kind: "cone", axis: DOWN, halfAngleDeg: DIRECTIONAL_TOLERANCE.vThreadHalfAngleDeg },
    nominalKn: NOMINAL_KN.vThread,
    strengthBasis: "v-thread",
  };
}

export function makeBolt(o: Common & { boltKind: BoltKind; condition: Rating }): BoltPiece {
  return {
    type: "bolt",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    boltKind: o.boltKind,
    condition: o.condition,
    rating: o.condition,
    ratingReasons: [`${o.boltKind} bolt in ${o.condition} condition`],
    holds: { kind: "omni" },
    nominalKn: NOMINAL_KN.bolt,
    strengthBasis: "bolt",
  };
}

export interface HexSpec {
  id: string;
  label: string;
  /** Widths each pair of faces seats in (mm). */
  narrowMm: readonly [number, number];
  wideMm: readonly [number, number];
  strengthKn: number;
}

/**
 * Seat of a hex in a crack that narrows by up to CONSTRICTION_TAPER, widest
 * seat first. Null if neither pair of faces fits.
 */
export function hexFitsWidth(hex: HexSpec, widthMm: number): { side: "narrow" | "wide"; seatMm: number } | null {
  const tightest = widthMm * (1 - CONSTRICTION_TAPER);
  for (const [side, [min, max]] of [["narrow", hex.narrowMm], ["wide", hex.wideMm]] as const) {
    const seatMm = Math.min(widthMm, max);
    if (seatMm >= min && seatMm >= tightest) return { side, seatMm };
  }
  return null;
}

/** Like a nut, a hex needs a constriction below it; single hexes are not set for an upward pull. */
export function makeHex(o: Common & { hex: HexSpec; widthMm: number; crackQuality: Rating; crackDepthMm: number }): HexPiece | null {
  const seat = hexFitsWidth(o.hex, o.widthMm);
  if (!seat) return null;
  const shallow = o.crackDepthMm < o.hex.wideMm[1];
  return {
    type: "hex",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    sizeLabel: o.hex.label,
    ...seat,
    widthMm: o.widthMm,
    rating: shallow ? "poor" : o.crackQuality,
    ratingReasons: [`seated on its ${seat.side} faces in a constriction`, shallow ? "crack too shallow for the hex to sit fully inside" : `${o.crackQuality} rock`],
    holds: { kind: "cone", axis: DOWN, halfAngleDeg: DIRECTIONAL_TOLERANCE.nutHalfAngleDeg },
    nominalKn: o.hex.strengthKn,
    strengthBasis: "hex",
  };
}

export type TricamSpec = CamSpec;

/** Whether a tricam, set as a cam, spans a crack, and how well. See TRICAM_BANDS. */
export function tricamFitsWidth(tricam: TricamSpec, widthMm: number): { used: number; rating: Rating | null } {
  const used = (widthMm - tricam.minMm) / (tricam.maxMm - tricam.minMm);
  const b = TRICAM_BANDS;
  if (used < b.min || used > b.max) return { used, rating: null };
  return { used, rating: used >= b.goodLow && used <= b.goodHigh ? "good" : "marginal" };
}

export function makeTricam(
  o: Common & { tricam: TricamSpec; widthMm: number; crackOrientation: CrackOrientation; crackQuality: Rating; crackDepthMm: number },
): TricamPiece | null {
  const fit = tricamFitsWidth(o.tricam, o.widthMm);
  if (!fit.rating) return null;
  const shallow = o.crackDepthMm < o.tricam.maxMm;
  const horizontal = o.crackOrientation === "horizontal";
  return {
    type: "tricam",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    sizeLabel: o.tricam.label,
    widthMm: o.widthMm,
    used: fit.used,
    crackOrientation: o.crackOrientation,
    rating: shallow ? "poor" : worstRating(fit.rating, o.crackQuality),
    ratingReasons: [`camming at ${Math.round(fit.used * 100)}% of its range`, shallow ? "crack too shallow for the tricam to sit fully inside" : `${o.crackQuality} rock`],
    holds: horizontal
      ? { kind: "cone", axis: normalize(vec(0, -1, 1)), halfAngleDeg: DIRECTIONAL_TOLERANCE.tricamHorizontalHalfAngleDeg }
      : { kind: "cone", axis: DOWN, halfAngleDeg: DIRECTIONAL_TOLERANCE.tricamHalfAngleDeg },
    nominalKn: o.tricam.strengthKn,
    strengthBasis: "tricam",
  };
}

/** Null when this sling cannot be used on this horn: too short for the girth, too wide an angle, no gap, or nothing to hold it on. */
export function makeHornSling(o: Common & { hornQuality: Rating; shape: HornShape; slingM: number }): HornSlingPiece | null {
  const size = hornSize(o.shape);
  if (size.height < FEATURE_RULES.minHornHeightM) return null;
  const fit = slingHorn(o.shape, o.slingM);
  if (!fit) return null;
  const low = size.height < FEATURE_RULES.goodHornHeightM;
  const small = Math.min(size.width, size.depth) < FEATURE_RULES.strongHornM;
  return {
    type: "horn-sling",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    hornQuality: o.hornQuality,
    shape: o.shape,
    sling: { kind: "sling", lengthM: o.slingM },
    slingReachM: fit.reachM,
    strandAngleDeg: fit.strandAngleDeg,
    rating: low ? worstRating(o.hornQuality, "marginal") : o.hornQuality,
    ratingReasons: [
      `${o.hornQuality} horn, ${Math.round(size.width * 100)} cm across, slung with a ${Math.round(o.slingM * 100)} cm sling`,
      ...(low ? ["too low to be sure the sling stays on"] : []),
    ],
    holds: { kind: "cone", axis: DOWN, halfAngleDeg: DIRECTIONAL_TOLERANCE.hornHalfAngleDeg },
    nominalKn: small ? NOMINAL_KN.smallHorn : NOMINAL_KN.horn,
    strengthBasis: small ? "horn-small" : "horn",
  };
}

/** A stone that may be a whole anchor by itself: large, well wedged, in sound rock. */
export function isBomberStone(p: Pick<ChockstonePiece, "shape" | "wedging" | "rockQuality">): boolean {
  const min = FEATURE_RULES.largeStone;
  return p.shape.width >= min.width && p.shape.depth >= min.depth && p.shape.height >= min.height && p.wedging === "good" && p.rockQuality === "good";
}

/** Null when the cord cannot be threaded behind the stone or is too short to go round it. */
export function makeChockstone(o: Common & { shape: StoneShape; wedging: Rating; rockQuality: Rating; material: SoftGood; knot?: MasterKnot }): ChockstonePiece | null {
  const fit = slingChockstone(o.shape, o.material, o.knot ?? "figure-eight");
  if (!fit) return null;
  const small = Math.min(o.shape.width, o.shape.depth, o.shape.height) < FEATURE_RULES.strongStoneM;
  return {
    type: "chockstone",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    shape: o.shape,
    wedging: o.wedging,
    rockQuality: o.rockQuality,
    sling: o.material,
    slingReachM: fit.reachM,
    strandAngleDeg: fit.strandAngleDeg,
    rating: worstRating(o.wedging, o.rockQuality),
    ratingReasons: [`${Math.round(o.shape.width * 100)} cm stone`, `${o.wedging} wedging`, `${o.rockQuality} rock`],
    holds: isBomberStone(o) ? { kind: "omni" } : { kind: "cone", axis: DOWN, halfAngleDeg: DIRECTIONAL_TOLERANCE.looseStoneHalfAngleDeg },
    ...slungStrength(o.material, fit.strandAngleDeg, small),
  };
}

function slungStrength(material: SoftGood, strandAngleDeg: number, small: boolean): Pick<Piece, "nominalKn" | "strengthBasis"> {
  const rigKn = slungFeatureKn(material, strandAngleDeg);
  return small ? { nominalKn: Math.min(rigKn, NOMINAL_KN.smallFeature), strengthBasis: "slung-feature-small" } : { nominalKn: rigKn, strengthBasis: "slung-feature" };
}

/** Stress at the foot of a flake, taken as a plain rectangular cantilever. */
const flakeBendingMPa = (f: FlakeShape) => (LONE_FEATURE_MIN_KN * flakeRoot(f)) / ((f.width * f.depth ** 2) / 6) / 1000;

/** A flake that may be a whole anchor by itself: large, solidly attached, in sound rock, and slung low. */
export function isBomberFlake(p: Pick<FlakePiece, "shape" | "attachment" | "rockQuality">): boolean {
  const min = FEATURE_RULES.largeFlake;
  return (
    p.shape.width >= min.width &&
    p.shape.depth >= min.depth &&
    p.shape.height >= min.height &&
    p.shape.height >= flakeRoot(p.shape) &&
    Math.abs(p.shape.lean ?? 0) <= FEATURE_RULES.maxFlakeLean &&
    flakeBendingMPa(p.shape) <= FEATURE_RULES.maxFlakeBendingMPa &&
    p.attachment === "good" &&
    p.rockQuality === "good"
  );
}

/** Null when the cord cannot get behind the flake, is too short to go round it, or there is too little above it to keep it on. */
export function makeFlake(o: Common & { shape: FlakeShape; attachment: Rating; rockQuality: Rating; material: SoftGood; knot?: MasterKnot }): FlakePiece | null {
  if (o.shape.height < FEATURE_RULES.minFlakeHeightM) return null;
  const fit = slingFlake(o.shape, o.material, o.knot ?? "figure-eight");
  if (!fit) return null;
  return {
    type: "flake",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    shape: o.shape,
    attachment: o.attachment,
    rockQuality: o.rockQuality,
    sling: o.material,
    slingReachM: fit.reachM,
    strandAngleDeg: fit.strandAngleDeg,
    rating: worstRating(o.attachment, o.rockQuality),
    ratingReasons: [`${Math.round(o.shape.width * 100)} cm flake, slung ${Math.round(o.shape.height * 100)} cm below its top`, `${o.attachment} attachment`, `${o.rockQuality} rock`],
    holds: { kind: "cone", axis: DOWN, halfAngleDeg: DIRECTIONAL_TOLERANCE.hornHalfAngleDeg },
    // A flake is thin by nature, so only its width counts as small.
    ...slungStrength(o.material, fit.strandAngleDeg, o.shape.width < FEATURE_RULES.strongStoneM),
  };
}

/** The only features that may be an anchor alone (SPEC 14, 16b, 18a). */
export const isBomberFeature = (p: Piece): boolean => (p.type === "chockstone" && isBomberStone(p)) || (p.type === "flake" && isBomberFlake(p));

export const isIce = (p: Piece) => p.type === "ice-screw" || p.type === "v-thread";
